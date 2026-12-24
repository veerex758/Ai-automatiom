-- Social commerce: connected channels, inbox, sharing, order capture and automation.
-- Provider credentials are references to server-side secrets only; never store access tokens here.
create table if not exists public.commerce_social_channels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  provider text not null check (provider in ('whatsapp_business','instagram','facebook_messenger','tiktok')),
  provider_account_id text not null,
  display_name text not null,
  account_handle text,
  connection_status text not null default 'pending'
    check (connection_status in ('pending','connected','reauthorization_required','disconnected','error')),
  credential_secret_ref text,
  granted_scopes text[] not null default '{}',
  connected_at timestamptz,
  last_sync_at timestamptz,
  last_error_code text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,provider,provider_account_id),
  unique(id,workspace_id)
);
create table if not exists public.commerce_social_contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  provider text not null,
  provider_contact_id text not null,
  customer_id uuid,
  display_name text,
  phone_e164 text,
  email text,
  profile_url text,
  last_interaction_at timestamptz,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,provider,provider_contact_id),
  unique(id,workspace_id)
);
create table if not exists public.commerce_social_conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  channel_id uuid not null,
  contact_id uuid not null,
  provider_conversation_id text not null,
  status text not null default 'open' check (status in ('open','pending','resolved','archived')),
  assigned_user_id uuid,
  unread_count integer not null default 0 check (unread_count>=0),
  last_message_at timestamptz,
  last_message_preview text,
  last_customer_message_at timestamptz,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,channel_id,provider_conversation_id),
  foreign key(channel_id,workspace_id) references public.commerce_social_channels(id,workspace_id) on delete cascade,
  foreign key(contact_id,workspace_id) references public.commerce_social_contacts(id,workspace_id) on delete cascade,
  unique(id,workspace_id)
);
create table if not exists public.commerce_social_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  conversation_id uuid not null,
  provider_message_id text,
  direction text not null check (direction in ('inbound','outbound')),
  message_type text not null default 'text' check (message_type in ('text','image','video','audio','document','product','order','system')),
  body text,
  media_url text,
  product_variant_id uuid,
  delivery_status text not null default 'received'
    check (delivery_status in ('received','queued','sent','delivered','read','failed')),
  failure_code text,
  sent_by uuid,
  provider_created_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(conversation_id,workspace_id) references public.commerce_social_conversations(id,workspace_id) on delete cascade,
  unique(workspace_id,conversation_id,provider_message_id)
);
create table if not exists public.commerce_social_product_shares (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  channel_id uuid not null,
  variant_id uuid not null,
  share_url text not null,
  provider_post_id text,
  status text not null default 'prepared' check (status in ('prepared','published','failed')),
  created_by uuid,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(channel_id,workspace_id) references public.commerce_social_channels(id,workspace_id) on delete cascade
);
create table if not exists public.commerce_social_order_captures (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  channel_id uuid not null,
  contact_id uuid not null,
  conversation_id uuid,
  order_id uuid,
  capture_status text not null default 'draft' check (capture_status in ('draft','converted','abandoned','rejected')),
  customer_payload jsonb not null default '{}',
  cart_payload jsonb not null default '[]',
  currency text not null default 'NGN',
  total_minor bigint not null default 0 check (total_minor>=0),
  created_by uuid,
  created_at timestamptz not null default now(),
  converted_at timestamptz,
  foreign key(channel_id,workspace_id) references public.commerce_social_channels(id,workspace_id) on delete restrict,
  foreign key(contact_id,workspace_id) references public.commerce_social_contacts(id,workspace_id) on delete restrict,
  foreign key(conversation_id,workspace_id) references public.commerce_social_conversations(id,workspace_id) on delete set null
);
create table if not exists public.commerce_social_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  workspace_id uuid references public.commerce_workspaces(id) on delete cascade,
  event_type text not null,
  payload_hash text not null,
  processing_status text not null default 'received'
    check (processing_status in ('received','processing','processed','retry','dead_letter','rejected')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error_code text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique(provider,provider_event_id)
);
create table if not exists public.commerce_social_automation_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  name text not null,
  trigger_type text not null check (trigger_type in ('new_message','keyword_match','order_captured','conversation_unassigned')),
  trigger_config jsonb not null default '{}',
  action_type text not null check (action_type in ('assign_conversation','tag_contact','create_draft_order','send_approved_reply','notify_staff')),
  action_config jsonb not null default '{}',
  is_enabled boolean not null default false,
  requires_approval boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.commerce_social_automation_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  rule_id uuid not null references public.commerce_social_automation_rules(id) on delete cascade,
  event_key text not null,
  status text not null default 'queued' check (status in ('queued','running','awaiting_approval','completed','failed','dead_letter')),
  attempts integer not null default 0,
  result jsonb not null default '{}',
  error_code text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(workspace_id,rule_id,event_key)
);

