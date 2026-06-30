import {
  Body,
  Controller,
  Delete,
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
import {
  CurrentChannelAccess,
  CurrentOrg,
} from '../../../common/decorators';
import { ApiKeyAuthGuard } from '../../../common/guards';
import type { ChannelAccess } from '../../iam/channel-access/channel-access.service';
import { CreateWhatsAppTemplateDto } from '../../channel-hub/templates/dto/create-whatsapp-template.dto';
import { WhatsAppTemplatesService } from '../../channel-hub/templates/whatsapp-templates.service';
import { requireApiKeyScope } from '../public-api-scopes';

@ApiTags('Public API · WhatsApp Templates')
@ApiSecurity('api-key')
@UseGuards(ApiKeyAuthGuard)
@Controller('public/channels/:channelId/whatsapp/templates')
export class PublicWhatsAppTemplatesController {
  constructor(private readonly service: WhatsAppTemplatesService) {}

  @Get()
  @ApiOperation({ summary: 'List cached WhatsApp Official templates for a channel' })
  list(
    @Req() req: Request,
    @Param('channelId') channelId: string,
    @CurrentOrg('id') orgId: string,
    @CurrentChannelAccess() access: ChannelAccess,
  ) {
    requireApiKeyScope(req, 'templates:read');
    this.ensureChannelAccess(channelId, access);
    return this.service.list(channelId, orgId);
  }

  @Post('sync')
  @ApiOperation({ summary: 'Sync WhatsApp templates from Meta' })
  sync(
    @Req() req: Request,
    @Param('channelId') channelId: string,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
    @CurrentChannelAccess() access: ChannelAccess,
  ) {
    requireApiKeyScope(req, 'templates:write');
    this.ensureTemplateRole(role);
    this.ensureChannelAccess(channelId, access);
    return this.service.sync(channelId, orgId);
  }

  @Post()
  @ApiOperation({ summary: 'Create/submit a WhatsApp template to Meta' })
  create(
    @Req() req: Request,
    @Param('channelId') channelId: string,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
    @CurrentChannelAccess() access: ChannelAccess,
    @Body() dto: CreateWhatsAppTemplateDto,
  ) {
    requireApiKeyScope(req, 'templates:write');
    this.ensureTemplateRole(role);
    this.ensureChannelAccess(channelId, access);
    return this.service.create(channelId, orgId, dto);
  }

  @Delete(':templateId')
  @ApiOperation({ summary: 'Delete a cached template and optionally remove it from Meta' })
  remove(
    @Req() req: Request,
    @Param('channelId') channelId: string,
    @Param('templateId') templateId: string,
    @CurrentOrg('id') orgId: string,
    @CurrentOrg('userRole') role: OrgRole | undefined,
    @CurrentChannelAccess() access: ChannelAccess,
    @Query('deleteFromMeta') deleteFromMeta?: string,
  ) {
    requireApiKeyScope(req, 'templates:write');
    this.ensureTemplateRole(role);
    this.ensureChannelAccess(channelId, access);
    return this.service.remove(
      channelId,
      orgId,
      templateId,
      deleteFromMeta === 'true',
    );
  }

  private ensureChannelAccess(channelId: string, access: ChannelAccess) {
    if (access === 'ALL' || access.has(channelId)) return;
    throw new ForbiddenException('API key has no access to this channel');
  }

  private ensureTemplateRole(role: OrgRole | undefined) {
    if (role === OrgRole.OWNER || role === OrgRole.ADMIN) return;
    throw new ForbiddenException('Only owner/admin API keys can manage templates');
  }
}
