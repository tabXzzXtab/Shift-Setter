-- ============================================================================
-- The app deletes what the privacy policy promises (owner, 2026-12-30)
--
-- One job a night, app.retention_run():
--
--   statistics            12 months after they were received
--   pay details           12 months after the account was deleted, if no admin
--                         has pressed "Lön utbetald" before that
--   a company             within 90 days of its end date or its closing. The
--                         night it reaches 89 days, so 90 is never passed
--   recorded work         after the number of years the company has chosen,
--                         counted from the end of the year it was done
--   addresses of wrong    after a day (app.rate_limit holds IP addresses)
--   PIN attempts
--
-- This reverses two rules on purpose: "nothing deletes a company" and "no
-- scheduled jobs". The owner was told both stood in the way and asked for the
-- deletion to be automatic. The operator company is never touched, and a
-- company with neither an end date nor a closing is never due.
--
-- Also here: a late mark costs one placement and not every one after it, one
-- person can be left out of the statistics, and the operator can give a
-- company an end date.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. The guards let a deletion by the job past, and nothing else.
--    app.being_erased(tenant) is a row only the functions below write, inside
--    their own transaction.
-- ----------------------------------------------------------------------------
do $patch$
declare
  r     record;
  v_def text;
begin
  for r in
    select * from (values
      ('app.tg_last_admin_guard()',
       E'begin\n  v_was_admin :=',
       E'begin\n  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n  v_was_admin :='),
      ('app.tg_assignment_write_guard()',
       E'begin\n  if tg_op = ''DELETE'' then v_row',
       E'begin\n  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n  if tg_op = ''DELETE'' then v_row'),
      ('app.tg_confirmation_guard()',
       E'begin\n  if tg_op = ''DELETE'' then',
       E'begin\n  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n  if tg_op = ''DELETE'' then'),
      ('app.tg_pass_delete_guard()',
       E'begin\n  if tg_op = ''DELETE'' then',
       E'begin\n  if tg_op = ''DELETE'' and app.being_erased(old.tenant_id) then return old; end if;\n\n  if tg_op = ''DELETE'' then')
    ) as t(fn, find, put)
  loop
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), E'\r\n', E'\n');
    if position(r.find in v_def) = 0 then
      raise exception '% is not the function this migration was written against', r.fn;
    end if;
    execute replace(v_def, r.find, r.put);
  end loop;
end $patch$;

-- ----------------------------------------------------------------------------
-- 2. Files. SQL may not delete a storage object, so its name is written here
--    and the Storage API is asked to delete it.
--
--    No secret is involved. The request carries the public anon key, and the
--    policy below lets a visitor delete a file ONLY while it is on this list:
--    a file that is about to be destroyed anyway. It cannot be read or listed
--    that way, because the select policy answers during a delete and nothing
--    else.
-- ----------------------------------------------------------------------------
create table app.storage_purge (
  bucket    text        not null,
  name      text        not null,
  queued_at timestamptz not null default now(),
  primary key (bucket, name)
);
alter table app.storage_purge enable row level security;
revoke all on app.storage_purge from public, anon, authenticated;

create function app.file_is_condemned(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from app.storage_purge q where q.bucket = p_bucket and q.name = p_name)
$$;
revoke all on function app.file_is_condemned(text, text) from public, authenticated;
grant execute on function app.file_is_condemned(text, text) to anon;

create policy condemned_delete on storage.objects for delete to anon
  using (app.file_is_condemned(bucket_id, name));
create policy condemned_select on storage.objects for select to anon
  using (storage.operation() = 'storage.object.delete' and app.file_is_condemned(bucket_id, name));

-- Forgets the files that are gone and asks for the rest. The answer comes
-- after this transaction, so tomorrow's run is what notices, and repeats.
create function app.purge_files()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  v_key text;
  n     integer := 0;
  r     record;
begin
  delete from app.storage_purge q
   where not exists (select 1 from storage.objects o where o.bucket_id = q.bucket and o.name = q.name);
  if not exists (select 1 from app.storage_purge) then return 0; end if;

  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'storage_anon_key';
  if v_key is null then
    raise exception 'vault has no storage_anon_key; % files are waiting', (select count(*) from app.storage_purge);
  end if;
  for r in select q.bucket, q.name from app.storage_purge q order by q.queued_at limit 500 loop
    perform net.http_delete(
      url     => 'https://ahujmzahjuvnlzbyyycc.supabase.co/storage/v1/object/' || r.bucket || '/' || r.name,
      headers => jsonb_build_object('apikey', v_key, 'Authorization', 'Bearer ' || v_key),
      timeout_milliseconds => 15000);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ----------------------------------------------------------------------------
