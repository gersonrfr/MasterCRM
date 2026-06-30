import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  type BroadcastCampaign,
  BroadcastCampaignStatus,
  type BroadcastRecipient,
  BroadcastRecipientStatus,
  CardStatus,
  ChannelType,
  Prisma,
  WhatsAppTemplateStatus,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  BroadcastAudienceDto,
  CreateBroadcastDto,
  BroadcastDetailsQueryDto,
  PreviewBroadcastDto,
} from './dto/broadcast.dto';
import { ChannelBroadcastThrottleService } from './channel-broadcast-throttle.service';

export const BROADCAST_QUEUE = 'broadcasts';
const MAX_RECIPIENTS = 1000;
const DEFAULT_SEND_DELAY_MIN_MS = 30_000;
const DEFAULT_SEND_DELAY_MAX_MS = 90_000;
const MIN_SEND_DELAY_MS = 5_000;
const MAX_SEND_DELAY_MS = 15 * 60_000;

export interface BroadcastDeliveryTiming {
  minDelayMs: number;
  maxDelayMs: number;
}

export interface BroadcastDeliveryPolicy extends BroadcastDeliveryTiming {
  maxPerHour: number | null;
  maxPerDay: number | null;
  sendWindow: {
    start: string;
    end: string;
    timezone: string;
  } | null;
  pauseOnFailureRatePercent: number | null;
}

export interface ResolvedRecipient {
  contactId: string;
  contactName: string | null;
  phone: string | null;
  contactChannelId: string;
  externalContactId: string;
}

export type BroadcastDetailsRecipient = BroadcastRecipient & {
  contact: {
    id: string;
    name: string | null;
    phone: string | null;
    avatarUrl: string | null;
  } | null;
};

export type BroadcastDetailsResponse = BroadcastCampaign & {
  recipients: BroadcastDetailsRecipient[];
  recipientPage: {
    limit: number;
    nextCursor: string | null;
  };
  stats: {
    pending: number;
    queued: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    skipped: number;
    deliveryRate: number | null;
    readRate: number | null;
    failureRate: number | null;
  };
  deliveryPolicy: BroadcastDeliveryPolicy;
};

@Injectable()
export class BroadcastsService {
  private readonly logger = new Logger(BroadcastsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(BROADCAST_QUEUE) private readonly queue: Queue,
    private readonly throttle: ChannelBroadcastThrottleService,
  ) {}

