import type { PrismaClient } from '../db/prisma';
import { isUuid } from '../db/ids';
import { Prisma } from '../generated/prisma/client';
import type { NewPasswordReset, NewSession, UserRepository } from './userRepository';

const userSelect = { id: true, email: true } as const;

/** Postgres-backed UserRepository. Shares its contract tests with InMemoryUserRepository. */
export class PrismaUserRepository implements UserRepository {
  constructor(private db: PrismaClient) {}

  async createUser(input: { email: string; passwordHash: string }) {
    try {
      return await this.db.user.create({ data: input, select: userSelect });
    } catch (err) {
      // P2002: unique constraint failed, i.e. the email is already registered.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    }
  }

  async findCredentials(email: string) {
    const row = await this.db.user.findUnique({
      where: { email },
      select: { ...userSelect, passwordHash: true },
    });
    return row ? { user: { id: row.id, email: row.email }, passwordHash: row.passwordHash } : null;
  }

  getUser(id: string) {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.db.user.findUnique({ where: { id }, select: userSelect });
  }

  async createSession(session: NewSession) {
    await this.db.session.create({ data: session });
  }

  findSession(tokenHash: string) {
    return this.db.session.findUnique({
      where: { tokenHash },
      select: { userId: true, expiresAt: true },
    });
  }

  async deleteSession(tokenHash: string) {
    await this.db.session.deleteMany({ where: { tokenHash } });
  }

  async createPasswordReset({ userId, tokenHash, expiresAt }: NewPasswordReset) {
    await this.db.passwordReset.upsert({
      where: { userId },
      create: { userId, tokenHash, expiresAt },
      update: { tokenHash, expiresAt, createdAt: new Date() },
    });
  }

  usePasswordReset(input: { tokenHash: string; passwordHash: string; now: Date }) {
    return this.db.$transaction(async (tx) => {
      const where = { tokenHash: input.tokenHash, expiresAt: { gt: input.now } };
      const reset = await tx.passwordReset.findFirst({ where, select: { userId: true } });
      if (!reset) return null;
      // Only one of two requests using the same link at once gets to delete it.
      const { count } = await tx.passwordReset.deleteMany({ where });
      if (count === 0) return null;
      await tx.session.deleteMany({ where: { userId: reset.userId } });
      return tx.user.update({
        where: { id: reset.userId },
        data: { passwordHash: input.passwordHash },
        select: userSelect,
      });
    });
  }
}
