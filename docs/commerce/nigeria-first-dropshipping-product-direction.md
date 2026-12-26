# Nigeria-first Commerce product direction

## Product promise

Commerce is a Nigeria-first commerce operating platform, not a dashboard mockup. A business owner can open a store, add products, sell online and through social/physical channels, and manage fulfilment. Customers can find a store, place an order, pay in naira, and follow the order. A reseller can source products from a supplier, set a margin, publish them in their own store, and route paid orders to the supplier for fulfilment.

## Main user journeys

### 1. Account and business identity
- Every authenticated person receives one immutable, human-readable account ID (NGA-…); never expose the Supabase Auth UUID as the public account identifier.
- Every business workspace receives a permanent business ID (BIZ-…).
- A person can own a business and invite team members with role-scoped permissions.
- A merchant must be able to see and copy their account ID and business ID from the account/workspace UI.

### 2. Merchant store
- Create a business profile with business name, Nigerian state/city, phone and support details.
- Create a branded storefront with a stable public URL and shareable link.
- Add products, variants, images, retail price, SKU and stock; edit, pause and archive products.
- Publish only products with a valid price and an available fulfilment source.
- Handle orders, customers, refunds/returns, inventory, POS and WhatsApp-assisted orders.

### 3. Dropshipping
- Supplier merchants can create a supplier profile and publish products with wholesale cost, available stock, dispatch time, origin location and states served.
- Authenticated reseller merchants can browse supplier offers, inspect wholesale cost and dispatch/coverage details, import an item into their own catalogue, and set their retail price. Anonymous shoppers cannot access wholesale prices.
- The platform calculates reseller gross margin before import and per order.
- Customer checkout against an imported product must atomically reserve the supplier's stock, not a copied reseller stock balance.
- After payment is verified, create a supplier fulfilment task with only the delivery details the supplier needs. Supplier accepts, packs, ships and adds a carrier/tracking reference. Reseller can monitor the status.
- A failed gateway attempt can be retried while the order remains pending. Explicit cancellation releases the supplier reservation exactly once. Automatic abandoned-checkout expiry requires a separate scheduled expiry worker before it is enabled. A supplier must never be able to read another supplier's orders or a reseller's unrelated customer data.

### 4. Nigerian customer checkout
- Mobile-first storefront and checkout.
- Prices, totals and receipts in NGN (₦); server-side price and stock recalculation.
- Nigerian phone number, state, city/LGA, street address and delivery instructions.
- Paystack and Flutterwave online payment; cash on delivery/bank transfer only when the merchant explicitly enables and can reconcile them.
- Guest checkout first; optional buyer accounts and order history can follow.
- Public order tracking uses an opaque token and never discloses private customer details.

### 5. Local operations
- Store and supplier origin locations; Nigeria state coverage and delivery notes.
- Delivery assignment, carrier/tracking reference and status timeline.
- Merchant order exports and clear gross sales, supplier cost, gateway fees and estimated margin.
- Responsive seller workspace with mobile navigation and no desktop-only compressed dashboard.

## Acceptance criteria before calling the product launch-ready

1. Two independent merchant accounts receive distinct permanent account IDs and workspace IDs.
2. Merchant A cannot read or change Merchant B's catalog, customers, orders, supplier listings or fulfilment tasks.
3. A supplier can publish a wholesale offer and a reseller can import it with a separate retail price.
4. A customer can place and pay for an order on the reseller's storefront; the server reserves the supplier's stock atomically.
5. A failed payment can be retried without a duplicate fulfilment task; explicit cancellation releases supplier stock exactly once.
6. A paid order appears in both the reseller's order view and supplier fulfilment queue.
7. The supplier can update dispatch/shipping status and tracking reference; the reseller can see the updates.
8. The buyer can view a safe order status page from the opaque tracking link.
9. NGN calculations, Nigerian phone/address validation, small-screen checkout and mobile seller navigation pass browser tests.
10. Real Paystack and Flutterwave sandbox success, decline, timeout, duplicate event and invalid-signature tests pass before payment activation.

## Engineering boundary

Keep all Commerce data in the dedicated Victor Commerce Supabase project. Do not use the ProofPort/Bistre database or any Aivanta resources. Develop migrations and tests against disposable local Supabase in CI. Do not apply new migrations to the shared Preview/Production Commerce database or promote a production deployment until the migration, RLS, payment and two-account acceptance gates pass.
