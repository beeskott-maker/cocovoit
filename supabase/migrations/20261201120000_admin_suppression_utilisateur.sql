-- Page de gestion : suppression d'un utilisateur, avec les mêmes règles que la
-- suppression de son compte par la personne elle-même : ses voyages organisés
-- passent au participant arrivé le plus tôt, un voyage où elle était seule est
-- supprimé, ses voitures, places, participations et sessions partent en cascade.

-- Suppression commune aux deux chemins.
create function public._delete_account(p_account_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r record;
begin
  for r in select me.id, me.trip_id from participants me where me.account_id = p_account_id and me.is_organizer loop
    update participants set is_organizer = true
    where id = (
      select o.id from participants o
      where o.trip_id = r.trip_id and o.id <> r.id
      order by o.created_at, o.id limit 1
    );
    if not found then
      delete from trips where id = r.trip_id;
    end if;
  end loop;

  delete from accounts where id = p_account_id;
end;
$$;

revoke all on function public._delete_account(uuid) from public, anon, authenticated;

-- Suppression par la personne elle-même : même comportement qu'avant.
create or replace function public.delete_account(p_token uuid, p_email text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v accounts := _account(p_token);
begin
  if lower(trim(coalesce(p_email, ''))) <> lower(trim(v.email)) then
    raise exception 'Cet email n''est pas celui du compte' using errcode = '22023';
  end if;
  perform _delete_account(v.id);
end;
$$;

-- Suppression depuis la page de gestion, l'utilisateur étant désigné par son email.
create function public.admin_delete_user(p_key text, p_email text, p_user_email text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  perform _require_admin_user(p_key, p_email);
  select id into v_id from accounts where lower(email) = lower(trim(coalesce(p_user_email, '')));
  if v_id is null then
    raise exception 'Utilisateur introuvable' using errcode = 'P0002';
  end if;
  perform _delete_account(v_id);
end;
$$;

revoke all on function public.admin_delete_user(text, text, text) from public;
grant execute on function public.admin_delete_user(text, text, text) to anon, authenticated;
