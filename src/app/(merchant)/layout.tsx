import type { Metadata } from 'next';
import Link from 'next/link';
import { getMerchantContext } from '@/lib/merchant';
import { signOutAction } from '@/app/actions/auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Merchant workspace',
  robots: { index: false, follow: false }
};

const navItems = [
  { href: '/dashboard', label: 'Overview', icon: '◫' },
  { href: '/orders', label: 'Orders', icon: '▤' },
  { href: '/products', label: 'Products', icon: '◇' },
  { href: '/inventory', label: 'Inventory', icon: '▦' },
  { href: '/customers', label: 'Customers', icon: '♙' },
  { href: '/pos', label: 'Point of sale', icon: '▣' },
  { href: '/whatsapp', label: 'WhatsApp orders', icon: '◉' },
  { href: '/stores', label: 'Stores & channels', icon: '⌂' }
];

export default async function MerchantLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace, role } = await getMerchantContext();

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/dashboard"><span className="brandMark">C</span><span>Commerce<span className="brandDot">.</span></span></Link>
        <div className="workspace-chip">
          <span className="workspace-avatar">{workspace.name.slice(0, 1).toUpperCase()}</span>
          <span><strong>{workspace.name}</strong><small>{role} workspace</small></span>
        </div>
        <p className="navLabel">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {navItems.map((item) => (
            <Link className="navItem" href={item.href} key={item.href}>
              <span className="navIcon" aria-hidden="true">{item.icon}</span>{item.label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-mini"><span className="user-avatar">{(user.email ?? 'M').slice(0, 1).toUpperCase()}</span><span><strong>{user.email}</strong><small>Signed in</small></span></div>
          <form action={signOutAction}><button className="signout-button" type="submit">Sign out</button></form>
        </div>
      </aside>
      <section className="main-area">
        <header className="topbar">
          <span className="topbar-context">Merchant workspace <span>/</span> {workspace.name}</span>
          <span className="topbar-status"><span className="status-dot" /> All changes saved</span>
        </header>
        <div className="page-content">{children}</div>
      </section>
    </main>
  );
}
