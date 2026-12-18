# African payment and operations workflow

## Bank transfer confirmation

Commerce supports bank transfer as an offline/manual payment method for POS and staff-assisted social orders. A bank transfer attempt starts as **pending**. It is not considered paid when the customer shares a screenshot, receipt or SMS.

An owner, admin or manager can record a transfer only after matching the incoming credit in the merchant's own bank app or statement. The confirmation action requires the transaction reference shown by the bank. The database transaction checks the workspace role, exact order/payment-attempt relationship, exact amount and currency, non-cancelled unpaid order state, and uniqueness of the bank reference. It updates the attempt and order together and writes an audit event. Repeating the same confirmation is idempotent; a reference used to settle another order is rejected. Ordinary staff cannot confirm transfers.

This is a human-reviewed ledger entry, **not bank API verification**. It does not connect to a bank, read account balances, ingest statements, accept screenshots as evidence, or confirm a transfer automatically. Merchants remain responsible for independently checking that funds have arrived and that the reference, amount and currency match.

## Other Africa-first operating boundaries

- Paystack and Flutterwave online checkout remains limited to the verified currency/provider support in the application. Do not infer support for every currency shown during workspace setup.
- Nigerian courier quotes and shipment workflows depend on configured partner credentials and a supported delivery address. No courier should be described as live until a real sandbox/live booking and status callback have been verified.
- POS is browser-based. Cash tender/change are recorded transactionally; hardware tills, printer/card-terminal integrations, offline selling, register sessions and dedicated cashier permissions are not yet implemented.
- WhatsApp order capture is staff-assisted and opens a prefilled chat for a merchant to review and send. Official Cloud API inbox synchronization, opt-in enforcement and automated messaging remain unconfigured.
- Tax, invoicing/accounting rules and country-specific regulatory workflows require product and legal decisions before being enabled for additional African markets.
