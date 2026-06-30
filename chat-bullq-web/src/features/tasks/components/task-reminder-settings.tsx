'use client';

import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { toast } from 'sonner';
import {
  readTaskReminderPreferences,
  saveTaskReminderPreferences,
  type TaskReminderPreferences,
} from '../utils/task-reminder-preferences';

const reminderOptions = [5, 15, 30, 60];

export function TaskReminderSettings() {
  const [preferences, setPreferences] = useState<TaskReminderPreferences>(
    readTaskReminderPreferences,
  );

  useEffect(() => {
    setPreferences(readTaskReminderPreferences());
  }, []);

  const update = (next: TaskReminderPreferences) => {
    setPreferences(next);
    saveTaskReminderPreferences(next);
  };

  const requestBrowserNotifications = async () => {
    if (!('Notification' in window)) {
      toast.error('Notificações não são suportadas neste navegador');
      return;
    }

    const result = await Notification.requestPermission();
    if (result === 'granted') {
      toast.success('Notificações do navegador ativadas');
    } else {
      toast.error('Permissão de notificação não ativada');
    }
  };

  return (
    <div className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-800 dark:bg-zinc-900">
      <button
        type="button"
        onClick={() => update({ ...preferences, enabled: !preferences.enabled })}
        className={`rounded-md p-2 ${
          preferences.enabled
            ? 'bg-white text-primary shadow-sm dark:bg-zinc-800'
            : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
        }`}
        title={preferences.enabled ? 'Desativar lembretes' : 'Ativar lembretes'}
      >
        {preferences.enabled ? (
          <Bell className="h-4 w-4" />
        ) : (
          <BellOff className="h-4 w-4" />
        )}
      </button>
      <select
        value={preferences.minutesBefore}
        onChange={(event) =>
          update({
            ...preferences,
            minutesBefore: Number(event.target.value),
          })
        }
        disabled={!preferences.enabled}
        className="rounded-md border-0 bg-transparent px-2 py-1.5 text-sm font-medium text-zinc-700 disabled:opacity-50 dark:text-zinc-200"
        title="Antecedência do lembrete"
      >
        {reminderOptions.map((minutes) => (
          <option key={minutes} value={minutes}>
            {minutes}m
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={requestBrowserNotifications}
        className="rounded-md px-2 py-1.5 text-sm font-medium text-zinc-500 hover:bg-white hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      >
        Navegador
      </button>
    </div>
  );
}
