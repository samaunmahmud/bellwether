import { createHash } from 'node:crypto';
import { appError } from '../errors';
import type { Logger } from '../logger';
import { MemoryCounter, type Counter } from './counter';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** A106: how many tries are allowed, and the window they are counted in. */
export const SIGN_IN_LIMITS = {
  /** Failed log-ins from one address, whoever they were for */
  loginPerAddress: { max: 30, windowSeconds: 15 * MINUTE },
  /** Failed log-ins to one account from one address */
  loginPerAccountAndAddress: { max: 5, windowSeconds: 15 * MINUTE },
  /** Failed log-ins to one account from anywhere */
  loginPerAccount: { max: 50, windowSeconds: 15 * MINUTE },
  /** New accounts, demo ones included, from one address */
  signUpPerAddress: { max: 20, windowSeconds: HOUR },
  /** Reset emails sent to one account, and asked for by one address */
  resetEmailPerAccount: { max: 3, windowSeconds: HOUR },
  resetEmailPerAddress: { max: 20, windowSeconds: HOUR },
  /** Reset links tried from one address */
  resetPerAddress: { max: 20, windowSeconds: HOUR },
} as const;

type Limit = keyof typeof SIGN_IN_LIMITS;

export interface SignInLimitsDeps {
  counter?: Counter;
  logger: Logger;
  now?: () => Date;
}

const errorCode = (err: unknown) =>
  (err as { extensions?: { code?: string } } | null)?.extensions?.code;

function waitText(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / MINUTE));
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/**
 * Limits on guessing passwords and on creating accounts and emails in bulk (A106).
 * If the shared counter fails, counting carries on in memory: sign-in keeps working, and stays limited.
 */
export function createSignInLimits(deps: SignInLimitsDeps) {
  const fallback = new MemoryCounter(() => (deps.now?.() ?? new Date()).getTime());
  const shared = deps.counter ?? fallback;

  async function count<T>(use: (counter: Counter) => Promise<T>): Promise<T> {
    try {
      return await use(shared);
    } catch (err) {
      deps.logger.warn(`sign-in counter failed, counting in memory: ${(err as Error).message}`);
      return use(fallback);
    }
  }

  // Hashed, so emails and addresses aren't readable in Redis.
  const keyFor = (limit: Limit, parts: string[]) =>
    `limit:${limit}:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;

  async function take(limit: Limit, ...parts: string[]) {
    const { max, windowSeconds } = SIGN_IN_LIMITS[limit];
    const key = keyFor(limit, parts);
    const { count: hits, resetSeconds } = await count((c) => c.hit(key, windowSeconds));
    if (hits > max)
      throw appError(
        'TOO_MANY_ATTEMPTS',
        `Too many attempts. Try again in ${waitText(resetSeconds)}.`,
      );
  }
  const release = (limit: Limit, ...parts: string[]) =>
    count((c) => c.release(keyFor(limit, parts)));
  const clear = (limit: Limit, ...parts: string[]) => count((c) => c.clear(keyFor(limit, parts)));

  const accountOf = (rawEmail: string) => rawEmail.trim().toLowerCase();

  return {
    /**
     * Runs a log-in, counting it only if the password was wrong. It is counted before the password
     * is checked, so many guesses sent at once can't all get in ahead of the count.
     * The account-wide count goes last: one address is stopped by its own limit long before it
     * could use that up and shut the owner out.
     */
    async logIn<T>(rawEmail: string, address: string, attempt: () => Promise<T>): Promise<T> {
      const account = accountOf(rawEmail);
      await take('loginPerAddress', address);
      await take('loginPerAccountAndAddress', account, address);
      await take('loginPerAccount', account);
      try {
        const result = await attempt();
        await clear('loginPerAccountAndAddress', account, address);
        await release('loginPerAddress', address);
        await release('loginPerAccount', account);
        return result;
      } catch (err) {
        if (errorCode(err) !== 'BAD_CREDENTIALS') {
          await release('loginPerAddress', address);
          await release('loginPerAccountAndAddress', account, address);
          await release('loginPerAccount', account);
        }
        throw err;
      }
    },

    signUp: (address: string) => take('signUpPerAddress', address),

    async resetEmail(rawEmail: string, address: string) {
      await take('resetEmailPerAddress', address);
      await take('resetEmailPerAccount', accountOf(rawEmail));
    },

    reset: (address: string) => take('resetPerAddress', address),

    /** After a reset the owner can log in straight away, even if guesses had locked the account. */
    async forgetFailures(rawEmail: string, address: string) {
      const account = accountOf(rawEmail);
      await clear('loginPerAccountAndAddress', account, address);
      await clear('loginPerAccount', account);
    },
  };
}

export type SignInLimits = ReturnType<typeof createSignInLimits>;
