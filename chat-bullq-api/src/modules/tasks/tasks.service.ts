import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { type CrmTask, CrmTaskStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  CreateTaskDto,
  ListTasksQueryDto,
  UpdateTaskDto,
} from './dto/task.dto';

const TASK_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
} satisfies Prisma.UserSelect;

const TASK_INCLUDE = {
  assignedTo: { select: TASK_USER_SELECT },
  createdBy: { select: TASK_USER_SELECT },
  contact: { select: { id: true, name: true, phone: true, avatarUrl: true } },
  conversation: {
    select: {
      id: true,
      status: true,
      channelId: true,
      channel: { select: { id: true, name: true, type: true } },
    },
  },
  card: {
    select: {
      id: true,
      title: true,
      pipelineId: true,
      stageId: true,
      status: true,
      value: true,
      currency: true,
      contact: { select: { id: true, name: true, phone: true, avatarUrl: true } },
      pipeline: { select: { id: true, name: true, color: true, icon: true } },
      stage: { select: { id: true, name: true, color: true, type: true } },
    },
  },
} satisfies Prisma.CrmTaskInclude;

export const TASK_REMINDER_QUEUE = 'task-reminders';
const DEFAULT_TASK_REMINDER_MINUTES_BEFORE = 15;
const MAX_TASK_LIST_LIMIT = 200;

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    @InjectQueue(TASK_REMINDER_QUEUE) private readonly taskReminderQueue: Queue,
  ) {}

  async list(
    organizationId: string,
    actorId: string,
    query: ListTasksQueryDto,
  ) {
    const where = await this.buildListWhere(organizationId, actorId, query);
    return this.prisma.crmTask.findMany({
      where,
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
      take: this.normalizeLimit(query.limit),
      include: TASK_INCLUDE,
    });
  }

  async dashboard(
    organizationId: string,
    actorId: string,
    query: Pick<ListTasksQueryDto, 'mine'> = {},
  ) {
    const { start, end } = await this.getTodayWindow(organizationId);
    const base: Prisma.CrmTaskWhereInput = {
      organizationId,
      status: CrmTaskStatus.OPEN,
      ...(query.mine === 'true' ? { assignedToId: actorId } : {}),
    };

    const [overdue, today, upcoming, overdueCount, todayCount, upcomingCount] =
      await this.prisma.$transaction([
        this.prisma.crmTask.findMany({
          where: { ...base, dueAt: { lt: start } },
          orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
          take: 12,
          include: TASK_INCLUDE,
        }),
        this.prisma.crmTask.findMany({
          where: { ...base, dueAt: { gte: start, lt: end } },
          orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
          take: 20,
          include: TASK_INCLUDE,
        }),
        this.prisma.crmTask.findMany({
          where: { ...base, dueAt: { gte: end } },
          orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
          take: 12,
          include: TASK_INCLUDE,
        }),
        this.prisma.crmTask.count({ where: { ...base, dueAt: { lt: start } } }),
        this.prisma.crmTask.count({
          where: { ...base, dueAt: { gte: start, lt: end } },
        }),
        this.prisma.crmTask.count({ where: { ...base, dueAt: { gte: end } } }),
      ]);

    return {
      overdue,
      today,
      upcoming,
      counts: {
        overdue: overdueCount,
        today: todayCount,
        upcoming: upcomingCount,
      },
      window: {
        start: start.toISOString(),
        end: end.toISOString(),
      },
    };
  }

  async create(organizationId: string, actorId: string, dto: CreateTaskDto) {
    const title = dto.title.trim();
    if (!title) {
      throw new BadRequestException('title e obrigatorio');
    }

    const card = await this.prisma.card.findUnique({
      where: { id: dto.cardId },
      select: {
        id: true,
        organizationId: true,
        contactId: true,
        conversationId: true,
      },
    });
    if (!card || card.organizationId !== organizationId) {
      throw new BadRequestException('cardId invalido para esta organizacao');
    }

    const assignedToId = await this.resolveMemberUserId(
      organizationId,
      dto.assignedToId,
    );
    const dueAt = this.parseDate(dto.dueAt, 'dueAt');

    const task = await this.prisma.crmTask.create({
      data: {
        organizationId,
        cardId: card.id,
        contactId: card.contactId,
        conversationId: card.conversationId,
        title,
        description: dto.description?.trim() || null,
        dueAt,
        assignedToId,
        createdById: actorId,
        priority: dto.priority ?? 'MEDIUM',
      },
      include: TASK_INCLUDE,
    });

    this.realtime.emitToOrg(organizationId, 'task:created', { task });
    await this.scheduleReminder(task);
    return task;
  }

  async update(
    taskId: string,
    organizationId: string,
    dto: UpdateTaskDto,
  ) {
    await this.assertTask(taskId, organizationId);

    const title =
      dto.title !== undefined ? this.normalizeTitle(dto.title) : undefined;
    const data: Prisma.CrmTaskUncheckedUpdateInput = {
      ...(title !== undefined ? { title } : {}),
      ...(dto.description !== undefined
        ? { description: dto.description?.trim() || null }
        : {}),
      ...(dto.dueAt !== undefined
        ? { dueAt: this.parseDate(dto.dueAt, 'dueAt') }
        : {}),
      ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
    };

    if (dto.assignedToId !== undefined) {
      data.assignedToId = await this.resolveMemberUserId(
        organizationId,
        dto.assignedToId,
      );
    }

    if (dto.status !== undefined) {
      Object.assign(data, this.statusPatch(dto.status));
    }

    const task = await this.prisma.crmTask.update({
      where: { id: taskId },
      data,
      include: TASK_INCLUDE,
    });

    this.realtime.emitToOrg(organizationId, 'task:updated', { task });
    await this.scheduleReminder(task);
    return task;
  }

  async complete(taskId: string, organizationId: string) {
    return this.update(taskId, organizationId, { status: 'DONE' });
  }

  async cancel(taskId: string, organizationId: string) {
    return this.update(taskId, organizationId, { status: 'CANCELED' });
  }

  async remove(taskId: string, organizationId: string) {
    const task = await this.assertTask(taskId, organizationId);
    await this.prisma.crmTask.delete({ where: { id: taskId } });
    this.realtime.emitToOrg(organizationId, 'task:deleted', {
      taskId,
      cardId: task.cardId,
    });
  }

  private async buildListWhere(
    organizationId: string,
    actorId: string,
    query: ListTasksQueryDto,
  ): Promise<Prisma.CrmTaskWhereInput> {
    const where: Prisma.CrmTaskWhereInput = { organizationId };

    if (query.status && query.status !== 'ALL') {
      where.status = query.status as CrmTaskStatus;
    } else if (!query.status) {
      where.status = CrmTaskStatus.OPEN;
    }

    if (query.cardId) {
      where.cardId = query.cardId;
    }

    if (query.priority) {
      where.priority = query.priority;
    }

    if (query.pipelineId || query.stageId) {
      where.card = {
        ...(query.pipelineId ? { pipelineId: query.pipelineId } : {}),
        ...(query.stageId ? { stageId: query.stageId } : {}),
      };
    }

    if (query.mine === 'true') {
      where.assignedToId = actorId;
    } else if (query.assignedToId) {
      where.assignedToId = await this.resolveMemberUserId(
        organizationId,
        query.assignedToId,
      );
    }

    if (query.bucket) {
      const { start, end } = await this.getTodayWindow(organizationId);
      if (query.bucket === 'overdue') where.dueAt = { lt: start };
      if (query.bucket === 'today') where.dueAt = { gte: start, lt: end };
      if (query.bucket === 'upcoming') where.dueAt = { gte: end };
    }

    if (query.from || query.to) {
      where.dueAt = {
        ...(typeof where.dueAt === 'object' && !Array.isArray(where.dueAt)
          ? where.dueAt
          : {}),
        ...(query.from ? { gte: this.parseDate(query.from, 'from') } : {}),
        ...(query.to ? { lte: this.parseDate(query.to, 'to') } : {}),
      };
    }

    return where;
  }

  private async assertTask(taskId: string, organizationId: string) {
    const task = await this.prisma.crmTask.findUnique({
      where: { id: taskId },
      select: { id: true, organizationId: true, cardId: true },
    });
    if (!task || task.organizationId !== organizationId) {
      throw new NotFoundException('Task not found');
    }
    return task;
  }

  private async resolveMemberUserId(
    organizationId: string,
    memberIdOrUserId: string,
  ) {
    const membership = await this.prisma.userOrganization.findFirst({
      where: {
        organizationId,
        OR: [{ id: memberIdOrUserId }, { userId: memberIdOrUserId }],
      },
      select: { userId: true },
    });
    if (!membership) {
      throw new BadRequestException('Responsavel nao pertence a organizacao');
    }
    return membership.userId;
  }

  private statusPatch(status: 'OPEN' | 'DONE' | 'CANCELED') {
    if (status === 'DONE') {
      return {
        status: CrmTaskStatus.DONE,
        completedAt: new Date(),
        canceledAt: null,
      };
    }
    if (status === 'CANCELED') {
      return {
        status: CrmTaskStatus.CANCELED,
        completedAt: null,
        canceledAt: new Date(),
      };
    }
    return {
      status: CrmTaskStatus.OPEN,
      completedAt: null,
      canceledAt: null,
    };
  }

  private parseDate(value: string, field: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`${field} invalido`);
    }
    return date;
  }

  private normalizeTitle(value: string) {
    const title = value.trim();
    if (!title) {
      throw new BadRequestException('title e obrigatorio');
    }
    return title;
  }

  private normalizeLimit(limit?: number) {
    const parsed = Number(limit ?? 100);
    if (!Number.isFinite(parsed) || parsed < 1) return 100;
    return Math.min(MAX_TASK_LIST_LIMIT, Math.floor(parsed));
  }

  private async scheduleReminder(
    task: Pick<CrmTask, 'id' | 'organizationId' | 'dueAt' | 'status'>,
  ) {
    if (task.status !== CrmTaskStatus.OPEN) return;

    const minutesBefore = this.reminderMinutesBefore();
    const delay = Math.max(
      0,
      task.dueAt.getTime() - minutesBefore * 60_000 - Date.now(),
    );

    try {
      await this.taskReminderQueue.add(
        'task-reminder',
        {
          taskId: task.id,
          organizationId: task.organizationId,
          dueAt: task.dueAt.toISOString(),
        },
        {
          jobId: `task-reminder:${task.id}:${task.dueAt.getTime()}`,
          delay,
          attempts: 3,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: { age: 86_400, count: 10_000 },
          removeOnFail: { age: 7 * 86_400, count: 10_000 },
        },
      );
    } catch (err) {
      this.logger.warn(
        `Task reminder schedule failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private reminderMinutesBefore() {
    const configured = Number(process.env.TASK_REMINDER_MINUTES_BEFORE);
    if (!Number.isFinite(configured) || configured < 0) {
      return DEFAULT_TASK_REMINDER_MINUTES_BEFORE;
    }
    return Math.min(24 * 60, Math.floor(configured));
  }

  private async getTodayWindow(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { aiTimezone: true },
    });
    const timeZone = this.safeTimeZone(org?.aiTimezone);
    const now = new Date();
    const today = this.getZonedDateParts(now, timeZone);
    const tomorrow = new Date(
      Date.UTC(today.year, today.month - 1, today.day + 1),
    );
    const tomorrowParts = {
      year: tomorrow.getUTCFullYear(),
      month: tomorrow.getUTCMonth() + 1,
      day: tomorrow.getUTCDate(),
    };

    return {
      start: this.zonedMidnightToUtc(today.year, today.month, today.day, timeZone),
      end: this.zonedMidnightToUtc(
        tomorrowParts.year,
        tomorrowParts.month,
        tomorrowParts.day,
        timeZone,
      ),
    };
  }

  private safeTimeZone(timeZone?: string | null) {
    const fallback = 'America/Sao_Paulo';
    try {
      new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone || fallback,
      }).format(new Date());
      return timeZone || fallback;
    } catch {
      return fallback;
    }
  }

  private getZonedDateParts(date: Date, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
    };
  }

  private getZonedDateTimeParts(date: Date, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour: Number(map.hour === '24' ? '0' : map.hour),
      minute: Number(map.minute),
      second: Number(map.second),
    };
  }

  private getTimeZoneOffsetMs(date: Date, timeZone: string) {
    const parts = this.getZonedDateTimeParts(date, timeZone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    return asUtc - date.getTime();
  }

  private zonedMidnightToUtc(
    year: number,
    month: number,
    day: number,
    timeZone: string,
  ) {
    const guess = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
    const offset = this.getTimeZoneOffsetMs(guess, timeZone);
    return new Date(guess.getTime() - offset);
  }
}
