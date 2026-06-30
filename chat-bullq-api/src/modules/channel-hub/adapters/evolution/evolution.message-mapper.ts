import { Injectable } from '@nestjs/common';
import { ChannelType } from '@prisma/client';
import {
  MessageContentType,
  NormalizedInboundMessage,
  NormalizedMessageContent,
  NormalizedOutboundMessage,
  StatusUpdate,
} from '../../ports/types';

@Injectable()
export class EvolutionMessageMapper {
  normalizeInbound(event: any): NormalizedInboundMessage | null {
    const data = this.unwrapEventData(event);
    if (!data) return null;

    const key = data.key || data.message?.key || {};
    const message = this.unwrapMessage(data.message || data.content || {});
    const messageEntry = this.firstMessageEntry(message);
    const remoteJid =
      key.remoteJid ||
      data.remoteJid ||
      data.chatId ||
      data.chatid ||
      data.from ||
      data.id?.remoteJid;
    if (!remoteJid) return null;

    const externalMessageId = this.extractWhatsAppMessageId(data) || '';
    if (!externalMessageId) return null;

    const isGroup = String(remoteJid).endsWith('@g.us');
    const isEcho = key.fromMe === true || data.fromMe === true;
    const phone = this.stripJid(remoteJid);
    const pushName =
      data.pushName ||
      data.pushname ||
      data.senderName ||
      data.sender?.pushName ||
      data.verifiedBizName;
    const contextInfo = this.extractContextInfo(messageEntry?.node);

    const normalized: NormalizedInboundMessage = {
      externalMessageId: String(externalMessageId),
      externalContactId: String(remoteJid),
      contactName: isGroup ? undefined : isEcho ? undefined : pushName,
      contactPhone: isGroup ? undefined : phone,
      channelType: ChannelType.WHATSAPP_EVOLUTION,
      timestamp: this.parseTimestamp(
        data.messageTimestamp || data.timestamp || event?.date_time,
      ),
      type: this.resolveContentType(data, messageEntry),
      content: this.extractContent(data, messageEntry, String(externalMessageId)),
      isForwarded: !!contextInfo?.isForwarded,
      isGroup,
      isEcho,
      senderName: isGroup
        ? pushName || key.participant?.replace(/@.+/, '') || undefined
        : isEcho
          ? pushName || undefined
          : undefined,
      rawPayload: event,
    };

    const quotedId =
      contextInfo?.stanzaId ||
      messageEntry?.node?.contextInfo?.stanzaId ||
      data.contextInfo?.stanzaId;
    if (quotedId) {
      normalized.replyTo = { externalMessageId: String(quotedId) };
    }

    return normalized;
  }

  normalizeStatuses(event: any): StatusUpdate[] {
    const data = event?.data ?? event?.message ?? event;
    const items: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.messages)
        ? data.messages
        : [data];

