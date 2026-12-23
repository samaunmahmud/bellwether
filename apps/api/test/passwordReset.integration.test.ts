import { describe, expect, it, vi } from 'vitest';
import type { EmailSender } from '../src/email/emailSender';
import { silentLogger } from '../src/logger';
import { buildTestApp, TEST_PASSWORD } from './fakes';

const ASK = 'mutation ($email: String!) { requestPasswordReset(email: $email) }';
const RESET =
  'mutation ($token: String!, $password: String!) { resetPassword(token: $token, password: $password) }';
const LOG_IN =
  'mutation ($email: String!, $password: String!) { logIn(email: $email, password: $password) { email } }';
const ME = '{ me { email } }';
const NEW_PASSWORD = 'a brand new password';
const email = 'ann@example.com';

const errorCode = (code: string) => [expect.objectContaining({ extensions: { code } })];
const tokenIn = (text: string) => /\/reset-password#token=([\w-]{43})\b/.exec(text)![1]!;

function build(overrides: Parameters<typeof buildTestApp>[0] = {}) {
  const app = buildTestApp(overrides);
  /** Asks for a reset and returns the token from the email. */
  async function askForToken() {
    const before = app.email.sent.length;
    await app.gql(ASK, { email });
    await vi.waitFor(() => expect(app.email.sent).toHaveLength(before + 1));
    return tokenIn(app.email.sent.at(-1)!.text);
  }
  return { ...app, askForToken };
}

describe('password reset (A108)', () => {
  it('sets a new password from the emailed link and logs out everywhere', async () => {
    const { gql, signedIn, askForToken, email: mail } = build();
    const laptop = await signedIn(email);
    const token = await askForToken();
    expect(mail.sent[0]).toMatchObject({ to: email, subject: 'Reset your Bellwether password' });
    expect(mail.sent[0]!.html).toContain(`https://bellwether.test/reset-password#token=${token}`);

    expect((await gql(RESET, { token, password: NEW_PASSWORD })).data).toEqual({
      resetPassword: true,
    });
    expect((await laptop(ME)).data).toEqual({ me: null });
    expect((await gql(LOG_IN, { email, password: TEST_PASSWORD })).errors).toEqual(
      errorCode('BAD_CREDENTIALS'),
    );
    expect((await gql(LOG_IN, { email, password: NEW_PASSWORD })).data).toEqual({
      logIn: { email },
    });
  });

  it('answers the same for an email with no account, and sends nothing', async () => {
    const { gql, email: mail } = build();
    expect(await gql(ASK, { email: 'nobody@example.com' })).toEqual({
      data: { requestPasswordReset: true },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mail.sent).toEqual([]);
  });

  it('works once', async () => {
    const { gql, signedIn, askForToken } = build();
    await signedIn(email);
    const token = await askForToken();
    await gql(RESET, { token, password: NEW_PASSWORD });
    const again = await gql(RESET, { token, password: 'someone else’s password' });
    expect(again.errors).toEqual(errorCode('BAD_INPUT'));
    expect((await gql(LOG_IN, { email, password: NEW_PASSWORD })).errors).toBeUndefined();
  });

  it('stops working after an hour', async () => {
    let now = new Date('2026-06-01T09:00:00Z');
    const { gql, signedIn, askForToken } = build({ now: () => now });
    await signedIn(email);
    const token = await askForToken();
    now = new Date('2026-06-01T10:00:00Z');
    expect((await gql(RESET, { token, password: NEW_PASSWORD })).errors![0]!.message).toMatch(
      /expired/,
    );
  });

  it('only accepts the newest link', async () => {
    const { gql, signedIn, askForToken } = build();
    await signedIn(email);
    const first = await askForToken();
    const second = await askForToken();
    expect((await gql(RESET, { token: first, password: NEW_PASSWORD })).errors).toBeDefined();
    expect((await gql(RESET, { token: second, password: NEW_PASSWORD })).errors).toBeUndefined();
  });

  it('keeps the link usable after a password that is too short', async () => {
    const { gql, signedIn, askForToken } = build();
    await signedIn(email);
    const token = await askForToken();
    expect((await gql(RESET, { token, password: 'short' })).errors).toEqual(errorCode('BAD_INPUT'));
    expect((await gql(RESET, { token, password: NEW_PASSWORD })).errors).toBeUndefined();
  });

  it('sends at most 3 emails an hour to one account', async () => {
    const { gql, signedIn, askForToken } = build();
    await signedIn(email);
    for (let i = 0; i < 3; i++) await askForToken();
    expect((await gql(ASK, { email })).errors).toEqual(errorCode('TOO_MANY_ATTEMPTS'));
  });

  it('logs a failed email without the address or the link', async () => {
    const warn = vi.fn();
    const broken: EmailSender = {
      send: async () => {
        throw new Error('SMTP down');
      },
    };
    const { gql, signedIn } = build({ email: broken, logger: { ...silentLogger, warn } });
    await signedIn(email);
    expect((await gql(ASK, { email })).data).toEqual({ requestPasswordReset: true });
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith('password reset email failed: SMTP down'),
    );
  });
});

describe('log-in limits through the API (A106)', () => {
  it('refuses the right password after 5 wrong ones, and tells the client why', async () => {
    const { gql, signedIn } = build();
    await signedIn(email);
    for (let i = 0; i < 5; i++)
      expect((await gql(LOG_IN, { email, password: `wrong ${i}` })).errors).toEqual(
        errorCode('BAD_CREDENTIALS'),
      );
    expect((await gql(LOG_IN, { email, password: TEST_PASSWORD })).errors).toEqual(
      errorCode('TOO_MANY_ATTEMPTS'),
    );
  });

  it('gets one guess from a request packed with many', async () => {
    const { gql, signedIn } = build();
    await signedIn(email);
    const guesses = Array.from(
      { length: 8 },
      (_, i) => `g${i}: logIn(email: "${email}", password: "wrong ${i}") { email }`,
    );
    expect((await gql(`mutation { ${guesses.join('\n')} }`)).errors).toHaveLength(1);
  });

  it('lets the owner back in straight after a reset', async () => {
    const { gql, signedIn, askForToken } = build();
    await signedIn(email);
    for (let i = 0; i < 6; i++) await gql(LOG_IN, { email, password: 'wrong' });
    const token = await askForToken();
    await gql(RESET, { token, password: NEW_PASSWORD });
    expect((await gql(LOG_IN, { email, password: NEW_PASSWORD })).data).toEqual({
      logIn: { email },
    });
  });

  it('limits new accounts from one address', async () => {
    const { gql, signedIn } = build();
    for (let i = 0; i < 20; i++) await signedIn(`user${i}@example.com`);
    const { errors } = await gql('mutation { startDemo { id } }');
    expect(errors).toEqual(errorCode('TOO_MANY_ATTEMPTS'));
  });
});
