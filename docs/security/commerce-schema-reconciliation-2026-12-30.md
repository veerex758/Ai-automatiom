> **SUPERSEDED SNAPSHOT — do not use the counts below for the current rollout.**
>
> This report records the earlier 62-row rehearsal / 65-table snapshot from the first security remediation pass. The current live comparison is documented in [Commerce Production migration rollout plan — 30 December 2026](commerce-production-migration-rollout-2026-12-30.md).
>
> Current read-only snapshot: rehearsal **101 migration rows / 104 public tables**; Production **42 migration rows / 29 public tables**. All Production tables exist in rehearsal; 75 tables are rehearsal-only. Ten shared tables have rehearsal-only columns or updated role/check constraints. The three old cashier/staff-permission/multiple-workspace migrations are intentionally superseded by `commerce_role_compatibility_workflows`; they must not be replayed or fabricated into history.
>
> Production remains unchanged. No Production migration, secret, worker activation or deployment has been applied.
>
> ---
>
# Commerce schema reconciliation — 30 December 2026

## Scope and safety boundary

This report compares the live Commerce database with the dedicated migration-rehearsal database and records the security changes applied only to rehearsal.

- Production: `ooflgfianrnbgtrnispu`
- Rehearsal: `jrfypotibqlloknhycsi`
- `main` reference: `1b81a1d50f7acb2611c7ec3757d8cb96a57bd452`
- `main` migration files in that snapshot: 80
- Current security branch adds four narrowly scoped migrations and applies one additional existing `main` migration to rehearsal.
- No Production SQL/DDL, migration history, live credentials, worker activation or deployment was changed.

## High-level structural comparison

| Measurement | Production | Rehearsal after remediation |
|---|---:|---:|
| Public base tables | 29 | 65 |
| Public relation columns (tables/views) | 330 | 734 |
| Public indexes | 124 | 226 |
| Public RLS policies | 48 | 88 |
| Public triggers | 9 | 22 |
| Functions in public + commerce_private | 117 | 205 |
| Public base tables without RLS | 0 | 0 |

All 29 Production public base tables exist in rehearsal. The column comparison found no Production-only public relation column; rehearsal has 404 additional columns, including the 36 extra tables. Storefront editor settings are now returned through a workspace/role-checked RPC rather than a security-definer view. The index comparison found no Production-only index definition; rehearsal has 102 additional indexes. Rehearsal also has 13 additional public triggers and 88 additional function/signature entries. These additions are not automatically safe to promote: they cover newer finance, purchasing, inventory, business management, social commerce, AI approvals and operational workflows.

Generated constraint names differ between separate Postgres databases. Raw constraint-name counts are not a semantic equivalence test. A complete release sign-off must compare each foreign-key, unique, primary-key and check-constraint definition by table and column semantics, not only generated names.

## Confirmed high-risk Production authorization findings

These are live Production observations. Their corresponding controls have been applied and tested in rehearsal, but Production remains unchanged.

| Production object | Current Production access | Risk |
|---|---|---|
| `commerce_customers` | `members manage customers` is an `ALL` policy based only on workspace membership | Ordinary members without CRM permissions can read/manage customer PII. |
| `commerce_sales_channels.settings` | Authenticated users have SELECT on the `settings` JSONB column; `members read sales channels` covers all workspace members | Private integration/storefront configuration could be read by non-admin staff. No settings values were inspected. |
| `commerce_audit_logs` | `members read audit logs` based only on membership | Security, finance and integration activity is visible to ordinary workspace members. |
| `commerce_orders` / `commerce_order_items` | Membership-wide SELECT policies | Customer/order information is readable by roles that lack `orders.read`. |
| `commerce_payment_attempts` | Membership-wide SELECT policy | Provider references, amounts, statuses and reconciliation metadata are readable by roles without finance permissions. |

Production grants authenticated users broad column SELECT on `commerce_sales_channels`, including `settings`. The production row policy limits the rows to a workspace, but does not limit which member within that workspace can read the JSON settings.

