import Link from 'next/link';

export const metadata = { robots: { index: false, follow: false } };
import { signUpAction } from '@/app/actions/auth';

type Props = { searchParams: Promise<{ error?: string; next?: string }> };

export default async function SignUpPage({ searchParams }: Props) {
  const params = await searchParams;
  const nextPath = params.next ?? '';

  return (
    <main className="auth-page">
      <section className="auth-card">
        <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
        <p className="eyebrow">START SELLING SMARTER</p>
        <h1>Create your merchant account</h1>
        <p className="muted">One place for your products, customers, orders and sales channels.</p>
        {params.error ? <p className="form-alert" role="alert">We could not create that account. Check your details and try again.</p> : null}
        <form action={signUpAction} className="stack-form">
          <input type="hidden" name="next" value={nextPath} />
          <label>Business owner name<input name="full_name" autoComplete="name" required minLength={2} placeholder="Your full name" /></label>
          <label>Email address<input name="email" type="email" autoComplete="email" required placeholder="you@business.com" /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" minLength={10} required placeholder="At least 10 characters" /></label>
          <button className="primary-button" type="submit">Create account</button>
        </form>
        <p className="auth-foot">Already registered? <Link href={'/login' + (nextPath ? '?next=' + encodeURIComponent(nextPath) : '')}>Sign in</Link></p>
        <p className="fine-print">By continuing, you agree to use this workspace for legitimate business activity.</p>
      </section>
    </main>
  );
}
