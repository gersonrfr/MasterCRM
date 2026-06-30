export interface TaskReminderPreferences {
  enabled: boolean;
  minutesBefore: number;
}

export const TASK_REMINDER_EVENT = 'mastercrm:task-reminder-preferences-changed';

const STORAGE_KEY = 'mastercrm:task-reminder-preferences';

export const defaultTaskReminderPreferences: TaskReminderPreferences = {
  enabled: true,
  minutesBefore: 15,
};

export function readTaskReminderPreferences(): TaskReminderPreferences {
  if (typeof window === 'undefined') return defaultTaskReminderPreferences;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultTaskReminderPreferences;
    const parsed = JSON.parse(raw) as Partial<TaskReminderPreferences>;
    return {
      enabled:
        typeof parsed.enabled === 'boolean'
          ? parsed.enabled
          : defaultTaskReminderPreferences.enabled,
      minutesBefore:
        typeof parsed.minutesBefore === 'number' && parsed.minutesBefore > 0
          ? parsed.minutesBefore
          : defaultTaskReminderPreferences.minutesBefore,
    };
  } catch {
    return defaultTaskReminderPreferences;
  }
}

export function saveTaskReminderPreferences(
  preferences: TaskReminderPreferences,
) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  window.dispatchEvent(new CustomEvent(TASK_REMINDER_EVENT));
}
