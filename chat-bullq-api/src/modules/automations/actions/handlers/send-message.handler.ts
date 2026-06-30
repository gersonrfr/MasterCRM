import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  ChannelType,
  MessageContentType,
  MessageDirection,
  MessageStatus,
  WhatsAppTemplateStatus,
} from '@prisma/client';
import {
  ActionContext,
  ActionExecutionResult,
  ActionHandler,
} from '../action.types';

interface SendMessageParams {
  mode?: 'text' | 'template';
  body?: string;
  template?: {
    channelId?: string;
    name?: string;
    language?: string | { code?: string };
    components?: Array<Record<string, unknown>>;
    text?: string;
  };
}

@Injectable()
export class SendMessageHandler implements ActionHandler {
  private readonly logger = new Logger(SendMessageHandler.name);

  readonly type = 'send_message' as const;
  // Communication failures (Uazapi 5xx, IG quota, etc.) shouldn't block
  // state-changing actions that come after. Default to continueOnError.
  readonly continueOnErrorDefault = true;

  // Simple in-process circuit breaker per channel. Three failures within
  // the rolling window opens the breaker for COOLDOWN_MS — during the
  // cooldown, send_message returns short-circuit failures so we don't
  // hammer a known-broken provider. Per-process state, no Redis sync
  // (good enough — even one hot replica protects).
  private readonly failures = new Map<string, number[]>();
  private static readonly FAIL_WINDOW_MS = 60_000;
  private static readonly FAIL_THRESHOLD = 3;
  private static readonly COOLDOWN_MS = 30_000;
  private readonly openUntil = new Map<string, number>();

  constructor(
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
  ) {}

  validateParams(params: Record<string, unknown>): void {
    const mode = params.mode === 'template' || params.template ? 'template' : 'text';
    if (mode === 'template') {
      const template = this.asRecord(params.template);
      if (!template) {
        throw new Error('send_message: "template" is required');
      }
      if (!String(template.name ?? '').trim()) {
        throw new Error('send_message: "template.name" is required');
      }
      if (!this.resolveTemplateLanguage(template)) {
        throw new Error('send_message: "template.language" is required');
      }
      return;
    }

    if (!params.body || typeof params.body !== 'string') {
      throw new Error('send_message: "body" is required (string)');
    }
    if ((params.body as string).trim().length === 0) {
      throw new Error('send_message: "body" cannot be empty');
    }
    if ((params.body as string).length > 4096) {
      throw new Error('send_message: "body" too long (max 4096 chars)');
    }
  }

