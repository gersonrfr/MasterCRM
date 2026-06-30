'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Channel, EvolutionConnectResult } from '../services/channels.service';
import { channelsService } from '../services/channels.service';

interface EvolutionConnectDialogProps {
  channel: Channel | null;
  onClose: () => void;
  onConnected?: () => void;
}

const inputCls =
  'flex h-10 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm ring-offset-background placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100';

export function EvolutionConnectDialog({
  channel,
  onClose,
  onConnected,
}: EvolutionConnectDialogProps) {
  const [loading, setLoading] = useState(false);
  const [number, setNumber] = useState('');
  const [result, setResult] = useState<EvolutionConnectResult | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('unknown');

  const open = !!channel;
  const connected = useMemo(
    () => ['open', 'connected'].includes(status.toLowerCase()),
    [status],
  );

  const renderQr = useCallback((payload: EvolutionConnectResult) => {
    const image = normalizeQrImage(payload.base64);
    if (image) {
      setQrDataUrl(image);
      return;
    }
    setQrDataUrl(null);
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!channel) return;
    try {
      const response = await channelsService.getEvolutionStatus(channel.id);
      setStatus(response.status || 'unknown');
      if (response.connected) {
        onConnected?.();
      }
    } catch {
      setStatus('unknown');
    }
  }, [channel, onConnected]);

  const connect = useCallback(async () => {
    if (!channel) return;
    setLoading(true);
    try {
      const response = await channelsService.connectEvolution(
        channel.id,
        number,
      );
      setResult(response);
      setStatus(response.status || 'unknown');
      renderQr(response);
      if (!response.code && !response.base64 && !response.pairingCode) {
        toast.message('Instância preparada', {
          description: 'A Evolution não retornou QR Code nesta tentativa.',
        });
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Erro ao gerar QR Code',
      );
    } finally {
      setLoading(false);
    }
  }, [channel, number, renderQr]);

  useEffect(() => {
    if (!open) {
      setResult(null);
      setQrDataUrl(null);
      setStatus('unknown');
      return;
    }
    if (!channel) return;
    setLoading(true);
    channelsService
      .connectEvolution(channel.id)
      .then((response) => {
        setResult(response);
        setStatus(response.status || 'unknown');
        renderQr(response);
      })
      .catch((err) => {
        toast.error(
          err instanceof Error ? err.message : 'Erro ao gerar QR Code',
        );
      })
      .finally(() => setLoading(false));
  }, [open, channel?.id, renderQr]);

  useEffect(() => {
    if (!open || connected) return;
    const interval = window.setInterval(refreshStatus, 4000);
    return () => window.clearInterval(interval);
  }, [open, connected, refreshStatus]);

  if (!channel) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative z-50 w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-zinc-900">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              Conectar Evolution
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {channel.name} · {channel.config?.instanceName}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-zinc-400 hover:text-zinc-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Número para pareamento
              <span className="text-zinc-400"> (opcional)</span>
            </label>
            <input
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              className={inputCls}
              placeholder="5581999999999"
            />
          </div>

          <div className="flex min-h-[304px] items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
            {connected ? (
              <div className="flex flex-col items-center text-center">
                <CheckCircle2 className="h-12 w-12 text-green-500" />
                <p className="mt-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Instância conectada
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  O canal já pode receber e enviar mensagens.
                </p>
              </div>
            ) : loading ? (
              <div className="flex flex-col items-center text-sm text-zinc-500">
                <Loader2 className="mb-3 h-7 w-7 animate-spin" />
                Gerando QR Code
              </div>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="QR Code de conexão da Evolution"
                className="h-[280px] w-[280px] rounded-md bg-white"
              />
            ) : (
              <div className="flex flex-col items-center text-center text-sm text-zinc-500">
                <Smartphone className="mb-3 h-8 w-8" />
                QR Code indisponível nesta resposta.
              </div>
            )}
          </div>

          {result?.pairingCode && !connected && (
            <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Código de pareamento
              </p>
              <p className="mt-1 font-mono text-lg font-semibold tracking-wider text-zinc-900 dark:text-zinc-100">
                {result.pairingCode}
              </p>
            </div>
          )}

          {result?.code && !qrDataUrl && !connected && (
            <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Código retornado pela Evolution
              </p>
              <p className="mt-1 max-h-24 overflow-auto break-all font-mono text-xs text-zinc-700 dark:text-zinc-300">
                {result.code}
              </p>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Status: <span className="font-medium">{status}</span>
            </span>
            <button
              type="button"
              onClick={connect}
              disabled={loading || connected}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Renovar QR
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function normalizeQrImage(value?: string): string | null {
  if (!value) return null;
  if (value.startsWith('data:image/')) return value;
  if (/^[A-Za-z0-9+/=]+$/.test(value)) {
    return `data:image/png;base64,${value}`;
  }
  return null;
}
