import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentOrg, CurrentUser } from '../../common/decorators';
import { JwtAuthGuard, OrgGuard, RolesGuard } from '../../common/guards';
import {
  CreateTaskDto,
  ListTasksQueryDto,
  UpdateTaskDto,
} from './dto/task.dto';
import { TasksService } from './tasks.service';

@ApiTags('CRM Tasks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OrgGuard, RolesGuard)
@Controller('tasks')
export class TasksController {
  constructor(private readonly service: TasksService) {}

  @Get()
  @ApiOperation({ summary: 'List CRM tasks for current organization' })
  list(
    @CurrentOrg('id') orgId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ListTasksQueryDto,
  ) {
    return this.service.list(orgId, userId, query);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get overdue, today and upcoming task buckets' })
  dashboard(
    @CurrentOrg('id') orgId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ListTasksQueryDto,
  ) {
    return this.service.dashboard(orgId, userId, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a CRM task linked to a pipeline card' })
  create(
    @CurrentOrg('id') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTaskDto,
  ) {
    return this.service.create(orgId, userId, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a CRM task' })
  update(
    @Param('id') id: string,
    @CurrentOrg('id') orgId: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.service.update(id, orgId, dto);
  }

  @Post(':id/complete')
  @ApiOperation({ summary: 'Mark a CRM task as done' })
  complete(@Param('id') id: string, @CurrentOrg('id') orgId: string) {
    return this.service.complete(id, orgId);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a CRM task' })
  cancel(@Param('id') id: string, @CurrentOrg('id') orgId: string) {
    return this.service.cancel(id, orgId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a CRM task' })
  remove(@Param('id') id: string, @CurrentOrg('id') orgId: string) {
    return this.service.remove(id, orgId);
  }
}
