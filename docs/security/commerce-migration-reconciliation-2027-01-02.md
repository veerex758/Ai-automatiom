# Commerce migration reconciliation — 2 January 2027

## Scope and safety boundary

This is the live name/version comparison of the current Commerce integration branch against the isolated Supabase migration-rehearsal database, followed by the missing migration work carried out for the catalogue defect.

- Repository: `veerex758/Ai-automatiom`
- Fix branch: `fix/catalogue-atomic-creation-2027-01-02`
- Rehearsal Supabase project: `jrfypotibqlloknhycsi` (active, isolated)
- Production Supabase project: `ooflgfianrnbgtrnispu`
- Production data, migration history and schema were not changed.
- Vercel Production variables were not changed.
- The existing default Preview environment was observed to point at the Production project. This fix branch has branch-scoped Preview variables pointing to rehearsal only.

## Current migration ledger comparison

| Measure | Result |
|---|---:|
| Repository SQL migration files | 125 |
| Rehearsal migration-history rows | 124 |
| Unique normalized migration names in rehearsal | 123 |
| Repository migrations with a matching history name | 122 |
| Missing source migration names | 3 |
| Source migrations intentionally superseded | 3 |
| Newly applied migration sequence (six outstanding + catalogue atomicity) | 7 |

History normalization removes the 14-digit prefix from `schema_migrations.name` when present. Names, recorded versions, source timestamps and schema state were compared separately. A matching name is not automatically proof of a matching SQL body.

## Missing repository migrations

The only current source migration names not recorded in rehearsal are:

| Source version | Migration | Decision |
|---|---|---|
| `20261218141600` | `commerce_cashier_roles` | Superseded; do not replay or fabricate a history entry. |
| `20261223112000` | `commerce_staff_permissions_and_purchasing_access` | Superseded; do not replay or fabricate a history entry. |
| `20261226110000` | `commerce_multiple_business_workspaces` | Superseded; do not replay or fabricate a history entry. |

The branch's existing reconciliation design supersedes these legacy migrations with the reviewed role-compatibility and privilege-hardening stack, including `commerce_role_compatibility_workflows`, `commerce_cashier_admin_surface_privacy`, `commerce_customer_rpc_permission_guard`, and `commerce_staff_directory_permission_policy`. Those replacement migrations are already in rehearsal history. Replaying the three old files would reintroduce overlapping/obsolete definitions; adding synthetic ledger rows would falsely claim they ran.

## Migrations applied to rehearsal during this task

The six outstanding feature migrations were reviewed for prerequisite tables and applied in chronological dependency order. Their SQL regression suites were run with transaction rollback fixtures.

| Migration | Rehearsal result |
|---|---|
| `commerce_transactional_notification_outbox` | Applied; outbox privacy and lifecycle tests passed. |
| `commerce_marketing_campaign_drafts` | Applied; campaign schema/privacy test passed. |
| `commerce_referrals_affiliates` | Applied; affiliate constraints/permissions and lifecycle tests passed. |
| `commerce_growth_terms_snapshots` | Applied after affiliate ledger migration; lifecycle snapshot tests passed. |
| `commerce_store_builder_private_product_drafts` | Applied; private draft, scoped media path, stock and audit test passed. |
| `commerce_subscription_reconciliation_manual_review` | Applied after recurring billing engine; recurring billing/retry/manual-review regression passed. |
| `commerce_atomic_product_creation` | New migration; installed after the reconciled stack, atomicity/rollback regression passed. |

Recorded rehearsal versions for the applied migrations:

| Migration | Recorded version |
|---|---|
| `commerce_transactional_notification_outbox` | `20270102112539` |
| `commerce_marketing_campaign_drafts` | `20270102112545` |
| `commerce_referrals_affiliates` | `20270102112548` |
| `commerce_growth_terms_snapshots` | `20270102112554` |
| `commerce_store_builder_private_product_drafts` | `20270102112556` |
| `commerce_subscription_reconciliation_manual_review` | `20270102112559` |
| `commerce_atomic_product_creation` | `20270102112815` |

## Timestamp/version mismatches

The following migrations match by normalized name, but the timestamp recorded in Supabase differs from the current repository filename timestamp. This is historical version remapping; it is not corrected by changing or deleting history rows.

