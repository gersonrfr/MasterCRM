'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Clock3 } from 'lucide-react';
import { useOrgId } from '@/hooks/use-org-query-key';
import { tasksService, type CrmTask } from '../services/tasks.service';
import { TaskActionButtons } from './task-action-buttons';
import { TaskDialog } from './task-dialog';
import { formatTaskDue, invalidateTaskCaches } from '../utils/task-utils';

function TaskRow({ task }: { task: CrmTask }) {
  const qc = useQueryClient();
  const [editingTask, setEditingTask] = useState<CrmTask | null>(null);

  return (
    <>
      <div className="rounded-lg border border-zinc-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {task.title}
            </p>
            <p className="mt-0.5 truncate text-xs text-zinc-500">
              {task.card?.title ??
                task.contact?.name ??
                task.contact?.phone ??
                'Lead'}
            </p>
          </div>
          <TaskActionButtons
            task={task}
            onEdit={() => setEditingTask(task)}
            onChanged={(changedTask) => invalidateTaskCaches(qc, changedTask)}
            compact
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
          <span className="inline-flex items-center gap-1">
            <Clock3 className="h-3 w-3" />
            {formatTaskDue(task.dueAt)}
          </span>
          {task.assignedTo && <span>{task.assignedTo.name}</span>}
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
      <TaskDialog
        open={!!editingTask}
        task={editingTask}
        onClose={() => setEditingTask(null)}
        onSaved={(updatedTask) => invalidateTaskCaches(qc, updatedTask)}
      />
    </>
  );
}

function TaskBucket({
  title,
  count,
  tasks,
  tone,
}: {
  title: string;
  count: number;
  tasks: CrmTask[];
  tone: 'red' | 'amber' | 'zinc';
}) {
  const toneClass = {
    red: 'text-red-600 bg-red-50 dark:bg-red-900/20 dark:text-red-300',
    amber: 'text-amber-700 bg-amber-50 dark:bg-amber-900/20 dark:text-amber-300',
    zinc: 'text-zinc-600 bg-zinc-100 dark:bg-zinc-800 dark:text-zinc-300',
  }[tone];

  return (
    <section className="min-w-0">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${toneClass}`}>
          {count}
        </span>
      </div>
      <div className="space-y-2">
        {tasks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-3 py-6 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/40">
            Nenhuma
          </div>
        ) : (
          tasks.map((task) => <TaskRow key={task.id} task={task} />)
        )}
      </div>
    </section>
  );
}

export function TaskDashboardPanel() {
  const orgId = useOrgId();
  const { data, isLoading } = useQuery({
    queryKey: ['tasks-dashboard', orgId],
    queryFn: () => tasksService.dashboard(),
  });

  return (
    <div className="mt-6 rounded-xl border border-zinc-200 bg-zinc-50 p-5 dark:border-zinc-800 dark:bg-zinc-950/40">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-900 dark:text-zinc-100">
            <CalendarClock className="h-4 w-4 text-primary" />
            Tarefas
          </h2>
        </div>
        {isLoading && (
          <span className="text-xs text-zinc-400">Carregando…</span>
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <TaskBucket
          title="Atrasadas"
          tone="red"
          count={data?.counts.overdue ?? 0}
          tasks={data?.overdue ?? []}
        />
        <TaskBucket
          title="Hoje"
          tone="amber"
          count={data?.counts.today ?? 0}
          tasks={data?.today ?? []}
        />
        <TaskBucket
          title="Próximas"
          tone="zinc"
          count={data?.counts.upcoming ?? 0}
          tasks={data?.upcoming ?? []}
        />
      </div>
    </div>
  );
}
