import { Injectable, Logger } from '@nestjs/common';
import { Channel } from '@prisma/client';
import axios, { AxiosInstance, Method } from 'axios';

type EvolutionConfig = {
  baseUrl: string;
  instanceName: string;
  apikey: string;
  serverApiKey?: string;
};

@Injectable()
export class EvolutionHttpClient {
  private readonly logger = new Logger(EvolutionHttpClient.name);

  private createClient(
    channel: Channel,
    auth: 'instance' | 'server' = 'instance',
  ): AxiosInstance {
    const config = this.getConfig(channel);
    return axios.create({
      baseURL: config.baseUrl,
      headers: {
        apikey:
          auth === 'server'
            ? config.serverApiKey || config.apikey
            : config.apikey,
      },
      timeout: 30000,
    });
  }

  async createInstance(
    channel: Channel,
    options: {
      webhookUrl?: string;
      webhookSecret?: string;
      events?: string[];
    } = {},
  ): Promise<any> {
    const client = this.createClient(channel, 'server');
    const config = this.getConfig(channel);
    const raw = (channel.config ?? {}) as Record<string, any>;

    try {
      const response = await client.post('/instance/create', {
        instanceName: config.instanceName,
        integration: 'WHATSAPP-BAILEYS',
        token: config.apikey,
        qrcode: true,
        groupsIgnore: raw.groupsIgnore ?? true,
        alwaysOnline: raw.alwaysOnline ?? false,
        readMessages: raw.readMessages ?? false,
        readStatus: raw.readStatus ?? false,
        syncFullHistory: raw.syncFullHistory ?? false,
        ...(options.webhookUrl
          ? {
              webhook: {
                enabled: true,
                url: options.webhookUrl,
                byEvents: true,
                base64: false,
                headers: {
                  ...(options.webhookSecret
                    ? { 'x-webhook-token': options.webhookSecret }
                    : {}),
                  'Content-Type': 'application/json',
                },
                events:
                  options.events || [
                    'MESSAGES_UPSERT',
                    'MESSAGES_UPDATE',
                    'MESSAGES_DELETE',
                  ],
              },
            }
          : {}),
      });
      return response.data;
    } catch (error: any) {
      this.logger.error(`Evolution create instance failed: ${this.errorMessage(error)}`);
      throw error;
    }
  }

