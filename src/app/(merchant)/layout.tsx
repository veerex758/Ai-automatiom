import type { Metadata } from 'next';
import Link from 'next/link';
import { getMerchantContext } from '@/lib/merchant';
import { signOutAction } from '@/app/actions/auth';
import { setActiveWorkspaceAction } from '@/app/actions/workspace';
import MerchantNav from './merchant-nav';
import { isPlatformOperator } from '@/lib/platform-operations-access';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Merchant workspace',
  robots: { index: false, follow: false }
};

export default async function MerchantLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace, availableWorkspaces, role, accountId, businessId } = await getMerchantContext();

  return (
    <div className="app-shell">
      <a className="skip-link" href="#merchant-main">Skip to main content</a>
      <aside className="sidebar" aria-label="Merchant workspace">
        <Link className="brand" href="/dashboard">
          <span className="brandMark">C</span>
          <span>Commerce<span className="brandDot">.</span></span>
        </Link>
        <div className="workspace-chip">
          <span className="workspace-avatar" aria-hidden="true">{workspace.name.slice(0, 1).toUpperCase()}</span>
          <span className="workspace-chip-copy">
            <strong>{workspace.name}</strong>
            <small>{role.replaceAll('_', ' ')} · {businessId ?? 'Business ID pending'}</small>
          </span>
          <span className="workspace-chip-caret" aria-hidden="true">⌄</span>
        </div>
        <MerchantNav role={role} showOperations={isPlatformOperator(user.id)} />
        <div className="sidebar-bottom">
          <div className="user-mini">
            <span className="user-avatar" aria-hidden="true">{(user.user_metadata?.full_name?.[0] ?? user.email?.[0] ?? 'M').toUpperCase()}</span>
            <span className="user-mini-copy">
              <strong>{user.user_metadata?.full_name || user.email || 'Merchant account'}</strong>
              <small>{accountId ? 'Account ID assigned' : 'Account ID pending'}</small>
            </span>
          </div>
          <form action={signOutAction}><button className="signout-button" type="submit">Sign out</button></form>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar" aria-label="Workspace tools" data-workspace-count={availableWorkspaces.length}>
          <span className="topbar-context">Workspace <span aria-hidden="true">/</span> <strong>{workspace.name}</strong></span>
          {availableWorkspaces.length > 1 ? (
            <form action={setActiveWorkspaceAction} className="workspace-switcher">
              <label htmlFor="active-business">Switch business</label>
              <select id="active-business" name="workspace_id" defaultValue={workspace.id}>
                {availableWorkspaces.map((item) => (
                  <option value={item.id} key={item.id}>{item.name} · {item.role}</option>
                ))}
              </select>
              <button type="submit">Switch</button>
            </form>
          ) : null}
          <Link className="secondary-button topbar-add-business" href="/businesses/new">＋ Add business</Link>
          <span className="topbar-status"><span className="status-dot" aria-hidden="true" /> {accountId ?? 'Account ID pending'}</span>
        </header>
        <main className="page-content" id="merchant-main" tabIndex={-1}>{children}</main>
      </section>
    </div>
  );
}
