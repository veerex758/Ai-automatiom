-- Allow authorised automation readers to acknowledge operational alerts.
-- Acknowledgement is workspace-scoped, idempotent and recorded in the audit ledger.

create or replace function commerce_private.acknowledge_commerce_operations_notification_internal(
  p_workspace_id uuid,
  p_notification_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_notification public.commerce_operations_notifications%rowtype;
begin
  if v_actor is null or not (
    commerce_private.has_workspace_permission(p_workspace_id, 'automation.read')
    or commerce_private.has_workspace_permission(p_workspace_id, 'automation.manage')
  ) then
    raise exception 'You are not allowed to acknowledge operational notifications in this workspace'
      using errcode = '42501';
  end if;

  select * into v_notification
  from public.commerce_operations_notifications
  where id = p_notification_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    return false;
  end if;

  if v_notification.acknowledged_at is null then
    update public.commerce_operations_notifications
    set acknowledged_at = now(),
        acknowledged_by = v_actor
    where id = p_notification_id
      and workspace_id = p_workspace_id;

    insert into public.commerce_audit_logs(
      workspace_id, actor_user_id, action, entity_type, entity_id, metadata
    ) values (
      p_workspace_id,
      v_actor,
      'operations.notification_acknowledged',
      'operations_notification',
      p_notification_id,
      jsonb_build_object(
        'notification_key', v_notification.notification_key,
        'severity', v_notification.severity
      )
    );
  end if;

  return true;
end;
$$;

revoke all on function commerce_private.acknowledge_commerce_operations_notification_internal(uuid,uuid)
  from public, anon, authenticated;
grant execute on function commerce_private.acknowledge_commerce_operations_notification_internal(uuid,uuid)
  to authenticated;

create or replace function public.acknowledge_commerce_operations_notification(
  p_workspace_id uuid,
  p_notification_id uuid
) returns boolean
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.acknowledge_commerce_operations_notification_internal(
    p_workspace_id, p_notification_id
  );
$$;

revoke all on function public.acknowledge_commerce_operations_notification(uuid,uuid)
  from public, anon;
grant execute on function public.acknowledge_commerce_operations_notification(uuid,uuid)
  to authenticated;
