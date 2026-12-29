# Commerce schema reconciliation — 30 December 2026

## Scope and safety boundary

This is a read-only structural comparison of the live Commerce database and the dedicated migration-rehearsal database, plus a record of the one hardening migration applied to rehearsal during this remediation.

- Production: `ooflgfianrnbgtrnispu`
- Rehearsal: `jrfypotibqlloknhycsi`
- Repository snapshot: `main` at `1b81a1d50f7acb2611c7ec3757d8cb96a57bd452`
- Migration files in that repository snapshot: 80
- No production database migration, schema change, secret change, or deployment was performed.

## High-level structural comparison

| Measurement | Production | Rehearsal |
|---|---:|---:|
| Public tables | 29 | 65 |
| Public columns | 330 | 734 |
| Public indexes | 124 | 226 |
| Public RLS policies | 48 | 88 |
| Public triggers | 9 | 22 |
| Functions in public + commerce_private | 117 | 204 |
| Public tables without RLS | 0 | 0 |

All 29 Production public tables also exist in rehearsal. The comparison found no Production-only public column or Production-only public index definition. Rehearsal contains 36 additional public tables, 404 additional public columns, 102 additional public indexes, 41 additional policies, 13 additional public triggers and 88 additional callable/function-signature entries compared with Production. Those additions are not automatically safe to promote: they cover newer business-management, finance, purchasing, social commerce, AI approvals, inventory and operations functionality.

Generated constraint names differ substantially between separate Postgres databases. Raw constraint-name counts are therefore not a semantic equivalence test. A complete constraint sign-off must compare each foreign-key, unique, primary-key and check-constraint definition by table and column semantics, not by generated name.

## Confirmed authorization drift

Production still has the permissive `members manage customers` policy on `public.commerce_customers`:

- Command: `ALL`
- Role: `authenticated`
- USING / WITH CHECK: workspace membership only

That policy is broader than the CRM permission policies and is OR-combined with them by PostgreSQL. This allows ordinary workspace members without CRM permission to read or manage customer profiles.

Rehearsal now has only the specific CRM customer policies:
- `CRM roles read customer profiles`
- `CRM managers create customer profiles`
- `CRM managers update customer profiles`

The broad membership-wide customer policy was removed from rehearsal by migration `commerce_tenant_customer_and_trigger_privileges_hardening`. A regression test with two workspaces, ordinary staff and a CRM-enabled support role passed on rehearsal. Production remains unchanged and still requires this migration after release approval.

## Confirmed payment-retry drift

Production has `commerce_payment_attempts.provider_environment`, but the Production RPC is the older four-argument overload:

`public.create_guest_commerce_payment_retry(text,text,text,text)`

Its wrapper does not accept a provider environment. The repository migration `20261223010000_commerce_payment_retry_environment.sql` replaces that API with a five-argument, environment-bound operation and rejects environment mismatches. That migration name is not recorded in Production. Rehearsal has the newer five-argument operation.

This is a high-priority financial-integrity blocker. Do not work around it by marking the migration as applied: verify the full internal function body, RPC grants, retry references and environment column constraints in the rehearsal release stack, then apply through an approved, tested migration sequence. The Production payment-attempt table currently returned no rows in the inspection query; this means no existing attempts were observed, not that the defect is harmless for future retries.

## Migration-history reconciliation

The repository contains 80 current migration files.

### Production

Production has 42 migration-history rows. Thirty-eight current repository migration names are absent:

```text
commerce_developer_api
commerce_returns_refunds
commerce_store_domains
commerce_durable_outbound_webhooks
commerce_operations_observability
commerce_bank_transfer_confirmation
commerce_product_variant_options
commerce_cashier_roles
commerce_consolidate_order_address_select_policies
commerce_ai_agent_approvals
commerce_product_category_tree_collections
commerce_whatsapp_cloud_api
commerce_domain_ssl_publication_events
commerce_storefront_versioning_security
commerce_restrict_sales_channel_settings_read
commerce_sales_channel_metadata_update_policy
commerce_payment_retry_environment
commerce_inventory_operations
commerce_business_operations
commerce_business_operations_hardening
commerce_staff_permissions_and_purchasing_access
commerce_crm_manual_segment_membership
commerce_inventory_role_permissions
commerce_reporting_and_queue_recovery
commerce_cash_pos_ledger_timing
commerce_social_commerce
commerce_business_management_completion
commerce_period_financial_statements
commerce_storefront_editor_settings_rpc
commerce_order_accounting_trigger_recovery
commerce_social_whatsapp_bridge
commerce_social_whatsapp_order_conversion
commerce_shipment_handoff_otp
commerce_business_intelligence
commerce_ai_approved_catalogue_operations
commerce_multiple_business_workspaces
commerce_operations_notification_acknowledgement
commerce_delivery_address_policy_hardening
```

