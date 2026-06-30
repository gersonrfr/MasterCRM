import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { DashboardService } from '../../dashboard/dashboard.service';
import { ApiKeyAuthGuard } from '../../../common/guards';
import { CurrentOrg } from '../../../common/decorators';
import { requireApiKeyScope } from '../public-api-scopes';

function parseRange(from?: string, to?: string) {
  const now = new Date();
  return {
    from: from ? new Date(from) : new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
    to: to ? new Date(to) : now,
  };
}

@ApiTags('Public API · Dashboard')
@ApiSecurity('api-key')
@UseGuards(ApiKeyAuthGuard)
@Controller('public/dashboard')
export class PublicDashboardController {
  constructor(private readonly service: DashboardService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Overview metrics (totals, deltas, current open/pending/etc.)' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getOverview(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getOverview(orgId, parseRange(from, to));
  }

  @Get('sales-report')
  @ApiOperation({ summary: 'Commercial pipeline report with revenue, tasks and agent performance' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'pipelineId', required: false })
  @ApiQuery({ name: 'stageId', required: false })
  @ApiQuery({ name: 'assignedToId', required: false })
  getSalesReport(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('pipelineId') pipelineId?: string,
    @Query('stageId') stageId?: string,
    @Query('assignedToId') assignedToId?: string,
  ) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getSalesReport(orgId, parseRange(from, to), {
      pipelineId,
      stageId,
      assignedToId,
    });
  }

  @Get('volume-by-day')
  @ApiOperation({ summary: 'Conversations volume per day' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getVolumeByDay(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getVolumeByDay(orgId, parseRange(from, to));
  }

  @Get('volume-by-channel')
  @ApiOperation({ summary: 'Conversations volume by channel' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getVolumeByChannel(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getVolumeByChannel(orgId, parseRange(from, to));
  }

  @Get('volume-by-status')
  @ApiOperation({ summary: 'Conversations grouped by status (current snapshot)' })
  getVolumeByStatus(@Req() req: Request, @CurrentOrg('id') orgId: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getVolumeByStatus(orgId);
  }

  @Get('kpi-sparklines')
  @ApiOperation({ summary: 'Daily series for hero KPIs (active, TMR, SLA, resolution)' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getKpiSparklines(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getKpiSparklines(orgId, parseRange(from, to));
  }

  @Get('agent-performance')
  @ApiOperation({ summary: 'Agent performance metrics' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getAgentPerformance(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getAgentPerformance(orgId, parseRange(from, to));
  }

  @Get('volume-flow')
  @ApiOperation({ summary: 'Conversations created vs closed per day' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getVolumeFlow(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getVolumeFlow(orgId, parseRange(from, to));
  }

  @Get('peak-hours')
  @ApiOperation({ summary: 'Conversation creation heatmap (day of week × hour)' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getPeakHours(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getPeakHours(orgId, parseRange(from, to));
  }

  @Get('messages-flow')
  @ApiOperation({ summary: 'Inbound vs outbound messages per day' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getMessagesFlow(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getMessagesFlow(orgId, parseRange(from, to));
  }

  @Get('bot-performance')
  @ApiOperation({ summary: 'Bot resolution vs human escalation breakdown' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  getBotPerformance(@Req() req: Request, @CurrentOrg('id') orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getBotPerformance(orgId, parseRange(from, to));
  }

  @Get('top-tags')
  @ApiOperation({ summary: 'Top tags / conversation reasons' })
  @ApiQuery({ name: 'from', required: false }) @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'limit', required: false })
  getTopTags(
    @Req() req: Request,
    @CurrentOrg('id') orgId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    requireApiKeyScope(req, 'dashboard:read');
    return this.service.getTopTags(orgId, parseRange(from, to), limit ? parseInt(limit, 10) : 5);
  }
}
