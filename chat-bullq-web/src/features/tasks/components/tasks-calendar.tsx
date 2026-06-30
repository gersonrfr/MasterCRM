'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ListChecks,
} from 'lucide-react';
import { membersService } from '@/features/settings/services/members.service';
import { pipelinesService } from '@/features/pipelines/services/pipelines.service';
import { useOrgId } from '@/hooks/use-org-query-key';
import {
  tasksService,
  type CrmTask,
  type CrmTaskPriority,
  type CrmTaskStatus,
} from '../services/tasks.service';
import { TaskActionButtons } from './task-action-buttons';
import { TaskDialog } from './task-dialog';
import { TaskReminderSettings } from './task-reminder-settings';
import {
  formatTaskTime,
  invalidateTaskCaches,
  isTaskOverdue,
  taskPriorityLabel,
} from '../utils/task-utils';

type CalendarMode = 'week' | 'month';

const weekdayLabels = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sab', 'Dom'];

const taskCountLabels: Record<CrmTaskStatus, [string, string]> = {
  OPEN: ['aberta', 'abertas'],
  DONE: ['concluida', 'concluidas'],
  CANCELED: ['cancelada', 'canceladas'],
};

function taskCountText(count: number, status: CrmTaskStatus | 'ALL') {
  if (status === 'ALL') return `${count} ${count === 1 ? 'tarefa' : 'tarefas'}`;
  const [singular, plural] = taskCountLabels[status];
  return `${count} ${count === 1 ? singular : plural}`;
}

function startOfDay(date: Date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function endOfDay(date: Date) {
  const copy = new Date(date);
  copy.setHours(23, 59, 59, 999);
  return copy;
}

function addDays(date: Date, days: number) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function addMonths(date: Date, months: number) {
  const copy = new Date(date);
  copy.setMonth(copy.getMonth() + months, 1);
  return copy;
}

function startOfWeek(date: Date) {
  const copy = startOfDay(date);
  const mondayIndex = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - mondayIndex);
  return copy;
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function dateKey(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}`;
}

function isSameDay(left: Date, right: Date) {
  return dateKey(left) === dateKey(right);
}

function monthGrid(cursor: Date) {
  const first = startOfWeek(startOfMonth(cursor));
  return Array.from({ length: 42 }, (_, index) => addDays(first, index));
}

function rangeFor(mode: CalendarMode, cursor: Date) {
  if (mode === 'week') {
    const start = startOfWeek(cursor);
    const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
    return {
      days,
      from: start,
      to: endOfDay(days[days.length - 1]),
    };
  }

  const days = monthGrid(cursor);
  return {
    days,
    from: days[0],
    to: endOfDay(days[days.length - 1]),
  };
}

function rangeLabel(mode: CalendarMode, from: Date, to: Date, cursor: Date) {
  if (mode === 'month') {
    return new Intl.DateTimeFormat('pt-BR', {
      month: 'long',
      year: 'numeric',
    }).format(cursor);
  }

  const dayMonth = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
  });
  return `${dayMonth.format(from)} - ${dayMonth.format(to)}`;
}

function leadLabel(task: CrmTask) {
  return (
    task.card?.title ??
    task.contact?.name ??
    task.contact?.phone ??
    'Lead sem nome'
  );
}

function TaskCalendarCard({
  task,
  onEdit,
  onChanged,
}: {
  task: CrmTask;
  onEdit: () => void;
  onChanged: (task: CrmTask) => void;
}) {
  const overdue = isTaskOverdue(task);

  return (
    <div
      className={`rounded-md border bg-white px-3 py-2 shadow-sm dark:bg-zinc-900 ${
        overdue
          ? 'border-red-200 dark:border-red-900/60'
          : 'border-zinc-200 dark:border-zinc-800'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {task.title}
          </p>
          <p className="mt-0.5 truncate text-xs text-zinc-500">
            {leadLabel(task)}
          </p>
        </div>
        <TaskActionButtons
          task={task}
          onEdit={onEdit}
          onChanged={onChanged}
          compact
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
        <span className={overdue ? 'font-medium text-red-600' : undefined}>
          {formatTaskTime(task.dueAt)}
        </span>
        {task.assignedTo && <span>{task.assignedTo.name}</span>}
        {task.priority !== 'MEDIUM' && (
          <span>{taskPriorityLabel[task.priority]}</span>
        )}
        {task.card?.pipelineId && (
          <Link
            href={`/pipelines/${task.card.pipelineId}`}
            className="font-medium text-primary hover:underline"
          >
            Pipeline
          </Link>
        )}
      </div>
    </div>
  );
}

function EmptyDay() {
  return (
    <div className="rounded-md border border-dashed border-zinc-200 bg-zinc-50 px-3 py-6 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950/40">
      Sem tarefas
    </div>
  );
}

