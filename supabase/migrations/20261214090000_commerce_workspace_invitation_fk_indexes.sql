-- Cover the invitation-to-user foreign keys with indexes.
-- This avoids full scans when the referenced auth.users rows are updated/deleted.

create index if not exists commerce_workspace_invitations_created_by_idx
  on public.commerce_workspace_invitations (created_by);

create index if not exists commerce_workspace_invitations_accepted_by_idx
  on public.commerce_workspace_invitations (accepted_by);
