import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentOrg, CurrentUser } from '../../../common/decorators';
import { ApiKeyAuthGuard } from '../../../common/guards';
import {
  CreateTaskDto,
  ListTasksQueryDto,
  UpdateTaskDto,
} from '../../tasks/dto/task.dto';
import { TasksService } from '../../tasks/tasks.service';
import { requireApiKeyScope } from '../public-api-scopes';

@ApiTags('Public API · Tasks')
@ApiSecurity('api-key')
@UseGuards(ApiKeyAuthGuard)
@Controller('public/tasks')
export class PublicTasksController {
  constructor(private readonly service: TasksService) {}

  @Get()
  @ApiOperation({ summary: 'List CRM tasks for current organization' })
  list(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ListTasksQueryDto,
  ) {
    requireApiKeyScope(req, 'tasks:read');
    return this.service.list(orgId, userId, query);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get overdue, today and upcoming task buckets' })
  dashboard(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ListTasksQueryDto,
  ) {
    requireApiKeyScope(req, 'tasks:read');
    return this.service.dashboard(orgId, userId, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a CRM task linked to a pipeline card' })
  create(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTaskDto,
  ) {
    requireApiKeyScope(req, 'tasks:write');
    return this.service.create(orgId, userId, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a CRM task' })
  update(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
    @Body() dto: UpdateTaskDto,
  ) {
    requireApiKeyScope(req, 'tasks:write');
    return this.service.update(id, orgId, dto);
  }

  @Post(':id/complete')
  @ApiOperation({ summary: 'Mark a CRM task as done' })
  complete(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
  ) {
    requireApiKeyScope(req, 'tasks:write');
    return this.service.complete(id, orgId);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a CRM task' })
  cancel(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
  ) {
    requireApiKeyScope(req, 'tasks:write');
    return this.service.cancel(id, orgId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a CRM task' })
  remove(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
  ) {
    requireApiKeyScope(req, 'tasks:write');
    return this.service.remove(id, orgId);
  }
}