### Rehearsal

Rehearsal had 54 migration-history rows at the time of comparison. Fifty-two corresponded to current repository migration names; 28 current repository migration names were absent:

```text
commerce_developer_api
commerce_returns_refunds
commerce_store_domains
commerce_durable_outbound_webhooks
commerce_operations_observability
commerce_bank_transfer_confirmation
commerce_product_variant_options
commerce_cashier_roles
commerce_consolidate_order_address_select_policies
commerce_whatsapp_cloud_api
commerce_domain_ssl_publication_events
commerce_storefront_versioning_security
commerce_restrict_sales_channel_settings_read
commerce_sales_channel_metadata_update_policy
commerce_payment_retry_environment
commerce_staff_permissions_and_purchasing_access
commerce_crm_manual_segment_membership
commerce_inventory_role_permissions
commerce_social_commerce
commerce_business_management_completion
commerce_storefront_editor_settings_rpc
commerce_social_whatsapp_bridge
commerce_social_whatsapp_order_conversion
commerce_shipment_handoff_otp
commerce_business_intelligence
commerce_multiple_business_workspaces
commerce_operations_notification_acknowledgement
commerce_delivery_address_policy_hardening
```

Rehearsal also contains a local-only migration named `rehearsal_validate_restored_constraints` and the new hardening migration. Several migration names have equivalent names but different recorded timestamp versions from the repository filenames. Compare by migration name and actual schema effect; do not blindly insert history rows, delete migration rows, reset the database, or replay all files.

## Worker and integration readiness

The following were directly observed:

- Production and rehearsal Edge Function inventories were empty.
- Rehearsal Vault contained no secrets.
- Rehearsal had no `cron` schema/jobs, and `pg_cron` / `pg_net` were available but not installed.
- GitHub scheduled worker/monitor jobs failed before processing because required repository variables/secrets were empty: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `COMMERCE_OPERATIONS_CRON_URL` and `CRON_SECRET`.
- Vercel has Preview-only Secret entries for provider credentials, but their values are write-only and were not exportable through this inspection. They were not copied into Supabase Vault.

Therefore worker deployment and end-to-end payment verification remain blocked pending authorized provisioning of credentials and scheduler configuration. Keep `COMMERCE_PAYMENT_WORKER_ENABLED=false` until the complete sandbox path is proven.

## Hardening performed in rehearsal

Migration `commerce_tenant_customer_and_trigger_privileges_hardening`:
1. Drops the broad `members manage customers` and obsolete `non-cashier members manage customers` policies.
2. Revokes direct API-role execution from `SECURITY DEFINER` trigger functions in `commerce_private`; the triggers remain installed and invoke the functions as database triggers.

Verification on rehearsal:
- Staff customer SELECT/INSERT/UPDATE denied.
- CRM-enabled support can read/update its own workspace customer.
- The same support user cannot access another workspace's customer.
- No broad `ALL` customer policy remains.
- No SECURITY DEFINER trigger function is executable by anon/authenticated/service_role.
- No public table has RLS disabled.

## Required next steps before Production approval

1. Reconcile and semantically compare every missing migration and schema object in rehearsal; verify FK/unique/check constraints, index definitions, RLS policy expressions, function bodies/grants and triggers.
2. Specifically resolve the environment-bound payment retry migration; test sandbox-to-sandbox and production-to-production matching, reject cross-environment retries, verify signed webhook + provider API reconciliation, and prove idempotency.
3. Provision the dedicated worker Vault secrets and deploy the Edge Function only after sandbox provider credentials are available.
4. Configure the GitHub Actions URL, project reference and protected worker credentials in repository/environment settings; run the worker, monitor and inventory recovery workflows successfully.
5. Enable leaked-password protection, review MFA factors/enforcement and session controls in Supabase Auth settings.
6. Run authorized API/BOLA/IDOR, role-escalation, payment-tampering, SSRF, webhook replay and authentication penetration tests against an isolated sandbox deployment.
7. Obtain explicit release approval before any Production migration, credential rotation, worker activation or deployment.

A green CI result, successful rehearsal migration, or RLS-enabled table count alone is not a Production security sign-off.
