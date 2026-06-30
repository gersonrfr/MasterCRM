import { config } from './config.js';

interface Envelope<T = unknown> {
  data: T;
  meta?: { timestamp?: string };
}

export class MasterCrmClient {
  constructor(private apiKey: string, private baseUrl = config.baseUrl) {}

  private headers() {
    return { Authorization: this.apiKey, 'Content-Type': 'application/json' };
  }

  private buildUrl(path: string, params?: Record<string, string | undefined>) {
    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
      }
    }
    return url;
  }

  private async request<T = any>(
    method: string,
    path: string,
    body?: unknown,
    params?: Record<string, string | undefined>,
  ): Promise<T> {
    const url = this.buildUrl(path, params);
    const res = await fetch(url.toString(), {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`API ${res.status}: ${text || res.statusText}`);
    }

    if (res.status === 204) return undefined as T;

    const json = (await res.json()) as Envelope<T>;
    return (json && typeof json === 'object' && 'data' in json ? json.data : (json as T));
  }

  async get<T = any>(path: string, params?: Record<string, string | undefined>): Promise<T> {
    return this.request<T>('GET', path, undefined, params);
  }

  async post<T = any>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  async patch<T = any>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }

  async delete<T = any>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }
}

// ─── Helpers (formatters reusable across tools) ───────────────

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR');
}

export function formatPercent(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || Number.isNaN(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const min = seconds / 60;
  if (min < 60) return `${min.toFixed(1)} min`;
  const h = min / 60;
  return `${h.toFixed(1)}h`;
}

export function formatDelta(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(1)}%`;
}
