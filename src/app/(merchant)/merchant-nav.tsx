'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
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
type NavItem = { href: string; label: string; icon: string };
type NavSection = { id: string; label: string; icon: string; items: NavItem[] };

function isActivePath(pathname: string, href: string) {
  return pathname === href || (href !== '/dashboard' && pathname.startsWith(href + '/'));
}

export default function MerchantNav({ role, showOperations = false }: Props) {
  const pathname = usePathname();
  const isCashier = role === 'cashier';
  const showTeam = canManageTeam(role);
  const showStoreBuilder = canManageStores(role);
  const showPurchasing = canAccessPurchasing(role);
  const showCrm = canAccessCrm(role);
  const showFinance = canAccessFinance(role);
  const showReports = canReadReports(role);
  const showIntegrations = canReadIntegrations(role);
  const showAutomation = canReadAutomation(role);
  const showInventory = canManageInventory(role);

  const sections: NavSection[] = isCashier ? [] : [
    {
      id: 'sales',
      label: 'Sales',
      icon: '↗',
      items: [
        ...(canManageOrders(role) ? [{ href: '/orders', label: 'Orders', icon: '▤' }] : []),
        ...(canOperatePos(role) ? [{ href: '/pos', label: 'Point of sale', icon: '▣' }] : []),
        { href: '/social', label: 'Social commerce', icon: '◉' }
      ]
    },
    {
      id: 'catalogue',
      label: 'Catalogue',
      icon: '◇',
      items: [
        { href: '/products', label: 'Products', icon: '◇' },
        ...(canManageCatalogue(role) ? [{ href: '/catalogue/taxonomy', label: 'Categories & collections', icon: '▧' }] : []),
        ...(showInventory ? [{ href: '/inventory', label: 'Inventory & warehouses', icon: '▦' }] : [])
      ]
    },
    {
      id: 'storefront',
      label: 'Storefront',
      icon: '⌂',
      items: [
        { href: '/stores', label: 'Stores & channels', icon: '⌂' },
        ...(showStoreBuilder ? [{ href: '/store-builder', label: 'Store Builder', icon: '✦' }, { href: '/domains', label: 'Custom domains', icon: '◎' }] : [])
      ]
    },
    {
      id: 'operations',
      label: 'Operations',
      icon: '⇄',
      items: [
        ...(canManageOrders(role) ? [{ href: '/shipping', label: 'Shipping & tracking', icon: '⌁' }] : []),
        ...(showPurchasing ? [{ href: '/suppliers', label: 'Suppliers', icon: '▱' }, { href: '/purchasing', label: 'Purchasing', icon: '⇄' }] : []),
        { href: '/dropshipping', label: 'Dropshipping', icon: '↗' }
      ]
    },
    {
      id: 'insights',
      label: 'Customers & insights',
      icon: '▥',
      items: [
        ...(showCrm ? [{ href: '/customers', label: 'Customers', icon: '♧' }, { href: '/crm', label: 'CRM & relationships', icon: '♙' }] : []),
        ...(showReports ? [
          { href: '/business-intelligence', label: 'Business intelligence', icon: '✧' },
          { href: '/analytics', label: 'Analytics', icon: '▥' },
          { href: '/reports', label: 'Business reports', icon: '▤' }
        ] : [])
      ]
    },
    {
      id: 'finance',
      label: 'Finance',
      icon: '₦',
      items: [
        ...(showFinance ? [{ href: '/finance', label: 'Finance & accounting', icon: '▨' }] : []),
        ...(canManageOrders(role) ? [{ href: '/payments/recovery', label: 'Payment recovery', icon: '↻' }] : [])
      ]
    },
    {
      id: 'workspace',
      label: 'Workspace & tools',
      icon: '⚙',
      items: [
        ...(canManageOrders(role) ? [{ href: '/ai-operations', label: 'AI operations', icon: '✧' }] : []),
        ...(showAutomation ? [{ href: '/automation', label: 'Automation', icon: '◷' }] : []),
        ...(showReports || showStoreBuilder ? [{ href: '/marketing', label: 'Marketing & growth', icon: '↗' }] : []),
        ...(showTeam ? [{ href: '/team', label: 'Team & permissions', icon: '♧' }] : []),
        ...(role === 'owner' || role === 'admin' ? [{ href: '/billing', label: 'Billing & subscription', icon: '₦' }] : []),
        ...(showIntegrations ? [{ href: '/integrations', label: 'Integrations', icon: '⌘' }] : []),
        ...(showStoreBuilder ? [{ href: '/developer', label: 'Developer tools', icon: '</>' }] : []),
        ...(showOperations && (role === 'owner' || role === 'admin')
          ? [{ href: '/operations', label: 'Platform operations', icon: '◴' }]
          : [])
      ]
    }
  ].filter((section) => section.items.length > 0);

  const activeSection = sections.find((section) =>
    section.items.some((item) => isActivePath(pathname, item.href))
  )?.id ?? null;

  // Key manual state by pathname so browser back/forward always reveals the active route's group.
  const [expandedState, setExpandedState] = useState<{ pathname: string; sectionId: string | null } | null>(null);
  const [mobileState, setMobileState] = useState<{ pathname: string; open: boolean } | null>(null);
  const openSection = expandedState?.pathname === pathname ? expandedState.sectionId : activeSection;
  const mobileOpen = mobileState?.pathname === pathname && mobileState.open;
  const overviewActive = pathname === '/dashboard';

  function toggleSection(sectionId: string) {
    setExpandedState({
      pathname,
      sectionId: openSection === sectionId ? null : sectionId
    });
  }

  function toggleMobileMenu() {
    setMobileState({ pathname, open: !mobileOpen });
  }

  return (
    <nav className={mobileOpen ? 'side-nav side-nav-open' : 'side-nav'} aria-label="Main navigation">
      <button
        className="mobile-nav-toggle"
        type="button"
        aria-expanded={mobileOpen}
        aria-controls="merchant-navigation-links"
        aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
        onClick={toggleMobileMenu}
      >
        <span className="mobile-nav-toggle-copy">
          <strong>Workspace menu</strong>
          <small>Move between your business tools</small>
        </span>
        <span className="mobile-nav-toggle-action">{mobileOpen ? 'Close' : 'Menu'} <span aria-hidden="true">{mobileOpen ? '−' : '+'}</span></span>
      </button>

      <div className="nav-sections" id="merchant-navigation-links">
        {!isCashier ? (
          <Link
            className={overviewActive ? 'navItem navItemActive nav-overview' : 'navItem nav-overview'}
            href="/dashboard"
            aria-current={overviewActive ? 'page' : undefined}
          >
            <span className="navIcon" aria-hidden="true">◫</span>
            <span>Overview</span>
          </Link>
        ) : null}

        {isCashier ? (
          <Link
            className={isActivePath(pathname, '/pos') ? 'navItem navItemActive' : 'navItem'}
            href="/pos"
            aria-current={isActivePath(pathname, '/pos') ? 'page' : undefined}
          >
            <span className="navIcon" aria-hidden="true">▣</span>
            <span>Point of sale</span>
          </Link>
        ) : sections.map((section) => {
          const expanded = openSection === section.id;
          const hasActiveItem = section.items.some((item) => isActivePath(pathname, item.href));

          return (
            <div className={hasActiveItem ? 'nav-section nav-section-active' : 'nav-section'} key={section.id}>
              <button
                className={expanded ? 'navGroupToggle navGroupToggleOpen' : 'navGroupToggle'}
                type="button"
                aria-expanded={expanded}
                aria-controls={`merchant-nav-${section.id}`}
                onClick={() => toggleSection(section.id)}
              >
                <span className="navGroupIcon" aria-hidden="true">{section.icon}</span>
                <span className="navGroupLabel">{section.label}</span>
                <span className="navGroupCount">{section.items.length}</span>
                <span className="navGroupChevron" aria-hidden="true">⌄</span>
              </button>
              <div className="navGroupItems" id={`merchant-nav-${section.id}`} hidden={!expanded}>
                {section.items.map((item) => {
                  const active = isActivePath(pathname, item.href);
                  return (
                    <Link
                      className={active ? 'navItem navItemActive' : 'navItem'}
                      href={item.href}
                      key={item.href}
                      aria-current={active ? 'page' : undefined}
                    >
                      <span className="navIcon" aria-hidden="true">{item.icon}</span>
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
