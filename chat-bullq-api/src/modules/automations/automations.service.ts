import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Automation,
  AutomationTrigger,
  MessageDirection,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AutomationsValidator } from './automations.validator';
import { ConditionsEvaluator } from './engine/conditions-evaluator';
import {
  CreateAutomationDto,
  SimulateAutomationDto,
  UpdateAutomationDto,
} from './dto/automation.dto';
import { ActionRegistryService } from './actions/action-registry.service';
import { ACTION_TYPES, isActionType } from './actions/action.types';
import { FIELDS_BY_TRIGGER } from './engine/conditions-evaluator';
import { AutomationEventPayload } from './automations.types';

const MAX_AUTOMATIONS_PER_ORG = 100;

export interface AutomationSimulationLead {
  id: string;
  label: string;
  detail: string;
  cardId: string | null;
  contactId: string | null;
  conversationId: string | null;
  channelId: string | null;
  channelName: string | null;
}

@Injectable()
export class AutomationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly validator: AutomationsValidator,
    private readonly evaluator: ConditionsEvaluator,
    private readonly registry: ActionRegistryService,
  ) {}

  // ─── CRUD ────────────────────────────────────────────────────────

  async list(organizationId: string) {
    return this.prisma.automation.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async findOne(id: string, organizationId: string): Promise<Automation> {
    const automation = await this.prisma.automation.findFirst({
      where: { id, organizationId, deletedAt: null },
    });
    if (!automation) {
      throw new NotFoundException('Automation not found');
    }
    return automation;
  }

  async create(
    organizationId: string,
    actorId: string,
    dto: CreateAutomationDto,
  ) {
    const count = await this.prisma.automation.count({
      where: { organizationId, deletedAt: null },
    });
    if (count >= MAX_AUTOMATIONS_PER_ORG) {
      throw new ForbiddenException(
        `Workspace has reached the limit of ${MAX_AUTOMATIONS_PER_ORG} automations`,
      );
    }
    const conditions = this.validator.validateConditions(
      dto.trigger,
      dto.conditions,
    );
    const actions = this.validator.validateActions(dto.actions);

    return this.prisma.automation.create({
      data: {
        organizationId,
        name: dto.name,
        description: dto.description ?? null,
        trigger: dto.trigger,
        conditions: conditions as unknown as Prisma.InputJsonValue,
        actions: actions as unknown as Prisma.InputJsonValue,
        enabled: dto.enabled ?? false,
        actorId,
        priority: dto.priority ?? 0,
        rateLimitPerMinute: dto.rateLimitPerMinute ?? 10,
      },
    });
  }

  async update(
    id: string,
    organizationId: string,
    dto: UpdateAutomationDto,
  ) {
    const existing = await this.findOne(id, organizationId);

    // Trigger change requires re-validating conditions against the new
    // field set. We push everything through the validator pipeline.
    const trigger = dto.trigger ?? existing.trigger;
    const data: Prisma.AutomationUpdateInput = {};

    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.rateLimitPerMinute !== undefined) {
      data.rateLimitPerMinute = dto.rateLimitPerMinute;
    }
    if (dto.trigger !== undefined) data.trigger = dto.trigger;

    if (dto.conditions !== undefined || dto.trigger !== undefined) {
      const condRaw = dto.conditions ?? existing.conditions;
      const conditions = this.validator.validateConditions(trigger, condRaw);
      data.conditions = conditions as unknown as Prisma.InputJsonValue;
    }

    if (dto.actions !== undefined) {
      const actions = this.validator.validateActions(dto.actions);
      data.actions = actions as unknown as Prisma.InputJsonValue;
    }

    if (dto.enabled !== undefined) {
      data.enabled = dto.enabled;
      // Re-enabling clears auto-pause state (user acknowledged the issue
      // and is opting back in). Without this, an auto-paused regra stays
      // paused even after being toggled on.
      if (dto.enabled) {
        data.consecutiveFailures = 0;
        data.autoPausedAt = null;
        data.autoPausedReason = null;
      }
    }

    return this.prisma.automation.update({
      where: { id },
      data,
    });
  }

  async remove(id: string, organizationId: string) {
    await this.findOne(id, organizationId);
    return this.prisma.automation.update({
      where: { id },
      data: { deletedAt: new Date(), enabled: false },
    });
  }

  async toggle(id: string, organizationId: string, enabled: boolean) {
    return this.update(id, organizationId, { enabled });
  }

  // ─── Meta — UI form scaffolding ──────────────────────────────────

  getMeta() {
    const triggers = Object.values(AutomationTrigger).map((t) => ({
      value: t,
      fields: Object.keys(FIELDS_BY_TRIGGER[t] ?? {}),
    }));
    const actions = this.registry.all().map((h) => ({
      type: h.type,
      continueOnErrorDefault: h.continueOnErrorDefault,
    }));
    return {
      triggers,
      actions: ACTION_TYPES.map((type) => ({
        type,
        ...(actions.find((a) => a.type === type) ?? {}),
      })),
      operators: [
        'equals',
        'not_equals',
        'contains',
        'not_contains',
        'in',
        'not_in',
        'is_set',
        'is_not_set',
      ],
    };
  }

  // ─── Dry run — evaluate against a mock payload, NO execution ─────

  async dryRun(
    id: string,
    organizationId: string,
    payload: Record<string, unknown>,
  ) {
    const automation = await this.findOne(id, organizationId);
    const matched = this.evaluator.evaluate(
      automation.trigger,
      automation.conditions as unknown,
      payload as unknown as AutomationEventPayload,
    );
    return {
      matched,
      conditions: automation.conditions,
      actions: automation.actions,
      // We deliberately do NOT execute actions here — dry-run is a
      // condition check only. Adding "would do X" simulation would
      // require running each handler in a no-side-effect mode, which is
      // a bigger feature than what users actually need to validate
      // their condition logic.
    };
  }

  async listSimulationLeads(organizationId: string) {
    const [cards, conversations] = await Promise.all([
      this.prisma.card.findMany({
        where: { organizationId, status: 'OPEN' },
        orderBy: { updatedAt: 'desc' },
        take: 40,
        include: {
          contact: { select: { id: true, name: true, phone: true } },
          conversation: {
            select: {
              id: true,
              contactId: true,
              status: true,
              channelId: true,
              channel: { select: { id: true, name: true, type: true } },
            },
          },
          pipeline: { select: { id: true, name: true } },
          stage: { select: { id: true, name: true } },
        },
      }),
      this.prisma.conversation.findMany({
        where: { organizationId, deletedAt: null },
        orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
        take: 40,
        include: {
          contact: { select: { id: true, name: true, phone: true } },
          channel: { select: { id: true, name: true, type: true } },
        },
      }),
    ]);

    const seen = new Set<string>();
    const items: AutomationSimulationLead[] = [];
    for (const card of cards) {
      const key = `card:${card.id}`;
      seen.add(key);
      items.push({
        id: key,
        label:
          card.contact?.name ||
          card.contact?.phone ||
          card.title ||
          'Lead sem nome',
        detail: `${card.pipeline.name} · ${card.stage.name}`,
        cardId: card.id,
        contactId: card.contactId ?? card.conversation?.contactId ?? null,
        conversationId: card.conversationId,
        channelId: card.conversation?.channelId ?? null,
        channelName: card.conversation?.channel?.name ?? null,
      });
    }
    for (const conversation of conversations) {
      const key = `conversation:${conversation.id}`;
      if (seen.has(key)) continue;
      items.push({
        id: key,
        label:
          conversation.contact.name ||
          conversation.contact.phone ||
          'Lead sem nome',
        detail: `${conversation.channel.name} · ${conversation.status}`,
        cardId: null,
        contactId: conversation.contactId,
        conversationId: conversation.id,
        channelId: conversation.channelId,
        channelName: conversation.channel.name,
      });
    }

    return items.slice(0, 60);
  }

  async simulate(
    id: string,
    organizationId: string,
    dto: SimulateAutomationDto,
  ) {
    const automation = await this.findOne(id, organizationId);
    const payload = await this.buildSimulationPayload(
      automation.trigger,
      organizationId,
      dto,
    );
    const conditions = this.evaluator.explain(
      automation.trigger,
      automation.conditions as unknown,
      payload as AutomationEventPayload,
    );
    const actions = this.actionPreview(automation.actions);

    return {
      matched: conditions.matched,
      trigger: automation.trigger,
      payload,
      conditions,
      actions,
    };
  }

  private async buildSimulationPayload(
    trigger: AutomationTrigger,
    organizationId: string,
    dto: SimulateAutomationDto,
  ): Promise<AutomationEventPayload> {
    const context = await this.resolveSimulationContext(organizationId, dto);
    const base = {
      organizationId,
      contactId: context.contactId,
      conversationId: context.conversationId,
      channelId: dto.channelId || context.channelId,
      actorId: context.assignedToId ?? undefined,
    };

    if (trigger === AutomationTrigger.MESSAGE_RECEIVED) {
      const latestInbound = context.conversationId
        ? await this.prisma.message.findFirst({
            where: {
              conversationId: context.conversationId,
              direction: MessageDirection.INBOUND,
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, type: true, content: true },
          })
        : null;
      const body =
        dto.body ??
        this.messageBody(latestInbound?.content) ??
        'Mensagem de teste';
      return {
        ...base,
        conversationId: context.conversationId,
        channelId: dto.channelId || context.channelId,
        messageId: latestInbound?.id ?? 'simulation-message',
        body,
        type: dto.messageType || latestInbound?.type || 'TEXT',
        hasAttachment:
          dto.messageType && dto.messageType !== 'TEXT'
            ? true
            : latestInbound
              ? latestInbound.type !== 'TEXT'
              : false,
        isFromCustomer: true,
      };
    }

    if (
      trigger === AutomationTrigger.TAG_ADDED ||
      trigger === AutomationTrigger.TAG_REMOVED
    ) {
      const tagId = dto.tagId ?? (await this.firstTagId(organizationId, context));
      if (!tagId) {
        throw new BadRequestException(
          'Selecione uma tag ou use um lead que já tenha tag.',
        );
      }
      return {
        ...base,
        tagId,
        target: dto.target ?? 'contact',
      };
    }

    if (trigger === AutomationTrigger.CONVERSATION_STATUS_CHANGED) {
      return {
        ...base,
        conversationId: context.conversationId,
        channelId: dto.channelId || context.channelId,
        fromStatus: dto.fromStatus ?? context.status ?? 'PENDING',
        toStatus: dto.toStatus ?? context.status ?? 'OPEN',
      };
    }

    if (trigger === AutomationTrigger.CONVERSATION_ASSIGNED) {
      const toAssigneeId =
        dto.toAssigneeId ??
        context.assignedToId ??
        (await this.firstMemberUserId(organizationId));
      if (!toAssigneeId) {
        throw new BadRequestException('Não há membro ativo para simular atribuição.');
      }
      return {
        ...base,
        conversationId: context.conversationId,
        channelId: dto.channelId || context.channelId,
        fromAssigneeId: dto.fromAssigneeId ?? null,
        toAssigneeId,
      };
    }

    throw new BadRequestException('Gatilho não suportado pelo simulador.');
  }

  private async resolveSimulationContext(
    organizationId: string,
    dto: SimulateAutomationDto,
  ) {
    if (dto.cardId) {
      const card = await this.prisma.card.findFirst({
        where: { id: dto.cardId, organizationId },
        include: {
          conversation: {
            select: {
              id: true,
              channelId: true,
              status: true,
              assignedToId: true,
              contactId: true,
            },
          },
        },
      });
      if (!card) throw new NotFoundException('Card not found');
      if (card.conversation) {
        return {
          contactId: card.contactId ?? card.conversation.contactId,
          conversationId: card.conversation.id,
          channelId: card.conversation.channelId,
          status: card.conversation.status,
          assignedToId: card.assignedToId ?? card.conversation.assignedToId,
        };
      }
      if (!card.contactId) {
        throw new BadRequestException('Card não tem contato vinculado.');
      }
      const conversation = await this.latestConversationForContact(
        organizationId,
        card.contactId,
      );
      return {
        contactId: card.contactId,
        conversationId: conversation.id,
        channelId: conversation.channelId,
        status: conversation.status,
        assignedToId: card.assignedToId ?? conversation.assignedToId,
      };
    }

    if (dto.conversationId) {
      const conversation = await this.prisma.conversation.findFirst({
        where: { id: dto.conversationId, organizationId, deletedAt: null },
        select: {
          id: true,
          contactId: true,
          channelId: true,
          status: true,
          assignedToId: true,
        },
      });
      if (!conversation) throw new NotFoundException('Conversation not found');
      return {
        contactId: conversation.contactId,
        conversationId: conversation.id,
        channelId: conversation.channelId,
        status: conversation.status,
        assignedToId: conversation.assignedToId,
      };
    }

    if (dto.contactId) {
      const conversation = await this.latestConversationForContact(
        organizationId,
        dto.contactId,
      );
      return {
        contactId: dto.contactId,
        conversationId: conversation.id,
        channelId: conversation.channelId,
        status: conversation.status,
        assignedToId: conversation.assignedToId,
      };
    }

    const conversation = await this.prisma.conversation.findFirst({
      where: { organizationId, deletedAt: null },
      orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      select: {
        id: true,
        contactId: true,
        channelId: true,
        status: true,
        assignedToId: true,
      },
    });
    if (!conversation) {
      throw new BadRequestException('Não há leads recentes para simular.');
    }
    return {
      contactId: conversation.contactId,
      conversationId: conversation.id,
      channelId: conversation.channelId,
      status: conversation.status,
      assignedToId: conversation.assignedToId,
    };
  }

  private async latestConversationForContact(
    organizationId: string,
    contactId: string,
  ) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { organizationId, contactId, deletedAt: null },
      orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      select: {
        id: true,
        channelId: true,
        status: true,
        assignedToId: true,
      },
    });
    if (!conversation) {
      throw new BadRequestException('Lead não tem conversa vinculada.');
    }
    return conversation;
  }

  private async firstTagId(
    organizationId: string,
    context: { contactId: string; conversationId: string },
  ) {
    const [contactTag, conversationTag, tag] = await Promise.all([
      this.prisma.contactTag.findFirst({
        where: { contactId: context.contactId },
        select: { tagId: true },
      }),
      this.prisma.conversationTag.findFirst({
        where: { conversationId: context.conversationId },
        select: { tagId: true },
      }),
      this.prisma.tag.findFirst({
        where: { organizationId },
        select: { id: true },
      }),
    ]);
    return contactTag?.tagId ?? conversationTag?.tagId ?? tag?.id ?? null;
  }

  private async firstMemberUserId(organizationId: string) {
    const member = await this.prisma.userOrganization.findFirst({
      where: { organizationId, user: { isActive: true } },
      select: { userId: true },
    });
    return member?.userId ?? null;
  }

  private messageBody(content: unknown) {
    const record =
      content && typeof content === 'object' && !Array.isArray(content)
        ? (content as Record<string, any>)
        : {};
    const text = record.text ?? record.caption ?? record.body;
    return typeof text === 'string' ? text : null;
  }

  private actionPreview(rawActions: unknown) {
    const actions = Array.isArray(rawActions) ? rawActions : [];
    return actions.map((action, index) => {
      const type = (action as any)?.type;
      const validType = isActionType(type);
      const handler = validType ? this.registry.get(type) : undefined;
      return {
        index,
        type: validType ? type : String(type ?? 'unknown'),
        params:
          (action as any)?.params &&
          typeof (action as any).params === 'object'
            ? (action as any).params
            : {},
        continueOnError:
          (action as any)?.continueOnError ?? handler?.continueOnErrorDefault ?? false,
        configured: !!handler,
      };
    });
  }
}
