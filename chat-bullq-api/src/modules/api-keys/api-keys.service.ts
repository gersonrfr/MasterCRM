import { Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../database/prisma.service';

export const API_KEY_SCOPES = [
  'tasks:read',
  'tasks:write',
  'broadcasts:read',
  'broadcasts:send',
  'templates:read',
  'templates:write',
  'dashboard:read',
  'lookups:read',
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

const API_KEY_SCOPE_SET = new Set<string>(API_KEY_SCOPES);

@Injectable()
export class ApiKeysService {
  constructor(private readonly prisma: PrismaService) {}

  generateKey(): string {
    return 'pk_' + crypto.randomBytes(32).toString('base64url');
  }

  hashKey(rawKey: string): string {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  async create(
    name: string,
    userId: string,
    organizationId: string,
    expiresAt?: string,
    scopes?: string[],
  ) {
    const rawKey = this.generateKey();
    const hashedKey = this.hashKey(rawKey);
    const prefix = rawKey.substring(0, 12);
    const normalizedScopes = this.normalizeScopes(scopes);

    const apiKey = await this.prisma.apiKey.create({
      data: {
        name,
        prefix,
        hashedKey,
        scopes: normalizedScopes,
        userId,
        organizationId,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      },
    });

    return {
      id: apiKey.id,
      name: apiKey.name,
      prefix: apiKey.prefix,
      scopes: this.readScopes(apiKey.scopes),
      expiresAt: apiKey.expiresAt,
      createdAt: apiKey.createdAt,
      rawKey,
    };
  }

  async findAll(organizationId: string) {
    return this.prisma.apiKey.findMany({
      where: { organizationId, revokedAt: null },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revoke(id: string, organizationId: string) {
    const apiKey = await this.prisma.apiKey.findFirst({
      where: { id, organizationId, revokedAt: null },
    });

    if (!apiKey) {
      throw new NotFoundException('API key not found');
    }

    await this.prisma.apiKey.update({
      where: { id },
      data: { revokedAt: new Date() },
    });

    return { message: 'API key revoked' };
  }

  async validateKey(rawKey: string) {
    if (!rawKey?.startsWith('pk_')) return null;
    const hashedKey = this.hashKey(rawKey);

    const apiKey = await this.prisma.apiKey.findUnique({
      where: { hashedKey },
      include: {
        user: { select: { id: true, name: true, email: true, isActive: true } },
        organization: { select: { id: true, name: true, slug: true } },
      },
    });

    if (!apiKey) return null;
    if (apiKey.revokedAt) return null;
    if (apiKey.expiresAt && apiKey.expiresAt < new Date()) return null;
    if (!apiKey.user.isActive) return null;

    const membership = await this.prisma.userOrganization.findUnique({
      where: {
        userId_organizationId: {
          userId: apiKey.user.id,
          organizationId: apiKey.organizationId,
        },
      },
    });
    if (!membership) return null;

    this.prisma.apiKey
      .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {});

    return {
      user: {
        id: apiKey.user.id,
        name: apiKey.user.name,
        email: apiKey.user.email,
      },
      organization: {
        id: apiKey.organization.id,
        name: apiKey.organization.name,
        slug: apiKey.organization.slug,
        userRole: membership.role,
        userOrganizationId: membership.id,
      },
      membership,
      apiKeyId: apiKey.id,
      apiKeyScopes: this.readScopes(apiKey.scopes),
    };
  }

  private normalizeScopes(scopes?: string[]) {
    const source = Array.isArray(scopes) && scopes.length > 0
      ? scopes
      : API_KEY_SCOPES;
    return [
      ...new Set(
        source.filter((scope): scope is ApiKeyScope =>
          API_KEY_SCOPE_SET.has(scope),
        ),
      ),
    ];
  }

  private readScopes(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    if (value.length === 0) return [];
    const scopes = value.filter(
      (scope): scope is string =>
        typeof scope === 'string' &&
        (scope === '*' || API_KEY_SCOPE_SET.has(scope)),
    );
    return scopes.length > 0 ? scopes : ['__invalid_scope__'];
  }
}
