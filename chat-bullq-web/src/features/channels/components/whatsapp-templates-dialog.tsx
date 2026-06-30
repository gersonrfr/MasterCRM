'use client';

import { useMemo, useState, type ElementType, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Copy,
  Clock3,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Channel } from '../services/channels.service';
import {
  whatsappTemplatesService,
  type CreateWhatsAppTemplatePayload,
  type WhatsAppTemplate,
  type WhatsAppTemplateStatus,
} from '../services/whatsapp-templates.service';

const CATEGORY_OPTIONS: Array<{
  value: CreateWhatsAppTemplatePayload['category'];
  label: string;
}> = [
  { value: 'MARKETING', label: 'Marketing' },
  { value: 'UTILITY', label: 'Utilidade' },
  { value: 'AUTHENTICATION', label: 'Autenticação' },
];

const STATUS_META: Record<
  WhatsAppTemplateStatus,
  { label: string; className: string; icon: ElementType }
> = {
  APPROVED: {
    label: 'Aprovado',
    className: 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300',
    icon: CheckCircle2,
  },
  PENDING: {
    label: 'Pendente',
    className: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
    icon: Clock3,
  },
  REJECTED: {
    label: 'Rejeitado',
    className: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300',
    icon: AlertCircle,
  },
  PAUSED: {
    label: 'Pausado',
    className: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    icon: Clock3,
  },
  DISABLED: {
    label: 'Desativado',
    className: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    icon: AlertCircle,
  },
  IN_APPEAL: {
    label: 'Em recurso',
    className: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
    icon: Clock3,
  },
  PENDING_DELETION: {
    label: 'Exclusão pendente',
    className: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    icon: Clock3,
  },
  DELETED: {
    label: 'Excluído',
    className: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    icon: AlertCircle,
  },
  UNKNOWN: {
    label: 'Desconhecido',
    className: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    icon: AlertCircle,
  },
};

interface WhatsAppTemplatesDialogProps {
  channel: Channel | null;
  onClose: () => void;
}

type HeaderFormat = 'NONE' | 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT';

interface TemplateDraft {
  name?: string;
  category?: CreateWhatsAppTemplatePayload['category'];
  language?: string;
  body?: string;
  headerFormat?: HeaderFormat;
  headerText?: string;
  footer?: string;
  buttonText?: string;
  buttonUrl?: string;
  buttonUrlExample?: string;
  phoneButtonText?: string;
  phoneNumber?: string;
  quickReplies?: string;
}

