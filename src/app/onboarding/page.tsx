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

  const suggestedSlug = (user.email?.split('@')[0] ?? 'my-business')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return (
    <main className="auth-page">
      <section className="auth-card onboarding-card">
        <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
        <p className="eyebrow">STEP 1 · BUSINESS SETUP</p>
        <h1>Set up your business workspace</h1>
        <p className="muted">This creates your workspace, main store, stock location and sales channels.</p>
        {error ? <p className="form-alert" role="alert">We could not create the workspace. The name or store address may already be in use.</p> : null}
        <form action={createWorkspaceAction} className="stack-form">
          <label>Business name<input name="business_name" required minLength={2} maxLength={120} placeholder="e.g. Northstar Retail" /></label>
          <label>Workspace address<input name="slug" defaultValue={suggestedSlug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
          <label>Default currency
            <select name="currency" defaultValue="NGN">
              <option value="NGN">NGN · Nigerian naira</option>
              <option value="GHS">GHS · Ghanaian cedi</option>
              <option value="KES">KES · Kenyan shilling</option>
              <option value="ZAR">ZAR · South African rand</option>
              <option value="USD">USD · US dollar</option>
            </select>
          </label>
          <button className="primary-button" type="submit">Create workspace</button>
        </form>
        <p className="fine-print">You will become the workspace owner. Team roles and access are enforced by database policies.</p>
      </section>
    </main>
  );
}
