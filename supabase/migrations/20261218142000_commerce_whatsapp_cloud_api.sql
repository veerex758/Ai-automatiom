-- Official Meta WhatsApp Cloud API integration. Provider credentials are kept
-- encrypted and inaccessible to the browser; inbox data is workspace-scoped.

create table public.commerce_whatsapp_integrations (
  workspace_id uuid primary key references public.commerce_workspaces(id) on delete cascade,
  waba_id text not null unique check (waba_id ~ '^[0-9]{5,40}$'),
  phone_number_id text not null unique check (phone_number_id ~ '^[0-9]{5,40}$'),
  display_phone_number text not null check (char_length(display_phone_number) between 5 and 32),
  verified_name text check (verified_name is null or char_length(verified_name) <= 120),
  access_token_ciphertext text not null,
  access_token_iv text not null,
  access_token_tag text not null,
  status text not null default 'active' check (status in ('active','paused','needs_reauth')),
  last_verified_at timestamptz not null default now(),
  connected_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index commerce_whatsapp_integrations_waba_idx
  on public.commerce_whatsapp_integrations(waba_id);

create table public.commerce_whatsapp_contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  display_name text check (display_name is null or char_length(display_name) <= 120),
  order_updates_opted_in boolean not null default false,
  marketing_opted_in boolean not null default false,
  order_updates_opted_in_at timestamptz,
  marketing_opted_in_at timestamptz,
  opted_out_at timestamptz,
  order_updates_consent_source text check (order_updates_consent_source is null or order_updates_consent_source in ('web_checkout','physical_store','written','whatsapp_keyword','imported','operator')),
  marketing_consent_source text check (marketing_consent_source is null or marketing_consent_source in ('web_checkout','physical_store','written','whatsapp_keyword','imported','operator')),
  consent_evidence text check (consent_evidence is null or char_length(consent_evidence) <= 500),
  last_inbound_at timestamptz,
  service_window_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, phone_e164),
  unique (id, workspace_id),
  check (not order_updates_opted_in or (order_updates_opted_in_at is not null and opted_out_at is null)),
  check (not marketing_opted_in or (marketing_opted_in_at is not null and opted_out_at is null))
);

create index commerce_whatsapp_contacts_workspace_updated_idx
  on public.commerce_whatsapp_contacts(workspace_id, updated_at desc);

create table public.commerce_whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  contact_id uuid not null,
  provider_message_id text not null,
  direction text not null check (direction in ('inbound','outbound')),
  message_type text not null check (message_type in ('text','template','image','video','audio','document','location','interactive','contacts','unknown')),
  status text not null check (status in ('pending','received','sent','delivered','read','failed')),
  body text check (body is null or char_length(body) <= 4096),
  provider_error_code text check (provider_error_code is null or char_length(provider_error_code) <= 80),
  outbound_idempotency_key uuid,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (contact_id, workspace_id)
    references public.commerce_whatsapp_contacts(id, workspace_id) on delete cascade,
  unique (workspace_id, provider_message_id),
  unique (workspace_id, outbound_idempotency_key),
  unique (id, workspace_id)
);

create index commerce_whatsapp_messages_contact_created_idx
  on public.commerce_whatsapp_messages(workspace_id, contact_id, occurred_at desc);
create index commerce_whatsapp_messages_workspace_status_idx
  on public.commerce_whatsapp_messages(workspace_id, status, occurred_at desc);

create table public.commerce_whatsapp_consent_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  contact_id uuid not null,
  purpose text not null check (purpose in ('order_updates','marketing','all_messages')),
  decision text not null check (decision in ('opted_in','opted_out')),
  consent_source text not null check (consent_source in ('web_checkout','physical_store','written','whatsapp_keyword','imported','operator')),
  evidence text not null check (char_length(btrim(evidence)) between 15 and 500),
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (contact_id, workspace_id)
    references public.commerce_whatsapp_contacts(id, workspace_id) on delete cascade
);

create index commerce_whatsapp_consent_events_contact_idx
  on public.commerce_whatsapp_consent_events(workspace_id, contact_id, created_at desc);

create table public.commerce_whatsapp_webhook_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  event_key text not null check (event_key ~ '^[0-9a-f]{64}$'),
  event_type text not null check (char_length(event_type) <= 80),
  status text not null default 'pending' check (status in ('pending','processed','failed')),
  error_code text check (error_code is null or char_length(error_code) <= 80),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (workspace_id, event_key)
);

create index commerce_whatsapp_webhook_pending_idx
  on public.commerce_whatsapp_webhook_events(received_at)
  where status in ('pending','failed');

alter table public.commerce_whatsapp_integrations enable row level security;
alter table public.commerce_whatsapp_contacts enable row level security;
alter table public.commerce_whatsapp_messages enable row level security;
alter table public.commerce_whatsapp_webhook_events enable row level security;
alter table public.commerce_whatsapp_consent_events enable row level security;

revoke all on public.commerce_whatsapp_integrations from public, anon, authenticated, service_role;
revoke all on public.commerce_whatsapp_contacts from public, anon, authenticated, service_role;
revoke all on public.commerce_whatsapp_messages from public, anon, authenticated, service_role;
revoke all on public.commerce_whatsapp_webhook_events from public, anon, authenticated, service_role;
revoke all on public.commerce_whatsapp_consent_events from public, anon, authenticated, service_role;

grant select (workspace_id,waba_id,phone_number_id,display_phone_number,verified_name,status,last_verified_at,connected_by,created_at,updated_at)
  on public.commerce_whatsapp_integrations to authenticated;
grant select (id,workspace_id,phone_e164,display_name,order_updates_opted_in,marketing_opted_in,order_updates_opted_in_at,marketing_opted_in_at,opted_out_at,last_inbound_at,service_window_expires_at,created_at,updated_at)
  on public.commerce_whatsapp_contacts to authenticated;
grant select (id,workspace_id,contact_id,provider_message_id,direction,message_type,status,body,provider_error_code,occurred_at,created_at,updated_at)
  on public.commerce_whatsapp_messages to authenticated;
grant all on public.commerce_whatsapp_integrations to service_role;
grant all on public.commerce_whatsapp_contacts to service_role;
grant all on public.commerce_whatsapp_messages to service_role;
grant all on public.commerce_whatsapp_webhook_events to service_role;
grant all on public.commerce_whatsapp_consent_events to service_role;
grant select on public.commerce_whatsapp_consent_events to authenticated;

create policy "workspace operators read WhatsApp integration metadata"
  on public.commerce_whatsapp_integrations for select to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[])));
create policy "workspace operators read WhatsApp contacts"
  on public.commerce_whatsapp_contacts for select to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[])));
create policy "workspace operators read WhatsApp messages"
  on public.commerce_whatsapp_messages for select to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[])));
create policy "workspace operators read WhatsApp consent events"
  on public.commerce_whatsapp_consent_events for select to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[])));
create policy "deny client access to WhatsApp webhook events"
  on public.commerce_whatsapp_webhook_events for all to anon, authenticated
  using (false) with check (false);
