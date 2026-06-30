import { Injectable, Logger } from '@nestjs/common';
import { Channel } from '@prisma/client';
import { PrismaService } from '../../../../database/prisma.service';
import { EvolutionHttpClient } from './evolution.http-client';

@Injectable()
export class EvolutionContactEnricherService {
  private readonly logger = new Logger(EvolutionContactEnricherService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly httpClient: EvolutionHttpClient,
  ) {}

  async enrich(channel: Channel, externalContactId: string): Promise<void> {
    try {
      const contactChannel = await this.prisma.contactChannel.findUnique({
        where: {
          uq_contact_channel_external: {
            channelId: channel.id,
            externalId: externalContactId,
          },
        },
        include: { contact: true },
      });
      if (!contactChannel) return;
      if (contactChannel.contact.avatarUrl) return;

      const profile = await this.httpClient.fetchProfilePicture(
        channel,
        externalContactId,
      );
      const avatarUrl: string | undefined =
        profile?.profilePictureUrl || profile?.picture || profile?.url || undefined;
      if (!avatarUrl) return;

      if (avatarUrl !== contactChannel.profileAvatarUrl) {
        await this.prisma.contactChannel.update({
          where: { id: contactChannel.id },
          data: { profileAvatarUrl: avatarUrl },
        });
      }

      if (!contactChannel.contact.avatarUrl) {
        await this.prisma.contact.update({
          where: { id: contactChannel.contactId },
          data: { avatarUrl },
        });
      }

      this.logger.log(`Evolution contact enriched: ${externalContactId} + avatar`);
    } catch (err: any) {
      this.logger.warn(
        `Evolution contact enrichment failed for ${externalContactId}: ${err.message}`,
      );
    }
  }
}