  async execute(
    params: Record<string, unknown>,
    ctx: ActionContext,
  ): Promise<ActionExecutionResult> {
    const p = params as unknown as SendMessageParams;
    const { organizationId, payload, prisma } = ctx;

    if (!payload.conversationId) {
      return {
        ok: false,
        errorCode: 'no_active_channel',
        errorMessage: 'send_message requires an active conversation',
      };
    }

    const conversation = await prisma.conversation.findFirst({
      where: { id: payload.conversationId, organizationId },
      include: { channel: true, contact: { include: { channels: true } } },
    });
    if (!conversation) {
      return {
        ok: false,
        errorCode: 'invalid_ref',
        errorMessage: 'conversation not found',
      };
    }

    const contactChannel = conversation.contact.channels.find(
      (cc) => cc.channelId === conversation.channelId,
    );
    if (!contactChannel) {
      return {
        ok: false,
        errorCode: 'no_active_channel',
        errorMessage: 'contact has no binding for the conversation channel',
      };
    }

    // Circuit breaker check — same channel just blew up multiple times,
    // skip with a clear code so the run log explains the silence.
    const breakerKey = conversation.channelId;
    const openUntil = this.openUntil.get(breakerKey) ?? 0;
    if (Date.now() < openUntil) {
      return {
        ok: false,
        errorCode: 'circuit_open',
        errorMessage: `channel ${breakerKey} is in cooldown — provider failing`,
      };
    }

    try {
      const messagePayload = await this.buildMessagePayload(p, {
        organizationId,
        channelId: conversation.channelId,
        channelType: conversation.channel.type,
        prisma,
      });
      const message = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          direction: MessageDirection.OUTBOUND,
          type: messagePayload.type,
          content: messagePayload.content,
          status: MessageStatus.QUEUED,
          // senderId null = system-sent. UI shows it as "Automação".
          senderId: null,
          metadata: {
            source: 'automation',
            actorId: ctx.actorId,
            traceId: ctx.traceId,
          },
        },
      });
      await this.outboundQueue.add(
        'send-outbound',
        {
          messageId: message.id,
          channelId: conversation.channelId,
          contactExternalId: contactChannel.externalId,
          message: messagePayload,
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: true,
          removeOnFail: false,
        },
      );
      // Successful enqueue resets the failure counter. The actual delivery
      // failure (provider 5xx) won't be visible here — that's tracked by
      // the outbound queue's own dead-letter handling.
      this.failures.delete(breakerKey);
      return {
        ok: true,
        output: { messageId: message.id, channelId: conversation.channelId },
      };
    } catch (err) {
      this.recordFailure(breakerKey);
      this.logger.warn(
        `send_message failed for conv ${conversation.id}: ${(err as Error).message}`,
      );
      return {
        ok: false,
        errorCode: 'external_error',
        errorMessage: (err as Error).message,
      };
    }
  }

  private recordFailure(key: string) {
    const now = Date.now();
    const recent = (this.failures.get(key) ?? []).filter(
      (t) => now - t < SendMessageHandler.FAIL_WINDOW_MS,
    );
    recent.push(now);
    this.failures.set(key, recent);
    if (recent.length >= SendMessageHandler.FAIL_THRESHOLD) {
      this.openUntil.set(key, now + SendMessageHandler.COOLDOWN_MS);
      this.failures.delete(key);
      this.logger.error(
        `Circuit breaker OPEN for channel ${key} — cooldown ${SendMessageHandler.COOLDOWN_MS}ms`,
      );
    }
  }

  private async buildMessagePayload(
    params: SendMessageParams,
    ctx: {
      organizationId: string;
      channelId: string;
      channelType: ChannelType;
      prisma: any;
    },
  ): Promise<{ type: MessageContentType; content: Record<string, any> }> {
    const mode = params.mode === 'template' || params.template ? 'template' : 'text';
    if (mode !== 'template') {
      return {
        type: MessageContentType.TEXT,
        content: { text: String(params.body ?? '') },
      };
    }

    if (ctx.channelType !== ChannelType.WHATSAPP_OFFICIAL) {
      throw new Error('send_message: templates require WHATSAPP_OFFICIAL channel');
    }

    const input = this.asRecord(params.template);
    if (!input) {
      throw new Error('send_message: invalid template');
    }
    const name = String(input.name ?? '').trim();
    const language = this.resolveTemplateLanguage(input);
    const inputChannelId = String(input.channelId ?? '').trim();
    if (inputChannelId && inputChannelId !== ctx.channelId) {
      throw new Error(
        'send_message: template channel differs from active conversation channel',
      );
    }
    const cached = await ctx.prisma.whatsAppTemplate.findFirst({
      where: {
        organizationId: ctx.organizationId,
        channelId: ctx.channelId,
        name,
        language,
        status: WhatsAppTemplateStatus.APPROVED,
      },
      select: {
        id: true,
        name: true,
        language: true,
        category: true,
        components: true,
      },
    });
    if (!cached) {
      throw new Error('send_message: template is not approved for this channel');
    }

    const components = Array.isArray(input.components) ? input.components : [];
    if (this.hasEmptyTemplateParameter(components)) {
      throw new Error('send_message: template parameters cannot be empty');
    }
    const template: Record<string, any> = {
      name,
      language: { code: language },
    };
    if (components.length > 0) {
      template.components = components;
    }
    const text =
      typeof input.text === 'string' && input.text.trim()
        ? input.text
        : this.renderTemplateText(cached.components, components);

    return {
      type: MessageContentType.TEMPLATE,
      content: {
        template,
        templateId: cached.id,
        templateName: cached.name,
        templateLanguage: cached.language,
        templateCategory: cached.category,
        ...(text ? { text } : {}),
      },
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
    sentComponents: Array<Record<string, unknown>>,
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
    ) as any;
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

  private hasEmptyTemplateParameter(
    components: Array<Record<string, unknown>>,
  ): boolean {
    return components.some((component: any) => {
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
}
