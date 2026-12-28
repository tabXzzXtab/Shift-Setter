-- ============================================================================
-- Radera mitt konto deletes the account (owner, 2026-12-28; App Store 5.1.1(v))
--
-- Until now "Radera mitt konto" told the company's admins and stopped there,
-- and an account with history was shut down with the person's name, phone and
-- bank details still in it. The rule now:
--
--   * a request nobody has handled for 7 days is carried out by the database;
--   * whoever carries it out, the PERSON goes: name, e-mail, phone, address,
--     bank details, next of kin, picture, push tokens, login. The company's
--     hours and shifts stay, on a worker called "Borttagen användare";
--   * a company's last admin either hands over to somebody and goes at once, or
--     deletes the whole company by typing its name.
--
-- Invariant 11 stands: a company that still exists always has an admin.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. The login can go while the record stays
--
-- account.id was a foreign key to auth.users ON DELETE CASCADE. Every hour
-- somebody confirmed points at account.id, so a login could not be deleted
-- without either losing those rows or being refused. The key is replaced by
-- its two useful halves: an account is born with a login, and deleting a login
-- by hand still takes a LIVE account with it (create-account's undo relies on
-- that). An anonymised account is the one thing that outlives its login.
-- ----------------------------------------------------------------------------
alter table public.account drop constraint account_id_fkey;

create function app.tg_account_has_login()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from auth.users u where u.id = new.id) then
    raise exception 'an account needs a login' using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;

create trigger account_has_login
  before insert on public.account
  for each row execute function app.tg_account_has_login();

create function app.tg_login_deleted()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  delete from public.account a where a.id = old.id and a.deleted_at is null;
  return null;
end $$;

create trigger login_deleted
  after delete on auth.users
  for each row execute function app.tg_login_deleted();

-- An anonymised worker has no e-mail. The check and the unique index both let
-- NULL through.
alter table public.worker alter column email drop not null;

-- ----------------------------------------------------------------------------
-- 2. What is being erased right now
--
-- The guards that protect real work have to let an erasure past. A row here
-- names the account, the company or the notice being erased; it is written and removed
-- inside the same transaction, by the functions below and nothing else, so no
-- other session ever sees one.
-- ----------------------------------------------------------------------------
create table app.erasure (target uuid primary key);
alter table app.erasure enable row level security;
revoke all on app.erasure from public, anon, authenticated;

create function app.being_erased(p_target uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from app.erasure e where e.target = p_target)
$$;

-- ----------------------------------------------------------------------------
-- 3. Pictures. SQL may not delete storage objects, so they are queued here and
--    the purge-storage Edge Function empties the queue through the Storage API.
-- ----------------------------------------------------------------------------
create table app.storage_purge (
  id        bigint generated always as identity primary key,
  bucket    text        not null,
  folder    text        not null,
  queued_at timestamptz not null default now()
);
alter table app.storage_purge enable row level security;
revoke all on app.storage_purge from public, anon, authenticated;

create function app.call_purge()
returns void language plpgsql security definer set search_path to '' as $$
declare v_secret text;
begin
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s where s.name = 'push_caller_secret';
  if v_secret is null then
    raise warning 'purge: vault secret push_caller_secret is missing; pictures stay queued';
    return;
  end if;
  perform net.http_post(
    url     => 'https://ahujmzahjuvnlzbyyycc.supabase.co/functions/v1/purge-storage',
    body    => '{}'::jsonb,
    params  => '{}'::jsonb,
    headers => jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds => 15000);
end $$;

create function app.tg_storage_purge_call()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform app.call_purge();
  return null;
exception when others then
  -- The hourly job asks again; an erasure must not fail over a picture.
  raise warning 'purge: could not call purge-storage: %', sqlerrm;
  return null;
end $$;

create trigger storage_purge_call
  after insert on app.storage_purge
  for each statement execute function app.tg_storage_purge_call();

create function public.storage_purge_list()
returns table (id bigint, bucket text, folder text)
language sql security definer set search_path to '' as $$
  select p.id, p.bucket, p.folder from app.storage_purge p order by p.id limit 500
$$;

create function public.storage_purge_done(p_id bigint)
returns void language sql security definer set search_path to '' as $$
  delete from app.storage_purge p where p.id = p_id
$$;

-- ----------------------------------------------------------------------------
-- 4. The guards, each unchanged but for one line at the top
-- ----------------------------------------------------------------------------
do $patch$
declare
  r      record;
  v_def  text;
