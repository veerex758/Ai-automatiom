# Cashier access model

This document describes the staged cashier role on `feat/commerce-foundation`. It becomes effective only after the cashier-role migration is approved and applied to the Commerce database.

## Intended use

A cashier is a counter-sales operator, not a workspace administrator. The account is intended for a physical point-of-sale workflow where the cashier records cash received, gives the recorded change, and prints or views the receipt for that sale.

## Allowed capabilities

- Open the Point of sale screen.
- Read active catalogue variants, prices and inventory availability needed to ring up a sale.
- Create a walk-in sale through an active physical POS channel.
- Record cash received. The database validates the tender against the calculated sale total and records change.
- Read the cashier's own POS order, line items and cash payment attempt.
- View and print the receipt for that own sale.

## Explicitly denied capabilities

- Browse or change the customer directory.
- Attach a customer record to a cashier-created transaction.
- Create bank-transfer, Paystack or Flutterwave transactions.
- Confirm bank transfers, retry or reconcile provider payments, issue refunds or change payment settings.
- Browse another operator's orders, payment attempts or audit history.
- Change order status, fulfilment status, products, variants, inventory, stores, storefront design, domains, developer credentials, webhooks or team invitations.

## Enforcement

The restriction is not implemented as a navigation-only rule. The staged migration:

1. Adds a distinct `cashier` membership/invitation role.
2. Stamps each newly-created POS order with its authenticated creator.
3. Restricts cash order creation to an active POS sales channel, a null customer, and the cash tender workflow.
4. Allows cashiers to read only their own POS orders and related order items/payment attempts under RLS.
5. Removes customer-directory access and blocks the legacy WhatsApp customer-upsert RPC for cashiers.
6. Keeps order, payment, refund, inventory and workspace administration behind their existing authorised functions.

The server action and merchant UI mirror these rules to make the permitted path understandable, but database authorization remains authoritative.

## Required verification before activation

- Database CI must apply the migration to a clean local Supabase instance and pass `supabase/tests/commerce_cashier_role.sql`.
- App CI must pass unit, type, production build and browser tests.
- A sandbox/manual acceptance test should verify a cashier can complete a cash sale, receive the correct change, read only that receipt, and is denied when attempting to change the submitted provider or customer ID.
- Do not apply the migration to the shared Commerce project or create cashier invitations until the release gate is approved.
