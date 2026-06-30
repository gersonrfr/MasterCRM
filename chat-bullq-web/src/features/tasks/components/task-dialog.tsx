'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, X } from 'lucide-react';
import { toast } from 'sonner';
import { membersService } from '@/features/settings/services/members.service';
import { useOrgId } from '@/hooks/use-org-query-key';
import {
  tasksService,
  type CrmTask,
  type CrmTaskPriority,
} from '../services/tasks.service';
import {
  datetimeLocalToIso,
  defaultTaskDueAt,
  taskPriorityLabel,
  toDatetimeLocal,
} from '../utils/task-utils';
import { TaskActionButtons } from './task-action-buttons';

interface TaskDialogProps {
  open: boolean;
  task?: CrmTask | null;
  cardId?: string;
  defaultAssignedToId?: string | null;
  onClose: () => void;
  onSaved?: (task: CrmTask) => void;
}

const inputCls =
  'mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100';

export function TaskDialog({
  open,
  task,
  cardId,
  defaultAssignedToId,
  onClose,
  onSaved,
}: TaskDialogProps) {
  const orgId = useOrgId();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueAt, setDueAt] = useState(defaultTaskDueAt);
  const [assignedToId, setAssignedToId] = useState('');
  const [priority, setPriority] = useState<CrmTaskPriority>('MEDIUM');
  const [saving, setSaving] = useState(false);

  const { data: members = [] } = useQuery({
    queryKey: ['members', orgId],
    queryFn: () => membersService.list(),
    enabled: open,
  });

  const activeMembers = useMemo(
    () => members.filter((member) => member.user.isActive),
    [members],
  );

  useEffect(() => {
    if (!open) return;

    setTitle(task?.title ?? '');
    setDescription(task?.description ?? '');
    setDueAt(task ? toDatetimeLocal(task.dueAt) : defaultTaskDueAt());
    setAssignedToId(task?.assignedToId ?? defaultAssignedToId ?? '');
    setPriority(task?.priority ?? 'MEDIUM');
  }, [defaultAssignedToId, open, task]);

  useEffect(() => {
    if (!open || assignedToId || activeMembers.length === 0) return;
    setAssignedToId(activeMembers[0].userId);
  }, [activeMembers, assignedToId, open]);

  if (!open) return null;

  const save = async () => {
    if (!title.trim()) {
      toast.error('Informe o titulo da tarefa');
      return;
    }
    if (!assignedToId) {
      toast.error('Escolha um responsavel');
      return;
    }

    const isoDueAt = datetimeLocalToIso(dueAt);
    if (!isoDueAt) {
      toast.error('Data/hora invalida');
      return;
    }

    if (!task && !cardId) {
      toast.error('Escolha um lead para criar a tarefa');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim() || null,
        dueAt: isoDueAt,
        assignedToId,
        priority,
      };
      const saved = task
        ? await tasksService.update(task.id, payload)
        : await tasksService.create({ ...payload, cardId: cardId! });
      toast.success(task ? 'Tarefa atualizada' : 'Tarefa criada');
      onSaved?.(saved);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar tarefa');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-xl dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            <CalendarClock className="h-4 w-4 text-primary" />
            {task ? 'Editar tarefa' : 'Nova tarefa'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="Fechar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5">
          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Titulo
            </label>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Próxima ação"
              className={inputCls}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Descricao
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Contexto, combinados ou observacoes"
              className={inputCls}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Data e hora
              </label>
              <input
                type="datetime-local"
                value={dueAt}
                onChange={(event) => setDueAt(event.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Prioridade
              </label>
              <select
                value={priority}
                onChange={(event) =>
                  setPriority(event.target.value as CrmTaskPriority)
                }
                className={inputCls}
              >
                {(['LOW', 'MEDIUM', 'HIGH'] as CrmTaskPriority[]).map((value) => (
                  <option key={value} value={value}>
                    {taskPriorityLabel[value]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Responsavel
            </label>
            <select
              value={assignedToId}
              onChange={(event) => setAssignedToId(event.target.value)}
              className={inputCls}
            >
              <option value="">Selecione</option>
              {activeMembers.map((member) => (
                <option key={member.id} value={member.userId}>
                  {member.user.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-6 py-3 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div>
            {task && (
              <TaskActionButtons
                task={task}
                onChanged={(changedTask) => {
                  onSaved?.(changedTask);
                  onClose();
                }}
              />
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Voltar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving || !title.trim() || !assignedToId}
              className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
