import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { NotificationsModule } from '../notifications/notifications.module';
import { TaskReminderProcessor } from './task-reminder.processor';
import { TasksController } from './tasks.controller';
import { TASK_REMINDER_QUEUE, TasksService } from './tasks.service';

@Module({
  imports: [
    NotificationsModule,
    BullModule.registerQueue({ name: TASK_REMINDER_QUEUE }),
  ],
  controllers: [TasksController],
  providers: [TasksService, TaskReminderProcessor],
  exports: [TasksService],
})
export class TasksModule {}
