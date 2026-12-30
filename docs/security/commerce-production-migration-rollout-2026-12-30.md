# Commerce Production migration rollout plan — 30 December 2026

## Status

**Prepared, not approved or executed. Production is unchanged.**

This plan is based on read-only snapshots of the connected Supabase projects and the repository migration directory on the security branch.

- Production project: `ooflgfianrnbgtrnispu` (Vercel Production Commerce connection)
- Rehearsal project: `jrfypotibqlloknhycsi`
- Security implementation branch: `security/tenant-and-trigger-hardening`
- Rehearsal has 108 migration-history rows; Production has 42.
- Repository snapshot used for this plan has 96 migration SQL files.
- No Production migration, SQL write, history repair, data edit, credential change, Edge Function deployment, worker activation or deployment was performed for this plan.

## Verified schema comparison

| Object | Rehearsal | Production |
|---|---:|---:|
| Public base tables | 104 | 29 |
| Public columns | 1,252 | 330 |
| Public views | 4 | 0 |
| Public indexes | 370 | 124 |
| Public RLS policies | 117 | 48 |
| Public triggers | 43 | 9 |
| Functions in `public` + `commerce_private` | 328 | 117 |
| Public base tables without RLS | 0 | 0 |

All 29 Production public base tables are present in rehearsal. Rehearsal has 75 additional public tables. No Production-only public table was found.

Ten shared tables have additional rehearsal columns or a role/check-definition difference:

| Table | Rehearsal additions / differences |
|---|---|
| `commerce_workspace_members` | `custom_role_id`; expanded role definition |
| `commerce_stores` | `discovery_enabled`, `discovery_show_unavailable` |
| `commerce_products` | `category_id`, `public_slug` |
| `commerce_product_variants` | `cost_minor`, `option_values` |
| `commerce_customers` | `lifecycle_stage`, `tags`, `source`, `assigned_user_id`, `last_contact_at` |
| `commerce_orders` | reservation recovery columns, `discount_minor`, `coupon_id`, `created_by` |
| `commerce_order_items` | `unit_cost_minor` |
| `commerce_order_addresses` | marketing email/SMS consent columns |
| `commerce_workspace_invitations` | expanded operational role check |
| `commerce_shipments` | `handoff_verified_at`, `provider_delivered_at` |

The comparison shows an additive rehearsal schema, not a structurally equivalent Production schema. A release comparison must still verify the individual definitions of every Production foreign key, unique/check constraint, index, RLS expression, trigger body and RPC grant after each rollout batch. Generated constraint names alone must not be used as a semantic comparison.

## Production security differences that must be corrected before merchant release

The Production database still has membership-wide policies that grant every workspace member access to sensitive rows:

- `commerce_customers`: membership-wide `ALL` policy.
- `commerce_orders` and `commerce_order_items`: membership-wide read policies.
- `commerce_payment_attempts`: membership-wide read policy.
- `commerce_audit_logs`: membership-wide read policy.
- `commerce_sales_channels`: membership-wide read policy, and authenticated users currently have direct column-level SELECT on `settings`.

The rehearsal security migrations replace these with CRM, order, finance and owner/admin permissions, restrict private sales-channel settings, and narrow worker RPC execution. The Auth signup trigger for permanent account IDs is now restored and non-callable directly by API roles; `commerce_accounts` allows authenticated SELECT under owner RLS and trusted service_role SELECT only, with no anon access or direct writes. Live rollback-based rehearsal regressions for security posture, tenant authorization, channel/audit privacy, order/payment privacy and worker RPC grants passed after those changes.

The rehearsal Supabase advisor still reports five anonymous SECURITY DEFINER RPCs and 58 authenticated-callable SECURITY DEFINER functions; the public anonymous entries include rate-limit and public discovery/domain resolution functions. These require routine-by-routine authorization review, not blanket revocation. Leaked-password protection is still disabled in both projects and must be enabled through Supabase Auth settings before Production release.

## Migration reconciliation rule

Do not repair migration history by inserting arbitrary rows, renaming applied rows, marking unapplied SQL as applied, resetting Production, or blindly replaying every repository file.

The rehearsal ledger still lacks three original migration filenames because their old behavior was superseded by a reviewed compatibility migration:

1. `20261218141600_commerce_cashier_roles.sql`
2. `20261223112000_commerce_staff_permissions_and_purchasing_access.sql`
3. `20261226110000_commerce_multiple_business_workspaces.sql`

Do **not** replay those three original files over the current role model. Their required behavior is represented by a reviewed compatibility stack:

- `20261230160000_commerce_role_compatibility_workflows.sql` preserves the expanded operational/custom-role model while restoring scoped cashier POS, multi-business creation/invitations and purchasing payment-account selection.
- `20261230162000_commerce_cashier_admin_surface_privacy.sql` and `20261230163000_commerce_customer_rpc_permission_guard.sql` constrain cashier administration and the CRM customer-upsert path.
- `20261230169000_commerce_staff_directory_permission_policy.sql` restores workspace-directory reads only to users with the explicit `staff.read` permission; the compatibility regression verifies cross-workspace denial and no implicit directory access for purchasing managers.
- The handoff, account-ID trigger/ACL, legacy policy and rate-limit migrations preserve the security boundaries exercised by the focused suite.

These compatibility paths are covered by cashier, invitation, purchasing, account-ID, staff-directory and multi-business regression tests. The three original history entries were not forged or marked as applied.

The other original missing rehearsal migrations were applied in dependency order and recorded normally. The current rehearsal ledger has 108 migration rows.

## Production candidate migration set

Production currently lacks 54 repository migration names. The following 51 files are the candidate rollout set, in ascending migration-version order, after excluding the three superseded original files listed above. Confirm each source file hash against the reviewed security branch immediately before execution.

```text
supabase/migrations/20261218130000_commerce_developer_api.sql
supabase/migrations/20261218141000_commerce_returns_refunds.sql
supabase/migrations/20261218141100_commerce_store_domains.sql
supabase/migrations/20261218141200_commerce_durable_outbound_webhooks.sql
supabase/migrations/20261218141300_commerce_operations_observability.sql
supabase/migrations/20261218141400_commerce_bank_transfer_confirmation.sql
supabase/migrations/20261218141500_commerce_product_variant_options.sql
supabase/migrations/20261218141700_commerce_consolidate_order_address_select_policies.sql
supabase/migrations/20261218141800_commerce_ai_agent_approvals.sql
supabase/migrations/20261218141900_commerce_product_category_tree_collections.sql
supabase/migrations/20261218142000_commerce_whatsapp_cloud_api.sql
supabase/migrations/20261221100000_commerce_domain_ssl_publication_events.sql
supabase/migrations/20261221120000_commerce_storefront_versioning_security.sql
supabase/migrations/20261221130000_commerce_restrict_sales_channel_settings_read.sql
supabase/migrations/20261222100000_commerce_sales_channel_metadata_update_policy.sql
supabase/migrations/20261223010000_commerce_payment_retry_environment.sql
supabase/migrations/20261223020000_commerce_inventory_operations.sql
supabase/migrations/20261223103000_commerce_business_operations.sql
supabase/migrations/20261223110000_commerce_business_operations_hardening.sql
supabase/migrations/20261223113000_commerce_crm_manual_segment_membership.sql
supabase/migrations/20261223114000_commerce_inventory_role_permissions.sql
supabase/migrations/20261223115000_commerce_reporting_and_queue_recovery.sql
supabase/migrations/20261223117000_commerce_cash_pos_ledger_timing.sql
supabase/migrations/20261224043000_commerce_social_commerce.sql
supabase/migrations/20261224100000_commerce_business_management_completion.sql
supabase/migrations/20261224101000_commerce_period_financial_statements.sql
supabase/migrations/20261224102000_commerce_storefront_editor_settings_rpc.sql
supabase/migrations/20261224103000_commerce_order_accounting_trigger_recovery.sql
supabase/migrations/20261224110000_commerce_social_whatsapp_bridge.sql
supabase/migrations/20261224113000_commerce_social_whatsapp_order_conversion.sql
supabase/migrations/20261224120000_commerce_shipment_handoff_otp.sql
supabase/migrations/20261224140000_commerce_business_intelligence.sql
supabase/migrations/20261224173000_commerce_ai_approved_catalogue_operations.sql
supabase/migrations/20261226120000_commerce_operations_notification_acknowledgement.sql
supabase/migrations/20261226121000_commerce_delivery_address_policy_hardening.sql
supabase/migrations/20261229231518_commerce_tenant_customer_and_trigger_privileges_hardening.sql
supabase/migrations/20261229232353_commerce_audit_log_access_hardening.sql
supabase/migrations/20261229232607_commerce_order_and_payment_read_permissions.sql
supabase/migrations/20261229232920_commerce_restrict_worker_rpc_execution.sql
supabase/migrations/20261229234000_commerce_service_role_private_schema_usage.sql
supabase/migrations/20261230160000_commerce_role_compatibility_workflows.sql
supabase/migrations/20261230161000_commerce_handoff_trigger_privileges.sql
supabase/migrations/20261230162000_commerce_cashier_admin_surface_privacy.sql
supabase/migrations/20261230163000_commerce_customer_rpc_permission_guard.sql
supabase/migrations/20261230164000_commerce_auth_account_id_trigger_restore.sql
supabase/migrations/20261230165000_commerce_accounts_privilege_hardening.sql
supabase/migrations/20261230165500_commerce_accounts_service_read_compatibility.sql
supabase/migrations/20261230166000_commerce_order_payment_legacy_policy_privacy.sql
supabase/migrations/20261230167000_commerce_rate_limit_rpc_privileges.sql
supabase/migrations/20261230168000_commerce_customer_rpc_regex_repair.sql
supabase/migrations/20261230169000_commerce_staff_directory_permission_policy.sql
```

