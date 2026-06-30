'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  X,
  Trash2,
  Plus,
  Minus,
  CalendarClock,
  History,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  pipelinesService,
  type CardSummary,
  type CardItem,
  type LeadTimelineEvent,
} from '../services/pipelines.service';
import { productsService } from '@/features/catalog/services/products.service';
import { membersService } from '@/features/settings/services/members.service';
import {
  tasksService,
  type CrmTask,
  type CrmTaskPriority,
} from '@/features/tasks/services/tasks.service';
import { TaskActionButtons } from '@/features/tasks/components/task-action-buttons';
import { TaskDialog } from '@/features/tasks/components/task-dialog';
import { useOrgId } from '@/hooks/use-org-query-key';

interface Props {
  open: boolean;
  pipelineId: string;
  card: CardSummary | null;
  stageId: string | null;
  onClose: () => void;
  onSaved: () => void;
}

function money(n: number, currency = 'BRL') {
  try {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: currency || 'BRL',
    }).format(n);
  } catch {
    // Moeda inválida (ex.: texto livre) — cai pro BRL em vez de quebrar.
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(n);
  }
}

const inputCls =
  'mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100';

function toDatetimeLocal(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultTaskDue() {
  const date = new Date();
  date.setHours(date.getHours() + 2, 0, 0, 0);
  return toDatetimeLocal(date);
}

function formatTaskDue(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function isOverdue(task: CrmTask) {
  return task.status === 'OPEN' && new Date(task.dueAt).getTime() < Date.now();
}

const priorityLabel: Record<CrmTaskPriority, string> = {
  LOW: 'Baixa',
  MEDIUM: 'Média',
  HIGH: 'Alta',
};

export function CardDialog({
  open,
  pipelineId,
  card,
  stageId,
  onClose,
  onSaved,
}: Props) {
  const orgId = useOrgId();
  const qc = useQueryClient();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [value, setValue] = useState('');
  const [closedReason, setClosedReason] = useState('');
  const [saving, setSaving] = useState(false);

  // carrinho
  const [items, setItems] = useState<CardItem[]>([]);
  const [selProduct, setSelProduct] = useState('');
  const [itemBusy, setItemBusy] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDueAt, setTaskDueAt] = useState(defaultTaskDue);
  const [taskAssigneeId, setTaskAssigneeId] = useState('');
  const [taskPriority, setTaskPriority] =
    useState<CrmTaskPriority>('MEDIUM');
  const [taskBusy, setTaskBusy] = useState(false);
  const [editingTask, setEditingTask] = useState<CrmTask | null>(null);

  // Catálogo via TanStack Query — compartilha cache com a tela de Catálogo,
  // trata erro/corrida (sem fetch manual solto no useEffect).
  const { data: catalog = [] } = useQuery({
    queryKey: ['products', orgId],
    queryFn: () => productsService.list(),
    enabled: open,
  });

  const { data: members = [] } = useQuery({
    queryKey: ['members', orgId],
    queryFn: () => membersService.list(),
    enabled: open,
  });

  const { data: cardTasks, isLoading: loadingTasks } = useQuery({
    queryKey: ['card-tasks', card?.id, orgId],
    queryFn: () => tasksService.list({ cardId: card!.id, status: 'OPEN' }),
    enabled: open && !!card?.id,
  });

  const { data: timeline, isLoading: loadingTimeline } = useQuery({
    queryKey: ['card-timeline', card?.id, orgId],
    queryFn: () => pipelinesService.getCardTimeline(card!.id),
    enabled: open && !!card?.id,
  });

  useEffect(() => {
    if (card) {
      setTitle(card.title);
      setDescription(card.description ?? '');
      setClosedReason(card.closedReason ?? '');
      setItems(card.items ?? []);
      // Com itens, o input representa o override (vazio = usa a soma).
      if (card.items?.length) {
        setValue(card.valueOverride != null ? String(card.valueOverride) : '');
      } else {
        setValue(card.value != null ? String(card.value) : '');
      }
    } else {
      setTitle('');
      setDescription('');
      setValue('');
      setClosedReason('');
      setItems([]);
    }
    setSelProduct('');
    setTaskTitle('');
    setTaskDueAt(defaultTaskDue());
    setTaskPriority('MEDIUM');
    setTaskAssigneeId(card?.assignedToId ?? '');
  }, [card, open]);

  useEffect(() => {
    const selectableMembers = members.filter((m) => m.user.isActive);
    if (!open || selectableMembers.length === 0) return;
    const currentIsSelectable = selectableMembers.some(
      (m) => m.userId === taskAssigneeId,
    );
    if (currentIsSelectable) return;
    const preferred = card?.assignedToId
      ? selectableMembers.find((m) => m.userId === card.assignedToId)
      : null;
    setTaskAssigneeId((preferred ?? selectableMembers[0]).userId);
  }, [card?.assignedToId, members, open, taskAssigneeId]);

  if (!open) return null;

  const hasItems = items.length > 0;
  const visibleTasks = cardTasks ?? card?.tasks ?? [];
  const activeMembers = members.filter((m) => m.user.isActive);
  const itemsTotal = items.reduce(
    (acc, it) => acc + Number(it.unitAmountSnapshot) * it.quantity,
    0,
  );

  // Reconcilia o estado local com o card retornado pela API e invalida o
  // board. O web não tem listener de `card:updated`, então a invalidação
  // da query é a fonte de atualização do kanban após mexer no carrinho.
  const applyUpdated = (updated: CardSummary) => {
    setItems(updated.items ?? []);
    setValue(
      updated.valueOverride != null ? String(updated.valueOverride) : '',
    );
    qc.invalidateQueries({ queryKey: ['pipeline-board', pipelineId] });
  };

  const refreshTasks = () => {
    if (card?.id) {
      qc.invalidateQueries({ queryKey: ['card-tasks', card.id] });
    }
    qc.invalidateQueries({ queryKey: ['pipeline-board', pipelineId] });
    qc.invalidateQueries({ queryKey: ['tasks-dashboard'] });
    if (card?.id) {
      qc.invalidateQueries({ queryKey: ['card-timeline', card.id] });
    }
  };

  const handleSave = async () => {
    if (!title.trim()) {
      toast.error('Título é obrigatório');
      return;
    }
    setSaving(true);
    try {
      const numericValue = value
        ? parseFloat(value.replace(',', '.'))
        : undefined;
      if (card) {
        const patch: Partial<CardSummary> = {
          title: title.trim(),
          description: description || null,
          closedReason: closedReason || undefined,
        };
        // Com itens, o campo é o override manual (vazio → null = usa a soma).
        if (hasItems) patch.valueOverride = value ? numericValue ?? null : null;
        else patch.value = numericValue ?? null;
        await pipelinesService.updateCard(card.id, patch);
      } else {
        await pipelinesService.createCard(pipelineId, {
          title: title.trim(),
          description: description || undefined,
          value: numericValue,
          stageId: stageId ?? undefined,
        });
      }
      toast.success(card ? 'Card atualizado' : 'Card criado');
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!card) return;
    if (!confirm(`Excluir card "${card.title}"?`)) return;
    setSaving(true);
    try {
      await pipelinesService.removeCard(card.id);
      toast.success('Card removido');
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao excluir');
    } finally {
      setSaving(false);
    }
  };

  const addItem = async () => {
    if (!card || !selProduct) return;
    setItemBusy(true);
    try {
      const updated = await pipelinesService.addCardItem(card.id, selProduct, 1);
      applyUpdated(updated);
      setSelProduct('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao adicionar item');
    } finally {
      setItemBusy(false);
    }
  };

  const changeQty = async (item: CardItem, delta: number) => {
    if (!card) return;
    const next = item.quantity + delta;
    setItemBusy(true);
    try {
      const updated =
        next <= 0
          ? await pipelinesService.removeCardItem(card.id, item.id)
          : await pipelinesService.updateCardItem(card.id, item.id, next);
      applyUpdated(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro');
    } finally {
      setItemBusy(false);
    }
  };

  const removeItem = async (item: CardItem) => {
    if (!card) return;
    setItemBusy(true);
    try {
      const updated = await pipelinesService.removeCardItem(card.id, item.id);
      applyUpdated(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro');
    } finally {
      setItemBusy(false);
    }
  };

  const createTask = async () => {
    if (!card) return;
    if (!taskTitle.trim()) {
      toast.error('Informe o título da tarefa');
      return;
    }
    if (!taskAssigneeId) {
      toast.error('Escolha um responsável');
      return;
    }
    const dueAt = new Date(taskDueAt);
    if (Number.isNaN(dueAt.getTime())) {
      toast.error('Data/hora inválida');
      return;
    }
    setTaskBusy(true);
    try {
      await tasksService.create({
        cardId: card.id,
        title: taskTitle.trim(),
        dueAt: dueAt.toISOString(),
        assignedToId: taskAssigneeId,
        priority: taskPriority,
      });
      setTaskTitle('');
      setTaskDueAt(defaultTaskDue());
      toast.success('Tarefa criada');
      refreshTasks();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao criar tarefa');
    } finally {
      setTaskBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-xl bg-white shadow-xl dark:bg-zinc-900">
        <div className="sticky top-0 flex items-center justify-between border-b border-zinc-200 bg-white px-6 py-4 dark:border-zinc-800 dark:bg-zinc-900">
          <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            {card ? 'Editar card' : 'Novo card'}
          </h3>
          <button
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-5 px-6 py-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Título
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="ex: Lead Bravy School"
              className={inputCls}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Descrição
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="contexto, próximos passos, info coletada…"
              className={inputCls}
            />
          </div>

          {/* ─── Carrinho de produtos/serviços (apenas em cards já criados) ─── */}
          {card ? (
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Produtos / serviços
              </label>
              <div className="mt-1 space-y-1.5">
                {items.length === 0 && (
                  <p className="text-xs text-zinc-400">
                    Nenhum item. Adicione do catálogo abaixo.
                  </p>
                )}
                {items.map((it) => (
                  <div
                    key={it.id}
                    className="flex items-center justify-between rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-zinc-800 dark:text-zinc-200">
                        {it.nameSnapshot}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {money(Number(it.unitAmountSnapshot), it.currency)} cada
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={itemBusy}
                        onClick={() => changeQty(it, -1)}
                        className="rounded p-1 text-zinc-400 hover:bg-zinc-200 disabled:opacity-50 dark:hover:bg-zinc-800"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-6 text-center text-sm tabular-nums">
                        {it.quantity}
                      </span>
                      <button
                        disabled={itemBusy}
                        onClick={() => changeQty(it, 1)}
                        className="rounded p-1 text-zinc-400 hover:bg-zinc-200 disabled:opacity-50 dark:hover:bg-zinc-800"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                      <span className="w-20 text-right text-sm font-medium text-zinc-700 dark:text-zinc-300">
                        {money(
                          Number(it.unitAmountSnapshot) * it.quantity,
                          it.currency,
                        )}
                      </span>
                      <button
                        disabled={itemBusy}
                        onClick={() => removeItem(it)}
                        className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-500 disabled:opacity-50 dark:hover:bg-red-900/20"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-2 flex gap-2">
                <select
                  value={selProduct}
                  onChange={(e) => setSelProduct(e.target.value)}
                  className="flex-1 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                >
                  <option value="">Adicionar do catálogo…</option>
                  {catalog.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.priceAmount != null
                        ? ` — ${money(Number(p.priceAmount), p.currency)}`
                        : ' — sem valor'}
                    </option>
                  ))}
                </select>
                <button
                  disabled={!selProduct || itemBusy}
                  onClick={addItem}
                  className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>

              {hasItems && (
                <div className="mt-2 flex justify-between border-t border-zinc-200 pt-2 text-sm dark:border-zinc-800">
                  <span className="text-zinc-500">Total dos itens</span>
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {money(itemsTotal)}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-zinc-400">
              Salve o card para adicionar produtos/serviços.
            </p>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {hasItems ? 'Valor manual (vazio = soma dos itens)' : 'Valor (R$)'}
            </label>
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={hasItems ? money(itemsTotal) : 'ex: 4500'}
              className={inputCls}
              inputMode="decimal"
            />
          </div>

          {card && card.status !== 'OPEN' && (
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Motivo do fechamento
              </label>
              <input
                value={closedReason}
                onChange={(e) => setClosedReason(e.target.value)}
                placeholder={
                  card.status === 'WON'
                    ? 'ex: assinou contrato 12 meses'
                    : 'ex: optou por concorrente'
                }
                className={inputCls}
              />
            </div>
          )}

          {card?.contact && (
            <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/50">
              <p className="text-zinc-500">Contato</p>
              <p className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                {card.contact.name || card.contact.phone}
              </p>
            </div>
          )}

          {card ? (
            <div className="rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  <CalendarClock className="h-3.5 w-3.5" />
                  Tarefas
                </label>
                <span className="text-[11px] text-zinc-400">
                  {visibleTasks.length} aberta{visibleTasks.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="mt-2 space-y-1.5">
                {loadingTasks && (
                  <p className="text-xs text-zinc-400">Carregando tarefas…</p>
                )}
                {!loadingTasks && visibleTasks.length === 0 && (
                  <p className="text-xs text-zinc-400">
                    Nenhuma próxima tarefa para este lead.
                  </p>
                )}
                {visibleTasks.map((task) => {
                  const overdue = isOverdue(task);
                  return (
                    <div
                      key={task.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950/40"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                          {task.title}
                        </p>
                        <p
                          className={`mt-0.5 text-[11px] ${
                            overdue ? 'text-red-600' : 'text-zinc-500'
                          }`}
                        >
                          {formatTaskDue(task.dueAt)}
                          {task.assignedTo ? ` · ${task.assignedTo.name}` : ''}
                          {task.priority !== 'MEDIUM'
                            ? ` · ${priorityLabel[task.priority]}`
                            : ''}
                        </p>
                      </div>
                      <TaskActionButtons
                        task={task}
                        onEdit={() => setEditingTask(task)}
                        onChanged={refreshTasks}
                        compact
                      />
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 grid gap-2">
                <input
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="Próxima ação"
                  className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_96px]">
                  <input
                    type="datetime-local"
                    value={taskDueAt}
                    onChange={(e) => setTaskDueAt(e.target.value)}
                    className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <select
                    value={taskAssigneeId}
                    onChange={(e) => setTaskAssigneeId(e.target.value)}
                    className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  >
                    <option value="">Responsável</option>
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.userId}>
                        {m.user.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={taskPriority}
                    onChange={(e) =>
                      setTaskPriority(e.target.value as CrmTaskPriority)
                    }
                    className="rounded-md border border-zinc-300 bg-white px-2 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  >
                    <option value="LOW">Baixa</option>
                    <option value="MEDIUM">Média</option>
                    <option value="HIGH">Alta</option>
                  </select>
                </div>
                <button
                  disabled={taskBusy || !taskTitle.trim() || !taskAssigneeId}
                  onClick={createTask}
                  className="inline-flex items-center justify-center gap-1 rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar tarefa
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-zinc-400">
              Salve o card para adicionar tarefas.
            </p>
          )}
          </div>

          {card && (
            <LeadTimelinePanel
              events={timeline?.events ?? []}
              loading={loadingTimeline}
            />
          )}
        </div>

        <div className="sticky bottom-0 flex items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-6 py-3 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div>
            {card && (
              <button
                onClick={handleDelete}
                disabled={saving}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-900/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-md px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Cancelar
            </button>
            <button
              onClick={handleSave}
              disabled={saving || !title}
              className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? 'Salvando…' : card ? 'Salvar' : 'Criar'}
            </button>
          </div>
        </div>
      </div>
      <TaskDialog
        open={!!editingTask}
        task={editingTask}
        onClose={() => setEditingTask(null)}
        onSaved={refreshTasks}
      />
    </div>
  );
}

function LeadTimelinePanel({
  events,
  loading,
}: {
  events: LeadTimelineEvent[];
  loading: boolean;
}) {
  return (
    <aside className="min-w-0 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
          <History className="h-3.5 w-3.5" />
          Timeline do lead
        </h4>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />}
      </div>

      <div className="mt-3 max-h-[640px] space-y-2 overflow-y-auto pr-1">
        {!loading && events.length === 0 && (
          <p className="rounded-md border border-dashed border-zinc-300 px-3 py-6 text-center text-xs text-zinc-400 dark:border-zinc-700">
            Ainda não há histórico suficiente para este lead.
          </p>
        )}
        {events.map((event) => (
          <div
            key={event.id}
            className="rounded-md border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-start gap-2">
              <span
                className={`mt-1 h-2 w-2 shrink-0 rounded-full ${timelineDotClass(
                  event.tone,
                )}`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {event.title}
                  </p>
                  <span className="shrink-0 text-[10px] text-zinc-400">
                    {formatTimelineDate(event.occurredAt)}
                  </span>
                </div>
                {event.description && (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-zinc-500">
                    {event.description}
                  </p>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}

function timelineDotClass(tone: LeadTimelineEvent['tone']) {
  const map: Record<LeadTimelineEvent['tone'], string> = {
    default: 'bg-zinc-300',
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    danger: 'bg-red-500',
    info: 'bg-blue-500',
  };
  return map[tone] ?? map.default;
}

function formatTimelineDate(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}
