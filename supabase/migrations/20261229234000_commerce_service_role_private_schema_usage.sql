-- The backend service role invokes trusted public SQL wrappers which delegate
-- to SECURITY DEFINER functions in commerce_private. It needs schema USAGE,
-- while anonymous/authenticated access remains governed by existing grants
-- and function-level EXECUTE permissions.
grant usage on schema commerce_private to service_role;
