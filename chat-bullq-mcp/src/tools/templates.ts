import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MasterCrmClient, formatNumber } from '../api-client.js';

const Category = z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']);
const HeaderFormat = z.enum(['NONE', 'TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT']);
const Status = z.enum([
  'ALL',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'IN_APPEAL',
  'PENDING_DELETION',
  'DELETED',
  'UNKNOWN',
]);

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

function variablesFrom(value: unknown) {
  const variables = new Set<string>();
  const collect = (item: unknown) => {
    if (typeof item === 'string') {
      for (const match of item.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)) {
        variables.add(match[1]);
      }
      return;
    }
    if (Array.isArray(item)) item.forEach(collect);
    else if (item && typeof item === 'object') Object.values(item).forEach(collect);
  };
  collect(value);
  return [...variables].sort();
}

function formatTemplate(template: any) {
  return [
    `- ${template.name}`,
    `  id: ${template.id}`,
    `  canal: ${template.channel?.name ?? template.channelId ?? '—'}`,
    `  idioma/categoria/status: ${template.language}/${template.category}/${template.status}`,
    `  providerId: ${template.providerTemplateId ?? '—'}`,
    `  variaveis: ${variablesFrom(template.components).join(', ') || 'nenhuma'}`,
    template.rejectionReason ? `  rejeicao: ${template.rejectionReason}` : undefined,
  ]
    .filter(Boolean)
    .join('\n');
}

function formatTemplates(templates: any[]) {
  if (!templates.length) return 'Nenhum template encontrado.';
  return templates.map(formatTemplate).join('\n\n');
}

function buildComponents(args: any) {
  if (Array.isArray(args.components) && args.components.length > 0) {
    return args.components;
  }
  if (!args.body) {
    throw new Error('Informe body ou components.');
  }

  const components: any[] = [];
  const headerFormat = args.headerFormat ?? 'NONE';
  if (headerFormat === 'TEXT' && args.headerText) {
    const headerVariables = variablesFrom(args.headerText);
    if (headerVariables.length > 0 && !args.headerExamples?.length) {
      throw new Error('Header com variaveis exige headerExamples.');
    }
    components.push({
      type: 'HEADER',
      format: 'TEXT',
      text: args.headerText,
      ...(headerVariables.length > 0
        ? { example: { header_text: args.headerExamples } }
        : {}),
    });
  } else if (headerFormat !== 'NONE') {
    if (!args.headerHandle) {
      throw new Error('Headers de midia exigem headerHandle.');
    }
    components.push({
      type: 'HEADER',
      format: headerFormat,
      example: { header_handle: [args.headerHandle] },
    });
  }

  const bodyVariables = variablesFrom(args.body);
  if (bodyVariables.length > 0 && !args.bodyExamples?.length) {
    throw new Error('Body com variaveis exige bodyExamples.');
  }
  components.push({
    type: 'BODY',
    text: args.body,
    ...(bodyVariables.length > 0
      ? { example: { body_text: [args.bodyExamples] } }
      : {}),
  });
  if (args.footer) components.push({ type: 'FOOTER', text: args.footer });

  const buttons: any[] = [];
  if (args.urlButtonText && args.urlButton) {
    const urlVariables = variablesFrom(args.urlButton);
    if (urlVariables.length > 0 && !args.urlExample) {
      throw new Error('URL de botao com variavel exige urlExample.');
    }
    buttons.push({
      type: 'URL',
      text: args.urlButtonText,
      url: args.urlButton,
      ...(urlVariables.length > 0 ? { example: [args.urlExample] } : {}),
    });
  }
  if (args.phoneButtonText && args.phoneNumber) {
    buttons.push({
      type: 'PHONE_NUMBER',
      text: args.phoneButtonText,
      phone_number: args.phoneNumber,
    });
  }
  for (const reply of args.quickReplies ?? []) {
    if (reply) buttons.push({ type: 'QUICK_REPLY', text: reply });
  }
  if (buttons.length > 0) components.push({ type: 'BUTTONS', buttons });

  return components;
}

export function registerTemplateTools(server: McpServer, api: MasterCrmClient) {
  server.tool(
    'mastercrm_templates_list',
    'Lista templates Meta/WhatsApp cacheados, com status e variaveis. Por padrao retorna todos os status.',
    {
      channelId: z.string().optional(),
      templateId: z.string().optional(),
      status: Status.default('ALL'),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const templates = (await api.get(
          '/api/v1/public/lookups/whatsapp-templates',
          cleanParams({ ...args, status: args.status ?? 'ALL' }),
        )) as any[];
        return ok(formatTemplates(templates));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_templates_sync',
    'Sincroniza templates de um canal WhatsApp Official com a Meta.',
    { channelId: z.string() },
    async ({ channelId }) => {
      try {
        const result = (await api.post(
          `/api/v1/public/channels/${channelId}/whatsapp/templates/sync`,
        )) as any;
        return ok(
          `Templates sincronizados: ${formatNumber(result.count)}\nRemovidos do cache: ${formatNumber(result.removed ?? 0)}`,
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_templates_create',
    'Cria/submete um template Meta. Use components para payload Meta bruto ou os campos simples para montar o template.',
    {
      channelId: z.string(),
      name: z.string().regex(/^[a-z0-9_]+$/),
      category: Category,
      language: z.string().default('pt_BR'),
      parameterFormat: z.enum(['POSITIONAL', 'NAMED']).optional(),
      components: z.array(z.record(z.string(), z.any())).optional(),
      body: z.string().optional(),
      bodyExamples: z.array(z.string()).optional(),
      footer: z.string().optional(),
      headerFormat: HeaderFormat.optional(),
      headerText: z.string().optional(),
      headerExamples: z.array(z.string()).optional(),
      headerHandle: z.string().optional(),
      urlButtonText: z.string().optional(),
      urlButton: z.string().optional(),
      urlExample: z.string().optional(),
      phoneButtonText: z.string().optional(),
      phoneNumber: z.string().optional(),
      quickReplies: z.array(z.string()).optional(),
    },
    async (args) => {
      try {
        const components = buildComponents(args);
        const template = (await api.post(
          `/api/v1/public/channels/${args.channelId}/whatsapp/templates`,
          {
            name: args.name,
            category: args.category,
            language: args.language ?? 'pt_BR',
            parameterFormat: args.parameterFormat ?? 'POSITIONAL',
            components,
          },
        )) as any;
        return ok(`Template enviado para analise.\n\n${formatTemplate(template)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_templates_delete',
    'Remove template do cache e opcionalmente da Meta.',
    {
      channelId: z.string(),
      templateId: z.string(),
      deleteFromMeta: z.boolean().optional(),
      confirmDeleteFromMeta: z.boolean().optional(),
    },
    async ({ channelId, templateId, deleteFromMeta, confirmDeleteFromMeta }) => {
      try {
        if (deleteFromMeta && !confirmDeleteFromMeta) {
          return {
            content: [
              {
                type: 'text' as const,
                text: 'Template nao removido da Meta. Reexecute com confirmDeleteFromMeta=true.',
              },
            ],
            isError: true,
          };
        }
        const query = deleteFromMeta ? '?deleteFromMeta=true' : '';
        const result = (await api.delete(
          `/api/v1/public/channels/${channelId}/whatsapp/templates/${templateId}${query}`,
        )) as any;
        return ok(
          `Template removido.\ntemplateId: ${result.templateId}\nMeta: ${result.deletedFromMeta ? 'sim' : 'nao'}`,
        );
      } catch (error) {
        return fail(error);
      }
    },
  );
}
