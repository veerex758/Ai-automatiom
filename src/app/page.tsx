import Link from 'next/link';

const capabilities = [
  { icon: '◇', title: 'Products & inventory', description: 'Manage products, variants, stock levels and locations from one clean catalogue.' },
  { icon: '↗', title: 'Orders & payments', description: 'Capture orders from your store, social channels, WhatsApp and physical counter.' },
  { icon: '♙', title: 'Customer relationships', description: 'Keep useful customer details and order history together as you grow.' }
];

export default function HomePage() {
  return (
    <main className="marketing-shell">
      <header className="marketing-nav">
        <Link className="brand marketing-brand" href="/"><span className="brandMark">C</span><span>Commerce<span className="brandDot">.</span></span></Link>
        <nav aria-label="Main navigation" className="marketing-links"><a href="#platform">Platform</a><a href="#channels">Channels</a><a href="#security">Security</a></nav>
        <div className="nav-actions"><Link className="text-link" href="/login">Sign in</Link><Link className="primary-button nav-cta" href="/signup">Create your account <span>↗</span></Link></div>
      </header>

      <section className="hero-section">
        <div className="hero-copy">
          <div className="hero-kicker"><span className="kicker-dot" /> THE OPERATING SPACE FOR COMMERCE</div>
          <h1>Run your business.<br /><em>Not ten different tools.</em></h1>
          <p className="hero-description">Your products, customers, stock and orders—together in one workspace. Built for the way African businesses sell today, with room to grow anywhere.</p>
          <div className="hero-actions"><Link href="/signup" className="primary-button hero-cta">Start with your business <span>↗</span></Link><Link href="/login" className="secondary-button">I already have an account</Link></div>
          <div className="hero-proof"><span>✓</span> One workspace · Multiple ways to sell · Built to scale</div>
        </div>
        <div className="hero-visual" aria-label="Preview of a merchant workspace">
          <div className="visual-glow" />
          <div className="mock-window">
            <div className="mock-top"><span className="mock-mark">C</span><span>Merchant workspace</span><span className="mock-dots">•••</span></div>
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
        <div><p className="eyebrow">ONE SOURCE OF TRUTH</p><h2>Meet your customers<br />where they already buy.</h2><p className="muted">Whether the order starts on a website, in a WhatsApp chat, on social media or at your counter, bring it into the same workflow.</p></div>
        <div className="channel-cards"><article><span>⌂</span><div><b>Online store</b><small>Your own storefront and checkout.</small></div></article><article><span>◉</span><div><b>Social & WhatsApp</b><small>Capture conversations as orders.</small></div></article><article><span>▣</span><div><b>Physical store</b><small>Record in-person sales and stock.</small></div></article></div>
      </section>

      <section className="security-section" id="security"><div><p className="eyebrow">BUILT WITH TENANT SEPARATION</p><h2>Your business stays<br />your business.</h2><p className="muted">Workspace-level access controls and database policies are designed to keep each merchant’s information separate.</p></div><div className="security-points"><p><span>✓</span> Workspace-scoped data access</p><p><span>✓</span> Secure server-side authentication</p><p><span>✓</span> Payment state verified server-to-server</p></div></section>

      <footer className="marketing-footer"><Link className="brand marketing-brand" href="/"><span className="brandMark">C</span><span>Commerce<span className="brandDot">.</span></span></Link><span>Built for ambitious businesses.</span><div><Link href="/login">Sign in</Link><Link href="/signup">Get started</Link></div></footer>
    </main>
  );
}
