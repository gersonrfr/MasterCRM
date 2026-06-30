'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useOrgId } from '@/hooks/use-org-query-key';
import { tasksService, type CrmTask } from '../services/tasks.service';
import { formatTaskDue } from '../utils/task-utils';
import {
  readTaskReminderPreferences,
  TASK_REMINDER_EVENT,
} from '../utils/task-reminder-preferences';

const PERMISSION_PROMPT_KEY = 'mastercrm:task-notification-permission-prompted';
const REMINDER_LOOKBACK_DAYS = 14;

function reminderKey(task: CrmTask) {
  return `mastercrm:task-reminder:${task.id}:${task.dueAt}`;
}

function leadLabel(task: CrmTask) {
  return (
    task.card?.title ??
    task.contact?.name ??
    task.contact?.phone ??
    'Lead sem nome'
  );
}

export function TaskReminderNotifier() {
  const orgId = useOrgId();
  const [preferences, setPreferences] = useState(readTaskReminderPreferences);
  const reminderWindowMs = preferences.minutesBefore * 60 * 1000;

  useEffect(() => {
    const refresh = () => setPreferences(readTaskReminderPreferences());
    refresh();
    window.addEventListener(TASK_REMINDER_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(TASK_REMINDER_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const { data: tasks = [] } = useQuery({
    queryKey: ['task-reminders', orgId, preferences.enabled, preferences.minutesBefore],
    queryFn: () => {
      const now = Date.now();
      const lookback = now - REMINDER_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
      return tasksService.list({
        status: 'OPEN',
        from: new Date(lookback).toISOString(),
        to: new Date(now + reminderWindowMs).toISOString(),
        limit: 200,
      });
    },
    enabled: !!orgId && preferences.enabled,
    refetchInterval: 60_000,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const now = Date.now();
    const pending = tasks.filter((task) => {
      const dueAt = new Date(task.dueAt).getTime();
      if (Number.isNaN(dueAt)) return false;
      if (dueAt > now + reminderWindowMs) return false;
      return !window.sessionStorage.getItem(reminderKey(task));
    });

    if (pending.length === 0) return;

    for (const task of pending) {
      window.sessionStorage.setItem(reminderKey(task), '1');
    }

    const overdueCount = pending.filter(
      (task) => new Date(task.dueAt).getTime() < now,
    ).length;
    const title =
      pending.length === 1
        ? overdueCount
          ? 'Tarefa atrasada'
          : 'Tarefa chegando'
        : `${pending.length} tarefas exigem atenção`;
    const description = pending
      .slice(0, 3)
      .map(
        (task) =>
          `${task.title} - ${leadLabel(task)} - ${formatTaskDue(task.dueAt)}`,
      )
      .join('\n');
    const body =
      pending.length > 3
        ? `${description}\n+${pending.length - 3} outras`
        : description;

    toast.warning(title, {
      description: body,
      duration: 10_000,
    });

    if (!('Notification' in window)) return;

    if (Notification.permission === 'granted') {
      new Notification(title, { body });
      return;
    }

    if (
      Notification.permission === 'default' &&
      !window.sessionStorage.getItem(PERMISSION_PROMPT_KEY)
    ) {
      window.sessionStorage.setItem(PERMISSION_PROMPT_KEY, '1');
      toast.message('Ativar notificações de tarefas?', {
        description: 'O navegador pode avisar mesmo quando voce estiver em outra aba.',
        action: {
          label: 'Ativar',
          onClick: () => {
            Notification.requestPermission().catch(() => {});
          },
        },
      });
    }
  }, [reminderWindowMs, tasks]);

  return null;
}
