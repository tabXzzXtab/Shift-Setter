-- ============================================================================
-- Deleting an account removes access, never the work (owner, 2026-12-28)
--
-- Corrects 20261228190000, which was applied before the owner had seen it and
-- got the rule wrong. What it introduced and this takes away again:
--
--   * the seven-day timer and pg_cron. "Radera mitt konto" acts at once;
--   * "Borttagen användare". The name stays on the records, and a reader is
--     told the account is gone;
--   * delete_my_company(). Nothing deletes a company;
--   * the picture queue. The app deletes the picture first, and the database
--     refuses to go on while one is left.
--
-- What it introduced and this keeps: a record can outlive its login, the push
-- notification that never went out, and pausing somebody who has a day already
-- closed.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. The timer, the queue and the company deletion go
-- ----------------------------------------------------------------------------
select cron.unschedule('account-deletion-requests');
drop function app.process_deletion_requests();
drop extension pg_cron;

drop function public.delete_my_company(text);

do $$
begin
  if exists (select 1 from app.storage_purge q
             join storage.objects o on o.bucket_id = q.bucket and o.name like q.folder || '/%') then
    raise exception 'storage_purge still names a folder with pictures in it';
  end if;
end $$;
drop table app.storage_purge;
drop function app.tg_storage_purge_call();
drop function app.call_purge();
drop function public.storage_purge_list();
drop function public.storage_purge_done(bigint);

-- Nobody asks any more: the person does it. A request somebody is still
-- waiting on is not dropped in silence.
do $$
begin
  if exists (select 1 from public.account_deletion_request) then
    raise exception 'somebody has asked for their account to be deleted and is still waiting';
  end if;
end $$;
delete from public.notification where kind = 'account_deletion_requested';
drop function public.my_account_deletion();
drop function public.request_account_deletion();
drop table public.account_deletion_request;
alter type public.notification_kind add value if not exists 'account_deleted';

-- ----------------------------------------------------------------------------
-- 2. The guards. Five go back to exactly what they were: they were opened for
--    a company being deleted and for a name leaving a notice, and neither
--    happens now.
-- ----------------------------------------------------------------------------
do $patch$
declare
  r      record;
  v_def  text;
begin
  for r in
    select * from (values
      ('app.tg_last_admin_guard()',
       E'  if app.being_erased(old.tenant_id) then\n    if tg_op = ''DELETE'' then return old; end if;\n    return new;\n  end if;\n\n',
       ''),
      ('app.tg_assignment_write_guard()',
       E'  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n', ''),
      ('app.tg_confirmation_guard()',
       E'  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n', ''),
      ('app.tg_pass_delete_guard()',
       E'  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n', ''),
      ('app.tg_notification_only_read()',
       '(new.payload is distinct from old.payload and not app.being_erased(old.id))',
       'new.payload is distinct from old.payload'),
      -- app.shut_account() has already released what there was to release, and
      -- withdraws the offers itself. A pause asks release_assignment(), which
      -- refuses a caller who does not lead the project -- which is what
      -- somebody deleting their own account usually is.
      ('app.tg_account_pause()',
       E'declare\n  r record;\nbegin\n',
       E'declare\n  r record;\nbegin\n  if app.being_erased(new.id) then return null; end if;\n\n'),
      ('app.tg_notification_push()',
       'if new.kind = ''account_deletion_requested'' then',
       'if new.kind = ''account_deleted'' then'),
      ('app.tg_notification_push()',
       'v_title := ''Begäran om radering'';',
       'v_title := ''Konto raderat'';'),
      ('app.tg_notification_push()',
       ''' har begärt att kontot raderas''',
       ''' har raderat sitt konto''')
    ) as t(fn, find, put)
  loop
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), E'\r\n', E'\n');
    if position(r.find in v_def) = 0 then
      raise exception '% is not the function this migration was written against', r.fn;
    end if;
    execute replace(v_def, r.find, r.put);
  end loop;
end $patch$;
alter function app.tg_notification_only_read() security invoker;

