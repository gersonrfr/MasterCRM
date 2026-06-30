import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ProductsService } from '../../../products/products.service';
import { AiTool, ToolContext, ToolResult } from '../tool.types';

/**
 * Returns the full pitch + price + checkout link for an item (product or
 * service) owned by the org. Sales agents see a compact list of all
 * offerings in their system prompt and call this skill with a slug when
 * actually recommending — keeps the prompt small while pulling
 * authoritative copy on demand instead of inventing.
 *
 * Source: the local Products catalog (org-scoped), read in-process via
 * ProductsService. Replaced the previous external Trivapp HTTP fetch.
 */
@Injectable()
export class GetProductPitchTool implements AiTool {
  private readonly logger = new Logger(GetProductPitchTool.name);

  // Nome neutro a propósito — a LLM tende a "ecoar" o nome da tool nas
  // mensagens ao cliente. `lookupOffering` (e a description sem
  // pitch/catálogo/pack) faz ela falar como gente.
  readonly name = 'lookupOffering';
  readonly description =
    'Busca os detalhes oficiais (preço, condições, link de pagamento, principais entregas) do que pode resolver pro cliente. SEMPRE use isto ANTES de citar valor, prazo ou link — nunca invente. Slug vem da lista de soluções no system prompt.';
  readonly parameters = {
    type: 'object',
    additionalProperties: false,
    required: ['slug'],
    properties: {
      slug: {
        type: 'string',
        description:
          'Identificador da solução (ex: "maestria"). Lista disponível na seção "Soluções que oferecemos" do system prompt.',
        minLength: 1,
        maxLength: 80,
      },
    },
  };

  constructor(private readonly products: ProductsService) {}

  async execute(
    input: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    const slug = String(input.slug ?? '').trim().toLowerCase();
    if (!slug) {
      return { output: { ok: false, error: 'slug obrigatório' } };
    }

    try {
      const p = await this.products.findBySlug(ctx.organizationId, slug);
      // Um item desativado não deve ser oferecido (a lista do prompt já o
      // omite, mas o slug pode persistir no contexto da conversa).
      if (!p.isActive) {
        return {
          output: {
            ok: false,
            error: `Solução "${slug}" não encontrada. Confira os slugs na seção "Soluções que oferecemos" do system prompt.`,
          },
        };
      }
      this.logger.log(
        `lookupOffering served ${slug} (org=${ctx.organizationId})`,
      );
      return {
        output: {
          ok: true,
          product: {
            slug: p.slug,
            name: p.name,
            type: p.type,
            category: p.category,
            shortLine: p.shortLine,
            pitch: p.pitch,
            price: p.price,
            priceAmount: p.priceAmount != null ? Number(p.priceAmount) : null,
            currency: p.currency,
            paymentLink: p.paymentLink,
            targetAudience: p.targetAudience,
            differentiators: p.differentiators,
          },
        },
      };
    } catch (err: any) {
      if (err instanceof NotFoundException) {
        return {
          output: {
            ok: false,
            error: `Solução "${slug}" não encontrada. Confira os slugs na seção "Soluções que oferecemos" do system prompt.`,
          },
        };
      }
      this.logger.warn(
        `lookupOffering failed for ${slug}: ${err?.message ?? err}`,
      );
      return {
        output: {
          ok: false,
          error: `Falha ao buscar detalhes da solução: ${err?.message ?? 'erro interno'}`,
        },
      };
    }
  }
}
