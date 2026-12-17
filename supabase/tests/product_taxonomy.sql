begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('f7700000-0000-4000-8000-000000000011','authenticated','authenticated','commerce-taxonomy-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f7700000-0000-4000-8000-000000000012','authenticated','authenticated','commerce-taxonomy-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('f7700000-0000-4000-8000-000000000111','Taxonomy Test','taxonomy-test','f7700000-0000-4000-8000-000000000011','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('f7700000-0000-4000-8000-000000000111','f7700000-0000-4000-8000-000000000011','owner'),
  ('f7700000-0000-4000-8000-000000000111','f7700000-0000-4000-8000-000000000012','staff');

insert into public.commerce_products(id,workspace_id,title,status)
values ('f7700000-0000-4000-8000-000000000211','f7700000-0000-4000-8000-000000000111','Taxonomy Product','active');

set local role authenticated;
select set_config('request.jwt.claim.sub','f7700000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"f7700000-0000-4000-8000-000000000011","role":"authenticated","aud":"authenticated"}',true);

update public.commerce_products
set category='Home & Living', tags=array['New Arrival','Home','Sale']
where id='f7700000-0000-4000-8000-000000000211'
  and workspace_id='f7700000-0000-4000-8000-000000000111';

do $$
begin
  if not exists (
    select 1 from public.commerce_products
    where id='f7700000-0000-4000-8000-000000000211'
      and category='Home & Living'
      and tags=array['New Arrival','Home','Sale']
  ) then
    raise exception 'Owner could not save product category and tags';
  end if;

  begin
    update public.commerce_products
    set category=repeat('x',81)
    where id='f7700000-0000-4000-8000-000000000211';
    raise exception 'Overlong category unexpectedly passed validation';
  exception when check_violation then
    null;
  end;

  begin
    update public.commerce_products
    set tags=array['Duplicate','duplicate']
    where id='f7700000-0000-4000-8000-000000000211';
    raise exception 'Case-insensitive duplicate tags unexpectedly passed validation';
  exception when check_violation then
    null;
  end;
end
$$;

select set_config('request.jwt.claim.sub','f7700000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"f7700000-0000-4000-8000-000000000012","role":"authenticated","aud":"authenticated"}',true);

update public.commerce_products
set category='Staff Must Not Change'
where id='f7700000-0000-4000-8000-000000000211';

do $$
begin
  if exists (
    select 1 from public.commerce_products
    where id='f7700000-0000-4000-8000-000000000211'
      and category='Staff Must Not Change'
  ) then
    raise exception 'Ordinary staff unexpectedly changed product taxonomy';
  end if;
end
$$;

rollback;