### Payment retry environment mismatch

Production has `commerce_payment_attempts.provider_environment`, but the live RPC is the older four-argument overload:

`public.create_guest_commerce_payment_retry(text,text,text,text)`

Its wrapper does not accept a provider environment. The repository migration `20261223010000_commerce_payment_retry_environment.sql` adds the environment parameter and mismatch rejection. This migration is not recorded in Production.

The `provider_environment` column defaults to `unknown`; the Production payment-attempt table returned no rows at the time of the audit. That means no existing attempts were observed, not that the future retry path is safe. The payment-retry migration must be reconciled and tested before enabling retries in Production.

## Rehearsal security remediation and verification

The following changes have been applied to rehearsal and added to the security branch:

1. **Customer privacy:** Removed membership-wide customer `ALL` policies. Customer access now follows `crm.read` / `crm.manage`.
2. **Sales channel settings:** Applied `commerce_restrict_sales_channel_settings_read` and `commerce_sales_channel_metadata_update_policy`. Browser users receive only safe metadata columns; private settings are returned only by `get_commerce_storefront_editor_settings(uuid)`, which checks the caller's workspace owner/admin role. The flagged security-definer view was dropped. Updates are limited to `display_name` and `status`.
3. **Audit logs:** Added `commerce_audit_log_access_hardening`. Only workspace owners/admins can read audit history.
4. **Orders and financial data:** Added `commerce_order_and_payment_read_permissions`. Orders and order items require orders or finance permissions; payment attempts require explicit finance permissions.
5. **Trigger functions:** Revoked direct API-role execution from `SECURITY DEFINER` trigger functions in `commerce_private`. Trigger bindings remain installed.
6. **Worker RPCs:** Restricted 16 payment/shipment queue, claim, secret-read, reconciliation, delivery and webhook-management RPCs to `service_role` only. Direct guest-order creation RPCs are also `service_role` only; the validated server checkout API remains the guest purchase path, and opaque-token order-status lookup remains public.
7. **RLS:** All 65 rehearsal public base tables remain RLS-enabled.

Rollback-based rehearsal tests passed:
- Ordinary staff cannot read/create/update customer records; CRM-enabled support retains same-workspace access and cannot cross tenants.
- Staff cannot read or update private sales-channel settings; owners/admins can call the guarded settings RPC for their workspace, and cross-workspace access is denied.
- Staff cannot read audit logs; owners/admins can read only their own workspace's audit entries.
- Ordinary staff cannot read orders, order items or payment attempts.
- Customer support can read its workspace's orders/items, but not payment attempts.
- Finance managers can read their workspace's orders/items/payment attempts; a business manager can read orders but not payment attempts without finance permissions.
- Zero client/service-role-executable SECURITY DEFINER trigger functions remain. A service-role insert also verified that database trigger functions continue to run through their installed trigger bindings.
- All 16 worker-only RPCs reject `anon` and `authenticated` execution while retaining `service_role` execution. Direct guest-order creation is service-role-only; guests still use the validated checkout API and retrieve status through the opaque public token. Only the specifically required rate-limit RPCs remain anonymously callable.
- Supabase Security Advisor no longer reports a security-definer view or worker RPCs accessible to anon. It still flags five anonymous `SECURITY DEFINER` RPCs (two rate-limit counters and public discovery/category/storefront-domain resolvers), authenticated application RPCs, and leaked-password protection disabled. Review the rate-limit inputs and every authenticated function's internal workspace permission checks; do not treat the advisor's warning count alone as proof of exploitability.
- Zero public base tables have RLS disabled.

All these test fixtures roll back.

## Migration-history reconciliation

The repository `main` snapshot contains 80 migration files.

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

Rehearsal now has 62 migration-history rows:
- 56 names corresponding to current `main` migration files;
- five security-branch migrations;
- one rehearsal-only constraint-validation migration.

