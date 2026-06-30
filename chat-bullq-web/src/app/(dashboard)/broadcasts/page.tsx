'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Eye,
  Loader2,
  Megaphone,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAutomationLookups } from '@/features/automations/hooks/use-lookups';
import {
  whatsappTemplatesService,
  type WhatsAppTemplate,
} from '@/features/channels/services/whatsapp-templates.service';
import {
  broadcastsService,
  type BroadcastCampaign,
  type BroadcastCampaignDetails,
  type BroadcastPreview,
  type BroadcastRecipientStatus,
} from '@/features/broadcasts/services/broadcasts.service';

type VariableScope = 'header' | 'body' | 'button';

interface TemplateVariable {
  id: string;
  scope: VariableScope;
  key: string;
  label: string;
  buttonIndex?: number;
}

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Rascunho',
  QUEUED: 'Na fila',
  RUNNING: 'Enviando',
  COMPLETED: 'Concluído',
  CANCELLED: 'Cancelado',
  FAILED: 'Falhou',
};

const RECIPIENT_STATUS_LABEL: Record<BroadcastRecipientStatus, string> = {
  PENDING: 'Pendente',
  QUEUED: 'Na fila',
  SENT: 'Enviado',
  DELIVERED: 'Entregue',
  READ: 'Lido',
  FAILED: 'Falhou',
  SKIPPED: 'Ignorado',
};

const DEFAULT_SEND_DELAY_MIN_SECONDS = 30;
const DEFAULT_SEND_DELAY_MAX_SECONDS = 90;