| Migration | Repository version | Recorded version |
|---|---|---|
| `commerce_worker_scheduler_extensions` | `20261231120000` | `20261214082657` |
| `commerce_business_operations` | `20261223103000` | `20261227141153` |
| `commerce_business_operations_hardening` | `20261223110000` | `20261227141156` |
| `commerce_reporting_and_queue_recovery` | `20261223115000` | `20261227141158` |
| `commerce_cash_pos_ledger_timing` | `20261223117000` | `20261227141200` |
| `commerce_period_financial_statements` | `20261224101000` | `20261227141202` |
| `commerce_order_accounting_trigger_recovery` | `20261224103000` | `20261227141204` |
| `commerce_ai_agent_approvals` | `20261218141800` | `20261227141505` |
| `commerce_product_category_tree_collections` | `20261218141900` | `20261227141510` |
| `commerce_inventory_operations` | `20261223020000` | `20261227141512` |
| `commerce_ai_approved_catalogue_operations` | `20261224173000` | `20261227141515` |
| `commerce_restrict_sales_channel_settings_read` | `20261221130000` | `20261229232339` |
| `commerce_sales_channel_metadata_update_policy` | `20261222100000` | `20261229232343` |
| `commerce_storefront_editor_settings_rpc` | `20261224102000` | `20261229233018` |
| `commerce_restrict_worker_rpc_execution` | `20261229232920` | `20261229233047` |
| `commerce_payment_retry_environment` | `20261223010000` | `20261229233437` |
| `commerce_service_role_private_schema_usage` | `20261229234000` | `20261230033637` |
| `commerce_customer_discovery_growth` | `20261226130000` | `20261230035034` |
| `commerce_growth_automation` | `20261226170000` | `20261230035040` |
| `commerce_discovery_optimisation` | `20261226172000` | `20261230035046` |
| `commerce_discovery_location_filters` | `20261228100000` | `20261230035053` |
| `commerce_discovery_trigram_search` | `20261228120000` | `20261230035058` |
| `commerce_customer_shopping_p0_hardening` | `20261229160000` | `20261230035213` |
| `commerce_product_variant_options` | `20261218141500` | `20261230035350` |
| `commerce_rehearsal_storage_integrity` | `20261230101000` | `20261230035833` |
| `commerce_rehearsal_product_media_policy_regex` | `20261230101100` | `20261230035921` |
| `commerce_store_domains` | `20261218141100` | `20261230040315` |
| `commerce_domain_ssl_publication_events` | `20261221100000` | `20261230040321` |
| `commerce_storefront_versioning_security` | `20261221120000` | `20261230040415` |
| `commerce_delivery_address_policy_hardening` | `20261226121000` | `20261230040426` |
| `commerce_storefront_checkout_privilege_hardening` | `20261230102000` | `20261230040451` |
| `commerce_guest_order_and_membership_privilege_hardening` | `20261230103000` | `20261230040711` |
| `commerce_cashier_sales_channel_visibility` | `20261230104000` | `20261230040824` |
| `commerce_business_intelligence` | `20261224140000` | `20261230052100` |
| `commerce_developer_api` | `20261218130000` | `20261230062134` |
| `commerce_ai_store_builder_image_staging` | `20261230150000` | `20261230080316` |
| `commerce_ai_product_draft_creation` | `20261230151000` | `20261230080322` |
| `commerce_returns_refunds` | `20261218141000` | `20261230090628` |
| `commerce_durable_outbound_webhooks` | `20261218141200` | `20261230090631` |
| `commerce_operations_observability` | `20261218141300` | `20261230090633` |
| `commerce_bank_transfer_confirmation` | `20261218141400` | `20261230090635` |
| `commerce_consolidate_order_address_select_policies` | `20261218141700` | `20261230090642` |
| `commerce_whatsapp_cloud_api` | `20261218142000` | `20261230090645` |
| `commerce_crm_manual_segment_membership` | `20261223113000` | `20261230090648` |
| `commerce_inventory_role_permissions` | `20261223114000` | `20261230090650` |
| `commerce_social_commerce` | `20261224043000` | `20261230090653` |
| `commerce_business_management_completion` | `20261224100000` | `20261230090703` |
| `commerce_social_whatsapp_bridge` | `20261224110000` | `20261230090705` |
| `commerce_social_whatsapp_order_conversion` | `20261224113000` | `20261230090707` |
| `commerce_operations_notification_acknowledgement` | `20261226120000` | `20261230090710` |
| `commerce_shipment_handoff_otp` | `20261224120000` | `20261230091010` |
| `commerce_role_compatibility_workflows` | `20261230160000` | `20261230091317` |
| `commerce_handoff_trigger_privileges` | `20261230161000` | `20261230091458` |
| `commerce_cashier_admin_surface_privacy` | `20261230162000` | `20261230091626` |
| `commerce_customer_rpc_permission_guard` | `20261230163000` | `20261230091736` |
| `commerce_auth_account_id_trigger_restore` | `20261230164000` | `20261230093330` |
| `commerce_accounts_privilege_hardening` | `20261230165000` | `20261230093549` |
| `commerce_accounts_service_read_compatibility` | `20261230165500` | `20261230093721` |
| `commerce_order_payment_legacy_policy_privacy` | `20261230166000` | `20261230094327` |
| `commerce_rate_limit_rpc_privileges` | `20261230167000` | `20261230095029` |
| `commerce_customer_rpc_regex_repair` | `20261230168000` | `20261230095647` |
| `commerce_staff_directory_permission_policy` | `20261230169000` | `20261230100201` |
| `commerce_inventory_replenishment_permission_guard` | `20261231100000` | `20261231201648` |
| `commerce_private_definer_public_execute_hardening` | `20261231103000` | `20261231202436` |
| `commerce_guest_payment_failure_service_role_only` | `20261231104000` | `20261231203251` |
| `commerce_platform_financial_model` | `20261227100000` | `20261231214944` |
| `commerce_platform_financial_statements` | `20261227101000` | `20261231214954` |
| `commerce_recurring_billing_engine` | `20261231110000` | `20261231215001` |
| `commerce_worker_scheduler_extensions` | `20261231120000` | `20261231215007` |
| `commerce_platform_revenue_schedule_service_read` | `20261231220000` | `20261231220339` |
| `commerce_transactional_notification_outbox` | `20261226150000` | `20270102112539` |
| `commerce_marketing_campaign_drafts` | `20261226160000` | `20270102112545` |
| `commerce_referrals_affiliates` | `20261226171000` | `20270102112548` |
| `commerce_growth_terms_snapshots` | `20261228110000` | `20270102112554` |
| `commerce_store_builder_private_product_drafts` | `20261230170000` | `20270102112556` |
| `commerce_subscription_reconciliation_manual_review` | `20270101000000` | `20270102112559` |
| `commerce_atomic_product_creation` | `20270102000000` | `20270102112815` |

