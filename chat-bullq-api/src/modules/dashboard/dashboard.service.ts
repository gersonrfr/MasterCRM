import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

export interface DateRange {
  from: Date;
  to: Date;
}

export interface SalesReportFilters {
  pipelineId?: string;
  stageId?: string;
  assignedToId?: string;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('inbound-messages') private readonly inboundQueue: Queue,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
    @InjectQueue('broadcasts') private readonly broadcastsQueue: Queue,
    @InjectQueue('automation-events') private readonly automationQueue: Queue,
    @InjectQueue('task-reminders') private readonly taskReminderQueue: Queue,
  ) {}

  async getOperationalHealth(organizationId: string) {
    const now = new Date();
    const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const staleWebhookCutoff = new Date(now.getTime() - 6 * 60 * 60 * 1000);

    const channels = await this.prisma.channel.findMany({
      where: { organizationId, deletedAt: null },
      select: { id: true, name: true, type: true, isActive: true, updatedAt: true },
      orderBy: { name: 'asc' },
    });
    const channelIds = channels.map((channel) => channel.id);

    const [
      recentWebhookEvents,
      failedWebhookEvents,
      activeBroadcasts,
      failedBroadcasts,
      openOverdueTasks,
      pendingTemplates,
      queueStatuses,
    ] = await Promise.all([
      this.prisma.webhookEvent.findMany({
        where: {
          receivedAt: { gte: since24h },
          channelId: { in: channelIds },
        },
        select: {
          channelId: true,
          status: true,
          receivedAt: true,
          errorMessage: true,
        },
        orderBy: { receivedAt: 'desc' },
        take: 500,
      }),
      this.prisma.webhookEvent.count({
        where: {
          receivedAt: { gte: since24h },
          status: { in: ['FAILED', 'UNROUTED'] },
          channelId: { in: channelIds },
        },
      }),
      this.prisma.broadcastCampaign.count({
        where: {
          organizationId,
          status: { in: ['QUEUED', 'RUNNING'] },
        },
      }),
      this.prisma.broadcastCampaign.count({
        where: {
          organizationId,
          status: 'FAILED',
          updatedAt: { gte: since24h },
        },
      }),
      this.prisma.crmTask.count({
        where: {
          organizationId,
          status: 'OPEN',
          dueAt: { lt: now },
        },
      }),
      this.prisma.whatsAppTemplate.count({
        where: {
          organizationId,
          status: { in: ['PENDING', 'IN_APPEAL'] },
        },
      }),
      this.getQueueHealth(),
    ]);

    const lastWebhookByChannel = new Map<
      string,
      { receivedAt: Date; status: string; errorMessage: string | null }
    >();
    const failedByChannel = new Map<string, number>();
    for (const event of recentWebhookEvents) {
      if (!event.channelId) continue;
      if (!lastWebhookByChannel.has(event.channelId)) {
        lastWebhookByChannel.set(event.channelId, {
          receivedAt: event.receivedAt,
          status: event.status,
          errorMessage: event.errorMessage,
        });
      }
      if (event.status === 'FAILED' || event.status === 'UNROUTED') {
        failedByChannel.set(
          event.channelId,
          (failedByChannel.get(event.channelId) ?? 0) + 1,
        );
      }
    }

    const channelStatuses = channels.map((channel) => {
      const lastWebhook = lastWebhookByChannel.get(channel.id) ?? null;
      const failures24h = failedByChannel.get(channel.id) ?? 0;
      const stale =
        channel.isActive &&
        (!lastWebhook || lastWebhook.receivedAt < staleWebhookCutoff);
      const status = !channel.isActive
        ? 'critical'
        : failures24h > 0 || stale
          ? 'warning'
          : 'ok';

      return {
        id: channel.id,
        name: channel.name,
        type: channel.type,
        isActive: channel.isActive,
        status,
        lastWebhookAt: lastWebhook?.receivedAt ?? null,
        lastWebhookStatus: lastWebhook?.status ?? null,
        failures24h,
      };
    });

    const queueIssues = queueStatuses.filter((queue) => queue.status !== 'ok');
    const criticalChannels = channelStatuses.filter(
      (channel) => channel.status === 'critical',
    ).length;
    const warningChannels = channelStatuses.filter(
      (channel) => channel.status === 'warning',
    ).length;

    const overallStatus =
      criticalChannels > 0 || queueStatuses.some((queue) => queue.status === 'critical')
        ? 'critical'
        : warningChannels > 0 ||
            queueIssues.length > 0 ||
            failedWebhookEvents > 0 ||
            openOverdueTasks > 0 ||
            failedBroadcasts > 0
          ? 'warning'
          : 'ok';

    return {
      status: overallStatus,
      generatedAt: now,
      summary: {
        activeChannels: channels.filter((channel) => channel.isActive).length,
        warningChannels,
        criticalChannels,
        failedWebhookEvents24h: failedWebhookEvents,
        activeBroadcasts,
        failedBroadcasts24h: failedBroadcasts,
        overdueTasks: openOverdueTasks,
        pendingTemplates,
        queueIssues: queueIssues.length,
      },
      channels: channelStatuses,
      queues: queueStatuses,
    };
  }

  async getSalesReport(
    organizationId: string,
    range: DateRange,
    filters: SalesReportFilters = {},
  ) {
    const now = new Date();
    const staleCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const baseWhere: Prisma.CardWhereInput = {
      organizationId,
      ...(filters.pipelineId ? { pipelineId: filters.pipelineId } : {}),
      ...(filters.stageId ? { stageId: filters.stageId } : {}),
      ...(filters.assignedToId
        ? filters.assignedToId === 'unassigned'
          ? { assignedToId: null }
          : { assignedToId: filters.assignedToId }
        : {}),
    };

    const cards = await this.prisma.card.findMany({
      where: {
        ...baseWhere,
        OR: [
          { status: 'OPEN' },
          {
            status: { in: ['WON', 'LOST'] },
            OR: [
              { closedAt: { gte: range.from, lte: range.to } },
              {
                closedAt: null,
                updatedAt: { gte: range.from, lte: range.to },
              },
            ],
          },
        ],
      },
      include: {
        pipeline: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true, order: true } },
        contact: { select: { id: true, name: true, phone: true } },
        assignedTo: { select: { id: true, name: true, avatarUrl: true } },
        tasks: {
          where: { status: 'OPEN' },
          select: { id: true, dueAt: true, status: true },
          orderBy: { dueAt: 'asc' },
        },
        items: {
          select: {
            unitAmountSnapshot: true,
            quantity: true,
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });

    const openCards = cards.filter((card) => card.status === 'OPEN');
    const wonCards = cards.filter((card) => card.status === 'WON');
    const lostCards = cards.filter((card) => card.status === 'LOST');
    const valueOf = (card: (typeof cards)[number]) => this.cardRevenueValue(card);
    const sum = (list: typeof cards) =>
      list.reduce((total, card) => total + valueOf(card), 0);

    const noNextTask = openCards.filter((card) => card.tasks.length === 0);
    const overdueTaskCards = openCards.filter((card) =>
      card.tasks.some((task) => task.dueAt < now),
    );
    const staleCards = openCards.filter((card) => card.updatedAt < staleCutoff);

    const stageMap = new Map<
      string,
      {
        pipelineId: string;
        pipelineName: string;
        stageId: string;
        stageName: string;
        order: number;
        open: number;
        won: number;
        lost: number;
        value: number;
        stale: number;
        withoutTask: number;
      }
    >();

    const agentMap = new Map<
      string,
      {
        agent: { id: string; name: string; avatarUrl: string | null };
        open: number;
        won: number;
        lost: number;
        openValue: number;
        wonValue: number;
        overdueTasks: number;
        withoutTask: number;
      }
    >();

    for (const card of cards) {
      const stageKey = card.stageId;
      if (!stageMap.has(stageKey)) {
        stageMap.set(stageKey, {
          pipelineId: card.pipelineId,
          pipelineName: card.pipeline.name,
          stageId: card.stageId,
          stageName: card.stage.name,
          order: card.stage.order,
          open: 0,
          won: 0,
          lost: 0,
          value: 0,
          stale: 0,
          withoutTask: 0,
        });
      }
      const stage = stageMap.get(stageKey)!;
      if (card.status === 'OPEN') {
        stage.open++;
        stage.value += valueOf(card);
        if (card.updatedAt < staleCutoff) stage.stale++;
        if (card.tasks.length === 0) stage.withoutTask++;
      }
      if (card.status === 'WON') stage.won++;
      if (card.status === 'LOST') stage.lost++;

      const agentId = card.assignedTo?.id ?? 'unassigned';
      if (!agentMap.has(agentId)) {
        agentMap.set(agentId, {
          agent: card.assignedTo ?? {
            id: 'unassigned',
            name: 'Sem responsável',
            avatarUrl: null,
          },
          open: 0,
          won: 0,
          lost: 0,
          openValue: 0,
          wonValue: 0,
          overdueTasks: 0,
          withoutTask: 0,
        });
      }
      const agent = agentMap.get(agentId)!;
      if (card.status === 'OPEN') {
        agent.open++;
        agent.openValue += valueOf(card);
        if (card.tasks.length === 0) agent.withoutTask++;
        agent.overdueTasks += card.tasks.filter((task) => task.dueAt < now).length;
      }
      if (card.status === 'WON') {
        agent.won++;
        agent.wonValue += valueOf(card);
      }
      if (card.status === 'LOST') agent.lost++;
    }

    const formatLead = (card: (typeof cards)[number]) => ({
      id: card.id,
      title: card.title,
      contactName: card.contact?.name ?? card.contact?.phone ?? 'Lead sem nome',
      pipelineId: card.pipelineId,
      pipelineName: card.pipeline.name,
      stageId: card.stageId,
      stageName: card.stage.name,
      assignedToId: card.assignedTo?.id ?? null,
      assignedToName: card.assignedTo?.name ?? null,
      value: valueOf(card),
      updatedAt: card.updatedAt,
      nextTaskAt: card.tasks[0]?.dueAt ?? null,
    });

    return {
      generatedAt: now,
      range: { from: range.from, to: range.to },
      filters,
      summary: {
        openCards: openCards.length,
        wonCards: wonCards.length,
        lostCards: lostCards.length,
        openValue: sum(openCards),
        wonValue: sum(wonCards),
        lostValue: sum(lostCards),
        winRate:
          wonCards.length + lostCards.length > 0
            ? Math.round((wonCards.length / (wonCards.length + lostCards.length)) * 100)
            : null,
        noNextTask: noNextTask.length,
        overdueTaskCards: overdueTaskCards.length,
        staleCards: staleCards.length,
      },
      stages: Array.from(stageMap.values()).sort((a, b) =>
        a.pipelineName.localeCompare(b.pipelineName) || a.order - b.order,
      ),
      agents: Array.from(agentMap.values()).sort(
        (a, b) => b.openValue + b.wonValue - (a.openValue + a.wonValue),
      ),
      openLeads: openCards.slice(0, 50).map(formatLead),
      noNextTask: noNextTask.slice(0, 10).map(formatLead),
      staleCards: staleCards.slice(0, 10).map(formatLead),
    };
  }

  async getOverview(organizationId: string, range: DateRange) {
    const where = { organizationId, createdAt: { gte: range.from, lte: range.to } };
    const prevFrom = new Date(range.from.getTime() - (range.to.getTime() - range.from.getTime()));
    const prevWhere = { organizationId, createdAt: { gte: prevFrom, lte: range.from } };

    const [
      totalConversations,
      prevTotal,
      openConversations,
      pendingConversations,
      waitingConversations,
      botConversations,
      stuckConversations,
      totalMessages,
      prevMessages,
      closedInPeriod,
      prevClosedInPeriod,
    ] = await this.prisma.$transaction([
      this.prisma.conversation.count({ where }),
      this.prisma.conversation.count({ where: prevWhere }),
      this.prisma.conversation.count({ where: { organizationId, status: 'OPEN' } }),
      this.prisma.conversation.count({ where: { organizationId, status: 'PENDING' } }),
      this.prisma.conversation.count({ where: { organizationId, status: 'WAITING' } }),
      this.prisma.conversation.count({ where: { organizationId, status: 'BOT' } }),
      this.prisma.conversation.count({
        where: { organizationId, isStuck: true, deletedAt: null },
      }),
      this.prisma.message.count({ where: { conversation: { organizationId }, createdAt: { gte: range.from, lte: range.to } } }),
      this.prisma.message.count({ where: { conversation: { organizationId }, createdAt: { gte: prevFrom, lte: range.from } } }),
      this.prisma.conversation.count({
        where: { organizationId, status: 'CLOSED', closedAt: { gte: range.from, lte: range.to } },
      }),
      this.prisma.conversation.count({
        where: { organizationId, status: 'CLOSED', closedAt: { gte: prevFrom, lte: range.from } },
      }),
    ]);

    const [avgFirstResponse, prevAvgFirstResponse] = await Promise.all([
      this.getAvgFirstResponseTime(organizationId, range),
      this.getAvgFirstResponseTime(organizationId, { from: prevFrom, to: range.from }),
    ]);
    const avgResolution = await this.getAvgResolutionTime(organizationId, range);
    const [slaCompliance, prevSlaCompliance] = await Promise.all([
      this.getSlaCompliance(organizationId, range),
      this.getSlaCompliance(organizationId, { from: prevFrom, to: range.from }),
    ]);

    const [closedNoReopen, csatAgg, prevCsatAgg] = await Promise.all([
      this.prisma.conversation.count({
        where: {
          organizationId, status: 'CLOSED',
          closedAt: { gte: range.from, lte: range.to },
          reopenedCount: 0,
        },
      }),
      this.prisma.conversationRating.aggregate({
        where: { organizationId, respondedAt: { gte: range.from, lte: range.to } },
        _avg: { score: true },
        _count: { _all: true },
      }),
      this.prisma.conversationRating.aggregate({
        where: { organizationId, respondedAt: { gte: prevFrom, lte: range.from } },
        _avg: { score: true },
      }),
    ]);

    const fcrPercent =
      closedInPeriod > 0 ? Math.round((closedNoReopen / closedInPeriod) * 100) : null;
    const csatScore = csatAgg._avg.score !== null ? Math.round(csatAgg._avg.score * 10) / 10 : null;
    const prevCsatScore = prevCsatAgg._avg.score;
    const csatTrend =
      csatScore !== null && prevCsatScore !== null
        ? Math.round((csatScore - prevCsatScore) * 10) / 10
        : 0;

    const activeConversations = openConversations + pendingConversations + waitingConversations;

    const resolutionRatePercent =
      totalConversations > 0 ? Math.round((closedInPeriod / totalConversations) * 100) : null;
    const prevResolutionRatePercent = prevTotal > 0 ? (prevClosedInPeriod / prevTotal) * 100 : null;

    return {
      activeConversations,
      activeBreakdown: {
        pending: pendingConversations,
        open: openConversations,
        waiting: waitingConversations,
        bot: botConversations,
      },
      stuckConversations,

      avgFirstResponseMinutes: avgFirstResponse,
      avgFirstResponseTrend:
        avgFirstResponse !== null && prevAvgFirstResponse !== null
          ? this.calcTrend(avgFirstResponse, prevAvgFirstResponse)
          : 0,

      slaCompliancePercent: slaCompliance,
      slaTrend:
        slaCompliance !== null && prevSlaCompliance !== null
          ? slaCompliance - prevSlaCompliance
          : 0,

      resolutionRatePercent,
      resolutionTrend:
        resolutionRatePercent !== null && prevResolutionRatePercent !== null
          ? Math.round(resolutionRatePercent - prevResolutionRatePercent)
          : 0,

      fcrPercent,
      csatScore,
      csatResponses: csatAgg._count._all,
      csatTrend,

      totalConversations,
      conversationsTrend: this.calcTrend(totalConversations, prevTotal),
      openConversations,
      pendingConversations,
      totalMessages,
      messagesTrend: this.calcTrend(totalMessages, prevMessages),
      avgResolutionMinutes: avgResolution,
    };
  }

  async getKpiSparklines(organizationId: string, range: DateRange) {
    const dept = await this.prisma.department.findFirst({
      where: { organizationId, isDefault: true },
      select: { slaFirstResponse: true },
    });
    const slaMinutes = dept?.slaFirstResponse ?? null;

    const conversations = await this.prisma.conversation.findMany({
      where: { organizationId, createdAt: { gte: range.from, lte: range.to } },
      select: { createdAt: true, firstResponseAt: true, closedAt: true, status: true },
    });

    const dayKeys = this.eachDay(range.from, range.to);
    const buckets = new Map<
      string,
      { created: number; closed: number; tmrSum: number; tmrCount: number; slaWithin: number; slaCount: number }
    >();
    for (const k of dayKeys) {
      buckets.set(k, { created: 0, closed: 0, tmrSum: 0, tmrCount: 0, slaWithin: 0, slaCount: 0 });
    }

    for (const c of conversations) {
      const k = c.createdAt.toISOString().slice(0, 10);
      const b = buckets.get(k);
      if (!b) continue;
      b.created++;
      if (c.firstResponseAt) {
        const minutes = (c.firstResponseAt.getTime() - c.createdAt.getTime()) / 60000;
        b.tmrSum += minutes;
        b.tmrCount++;
        if (slaMinutes !== null) {
          b.slaCount++;
          if (minutes <= slaMinutes) b.slaWithin++;
        }
      }
      if (c.status === 'CLOSED' && c.closedAt && c.closedAt >= range.from && c.closedAt <= range.to) {
        b.closed++;
      }
    }

    const active = dayKeys.map((d) => ({ date: d, value: buckets.get(d)!.created }));
    const firstResponse = dayKeys.map((d) => {
      const b = buckets.get(d)!;
      return { date: d, value: b.tmrCount > 0 ? Math.round(b.tmrSum / b.tmrCount) : 0 };
    });
    const sla = dayKeys.map((d) => {
      const b = buckets.get(d)!;
      return { date: d, value: b.slaCount > 0 ? Math.round((b.slaWithin / b.slaCount) * 100) : 0 };
    });
    const resolution = dayKeys.map((d) => {
      const b = buckets.get(d)!;
      return { date: d, value: b.created > 0 ? Math.round((b.closed / b.created) * 100) : 0 };
    });

    return { active, firstResponse, sla, resolution };
  }

  async getCsatBreakdown(organizationId: string, range: DateRange) {
    const [agg, ratings, recent] = await Promise.all([
      this.prisma.conversationRating.aggregate({
        where: { organizationId, respondedAt: { gte: range.from, lte: range.to } },
        _avg: { score: true },
        _count: { _all: true },
      }),
      this.prisma.conversationRating.groupBy({
        by: ['score'],
        where: { organizationId, respondedAt: { gte: range.from, lte: range.to } },
        _count: true,
      }),
      this.prisma.conversationRating.findMany({
        where: {
          organizationId,
          respondedAt: { gte: range.from, lte: range.to },
          comment: { not: null },
        },
        orderBy: { respondedAt: 'desc' },
        take: 5,
        select: {
          id: true, score: true, comment: true, respondedAt: true,
          conversation: { select: { contact: { select: { name: true } } } },
        },
      }),
    ]);

    const totalRequested = await this.prisma.conversationRating.count({
      where: { organizationId, requestedAt: { gte: range.from, lte: range.to } },
    });

    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const r of ratings) distribution[r.score] = r._count;

    return {
      avgScore: agg._avg.score !== null ? Math.round(agg._avg.score * 10) / 10 : null,
      totalResponses: agg._count._all,
      totalRequested,
      responseRate: totalRequested > 0
        ? Math.round((agg._count._all / totalRequested) * 100)
        : null,
      distribution,
      recentComments: recent.map((r) => ({
        id: r.id,
        score: r.score,
        comment: r.comment,
        respondedAt: r.respondedAt,
        contactName: r.conversation.contact.name,
      })),
    };
  }

  async getReopens(organizationId: string, range: DateRange) {
    const reopened = await this.prisma.conversation.findMany({
      where: {
        organizationId,
        reopenedCount: { gt: 0 },
        reopenedAt: { gte: range.from, lte: range.to },
      },
      select: {
        id: true,
        reopenedAt: true,
        reopenedCount: true,
        assignedTo: { select: { id: true, name: true } },
        contact: { select: { id: true, name: true } },
      },
    });

    const closedInPeriod = await this.prisma.conversation.count({
      where: { organizationId, status: 'CLOSED', closedAt: { gte: range.from, lte: range.to } },
    });

    const dayKeys = this.eachDay(range.from, range.to);
    const series = new Map<string, number>(dayKeys.map((d) => [d, 0]));
    for (const c of reopened) {
      if (!c.reopenedAt) continue;
      const k = c.reopenedAt.toISOString().slice(0, 10);
      if (series.has(k)) series.set(k, series.get(k)! + 1);
    }

    const totalReopens = reopened.reduce((s, r) => s + r.reopenedCount, 0);
    const reopenRate = closedInPeriod > 0
      ? Math.round((reopened.length / (closedInPeriod + reopened.length)) * 100)
      : null;

    return {
      totalReopens,
      uniqueConversationsReopened: reopened.length,
      reopenRate,
      series: dayKeys.map((d) => ({ date: d, value: series.get(d)! })),
      worstOffenders: reopened
        .sort((a, b) => b.reopenedCount - a.reopenedCount)
        .slice(0, 5)
        .map((c) => ({
          conversationId: c.id,
          contactName: c.contact.name,
          agentName: c.assignedTo?.name ?? null,
          reopenedCount: c.reopenedCount,
        })),
    };
  }

  private eachDay(from: Date, to: Date): string[] {
    const days: string[] = [];
    const cur = new Date(from);
    cur.setUTCHours(0, 0, 0, 0);
    const end = new Date(to);
    end.setUTCHours(0, 0, 0, 0);
    while (cur <= end) {
      days.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return days;
  }

  private cardRevenueValue(card: {
    valueOverride: unknown;
    value: unknown;
    items: Array<{ unitAmountSnapshot: unknown; quantity: number }>;
  }) {
    if (card.valueOverride !== null && card.valueOverride !== undefined) {
      return Number(card.valueOverride);
    }
    if (card.value !== null && card.value !== undefined) {
      return Number(card.value);
    }
    return card.items.reduce(
      (total, item) => total + Number(item.unitAmountSnapshot) * item.quantity,
      0,
    );
  }

  async getVolumeByDay(organizationId: string, range: DateRange) {
    const conversations = await this.prisma.conversation.findMany({
      where: { organizationId, createdAt: { gte: range.from, lte: range.to } },
      select: { createdAt: true },
    });

    const byDay = new Map<string, number>();
    for (const c of conversations) {
      const day = c.createdAt.toISOString().slice(0, 10);
      byDay.set(day, (byDay.get(day) || 0) + 1);
    }

    return Array.from(byDay.entries())
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async getVolumeByChannel(organizationId: string, range: DateRange) {
    const result = await this.prisma.conversation.groupBy({
      by: ['channelId'],
      where: { organizationId, createdAt: { gte: range.from, lte: range.to } },
      _count: true,
    });

    const channels = await this.prisma.channel.findMany({
      where: { organizationId },
      select: { id: true, name: true, type: true },
    });

    return result.map((r) => {
      const ch = channels.find((c) => c.id === r.channelId);
      return { channelId: r.channelId, channelName: ch?.name || 'Unknown', channelType: ch?.type, count: r._count };
    });
  }

  async getVolumeByStatus(organizationId: string) {
    const result = await this.prisma.conversation.groupBy({
      by: ['status'],
      where: { organizationId },
      _count: true,
    });
    return result.map((r) => ({ status: r.status, count: r._count }));
  }

  async getAgentPerformance(organizationId: string, range: DateRange) {
    const [conversations, currentLoadGroups] = await Promise.all([
      this.prisma.conversation.findMany({
        where: {
          organizationId,
          assignedToId: { not: null },
          createdAt: { gte: range.from, lte: range.to },
        },
        select: {
          assignedToId: true,
          status: true,
          firstResponseAt: true,
          closedAt: true,
          createdAt: true,
          assignedTo: { select: { id: true, name: true, avatarUrl: true } },
        },
      }),
      this.prisma.conversation.groupBy({
        by: ['assignedToId'],
        where: {
          organizationId,
          assignedToId: { not: null },
          status: { in: ['OPEN', 'PENDING', 'WAITING'] },
        },
        _count: true,
      }),
    ]);

    const currentLoad = new Map<string, number>();
    for (const g of currentLoadGroups) {
      if (g.assignedToId) currentLoad.set(g.assignedToId, g._count);
    }

    const agentMap = new Map<string, {
      agent: { id: string; name: string; avatarUrl: string | null };
      total: number;
      closed: number;
      responseTimes: number[];
      resolutionTimes: number[];
    }>();

    for (const c of conversations) {
      if (!c.assignedToId || !c.assignedTo) continue;
      if (!agentMap.has(c.assignedToId)) {
        agentMap.set(c.assignedToId, {
          agent: c.assignedTo, total: 0, closed: 0, responseTimes: [], resolutionTimes: [],
        });
      }
      const a = agentMap.get(c.assignedToId)!;
      a.total++;
      if (c.status === 'CLOSED') {
        a.closed++;
        if (c.closedAt) {
          a.resolutionTimes.push((c.closedAt.getTime() - c.createdAt.getTime()) / 60000);
        }
      }
      if (c.firstResponseAt) {
        a.responseTimes.push((c.firstResponseAt.getTime() - c.createdAt.getTime()) / 60000);
      }
    }

    return Array.from(agentMap.values()).map((a) => ({
      agent: a.agent,
      totalConversations: a.total,
      closedConversations: a.closed,
      activeConversations: currentLoad.get(a.agent.id) ?? 0,
      resolutionRate: a.total > 0 ? Math.round((a.closed / a.total) * 100) : 0,
      avgFirstResponseMinutes: a.responseTimes.length
        ? Math.round(a.responseTimes.reduce((s, v) => s + v, 0) / a.responseTimes.length)
        : null,
      avgResolutionMinutes: a.resolutionTimes.length
        ? Math.round(a.resolutionTimes.reduce((s, v) => s + v, 0) / a.resolutionTimes.length)
        : null,
    }));
  }

  async getVolumeFlow(organizationId: string, range: DateRange) {
    const conversations = await this.prisma.conversation.findMany({
      where: {
        organizationId,
        OR: [
          { createdAt: { gte: range.from, lte: range.to } },
          { closedAt: { gte: range.from, lte: range.to } },
        ],
      },
      select: { createdAt: true, closedAt: true },
    });

    const dayKeys = this.eachDay(range.from, range.to);
    const buckets = new Map<string, { created: number; closed: number }>();
    for (const k of dayKeys) buckets.set(k, { created: 0, closed: 0 });

    for (const c of conversations) {
      const ck = c.createdAt.toISOString().slice(0, 10);
      if (buckets.has(ck)) buckets.get(ck)!.created++;
      if (c.closedAt) {
        const dk = c.closedAt.toISOString().slice(0, 10);
        if (buckets.has(dk)) buckets.get(dk)!.closed++;
      }
    }

    return dayKeys.map((d) => ({ date: d, ...buckets.get(d)! }));
  }

  async getPeakHours(organizationId: string, range: DateRange) {
    const conversations = await this.prisma.conversation.findMany({
      where: { organizationId, createdAt: { gte: range.from, lte: range.to } },
      select: { createdAt: true },
    });

    const matrix: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0));
    let max = 0;
    for (const c of conversations) {
      const dow = c.createdAt.getUTCDay();
      const hour = c.createdAt.getUTCHours();
      matrix[dow][hour]++;
      if (matrix[dow][hour] > max) max = matrix[dow][hour];
    }
    return { matrix, max };
  }

  async getMessagesFlow(organizationId: string, range: DateRange) {
    const messages = await this.prisma.message.findMany({
      where: {
        conversation: { organizationId },
        createdAt: { gte: range.from, lte: range.to },
      },
      select: { createdAt: true, direction: true },
    });

    const dayKeys = this.eachDay(range.from, range.to);
    const buckets = new Map<string, { inbound: number; outbound: number }>();
    for (const k of dayKeys) buckets.set(k, { inbound: 0, outbound: 0 });

    for (const m of messages) {
      const k = m.createdAt.toISOString().slice(0, 10);
      const b = buckets.get(k);
      if (!b) continue;
      if (m.direction === 'INBOUND') b.inbound++;
      else b.outbound++;
    }

    return dayKeys.map((d) => ({ date: d, ...buckets.get(d)! }));
  }

  async getBotPerformance(organizationId: string, range: DateRange) {
    const conversations = await this.prisma.conversation.findMany({
      where: { organizationId, createdAt: { gte: range.from, lte: range.to } },
      select: { status: true, assignedToId: true, closedAt: true },
    });

    let botResolved = 0;
    let humanHandled = 0;
    let inFlight = 0;

    for (const c of conversations) {
      if (c.assignedToId) {
        humanHandled++;
      } else if (c.status === 'CLOSED' && c.closedAt) {
        botResolved++;
      } else {
        inFlight++;
      }
    }

    const total = conversations.length;
    const totalCompleted = botResolved + humanHandled;

    return {
      botResolved,
      humanHandled,
      inFlight,
      total,
      botResolutionRate: totalCompleted > 0 ? Math.round((botResolved / totalCompleted) * 100) : null,
      escalationRate: totalCompleted > 0 ? Math.round((humanHandled / totalCompleted) * 100) : null,
    };
  }

  async getTopTags(organizationId: string, range: DateRange, limit = 5) {
    const tagged = await this.prisma.conversationTag.findMany({
      where: {
        conversation: {
          organizationId,
          createdAt: { gte: range.from, lte: range.to },
        },
      },
      select: { tag: { select: { id: true, name: true, color: true } } },
    });

    const counts = new Map<string, { id: string; name: string; color: string; count: number }>();
    for (const t of tagged) {
      const k = t.tag.id;
      if (!counts.has(k)) counts.set(k, { id: t.tag.id, name: t.tag.name, color: t.tag.color, count: 0 });
      counts.get(k)!.count++;
    }

    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  private async getAvgFirstResponseTime(organizationId: string, range: DateRange): Promise<number | null> {
    const convs = await this.prisma.conversation.findMany({
      where: {
        organizationId,
        firstResponseAt: { not: null },
        createdAt: { gte: range.from, lte: range.to },
      },
      select: { createdAt: true, firstResponseAt: true },
    });
    if (convs.length === 0) return null;
    const total = convs.reduce((s, c) => s + (c.firstResponseAt!.getTime() - c.createdAt.getTime()), 0);
    return Math.round(total / convs.length / 60000);
  }

  private async getAvgResolutionTime(organizationId: string, range: DateRange): Promise<number | null> {
    const convs = await this.prisma.conversation.findMany({
      where: {
        organizationId,
        closedAt: { not: null },
        createdAt: { gte: range.from, lte: range.to },
      },
      select: { createdAt: true, closedAt: true },
    });
    if (convs.length === 0) return null;
    const total = convs.reduce((s, c) => s + (c.closedAt!.getTime() - c.createdAt.getTime()), 0);
    return Math.round(total / convs.length / 60000);
  }

  private async getSlaCompliance(organizationId: string, range: DateRange): Promise<number | null> {
    const dept = await this.prisma.department.findFirst({
      where: { organizationId, isDefault: true },
      select: { slaFirstResponse: true },
    });
    if (!dept?.slaFirstResponse) return null;

    const slaMinutes = dept.slaFirstResponse;
    const convs = await this.prisma.conversation.findMany({
      where: {
        organizationId,
        firstResponseAt: { not: null },
        createdAt: { gte: range.from, lte: range.to },
      },
      select: { createdAt: true, firstResponseAt: true },
    });
    if (convs.length === 0) return null;

    const withinSla = convs.filter(
      (c) => (c.firstResponseAt!.getTime() - c.createdAt.getTime()) / 60000 <= slaMinutes,
    ).length;

    return Math.round((withinSla / convs.length) * 100);
  }

  private calcTrend(current: number, previous: number): number {
    if (previous === 0) return current > 0 ? 100 : 0;
    return Math.round(((current - previous) / previous) * 100);
  }

  private async getQueueHealth() {
    const queues = [
      { key: 'inbound', label: 'Entrada', queue: this.inboundQueue },
      { key: 'outbound', label: 'Saída', queue: this.outboundQueue },
      { key: 'broadcasts', label: 'Broadcasts', queue: this.broadcastsQueue },
      { key: 'automations', label: 'Automações', queue: this.automationQueue },
      { key: 'tasks', label: 'Lembretes', queue: this.taskReminderQueue },
    ];

    return Promise.all(
      queues.map(async ({ key, label, queue }) => {
        try {
          const [counts, paused] = await Promise.all([
            queue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
            queue.isPaused(),
          ]);
          const failed = counts.failed ?? 0;
          const waiting = counts.waiting ?? 0;
          const active = counts.active ?? 0;
          const delayed = counts.delayed ?? 0;
          const status = paused || failed >= 25 ? 'critical' : failed > 0 ? 'warning' : 'ok';
          return {
            key,
            label,
            status,
            waiting,
            active,
            delayed,
            failed,
            paused,
          };
        } catch (err) {
          return {
            key,
            label,
            status: 'critical',
            waiting: 0,
            active: 0,
            delayed: 0,
            failed: 0,
            paused: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    );
  }
}
