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
    <main className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/dashboard"><span className="brandMark">C</span><span>Commerce<span className="brandDot">.</span></span></Link>
        <div className="workspace-chip">
          <span className="workspace-avatar">{workspace.name.slice(0, 1).toUpperCase()}</span>
          <span><strong>{workspace.name}</strong><small>{role} · {businessId ?? 'Business ID pending'}</small></span>
        </div>
        <MerchantNav role={role} showOperations={isPlatformOperator(user.id)} />
        <div className="sidebar-bottom">
          <div className="user-mini"><span className="user-avatar">{(user.email ?? 'M').slice(0, 1).toUpperCase()}</span><span><strong>{accountId ?? user.email}</strong><small>{accountId ? 'Your permanent account ID' : 'Signed in'}</small></span></div>
          <form action={signOutAction}><button className="signout-button" type="submit">Sign out</button></form>
        </div>
      </aside>
      <section className="main-area">
        <header className="topbar" data-workspace-count={availableWorkspaces.length}>
          <span className="topbar-context">Merchant workspace <span>/</span> {workspace.name}</span>
          <Link className="secondary-button topbar-add-business" href="/businesses/new">Add business</Link>
          {availableWorkspaces.length > 1 ? (
            <form action={setActiveWorkspaceAction} className="workspace-switcher">
              <label htmlFor="active-business">Business</label>
              <select id="active-business" name="workspace_id" defaultValue={workspace.id}>
                {availableWorkspaces.map((item) => (
                  <option value={item.id} key={item.id}>{item.name} · {item.role}</option>
                ))}
              </select>
              <button type="submit">Switch</button>
            </form>
          ) : null}
          <span className="topbar-status"><span className="status-dot" /> {accountId ?? 'Account ID pending'}</span>
        </header>
        <div className="page-content">{children}</div>
      </section>
    </main>
  );
}