begin
  for r in
    select * from (values
      ('app.tg_last_admin_guard()',
       E'begin\n  v_was_admin :=',
       E'begin\n  if app.being_erased(old.tenant_id) then\n    if tg_op = ''DELETE'' then return old; end if;\n    return new;\n  end if;\n\n  v_was_admin :='),
      ('app.tg_assignment_write_guard()',
       E'begin\n  if tg_op = ''DELETE'' then v_row',
       E'begin\n  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n  if tg_op = ''DELETE'' then v_row'),
      ('app.tg_confirmation_guard()',
       E'begin\n  if tg_op = ''DELETE'' then',
       E'begin\n  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n  if tg_op = ''DELETE'' then'),
      ('app.tg_pass_delete_guard()',
       E'begin\n  if tg_op = ''DELETE'' then',
       E'begin\n  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n  if tg_op = ''DELETE'' then'),
      ('app.tg_worker_self_edit_guard()',
       E'begin\n  if app.is_admin() then',
       E'begin\n  if app.being_erased(old.account_id) then return new; end if;\n\n  if app.is_admin() then'),
      -- A day already closed is not a future to release. Today's Snabb Pass
      -- filed direkt before its start time made pausing that person fail.
      ('app.tg_account_pause()',
       E'      and t.released_at is null\n      and app.pass_start_at(p.work_date, p.start_time) > now()\n    order by',
       E'      and t.released_at is null\n      and app.pass_start_at(p.work_date, p.start_time) > now()\n      and not exists (select 1 from public.project_day pd\n                      where pd.project_id = p.project_id and pd.work_date = p.work_date\n                        and pd.stage = ''admin_confirmed'')\n    order by'),
      -- A notice's text is fixed, except that an erased name leaves it.
      ('app.tg_notification_only_read()',
       'or new.payload is distinct from old.payload',
       'or (new.payload is distinct from old.payload and not app.being_erased(old.id))')
    ) as t(fn, find, put)
  loop
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), E'\r\n', E'\n');
    if position(r.find in v_def) = 0 then
      raise exception '% is not the function this migration was written against', r.fn;
    end if;
    execute replace(v_def, r.find, r.put);
  end loop;
end $patch$;

-- The one guard of the seven that ran as the caller, who may not ask
-- being_erased() anything. Its refusal has to be its own sentence, not
-- "permission denied for function".
alter function app.tg_notification_only_read() security definer;

