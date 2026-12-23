import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createRedisCounter, MemoryCounter, type Counter } from '../src/auth/counter';

/** Behaviour both counters must share. */
function counterContract(counter: Counter) {
  const newKey = () => `test:${randomUUID()}`;

  it('counts each key on its own and says when the window ends', async () => {
    const [a, b] = [newKey(), newKey()];
    expect((await counter.hit(a, 60)).count).toBe(1);
    const second = await counter.hit(a, 60);
    expect(second.count).toBe(2);
    expect(second.resetSeconds).toBeGreaterThan(50);
    expect(second.resetSeconds).toBeLessThanOrEqual(60);
    expect((await counter.hit(b, 60)).count).toBe(1);
  });

  it('takes a hit back, but never below zero', async () => {
    const key = newKey();
    await counter.release(key);
    await counter.hit(key, 60);
    await counter.release(key);
    await counter.release(key);
    expect((await counter.hit(key, 60)).count).toBe(1);
  });

  it('starts again after a clear', async () => {
    const key = newKey();
    await counter.hit(key, 60);
    await counter.hit(key, 60);
    await counter.clear(key);
    expect((await counter.hit(key, 60)).count).toBe(1);
  });

  it('counts hits sent at the same moment separately', async () => {
    const key = newKey();
    const hits = await Promise.all(Array.from({ length: 10 }, () => counter.hit(key, 60)));
    expect(hits.map((h) => h.count).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
}

describe('MemoryCounter', () => {
  counterContract(new MemoryCounter());

  it('starts again when the window ends, however many hits came late in it', async () => {
    let now = 0;
    const counter = new MemoryCounter(() => now);
    await counter.hit('k', 60);
    now = 59_000;
    expect(await counter.hit('k', 60)).toEqual({ count: 2, resetSeconds: 1 });
    now = 60_000;
    expect(await counter.hit('k', 60)).toEqual({ count: 1, resetSeconds: 60 });
  });
});

// Only when a Redis is available, like the Postgres repository tests.
const testRedisUrl = process.env.TEST_REDIS_URL;
describe.skipIf(!testRedisUrl)('Redis counter', () => {
  const counter = createRedisCounter(testRedisUrl ?? 'redis://unused');
  afterAll(() => counter.close());
  counterContract(counter);

  it('counts every hit when the first ones arrive together, before it has connected', async () => {
    const fresh = createRedisCounter(testRedisUrl ?? 'redis://unused');
    const key = `test:${randomUUID()}`;
    const hits = await Promise.all(Array.from({ length: 5 }, () => fresh.hit(key, 60)));
    expect(hits.map((h) => h.count).sort()).toEqual([1, 2, 3, 4, 5]);
    fresh.close();
  });
});
