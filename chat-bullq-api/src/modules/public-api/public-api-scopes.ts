import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { API_KEY_SCOPES, type ApiKeyScope } from '../api-keys/api-keys.service';

export type PublicApiScope = ApiKeyScope;

const VALID_SCOPES = new Set<string>(API_KEY_SCOPES);

export function requireApiKeyScope(req: Request, scope: PublicApiScope | PublicApiScope[]) {
  const scopes = (req as any).apiKeyScopes;
  const requiredScopes = Array.isArray(scope) ? scope : [scope];

  if (!Array.isArray(scopes) || scopes.length === 0) return;
  if (
    scopes.includes('*') ||
    requiredScopes.some((required) => scopes.includes(required))
  ) {
    return;
  }

  const knownScopes = scopes.filter(
    (item): item is string => typeof item === 'string' && VALID_SCOPES.has(item),
  );
  if (knownScopes.length === 0) {
    throw new ForbiddenException(`API key sem permissao: ${requiredScopes.join(' ou ')}`);
  }

  throw new ForbiddenException(`API key sem permissao: ${requiredScopes.join(' ou ')}`);
}
