import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import type { Request } from 'express';
import { CurrentOrg, CurrentUser } from '../../../common/decorators';
import { ApiKeyAuthGuard } from '../../../common/guards';
import { BroadcastsService } from '../../broadcasts/broadcasts.service';
import {
  BroadcastDetailsQueryDto,
  CreateBroadcastDto,
  PreviewBroadcastDto,
} from '../../broadcasts/dto/broadcast.dto';
import { requireApiKeyScope } from '../public-api-scopes';

@ApiTags('Public API · Broadcasts')
@ApiSecurity('api-key')
@UseGuards(ApiKeyAuthGuard)
@Controller('public/broadcasts')
export class PublicBroadcastsController {
  constructor(private readonly service: BroadcastsService) {}

  @Get()
  @ApiOperation({ summary: 'List broadcast campaigns' })
  list(@Req() req: Request, @CurrentOrg('id') orgId: string) {
    requireApiKeyScope(req, 'broadcasts:read');
    return this.service.list(orgId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get broadcast campaign and sample recipients' })
  findOne(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
    @Query() query: BroadcastDetailsQueryDto,
  ) {
    requireApiKeyScope(req, 'broadcasts:read');
    return this.service.findOne(id, orgId, query);
  }

  @Post('preview')
  @ApiOperation({ summary: 'Preview broadcast audience' })
  preview(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
    @Body() dto: PreviewBroadcastDto,
  ) {
    requireApiKeyScope(req, 'broadcasts:send');
    this.ensureBroadcastRole(role);
    return this.service.preview(orgId, dto);
  }

  @Post()
  @ApiOperation({ summary: 'Create a broadcast campaign' })
  create(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateBroadcastDto,
  ) {
    requireApiKeyScope(req, 'broadcasts:send');
    this.ensureBroadcastRole(role);
    return this.service.create(orgId, userId, dto);
  }

  @Post(':id/start')
  @ApiOperation({ summary: 'Start a draft broadcast campaign' })
  start(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
  ) {
    requireApiKeyScope(req, 'broadcasts:send');
    this.ensureBroadcastRole(role);
    return this.service.start(id, orgId);
  }

  @Post(':id/retry-failed')
  @ApiOperation({ summary: 'Retry failed broadcast recipients' })
  retryFailed(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
  ) {
    requireApiKeyScope(req, 'broadcasts:send');
    this.ensureBroadcastRole(role);
    return this.service.retryFailed(id, orgId);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel pending broadcast deliveries' })
  cancel(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
  ) {
    requireApiKeyScope(req, 'broadcasts:send');
    this.ensureBroadcastRole(role);
    return this.service.cancel(id, orgId);
  }

  private ensureBroadcastRole(role: OrgRole | undefined) {
    if (role === OrgRole.OWNER || role === OrgRole.ADMIN) return;
    throw new ForbiddenException('Only owner/admin API keys can manage broadcasts');
  }
}