-- 3. When a company is due. NULL means never: the operator company, and one
--    that has neither ended nor been closed.
-- ----------------------------------------------------------------------------
create function app.company_erased_at(p_type public.tenant_account_type, p_expires timestamptz, p_closed timestamptz)
returns timestamptz language sql immutable set search_path to '' as $$
  select case when p_type <> 'owner' then least(p_expires, p_closed) + interval '89 days' end
$$;

-- Tables are emptied children first. One that is forgotten does not survive
-- quietly: tenant's foreign keys are NO ACTION, so the last line refuses.
create function app.erase_company(p_tenant uuid, p_now timestamptz)
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_people uuid[];
begin
  -- Asked again under the lock: an operator may have given it a new date.
  perform 1 from public.tenant tn
   where tn.id = p_tenant
     and app.company_erased_at(tn.account_type, tn.expires_at, tn.closed_at) <= p_now
   for update;
  if not found then
    raise exception 'this company is not due to be erased' using errcode = 'check_violation';
  end if;

  insert into app.erasure (target) values (p_tenant);
  select coalesce(array_agg(a.id), '{}') into v_people from public.account a where a.tenant_id = p_tenant;

  insert into app.storage_purge (bucket, name)
  select o.bucket_id, o.name from storage.objects o
   where (o.bucket_id = 'avatars'  and split_part(o.name, '/', 1) in (select p::text from unnest(v_people) p))
      or (o.bucket_id = 'branding' and split_part(o.name, '/', 1) = p_tenant::text)
  on conflict do nothing;

  delete from public.notification          where tenant_id = p_tenant;
  delete from public.push_token            where tenant_id = p_tenant;
  delete from public.personal_event_viewer where tenant_id = p_tenant;
  delete from public.personal_event        where tenant_id = p_tenant;
  delete from public.analytics_event       where tenant_id = p_tenant;
  delete from public.arbetsdagbok          where tenant_id = p_tenant;
  delete from public.project_day           where tenant_id = p_tenant;
  delete from public.tilldelning           where tenant_id = p_tenant;
  delete from public.pass                  where tenant_id = p_tenant;
  delete from public.pass_batch            where tenant_id = p_tenant;
  delete from public.project               where tenant_id = p_tenant;
  delete from public.forval                where tenant_id = p_tenant;
  delete from public.profile               where tenant_id = p_tenant;
  delete from public.bolag_settings        where tenant_id = p_tenant;
  delete from public.tenant_branding       where tenant_id = p_tenant;
  delete from public.worker                where tenant_id = p_tenant;
  delete from app.acting_tenant            where account_id = any (v_people) or tenant_id = p_tenant;
  delete from public.account               where tenant_id = p_tenant;
  delete from auth.users                   where id = any (v_people);
  delete from public.tenant                where id = p_tenant;

  delete from app.erasure where target = p_tenant;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Recorded work: the company decides, seven years unless it says otherwise
--    (bokföringslagen 7 kap. 2 §). A company whose financial year is not the
--    calendar year needs eight, and the screen says so.
-- ----------------------------------------------------------------------------
alter table public.bolag_settings
  add column work_years smallint not null default 7 check (work_years between 7 and 10);
comment on column public.bolag_settings.work_years is
  'Whole years recorded work is kept, counted from the end of the year it was done.';

create function app.forget_work(p_tenant uuid, p_before date)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  n integer;
  r record;
begin
  insert into app.erasure (target) values (p_tenant);

  delete from public.arbetsdagbok d where d.tenant_id = p_tenant and upper(d.covered) <= p_before;
  delete from public.project_day    where tenant_id = p_tenant and work_date < p_before;
  delete from public.tilldelning    where tenant_id = p_tenant and work_date < p_before;
  delete from public.pass           where tenant_id = p_tenant and work_date < p_before;
  get diagnostics n = row_count;
  delete from public.forval         where tenant_id = p_tenant and work_date < p_before;
  delete from public.notification   where tenant_id = p_tenant and created_at < p_before;
  delete from public.pass_batch b   where b.tenant_id = p_tenant and b.created_at < p_before
    and not exists (select 1 from public.pass p where p.batch_id = b.id);
  delete from public.project j      where j.tenant_id = p_tenant and j.created_at < p_before
    and not exists (select 1 from public.pass p where p.project_id = j.id);

  -- A deleted person's name stays for the work's sake, and goes with the last
  -- of it. Whatever still points at them refuses, and they stay.
  for r in select a.id from public.account a where a.tenant_id = p_tenant and a.deleted_at < p_before loop
    begin
      delete from public.worker  where account_id = r.id;
      delete from public.account where id = r.id;
    exception when foreign_key_violation then null;
    end;
  end loop;

  delete from app.erasure where target = p_tenant;
  return n;