-- ----------------------------------------------------------------------------
-- 5. Erasing one person
--
-- Internal: it checks nothing about the CALLER. The three doors in front of it
-- (delete_account, hand_over_and_delete_me, the hourly job) each do.
--
-- Returns 'raderat' when nothing pointed at the person and every row went, or
-- 'anonymiserat' when the company's records needed the row to stay.
-- ----------------------------------------------------------------------------
create function app.erase_person(p_account uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare
  c_name   constant text := 'Borttagen användare';
  v_tenant uuid;
  v_name   text;
  v_mode   text;
  r        record;
begin
  select a.tenant_id into v_tenant
  from public.account a where a.id = p_account and a.deleted_at is null
  for update;
  if v_tenant is null then
    raise exception 'no such account' using errcode = 'check_violation';
  end if;

  select nullif(btrim(w.name), '') into v_name
  from public.worker w where w.account_id = p_account;

  insert into app.erasure (target) values (p_account) on conflict do nothing;

  -- Other people's notices that carry this person's NAME. One that asks for
  -- the deletion has been answered; a Snabb Pass notice keeps its day.
  delete from public.notification n
   where n.tenant_id = v_tenant
     and n.kind = 'account_deletion_requested'
     and n.payload ->> 'account_id' = p_account::text;
  if v_name is not null then
    insert into app.erasure (target)
    select n.id from public.notification n
     where n.tenant_id = v_tenant and n.payload ->> 'worker' = v_name;
    update public.notification n
       set payload = jsonb_set(n.payload, '{worker}', to_jsonb(c_name))
      from app.erasure e
     where e.target = n.id;
    delete from app.erasure e using public.notification n where n.id = e.target;
  end if;

  -- Ask the constraints whether anything in the company's records points here.
  -- The last-admin guard raises insufficient_privilege, which is not caught:
  -- invariant 11 refuses on this path too.
  begin
    delete from public.worker  where account_id = p_account;
    delete from public.account where id = p_account;
    v_mode := 'raderat';
  exception when foreign_key_violation then
    v_mode := 'anonymiserat';
  end;

  if v_mode = 'anonymiserat' then
    -- The future is released and refilled as a pause does it. Written out
    -- here because release_assignment() needs a caller who leads the project,
    -- and the hourly job is nobody.
    for r in
      select t.id, t.pass_id, t.worker_id, p.work_date, p.start_time
      from public.tilldelning t
      join public.pass p   on p.id = t.pass_id and p.deleted_at is null
      join public.worker w on w.id = t.worker_id
      where w.account_id = p_account
        and t.released_at is null
        and app.pass_start_at(p.work_date, p.start_time) > now()
        and not exists (select 1 from public.project_day pd
                        where pd.project_id = p.project_id and pd.work_date = p.work_date
                          and pd.confirmed_at is not null)
      order by p.work_date
    loop
      update public.tilldelning
         set released_at = now(), released_reason = 'account_paused',
             released_by = (select auth.uid())
       where id = r.id;
      insert into public.pass_block (pass_id, worker_id)
      values (r.pass_id, r.worker_id) on conflict do nothing;
      if app.pass_start_at(r.work_date, r.start_time) > now() + interval '5 days' then
        perform app.fill_pass(r.pass_id);
      end if;
    end loop;

    update public.account set active = false, deleted_at = now() where id = p_account;

    delete from public.pass_offer          o using public.worker w where w.id = o.worker_id and w.account_id = p_account;
    delete from public.pass_block          b using public.worker w where w.id = b.worker_id and w.account_id = p_account;
    delete from public.forval              f using public.worker w where w.id = f.worker_id and w.account_id = p_account;
    delete from public.pass_batch_handpick h using public.worker w where w.id = h.worker_id and w.account_id = p_account;

    update public.worker
       set name = c_name, email = null, phone = null, personnummer = null,
           bank_number = null, clearing_number = null, avatar_url = null,
           late_marks = 0, deleted_at = coalesce(deleted_at, now())
     where account_id = p_account;

    delete from public.personal_event_viewer    where account_id = p_account;
    delete from public.personal_event           where owner_id   = p_account;
    delete from public.notification             where account_id = p_account;
    delete from public.push_token               where account_id = p_account;
    delete from public.profile                  where account_id = p_account;
    delete from public.project_leader           where account_id = p_account;
    delete from public.account_deletion_request where account_id = p_account;
  end if;

  delete from app.acting_tenant where account_id = p_account;
  delete from auth.users where id = p_account;
  insert into app.storage_purge (bucket, folder) values ('avatars', p_account::text);
  delete from app.erasure where target = p_account;
  return v_mode;
end $$;

-- Alla Konton. The checks are the ones that were here; what happens after them
-- is now the same erasure everybody gets.
create or replace function public.delete_account(p_account uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare
  v_deleted timestamptz;
begin
  -- M2b: whose row is this? See app.guard_tenant.
  perform app.guard_tenant('account', p_account);
  -- Not app.is_staff(): removing somebody is an owner's act. An arbetsledare
  -- runs days, not the payroll.
  if not app.is_admin() then
    raise exception 'only an admin removes an account'
      using errcode = 'insufficient_privilege';
  end if;

  if p_account = (select auth.uid()) then
    raise exception 'an account cannot remove itself'
      using errcode = 'check_violation';
  end if;

  select a.deleted_at into v_deleted from public.account a where a.id = p_account;
  if not found then
    raise exception 'no such account' using errcode = 'check_violation';
  end if;
  if v_deleted is not null then
    raise exception 'account is already removed' using errcode = 'check_violation';
  end if;

  return app.erase_person(p_account);
end $$;

-- ----------------------------------------------------------------------------
-- 6. Asking for it yourself
-- ----------------------------------------------------------------------------

-- The caller is their company's only admin. Read from the caller's OWN
-- account, never from a tenancy an operator has entered.
create function app.is_last_admin()
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.account me
    where me.id = (select auth.uid()) and me.role = 'admin' and me.active and me.deleted_at is null
      and not exists (
        select 1 from public.account o
        where o.tenant_id = me.tenant_id and o.id <> me.id
          and o.role = 'admin' and o.active and o.deleted_at is null))
$$;

-- A paused person may ask too, and so may anybody in a company whose time has
-- run out: an account that exists can be deleted. A last admin files nothing,
-- because nobody could carry it out; they get the two choices below.
do $patch$
declare v_def text;
begin
  v_def := replace(pg_get_functiondef('public.request_account_deletion()'::regprocedure), E'\r\n', E'\n');
  if position('where a.id = v_me and a.deleted_at is null and a.active;' in v_def) = 0
     or position(E'  insert into public.account_deletion_request' in v_def) = 0 then
    raise exception 'request_account_deletion() is not the function this migration was written against';
  end if;
  v_def := replace(v_def, 'where a.id = v_me and a.deleted_at is null and a.active;',
                          'where a.id = v_me and a.deleted_at is null;');
  v_def := replace(v_def, 'Kontot finns inte eller är inte aktivt.', 'Kontot finns inte.');
  v_def := replace(v_def, E'  insert into public.account_deletion_request',
    E'  if app.is_last_admin() then\n    return ''no_admin'';\n  end if;\n\n  insert into public.account_deletion_request');
  execute v_def;
end $patch$;

-- Everything the screen needs to say what will happen. Answers a paused
-- account and one in an expired company, who can read nothing else.
create function public.my_account_deletion()
returns table (requested_at timestamptz, deletes_at timestamptz, last_admin boolean,
               company text, company_deletable boolean)
language sql stable security definer set search_path to '' as $$
  select r.requested_at, r.requested_at + interval '7 days', app.is_last_admin(),
         tn.name, tn.account_type <> 'owner'
  from public.account a
  join public.tenant tn on tn.id = a.tenant_id
  left join public.account_deletion_request r on r.account_id = a.id
  where a.id = (select auth.uid()) and a.deleted_at is null
$$;

-- Who a last admin can hand over to: their own company's active people.
create function public.handover_candidates()
returns table (id uuid, name text, role public.app_role)
language sql stable security definer set search_path to '' as $$
  select a.id, coalesce(w.name, u.raw_user_meta_data ->> 'name', u.email::text), a.role
  from public.account a
  join public.account me on me.id = (select auth.uid()) and me.tenant_id = a.tenant_id
  left join public.worker w on w.account_id = a.id and w.deleted_at is null
  left join auth.users u on u.id = a.id
  where app.is_last_admin() and a.id <> me.id and a.active and a.deleted_at is null
  order by 2
$$;

-- Choice one: somebody else becomes admin, and the caller goes, in one act.
create function public.hand_over_and_delete_me(p_new_admin uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_me     uuid := (select auth.uid());
  v_tenant uuid;
begin
  if not app.is_last_admin() then
    raise exception 'only the last admin hands over the company' using errcode = 'insufficient_privilege';
  end if;
  select a.tenant_id into v_tenant from public.account a where a.id = v_me;

  update public.account a set role = 'admin'
  where a.id = p_new_admin and a.id <> v_me
    and a.tenant_id = v_tenant and a.active and a.deleted_at is null;
  if not found then
    raise exception 'the new admin must be an active person in the same company'
      using errcode = 'check_violation';
  end if;

  perform app.erase_person(v_me);
end $$;

-- Choice two: the whole company. The name is typed, and compared here.
--
-- Tables are emptied children first. One that is forgotten does not survive
-- quietly: tenant's foreign keys are NO ACTION, so the last line refuses.
create function public.delete_my_company(p_name text)
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_tenant public.tenant;
  v_people uuid[];
begin
  if not app.is_last_admin() then
    raise exception 'only the last admin deletes the company' using errcode = 'insufficient_privilege';
  end if;

  select tn.* into v_tenant
  from public.tenant tn
  join public.account a on a.tenant_id = tn.id
  where a.id = (select auth.uid())
  for update of tn;

  if v_tenant.account_type = 'owner' then
    raise exception 'the operator company is not deleted from the app' using errcode = 'insufficient_privilege';
  end if;
  if btrim(coalesce(p_name, '')) <> btrim(v_tenant.name) then
    raise exception 'the company name does not match' using errcode = 'check_violation';
  end if;

  insert into app.erasure (target) values (v_tenant.id);
  select array_agg(a.id) into v_people from public.account a where a.tenant_id = v_tenant.id;

  insert into app.storage_purge (bucket, folder)
  select 'avatars', p::text from unnest(v_people) p
  union all select 'branding', v_tenant.id::text;

  delete from public.notification             where tenant_id = v_tenant.id;
  delete from public.push_token               where tenant_id = v_tenant.id;
  delete from public.personal_event_viewer    where tenant_id = v_tenant.id;
  delete from public.personal_event           where tenant_id = v_tenant.id;
  delete from public.account_deletion_request where tenant_id = v_tenant.id;
  delete from public.analytics_event          where tenant_id = v_tenant.id;
  delete from public.arbetsdagbok             where tenant_id = v_tenant.id;
  delete from public.project_day              where tenant_id = v_tenant.id;
  delete from public.tilldelning              where tenant_id = v_tenant.id;
  delete from public.pass                     where tenant_id = v_tenant.id;
  delete from public.pass_batch               where tenant_id = v_tenant.id;
  delete from public.project                  where tenant_id = v_tenant.id;
  delete from public.forval                   where tenant_id = v_tenant.id;
  delete from public.profile                  where tenant_id = v_tenant.id;
  delete from public.bolag_settings           where tenant_id = v_tenant.id;
  delete from public.tenant_branding          where tenant_id = v_tenant.id;
  delete from public.worker                   where tenant_id = v_tenant.id;
  delete from app.acting_tenant               where account_id = any (v_people);
  delete from public.account                  where tenant_id = v_tenant.id;
  delete from auth.users                      where id = any (v_people);
  delete from public.tenant                   where id = v_tenant.id;

  delete from app.erasure where target = v_tenant.id;
end $$;

-- ----------------------------------------------------------------------------
-- 7. Seven days
--
-- The app has no server, and a promise with a date on it needs something that
-- runs without anybody opening the app. This is the one scheduled job.
--
-- One failure does not stop the rest, and is tried again an hour later. The
-- failure expected here is a person who has BECOME their company's last admin
-- since they asked: invariant 11 refuses, and the screen offers them the two
-- choices instead.
-- ----------------------------------------------------------------------------
create function app.process_deletion_requests()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select q.account_id from public.account_deletion_request q
    where q.requested_at <= now() - interval '7 days'
    order by q.requested_at
  loop
    begin
      perform app.erase_person(r.account_id);
      n := n + 1;
    exception when others then
      raise warning 'deletion request for % not carried out: %', r.account_id, sqlerrm;
    end;
  end loop;

  if exists (select 1 from app.storage_purge) then
    perform app.call_purge();
  end if;
  return n;
end $$;

-- ----------------------------------------------------------------------------
-- 7b. The admin's phone. The push for a request -- and for every other notice
--     -- has never gone out: the lookup read vault.decrypted_secret, which
--     names no table in the query, and the handler below it turned the error
--     into a warning nobody saw. The test suite's DELREQ.push_is_dispatched
--     now fails if it does not reach net.http_post.
-- ----------------------------------------------------------------------------
do $patch$
declare v_def text := pg_get_functiondef('app.tg_notification_push()'::regprocedure);
begin
  if position('select vault.decrypted_secret into v_secret' in v_def) = 0 then
    raise exception 'tg_notification_push() is not the function this migration was written against';
  end if;
  execute replace(v_def, 'select vault.decrypted_secret into v_secret', 'select decrypted_secret into v_secret');
end $patch$;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('account-deletion-requests', '17 * * * *',
                     'select app.process_deletion_requests()');

-- ----------------------------------------------------------------------------
-- 8. Who may call what. EXECUTE is granted to PUBLIC by default, so every one
--    of these is said out loud.
-- ----------------------------------------------------------------------------
revoke all on function app.erase_person(uuid)            from public, anon, authenticated;
revoke all on function app.process_deletion_requests()   from public, anon, authenticated;
revoke all on function app.call_purge()                  from public, anon, authenticated;
revoke all on function app.being_erased(uuid)            from public, anon, authenticated;
revoke all on function app.is_last_admin()               from public, anon, authenticated;
revoke all on function public.storage_purge_list()       from public, anon, authenticated;
revoke all on function public.storage_purge_done(bigint) from public, anon, authenticated;
grant execute on function public.storage_purge_list()       to service_role;
grant execute on function public.storage_purge_done(bigint) to service_role;

revoke all on function public.my_account_deletion()           from public, anon;
revoke all on function public.handover_candidates()           from public, anon;
revoke all on function public.hand_over_and_delete_me(uuid)   from public, anon;
revoke all on function public.delete_my_company(text)         from public, anon;
grant execute on function public.my_account_deletion()         to authenticated;
grant execute on function public.handover_candidates()         to authenticated;
grant execute on function public.hand_over_and_delete_me(uuid) to authenticated;
grant execute on function public.delete_my_company(text)       to authenticated;
