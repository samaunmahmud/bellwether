import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Counter } from '../src/auth/counter';
import { createSignInLimits, SIGN_IN_LIMITS } from '../src/auth/signInLimits';
import { appError } from '../src/errors';
import { silentLogger } from '../src/logger';

const TOO_MANY = { extensions: { code: 'TOO_MANY_ATTEMPTS' } };
const WRONG = { extensions: { code: 'BAD_CREDENTIALS' } };
const wrong = async () => {
  throw appError('BAD_CREDENTIALS', 'Email or password is incorrect');
};
const right = async () => 'signed in';

describe('sign-in limits (A106)', () => {
  let now: Date;
  let limits: ReturnType<typeof createSignInLimits>;

  beforeEach(() => {
    now = new Date('2026-06-01T09:00:00Z');
    limits = createSignInLimits({ logger: silentLogger, now: () => now });
  });

  async function fail(times: number, email = 'ann@example.com', address = 'home') {
    for (let i = 0; i < times; i++)
      await expect(limits.logIn(email, address, wrong)).rejects.toMatchObject(WRONG);
  }

  it('stops after 5 wrong passwords, without checking a sixth, right or wrong', async () => {
    await fail(5);
    const attempt = vi.fn(right);
    await expect(limits.logIn(' ANN@example.com', 'home', attempt)).rejects.toMatchObject({
      message: 'Too many attempts. Try again in 15 minutes.',
      ...TOO_MANY,
    });
    expect(attempt).not.toHaveBeenCalled();
  });

  it('lets them try again when the 15 minutes are up', async () => {
    await fail(5);
    now = new Date(now.getTime() + 14 * 60_000 + 1000);
    await expect(limits.logIn('ann@example.com', 'home', right)).rejects.toThrow('in 1 minute.');
    now = new Date(now.getTime() + 60_000);
    await expect(limits.logIn('ann@example.com', 'home', right)).resolves.toBe('signed in');
  });

  it('forgets the wrong tries after a right one', async () => {
    await fail(4);
    await limits.logIn('ann@example.com', 'home', right);
    await fail(5);
  });

  it('never counts log-ins that worked', async () => {
    for (let i = 0; i < 100; i++) await limits.logIn('ann@example.com', 'home', right);
  });

  it('does not count a failure that was not a wrong password', async () => {
    const down = async () => {
      throw new Error('database down');
    };
    for (let i = 0; i < 10; i++)
      await expect(limits.logIn('ann@example.com', 'home', down)).rejects.toThrow('database down');
    await expect(limits.logIn('ann@example.com', 'home', right)).resolves.toBe('signed in');
  });

  it('does not let one address lock the owner out from theirs', async () => {
    await fail(5, 'ann@example.com', 'attacker');
    for (let i = 0; i < 200; i++)
      await expect(limits.logIn('ann@example.com', 'attacker', wrong)).rejects.toMatchObject(
        TOO_MANY,
      );
    await expect(limits.logIn('ann@example.com', 'home', right)).resolves.toBe('signed in');
  });

  it('stops one address trying many accounts', async () => {
    for (let i = 0; i < SIGN_IN_LIMITS.loginPerAddress.max; i++)
      await fail(1, `user${i}@example.com`, 'attacker');
    await expect(limits.logIn('last@example.com', 'attacker', wrong)).rejects.toMatchObject(
      TOO_MANY,
    );
  });

  it('stops many addresses guessing one account, until its password is reset', async () => {
    for (let i = 0; i < SIGN_IN_LIMITS.loginPerAccount.max; i++)
      await fail(1, 'ann@example.com', `bot${i}`);
    await expect(limits.logIn('ann@example.com', 'home', right)).rejects.toMatchObject(TOO_MANY);
    await limits.forgetFailures('ann@example.com', 'home');
    await expect(limits.logIn('ann@example.com', 'home', right)).resolves.toBe('signed in');
  });

  it('counts guesses sent at the same time before any is checked', async () => {
    const attempt = vi.fn(wrong);
    await Promise.allSettled(
      Array.from({ length: 20 }, () => limits.logIn('ann@example.com', 'home', attempt)),
    );
    expect(attempt).toHaveBeenCalledTimes(5);
  });

  it('keeps limiting in memory when the shared counter is down', async () => {
    const down = async () => {
      throw new Error('ECONNREFUSED');
    };
    const counter: Counter = { hit: down, release: down, clear: down };
    const warn = vi.fn();
    limits = createSignInLimits({ counter, logger: { ...silentLogger, warn }, now: () => now });
    await fail(5);
    await expect(limits.logIn('ann@example.com', 'home', right)).rejects.toMatchObject(TOO_MANY);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });

  it('keeps emails and addresses out of the counter keys', async () => {
    const keys: string[] = [];
    const counter: Counter = {
      hit: async (key) => (keys.push(key), { count: 1, resetSeconds: 60 }),
      release: async () => {},
      clear: async () => {},
    };
    limits = createSignInLimits({ counter, logger: silentLogger });
    await limits.logIn('ann@example.com', '203.0.113.9', right);
    expect(keys).toHaveLength(3);
    expect(keys.join()).not.toMatch(/ann|203\.0/);
  });
});