export default function BroadcastsPage() {
  const qc = useQueryClient();
  const searchParams = useSearchParams();
  const lookups = useAutomationLookups();
  const officialChannels = lookups.channels.filter(
    (channel) => channel.type === 'WHATSAPP_OFFICIAL',
  );

  const [name, setName] = useState('');
  const [channelId, setChannelId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [pipelineId, setPipelineId] = useState('');
  const [stageId, setStageId] = useState('');
  const [limit, setLimit] = useState(200);
  const [sendDelayMinSeconds, setSendDelayMinSeconds] = useState(
    DEFAULT_SEND_DELAY_MIN_SECONDS,
  );
  const [sendDelayMaxSeconds, setSendDelayMaxSeconds] = useState(
    DEFAULT_SEND_DELAY_MAX_SECONDS,
  );
  const [maxPerHour, setMaxPerHour] = useState(60);
  const [maxPerDay, setMaxPerDay] = useState(300);
  const [sendWindowStart, setSendWindowStart] = useState('08:00');
  const [sendWindowEnd, setSendWindowEnd] = useState('18:00');
  const [sendWindowTimezone, setSendWindowTimezone] =
    useState('America/Sao_Paulo');
  const [pauseOnFailureRatePercent, setPauseOnFailureRatePercent] =
    useState(25);
  const [values, setValues] = useState<Record<string, string>>({});
  const [headerMediaUrl, setHeaderMediaUrl] = useState('');
  const [preview, setPreview] = useState<BroadcastPreview | null>(null);
  const [selectedCampaignId, setSelectedCampaignId] = useState('');

  useEffect(() => {
    const channelFromUrl = searchParams.get('channelId');
    if (channelFromUrl && channelFromUrl !== channelId) {
      setChannelId(channelFromUrl);
      return;
    }
    if (!channelId && officialChannels[0]?.id) {
      setChannelId(officialChannels[0].id);
    }
  }, [channelId, officialChannels, searchParams]);

  const templatesQuery = useQuery({
    queryKey: ['whatsapp-templates', channelId],
    queryFn: () => whatsappTemplatesService.list(channelId),
    enabled: !!channelId,
  });
  const templates = useMemo(
    () => (templatesQuery.data ?? []).filter((item) => item.status === 'APPROVED'),
    [templatesQuery.data],
  );
  const selectedTemplate = templates.find((item) => item.id === templateId);
  const parts = selectedTemplate ? getTemplateParts(selectedTemplate) : null;
  const stages = lookups.stagesOf(pipelineId);

  useEffect(() => {
    const templateFromUrl = searchParams.get('templateId');
    if (
      templateFromUrl &&
      templates.some((item) => item.id === templateFromUrl) &&
      templateId !== templateFromUrl
    ) {
      setTemplateId(templateFromUrl);
      setValues({});
      setHeaderMediaUrl('');
      return;
    }
    if (templates.length > 0 && !templates.find((item) => item.id === templateId)) {
      setTemplateId(templates[0].id);
      setValues({});
      setHeaderMediaUrl('');
    }
  }, [searchParams, templates, templateId]);

  const campaignsQuery = useQuery({
    queryKey: ['broadcasts'],
    queryFn: broadcastsService.list,
    refetchInterval: 10_000,
  });
  const campaigns = campaignsQuery.data ?? [];

  useEffect(() => {
    if (!selectedCampaignId && campaigns[0]?.id) {
      setSelectedCampaignId(campaigns[0].id);
    }
  }, [campaigns, selectedCampaignId]);

  const selectedCampaignQuery = useQuery({
    queryKey: ['broadcast', selectedCampaignId],
    queryFn: () => broadcastsService.get(selectedCampaignId),
    enabled: !!selectedCampaignId,
    refetchInterval: selectedCampaignId ? 10_000 : false,
  });

  const invalidateBroadcasts = (campaignId = selectedCampaignId) => {
    qc.invalidateQueries({ queryKey: ['broadcasts'] });
    if (campaignId) {
      qc.invalidateQueries({ queryKey: ['broadcast', campaignId] });
    }
  };

  const audience = {
    tagIds,
    pipelineId: pipelineId || undefined,
    stageId: stageId || undefined,
    limit,
  };

  const previewMutation = useMutation({
    mutationFn: () => broadcastsService.preview({ channelId, audience }),
    onSuccess: setPreview,
    onError: (err: any) =>
      toast.error(err?.response?.data?.message || err?.message || 'Erro no preview'),
  });

  const createMutation = useMutation({
    mutationFn: (startNow: boolean) => {
      if (!selectedTemplate) throw new Error('Selecione um template');
      const payload = buildTemplatePayload(selectedTemplate, values, headerMediaUrl);
      return broadcastsService.create({
        name: name.trim(),
        channelId,
        templateId: selectedTemplate.id,
        template: payload.template,
        previewText: payload.text,
        audience,
        startNow,
        sendDelayMinSeconds,
        sendDelayMaxSeconds,
        maxPerHour,
        maxPerDay,
        sendWindowStart,
        sendWindowEnd,
        sendWindowTimezone,
        pauseOnFailureRatePercent,
      });
    },
    onSuccess: (campaign) => {
      toast.success(
        campaign.status === 'DRAFT'
          ? 'Broadcast criado'
          : 'Broadcast colocado na fila',
      );
      setName('');
      setPreview(null);
      setSelectedCampaignId(campaign.id);
      invalidateBroadcasts(campaign.id);
    },
    onError: (err: any) =>
      toast.error(err?.response?.data?.message || err?.message || 'Erro ao criar'),
  });

  const startMutation = useMutation({
    mutationFn: broadcastsService.start,
    onSuccess: (campaign) => invalidateBroadcasts(campaign.id),
    onError: (err: any) => toast.error(err?.response?.data?.message || err.message),
  });

  const cancelMutation = useMutation({
    mutationFn: broadcastsService.cancel,
    onSuccess: (campaign) => invalidateBroadcasts(campaign.id),
    onError: (err: any) => toast.error(err?.response?.data?.message || err.message),
  });

  const retryFailedMutation = useMutation({
    mutationFn: broadcastsService.retryFailed,
    onSuccess: (campaign) => {
      toast.success('Falhas reenfileiradas');
      invalidateBroadcasts(campaign.id);
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err.message),
  });

  const variables = parts?.variables ?? [];
  const canCreate =
    name.trim().length > 0 &&
    !!channelId &&
    !!selectedTemplate &&
    !hasMissingInputs(variables, values, parts?.headerMediaType, headerMediaUrl);

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
        <div className="flex items-center gap-2">
          <Megaphone className="h-5 w-5 text-blue-600" />
          <div>
            <h1 className="text-lg font-semibold">Broadcasts</h1>
            <p className="text-xs text-zinc-500">
              Envie templates aprovados em fila, com intervalo aleatório entre leads
            </p>
          </div>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-6 xl:grid-cols-[420px_1fr]">
        <section className="space-y-4">
          <div className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
            <h2 className="text-sm font-semibold">Nova campanha</h2>
            <div className="mt-4 space-y-3">
              <Field label="Nome">
                <input
                  className={inputCls}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Ex: Reativação leads junho"
                  maxLength={120}
                />
              </Field>

              <Field label="Canal Meta">
                <select
                  className={inputCls}
                  value={channelId}
                  onChange={(event) => {
                    setChannelId(event.target.value);
                    setTemplateId('');
                    setPreview(null);
                  }}
                >
                  <option value="">Selecione um canal</option>
                  {officialChannels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {channel.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Template aprovado">
                <select
                  className={inputCls}
                  value={templateId}
                  onChange={(event) => {
                    setTemplateId(event.target.value);
                    setValues({});
                    setHeaderMediaUrl('');
                  }}
                  disabled={templatesQuery.isLoading || templates.length === 0}
                >
                  {templates.length === 0 ? (
                    <option value="">Nenhum template aprovado</option>
                  ) : (
                    templates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name} · {template.language}
                      </option>
                    ))
                  )}
                </select>
              </Field>

              {selectedTemplate && parts && (
                <div className="space-y-2 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
                  <p className="whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-300">
                    {renderText(parts.bodyText, values, 'body') || selectedTemplate.name}
                  </p>

                  {parts.headerMediaType && (
                    <input
                      className={inputCls}
                      placeholder={`URL do ${mediaLabel(parts.headerMediaType)}`}
                      value={headerMediaUrl}
                      onChange={(event) => setHeaderMediaUrl(event.target.value)}
                    />
                  )}

                  {variables.map((variable) => (
                    <input
                      key={variable.id}
                      className={inputCls}
                      placeholder={variable.label}
                      value={values[variable.id] ?? ''}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          [variable.id]: event.target.value,
                        }))
                      }
                    />
                  ))}
                </div>
              )}

              <Field label="Tags">
                <select
                  className={inputCls}
                  multiple
                  size={Math.min(5, Math.max(2, lookups.tags.length || 2))}
                  value={tagIds}
                  onChange={(event) =>
                    setTagIds(
                      Array.from(event.target.selectedOptions).map(
                        (option) => option.value,
                      ),
                    )
                  }
                >
                  {lookups.tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Pipeline">
                <select
                  className={inputCls}
                  value={pipelineId}
                  onChange={(event) => {
                    setPipelineId(event.target.value);
                    setStageId('');
                  }}
                >
                  <option value="">Qualquer pipeline</option>
                  {lookups.pipelines.map((pipeline) => (
                    <option key={pipeline.id} value={pipeline.id}>
                      {pipeline.name}
                    </option>
                  ))}
                </select>
              </Field>

              {pipelineId && (
                <Field label="Estágio">
                  <select
                    className={inputCls}
                    value={stageId}
                    onChange={(event) => setStageId(event.target.value)}
                  >
                    <option value="">Qualquer estágio</option>
                    {stages.map((stage) => (
                      <option key={stage.id} value={stage.id}>
                        {stage.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}

              <Field label="Limite">
                <input
                  className={inputCls}
                  type="number"
                  min={1}
                  max={1000}
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value) || 1)}
                />
              </Field>

              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/50 dark:bg-amber-900/15">
                <div className="mb-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                  Envio em fila
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Mín. entre leads (s)">
                    <input
                      className={inputCls}
                      type="number"
                      min={5}
                      max={600}
                      value={sendDelayMinSeconds}
                      onChange={(event) =>
                        setSendDelayMinSeconds(Number(event.target.value) || 5)
                      }
                    />
                  </Field>
                  <Field label="Máx. entre leads (s)">
                    <input
                      className={inputCls}
                      type="number"
                      min={5}
                      max={900}
                      value={sendDelayMaxSeconds}
                      onChange={(event) =>
                        setSendDelayMaxSeconds(Number(event.target.value) || 5)
                      }
                    />
                  </Field>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Field label="Máx. por hora">
                    <input
                      className={inputCls}
                      type="number"
                      min={1}
                      max={1000}
                      value={maxPerHour}
                      onChange={(event) =>
                        setMaxPerHour(Number(event.target.value) || 1)
                      }
                    />
                  </Field>
                  <Field label="Máx. por dia">
                    <input
                      className={inputCls}
                      type="number"
                      min={1}
                      max={10000}
                      value={maxPerDay}
                      onChange={(event) =>
                        setMaxPerDay(Number(event.target.value) || 1)
                      }
                    />
                  </Field>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Field label="Janela início">
                    <input
                      className={inputCls}
                      type="time"
                      value={sendWindowStart}
                      onChange={(event) => setSendWindowStart(event.target.value)}
                    />
                  </Field>
                  <Field label="Janela fim">
                    <input
                      className={inputCls}
                      type="time"
                      value={sendWindowEnd}
                      onChange={(event) => setSendWindowEnd(event.target.value)}
                    />
                  </Field>
                </div>
                <div className="mt-2 grid grid-cols-[1fr_120px] gap-2">
                  <Field label="Fuso">
                    <input
                      className={inputCls}
                      value={sendWindowTimezone}
                      onChange={(event) =>
                        setSendWindowTimezone(event.target.value)
                      }
                      placeholder="America/Sao_Paulo"
                    />
                  </Field>
                  <Field label="Pausa falha (%)">
                    <input
                      className={inputCls}
                      type="number"
                      min={1}
                      max={100}
                      value={pauseOnFailureRatePercent}
                      onChange={(event) =>
                        setPauseOnFailureRatePercent(
                          Number(event.target.value) || 1,
                        )
                      }
                    />
                  </Field>
                </div>
                <p className="mt-2 text-[11px] leading-4 text-amber-800/80 dark:text-amber-200/80">
                  Cada destinatário entra na fila com atraso aleatório, respeitando
                  limite por hora/dia e janela de envio.
                </p>
              </div>

              {preview && (
                <div className="rounded-md bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">
                  {preview.total} contatos encontrados
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => previewMutation.mutate()}
                  disabled={!channelId || previewMutation.isPending}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {previewMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  Preview
                </button>
                <button
                  type="button"
                  onClick={() => createMutation.mutate(true)}
                  disabled={!canCreate || createMutation.isPending}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {createMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Criar e iniciar
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="flex min-h-0 flex-col rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <div className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <h2 className="text-sm font-semibold">Campanhas</h2>
          </div>
          <div className="max-h-80 divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800">
            {campaignsQuery.isLoading && (
              <div className="p-4 text-sm text-zinc-500">Carregando…</div>
            )}
            {campaigns.map((campaign) => (
              <CampaignRow
                key={campaign.id}
                campaign={campaign}
                selected={campaign.id === selectedCampaignId}
                onSelect={() => setSelectedCampaignId(campaign.id)}
                onStart={() => startMutation.mutate(campaign.id)}
                onCancel={() => cancelMutation.mutate(campaign.id)}
              />
            ))}
            {!campaignsQuery.isLoading && campaigns.length === 0 && (
              <div className="p-8 text-center text-sm text-zinc-400">
                Nenhum broadcast criado ainda
              </div>
            )}
          </div>
          <CampaignDetailsPanel
            campaign={selectedCampaignQuery.data ?? null}
            isLoading={selectedCampaignQuery.isLoading}
            onRetryFailed={() =>
              selectedCampaignId && retryFailedMutation.mutate(selectedCampaignId)
            }
            retrying={retryFailedMutation.isPending}
          />
        </section>
      </div>
    </div>
  );
}

function CampaignRow({
  campaign,
  selected,
  onSelect,
  onStart,
  onCancel,
}: {
  campaign: BroadcastCampaign;
  selected: boolean;
  onSelect: () => void;
  onStart: () => void;
  onCancel: () => void;
}) {
  const progress =
    campaign.totalCount > 0
      ? Math.round(
          ((campaign.sentCount + campaign.failedCount + campaign.skippedCount) /
            campaign.totalCount) *
            100,
        )
      : 0;
  return (
    <div
      className={`flex items-center gap-3 px-4 py-3 ${
        selected
          ? 'bg-blue-50/70 dark:bg-blue-950/20'
          : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium">{campaign.name}</p>
          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            {STATUS_LABEL[campaign.status] ?? campaign.status}
          </span>
        </div>
        <p className="mt-0.5 text-xs text-zinc-500">
          {campaign.templateName} · {campaign.totalCount} contatos ·{' '}
          {campaign.sentCount} enviados · {campaign.failedCount} falhas
        </p>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div
            className="h-full bg-blue-600"
            style={{ width: `${Math.min(100, progress)}%` }}
          />
        </div>
      </div>
      <button
        type="button"
        onClick={onSelect}
        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border text-zinc-600 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800 ${
          selected
            ? 'border-blue-300 bg-white text-blue-600 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300'
            : 'border-zinc-300 dark:border-zinc-700'
        }`}
        aria-label="Ver detalhes"
        title="Ver detalhes"
      >
        <Eye className="h-4 w-4" />
      </button>
      {campaign.status === 'DRAFT' && (
        <button
          type="button"
          onClick={onStart}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          aria-label="Iniciar broadcast"
          title="Iniciar"
        >
          <Play className="h-4 w-4" />
        </button>
      )}
      {(campaign.status === 'QUEUED' || campaign.status === 'RUNNING') && (
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          aria-label="Cancelar broadcast"
          title="Cancelar"
        >
          <PauseCircle className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function CampaignDetailsPanel({
  campaign,
  isLoading,
  onRetryFailed,
  retrying,
}: {
  campaign: BroadcastCampaignDetails | null;
  isLoading: boolean;
  onRetryFailed: () => void;
  retrying: boolean;
}) {
  if (isLoading) {
    return (
      <div className="flex min-h-[360px] items-center justify-center border-t border-zinc-200 text-sm text-zinc-500 dark:border-zinc-800">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Carregando detalhes
      </div>
    );
  }

  if (!campaign) {
    return (
      <div className="flex min-h-[360px] items-center justify-center border-t border-zinc-200 text-sm text-zinc-400 dark:border-zinc-800">
        Selecione uma campanha
      </div>
    );
  }

  const recipients = campaign.recipients ?? [];
  const stats = campaign.stats;
  const deliveredCount =
    stats?.delivered ??
    recipients.filter((recipient) => ['DELIVERED', 'READ'].includes(recipient.status))
      .length;
  const readCount =
    stats?.read ??
    recipients.filter((recipient) => recipient.status === 'READ').length;
  const canRetryFailed =
    campaign.failedCount > 0 &&
    !['QUEUED', 'RUNNING', 'CANCELLED'].includes(campaign.status);
  const deliveryTiming =
    campaign.deliveryPolicy ?? campaign.audience?.deliveryPolicy ?? campaign.audience?.deliveryTiming;
  const deliveryLabel = deliveryTiming
    ? `${Math.round(deliveryTiming.minDelayMs / 1000)}-${Math.round(
        deliveryTiming.maxDelayMs / 1000,
      )}s entre leads`
    : `${DEFAULT_SEND_DELAY_MIN_SECONDS}-${DEFAULT_SEND_DELAY_MAX_SECONDS}s entre leads`;
  const policy = campaign.deliveryPolicy ?? campaign.audience?.deliveryPolicy;
  const policyParts = [
    policy?.maxPerHour ? `${policy.maxPerHour}/h` : null,
    policy?.maxPerDay ? `${policy.maxPerDay}/dia` : null,
    policy?.sendWindow
      ? `${policy.sendWindow.start}-${policy.sendWindow.end}`
      : null,
  ].filter(Boolean);

  return (
    <div className="min-h-0 flex-1 border-t border-zinc-200 dark:border-zinc-800">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-sm font-semibold">{campaign.name}</h3>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {STATUS_LABEL[campaign.status] ?? campaign.status}
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {campaign.templateName} · {campaign.templateLanguage}
            {campaign.completedAt ? ` · finalizado ${formatDate(campaign.completedAt)}` : ''}
          </p>
          <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
            Envio em fila · intervalo aleatório de {deliveryLabel}
            {policyParts.length > 0 ? ` · ${policyParts.join(' · ')}` : ''}
          </p>
        </div>
        {canRetryFailed && (
          <button
            type="button"
            onClick={onRetryFailed}
            disabled={retrying}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-300 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {retrying ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
            Reenviar falhas
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 px-4 pb-4 md:grid-cols-6">
        <Metric label="Total" value={campaign.totalCount} />
        <Metric label="Fila" value={campaign.queuedCount} />
        <Metric label="Enviados" value={campaign.sentCount} />
        <Metric label="Entregues" value={deliveredCount} />
        <Metric label="Lidos" value={readCount} />
        <Metric label="Falhas" value={campaign.failedCount} tone="danger" />
      </div>

      {stats && (
        <div className="grid grid-cols-3 gap-2 px-4 pb-4">
          <RateMetric label="Entrega" value={stats.deliveryRate} />
          <RateMetric label="Leitura" value={stats.readRate} />
          <RateMetric label="Falha" value={stats.failureRate} danger />
        </div>
      )}

      {campaign.previewText && (
        <div className="mx-4 mb-4 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/70">
          <p className="line-clamp-3 whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-300">
            {campaign.previewText}
          </p>
        </div>
      )}

      <div className="mx-4 mb-4 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        <div className="grid grid-cols-[minmax(160px,1.2fr)_110px_minmax(140px,1fr)] gap-3 bg-zinc-50 px-3 py-2 text-[11px] font-medium uppercase text-zinc-500 dark:bg-zinc-900">
          <span>Contato</span>
          <span>Status</span>
          <span>Detalhe</span>
        </div>
        <div className="max-h-[420px] divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
          {recipients.length === 0 ? (
            <div className="px-3 py-6 text-center text-sm text-zinc-400">
              Nenhum destinatário registrado
            </div>
          ) : (
            recipients.map((recipient) => {
              const contactName =
                recipient.contact?.name ||
                recipient.contact?.phone ||
                recipient.externalContactId;
              return (
                <div
                  key={recipient.id}
                  className="grid grid-cols-[minmax(160px,1.2fr)_110px_minmax(140px,1fr)] gap-3 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-zinc-800 dark:text-zinc-100">
                      {contactName}
                    </p>
                    <p className="truncate text-zinc-500">
                      {recipient.contact?.phone || recipient.externalContactId}
                    </p>
                  </div>
                  <div>
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ${recipientStatusClass(
                        recipient.status,
                      )}`}
                    >
                      {RECIPIENT_STATUS_LABEL[recipient.status]}
                    </span>
                  </div>
                  <div className="min-w-0 text-zinc-500">
                    <p className="truncate">
                      {recipient.errorMessage ||
                        lastRecipientEvent(recipient) ||
                        'Aguardando atualização'}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: number;
  tone?: 'default' | 'danger';
}) {
  return (
    <div className="rounded-md border border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p
        className={`mt-1 text-lg font-semibold ${
          tone === 'danger' ? 'text-red-600' : 'text-zinc-900 dark:text-zinc-50'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function RateMetric({
  label,
  value,
  danger,
}: {
  label: string;
  value: number | null;
  danger?: boolean;
}) {
  return (
    <div className="rounded-md border border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p
        className={`mt-1 text-sm font-semibold ${
          danger && value && value >= 20
            ? 'text-red-600'
            : 'text-zinc-900 dark:text-zinc-50'
        }`}
      >
        {value === null ? '—' : `${value}%`}
      </p>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
        {label}
      </span>
      {children}
    </label>
  );
}

function getTemplateParts(template: WhatsAppTemplate): {
  bodyText: string;
  variables: TemplateVariable[];
  headerMediaType: 'image' | 'video' | 'document' | null;
} {
  const components = Array.isArray(template.components) ? template.components : [];
  const header = components.find((component) => upper(component.type) === 'HEADER');
  const body = components.find((component) => upper(component.type) === 'BODY');
  const buttons = components.find((component) => upper(component.type) === 'BUTTONS');
  const headerText =
    upper(header?.format) === 'TEXT' && typeof header?.text === 'string'
      ? header.text
      : '';
  const bodyText = typeof body?.text === 'string' ? body.text : '';
  return {
    bodyText,
    variables: [
      ...extractVariables(headerText, 'header'),
      ...extractVariables(bodyText, 'body'),
      ...extractButtonVariables(buttons),
    ],
    headerMediaType: resolveHeaderMediaType(header),
  };
}

function buildTemplatePayload(
  template: WhatsAppTemplate,
  values: Record<string, string>,
  headerMediaUrl: string,
) {
  const parts = getTemplateParts(template);
  const components = buildTemplateComponents({
    variables: parts.variables,
    values,
    headerMediaType: parts.headerMediaType,
    headerMediaUrl,
  });
  return {
    template: {
      name: template.name,
      language: { code: template.language },
      ...(components.length > 0 ? { components } : {}),
    },
    text: renderText(parts.bodyText, values, 'body') || template.name,
  };
}

function extractVariables(text: string, scope: VariableScope): TemplateVariable[] {
  const regex = /\{\{\s*([\w]+)\s*\}\}/g;
  const seen = new Set<string>();
  const variables: TemplateVariable[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const key = match[1];
    const id = `${scope}:${key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    variables.push({
      id,
      scope,
      key,
      label:
        scope === 'header'
          ? `Cabeçalho ${key}`
          : scope === 'body'
            ? `Campo ${key}`
            : `Botão ${key}`,
    });
  }
  return variables;
}

function extractButtonVariables(component: any): TemplateVariable[] {
  if (!Array.isArray(component?.buttons)) return [];
  return component.buttons.flatMap((button: any, index: number) => {
    if (upper(button?.type) !== 'URL' || typeof button?.url !== 'string') {
      return [];
    }
    return extractVariables(button.url, 'button').map((variable) => ({
      ...variable,
      id: `button:${index}:${variable.key}`,
      label: `Botão ${index + 1} · ${variable.key}`,
      buttonIndex: index,
    }));
  });
}

function buildTemplateComponents(args: {
  variables: TemplateVariable[];
  values: Record<string, string>;
  headerMediaType: 'image' | 'video' | 'document' | null;
  headerMediaUrl: string;
}) {
  const components: Array<Record<string, any>> = [];
  if (args.headerMediaType) {
    components.push({
      type: 'header',
      parameters: [
        {
          type: args.headerMediaType,
          [args.headerMediaType]: { link: args.headerMediaUrl.trim() },
        },
      ],
    });
  }
  const headerVars = args.variables.filter((variable) => variable.scope === 'header');
  if (headerVars.length > 0) {
    components.push({
      type: 'header',
      parameters: sortVariables(headerVars).map((variable) =>
        textParameter(variable, args.values[variable.id]),
      ),
    });
  }
  const bodyVars = args.variables.filter((variable) => variable.scope === 'body');
  if (bodyVars.length > 0) {
    components.push({
      type: 'body',
      parameters: sortVariables(bodyVars).map((variable) =>
        textParameter(variable, args.values[variable.id]),
      ),
    });
  }
  const buttonVars = args.variables.filter((variable) => variable.scope === 'button');
  for (const variable of buttonVars) {
    components.push({
      type: 'button',
      sub_type: 'url',
      index: String(variable.buttonIndex ?? 0),
      parameters: [textParameter(variable, args.values[variable.id])],
    });
  }
  return components;
}

function textParameter(variable: TemplateVariable, value = '') {
  return {
    type: 'text',
    text: value.trim(),
    ...(!/^\d+$/.test(variable.key) ? { parameter_name: variable.key } : {}),
  };
}

function renderText(
  text: string,
  values: Record<string, string>,
  scope: VariableScope,
) {
  return text.replace(/\{\{\s*([\w]+)\s*\}\}/g, (match, key) => {
    const value = values[`${scope}:${key}`];
    return value?.trim() || match;
  });
}

function hasMissingInputs(
  variables: TemplateVariable[],
  values: Record<string, string>,
  headerMediaType: 'image' | 'video' | 'document' | null | undefined,
  headerMediaUrl: string,
) {
  if (headerMediaType && !headerMediaUrl.trim()) return true;
  return variables.some((variable) => !values[variable.id]?.trim());
}

function sortVariables(variables: TemplateVariable[]) {
  return [...variables].sort((a, b) => {
    const ai = Number(a.key);
    const bi = Number(b.key);
    if (Number.isInteger(ai) && Number.isInteger(bi)) return ai - bi;
    return 0;
  });
}

function resolveHeaderMediaType(
  header: any,
): 'image' | 'video' | 'document' | null {
  const format = upper(header?.format);
  if (format === 'IMAGE') return 'image';
  if (format === 'VIDEO') return 'video';
  if (format === 'DOCUMENT') return 'document';
  return null;
}

function mediaLabel(type: 'image' | 'video' | 'document') {
  if (type === 'image') return 'imagem';
  if (type === 'video') return 'video';
  return 'documento';
}

function upper(value: unknown) {
  return String(value ?? '').toUpperCase();
}

function recipientStatusClass(status: BroadcastRecipientStatus) {
  if (status === 'READ') return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300';
  if (status === 'DELIVERED') return 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300';
  if (status === 'SENT') return 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300';
  if (status === 'FAILED') return 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300';
  if (status === 'SKIPPED') return 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300';
  return 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300';
}

function lastRecipientEvent(recipient: {
  readAt?: string | null;
  deliveredAt?: string | null;
  sentAt?: string | null;
  queuedAt?: string | null;
  failedAt?: string | null;
}) {
  if (recipient.readAt) return `Lido ${formatDate(recipient.readAt)}`;
  if (recipient.deliveredAt) return `Entregue ${formatDate(recipient.deliveredAt)}`;
  if (recipient.sentAt) return `Enviado ${formatDate(recipient.sentAt)}`;
  if (recipient.failedAt) return `Falhou ${formatDate(recipient.failedAt)}`;
  if (recipient.queuedAt) return `Na fila ${formatDate(recipient.queuedAt)}`;
  return '';
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

const inputCls =
  'w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-zinc-700 dark:bg-zinc-900';
