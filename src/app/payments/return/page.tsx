import Link from 'next/link';

export const metadata = { robots: { index: false, follow: false } };

export default function PaymentReturnPage() {
  return (
    <main className="auth-page">
      <section className="auth-card">
        <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
        <p className="eyebrow">PAYMENT RETURN</p>
        <h1>We’re checking your payment.</h1>
        <p className="muted">Your order is updated only after the payment provider sends a verified server notification. This page is not proof of payment.</p>
        <div className="notice-info">You can safely return to your order list. A pending payment may take a short time to be confirmed.</div>
        <Link className="primary-button link-button full-width" href="/orders">View orders</Link>
      </section>
    </main>
  );
}
