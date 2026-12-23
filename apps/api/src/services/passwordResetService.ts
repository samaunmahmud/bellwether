import { randomBytes } from 'node:crypto';
import type { PasswordHasher } from '../auth/passwords';
import type { EmailSender } from '../email/emailSender';
import { renderPasswordResetEmail } from '../email/passwordResetEmail';
import { appError } from '../errors';
import type { Logger } from '../logger';
import type { User, UserRepository } from '../repositories/userRepository';
import { checkPassword, hashToken } from './authService';

export const RESET_TTL_MINUTES = 60; // A108

export interface PasswordResetDeps {
  users: UserRepository;
  hasher: PasswordHasher;
  email: EmailSender;
  logger: Logger;
  appUrl: string;
  now?: () => Date;
}

/** Choosing a new password through a single-use emailed link (A108). */
export function createPasswordResetService(deps: PasswordResetDeps) {
  const now = deps.now ?? (() => new Date());

  async function sendLink(rawEmail: string) {
    const found = await deps.users.findCredentials(rawEmail.trim().toLowerCase());
    if (!found) return;
    const token = randomBytes(32).toString('base64url');
    await deps.users.createPasswordReset({
      tokenHash: hashToken(token),
      userId: found.user.id,
      expiresAt: new Date(now().getTime() + RESET_TTL_MINUTES * 60 * 1000),
    });
    await deps.email.send({
      to: found.user.email,
      ...renderPasswordResetEmail({ token, minutes: RESET_TTL_MINUTES, appUrl: deps.appUrl }),
    });
  }

  return {
    /**
     * Doesn't wait for the email: neither the answer nor how long it takes says whether the
     * address has an account.
     */
    requestReset(rawEmail: string): void {
      sendLink(rawEmail).catch((err: Error) =>
        deps.logger.warn(`password reset email failed: ${err.message}`),
      );
    },

    /** Sets the new password and logs the account out everywhere. */
    async reset(token: string, password: string): Promise<User> {
      checkPassword(password);
      const user = await deps.users.usePasswordReset({
        tokenHash: hashToken(token),
        passwordHash: await deps.hasher.hash(password),
        now: now(),
      });
      if (!user)
        throw appError(
          'BAD_INPUT',
          'This link has expired or has already been used. Ask for a new one.',
        );
      return user;
    },
  };
}

export type PasswordResetService = ReturnType<typeof createPasswordResetService>;