-- ----------------------------------------------------------------------------
-- 3. Shutting one account
--
-- Internal: it checks nothing about the CALLER. The three doors in front of it
-- (delete_my_account, hand_over_and_delete_me, delete_account) each do.
--
-- Returns 'raderat' when nothing pointed at the person and every row went, or
-- 'avstangt' when they have a history and the rows stay, under their name.
-- ----------------------------------------------------------------------------
drop function app.erase_person(uuid);

create function app.shut_account(p_account uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare
  v_tenant uuid;
  v_unpaid boolean;
  v_mode   text;
  r        record;
begin
  -- One at a time in a company: two admins leaving at the same moment would
  -- each count the other as the one who stays (invariant 11).
  select a.tenant_id into v_tenant from public.account a where a.id = p_account;
  perform 1 from public.tenant tn where tn.id = v_tenant for no key update;
  perform 1 from public.account a
   where a.id = p_account and a.deleted_at is null for update;
  if not found then
    raise exception 'no such account' using errcode = 'check_violation';
  end if;

  -- SQL may not delete a storage object. The app does it first; a picture
  -- still there means it did not, and the rest waits for it.
  if exists (select 1 from storage.objects o
             where o.bucket_id = 'avatars' and o.name like p_account::text || '/%') then
    raise exception 'the picture must be deleted before the account'
      using errcode = 'check_violation';
  end if;

  insert into app.erasure (target) values (p_account) on conflict do nothing;

  -- Ask the constraints whether anything in the company's records points here.
  -- The last-admin guard raises insufficient_privilege, which is not caught:
  -- invariant 11 refuses on this path too.
  begin
    delete from public.worker  where account_id = p_account;
    delete from public.account where id = p_account;
    v_mode := 'raderat';
  exception when foreign_key_violation then
    v_mode := 'avstangt';
  end;

  if v_mode = 'avstangt' then
    -- The future is released and refilled as a pause does it.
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

    -- The name lives on the worker row. An account that never had one keeps
    -- its name on the login alone, which is about to go.
    insert into public.worker (account_id, name)
    select a.id, coalesce(nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), 'Namn saknas')
    from public.account a left join auth.users u on u.id = a.id
    where a.id = p_account
      and not exists (select 1 from public.worker w where w.account_id = a.id);

    -- Is there work they may still be owed for? Hours on a row, or a day that
    -- is not closed yet and can still be given some -- a shift cancelled after
    -- they had clocked in included. The app does not know what has been paid,
    -- so an admin says so (public.clear_pay_details).
    select exists (
      select 1 from public.tilldelning t
      join public.worker w on w.id = t.worker_id
      join public.pass p   on p.id = t.pass_id and p.deleted_at is null
      where w.account_id = p_account and t.released_at is null
        and (t.confirmed_hours > 0
             or not exists (select 1 from public.project_day pd
                            where pd.project_id = p.project_id and pd.work_date = p.work_date
                              and pd.stage = 'admin_confirmed')))
      into v_unpaid;

    update public.account set active = false, deleted_at = now() where id = p_account;

    update public.worker
       set email = null, phone = null, avatar_url = null, deleted_at = coalesce(deleted_at, now()),
           personnummer    = case when v_unpaid then personnummer end,
           bank_number     = case when v_unpaid then bank_number end,
           clearing_number = case when v_unpaid then clearing_number end
     where account_id = p_account;

    -- What pay needs is kept with it: the account numbers, and for somebody
    -- who invoices, the firm's name and numbers. Never an address.
    if v_unpaid then
      update public.profile
         set telefon = null, adress = null, postnummer = null, stad = null,
             anhorig_namn = null, anhorig_telefon = null, avatar_path = null,
             fakturaadress = null, foretag_postnummer = null, foretag_stad = null, lan = null
       where account_id = p_account;
    else
      delete from public.profile where account_id = p_account;
    end if;

    delete from public.pass_offer          o using public.worker w where w.id = o.worker_id and w.account_id = p_account;
    delete from public.pass_block          b using public.worker w where w.id = b.worker_id and w.account_id = p_account;
    delete from public.forval              f using public.worker w where w.id = f.worker_id and w.account_id = p_account;
    delete from public.pass_batch_handpick h using public.worker w where w.id = h.worker_id and w.account_id = p_account;
    delete from public.personal_event_viewer where account_id = p_account;
    delete from public.personal_event        where owner_id   = p_account;
    delete from public.notification          where account_id = p_account;
    delete from public.push_token            where account_id = p_account;
    delete from public.project_leader        where account_id = p_account;
  end if;

  delete from app.acting_tenant where account_id = p_account;
  delete from auth.users where id = p_account;
  delete from app.erasure where target = p_account;
  return v_mode;
