import { Injectable, Logger } from '@nestjs/common';
import { Channel, ChannelType } from '@prisma/client';
import { OutboundChannelPort } from '../../ports/outbound-channel.port';
import {
  NormalizedOutboundMessage,
  RateLimitConfig,
  SendResult,
} from '../../ports/types';
import { EvolutionHttpClient } from './evolution.http-client';
import { EvolutionMessageMapper } from './evolution.message-mapper';

@Injectable()
export class EvolutionOutboundAdapter implements OutboundChannelPort {
  readonly channelType = ChannelType.WHATSAPP_EVOLUTION;
  private readonly logger = new Logger(EvolutionOutboundAdapter.name);

  constructor(
    private readonly mapper: EvolutionMessageMapper,
    private readonly httpClient: EvolutionHttpClient,
  ) {}

  async sendMessage(
    channel: Channel,
    contactExternalId: string,
    message: NormalizedOutboundMessage,
  ): Promise<SendResult> {
    const { endpoint, payload, method } = this.mapper.denormalize(
      message,
      contactExternalId,
    );
    const response = await this.httpClient.sendRequest(
      channel,
      endpoint,
      payload,
      method,
    );

    return {
      externalId: this.extractExternalMessageId(response),
      providerResponse: response,
    };
  }

  async sendTypingIndicator(
    channel: Channel,
    contactExternalId: string,
  ): Promise<void> {
    const number = contactExternalId.replace(/@(s\.whatsapp\.net|c\.us|g\.us|lid)$/g, '');
    try {
      await this.httpClient.sendRequest(channel, '/chat/sendPresence', {
        number,
        presence: 'composing',
        options: { delay: 1000, presence: 'composing' },
      });
    } catch (error: any) {
      this.logger.warn(`Evolution typing indicator failed: ${error.message}`);
    }
  }

  async getMediaUrl(_channel: Channel, mediaId: string): Promise<string> {
    return mediaId;
  }

  async downloadMedia(channel: Channel, mediaId: string): Promise<Buffer> {
    return this.httpClient.getMediaBuffer(channel, mediaId);
  }

  async resolveInboundMediaUrl(
    channel: Channel,
    hint: { externalMessageId: string; mediaId?: string; mimeType?: string },
  ): Promise<{ fileUrl: string; mimeType?: string }> {
    return this.httpClient.resolveInboundMediaUrl(
      channel,
      hint.mediaId || hint.externalMessageId,
      hint.mimeType,
    );
  }

  async deleteMessage(
    channel: Channel,
    externalMessageId: string,
    contactExternalId?: string,
  ): Promise<void> {
    await this.httpClient.deleteMessage(
      channel,
      externalMessageId,
      contactExternalId,
    );
  }

  getRateLimits(): RateLimitConfig {
    return {
      maxPerSecond: 1,
      maxPerMinute: 30,
      windowMs: 60000,
    };
  }

  private extractExternalMessageId(response: any): string {
    const candidates = [
      response?.key?.id,
      response?.data?.key?.id,
      response?.message?.key?.id,
      response?.data?.message?.key?.id,
      response?.keyId,
      response?.data?.keyId,
      response?.messageid,
      response?.messageId,
      response?.data?.messageid,
      response?.data?.messageId,
      response?.id,
      response?.data?.id,
    ];
    const value = candidates.find(
      (candidate) => typeof candidate === 'string' && candidate.trim(),
    );
    return value ? String(value) : '';
  }
}
