import { Injectable } from '@nestjs/common';
import { ProductsService } from '../../products/products.service';

interface CatalogEntry {
  slug: string;
  name: string;
  category: string | null;
  shortLine: string;
}

/**
 * Compact sales catalog injected into every agent's system prompt.
 * Source of truth: the local Products module (org-scoped). Replaced the
 * previous external Trivapp fetch — the compact list and the full pitch
 * (via the `lookupOffering` tool) now come from the same place, and the
 * catalog is multi-tenant by `organizationId` out of the box.
 */
@Injectable()
export class CatalogSyncService {
  constructor(private readonly products: ProductsService) {}

  async getCompactCatalog(organizationId: string): Promise<CatalogEntry[]> {
    const rows = await this.products.listForAiPrompt(organizationId);
    return rows.map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? null,
      shortLine: p.shortLine,
    }));
  }

  /** Kept for API compatibility; the local catalog is read live, no cache. */
  invalidate(_organizationId: string): void {
    // no-op
  }
}