    return items
      .map((item: any) => this.normalizeStatusItem(item, event))
      .filter((status: StatusUpdate | null): status is StatusUpdate => !!status);
  }

  denormalize(
    message: NormalizedOutboundMessage,
    contactExternalId: string,
  ): { endpoint: string; payload: Record<string, any>; method?: 'post' | 'delete' } {
    const number = this.stripJid(contactExternalId);
    const replyId = message.replyTo?.externalMessageId;
    const withQuoted = <T extends Record<string, any>>(payload: T): T =>
      replyId
        ? ({
            ...payload,
            quoted: {
              key: { id: replyId },
              message: { conversation: message.replyTo?.previewText || '' },
            },
          } as T)
        : payload;

    switch (message.type) {
      case MessageContentType.TEXT:
        return {
          endpoint: '/message/sendText',
          payload: withQuoted({
            number,
            text: message.content.text || '',
            delay: 1000,
          }),
        };

      case MessageContentType.IMAGE:
        return {
          endpoint: '/message/sendMedia',
          payload: withQuoted({
            number,
            mediatype: 'image',
            mimetype: message.content.mimeType || 'image/jpeg',
            media: message.content.mediaUrl,
            fileName: message.content.fileName || 'image.jpg',
            caption: message.content.caption || '',
          }),
        };

      case MessageContentType.AUDIO:
        return {
          endpoint: '/message/sendWhatsAppAudio',
          payload: withQuoted({
            number,
            audio: message.content.mediaUrl,
            delay: 1000,
          }),
        };

      case MessageContentType.VIDEO:
        return {
          endpoint: '/message/sendMedia',
          payload: withQuoted({
            number,
            mediatype: 'video',
            mimetype: message.content.mimeType || 'video/mp4',
            media: message.content.mediaUrl,
            fileName: message.content.fileName || 'video.mp4',
            caption: message.content.caption || '',
          }),
        };

      case MessageContentType.DOCUMENT:
        return {
          endpoint: '/message/sendMedia',
          payload: withQuoted({
            number,
            mediatype: 'document',
            mimetype: message.content.mimeType || 'application/octet-stream',
            media: message.content.mediaUrl,
            fileName: message.content.fileName || 'document',
            caption: message.content.caption || '',
          }),
        };

      case MessageContentType.STICKER:
        return {
          endpoint: '/message/sendSticker',
          payload: withQuoted({
            number,
            sticker: message.content.mediaUrl,
            delay: 1000,
          }),
        };

      case MessageContentType.LOCATION:
        return {
          endpoint: '/message/sendLocation',
          payload: withQuoted({
            number,
            latitude: message.content.latitude,
            longitude: message.content.longitude,
            name: message.content.text || '',
            address: '',
          }),
        };

      case MessageContentType.REACTION:
        return {
          endpoint: '/message/sendReaction',
          payload: {
            key: {
              remoteJid: this.ensureJid(contactExternalId),
              fromMe: false,
              id: message.content.reaction?.targetMessageId,
            },
            reaction: message.content.reaction?.emoji || '',
          },
        };

      default:
        return {
          endpoint: '/message/sendText',
          payload: withQuoted({ number, text: message.content.text || '' }),
        };
    }
  }

  private normalizeStatusItem(item: any, event: any): StatusUpdate | null {
    if (!item) return null;
    const id = this.extractWhatsAppMessageId(item);
    if (!id) return null;

    const rawStatus =
      item.update?.status ??
      item.status ??
      item.ack ??
      item.message?.status ??
      event?.status;
    const status = this.mapStatus(rawStatus);
    if (!status) return null;

    return {
      externalMessageId: String(id),
      status,
      timestamp: this.parseTimestamp(
        item.messageTimestamp || item.timestamp || event?.date_time,
      ),
    };
  }

  private mapStatus(value: any): StatusUpdate['status'] | null {
    if (typeof value === 'number') {
      const numericMap: Record<number, StatusUpdate['status']> = {
        0: 'failed',
        1: 'sent',
        2: 'sent',
        3: 'delivered',
        4: 'read',
        5: 'read',
      };
      return numericMap[value] ?? null;
    }

    const normalized = String(value || '')
      .toLowerCase()
      .replace(/\s+/g, '_');
    const stringMap: Record<string, StatusUpdate['status']> = {
      pending: 'sent',
      sent: 'sent',
      server_ack: 'sent',
      delivery_ack: 'delivered',
      delivered: 'delivered',
      read: 'read',
      played: 'read',
      error: 'failed',
      failed: 'failed',
    };
    return stringMap[normalized] ?? null;
  }

  private extractWhatsAppMessageId(node: any): string | undefined {
    const key = node?.key || node?.message?.key || {};
    const candidates = [
      key?.id,
      node?.keyId,
      node?.key_id,
      node?.messageKey?.id,
      node?.update?.key?.id,
      node?.update?.keyId,
      node?.id,
      node?.messageid,
      node?.messageId,
      node?.message?.keyId,
      node?.message?.id,
    ];
    const value = candidates.find(
      (candidate) => typeof candidate === 'string' && candidate.trim(),
    );
    return value ? String(value) : undefined;
  }

  private resolveContentType(
    data: any,
    entry: { type: string; node: any } | null,
  ): MessageContentType {
    const explicit = String(data.messageType || data.type || '').toLowerCase();
    const type = (entry?.type || explicit).toLowerCase();

    if (type === 'conversation' || type.includes('extendedtext') || explicit === 'text')
      return MessageContentType.TEXT;
    if (type.includes('image')) return MessageContentType.IMAGE;
    if (type.includes('audio') || type.includes('ptt')) return MessageContentType.AUDIO;
    if (type.includes('video')) return MessageContentType.VIDEO;
    if (type.includes('document')) return MessageContentType.DOCUMENT;
    if (type.includes('sticker')) return MessageContentType.STICKER;
    if (type.includes('location')) return MessageContentType.LOCATION;
    if (type.includes('reaction')) return MessageContentType.REACTION;
    if (type.includes('button') || type.includes('list')) return MessageContentType.INTERACTIVE;
    if (type.includes('protocol')) return MessageContentType.SYSTEM;
    return MessageContentType.TEXT;
  }

  private extractContent(
    data: any,
    entry: { type: string; node: any } | null,
    externalMessageId: string,
  ): NormalizedMessageContent {
    const type = (entry?.type || data.messageType || '').toLowerCase();
    const node = entry?.node;

    if (!entry && typeof data.text === 'string') return { text: data.text };
    if (type === 'conversation') return { text: String(node || '') };
    if (type.includes('extendedtext')) return { text: node?.text || '' };

    if (type.includes('image')) {
      return this.mediaContent(node, externalMessageId, {
        caption: node?.caption,
        defaultMimeType: 'image/jpeg',
      });
    }
    if (type.includes('audio') || type.includes('ptt')) {
      return this.mediaContent(node, externalMessageId, {
        defaultMimeType: 'audio/ogg',
      });
    }
    if (type.includes('video')) {
      return this.mediaContent(node, externalMessageId, {
        caption: node?.caption,
        defaultMimeType: 'video/mp4',
      });
    }
    if (type.includes('document')) {
      return this.mediaContent(node, externalMessageId, {
        caption: node?.caption,
        fileName: node?.fileName || node?.title,
        defaultMimeType: 'application/octet-stream',
      });
    }
    if (type.includes('sticker')) {
      return this.mediaContent(node, externalMessageId, {
        defaultMimeType: 'image/webp',
      });
    }
    if (type.includes('location')) {
      return {
        latitude: Number(node?.degreesLatitude ?? node?.latitude),
        longitude: Number(node?.degreesLongitude ?? node?.longitude),
        text: node?.name || node?.address,
      };
    }
    if (type.includes('reaction')) {
      return {
        reaction: {
          emoji: node?.text || '',
          targetMessageId: node?.key?.id || '',
        },
      };
    }
    if (type.includes('button') || type.includes('list')) {
      return {
        text:
          node?.selectedDisplayText ||
          node?.title ||
          node?.description ||
          '[Interactive message]',
        interactive: {
          type,
          buttonId: node?.selectedButtonId,
          listRowId: node?.singleSelectReply?.selectedRowId,
        },
      };
    }
    if (type.includes('protocol')) {
      return { text: '[Message revoked]' };
    }

    return { text: data.text || data.body || '[Unsupported message type]' };
  }

  private mediaContent(
    node: any,
    externalMessageId: string,
    options: { caption?: string; fileName?: string; defaultMimeType: string },
  ): NormalizedMessageContent {
    const mimeType = node?.mimetype || options.defaultMimeType;
    const base64 = node?.base64 || node?.mediaBase64;
    const dataUrl =
      typeof base64 === 'string' && base64
        ? base64.startsWith('data:')
          ? base64
          : `data:${mimeType};base64,${base64}`
        : undefined;

    return {
      mediaId: externalMessageId,
      mediaUrl: dataUrl,
      mimeType,
      fileName: options.fileName,
      fileSize: this.toNumber(node?.fileLength),
      caption: options.caption,
    };
  }

  private unwrapEventData(event: any): any | null {
    const data = event?.data ?? event?.message ?? event;
    if (Array.isArray(data)) return data[0] ?? null;
    if (data?.messages && Array.isArray(data.messages)) return data.messages[0] ?? null;
    return data ?? null;
  }

  private unwrapMessage(message: any): any {
    let current = message || {};
    while (
      current?.ephemeralMessage?.message ||
      current?.viewOnceMessage?.message ||
      current?.viewOnceMessageV2?.message ||
      current?.documentWithCaptionMessage?.message
    ) {
      current =
        current.ephemeralMessage?.message ||
        current.viewOnceMessage?.message ||
        current.viewOnceMessageV2?.message ||
        current.documentWithCaptionMessage?.message;
    }
    return current;
  }

  private firstMessageEntry(message: any): { type: string; node: any } | null {
    if (!message || typeof message !== 'object') return null;
    const ignored = new Set([
      'messageContextInfo',
      'senderKeyDistributionMessage',
      'deviceSentMessage',
    ]);
    const key = Object.keys(message).find((k) => !ignored.has(k));
    return key ? { type: key, node: message[key] } : null;
  }

  private extractContextInfo(node: any): any {
    return node?.contextInfo || node?.message?.contextInfo || undefined;
  }

  private parseTimestamp(value: any): Date {
    const raw =
      typeof value === 'object' && value !== null && 'low' in value
        ? value.low
        : value;
    const num = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
    if (!num || isNaN(num)) return new Date();
    return new Date(num > 9999999999 ? num : num * 1000);
  }

  private toNumber(value: any): number | undefined {
    const num = typeof value === 'string' ? parseInt(value, 10) : Number(value);
    return num && !isNaN(num) ? num : undefined;
  }

  private stripJid(value: string): string {
    return String(value).replace(/@(s\.whatsapp\.net|c\.us|g\.us|lid|broadcast)$/g, '');
  }

  private ensureJid(value: string): string {
    const raw = String(value);
    return raw.includes('@') ? raw : `${raw}@s.whatsapp.net`;
  }
}
