'use client';

import { useReportWebVitals } from 'next/web-vitals';

type MetricName = 'CLS' | 'FCP' | 'INP' | 'LCP' | 'TTFB';

const ALLOWED_METRICS = new Set<MetricName>(['CLS', 'FCP', 'INP', 'LCP', 'TTFB']);
const shouldSamplePage = Math.random() < 0.2;

export default function StorefrontVitals({ enabled = true }: { enabled?: boolean }) {
  useReportWebVitals((metric) => {
    if (!enabled || !shouldSamplePage || !ALLOWED_METRICS.has(metric.name as MetricName)) return;
    if (!Number.isFinite(metric.value) || metric.value < 0) return;

    const body = JSON.stringify({
      id: metric.id,
      name: metric.name,
      value: metric.value,
      delta: metric.delta,
      rating: metric.rating,
      navigationType: metric.navigationType,
      path: window.location.pathname
    });

    if (navigator.sendBeacon?.('/api/monitoring/storefront-vitals', new Blob([body], { type: 'application/json' }))) {
      return;
    }

    void fetch('/api/monitoring/storefront-vitals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'omit',
      cache: 'no-store'
    }).catch(() => {
      // Monitoring is best-effort and must never interfere with shopping.
    });
  });

  return null;
}