end $$;

-- ----------------------------------------------------------------------------
-- 5. The night's work. Each part fails alone and says so in the log, which
--    /super reads: a promise that has stopped being kept must be seen.
--    The log holds counts and a company's id, never a person.
-- ----------------------------------------------------------------------------
create table app.retention_log (
  id     bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  what   text        not null,
  rows   integer     not null default 0,
  error  text
);
alter table app.retention_log enable row level security;
revoke all on app.retention_log from public, anon, authenticated;

create function app.retention_run(p_now timestamptz default now())
returns void language plpgsql security definer set search_path to '' as $$
declare
  n integer;
  r record;
begin
  begin
    delete from public.analytics_event where received_at < p_now - interval '12 months';
    get diagnostics n = row_count;
    insert into app.retention_log (what, rows) values ('statistik', n);
  exception when others then
    insert into app.retention_log (what, error) values ('statistik', sqlerrm);
  end;

  begin
    update public.worker w set personnummer = null, bank_number = null, clearing_number = null
      from public.account a
     where a.id = w.account_id and a.deleted_at < p_now - interval '12 months'
       and coalesce(w.personnummer, w.bank_number, w.clearing_number) is not null;
    delete from public.profile p using public.account a
     where a.id = p.account_id and a.deleted_at < p_now - interval '12 months';
    get diagnostics n = row_count;
    insert into app.retention_log (what, rows) values ('löneuppgifter', n);
  exception when others then
    insert into app.retention_log (what, error) values ('löneuppgifter', sqlerrm);
  end;

  begin
    delete from app.rate_limit where window_start < p_now - interval '1 day';
    get diagnostics n = row_count;
    insert into app.retention_log (what, rows) values ('pin-försök', n);
  exception when others then
    insert into app.retention_log (what, error) values ('pin-försök', sqlerrm);
  end;

  for r in
    select tn.id from public.tenant tn
     where app.company_erased_at(tn.account_type, tn.expires_at, tn.closed_at) <= p_now
  loop
    begin
      perform app.erase_company(r.id, p_now);
      insert into app.retention_log (what, rows) values ('företag ' || r.id, 1);
    exception when others then
      insert into app.retention_log (what, error) values ('företag ' || r.id, sqlerrm);
    end;
  end loop;

  for r in
    select tn.id, make_date(extract(year from p_now at time zone 'Europe/Stockholm')::integer
                            - coalesce(s.work_years, 7), 1, 1) as before
      from public.tenant tn left join public.bolag_settings s on s.tenant_id = tn.id
  loop
    begin
      if exists (select 1 from public.pass p where p.tenant_id = r.id and p.work_date < r.before) then
        n := app.forget_work(r.id, r.before);
        insert into app.retention_log (what, rows) values ('arbete ' || r.id, n);
      end if;
    exception when others then
      insert into app.retention_log (what, error) values ('arbete ' || r.id, sqlerrm);
    end;
  end loop;

  begin
    n := app.purge_files();
    insert into app.retention_log (what, rows) values ('filer', n);
  exception when others then
    insert into app.retention_log (what, error) values ('filer', sqlerrm);
  end;

  delete from app.retention_log where ran_at < now() - interval '24 months';
end $$;

-- What /super shows. No row for anybody but the operator.
create function public.retention_status()
returns table (last_run timestamptz, last_error text)
language sql stable security definer set search_path to '' as $$
  select max(l.ran_at),
         (select e.what || ': ' || e.error from app.retention_log e
           where e.error is not null and e.ran_at > now() - interval '30 hours' order by e.id desc limit 1)
    from app.retention_log l
  having app.is_super_admin()
$$;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('retention', '17 2 * * *', 'select app.retention_run()');