  async list(organizationId: string) {
    return this.prisma.broadcastCampaign.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async findOne(
    id: string,
    organizationId: string,
    query: BroadcastDetailsQueryDto = {},
  ): Promise<BroadcastDetailsResponse> {
    const campaign = await this.prisma.broadcastCampaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) throw new NotFoundException('Broadcast not found');

    const limit = this.normalizeRecipientPageLimit(query.recipientLimit);
    const [recipients, stats] = await Promise.all([
      this.prisma.broadcastRecipient.findMany({
        where: { campaignId: campaign.id },
        orderBy: { createdAt: 'asc' },
        ...(query.recipientCursor
          ? { cursor: { id: query.recipientCursor }, skip: 1 }
          : {}),
        take: limit + 1,
      }),
      this.getRecipientStats(campaign.id),
    ]);
    const page = recipients.slice(0, limit);
    const contacts = page.length
      ? await this.prisma.contact.findMany({
          where: {
            organizationId,
            id: { in: page.map((recipient) => recipient.contactId) },
          },
          select: { id: true, name: true, phone: true, avatarUrl: true },
        })
      : [];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));

    return {
      ...campaign,
      recipients: page.map((recipient) => ({
        ...recipient,
        contact: contactsById.get(recipient.contactId) ?? null,
      })),
      recipientPage: {
        limit,
        nextCursor: recipients.length > limit ? page.at(-1)?.id ?? null : null,
      },
      stats,
      deliveryPolicy: this.deliveryPolicyFromCampaign(campaign),
    };
  }

  async preview(organizationId: string, dto: PreviewBroadcastDto) {
    await this.ensureOfficialChannel(organizationId, dto.channelId);
    const recipients = await this.resolveRecipients(
      organizationId,
      dto.channelId,
      dto.audience,
    );
    return {
      total: recipients.length,
      sample: recipients.slice(0, 10),
      limit: this.normalizeAudience(dto.audience).limit,
    };
  }

  async create(
    organizationId: string,
    actorId: string,
    dto: CreateBroadcastDto,
  ) {
    await this.ensureOfficialChannel(organizationId, dto.channelId);
    const template = await this.ensureApprovedTemplate(
      organizationId,
      dto.channelId,
      dto.templateId,
    );
    const audience = this.normalizeAudience(dto.audience);
    const deliveryPolicy = this.normalizeDeliveryPolicy(dto);
    const recipients = await this.resolveRecipients(
      organizationId,
      dto.channelId,
      audience,
    );
    if (recipients.length === 0) {
      throw new BadRequestException('Nenhum contato encontrado para o público.');
    }

    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('Informe o nome do broadcast.');
    }

    const templatePayload = this.normalizeTemplatePayload(
      dto.template,
      template,
      dto.previewText,
    );

    const campaign = await this.prisma.$transaction(async (tx) => {
      const created = await tx.broadcastCampaign.create({
        data: {
          organizationId,
          name,
          description: dto.description?.trim() || null,
          channelId: dto.channelId,
          templateId: template.id,
          templateName: template.name,
          templateLanguage: template.language,
          templatePayload: templatePayload as Prisma.InputJsonValue,
          previewText:
            typeof templatePayload.text === 'string' ? templatePayload.text : null,
          audience: {
            ...audience,
            deliveryTiming: {
              minDelayMs: deliveryPolicy.minDelayMs,
              maxDelayMs: deliveryPolicy.maxDelayMs,
            },
            deliveryPolicy,
          } as unknown as Prisma.InputJsonValue,
          totalCount: recipients.length,
          createdById: actorId,
        },
      });

      await tx.broadcastRecipient.createMany({
        data: recipients.map((recipient) => ({
          campaignId: created.id,
          organizationId,
          contactId: recipient.contactId,
          contactChannelId: recipient.contactChannelId,
          externalContactId: recipient.externalContactId,
        })),
      });

      return created;
    });

    if (dto.startNow) {
      return this.start(campaign.id, organizationId);
    }
    return this.findOne(campaign.id, organizationId);
  }

  async start(id: string, organizationId: string) {
    const campaign = await this.prisma.broadcastCampaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) throw new NotFoundException('Broadcast not found');
    if (campaign.status !== BroadcastCampaignStatus.DRAFT) {
      throw new BadRequestException('Broadcast já foi iniciado.');
    }

    const recipients = await this.prisma.broadcastRecipient.findMany({
      where: { campaignId: campaign.id, status: BroadcastRecipientStatus.PENDING },
      orderBy: { createdAt: 'asc' },
    });
    if (recipients.length === 0) {
      await this.prisma.broadcastCampaign.update({
        where: { id: campaign.id },
        data: {
          status: BroadcastCampaignStatus.COMPLETED,
          completedAt: new Date(),
        },
      });
      return this.findOne(campaign.id, organizationId);
    }

    await this.prisma.broadcastCampaign.update({
      where: { id: campaign.id },
      data: {
        status: BroadcastCampaignStatus.QUEUED,
        queuedCount: recipients.length,
        startedAt: new Date(),
      },
    });

    try {
      await this.enqueueRecipients(
        campaign.id,
        campaign.channelId,
        recipients,
        undefined,
        this.deliveryPolicyFromCampaign(campaign),
      );
    } catch (err) {
      await this.prisma.broadcastCampaign.update({
        where: { id: campaign.id },
        data: {
          status: BroadcastCampaignStatus.DRAFT,
          queuedCount: 0,
          startedAt: null,
        },
      });
      throw err;
    }

    return this.findOne(campaign.id, organizationId);
  }

  async retryFailed(id: string, organizationId: string) {
    const campaign = await this.prisma.broadcastCampaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) throw new NotFoundException('Broadcast not found');
    if (
      campaign.status === BroadcastCampaignStatus.QUEUED ||
      campaign.status === BroadcastCampaignStatus.RUNNING
    ) {
      throw new BadRequestException('Broadcast ainda está em execução.');
    }
    if (campaign.status === BroadcastCampaignStatus.CANCELLED) {
      throw new BadRequestException('Broadcast cancelado não pode ser refeito.');
    }

    const failedRecipients = await this.prisma.broadcastRecipient.findMany({
      where: { campaignId: campaign.id, status: BroadcastRecipientStatus.FAILED },
      orderBy: { updatedAt: 'asc' },
    });
    if (failedRecipients.length === 0) {
      return this.findOne(campaign.id, organizationId);
    }

    await this.prisma.broadcastRecipient.updateMany({
      where: { id: { in: failedRecipients.map((recipient) => recipient.id) } },
      data: {
        status: BroadcastRecipientStatus.PENDING,
        errorMessage: null,
        queuedAt: null,
        sentAt: null,
        deliveredAt: null,
        readAt: null,
        failedAt: null,
      },
    });
    await this.prisma.broadcastCampaign.update({
      where: { id: campaign.id },
      data: {
        status: BroadcastCampaignStatus.QUEUED,
        completedAt: null,
      },
    });
    await this.recomputeCounts(campaign.id);
    try {
      await this.enqueueRecipients(
        campaign.id,
        campaign.channelId,
        failedRecipients,
        `retry-${Date.now()}`,
        this.deliveryPolicyFromCampaign(campaign),
      );
    } catch (err: any) {
      await this.prisma.broadcastRecipient.updateMany({
        where: { id: { in: failedRecipients.map((recipient) => recipient.id) } },
        data: {
          status: BroadcastRecipientStatus.FAILED,
          failedAt: new Date(),
          errorMessage: String(err?.message ?? err).slice(0, 500),
        },
      });
      await this.prisma.broadcastCampaign.update({
        where: { id: campaign.id },
        data: {
          status: campaign.status,
          completedAt: campaign.completedAt,
        },
      });
      await this.recomputeCounts(campaign.id);
      throw err;
    }

    return this.findOne(campaign.id, organizationId);
  }

  async cancel(id: string, organizationId: string) {
    const campaign = await this.prisma.broadcastCampaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) throw new NotFoundException('Broadcast not found');
    if (campaign.status === BroadcastCampaignStatus.COMPLETED) {
      throw new BadRequestException('Broadcast já foi concluído.');
    }

    await this.prisma.broadcastRecipient.updateMany({
      where: {
        campaignId: id,
        status: {
          in: [
            BroadcastRecipientStatus.PENDING,
            BroadcastRecipientStatus.QUEUED,
          ],
        },
      },
      data: { status: BroadcastRecipientStatus.SKIPPED },
    });

    await this.prisma.broadcastCampaign.update({
      where: { id },
      data: {
        status: BroadcastCampaignStatus.CANCELLED,
        completedAt: new Date(),
      },
    });
    await this.recomputeCounts(id);
    return this.findOne(id, organizationId);
  }

  private async ensureOfficialChannel(
    organizationId: string,
    channelId: string,
  ) {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, organizationId, deletedAt: null },
    });
    if (!channel) throw new NotFoundException('Canal não encontrado.');
    if (channel.type !== ChannelType.WHATSAPP_OFFICIAL) {
      throw new BadRequestException(
        'Broadcast com template exige canal WhatsApp Official.',
      );
    }
    if (!channel.isActive) throw new ForbiddenException('Canal inativo.');
    return channel;
  }

  private async enqueueRecipients(
    campaignId: string,
    channelId: string,
    recipients: Array<{ id: string }>,
    jobScope?: string,
    timing: BroadcastDeliveryPolicy = this.defaultDeliveryPolicy(),
  ) {
    if (recipients.length === 0) return;

    const now = new Date();
    await this.prisma.broadcastRecipient.updateMany({
      where: { id: { in: recipients.map((recipient) => recipient.id) } },
      data: {
        status: BroadcastRecipientStatus.QUEUED,
        queuedAt: now,
      },
    });

    const delays = this.applyDeliveryPolicy(
      await this.reserveChannelDelays(
        channelId,
        recipients.length,
        timing,
      ),
      timing,
    );
    const jobs = recipients.map((recipient, index) => {
      return {
        name: 'send-recipient',
        data: { campaignId, recipientId: recipient.id },
        opts: {
          jobId: jobScope ? `${recipient.id}:${jobScope}` : recipient.id,
          delay: delays[index] ?? 0,
          attempts: 3,
          backoff: { type: 'exponential' as const, delay: 3000 },
          removeOnComplete: { age: 3600, count: 1000 },
          removeOnFail: { age: 86400, count: 5000 },
        },
      };
    });

    try {
      await this.queue.addBulk(jobs);
    } catch (err) {
      await this.prisma.broadcastRecipient.updateMany({
        where: { id: { in: recipients.map((recipient) => recipient.id) } },
        data: {
          status: BroadcastRecipientStatus.PENDING,
          queuedAt: null,
        },
      });
      throw err;
    }
  }

  private normalizeDeliveryPolicy(dto: {
    sendDelayMinSeconds?: number;
    sendDelayMaxSeconds?: number;
    maxPerHour?: number;
    maxPerDay?: number;
    sendWindowStart?: string;
    sendWindowEnd?: string;
    sendWindowTimezone?: string;
    pauseOnFailureRatePercent?: number;
  }): BroadcastDeliveryPolicy {
    const minInput =
      Number(dto.sendDelayMinSeconds) * 1000 || DEFAULT_SEND_DELAY_MIN_MS;
    const maxInput =
      Number(dto.sendDelayMaxSeconds) * 1000 || DEFAULT_SEND_DELAY_MAX_MS;
    const minDelayMs = this.clampDelayMs(minInput);
    const maxDelayMs = this.clampDelayMs(maxInput);
    const maxPerHour = this.normalizePositiveInt(dto.maxPerHour, 60, 1, 1000);
    const maxPerDay = this.normalizePositiveInt(dto.maxPerDay, 300, 1, 10000);
    const sendWindow = this.normalizeSendWindow(
      dto.sendWindowStart,
      dto.sendWindowEnd,
      dto.sendWindowTimezone,
    );
    const pauseOnFailureRatePercent = this.normalizePositiveInt(
      dto.pauseOnFailureRatePercent,
      25,
      1,
      100,
    );
    const hourlySpacingMs = maxPerHour
      ? Math.ceil(60 * 60 * 1000 / maxPerHour)
      : 0;
    const effectiveMinDelayMs = Math.max(minDelayMs, hourlySpacingMs);
    return {
      minDelayMs: Math.min(effectiveMinDelayMs, maxDelayMs),
      maxDelayMs: Math.max(effectiveMinDelayMs, maxDelayMs),
      maxPerHour,
      maxPerDay,
      sendWindow,
      pauseOnFailureRatePercent,
    };
  }

  private deliveryPolicyFromCampaign(campaign: {
    audience?: Prisma.JsonValue | null;
  }): BroadcastDeliveryPolicy {
    const audience = this.asRecord(campaign.audience);
    const policy = this.asRecord(audience?.deliveryPolicy);
    if (policy) {
      const minDelayMs = Number(policy.minDelayMs);
      const maxDelayMs = Number(policy.maxDelayMs);
      const maxPerHour = this.optionalPositiveInt(policy.maxPerHour, 1, 1000);
      const maxPerDay = this.optionalPositiveInt(policy.maxPerDay, 1, 10000);
      const pauseOnFailureRatePercent = this.optionalPositiveInt(
        policy.pauseOnFailureRatePercent,
        1,
        100,
      );
      const sendWindowRecord = this.asRecord(policy.sendWindow);
      const sendWindow = sendWindowRecord
        ? this.normalizeSendWindow(
            typeof sendWindowRecord.start === 'string'
              ? sendWindowRecord.start
              : undefined,
            typeof sendWindowRecord.end === 'string'
              ? sendWindowRecord.end
              : undefined,
            typeof sendWindowRecord.timezone === 'string'
              ? sendWindowRecord.timezone
              : undefined,
          )
        : null;
      if (Number.isFinite(minDelayMs) && Number.isFinite(maxDelayMs)) {
        return {
          minDelayMs: Math.min(
            this.clampDelayMs(minDelayMs),
            this.clampDelayMs(maxDelayMs),
          ),
          maxDelayMs: Math.max(
            this.clampDelayMs(minDelayMs),
            this.clampDelayMs(maxDelayMs),
          ),
          maxPerHour,
          maxPerDay,
          sendWindow,
          pauseOnFailureRatePercent,
        };
      }
    }

    const deliveryTiming = this.asRecord(audience?.deliveryTiming);
    const minDelayMs = Number(deliveryTiming?.minDelayMs);
    const maxDelayMs = Number(deliveryTiming?.maxDelayMs);
    if (!Number.isFinite(minDelayMs) || !Number.isFinite(maxDelayMs)) {
      return this.defaultDeliveryPolicy();
    }
    return {
      minDelayMs: Math.min(
        this.clampDelayMs(minDelayMs),
        this.clampDelayMs(maxDelayMs),
      ),
      maxDelayMs: Math.max(
        this.clampDelayMs(minDelayMs),
        this.clampDelayMs(maxDelayMs),
      ),
      maxPerHour: null,
      maxPerDay: null,
      sendWindow: null,
      pauseOnFailureRatePercent: null,
    };
  }

  private defaultDeliveryPolicy(): BroadcastDeliveryPolicy {
    const minDelayMs = this.clampDelayMs(
      Number(process.env.BROADCAST_SEND_DELAY_MIN_MS) ||
        DEFAULT_SEND_DELAY_MIN_MS,
    );
    const maxDelayMs = this.clampDelayMs(
      Number(process.env.BROADCAST_SEND_DELAY_MAX_MS) ||
        DEFAULT_SEND_DELAY_MAX_MS,
    );
    return {
      minDelayMs: Math.min(minDelayMs, maxDelayMs),
      maxDelayMs: Math.max(minDelayMs, maxDelayMs),
      maxPerHour: null,
      maxPerDay: null,
      sendWindow: null,
      pauseOnFailureRatePercent: null,
    };
  }

  private async reserveChannelDelays(
    channelId: string,
    count: number,
    timing: BroadcastDeliveryPolicy,
  ) {
    try {
      return await this.throttle.reserveDelays(channelId, count, timing);
    } catch (err) {
      this.logger.warn(
        `Broadcast channel throttle fallback: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      const delays: number[] = [];
      let cumulativeDelay = 0;
      for (let index = 0; index < count; index += 1) {
        if (index > 0) {
          cumulativeDelay += this.randomDelayMs(timing);
        }
        delays.push(cumulativeDelay);
      }
      return delays;
    }
  }

  private applyDeliveryPolicy(
    delays: number[],
    policy: BroadcastDeliveryPolicy,
  ) {
    const now = Date.now();
    const minSpacing = this.clampDelayMs(policy.minDelayMs);
    let previousScheduledAt = now;

    return delays.map((delay, index) => {
      const dayOffset =
        policy.maxPerDay && policy.maxPerDay > 0
          ? Math.floor(index / policy.maxPerDay) * 24 * 60 * 60 * 1000
          : 0;
      let scheduledAt = now + Math.max(0, delay) + dayOffset;

      if (index > 0) {
        scheduledAt = Math.max(scheduledAt, previousScheduledAt + minSpacing);
      }
      scheduledAt = this.shiftIntoSendWindow(scheduledAt, policy.sendWindow);
      if (index > 0 && scheduledAt < previousScheduledAt + minSpacing) {
        scheduledAt = this.shiftIntoSendWindow(
          previousScheduledAt + minSpacing,
          policy.sendWindow,
        );
      }
      previousScheduledAt = scheduledAt;
      return Math.max(0, scheduledAt - now);
    });
  }

  private normalizeRecipientPageLimit(limit?: number) {
    const parsed = Number(limit ?? 100);
    if (!Number.isFinite(parsed) || parsed < 1) return 100;
    return Math.min(Math.floor(parsed), MAX_RECIPIENTS);
  }

  private async getRecipientStats(campaignId: string) {
    const grouped = await this.prisma.broadcastRecipient.groupBy({
      by: ['status'],
      where: { campaignId },
      _count: { _all: true },
    });
    const count = (status: BroadcastRecipientStatus) =>
      grouped.find((item) => item.status === status)?._count._all ?? 0;
    const pending = count(BroadcastRecipientStatus.PENDING);
    const queued = count(BroadcastRecipientStatus.QUEUED);
    const sentOnly = count(BroadcastRecipientStatus.SENT);
    const delivered = count(BroadcastRecipientStatus.DELIVERED);
    const read = count(BroadcastRecipientStatus.READ);
    const failed = count(BroadcastRecipientStatus.FAILED);
    const skipped = count(BroadcastRecipientStatus.SKIPPED);
    const sent = sentOnly + delivered + read;
    const terminal = sent + failed + skipped;

    return {
      pending,
      queued,
      sent,
      delivered,
      read,
      failed,
      skipped,
      deliveryRate: sent > 0 ? Math.round(((delivered + read) / sent) * 100) : null,
      readRate: sent > 0 ? Math.round((read / sent) * 100) : null,
      failureRate: terminal > 0 ? Math.round((failed / terminal) * 100) : null,
    };
  }

  private randomDelayMs(timing: BroadcastDeliveryTiming) {
    const minDelayMs = this.clampDelayMs(timing.minDelayMs);
    const maxDelayMs = this.clampDelayMs(timing.maxDelayMs);
    const min = Math.min(minDelayMs, maxDelayMs);
    const max = Math.max(minDelayMs, maxDelayMs);
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  private clampDelayMs(value: number) {
    if (!Number.isFinite(value)) return DEFAULT_SEND_DELAY_MIN_MS;
    return Math.max(
      MIN_SEND_DELAY_MS,
      Math.min(MAX_SEND_DELAY_MS, Math.floor(value)),
    );
  }

  private normalizePositiveInt(
    value: unknown,
    fallback: number,
    min: number,
    max: number,
  ) {
    const parsed = Number(value ?? fallback);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
  }

  private optionalPositiveInt(value: unknown, min: number, max: number) {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return null;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
  }

  private normalizeSendWindow(start?: string, end?: string, timezone?: string) {
    const normalizedStart = this.normalizeHourMinute(start) ?? '08:00';
    const normalizedEnd = this.normalizeHourMinute(end) ?? '18:00';
    if (normalizedStart === normalizedEnd) return null;
    return {
      start: normalizedStart,
      end: normalizedEnd,
      timezone: timezone?.trim() || 'America/Sao_Paulo',
    };
  }

  private normalizeHourMinute(value?: string) {
    const match = value?.trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    return match ? `${match[1]}:${match[2]}` : null;
  }

  private shiftIntoSendWindow(
    timestampMs: number,
    window: BroadcastDeliveryPolicy['sendWindow'],
  ) {
    if (!window) return timestampMs;
    const start = this.minutesFromHourMinute(window.start);
    const end = this.minutesFromHourMinute(window.end);
    const current = this.zonedMinutesOfDay(new Date(timestampMs), window.timezone);
    const minutesToAdd = this.minutesUntilWindow(current, start, end);
    return timestampMs + minutesToAdd * 60 * 1000;
  }

  private minutesFromHourMinute(value: string) {
    const [hour, minute] = value.split(':').map((part) => Number(part));
    return hour * 60 + minute;
  }

  private zonedMinutesOfDay(date: Date, timezone: string) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(date);
      const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
      const minute = Number(
        parts.find((part) => part.type === 'minute')?.value ?? 0,
      );
      return hour * 60 + minute;
    } catch {
      return date.getUTCHours() * 60 + date.getUTCMinutes();
    }
  }

  private minutesUntilWindow(current: number, start: number, end: number) {
    if (start < end) {
      if (current < start) return start - current;
      if (current >= end) return 24 * 60 - current + start;
      return 0;
    }
    if (current >= start || current < end) return 0;
    return start - current;
  }

  private async ensureApprovedTemplate(
    organizationId: string,
    channelId: string,
    templateId: string,
  ) {
    const template = await this.prisma.whatsAppTemplate.findFirst({
      where: {
        id: templateId,
        organizationId,
        channelId,
        status: WhatsAppTemplateStatus.APPROVED,
      },
    });
    if (!template) {
      throw new BadRequestException(
        'Template não encontrado ou ainda não aprovado.',
      );
    }
    return template;
  }

  private async resolveRecipients(
    organizationId: string,
    channelId: string,
    rawAudience?: BroadcastAudienceDto,
  ): Promise<ResolvedRecipient[]> {
    const audience = this.normalizeAudience(rawAudience);
    const allowPhoneFallback =
      audience.contactIds.length > 0 &&
      audience.tagIds.length === 0 &&
      !audience.pipelineId &&
      !audience.stageId;
    const and: Prisma.ContactWhereInput[] = [
      { organizationId, deletedAt: null },
    ];
    if (!allowPhoneFallback) {
      and.push({ channels: { some: { channelId } } });
    }

    if (audience.contactIds.length > 0) {
      and.push({ id: { in: audience.contactIds } });
    }

    if (audience.tagIds.length > 0) {
      and.push({
        OR: [
          { tags: { some: { tagId: { in: audience.tagIds } } } },
          {
            conversations: {
              some: {
                channelId,
                tags: { some: { tagId: { in: audience.tagIds } } },
              },
            },
          },
        ],
      });
    }

    if (audience.pipelineId) {
      and.push({
        cards: {
          some: {
            organizationId,
            pipelineId: audience.pipelineId,
            status: CardStatus.OPEN,
            ...(audience.stageId ? { stageId: audience.stageId } : {}),
          },
        },
      });
    }

    const contacts = await this.prisma.contact.findMany({
      where: { AND: and },
      include: {
        channels: { where: { channelId }, take: 1 },
      },
      orderBy: { updatedAt: 'desc' },
      take: audience.limit,
    });

    const recipients = await Promise.all(
      contacts.map(async (contact) => {
        const contactChannel =
          contact.channels[0] ??
          (allowPhoneFallback
            ? await this.ensureContactChannelFromPhone(contact, channelId)
            : null);
        if (!contactChannel) return null;
        if (!this.isIndividualWhatsAppId(contactChannel.externalId)) return null;
        return {
          contactId: contact.id,
          contactName: contact.name,
          phone: contact.phone,
          contactChannelId: contactChannel.id,
          externalContactId: contactChannel.externalId,
        };
      }),
    );

    return recipients.filter(
      (recipient): recipient is ResolvedRecipient => !!recipient,
    );
  }

  private async ensureContactChannelFromPhone(
    contact: {
      id: string;
      name: string | null;
      phone: string | null;
      avatarUrl: string | null;
    },
    channelId: string,
  ) {
    const externalId = this.normalizeWhatsAppPhone(contact.phone);
    if (!externalId) return null;

    const existing = await this.prisma.contactChannel.findUnique({
      where: {
        uq_contact_channel_external: {
          channelId,
          externalId,
        },
      },
    });
    if (existing) {
      return existing.contactId === contact.id ? existing : null;
    }

    try {
      return await this.prisma.contactChannel.create({
        data: {
          contactId: contact.id,
          channelId,
          externalId,
          profileName: contact.name,
          profileAvatarUrl: contact.avatarUrl,
        },
      });
    } catch (err: any) {
      if (err?.code !== 'P2002') throw err;
      const raced = await this.prisma.contactChannel.findUnique({
        where: {
          uq_contact_channel_external: {
            channelId,
            externalId,
          },
        },
      });
      return raced?.contactId === contact.id ? raced : null;
    }
  }

  private normalizeAudience(raw?: BroadcastAudienceDto) {
    const contactIds = Array.isArray(raw?.contactIds)
      ? raw.contactIds.filter((id): id is string => typeof id === 'string' && !!id)
      : [];
    const tagIds = Array.isArray(raw?.tagIds)
      ? raw.tagIds.filter((id): id is string => typeof id === 'string' && !!id)
      : [];
    const limitRaw = Number(raw?.limit ?? MAX_RECIPIENTS);
    return {
      contactIds: [...new Set(contactIds)],
      tagIds: [...new Set(tagIds)],
      pipelineId: raw?.pipelineId || undefined,
      stageId: raw?.stageId || undefined,
      limit: Math.max(1, Math.min(MAX_RECIPIENTS, limitRaw || MAX_RECIPIENTS)),
    };
  }

  private normalizeTemplatePayload(
    rawTemplate: Record<string, any>,
    cachedTemplate: { id: string; name: string; language: string; components: any },
    previewText?: string,
  ) {
    const input = this.asRecord(rawTemplate.template) ?? rawTemplate;
    const name = String(input.name ?? '').trim();
    const language = this.resolveTemplateLanguage(input);
    if (name !== cachedTemplate.name || language !== cachedTemplate.language) {
      throw new BadRequestException('Payload não corresponde ao template.');
    }
    const components = Array.isArray(input.components) ? input.components : [];
    if (this.hasEmptyTemplateParameter(components)) {
      throw new BadRequestException(
        'Preencha todos os parâmetros do template.',
      );
    }

    const template: Record<string, any> = {
      name: cachedTemplate.name,
      language: { code: cachedTemplate.language },
    };
    if (components.length > 0) template.components = components;

    const text =
      typeof previewText === 'string' && previewText.trim()
        ? previewText.trim()
        : this.renderTemplateText(cachedTemplate.components, components);

    return {
      template,
      templateId: cachedTemplate.id,
      templateName: cachedTemplate.name,
      templateLanguage: cachedTemplate.language,
      ...(text ? { text } : {}),
    };
  }

  private asRecord(value: unknown): Record<string, any> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, any>;
  }

  private resolveTemplateLanguage(template: Record<string, any>): string {
    const language = template.language;
    if (language && typeof language === 'object' && !Array.isArray(language)) {
      return String((language as Record<string, any>).code ?? '').trim();
    }
    return String(language ?? '').trim();
  }

  private renderTemplateText(
    storedComponents: unknown,
    sentComponents: any[],
  ): string | undefined {
    const components = Array.isArray(storedComponents)
      ? (storedComponents as any[])
      : [];
    const body = components.find(
      (component) => String(component?.type ?? '').toUpperCase() === 'BODY',
    );
    if (typeof body?.text !== 'string') return undefined;
    const sentBody = sentComponents.find(
      (component) => String(component?.type ?? '').toLowerCase() === 'body',
    );
    const parameters = Array.isArray(sentBody?.parameters)
      ? sentBody.parameters
      : [];
    return body.text.replace(/\{\{\s*([\w]+)\s*\}\}/g, (match: string, key: string) => {
      const index = Number(key);
      if (Number.isInteger(index) && index > 0) {
        return this.parameterText(parameters[index - 1]) ?? match;
      }
      const named = parameters.find(
        (parameter: any) =>
          parameter?.parameter_name === key || parameter?.name === key,
      );
      return this.parameterText(named) ?? match;
    });
  }

  private parameterText(parameter: any): string | undefined {
    if (parameter?.type === 'text' && typeof parameter.text === 'string') {
      return parameter.text;
    }
    return undefined;
  }

  private hasEmptyTemplateParameter(components: any[]): boolean {
    return components.some((component) => {
      const parameters = Array.isArray(component?.parameters)
        ? component.parameters
        : [];
      return parameters.some((parameter: any) => {
        if (parameter?.type === 'text') {
          return !String(parameter.text ?? '').trim();
        }
        if (parameter?.type === 'image') {
          return !String(parameter.image?.link ?? '').trim();
        }
        if (parameter?.type === 'video') {
          return !String(parameter.video?.link ?? '').trim();
        }
        if (parameter?.type === 'document') {
          return !String(parameter.document?.link ?? '').trim();
        }
        return false;
      });
    });
  }

  private isIndividualWhatsAppId(externalId: string) {
    return /^[0-9]{8,}$/.test(externalId);
  }

  private normalizeWhatsAppPhone(phone?: string | null) {
    const digits = String(phone ?? '').replace(/\D/g, '');
    return this.isIndividualWhatsAppId(digits) ? digits : null;
  }

  private async recomputeCounts(campaignId: string) {
    const campaign = await this.prisma.broadcastCampaign.findUnique({
      where: { id: campaignId },
      select: { status: true, completedAt: true },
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

    await this.prisma.broadcastCampaign.update({
      where: { id: campaignId },
      data: {
        totalCount,
        queuedCount,
        sentCount,
        failedCount,
        skippedCount,
        ...(isDone && campaign.status !== BroadcastCampaignStatus.CANCELLED
          ? {
              status: BroadcastCampaignStatus.COMPLETED,
              completedAt: campaign.completedAt ?? new Date(),
            }
          : {}),
      },
    });
  }
}
