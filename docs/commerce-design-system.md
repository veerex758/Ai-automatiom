# Commerce design system

**Product:** Commerce  
**Brand line:** Build. Sell. Grow.  
**Positioning:** An international commerce operating platform with a clear identity of its own.

The design should feel calm, capable and dependable. It must not imitate Shopify, copy an admin template, or resemble a generic AI dashboard. Each module may use a different information architecture, but the same visual language must be recognisable throughout the product.

## 1. Brand tokens

| Token | Value | Use |
| --- | --- | --- |
| Forest | `#123F35` | Primary brand, navigation and primary actions |
| Forest hover | `#0D332B` | Hover and pressed state |
| Ivory | `#F5F2E9` | Workspace and public product canvas |
| White | `#FFFFFF` | Cards, tables, panels and dialogs |
| Ink | `#202923` | Primary text |
| Muted | `#5F6D64` | Secondary text with readable contrast |
| Sage | `#718078` | Quiet supporting accents, not small text on ivory |
| Soft mint | `#DCEBE4` | Selected states and low-emphasis surfaces |
| Amber | `#D99A48` | Sparse emphasis and caution cues |
| Border | `#E4E9E5` | Separators and component boundaries |

The implementation exposes canonical `--commerce-*` variables and maps legacy tokens (`--forest`, `--paper`, `--ink`, etc.) to them. New components should use canonical tokens; legacy aliases remain to avoid a disruptive rewrite.

## 2. Typography

Use self-hosted Inter for interface text, controls, navigation, tables and headings through Next.js font optimisation. The font is bundled with the application rather than requested from a third party at runtime. Keep a system fallback stack. Storefront theme previews are an intentional exception: they must render the merchant's selected storefront typography rather than inherit the merchant-admin font.

Use clear hierarchy:
- Page title: 28–32px, semibold/bold, tight tracking.
- Section title: 15–18px, semibold.
- Body and table text: 13–14px where density permits.
- Supporting labels: 11–12px, with sufficient contrast.
- Monetary values and identifiers: use tabular numerals where available.

## 3. Layout and components

Use an 8-point spacing rhythm (4, 8, 12, 16, 24, 32, 40). Prefer 8px control radii, 12px card radii and 16px large surface radii. Use white surfaces on an ivory canvas, restrained borders and a subtle single-level card shadow. Avoid decorative gradients, glass effects, neon, ornamental statistics and excessive elevation.

The merchant shell uses a solid forest sidebar, a white utility bar, and an ivory working canvas. Active navigation uses a soft mint treatment and a clear visual indicator. At narrower breakpoints, retain the existing responsive navigation behavior.

Shared primitives must remain consistent:
- Buttons: solid forest primary action; white bordered secondary action.
- Inputs: white surface, strong border, explicit label, clear focus ring.
- Tables: legible headers, row separators, horizontal scrolling when necessary, stable empty/loading/error states, and bulk actions near filters.
- Statuses: green for successful/verified/completed, amber for pending/processing, red for failed/cancelled/rejected, and neutral for inactive states.
- Dialogs and popovers: clear title, description, keyboard focus management and predictable dismissal.
- Charts: restrained green series, labelled axes and time ranges; never invent or imply data that is not present.

## 4. Module expression

| Module | Information design |
| --- | --- |
| Dashboard | Decision-support: verified sales, orders, profit where calculated, stock risk, fulfilment exceptions and actionable next steps. |
| Store Builder | Creative canvas plus precise inspector controls, page/section navigation, responsive preview, undo/redo and explicit publish state. Storefront preview keeps the merchant's own theme. |
| Products & inventory | Searchable/filterable data tables, variants, stock locations, adjustments, reservations, transfers and safe bulk actions. |
| Orders | Clear progression from placed to paid, processing, fulfilled, dispatched, delivered, returned or cancelled; actions reflect allowed transitions. |
| Payments & POS | Exact amount/currency, provider and reference, payment state, settlement/reconciliation and receipt context. Avoid celebratory decoration for money movement. |
| Social Commerce | Unified conversation list, channel and identity, customer context, response composer and order conversion actions. |
| Logistics | Shipment timeline, dispatch ownership, tracking events, delivery instructions, proof of delivery, exceptions and returns. |

## 5. Motion and accessibility

Motion exists to communicate state and affordance. Use short colour, border and shadow transitions; avoid hover-lift effects on routine business controls. Honour `prefers-reduced-motion`. Provide visible keyboard focus, logical tab order, semantic headings/landmarks, labelled controls, accessible table structure and status text that is not conveyed by colour alone. Check text contrast against the actual surface; Sage and Amber are supporting colours, not default small-text colours.

## 6. Operational integrity

Visual polish must never imply operational readiness. Metrics, payment states, stock availability, shipment progress and AI recommendations must come from verified application data. Loading, empty, permission-denied, stale, and error states must remain distinct. A visual change must not weaken tenant isolation, business permissions, validation, audit history or approval requirements.
