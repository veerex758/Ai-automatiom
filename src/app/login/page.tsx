import Link from 'next/link';

export const metadata = { robots: { index: false, follow: false } };
import { signInAction } from '@/app/actions/auth';

type Props = { searchParams: Promise<{ error?: string; check_email?: string; next?: string }> };

export default async function LoginPage({ searchParams }: Props) {
  const params = await searchParams;
  const nextPath = params.next ?? '';

  return (
    <main className="auth-page">
      <section className="auth-card">
        <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
        <p className="eyebrow">YOUR BUSINESS, IN ONE PLACE</p>
        <h1>Welcome back</h1>
        <p className="muted">Sign in to manage your store and daily operations.</p>
        {params.check_email ? <p className="form-success" role="status">Check your email to confirm your account, then sign in.</p> : null}
        {params.error ? <p className="form-alert" role="alert">We could not sign you in. Check your email and password.</p> : null}
        <form action={signInAction} className="stack-form">
          <input type="hidden" name="next" value={nextPath} />
          <label>Email address<input name="email" type="email" autoComplete="email" required placeholder="you@business.com" /></label>
          <label>Password<input name="password" type="password" autoComplete="current-password" required placeholder="Your password" /></label>
          <button className="primary-button" type="submit">Sign in</button>
        </form>
        <p className="auth-foot">New to Commerce? <Link href={'/signup' + (nextPath ? '?next=' + encodeURIComponent(nextPath) : '')}>Create an account</Link></p>
      </section>
    </main>
  );
}
