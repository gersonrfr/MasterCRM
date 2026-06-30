import type { QueryClient } from '@tanstack/react-query';
import type {
  CrmTask,
  CrmTaskPriority,
  CrmTaskStatus,
} from '../services/tasks.service';

export const taskPriorityLabel: Record<CrmTaskPriority, string> = {
  LOW: 'Baixa',
  MEDIUM: 'Media',
  HIGH: 'Alta',
};

export const taskStatusLabel: Record<CrmTaskStatus, string> = {
  OPEN: 'Aberta',
  DONE: 'Concluida',
  CANCELED: 'Cancelada',
};

export function toDatetimeLocal(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function defaultTaskDueAt() {
  const date = new Date();
  date.setHours(date.getHours() + 2, 0, 0, 0);
  return toDatetimeLocal(date);
}

export function datetimeLocalToIso(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function formatTaskDue(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function formatTaskTime(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function isTaskOverdue(task: CrmTask) {
  return task.status === 'OPEN' && new Date(task.dueAt).getTime() < Date.now();
}

export function invalidateTaskCaches(queryClient: QueryClient, task?: CrmTask) {
  queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
  queryClient.invalidateQueries({ queryKey: ['tasks-calendar'] });

  if (task?.cardId) {
    queryClient.invalidateQueries({ queryKey: ['card-tasks', task.cardId] });
  }

  if (task?.card?.pipelineId) {
    queryClient.invalidateQueries({
      queryKey: ['pipeline-board', task.card.pipelineId],
    });
  } else {
    queryClient.invalidateQueries({ queryKey: ['pipeline-board'] });
  }
}