## Reviewed source manifest

The following SHA-1 Git blob identifiers pin the candidate SQL files to the reviewed security branch. Re-fetch and verify these hashes immediately before applying a Production batch; stop if any file differs.

| Production candidate | Reviewed Git blob SHA |
|---|---|
| `20261218130000_commerce_developer_api.sql` | `729dd7436a6a88b8406556e44ce95abcb5329604` |
| `20261218141000_commerce_returns_refunds.sql` | `39ff34caa7cae178da88c17a8a5236e95d460f61` |
| `20261218141100_commerce_store_domains.sql` | `4cc4abc2a842c0be74d96a7d2f506c82cc063e02` |
| `20261218141200_commerce_durable_outbound_webhooks.sql` | `89ad798a86d9c13f791a03c516e225555da946a8` |
| `20261218141300_commerce_operations_observability.sql` | `09d307845905a821c519a4155eb1107ad232f151` |
| `20261218141400_commerce_bank_transfer_confirmation.sql` | `befc213e89757be39449c9609a9d601425e98731` |
| `20261218141500_commerce_product_variant_options.sql` | `05f53c72ff5ff4797fdfe22ac560116e8c093288` |
| `20261218141700_commerce_consolidate_order_address_select_policies.sql` | `3c9cb9217db00211526ca93d55adbb06f1c019b1` |
| `20261218141800_commerce_ai_agent_approvals.sql` | `cd4ab7867ea0706a4ef827cf8a36124c9f542e59` |
| `20261218141900_commerce_product_category_tree_collections.sql` | `172739c9587ec91be4aceb70d26cfd2243deceeb` |
| `20261218142000_commerce_whatsapp_cloud_api.sql` | `cada66abc088141945659217383211157c47184b` |
| `20261221100000_commerce_domain_ssl_publication_events.sql` | `b3f2273529dbe006713495790e6823fdd5088233` |
| `20261221120000_commerce_storefront_versioning_security.sql` | `2ebe77b40eefa99e806553542ecb439d81419c91` |
| `20261221130000_commerce_restrict_sales_channel_settings_read.sql` | `ade576f5106674bc53307fc31767cb07578a2b78` |
| `20261222100000_commerce_sales_channel_metadata_update_policy.sql` | `bfc5c7e262ffe6b299ec74ae1fd7fb6b5cc89ef4` |
| `20261223010000_commerce_payment_retry_environment.sql` | `01f01ae52f7c5fdb8c384b8b87cb7cb695384f23` |
| `20261223020000_commerce_inventory_operations.sql` | `620cf92c88995bc9af5016226b7d038d6009af86` |
| `20261223103000_commerce_business_operations.sql` | `366c56932a6db716aa0de72ecf1834c8d8b8550b` |
| `20261223110000_commerce_business_operations_hardening.sql` | `b4dc9b2d98f049505c58124f80897d0eab0fb57b` |
| `20261223113000_commerce_crm_manual_segment_membership.sql` | `530ea5b4f86bd97d7c0427ee4b16ed2237f7578b` |
| `20261223114000_commerce_inventory_role_permissions.sql` | `2ce42727f3eb4396e0015dec9953622e853b399c` |
| `20261223115000_commerce_reporting_and_queue_recovery.sql` | `5d225d51c12a77461d6c77bf1e437bcea6b2dfae` |
| `20261223117000_commerce_cash_pos_ledger_timing.sql` | `6bb0e3f31970169bab7a61926819646b1c807c85` |
| `20261224043000_commerce_social_commerce.sql` | `fc1c0a64f5b48fa2ff8f3117fd8c330691a5bf7e` |
| `20261224100000_commerce_business_management_completion.sql` | `c22d314e9f6174d7b822018907665367a71e1b13` |
| `20261224101000_commerce_period_financial_statements.sql` | `526301eebd57e798082f5f79b08adfbd7d16f083` |
| `20261224102000_commerce_storefront_editor_settings_rpc.sql` | `8e9472021c86c72767b556a26fd9943d8e786a33` |
| `20261224103000_commerce_order_accounting_trigger_recovery.sql` | `23c3385637256e57bf1b41e105e1afb0b744f914` |
| `20261224110000_commerce_social_whatsapp_bridge.sql` | `4637918549a2045c5746508a0b2235ad2d6058e4` |
| `20261224113000_commerce_social_whatsapp_order_conversion.sql` | `0c481fcbfbbe0c5c8c2933fcc5f7da2629d1cc24` |
| `20261224120000_commerce_shipment_handoff_otp.sql` | `199f9e73ed5d0439c29d14a96798924f3a14f14e` |
| `20261224140000_commerce_business_intelligence.sql` | `0866ac9263d26f1c4f855b931eeea5e0299e5d64` |
| `20261224173000_commerce_ai_approved_catalogue_operations.sql` | `8648169a7e268d7554d3e8fcaa57baa01073f776` |
| `20261226120000_commerce_operations_notification_acknowledgement.sql` | `6ee399153d39a3d3cea5095293b821cec4cda159` |
| `20261226121000_commerce_delivery_address_policy_hardening.sql` | `476be39585fb109c51b056fd1bbf73ca2aa7b4ee` |
| `20261229231518_commerce_tenant_customer_and_trigger_privileges_hardening.sql` | `68a65a27857c81f12a5ab78853cf8e43fb1c6369` |
| `20261229232353_commerce_audit_log_access_hardening.sql` | `c49fec47d0223565edc0230e18b16fa9d601c813` |
| `20261229232607_commerce_order_and_payment_read_permissions.sql` | `055b869b5e9f7cdaaed9f79dbc9ea3e1dd0f774c` |
| `20261229232920_commerce_restrict_worker_rpc_execution.sql` | `b4a7241e355666e14035f0caf4fb40c45128457c` |
| `20261229234000_commerce_service_role_private_schema_usage.sql` | `297ea1a4ff7afc2962de78e56f0a6de6c4afb2f2` |
| `20261230160000_commerce_role_compatibility_workflows.sql` | `eac43b4f8927509bbbd1bede884d13c0fb46076f` |
| `20261230161000_commerce_handoff_trigger_privileges.sql` | `db34a47c9c7a618b2cec24c60419efecfc116e6e` |
| `20261230162000_commerce_cashier_admin_surface_privacy.sql` | `c85d0960a82cf191a3193d2d76665a643638de18` |
| `20261230163000_commerce_customer_rpc_permission_guard.sql` | `905abb2db8225ae20f75bb2ade2099952a9f8400` |
| `20261230164000_commerce_auth_account_id_trigger_restore.sql` | `10ce10dae69d12b82b483c232e69834b7a3c710d` |
| `20261230165000_commerce_accounts_privilege_hardening.sql` | `cebf1d5cb7bb78ec42ea425428da753d96db7661` |
| `20261230165500_commerce_accounts_service_read_compatibility.sql` | `137f74d7d97a9d366575370aa31015c3c0c814a0` |
| `20261230166000_commerce_order_payment_legacy_policy_privacy.sql` | `537fe5f77d8e5acdb4679961ed1ecaa9ef7cf8c0` |
| `20261230167000_commerce_rate_limit_rpc_privileges.sql` | `c5e0afcbb9be0d6c95cf9d8ba6f39493d01ffa7a` |
| `20261230168000_commerce_customer_rpc_regex_repair.sql` | `f107061b25a8b5d04c0e7fb8c498931d7ee662b4` |
| `20261230169000_commerce_staff_directory_permission_policy.sql` | `4e19a8f23de091ad37294e023ee2f14d0fd9e38a` |

