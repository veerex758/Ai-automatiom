import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createWorkspaceAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

type Props = { searchParams: Promise<{ error?: string }> };

export default async function OnboardingPage({ searchParams }: Props) {
  const { error } = await searchParams;
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: membership } = await supabase
    .from('commerce_workspace_members')
    .select('workspace_id')
    .eq('user_id', user.id)
    .limit(1)
    .maybeSingle();

  if (membership) {
    redirect('/dashboard');
  }

  const rawName = typeof user.user_metadata?.full_name === 'string'
    ? user.user_metadata.full_name.trim()
    : '';
  const firstName = rawName.split(/\s+/)[0] ?? '';
  const suggestedSlug = (user.email?.split('@')[0] ?? 'my-business')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return (
    <main className="auth-page onboarding-page">
      <div className="onboarding-layout">
        <aside className="onboarding-intro">
          <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
          <p className="eyebrow">YOUR BUSINESS, YOUR WORKSPACE</p>
          <h2>A calmer way to run your business.</h2>
          <p className="onboarding-intro-copy">Bring your products, orders, stock and sales channels into one organised workspace.</p>
          <div className="onboarding-benefit-list">
            <div className="onboarding-benefit">
              <span>01</span>
              <div><strong>Your business workspace</strong><small>A separate space for your business records and team access.</small></div>
            </div>
            <div className="onboarding-benefit">
              <span>02</span>
              <div><strong>Your main online store</strong><small>A storefront you can customise before sharing it with customers.</small></div>
            </div>
            <div className="onboarding-benefit">
              <span>03</span>
              <div><strong>Your starting operations</strong><small>A stock location and sales channels to build on as you grow.</small></div>
            </div>
          </div>
          <p className="onboarding-footnote">You stay in control. Add your products and invite your team when you are ready.</p>
        </aside>

        <section className="auth-card onboarding-card">
          <div className="onboarding-step"><span>01</span><span>Business details</span><span className="onboarding-step-line" /></div>
          <p className="eyebrow">LET&apos;S GET STARTED</p>
          <h1>{firstName ? `Let's set up your business, ${firstName}.` : "Let's set up your business."}</h1>
          <p className="muted">A few details will make this workspace yours. You can update your business settings later.</p>
          {error ? <p className="form-alert" role="alert">We could not create the workspace. Check the business name and workspace address, then try again.</p> : null}
          <form action={createWorkspaceAction} className="stack-form">
            <label>Business name
              <input name="business_name" required minLength={2} maxLength={120} placeholder="e.g. Northstar Retail" />
            </label>
            <label>Workspace address
              <input name="slug" defaultValue={suggestedSlug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
              <small>This becomes part of your store address. Use lowercase letters, numbers and hyphens.</small>
            </label>
            <label>Default currency
              <select name="currency" defaultValue="NGN">
                <option value="NGN">NGN · Nigerian naira</option>
                <option value="GHS">GHS · Ghanaian cedi</option>
                <option value="KES">KES · Kenyan shilling</option>
                <option value="ZAR">ZAR · South African rand</option>
                <option value="USD">USD · US dollar</option>
              </select>
            </label>
            <button className="primary-button" type="submit">Create my workspace <span aria-hidden="true">→</span></button>
          </form>
          <p className="fine-print">You will become the workspace owner. Your business records stay separate from other workspaces.</p>
        </section>
      </div>
    </main>
  );
}
