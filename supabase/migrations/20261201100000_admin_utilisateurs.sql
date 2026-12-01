-- Page de gestion : liste des utilisateurs (comptes), protégée comme celle des
-- voyages par la clé de l'URL et l'adresse email autorisée. Lecture seule.

create function public.admin_list_users(p_key text, p_email text)
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  perform _require_admin_user(p_key, p_email);
  return coalesce((
    select json_agg(json_build_object(
      'name', a.name,
      'email', a.email,
      'phone', a.phone,
      'createdAt', a.created_at,
      'trips', (select count(*) from participants p where p.account_id = a.id),
      'cars', (select count(*) from cars c join participants p on p.id = c.driver_id where p.account_id = a.id),
      'push', exists (select 1 from push_subscriptions s where s.account_id = a.id)
    ) order by a.created_at desc)
    from accounts a), '[]'::json);
end;
$$;

revoke all on function public.admin_list_users(text, text) from public;
grant execute on function public.admin_list_users(text, text) to anon, authenticated;
