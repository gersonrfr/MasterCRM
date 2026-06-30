import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { JwtAuthGuard, OrgGuard, RolesGuard } from '../../../common/guards';
import { CurrentOrg, Roles } from '../../../common/decorators';
import { CreateWhatsAppTemplateDto } from './dto/create-whatsapp-template.dto';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';

@ApiTags('WhatsApp Templates')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OrgGuard, RolesGuard)
@Roles(OrgRole.OWNER, OrgRole.ADMIN)
@Controller('channels/:channelId/whatsapp/templates')
export class WhatsAppTemplatesController {
  constructor(private readonly service: WhatsAppTemplatesService) {}

  @Get()
  @ApiOperation({ summary: 'List cached WhatsApp Official templates' })
  list(
    @Param('channelId') channelId: string,
    @CurrentOrg('id') orgId: string,
  ) {
    return this.service.list(channelId, orgId);
  }

  @Post('sync')
  @ApiOperation({ summary: 'Sync templates from Meta WABA' })
  sync(
    @Param('channelId') channelId: string,
    @CurrentOrg('id') orgId: string,
  ) {
    return this.service.sync(channelId, orgId);
  }

  @Post()
  @ApiOperation({ summary: 'Create/submit a new WhatsApp template to Meta' })
  create(
    @Param('channelId') channelId: string,
    @CurrentOrg('id') orgId: string,
    @Body() dto: CreateWhatsAppTemplateDto,
  ) {
    return this.service.create(channelId, orgId, dto);
  }

  @Delete(':templateId')
  @ApiOperation({ summary: 'Delete a cached template and optionally remove it from Meta' })
  remove(
    @Param('channelId') channelId: string,
    @Param('templateId') templateId: string,
    @CurrentOrg('id') orgId: string,
    @Query('deleteFromMeta') deleteFromMeta?: string,
  ) {
    return this.service.remove(
      channelId,
      orgId,
      templateId,
      deleteFromMeta === 'true',
    );
  }
}