-- ----------------------------------------------------------------------------
-- 6. The operator says when an agreement ends, or moves it. Never a day that
--    has passed: a slip of the finger must not make a company due tonight.
-- ----------------------------------------------------------------------------
create function public.set_company_end(p_tenant uuid, p_last_day date)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app.is_super_admin() then
    raise exception 'only the operator sets when a company ends' using errcode = 'insufficient_privilege';
  end if;
  if p_last_day < app.stockholm_today() then
    raise exception 'the last day has already passed' using errcode = 'check_violation';
  end if;
  update public.tenant
     set expires_at = (p_last_day + 1)::timestamp at time zone 'Europe/Stockholm'
   where id = p_tenant and account_type <> 'owner';
  if not found then
    raise exception 'that company has no end date to set' using errcode = 'check_violation';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 7. A late mark costs the NEXT automatic placement, and is then spent (owner,
--    2026-12-30). It used to cost every one, for ever. worker.late_marks stays
--    the count of what happened; this is how many of them have been paid for.
--    In app, where no client can write it.
-- ----------------------------------------------------------------------------
create table app.late_spent (
  worker_id uuid primary key references public.worker(id) on delete cascade,
  marks     integer not null
);
alter table app.late_spent enable row level security;
revoke all on app.late_spent from public, anon, authenticated;

do $patch$
declare
  v_def text := replace(pg_get_functiondef('app.fill_pass(uuid)'::regprocedure), E'\r\n', E'\n');
  r     record;
begin
  for r in
    select * from (values
      (E'        w.late_marks\n      from public.forval f',
       E'        greatest(w.late_marks - coalesce((select s.marks from app.late_spent s where s.worker_id = w.id), 0), 0)\n          as late_unspent\n      from public.forval f'),
      ('+ late_marks as rank_in_tier', '+ late_unspent as rank_in_tier'),
      (E'each lateness mark pushing one position down,\n        -- cumulatively and permanently.',
       E'each UNSPENT lateness mark pushing one position down.\n        -- A placement spends them (app.late_spent).'),
      (E'      filled := filled + 1;\n',
       E'      insert into app.late_spent (worker_id, marks)\n      select w.id, w.late_marks from public.worker w where w.id = v_worker and w.late_marks > 0\n      on conflict (worker_id) do update set marks = excluded.marks;\n      filled := filled + 1;\n')
    ) as t(find, put)
  loop
    if position(r.find in v_def) = 0 then
      raise exception 'fill_pass() is not the function this migration was written against: %', r.find;
    end if;
    v_def := replace(v_def, r.find, r.put);
  end loop;
  execute v_def;
end $patch$;

-- ----------------------------------------------------------------------------
-- 8. Somebody who objects to the statistics is left out of them. The rows name
--    nobody, so what is already there cannot be found again.
-- ----------------------------------------------------------------------------
alter table public.account add column no_analytics boolean not null default false;
comment on column public.account.no_analytics is
  'The person has objected to the statistics (GDPR art. 21). Set by the operator.';

create function app.is_counted()
returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((select not a.no_analytics from public.account a where a.id = (select auth.uid())), false)
$$;

drop policy analytics_event_insert on public.analytics_event;
create policy analytics_event_insert on public.analytics_event
  for insert to authenticated
  with check (
    app.in_tenant(tenant_id)
    and coalesce(role = app.current_role(), false)
    and not app.is_super_admin()
    and app.is_counted()
  );

-- ----------------------------------------------------------------------------
-- 9. Personnummer is typed on Min profil now. One shape, so that what the
--    employer reads is what the person meant.
-- ----------------------------------------------------------------------------
alter table public.worker add constraint worker_personnummer_shape
  check (personnummer ~ '^(\d{8}|\d{6})-\d{4}$');

-- ----------------------------------------------------------------------------
-- 10. EXECUTE is granted to PUBLIC by default, so every one is said out loud.
-- ----------------------------------------------------------------------------
revoke all on function app.purge_files()                          from public, anon, authenticated;
revoke all on function app.erase_company(uuid, timestamptz)       from public, anon, authenticated;
revoke all on function app.forget_work(uuid, date)                from public, anon, authenticated;
revoke all on function app.retention_run(timestamptz)             from public, anon, authenticated;
revoke all on function app.is_counted()                           from public, anon;
grant execute on function app.is_counted()                        to authenticated;
revoke all on function public.retention_status()                  from public, anon;
grant execute on function public.retention_status()               to authenticated;
revoke all on function public.set_company_end(uuid, date)         from public, anon;
grant execute on function public.set_company_end(uuid, date)      to authenticated;

insert into supabase_migrations.schema_migrations (version, name, statements)
values ('20261230120000', 'the_app_deletes_what_the_policy_promises', null)
on conflict (version) do nothing;