end $$;

-- ----------------------------------------------------------------------------
-- 3b. Who may, asked in one place. The app calls it too, before it deletes the
--     picture: a refusal must not cost somebody who stays their face.
-- ----------------------------------------------------------------------------
create function public.may_delete_account(p_account uuid, p_new_admin uuid default null)
returns void language plpgsql stable security definer set search_path to '' as $$
declare
  v_target public.account;
begin
  -- M2b: whose row is this? See app.guard_tenant. Not for one's own: a paused
  -- account, and one in a company whose time has run out, stands in no tenancy.
  if p_account is distinct from (select auth.uid()) then
    perform app.guard_tenant('account', p_account);
    -- Not app.is_staff(): removing somebody is an owner's act. An arbetsledare
    -- runs days, not the payroll.
    if not app.is_admin() then
      raise exception 'only an admin removes an account' using errcode = 'insufficient_privilege';
    end if;
  end if;

  select * into v_target from public.account a where a.id = p_account;
  if not found then
    raise exception 'no such account' using errcode = 'check_violation';
  end if;
  if v_target.deleted_at is not null then
    raise exception 'account is already removed' using errcode = 'check_violation';
  end if;

  if p_account is distinct from (select auth.uid()) then
    if v_target.role = 'admin' and v_target.active and not exists (
         select 1 from public.account o
         where o.tenant_id = v_target.tenant_id and o.id <> v_target.id
           and o.role = 'admin' and o.active and o.deleted_at is null) then
      raise exception 'this is the last active admin in this company; it cannot be removed, demoted or paused'
        using errcode = 'insufficient_privilege';
    end if;
  elsif app.is_last_admin() then
    if p_new_admin is null then
      raise exception 'the last admin appoints another admin first' using errcode = 'insufficient_privilege';
    end if;
    if not exists (select 1 from public.account a
                   where a.id = p_new_admin and a.id <> p_account
                     and a.tenant_id = v_target.tenant_id and a.active and a.deleted_at is null) then
      raise exception 'the new admin must be an active person in the same company'
        using errcode = 'check_violation';
    end if;
  elsif p_new_admin is not null then
    raise exception 'only the last admin hands over the company' using errcode = 'insufficient_privilege';
  end if;
end $$;

-- Alla Konton: somebody else, by an admin of their company.
create or replace function public.delete_account(p_account uuid)
returns text language plpgsql security definer set search_path to '' as $$
begin
  if p_account = (select auth.uid()) then
    raise exception 'an account cannot remove itself' using errcode = 'check_violation';
  end if;
  perform public.may_delete_account(p_account);
  return app.shut_account(p_account);
end $$;

-- ----------------------------------------------------------------------------
-- 4. Doing it yourself
-- ----------------------------------------------------------------------------

-- The other admins hear that it has happened. Nothing is asked of them.
create function app.tell_admins_deleted(p_account uuid)
returns void language sql security definer set search_path to '' as $$
  insert into public.notification (account_id, tenant_id, kind, payload)
  select o.id, o.tenant_id, 'account_deleted'::text::public.notification_kind,
         jsonb_build_object('account_id', a.id, 'name',
           coalesce(nullif(btrim(w.name), ''), u.raw_user_meta_data ->> 'name', u.email::text))
  from public.account a
  join public.account o on o.tenant_id = a.tenant_id and o.id <> a.id
                       and o.role = 'admin' and o.active and o.deleted_at is null
  left join public.worker w on w.account_id = a.id
  left join auth.users u on u.id = a.id
  where a.id = p_account
$$;

