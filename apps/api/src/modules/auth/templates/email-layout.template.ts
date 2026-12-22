export const SELLONIT_EMAIL_LOGO_URL = 'https://sellonit.ng/wordmark.png';
export const SELLONIT_SUPPORT_EMAIL = 'hello@sellonit.ng';

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character] ?? character,
  );
}

export type BrandedEmailLayoutInput = {
  heading: string;
  bodyHtml: string;
  logoUrl?: string;
};

export function resolveEmailLogoUrl(explicitLogoUrl?: string): string {
  const configured = explicitLogoUrl?.trim() || process.env.EMAIL_LOGO_URL?.trim();
  return configured && configured.length > 0 ? configured : SELLONIT_EMAIL_LOGO_URL;
}

export function renderBrandedEmailLayout({
  heading,
  bodyHtml,
  logoUrl,
}: BrandedEmailLayoutInput): string {
  const safeHeading = escapeHtml(heading);
  const safeLogoUrl = escapeHtml(resolveEmailLogoUrl(logoUrl));

  return [
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FEFDF9; padding:24px 0;">',
    '  <tr>',
    '    <td align="center" style="padding:0 16px;">',
    '      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px; width:100%; background:#ffffff; border:1px solid #E5E7EB; border-radius:12px; padding:32px;">',
    '        <tr>',
    '          <td>',
    `            <img src="${safeLogoUrl}" alt="Sellonit" width="160" height="36" style="display:block; border:0;" />`,
    `            <h1 style="font-family:Arial,sans-serif; font-size:24px; line-height:1.3; color:#0C1117; margin:24px 0 12px;">${safeHeading}</h1>`,
    bodyHtml,
    `            <p style="font-family:Arial,sans-serif; font-size:13px; line-height:1.6; color:#6B7280; border-top:1px solid #E5E7EB; padding-top:16px; margin:24px 0 0;">The Sellonit team<br/><a href="mailto:${SELLONIT_SUPPORT_EMAIL}" style="color:#6B7280; text-decoration:none;">${SELLONIT_SUPPORT_EMAIL}</a></p>`,
    '          </td>',
    '        </tr>',
    '      </table>',
    '    </td>',
    '  </tr>',
    '</table>',
  ].join('\n');
}