export function TasksCalendar() {
  const orgId = useOrgId();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<CalendarMode>('week');
  const [cursor, setCursor] = useState(() => new Date());
  const [editingTask, setEditingTask] = useState<CrmTask | null>(null);
  const [mineOnly, setMineOnly] = useState(false);
  const [assignedToId, setAssignedToId] = useState('');
  const [pipelineId, setPipelineId] = useState('');
  const [stageId, setStageId] = useState('');
  const [priority, setPriority] = useState<CrmTaskPriority | 'ALL'>('ALL');
  const [status, setStatus] = useState<CrmTaskStatus | 'ALL'>('OPEN');

  const range = useMemo(() => rangeFor(mode, cursor), [cursor, mode]);
  const rangeFrom = range.from.toISOString();
  const rangeTo = range.to.toISOString();

  const { data: members = [] } = useQuery({
    queryKey: ['members', orgId],
    queryFn: () => membersService.list(),
    enabled: !!orgId,
  });

  const { data: pipelines = [] } = useQuery({
    queryKey: ['pipelines', orgId],
    queryFn: () => pipelinesService.list(),
    enabled: !!orgId,
  });

  const stageOptions = useMemo(
    () =>
      pipelines
        .filter((pipeline) => !pipeline.archived)
        .filter((pipeline) => !pipelineId || pipeline.id === pipelineId)
        .flatMap((pipeline) =>
          (pipeline.stages ?? []).map((stage) => ({
            ...stage,
            pipelineName: pipeline.name,
          })),
        ),
    [pipelineId, pipelines],
  );

  const { data: tasks = [], isLoading } = useQuery({
    queryKey: [
      'tasks-calendar',
      orgId,
      mode,
      rangeFrom,
      rangeTo,
      mineOnly,
      assignedToId,
      pipelineId,
      stageId,
      priority,
      status,
    ],
    queryFn: () =>
      tasksService.list({
        status,
        mine: mineOnly ? true : undefined,
        assignedToId: mineOnly || !assignedToId ? undefined : assignedToId,
        pipelineId: pipelineId || undefined,
        stageId: stageId || undefined,
        priority: priority === 'ALL' ? undefined : priority,
        from: rangeFrom,
        to: rangeTo,
        limit: 200,
      }),
    enabled: !!orgId,
  });

  const tasksByDay = useMemo(() => {
    const grouped = new Map<string, CrmTask[]>();
    for (const task of tasks) {
      const key = dateKey(new Date(task.dueAt));
      const current = grouped.get(key) ?? [];
      current.push(task);
      grouped.set(key, current);
    }
    return grouped;
  }, [tasks]);

  const refreshTask = (task: CrmTask) => {
    invalidateTaskCaches(queryClient, task);
  };

  const countLabel = taskCountText(tasks.length, status);

  const move = (direction: -1 | 1) => {
    setCursor((current) =>
      mode === 'week'
        ? addDays(current, direction * 7)
        : addMonths(current, direction),
    );
  };

  const today = new Date();

  return (
    <div className="h-full overflow-y-auto bg-white px-6 py-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col gap-4 border-b border-zinc-200 pb-5 dark:border-zinc-800 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-zinc-900 dark:text-zinc-100">
              <ListChecks className="h-6 w-6 text-primary" />
              Tarefas
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-800 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setMode('week')}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                  mode === 'week'
                    ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                Semana
              </button>
              <button
                type="button"
                onClick={() => setMode('month')}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                  mode === 'month'
                    ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                Mes
              </button>
            </div>

            <TaskReminderSettings />

            <button
              type="button"
              onClick={() => move(-1)}
              className="rounded-md border border-zinc-200 p-2 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
              title="Periodo anterior"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setCursor(new Date())}
              className="rounded-md border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => move(1)}
              className="rounded-md border border-zinc-200 p-2 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
              title="Proximo periodo"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-900/40 md:grid-cols-2 xl:grid-cols-6">
          <label className="flex items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={mineOnly}
              onChange={(event) => {
                setMineOnly(event.target.checked);
                if (event.target.checked) setAssignedToId('');
              }}
              className="h-4 w-4 rounded border-zinc-300 text-primary"
            />
            Minhas tarefas
          </label>

          <select
            value={assignedToId}
            onChange={(event) => setAssignedToId(event.target.value)}
            disabled={mineOnly}
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-700 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <option value="">Todos os responsáveis</option>
            {members
              .filter((member) => member.user.isActive)
              .map((member) => (
                <option key={member.id} value={member.userId}>
                  {member.user.name}
                </option>
              ))}
          </select>

          <select
            value={pipelineId}
            onChange={(event) => {
              setPipelineId(event.target.value);
              setStageId('');
            }}
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <option value="">Todos os pipelines</option>
            {pipelines
              .filter((pipeline) => !pipeline.archived)
              .map((pipeline) => (
                <option key={pipeline.id} value={pipeline.id}>
                  {pipeline.name}
                </option>
              ))}
          </select>

          <select
            value={stageId}
            onChange={(event) => setStageId(event.target.value)}
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <option value="">Todas as etapas</option>
            {stageOptions.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {pipelineId ? stage.name : `${stage.pipelineName} / ${stage.name}`}
              </option>
            ))}
          </select>

          <select
            value={priority}
            onChange={(event) =>
              setPriority(event.target.value as CrmTaskPriority | 'ALL')
            }
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <option value="ALL">Todas as prioridades</option>
            <option value="HIGH">Alta</option>
            <option value="MEDIUM">Média</option>
            <option value="LOW">Baixa</option>
          </select>

          <select
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as CrmTaskStatus | 'ALL')
            }
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <option value="OPEN">Abertas</option>
            <option value="DONE">Concluídas</option>
            <option value="CANCELED">Canceladas</option>
            <option value="ALL">Todas</option>
          </select>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold capitalize text-zinc-900 dark:text-zinc-100">
            {rangeLabel(mode, range.from, range.to, cursor)}
          </h2>
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            <CalendarDays className="h-4 w-4" />
            {isLoading ? 'Carregando...' : countLabel}
          </div>
        </div>

        {mode === 'week' ? (
          <div className="mt-4 grid gap-3 lg:grid-cols-7">
            {range.days.map((day, index) => {
              const dayTasks = tasksByDay.get(dateKey(day)) ?? [];
              const activeDay = isSameDay(day, today);
              return (
                <section
                  key={dateKey(day)}
                  className={`min-h-72 rounded-lg border p-3 ${
                    activeDay
                      ? 'border-primary/40 bg-primary/5'
                      : 'border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/40'
                  }`}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold uppercase text-zinc-500">
                        {weekdayLabels[index]}
                      </p>
                      <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                        {day.getDate()}
                      </p>
                    </div>
                    <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-zinc-500 shadow-sm dark:bg-zinc-900">
                      {dayTasks.length}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {dayTasks.length === 0 ? (
                      <EmptyDay />
                    ) : (
                      dayTasks.map((task) => (
                        <TaskCalendarCard
                          key={task.id}
                          task={task}
                          onEdit={() => setEditingTask(task)}
                          onChanged={refreshTask}
                        />
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <div className="min-w-[820px] rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
              <div className="grid grid-cols-7 gap-2 pb-2">
                {weekdayLabels.map((label) => (
                  <div
                    key={label}
                    className="px-2 text-xs font-semibold uppercase text-zinc-500"
                  >
                    {label}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-2">
                {range.days.map((day) => {
                  const dayTasks = tasksByDay.get(dateKey(day)) ?? [];
                  const isOutsideMonth = day.getMonth() !== cursor.getMonth();
                  const activeDay = isSameDay(day, today);
                  const visibleTasks = dayTasks.slice(0, 3);
                  return (
                    <section
                      key={dateKey(day)}
                      className={`min-h-40 rounded-md border bg-white p-2 dark:bg-zinc-900 ${
                        activeDay
                          ? 'border-primary/50'
                          : 'border-zinc-200 dark:border-zinc-800'
                      } ${isOutsideMonth ? 'opacity-50' : ''}`}
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {day.getDate()}
                        </span>
                        {dayTasks.length > 0 && (
                          <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 text-[11px] font-semibold text-zinc-500 dark:bg-zinc-800">
                            {dayTasks.length}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        {visibleTasks.map((task) => (
                          <button
                            key={task.id}
                            type="button"
                            onClick={() => setEditingTask(task)}
                            className={`block w-full rounded border px-2 py-1.5 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800 ${
                              isTaskOverdue(task)
                                ? 'border-red-200 text-red-700 dark:border-red-900/60 dark:text-red-300'
                                : 'border-zinc-200 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300'
                            }`}
                          >
                            <span className="flex items-center gap-1">
                              <Clock3 className="h-3 w-3 shrink-0" />
                              <span className="shrink-0">
                                {formatTaskTime(task.dueAt)}
                              </span>
                              <span className="truncate">{task.title}</span>
                            </span>
                          </button>
                        ))}
                        {dayTasks.length > visibleTasks.length && (
                          <p className="px-2 text-[11px] font-medium text-zinc-500">
                            +{dayTasks.length - visibleTasks.length}
                          </p>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <TaskDialog
        open={!!editingTask}
        task={editingTask}
        onClose={() => setEditingTask(null)}
        onSaved={(updatedTask) => invalidateTaskCaches(queryClient, updatedTask)}
      />
    </div>
  );
}
