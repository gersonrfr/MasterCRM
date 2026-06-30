import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CardStatus, PipelineStageType, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  AddCardItemDto,
  CreateCardDto,
  CreatePipelineDto,
  MoveCardDto,
  UpdateCardDto,
  UpdateCardItemDto,
  UpdatePipelineDto,
  UpsertStageDto,
} from './dto/pipeline.dto';

const CARD_TASKS_INCLUDE = {
  where: { status: 'OPEN' as const },
  orderBy: { dueAt: 'asc' as const },
  take: 3,
  include: {
    assignedTo: {
      select: { id: true, name: true, email: true, avatarUrl: true },
    },
  },
};

// Card includes reused across reads that surface the cart + relations.
const CARD_INCLUDE = {
  contact: { select: { id: true, name: true, phone: true, avatarUrl: true } },
  assignedTo: { select: { id: true, name: true, avatarUrl: true } },
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: { product: { select: { id: true, slug: true, type: true } } },
  },
  tasks: CARD_TASKS_INCLUDE,
} satisfies Prisma.CardInclude;

const DEFAULT_STAGES: UpsertStageDto[] = [
  { name: 'Novo', color: 'zinc', type: 'NORMAL', order: 0 },
  { name: 'Em qualificação', color: 'blue', type: 'NORMAL', order: 1 },
  { name: 'Proposta', color: 'amber', type: 'NORMAL', order: 2 },
  { name: 'Ganho', color: 'green', type: 'WON', order: 3 },
  { name: 'Perdido', color: 'red', type: 'LOST', order: 4 },
];