## Additional rehearsal history — preserve

These rows do not correspond to current source migration filenames and were left untouched:

| Recorded version | Recorded name | Handling |
|---|---|---|
| `20261227140656` | `rehearsal_validate_restored_constraints` | Preserved; manual semantic reconciliation required before any history cleanup. |
| `20261230035402` | `20261230100100_restore_commerce_p0_public_storefront` | Preserved; manual semantic reconciliation required before any history cleanup. |

The rehearsal also contains two history rows named `commerce_worker_scheduler_extensions`:
- `20261214082657`
- `20261231215007`

Both rows were preserved. The current repository version is `20261231120000_commerce_worker_scheduler_extensions.sql`. Do not remove either row without comparing the historical SQL body, trigger/function state, and scheduler records. This reconciliation does not pretend that duplicate history is resolved.

## Product catalogue defect and fix

The merchant catalogue query selected `commerce_product_variants.cost_minor` and `option_values`, which were absent from the Production project schema. The list page then converted a PostgREST query error to `products.count ?? 0` and `products.data ?? []`, falsely rendering an empty catalogue.

On Production, the selected workspace `BIZ-1E930FEF2B974585` still had nine non-archived product rows at inspection time. No product rows were deleted.

The code change now:
- reports catalogue query failure and a safe database error code instead of rendering a zero count;
- uses one authenticated database RPC to create the product, default variant, cost, shipping weight, category/tags, inventory balance, opening-stock adjustment and audit event in a single database transaction;
- rolls the whole creation back when a later insert/constraint fails, including duplicate SKU;
- keeps optional media upload outside the core database transaction and reports a separate media-attachment warning without marking the catalogue transaction as failed.

## Verification run on rehearsal

The following rollback SQL regressions passed against `jrfypotibqlloknhycsi`:
- product creation atomicity and rollback on duplicate SKU;
- merchant onboarding/product editing;
- product variants and duplicate/cross-workspace protection;
- structured product variant options;
- inventory operations and adjustment ledger;
- Store Builder private product drafts;
- transactional notification access controls and lifecycle;
- marketing campaign draft privacy;
- affiliate/referral access and paid-order lifecycle;
- recurring billing, idempotency, bounded retry and manual-review transition.

These are database tests, not a full browser acceptance result. Application CI and browser acceptance still need to complete on the branch before the fix is considered fully verified.

## Environment protection

The existing default Vercel Preview configuration was found to point at the approved Production Supabase project. The fix branch now has separate branch-scoped Preview variables for the isolated rehearsal project. Production Vercel environment values and the Production Supabase project were not edited.

The rehearsal database contains separate test users and workspaces. The nine Production products are not copied into rehearsal; they remain safely in Production and must not be used as test fixtures.

## Remaining manual reconciliation

- Preserve the three superseded source migration names as intentional omissions; do not insert synthetic migration-history rows.
- Keep both rehearsal-only history records and the duplicate scheduler name until a source-body/schema comparison authorizes a specific disposition.
- Review all timestamp remappings if a clean migration-history manifest is needed for a later Production rollout.
- Do not promote rehearsal migration changes to Production merely because this reconciliation or CI passes. Production promotion requires its own approved migration plan and verified backup/restore evidence.
