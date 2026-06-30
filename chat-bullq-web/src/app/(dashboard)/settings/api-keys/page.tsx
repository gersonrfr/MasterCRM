'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, KeyRound, Copy, Check, X, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { apiKeysService, type ApiKey, type CreatedApiKey } from '@/features/settings/services/api-keys.service';
import { useOrgId } from '@/hooks/use-org-query-key';

const API_KEY_SCOPE_OPTIONS = [
  { value: 'tasks:read', label: 'Ler tarefas' },
  { value: 'tasks:write', label: 'Editar tarefas' },
  { value: 'broadcasts:read', label: 'Ler broadcasts' },
  { value: 'broadcasts:send', label: 'Enviar broadcasts' },
  { value: 'templates:read', label: 'Ler templates Meta' },
  { value: 'templates:write', label: 'Gerenciar templates Meta' },
  { value: 'dashboard:read', label: 'Ler dashboard' },
  { value: 'lookups:read', label: 'Consultar dados' },
];

const DEFAULT_SCOPES = API_KEY_SCOPE_OPTIONS.map((option) => option.value);

export default function SettingsApiKeysPage() {
  const queryClient = useQueryClient();
  const orgId = useOrgId();

  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdKey, setCreatedKey] = useState<CreatedApiKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedScopes, setSelectedScopes] = useState<string[]>(DEFAULT_SCOPES);

  const { data: keys, isLoading } = useQuery({
    queryKey: ['api-keys', orgId],
    queryFn: () => apiKeysService.list(),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['api-keys'] });

  const handleCreate = async () => {
    if (!newName.trim() || selectedScopes.length === 0) return;
    setCreating(true);
    try {
      const created = await apiKeysService.create({
        name: newName.trim(),
        scopes: selectedScopes,
      });
      setCreatedKey(created);
      setNewName('');
      setSelectedScopes(DEFAULT_SCOPES);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao criar chave');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (key: ApiKey) => {
    if (!confirm(`Revogar a chave "${key.name}"? Aplicações usando essa chave perderão acesso imediatamente.`)) return;
    try {
      await apiKeysService.revoke(key.id);
      toast.success('Chave revogada');
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao revogar');
    }
  };

  const handleCopy = async () => {
    if (!createdKey) return;
    await navigator.clipboard.writeText(createdKey.rawKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const closeModal = () => {
    setCreatedKey(null);
    setCopied(false);
  };

  const toggleScope = (scope: string) => {
    setSelectedScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope],
    );
  };

  const scopeLabel = (scope: string) =>
    API_KEY_SCOPE_OPTIONS.find((option) => option.value === scope)?.label ?? scope;

  return (
    <div>
      <div>
        <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">API Keys</h2>
        <p className="mt-0.5 text-sm text-zinc-500">
          Chaves de acesso programático (MCP, integrações, scripts). A chave só é mostrada uma única vez na criação.
        </p>
      </div>

      <div className="mt-6 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">Nome da chave</label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              placeholder="Ex: Claude Code MCP, Backup Script, Zapier..."
              className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            />
          </div>
          <button
            onClick={handleCreate}
            disabled={!newName.trim() || creating || selectedScopes.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> {creating ? 'Criando...' : 'Gerar chave'}
          </button>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">Permissões</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {API_KEY_SCOPE_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
              >
                <input
                  type="checkbox"
                  checked={selectedScopes.includes(option.value)}
                  onChange={() => toggleScope(option.value)}
                  className="h-4 w-4 rounded border-zinc-300 text-primary focus:ring-primary"
                />
                {option.label}
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-6 space-y-2">
        {isLoading ? (
          Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg border bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900" />
          ))
        ) : !keys?.length ? (
          <div className="flex flex-col items-center py-12 text-center">
            <KeyRound className="h-10 w-10 text-zinc-200 dark:text-zinc-700" />
            <p className="mt-3 text-sm text-zinc-500">Nenhuma chave criada</p>
            <p className="mt-1 text-xs text-zinc-400">Gere uma chave acima pra conectar o MCP no Claude Code</p>
          </div>
        ) : (
          keys.map((key) => (
            <div
              key={key.id}
              className="flex items-center justify-between rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">{key.name}</span>
                  <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                    {key.prefix}…
                  </code>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-500">
                  <span>Criada por {key.user.name}</span>
                  <span>•</span>
                  <span>Em {new Date(key.createdAt).toLocaleDateString('pt-BR')}</span>
                  {key.lastUsedAt ? (
                    <>
                      <span>•</span>
                      <span>Último uso {new Date(key.lastUsedAt).toLocaleString('pt-BR')}</span>
                    </>
                  ) : (
                    <>
                      <span>•</span>
                      <span className="text-zinc-400">Nunca usada</span>
                    </>
                  )}
                  {key.expiresAt && (
                    <>
                      <span>•</span>
                      <span>Expira em {new Date(key.expiresAt).toLocaleDateString('pt-BR')}</span>
                    </>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(key.scopes?.length ? key.scopes : ['legacy']).map((scope) => (
                    <span
                      key={scope}
                      className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                    >
                      {scope === 'legacy' ? 'Acesso legado' : scopeLabel(scope)}
                    </span>
                  ))}
                </div>
              </div>
              <button
                onClick={() => handleRevoke(key)}
                className="ml-3 rounded p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20"
                title="Revogar chave"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))
        )}
      </div>

      {createdKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-lg border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Chave criada</h3>
              <button onClick={closeModal} className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-4">
              <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <p className="text-xs">
                  Copie a chave agora. Por segurança, ela <b>não será exibida novamente</b>. Se perder, será necessário gerar uma nova.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  {createdKey.name}
                </label>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                    {createdKey.rawKey}
                  </code>
                  <button
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copiada' : 'Copiar'}
                  </button>
                </div>
              </div>

              <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-800/50">
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Conectar ao Claude Code (MCP)</p>
                <pre className="mt-2 overflow-x-auto rounded bg-zinc-900 p-2 font-mono text-[11px] leading-relaxed text-zinc-100">
{`claude mcp add mastercrm \\
  -e MASTERCRM_API_KEY=${createdKey.rawKey} \\
  -- node /path/to/mastercrm-mcp/dist/index.js`}
                </pre>
              </div>
            </div>

            <div className="flex justify-end border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
              <button
                onClick={closeModal}
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                Pronto
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
