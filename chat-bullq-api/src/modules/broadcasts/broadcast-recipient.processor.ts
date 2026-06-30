import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import {
  BroadcastCampaignStatus,
  BroadcastRecipientStatus,
  MessageContentType,
  MessageDirection,
  MessageStatus,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ConversationResolverService } from '../messaging/pipeline/conversation-resolver.service';
import { BROADCAST_QUEUE } from './broadcasts.service';

interface BroadcastJobData {
  campaignId: string;
  recipientId: string;
}

@Processor(BROADCAST_QUEUE, { concurrency: 1 })
export class BroadcastRecipientProcessor extends WorkerHost {
  private readonly logger = new Logger(BroadcastRecipientProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversationResolver: ConversationResolverService,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<BroadcastJobData>): Promise<any> {
    const { campaignId, recipientId } = job.data;
    const recipient = await this.prisma.broadcastRecipient.findUnique({
      where: { id: recipientId },
    });
    if (!recipient) return { skipped: 'missing_recipient' };

    const campaign = await this.prisma.broadcastCampaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) {
      await this.markSkipped(recipientId, 'Campanha não encontrada.');
      return { skipped: 'missing_campaign' };
    }
    if (
      campaign.status === BroadcastCampaignStatus.CANCELLED ||
      campaign.status === BroadcastCampaignStatus.COMPLETED ||
      campaign.status === BroadcastCampaignStatus.FAILED
    ) {
      await this.markSkipped(recipientId, 'Campanha não está ativa.');
      return { skipped: 'campaign_not_active' };
    }
    const processableStatuses: BroadcastRecipientStatus[] = [
      BroadcastRecipientStatus.PENDING,
      BroadcastRecipientStatus.QUEUED,
    ];
    if (!processableStatuses.includes(recipient.status)) {
      return { skipped: 'recipient_already_processed' };
    }

    await this.prisma.broadcastCampaign.update({
      where: { id: campaign.id },
      data: { status: BroadcastCampaignStatus.RUNNING },
    });

    try {
      const contactChannel = await this.prisma.contactChannel.findFirst({
        where: {
          id: recipient.contactChannelId,
          contactId: recipient.contactId,
          channelId: campaign.channelId,
        },
      });
      if (!contactChannel) {
        throw new Error('Contato não possui vínculo com o canal da campanha.');
      }

      const resolved = await this.conversationResolver.resolve(
        campaign.organizationId,
        campaign.channelId,
        recipient.contactId,
        false,
      );

      const message = await this.prisma.message.create({
        data: {
          conversationId: resolved.conversationId,
          direction: MessageDirection.OUTBOUND,
          type: MessageContentType.TEMPLATE,
          content: campaign.templatePayload as any,
          status: MessageStatus.QUEUED,
          senderId: null,
          metadata: {
            source: 'broadcast',
            broadcastCampaignId: campaign.id,
            broadcastRecipientId: recipient.id,
          },
        },
      });

      await this.prisma.conversation.update({
        where: { id: resolved.conversationId },
        data: { lastMessageAt: new Date() },
      });

      await this.prisma.broadcastRecipient.update({
        where: { id: recipient.id },
        data: {
          status: BroadcastRecipientStatus.QUEUED,
          queuedAt: new Date(),
          conversationId: resolved.conversationId,
          messageId: message.id,
          errorMessage: null,
        },
      });

      await this.outboundQueue.add(
        'send-outbound',
        {
          messageId: message.id,
          channelId: campaign.channelId,
          contactExternalId: contactChannel.externalId,
          message: {
            type: MessageContentType.TEMPLATE,
            content: campaign.templatePayload,
          },
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: true,
          removeOnFail: false,
        },
      );

      return { queued: true, messageId: message.id };
    } catch (err: any) {
      const message = err?.message ?? String(err);
      this.logger.warn(`Broadcast recipient ${recipient.id} failed: ${message}`);
      await this.prisma.broadcastRecipient.update({
        where: { id: recipient.id },
        data: {
          status: BroadcastRecipientStatus.FAILED,
          failedAt: new Date(),
          errorMessage: message.slice(0, 500),
        },
      });
      await this.recomputeCounts(campaign.id);
      return { failed: true, error: message };
    }
  }

  private async markSkipped(recipientId: string, reason: string) {
    const recipient = await this.prisma.broadcastRecipient.update({
      where: { id: recipientId },
      data: {
        status: BroadcastRecipientStatus.SKIPPED,
        errorMessage: reason,
      },
    });
    await this.recomputeCounts(recipient.campaignId);
  }

  private async recomputeCounts(campaignId: string) {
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
}
