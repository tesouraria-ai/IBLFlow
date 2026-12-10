create or replace function public.promover_primeiro_admin(_user_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('promover_primeiro_admin'));
  if exists (select 1 from public.user_roles where role = 'admin') then
    return false;
  end if;
  insert into public.user_roles (user_id, role) values (_user_id, 'admin') on conflict do nothing;
  delete from public.user_roles where user_id = _user_id and role <> 'admin';
  return true;
end $$;
revoke all on function public.promover_primeiro_admin(uuid) from public, anon, authenticated;
grant execute on function public.promover_primeiro_admin(uuid) to service_role;