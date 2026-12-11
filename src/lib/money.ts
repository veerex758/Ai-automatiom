export function formatMinorAmount(value: number | string | null | undefined, currency = 'NGN') {
  const minor = Number(value ?? 0);
  const amount = Number.isFinite(minor) ? minor / 100 : 0;

  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function parseMajorAmount(value: string) {
  const normalized = value.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;

  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1000000000) return null;
  return Math.round(amount * 100);
}
