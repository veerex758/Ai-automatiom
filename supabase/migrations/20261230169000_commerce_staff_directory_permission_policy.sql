-- Restore the staff-directory capability from the staged purchasing/staff
-- migration without reintroducing broad workspace-member reads. Custom roles
-- and permission overrides must explicitly grant staff.read.
drop policy if exists "staff managers can read workspace member directory"
  on public.commerce_workspace_members;
create policy "staff managers can read workspace member directory"
  on public.commerce_workspace_members
  for select to authenticated
  using (
    (select commerce_private.has_workspace_permission(workspace_id,'staff.read'))
  );
