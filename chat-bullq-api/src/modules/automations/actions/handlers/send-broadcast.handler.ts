import { Injectable, Logger } from '@nestjs/common';
import {
  ActionContext,
  ActionExecutionResult,
  ActionHandler,
} from '../action.types';
import { BroadcastsService } from '../../../broadcasts/broadcasts.service';

interface SendBroadcastParams {
  name?: string;
  description?: string;
  channelId?: string;
  templateId?: string;
  template?: Record<string, unknown>;
  audienceMode?: 'event_contact' | 'custom';
  audience?: {
    contactIds?: string[];
    tagIds?: string[];
    pipelineId?: string;
    stageId?: string;
    limit?: number;
  };
  startNow?: boolean;
  sendDelayMinSeconds?: number;
  sendDelayMaxSeconds?: number;
}

type ResolvedBroadcastAudience = {
  contactIds: string[];
  tagIds: string[];
  pipelineId?: string;
  stageId?: string;
  limit: number;
};

@Injectable()
export class SendBroadcastHandler implements ActionHandler {
  private readonly logger = new Logger(SendBroadcastHandler.name);

  readonly type = 'send_broadcast' as const;
  readonly continueOnErrorDefault = true;

  constructor(private readonly broadcasts: BroadcastsService) {}

  validateParams(params: Record<string, unknown>): void {
    const p = params as unknown as SendBroadcastParams;
    if (!String(p.name ?? '').trim()) {
      throw new Error('send_broadcast: "name" is required');
    }
    if (String(p.name ?? '').trim().length > 120) {
      throw new Error('send_broadcast: "name" too long (max 120 chars)');
    }
    if (!String(p.channelId ?? '').trim()) {
      throw new Error('send_broadcast: "channelId" is required');
    }
    if (!String(p.templateId ?? '').trim()) {
      throw new Error('send_broadcast: "templateId" is required');
    }
    const template = this.asRecord(p.template);
    if (!template) {
      throw new Error('send_broadcast: "template" is required');
    }
    if (!String(template.name ?? '').trim()) {
      throw new Error('send_broadcast: "template.name" is required');
    }
    if (!this.resolveTemplateLanguage(template)) {
      throw new Error('send_broadcast: "template.language" is required');
    }
    if (this.hasEmptyTemplateParameter(template)) {
      throw new Error('send_broadcast: template parameters cannot be empty');
    }

    const audience = this.asRecord(p.audience) ?? {};
    if (
      p.audienceMode !== undefined &&
      p.audienceMode !== 'event_contact' &&
      p.audienceMode !== 'custom'
    ) {
      throw new Error(
        'send_broadcast: "audienceMode" must be "event_contact" or "custom"',
      );
    }
    if (
      audience.contactIds !== undefined &&
      !Array.isArray(audience.contactIds)
    ) {
      throw new Error('send_broadcast: "audience.contactIds" must be an array');
    }
    if (audience.tagIds !== undefined && !Array.isArray(audience.tagIds)) {
      throw new Error('send_broadcast: "audience.tagIds" must be an array');
    }
    const limit = Number(audience.limit ?? 1);
    if (!Number.isFinite(limit) || limit < 1 || limit > 1000) {
      throw new Error('send_broadcast: "audience.limit" must be 1-1000');
    }
    this.validateDelaySeconds(p.sendDelayMinSeconds, 'sendDelayMinSeconds', 5, 600);
    this.validateDelaySeconds(p.sendDelayMaxSeconds, 'sendDelayMaxSeconds', 5, 900);
  }

  async execute(
    params: Record<string, unknown>,
    ctx: ActionContext,
  ): Promise<ActionExecutionResult> {
    const p = params as unknown as SendBroadcastParams;
    try {
      const template = this.asRecord(p.template);
      if (!template) {
        return {
          ok: false,
          errorCode: 'invalid_params',
          errorMessage: 'send_broadcast: invalid template',
        };
      }

      const campaign = await this.broadcasts.create(
        ctx.organizationId,
        ctx.actorId,
        {
          name: String(p.name ?? '').trim(),
          description:
            String(p.description ?? '').trim() ||
            `Criado pela automação ${ctx.traceId}`,
          channelId: String(p.channelId ?? '').trim(),
          templateId: String(p.templateId ?? '').trim(),
          template,
          previewText:
            typeof template.text === 'string' ? template.text : undefined,
          audience: this.resolveAudience(p, ctx),
          startNow: p.startNow !== false,
          sendDelayMinSeconds: p.sendDelayMinSeconds,
          sendDelayMaxSeconds: p.sendDelayMaxSeconds,
        },
      );

      return {
        ok: true,
        output: {
          campaignId: campaign.id,
          status: campaign.status,
          totalCount: campaign.totalCount,
          channelId: campaign.channelId,
          templateName: campaign.templateName,
        },
      };
    } catch (err) {
      const message = (err as Error).message;
      this.logger.warn(`send_broadcast failed: ${message}`);
      return {
        ok: false,
        errorCode: 'external_error',
        errorMessage: message,
      };
    }
  }

  private audienceFromContext(ctx: ActionContext) {
    const contactId = String(ctx.payload.contactId ?? '').trim();
    if (!contactId) {
      throw new Error('send_broadcast: event contact is unavailable');
    }
    return {
      contactIds: [contactId],
      tagIds: [],
      limit: 1,
    };
  }

  private resolveAudience(p: SendBroadcastParams, ctx: ActionContext) {
    if (p.audienceMode === 'event_contact') {
      return this.audienceFromContext(ctx);
    }

    const audience = this.normalizeAudience(p.audience);
    if (p.audienceMode === 'custom' || this.hasCustomAudience(audience)) {
      return audience;
    }

    return this.audienceFromContext(ctx);
  }

  private normalizeAudience(audience?: SendBroadcastParams['audience']) {
    return {
      contactIds: this.normalizeStringArray(audience?.contactIds),
      tagIds: this.normalizeStringArray(audience?.tagIds),
      pipelineId: String(audience?.pipelineId ?? '').trim() || undefined,
      stageId: String(audience?.stageId ?? '').trim() || undefined,
      limit: Math.max(
        1,
        Math.min(1000, Math.floor(Number(audience?.limit ?? 1000) || 1000)),
      ),
    };
  }

  private hasCustomAudience(audience: ResolvedBroadcastAudience) {
    return (
      audience.contactIds.length > 0 ||
      audience.tagIds.length > 0 ||
      !!audience.pipelineId ||
      !!audience.stageId ||
      audience.limit !== 1000
    );
  }

  private normalizeStringArray(values?: string[]) {
    if (!Array.isArray(values)) return [];
    return [
      ...new Set(
        values
          .map((value) => String(value ?? '').trim())
          .filter((value) => value.length > 0),
      ),
    ];
  }

  private validateDelaySeconds(
    value: number | undefined,
    field: string,
    min: number,
    max: number,
  ) {
    if (value === undefined) return;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
      throw new Error(`send_broadcast: "${field}" must be ${min}-${max}`);
    }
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

  private hasEmptyTemplateParameter(template: Record<string, any>) {
    const components = Array.isArray(template.components)
      ? template.components
      : [];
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
