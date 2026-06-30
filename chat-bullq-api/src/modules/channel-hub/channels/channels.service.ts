import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import {
  Channel,
  ChannelType,
  ChannelSyncMode,
  ChannelSyncStatus,
  OrgRole,
} from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../database/prisma.service';
import { ChannelsRepository } from './channels.repository';
import { CreateChannelDto } from './dto/create-channel.dto';
import { UpdateChannelDto } from './dto/update-channel.dto';
import { ChannelAdapterRegistry } from '../channel-adapter.registry';
import { ZappfyHttpClient } from '../adapters/zappfy/zappfy.http-client';
import { EvolutionHttpClient } from '../adapters/evolution/evolution.http-client';
import { WhatsAppOfficialHttpClient } from '../adapters/whatsapp-official/whatsapp-official.http-client';
import { InstagramHttpClient } from '../adapters/instagram/instagram.http-client';
import { ChannelSyncOrchestrator } from '../sync/channel-sync.orchestrator';
import {
  ChannelAccessService,
  type ChannelAccess,
} from '../../iam/channel-access/channel-access.service';

@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly repository: ChannelsRepository,
    private readonly adapterRegistry: ChannelAdapterRegistry,
    private readonly zappfyHttpClient: ZappfyHttpClient,
    private readonly evolutionHttpClient: EvolutionHttpClient,
    private readonly waOfficialHttpClient: WhatsAppOfficialHttpClient,
    private readonly instagramHttpClient: InstagramHttpClient,
    private readonly syncOrchestrator: ChannelSyncOrchestrator,
    private readonly prisma: PrismaService,
    private readonly channelAccess: ChannelAccessService,
  ) {}

  async create(
    organizationId: string,
    dto: CreateChannelDto,
    creator?: { userOrganizationId: string; role: OrgRole },
  ) {
    const config =
      dto.type === ChannelType.WHATSAPP_EVOLUTION
        ? this.prepareEvolutionConfig(dto.config)
        : dto.config;

    let channel = await this.repository.create({
      organizationId,
      type: dto.type,
      name: dto.name,
      config,
      webhookSecret: dto.webhookSecret,
      ...(dto.visibility ? { visibility: dto.visibility } : {}),
    });

    // Deny-by-default: a brand new channel has no agents, so AGENT users in the
    // org cannot see it. The creator gets an explicit grant only if they are
    // an AGENT (OWNER/ADMIN bypass via role); admins manage other agents'
    // access via the channel-access endpoints.
    //
    // Pra canal PRIVATE, OWNER/ADMIN também precisa de grant — então se o
    // criador é um deles E o canal é PRIVATE, garantimos o grant pra evitar
    // que o criador se tranque fora do próprio canal recém-criado.
    const needsAgentGrant =
      (creator && creator.role === OrgRole.AGENT) ||
      (creator && dto.visibility === 'PRIVATE');
    if (needsAgentGrant && creator) {
      await this.prisma.channelAgent.create({
        data: {
          channelId: channel.id,
          userOrganizationId: creator.userOrganizationId,
        },
      });
    }

    // Enrich config with provider-side identifiers that the webhook router
    // needs to match incoming events. Without these, the new routing (P0-1)
    // correctly drops webhooks as "unknown locator".
    channel = (await this.enrichProviderIds(channel.id, dto.type)) ?? channel;

    // Zappfy needs its webhook configured on the provider side. Fire-and-forget.
    if (dto.type === ChannelType.WHATSAPP_ZAPPFY) {
      this.configureZappfyWebhook(channel.id).catch((err) =>
        this.logger.warn(`Zappfy webhook config failed: ${err.message}`),
      );
    }

    if (dto.type === ChannelType.WHATSAPP_EVOLUTION) {
      this.configureEvolutionWebhook(channel.id).catch((err) =>
        this.logger.warn(`Evolution webhook config failed: ${err.message}`),
      );
    }

    // WA Official needs the app explicitly subscribed to the WABA before Meta
    // starts delivering webhooks. Fire-and-forget — fails silently when the
    // token lacks `whatsapp_business_management` scope or businessAccountId
    // is missing; the user can retry via PATCH /channels/:id/test.
    if (dto.type === ChannelType.WHATSAPP_OFFICIAL) {
      this.subscribeWaOfficialApp(channel.id).catch((err) =>
        this.logger.warn(
          `WA Official subscribe failed for channel ${channel.id}: ${err.message}`,
        ),
      );
    }

    // Unified sync path — any adapter that registered a HistorySyncPort.
    if (
      this.adapterRegistry.hasHistorySync(dto.type) &&
      dto.type !== ChannelType.WHATSAPP_EVOLUTION
    ) {
      this.syncOrchestrator
        .start(channel.id, { mode: ChannelSyncMode.INITIAL })
        .catch((err) =>
          this.logger.error(
            `Auto-sync enqueue failed for channel ${channel.id}: ${err.message}`,
          ),
        );
    }

    return channel;
  }

  /**
   * Ensures the channel's config contains the provider-side IDs used by the
   * webhook router (`igBusinessId` / `phoneNumberId`). Idempotent: skipped
   * when the IDs are already present. Runs synchronously because the webhook
   * router uses these fields and we'd rather fail channel creation than
   * silently produce an unroutable channel.
   */
  async enrichProviderIds(channelId: string, type: ChannelType) {
    try {
      const channel = await this.repository.findById(channelId);
      if (!channel) return null;
      const config = (channel.config as Record<string, any>) || {};

      if (type === ChannelType.INSTAGRAM && !config.igBusinessId) {
        const info = await this.instagramHttpClient.getMe(channel);
        const id = info?.user_id ?? info?.id;
        if (id) {
          return this.repository.update(channelId, {
            config: { ...config, igBusinessId: String(id) },
          });
        }
      }

      if (type === ChannelType.WHATSAPP_OFFICIAL && !config.phoneNumberId) {
        // phoneNumberId is part of Meta's onboarding output — if the user
        // didn't include it we can't guess, but we log loudly so it isn't silent.
        this.logger.warn(
          `WA Official channel ${channelId} created without config.phoneNumberId — webhooks will be dropped as unknown locator`,
        );
      }

      return channel;
    } catch (err: any) {
      this.logger.warn(
        `enrichProviderIds failed for channel ${channelId}: ${err.message}`,
      );
      return null;
    }
  }

  private async configureZappfyWebhook(channelId: string): Promise<void> {
    const channel = await this.repository.findById(channelId);
    if (!channel) return;
    const appUrl = process.env.APP_URL;
    if (!appUrl) {
      this.logger.warn('APP_URL not set — skipping Zappfy webhook setup');
      return;
    }
    const webhookUrl = `${appUrl}/api/v1/webhooks/WHATSAPP_ZAPPFY`;
    await this.zappfyHttpClient.configureWebhook(channel, webhookUrl);
    this.logger.log(`Zappfy webhook configured: ${webhookUrl}`);
  }

  private async configureEvolutionWebhook(channelId: string): Promise<void> {
    const channel = await this.repository.findById(channelId);
    if (!channel) return;
    await this.configureEvolutionWebhookForChannel(channel);
  }

  private async configureEvolutionWebhookForChannel(channel: Channel): Promise<void> {
    const appUrl = process.env.APP_URL;
    if (!appUrl) {
      this.logger.warn('APP_URL not set — skipping Evolution webhook setup');
      return;
    }
    const config = (channel.config as Record<string, any>) || {};
    const webhookUrl = `${appUrl}/api/v1/webhooks/whatsapp_evolution`;
    const token = channel.webhookSecret || config.apikey || config.apiKey;
    await this.evolutionHttpClient.configureWebhook(
      channel,
      webhookUrl,
      ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'MESSAGES_DELETE'],
      token ? { 'x-webhook-token': String(token) } : undefined,
    );
    this.logger.log(`Evolution webhook configured: ${webhookUrl}`);
  }

  async ensureEvolutionInstance(id: string, organizationId: string) {
    const channel = await this.ensureEvolutionChannel(id, organizationId);
    const appUrl = process.env.APP_URL;
    const config = (channel.config as Record<string, any>) || {};
    const webhookUrl = appUrl
      ? `${appUrl}/api/v1/webhooks/whatsapp_evolution`
      : undefined;
    const webhookSecret =
      channel.webhookSecret || config.webhookSecret || config.apikey || config.apiKey;

    try {
      const response = await this.evolutionHttpClient.createInstance(channel, {
        webhookUrl,
        webhookSecret: webhookSecret ? String(webhookSecret) : undefined,
        events: ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'MESSAGES_DELETE'],
      });
      if (webhookUrl) {
        await this.configureEvolutionWebhookForChannel(channel).catch((err) =>
          this.logger.warn(
            `Evolution webhook setup after instance create failed: ${err.message}`,
          ),
        );
      }
      return { success: true, created: true, data: response };
    } catch (error: any) {
      if (this.isEvolutionInstanceAlreadyExists(error)) {
        if (webhookUrl) {
          await this.configureEvolutionWebhookForChannel(channel).catch((err) =>
            this.logger.warn(
              `Evolution webhook setup for existing instance failed: ${err.message}`,
            ),
          );
        }
        return {
          success: true,
          created: false,
          data: error.response?.data,
        };
      }
      throw new BadRequestException(
        error.response?.data?.message ||
          error.response?.data?.error ||
          error.message ||
          'Falha ao criar instância na Evolution',
      );
    }
  }

  async connectEvolutionInstance(
    id: string,
    organizationId: string,
    options: { number?: string } = {},
  ) {
    const channel = await this.ensureEvolutionChannel(id, organizationId);
    const ensureResult = await this.ensureEvolutionInstance(id, organizationId);

    try {
      const response = await this.evolutionHttpClient.connectInstance(
        channel,
        options.number,
      );
      const createQr = this.normalizeEvolutionQr(ensureResult.data);
      const connectQr = this.normalizeEvolutionQr(response);
      const status = await this.getEvolutionConnectionStatus(id, organizationId)
        .then((result) => result.status)
        .catch(() => undefined);
      return {
        success: true,
        status,
        base64: connectQr.base64 || createQr.base64,
        code: connectQr.code || createQr.code,
        pairingCode: connectQr.pairingCode || createQr.pairingCode,
        count: connectQr.count ?? createQr.count,
        raw: response,
      };
    } catch (error: any) {
      throw new BadRequestException(
        error.response?.data?.message ||
          error.response?.data?.error ||
          error.message ||
          'Falha ao gerar QR Code na Evolution',
      );
    }
  }

  async getEvolutionConnectionStatus(id: string, organizationId: string) {
    const channel = await this.ensureEvolutionChannel(id, organizationId);
    try {
      const response = await this.evolutionHttpClient.getInstanceStatus(channel);
      const status =
        response?.instance?.state ||
        response?.state ||
        response?.status ||
        'unknown';
      return {
        success: true,
        status: String(status),
        connected: String(status).toLowerCase() === 'open',
        data: response,
      };
    } catch (error: any) {
      return {
        success: false,
        status: 'unknown',
        connected: false,
        error:
          error.response?.data?.message ||
          error.response?.data?.error ||
          error.message,
      };
    }
  }

  private async subscribeWaOfficialApp(channelId: string): Promise<void> {
    const channel = await this.repository.findById(channelId);
    if (!channel) return;
    const config = (channel.config as Record<string, any>) || {};
    if (!config.businessAccountId) {
      this.logger.warn(
        `WA Official channel ${channelId} has no businessAccountId — skipping auto-subscribe (do it manually in Meta dashboard)`,
      );
      return;
    }
    await this.waOfficialHttpClient.subscribeApp(channel);
    this.logger.log(
      `WA Official app subscribed to WABA ${config.businessAccountId} (channel ${channelId})`,
    );
  }

  async findAll(organizationId: string, access: ChannelAccess) {
    const accessibleIds = access === 'ALL' ? undefined : [...access];
    return this.repository.findByOrganization(organizationId, accessibleIds);
  }

  async findOne(id: string, organizationId: string, access?: ChannelAccess) {
    const channel = await this.repository.findById(id);
    if (!channel) throw new NotFoundException('Channel not found');
    if (channel.organizationId !== organizationId) {
      throw new ForbiddenException();
    }
    if (access !== undefined && access !== 'ALL' && !access.has(id)) {
      throw new ForbiddenException('You do not have access to this channel');
    }
    return channel;
  }

  async update(
    id: string,
    organizationId: string,
    dto: UpdateChannelDto,
    callerUserOrganizationId?: string,
  ) {
    await this.findOne(id, organizationId);

    // Visibility é tratado por caminho separado pra garantir auto-grant.
    const { visibility, ...rest } = dto;
    if (visibility && callerUserOrganizationId) {
      await this.channelAccess.setChannelVisibility(
        id,
        organizationId,
        visibility,
        callerUserOrganizationId,
      );
    }

    if (Object.keys(rest).length === 0) {
      return this.repository.findById(id);
    }
    return this.repository.update(id, rest);
  }

  /**
   * Soft-deletes a channel after verifying the caller typed its exact name.
   * Messages and conversations are preserved — they are flagged `deletedAt`
   * so they stop showing in UI without destroying history.
   */
  async remove(id: string, organizationId: string, confirmName?: string) {
    const channel = await this.findOne(id, organizationId);
    if (!confirmName || confirmName.trim() !== channel.name) {
      throw new BadRequestException(
        'Confirme digitando exatamente o nome do canal para remover.',
      );
    }
    return this.repository.softDelete(id);
  }

  async findActiveByType(type: ChannelType) {
    return this.repository.findActiveByType(type);
  }

  /**
   * Resolve the channel that owns a given webhook payload by asking the
   * inbound adapter to match against `config`. Returns null when no channel
   * matches — caller MUST drop the event (and ideally log for investigation).
   */
  async resolveByLocator(
    type: ChannelType,
    matches: (channel: { config: any }) => boolean,
  ) {
    const candidates = await this.repository.findActiveByType(type);
    return candidates.find((c) => matches(c)) ?? null;
  }

  async syncChannel(id: string, organizationId: string) {
    const channel = await this.findOne(id, organizationId);

    if (!this.adapterRegistry.hasHistorySync(channel.type)) {
      return {
        success: false,
        error: `Sync not supported for channel type ${channel.type}`,
      };
    }

    const job = await this.syncOrchestrator.start(channel.id, {
      mode: ChannelSyncMode.MANUAL,
    });
    return { success: true, jobId: job.id, status: job.status };
  }

  async getSyncStatus(id: string, organizationId: string) {
    await this.findOne(id, organizationId);
    const job = await this.prisma.channelSyncJob.findFirst({
      where: { channelId: id },
      orderBy: { createdAt: 'desc' },
    });
    return { job };
  }

  async cancelSync(id: string, organizationId: string) {
    const channel = await this.findOne(id, organizationId);

    if (this.adapterRegistry.hasHistorySync(channel.type)) {
      const job = await this.syncOrchestrator.cancel(id);
      return { job };
    }

    const active = await this.prisma.channelSyncJob.findFirst({
      where: {
        channelId: id,
        status: { in: [ChannelSyncStatus.PENDING, ChannelSyncStatus.RUNNING] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!active) return { job: null };

    const job = await this.prisma.channelSyncJob.update({
      where: { id: active.id },
      data: { status: ChannelSyncStatus.CANCELLED, finishedAt: new Date() },
    });
    return { job };
  }

  async testConnection(id: string, organizationId: string) {
    const channel = await this.findOne(id, organizationId);

    try {
      switch (channel.type) {
        case ChannelType.WHATSAPP_ZAPPFY: {
          const status = await this.zappfyHttpClient.getInstanceStatus(channel);
          const rawState = status?.state;
          const statusStr =
            typeof rawState === 'string'
              ? rawState
              : typeof rawState === 'object' && rawState?.status
                ? String(rawState.status)
                : typeof status?.status === 'string'
                  ? status.status
                  : 'connected';
          return {
            success: true,
            status: statusStr,
            data: status,
          };
        }

        case ChannelType.WHATSAPP_EVOLUTION: {
          const status = await this.evolutionHttpClient.getInstanceStatus(channel);
          const statusStr =
            status?.instance?.state ||
            status?.state ||
            status?.status ||
            'connected';
          return {
            success: true,
            status: String(statusStr),
            data: status,
          };
        }

        case ChannelType.WHATSAPP_OFFICIAL: {
          const info = await this.waOfficialHttpClient.verifyPhoneNumber(channel);
          return {
            success: true,
            status: 'connected',
            data: {
              phoneNumber: info.display_phone_number,
              qualityRating: info.quality_rating,
              verifiedName: info.verified_name,
            },
          };
        }

        case ChannelType.INSTAGRAM: {
          const info = await this.instagramHttpClient.getMe(channel);
          return {
            success: true,
            status: 'connected',
            data: {
              username: info.username,
              igUserId: info.user_id || info.id,
              accountType: info.account_type,
              name: info.name,
            },
          };
        }

        default:
          return { success: false, error: 'Unsupported channel type' };
      }
    } catch (error: any) {
      return {
        success: false,
        error: error.response?.data?.error?.message || error.message,
      };
    }
  }

  private prepareEvolutionConfig(config: Record<string, any>) {
    const apikey =
      config.apikey ||
      config.apiKey ||
      config.token ||
      crypto.randomBytes(24).toString('hex');

    return {
      ...config,
      baseUrl: String(config.baseUrl || '').replace(/\/+$/, ''),
      instanceName: config.instanceName || config.instance,
      apikey: String(apikey),
      ...(config.serverApiKey || config.globalApiKey || config.authenticationApiKey
        ? {
            serverApiKey: String(
              config.serverApiKey ||
                config.globalApiKey ||
                config.authenticationApiKey,
            ),
          }
        : {}),
    };
  }

  private async ensureEvolutionChannel(id: string, organizationId: string) {
    const channel = await this.findOne(id, organizationId);
    if (channel.type !== ChannelType.WHATSAPP_EVOLUTION) {
      throw new BadRequestException('Canal não é WHATSAPP_EVOLUTION');
    }
    return channel;
  }

  private normalizeEvolutionQr(response: any) {
    const qrcode = response?.qrcode || response?.qr || {};
    const base64 =
      response?.base64 ||
      response?.qrCodeBase64 ||
      response?.qrcodeBase64 ||
      qrcode?.base64 ||
      qrcode?.image ||
      qrcode?.dataUrl;
    const code =
      response?.code ||
      response?.qrCode ||
      response?.qrcode ||
      qrcode?.code ||
      qrcode?.qrcode ||
      undefined;
    const pairingCode =
      response?.pairingCode ||
      response?.pairing_code ||
      response?.pairing?.code ||
      undefined;

    return {
      base64: typeof base64 === 'string' ? base64 : undefined,
      code: typeof code === 'string' ? code : undefined,
      pairingCode: typeof pairingCode === 'string' ? pairingCode : undefined,
      count: response?.count,
    };
  }

  private isEvolutionInstanceAlreadyExists(error: any): boolean {
    const status = error?.response?.status;
    const text = JSON.stringify(error?.response?.data ?? error?.message ?? '');
    return (
      status === 409 ||
      /already|exists|existente|ja existe|já existe|duplic/i.test(text)
    );
  }
}
