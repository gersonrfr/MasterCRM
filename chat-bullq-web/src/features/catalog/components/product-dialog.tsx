'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { X } from 'lucide-react';
import {
  productsService,
  type Product,
  type ProductType,
} from '../services/products.service';

const inputCls =
  'w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100';

function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {label}
      </label>
      {children}
    </div>
  );
}

const empty = {
  name: '',
  slug: '',
  type: 'PRODUCT' as ProductType,
  category: '',
  shortLine: '',
  pitch: '',
  price: '',
  priceAmount: '',
  currency: 'BRL',
  paymentLink: '',
  targetAudience: '',
  differentiators: '',
  isActive: true,
};

interface Props {
  open: boolean;
  product: Product | null;
  onClose: () => void;
  onSaved: () => void;
}

export function ProductDialog({ open, product, onClose, onSaved }: Props) {
  const [form, setForm] = useState(empty);
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const isEdit = !!product;

  useEffect(() => {
    if (product) {
      setForm({
        name: product.name,
        slug: product.slug,
        type: product.type,
        category: product.category ?? '',
        shortLine: product.shortLine,
        pitch: product.pitch,
        price: product.price ?? '',
        priceAmount:
          product.priceAmount != null ? String(product.priceAmount) : '',
        currency: product.currency ?? 'BRL',
        paymentLink: product.paymentLink ?? '',
        targetAudience: product.targetAudience ?? '',
        differentiators: (product.differentiators ?? []).join('\n'),
        isActive: product.isActive,
      });
      setSlugTouched(true);
    } else {
      setForm(empty);
      setSlugTouched(false);
    }
  }, [product, open]);

  if (!open) return null;

  const set = (k: keyof typeof form, v: string | boolean | ProductType) =>
    setForm((f) => ({ ...f, [k]: v }));

  const onNameChange = (v: string) => {
    set('name', v);
    if (!slugTouched && !isEdit) set('slug', slugify(v));
  };

  const handleSave = async () => {
    if (
      !form.name.trim() ||
      !form.slug.trim() ||
      !form.shortLine.trim() ||
      !form.pitch.trim()
    ) {
      toast.error('Nome, slug, frase curta e descrição são obrigatórios');
      return;
    }
    const pa = form.priceAmount.trim()
      ? parseFloat(form.priceAmount.replace(',', '.'))
      : undefined;
    const payload = {
      name: form.name.trim(),
      slug: form.slug.trim(),
      type: form.type,
      category: form.category.trim() || undefined,
      shortLine: form.shortLine.trim(),
      pitch: form.pitch.trim(),
      price: form.price.trim() || undefined,
      priceAmount: pa != null && !Number.isNaN(pa) ? pa : undefined,
      currency: form.currency.trim() || 'BRL',
      paymentLink: form.paymentLink.trim() || undefined,
      targetAudience: form.targetAudience.trim() || undefined,
      differentiators: form.differentiators
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      isActive: form.isActive,
    };
    setSaving(true);
    try {
      if (isEdit) await productsService.update(product!.id, payload);
      else await productsService.create(payload);
      toast.success(isEdit ? 'Item atualizado' : 'Item criado');
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            {isEdit ? 'Editar item' : 'Novo item do catálogo'}
          </h3>
          <button
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div className="flex gap-2">
            {(['PRODUCT', 'SERVICE'] as ProductType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => set('type', t)}
                className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium ${
                  form.type === t
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400'
                }`}
              >
                {t === 'PRODUCT' ? 'Produto' : 'Serviço'}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Nome *">
              <input
                className={inputCls}
                value={form.name}
                onChange={(e) => onNameChange(e.target.value)}
                placeholder="Ex: Mentoria Premium"
              />
            </Field>
            <Field label="Slug *">
              <input
                className={inputCls}
                value={form.slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  set('slug', e.target.value);
                }}
                placeholder="mentoria-premium"
              />
            </Field>
          </div>

          <Field label="Frase curta * (aparece na lista que a IA vê)">
            <input
              className={inputCls}
              value={form.shortLine}
              onChange={(e) => set('shortLine', e.target.value)}
              placeholder="Mentoria 1:1 de 3 meses para..."
            />
          </Field>

          <Field label="Descrição completa * (a IA usa ao recomendar)">
            <textarea
              rows={4}
              className={inputCls}
              value={form.pitch}
              onChange={(e) => set('pitch', e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Categoria">
              <input
                className={inputCls}
                value={form.category}
                onChange={(e) => set('category', e.target.value)}
                placeholder="Mentoria, Curso, Consultoria..."
              />
            </Field>
            <Field label="Preço (texto livre — como a IA fala)">
              <input
                className={inputCls}
                value={form.price}
                onChange={(e) => set('price', e.target.value)}
                placeholder="R$ 4.500 ou 6x R$ 750"
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Valor numérico (usado no pipeline)">
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputCls}
                value={form.priceAmount}
                onChange={(e) => set('priceAmount', e.target.value)}
                placeholder="4500.00"
              />
            </Field>
            <Field label="Moeda">
              <input
                className={inputCls}
                value={form.currency}
                onChange={(e) => set('currency', e.target.value)}
                placeholder="BRL"
              />
            </Field>
          </div>

          <Field label="Link de pagamento">
            <input
              className={inputCls}
              value={form.paymentLink}
              onChange={(e) => set('paymentLink', e.target.value)}
              placeholder="https://..."
            />
          </Field>

          <Field label="Público-alvo">
            <input
              className={inputCls}
              value={form.targetAudience}
              onChange={(e) => set('targetAudience', e.target.value)}
            />
          </Field>

          <Field label="Diferenciais (um por linha)">
            <textarea
              rows={3}
              className={inputCls}
              value={form.differentiators}
              onChange={(e) => set('differentiators', e.target.value)}
            />
          </Field>

          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => set('isActive', e.target.checked)}
            />
            Ativo (visível para a IA e no pipeline)
          </label>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-md px-4 py-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {saving ? 'Salvando...' : 'Salvar'}
          </button>
        </div>
      </div>
    </div>
  );
}
