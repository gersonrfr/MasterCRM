'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Trash2, Package } from 'lucide-react';
import { toast } from 'sonner';
import {
  productsService,
  type Product,
} from '@/features/catalog/services/products.service';
import { ProductDialog } from '@/features/catalog/components/product-dialog';
import { useOrgId } from '@/hooks/use-org-query-key';

export default function SettingsCatalogPage() {
  const queryClient = useQueryClient();
  const orgId = useOrgId();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);

  const { data: products, isLoading } = useQuery({
    queryKey: ['products', orgId],
    queryFn: () => productsService.list(true),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['products'] });

  const openNew = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const openEdit = (p: Product) => {
    setEditing(p);
    setDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Remover este item do catálogo?')) return;
    try {
      await productsService.remove(id);
      toast.success('Removido');
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover');
    }
  };

  const fmtPrice = (p: Product) => {
    if (p.price) return p.price;
    if (p.priceAmount != null)
      return new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: p.currency || 'BRL',
      }).format(Number(p.priceAmount));
    return '—';
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            Catálogo
          </h2>
          <p className="mt-0.5 text-sm text-zinc-500">
            Produtos e serviços que a IA recomenda e que entram nos negócios do
            pipeline
          </p>
        </div>
        <button
          onClick={openNew}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" /> Novo item
        </button>
      </div>

      <div className="mt-6 space-y-2">
        {isLoading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-16 animate-pulse rounded-lg border bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900"
            />
          ))
        ) : !products?.length ? (
          <div className="flex flex-col items-center py-12 text-center">
            <Package className="h-10 w-10 text-zinc-200 dark:text-zinc-700" />
            <p className="mt-3 text-sm text-zinc-500">Nenhum item no catálogo</p>
            <button
              onClick={openNew}
              className="mt-3 text-sm font-medium text-primary hover:underline"
            >
              Criar o primeiro
            </button>
          </div>
        ) : (
          products.map((p) => (
            <div
              key={p.id}
              className={`flex items-center justify-between rounded-lg border px-4 py-3 dark:bg-zinc-900 ${
                p.isActive
                  ? 'border-zinc-200 bg-white dark:border-zinc-800'
                  : 'border-dashed border-zinc-300 bg-zinc-50 opacity-60 dark:border-zinc-700'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                    {p.name}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                      p.type === 'SERVICE'
                        ? 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
                        : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                    }`}
                  >
                    {p.type === 'SERVICE' ? 'Serviço' : 'Produto'}
                  </span>
                  {!p.isActive && (
                    <span className="text-[10px] text-zinc-400">inativo</span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-zinc-500">
                  {p.shortLine}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="whitespace-nowrap text-sm font-medium text-zinc-600 dark:text-zinc-400">
                  {fmtPrice(p)}
                </span>
                <button
                  onClick={() => openEdit(p)}
                  className="rounded p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => handleDelete(p.id)}
                  className="rounded p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <ProductDialog
        open={dialogOpen}
        product={editing}
        onClose={() => setDialogOpen(false)}
        onSaved={refresh}
      />
    </div>
  );
}
