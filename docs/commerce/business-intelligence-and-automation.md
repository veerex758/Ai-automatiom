# Commerce Business Intelligence and Automation

## What is included

The Business Intelligence workspace combines persisted operational aggregates, a transparent demand baseline, evidence-backed recommendations and a read-only AI assistant.

### Sales and customer intelligence

The reporting RPC returns paid revenue and paid-order counts for the last 30 complete days, the preceding 30-day comparison, a daily revenue series, sales by channel and top products ranked by paid line-item revenue. Customer metrics are aggregate-only: unique paying customers and repeat purchasers over the most recent 90 days. Customer names, email addresses, phone numbers, delivery addresses and individual order identifiers are not returned by the intelligence RPC.

### Demand forecast

The scheduled intelligence job evaluates active product variants with a 56-day paid-sales history. It gives 70% weight to the recent 28-day sales velocity and 30% to the preceding 28 days, adjusts the result by a recent-versus-prior trend factor capped between 0.75 and 1.25, and estimates 30-day unit demand. It compares that estimate with available inventory (on-hand less reserved) and approved incoming purchase quantities.

Each workspace/variant/day snapshot records the inputs, estimate, shortage, days of cover, computation timestamp and confidence:
- High: sales on at least 18 of the most recent 28 days.
- Medium: sales on at least 7 days.
- Low: fewer than 7 sales days.

This is a deterministic weighted-velocity baseline, not a statistically validated ML model or a guarantee. Seasonality, promotion changes, supplier lead times, returns and out-of-stock lost sales can affect accuracy. Merchants should review supplier lead time and stock rules before placing a purchase order.

### Recommendations and reminders

The refresh job creates or updates workspace-scoped recommendations for projected stock shortages, paid-revenue decline, repeat-purchase activity and unpaid orders older than 24 hours. Each recommendation stores its evidence, severity, suggested action, status and decision audit trail. Accepting or dismissing a recommendation does not itself modify inventory, create a purchase order, change a price, contact a customer or initiate a payment.

The payment reminder count is an internal merchant action queue. It does not automatically send SMS, email or WhatsApp messages. The existing WhatsApp send route requires explicit purpose-based consent and approved templates where required; use that route and its policy checks when a merchant chooses to send a reminder.

Existing Commerce outbound webhooks already queue supported order-created, order-status and payment-status events for configured endpoints. Existing low-stock replenishment scans create internal operations notifications. The intelligence schedule adds refreshes and recommendation generation to the same leased, retried, dead-letter-capable worker.

### Business Assistant

The /business-intelligence page includes a natural-language question interface. The server authenticates the user, checks the reports.read workspace permission, applies the existing per-user AI rate limiter and obtains the aggregate intelligence RPC before calling the configured AI endpoint.

Only bounded aggregates are sent to the model: sales periods, daily totals, sales channels, top product summaries, repeat-customer counts, forecasts, recommendation text and financial totals when the caller separately has finance.read. No customer PII, individual order IDs, payment references, saved addresses or credentials are sent. The assistant is read-only and cannot execute tools or changes. It must state uncertainty when history is sparse and must not present the demand baseline as a guaranteed prediction.

Required AI settings reuse the Commerce server-side configuration:
- COMMERCE_AI_API_KEY
- COMMERCE_AI_ENDPOINT
- COMMERCE_AI_MODEL

No AI credential is committed to the repository. If these settings are absent or the provider fails, the assistant returns an explicit unavailable/error message; it does not invent an answer.

## Permissions and audit

The dashboard and aggregate RPC require reports.read. Financial aggregates are included only when the separate finance.read permission is also present. Recommendation decisions are workspace-scoped, revalidated in the database and written to commerce_audit_logs. Forecast/recommendation tables have RLS and are readable only by authenticated workspace report readers; refresh is service-role-only.

Automation uses the existing durable queue:
- business_intelligence_scan is seeded at a six-hour interval.
- The existing protected Commerce operations cron route enqueues and claims work.
- Jobs use leases, retries, exponential backoff and dead-letter handling.
- A worker failure is recorded against the job and is eligible for the existing retry/recovery path.

## Verification and release boundaries

The migration and SQL test run against a clean, disposable local Supabase database. Application CI runs unit tests, lint, TypeScript, production build, SQL regressions and Playwright browser acceptance. No migration is applied to the connected shared Preview/Production Supabase project by this implementation.

A green local test suite does not prove that the protected worker is deployed or scheduled in the connected project. Before enabling the production schedule, separately verify the operations cron URL, CRON_SECRET, server-side Supabase credentials, AI provider configuration and worker monitoring. Confirm current backups and a restore exercise independently. Real customer message delivery remains subject to channel credentials, consent and provider acceptance.
