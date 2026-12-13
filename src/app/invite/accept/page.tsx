import type { Metadata } from 'next';
import Link from 'next/link';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { acceptStaffInvitationAction } from '@/app/actions/invitations';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Accept team invitation',
  robots: { index: false, follow: false },
  other: { referrer: 'no-referrer' }
};

type Props = { searchParams: Promise<{ token?: string; error?: string }> };

export default async function AcceptInvitationPage({ searchParams }: Props) {
  const params = await searchParams;
  const token = params.token ?? '';
  const tokenValid = /^[0-9a-f]{64}$/.test(token);
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  const returnTo = tokenValid ? '/invite/accept?token=' + encodeURIComponent(token) : '/invite/accept';
  const loginHref = '/login?next=' + encodeURIComponent(returnTo);
  const signupHref = '/signup?next=' + encodeURIComponent(returnTo);

  return (
    <main className="auth-page">
      <section className="auth-card">
        <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
        <p className="eyebrow">TEAM ACCESS</p>
        <h1>Join a Commerce workspace</h1>
        {!tokenValid ? (
          <>
            <p className="notice-error" role="alert">This invitation link is invalid. Ask the workspace owner or admin to create a new link.</p>
            <p className="auth-foot"><Link href="/login">Sign in</Link></p>
          </>
        ) : !user ? (
          <>
            <p className="muted">Sign in or create an account using the email address that received this invitation. After email verification, you will return here to accept it.</p>
            <div className="stack-form">
              <Link className="primary-button" href={loginHref}>Sign in to accept</Link>
              <Link className="secondary-button" href={signupHref}>Create an account</Link>
            </div>
          </>
        ) : (
          <>
            <p className="muted">You are signed in as <strong>{user.email}</strong>. Acceptance requires this account’s email address to match the verified address the workspace owner invited.</p>
            {params.error === 'accept' ? <p className="notice-error" role="alert">This invitation could not be accepted. It may be expired, revoked, already used, or addressed to a different email. Confirm the signed-in account and ask the owner for a new link if needed.</p> : null}
            <form action={acceptStaffInvitationAction} className="stack-form">
              <input type="hidden" name="token" value={token} />
              <button className="primary-button" type="submit">Accept invitation</button>
            </form>
            <p className="fine-print">This link expires after seven days and can be accepted only once. Your account can join one Commerce workspace in this MVP.</p>
          </>
        )}
      </section>
    </main>
  );
}