export function WhatsAppTemplatesDialog({
  channel,
  onClose,
}: WhatsAppTemplatesDialogProps) {
  const queryClient = useQueryClient();
  const channelId = channel?.id ?? '';
  const queryKey = ['whatsapp-templates', channelId];
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [draft, setDraft] = useState<TemplateDraft | undefined>();

  const { data: templates = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => whatsappTemplatesService.list(channelId),
    enabled: !!channelId,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey });

  const handleSync = async () => {
    if (!channelId) return;
    setSyncing(true);
    try {
      const result = await whatsappTemplatesService.sync(channelId);
      toast.success(
        `${result.count} templates sincronizados${
          result.removed ? ` · ${result.removed} removidos do cache` : ''
        }`,
      );
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao sincronizar');
    } finally {
      setSyncing(false);
    }
  };

  if (!channel) return null;

  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="flex-1 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="flex h-full w-full max-w-3xl flex-col bg-white shadow-xl dark:bg-zinc-900">
        <header className="flex items-center justify-between border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              Templates WhatsApp
            </h2>
            <p className="text-xs text-zinc-500">{channel.name}</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setDraft(undefined);
                  setCreating((value) => !value);
                }}
                className="inline-flex items-center gap-2 rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
              >
                <Plus className="h-4 w-4" />
                Novo template
              </button>
              <button
                onClick={handleSync}
                disabled={syncing}
                className="inline-flex items-center gap-2 rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                {syncing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Sincronizar
              </button>
            </div>
            <span className="text-xs text-zinc-500">
              {templates.length} {templates.length === 1 ? 'template' : 'templates'}
            </span>
          </div>

          {creating && (
            <CreateTemplateForm
              key={draft?.name ?? 'new-template'}
              channelId={channel.id}
              initial={draft}
              onCreated={() => {
                setCreating(false);
                setDraft(undefined);
                refresh();
              }}
            />
          )}

          <div className="mt-5 space-y-2">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-20 animate-pulse rounded-lg border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950"
                />
              ))
            ) : templates.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-300 px-4 py-10 text-center dark:border-zinc-700">
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                  Nenhum template sincronizado
                </p>
              </div>
            ) : (
              templates.map((template) => (
                <TemplateRow
                  key={template.id}
                  template={template}
                  onDuplicate={() => {
                    setDraft(templateToDraft(template));
                    setCreating(true);
                  }}
                  onDeleted={refresh}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CreateTemplateForm({
  channelId,
  initial,
  onCreated,
}: {
  channelId: string;
  initial?: TemplateDraft;
  onCreated: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [category, setCategory] =
    useState<CreateWhatsAppTemplatePayload['category']>(initial?.category ?? 'UTILITY');
  const [language, setLanguage] = useState(initial?.language ?? 'pt_BR');
  const [body, setBody] = useState(initial?.body ?? '');
  const [headerFormat, setHeaderFormat] = useState<HeaderFormat>(
    initial?.headerFormat ?? 'NONE',
  );
  const [headerText, setHeaderText] = useState(initial?.headerText ?? '');
  const [headerHandle, setHeaderHandle] = useState('');
  const [footer, setFooter] = useState(initial?.footer ?? '');
  const [buttonText, setButtonText] = useState(initial?.buttonText ?? '');
  const [buttonUrl, setButtonUrl] = useState(initial?.buttonUrl ?? '');
  const [buttonUrlExample, setButtonUrlExample] = useState(
    initial?.buttonUrlExample ?? '',
  );
  const [phoneButtonText, setPhoneButtonText] = useState(
    initial?.phoneButtonText ?? '',
  );
  const [phoneNumber, setPhoneNumber] = useState(initial?.phoneNumber ?? '');
  const [quickReplies, setQuickReplies] = useState(initial?.quickReplies ?? '');
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const variables = useMemo(
    () => extractTemplateVariables(`${headerText}\n${body}`),
    [body, headerText],
  );

  const handleCreate = async () => {
    const cleanName = name.trim().toLowerCase();
    if (!/^[a-z0-9_]+$/.test(cleanName)) {
      toast.error('Use apenas letras minúsculas, números e underscore no nome');
      return;
    }
    if (!body.trim()) {
      toast.error('Informe o corpo do template');
      return;
    }
    const missingSample = variables.find((v) => !samples[v]?.trim());
    if (missingSample) {
      toast.error(`Informe exemplo para {{${missingSample}}}`);
      return;
    }

    const components: Array<Record<string, any>> = [];
    if (headerFormat === 'TEXT' && headerText.trim()) {
      components.push({
        type: 'HEADER',
        format: 'TEXT',
        text: headerText.trim(),
        ...(extractTemplateVariables(headerText).length > 0
          ? {
              example: {
                header_text: extractTemplateVariables(headerText).map((v) =>
                  samples[v].trim(),
                ),
              },
            }
          : {}),
      });
    }
    if (headerFormat !== 'NONE' && headerFormat !== 'TEXT') {
      if (!headerHandle.trim()) {
        toast.error('Informe o handle de exemplo do cabeçalho de mídia');
        return;
      }
      components.push({
        type: 'HEADER',
        format: headerFormat,
        example: { header_handle: [headerHandle.trim()] },
      });
    }
    components.push({
        type: 'BODY',
        text: body.trim(),
        ...(extractTemplateVariables(body).length > 0
          ? {
              example: {
                body_text: [
                  extractTemplateVariables(body).map((v) => samples[v].trim()),
                ],
              },
            }
          : {}),
      });
    if (footer.trim()) {
      components.push({ type: 'FOOTER', text: footer.trim() });
    }
    const buttons: Array<Record<string, any>> = [];
    if (buttonText.trim() && buttonUrl.trim()) {
      const urlVariables = extractTemplateVariables(buttonUrl);
      if (urlVariables.length > 1) {
        toast.error('Use no máximo uma variável dinâmica na URL do botão');
        return;
      }
      if (urlVariables.length > 0 && !buttonUrlExample.trim()) {
        toast.error('Informe um exemplo completo para a URL dinâmica');
        return;
      }
      buttons.push({
        type: 'URL',
        text: buttonText.trim(),
        url: buttonUrl.trim(),
        ...(urlVariables.length > 0
          ? { example: [buttonUrlExample.trim()] }
          : {}),
      });
    }
    if (phoneButtonText.trim() && phoneNumber.trim()) {
      buttons.push({
        type: 'PHONE_NUMBER',
        text: phoneButtonText.trim(),
        phone_number: phoneNumber.trim(),
      });
    }
    for (const reply of quickReplies
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean)) {
      buttons.push({ type: 'QUICK_REPLY', text: reply });
    }
    if (buttons.length > 0) {
      components.push({
        type: 'BUTTONS',
        buttons,
      });
    }

    setSaving(true);
    try {
      await whatsappTemplatesService.create(channelId, {
        name: cleanName,
        category,
        language: language.trim() || 'pt_BR',
        parameterFormat: 'POSITIONAL',
        components,
      });
      toast.success('Template enviado para análise da Meta');
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao criar template');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-4 rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/40">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Nome">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="ex: boas_vindas"
            className={inputCls}
          />
        </Field>
        <Field label="Categoria">
          <select
            value={category}
            onChange={(e) =>
              setCategory(e.target.value as CreateWhatsAppTemplatePayload['category'])
            }
            className={inputCls}
          >
            {CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Idioma">
          <input
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className={inputCls}
          />
        </Field>
      </div>

      <div className="mt-3">
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <Field label="Cabeçalho">
            <select
              value={headerFormat}
              onChange={(e) => setHeaderFormat(e.target.value as HeaderFormat)}
              className={inputCls}
            >
              <option value="NONE">Sem cabeçalho</option>
              <option value="TEXT">Texto</option>
              <option value="IMAGE">Imagem</option>
              <option value="VIDEO">Vídeo</option>
              <option value="DOCUMENT">Documento</option>
            </select>
          </Field>
          {headerFormat === 'TEXT' ? (
            <Field label="Texto do cabeçalho">
              <input
                value={headerText}
                onChange={(e) => setHeaderText(e.target.value)}
                placeholder="Opcional"
                className={inputCls}
              />
            </Field>
          ) : headerFormat !== 'NONE' ? (
            <Field label="Handle de exemplo da mídia">
              <input
                value={headerHandle}
                onChange={(e) => setHeaderHandle(e.target.value)}
                placeholder="Handle gerado pela Meta"
                className={inputCls}
              />
            </Field>
          ) : null}
        </div>
      </div>

      <div className="mt-3">
        <Field label="Corpo">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={4}
            placeholder="Oi {{1}}, tudo bem? Temos uma novidade para você."
            className={inputCls}
          />
        </Field>
      </div>

      {variables.length > 0 && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {variables.map((variable) => (
            <Field key={variable} label={`Exemplo {{${variable}}}`}>
              <input
                value={samples[variable] ?? ''}
                onChange={(e) =>
                  setSamples((prev) => ({
                    ...prev,
                    [variable]: e.target.value,
                  }))
                }
                placeholder={variable === '1' ? 'Bruno' : 'Exemplo'}
                className={inputCls}
              />
            </Field>
          ))}
        </div>
      )}

      <div className="mt-3">
        <Field label="Rodapé">
          <input
            value={footer}
            onChange={(e) => setFooter(e.target.value)}
            placeholder="Opcional"
            className={inputCls}
          />
        </Field>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Botão CTA">
          <input
            value={buttonText}
            onChange={(e) => setButtonText(e.target.value)}
            placeholder="Ex: Ver proposta"
            className={inputCls}
          />
        </Field>
        <Field label="URL do botão">
          <input
            value={buttonUrl}
            onChange={(e) => setButtonUrl(e.target.value)}
            placeholder="https://..."
            className={inputCls}
          />
        </Field>
      </div>

      {extractTemplateVariables(buttonUrl).length > 0 && (
        <div className="mt-3">
          <Field label="Exemplo completo da URL">
            <input
              value={buttonUrlExample}
              onChange={(e) => setButtonUrlExample(e.target.value)}
              placeholder="https://exemplo.com/proposta/bruno"
              className={inputCls}
            />
          </Field>
        </div>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Botão telefone">
          <input
            value={phoneButtonText}
            onChange={(e) => setPhoneButtonText(e.target.value)}
            placeholder="Ex: Ligar agora"
            className={inputCls}
          />
        </Field>
        <Field label="Número do telefone">
          <input
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            placeholder="+5581999999999"
            className={inputCls}
          />
        </Field>
      </div>

      <div className="mt-3">
        <Field label="Respostas rápidas">
          <textarea
            value={quickReplies}
            onChange={(e) => setQuickReplies(e.target.value)}
            rows={2}
            placeholder="Uma opção por linha"
            className={inputCls}
          />
        </Field>
      </div>

      <TemplatePreview
        header={
          headerFormat === 'TEXT'
            ? renderSampledText(headerText, samples)
            : headerFormat === 'NONE'
              ? ''
              : `Cabeçalho ${headerFormat.toLowerCase()}`
        }
        body={renderSampledText(body, samples)}
        footer={footer}
        button={[
          buttonText,
          phoneButtonText,
          ...quickReplies.split('\n').map((item) => item.trim()),
        ]
          .filter(Boolean)
          .join(' · ')}
      />

      <div className="mt-4 flex justify-end">
        <button
          onClick={handleCreate}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          Enviar para análise
        </button>
      </div>
    </div>
  );
}

function TemplateRow({
  template,
  onDuplicate,
  onDeleted,
}: {
  template: WhatsAppTemplate;
  onDuplicate: () => void;
  onDeleted: () => void;
}) {
  const meta = STATUS_META[template.status] ?? STATUS_META.UNKNOWN;
  const Icon = meta.icon;
  const bodyText = extractBodyText(template.components);
  const headerText = extractHeaderText(template.components);
  const footerText = extractFooterText(template.components);
  const buttons = extractButtons(template.components);
  const quality = qualityLabel(template.qualityScore);
  const [expanded, setExpanded] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    const deleteFromMeta = confirm(
      `Remover "${template.name}" da Meta? Isso remove todos os idiomas desse template. Cancelar remove apenas do cache local.`,
    );
    if (
      !deleteFromMeta &&
      !confirm(`Remover "${template.name}" apenas do cache local?`)
    ) {
      return;
    }
    setDeleting(true);
    try {
      await whatsappTemplatesService.remove(
        template.channelId,
        template.id,
        deleteFromMeta,
      );
      toast.success(
        deleteFromMeta
          ? 'Template removido da Meta e do cache local'
          : 'Template removido do cache',
      );
      onDeleted();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover template');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {template.name}
            </h3>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {template.language}
            </span>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {categoryLabel(template.category)}
            </span>
          </div>
          {bodyText && (
            <p className="mt-1 line-clamp-2 text-sm text-zinc-600 dark:text-zinc-300">
              {bodyText}
            </p>
          )}
          {template.rejectionReason && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-300">
              {template.rejectionReason}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-zinc-500">
            {quality && <span>Qualidade: {quality}</span>}
            {template.lastSyncedAt && (
              <span>
                Sync: {new Date(template.lastSyncedAt).toLocaleString('pt-BR')}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${meta.className}`}
          >
            <Icon className="h-3 w-3" />
            {meta.label}
          </span>
          {template.status === 'APPROVED' && (
            <a
              href={`/broadcasts?channelId=${template.channelId}&templateId=${template.id}`}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ExternalLink className="h-3 w-3" />
              Usar
            </a>
          )}
          <div className="flex items-center gap-1">
            <button
              onClick={onDuplicate}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Copy className="h-3 w-3" />
              Duplicar
            </button>
            <button
              onClick={() => setExpanded((value) => !value)}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ChevronDown className={`h-3 w-3 transition ${expanded ? 'rotate-180' : ''}`} />
              Detalhes
            </button>
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
            >
              {deleting ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Trash2 className="h-3 w-3" />
              )}
              Remover
            </button>
          </div>
        </div>
      </div>
      <TemplatePreview
        header={headerText}
        body={bodyText}
        footer={footerText}
        button={buttons[0]?.text}
        compact
      />
      {expanded && (
        <div className="mt-3 rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900">
          <div className="grid gap-3 text-xs sm:grid-cols-2">
            <Detail label="Provider ID" value={template.providerTemplateId ?? '—'} />
            <Detail label="Formato" value={template.parameterFormat ?? '—'} />
            <Detail
              label="Último sync"
              value={
                template.lastSyncedAt
                  ? new Date(template.lastSyncedAt).toLocaleString('pt-BR')
                  : '—'
              }
            />
            <Detail
              label="Botões"
              value={buttons.map((button) => button.text).filter(Boolean).join(', ') || '—'}
            />
          </div>
          <pre className="mt-3 max-h-48 overflow-auto rounded bg-zinc-950 p-3 text-[11px] text-zinc-100">
            {JSON.stringify(template.components, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
        {label}
      </p>
      <p className="mt-0.5 break-all text-zinc-700 dark:text-zinc-200">{value}</p>
    </div>
  );
}

function TemplatePreview({
  header,
  body,
  footer,
  button,
  compact,
}: {
  header?: string;
  body?: string;
  footer?: string;
  button?: string;
  compact?: boolean;
}) {
  if (!header && !body && !footer && !button) return null;
  return (
    <div
      className={`mt-3 max-w-sm rounded-lg border border-zinc-200 bg-white p-3 text-xs shadow-sm dark:border-zinc-800 dark:bg-zinc-900 ${
        compact ? '' : 'mx-auto'
      }`}
    >
      {header && (
        <p className="mb-1 font-semibold text-zinc-900 dark:text-zinc-100">
          {header}
        </p>
      )}
      {body && (
        <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-200">
          {body}
        </p>
      )}
      {footer && <p className="mt-2 text-[11px] text-zinc-400">{footer}</p>}
      {button && (
        <div className="mt-2 border-t border-zinc-100 pt-2 text-center text-blue-600 dark:border-zinc-800">
          {button}
        </div>
      )}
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
      <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {label}
      </span>
      {children}
    </label>
  );
}

const inputCls =
  'w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

function extractTemplateVariables(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    found.add(match[1]);
  }
  return [...found].sort((a, b) => Number(a) - Number(b));
}

function extractBodyText(components: Array<Record<string, any>>): string {
  const body = components.find((component) => component?.type === 'BODY');
  return typeof body?.text === 'string' ? body.text : '';
}

function extractHeaderText(components: Array<Record<string, any>>): string {
  const header = components.find((component) => component?.type === 'HEADER');
  return header?.format === 'TEXT' && typeof header?.text === 'string'
    ? header.text
    : '';
}

function extractFooterText(components: Array<Record<string, any>>): string {
  const footer = components.find((component) => component?.type === 'FOOTER');
  return typeof footer?.text === 'string' ? footer.text : '';
}

function extractButtons(components: Array<Record<string, any>>) {
  const buttons = components.find((component) => component?.type === 'BUTTONS');
  return Array.isArray(buttons?.buttons)
    ? (buttons.buttons as Array<Record<string, any>>)
    : [];
}

function renderSampledText(text: string, samples: Record<string, string>) {
  return text.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, key) => samples[key] || `{{${key}}}`);
}

function templateToDraft(template: WhatsAppTemplate): TemplateDraft {
  const header = template.components.find((component) => component?.type === 'HEADER');
  const buttons = extractButtons(template.components);
  const urlButton = buttons.find((button) => button.type === 'URL');
  const phoneButton = buttons.find((button) => button.type === 'PHONE_NUMBER');
  const quickReplies = buttons
    .filter((button) => button.type === 'QUICK_REPLY')
    .map((button) => button.text)
    .filter(Boolean)
    .join('\n');
  const headerFormat =
    header?.format === 'TEXT' ||
    header?.format === 'IMAGE' ||
    header?.format === 'VIDEO' ||
    header?.format === 'DOCUMENT'
      ? (header.format as HeaderFormat)
      : 'NONE';

  return {
    name: `${template.name}_copy`,
    category:
      template.category === 'UNKNOWN' ? 'UTILITY' : template.category,
    language: template.language,
    body: extractBodyText(template.components),
    headerFormat,
    headerText: headerFormat === 'TEXT' ? extractHeaderText(template.components) : '',
    footer: extractFooterText(template.components),
    buttonText: urlButton?.text ?? '',
    buttonUrl: urlButton?.url ?? '',
    buttonUrlExample: extractUrlButtonExample(urlButton),
    phoneButtonText: phoneButton?.text ?? '',
    phoneNumber: phoneButton?.phone_number ?? '',
    quickReplies,
  };
}

function extractUrlButtonExample(button?: Record<string, any>) {
  const example = button?.example;
  return Array.isArray(example) && typeof example[0] === 'string'
    ? example[0]
    : '';
}

function qualityLabel(score: Record<string, any> | null) {
  if (!score) return null;
  const value =
    score.score ??
    score.quality_score ??
    score.qualityScore ??
    score.status ??
    score.rating;
  return typeof value === 'string' ? value : null;
}

function categoryLabel(category: WhatsAppTemplate['category']) {
  return (
    CATEGORY_OPTIONS.find((option) => option.value === category)?.label ??
    category
  );
}
