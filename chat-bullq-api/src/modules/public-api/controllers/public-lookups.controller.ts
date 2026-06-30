import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  CardStatus,
  ChannelType,
  Prisma,
  WhatsAppTemplateStatus,
} from '@prisma/client';
import type { Request } from 'express';
import {
  CurrentChannelAccess,
  CurrentOrg,
} from '../../../common/decorators';
import { ApiKeyAuthGuard } from '../../../common/guards';
import { PrismaService } from '../../../database/prisma.service';
import type { ChannelAccess } from '../../iam/channel-access/channel-access.service';
import { requireApiKeyScope } from '../public-api-scopes';

function parseLimit(value: string | undefined, fallback = 25, max = 100) {
  const parsed = value ? Number.parseInt(value, 10) : fallback;
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function contains(value: string | undefined) {
  const search = value?.trim();
  if (!search) return undefined;
  return { contains: search, mode: 'insensitive' as const };
}

function accessibleChannelFilter(access: ChannelAccess): Prisma.ChannelWhereInput {
  return access === 'ALL' ? {} : { id: { in: [...access] } };
}

function enumValue<T extends Record<string, string>>(
  enumObject: T,
  value: string | undefined,
) {
  return value && (Object.values(enumObject) as string[]).includes(value)
    ? (value as T[keyof T])
    : undefined;
}

@ApiTags('Public API · Lookups')
@ApiSecurity('api-key')
@UseGuards(ApiKeyAuthGuard)
@Controller('public/lookups')
export class PublicLookupsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('members')
  @ApiOperation({ summary: 'List active organization members for assignment' })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'limit', required: false })
  members(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @Query('userId') userId?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    requireApiKeyScope(req, 'lookups:read');
    const filter = contains(search);
    return this.prisma.userOrganization.findMany({
      where: {
        organizationId: orgId,
        ...(userId ? { userId } : {}),
        user: {
          isActive: true,
          ...(filter
            ? { OR: [{ name: filter }, { email: filter }] }
            : {}),
        },
      },
      select: {
        id: true,
        userId: true,
        role: true,
        agentStatus: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatarUrl: true,
            isActive: true,
          },
        },
      },
      orderBy: { user: { name: 'asc' } },
      take: parseLimit(limit),
    });
  }

  @Get('cards')
  @ApiOperation({ summary: 'Find pipeline cards/leads for task creation' })
  @ApiQuery({ name: 'cardId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'pipelineId', required: false })
  @ApiQuery({ name: 'stageId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'limit', required: false })
  cards(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @Query('cardId') cardId?: string,
    @Query('search') search?: string,
    @Query('pipelineId') pipelineId?: string,
    @Query('stageId') stageId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    requireApiKeyScope(req, 'lookups:read');
    const filter = contains(search);
    const cardStatus = enumValue(CardStatus, status) ?? CardStatus.OPEN;
    return this.prisma.card.findMany({
      where: {
        organizationId: orgId,
        status: cardStatus,
        ...(cardId ? { id: cardId } : {}),
        ...(pipelineId ? { pipelineId } : {}),
        ...(stageId ? { stageId } : {}),
        ...(filter
          ? {
              OR: [
                { title: filter },
                { contact: { name: filter } },
                { contact: { phone: filter } },
                { contact: { email: filter } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        title: true,
        status: true,
        pipelineId: true,
        stageId: true,
        assignedToId: true,
        updatedAt: true,
        contact: {
          select: { id: true, name: true, phone: true, email: true },
        },
        pipeline: {
          select: { id: true, name: true },
        },
        stage: {
          select: { id: true, name: true, type: true },
        },
        assignedTo: {
          select: { id: true, name: true, email: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: parseLimit(limit),
    });
  }

  @Get('pipelines')
  @ApiOperation({ summary: 'List pipelines and stages for audiences' })
  @ApiQuery({ name: 'includeArchived', required: false })
  pipelines(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    requireApiKeyScope(req, 'lookups:read');
    return this.prisma.pipeline.findMany({
      where: {
        organizationId: orgId,
        ...(includeArchived === 'true' ? {} : { archived: false }),
      },
      select: {
        id: true,
        name: true,
        description: true,
        isDefault: true,
        archived: true,
        stages: {
          select: {
            id: true,
            name: true,
            type: true,
            order: true,
          },
          orderBy: { order: 'asc' },
        },
      },
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    });
  }

  @Get('channels')
  @ApiOperation({ summary: 'List accessible channels' })
  @ApiQuery({ name: 'channelId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'activeOnly', required: false })
  channels(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @CurrentChannelAccess() access: ChannelAccess,
    @Query('channelId') channelId?: string,
    @Query('search') search?: string,
    @Query('type') type?: string,
    @Query('activeOnly') activeOnly?: string,
  ) {
    requireApiKeyScope(req, 'lookups:read');
    const channelType = enumValue(ChannelType, type);
    const filter = contains(search);
    return this.prisma.channel.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        ...accessibleChannelFilter(access),
        ...(channelId ? { id: channelId } : {}),
        ...(filter ? { name: filter } : {}),
        ...(channelType ? { type: channelType } : {}),
        ...(activeOnly === 'false' ? {} : { isActive: true }),
      },
      select: {
        id: true,
        name: true,
        type: true,
        isActive: true,
        visibility: true,
        createdAt: true,
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  @Get('whatsapp-templates')
  @ApiOperation({ summary: 'List cached WhatsApp Official templates' })
  @ApiQuery({ name: 'templateId', required: false })
  @ApiQuery({ name: 'channelId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'limit', required: false })
  whatsappTemplates(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @CurrentChannelAccess() access: ChannelAccess,
    @Query('templateId') templateId?: string,
    @Query('channelId') channelId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    requireApiKeyScope(req, ['lookups:read', 'templates:read']);
    const templateStatus =
      status === 'ALL'
        ? undefined
        : enumValue(WhatsAppTemplateStatus, status) ?? WhatsAppTemplateStatus.APPROVED;
    const filter = contains(search);
    const accessibleIds = access === 'ALL' ? undefined : [...access];

    return this.prisma.whatsAppTemplate.findMany({
      where: {
        organizationId: orgId,
        ...(templateStatus ? { status: templateStatus } : {}),
        ...(templateId ? { id: templateId } : {}),
        ...(filter ? { name: filter } : {}),
        ...(channelId ? { channelId } : {}),
        channel: {
          organizationId: orgId,
          deletedAt: null,
          type: ChannelType.WHATSAPP_OFFICIAL,
          ...(accessibleIds ? { id: { in: accessibleIds } } : {}),
        },
      },
      select: {
        id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        parameterFormat: true,
        components: true,
        lastSyncedAt: true,
        channel: {
          select: { id: true, name: true, type: true },
        },
      },
      orderBy: [{ name: 'asc' }, { language: 'asc' }],
      take: parseLimit(limit, 50),
    });
  }

  @Get('tags')
  @ApiOperation({ summary: 'List contact/conversation tags for audiences' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'limit', required: false })
  tags(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    requireApiKeyScope(req, 'lookups:read');
    const filter = contains(search);
    return this.prisma.tag.findMany({
      where: {
        organizationId: orgId,
        ...(filter ? { name: filter } : {}),
      },
      select: {
        id: true,
        name: true,
        color: true,
      },
      orderBy: { name: 'asc' },
      take: parseLimit(limit),
    });
  }
}