## Staged rollout procedure

### Gate 0 — freeze, backup and restore rehearsal

1. Freeze migration changes for the rollout window and record the Production migration ledger and schema fingerprint.
2. Obtain a fresh Production-consistent Supabase backup. Verify a restore into a separate disposable Supabase project; check Auth, Storage and database data required by Commerce.
3. Run a semantic baseline comparison between the restored snapshot and the live Production project. The migration ledger alone is not a backup.
4. Confirm the Production Vercel variables still identify `ooflgfianrnbgtrnispu`; Preview variables must remain isolated to rehearsal.
5. Preserve `COMMERCE_PAYMENT_WORKER_ENABLED=false`. Do not enable checkout retries, scheduled jobs or provider workers as part of a schema rollout.

**Abort** if backup restore is not verified, Production project identity is ambiguous, migration history changes unexpectedly, or a source migration has an unresolved prerequisite.

### Gate 1 — schema and security foundation

Apply the Production candidate files in version order, with the reviewed cashier/role compatibility replacement instead of the three superseded originals. After the sensitive-policy and worker-grant migrations, verify:

- sensitive table policies exactly match the tested rehearsal policy definitions;
- authenticated users cannot directly select `commerce_sales_channels.settings`;
- worker-only RPCs reject anon/authenticated while allowing only their trusted server role;
- trigger-only SECURITY DEFINER functions have no direct API/service execution grants;
- service_role retains required schema USAGE and private wrapper access, including read-only `commerce_accounts` access; the Auth account-ID trigger exists but has no direct API/service EXECUTE grant;
- all public base tables retain RLS.

