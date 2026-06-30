import { Module } from '@nestjs/common';
import { PublicMeController } from './controllers/public-me.controller';
import { PublicDashboardController } from './controllers/public-dashboard.controller';
import { PublicTasksController } from './controllers/public-tasks.controller';
import { PublicBroadcastsController } from './controllers/public-broadcasts.controller';
import { PublicLookupsController } from './controllers/public-lookups.controller';
import { PublicWhatsAppTemplatesController } from './controllers/public-whatsapp-templates.controller';
import { DashboardModule } from '../dashboard/dashboard.module';
import { AuthModule } from '../auth/auth.module';
import { TasksModule } from '../tasks/tasks.module';
import { BroadcastsModule } from '../broadcasts/broadcasts.module';
import { ChannelHubModule } from '../channel-hub/channel-hub.module';

@Module({
  imports: [
    AuthModule,
    DashboardModule,
    TasksModule,
    BroadcastsModule,
    ChannelHubModule,
  ],
  controllers: [
    PublicMeController,
    PublicDashboardController,
    PublicTasksController,
    PublicBroadcastsController,
    PublicLookupsController,
    PublicWhatsAppTemplatesController,
  ],
})
export class PublicApiModule {}
