import { randomUUID } from 'node:crypto';

export interface User {
  id: string;
  email: string;
}

export interface NewSession {
  /** SHA-256 of the session token. The token itself is never stored. */
  tokenHash: string;
  userId: string;
  expiresAt: Date;
}

/** The same shape as a session: the hash of a secret token, whose it is, and when it ends. */
export type NewPasswordReset = NewSession;

/** Storage for users and their sessions (FR-8.1). */
export interface UserRepository {
  /** Returns null if the email is already registered. Emails arrive normalised. */
  createUser(input: { email: string; passwordHash: string }): Promise<User | null>;
  findCredentials(email: string): Promise<{ user: User; passwordHash: string } | null>;
  getUser(id: string): Promise<User | null>;

  createSession(session: NewSession): Promise<void>;
  findSession(tokenHash: string): Promise<{ userId: string; expiresAt: Date } | null>;
  deleteSession(tokenHash: string): Promise<void>;

  /** Replaces any earlier reset for the user, so only the newest link works. */
  createPasswordReset(reset: NewPasswordReset): Promise<void>;
  /**
   * Uses up a reset: sets the new password and ends all the user's sessions, together.
   * Returns null, changing nothing, if the token is unknown, used or expired.
   */
  usePasswordReset(input: {
    tokenHash: string;
    passwordHash: string;
    now: Date;
  }): Promise<User | null>;
}

export class InMemoryUserRepository implements UserRepository {
  private users = new Map<string, User & { passwordHash: string }>();
  private sessions = new Map<string, { userId: string; expiresAt: Date }>();
  private resets = new Map<string, NewPasswordReset>(); // by user id

  constructor(private newId: () => string = randomUUID) {}

  async createUser(input: { email: string; passwordHash: string }) {
    if ([...this.users.values()].some((u) => u.email === input.email)) return null;
    const user = { ...input, id: this.newId() };
    this.users.set(user.id, user);
    return { id: user.id, email: user.email };
  }

  async findCredentials(email: string) {
    const found = [...this.users.values()].find((u) => u.email === email);
    return found
      ? { user: { id: found.id, email: found.email }, passwordHash: found.passwordHash }
      : null;
  }

  async getUser(id: string) {
    const found = this.users.get(id);
    return found ? { id: found.id, email: found.email } : null;
  }

  async createSession(session: NewSession) {
    this.sessions.set(session.tokenHash, { userId: session.userId, expiresAt: session.expiresAt });
  }

  async findSession(tokenHash: string) {
    const session = this.sessions.get(tokenHash);
    return session ? { ...session } : null;
  }

  async deleteSession(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }

  async createPasswordReset(reset: NewPasswordReset) {
    this.resets.set(reset.userId, { ...reset });
  }

  async usePasswordReset(input: { tokenHash: string; passwordHash: string; now: Date }) {
    const reset = [...this.resets.values()].find((r) => r.tokenHash === input.tokenHash);
    const user = reset && this.users.get(reset.userId);
    if (!reset || !user || reset.expiresAt <= input.now) return null;
    this.resets.delete(user.id);
    user.passwordHash = input.passwordHash;
    for (const [hash, session] of this.sessions)
      if (session.userId === user.id) this.sessions.delete(hash);
    return { id: user.id, email: user.email };
  }
}
