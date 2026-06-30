import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MasterCrmClient, formatNumber } from '../api-client.js';

const zz = z as any;
const TaskPriority = zz.enum(['LOW', 'MEDIUM', 'HIGH']);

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

function defaultLabel(item: any) {
  if (item.user?.name || item.user?.email) {
    return `${item.user?.name ?? item.userId} (${item.user?.email ?? item.userId})`;
  }
  if (item.contact?.name || item.contact?.phone || item.contact?.email) {
    return `${item.contact?.name ?? item.contact?.phone ?? item.contact?.email} (${item.id})`;
  }
  return `${item.name ?? item.title ?? item.id} (${item.id})`;
}

function pickSingle<T>(
  data: T[],
  label: string,
  describe: (item: T) => string = (item) => defaultLabel(item),
): T {
  if (!data.length) throw new Error(`${label} nao encontrado.`);
  if (data.length > 1) {
    const options = data.slice(0, 5).map((item) => `- ${describe(item)}`).join('\n');
    throw new Error(`${label} ambiguo. Refine a busca ou informe o ID.\n${options}`);
  }
  return data[0];
}

async function singleLookup<T>(
  api: MasterCrmClient,
  path: string,
  params: Record<string, unknown>,
  label: string,
  describe?: (item: T) => string,
): Promise<T> {
  const data = (await api.get(path, cleanParams({ ...params, limit: 5 }))) as T[];
  return pickSingle(data, label, describe);
}

function contactLabel(card: any) {
  return card.contact?.name ?? card.contact?.phone ?? card.contact?.email ?? card.title;
}

function audienceCount(preview: any) {
  return (
    preview.count ??
    preview.total ??
    preview.totalRecipients ??
    preview.recipients?.length ??
    preview.contacts?.length ??
    preview.sample?.length ??
    0
  );
}

function templateVariables(template: any) {
  const variables = new Set<string>();
  const collect = (value: unknown) => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)) {
        variables.add(match[1]);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (value && typeof value === 'object') {
      Object.values(value).forEach(collect);
    }
  };
  collect(Array.isArray(template.components) ? template.components : []);
  return [...variables].sort((a, b) => {
    const aNumber = Number(a);
    const bNumber = Number(b);
    if (Number.isFinite(aNumber) && Number.isFinite(bNumber)) {
      return aNumber - bNumber;
    }
    return a.localeCompare(b);
  });
}

function templatePayload(template: any, components?: any[]) {
  const payload: Record<string, unknown> = {
    name: template.name,
    language: { code: template.language },
  };
  if (components?.length) payload.components = components;
  return payload;
}

function templateComponentHint(template: any, hasComponents: boolean) {
  const variables = templateVariables(template);
  if (!variables.length) return [];
  return [
    `Variaveis detectadas no template: ${variables.join(', ')}.`,
    hasComponents
      ? 'Componentes de envio informados.'
      : 'Para criar o rascunho com variaveis, informe templateComponents no formato Meta.',
    '',
  ];
}

