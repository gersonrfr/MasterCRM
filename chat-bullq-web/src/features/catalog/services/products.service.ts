import { api } from '@/lib/api';

export type ProductType = 'PRODUCT' | 'SERVICE';

export interface Product {
  id: string;
  organizationId: string;
  slug: string;
  name: string;
  type: ProductType;
  category: string | null;
  shortLine: string;
  pitch: string;
  price: string | null;
  priceAmount: string | number | null;
  currency: string;
  paymentLink: string | null;
  targetAudience: string | null;
  differentiators: string[];
  isActive: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductInput {
  slug: string;
  name: string;
  type?: ProductType;
  category?: string;
  shortLine: string;
  pitch: string;
  price?: string;
  priceAmount?: number;
  currency?: string;
  paymentLink?: string;
  targetAudience?: string;
  differentiators?: string[];
  isActive?: boolean;
}

export const productsService = {
  async list(includeInactive = false): Promise<Product[]> {
    const { data } = await api.get('/products', {
      params: includeInactive ? { includeInactive: 'true' } : {},
    });
    return data.data ?? data;
  },
  async create(input: ProductInput): Promise<Product> {
    const { data } = await api.post('/products', input);
    return data.data ?? data;
  },
  async update(id: string, input: Partial<ProductInput>): Promise<Product> {
    const { data } = await api.patch(`/products/${id}`, input);
    return data.data ?? data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/products/${id}`);
  },
};