-- Takes no argument: it can only ever be about the caller. A paused person may
-- too, and so may anybody in a company whose time has run out.
create function public.delete_my_account()
returns text language plpgsql security definer set search_path to '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  perform public.may_delete_account(v_me);
  perform app.tell_admins_deleted(v_me);
  return app.shut_account(v_me);
end $$;

create or replace function public.hand_over_and_delete_me(p_new_admin uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if p_new_admin is null then
    raise exception 'the new admin must be an active person in the same company'
      using errcode = 'check_violation';
  end if;
  perform public.may_delete_account(v_me, p_new_admin);
  update public.account a set role = 'admin' where a.id = p_new_admin;
  perform app.tell_admins_deleted(v_me);
  perform app.shut_account(v_me);
end $$;

-- Everything the screen needs to say what will happen. Answers a paused
-- account and one in an expired company, who can read nothing else.
create function public.my_account_deletion()
returns table (last_admin boolean, company text)
language sql stable security definer set search_path to '' as $$
  select app.is_last_admin(), tn.name
  from public.account a
  join public.tenant tn on tn.id = a.tenant_id
  where a.id = (select auth.uid()) and a.deleted_at is null
$$;

-- ----------------------------------------------------------------------------
-- 5. "Lön utbetald, ta bort bankuppgifter"
-- ----------------------------------------------------------------------------
create function public.clear_pay_details(p_account uuid)
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform app.guard_tenant('account', p_account);
  if not app.is_admin() then
    raise exception 'only an admin clears the pay details' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.account a where a.id = p_account and a.deleted_at is not null) then
    raise exception 'only a deleted account has pay details to clear' using errcode = 'check_violation';
  end if;
  update public.worker set personnummer = null, bank_number = null, clearing_number = null
   where account_id = p_account;
  delete from public.profile where account_id = p_account;
end $$;

-- ----------------------------------------------------------------------------
-- 6. The name, wherever a record is read
-- ----------------------------------------------------------------------------
create function app.person_name(p_name text, p_deleted timestamptz)
returns text language sql immutable set search_path to '' as $$
  select p_name || case when p_deleted is null then '' else ' (borttaget konto)' end
$$;

-- worker_roster is who can be PICKED, and leaves a deleted person out. This is
-- who a record NAMES, and does not.
create view public.worker_name as
  select w.id, app.person_name(w.name, w.deleted_at) as name
  from public.worker w
  where app.in_tenant(w.tenant_id) and app.is_staff();

-- The accounts that are gone and whose work is not, for their company's admin.
create view public.removed_account as
  select a.id, w.id as worker_id, w.name, a.role, a.deleted_at,
         w.personnummer,
         coalesce(p.clearingnummer, w.clearing_number) as clearingnummer,
         coalesce(p.kontonummer, w.bank_number)        as kontonummer,
         p.bankgiro, p.foretagsnamn, p.organisationsnummer, p.momsreg, p.f_skatt,
         coalesce(w.personnummer, w.bank_number, w.clearing_number, p.clearingnummer, p.kontonummer,
                  p.bankgiro, p.foretagsnamn, p.organisationsnummer, p.momsreg) is not null as pay_details
  from public.account a
  join public.worker w on w.account_id = a.id
  left join public.profile p on p.account_id = a.id
  where a.deleted_at is not null and app.in_tenant(a.tenant_id) and app.is_admin();

-- worker_name reads one table, which makes it a view that can be WRITTEN
-- through, as its owner and past RLS. Read, and nothing else.
revoke all on public.worker_name, public.removed_account from public, anon, authenticated;
grant select on public.worker_name, public.removed_account to authenticated;

-- INVARIANT 8 as the owner has it now: work done by somebody whose account is
-- gone still counts. Somebody with no history left no row to count.
create or replace view public.project_hours as
  select pr.id as project_id, pr.name, pr.site_address, pr.start_date,
         coalesce(sum(t.confirmed_hours), 0::numeric) as hours
  from public.project pr
  left join public.pass p on p.project_id = pr.id and p.deleted_at is null
  left join public.tilldelning t on t.pass_id = p.id and t.released_at is null
  where pr.deleted_at is null and app.leads_project(pr.id) and app.in_tenant(pr.tenant_id)
  group by pr.id, pr.name, pr.site_address, pr.start_date;

