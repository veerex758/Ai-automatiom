# Commerce scheduled operations monitoring

The GitHub Actions workflow `.github/workflows/commerce-operations-monitor.yml` performs read-only checks every 15 minutes once it is on the repository's default branch. It can also be run manually with **Actions → Commerce operations health check → Run workflow**.

Configure:

- Repository variable `COMMERCE_OPERATIONS_SUPABASE_URL`, exactly `https://ooflgfianrnbgtrnispu.supabase.co`.
- Repository or environment secret `COMMERCE_OPERATIONS_SUPABASE_SERVICE_ROLE_KEY`. The workflow uses it only for read requests; never print the value or pass it into application build steps.

The check reports a failing run when either worker is missing/stale, consecutive failures remain, payment webhooks are unprocessed for over ten minutes, outbound deliveries are dead-lettered or stale, refunds require reconciliation, or the latest backup has not been restore-verified for both private media buckets or is over seven days old. GitHub Actions failure notifications are the alert mechanism in this initial release; recipients depend on repository notification settings.

The workflow does not mutate orders, payment state, delivery queues, endpoint configuration or backup records. It does not trigger replays or deployments. It is not active on this feature branch's default-branch schedule until merged, and it will fail closed until the protected project URL and service-role secret are configured.
