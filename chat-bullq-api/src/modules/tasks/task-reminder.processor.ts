import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { CrmTaskStatus, NotificationType } from '@prisma/client';
import type { Job } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TASK_REMINDER_QUEUE } from './tasks.service';

interface TaskReminderJob {
  taskId: string;
  organizationId: string;
  dueAt: string;
}

@Processor(TASK_REMINDER_QUEUE)
export class TaskReminderProcessor extends WorkerHost {
  private readonly logger = new Logger(TaskReminderProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  async process(job: Job<TaskReminderJob>) {
    const { taskId, organizationId, dueAt } = job.data;
    const expectedDueAt = new Date(dueAt);
    if (!taskId || !organizationId || Number.isNaN(expectedDueAt.getTime())) {
      return { skipped: 'invalid_payload' };
    }

    const task = await this.prisma.crmTask.findFirst({
      where: { id: taskId, organizationId },
      select: {
        id: true,
        organizationId: true,
        title: true,
        dueAt: true,
        status: true,
        assignedToId: true,
        cardId: true,
        contactId: true,
        conversationId: true,
        card: { select: { title: true } },
        contact: { select: { name: true, phone: true } },
      },
    });

    if (!task) return { skipped: 'task_not_found' };
    if (task.status !== CrmTaskStatus.OPEN) return { skipped: 'not_open' };
    if (task.dueAt.getTime() !== expectedDueAt.getTime()) {
      return { skipped: 'due_at_changed' };
    }

    try {
      const overdue = task.dueAt.getTime() <= Date.now();
      const lead =
        task.card?.title ??
        task.contact?.name ??
        task.contact?.phone ??
        'Lead sem nome';

      await this.notifications.notify({
        recipientId: task.assignedToId,
        organizationId: task.organizationId,
        type: NotificationType.TASK_REMINDER,
        title: overdue ? 'Tarefa atrasada' : 'Tarefa chegando',
        body: `${task.title} - ${lead} - ${this.formatDate(task.dueAt)}`,
        data: {
          taskId: task.id,
          cardId: task.cardId,
          contactId: task.contactId,
          conversationId: task.conversationId,
          dueAt: task.dueAt.toISOString(),
        },
      });
      return { notified: true };
    } catch (err) {
      this.logger.error(
        `Task reminder delivery failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw err;
    }
  }

  private formatDate(date: Date) {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }
}
