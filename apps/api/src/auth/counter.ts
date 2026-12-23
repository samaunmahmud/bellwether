import { Redis } from 'ioredis';

export interface Hit {
  /** Hits in the current window, including this one. */
  count: number;
  /** Seconds until the window ends and the count starts again. */
  resetSeconds: number;
}

/** Counts events per key in a fixed window that starts with the first hit. */
export interface Counter {
  hit(key: string, windowSeconds: number): Promise<Hit>;
  /** Takes one hit back. */
  release(key: string): Promise<void>;
  clear(key: string): Promise<void>;
}

const PRUNE_ABOVE = 10_000;

/** Counts in this process only: used in tests, without REDIS_URL, and while Redis is down. */
export class MemoryCounter implements Counter {
  private windows = new Map<string, { count: number; endsAt: number }>();

  constructor(private now: () => number = Date.now) {}

  async hit(key: string, windowSeconds: number) {
    const now = this.now();
    if (this.windows.size > PRUNE_ABOVE) {
      for (const [k, w] of this.windows) if (w.endsAt <= now) this.windows.delete(k);
    }
    let window = this.windows.get(key);
    if (!window || window.endsAt <= now) {
      window = { count: 0, endsAt: now + windowSeconds * 1000 };
      this.windows.set(key, window);
    }
    window.count += 1;
    return { count: window.count, resetSeconds: Math.ceil((window.endsAt - now) / 1000) };
  }

  async release(key: string) {
    const window = this.windows.get(key);
    if (window && window.count > 0) window.count -= 1;
  }

  async clear(key: string) {
    this.windows.delete(key);
  }
}

// Scripts run as one step in Redis, so a key can't be left counting without an expiry.
const HIT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}`;
const RELEASE = `
if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then redis.call('DECR', KEYS[1]) end
return 0`;

/** Shared by every copy of the API, and kept across restarts. */
export function createRedisCounter(url: string): Counter & { close(): void } {
  const redis = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  // Failed calls are reported to the caller; without a listener ioredis also prints every retry.
  redis.on('error', () => {});
  // Shared, so calls that arrive while the first one is still connecting wait for it instead of failing.
  let connecting: Promise<void> | undefined;
  const ready = async () => {
    if (redis.status === 'wait') connecting = redis.connect();
    if (redis.status !== 'ready') await connecting;
  };
  return {
    async hit(key, windowSeconds) {
      await ready();
      const [count, resetSeconds] = (await redis.eval(HIT, 1, key, windowSeconds)) as [
        number,
        number,
      ];
      return { count, resetSeconds };
    },
    async release(key) {
      await ready();
      await redis.eval(RELEASE, 1, key);
    },
    async clear(key) {
      await ready();
      await redis.del(key);
    },
    close: () => redis.disconnect(),
  };
}
