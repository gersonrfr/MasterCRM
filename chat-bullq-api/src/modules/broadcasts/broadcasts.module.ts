import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module';
import { MessagingModule } from '../messaging/messaging.module';
import { BroadcastRecipientProcessor } from './broadcast-recipient.processor';
import { BroadcastsController } from './broadcasts.controller';
import { ChannelBroadcastThrottleService } from './channel-broadcast-throttle.service';
import { BROADCAST_QUEUE, BroadcastsService } from './broadcasts.service';

@Module({
  imports: [
    PrismaModule,
    MessagingModule,
    BullModule.registerQueue(
      { name: BROADCAST_QUEUE },
      { name: 'outbound-messages' },
    ),
  ],
  controllers: [BroadcastsController],
  providers: [
    BroadcastsService,
    BroadcastRecipientProcessor,
    ChannelBroadcastThrottleService,
  ],
  exports: [BroadcastsService],
})
export class BroadcastsModule {}
