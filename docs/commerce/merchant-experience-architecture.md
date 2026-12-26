# Merchant experience architecture

## Goal

Give merchants a calm, predictable workspace that helps them complete everyday work without making them scan a wall of navigation links or read long explanations. The interface should feel welcoming at first sign-in and remain efficient as a business adds products, people, orders and channels.

## Navigation model

The persistent merchant navigation is grouped around tasks:

| Group | Destinations |
| --- | --- |
| Overview | Business dashboard |
| Sales | Orders, point of sale, social commerce |
| Catalogue | Products, categories and collections, inventory and warehouses |
| Storefront | Stores and channels, Store Builder, custom domains |
| Operations | Shipping and tracking, suppliers, purchasing, dropshipping |
| Customers and insights | Customers, CRM, business intelligence, analytics, business reports |
| Finance | Finance and accounting, payment recovery |
| Workspace and tools | AI operations, automation, team and permissions, integrations, developer tools, allowlisted platform operations |

Groups expose only routes permitted by the signed-in user's existing merchant role. Cashiers get a focused point-of-sale destination. Platform operations remain controlled by the server-side operator allowlist. Navigation visibility is not a substitute for server authorization.

## Page focus rules

Each destination should have one primary job and a small number of secondary actions. Avoid putting unrelated workflows into one long page.

- **Overview:** concise business snapshot, recent activity and a few next steps. Operational identifiers stay behind a disclosure.
- **Sales / Orders:** list, search and filter orders. Complex payment and courier actions are revealed only when a row is opened. A dedicated order detail view remains the next step for payment history, fulfilment transitions, delivery proof, returns and refunds.
- **Catalogue / Products:** catalogue search, status and taxonomy filters live on the products page. Product creation has its own `/products/new` route with sections for product details, price and stock, and catalogue/delivery information. Product editing, variants and media remain progressive disclosures on each product row until their dedicated detail route is introduced.
- **Inventory:** stock levels remain visible first. Adjustments, warehouse creation, transfers, cycle counts, replenishment rules and technical reservation recovery are progressively disclosed.
- **Storefront:** store identity and publication overview stays on the primary page. Pickup addresses and Nigerian delivery zones are collapsed until needed; store design, domain connection and sales-channel authorisation remain separate focused tasks.
- **Customers:** the customer portfolio and relationship activity remain primary. New customer/lead creation and segment setup are collapsed until needed; profile edits, notes and customer order history are revealed per customer.
- **Operations:** the purchase-order pipeline stays visible while order creation, goods receipt, invoice recording and settlement are progressively disclosed. Dropshipping keeps the supplier marketplace central while supplier-profile setup, listing creation and secondary supplier/reseller lists are collapsed until needed. Dedicated purchase-order and supplier detail routes remain follow-up work.
- **Finance:** financial reporting period and integrity indicators stay prominent; trial balance, expense submission, manual journals, ledger history, statements and bank reconciliation open as separate disclosures.
- **Social commerce:** inbox first; each conversation gets its own focused workspace. Channel authorisation and automation settings remain separate from daily replies.

These are page-structure requirements for the next UI pass, not a claim that every detail route has already been implemented.

## Visual and interaction standards

- Keep a consistent page header: concise title, one-sentence purpose and one primary action.
- Use progressive disclosure for advanced controls, secondary metadata and infrequent actions.
- Prefer short labels and helper text. Explain a field beside the field, not in a long paragraph above the form.
- Keep tables focused on scanning. Put complex actions on a detail page or in a deliberate side panel.
- Use one strong primary action per page; secondary actions should be visually quieter.
- Keep form steps short. Group related fields and preserve entered values after validation errors.
- Use visible keyboard focus, semantic headings, labelled controls and a skip-to-content link.
- Make mobile navigation a deliberate menu, not a horizontal strip containing every destination.
- Keep tap targets comfortable, avoid horizontal page overflow and preserve table alternatives on small screens.
- Show real account and workspace context. Never invent sales, progress, recommendations or operational status to make an empty store look active.

## First-run experience

The first workspace screen should greet the merchant by their supplied account name when available, explain what creating the workspace provisions, and ask only for the business name, workspace address and default currency. It should not ask the merchant to configure payment credentials or delivery integrations before they have a business workspace.

The dashboard should use the merchant's supplied name when available, prioritise live business data, provide a small set of useful next steps and keep permanent account/business identifiers out of the main visual flow.

## Scope of the navigation refinement

The navigation, responsive menu interaction, semantic application shell, personalised first-workspace welcome, compact dashboard hierarchy, separated product-creation route, focused product form, collapsible store delivery configuration and progressive disclosure for inventory operations, finance, purchasing, CRM, team administration and dropshipping are included in this refinement. The page-focus rules above define the next route-by-route UI work; business operations, permissions, payment flows and database behavior must remain unchanged and must not be described as complete unless their own tests and live verification support that claim.
