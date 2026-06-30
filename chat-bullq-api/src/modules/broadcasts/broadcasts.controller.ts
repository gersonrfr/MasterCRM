import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { JwtAuthGuard, OrgGuard, RolesGuard } from '../../common/guards';
import { CurrentOrg, CurrentUser, Roles } from '../../common/decorators';
import { BroadcastsService } from './broadcasts.service';
import {
  BroadcastDetailsQueryDto,
  CreateBroadcastDto,
  PreviewBroadcastDto,
} from './dto/broadcast.dto';

@ApiTags('Broadcasts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OrgGuard, RolesGuard)
@Controller('broadcasts')
export class BroadcastsController {
  constructor(private readonly service: BroadcastsService) {}

  @Get()
  @ApiOperation({ summary: 'List broadcast campaigns' })
  list(@CurrentOrg('id') orgId: string) {
    return this.service.list(orgId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get broadcast campaign and sample recipients' })
  findOne(
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
    @Query() query: BroadcastDetailsQueryDto,
  ) {
    return this.service.findOne(id, orgId, query);
  }

  @Post('preview')
  @Roles(OrgRole.OWNER, OrgRole.ADMIN)
  @ApiOperation({ summary: 'Preview broadcast audience' })
  preview(@CurrentOrg('id') orgId: string, @Body() dto: PreviewBroadcastDto) {
    return this.service.preview(orgId, dto);
  }

  @Post()
  @Roles(OrgRole.OWNER, OrgRole.ADMIN)
  @ApiOperation({ summary: 'Create a broadcast campaign' })
  create(
    @CurrentOrg('id') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateBroadcastDto,
  ) {
    return this.service.create(orgId, userId, dto);
  }

  @Post(':id/start')
  @Roles(OrgRole.OWNER, OrgRole.ADMIN)
  @ApiOperation({ summary: 'Start a draft broadcast campaign' })
  start(@Param('id') id: string, @CurrentOrg('id') orgId: string) {
    return this.service.start(id, orgId);
  }

  @Post(':id/retry-failed')
  @Roles(OrgRole.OWNER, OrgRole.ADMIN)
  @ApiOperation({ summary: 'Retry failed broadcast recipients' })
  retryFailed(@Param('id') id: string, @CurrentOrg('id') orgId: string) {
    return this.service.retryFailed(id, orgId);
  }

  @Post(':id/cancel')
  @Roles(OrgRole.OWNER, OrgRole.ADMIN)
  @ApiOperation({ summary: 'Cancel pending broadcast deliveries' })
  cancel(@Param('id') id: string, @CurrentOrg('id') orgId: string) {
    return this.service.cancel(id, orgId);
  }
}
