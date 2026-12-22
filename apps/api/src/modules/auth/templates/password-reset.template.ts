import {
  SELLONIT_SUPPORT_EMAIL,
  escapeHtml,
  renderBrandedEmailLayout,
} from './email-layout.template.js';

export type PasswordResetTemplateInput = {
  firstName: string;
  code: string;
};

export function passwordResetTemplate({ firstName, code }: PasswordResetTemplateInput): {
  subject: string;
  html: string;
  text: string;
} {
  const safeFirstName = escapeHtml(firstName);
  const safeCode = escapeHtml(code);

  const bodyHtml = [
    `            <p style="font-family:Arial,sans-serif; font-size:15px; line-height:1.6; color:#374151; margin:0 0 12px;">Hi ${safeFirstName},</p>`,
    '            <p style="font-family:Arial,sans-serif; font-size:15px; line-height:1.6; color:#374151; margin:0 0 12px;">Use this verification code to reset your Sellonit password:</p>',
    '            <p style="margin:24px 0;">',
    `              <span style="display:inline-block; background:#FEFDF9; border:1px solid #FF8B00; border-radius:8px; padding:14px 24px; font-family:Arial,sans-serif; font-size:28px; font-weight:bold; letter-spacing:6px; color:#0C1117;">${safeCode}</span>`,
    '            </p>',
    '            <p style="font-family:Arial,sans-serif; font-size:13px; line-height:1.6; color:#6B7280; margin:0;">This code expires in 10 minutes. If you didn&#39;t request a password reset, you can safely ignore this email.</p>',
  ].join('\n');

  return {
    subject: 'Your Sellonit password reset code',
    html: renderBrandedEmailLayout({
      heading: 'Reset your password',
      bodyHtml,
    }),
    text: [
      `Hi ${firstName},`,
      '',
      `Use this verification code to reset your Sellonit password: ${code}`,
      '',
      "This code expires in 10 minutes. If you didn't request a password reset, you can safely ignore this email.",
      '',
      'The Sellonit team',
      SELLONIT_SUPPORT_EMAIL,
    ].join('\n'),
  };
}
