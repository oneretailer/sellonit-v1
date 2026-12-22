import { afterEach, describe, expect, it } from 'vitest';
import { SELLONIT_EMAIL_LOGO_URL, SELLONIT_SUPPORT_EMAIL } from './email-layout.template.js';
import { emailVerificationTemplate } from './email-verification.template.js';
import { passwordResetTemplate } from './password-reset.template.js';

describe('branded auth email templates', () => {
  const originalLogoUrl = process.env.EMAIL_LOGO_URL;

  afterEach(() => {
    if (originalLogoUrl === undefined) {
      delete process.env.EMAIL_LOGO_URL;
    } else {
      process.env.EMAIL_LOGO_URL = originalLogoUrl;
    }
  });

  it('renders email verification with branded table layout, PNG logo, orange CTA, supplier copy, and matching plain text', () => {
    const result = emailVerificationTemplate({
      firstName: 'Okechukwu',
      verificationUrl: 'https://sellonit.ng/verify-email?token=abc123&mode=test',
    });

    expect(result.subject).toBe('Verify your Sellonit email address');
    expect(result.html).toContain('<table role="presentation" width="100%"');
    expect(result.html).not.toContain('<main');
    expect(result.html).not.toContain('<div');
    expect(result.html).toContain('background:#FEFDF9;');
    expect(result.html).toContain('background:#ffffff;');
    expect(result.html).toContain(
      `<img src="${SELLONIT_EMAIL_LOGO_URL}" alt="Sellonit" width="160" height="36" style="display:block; border:0;" />`,
    );
    expect(result.html).toContain('color:#0C1117;');
    expect(result.html).toContain('background:#FF8B00; color:#ffffff;');
    expect(result.html).toContain('Hi Okechukwu,');
    expect(result.html).toContain(
      'Once verified, you&#39;ll be able to set up your business, add products, and publish them to retailers.',
    );
    expect(result.html).toContain(
      'href="https://sellonit.ng/verify-email?token=abc123&amp;mode=test"',
    );
    expect(result.html).toContain(SELLONIT_SUPPORT_EMAIL);

    expect(result.text).toContain('Hi Okechukwu,');
    expect(result.text).toContain(
      "Welcome to Sellonit — you're one click away from your supplier workspace. Once verified, you'll be able to set up your business, add products, and publish them to retailers.",
    );
    expect(result.text).toContain(
      'Verify your email address: https://sellonit.ng/verify-email?token=abc123&mode=test',
    );
    expect(result.text).toContain('The Sellonit team\nhello@sellonit.ng');
  });

  it('renders password reset with the shared branded table layout and matching plain text', () => {
    const result = passwordResetTemplate({
      firstName: 'Ada',
      code: '482910',
    });

    expect(result.subject).toBe('Your Sellonit password reset code');
    expect(result.html).toContain('<table role="presentation" width="100%"');
    expect(result.html).toContain(SELLONIT_EMAIL_LOGO_URL);
    expect(result.html).toContain('Reset your password');
    expect(result.html).toContain('Hi Ada,');
    expect(result.html).toContain('border:1px solid #FF8B00;');
    expect(result.html).toContain('>482910</span>');
    expect(result.html).toContain(SELLONIT_SUPPORT_EMAIL);

    expect(result.text).toContain('Hi Ada,');
    expect(result.text).toContain(
      'Use this verification code to reset your Sellonit password: 482910',
    );
    expect(result.text).toContain('This code expires in 10 minutes.');
    expect(result.text).toContain('The Sellonit team\nhello@sellonit.ng');
  });

  it('escapes untrusted characters in HTML and supports EMAIL_LOGO_URL override', () => {
    process.env.EMAIL_LOGO_URL = 'https://cdn.sellonit.ng/brand/wordmark.png?v=2&theme="light"';

    const verification = emailVerificationTemplate({
      firstName: '<script>alert("xss")</script>',
      verificationUrl: 'https://sellonit.ng/verify?token="bad"&x=<1>',
    });
    expect(verification.html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(verification.html).not.toContain('<script>');
    expect(verification.html).toContain('token=&quot;bad&quot;&amp;x=&lt;1&gt;');
    expect(verification.html).toContain(
      'src="https://cdn.sellonit.ng/brand/wordmark.png?v=2&amp;theme=&quot;light&quot;"',
    );
  });
});
