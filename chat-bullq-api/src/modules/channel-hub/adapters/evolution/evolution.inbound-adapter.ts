import { Injectable, Logger } from '@nestjs/common';
import { Channel, ChannelType } from '@prisma/client';
import * as crypto from 'crypto';
import {
  ChannelLocator,
  InboundChannelPort,
} from '../../ports/inbound-channel.port';
import {
  VerificationResponse,
  WebhookParseResult,
} from '../../ports/types';
import { EvolutionMessageMapper } from './evolution.message-mapper';

@Injectable()
export class EvolutionInboundAdapter implements InboundChannelPort {
  readonly channelType = ChannelType.WHATSAPP_EVOLUTION;
  private readonly logger = new Logger(EvolutionInboundAdapter.name);

  constructor(private readonly mapper: EvolutionMessageMapper) {}

  extractLocators(
    payload: unknown,
    headers: Record<string, string>,
  ): ChannelLocator[] {
    const event = (payload ?? {}) as Record<string, any>;
    const data = event?.data ?? event?.message ?? {};
    const instanceName =
      event?.instance ||
      data?.instance ||
      event?.body?.instance ||
      event?.instanceName ||
      data?.instanceName;
    const token =
      this.extractAuthCandidate(headers) ||
      event?.token ||
      event?.apikey ||
      event?.apiKey ||
      data?.token ||
      data?.apikey ||
      data?.apiKey;
    const locator: ChannelLocator = {};
    if (instanceName) locator.instanceId = String(instanceName);
    if (token) locator.token = String(token);
    return [locator];
  }

  matchesChannel(channel: Channel, locator: ChannelLocator): boolean {
    const config = (channel.config ?? {}) as Record<string, any>;
    const instanceName = config.instanceName || config.instance;

    if (locator.instanceId && instanceName) {
      if (String(instanceName) === String(locator.instanceId)) return true;
      return this.matchesKnownToken(channel, config, locator.token);
    }

    return this.matchesKnownToken(channel, config, locator.token);
  }

  validateWebhook(
    headers: Record<string, string>,
    rawBody: Buffer,
    webhookSecret?: string,
    channel?: Channel,
  ): boolean {
    const config = (channel?.config ?? {}) as Record<string, any>;
    const expected = [
      webhookSecret,
      config.webhookSecret,
      config.apikey,
      config.apiKey,
      config.token,
    ]
      .filter(Boolean)
      .map(String);

    if (expected.length === 0) return true;

    const candidate =
      this.extractAuthCandidate(headers) || this.extractBodyToken(rawBody);
    if (!candidate) return false;
    return expected.some((secret) => this.timingSafeEqualStr(secret, candidate));
  }

  parseWebhook(payload: unknown, _channel?: Channel): WebhookParseResult {
    const result: WebhookParseResult = {
      messages: [],
      statuses: [],
      errors: [],
    };

    try {
      const event = payload as any;
      const eventType = this.normalizeEventType(
        event?.event || event?.EventType || event?.type,
      );

      if (eventType === 'messages.upsert' || eventType === 'send.message') {
        const items = this.asArray(event?.data ?? event?.message ?? event);
        for (const item of items) {
          const normalized = this.mapper.normalizeInbound({ ...event, data: item });
          if (normalized) result.messages.push(normalized);
        }
      } else if (
        eventType === 'messages.update' ||
        eventType === 'messages.delete'
      ) {
        result.statuses.push(...this.mapper.normalizeStatuses(event));
      }
    } catch (error: any) {
      this.logger.error(`Failed to parse Evolution webhook: ${error.message}`);
      result.errors.push({
        code: 'PARSE_ERROR',
        message: error.message,
        rawData: payload,
      });
    }

    return result;
  }

  handleVerification(
    _query: Record<string, string>,
    _webhookSecret?: string,
  ): VerificationResponse {
    return { statusCode: 200, body: 'OK' };
  }

  private normalizeEventType(value: any): string {
    return String(value || '')
      .toLowerCase()
      .replace(/[-_]+/g, '.');
  }

  private asArray(value: any): any[] {
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.messages)) return value.messages;
    return value ? [value] : [];
  }

  private extractAuthCandidate(headers: Record<string, string>): string | undefined {
    const raw =
      headers['x-webhook-token'] ||
      headers['x-evolution-token'] ||
      headers['x-api-key'] ||
      headers['apikey'] ||
      headers['token'] ||
      headers['authorization'];
    if (!raw) return undefined;
    const value = Array.isArray(raw) ? raw[0] : String(raw);
    return value.replace(/^Bearer\s+/i, '');
  }

  private matchesKnownToken(
    channel: Channel,
    config: Record<string, any>,
    token?: string,
  ): boolean {
    if (!token) return false;
    const candidates = [
      channel.webhookSecret,
      config.webhookSecret,
      config.apikey,
      config.apiKey,
      config.token,
    ]
      .filter(Boolean)
      .map(String);

    return candidates.some((candidate) =>
      this.timingSafeEqualStr(candidate, String(token)),
    );
  }

  private extractBodyToken(rawBody: Buffer): string | undefined {
    try {
      const json = JSON.parse(rawBody.toString('utf8')) as Record<string, any>;
      return (
        json?.token ||
        json?.apikey ||
        json?.apiKey ||
        json?.data?.token ||
        json?.data?.apikey ||
        json?.data?.apiKey ||
        undefined
      );
    } catch {
      return undefined;
    }
  }

  private timingSafeEqualStr(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ba.length !== bb.length) return false;
    try {
      return crypto.timingSafeEqual(ba, bb);
    } catch {
      return false;
    }
  }
}
