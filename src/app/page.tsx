const metrics = [
  ['Total sales','₦0.00','Sales will appear here'],
  ['Orders','0','No orders yet'],
  ['Products','0','Add your first product'],
  ['Customers','0','Customer profiles will build here'],
];
const tasks = [
  ['01','Set up your business','Add your business name, currency and contact details.','Set up'],
  ['02','Add your first product','Create a product, set its price and track stock.','Add product'],
  ['03','Choose how you sell','Prepare your online store, social orders or in-person sales.','Explore'],
];
export default function Home() {
  return <main className="shell">
    <aside className="sidebar">
      <a className="brand" href="/"><span className="brandMark">C</span>commerce<span className="brandDot">.</span></a>
      <p className="navLabel">WORKSPACE</p>
      <nav aria-label="Main navigation">
        {['Overview','Orders','Products','Inventory','Customers','Sales channels'].map((item,i)=><a className={i===0?'navItem active':'navItem'} href={'#'+item.toLowerCase().replaceAll(' ','-')} key={item}><span>{['◫','↗','▦','▤','♙','⌘'][i]}</span>{item}</a>)}
      </nav>
      <div className="sidebarBottom"><div className="helpCard"><b>✳ &nbsp;Getting started</b><p>Your business tools, all in one place.</p></div><a className="navItem" href="#settings">⚙ &nbsp;Settings</a><div className="profile"><span className="avatar">M</span><span><b>My business</b><small>Starter workspace</small></span></div></div>
    </aside>
    <section className="mainPanel">
      <header className="topbar"><span>Workspace <i>/</i> Overview</span><span className="systemStatus">● All systems normal</span></header>
      <div className="content">
        <div className="welcome"><div><p className="eyebrow">YOUR BUSINESS, IN ONE PLACE</p><h1>Good morning<span>.</span></h1><p className="muted">Here’s what’s happening with your business today.</p></div><button className="primary">＋ Add product</button></div>
        <div className="metrics">{metrics.map(([label,value,note])=><article className="metric" key={label}><p>{label}</p><strong>{value}</strong><small>{note}</small></article>)}</div>
        <div className="sectionHead"><div><h2>Let’s get your business ready</h2><p className="muted">Complete these steps to start running your store.</p></div><small>0 of 3 completed</small></div>
        <section className="setup">{tasks.map(([number,title,detail,action])=><div className="task" key={number}><span className="number">{number}</span><div className="taskText"><b>{title}</b><p>{detail}</p></div><button className="textButton">{action} ↗</button></div>)}</section>
        <div className="lower">
          <section className="panel" id="orders"><div className="panelHead"><h2>Recent orders</h2><a href="#orders">View all ↗</a></div><div className="empty"><span>↗</span><b>Your orders will show up here</b><p>When a customer places an order, you’ll find it here.</p></div></section>
          <section className="panel" id="sales-channels"><div className="panelHead"><h2>Sales channels</h2><a href="#sales-channels">Manage ↗</a></div>{[['▣','Online store','Your own storefront'],['◉','Social & WhatsApp','Manage conversations and orders'],['▥','In-person sales','Point of sale']].map(([symbol,title,detail])=><div className="channel" key={title}><span>{symbol}</span><div><b>{title}</b><p>{detail}</p></div><small>SETUP</small></div>)}</section>
        </div>
        <footer>Built for ambitious businesses. <span>Commerce Platform · Foundation preview</span></footer>
      </div>
    </section>
  </main>;
}
