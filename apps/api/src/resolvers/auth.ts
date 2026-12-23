import type { GraphQLContext } from '../auth/context';
import { clearSessionCookie, sessionCookie } from '../auth/cookies';
import type { SignInLimits } from '../auth/signInLimits';
import { SESSION_TTL_SECONDS, type AuthService, type SignedIn } from '../services/authService';
import type { DemoAccountService } from '../services/demoAccountService';
import type { PasswordResetService } from '../services/passwordResetService';

export interface AuthResolverDeps {
  authService: AuthService;
  demoAccountService: DemoAccountService;
  passwordResetService: PasswordResetService;
  limits: SignInLimits;
  secureCookies: boolean;
}

interface Credentials {
  email: string;
  password: string;
}

/** Sign-up, log-in, log-out and `me` (FR-8.1). The session travels in an httpOnly cookie (A10). */
export function createAuthResolvers({
  authService,
  demoAccountService,
  passwordResetService,
  limits,
  secureCookies,
}: AuthResolverDeps) {
  function startSession(ctx: GraphQLContext, { user, token }: SignedIn) {
    ctx.setCookie(
      sessionCookie(token, { maxAgeSeconds: SESSION_TTL_SECONDS, secure: secureCookies }),
    );
    return user;
  }

  return {
    Query: {
      me: (_: unknown, __: unknown, ctx: GraphQLContext) => ctx.user,
    },

    Mutation: {
      signUp: async (_: unknown, args: Credentials, ctx: GraphQLContext) => {
        await limits.signUp(ctx.address);
        return startSession(ctx, await authService.signUp(args.email, args.password));
      },
      startDemo: async (_: unknown, args: { postcode?: string | null }, ctx: GraphQLContext) => {
        await limits.signUp(ctx.address);
        return startSession(ctx, await demoAccountService.start(args.postcode ?? undefined));
      },
      logIn: async (_: unknown, args: Credentials, ctx: GraphQLContext) =>
        startSession(
          ctx,
          await limits.logIn(args.email, ctx.address, () =>
            authService.logIn(args.email, args.password),
          ),
        ),
      requestPasswordReset: async (_: unknown, args: { email: string }, ctx: GraphQLContext) => {
        await limits.resetEmail(args.email, ctx.address);
        passwordResetService.requestReset(args.email);
        return true;
      },
      resetPassword: async (
        _: unknown,
        args: { token: string; password: string },
        ctx: GraphQLContext,
      ) => {
        await limits.reset(ctx.address);
        const user = await passwordResetService.reset(args.token, args.password);
        await limits.forgetFailures(user.email, ctx.address);
        return true;
      },
      logOut: async (_: unknown, __: unknown, ctx: GraphQLContext) => {
        if (ctx.sessionToken) await authService.logOut(ctx.sessionToken);
        ctx.setCookie(clearSessionCookie(secureCookies));
        return true;
      },
    },
  };
}
