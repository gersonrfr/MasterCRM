import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MasterCrmClient, formatNumber } from '../api-client.js';

const AudienceSchema = z
  .object({
    contactIds: z.array(z.string()).optional(),
    tagIds: z.array(z.string()).optional(),
    pipelineId: z.string().optional(),
    stageId: z.string().optional(),
    limit: z.number().int().min(1).optional(),
  })
  .optional();

function ok(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text' as const, text: `Erro: ${message}` }], isError: true };
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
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

function statsLine(campaign: any) {
  const stats = campaign.stats ?? campaign.recipientStats ?? campaign.counts;
  if (!stats) return undefined;
  const sent = stats.sent ?? stats.SENT ?? stats.delivered ?? 0;
  const failed = stats.failed ?? stats.FAILED ?? 0;
  const pending = stats.pending ?? stats.PENDING ?? 0;
  return `  envios: enviados ${formatNumber(sent)} | pendentes ${formatNumber(pending)} | falhas ${formatNumber(failed)}`;
}

function deliveryLine(campaign: any) {
  const timing = campaign.audience?.deliveryTiming;
  if (!timing?.minDelayMs || !timing?.maxDelayMs) {
    return '  fila: intervalo aleatorio 30-90s entre destinatarios';
  }
  return `  fila: intervalo aleatorio ${Math.round(timing.minDelayMs / 1000)}-${Math.round(
    timing.maxDelayMs / 1000,
  )}s entre destinatarios`;
}

function formatCampaign(campaign: any) {
  return [
    `- ${campaign.name ?? campaign.id}`,
    `  id: ${campaign.id}`,
    `  status: ${campaign.status ?? '—'}`,
    `  canal: ${campaign.channel?.name ?? campaign.channelId ?? '—'}`,
    `  template: ${campaign.template?.name ?? campaign.templateId ?? '—'}`,
    deliveryLine(campaign),
    `  criado em: ${formatDate(campaign.createdAt)}`,
    `  iniciado em: ${formatDate(campaign.startedAt)}`,
    statsLine(campaign),
  ]
    .filter(Boolean)
    .join('\n');
}

function formatCampaignList(campaigns: any[]) {
  if (!campaigns.length) return 'Nenhum broadcast encontrado.';
  return campaigns.map(formatCampaign).join('\n\n');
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

export function registerBroadcastTools(server: McpServer, api: MasterCrmClient) {
  server.tool(
    'mastercrm_broadcasts_list',
    'Lista campanhas de broadcast Meta/WhatsApp da organizacao.',
    {},
    async () => {
      try {
        const data = (await api.get('/api/v1/public/broadcasts')) as any[];
        return ok(formatCampaignList(data));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_broadcasts_get',
    'Detalha uma campanha de broadcast e amostra de destinatarios.',
    { id: z.string() },
    async ({ id }) => {
      try {
        const data = (await api.get(`/api/v1/public/broadcasts/${id}`)) as any;
        const text = [
          formatCampaign(data.campaign ?? data),
          '',
          'Payload:',
          JSON.stringify(data, null, 2),
        ];
        return ok(text.join('\n'));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_broadcasts_preview',
    'Calcula a audiencia que receberia um broadcast antes da criacao.',
    {
      channelId: z.string(),
      audience: AudienceSchema,
    },
    async (args) => {
      try {
        const data = (await api.post('/api/v1/public/broadcasts/preview', args)) as any;
        return ok(JSON.stringify(data, null, 2));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_broadcasts_create',
    'Cria uma campanha de broadcast usando template Meta aprovado.',
    {
      name: z.string().min(1),
      description: z.string().optional(),
      channelId: z.string(),
      templateId: z.string(),
      template: z
        .record(z.string(), z.any())
        .describe('Payload Meta do template: { name, language, components? }'),
      previewText: z.string().optional(),
      startNow: z.boolean().optional(),
      sendDelayMinSeconds: z
        .number()
        .int()
        .min(5)
        .max(600)
        .optional()
        .describe('Intervalo minimo em segundos entre destinatarios. Padrao: 30.'),
      sendDelayMaxSeconds: z
        .number()
        .int()
        .min(5)
        .max(900)
        .optional()
        .describe('Intervalo maximo em segundos entre destinatarios. Padrao: 90.'),
      confirmSend: z.boolean().optional().describe('Obrigatorio para startNow=true'),
      confirmLargeAudience: z.boolean().optional(),
      maxAudienceWithoutConfirmation: z.number().int().min(1).optional(),
      audience: AudienceSchema,
    },
    async (args) => {
      try {
        const preview = (await api.post('/api/v1/public/broadcasts/preview', {
          channelId: args.channelId,
          audience: args.audience,
        })) as any;
        const count = audienceCount(preview);
        const max = args.maxAudienceWithoutConfirmation ?? 200;

        if (args.startNow && !args.confirmSend) {
          return {
            content: [
              {
                type: 'text' as const,
                text: 'Broadcast nao iniciado. Para enviar imediatamente, reexecute com confirmSend=true.',
              },
            ],
            isError: true,
          };
        }

        if (count > max && !args.confirmLargeAudience) {
          return ok(
            [
              `Broadcast nao criado: audiencia estimada de ${formatNumber(count)} excede o limite de seguranca (${formatNumber(max)}).`,
              'Reexecute com confirmLargeAudience=true para confirmar.',
              '',
              `Preview:\n${JSON.stringify(preview, null, 2)}`,
            ].join('\n'),
          );
        }

        const { confirmSend, confirmLargeAudience, maxAudienceWithoutConfirmation, ...payload } = args;
        const campaign = (await api.post('/api/v1/public/broadcasts', payload)) as any;
        return ok(`Broadcast criado.\n\n${formatCampaign(campaign)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_broadcasts_start',
    'Inicia uma campanha de broadcast em rascunho.',
    { id: z.string() },
    async ({ id }) => {
      try {
        const campaign = (await api.post(`/api/v1/public/broadcasts/${id}/start`)) as any;
        return ok(`Broadcast iniciado.\n\n${formatCampaign(campaign)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_broadcasts_retry_failed',
    'Reenfileira destinatarios com falha em um broadcast.',
    { id: z.string() },
    async ({ id }) => {
      try {
        const campaign = (await api.post(`/api/v1/public/broadcasts/${id}/retry-failed`)) as any;
        return ok(`Falhas reenfileiradas.\n\n${formatCampaign(campaign)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.tool(
    'mastercrm_broadcasts_cancel',
    'Cancela entregas pendentes de um broadcast.',
    { id: z.string() },
    async ({ id }) => {
      try {
        const campaign = (await api.post(`/api/v1/public/broadcasts/${id}/cancel`)) as any;
        return ok(`Broadcast cancelado.\n\n${formatCampaign(campaign)}`);
      } catch (error) {
        return fail(error);
      }
    },
  );
}
