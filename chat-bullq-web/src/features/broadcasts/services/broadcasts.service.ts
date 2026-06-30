import { api } from '@/lib/api';

export type BroadcastStatus =
  | 'DRAFT'
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export type BroadcastRecipientStatus =
  | 'PENDING'
  | 'QUEUED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'SKIPPED';

export interface BroadcastAudience {
  contactIds?: string[];
  tagIds?: string[];
  pipelineId?: string;
  stageId?: string;
  limit?: number;
  deliveryTiming?: {
    minDelayMs: number;
    maxDelayMs: number;
  };
  deliveryPolicy?: BroadcastDeliveryPolicy;
}

export interface BroadcastDeliveryPolicy {
  minDelayMs: number;
  maxDelayMs: number;
  maxPerHour: number | null;
  maxPerDay: number | null;
  sendWindow: {
    start: string;
    end: string;
    timezone: string;
  } | null;
  pauseOnFailureRatePercent: number | null;
}

export interface BroadcastCampaign {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  channelId: string;
  templateId: string;
  templateName: string;
  templateLanguage: string;
  previewText: string | null;
  audience: BroadcastAudience;
  status: BroadcastStatus;
  totalCount: number;
  queuedCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BroadcastRecipient {
  id: string;
  campaignId: string;
  organizationId: string;
  contactId: string;
  contactChannelId: string;
  externalContactId: string;
  conversationId: string | null;
  messageId: string | null;
  status: BroadcastRecipientStatus;
  errorMessage: string | null;
  queuedAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  failedAt: string | null;
  createdAt: string;
  updatedAt: string;
  contact: {
    id: string;
    name: string | null;
    phone: string | null;
    avatarUrl: string | null;
  } | null;
}

export interface BroadcastCampaignDetails extends BroadcastCampaign {
  recipients: BroadcastRecipient[];
  recipientPage?: {
    limit: number;
    nextCursor: string | null;
  };
  stats?: {
    pending: number;
    queued: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    skipped: number;
    deliveryRate: number | null;
    readRate: number | null;
    failureRate: number | null;
  };
  deliveryPolicy?: BroadcastDeliveryPolicy;
}

export interface BroadcastPreview {
  total: number;
  limit: number;
  sample: Array<{
    contactId: string;
    contactName: string | null;
    phone: string | null;
    externalContactId: string;
  }>;
}

export interface CreateBroadcastPayload {
  name: string;
  description?: string;
  channelId: string;
  templateId: string;
  template: Record<string, any>;
  previewText?: string;
  audience?: BroadcastAudience;
  startNow?: boolean;
  sendDelayMinSeconds?: number;
  sendDelayMaxSeconds?: number;
  maxPerHour?: number;
  maxPerDay?: number;
  sendWindowStart?: string;
  sendWindowEnd?: string;
  sendWindowTimezone?: string;
  pauseOnFailureRatePercent?: number;
}

export const broadcastsService = {
  async list(): Promise<BroadcastCampaign[]> {
    const { data } = await api.get('/broadcasts');
    return data?.data ?? data;
  },

  async get(id: string): Promise<BroadcastCampaignDetails> {
    const { data } = await api.get(`/broadcasts/${id}`);
    return data?.data ?? data;
  },

  async preview(payload: {
    channelId: string;
    audience?: BroadcastAudience;
  }): Promise<BroadcastPreview> {
    const { data } = await api.post('/broadcasts/preview', payload);
    return data?.data ?? data;
  },

  async create(payload: CreateBroadcastPayload): Promise<BroadcastCampaign> {
    const { data } = await api.post('/broadcasts', payload);
    return data?.data ?? data;
  },

  async start(id: string): Promise<BroadcastCampaign> {
    const { data } = await api.post(`/broadcasts/${id}/start`);
    return data?.data ?? data;
  },

  async cancel(id: string): Promise<BroadcastCampaign> {
    const { data } = await api.post(`/broadcasts/${id}/cancel`);
    return data?.data ?? data;
  },

  async retryFailed(id: string): Promise<BroadcastCampaignDetails> {
    const { data } = await api.post(`/broadcasts/${id}/retry-failed`);
    return data?.data ?? data;
  },
};