Twenty-four current `main` migration names remain absent:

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
commerce_staff_permissions_and_purchasing_access
commerce_crm_manual_segment_membership
commerce_inventory_role_permissions
commerce_social_commerce
commerce_business_management_completion
commerce_social_whatsapp_bridge
commerce_social_whatsapp_order_conversion
commerce_shipment_handoff_otp
commerce_business_intelligence
commerce_multiple_business_workspaces
commerce_operations_notification_acknowledgement
commerce_delivery_address_policy_hardening
```

Some migration names have matching names but different recorded timestamp versions. Compare by migration name and actual schema effect; do not blindly insert history rows, delete migration rows, reset the database, or replay every file.

## Automated security controls

- Application CI runs Gitleaks against the PR/push commit range, `npm audit --audit-level=high`, the focused SQL security-regression runner, the complete SQL suite, database advisors, unit tests and browser acceptance.
- Database CI runs the focused security suite plus all SQL regressions, with database security-advisor errors blocking CI.
- The `Security Scanning` workflow runs Gitleaks and dependency auditing on changes and weekly; it passed on the current security branch commit during this remediation.
- Dependabot is configured for weekly npm and GitHub Actions dependency updates.
- The production-release workflow now has a separate security-verification dependency, requires the database security regressions, and refuses to deploy when `COMMERCE_PAYMENT_WORKER_ENABLED` is anything other than `false`. The payment worker remains fail-closed until sandbox lifecycle verification is complete.

## Worker and integration readiness

The following blockers were observed:

- Production and rehearsal Edge Function inventories were empty.
- Rehearsal Vault contained no secrets.
- Rehearsal had no `cron` schema/jobs; `pg_cron` and `pg_net` were available but not installed.
- GitHub scheduled worker/monitor jobs failed before processing because required repository variables/secrets were empty: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `COMMERCE_OPERATIONS_CRON_URL` and `CRON_SECRET`.
- Vercel Preview provider credentials are stored as write-only Secrets and could not be exported into rehearsal Vault through the connected tools.

Worker deployment and end-to-end sandbox payment verification remain blocked pending authorized provisioning of credentials and scheduler configuration. Keep `COMMERCE_PAYMENT_WORKER_ENABLED=false` until the complete sandbox path is proven.

## Secret and authentication status

- `COMMERCE_HANDOFF_OTP_SECRET` was rotated and is now a Vercel Preview Secret.
- `TERMII_API_KEY` was changed to Vercel Secret visibility, but provider-side rotation still requires the Termii dashboard.
- Supabase Security Advisor reported leaked-password protection disabled in Production. It was not enabled because the available connected Supabase actions do not provide Auth security-setting updates.
- MFA enforcement/factor coverage and session lifetime/revocation settings still need an Auth dashboard review.

## Required next steps before Production approval

1. Reconcile and semantically compare every missing migration and schema object in rehearsal; verify FK/unique/check definitions, index definitions, RLS policy expressions, function bodies/grants and trigger bindings.
2. Resolve the environment-bound payment retry migration; prove same-environment acceptance and cross-environment rejection, signed webhook verification, provider transaction reconciliation, amount/currency binding and idempotency.
3. Provision the dedicated worker Vault secrets, install the scheduler extensions and deploy the Edge Function only after sandbox provider credentials are available.
4. Configure GitHub Actions variables and protected worker secrets; run worker, health-monitor and inventory-recovery workflows successfully.
5. Enable leaked-password protection; review MFA, session lifetimes, session revocation and email-confirmation policy in Supabase Auth.
6. Run authorized BOLA/IDOR, privilege-escalation, payment-tampering, SSRF, webhook replay and authentication penetration tests against an isolated sandbox deployment.
7. Obtain explicit release approval before any Production migration, credential rotation, worker activation or deployment.

A green CI result, successful rehearsal migration or RLS-enabled table count alone is not a Production security sign-off.
