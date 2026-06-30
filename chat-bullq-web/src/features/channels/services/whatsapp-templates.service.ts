import { api } from '@/lib/api';

export type WhatsAppTemplateStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'PAUSED'
  | 'DISABLED'
  | 'IN_APPEAL'
  | 'PENDING_DELETION'
  | 'DELETED'
  | 'UNKNOWN';

export type WhatsAppTemplateCategory =
  | 'MARKETING'
  | 'UTILITY'
  | 'AUTHENTICATION'
  | 'UNKNOWN';

export interface WhatsAppTemplate {
  id: string;
  organizationId: string;
  channelId: string;
  providerTemplateId: string | null;
  name: string;
  language: string;
  category: WhatsAppTemplateCategory;
  status: WhatsAppTemplateStatus;
  parameterFormat: string | null;
  components: Array<Record<string, any>>;
  rejectionReason: string | null;
  qualityScore: Record<string, any> | null;
  rawPayload: Record<string, any>;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWhatsAppTemplatePayload {
  name: string;
  category: Exclude<WhatsAppTemplateCategory, 'UNKNOWN'>;
  language: string;
  parameterFormat?: 'POSITIONAL' | 'NAMED';
  components: Array<Record<string, any>>;
}

export const whatsappTemplatesService = {
  async list(channelId: string): Promise<WhatsAppTemplate[]> {
    const { data } = await api.get(`/channels/${channelId}/whatsapp/templates`);
    return data?.data ?? data;
  },

  async sync(
    channelId: string,
  ): Promise<{ count: number; removed?: number; templates: WhatsAppTemplate[] }> {
    const { data } = await api.post(
      `/channels/${channelId}/whatsapp/templates/sync`,
    );
    return data?.data ?? data;
  },

  async create(
    channelId: string,
    payload: CreateWhatsAppTemplatePayload,
  ): Promise<WhatsAppTemplate> {
    const { data } = await api.post(
      `/channels/${channelId}/whatsapp/templates`,
      payload,
    );
    return data?.data ?? data;
  },

  async remove(
    channelId: string,
    templateId: string,
    deleteFromMeta = false,
  ): Promise<{
    deleted: boolean;
    deletedFromMeta: boolean;
    templateId: string;
    templateIds?: string[];
    deletedCount?: number;
  }> {
    const { data } = await api.delete(
      `/channels/${channelId}/whatsapp/templates/${templateId}`,
      { params: { deleteFromMeta } },
    );
    return data?.data ?? data;
  },
};
