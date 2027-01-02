-- Persisted merchant marketing campaign drafts and explicit approval.
create table public.commerce_marketing_campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null,
  share_link_id uuid,
  campaign_name text not null check(char_length(btrim(campaign_name)) between 2 and 100),
  channel text not null check(channel in ('whatsapp','instagram','facebook','tiktok','creator','email','sms','offline','other')),
  message_copy text not null check(char_length(btrim(message_copy)) between 1 and 5000),
  audience_notes text check(audience_notes is null or char_length(audience_notes)<=1000),
  scheduled_at timestamptz,
  status text not null default 'draft' check(status in ('draft','scheduled','approved','archived')),
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  foreign key(share_link_id,workspace_id) references public.commerce_store_share_links(id,workspace_id) on delete set null (share_link_id),
  unique(id,workspace_id),
  check((status in ('draft','scheduled') and approved_at is null and approved_by is null)
    or (status='approved' and approved_at is not null and approved_by is not null)
    or status='archived')
);
create index commerce_marketing_campaigns_workspace_idx
  on public.commerce_marketing_campaigns(workspace_id,created_at desc);
create index commerce_marketing_campaigns_schedule_idx
  on public.commerce_marketing_campaigns(status,scheduled_at)
  where status='scheduled';

alter table public.commerce_marketing_campaigns enable row level security;
revoke all on public.commerce_marketing_campaigns from public,anon,authenticated;
grant all on public.commerce_marketing_campaigns to service_role;