  async connectInstance(
    channel: Channel,
    number?: string,
  ): Promise<any> {
    const client = this.createClient(channel);
    const config = this.getConfig(channel);
    const params = number ? { number } : undefined;

    try {
      const response = await client.get(
        `/instance/connect/${encodeURIComponent(config.instanceName)}`,
        { params },
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(`Evolution connect failed: ${this.errorMessage(error)}`);
      throw error;
    }
  }

  async sendRequest(
    channel: Channel,
    endpoint: string,
    payload: Record<string, any> = {},
    method: 'post' | 'delete' = 'post',
  ): Promise<any> {
    const client = this.createClient(channel);
    const config = this.getConfig(channel);
    const url = this.instancePath(endpoint, config.instanceName);

    try {
      const response = await client.request({
        method: method as Method,
        url,
        data: payload,
      });
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Evolution API error: ${method.toUpperCase()} ${url} - ${this.errorMessage(error)}`,
      );
      throw error;
    }
  }

  async getInstanceStatus(channel: Channel): Promise<any> {
    const client = this.createClient(channel);
    const config = this.getConfig(channel);
    try {
      const response = await client.get(
        `/instance/connectionState/${encodeURIComponent(config.instanceName)}`,
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(`Evolution status check failed: ${this.errorMessage(error)}`);
      throw error;
    }
  }

  async fetchChats(
    channel: Channel,
    options: { limit?: number; offset?: number; isGroup?: boolean } = {},
  ): Promise<any> {
    const payload: Record<string, any> = {};
    if (options.limit !== undefined) payload.limit = options.limit;
    if (options.offset !== undefined) payload.offset = options.offset;
    if (options.isGroup !== undefined) payload.where = { isGroup: options.isGroup };
    return this.sendRequest(channel, '/chat/findChats', payload);
  }

  async fetchMessages(
    channel: Channel,
    remoteJid: string,
    limit = 50,
    offset = 0,
  ): Promise<any> {
    return this.sendRequest(channel, '/chat/findMessages', {
      where: { key: { remoteJid } },
      limit,
      offset,
    });
  }

  async configureWebhook(
    channel: Channel,
    url: string,
    events = ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'MESSAGES_DELETE'],
    headers?: Record<string, string>,
  ): Promise<any> {
    return this.sendRequest(channel, '/webhook/set', {
      webhook: {
        enabled: true,
        url,
        byEvents: true,
        base64: false,
        events,
        ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
      },
    });
  }

  async fetchProfilePicture(
    channel: Channel,
    externalContactId: string,
  ): Promise<any> {
    return this.sendRequest(channel, '/chat/fetchProfilePictureUrl', {
      number: externalContactId,
    });
  }

  async getMediaBuffer(channel: Channel, mediaIdOrUrl: string): Promise<Buffer> {
    if (this.isDataUrl(mediaIdOrUrl)) {
      return this.bufferFromDataUrl(mediaIdOrUrl);
    }
    if (/^https?:\/\//i.test(mediaIdOrUrl)) {
      const response = await axios.get(mediaIdOrUrl, {
        responseType: 'arraybuffer',
        timeout: 60000,
      });
      return Buffer.from(response.data);
    }

    const media = await this.getMediaAsBase64(channel, mediaIdOrUrl);
    return Buffer.from(media.base64, 'base64');
  }

  async resolveInboundMediaUrl(
    channel: Channel,
    externalMessageId: string,
    mimeType?: string,
  ): Promise<{ fileUrl: string; mimeType?: string }> {
    const media = await this.getMediaAsBase64(channel, externalMessageId);
    const resolvedMimeType = media.mimeType || mimeType || 'application/octet-stream';
    return {
      fileUrl: `data:${resolvedMimeType};base64,${media.base64}`,
      mimeType: resolvedMimeType,
    };
  }

  async deleteMessage(
    channel: Channel,
    externalMessageId: string,
    contactExternalId?: string,
  ): Promise<void> {
    if (!contactExternalId) {
      throw new Error('Evolution delete requires contact external id (remoteJid)');
    }

    await this.sendRequest(
      channel,
      '/chat/deleteMessageForEveryone',
      {
        id: externalMessageId,
        remoteJid: this.ensureJid(contactExternalId),
        fromMe: true,
      },
      'delete',
    );
  }

  private async getMediaAsBase64(
    channel: Channel,
    externalMessageId: string,
  ): Promise<{ base64: string; mimeType?: string }> {
    const response = await this.sendRequest(channel, '/chat/getBase64FromMediaMessage', {
      message: { key: { id: externalMessageId } },
      convertToMp4: true,
    });

    const raw =
      response?.base64 ||
      response?.data?.base64 ||
      response?.message?.base64 ||
      response?.file ||
      response?.data ||
      (typeof response === 'string' ? response : undefined);
    if (!raw || typeof raw !== 'string') {
      throw new Error(
        `Evolution getBase64FromMediaMessage returned no base64 for ${externalMessageId}`,
      );
    }

    const match = raw.match(/^data:([^;]+);base64,(.+)$/);
    return {
      base64: match ? match[2] : raw,
      mimeType:
        match?.[1] ||
        response?.mimetype ||
        response?.mimeType ||
        response?.data?.mimetype ||
        response?.data?.mimeType,
    };
  }

  private getConfig(channel: Channel): EvolutionConfig {
    const raw = (channel.config ?? {}) as Record<string, any>;
    const baseUrl = String(raw.baseUrl || '').replace(/\/+$/, '');
    const instanceName = String(raw.instanceName || raw.instance || '');
    const apikey = String(raw.apikey || raw.apiKey || raw.token || '');
    const serverApiKey =
      raw.serverApiKey || raw.globalApiKey || raw.authenticationApiKey
        ? String(raw.serverApiKey || raw.globalApiKey || raw.authenticationApiKey)
        : undefined;

    if (!baseUrl) throw new Error('Evolution channel config.baseUrl is required');
    if (!instanceName) throw new Error('Evolution channel config.instanceName is required');
    if (!apikey) throw new Error('Evolution channel config.apikey is required');

    return { baseUrl, instanceName, apikey, serverApiKey };
  }

  private instancePath(endpoint: string, instanceName: string): string {
    const clean = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const encoded = encodeURIComponent(instanceName);
    return clean.endsWith(`/${encoded}`) || clean.endsWith(`/${instanceName}`)
      ? clean
      : `${clean}/${encoded}`;
  }

  private ensureJid(value: string): string {
    const raw = String(value);
    return raw.includes('@') ? raw : `${raw}@s.whatsapp.net`;
  }

  private isDataUrl(value: string): boolean {
    return /^data:[^;]+;base64,/i.test(value);
  }

  private bufferFromDataUrl(value: string): Buffer {
    const base64 = value.replace(/^data:[^;]+;base64,/i, '');
    return Buffer.from(base64, 'base64');
  }

  private errorMessage(error: any): string {
    return (
      error.response?.data?.message ||
      error.response?.data?.error ||
      error.message ||
      'unknown error'
    );
  }
}
