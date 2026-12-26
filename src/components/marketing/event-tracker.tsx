'use client';
import { useEffect } from 'react';
type Props = { workspaceSlug: string; storeSlug: string; eventType: 'store_view' | 'product_view'; productSlug?: string };
export default function MarketingEventTracker({ workspaceSlug, storeSlug, eventType, productSlug }: Props) {
  useEffect(() => {
    let visitorId: string;
    try {
      const key = 'commerce-marketing-visitor';
      visitorId = window.localStorage.getItem(key) || crypto.randomUUID();
      window.localStorage.setItem(key, visitorId);
    } catch { visitorId = crypto.randomUUID(); }
    let shareToken: string | undefined;
    try {
      const params = new URLSearchParams(window.location.search);
      shareToken = params.get('commerce_ref') || undefined;
      if (shareToken && /^[a-f0-9]{48}$/.test(shareToken)) {
        window.sessionStorage.setItem(`commerce-ref:${workspaceSlug}:${storeSlug}`, shareToken);
      }
    } catch { /* Analytics must never block shopping. */ }
    void fetch('/api/growth/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', keepalive: true,
      body: JSON.stringify({ workspace_slug: workspaceSlug, store_slug: storeSlug, event_type: eventType,
        visitor_id: visitorId, ...(productSlug ? { product_slug: productSlug } : {}),
        ...(shareToken ? { share_token: shareToken } : {}) })
    }).catch(() => undefined);
  }, [workspaceSlug, storeSlug, eventType, productSlug]);
  return null;
}
