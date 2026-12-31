# Commerce platform financial model

This document defines the initial Nigeria-first Commerce pricing, marketplace commission and company-ledger implementation. It distinguishes ledger records from payment-provider functions that are not yet available.

## Commercial rules

| Plan | Monthly | Annual | Trial |
|---|---:|---:|---:|
| Free | ₦0 | ₦0 | None |
| Starter | ₦7,500 | ₦75,000 | 14 days |
| Growth | ₦20,000 | ₦200,000 | 14 days |
| Pro | ₦50,000 | ₦500,000 | 14 days |
| Enterprise | Custom agreement | Custom agreement | Negotiated |

All amounts are integer minor units. Annual pricing equals ten monthly payments (two months free). A trial does not collect or automatically charge a payment method when the 14 days end. The merchant must initiate an explicit checkout. After the first successful paid checkout, the merchant is enrolled in a provider-managed recurring plan for the selected interval.

The Free plan has no numeric catalogue/store cap in this migration. A numeric quota must not be enforced until the limit and its customer-facing disclosure are approved.

## Marketplace commission

Commerce's marketplace commission is 2% (200 basis points) and applies only to orders that have a trusted server-recorded marketplace attribution. The commission base is the order's merchandise subtotal; delivery is excluded. Separately-collected taxes are not added to the base. The current order model does not expose a separate discount field, so a future discount feature must ensure subtotal_minor is the post-discount merchandise subtotal before it can be used as the commission base.

Orders originating from a merchant's own storefront, WhatsApp, POS, social channels, or a merchant-supplied direct link must not acquire a marketplace attribution and must not incur marketplace commission.

The database has a service-role-only attribution RPC, a paid-order commission trigger, a 2% commission ledger posting, and proportional commission reversal for provider-verified refunds. The current storefront checkout does not yet create marketplace attribution records and there is not yet a public Commerce marketplace browsing/redirect experience. Therefore this release must not claim that live customer orders are currently assessed the commission. Commission assessment remains dormant unless a trusted marketplace path writes the attribution before payment.

## Merchant settlement statements

The migration creates workspace-scoped settlement statements showing eligible marketplace GMV, commission, verified refunds/adjustments and calculated merchant proceeds, separately for one currency and one period. Statements are reports, not bank transfers. Their payout state starts as not_configured.

There is no merchant payee onboarding, provider split-account registration, verified transfer API, transfer retry/recall workflow or payout reconciliation in this release. No settlement may be labelled paid or represented as funds sent until those components are implemented and provider-confirmed. Commerce must not describe merchant funds as its own revenue or imply that it is a licensed custodian or payment processor.

## Company accounting

The company ledger is separate from every merchant workspace's accounting ledger.

- Verified subscription cash is debited to provider clearing and credited to deferred subscription revenue.
- The worker recognizes that deferred amount over the invoice's service period.
- Marketplace commission is recorded as commission receivable and commission revenue only when a trusted-attributed order has a verified successful payment.
- Provider-verified merchandise refunds reverse the corresponding commission.
- Platform expenses post a balanced expense/clearing entry.
- Provider fee statements can be recorded and reconciled separately.
- Posted entries and their lines are immutable. Corrections require new reversal or adjustment journals; they are never overwritten.
- Each report is generated for one currency. Different currencies must never be summed into a single NGN total.

Trial balance, period profit-and-loss and cumulative balance-sheet RPCs expose company financial statements only to the server-side platform finance service. The dashboard labels unavailable metrics such as CAC, cash runway and LTV/CAC as unavailable instead of manufacturing figures.

## Provider-managed recurring subscriptions

Paid Starter, Growth and Pro plans are provisioned as recurring plans with the selected payment provider. Commerce does not retain card numbers, CVVs, reusable authorization codes, Paystack email tokens or Flutterwave secrets. It stores provider plan/subscription identifiers, the billing email needed for provider reconciliation, environment, interval, amount, currency and verified renewal state.

- **Paystack:** the initial checkout is initialized with the Paystack plan code. Paystack schedules the subsequent debit and sends signed subscription/invoice/charge events. Paystack does not automatically retry a failed subscription debit. A merchant must complete a verified recovery payment; Commerce then re-enables the existing provider subscription. The provider-hosted management link is used to update the payment method.
- **Flutterwave:** the initial checkout is initialized with a payment-plan ID. Flutterwave manages subsequent charges and retries a failed charge up to three more times before cancelling the subscription. Commerce does not start a second charge while that provider retry cycle is in progress. Subsequent charge webhooks are matched against Flutterwave's subscription lookup and the unique billing-email/plan mapping; ambiguous matches are rejected.
- **Renewal posting:** a signed webhook is only a notification. The payment worker verifies the transaction with the provider and exact amount, currency, environment, reference and transaction identifier before the database can mark an invoice paid, extend the service period or post deferred revenue.
- **Idempotency:** provider event identifiers and transaction identifiers are unique. Duplicate deliveries cannot create a second invoice payment, subscription period or ledger journal. Conflicting payloads and ambiguous tenant mapping fail closed for review.
- **Cancellation:** cancellation is sent to the provider first, then recorded in Commerce. Paid access continues to the already-paid period end; reactivation is permitted only while that period is still active and the provider confirms reactivation.
- **Plan changes:** changing provider, plan or interval is not a self-service proration workflow. An existing recurring contract must be cancelled/ended before a new plan is started. No silent mid-cycle charges or automatic upgrades occur.

The plan trial is 14 days. The subscription worker expires trials to Free and runs deferred-revenue recognition. Trials do not automatically convert to paid subscriptions. A seven-calendar-day failed-renewal grace period remains a proposal only. The database keeps grace_period_policy_approved=false and grace_period_days=null; past-due access is not extended while this policy is unapproved.

## Access control

All new public-schema tables enable RLS. Merchants receive only workspace membership-scoped reads for their own subscription, invoice, notification, attribution, commission and settlement records. Company journals, accounts, expenses, revenue schedules and provider reconciliation records have no browser-role table grants or policies. Platform write operations use guarded server-side functions. The finance dashboard and expense action require the platform operator allowlist.

## Operational gates

1. Apply the migration to a disposable database restored from the latest actual Commerce archive, not directly to production.
2. Run every migration from a clean database and every rollback-based SQL test.
3. Pass Application CI and Database CI, including Deno checks and merchant/storefront Playwright acceptance tests.
4. Configure Preview-only provider sandbox keys, webhook signing secrets, a separate rehearsal database and a single payment-worker schedule. Never point Preview at the Production database.
5. Deploy the payment worker only after Vault secret names, the queue/lease behaviour, webhook signature configuration and queue monitoring are verified.
6. Run real provider sandbox initialization, recurring-plan enrollment, initial payment, signed subscription/charge events, failed payment, retry behavior, cancellation, reactivation, transaction verification, reconciliation and duplicate-event scenarios against an isolated Preview database.
7. Complete the marketplace customer discovery and signed attribution path before enabling commission assessment on live marketplace orders.
8. Complete merchant payee onboarding, verified provider transfers and payout reconciliation before claiming merchant settlements are paid.
9. Restore the actual encrypted database and media archive in isolated CI and verify checksums before authorizing any production migration or deployment.

The current production Commerce database is behind the repository migration history. This migration is not approved for direct production application.