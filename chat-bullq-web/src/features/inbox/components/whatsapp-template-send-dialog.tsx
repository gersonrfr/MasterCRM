'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, RefreshCw, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  whatsappTemplatesService,
  type WhatsAppTemplate,
} from '@/features/channels/services/whatsapp-templates.service';

interface WhatsAppTemplateSendDialogProps {
  open: boolean;
  channelId: string;
  channelName?: string;
  onClose: () => void;
  onSend: (content: Record<string, any>) => Promise<void>;
}

type VariableScope = 'header' | 'body' | 'button';

interface TemplateVariable {
  id: string;
  scope: VariableScope;
  key: string;
  label: string;
  buttonIndex?: number;
}

export function WhatsAppTemplateSendDialog({
  open,
  channelId,
  channelName,
  onClose,
  onSend,
}: WhatsAppTemplateSendDialogProps) {
  const queryClient = useQueryClient();
  const queryKey = ['whatsapp-templates', channelId];
  const [selectedId, setSelectedId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [headerMediaUrl, setHeaderMediaUrl] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [sending, setSending] = useState(false);

  const { data: templates = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => whatsappTemplatesService.list(channelId),
    enabled: open && !!channelId,
  });

  const approved = useMemo(
    () => templates.filter((template) => template.status === 'APPROVED'),
    [templates],
  );
  const selected = useMemo(
    () =>
      approved.find((template) => template.id === selectedId) ?? approved[0],
    [approved, selectedId],
  );
  const parts = useMemo(
    () => (selected ? getTemplateParts(selected) : null),
    [selected],
  );
  const variables = parts?.variables ?? [];
  const previewText = parts
    ? renderText(parts.bodyText, values, 'body') || parts.bodyText
    : '';

  useEffect(() => {
    if (!selected) return;
    setSelectedId(selected.id);
    setValues({});
    setHeaderMediaUrl('');
  }, [selected?.id]);

  if (!open) return null;

  const handleSync = async () => {
    setSyncing(true);
    try {
      const result = await whatsappTemplatesService.sync(channelId);
      toast.success(`${result.count} templates sincronizados`);
      queryClient.invalidateQueries({ queryKey });
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message ||
          err?.message ||
          'Erro ao sincronizar templates',
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleSend = async () => {
    if (!selected || !parts) return;
    const missingVariable = variables.find((variable) => !values[variable.id]?.trim());
    if (missingVariable) {
      toast.error(`Preencha ${missingVariable.label}`);
      return;
    }
    if (parts.headerMediaType && !headerMediaUrl.trim()) {
      toast.error('Informe a URL da mídia do cabeçalho');
      return;
    }

    const components = buildTemplateComponents({
      variables,
      values,
      headerMediaType: parts.headerMediaType,
      headerMediaUrl,
    });
    const content = {
      template: {
        name: selected.name,
        language: { code: selected.language },
        ...(components.length > 0 ? { components } : {}),
      },
      templateId: selected.id,
      templateName: selected.name,
      templateLanguage: selected.language,
      text: previewText,
    };

    setSending(true);
    try {
      await onSend(content);
      onClose();
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message ||
          err?.message ||
          'Erro ao enviar template',
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-zinc-950">
        <header className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Enviar template
            </h2>
            {channelName && (
              <p className="text-xs text-zinc-500">{channelName}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="flex items-center gap-2">
            <select
              className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
              value={selected?.id ?? ''}
              onChange={(event) => setSelectedId(event.target.value)}
              disabled={isLoading || approved.length === 0}
            >
              {approved.length === 0 ? (
                <option value="">Nenhum template aprovado</option>
              ) : (
                approved.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name} · {template.language}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-zinc-300 text-zinc-600 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              aria-label="Sincronizar templates"
              title="Sincronizar templates"
            >
              {syncing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
            </button>
          </div>

          {isLoading ? (
            <div className="flex h-36 items-center justify-center text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : approved.length === 0 ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>Sincronize templates ou aguarde aprovação da Meta.</p>
            </div>
          ) : selected && parts ? (
            <>
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-3 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-100">
                  {previewText || selected.name}
                </p>
              </div>

              {parts.headerMediaType && (
                <Field
                  label={`URL do ${mediaLabel(parts.headerMediaType)}`}
                  value={headerMediaUrl}
                  onChange={setHeaderMediaUrl}
                  placeholder="https://..."
                />
              )}

              {variables.length > 0 && (
                <div className="space-y-3">
                  {variables.map((variable) => (
                    <Field
                      key={variable.id}
                      label={variable.label}
                      value={values[variable.id] ?? ''}
                      onChange={(value) =>
                        setValues((prev) => ({ ...prev, [variable.id]: value }))
                      }
                      placeholder="Valor"
                    />
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSend}
            disabled={!selected || sending}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            Enviar
          </button>
        </footer>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
        {label}
      </span>
      <input
        className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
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
  const headerMediaType = resolveHeaderMediaType(header);
  const variables = [
    ...extractVariables(headerText, 'header'),
    ...extractVariables(bodyText, 'body'),
    ...extractButtonVariables(buttons),
  ];
  return { bodyText, variables, headerMediaType };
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
