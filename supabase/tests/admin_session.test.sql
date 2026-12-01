-- Gestion par la session (lien du pied de page) : adresse administrateur
-- vérifiée par un lien à chaque connexion, sessions non vérifiées refusées.
\set ON_ERROR_STOP on

insert into public.admin_emails (email_hash) values (sha256(convert_to('chef@example.com', 'UTF8')))
on conflict do nothing;
create temp table adm (t uuid);
grant all on adm to anon;

-- Vérification désactivée : connexion directe, mais session non vérifiée, donc pas d'accès.
set role anon;
do $$
declare
  t uuid := (login('chef@example.com', 'Chef')->>'token')::uuid;
  failed boolean := false;
begin
  perform login('pas-chef@example.com', 'Pas chef');
  assert t is not null, 'compte créé';
  assert not is_admin(t), 'session non vérifiée : pas administrateur';
  begin
    perform admin_session_trips(t);
  exception when sqlstate '28000' then failed := true;
  end;
  assert failed, 'liste refusée sans vérification';
end;
$$;
reset role;
update email_settings set verification_enabled = true;

set role anon;
do $$
declare
  r json := login(' Chef@Example.com ');
  other uuid := (login('pas-chef@example.com')->>'token')::uuid;
begin
  -- Compte existant, adresse administrateur : lien envoyé au lieu d'une session.
  assert r->>'status' = 'verification_sent', 'lien demandé à chaque connexion';
  -- Un compte ordinaire existant n'est pas concerné.
  assert other is not null, 'compte ordinaire : connexion directe';
  assert not is_admin(other), 'compte ordinaire : pas administrateur';
end;
$$;
reset role;
update email_verifications set token_hash = sha256(convert_to('jeton-chef', 'UTF8')) where email = 'Chef@Example.com';

set role anon;
do $$
declare
  v json := verify_email('jeton-chef');
  r json := login('chef@example.com', null, null, (v->>'request')::uuid);
  t uuid := (r->>'token')::uuid;
  lst json;
  failed boolean := false;
begin
  insert into adm values (t);
  assert r->>'status' = 'ok', 'connexion après le lien';
  assert r->'account'->>'name' = 'Chef', 'même compte';
  assert is_admin(t), 'session vérifiée : administrateur';
  lst := admin_session_users(t);
  assert exists (select 1 from json_array_elements(lst) e where e->>'email' = 'chef@example.com'), 'liste des utilisateurs';
  assert json_typeof(admin_session_trips(t)) = 'array', 'liste des voyages';
  begin
    perform admin_session_users(gen_random_uuid());
  exception when sqlstate '28000' then failed := true;
  end;
  assert failed, 'jeton inconnu refusé';
end;
$$;
reset role;

-- Suppression par la session.
set role anon;
do $$
declare
  t uuid := (select adm.t from adm);
begin
  perform admin_session_delete_user(t, 'pas-chef@example.com');
  assert not exists (select 1 from json_array_elements(admin_session_users(t)) e where e->>'email' = 'pas-chef@example.com'),
    'utilisateur supprimé';
end;
$$;
reset role;

update email_settings set verification_enabled = false;
do $$ begin raise notice 'Tests gestion par session OK'; end $$;
