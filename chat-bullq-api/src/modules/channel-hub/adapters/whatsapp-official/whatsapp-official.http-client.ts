import { Injectable, Logger } from '@nestjs/common';
import { Channel } from '@prisma/client';
import axios, { AxiosInstance, AxiosResponse } from 'axios';

interface WaOfficialConfig {
  accessToken: string;
  phoneNumberId: string;
  businessAccountId?: string;
  apiVersion?: string;
}

export interface CreateWaTemplateInput {
  name: string;
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
  language: string;
  parameterFormat?: 'POSITIONAL' | 'NAMED';
  components: Array<Record<string, unknown>>;
}

export interface DeleteWaTemplateInput {
  name: string;
}

interface MetaTemplateListResponse {
  data?: any[];
  paging?: {
    next?: string;
  };
}

@Injectable()
export class WhatsAppOfficialHttpClient {
  private readonly logger = new Logger(WhatsAppOfficialHttpClient.name);

  private getConfig(channel: Channel): WaOfficialConfig {
    const config = channel.config as Record<string, any>;
    return {
      accessToken: config.accessToken,
      phoneNumberId: config.phoneNumberId,
      businessAccountId: config.businessAccountId,
      apiVersion: config.apiVersion || 'v21.0',
    };
  }

  private createClient(channel: Channel): AxiosInstance {
    const cfg = this.getConfig(channel);
    return axios.create({
      baseURL: `https://graph.facebook.com/${cfg.apiVersion}`,
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
      timeout: 30000,
    });
  }

  async sendMessage(
    channel: Channel,
    payload: Record<string, any>,
  ): Promise<any> {
    const cfg = this.getConfig(channel);
    const client = this.createClient(channel);
    try {
      const { data } = await client.post(
        `/${cfg.phoneNumberId}/messages`,
        payload,
      );
      return data;
    } catch (error: any) {
      this.logger.error(
        `WA Official API error: ${error.response?.data?.error?.message || error.message}`,
      );
      throw error;
    }
  }

  async getMediaUrl(channel: Channel, mediaId: string): Promise<string> {
    const client = this.createClient(channel);
    const { data } = await client.get(`/${mediaId}`);
    return data.url;
  }

  async downloadMedia(channel: Channel, url: string): Promise<Buffer> {
    const cfg = this.getConfig(channel);
    const response = await axios.get(url, {
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
      responseType: 'arraybuffer',
      timeout: 60000,
    });
    return Buffer.from(response.data);
  }

  async verifyPhoneNumber(channel: Channel): Promise<any> {
    const cfg = this.getConfig(channel);
    const client = this.createClient(channel);
    try {
      const { data } = await client.get(`/${cfg.phoneNumberId}`);
      return data;
    } catch (error: any) {
      this.logger.error(`WA Official verify failed: ${error.message}`);
      throw error;
    }
  }

  async listMessageTemplates(channel: Channel): Promise<any[]> {
    const cfg = this.getConfig(channel);
    if (!cfg.businessAccountId) {
      throw new Error('businessAccountId required to list templates');
    }

    const client = this.createClient(channel);
    const fields = [
      'id',
      'name',
      'language',
      'status',
      'category',
      'components',
      'rejected_reason',
      'quality_score',
      'parameter_format',
    ].join(',');
    const templates: any[] = [];
    let nextUrl: string | null = `/${cfg.businessAccountId}/message_templates`;
    let params: Record<string, any> | undefined = { fields, limit: 100 };

    try {
      while (nextUrl) {
        const currentUrl: string = nextUrl;
        const response: AxiosResponse<MetaTemplateListResponse> =
          await client.get<MetaTemplateListResponse>(currentUrl, {
            params,
          });
        const page: MetaTemplateListResponse = response.data;
        templates.push(...(Array.isArray(page.data) ? page.data : []));
        nextUrl =
          typeof page.paging?.next === 'string' ? page.paging.next : null;
        params = undefined;
      }
    } catch (error: any) {
      this.logger.error(
        `WA Official templates list error: ${
          error.response?.data?.error?.message || error.message
        }`,
      );
      throw error;
    }

    return templates;
  }

  async createMessageTemplate(
    channel: Channel,
    input: CreateWaTemplateInput,
  ): Promise<any> {
    const cfg = this.getConfig(channel);
    if (!cfg.businessAccountId) {
      throw new Error('businessAccountId required to create templates');
    }

    const client = this.createClient(channel);
    const payload: Record<string, any> = {
      name: input.name,
      category: input.category,
      language: input.language,
      components: input.components,
    };
    if (input.parameterFormat) {
      payload.parameter_format = input.parameterFormat;
    }
    try {
      const { data } = await client.post(
        `/${cfg.businessAccountId}/message_templates`,
        payload,
      );
      return data;
    } catch (error: any) {
      this.logger.error(
        `WA Official template create error: ${
          error.response?.data?.error?.message || error.message
        }`,
      );
      throw error;
    }
  }

  async deleteMessageTemplate(
    channel: Channel,
    input: DeleteWaTemplateInput,
  ): Promise<any> {
    const cfg = this.getConfig(channel);
    if (!cfg.businessAccountId) {
      throw new Error('businessAccountId required to delete templates');
    }

    const client = this.createClient(channel);
    try {
      const { data } = await client.delete(
        `/${cfg.businessAccountId}/message_templates`,
        { params: { name: input.name } },
      );
      return data;
    } catch (error: any) {
      this.logger.error(
        `WA Official template delete error: ${
          error.response?.data?.error?.message || error.message
        }`,
      );
      throw error;
    }
  }

  /**
   * Subscribes our app to receive webhooks for this WABA. Idempotent on
   * Meta's side — re-calling is safe. Requires `whatsapp_business_management`
   * scope on the access token.
   */
  async subscribeApp(channel: Channel): Promise<any> {
    const cfg = this.getConfig(channel);
    if (!cfg.businessAccountId) {
      throw new Error('businessAccountId required to subscribe app');
    }
    const client = this.createClient(channel);
    const { data } = await client.post(`/${cfg.businessAccountId}/subscribed_apps`);
    return data;
  }
}