@Injectable()
export class PipelinesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // ─── Pipelines ─────────────────────────────────

  async listPipelines(organizationId: string) {
    return this.prisma.pipeline.findMany({
      where: { organizationId, archived: false },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      include: {
        stages: { orderBy: { order: 'asc' } },
        _count: { select: { cards: true } },
      },
    });
  }

  async getBoard(pipelineId: string, organizationId: string) {
    const pipeline = await this.assertPipeline(pipelineId, organizationId);
    const [stages, cards] = await this.prisma.$transaction([
      this.prisma.pipelineStage.findMany({
        where: { pipelineId },
        orderBy: { order: 'asc' },
      }),
      this.prisma.card.findMany({
        where: { pipelineId },
        orderBy: { order: 'asc' },
        include: {
          contact: { select: { id: true, name: true, phone: true, avatarUrl: true } },
          assignedTo: { select: { id: true, name: true, avatarUrl: true } },
          // Channel comes via the linked conversation — the kanban card UI
          // surfaces the icon (Zappfy/Meta/Instagram) so the operator can
          // tell at a glance where the conversation lives without opening it.
          conversation: {
            select: {
              id: true,
              channelId: true,
              channel: { select: { id: true, type: true, name: true } },
            },
          },
          items: {
            orderBy: { createdAt: 'asc' },
            include: { product: { select: { id: true, slug: true, type: true } } },
          },
          tasks: CARD_TASKS_INCLUDE,
        },
      }),
    ]);

    const cardsByStage: Record<string, typeof cards> = {};
    for (const s of stages) cardsByStage[s.id] = [];
    for (const c of cards) {
      (cardsByStage[c.stageId] ||= []).push(c);
    }

    return { pipeline, stages, cards: cardsByStage };
  }

  async createPipeline(organizationId: string, dto: CreatePipelineDto) {
    const stagesIn = dto.stages?.length ? dto.stages : DEFAULT_STAGES;

    const max = await this.prisma.pipeline.findFirst({
      where: { organizationId },
      orderBy: { order: 'desc' },
      select: { order: true },
    });
    const nextOrder = (max?.order ?? -1) + 1;

    return this.prisma.$transaction(async (tx) => {
      // Only one default per org — if requested, demote the others.
      if (dto.isDefault) {
        await tx.pipeline.updateMany({
          where: { organizationId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const pipeline = await tx.pipeline.create({
        data: {
          organizationId,
          name: dto.name,
          description: dto.description,
          icon: dto.icon,
          color: dto.color,
          isDefault: dto.isDefault ?? false,
          order: nextOrder,
          stages: {
            create: stagesIn.map((s, i) => ({
              name: s.name,
              color: s.color,
              type: (s.type ?? 'NORMAL') as PipelineStageType,
              order: s.order ?? i,
            })),
          },
        },
        include: { stages: { orderBy: { order: 'asc' } } },
      });

      return pipeline;
    });
  }

  async updatePipeline(
    id: string,
    organizationId: string,
    dto: UpdatePipelineDto,
  ) {
    await this.assertPipeline(id, organizationId);

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.pipeline.updateMany({
          where: { organizationId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      return tx.pipeline.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
          ...(dto.color !== undefined ? { color: dto.color } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.archived !== undefined ? { archived: dto.archived } : {}),
          ...(dto.order !== undefined ? { order: dto.order } : {}),
        },
      });
    });
  }

  async removePipeline(id: string, organizationId: string) {
    await this.assertPipeline(id, organizationId);
    await this.prisma.pipeline.delete({ where: { id } });
  }

  // ─── Stages ────────────────────────────────────

  async upsertStages(
    pipelineId: string,
    organizationId: string,
    stages: UpsertStageDto[],
  ) {
    await this.assertPipeline(pipelineId, organizationId);

    return this.prisma.$transaction(async (tx) => {
      // Existing ids that still appear in the new list — keep them.
      const keepIds = new Set(stages.filter((s) => s.id).map((s) => s.id!));

      // Delete stages that disappeared. If they have cards, refuse — operator
      // must move/close cards first.
      const orphans = await tx.pipelineStage.findMany({
        where: {
          pipelineId,
          ...(keepIds.size > 0 ? { id: { notIn: Array.from(keepIds) } } : {}),
        },
        include: { _count: { select: { cards: true } } },
      });
      for (const o of orphans) {
        if (o._count.cards > 0) {
          throw new BadRequestException(
            `Stage "${o.name}" tem cards e não pode ser deletada — mova-os primeiro.`,
          );
        }
      }
      if (orphans.length > 0) {
        await tx.pipelineStage.deleteMany({
          where: { id: { in: orphans.map((o) => o.id) } },
        });
      }

      // Upsert each remaining stage.
      const upserts = stages.map((s, i) => {
        const data = {
          name: s.name,
          color: s.color ?? null,
          type: (s.type ?? 'NORMAL') as PipelineStageType,
          order: s.order ?? i,
        };
        return s.id
          ? tx.pipelineStage.update({ where: { id: s.id }, data })
          : tx.pipelineStage.create({
              data: { pipelineId, ...data },
            });
      });
      await Promise.all(upserts);

      return tx.pipelineStage.findMany({
        where: { pipelineId },
        orderBy: { order: 'asc' },
      });
    });
  }

  // ─── Cards ─────────────────────────────────────

  async createCard(
    pipelineId: string,
    organizationId: string,
    dto: CreateCardDto,
  ) {
    await this.assertPipeline(pipelineId, organizationId);

    // Cards represent conversations entering the pipeline. If the same
    // conversation is already in this pipeline (any stage), reject — the
    // operator should move/edit the existing card instead of duplicating.
    if (dto.conversationId) {
      const existing = await this.prisma.card.findFirst({
        where: { pipelineId, conversationId: dto.conversationId },
        select: { id: true, stageId: true },
      });
      if (existing) {
        throw new BadRequestException(
          `Essa conversa já está no pipeline (card ${existing.id}). Mova-o em vez de duplicar.`,
        );
      }
    }

    // If conversationId provided, hydrate title/contactId from the conv
    // so the operator doesn't need to retype the contact name.
    if (dto.conversationId) {
      const conv = await this.prisma.conversation.findUnique({
        where: { id: dto.conversationId },
        select: {
          id: true,
          organizationId: true,
          contactId: true,
          contact: { select: { name: true, phone: true } },
        },
      });
      if (!conv || conv.organizationId !== organizationId) {
        throw new BadRequestException('conversationId inválido');
      }
      if (!dto.title?.trim()) {
        dto.title = conv.contact.name || conv.contact.phone || 'Sem nome';
      }
      if (!dto.contactId) {
        dto.contactId = conv.contactId;
      }
    }

    // Resolve stage: explicit → use it; else first stage of the pipeline.
    let stageId = dto.stageId;
    if (!stageId) {
      const first = await this.prisma.pipelineStage.findFirst({
        where: { pipelineId },
        orderBy: { order: 'asc' },
      });
      if (!first) throw new BadRequestException('Pipeline sem stages');
      stageId = first.id;
    } else {
      const stage = await this.prisma.pipelineStage.findUnique({
        where: { id: stageId },
      });
      if (!stage || stage.pipelineId !== pipelineId) {
        throw new BadRequestException('stageId inválido pra esse pipeline');
      }
    }

    const max = await this.prisma.card.findFirst({
      where: { pipelineId, stageId },
      orderBy: { order: 'desc' },
      select: { order: true },
    });
    const nextOrder = (max?.order ?? -1) + 1;

    if (!dto.title?.trim()) {
      throw new BadRequestException(
        'title é obrigatório (ou vincule uma conversationId pra derivar)',
      );
    }

    const card = await this.prisma.card.create({
      data: {
        organizationId,
        pipelineId,
        stageId,
        title: dto.title!,
        description: dto.description,
        value: dto.value as any,
        currency: dto.currency ?? 'BRL',
        contactId: dto.contactId ?? null,
        conversationId: dto.conversationId ?? null,
        assignedToId: dto.assignedToId ?? null,
        order: nextOrder,
      },
      include: CARD_INCLUDE,
    });

    this.realtime.emitToOrg(organizationId, 'card:created', { card });
    return card;
  }

  async updateCard(
    cardId: string,
    organizationId: string,
    dto: UpdateCardDto,
  ) {
    const card = await this.prisma.card.findUnique({ where: { id: cardId } });
    if (!card || card.organizationId !== organizationId) {
      throw new NotFoundException('Card not found');
    }

    const touchesOverride = dto.valueOverride !== undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.card.update({
        where: { id: cardId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.value !== undefined ? { value: dto.value as any } : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
          ...(dto.contactId !== undefined
            ? { contactId: dto.contactId }
            : {}),
          ...(dto.conversationId !== undefined
            ? { conversationId: dto.conversationId }
            : {}),
          ...(dto.assignedToId !== undefined
            ? { assignedToId: dto.assignedToId }
            : {}),
          ...(dto.closedReason !== undefined
            ? { closedReason: dto.closedReason }
            : {}),
          ...(touchesOverride
            ? { valueOverride: dto.valueOverride as any }
            : {}),
        },
      });
      if (touchesOverride) {
        await this.recalcCardValue(tx, cardId);
      }
      return tx.card.findUnique({ where: { id: cardId }, include: CARD_INCLUDE });
    });
    this.realtime.emitToOrg(organizationId, 'card:updated', { card: updated });
    return updated;
  }

  async removeCard(cardId: string, organizationId: string) {
    const card = await this.prisma.card.findUnique({ where: { id: cardId } });
    if (!card || card.organizationId !== organizationId) {
      throw new NotFoundException('Card not found');
    }
    await this.prisma.card.delete({ where: { id: cardId } });
    this.realtime.emitToOrg(organizationId, 'card:deleted', {
      cardId,
      pipelineId: card.pipelineId,
    });
  }

  // ─── Card Items (carrinho) ─────────────────────

  async addCardItem(
    cardId: string,
    organizationId: string,
    dto: AddCardItemDto,
  ) {
    await this.assertCardOwnership(cardId, organizationId);
    const product = await this.prisma.product.findUnique({
      where: { id: dto.productId },
    });
    if (!product || product.organizationId !== organizationId) {
      throw new BadRequestException('productId inválido');
    }
    const quantity = dto.quantity && dto.quantity > 0 ? dto.quantity : 1;

    await this.prisma.$transaction(async (tx) => {
      await tx.cardItem.create({
        data: {
          cardId,
          productId: product.id,
          nameSnapshot: product.name,
          unitAmountSnapshot: (product.priceAmount ?? 0) as any,
          currency: product.currency ?? 'BRL',
          quantity,
        },
      });
      await this.recalcCardValue(tx, cardId);
    });

    return this.emitCardUpdated(organizationId, cardId);
  }

  async updateCardItem(
    cardId: string,
    itemId: string,
    organizationId: string,
    dto: UpdateCardItemDto,
  ) {
    await this.assertCardOwnership(cardId, organizationId);
    const item = await this.prisma.cardItem.findUnique({
      where: { id: itemId },
    });
    if (!item || item.cardId !== cardId) {
      throw new NotFoundException('Item not found');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.cardItem.update({
        where: { id: itemId },
        data: { quantity: dto.quantity },
      });
      await this.recalcCardValue(tx, cardId);
    });
    return this.emitCardUpdated(organizationId, cardId);
  }

  async removeCardItem(cardId: string, itemId: string, organizationId: string) {
    await this.assertCardOwnership(cardId, organizationId);
    const item = await this.prisma.cardItem.findUnique({
      where: { id: itemId },
    });
    if (!item || item.cardId !== cardId) {
      throw new NotFoundException('Item not found');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.cardItem.delete({ where: { id: itemId } });
      await this.recalcCardValue(tx, cardId);
    });
    return this.emitCardUpdated(organizationId, cardId);
  }

  /**
   * Atomic drag-drop: pulls the card out of its source stage, shifts the
   * other source siblings up, makes room in the target stage at toIndex,
   * inserts the card. Updates `status` + `closedAt` if the target stage
   * is a WON/LOST terminal.
   */
  async moveCard(
    cardId: string,
    organizationId: string,
    dto: MoveCardDto,
  ) {
    const card = await this.prisma.card.findUnique({ where: { id: cardId } });
    if (!card || card.organizationId !== organizationId) {
      throw new NotFoundException('Card not found');
    }
    const targetStage = await this.prisma.pipelineStage.findUnique({
      where: { id: dto.toStageId },
    });
    if (!targetStage || targetStage.pipelineId !== card.pipelineId) {
      throw new BadRequestException('toStageId fora desse pipeline');
    }

    const fromStageId = card.stageId;
    const fromIndex = card.order;
    const sameStage = fromStageId === dto.toStageId;

    let newStatus: CardStatus = card.status;
    let newClosedAt = card.closedAt;
    if (targetStage.type === 'WON') {
      newStatus = CardStatus.WON;
      newClosedAt = newClosedAt ?? new Date();
    } else if (targetStage.type === 'LOST') {
      newStatus = CardStatus.LOST;
      newClosedAt = newClosedAt ?? new Date();
    } else {
      newStatus = CardStatus.OPEN;
      newClosedAt = null;
    }

    await this.prisma.$transaction(async (tx) => {
      if (sameStage) {
        // Reorder within the same column.
        if (fromIndex === dto.toIndex) return;
        if (fromIndex < dto.toIndex) {
          await tx.card.updateMany({
            where: {
              pipelineId: card.pipelineId,
              stageId: fromStageId,
              order: { gt: fromIndex, lte: dto.toIndex },
            },
            data: { order: { decrement: 1 } },
          });
        } else {
          await tx.card.updateMany({
            where: {
              pipelineId: card.pipelineId,
              stageId: fromStageId,
              order: { gte: dto.toIndex, lt: fromIndex },
            },
            data: { order: { increment: 1 } },
          });
        }
      } else {
        // Close the gap in source stage.
        await tx.card.updateMany({
          where: {
            pipelineId: card.pipelineId,
            stageId: fromStageId,
            order: { gt: fromIndex },
          },
          data: { order: { decrement: 1 } },
        });
        // Open a slot in target stage.
        await tx.card.updateMany({
          where: {
            pipelineId: card.pipelineId,
            stageId: dto.toStageId,
            order: { gte: dto.toIndex },
          },
          data: { order: { increment: 1 } },
        });
      }

      await tx.card.update({
        where: { id: cardId },
        data: {
          stageId: dto.toStageId,
          order: dto.toIndex,
          status: newStatus,
          closedAt: newClosedAt,
        },
      });
    });

    this.realtime.emitToOrg(organizationId, 'card:moved', {
      cardId,
      pipelineId: card.pipelineId,
      fromStageId,
      toStageId: dto.toStageId,
      toIndex: dto.toIndex,
      status: newStatus,
    });

    return this.prisma.card.findUnique({
      where: { id: cardId },
      include: CARD_INCLUDE,
    });
  }

  /**
   * Lista todos os cards (pipelines) em que uma conversa está. Usado pela
   * UI da inbox pra mostrar/editar/remover a conversa de pipelines direto
   * do header da conversa (sem precisar abrir o kanban).
   */
  async listCardsByConversation(
    conversationId: string,
    organizationId: string,
  ) {
    return this.prisma.card.findMany({
      where: { conversationId, organizationId },
      orderBy: { createdAt: 'asc' },
      include: {
        pipeline: {
          select: {
            id: true,
            name: true,
            color: true,
            icon: true,
            archived: true,
          },
        },
        stage: {
          select: { id: true, name: true, color: true, type: true, order: true },
        },
      },
    });
  }

  async getCardTimeline(cardId: string, organizationId: string) {
    const card = await this.prisma.card.findFirst({
      where: { id: cardId, organizationId },
      include: {
        pipeline: { select: { id: true, name: true, color: true, icon: true } },
        stage: { select: { id: true, name: true, color: true, type: true } },
        contact: { select: { id: true, name: true, phone: true, email: true, avatarUrl: true } },
        conversation: {
          select: {
            id: true,
            channelId: true,
            createdAt: true,
            status: true,
            channel: { select: { id: true, name: true, type: true } },
          },
        },
        assignedTo: { select: { id: true, name: true, avatarUrl: true } },
      },
    });
    if (!card) throw new NotFoundException('Card not found');

    const relatedConversations = card.contactId
      ? await this.prisma.conversation.findMany({
          where: {
            organizationId,
            contactId: card.contactId,
            deletedAt: null,
          },
          select: {
            id: true,
            channel: { select: { id: true, name: true, type: true } },
            status: true,
            createdAt: true,
          },
          orderBy: { lastMessageAt: 'desc' },
          take: 10,
        })
      : card.conversation
        ? [card.conversation]
        : [];

    const conversationIds = Array.from(
      new Set([
        ...(card.conversationId ? [card.conversationId] : []),
        ...relatedConversations.map((conversation) => conversation.id),
      ]),
    );

    const [
      messages,
      tasks,
      auditLogs,
      broadcasts,
      siblingCards,
    ] = await Promise.all([
      conversationIds.length
        ? this.prisma.message.findMany({
            where: { conversationId: { in: conversationIds } },
            select: {
              id: true,
              conversationId: true,
              direction: true,
              type: true,
              content: true,
              status: true,
              senderName: true,
              createdAt: true,
              sentAt: true,
              deliveredAt: true,
              readAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 40,
          })
        : Promise.resolve([]),
      this.prisma.crmTask.findMany({
        where: {
          organizationId,
          OR: [
            { cardId: card.id },
            ...(card.contactId ? [{ contactId: card.contactId }] : []),
            ...(card.conversationId ? [{ conversationId: card.conversationId }] : []),
          ],
        },
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueAt: true,
          completedAt: true,
          canceledAt: true,
          createdAt: true,
          assignedTo: { select: { id: true, name: true, avatarUrl: true } },
          createdBy: { select: { id: true, name: true, avatarUrl: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      conversationIds.length
        ? this.prisma.conversationAuditLog.findMany({
            where: { conversationId: { in: conversationIds } },
            select: {
              id: true,
              conversationId: true,
              action: true,
              fromValue: true,
              toValue: true,
              metadata: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          })
        : Promise.resolve([]),
      card.contactId
        ? this.prisma.broadcastRecipient.findMany({
            where: { organizationId, contactId: card.contactId },
            select: {
              id: true,
              status: true,
              errorMessage: true,
              queuedAt: true,
              sentAt: true,
              deliveredAt: true,
              readAt: true,
              failedAt: true,
              createdAt: true,
              campaign: {
                select: {
                  id: true,
                  name: true,
                  templateName: true,
                  status: true,
                  createdAt: true,
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          })
        : Promise.resolve([]),
      card.contactId
        ? this.prisma.card.findMany({
            where: { organizationId, contactId: card.contactId },
            select: {
              id: true,
              title: true,
              status: true,
              createdAt: true,
              updatedAt: true,
              pipeline: { select: { id: true, name: true } },
              stage: { select: { id: true, name: true, type: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          })
        : Promise.resolve([]),
    ]);

    const events: Array<{
      id: string;
      type: string;
      title: string;
      description: string | null;
      occurredAt: Date;
      tone: 'default' | 'success' | 'warning' | 'danger' | 'info';
      metadata?: Record<string, any>;
    }> = [];

    events.push({
      id: `card:${card.id}:created`,
      type: 'card_created',
      title: 'Lead entrou no pipeline',
      description: `${card.pipeline.name} · ${card.stage.name}`,
      occurredAt: card.createdAt,
      tone: 'info',
      metadata: { cardId: card.id, pipelineId: card.pipelineId, stageId: card.stageId },
    });

    for (const sibling of siblingCards) {
      if (sibling.id === card.id) continue;
      events.push({
        id: `card:${sibling.id}:created`,
        type: 'related_card',
        title: `Card em ${sibling.pipeline.name}`,
        description: `${sibling.title} · ${sibling.stage.name}`,
        occurredAt: sibling.createdAt,
        tone: sibling.status === 'WON' ? 'success' : sibling.status === 'LOST' ? 'danger' : 'default',
        metadata: { cardId: sibling.id },
      });
    }

    for (const task of tasks) {
      events.push({
        id: `task:${task.id}:created`,
        type: 'task_created',
        title: `Tarefa: ${task.title}`,
        description: `${task.assignedTo.name} · vence ${task.dueAt.toISOString()}`,
        occurredAt: task.createdAt,
        tone: task.status === 'CANCELED' ? 'warning' : task.status === 'DONE' ? 'success' : 'default',
        metadata: {
          taskId: task.id,
          status: task.status,
          priority: task.priority,
          dueAt: task.dueAt,
          assigneeId: task.assignedTo.id,
        },
      });
      if (task.completedAt) {
        events.push({
          id: `task:${task.id}:completed`,
          type: 'task_completed',
          title: `Tarefa concluída: ${task.title}`,
          description: task.assignedTo.name,
          occurredAt: task.completedAt,
          tone: 'success',
          metadata: { taskId: task.id },
        });
      }
      if (task.canceledAt) {
        events.push({
          id: `task:${task.id}:canceled`,
          type: 'task_canceled',
          title: `Tarefa cancelada: ${task.title}`,
          description: task.assignedTo.name,
          occurredAt: task.canceledAt,
          tone: 'warning',
          metadata: { taskId: task.id },
        });
      }
    }

    for (const message of messages) {
      const text = this.messagePreview(message.content);
      events.push({
        id: `message:${message.id}`,
        type: 'message',
        title: message.direction === 'INBOUND' ? 'Mensagem recebida' : 'Mensagem enviada',
        description: text || message.type,
        occurredAt: message.createdAt,
        tone: message.direction === 'INBOUND' ? 'default' : 'info',
        metadata: {
          messageId: message.id,
          conversationId: message.conversationId,
          direction: message.direction,
          status: message.status,
          type: message.type,
        },
      });
    }

    for (const audit of auditLogs) {
      events.push({
        id: `audit:${audit.id}`,
        type: 'conversation_audit',
        title: this.auditTitle(audit.action),
        description:
          audit.fromValue || audit.toValue
            ? `${audit.fromValue ?? 'vazio'} → ${audit.toValue ?? 'vazio'}`
            : null,
        occurredAt: audit.createdAt,
        tone: 'default',
        metadata: {
          conversationId: audit.conversationId,
          action: audit.action,
          metadata: audit.metadata,
        },
      });
    }

    for (const recipient of broadcasts) {
      const occurredAt =
        recipient.readAt ??
        recipient.deliveredAt ??
        recipient.sentAt ??
        recipient.failedAt ??
        recipient.queuedAt ??
        recipient.createdAt;
      events.push({
        id: `broadcast:${recipient.id}`,
        type: 'broadcast',
        title: `Broadcast: ${recipient.campaign.name}`,
        description:
          recipient.errorMessage ??
          `${recipient.campaign.templateName} · ${recipient.status}`,
        occurredAt,
        tone:
          recipient.status === 'FAILED'
            ? 'danger'
            : recipient.status === 'READ' || recipient.status === 'DELIVERED'
              ? 'success'
              : 'info',
        metadata: {
          campaignId: recipient.campaign.id,
          recipientId: recipient.id,
          status: recipient.status,
        },
      });
    }

    events.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

    return {
      card: {
        id: card.id,
        title: card.title,
        status: card.status,
        pipeline: card.pipeline,
        stage: card.stage,
        assignedTo: card.assignedTo,
      },
      contact: card.contact,
      conversations: relatedConversations,
      events: events.slice(0, 80),
    };
  }

  // ─── helpers ───────────────────────────────────

  private async assertPipeline(id: string, organizationId: string) {
    const p = await this.prisma.pipeline.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Pipeline not found');
    if (p.organizationId !== organizationId) throw new ForbiddenException();
    return p;
  }

  private async assertCardOwnership(cardId: string, organizationId: string) {
    const card = await this.prisma.card.findUnique({ where: { id: cardId } });
    if (!card || card.organizationId !== organizationId) {
      throw new NotFoundException('Card not found');
    }
    return card;
  }

  /**
   * value = valueOverride quando setado; senão a soma dos itens (0 se vazio).
   * Só é chamado em mutações de item/override — cards que nunca tiveram itens
   * nem override não passam por aqui, então o valor manual fica preservado.
   * Soma em centavos inteiros pra não acumular erro de float.
   */
  private async recalcCardValue(
    tx: Prisma.TransactionClient,
    cardId: string,
  ): Promise<void> {
    const card = await tx.card.findUnique({
      where: { id: cardId },
      select: { valueOverride: true },
    });
    if (!card) return;
    if (card.valueOverride != null) {
      await tx.card.update({
        where: { id: cardId },
        data: { value: card.valueOverride },
      });
      return;
    }
    const items = await tx.cardItem.findMany({
      where: { cardId },
      select: { unitAmountSnapshot: true, quantity: true },
    });
    const totalCents = items.reduce(
      (acc, it) =>
        acc + Math.round(Number(it.unitAmountSnapshot) * 100) * it.quantity,
      0,
    );
    await tx.card.update({
      where: { id: cardId },
      data: { value: totalCents / 100 },
    });
  }

  private async emitCardUpdated(organizationId: string, cardId: string) {
    const card = await this.prisma.card.findUnique({
      where: { id: cardId },
      include: CARD_INCLUDE,
    });
    this.realtime.emitToOrg(organizationId, 'card:updated', { card });
    return card;
  }

  private messagePreview(content: Prisma.JsonValue) {
    const record = content && typeof content === 'object' && !Array.isArray(content)
      ? (content as Record<string, any>)
      : {};
    const candidates = [
      record.text,
      record.caption,
      record.body,
      record.template?.name,
      record.name,
    ];
    const text = candidates.find((item) => typeof item === 'string' && item.trim());
    if (text) return text.trim().slice(0, 240);
    if (record.mediaUrl) return 'Mídia enviada';
    if (record.location) return 'Localização';
    return null;
  }

  private auditTitle(action: string) {
    const labels: Record<string, string> = {
      assigned: 'Responsável alterado',
      status_changed: 'Status da conversa alterado',
      tag_added: 'Tag adicionada',
      tag_removed: 'Tag removida',
      note_added: 'Nota interna adicionada',
      closed: 'Conversa encerrada',
      reopened: 'Conversa reaberta',
    };
    return labels[action] ?? action.replace(/_/g, ' ');
  }
}
