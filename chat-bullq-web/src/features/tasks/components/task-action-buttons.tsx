'use client';

import { useState } from 'react';
import { Ban, CheckCircle2, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { tasksService, type CrmTask } from '../services/tasks.service';

interface TaskActionButtonsProps {
  task: CrmTask;
  onEdit?: () => void;
  onChanged?: (task: CrmTask) => void;
  compact?: boolean;
}

type BusyAction = 'complete' | 'cancel' | 'remove' | null;

const baseButton =
  'rounded p-1 text-zinc-400 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-zinc-800';

export function TaskActionButtons({
  task,
  onEdit,
  onChanged,
  compact = false,
}: TaskActionButtonsProps) {
  const [busy, setBusy] = useState<BusyAction>(null);

  const complete = async () => {
    setBusy('complete');
    try {
      const updated = await tasksService.complete(task.id);
      toast.success('Tarefa concluida');
      onChanged?.(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao concluir');
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!confirm(`Cancelar tarefa "${task.title}"?`)) return;
    setBusy('cancel');
    try {
      const updated = await tasksService.cancel(task.id);
      toast.success('Tarefa cancelada');
      onChanged?.(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao cancelar');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!confirm(`Remover tarefa "${task.title}"?`)) return;
    setBusy('remove');
    try {
      await tasksService.remove(task.id);
      toast.success('Tarefa removida');
      onChanged?.(task);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`flex shrink-0 items-center ${compact ? 'gap-0.5' : 'gap-1'}`}>
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          disabled={busy !== null}
          className={`${baseButton} hover:text-primary`}
          title="Editar tarefa"
        >
          <Pencil className="h-4 w-4" />
        </button>
      )}
      {task.status === 'OPEN' && (
        <button
          type="button"
          onClick={complete}
          disabled={busy !== null}
          className={`${baseButton} hover:bg-emerald-50 hover:text-emerald-600 dark:hover:bg-emerald-900/20`}
          title="Concluir tarefa"
        >
          <CheckCircle2 className="h-4 w-4" />
        </button>
      )}
      {task.status === 'OPEN' && (
        <button
          type="button"
          onClick={cancel}
          disabled={busy !== null}
          className={`${baseButton} hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-900/20`}
          title="Cancelar tarefa"
        >
          <Ban className="h-4 w-4" />
        </button>
      )}
      <button
        type="button"
        onClick={remove}
        disabled={busy !== null}
        className={`${baseButton} hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20`}
        title="Remover tarefa"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
