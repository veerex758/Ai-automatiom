'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { canManageCatalogue, canManageOrders, canManageStores, canManageTeam, type MerchantRole } from '@/lib/merchant-permissions';

type Props = { role: MerchantRole; showOperations?: boolean };

export default function MerchantNav({ role, showOperations = false }: Props) {
  const pathname = usePathname();
  if (role === 'cashier') {
    const active = pathname === '/pos' || pathname.startsWith('/pos/');
    return (
      <nav className="side-nav" aria-label="Main navigation">
        <div className="nav-section">
          <p className="navLabel">SELL</p>
          <Link className={active ? 'navItem navItemActive' : 'navItem'} href="/pos" aria-current={active ? 'page' : undefined}>
            <span className="navIcon" aria-hidden="true">▣</span>
            <span>Point of sale</span>
            {active ? <span className="nav-active-indicator" aria-hidden="true" /> : null}
          </Link>
        </div>
      </nav>
    );
  }
  const showTeam = canManageTeam(role);
  const canManageCatalogueRole = canManageCatalogue;
  const showStoreBuilder = canManageStores(role);
  const sections = [
    {
      label: 'WORKSPACE',
      items: [
        { href: '/dashboard', label: 'Overview', icon: '◫' },
        ...(canManageOrders(role) ? [{ href: '/analytics', label: 'Analytics', icon: '▥' }, { href: '/ai-operations', label: 'AI operations', icon: '✧' }, { href: '/payments/recovery', label: 'Payment recovery', icon: '↻' }] : []),
        ...(showTeam ? [{ href: '/team', label: 'Team', icon: '♧' }] : []),
        ...(showStoreBuilder ? [{ href: '/developer', label: 'Developer tools', icon: '⌘' }] : []),
        ...(showOperations && (role === 'owner' || role === 'admin') ? [{ href: '/operations', label: 'Platform operations', icon: '◷' }] : [])
      ]
    },
    {
      label: 'MANAGE',
      items: [
        { href: '/orders', label: 'Orders', icon: '▤' },
        { href: '/products', label: 'Products', icon: '◇' },
        ...(canManageCatalogueRole(role) ? [{ href: '/catalogue/taxonomy', label: 'Categories & collections', icon: '▧' }] : []),
        { href: '/inventory', label: 'Inventory', icon: '▦' },
        ...(canManageOrders(role) ? [{ href: '/shipping', label: 'Shipping & tracking', icon: '⌁' }] : []),
        { href: '/customers', label: 'Customers', icon: '♙' }
      ]
    },
    {
      label: 'SELL',
      items: [
        { href: '/pos', label: 'Point of sale', icon: '▣' },
        { href: '/whatsapp', label: 'WhatsApp orders', icon: '◉' },
        { href: '/stores', label: 'Stores & channels', icon: '⌂' },
        ...(showStoreBuilder ? [{ href: '/store-builder', label: 'Store Builder', icon: '✦' }, { href: '/domains', label: 'Custom domains', icon: '◎' }] : []),
        { href: '/dropshipping', label: 'Dropshipping', icon: '↗' }
      ]
    }
  ];

  return (
    <nav className="side-nav" aria-label="Main navigation">
      {sections.map((section) => (
        <div className="nav-section" key={section.label}>
          <p className="navLabel">{section.label}</p>
          {section.items.map((item) => {
            const active = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'));
            return (
              <Link
                className={active ? 'navItem navItemActive' : 'navItem'}
                href={item.href}
                key={item.href}
                aria-current={active ? 'page' : undefined}
              >
                <span className="navIcon" aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
                {active ? <span className="nav-active-indicator" aria-hidden="true" /> : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