export function registerWorkflowTools(server: McpServer, api: MasterCrmClient) {
  server.tool(
    'mastercrm_workflow_create_task',
    'Cria uma tarefa buscando o lead/card e o responsavel por texto ou IDs.',
    {
      leadSearch: zz
        .string()
        .min(1)
        .optional()
        .describe('Nome, telefone, email ou titulo do card/lead'),
      cardId: zz.string().optional().describe('ID do card/lead, quando ja conhecido'),
      assigneeSearch: zz.string().min(1).optional().describe('Nome ou email do responsavel'),
      assignedToId: zz.string().optional().describe('ID do usuario responsavel, quando ja conhecido'),
      title: zz.string().min(1),
      dueAt: zz.string().describe('Data/hora em ISO 8601'),
      description: zz.string().optional(),
      priority: TaskPriority.optional(),
    } as any,
    async (args: any) => {
      try {
        if (!args.cardId && !args.leadSearch) {
          throw new Error('Informe cardId ou leadSearch.');
        }
        if (!args.assignedToId && !args.assigneeSearch) {
          throw new Error('Informe assignedToId ou assigneeSearch.');
        }

        const card = await singleLookup<any>(
          api,
          '/api/v1/public/lookups/cards',
          args.cardId
            ? { cardId: args.cardId, status: 'OPEN' }
            : { search: args.leadSearch, status: 'OPEN' },
          'Lead/card',
        );
        const member = await singleLookup<any>(
          api,
          '/api/v1/public/lookups/members',
          args.assignedToId
            ? { userId: args.assignedToId }
            : { search: args.assigneeSearch },
          'Responsavel',
        );
        const task = (await api.post('/api/v1/public/tasks', {
          cardId: card.id,
          assignedToId: member.userId,
          title: args.title,
          dueAt: args.dueAt,
          description: args.description,
          priority: args.priority ?? 'MEDIUM',
        })) as any;

        return ok(
          [
            'Tarefa criada.',
            '',
            `taskId: ${task.id}`,
            `lead: ${contactLabel(card)} (${card.id})`,
            `responsavel: ${member.user?.name ?? member.userId} (${member.userId})`,
            `titulo: ${task.title}`,
            `vencimento: ${task.dueAt}`,
          ].join('\n'),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_workflow_prepare_broadcast',
    'Resolve canal, template e audiencia por texto, faz preview e opcionalmente cria um rascunho de broadcast com guardrails.',
    {
      name: zz.string().min(1),
      channelSearch: zz.string().optional(),
      channelId: zz.string().optional(),
      templateSearch: zz.string().optional(),
      templateId: zz.string().optional(),
      templateComponents: zz.array(zz.record(zz.string(), zz.any())).optional(),
      previewText: zz.string().optional(),
      tagSearch: zz.string().optional(),
      pipelineSearch: zz.string().optional(),
      stageSearch: zz.string().optional(),
      limit: zz.number().int().min(1).optional(),
      createDraft: zz.boolean().optional(),
      confirmLargeAudience: zz.boolean().optional(),
      maxAudienceWithoutConfirmation: zz.number().int().min(1).optional(),
    } as any,
    async (args: any) => {
      try {
        const channel = args.channelId
          ? await singleLookup<any>(
              api,
              '/api/v1/public/lookups/channels',
              {
                channelId: args.channelId,
                type: 'WHATSAPP_OFFICIAL',
              },
              'Canal WhatsApp Official',
            )
          : await singleLookup<any>(
              api,
              '/api/v1/public/lookups/channels',
              {
                search: args.channelSearch,
                type: 'WHATSAPP_OFFICIAL',
              },
              'Canal WhatsApp Official',
            );

        const template = args.templateId
          ? await singleLookup<any>(
              api,
              '/api/v1/public/lookups/whatsapp-templates',
              {
                templateId: args.templateId,
                channelId: channel.id,
                status: 'APPROVED',
              },
              'Template aprovado',
            )
          : await singleLookup<any>(
              api,
              '/api/v1/public/lookups/whatsapp-templates',
              {
                channelId: channel.id,
                search: args.templateSearch,
                status: 'APPROVED',
              },
              'Template aprovado',
            );

        const audience: Record<string, unknown> = {};
        if (args.limit) audience.limit = args.limit;

        if (args.tagSearch) {
          const tag = await singleLookup<any>(
            api,
            '/api/v1/public/lookups/tags',
            { search: args.tagSearch },
            'Tag',
          );
          audience.tagIds = [tag.id];
        }

        if (args.pipelineSearch || args.stageSearch) {
          const pipelines = (await api.get(
            '/api/v1/public/lookups/pipelines',
            cleanParams({ includeArchived: false }),
          )) as any[];
          const pipelineSearch = String(args.pipelineSearch ?? '').toLowerCase();
          const stageSearch = String(args.stageSearch ?? '').toLowerCase();
          const pipelineCandidates = pipelines.filter((pipeline) => {
            const matchesPipeline =
              !pipelineSearch || String(pipeline.name).toLowerCase().includes(pipelineSearch);
            const matchesStage =
              !stageSearch ||
              (pipeline.stages ?? []).some((stage: any) =>
                String(stage.name).toLowerCase().includes(stageSearch),
              );
            return matchesPipeline && matchesStage;
          });
          const pipeline = pickSingle(
            pipelineCandidates,
            'Pipeline',
            (item: any) => `${item.name} (${item.id})`,
          );
          audience.pipelineId = pipeline.id;

          if (args.stageSearch) {
            const stageCandidates = (pipeline.stages ?? []).filter((item: any) =>
              String(item.name).toLowerCase().includes(stageSearch),
            );
            const stage = pickSingle(
              stageCandidates,
              'Stage',
              (item: any) => `${item.name} (${item.id})`,
            );
            audience.stageId = stage.id;
          }
        }

        const preview = (await api.post('/api/v1/public/broadcasts/preview', {
          channelId: channel.id,
          audience,
        })) as any;
        const count = audienceCount(preview);
        const max = args.maxAudienceWithoutConfirmation ?? 200;
        const templateComponents = Array.isArray(args.templateComponents)
          ? args.templateComponents
          : undefined;
        const hints = templateComponentHint(template, !!templateComponents?.length);

        const payload = {
          name: args.name,
          channelId: channel.id,
          templateId: template.id,
          template: templatePayload(template, templateComponents),
          ...(args.previewText ? { previewText: args.previewText } : {}),
          audience,
          startNow: false,
        };

        if (args.createDraft && hints.length > 0 && !templateComponents?.length) {
          return ok(
            [
              'Rascunho nao criado: o template aprovado possui variaveis.',
              ...hints,
              `Payload base:\n${JSON.stringify(payload, null, 2)}`,
            ].join('\n'),
          );
        }

        if (count > max && !args.confirmLargeAudience) {
          return ok(
            [
              `Audiencia estimada: ${formatNumber(count)}.`,
              `Acima do limite de seguranca (${formatNumber(max)}).`,
              'Rascunho nao criado. Reexecute com confirmLargeAudience=true para criar.',
              '',
              ...hints,
              `Payload sugerido:\n${JSON.stringify(payload, null, 2)}`,
            ].join('\n'),
          );
        }

        if (!args.createDraft) {
          return ok(
            [
              `Audiencia estimada: ${formatNumber(count)}.`,
              `Canal: ${channel.name ?? channel.id} (${channel.id})`,
              `Template: ${template.name ?? template.id} (${template.id})`,
              '',
              ...hints,
              `Payload sugerido:\n${JSON.stringify(payload, null, 2)}`,
              '',
              `Preview:\n${JSON.stringify(preview, null, 2)}`,
            ].join('\n'),
          );
        }

        const campaign = (await api.post('/api/v1/public/broadcasts', payload)) as any;
        return ok(
          [
            'Rascunho de broadcast criado.',
            `campaignId: ${campaign.id}`,
            `audiencia estimada: ${formatNumber(count)}`,
            `status: ${campaign.status}`,
          ].join('\n'),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );
}