create index if not exists commerce_social_conversations_inbox_idx
  on public.commerce_social_conversations(workspace_id,status,last_message_at desc);
create index if not exists commerce_social_messages_timeline_idx
  on public.commerce_social_messages(workspace_id,conversation_id,created_at desc);
create index if not exists commerce_social_webhook_retry_idx
  on public.commerce_social_webhook_events(processing_status,next_attempt_at);
create index if not exists commerce_social_automation_queue_idx
  on public.commerce_social_automation_runs(status,created_at);

alter table public.commerce_social_channels enable row level security;
alter table public.commerce_social_contacts enable row level security;
alter table public.commerce_social_conversations enable row level security;
alter table public.commerce_social_messages enable row level security;
alter table public.commerce_social_product_shares enable row level security;
alter table public.commerce_social_order_captures enable row level security;
alter table public.commerce_social_webhook_events enable row level security;
alter table public.commerce_social_automation_rules enable row level security;
alter table public.commerce_social_automation_runs enable row level security;

-- Social data is visible only to authenticated workspace members with the relevant permission.
create policy social_channels_read on public.commerce_social_channels for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'integrations.read'));
create policy social_channels_manage on public.commerce_social_channels for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'integrations.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'integrations.manage'));
create policy social_contacts_read on public.commerce_social_contacts for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.read'));
create policy social_contacts_manage on public.commerce_social_contacts for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'crm.manage'));
create policy social_conversations_read on public.commerce_social_conversations for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.read'));
create policy social_conversations_manage on public.commerce_social_conversations for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'crm.manage'));
create policy social_messages_read on public.commerce_social_messages for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.read'));
create policy social_messages_manage on public.commerce_social_messages for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'crm.manage'));
create policy social_product_shares_read on public.commerce_social_product_shares for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'catalogue.read'));
create policy social_product_shares_manage on public.commerce_social_product_shares for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'catalogue.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'catalogue.manage'));
create policy social_order_captures_read on public.commerce_social_order_captures for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'orders.read'));
create policy social_order_captures_manage on public.commerce_social_order_captures for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'orders.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'orders.manage'));
create policy social_automation_rules_read on public.commerce_social_automation_rules for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'automation.read'));
create policy social_automation_rules_manage on public.commerce_social_automation_rules for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'automation.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'automation.manage'));
create policy social_automation_runs_read on public.commerce_social_automation_runs for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'automation.read'));
create policy social_automation_runs_manage on public.commerce_social_automation_runs for all to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'automation.manage'))
  with check (commerce_private.has_workspace_permission(workspace_id,'automation.manage'));

revoke all on public.commerce_social_webhook_events from anon,authenticated;
revoke all on public.commerce_social_webhook_events from public;
grant select,insert,update,delete on public.commerce_social_channels,public.commerce_social_contacts,
  public.commerce_social_conversations,public.commerce_social_messages,public.commerce_social_product_shares,
  public.commerce_social_order_captures,public.commerce_social_automation_rules,
  public.commerce_social_automation_runs to authenticated;
grant all on public.commerce_social_webhook_events to service_role;

comment on table public.commerce_social_channels is 'Workspace-scoped social accounts; credential_secret_ref points only to a server-side secret, never a token.';
comment on table public.commerce_social_webhook_events is 'Server-only idempotency and retry ledger for verified provider webhooks.';
