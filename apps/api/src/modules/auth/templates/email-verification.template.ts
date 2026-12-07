import {
  SELLONIT_SUPPORT_EMAIL,
  escapeHtml,
  renderBrandedEmailLayout,
} from './email-layout.template.js';

export type EmailVerificationTemplateInput = {
  firstName: string;
  verificationUrl: string;
};

export function emailVerificationTemplate({
  firstName,
  verificationUrl,
}: EmailVerificationTemplateInput): {
  subject: string;
  html: string;
  text: string;
} {
  const safeFirstName = escapeHtml(firstName);
  const safeVerificationUrl = escapeHtml(verificationUrl);

  const bodyHtml = [
    `            <p style="font-family:Arial,sans-serif; font-size:15px; line-height:1.6; color:#374151; margin:0 0 12px;">Hi ${safeFirstName},</p>`,
    '            <p style="font-family:Arial,sans-serif; font-size:15px; line-height:1.6; color:#374151; margin:0 0 12px;">Welcome to Sellonit — you&#39;re one click away from your supplier workspace. Once verified, you&#39;ll be able to set up your business, add products, and publish them to retailers.</p>',
    '            <p style="margin:24px 0;">',
    `              <a href="${safeVerificationUrl}" style="display:inline-block; background:#FF8B00; color:#ffffff; padding:14px 24px; text-decoration:none; border-radius:8px; font-family:Arial,sans-serif; font-size:15px; font-weight:bold;">Verify email address</a>`,
    '            </p>',
    '            <p style="font-family:Arial,sans-serif; font-size:13px; line-height:1.6; color:#6B7280; margin:0;">This link expires in 24 hours. If you didn&#39;t create this account, you can safely ignore this email.</p>',
  ].join('\n');

  return {
    subject: 'Verify your Sellonit email address',
    html: renderBrandedEmailLayout({
      heading: 'Verify your email address',
      bodyHtml,
    }),
    text: [
      `Hi ${firstName},`,
      '',
      "Welcome to Sellonit — you're one click away from your supplier workspace. Once verified, you'll be able to set up your business, add products, and publish them to retailers.",
      '',
      `Verify your email address: ${verificationUrl}`,
      '',
      "This link expires in 24 hours. If you didn't create this account, you can safely ignore this email.",
      '',
      'The Sellonit team',
      SELLONIT_SUPPORT_EMAIL,
    ].join('\n'),
  };
}
