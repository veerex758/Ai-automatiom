-- Expose deferred-revenue schedule rows only to the trusted server role.
-- Client roles remain unable to read the platform's internal revenue schedule.
grant select on table public.commerce_platform_revenue_schedules to service_role;
