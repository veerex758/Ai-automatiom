import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata:Metadata={
  title:'Privacy | Commerce',
  description:'How Commerce handles customer information and optional shopping analytics.',
  alternates:{canonical:'/privacy'}
};

export default function PrivacyPage(){
  return <main className="discover-page">
    <header className="discover-header">
      <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
      <p className="eyebrow">PRIVACY INFORMATION</p>
      <h1>Your shopping data stays purposeful.</h1>
      <p className="muted">Commerce uses the information needed to operate a merchant’s store, take an order, confirm payment and fulfil delivery. Optional analytics are separate from those essential operations.</p>
    </header>
    <article className="privacy-content">
      <h2>Information needed to complete an order</h2>
      <p>When you place an order, the merchant and Commerce process the contact, delivery, product and transaction information required to accept and fulfil that order, provide order status and handle support. A payment provider processes payment details through its hosted checkout; Commerce does not ask you to send card details in a message.</p>
      <h2>Optional shopping analytics</h2>
      <p>Public storefronts may ask whether you want to allow optional analytics. When you allow analytics, Commerce records limited events such as storefront views, product views, add-to-cart and checkout starts. A random session identifier is transformed with a server-side HMAC before it is stored. Analytics do not intentionally store your phone number, email address or raw IP address.</p>
      <p>Declining analytics does not block product browsing, adding items to a cart, checkout or order tracking. You can change the choice by clearing this site’s stored preference in your browser and choosing again when the prompt appears.</p>
      <h2>Campaign links</h2>
      <p>When you open a merchant’s tracked share link, the link may include a campaign source such as WhatsApp or Instagram. Commerce can associate a resulting order with that link when the attribution information is available and the relevant analytics preference has been granted. A campaign label is not proof that an advertisement was profitable or that a merchant has paid for placement.</p>
      <h2>Merchant and delivery access</h2>
      <p>Each order is owned by its merchant workspace. A logistics partner receives only the shipment information required to deliver an assigned order. Customers should use the secure order-status link supplied after checkout and should not share it publicly.</p>
      <h2>Questions or requests</h2>
      <p>For a question about a particular order, begin with the merchant named on the order confirmation. For a platform privacy request, contact the Commerce support channel provided in the application. Do not include payment card details or passwords in a support message.</p>
      <p className="fine-print">This page explains the current product behaviour. It is not a substitute for a jurisdiction-specific legal privacy notice. The final published policy must be reviewed against the actual data processors, retention schedule, support contacts and applicable law before production launch.</p>
      <Link className="secondary-button" href="/discover">Back to Discover</Link>
    </article>
  </main>;
}
