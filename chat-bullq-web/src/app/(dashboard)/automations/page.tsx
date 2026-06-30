'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Pencil,
  Trash2,
  Activity,
  Pause,
  Play,
  Zap,
  FlaskConical,
  CheckCircle2,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  automationsService,
  type Automation,
  type AutomationSimulationPayload,
  type AutomationSimulationResult,
} from '@/features/automations/services/automations.service';
import {
  ACTION_LABELS,
  TRIGGER_LABELS,
} from '@/features/automations/utils/labels';
import { AutomationBuilder } from '@/features/automations/components/automation-builder';
import { AutomationRunsPanel } from '@/features/automations/components/automation-runs-panel';
import { useAutomationLookups } from '@/features/automations/hooks/use-lookups';

const STATUS_OPTIONS = ['PENDING', 'BOT', 'OPEN', 'WAITING', 'CLOSED'];
const MESSAGE_TYPE_OPTIONS = [
  'TEXT',
  'IMAGE',
  'AUDIO',
  'VIDEO',
  'DOCUMENT',
  'STICKER',
  'LOCATION',
];

export default function AutomationsPage() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Automation | null>(null);
  const [creating, setCreating] = useState(false);
  const [viewingRuns, setViewingRuns] = useState<Automation | null>(null);
  const [simulating, setSimulating] = useState<Automation | null>(null);

  const { data: meta } = useQuery({
    queryKey: ['automations-meta'],
    queryFn: automationsService.meta,
  });

  const { data: automations = [], isLoading } = useQuery({
    queryKey: ['automations'],
    queryFn: automationsService.list,
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      automationsService.toggle(id, enabled),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['automations'] }),
    onError: (err: Error) => toast.error(err.message),
  });

  const removeMutation = useMutation({
    mutationFn: automationsService.remove,
    onSuccess: () => {
      toast.success('Automação removida');
      qc.invalidateQueries({ queryKey: ['automations'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleSaved = () => {
    setEditing(null);
    setCreating(false);
    qc.invalidateQueries({ queryKey: ['automations'] });
  };

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-amber-500" />
            <div>
              <h1 className="text-lg font-semibold">Automações</h1>
              <p className="text-xs text-zinc-500">
                Quando algo acontece → execute uma sequência de ações
              </p>
            </div>
          </div>
          <button
            onClick={() => setCreating(true)}
            disabled={!meta}
            className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> Nova automação
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        {isLoading && (
          <div className="text-sm text-zinc-500">Carregando…</div>
        )}
        {!isLoading && automations.length === 0 && (
          <EmptyState onCreate={() => setCreating(true)} />
        )}
        {!isLoading && automations.length > 0 && (
          <ul className="space-y-2">
            {automations.map((a) => (
              <AutomationRow
                key={a.id}
                automation={a}
                onEdit={() => setEditing(a)}
                onToggle={(enabled) =>
                  toggleMutation.mutate({ id: a.id, enabled })
                }
                onRemove={() => {
                  if (confirm(`Remover a automação "${a.name}"?`)) {
                    removeMutation.mutate(a.id);
                  }
                }}
                onViewRuns={() => setViewingRuns(a)}
                onSimulate={() => setSimulating(a)}
              />
            ))}
          </ul>
        )}
      </div>

      {(creating || editing) && meta && (
        <AutomationBuilder
          meta={meta}
          initial={editing ?? undefined}
          onClose={() => {
            setEditing(null);
            setCreating(false);
          }}
          onSaved={handleSaved}
        />
      )}

      {viewingRuns && (
        <AutomationRunsPanel
          automation={viewingRuns}
          onClose={() => setViewingRuns(null)}
        />
      )}

      {simulating && (
        <AutomationSimulatorDialog
          automation={simulating}
          onClose={() => setSimulating(null)}
        />
      )}
    </div>
  );
}

function AutomationRow({
  automation,
  onEdit,
  onToggle,
  onRemove,
  onViewRuns,
  onSimulate,
}: {
  automation: Automation;
  onEdit: () => void;
  onToggle: (enabled: boolean) => void;
  onRemove: () => void;
  onViewRuns: () => void;
  onSimulate: () => void;
}) {
  const failureRate =
    automation.runCount > 0
      ? Math.round((automation.failureCount / automation.runCount) * 100)
      : 0;

  const isAutoPaused = !!automation.autoPausedAt;
  const actionsCount = Array.isArray(automation.actions)
    ? automation.actions.length
    : 0;

  return (
    <li className="flex items-center gap-4 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <button
        onClick={() => onToggle(!automation.enabled)}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition ${
          automation.enabled
            ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-950 dark:text-emerald-400'
            : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-400'
        }`}
        aria-label={automation.enabled ? 'Desativar' : 'Ativar'}
      >
        {automation.enabled ? (
          <Play className="h-4 w-4" />
        ) : (
          <Pause className="h-4 w-4" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="truncate font-medium">{automation.name}</h3>
          {isAutoPaused && (
            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-950 dark:text-red-400">
              auto-pausada
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-zinc-500">
          <span className="font-medium text-zinc-700 dark:text-zinc-300">
            Quando:
          </span>{' '}
          {TRIGGER_LABELS[automation.trigger]}
          {' · '}
          <span className="font-medium text-zinc-700 dark:text-zinc-300">
            Faz:
          </span>{' '}
          {actionsCount === 0
            ? 'nenhuma ação'
            : (Array.isArray(automation.actions) ? automation.actions : [])
                .map((a) => ACTION_LABELS[a.type])
                .join(' → ')}
        </p>
        {automation.runCount > 0 && (
          <p className="mt-1 text-[11px] text-zinc-500">
            {automation.runCount} {automation.runCount === 1 ? 'run' : 'runs'} ·{' '}
            {automation.successCount} OK · {automation.failureCount} falhas
            {failureRate > 0 && ` (${failureRate}%)`}
            {automation.lastRunAt &&
              ` · último: ${new Date(automation.lastRunAt).toLocaleString('pt-BR')}`}
          </p>
        )}
      </div>

      <div className="flex items-center gap-1">
        <IconButton onClick={onSimulate} title="Simular">
          <FlaskConical className="h-4 w-4" />
        </IconButton>
        <IconButton onClick={onViewRuns} title="Ver logs">
          <Activity className="h-4 w-4" />
        </IconButton>
        <IconButton onClick={onEdit} title="Editar">
          <Pencil className="h-4 w-4" />
        </IconButton>
        <IconButton onClick={onRemove} title="Remover" className="hover:text-red-500">
          <Trash2 className="h-4 w-4" />
        </IconButton>
      </div>
    </li>
  );
}

function AutomationSimulatorDialog({
  automation,
  onClose,
}: {
  automation: Automation;
  onClose: () => void;
}) {
  const lookups = useAutomationLookups();
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [body, setBody] = useState('Mensagem de teste');
  const [messageType, setMessageType] = useState('TEXT');
  const [tagId, setTagId] = useState('');
  const [target, setTarget] = useState<'conversation' | 'contact'>('contact');
  const [fromStatus, setFromStatus] = useState('PENDING');
  const [toStatus, setToStatus] = useState('OPEN');
  const [fromAssigneeId, setFromAssigneeId] = useState('');
  const [toAssigneeId, setToAssigneeId] = useState('');
  const [result, setResult] = useState<AutomationSimulationResult | null>(null);

  const { data: leads = [], isLoading: loadingLeads } = useQuery({
    queryKey: ['automation-simulation-leads'],
    queryFn: automationsService.simulationLeads,
  });

  useEffect(() => {
    if (!selectedLeadId && leads.length > 0) {
      setSelectedLeadId(leads[0].id);
    }
  }, [leads, selectedLeadId]);

  useEffect(() => {
    if (!tagId && lookups.tags[0]) setTagId(lookups.tags[0].id);
    if (!toAssigneeId && lookups.members[0]) {
      setToAssigneeId(lookups.members[0].userId);
    }
  }, [lookups.members, lookups.tags, tagId, toAssigneeId]);

  const selectedLead = useMemo(
    () => leads.find((lead) => lead.id === selectedLeadId) ?? leads[0],
    [leads, selectedLeadId],
  );

  const simulateMutation = useMutation({
    mutationFn: (payload: AutomationSimulationPayload) =>
      automationsService.simulate(automation.id, payload),
    onSuccess: (data) => setResult(data),
    onError: (err: Error) => toast.error(err.message),
  });

  const handleSimulate = () => {
    const payload: AutomationSimulationPayload = {
      cardId: selectedLead?.cardId ?? undefined,
      conversationId: selectedLead?.conversationId ?? undefined,
      contactId: selectedLead?.contactId ?? undefined,
      channelId: selectedLead?.channelId ?? undefined,
    };

    if (automation.trigger === 'MESSAGE_RECEIVED') {
      payload.body = body;
      payload.messageType = messageType;
    }
    if (automation.trigger === 'TAG_ADDED' || automation.trigger === 'TAG_REMOVED') {
      payload.tagId = tagId || undefined;
      payload.target = target;
    }
    if (automation.trigger === 'CONVERSATION_STATUS_CHANGED') {
      payload.fromStatus = fromStatus;
      payload.toStatus = toStatus;
    }
    if (automation.trigger === 'CONVERSATION_ASSIGNED') {
      payload.fromAssigneeId = fromAssigneeId || undefined;
      payload.toAssigneeId = toAssigneeId || undefined;
    }

    simulateMutation.mutate(payload);
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="flex-1 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-xl dark:bg-zinc-900">
        <header className="flex items-start justify-between border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div>
            <div className="flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-blue-600" />
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                Simular automação
              </h2>
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              {automation.name} · {TRIGGER_LABELS[automation.trigger]}
            </p>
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
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Lead">
              <select
                value={selectedLeadId}
                onChange={(event) => setSelectedLeadId(event.target.value)}
                disabled={loadingLeads}
                className={inputCls}
              >
                {leads.map((lead) => (
                  <option key={lead.id} value={lead.id}>
                    {lead.label} · {lead.detail}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Canal">
              <input
                readOnly
                value={selectedLead?.channelName ?? 'Sem canal'}
                className={`${inputCls} bg-zinc-50 text-zinc-500 dark:bg-zinc-950`}
              />
            </Field>
          </div>

          <TriggerFields
            trigger={automation.trigger}
            body={body}
            messageType={messageType}
            tagId={tagId}
            target={target}
            fromStatus={fromStatus}
            toStatus={toStatus}
            fromAssigneeId={fromAssigneeId}
            toAssigneeId={toAssigneeId}
            setBody={setBody}
            setMessageType={setMessageType}
            setTagId={setTagId}
            setTarget={setTarget}
            setFromStatus={setFromStatus}
            setToStatus={setToStatus}
            setFromAssigneeId={setFromAssigneeId}
            setToAssigneeId={setToAssigneeId}
            lookups={lookups}
          />

          <div className="mt-4 flex justify-end">
            <button
              onClick={handleSimulate}
              disabled={simulateMutation.isPending || leads.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {simulateMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FlaskConical className="h-4 w-4" />
              )}
              Simular
            </button>
          </div>

          {result && <SimulationResult result={result} />}
        </div>
      </div>
    </div>
  );
}

function TriggerFields({
  trigger,
  body,
  messageType,
  tagId,
  target,
  fromStatus,
  toStatus,
  fromAssigneeId,
  toAssigneeId,
  setBody,
  setMessageType,
  setTagId,
  setTarget,
  setFromStatus,
  setToStatus,
  setFromAssigneeId,
  setToAssigneeId,
  lookups,
}: {
  trigger: Automation['trigger'];
  body: string;
  messageType: string;
  tagId: string;
  target: 'conversation' | 'contact';
  fromStatus: string;
  toStatus: string;
  fromAssigneeId: string;
  toAssigneeId: string;
  setBody: (value: string) => void;
  setMessageType: (value: string) => void;
  setTagId: (value: string) => void;
  setTarget: (value: 'conversation' | 'contact') => void;
  setFromStatus: (value: string) => void;
  setToStatus: (value: string) => void;
  setFromAssigneeId: (value: string) => void;
  setToAssigneeId: (value: string) => void;
  lookups: ReturnType<typeof useAutomationLookups>;
}) {
  if (trigger === 'MESSAGE_RECEIVED') {
    return (
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_160px]">
        <Field label="Mensagem">
          <input
            value={body}
            onChange={(event) => setBody(event.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Tipo">
          <select
            value={messageType}
            onChange={(event) => setMessageType(event.target.value)}
            className={inputCls}
          >
            {MESSAGE_TYPE_OPTIONS.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </Field>
      </div>
    );
  }

  if (trigger === 'TAG_ADDED' || trigger === 'TAG_REMOVED') {
    return (
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Tag">
          <select
            value={tagId}
            onChange={(event) => setTagId(event.target.value)}
            className={inputCls}
          >
            <option value="">Primeira tag disponível</option>
            {lookups.tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Alvo">
          <select
            value={target}
            onChange={(event) =>
              setTarget(event.target.value as 'conversation' | 'contact')
            }
            className={inputCls}
          >
            <option value="contact">Contato</option>
            <option value="conversation">Conversa</option>
          </select>
        </Field>
      </div>
    );
  }

  if (trigger === 'CONVERSATION_STATUS_CHANGED') {
    return (
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Status anterior">
          <select
            value={fromStatus}
            onChange={(event) => setFromStatus(event.target.value)}
            className={inputCls}
          >
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Novo status">
          <select
            value={toStatus}
            onChange={(event) => setToStatus(event.target.value)}
            className={inputCls}
          >
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </Field>
      </div>
    );
  }

  if (trigger === 'CONVERSATION_ASSIGNED') {
    return (
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Responsável anterior">
          <select
            value={fromAssigneeId}
            onChange={(event) => setFromAssigneeId(event.target.value)}
            className={inputCls}
          >
            <option value="">Sem responsável</option>
            {lookups.members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.user?.name ?? member.user?.email ?? member.userId}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Novo responsável">
          <select
            value={toAssigneeId}
            onChange={(event) => setToAssigneeId(event.target.value)}
            className={inputCls}
          >
            <option value="">Primeiro membro disponível</option>
            {lookups.members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.user?.name ?? member.user?.email ?? member.userId}
              </option>
            ))}
          </select>
        </Field>
      </div>
    );
  }

  return null;
}

function SimulationResult({ result }: { result: AutomationSimulationResult }) {
  return (
    <div className="mt-5 space-y-4">
      <div
        className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium ${
          result.matched
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
            : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300'
        }`}
      >
        {result.matched ? (
          <CheckCircle2 className="h-4 w-4" />
        ) : (
          <XCircle className="h-4 w-4" />
        )}
        {result.matched ? 'Condições aprovadas' : 'Condições não passaram'}
      </div>

      <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
          Condições
        </h3>
        {result.conditions.empty ? (
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
            Sem condições
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {result.conditions.groups.map((group, groupIndex) => (
              <div
                key={groupIndex}
                className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-500">
                    Grupo {groupIndex + 1} · {group.match}
                  </span>
                  <StatusPill passed={group.passed} />
                </div>
                <div className="space-y-2">
                  {group.rules.map((rule, ruleIndex) => (
                    <div
                      key={`${rule.field}-${ruleIndex}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-mono text-zinc-700 dark:text-zinc-200">
                        {rule.field} {rule.op}
                      </span>
                      <span className="text-zinc-500">
                        {formatValue(rule.actual)} / {formatValue(rule.expected)}
                      </span>
                      <StatusPill passed={rule.passed} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
          Ações
        </h3>
        <div className="mt-2 space-y-2">
          {result.actions.length === 0 ? (
            <p className="text-sm text-zinc-500">Nenhuma ação</p>
          ) : (
            result.actions.map((action) => (
              <div
                key={action.index}
                className="rounded-lg bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-900"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-zinc-800 dark:text-zinc-100">
                    {ACTION_LABELS[action.type as keyof typeof ACTION_LABELS] ??
                      action.type}
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    #{action.index + 1}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 font-mono text-[11px] text-zinc-500">
                  {JSON.stringify(action.params)}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function StatusPill({ passed }: { passed: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
        passed
          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
          : 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
      }`}
    >
      {passed ? 'passou' : 'falhou'}
    </span>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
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
  'w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

function formatValue(value: unknown) {
  if (value === undefined) return 'vazio';
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function IconButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={`rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="rounded-2xl border-2 border-dashed border-zinc-200 px-8 py-16 text-center dark:border-zinc-800">
      <Zap className="mx-auto h-10 w-10 text-zinc-400" />
      <h3 className="mt-4 text-lg font-semibold">
        Nenhuma automação ainda
      </h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-zinc-500">
        Crie regras pra reagir automaticamente a eventos. Ex: <em>quando
        tag VIP for adicionada → atribuir ao João + responder boas-vindas</em>.
      </p>
      <button
        onClick={onCreate}
        className="mx-auto mt-6 flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
      >
        <Plus className="h-4 w-4" /> Criar primeira automação
      </button>
    </div>
  );
}
