import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { BroadcastDeliveryTiming } from './broadcasts.service';

const CHANNEL_THROTTLE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class ChannelBroadcastThrottleService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ChannelBroadcastThrottleService.name);
  private redis?: Redis;

  private static readonly RESERVE_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local spacing = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local current = tonumber(redis.call("GET", key) or "0")
local reserved = current
if reserved < now then
  reserved = now
end
local next_available = reserved + spacing
redis.call("SET", key, next_available, "PX", ttl)
return reserved - now
`;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    this.redis = new Redis({
      host: this.config.get<string>('redis.host', 'localhost'),
      port: this.config.get<number>('redis.port', 6379),
      password: this.config.get<string>('redis.password') || undefined,
      family: 0,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });

    this.redis.on('error', (err) => {
      this.logger.warn(`Redis throttle unavailable: ${err.message}`);
    });
  }

  async onModuleDestroy() {
    await this.redis?.quit().catch(() => undefined);
  }

  async reserveDelays(
    channelId: string,
    count: number,
    timing: BroadcastDeliveryTiming,
  ) {
    if (!this.redis || count <= 0) return [];

    const delays: number[] = [];
    for (let index = 0; index < count; index += 1) {
      const spacingAfterMs = this.randomDelayMs(timing);
      delays.push(await this.reserveDelay(channelId, spacingAfterMs));
    }
    return delays;
  }

  private async reserveDelay(channelId: string, spacingAfterMs: number) {
    const redis = this.redis;
    if (!redis) return 0;

    const now = Date.now();
    const key = `broadcast:channel-throttle:${channelId}`;
    const ttl = Math.max(CHANNEL_THROTTLE_TTL_MS, spacingAfterMs * 10);
    const result = await redis.eval(
      ChannelBroadcastThrottleService.RESERVE_LUA,
      1,
      key,
      String(now),
      String(spacingAfterMs),
      String(ttl),
    );
    const delay = Number(result);
    return Number.isFinite(delay) && delay > 0 ? delay : 0;
  }

  private randomDelayMs(timing: BroadcastDeliveryTiming) {
    const min = Math.max(0, Math.floor(timing.minDelayMs));
    const max = Math.max(min, Math.floor(timing.maxDelayMs));
    if (max <= min) return min;
    return min + Math.floor(Math.random() * (max - min + 1));
  }
}
