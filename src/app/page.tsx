import Link from 'next/link';

const capabilities = [
  { icon: '⌂', title: 'Your online store', description: 'Open a storefront with a shareable link. Customers browse, add to cart and order from their phones.' },
  { icon: '↗', title: 'Dropshipping marketplace', description: 'Find products from Nigerian suppliers, import them into your store and choose your own retail price.' },
  { icon: '₦', title: 'Naira orders & payments', description: 'Collect Nigerian delivery details, quote a fee by state, and take payment through Paystack or Flutterwave.' },
  { icon: '▤', title: 'Orders & fulfilment', description: 'Track payments, supplier dispatch, delivery references, stock, POS and assisted WhatsApp orders.' }
];

export default function HomePage() {
  return (
    <main className="marketing-shell">
      <header className="marketing-nav">
        <Link className="brand marketing-brand" href="/"><span className="brandMark">C</span><span>Commerce<span className="brandDot">.</span></span></Link>
        <nav aria-label="Main navigation" className="marketing-links"><a href="#platform">Platform</a><a href="#channels">Channels</a><a href="#security">Security</a></nav>
        <div className="nav-actions"><Link className="text-link" href="/discover">Shop products</Link><Link className="text-link" href="/login">Sign in</Link><Link className="primary-button nav-cta" href="/signup">Create your account <span>↗</span></Link></div>
      </header>

      <section className="hero-section">
        <div className="hero-copy">
          <div className="hero-kicker"><span className="kicker-dot" /> BUILT FOR NIGERIAN SELLERS AND BUYERS</div>
          <h1>Open your store.<br /><em>Sell across Nigeria.</em></h1>
          <p className="hero-description">Launch an online shop, receive orders in naira, set delivery prices for the states you serve, source from Nigerian suppliers and run dropshipping, inventory and fulfilment in one workspace.</p>
          <div className="hero-actions"><Link href="/signup" className="primary-button hero-cta">Start with your business <span>↗</span></Link><Link href="/login" className="secondary-button">I already have an account</Link></div>
          <div className="hero-proof"><span>✓</span> NGN storefronts · Local suppliers · Customer checkout</div>
        </div>
        <div className="hero-visual" aria-label="Illustrative preview of a merchant workspace showing sample data">
          <div className="visual-glow" />
          <div className="mock-window">
            <div className="mock-top"><span className="mock-mark">C</span><span>Merchant workspace · Sample data</span><span className="mock-dots">•••</span></div>
            <div className="mock-body">
              <div className="mock-sidebar"><span className="mock-side-active">Overview</span><span>Orders</span><span>Products</span><span>Inventory</span><span>Customers</span><span>Sales channels</span></div>
              <div className="mock-main">
                <div className="mock-welcome"><small>YOUR BUSINESS</small><b>Good morning.</b><span>Here’s what’s happening today.</span></div>
                <div className="mock-stats"><div><small>Paid sales</small><b>₦2.48m</b><i>↗ 12.8%</i></div><div><small>Orders</small><b>128</b><i>↗ 8.4%</i></div></div>
                <div className="mock-chart"><div className="chart-head"><b>Sales overview</b><small>Last 7 days</small></div><div className="chart-bars"><i/><i/><i/><i/><i/><i/><i/></div></div>
                <div className="mock-orders"><b>Recent orders</b><span><i/> ORD-2048 <small>Paid</small></span><span><i/> ORD-2047 <small>Processing</small></span></div>
              </div>
            </div>
          </div>
          <div className="float-card float-card-stock"><span>▦</span><div><small>Stock available</small><b>Track every unit</b></div></div>
          <div className="float-card float-card-orders"><span>↗</span><div><small>Sales channels</small><b>Online · Social · POS</b></div></div>
        </div>
      </section>

      <section className="platform-section" id="platform">
        <div className="section-intro"><p className="eyebrow">LESS ADMIN. MORE BUSINESS.</p><h2>Everything you need to<br />keep business moving.</h2><p className="muted">Start with the essentials, then bring more of your operation into the same workspace.</p></div>
        <div className="capability-grid">{capabilities.map((item) => <article className="capability-card" key={item.title}><span className="capability-icon">{item.icon}</span><h3>{item.title}</h3><p>{item.description}</p></article>)}</div>
      </section>

      <section className="channels-section" id="channels">
        <div><p className="eyebrow">ONE SOURCE OF TRUTH</p><h2>Meet your customers<br />where they already buy.</h2><p className="muted">Customers can order from your public store link. You can also record assisted orders and track supplier dispatch in the same workspace.</p></div>
        <div className="channel-cards"><article><span>⌂</span><div><b>Customer storefront</b><small>Product catalogue, cart, state-based delivery pricing and Nigerian checkout.</small></div></article><article><span>↗</span><div><b>Supplier marketplace</b><small>Wholesale offers for resellers and dropshippers.</small></div></article><article><span>₦</span><div><b>Local sales channels</b><small>Paystack, Flutterwave, WhatsApp-assisted sales and POS.</small></div></article></div>
      </section>

      <section className="security-section" id="security"><div><p className="eyebrow">BUILT WITH TENANT SEPARATION</p><h2>Your business stays<br />your business.</h2><p className="muted">Workspace-level access controls and database policies are designed to keep each merchant’s information separate.</p></div><div className="security-points"><p><span>✓</span> Workspace-scoped data access</p><p><span>✓</span> Secure server-side authentication</p><p><span>✓</span> Payment state verified server-to-server</p></div></section>

      <footer className="marketing-footer"><Link className="brand marketing-brand" href="/"><span className="brandMark">C</span><span>Commerce<span className="brandDot">.</span></span></Link><span>Built for ambitious businesses.</span><div><Link href="/discover">Shop products</Link><Link href="/privacy">Privacy</Link><Link href="/login">Sign in</Link><Link href="/signup">Get started</Link></div></footer>
    </main>
  );
}
