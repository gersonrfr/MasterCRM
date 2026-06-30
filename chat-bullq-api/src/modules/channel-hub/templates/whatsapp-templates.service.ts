import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  Channel,
  ChannelType,
  Prisma,
  WhatsAppTemplateCategory,
  WhatsAppTemplateStatus,
} from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { WhatsAppOfficialHttpClient } from '../adapters/whatsapp-official/whatsapp-official.http-client';
import { CreateWhatsAppTemplateDto } from './dto/create-whatsapp-template.dto';

@Injectable()
export class WhatsAppTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly httpClient: WhatsAppOfficialHttpClient,
  ) {}

  async list(channelId: string, organizationId: string) {
    await this.ensureOfficialChannel(channelId, organizationId);
    return this.prisma.whatsAppTemplate.findMany({
      where: { channelId, organizationId },
      orderBy: [{ status: 'asc' }, { name: 'asc' }, { language: 'asc' }],
    });
  }

  async sync(channelId: string, organizationId: string) {
    const channel = await this.ensureOfficialChannel(channelId, organizationId);
    const providerTemplates = await this.httpClient.listMessageTemplates(channel);
    const saved = [];
    const providerKeys = new Set<string>();

    for (const template of providerTemplates) {
      const key = this.templateKey(template?.name, template?.language);
      if (key) providerKeys.add(key);
      saved.push(await this.upsertProviderTemplate(channel, template));
    }

    const existing = await this.prisma.whatsAppTemplate.findMany({
      where: { channelId, organizationId },
      select: { id: true, name: true, language: true },
    });
    const staleIds = existing
      .filter((template) => !providerKeys.has(this.templateKey(template.name, template.language)))
      .map((template) => template.id);
    if (staleIds.length > 0) {
      await this.prisma.whatsAppTemplate.deleteMany({
        where: { id: { in: staleIds }, channelId, organizationId },
      });
    }

    return { count: saved.length, removed: staleIds.length, templates: saved };
  }

  async create(
    channelId: string,
    organizationId: string,
    dto: CreateWhatsAppTemplateDto,
  ) {
    const channel = await this.ensureOfficialChannel(channelId, organizationId);
    const response = await this.httpClient.createMessageTemplate(channel, {
      name: dto.name,
      category: dto.category,
      language: dto.language,
      parameterFormat: dto.parameterFormat,
      components: dto.components,
    });

    return this.upsertProviderTemplate(channel, {
      ...response,
      name: response?.name ?? dto.name,
      language: response?.language ?? dto.language,
      category: response?.category ?? dto.category,
      components: response?.components ?? dto.components,
      status: response?.status ?? 'PENDING',
      parameter_format: response?.parameter_format ?? dto.parameterFormat,
    });
  }

  async remove(
    channelId: string,
    organizationId: string,
    templateId: string,
    deleteFromMeta = false,
  ) {
    const channel = await this.ensureOfficialChannel(channelId, organizationId);
    const template = await this.prisma.whatsAppTemplate.findFirst({
      where: { id: templateId, channelId, organizationId },
    });
    if (!template) throw new NotFoundException('Template not found');

    let providerResponse: unknown = null;
    if (deleteFromMeta) {
      providerResponse = await this.httpClient.deleteMessageTemplate(channel, {
        name: template.name,
      });
    }

    const localTemplatesToDelete = deleteFromMeta
      ? await this.prisma.whatsAppTemplate.findMany({
          where: { channelId, organizationId, name: template.name },
          select: { id: true },
        })
      : [{ id: template.id }];
    const localTemplateIds = localTemplatesToDelete.map((item) => item.id);

    if (deleteFromMeta) {
      await this.prisma.whatsAppTemplate.deleteMany({
        where: { id: { in: localTemplateIds }, channelId, organizationId },
      });
    } else {
      await this.prisma.whatsAppTemplate.delete({
        where: { id: template.id },
      });
    }

    return {
      deleted: true,
      deletedFromMeta: deleteFromMeta,
      templateId: template.id,
      templateIds: localTemplateIds,
      deletedCount: localTemplateIds.length,
      providerResponse,
    };
  }

  private async ensureOfficialChannel(
    channelId: string,
    organizationId: string,
  ): Promise<Channel> {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, organizationId, deletedAt: null },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    if (channel.type !== ChannelType.WHATSAPP_OFFICIAL) {
      throw new BadRequestException('Channel is not WHATSAPP_OFFICIAL');
    }
    const config = channel.config as Record<string, unknown>;
    if (!config?.businessAccountId) {
      throw new BadRequestException(
        'WhatsApp Official channel requires config.businessAccountId',
      );
    }
    return channel;
  }

  private async upsertProviderTemplate(channel: Channel, template: any) {
    const organizationId = channel.organizationId;
    const name = String(template?.name ?? '').trim();
    const language = String(template?.language ?? '').trim();
    if (!name || !language) {
      throw new BadRequestException('Template from provider is missing name/language');
    }

    const data = {
      organizationId,
      channelId: channel.id,
      providerTemplateId: template?.id ? String(template.id) : null,
      name,
      language,
      category: this.normalizeCategory(template?.category),
      status: this.normalizeStatus(template?.status),
      parameterFormat: template?.parameter_format
        ? String(template.parameter_format)
        : null,
      components: this.toJsonArray(template?.components),
      rejectionReason:
        template?.rejected_reason || template?.rejection_reason
          ? String(template.rejected_reason ?? template.rejection_reason)
          : null,
      qualityScore:
        template?.quality_score === undefined || template?.quality_score === null
          ? Prisma.JsonNull
          : (template.quality_score as Prisma.InputJsonValue),
      rawPayload: this.toJsonObject(template),
      lastSyncedAt: new Date(),
    };

    return this.prisma.whatsAppTemplate.upsert({
      where: {
        uq_whatsapp_template_channel_name_language: {
          channelId: channel.id,
          name,
          language,
        },
      },
      create: data,
      update: data,
    });
  }

  private templateKey(name: unknown, language: unknown) {
    const cleanName = String(name ?? '').trim();
    const cleanLanguage = String(language ?? '').trim();
    return cleanName && cleanLanguage ? `${cleanName}:${cleanLanguage}` : '';
  }

  private normalizeStatus(value: unknown): WhatsAppTemplateStatus {
    const normalized = String(value ?? 'UNKNOWN').toUpperCase();
    return this.enumValue(WhatsAppTemplateStatus, normalized) ??
      WhatsAppTemplateStatus.UNKNOWN;
  }

  private normalizeCategory(value: unknown): WhatsAppTemplateCategory {
    const normalized = String(value ?? 'UNKNOWN').toUpperCase();
    return this.enumValue(WhatsAppTemplateCategory, normalized) ??
      WhatsAppTemplateCategory.UNKNOWN;
  }

  private enumValue<T extends Record<string, string>>(
    source: T,
    value: string,
  ): T[keyof T] | null {
    return (Object.values(source) as string[]).includes(value)
      ? (value as T[keyof T])
      : null;
  }

  private toJsonArray(value: unknown): Prisma.InputJsonValue {
    return Array.isArray(value)
      ? (value as Prisma.InputJsonValue)
      : ([] as Prisma.InputJsonValue);
  }

  private toJsonObject(value: unknown): Prisma.InputJsonValue {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Prisma.InputJsonValue)
      : ({} as Prisma.InputJsonValue);
  }
}
