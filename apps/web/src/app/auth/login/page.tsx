import type { Metadata } from 'next';
import { LoginForm } from '@/components/login/LoginForm';
import { isEmail } from '@/lib/auth/validation';

export const metadata: Metadata = {
  title: 'Log in',
  description: 'Log in to your Sellonit account.',
};

type LoginPageProps = {
  searchParams: Promise<{ email?: string | string[]; reason?: string | string[] }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { email, reason } = await searchParams;
  const value = Array.isArray(email) ? email[0] : email;
  const reasonValue = Array.isArray(reason) ? reason[0] : reason;
  const initialIdentifier = value && isEmail(value) ? value : undefined;
  return (
    <div className="pt-15 w-full flex items-center justify-center md:pt-0">
      <LoginForm initialIdentifier={initialIdentifier} sessionExpired={reasonValue === 'expired'} />
    </div>
  );
}
