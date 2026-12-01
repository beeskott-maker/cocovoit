-- Page de gestion accessible depuis le pied de page de Mes voyages, pour
-- l'administrateur seulement, sans clé ni email à ressaisir.
--
-- Se connecter avec une adresse déjà inscrite ne demande pas de vérification.
-- Pour l'adresse administrateur (admin_emails), un lien de vérification est
-- donc envoyé à chaque connexion, et seule une session ouverte après ce lien
-- (account_sessions.verified) donne accès à la gestion. Les autres comptes ne
-- changent pas. L'accès par la clé de l'URL (#/x/<clé>) reste possible.

alter table public.account_sessions add column verified boolean not null default false;

create function public._is_admin_email(p_email text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from admin_emails
    where email_hash = sha256(convert_to(lower(trim(coalesce(p_email, ''))), 'UTF8'))
  );
$$;

create or replace function public.login(
  p_email text,
  p_name text default null,
  p_phone text default null,
  p_request uuid default null,
  p_next text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v accounts;
  v_token uuid;
  v_known_name text;
  -- Adresse confirmée par le lien de vérification (demande p_request).
  v_verified boolean := exists (
    select 1 from email_verifications
    where id = p_request and lower(email) = lower(trim(p_email))
      and verified_at is not null and expires_at > now()
  );
begin
  select name into v_known_name from known_accounts
  where email_hash = sha256(convert_to(lower(trim(p_email)), 'UTF8'));

  select * into v from accounts where lower(email) = lower(trim(p_email));
  if not found then
    -- Adresse inconnue : vérification par email d'abord (sauf comptes connus d'avance).
    if v_known_name is null
       and (select verification_enabled from email_settings)
       and not v_verified then
      if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        raise exception 'Adresse email invalide' using errcode = '22023';
      end if;
      return _start_email_verification(p_email, p_next);
    end if;
    if v_known_name is null and (p_name is null or length(trim(p_name)) = 0) then
      return json_build_object('status', 'needs_name');
    end if;
    insert into accounts (email, name, phone)
    values (trim(p_email), coalesce(v_known_name, trim(p_name)), _phone(p_phone))
    returning * into v;
  else
    -- Adresse administrateur : lien de vérification à chaque connexion.
    if _is_admin_email(p_email)
       and (select verification_enabled from email_settings)
       and not v_verified then
      return _start_email_verification(p_email, p_next);
    end if;
    if v_known_name is not null and v.name <> v_known_name then
      update accounts set name = v_known_name where id = v.id returning * into v;
    end if;
  end if;
  insert into account_sessions (account_id, verified) values (v.id, v_verified) returning token into v_token;
  return json_build_object(
    'status', 'ok',
    'token', v_token,
    'account', json_build_object('email', v.email, 'name', v.name, 'phone', v.phone));
end;
$$;

-- Session vérifiée d'une adresse administrateur.
create function public.is_admin(p_token uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from account_sessions s join accounts a on a.id = s.account_id
    where s.token = p_token and s.verified and _is_admin_email(a.email)
  );
$$;

create function public._require_admin_session(p_token uuid)
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if not is_admin(p_token) then
    raise exception 'Accès refusé' using errcode = '28000';
  end if;
end;
$$;

-- Contenu des listes, commun aux deux accès (clé ou session).
create function public._admin_trips()
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select json_agg(json_build_object(
      'code', t.invite_code,
      'name', t.name,
      'destination', t.destination,
      'startsOn', t.starts_on,
      'endsOn', t.ends_on,
      'createdAt', t.created_at,
      'participants', (select count(*) from participants p where p.trip_id = t.id),
      'cars', (select count(*) from cars c where c.trip_id = t.id)
    ) order by t.created_at desc)
    from trips t), '[]'::json);
$$;

create function public._admin_users()
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce((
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
$$;

create function public._admin_delete_trip(p_code text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  delete from trips where invite_code = p_code;
  if not found then
    raise exception 'Voyage introuvable' using errcode = 'P0002';
  end if;
end;
$$;

create function public._admin_delete_user(p_user_email text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  select id into v_id from accounts where lower(email) = lower(trim(coalesce(p_user_email, '')));
  if v_id is null then
    raise exception 'Utilisateur introuvable' using errcode = 'P0002';
  end if;
  perform _delete_account(v_id);
end;
$$;

-- Accès par la clé de l'URL : mêmes fonctions, corps mis en commun.
create or replace function public.admin_list_trips(p_key text, p_email text)
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  perform _require_admin_user(p_key, p_email);
  return _admin_trips();
end;
$$;

create or replace function public.admin_list_users(p_key text, p_email text)
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  perform _require_admin_user(p_key, p_email);
  return _admin_users();
end;
$$;

create or replace function public.admin_delete_trip(p_key text, p_email text, p_code text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _require_admin_user(p_key, p_email);
  perform _admin_delete_trip(p_code);
end;
$$;

create or replace function public.admin_delete_user(p_key text, p_email text, p_user_email text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _require_admin_user(p_key, p_email);
  perform _admin_delete_user(p_user_email);
end;
$$;

-- Accès par la session (lien du pied de page).
create function public.admin_session_trips(p_token uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  perform _require_admin_session(p_token);
  return _admin_trips();
end;
$$;

create function public.admin_session_users(p_token uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  perform _require_admin_session(p_token);
  return _admin_users();
end;
$$;

create function public.admin_session_delete_trip(p_token uuid, p_code text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _require_admin_session(p_token);
  perform _admin_delete_trip(p_code);
end;
$$;

create function public.admin_session_delete_user(p_token uuid, p_user_email text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _require_admin_session(p_token);
  perform _admin_delete_user(p_user_email);
end;
$$;

revoke all on function public._is_admin_email(text), public._require_admin_session(uuid),
  public._admin_trips(), public._admin_users(), public._admin_delete_trip(text), public._admin_delete_user(text)
  from public, anon, authenticated;
revoke all on function public.is_admin(uuid), public.admin_session_trips(uuid), public.admin_session_users(uuid),
  public.admin_session_delete_trip(uuid, text), public.admin_session_delete_user(uuid, text) from public;
grant execute on function public.is_admin(uuid), public.admin_session_trips(uuid), public.admin_session_users(uuid),
  public.admin_session_delete_trip(uuid, text), public.admin_session_delete_user(uuid, text) to anon, authenticated;