do $patch$
declare v_def text := pg_get_viewdef('public.day_history'::regclass);
begin
  v_def := replace(v_def, 'COALESCE(cw.name, ', 'COALESCE(app.person_name(cw.name, cw.deleted_at), ');
  v_def := replace(v_def, 'COALESCE(rw.name, ', 'COALESCE(app.person_name(rw.name, rw.deleted_at), ');
  v_def := replace(v_def, '((cw.account_id = pd.confirmed_by) AND (cw.deleted_at IS NULL))', '(cw.account_id = pd.confirmed_by)');
  v_def := replace(v_def, '((rw.account_id = pd.reviewed_by) AND (rw.deleted_at IS NULL))', '(rw.account_id = pd.reviewed_by)');
  if v_def not like '%person_name(cw.name%' or v_def not like '%person_name(rw.name%'
     or v_def like '%cw.deleted_at IS NULL%' or v_def like '%rw.deleted_at IS NULL%' then
    raise exception 'day_history is not the view this migration was written against';
  end if;
  execute 'create or replace view public.day_history as ' || v_def;
end $patch$;

do $patch$
declare v_def text := replace(pg_get_functiondef('public.bristsurvey_gaps(uuid,date,date)'::regprocedure), E'\r\n', E'\n');
begin
  if (length(v_def) - length(replace(v_def, '''worker'', w.name', ''))) <> length('''worker'', w.name') then
    raise exception 'bristsurvey_gaps() is not the function this migration was written against';
  end if;
  execute replace(v_def, '''worker'', w.name', '''worker'', app.person_name(w.name, w.deleted_at)');
end $patch$;

-- ----------------------------------------------------------------------------
-- 7. The picture stays gone. A session outlives its login by up to an hour,
--    and these two policies asked only whose folder it is. One level deep, so
--    that deleting a folder's files deletes all of them.
-- ----------------------------------------------------------------------------
create function app.my_account_exists()
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.account a where a.id = (select auth.uid()) and a.deleted_at is null)
$$;

drop policy avatars_write on storage.objects;
create policy avatars_write on storage.objects for insert with check (
  bucket_id = 'avatars'
  and array_length(storage.foldername(name), 1) = 1
  and (((storage.foldername(name))[1] = (select auth.uid())::text and app.my_account_exists())
       or (app.is_admin() and app.path_account_in_my_tenant((storage.foldername(name))[1]))));

drop policy avatars_replace on storage.objects;
create policy avatars_replace on storage.objects for update using (
  bucket_id = 'avatars'
  and (((storage.foldername(name))[1] = (select auth.uid())::text and app.my_account_exists())
       or (app.is_admin() and app.path_account_in_my_tenant((storage.foldername(name))[1]))))
with check (
  bucket_id = 'avatars'
  and array_length(storage.foldername(name), 1) = 1
  and (((storage.foldername(name))[1] = (select auth.uid())::text and app.my_account_exists())
       or (app.is_admin() and app.path_account_in_my_tenant((storage.foldername(name))[1]))));

-- ----------------------------------------------------------------------------
-- 8. Who may call what
-- ----------------------------------------------------------------------------
revoke all on function app.shut_account(uuid)        from public, anon, authenticated;
revoke all on function app.tell_admins_deleted(uuid) from public, anon, authenticated;
revoke all on function public.may_delete_account(uuid, uuid) from public, anon;
revoke all on function public.delete_my_account()     from public, anon;
revoke all on function public.my_account_deletion()   from public, anon;
revoke all on function public.clear_pay_details(uuid) from public, anon;
grant execute on function app.person_name(text, timestamptz)  to authenticated;
grant execute on function app.my_account_exists()       to authenticated;
grant execute on function public.may_delete_account(uuid, uuid) to authenticated;
grant execute on function public.delete_my_account()     to authenticated;
grant execute on function public.my_account_deletion()   to authenticated;
grant execute on function public.clear_pay_details(uuid) to authenticated;
