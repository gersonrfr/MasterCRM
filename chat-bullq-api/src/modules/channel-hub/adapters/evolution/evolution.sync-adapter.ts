import { Injectable, Logger } from '@nestjs/common';
import { Channel, ChannelType, MessageDirection } from '@prisma/client';
import { HistorySyncPort } from '../../ports/history-sync.port';
import {
  FetchConversationsResult,
  FetchMessagesResult,
  HistorySyncFilters,
  NormalizedHistoricalConversation,
  NormalizedHistoricalMessage,
  SyncCapabilities,
} from '../../ports/types';
import { EvolutionHttpClient } from './evolution.http-client';
import { EvolutionMessageMapper } from './evolution.message-mapper';

@Injectable()
export class EvolutionSyncAdapter implements HistorySyncPort {
  readonly channelType = ChannelType.WHATSAPP_EVOLUTION;
  private readonly logger = new Logger(EvolutionSyncAdapter.name);

  constructor(
    private readonly httpClient: EvolutionHttpClient,
    private readonly mapper: EvolutionMessageMapper,
  ) {}

  getSyncCapabilities(): SyncCapabilities {
    return {
      supportsHistoryImport: true,
      supportsDeltaSync: true,
      defaultLookbackDays: 30,
      maxLookbackDays: 365,
    };
  }

  async fetchConversations(
    channel: Channel,
    filters: HistorySyncFilters,
    cursor?: string,
    limit = 50,
  ): Promise<FetchConversationsResult> {
    const offset = cursor ? parseInt(cursor, 10) || 0 : 0;
    const response = await this.httpClient.fetchChats(channel, { limit, offset });
    const rawChats = this.extractArray(response, ['chats', 'data', 'records']);

    const conversations: NormalizedHistoricalConversation[] = [];
    for (const raw of rawChats) {
      const normalized = this.normalizeConversation(raw);
      if (!normalized) continue;
      if (
        filters.sinceTimestamp &&
        normalized.lastMessageAt &&
        normalized.lastMessageAt < filters.sinceTimestamp
      ) {
        continue;
      }
      conversations.push(normalized);
    }

    return {
      conversations,
      nextCursor: this.nextCursor(response, offset, rawChats.length),
    };
  }

  async fetchMessages(
    channel: Channel,
    externalConversationId: string,
    filters: HistorySyncFilters,
    cursor?: string,
    limit = 50,
  ): Promise<FetchMessagesResult> {
    const offset = cursor ? parseInt(cursor, 10) || 0 : 0;
    const response = await this.httpClient.fetchMessages(
      channel,
      externalConversationId,
      limit,
      offset,
    );
    const rawMessages = this.extractArray(response, ['messages', 'data', 'records']);

    const messages: NormalizedHistoricalMessage[] = [];
    let reachedLookbackLimit = false;

    for (const raw of rawMessages) {
      const normalized = this.mapper.normalizeInbound({
        event: 'messages.upsert',
        data: raw,
      });
      if (!normalized) continue;

      if (filters.sinceTimestamp && normalized.timestamp < filters.sinceTimestamp) {
        reachedLookbackLimit = true;
        break;
      }

      messages.push({
        externalMessageId: normalized.externalMessageId,
        externalConversationId,
        externalContactId: externalConversationId,
        direction: normalized.isEcho
          ? MessageDirection.OUTBOUND
          : MessageDirection.INBOUND,
        timestamp: normalized.timestamp,
        type: normalized.type,
        content: normalized.content,
        senderName: normalized.senderName,
        replyToExternalId: normalized.replyTo?.externalMessageId,
        rawPayload: raw,
      });
    }

    return {
      messages,
      nextCursor: reachedLookbackLimit
        ? undefined
        : this.nextCursor(response, offset, rawMessages.length),
    };
  }

  private normalizeConversation(raw: any): NormalizedHistoricalConversation | null {
    if (!raw) return null;
    const externalId =
      raw.id ||
      raw.remoteJid ||
      raw.jid ||
      raw.waJid ||
      raw.key?.remoteJid ||
      raw.contact?.id;
    if (!externalId) return null;

    const isGroup = !!raw.isGroup || String(externalId).endsWith('@g.us');
    const name =
      raw.name ||
      raw.pushName ||
      raw.contact?.pushName ||
      raw.contact?.name ||
      raw.lastMessage?.pushName ||
      String(externalId);
    const lastMessageAt = this.parseTs(
      raw.updatedAt ||
        raw.conversationTimestamp ||
        raw.lastMessage?.messageTimestamp ||
        raw.messageTimestamp,
    );

    return {
      externalConversationId: String(externalId),
      externalContactId: String(externalId),
      contactName: name,
      contactPhone: isGroup ? undefined : this.stripJid(String(externalId)),
      contactAvatarUrl:
        raw.profilePictureUrl || raw.profilePicUrl || raw.picture || undefined,
      isGroup,
      lastMessageAt,
      unreadCount: Number(raw.unreadCount ?? raw.unreadMessages ?? 0),
      rawPayload: raw,
    };
  }

  private extractArray(response: any, keys: string[]): any[] {
    if (Array.isArray(response)) return response;
    const candidates = [
      response,
      response?.data,
      response?.response,
      response?.result,
      ...keys.map((key) => response?.[key]),
      ...keys.map((key) => response?.data?.[key]),
      ...keys.map((key) => response?.[key]?.records),
      ...keys.map((key) => response?.data?.[key]?.records),
    ];
    const found = candidates.find((candidate) => Array.isArray(candidate));
    return found ?? [];
  }

  private nextCursor(
    response: any,
    offset: number,
    count: number,
  ): string | undefined {
    const explicit =
      response?.nextCursor ||
      response?.cursor?.next ||
      response?.pagination?.nextCursor;
    if (explicit) return String(explicit);

    const hasNext =
      response?.hasNextPage ??
      response?.pagination?.hasNextPage ??
      response?.pagination?.hasNext;
    if (hasNext === true) return String(offset + count);

    return undefined;
  }

  private parseTs(value: any): Date | undefined {
    const raw =
      typeof value === 'object' && value !== null && 'low' in value
        ? value.low
        : value;
    if (!raw) return undefined;
    const num = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
    if (!num || isNaN(num)) return undefined;
    return new Date(num > 9999999999 ? num : num * 1000);
  }

  private stripJid(value: string): string {
    return value.replace(/@(s\.whatsapp\.net|c\.us|g\.us|lid|broadcast)$/g, '');
  }
}
