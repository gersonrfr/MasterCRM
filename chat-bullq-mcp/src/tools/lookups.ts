import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MasterCrmClient } from '../api-client.js';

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

function formatMembers(members: any[]) {
  if (!members.length) return 'Nenhum membro encontrado.';
  return members
    .map((member) =>
      [
        `- ${member.user?.name ?? member.userId}`,
        `  userId: ${member.userId}`,
        `  email: ${member.user?.email ?? '—'}`,
        `  role: ${member.role}`,
      ].join('\n'),
    )
    .join('\n\n');
}

function formatCards(cards: any[]) {
  if (!cards.length) return 'Nenhum lead/card encontrado.';
  return cards
    .map((card) =>
      [
        `- ${card.title}`,
        `  cardId: ${card.id}`,
        `  status: ${card.status}`,
        `  pipeline: ${card.pipeline?.name ?? '—'} (${card.pipelineId})`,
        `  stage: ${card.stage?.name ?? '—'} (${card.stageId})`,
        `  contato: ${card.contact?.name ?? card.contact?.phone ?? card.contact?.email ?? '—'}`,
        card.assignedTo ? `  responsavel: ${card.assignedTo.name} (${card.assignedTo.id})` : undefined,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

function formatPipelines(pipelines: any[]) {
  if (!pipelines.length) return 'Nenhum pipeline encontrado.';
  return pipelines
    .map((pipeline) => {
      const stages = (pipeline.stages ?? [])
        .map((stage: any) => `    - ${stage.name} (${stage.id}) [${stage.type}]`)
        .join('\n');
      return [
        `- ${pipeline.name}`,
        `  pipelineId: ${pipeline.id}`,
        `  default: ${pipeline.isDefault ? 'sim' : 'nao'} | archived: ${pipeline.archived ? 'sim' : 'nao'}`,
        '  stages:',
        stages || '    - nenhuma stage',
      ].join('\n');
    })
    .join('\n\n');
}

function formatChannels(channels: any[]) {
  if (!channels.length) return 'Nenhum canal encontrado.';
  return channels
    .map((channel) =>
      [
        `- ${channel.name}`,
        `  channelId: ${channel.id}`,
        `  type: ${channel.type}`,
        `  ativo: ${channel.isActive ? 'sim' : 'nao'} | visibilidade: ${channel.visibility}`,
      ].join('\n'),
    )
    .join('\n\n');
}

function templatePayload(template: any) {
  return {
    name: template.name,
    language: { code: template.language },
  };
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

function formatTemplates(templates: any[]) {
  if (!templates.length) return 'Nenhum template encontrado.';
  return templates
    .map((template) =>
      [
        `- ${template.name}`,
        `  templateId: ${template.id}`,
        `  canal: ${template.channel?.name ?? '—'} (${template.channel?.id ?? template.channelId ?? '—'})`,
        `  idioma: ${template.language}`,
        `  categoria/status: ${template.category}/${template.status}`,
        `  variaveis: ${templateVariables(template).join(', ') || 'nenhuma'}`,
        `  payload base: ${JSON.stringify(templatePayload(template))}`,
      ].join('\n'),
    )
    .join('\n\n');
}

function formatTags(tags: any[]) {
  if (!tags.length) return 'Nenhuma tag encontrada.';
  return tags
    .map((tag) => `- ${tag.name} | tagId: ${tag.id} | cor: ${tag.color}`)
    .join('\n');
}

export function registerLookupTools(server: McpServer, api: MasterCrmClient) {
  server.tool(
    'mastercrm_lookup_members',
    'Busca membros ativos da organizacao para obter assignedToId/userId.',
    {
      userId: z.string().optional(),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/lookups/members', cleanParams(args))) as any[];
        return ok(formatMembers(data));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_lookup_cards',
    'Busca leads/cards do pipeline para obter cardId para tarefas.',
    {
      cardId: z.string().optional(),
      search: z.string().optional(),
      pipelineId: z.string().optional(),
      stageId: z.string().optional(),
      status: z.enum(['OPEN', 'WON', 'LOST']).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/lookups/cards', cleanParams(args))) as any[];
        return ok(formatCards(data));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_lookup_pipelines',
    'Lista pipelines e stages para obter pipelineId/stageId usados em filtros de broadcast.',
    {
      includeArchived: z.boolean().optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/lookups/pipelines', cleanParams(args))) as any[];
        return ok(formatPipelines(data));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_lookup_channels',
    'Lista canais acessiveis para obter channelId, especialmente WHATSAPP_OFFICIAL para broadcasts.',
    {
      channelId: z.string().optional(),
      search: z.string().optional(),
      type: z.enum(['WHATSAPP_OFFICIAL', 'WHATSAPP_ZAPPFY', 'WHATSAPP_EVOLUTION', 'INSTAGRAM']).optional(),
      activeOnly: z.boolean().optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/lookups/channels', cleanParams(args))) as any[];
        return ok(formatChannels(data));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_lookup_whatsapp_templates',
    'Lista templates WhatsApp Official cacheados para obter templateId, variaveis e payload base.',
    {
      templateId: z.string().optional(),
      channelId: z.string().optional(),
      status: z
        .enum([
          'PENDING',
          'APPROVED',
          'REJECTED',
          'PAUSED',
          'DISABLED',
          'IN_APPEAL',
          'PENDING_DELETION',
          'DELETED',
          'UNKNOWN',
        ])
        .optional(),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/lookups/whatsapp-templates', cleanParams(args))) as any[];
        return ok(formatTemplates(data));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_lookup_tags',
    'Busca tags para obter tagId usado em audiencia de broadcast.',
    {
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const data = (await api.get('/api/v1/public/lookups/tags', cleanParams(args))) as any[];
        return ok(formatTags(data));
      } catch (error) {
        return fail(error);
      }
    },
  );
}
