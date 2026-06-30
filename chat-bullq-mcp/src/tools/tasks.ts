import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MasterCrmClient, formatNumber } from '../api-client.js';

const TaskStatus = z.enum(['OPEN', 'DONE', 'CANCELED', 'ALL']);
const TaskPriority = z.enum(['LOW', 'MEDIUM', 'HIGH']);

function ok(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text' as const, text: `Erro: ${message}` }], isError: true };
}

function cleanParams(args: Record<string, unknown>) {
  const params: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null || value === '') continue;
    params[key] = String(value);
  }
  return params;
}

function formatDate(value: string | null | undefined) {
  if (!value) return 'sem data';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function leadLabel(task: any) {
  return (
    task.card?.title ??
    task.contact?.name ??
    task.contact?.phone ??
    'Lead sem nome'
  );
}

function formatTask(task: any) {
  return [
    `- ${task.title}`,
    `  id: ${task.id}`,
    `  status: ${task.status} | prioridade: ${task.priority}`,
    `  vencimento: ${formatDate(task.dueAt)}`,
    `  responsavel: ${task.assignedTo?.name ?? task.assignedToId ?? 'sem responsavel'}`,
    `  lead: ${leadLabel(task)}`,
    task.card?.pipeline?.name ? `  pipeline: ${task.card.pipeline.name}` : undefined,
  ]
    .filter(Boolean)
    .join('\n');
}

function formatTaskList(tasks: any[]) {
  if (!tasks.length) return 'Nenhuma tarefa encontrada.';
  return tasks.map(formatTask).join('\n\n');
}

export function registerTaskTools(server: McpServer, api: MasterCrmClient) {
  server.tool(
    'mastercrm_tasks_list',
    'Lista tarefas do CRM com filtros por card, responsavel, status, bucket e periodo.',
    {
      cardId: z.string().optional(),
      assignedToId: z.string().optional(),
      mine: z.boolean().optional(),
      status: TaskStatus.optional().describe('OPEN, DONE, CANCELED ou ALL. Default da API: OPEN'),
      priority: TaskPriority.optional(),
      pipelineId: z.string().optional(),
      stageId: z.string().optional(),
      bucket: z.enum(['overdue', 'today', 'upcoming']).optional(),
      from: z.string().optional().describe('Inicio do periodo em ISO 8601 ou YYYY-MM-DD'),
      to: z.string().optional().describe('Fim do periodo em ISO 8601 ou YYYY-MM-DD'),
      limit: z.number().int().min(1).max(200).optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/tasks', cleanParams(args))) as any[];
        return ok(formatTaskList(data));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_tasks_dashboard',
    'Retorna buckets de tarefas atrasadas, de hoje e proximas.',
    {
      mine: z.boolean().optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/tasks/dashboard', cleanParams(args))) as any;
        const text = [
          '# Tarefas',
          '',
          `Atrasadas: ${formatNumber(data.counts?.overdue ?? data.overdue?.length ?? 0)}`,
          formatTaskList(data.overdue ?? []),
          '',
          `Hoje: ${formatNumber(data.counts?.today ?? data.today?.length ?? 0)}`,
          formatTaskList(data.today ?? []),
          '',
          `Proximas: ${formatNumber(data.counts?.upcoming ?? data.upcoming?.length ?? 0)}`,
          formatTaskList(data.upcoming ?? []),
        ];
        return ok(text.join('\n'));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_tasks_create',
    'Cria uma tarefa associada a um lead/card do pipeline.',
    {
      cardId: z.string().describe('ID do card/lead no pipeline'),
      title: z.string().min(1),
      dueAt: z.string().describe('Data/hora em ISO 8601'),
      assignedToId: z.string().describe('ID do usuario responsavel'),
      description: z.string().optional(),
      priority: TaskPriority.optional(),
    },
    async (args) => {
      try {
        const task = (await api.post('/api/v1/public/tasks', args)) as any;
        return ok(`Tarefa criada.\n\n${formatTask(task)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_tasks_update',
    'Atualiza titulo, descricao, vencimento, responsavel, prioridade ou status de uma tarefa.',
    {
      id: z.string(),
      title: z.string().optional(),
      description: z.string().nullable().optional(),
      dueAt: z.string().optional().describe('Data/hora em ISO 8601'),
      assignedToId: z.string().optional(),
      priority: TaskPriority.optional(),
      status: z.enum(['OPEN', 'DONE', 'CANCELED']).optional(),
    },
    async ({ id, ...payload }) => {
      try {
        const task = (await api.patch(`/api/v1/public/tasks/${id}`, payload)) as any;
        return ok(`Tarefa atualizada.\n\n${formatTask(task)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_tasks_complete',
    'Marca uma tarefa como concluida.',
    { id: z.string() },
    async ({ id }) => {
      try {
        const task = (await api.post(`/api/v1/public/tasks/${id}/complete`)) as any;
        return ok(`Tarefa concluida.\n\n${formatTask(task)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_tasks_cancel',
    'Cancela uma tarefa aberta.',
    { id: z.string() },
    async ({ id }) => {
      try {
        const task = (await api.post(`/api/v1/public/tasks/${id}/cancel`)) as any;
        return ok(`Tarefa cancelada.\n\n${formatTask(task)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_tasks_delete',
    'Remove uma tarefa do CRM.',
    { id: z.string() },
    async ({ id }) => {
      try {
        await api.delete(`/api/v1/public/tasks/${id}`);
        return ok(`Tarefa removida: ${id}`);
      } catch (error) {
        return fail(error);
      }
    },
  );
}
