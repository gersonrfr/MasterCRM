import { Module } from '@nestjs/common';
import { EvolutionContactEnricherService } from './evolution-contact-enricher.service';
import { EvolutionHttpClient } from './evolution.http-client';
import { EvolutionInboundAdapter } from './evolution.inbound-adapter';
import { EvolutionMessageMapper } from './evolution.message-mapper';
import { EvolutionOutboundAdapter } from './evolution.outbound-adapter';
import { EvolutionSyncAdapter } from './evolution.sync-adapter';

@Module({
  providers: [
    EvolutionInboundAdapter,
    EvolutionOutboundAdapter,
    EvolutionMessageMapper,
    EvolutionHttpClient,
    EvolutionSyncAdapter,
    EvolutionContactEnricherService,
  ],
  exports: [
    EvolutionInboundAdapter,
    EvolutionOutboundAdapter,
    EvolutionHttpClient,
    EvolutionSyncAdapter,
    EvolutionContactEnricherService,
  ],
})
export class EvolutionModule {}
