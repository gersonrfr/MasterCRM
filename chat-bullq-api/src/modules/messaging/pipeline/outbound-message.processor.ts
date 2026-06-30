import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  BroadcastCampaignStatus,
  BroadcastRecipientStatus,
  MessageStatus,
} from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { ChannelAdapterRegistry } from '../../channel-hub/channel-adapter.registry';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { NormalizedOutboundMessage } from '../../channel-hub/ports/types';
import { IdempotencyService } from './idempotency.service';

interface OutboundJobData {
  messageId: string;
  channelId: string;
  contactExternalId: string;
  message: NormalizedOutboundMessage;
}

@Processor('outbound-messages', { concurrency: 5 })
export class OutboundMessageProcessor extends WorkerHost {
  private readonly logger = new Logger(OutboundMessageProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapterRegistry: ChannelAdapterRegistry,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly idempotency: IdempotencyService,
  ) {
    super();
  }

  async process(job: Job<OutboundJobData>): Promise<any> {
    const { messageId, channelId, contactExternalId, message } = job.data;

    const channel = await this.prisma.channel.findUniqueOrThrow({
      where: { id: channelId },
    });

    const adapter = this.adapterRegistry.getOutbound(channel.type);
    const messageRow = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { metadata: true },
    });
    const existingMetadata = safeJsonObject(messageRow?.metadata);

    // Humanize: if this message was sent by an AI agent, simulate typing
    // delay proportional to text length before actually sending. Customers
    // perceive instant replies as bot-like; a 2-4s "typing..." gap with the
    // typing indicator on feels like a real person on the other side.
    await this.simulateTypingIfAiMessage({
      messageId,
      channel,
      contactExternalId,
      message,
      adapter,
    });

    try {
      const result = await adapter.sendMessage(
        channel,
        contactExternalId,
        message,
      );

      // Persist externalId FIRST, then mark idempotency so that a subsequent
      // echo webhook for the same externalId is recognised as a duplicate
      // instead of creating a phantom row.
      let updated;
      try {
        updated = await this.prisma.message.update({
          where: { id: messageId },
          data: {
            status: MessageStatus.SENT,
            externalId: result.externalId || null,
            sentAt: new Date(),
            metadata: {
              ...existingMetadata,
              providerResponse: safeJson(result.providerResponse),
            },
          },
        });
      } catch (err: any) {
        if (err?.code === 'P2002' && result.externalId) {
          // A webhook echo raced us and already inserted a row with this
          // externalId. Merge: delete our QUEUED placeholder and reuse the
          // echo row so there is a single source-of-truth.
          this.logger.warn(
            `Outbound echo race on ${result.externalId} — merging into existing row`,
          );
          const placeholder = await this.prisma.message.findUnique({
            where: { id: messageId },
          });
          const echoRow = await this.prisma.message.findFirst({
            where: {
              externalId: result.externalId,
              id: { not: messageId },
            },
          });
          if (echoRow && placeholder) {
            // Copy senderId + content from placeholder to echo row. Echo has
            // no sender, and for media messages the echo's content lacks the
            // playable mediaUrl (WhatsApp echoes an encrypted .enc CDN URL
            // that browsers cannot decrypt). Our placeholder already has the
            // locally-hosted URL we uploaded — that is the authoritative one.
            const patch: Record<string, any> = {};
            if (placeholder.senderId && !echoRow.senderId) {
              patch.senderId = placeholder.senderId;
            }
            const placeholderContent = placeholder.content as any;
            if (placeholderContent?.mediaUrl) {
              patch.content = placeholderContent;
            }
            patch.metadata = {
              ...safeJsonObject(echoRow.metadata),
              ...existingMetadata,
              providerResponse: safeJson(result.providerResponse),
            };
            if (Object.keys(patch).length > 0) {
              await this.prisma.message.update({
                where: { id: echoRow.id },
                data: patch,
              });
            }
            await this.prisma.message
              .delete({ where: { id: messageId } })
              .catch(() => undefined);
            updated = await this.prisma.message.findUniqueOrThrow({
              where: { id: echoRow.id },
            });
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }

      if (result.externalId) {
        await this.idempotency.markProcessed(result.externalId, channelId);
      }

      this.emitStatusUpdate(updated.conversationId, updated.id, MessageStatus.SENT);
      await this.syncBroadcastRecipient(
        updated.id,
        existingMetadata,
        MessageStatus.SENT,
      );
      this.realtimeGateway.emitToChannel(channel.id, 'message:new', {
        message: updated,
        conversationId: updated.conversationId,
      });
      // Também pra room da conversa: quem está com o chat aberto entra em
      // conv:<id>, não necessariamente em channel:<id>. No echo de mídia o
      // id da mensagem pode ter trocado (placeholder deletado), então o
      // message:status sozinho não basta — o front precisa do objeto inteiro.
      this.realtimeGateway.emitToConversation(updated.conversationId, 'message:new', {
        message: updated,
        conversationId: updated.conversationId,
      });
      this.logger.log(
        `Outbound sent: msg=${updated.id} externalId=${result.externalId}`,
      );

      return { success: true, externalId: result.externalId };
    } catch (error: any) {
      this.logger.error(
        `Outbound failed: msg=${messageId} - ${error.message}`,
      );
      const updated = await this.prisma.message.update({
        where: { id: messageId },
        data: {
          status: MessageStatus.FAILED,
          failedReason: error.message?.slice?.(0, 500) ?? String(error),
        },
      });
      if (this.isFinalJobAttempt(job)) {
        await this.syncBroadcastRecipient(
          updated.id,
          existingMetadata,
          MessageStatus.FAILED,
          error.message?.slice?.(0, 500) ?? String(error),
        );
      }

      this.emitStatusUpdate(
        updated.conversationId,
        messageId,
        MessageStatus.FAILED,
      );
      throw error;
    }
  }

  private emitStatusUpdate(
    conversationId: string,
    messageId: string,
    status: MessageStatus,
  ) {
    const payload = { messageId, status, conversationId };
    this.realtimeGateway.emitToConversation(
      conversationId,
      'message:status',
      payload,
    );
  }

  private async syncBroadcastRecipient(
    messageId: string,
    metadata: Record<string, any>,
    messageStatus: MessageStatus,
    errorMessage?: string,
  ) {
    const recipientId = metadata.broadcastRecipientId;
    if (typeof recipientId !== 'string' || !recipientId) return;

    const nextStatus = this.toBroadcastStatus(messageStatus);
    if (!nextStatus) return;

    const recipient = await this.prisma.broadcastRecipient.findUnique({
      where: { id: recipientId },
    });
    if (!recipient) return;
    if (
      this.broadcastStatusRank(recipient.status) >
        this.broadcastStatusRank(nextStatus) &&
      !this.isBroadcastFailureRecovery(
        recipient.status,
        nextStatus,
        recipient.messageId,
        messageId,
      )
    ) {
      return;
    }

    const now = new Date();
    await this.prisma.broadcastRecipient.update({
      where: { id: recipient.id },
      data: {
        messageId,
        status: nextStatus,
        ...(nextStatus === BroadcastRecipientStatus.SENT
          ? { sentAt: now }
          : {}),
        ...(nextStatus === BroadcastRecipientStatus.FAILED
          ? { failedAt: now, errorMessage: errorMessage ?? null }
          : {}),
      },
    });
    await this.recomputeBroadcastCounts(recipient.campaignId);
  }

  private toBroadcastStatus(status: MessageStatus) {
    if (status === MessageStatus.SENT) return BroadcastRecipientStatus.SENT;
    if (status === MessageStatus.DELIVERED) {
      return BroadcastRecipientStatus.DELIVERED;
    }
    if (status === MessageStatus.READ) return BroadcastRecipientStatus.READ;
    if (status === MessageStatus.FAILED) return BroadcastRecipientStatus.FAILED;
    return null;
  }

  private broadcastStatusRank(status: BroadcastRecipientStatus) {
    const order: Record<BroadcastRecipientStatus, number> = {
      [BroadcastRecipientStatus.PENDING]: 0,
      [BroadcastRecipientStatus.QUEUED]: 1,
      [BroadcastRecipientStatus.SENT]: 2,
      [BroadcastRecipientStatus.DELIVERED]: 3,
      [BroadcastRecipientStatus.READ]: 4,
      [BroadcastRecipientStatus.FAILED]: 5,
      [BroadcastRecipientStatus.SKIPPED]: 5,
    };
    return order[status] ?? 0;
  }

  private isFinalJobAttempt(job: Job) {
    const attempts =
      typeof job.opts.attempts === 'number' && Number.isFinite(job.opts.attempts)
        ? job.opts.attempts
        : 1;
    return job.attemptsMade + 1 >= attempts;
  }

  private isBroadcastFailureRecovery(
    currentStatus: BroadcastRecipientStatus,
    nextStatus: BroadcastRecipientStatus,
    currentMessageId: string | null,
    nextMessageId: string,
  ) {
    if (currentStatus !== BroadcastRecipientStatus.FAILED) return false;
    if (currentMessageId && currentMessageId !== nextMessageId) return false;
    const recoveryStatuses: BroadcastRecipientStatus[] = [
      BroadcastRecipientStatus.SENT,
      BroadcastRecipientStatus.DELIVERED,
      BroadcastRecipientStatus.READ,
    ];
    return recoveryStatuses.includes(nextStatus);
  }

  private async recomputeBroadcastCounts(campaignId: string) {
    const campaign = await this.prisma.broadcastCampaign.findUnique({
      where: { id: campaignId },
      select: { status: true, completedAt: true, audience: true },
    });
    if (!campaign) return;

    const grouped = await this.prisma.broadcastRecipient.groupBy({
      by: ['status'],
      where: { campaignId },
      _count: { _all: true },
    });
    const count = (status: BroadcastRecipientStatus) =>
      grouped.find((item) => item.status === status)?._count._all ?? 0;
    const sentCount =
      count(BroadcastRecipientStatus.SENT) +
      count(BroadcastRecipientStatus.DELIVERED) +
      count(BroadcastRecipientStatus.READ);
    const failedCount = count(BroadcastRecipientStatus.FAILED);
    const skippedCount = count(BroadcastRecipientStatus.SKIPPED);
    const queuedCount =
      count(BroadcastRecipientStatus.PENDING) +
      count(BroadcastRecipientStatus.QUEUED);
    const totalCount =
      sentCount + failedCount + skippedCount + queuedCount;
    const isDone = totalCount > 0 && queuedCount === 0;
    const threshold = this.pauseThreshold(campaign.audience);
    const processed = sentCount + failedCount;
    const shouldPause =
      threshold !== null &&
      campaign.status !== BroadcastCampaignStatus.CANCELLED &&
      campaign.status !== BroadcastCampaignStatus.COMPLETED &&
      processed >= 10 &&
      failedCount >= 3 &&
      Math.round((failedCount / processed) * 100) >= threshold;

    if (shouldPause) {
      await this.prisma.broadcastRecipient.updateMany({
        where: {
          campaignId,
          status: {
            in: [
              BroadcastRecipientStatus.PENDING,
              BroadcastRecipientStatus.QUEUED,
            ],
          },
        },
        data: {
          status: BroadcastRecipientStatus.SKIPPED,
          errorMessage: `Campanha pausada automaticamente: taxa de falha acima de ${threshold}%.`,
        },
      });
      await this.prisma.broadcastCampaign.update({
        where: { id: campaignId },
        data: {
          totalCount,
          queuedCount: 0,
          sentCount,
          failedCount,
          skippedCount: skippedCount + queuedCount,
          status: BroadcastCampaignStatus.FAILED,
          completedAt: campaign.completedAt ?? new Date(),
        },
      });
      return;
    }

    await this.prisma.broadcastCampaign.update({
      where: { id: campaignId },
      data: {
        totalCount,
        queuedCount,
        sentCount,
        failedCount,
        skippedCount,
        ...(isDone &&
        campaign.status !== BroadcastCampaignStatus.CANCELLED &&
        campaign.status !== BroadcastCampaignStatus.FAILED
          ? {
              status: BroadcastCampaignStatus.COMPLETED,
              completedAt: campaign.completedAt ?? new Date(),
            }
          : {}),
      },
    });
  }

  private pauseThreshold(audience: unknown) {
    const record =
      audience && typeof audience === 'object' && !Array.isArray(audience)
        ? (audience as Record<string, any>)
        : null;
    const policy =
      record?.deliveryPolicy &&
      typeof record.deliveryPolicy === 'object' &&
      !Array.isArray(record.deliveryPolicy)
        ? (record.deliveryPolicy as Record<string, any>)
        : null;
    const value = Number(policy?.pauseOnFailureRatePercent);
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.max(1, Math.min(100, Math.floor(value)));
  }

  /**
   * Pre-send humanization for AI replies: turn on the typing indicator on
   * the customer's chat and wait for a delay proportional to how long a
   * human would actually take to type the message.
   *
   * Only runs for messages flagged as coming from an AI agent — handled by
   * checking message.metadata.aiAgentId. Manual operator replies and
   * webhook echoes are sent immediately, no fake typing.
   *
   * Delay model: 900ms base + 28ms/char, clamped to [1000, 6000]ms.
   * For a 12-char "opa, beleza!" → ~1.2s. For a 100-char message → ~3.7s.
   * Caps at 6s so the customer never feels the bot froze.
   */
  private async simulateTypingIfAiMessage(args: {
    messageId: string;
    channel: { id: string; type: any };
    contactExternalId: string;
    message: NormalizedOutboundMessage;
    adapter: any;
  }): Promise<void> {
    try {
      const row = await this.prisma.message.findUnique({
        where: { id: args.messageId },
        select: { metadata: true, conversationId: true },
      });
      const aiAgentId = (row?.metadata as any)?.aiAgentId;
      if (!aiAgentId) return; // not an AI message, send immediately

      const text = (args.message?.content as any)?.text ?? '';
      if (typeof text !== 'string' || text.length === 0) return;

      const delayMs = Math.min(
        6000,
        Math.max(1000, 900 + text.length * 28),
      );

      // Fire typing indicator on the underlying channel (WhatsApp/IG).
      // Don't await — start typing AND start counting delay in parallel.
      args.adapter
        .sendTypingIndicator(args.channel, args.contactExternalId)
        .catch((err: any) =>
          this.logger.warn(`Typing indicator failed: ${err?.message ?? err}`),
        );

      // Notify the in-app UI (Hoppe) that the agent is "typing".
      if (row?.conversationId) {
        this.realtimeGateway.emitToConversation(
          row.conversationId,
          'agent:typing',
          { conversationId: row.conversationId, agentId: aiAgentId },
        );
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    } catch (err: any) {
      // Never let humanization break sending.
      this.logger.warn(`simulateTyping failed: ${err?.message ?? err}`);
    }
  }
}

function safeJson(value: unknown): any {
  try {
    return JSON.parse(JSON.stringify(value ?? null));
  } catch {
    return null;
  }
}

function safeJsonObject(value: unknown): Record<string, any> {
  const json = safeJson(value);
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
  return json;
}
