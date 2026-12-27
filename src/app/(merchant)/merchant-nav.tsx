'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  canAccessCrm,
  canAccessFinance,
  canAccessPurchasing,
  canManageCatalogue,
  canManageOrders,
  canManageStores,
  canManageTeam,
  canManageInventory,
  canOperatePos,
  canReadAutomation,
  canReadIntegrations,
  canReadReports,
  type MerchantRole
} from '@/lib/merchant-permissions';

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
  const showStoreBuilder = canManageStores(role);
  const showPurchasing = canAccessPurchasing(role);
  const showCrm = canAccessCrm(role);
  const showFinance = canAccessFinance(role);
  const showReports = canReadReports(role);
  const showIntegrations = canReadIntegrations(role);
  const showAutomation = canReadAutomation(role);
  const showInventory = canManageInventory(role);
  const sections = [
    {
      label: 'WORKSPACE',
      items: [
        { href: '/dashboard', label: 'Overview', icon: '◫' },
        ...(showReports ? [{ href: '/business-intelligence', label: 'Business intelligence', icon: '✧' }, { href: '/analytics', label: 'Analytics', icon: '▥' }, { href: '/reports', label: 'Business reports', icon: '▤' }] : []),
        ...(canManageOrders(role) ? [{ href: '/ai-operations', label: 'AI operations', icon: '✧' }, { href: '/payments/recovery', label: 'Payment recovery', icon: '↻' }] : []),
        ...(showTeam ? [{ href: '/team', label: 'Team & permissions', icon: '♧' }] : []),
        ...(role === 'owner' || role === 'admin' ? [{ href: '/billing', label: 'Billing & subscription', icon: '₦' }] : []),
        ...(showIntegrations ? [{ href: '/integrations', label: 'Integrations', icon: '⌘' }] : []),
        ...(showAutomation ? [{ href: '/automation', label: 'Automation', icon: '◷' }] : []),
        ...(showOperations && (role === 'owner' || role === 'admin') ? [{ href: '/operations', label: 'Platform operations', icon: '◴' }] : [])
      ]
    },
    {
      label: 'MANAGE',
      items: [
        ...(canManageOrders(role) ? [{ href: '/orders', label: 'Orders', icon: '▤' }] : []),
        { href: '/products', label: 'Products', icon: '◇' },
        ...(canManageCatalogue(role) ? [{ href: '/catalogue/taxonomy', label: 'Categories & collections', icon: '▧' }] : []),
        ...(showInventory ? [{ href: '/inventory', label: 'Inventory & warehouses', icon: '▦' }] : []),
        ...(showPurchasing ? [{ href: '/suppliers', label: 'Suppliers', icon: '▱' }, { href: '/purchasing', label: 'Purchasing', icon: '⇄' }] : []),
        ...(showCrm ? [{ href: '/crm', label: 'CRM & relationships', icon: '♙' }] : []),
        ...(showFinance ? [{ href: '/finance', label: 'Finance & accounting', icon: '▨' }] : []),
        ...(canManageOrders(role) ? [{ href: '/shipping', label: 'Shipping & tracking', icon: '⌁' }] : []),
        ...(showCrm ? [{ href: '/customers', label: 'Customers', icon: '♧' }] : [])
      ]
    },
    {
      label: 'SELL',
      items: [
        ...(canOperatePos(role) ? [{ href: '/pos', label: 'Point of sale', icon: '▣' }] : []),
        { href: '/social', label: 'Social commerce', icon: '◉' },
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
