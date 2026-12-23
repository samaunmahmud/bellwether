import { beforeEach, describe, expect, it } from 'vitest';
import type { UserRepository } from '../src/repositories/userRepository';

/** Behaviour every UserRepository must share (in-memory fake and Postgres). */
export function userRepositoryContract(makeRepo: () => Promise<UserRepository>) {
  let repo: UserRepository;

  beforeEach(async () => {
    repo = await makeRepo();
  });

  describe('users', () => {
    it('creates a user and finds its credentials by email', async () => {
      const user = await repo.createUser({ email: 'ann@example.com', passwordHash: 'h1' });
      expect(user).toEqual({ id: expect.any(String), email: 'ann@example.com' });
      expect(await repo.findCredentials('ann@example.com')).toEqual({
        user,
        passwordHash: 'h1',
      });
      expect(await repo.getUser(user!.id)).toEqual(user);
    });

    it('returns null instead of creating a second user with the same email', async () => {
      await repo.createUser({ email: 'ann@example.com', passwordHash: 'h1' });
      expect(await repo.createUser({ email: 'ann@example.com', passwordHash: 'h2' })).toBeNull();
      expect((await repo.findCredentials('ann@example.com'))!.passwordHash).toBe('h1');
    });

    it('returns null for an unknown email or id', async () => {
      expect(await repo.findCredentials('nobody@example.com')).toBeNull();
      expect(await repo.getUser('00000000-0000-0000-0000-000000000000')).toBeNull();
    });
  });

  describe('sessions', () => {
    it('stores, finds and deletes a session by token hash', async () => {
      const user = (await repo.createUser({ email: 'ann@example.com', passwordHash: 'h1' }))!;
      const expiresAt = new Date('2026-07-01T09:00:00.000Z');
      await repo.createSession({ tokenHash: 'th1', userId: user.id, expiresAt });

      expect(await repo.findSession('th1')).toEqual({ userId: user.id, expiresAt });
      await repo.deleteSession('th1');
      expect(await repo.findSession('th1')).toBeNull();
    });

    it('ignores deleting a session that does not exist', async () => {
      await expect(repo.deleteSession('missing')).resolves.toBeUndefined();
    });
  });

  describe('password resets (A108)', () => {
    const now = new Date('2026-06-01T09:00:00.000Z');
    const later = new Date('2026-06-01T10:00:00.000Z');
    const use = (tokenHash: string, at = now) =>
      repo.usePasswordReset({ tokenHash, passwordHash: 'new', now: at });

    async function userWithReset(email = 'ann@example.com', tokenHash = 'r1') {
      const user = (await repo.createUser({ email, passwordHash: 'old' }))!;
      await repo.createPasswordReset({ tokenHash, userId: user.id, expiresAt: later });
      return user;
    }

    it("sets the password and ends that user's sessions, and nobody else's", async () => {
      const ann = await userWithReset();
      const bob = (await repo.createUser({ email: 'bob@example.com', passwordHash: 'old' }))!;
      await repo.createSession({ tokenHash: 'ann1', userId: ann.id, expiresAt: later });
      await repo.createSession({ tokenHash: 'ann2', userId: ann.id, expiresAt: later });
      await repo.createSession({ tokenHash: 'bob1', userId: bob.id, expiresAt: later });

      expect(await use('r1')).toEqual(ann);
      expect((await repo.findCredentials('ann@example.com'))!.passwordHash).toBe('new');
      expect((await repo.findCredentials('bob@example.com'))!.passwordHash).toBe('old');
      expect(await repo.findSession('ann1')).toBeNull();
      expect(await repo.findSession('ann2')).toBeNull();
      expect(await repo.findSession('bob1')).not.toBeNull();
    });

    it('works once, even when used twice at the same moment', async () => {
      await userWithReset();
      const results = await Promise.all([use('r1'), use('r1')]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await use('r1')).toBeNull();
    });

    it('changes nothing for an unknown or expired token', async () => {
      await userWithReset();
      expect(await use('unknown')).toBeNull();
      expect(await use('r1', later)).toBeNull();
      expect((await repo.findCredentials('ann@example.com'))!.passwordHash).toBe('old');
    });

    it('replaces the earlier reset when asked again', async () => {
      const ann = await userWithReset();
      await repo.createPasswordReset({ tokenHash: 'r2', userId: ann.id, expiresAt: later });
      expect(await use('r1')).toBeNull();
      expect(await use('r2')).toEqual(ann);
    });
  });

  describe('ids that are not UUIDs', () => {
    it('are treated as not found', async () => {
      expect(await repo.getUser('x')).toBeNull();
    });
  });
}