Run the focused security suite before proceeding.

### Gate 2 — business operations and accounting

After business operations, purchasing, CRM, inventory, accounting and cash-POS migrations:

- verify suppliers, purchasing, receipt, supplier payment, inventory transfer/count, CRM, journals, expenses, bank reconciliation and statements tables/RPCs;
- verify the permission matrix by role, including purchasing.pay vs warehouse access;
- run `commerce_business_operations.sql`, `commerce_returns_refunds.sql`, `inventory_operations.sql`, `payment_reconciliation_jobs.sql`, `commerce_bank_transfer_confirmation.sql` and cashier-role regressions;
- verify ledger debits/credits, stock reservation/conservation, partial receipts and return restocking.

Do not grant generic ledger read access to make supplier payment screens work. Use the dedicated `purchasing.pay`-guarded supplier-account RPC.

### Gate 3 — storefront, delivery and customer surfaces

After domains, storefront versioning, returns, delivery address, payment retry, shipment and OTP migrations:

- compare storefront/domain RLS, media publication constraints and guest order/address policies;
- verify payment retry cannot cross provider environments;
- verify provider delivery signals do not mark shipments delivered until recipient handoff OTP succeeds;
- verify OTP hash storage, expiry, attempt lockout, issue cap, service-role-only issuance/verification, and the order fulfilment trigger;
- run storefront, delivery-address, payment, Shipbubble and shipment-handoff regressions.

The Termii API being configured is not proof that SMS was delivered to a handset. The Shipbubble provider lifecycle must be tested against its sandbox separately.

### Gate 4 — Social, BI, automation and AI

Apply the WhatsApp/Social Commerce, analytics/BI, automation, API and AI approval/conversation migrations. Verify workspace isolation, webhook signatures and deduplication, retry/idempotency, AI action snapshot revalidation and merchant approval boundaries. No AI-created catalogue record may become live without explicit merchant approval.

### Gate 5 — final Production verification

1. Run the full Database CI and Application CI at the exact release commit.
2. Run browser acceptance against an isolated Preview connected only to the verified Production-equivalent restored snapshot, not against the live Production database.
3. Run role-by-role BOLA/IDOR, permission escalation, payment tampering, webhook replay and delivery handoff tests.
4. Compare indexes, constraints, RLS policy predicates, trigger bodies, view definitions, function bodies and grants to the rehearsal-approved fingerprints.
5. Re-query Supabase advisors and explicitly disposition remaining findings.
6. Confirm a verified backup and tested restore point immediately before any Production change.
7. Obtain explicit Production rollout approval before applying the candidate migrations.

## Worker / integration release boundary

The connected Production and rehearsal projects returned no deployed Supabase Edge Functions in the latest inventory. Worker secrets, Vault setup and cron scheduling were also not evidenced as ready in the rehearsal audit. Therefore schema completion does not make payment processing, outbound webhook delivery, shipment booking, Termii dispatch or automation workers operational.

Keep `COMMERCE_PAYMENT_WORKER_ENABLED=false` until the Edge Functions, Vault secrets, scheduler, provider sandbox verification, webhook signatures, idempotency and retry/recovery lifecycle are all proven. A migration rollout must not silently enable a worker or redirect Preview to Production.

## Merge and deployment order

The three UI PRs remain Draft and must not merge while their database/security dependencies are unresolved.

After this security PR's clean migration reset, security regressions, full SQL suite, backup/restore smoke test, browser tests and independent review pass:

1. Merge the security remediation PR #67 first so the tightened database contract and CI/release gates are on the base branch.
2. Update/rebase #61 onto the new base and rerun its required checks; then merge #61.
3. Update #69 to the merged #61 head; rerun its required checks; then merge #69.
4. Update #70 to the merged #69 head; rerun its required checks; then merge #70.

This does not authorize a Production migration or deployment. Those require the separate Production rollout approval described above.
