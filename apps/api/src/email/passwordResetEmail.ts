import { escapeHtml } from './briefingEmail';

/** The token goes after a #, which browsers don't send to servers, so it stays out of access logs. */
export function renderPasswordResetEmail(input: {
  token: string;
  minutes: number;
  appUrl: string;
}) {
  const link = `${input.appUrl}/reset-password#token=${input.token}`;
  const ignore =
    'If you didn’t ask for this, you can ignore this email. Your password stays the same.';
  return {
    subject: 'Reset your Bellwether password',
    text: `Choose a new password: ${link}\n\nThe link works once, for ${input.minutes} minutes.\n\n${ignore}\n`,
    html:
      `<p><a href="${escapeHtml(link)}">Choose a new password</a></p>` +
      `<p>The link works once, for ${input.minutes} minutes.</p><p>${ignore}</p>`,
  };
}
