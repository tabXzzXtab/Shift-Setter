-- ============================================================================
-- Assertion suite -- runs against the real database.
--
-- No transaction control here: scripts/test-db.mjs wraps the whole file in a
-- transaction and rolls it back, and runs it once per negative control with a
-- guard disabled to prove each assertion actually depends on that guard.
--
-- Every failure raises 'ASSERT_FAIL:<name>: <detail>' so the runner can check
-- WHICH assertion fired, not merely that something did. A negative control
-- that fails at the wrong assertion is not a passing negative control.
-- ============================================================================

create or replace function pg_temp.ok(cond boolean, name text, detail text default '')
returns void language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'ASSERT_FAIL:%: %', name, detail;
  end if;
end $$;

-- Asserts a statement is REJECTED. Re-raises our own failures so a guard that
-- silently allows the write cannot be mistaken for one that rejected it.
create or replace function pg_temp.rejects(stmt text, name text)
returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm like 'ASSERT_FAIL:%' then raise; end if;
    -- Rejected for the wrong reason. A policy that cannot execute its own
    -- helper is a broken policy, and would otherwise read as a guard doing
    -- its job. This is how the missing grant on schema app was found.
    if sqlerrm like 'permission denied for function%'
       or sqlerrm like 'permission denied for schema%' then
      raise exception 'ASSERT_FAIL:%: rejected for the WRONG reason: %', name, sqlerrm;
    end if;
    return;
  end;
  raise exception 'ASSERT_FAIL:%: statement was accepted but must be rejected', name;
end $$;

-- The mirror of rejects(). Asserts a statement is ACCEPTED, and names the
-- assertion when it is not -- otherwise a refusal escapes as a raw error and
-- the runner reports "(not an assertion)", which tells a negative control
-- nothing about WHICH protection it just removed.
create or replace function pg_temp.accepts(stmt text, name text)
returns void language plpgsql as $$
begin
  execute stmt;
exception when others then
  if sqlerrm like 'ASSERT_FAIL:%' then raise; end if;
  raise exception 'ASSERT_FAIL:%: statement was refused but must be accepted: %',
    name, sqlerrm;
end $$;

create or replace function pg_temp.act_as(p_account uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_account)::text, true);
end $$;

-- ============================================================================
-- FIXTURES
-- ============================================================================

create temporary table fx (k text primary key, v uuid);
insert into fx (k, v) values
  ('admin',    '11111111-1111-1111-1111-111111111111'),
  ('admin2',   '11111111-1111-1111-1111-111111111112'),
  ('leaderA',  '22222222-2222-2222-2222-22222222222a'),
  ('leaderB',  '22222222-2222-2222-2222-22222222222b'),
  ('w1',       '33333333-3333-3333-3333-333333333331'),
  ('w2',       '33333333-3333-3333-3333-333333333332'),
  ('w3',       '33333333-3333-3333-3333-333333333333'),
  ('ghost',    '44444444-4444-4444-4444-444444444444');

-- Readable after SET ROLE: a temp table belongs to the session user, and the
-- RLS tests below run as authenticated and anon.
grant select on fx to public;

-- ============================================================================
-- THE SUITE'S TENANT IS BELLA SERVICE AB'S, AND THAT IS NOT LAZINESS.
--
-- M1 put a NOT NULL tenant_id on all 19 RLS tables and then dropped the column
-- defaults, so an INSERT that forgets one fails loudly instead of quietly
-- joining a real tenant. That is right for the application, and it breaks all
-- 147 fixture inserts below -- none of which knew tenants existed. Rather than
-- thread a tenant_id through 147 statements, the columns get a default back
-- FOR THE DURATION OF THIS TRANSACTION. ALTER TABLE is transactional and
-- test-db.mjs rolls the whole file back, so the live defaults are untouched --
-- the same reason this suite can pause the real admin accounts a few
-- statements from here.
--
-- THE FIXTURES JOIN THE CLIENT'S TENANT RATHER THAN GETTING ONE OF THEIR OWN,
-- because a tenant of their own does not survive contact with the tier walk.
-- app.fill_pass() draws its last tier straight "from public.worker" with no
-- project and no tenant filter, so a suite pass is offered to any of the 96
-- real workers in this database. Put the fixtures in their own tenant and that
-- offer is a pass_offer row whose tenant disagrees with its worker's --
-- pass_offer_tenant_matches_worker rejects it, and the suite dies at a fixture
-- rather than at an assertion. That is exactly how this was found.
--
-- So the composite keys have surfaced something that was already true and
-- invisible: THIS SUITE HAS NEVER BEEN ISOLATED FROM LIVE DATA. Its tier
-- assertions have always been able to see real workers. M1 must not change
-- that, so the fixtures sit where they have effectively always sat.
--
-- IT PROVES NOTHING ABOUT ISOLATION, and it is not meant to. M1 makes
-- tenant_id structural; M2 makes it load-bearing, and M2 owes this file a
-- second tenant, a tenant-scoped fill_pass, and a new class of negative
-- control -- tenant B reaching for tenant A's rows and getting nothing.
-- ============================================================================

-- THE SUITE BRINGS ITS OWN HOME TENANCY (2026-10-06). The fixtures used to sit
-- in Bella Service AB's live tenancy, under its real id. That tenancy was
-- removed when the owner re-registered the company, so the suite now creates
-- a tenancy under the same id itself -- rolled back with everything else --
-- and no longer depends on any company existing. Its org number is one no
-- real company holds, so it cannot collide with whoever registers next.
insert into public.tenant (id, name, org_nr, account_type)
values ('2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', 'Suite Hem AB', '000000-0001', 'sold')
on conflict (id) do nothing;
insert into public.tenant_branding (tenant_id, address, contact_name, phone)
values ('2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', 'Svitgatan 1, 111 11 Stockholm', 'Svit Kontakt', '08-000 00 00')
on conflict (tenant_id) do nothing;

do $suite_tenant$
declare t text;
begin
  -- ONLY TWO NOW. M1c dropped the default from the other seventeen and gave
  -- them a trigger that derives tenant_id from the parent row, so a fixture
  -- insert gets its tenant from the project or the account it hangs off
  -- rather than from this scaffolding. account and project have no parent, so
  -- they still need telling.
  foreach t in array array['account', 'project']
  loop
    execute format('alter table public.%I alter column tenant_id set default %L',
                   t, '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164');
  end loop;
end $suite_tenant$;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated',
       k || '@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb
from fx;

insert into public.account (id, role, active)
select v, case
             when k like 'admin%' then 'admin'::public.app_role
             when k like 'leader%' then 'arbetsledare'::public.app_role
             else 'arbetare'::public.app_role
           end,
       k <> 'admin2'
from fx where k <> 'ghost';
-- admin2 starts paused, so the suite's 'admin' is the last active admin
-- WITHIN the suite. Real admin accounts exist in this database now, so they
-- are paused for the duration of this transaction -- which is always rolled
-- back -- or invariant 11 could not be tested at all.
--
-- Order matters: the suite's admin is inserted first, so pausing the real ones
-- is legal. The guard only ever refuses the last active admin.
--
-- THE GUARD IS STOOD DOWN FOR THIS ONE STATEMENT and put straight back. It
-- counts per company now, and the operator's tenancy holds two admins and no
-- fixture of its own -- so pausing its second one is refused and the run dies
-- here, at scaffolding, before a single assertion. The same move the
-- super-admin fixture makes further down, for the same reason: this statement
-- is not what any assertion is about.
--
-- Scoping the pause to this company instead was the other way, and it is
-- worse: it leaves the operator's admins active, and then the assertions
-- below -- written when one company was all there was -- start depending on
-- the new guard rather than testing it. A control that removed the tenancy
-- clause failed at I11.demote_last_admin instead of at its own assertion,
-- which is the harness saying exactly that.
-- PUT BACK THE WAY IT WAS FOUND, not switched on. One negative control
-- disables this very trigger for the whole run; re-enabling it here would
-- hand the guard back mid-suite and the control would pass while proving
-- nothing -- which is what it reported when this fixture did exactly that.
do $last_admin$
declare v_enabled char;
begin
  select t.tgenabled into v_enabled
  from pg_trigger t
  where t.tgname = 'last_admin_guard' and t.tgrelid = 'public.account'::regclass;

  alter table public.account disable trigger last_admin_guard;

  update public.account set active = false
  where role = 'admin'
    and id not in (select v from fx where k like 'admin%');

  if v_enabled = 'O' then
    alter table public.account enable trigger last_admin_guard;
  end if;
end $last_admin$;

insert into public.worker (account_id, name, email)
select v, initcap(k), k || '@suite.test' from fx where k in ('w1','w2','w3','leaderA');
-- leaderA has a worker record: an arbetsledare is also a worker (Section 2).

-- Fixture worker ids, resolved while still the owner. A leader cannot SELECT
-- the worker table at all -- names come from worker_roster, which carries no
-- email -- so looking one up mid-call returns NULL and reads as "no such
-- worker".
create temporary table wid as
select fx.k, w.id from public.worker w join fx on fx.v = w.account_id;
grant select on wid to public;

-- The suite runs against the REAL database, so real workers and whatever they
-- have marked on their calendars are visible to the priority list. A day a
-- real person marked would put them in the ranking and decide these assertions
-- instead of the fixtures -- which is exactly what happened once someone
-- started using the demo. Cleared inside this transaction, which is always
-- rolled back, so the tiers are decided by the fixtures alone.
delete from public.forval f where f.worker_id not in (select id from wid);

insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'Projekt A', 'Sitegatan 1',
   'Kundgatan 2', 'Kund AB', '556788-2369', 'Bygg', current_date - 30),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'Projekt B', 'Sitegatan 3',
   'Kundgatan 4', 'Annan AB', '556788-0000', 'Service', current_date - 30);

insert into public.project_leader (project_id, account_id)
-- Explicit casts: UNION resolves two unknown literals to text, and the column
-- is uuid.
select 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid, v from fx where k = 'leaderA'
union all
select 'bbbbbbbb-0000-0000-0000-00000000000b'::uuid, v from fx where k = 'leaderB';

-- PASS1: project A, yesterday, two slots. Ended, so it is confirmable.
-- PASS2: project B, the same day -- for invariant 2.
-- PASS3: project A, ten days out -- for the delete rules.
-- PASS4: project A, a night shift -- for invariant 9.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select p.a, p.b, p.c, p.d, p.e, p.f, p.g, (select f.v from fx f where f.k = 'leaderA')
from (values
  ('cccccccc-0000-0000-0000-000000000001'::uuid, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
   app.stockholm_today() - 1, '07:00'::time, '16:00'::time, 8.00::numeric, 2::smallint),
  ('cccccccc-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-00000000000b',
   app.stockholm_today() - 1, '07:00', '16:00', 8.00, 1),
  ('cccccccc-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-00000000000a',
   app.stockholm_today() + 10, '07:00', '16:00', 8.00, 1),
  ('cccccccc-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-00000000000a',
   app.stockholm_today() - 3, '22:00', '06:00', 7.50, 1)
) as p(a, b, c, d, e, f, g);

-- ============================================================================
-- INVARIANT 9 -- Stockholm-anchored dates
-- ============================================================================

select pg_temp.ok(
  app.stockholm_today() = (now() at time zone 'Europe/Stockholm')::date,
  'I9.today', 'stockholm_today must not use the server default (UTC)');

-- A night shift ending 06:00 ends the NEXT morning, not eighteen hours earlier.
select pg_temp.ok(
  app.pass_end_at(date '2026-03-10', '22:00', '06:00')
    = app.pass_start_at(date '2026-03-11', '06:00'),
  'I9.nightshift', 'a shift ending at or before its start crosses midnight');

select pg_temp.ok(
  app.pass_end_at(date '2026-03-10', '07:00', '16:00')
    > app.pass_start_at(date '2026-03-10', '07:00'),
  'I9.dayshift', 'an ordinary shift ends the same day');

-- ============================================================================
-- INVARIANT 1 -- hours are typed by a human, nothing derives them
-- ============================================================================

select pg_temp.ok(
  (select count(*) from pg_attribute a
   join pg_class c on c.oid = a.attrelid
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and a.attgenerated <> '' ) = 0,
  'I1.no_generated', 'no column in public may be GENERATED -- hours must not derive from the span');

-- ============================================================================
-- INVARIANT 2 -- no worker holds two assignments on the same date
-- ============================================================================

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'dddddddd-0000-0000-0000-000000000001',
       'cccccccc-0000-0000-0000-000000000001',
       w.id, 'forval', app.stockholm_today() - 1
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

select pg_temp.rejects($$
  insert into public.tilldelning (pass_id, worker_id, source, work_date)
  select 'cccccccc-0000-0000-0000-000000000002', w.id, 'forval', app.stockholm_today() - 1
  from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1'
$$, 'I2.two_projects_same_day');

-- A released assignment frees the day -- this is what lets a Snabb Pass win.
update public.tilldelning set released_at = now(), released_reason = 'removed_by_leader'
where id = 'dddddddd-0000-0000-0000-000000000001';

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000002', w.id, 'snabb', app.stockholm_today() - 1
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id
   join fx on fx.v = w.account_id
   where fx.k = 'w1' and t.released_at is null and t.work_date = app.stockholm_today() - 1) = 1,
  'I2.release_frees_day', 'exactly one live assignment on the day after a release');

-- ---- AND THE HALF THE RULE NOW ALLOWS --------------------------------------
--
-- Invariant 2 is about being in two places at once, and a date was only ever a
-- coarse stand-in for that. Two shifts on one day that do NOT overlap are two
-- things that happened, and the Arbetsdagbok has a row for each.
--
-- The refusals above still hold and are the same assertions they always were:
-- passes 0001 and 0002 both run 07:00-16:00, so they overlap and the second is
-- still rejected. What changed is only what happens when they do not.
-- On a date of its own. Putting it on an existing fixture day would have added
-- an unconfirmed row to a day the suite confirms later, and the failure would
-- have looked like a bug in this rule rather than in the fixture.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000039',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 42,
        '07:00', '12:00', 5.00, 1, (select v from fx where k = 'leaderA')),
       ('cccccccc-0000-0000-0000-000000000040',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 42,
        '17:00', '21:00', 4.00, 1, (select v from fx where k = 'leaderA'));

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000039', w.id, 'manuell', app.stockholm_today() + 42
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

-- The Snabb Pass, hours apart from the morning. This is the case the whole
-- change exists for.
insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000040', w.id, 'snabb', app.stockholm_today() + 42
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id
   join fx on fx.v = w.account_id
   where fx.k = 'w1' and t.released_at is null
     and t.work_date = app.stockholm_today() + 42) = 2,
  'I2.evening_after_a_morning',
  'a shift that does not overlap is a second thing that happened, not a clash');

-- BACK TO BACK IS NOT AN OVERLAP. Half-open intervals: 12:00-17:00 begins
-- exactly where a 07:00-12:00 shift ends, and nobody is in two places.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000041',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 40,
        '07:00', '12:00', 5.00, 1, (select v from fx where k = 'leaderA')),
       ('cccccccc-0000-0000-0000-000000000042',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 40,
        '12:00', '17:00', 5.00, 1, (select v from fx where k = 'leaderA'));

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000041', w.id, 'manuell', app.stockholm_today() + 40
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

-- Through accepts(), not bare. A bare insert that the rule wrongly refuses
-- raises the trigger's own error and kills the run before the count below is
-- ever read -- so a control on the boundary would land on "not an assertion"
-- and say nothing about which guard it had removed.
select pg_temp.accepts($$
  insert into public.tilldelning (pass_id, worker_id, source, work_date)
  select 'cccccccc-0000-0000-0000-000000000042', w.id, 'manuell', app.stockholm_today() + 40
  from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3'
$$, 'I2.back_to_back_is_allowed');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id
   join fx on fx.v = w.account_id
   where fx.k = 'w3' and t.released_at is null
     and t.work_date = app.stockholm_today() + 40) = 2,
  'I2.back_to_back_is_allowed',
  'a shift starting exactly where another ends is not an overlap');

-- ONE MINUTE OF OVERLAP IS AN OVERLAP. 11:59 is inside the morning shift.
select pg_temp.rejects($$
  insert into public.pass (id, project_id, work_date, start_time, end_time,
                           planned_hours, headcount, created_by)
  values ('cccccccc-0000-0000-0000-000000000043',
          'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 41,
          '07:00', '12:00', 5.00, 1, (select v from fx where k = 'leaderA'));
  insert into public.tilldelning (pass_id, worker_id, source, work_date)
  select 'cccccccc-0000-0000-0000-000000000043', w.id, 'manuell', app.stockholm_today() + 41
  from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2';

  insert into public.pass (id, project_id, work_date, start_time, end_time,
                           planned_hours, headcount, created_by)
  values ('cccccccc-0000-0000-0000-000000000044',
          'bbbbbbbb-0000-0000-0000-00000000000b', app.stockholm_today() + 41,
          '11:59', '17:00', 5.00, 1, (select v from fx where k = 'leaderB'));
  insert into public.tilldelning (pass_id, worker_id, source, work_date)
  select 'cccccccc-0000-0000-0000-000000000044', w.id, 'manuell', app.stockholm_today() + 41
  from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2'
$$, 'I2.one_minute_is_an_overlap');

-- ============================================================================
-- HEADCOUNT -- Tier 3, exactly one winner for the last slot
-- ============================================================================

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'dddddddd-0000-0000-0000-000000000002',
       'cccccccc-0000-0000-0000-000000000001', w.id, 'forval', app.stockholm_today() - 1
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2';

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000001', w.id, 'forval', app.stockholm_today() - 1
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

-- PASS1 has headcount 2 and now holds 2. A third must not fit.
select pg_temp.rejects($$
  insert into public.tilldelning (pass_id, worker_id, source, work_date)
  select 'cccccccc-0000-0000-0000-000000000001', w.id, 'manuell', app.stockholm_today() - 1
  from public.worker w join fx on fx.v = w.account_id where fx.k = 'leaderA'
$$, 'HEADCOUNT.overfill');

-- ============================================================================
-- INVARIANT 3 -- clock stamps are append-only evidence
-- ============================================================================

-- Driven through the real paths: the worker clocks themselves in via the RPC,
-- the leader corrects it as an authenticated leader. Doing this as the
-- database owner would leave edited_by null, which the schema rightly refuses.
set local role authenticated;

select pg_temp.act_as((select v from fx where k = 'w2'));
select public.clock_in('dddddddd-0000-0000-0000-000000000002');

-- The stamp is the server's, never the phone's. RLS FILTERS this row rather
-- than raising -- an UPDATE matching no visible row is a silent no-op, not an
-- error -- so the assertion is on state, not on an exception.
update public.tilldelning set clock_in = now() - interval '3 hours'
where id = 'dddddddd-0000-0000-0000-000000000002';

reset role;

select pg_temp.ok(
  (select clock_in > now() - interval '2 minutes'
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000002'),
  'I3.worker_cannot_move_stamp', 'the worker''s attempt to backdate the stamp changed nothing');

-- my_shift deliberately does not expose the originals, so this reads the table.
select pg_temp.ok(
  (select clock_in is not null and clock_in_original = clock_in
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000002'),
  'I3.original_captured', 'the first clock value is captured as the original');

-- The leader may overwrite the working value.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

update public.tilldelning set clock_in = app.pass_start_at(app.stockholm_today() - 1, '07:00')
where id = 'dddddddd-0000-0000-0000-000000000002';

-- A genuinely different value. now() is transaction-start time and is constant
-- for the whole transaction, so assigning now() here would be assigning the
-- value the trigger already stored -- a no-op with nothing to reject.
select pg_temp.rejects($$
  update public.tilldelning set clock_in_original = now() - interval '5 hours'
  where id = 'dddddddd-0000-0000-0000-000000000002'
$$, 'I3.original_immutable');

reset role;

select pg_temp.ok(
  (select clock_in_original is distinct from clock_in
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000002'),
  'I3.original_survives_edit', 'the original survives underneath the leader''s value');

select pg_temp.ok(
  (select count(*) from public.clock_edit ce
   join fx on fx.v = ce.edited_by
   where ce.tilldelning_id = 'dddddddd-0000-0000-0000-000000000002'
     and fx.k = 'leaderA' and ce.field = 'clock_in') = 1,
  'I3.edit_attributed', 'the edit is appended and attributed to whoever made it');

-- ============================================================================
-- INVARIANT 4b + BRISTSURVEY -- who may confirm, and by which route
-- ============================================================================

-- Hours first: confirming may not leave anyone's hours unset.
update public.tilldelning set confirmed_hours = 8.00
where pass_id = 'cccccccc-0000-0000-0000-000000000001' and released_at is null;

set local role authenticated;

-- LeaderB does not run project A.
select pg_temp.act_as((select v from fx where k = 'leaderB'));
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_at, confirmed_by, confirmed_via)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 1,
          'Grävde', now(), (select v from fx where k='leaderB'), 'leader')
$$, 'I4b.wrong_leader');

-- The admin may NOT confirm as a leader. This is the pressure the system runs on.
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_at, confirmed_by, confirmed_via)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 1,
          'Grävde', now(), (select v from fx where k='admin'), 'leader')
$$, 'BRIST.admin_cannot_confirm_as_leader');

-- A leader may not launder a confirmation as a survey either.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_at, confirmed_by, confirmed_via)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 1,
          'Grävde', now(), (select v from fx where k='leaderA'), 'bristsurvey')
$$, 'BRIST.leader_cannot_survey');

-- A confirmed day must say how it was confirmed.
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_at, confirmed_by)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 1,
          'Grävde', now(), (select v from fx where k='leaderA'))
$$, 'BRIST.provenance_required');

-- confirmed_by without confirmed_at is a half-written confirmation. The
-- trigger does not look at this case; only the CHECK constraint does, which is
-- what makes it a negative control for the constraint alone.
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_by)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 2,
          'Halvfärdig', (select v from fx where k='leaderA'))
$$, 'BRIST.confirmed_by_without_confirmation');

-- The "Vad Vi Gjorde" text is mandatory before the confirm.
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, confirmed_at, confirmed_by, confirmed_via)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 1,
          now(), (select v from fx where k='leaderA'), 'leader')
$$, 'I6.gjorde_required');

-- A day is not confirmable before its last shift has ended.
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_at, confirmed_by, confirmed_via)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 10,
          'Framtid', now(), (select v from fx where k='leaderA'), 'leader')
$$, 'CONFIRM.not_over_yet');

-- The assigned leader confirms. This one must succeed.
insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_at, confirmed_by, confirmed_via)
values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 1,
        'Grävde grund och göt platta', now(),
        (select v from fx where k='leaderA'), 'leader');

reset role;

select pg_temp.ok(
  (select confirmed_via = 'leader' and confirmed_by = (select v from fx where k='leaderA')
   from public.project_day
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and work_date = app.stockholm_today() - 1),
  'BRIST.provenance_recorded', 'a leader-confirmed day records who and by which route');

-- ============================================================================
-- INVARIANT 5 -- confirmation is final
-- ============================================================================

select pg_temp.rejects($$
  update public.tilldelning set confirmed_hours = 4.00
  where pass_id = 'cccccccc-0000-0000-0000-000000000001' and released_at is null
$$, 'I5.hours_after_confirm');

select pg_temp.rejects($$
  update public.project_day set vad_vi_gjorde = 'ändrat'
  where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
    and work_date = app.stockholm_today() - 1
$$, 'I5.day_after_confirm');

select pg_temp.rejects($$
  delete from public.project_day
  where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
    and work_date = app.stockholm_today() - 1
$$, 'I5.delete_confirmed_day');

-- ============================================================================
-- INVARIANT 11 -- the last active admin
-- ============================================================================

select pg_temp.rejects($$
  update public.account set role = 'arbetare' where id = (select v from fx where k='admin')
$$, 'I11.demote_last_admin');

select pg_temp.rejects($$
  update public.account set active = false where id = (select v from fx where k='admin')
$$, 'I11.pause_last_admin');

select pg_temp.rejects($$
  delete from public.account where id = (select v from fx where k='admin')
$$, 'I11.delete_last_admin');

-- With a second active admin, the first may go.
update public.account set active = true where id = (select v from fx where k='admin2');
update public.account set role = 'arbetare' where id = (select v from fx where k='admin');
select pg_temp.ok(
  (select role = 'arbetare' from public.account where id = (select v from fx where k='admin')),
  'I11.demote_when_not_last', 'demotion is allowed once another active admin exists');
update public.account set role = 'admin' where id = (select v from fx where k='admin');

-- ---- and "the last admin" means THIS COMPANY'S ----------------------------
-- The guard counted every admin in the database, so a client holding one
-- admin could lose them while the operator's two stood in, and the company
-- was left with nobody who could administer it. Recoverable BY THE OPERATOR
-- is not recoverable: invariant 11 is about getting back in without asking
-- us. Counted inside the tenancy the account is leaving now.
--
-- Its own tenancy with its own single admin, so nothing below can be
-- satisfied by the fixture admin above -- which is active, is an admin, and
-- is in another company, which is exactly what the old count would have
-- found. Written as the single writer: we are still postgres here.
insert into public.tenant (id, name, org_nr, account_type)
values ('77777777-7777-7777-7777-777777777777', 'Suite Klient AB', '556000-0777', 'sold');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        '77777777-7777-7777-7777-77777777777a', 'authenticated', 'authenticated',
        'i11klientadmin@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb),
       ('00000000-0000-0000-0000-000000000000',
        '77777777-7777-7777-7777-77777777777b', 'authenticated', 'authenticated',
        'i11klientadmin2@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);

insert into public.account (id, role, active, tenant_id)
values ('77777777-7777-7777-7777-77777777777a', 'admin', true,
        '77777777-7777-7777-7777-777777777777');

select pg_temp.rejects($$
  update public.account set active = false
  where id = '77777777-7777-7777-7777-77777777777a'
$$, 'I11.last_admin_of_a_company_is_protected');

-- The early exit's half of it. "Still an active admin" was true of an account
-- MOVED to another tenancy, so the count never ran and the company being left
-- kept nobody. Only a super admin can write this UPDATE through the app,
-- which makes it precisely the person the guard has to be able to answer.
select pg_temp.rejects($$
  update public.account set tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'
  where id = '77777777-7777-7777-7777-77777777777a'
$$, 'I11.moving_the_last_admin_out_is_refused');

-- A guard, not a wall: a second admin in the same company makes room for the
-- first to go. Without this the two above would pass against a guard that
-- simply refused everything.
insert into public.account (id, role, active, tenant_id)
values ('77777777-7777-7777-7777-77777777777b', 'admin', true,
        '77777777-7777-7777-7777-777777777777');

select pg_temp.accepts($$
  update public.account set active = false
  where id = '77777777-7777-7777-7777-77777777777a'
$$, 'I11.a_second_admin_here_makes_room');

-- Back on: the company keeps two active admins for the notification
-- assertions further down, which need somebody in another tenancy to NOT be
-- told about a flagged day.
update public.account set active = true
where id = '77777777-7777-7777-7777-77777777777a';

-- A SHUT-DOWN ADMIN IS NOT COVER. The count reads role and active;
-- public.account also carries deleted_at, and the two agree only because
-- public.delete_account() writes `active = false, deleted_at = now()` in one
-- statement. Nothing enforces that pairing, so the guard was one careless
-- UPDATE away from accepting a removed account as the admin a company still
-- has -- which is the exact row invariant 11 must not take as cover.
--
-- Set deliberately out of step, which the guard allows: this row stays an
-- active admin of the same company, so the early exit returns before any
-- count. That is what makes it available as false cover a moment later.
update public.account set deleted_at = now()
where id = '77777777-7777-7777-7777-77777777777b';

select pg_temp.rejects($rej$
  update public.account set active = false
  where id = '77777777-7777-7777-7777-77777777777a'
$rej$, 'I11.a_shut_down_admin_is_not_cover');

update public.account set deleted_at = null
where id = '77777777-7777-7777-7777-77777777777b';

-- ============================================================================
-- INVARIANT 6 -- the document cannot generate with any cell empty
-- ============================================================================

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- The night shift on today-3 is unconfirmed, so a range covering it is blocked.
-- generated_by is supplied explicitly. The guard overwrites it with auth.uid()
-- anyway, but leaving it out would make this fail on a NOT NULL violation when
-- the guard is disabled -- which is not the assertion under test.
select pg_temp.rejects($$
  insert into public.arbetsdagbok (project_id, covered, generated_by)
  values ('aaaaaaaa-0000-0000-0000-00000000000a',
          daterange(app.stockholm_today() - 5, app.stockholm_today(), '[)'),
          (select v from fx where k = 'admin'))
$$, 'I6.unconfirmed_day_blocks');

-- A range containing only the confirmed day generates.
insert into public.arbetsdagbok (project_id, covered, generated_by)
values ('aaaaaaaa-0000-0000-0000-00000000000a',
        daterange(app.stockholm_today() - 1, app.stockholm_today(), '[)'),
        (select v from fx where k = 'admin'));

select pg_temp.ok(
  (select count(*) from public.arbetsdagbok
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 1,
  'I6.generates_when_complete', 'a fully confirmed range generates');

reset role;

-- Overlap is detectable -- a warning, not a block.
select pg_temp.ok(
  (select count(*) from public.arbetsdagbok
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and covered && daterange(app.stockholm_today() - 1, app.stockholm_today(), '[)')) = 1,
  'DOC.overlap_detectable', 'an overlapping range can be found before generating');

-- ============================================================================
-- INVARIANT 10 -- confirmed hours are the only hours shown to a worker
-- INVARIANT 8 -- deleted projects count nowhere
-- ============================================================================

-- w3 holds an unconfirmed assignment on the night shift, with hours already
-- typed by the leader but the day not yet confirmed.
insert into public.tilldelning (pass_id, worker_id, source, work_date, confirmed_hours)
select 'cccccccc-0000-0000-0000-000000000004', w.id, 'forval', app.stockholm_today() - 3, 7.50
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w3'));

select pg_temp.ok(
  (select confirmed_hours is null from public.my_shift
   where work_date = app.stockholm_today() - 3),
  'I10.hours_hidden_until_filed',
  'a worker must not see hours that can still change');

-- This day is inside the range the document generated above covers.
select pg_temp.ok(
  (select confirmed_hours = 8.00 and filed from public.my_shift
   where work_date = app.stockholm_today() - 1),
  'I10.hours_shown_once_filed', 'hours appear once an Arbetsdagbok covers the day');

-- A worker cannot reach the assignment table directly.
select pg_temp.ok(
  (select count(*) from public.tilldelning) = 0,
  'RLS.worker_cannot_read_tilldelning', 'a worker reads my_shift, never the table');

-- Nor a colleague's personal data.
select pg_temp.ok(
  (select count(*) from public.worker) = 1,
  'RLS.worker_sees_only_self', 'a worker must never see a colleague''s personal data');

-- ============================================================================
-- THE HOUR LOG (hour_log): one view, and the database tells its readers apart
-- ============================================================================
select pg_temp.ok(
  (select count(*) > 0 and bool_and(worker_id = app.current_worker_id()) from public.hour_log),
  'LOG.a_worker_reads_only_their_own', 'no colleague''s day is in it');
select pg_temp.ok(
  (select hours is null and not filed and stage is null from public.hour_log
   where work_date = app.stockholm_today() - 3),
  'LOG.a_day_not_filed_has_no_number', 'the day is there, and says nothing about hours');
select pg_temp.ok(
  (select hours = 8.00 and filed from public.hour_log where work_date = app.stockholm_today() - 1),
  'LOG.the_filed_number', 'the filed hours appear once a document covers the day');
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  not exists (select 1 from public.hour_log where worker_id is distinct from app.current_worker_id()),
  'LOG.a_leader_reads_only_their_own', 'an arbetsledare runs days, not the payroll');
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select h.hours is null from public.hour_log h join public.worker w on w.id = h.worker_id
   join fx on fx.v = w.account_id where fx.k = 'w3' and h.work_date = app.stockholm_today() - 3),
  'LOG.an_unconfirmed_day_has_no_number', 'hours somebody typed are no claim until the day is confirmed');
select pg_temp.ok(
  (select h.hours = 8.00 and h.stage is not null from public.hour_log h join public.worker w on w.id = h.worker_id
   join fx on fx.v = w.account_id where fx.k = 'w3' and h.work_date = app.stockholm_today() - 1),
  'LOG.an_admin_sees_the_stage', 'an admin reads the hours and who has stood behind them');
reset role;
select pg_temp.ok(
  not exists (select 1 from unnest(array['insert', 'update', 'delete', 'truncate']) p, unnest(array['authenticated', 'anon']) r
              where has_table_privilege(r, 'public.hour_log', p))
  and not has_table_privilege('anon', 'public.hour_log', 'select')
  and not has_table_privilege('authenticated', 'app.filed_hours', 'select'),
  'LOG.read_only', 'the log is read, never written, and only by somebody signed in');

-- A figure moved after the document was made. The worker keeps reading what the
-- document says; the admin reads what the day says now.
savepoint moved;
set constraints all immediate;
alter table public.tilldelning disable trigger user;
update public.tilldelning t set confirmed_hours = 6
from public.worker w, fx
where w.id = t.worker_id and fx.v = w.account_id and fx.k = 'w3' and t.work_date = app.stockholm_today() - 1;
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w3'));
select pg_temp.ok(
  (select confirmed_hours = 8.00 from public.my_shift where work_date = app.stockholm_today() - 1),
  'I10.the_number_is_the_filed_one', 'an edit after filing does not change what was filed');
select pg_temp.ok(
  (select hours = 8.00 from public.hour_log where work_date = app.stockholm_today() - 1),
  'LOG.the_worker_reads_what_was_filed', 'the log and Mina Pass say the same number');
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select h.hours = 6 from public.hour_log h join public.worker w on w.id = h.worker_id
   join fx on fx.v = w.account_id where fx.k = 'w3' and h.work_date = app.stockholm_today() - 1),
  'LOG.the_admin_reads_the_day', 'the admin reads the figure as it stands');
reset role;
rollback to savepoint moved;

-- Soft-delete project A: its shifts must count nowhere.
update public.project set deleted_at = now()
where id = 'aaaaaaaa-0000-0000-0000-00000000000a';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select pg_temp.ok(
  (select count(*) from public.my_shift) = 0,
  'I8.deleted_project_counts_nowhere', 'a deleted project vanishes from every read');
select pg_temp.ok((select count(*) from public.hour_log) = 0,
  'LOG.a_deleted_project_counts_nowhere', 'invariant 8 holds in the hour log too');
reset role;

update public.project set deleted_at = null
where id = 'aaaaaaaa-0000-0000-0000-00000000000a';

-- ============================================================================
-- THE BRISTSURVEY -- the admin closes a day no leader ever confirmed
--
-- Two branches of the one derivation, on one day, so the assertions can tell
-- them apart: w1 clocked both ends (6.5 h, and the pass was planned at 8, so a
-- wrong source is visible), w2 clocked neither (falls back to the planned 8).
-- w3's night shift already carries hours a leader typed, and the survey must
-- not touch them.
-- ============================================================================

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000005',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 2,
        '07:00', '16:00', 8.00, 2,
        (select v from fx where k = 'leaderA'));

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'dddddddd-0000-0000-0000-000000000005',
       'cccccccc-0000-0000-0000-000000000005', w.id, 'forval', app.stockholm_today() - 2
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000005', w.id, 'forval', app.stockholm_today() - 2
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2';

set local role authenticated;

-- The day's confirmer. Under the ledare model of 2026-11-05 membership no
-- longer puts leaderA on the day; the admin does, through the same route the
-- Dag-panel's Tilldela arbetsledare uses. BRIST.leader_hours_from_the_envelope
-- reads this row's figure at the end of the suite.
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('cccccccc-0000-0000-0000-000000000005',
                                  (select id from wid where k = 'leaderA'));

-- The stamps are set as the leader, not as the owner: to anyone who is not
-- staff the evidence trigger replaces a supplied stamp with now(), which is
-- exactly right and which silently made this fixture a zero-hour span the
-- first time. The story is a leader who corrected the stamps on site and then
-- never got round to confirming the day -- which is how days end up here.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
update public.tilldelning
set clock_in  = app.pass_start_at(app.stockholm_today() - 2, '08:00'),
    clock_out = app.pass_start_at(app.stockholm_today() - 2, '14:30')
where id = 'dddddddd-0000-0000-0000-000000000005';

select pg_temp.ok(
  (select clock_out - clock_in = interval '6 hours 30 minutes'
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000005'),
  'BRIST.fixture_span_is_real',
  'the fixture really does hold a 6.5 hour span, not a stamp the trigger replaced');

-- A leader may not see the survey. It reads every worker's stamps across a
-- whole project and names who owes the confirmations; that is the admin's view.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  select public.bristsurvey_gaps('aaaaaaaa-0000-0000-0000-00000000000a',
                                 app.stockholm_today() - 5, app.stockholm_today() - 1)
$$, 'BRIST.gaps_admin_only');

-- Nor complete one. The admin cannot confirm as a leader; the leader cannot
-- confirm as the admin either.
select pg_temp.rejects($$
  select public.complete_bristsurvey('aaaaaaaa-0000-0000-0000-00000000000a',
                                     app.stockholm_today() - 2, 'Lade tak')
$$, 'BRIST.leader_cannot_complete');

select pg_temp.act_as((select v from fx where k = 'admin'));

-- What is in the way: today-2 and today-3, and not today-1, which is confirmed.
select pg_temp.ok(
  (select jsonb_array_length(g->'days') = 2
      and (g->'days'->0->>'work_date')::date = app.stockholm_today() - 3
      and (g->'days'->1->>'work_date')::date = app.stockholm_today() - 2
   from public.bristsurvey_gaps('aaaaaaaa-0000-0000-0000-00000000000a',
                                app.stockholm_today() - 5, app.stockholm_today() - 1) g),
  'BRIST.gaps_lists_unconfirmed',
  'the survey names exactly the days in the way, and leaves the confirmed one out');

-- Chasing the leader is the right outcome, so the screen has to be able to
-- name them.
select pg_temp.ok(
  (select g->'leaders' ? (select w.name from public.worker w
                          where w.account_id = (select v from fx where k = 'leaderA'))
   from public.bristsurvey_gaps('aaaaaaaa-0000-0000-0000-00000000000a',
                                app.stockholm_today() - 5, app.stockholm_today() - 1) g),
  'BRIST.gaps_names_the_leader', 'the survey names whoever owed the confirmation');

-- The figures come from what was registered, and the survey shows them before
-- anything is written. 6.5 from the clock, 8 from the plan -- on the same day.
select pg_temp.ok(
  (select d->'rows' @> '[{"timmar": 6.50, "tider": "08:00-14:30", "stamplat": true}]'::jsonb
      and d->'rows' @> '[{"timmar": 8.00, "tider": "07:00-16:00", "stamplat": false}]'::jsonb
   from public.bristsurvey_gaps('aaaaaaaa-0000-0000-0000-00000000000a',
                                app.stockholm_today() - 5, app.stockholm_today() - 1) g,
        lateral jsonb_array_elements(g->'days') d
   where (d->>'work_date')::date = app.stockholm_today() - 2),
  'BRIST.gaps_prefills_registered',
  'the clock span where both ends exist, the planned figure where they do not');

-- The account of the day is the whole of what is typed, and it is mandatory.
select pg_temp.rejects($$
  select public.complete_bristsurvey('aaaaaaaa-0000-0000-0000-00000000000a',
                                     app.stockholm_today() - 2, '   ')
$$, 'BRIST.text_required');

select public.complete_bristsurvey('aaaaaaaa-0000-0000-0000-00000000000a',
                                   app.stockholm_today() - 2,
                                   'Reste ställning på gaveln och bar in material.');
select public.complete_bristsurvey('aaaaaaaa-0000-0000-0000-00000000000a',
                                   app.stockholm_today() - 3,
                                   'Nattarbete: rev och forslade bort gammalt tegel.');

reset role;

-- THE EXCEPTION TO INVARIANT 1, and the only one. Nobody typed these.
select pg_temp.ok(
  (select t.confirmed_hours = 6.50
   from public.tilldelning t
   where t.pass_id = 'cccccccc-0000-0000-0000-000000000005'
     and t.worker_id = (select id from wid where k = 'w1')),
  'BRIST.survey_hours_from_clock',
  'a worker who clocked both ends gets the clock span, not the planned figure');

select pg_temp.ok(
  (select t.confirmed_hours = 8.00
   from public.tilldelning t
   where t.pass_id = 'cccccccc-0000-0000-0000-000000000005'
     and t.worker_id = (select id from wid where k = 'w2')),
  'BRIST.survey_hours_from_planned',
  'a worker who clocked neither end gets the planned figure');


-- Hours a human already typed are that human's. The survey fills gaps; it does
-- not restate what was already stated.
select pg_temp.ok(
  (select t.confirmed_hours = 7.50
   from public.tilldelning t
   where t.pass_id = 'cccccccc-0000-0000-0000-000000000004' and t.released_at is null
     and t.source <> 'ledare'),
  'BRIST.survey_leaves_typed_hours_alone',
  'a figure a leader typed survives the survey untouched');

-- Where a surveyed day lands: admin_confirmed, by the bristsurvey route, in
-- the admin's name. Route and stage are separate axes and both are recorded.
select pg_temp.ok(
  (select stage = 'admin_confirmed' and confirmed_via = 'bristsurvey'
      and confirmed_by = (select v from fx where k = 'admin')
   from public.project_day
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and work_date = app.stockholm_today() - 2),
  'BRIST.survey_is_admin_confirmed',
  'a surveyed day is admin_confirmed, by the survey route, in the admin''s name');

-- The other route, for contrast: a leader's own confirmation stops at stage 1.
select pg_temp.ok(
  (select stage = 'leader_confirmed' and confirmed_via = 'leader'
   from public.project_day
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and work_date = app.stockholm_today() - 1),
  'BRIST.leader_route_stops_at_stage_1',
  'a leader-confirmed day is leader_confirmed; the stage is not the route');

-- It leaves the leader's queue and never comes back.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.complete_bristsurvey('aaaaaaaa-0000-0000-0000-00000000000a',
                                     app.stockholm_today() - 2, 'Något annat')
$$, 'BRIST.surveyed_day_is_final');

-- And the survey is not a bypass of the no-empty-cells rule -- it is the
-- manual way of satisfying it. The range that was blocked above now generates.
insert into public.arbetsdagbok (project_id, covered, generated_by)
values ('aaaaaaaa-0000-0000-0000-00000000000a',
        daterange(app.stockholm_today() - 5, app.stockholm_today(), '[)'),
        (select v from fx where k = 'admin'));

reset role;

select pg_temp.ok(
  (select count(*) from public.arbetsdagbok
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and covered = daterange(app.stockholm_today() - 5, app.stockholm_today(), '[)')) = 1,
  'BRIST.survey_unblocks_generation',
  'completing the survey satisfies invariant 6 for the range that was blocked');

-- Nothing is left in the way afterwards.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select jsonb_array_length(g->'days') = 0 and g->'project'->'missing' = '[]'::jsonb
   from public.bristsurvey_gaps('aaaaaaaa-0000-0000-0000-00000000000a',
                                app.stockholm_today() - 5, app.stockholm_today() - 1) g),
  'BRIST.no_gaps_after_survey', 'a surveyed range reports nothing left in the way');
reset role;

-- ============================================================================
-- STAGE 2 -- the admin reviews the claim; he never makes one
--
-- Project B's yesterday, kept deliberately off project A: a rejection reopens a
-- day, and the document assertions above rest on project A's days staying shut.
--
-- Three outcomes and no fourth: approve, edit and approve, reject and send
-- back. Everything here turns on the difference between reviewing a claim and
-- making one -- the admin may accept, correct or refuse the leader's
-- confirmation, and at no point may he author one.
-- ============================================================================

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderB'));

update public.tilldelning set confirmed_hours = 8.00
where pass_id = 'cccccccc-0000-0000-0000-000000000002' and released_at is null;

insert into public.project_day (project_id, work_date, vad_vi_gjorde,
                                confirmed_at, confirmed_by, confirmed_via)
values ('bbbbbbbb-0000-0000-0000-00000000000b', app.stockholm_today() - 1,
        'Bar in material och städade.', now(),
        (select v from fx where k='leaderB'), 'leader');

reset role;

select pg_temp.ok(
  (select stage = 'leader_confirmed' and reviewed_at is null and rejected_at is null
   from public.project_day
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and work_date = app.stockholm_today() - 1),
  'STAGE2.arrives_in_the_queue',
  'a leader''s confirmation lands at stage 1 and waits to be reviewed');

-- Stage 1 is final FOR THE LEADER. They cannot sign off their own claim, and
-- they cannot send it back to themselves either.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderB'));

select pg_temp.rejects($$
  update public.project_day set stage = 'admin_confirmed'
  where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
    and work_date = app.stockholm_today() - 1
$$, 'STAGE2.leader_cannot_approve');

select pg_temp.rejects($$
  select public.reject_day('bbbbbbbb-0000-0000-0000-00000000000b',
                           app.stockholm_today() - 1, 'Fel tider')
$$, 'STAGE2.leader_cannot_reject');

select pg_temp.act_as((select v from fx where k = 'admin'));

-- A rejection with no reason is a day sent back to be re-confirmed exactly as
-- it was. Written straight at the table rather than through reject_day, which
-- refuses a blank note itself: the guard behind it has to refuse one too.
select pg_temp.rejects($$
  update public.project_day set stage = null, rejection_note = '   '
  where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
    and work_date = app.stockholm_today() - 1
$$, 'STAGE2.reject_needs_note');

-- Reject and send back. The only route that reopens a confirmed day.
select public.reject_day('bbbbbbbb-0000-0000-0000-00000000000b',
                         app.stockholm_today() - 1,
                         'Timmarna stämmer inte med stämplingarna.');
reset role;

select pg_temp.ok(
  (select confirmed_at is null and stage is null and confirmed_via is null
      and confirmed_by is null
      and rejected_by = (select v from fx where k='admin')
      and rejection_note = 'Timmarna stämmer inte med stämplingarna.'
      and vad_vi_gjorde = 'Bar in material och städade.'
   from public.project_day
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and work_date = app.stockholm_today() - 1),
  'STAGE2.rejection_reopens_the_day',
  'a rejected day loses its confirmation, keeps its text, and carries the note');

select pg_temp.ok(
  (select count(*) = 1 from public.day_review
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and work_date = app.stockholm_today() - 1
     and action = 'rejected'
     and note = 'Timmarna stämmer inte med stämplingarna.'
     and acted_by = (select v from fx where k='admin')),
  'STAGE2.rejection_is_logged', 'every stage 2 act is appended to the log');

-- The day is back in the leader's hands: the figures move again, and so does
-- the day. What does not move is the record that it came back.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderB'));

update public.tilldelning set confirmed_hours = 6.50
where pass_id = 'cccccccc-0000-0000-0000-000000000002' and released_at is null;

update public.project_day
set vad_vi_gjorde = 'Bar in material, städade och rev ställning.',
    confirmed_at  = now(),
    confirmed_by  = (select v from fx where k='leaderB'),
    confirmed_via = 'leader'
where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
  and work_date = app.stockholm_today() - 1;

reset role;

select pg_temp.ok(
  (select pd.stage = 'leader_confirmed' and pd.rejected_at is not null
      and (select t.confirmed_hours = 6.50 from public.tilldelning t
           where t.pass_id = 'cccccccc-0000-0000-0000-000000000002'
             and t.released_at is null)
   from public.project_day pd
   where pd.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and pd.work_date = app.stockholm_today() - 1),
  'STAGE2.rejection_puts_the_day_back',
  'a rejected day is the leader''s again, and the record still says it came back');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- REVIEWING A CLAIM IS NOT MAKING ONE. The admin may approve the confirmation
-- in front of him; he may not put his own name on it.
select pg_temp.rejects($$
  update public.project_day
  set stage = 'admin_confirmed', confirmed_by = (select v from fx where k='admin')
  where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
    and work_date = app.stockholm_today() - 1
$$, 'STAGE2.claim_stays_the_leaders');

-- Edit and approve: one outcome, therefore one write. The corrections and the
-- approval commit together or not at all.
select public.approve_day(
  'bbbbbbbb-0000-0000-0000-00000000000b', app.stockholm_today() - 1,
  'Bar in material, städade och rev ställning på baksidan.',
  jsonb_build_array(jsonb_build_object(
    -- The WORKER's row. Step 4b puts the project's arbetsledare on this day
    -- too, and a bare pass_id now matches both.
    'tilldelning', (select t.id from public.tilldelning t
                    where t.pass_id = 'cccccccc-0000-0000-0000-000000000002'
                      and t.released_at is null
                      and t.source <> 'ledare'),
    'pass',   'cccccccc-0000-0000-0000-000000000002',
    'hours',  7.25,
    'start',  '07:00',
    'end',    '15:30')));

reset role;

select pg_temp.ok(
  (select stage = 'admin_confirmed'
      and confirmed_via = 'leader'
      and confirmed_by  = (select v from fx where k='leaderB')
      and reviewed_by   = (select v from fx where k='admin')
      and reviewed_at is not null
      and vad_vi_gjorde = 'Bar in material, städade och rev ställning på baksidan.'
   from public.project_day
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and work_date = app.stockholm_today() - 1),
  'STAGE2.edit_and_approve',
  'approval moves the stage and names the reviewer; the claim stays the leader''s');

select pg_temp.ok(
  (select confirmed_hours = 7.25 from public.tilldelning
   where pass_id = 'cccccccc-0000-0000-0000-000000000002' and released_at is null),
  'STAGE2.admin_hours_stand', 'the figures the admin corrected are the ones that stand');

select pg_temp.ok(
  (select start_time = '07:00'::time and end_time = '15:30'::time
   from public.pass where id = 'cccccccc-0000-0000-0000-000000000002'),
  'STAGE2.admin_times_stand', 'PASS TIDER is a cell of the document and moves with the rest');

-- INVARIANT 5, the second wall. Once admin_confirmed, nothing edits it -- not
-- the text, not the hours, not the times, and it cannot be sent back either.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

select pg_temp.rejects($$
  update public.project_day set vad_vi_gjorde = 'efterhandsändring'
  where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
    and work_date = app.stockholm_today() - 1
$$, 'STAGE2.approved_day_is_final');

select pg_temp.rejects($$
  update public.tilldelning set confirmed_hours = 12.00
  where pass_id = 'cccccccc-0000-0000-0000-000000000002' and released_at is null
$$, 'STAGE2.hours_final_after_approval');

select pg_temp.rejects($$
  update public.pass set start_time = '05:00'
  where id = 'cccccccc-0000-0000-0000-000000000002'
$$, 'STAGE2.times_final_after_approval');

select pg_temp.rejects($$
  select public.reject_day('bbbbbbbb-0000-0000-0000-00000000000b',
                           app.stockholm_today() - 1, 'För sent')
$$, 'STAGE2.approved_day_cannot_be_sent_back');

-- BEKRÄFTELSE HISTORIK -- one definition, read by both roles, showing current
-- values rather than whatever a document once printed.
select pg_temp.ok(
  (select stage = 'admin_confirmed' and confirmed_via = 'leader'
      and confirmed_by_name is not null and reviewed_by_name is not null
      and vad_vi_gjorde = 'Bar in material, städade och rev ställning på baksidan.'
   from public.day_history
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and work_date = app.stockholm_today() - 1),
  'STAGE2.historik_shows_current_values',
  'the historik reads live values, not the ones a document printed');

select pg_temp.act_as((select v from fx where k = 'leaderB'));

select pg_temp.ok(
  (select count(*) = 1 from public.day_history
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and work_date = app.stockholm_today() - 1),
  'STAGE2.historik_readable_by_the_leader',
  'the leader can read the log of their own days, not only the admin');

select pg_temp.ok(
  (select count(*) = 2 from public.day_review
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and work_date = app.stockholm_today() - 1),
  'STAGE2.log_holds_both_acts', 'the rejection and the approval are both in the log');

select pg_temp.rejects($$
  insert into public.day_review (project_id, work_date, action, acted_by)
  values ('bbbbbbbb-0000-0000-0000-00000000000b', app.stockholm_today() - 1,
          'approved', (select v from fx where k='leaderB'))
$$, 'STAGE2.log_is_append_only_by_the_guard');

select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  (select count(*) = 0 from public.day_history
   where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'),
  'STAGE2.historik_scoped_to_your_projects',
  'a leader reads the log for the projects they are on and no others');

reset role;

-- ============================================================================
-- ANON -- the login gate is a courtesy; the database is the boundary
-- ============================================================================

set local role anon;
select pg_temp.rejects($$ select count(*) from public.project $$, 'ANON.no_project_read');
select pg_temp.rejects($$ select count(*) from public.worker $$,  'ANON.no_worker_read');
reset role;

-- ============================================================================
-- INVARIANT 7 -- project creation is a gate, not a form
-- ============================================================================

select pg_temp.rejects($$
  insert into public.project (name, site_address, bestallare_address,
                              bestallare_bolag, bestallare_orgnr, services, start_date)
  values ('Utan orgnr', 'A', 'B', 'C', '   ', 'D', current_date)
$$, 'I7.blank_orgnr_rejected');

-- ============================================================================
-- ============================================================================
-- SHIFT DELETION -- Section 2b
-- ============================================================================

set local role authenticated;

-- A leader is not an admin here.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  select public.delete_pass('cccccccc-0000-0000-0000-000000000003')
$$, 'DEL.leader_cannot_delete');

-- An ongoing / past shift is a fact to be confirmed, not erased.
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.delete_pass('cccccccc-0000-0000-0000-000000000001')
$$, 'DEL.started_shift_cannot_be_deleted');

-- AND ONE NOBODY TOUCHED. Pass 0001 has a clocked-in worker on it, so the
-- assertion above is held up by EITHER guard -- the start time or the clock
-- stamp -- and a control cannot say which. This shift started and ended with
-- nobody on it at all, so only the start-time check stands between it and
-- deletion.
reset role;
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000032',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 4,
        '07:00', '16:00', 8.00, 1, (select v from fx where k = 'leaderA'));

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.delete_pass('cccccccc-0000-0000-0000-000000000032')
$$, 'DEL.started_shift_with_nobody_clocked_in');

-- A future shift can go, and the people on it are told and blocked from re-offer.
insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000003', w.id, 'forval', app.stockholm_today() + 10
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

select public.delete_pass('cccccccc-0000-0000-0000-000000000003');
reset role;

select pg_temp.ok(
  (select count(*) from public.notification n
   join fx on fx.v = n.account_id
   where fx.k = 'w1' and n.kind = 'shift_deleted') = 1,
  'DEL.worker_notified', 'a worker is told when a shift they hold is deleted');

select pg_temp.ok(
  (select count(*) from public.pass_block where pass_id = 'cccccccc-0000-0000-0000-000000000003') = 1,
  'DEL.blocked_from_reoffer', 'a deleted shift is never re-offered to the people removed from it');

select pg_temp.rejects($$
  insert into public.tilldelning (pass_id, worker_id, source, work_date)
  select 'cccccccc-0000-0000-0000-000000000003', w.id, 'forval', app.stockholm_today() + 10
  from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1'
$$, 'DEL.no_reoffer_enforced');

-- ---- AND THE DAY SAYS IT WAS CALLED OFF ------------------------------------
--
-- Pass 0003 was project A's only shift on today+10, so deleting it left the
-- day empty. Empty is not the same fact as cancelled, and the view is what
-- keeps them apart -- the pass itself is soft-deleted and invisible.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

select pg_temp.ok(
  (select cancelled_passes = 1
   from public.cancelled_day
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and work_date  = app.stockholm_today() + 10),
  'DEL.day_reads_as_cancelled',
  'a day whose last shift was deleted is a cancelled day, not an empty one');
reset role;

-- TWO SHIFTS, ONE CALLED OFF. Somebody is still working that day, so the day
-- is not cancelled -- and saying it was would be worse than saying nothing.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select p.a, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid, app.stockholm_today() + 11,
       p.b, p.c, 5.00, 1::smallint, (select v from fx where k = 'leaderA')
from (values
  ('cccccccc-0000-0000-0000-000000000030'::uuid, '07:00'::time, '12:00'::time),
  ('cccccccc-0000-0000-0000-000000000031'::uuid, '13:00'::time, '18:00'::time)
) as p(a, b, c);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.delete_pass('cccccccc-0000-0000-0000-000000000030');

select pg_temp.ok(
  not exists (select 1 from public.cancelled_day
              where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
                and work_date  = app.stockholm_today() + 11),
  'DEL.a_live_shift_keeps_the_day',
  'one shift called off with another still running is not a cancelled day');

-- And when the last one goes, it is.
select public.delete_pass('cccccccc-0000-0000-0000-000000000031');

select pg_temp.ok(
  (select cancelled_passes = 2
   from public.cancelled_day
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and work_date  = app.stockholm_today() + 11),
  'DEL.cancelled_counts_them_all',
  'the day turns cancelled once nothing survives, and counts what went');

-- NOT EVERYONE'S BUSINESS. leaderB does not run project A, and a cancellation
-- there is scoped exactly the way its shifts are.
select pg_temp.act_as((select v from fx where k = 'leaderB'));
select pg_temp.ok(
  not exists (select 1 from public.cancelled_day
              where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'),
  'DEL.cancellation_is_scoped_to_the_project',
  'a leader sees cancellations on their own sites, not on everybody''s');
reset role;

-- Snabb Pass is the deliberate way back.
insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000003', w.id, 'snabb', app.stockholm_today() + 10
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

-- ============================================================================
-- FÖRVAL AND THE PRIORITY TIERS -- Step 3 and Step 4
--
-- All on future dates, so nothing here collides with the confirmation rules
-- exercised above.
-- ============================================================================

-- D1 carries two passes: one that already holds w3, and the batch's own.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000001'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       app.stockholm_today() + 20, '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA');

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'eeeeeeee-0000-0000-0000-000000000001', w.id, 'manuell', app.stockholm_today() + 20
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

insert into public.pass_batch (id, project_id, created_by)
select 'ffffffff-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-00000000000a',
       (select v from fx where k = 'leaderA');

-- w1 and w3 are hand-picked. w3 already works that date, so being hand-picked
-- must not save them: "not rankable, not offered, not a fallback".
-- Named rather than bare. This insert is what makes Tier 1 a tier, and it is
-- also the first hand-pick in the suite -- so if the role guard ever refuses
-- an arbetare it dies here, several assertions before the one that says so.
-- Naming it puts the failure where the cause is, and gives the ordinary
-- hand-pick a negative control of its own.
select pg_temp.accepts($hp$
  insert into public.pass_batch_handpick (batch_id, worker_id)
  select 'ffffffff-0000-0000-0000-00000000000b', w.id
  from public.worker w join fx on fx.v = w.account_id where fx.k in ('w1', 'w3')
$hp$, 'HANDPICK.arbetare_can_be_picked');

-- w1, w2, w3 pre-pick the day. leaderA (also a worker) does not.
insert into public.forval (worker_id, work_date, can_work)
select w.id, app.stockholm_today() + 20, true
from public.worker w join fx on fx.v = w.account_id where fx.k in ('w1', 'w2', 'w3');

insert into public.pass (id, project_id, batch_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000002'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       'ffffffff-0000-0000-0000-00000000000b'::uuid,
       app.stockholm_today() + 20, '07:00'::time, '16:00'::time, 8.00, 2::smallint,
       (select v from fx where k = 'leaderA');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select public.fill_passes('ffffffff-0000-0000-0000-00000000000b');
reset role;

select pg_temp.ok(
  (select t.source = 'handplockad' from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000002' and fx.k = 'w1'),
  'TIER.tier1_handpicked_with_forval',
  'hand-picked AND pre-picked takes the first slot, marked handplockad');

select pg_temp.ok(
  (select t.source = 'forval' from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000002' and fx.k = 'w2'),
  'TIER.tier2_other_forvalda',
  'everyone else who pre-picked fills the rest, marked forval');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000002' and fx.k = 'w3') = 0,
  'TIER.exclusion_beats_handpick',
  'already working that date makes a worker invisible, hand-picked or not');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000002' and fx.k = 'leaderA') = 0,
  'TIER.no_forval_no_slot',
  'the forval is the entry ticket; not marking the day means not on the list');

-- ---- Handplocka is for arbetare -------------------------------------------
--
-- Hand-picking fills the slots a pass DEMANDED, and an arbetsledare never
-- occupies one -- Step 4b places them, and that row was never a slot the pass
-- asked for. Worse than untidy: Step 4b SKIPS a leader who already holds an
-- ordinary assignment that date, so hand-picking one onto a worker slot is how
-- a day loses the person answerable for it. A leader picking themselves does
-- it to their own day.
--
-- Asserted as the owner, so RLS is out of the picture and the refusal can only
-- have come from the trigger -- which is what makes the negative control mean
-- something.
insert into public.pass_batch (id, project_id, created_by)
select 'ffffffff-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-00000000000a',
       (select v from fx where k = 'leaderA');

select pg_temp.rejects($$
  insert into public.pass_batch_handpick (batch_id, worker_id)
  select 'ffffffff-0000-0000-0000-0000000000a1', id from wid where k = 'leaderA'
$$, 'HANDPICK.leader_refused');

-- The other half. A guard that refuses everyone protects nothing, and this is
-- the assertion the whole feature exists to keep true.
select pg_temp.accepts($$
  insert into public.pass_batch_handpick (batch_id, worker_id)
  select 'ffffffff-0000-0000-0000-0000000000a1', id from wid where k = 'w2'
$$, 'HANDPICK.arbetare_accepted');

-- The list can only leave a leader out if it is told which one they are. Same
-- roster, so the names and the roles cannot come apart.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  (select r.role = 'arbetsledare' from public.worker_roster r
   join wid on wid.id = r.id where wid.k = 'leaderA')
  and (select r.role = 'arbetare' from public.worker_roster r
       join wid on wid.id = r.id where wid.k = 'w2'),
  'HANDPICK.roster_carries_the_role',
  'worker_roster says who is an arbetsledare, so Handplocka can leave them out');
reset role;

-- ---- ordering: a lateness mark pushes a worker down ------------------------
--
-- Built so that the lateness offset is the ONLY thing deciding the outcome,
-- and decides it deterministically:
--
--   w2 already holds a shift on the Monday of that week, so on shifts-that-week
--   alone w1 (none) ranks FIRST and would take the slot.
--   w1 carries three lateness marks, which push them to position four.
--
-- So with the rule, w2 wins; without it, w1 does. A control that removes the
-- offset therefore flips this assertion rather than leaving it to a coin toss,
-- which is what a two-candidate tie would have been.

-- Monday of a week far from everything else in this suite.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-00000000000a'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       app.week_start(app.stockholm_today() + 160), '07:00'::time, '16:00'::time,
       8.00, 1::smallint, (select v from fx where k = 'leaderA');

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'eeeeeeee-0000-0000-0000-00000000000a', w.id, 'manuell',
       app.week_start(app.stockholm_today() + 160)
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2';

-- late_marks is not the worker's to move, and postgres carries no admin claim,
-- so worker_self_edit_guard refuses it. Set it as the admin would.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
update public.worker set late_marks = 3
where id = (select w.id from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1');
reset role;

-- Thursday of the same week.
insert into public.forval (worker_id, work_date, can_work)
select w.id, app.week_start(app.stockholm_today() + 160) + 3, true
from public.worker w join fx on fx.v = w.account_id where fx.k in ('w1', 'w2');

insert into public.pass_batch (id, project_id, created_by)
select 'ffffffff-0000-0000-0000-00000000000c', 'aaaaaaaa-0000-0000-0000-00000000000a',
       (select v from fx where k = 'leaderA');

insert into public.pass (id, project_id, batch_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000003'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       'ffffffff-0000-0000-0000-00000000000c'::uuid,
       app.week_start(app.stockholm_today() + 160) + 3, '07:00'::time, '16:00'::time,
       8.00, 1::smallint, (select v from fx where k = 'leaderA');

-- WHY THIS WEEK MUST BE EMPTY OF EVERYTHING ELSE.
--
-- The control on the assertion below perturbs late_marks out of the ranking, so
-- the fixture proves something only while lateness is the ONLY thing separating
-- these two. That needs w1 to rank FIRST on shifts alone -- strictly fewer that
-- week than w2 -- so the +3 is what pushes them under.
--
-- It broke exactly that way once: the invariant 2 overlap fixture started using
-- today+40, which is inside the week this one measured, and gave w1 shifts here.
-- w2 then won on shift count before lateness was consulted, so the suite passed
-- with the guard removed and the control proved nothing. Asserted rather than
-- assumed, so the next fixture to wander into this week fails here, by name,
-- instead of quietly hollowing the control out.
select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.pass p on p.id = t.pass_id and p.deleted_at is null
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where fx.k = 'w1' and t.released_at is null
     and t.work_date >= app.week_start(app.stockholm_today() + 160)
     and t.work_date <  app.week_start(app.stockholm_today() + 160) + 7)
  <
  (select count(*) from public.tilldelning t
   join public.pass p on p.id = t.pass_id and p.deleted_at is null
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where fx.k = 'w2' and t.released_at is null
     and t.work_date >= app.week_start(app.stockholm_today() + 160)
     and t.work_date <  app.week_start(app.stockholm_today() + 160) + 7),
  'TIER.lateness_fixture_isolated',
  'w1 must rank first on shifts alone, or the lateness control proves nothing');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select public.fill_passes('ffffffff-0000-0000-0000-00000000000c');
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000003' and fx.k = 'w2') = 1,
  'TIER.lateness_demotes',
  'three lateness marks cost w1 a slot they would otherwise have won on shift count');

-- The mark costs the NEXT automatic placement and is then spent (owner,
-- 2026-12-30). The same week two days later: w1 is alone in having marked it,
-- so they are placed with their three marks, and that pays for them.
savepoint late_is_spent;
insert into public.forval (worker_id, work_date, can_work)
select w.id, app.week_start(app.stockholm_today() + 160) + d, true
from public.worker w join fx on fx.v = w.account_id, (values (4, 'w1'), (5, 'w1'), (5, 'w2')) v(d, k) where fx.k = v.k;
insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
select v.id::uuid, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       app.week_start(app.stockholm_today() + 160) + v.d, '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA')
from (values ('eeee1a7e-0000-0000-0000-000000000004', 4), ('eeee1a7e-0000-0000-0000-000000000005', 5)) v(id, d);
select app.fill_pass('eeee1a7e-0000-0000-0000-000000000004');
select pg_temp.ok(
  (select w.late_marks = 3 and s.marks = 3 from public.worker w join fx on fx.v = w.account_id
     join app.late_spent s on s.worker_id = w.id where fx.k = 'w1'),
  'TIER.a_placement_spends_the_marks', 'the count of what happened stays; what is owed for it is zero');
select app.fill_pass('eeee1a7e-0000-0000-0000-000000000005');
select pg_temp.ok(
  (select count(*) from public.tilldelning t join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeee1a7e-0000-0000-0000-000000000005' and fx.k = 'w1') = 1,
  'TIER.a_late_mark_is_not_for_ever', 'w1 has fewer shifts than w2 that week, and the old marks no longer count');
reset role;
rollback to savepoint late_is_spent;

-- ---- Tier 3: Acceptera Pass ------------------------------------------------
-- Nobody pre-picks D3 except w1, who marks it cant-work.
insert into public.forval (worker_id, work_date, can_work)
select w.id, app.stockholm_today() + 22, false
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

insert into public.pass_batch (id, project_id, created_by)
select 'ffffffff-0000-0000-0000-00000000000d', 'aaaaaaaa-0000-0000-0000-00000000000a',
       (select v from fx where k = 'leaderA');

insert into public.pass (id, project_id, batch_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000004'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       'ffffffff-0000-0000-0000-00000000000d'::uuid,
       app.stockholm_today() + 22, '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select public.fill_passes('ffffffff-0000-0000-0000-00000000000d');
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000004' and t.released_at is null
     and t.source <> 'ledare') = 0,
  'TIER3.nothing_assigned_without_forval',
  'an empty forval list assigns nobody -- it goes to Acceptera Pass instead');

select pg_temp.ok(
  (select count(*) from public.pass_offer o
   join public.worker w on w.id = o.worker_id join fx on fx.v = w.account_id
   where o.pass_id = 'eeeeeeee-0000-0000-0000-000000000004' and fx.k = 'w2') = 1,
  'TIER3.offered_when_forval_exhausted',
  'everyone free that day gets the card');

select pg_temp.ok(
  (select count(*) from public.pass_offer o
   join public.worker w on w.id = o.worker_id join fx on fx.v = w.account_id
   where o.pass_id = 'eeeeeeee-0000-0000-0000-000000000004' and fx.k = 'w1') = 0,
  'TIER3.no_offer_when_cant_work',
  'marking a day cant-work is an answer; it is not asked again');

-- Accepting takes the slot, and it enters as an ordinary assignment.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select public.accept_offer('eeeeeeee-0000-0000-0000-000000000004');
reset role;

select pg_temp.ok(
  (select t.source = 'oppen' from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000004' and fx.k = 'w2'),
  'TIER3.accept_assigns', 'accepting the card assigns the worker, marked oppen');

-- The pass is full, so it leaves everyone else's queue.
select pg_temp.ok(
  (select count(*) from public.pass_offer o
   where o.pass_id = 'eeeeeeee-0000-0000-0000-000000000004' and o.state = 'offered') = 0,
  'TIER3.queue_closes_when_full',
  'once headcount is met the pass vanishes from every other queue');

-- ---- Öppna Pass: ett nej går att ångra -------------------------------------
-- Every card on Öppna Pass carries Boka Pass, and it presses this same
-- accept_offer. That screen lists the openings this worker turned down ON
-- PURPOSE -- a decline answers the question, it does not block the pass -- so
-- their own Neka cannot be the thing that stops them taking it back. A shift
-- the tier walk never offered them is a different matter: booking past the
-- ranking would make förval, lateness and can't-work advisory.

-- Two more days. Nobody pre-picks either, and w1 marks both can't-work, so
-- the walk offers them around and never to w1 -- which is what makes w1 the
-- worker who was never asked.
insert into public.forval (worker_id, work_date, can_work)
select w.id, d.d, false
from public.worker w join fx on fx.v = w.account_id,
     (values (app.stockholm_today() + 23), (app.stockholm_today() + 24)) as d(d)
where fx.k = 'w1';

insert into public.pass_batch (id, project_id, created_by)
select 'ffffffff-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-00000000000a',
       (select v from fx where k = 'leaderA');

insert into public.pass (id, project_id, batch_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select x.id::uuid, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       'ffffffff-0000-0000-0000-0000000000b1'::uuid,
       x.d, '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA')
from (values ('eeeeeeee-0000-0000-0000-000000000005', app.stockholm_today() + 23),
             ('eeeeeeee-0000-0000-0000-000000000006', app.stockholm_today() + 24)) as x(id, d);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select public.fill_passes('ffffffff-0000-0000-0000-0000000000b1');
reset role;

-- Tuesday: w2 says no, and means it at the time.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select public.decline_offer('eeeeeeee-0000-0000-0000-000000000005');
reset role;

select pg_temp.ok(
  (select o.state = 'declined' from public.pass_offer o
   join public.worker w on w.id = o.worker_id join fx on fx.v = w.account_id
   where o.pass_id = 'eeeeeeee-0000-0000-0000-000000000005' and fx.k = 'w2'),
  'OPPNA.neka_is_recorded',
  'Neka answers the card and leaves the row declined, with the slot still open');

-- Wednesday: their plans changed. The pass is on Öppna Pass, and Boka Pass
-- presses accept_offer.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select pg_temp.accepts(
  $boka$select public.accept_offer('eeeeeeee-0000-0000-0000-000000000005')$boka$,
  'OPPNA.a_decline_can_be_taken_back');
reset role;

select pg_temp.ok(
  (select count(*) = 1 from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000005' and fx.k = 'w2'
     and t.released_at is null and t.source = 'oppen'),
  'OPPNA.booking_assigns_like_any_other',
  'a pass booked from the list is an ordinary oppen assignment, not a special one');

select pg_temp.ok(
  (select o.state = 'accepted' from public.pass_offer o
   join public.worker w on w.id = o.worker_id join fx on fx.v = w.account_id
   where o.pass_id = 'eeeeeeee-0000-0000-0000-000000000005' and fx.k = 'w2'),
  'OPPNA.taking_it_back_answers_the_offer',
  'the row that read declined now reads accepted -- one answer per offer, the last one');

-- And the worker nobody asked is still refused. The MESSAGE is checked, not
-- merely the refusal: invariant 2 would refuse a double booking here too, and
-- a control that passed on the wrong guard would prove nothing.
create temporary table boka_call(ok boolean, err text);
grant select, insert on boka_call to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
do $boka$
begin
  perform public.accept_offer('eeeeeeee-0000-0000-0000-000000000006');
  insert into boka_call values (true, null);
exception when others then
  insert into boka_call values (false, sqlerrm);
end $boka$;
reset role;

select pg_temp.ok(
  (select not ok and err like '%not offered to you%' from boka_call),
  'OPPNA.never_offered_is_still_refused',
  'a shift the tier walk never offered is not bookable: '
    || coalesce((select err from boka_call), '(the statement was accepted)'));

-- ============================================================================
-- THE VACANCY CASCADE -- Step 5b
--
-- Removing a worker is not a correction to the demand. The slot reopens, the
-- headcount does not drop, and the slot walks back down the same list --
-- unless the shift is inside five days, when nothing fires automatically.
-- ============================================================================

-- A pass far enough out that the cascade is allowed to run, with one more
-- willing worker than it has slots, so a refill is possible and visible.
insert into public.forval (worker_id, work_date, can_work)
select w.id, app.stockholm_today() + 60, true
from public.worker w join fx on fx.v = w.account_id where fx.k in ('w1', 'w2', 'w3');

insert into public.pass_batch (id, project_id, created_by)
select 'ffffffff-0000-0000-0000-00000000000e', 'aaaaaaaa-0000-0000-0000-00000000000a',
       (select v from fx where k = 'leaderA');

insert into public.pass (id, project_id, batch_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000010'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       'ffffffff-0000-0000-0000-00000000000e'::uuid,
       app.stockholm_today() + 60, '07:00'::time, '16:00'::time, 8.00, 2::smallint,
       (select v from fx where k = 'leaderA');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select public.fill_passes('ffffffff-0000-0000-0000-00000000000e');
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000010' and t.released_at is null
     and t.source <> 'ledare') = 2,
  'CASCADE.filled_to_start', 'the pass starts full, so a removal has something to reopen');

-- Take one of them off.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
create temporary table cascade_far as
select * from public.release_assignment(
  -- A WORKER's row. `limit 1` would otherwise be free to hand back the
  -- arbetsledare's, and this test is about a vacated slot.
  (select t.id from public.tilldelning t
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000010' and t.released_at is null
     and t.source <> 'ledare' limit 1));
grant select on cascade_far to public;
reset role;

select pg_temp.ok((select reopened from cascade_far),
  'CASCADE.reopens_beyond_five_days',
  'more than five days out, the vacated slot walks back down the list');

select pg_temp.ok((select filled from cascade_far) = 1,
  'CASCADE.refilled_from_forval',
  'the third willing worker took the reopened slot');

select pg_temp.ok(
  (select headcount from public.pass where id = 'eeeeeeee-0000-0000-0000-000000000010') = 2,
  'CASCADE.headcount_never_drops',
  'the pass still needs the same number of people');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000010' and t.released_at is null
     and t.source <> 'ledare') = 2,
  'CASCADE.back_to_full', 'the slot was filled, not lost');

select pg_temp.ok(
  (select count(*) from public.pass_block b
   where b.pass_id = 'eeeeeeee-0000-0000-0000-000000000010') = 1,
  'CASCADE.removed_not_reoffered',
  'the person taken off is never offered that pass again');

-- ---- inside five days, nothing fires --------------------------------------
insert into public.forval (worker_id, work_date, can_work)
select w.id, app.stockholm_today() + 2, true
from public.worker w join fx on fx.v = w.account_id where fx.k in ('w2', 'w3');

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000011'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       app.stockholm_today() + 2, '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA');

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'dddddddd-0000-0000-0000-000000000020', 'eeeeeeee-0000-0000-0000-000000000011',
       w.id, 'manuell', app.stockholm_today() + 2
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
create temporary table cascade_near as
select * from public.release_assignment('dddddddd-0000-0000-0000-000000000020');
grant select on cascade_near to public;
reset role;

select pg_temp.ok((select reopened from cascade_near) = false,
  'CASCADE.no_autofill_inside_five_days',
  'nobody is ready for a last-minute change and the system does not pretend otherwise');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000011' and t.released_at is null
     and t.source <> 'ledare') = 0,
  'CASCADE.left_short_inside_five_days',
  'w3 was willing and free, and was still not placed automatically');

select pg_temp.ok(
  (select count(*) from public.pass_offer o
   where o.pass_id = 'eeeeeeee-0000-0000-0000-000000000011') = 0,
  'CASCADE.no_offers_inside_five_days', 'and no Acceptera Pass went out either');

-- ============================================================================
-- BATCH INSTANCES ARE INDEPENDENT
--
-- Two template rows across two days is four passes, not a series. Editing one
-- must not reach the others -- there is no shared object to edit through.
-- ============================================================================
insert into public.pass_batch (id, project_id, created_by)
select 'ffffffff-0000-0000-0000-00000000000f', 'aaaaaaaa-0000-0000-0000-00000000000a',
       (select v from fx where k = 'leaderA');

insert into public.pass (id, project_id, batch_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select g.id::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       'ffffffff-0000-0000-0000-00000000000f'::uuid,
       g.d, g.st::time, g.en::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA')
from (values
  ('eeeeeeee-0000-0000-0000-000000000021', app.stockholm_today() + 70, '07:00', '16:00'),
  ('eeeeeeee-0000-0000-0000-000000000022', app.stockholm_today() + 70, '14:00', '22:00'),
  ('eeeeeeee-0000-0000-0000-000000000023', app.stockholm_today() + 71, '07:00', '16:00'),
  ('eeeeeeee-0000-0000-0000-000000000024', app.stockholm_today() + 71, '14:00', '22:00')
) as g(id, d, st, en);

select pg_temp.ok(
  (select count(*) from public.pass where batch_id = 'ffffffff-0000-0000-0000-00000000000f') = 4,
  'BATCH.two_rows_two_days_is_four_passes',
  'every template row applies to every selected day');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
update public.pass
set start_time = '05:30', planned_hours = 3.25, headcount = 4
where id = 'eeeeeeee-0000-0000-0000-000000000021';
reset role;

select pg_temp.ok(
  (select start_time = '05:30' and planned_hours = 3.25 and headcount = 4
   from public.pass where id = 'eeeeeeee-0000-0000-0000-000000000021'),
  'BATCH.edit_lands_on_the_instance', 'the edited pass changed');

select pg_temp.ok(
  (select count(*) from public.pass
   where batch_id = 'ffffffff-0000-0000-0000-00000000000f'
     and id <> 'eeeeeeee-0000-0000-0000-000000000021'
     and start_time in ('07:00', '14:00') and planned_hours = 8.00 and headcount = 1) = 3,
  'BATCH.siblings_untouched',
  'the other three instances kept their own times, hours and headcount');

-- ============================================================================
-- SNABB PASS -- the escape hatch. Step 7.
--
-- Skips the picking, never the confirming.
-- ============================================================================

-- w3 already works 07:00-16:00 that day on an ordinary pass. Since
-- 20261006100000 a Snabb Pass never removes it: this one starts exactly where
-- that shift ends (back to back is not an overlap), so both stand.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000030'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       app.stockholm_today() - 10, '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA');

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'dddddddd-0000-0000-0000-000000000030', 'eeeeeeee-0000-0000-0000-000000000030',
       w.id, 'manuell', app.stockholm_today() - 10
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

-- Created by the ADMIN. Section 2 and Step 7 once disagreed; Section 2 was
-- right, because creating one is inseparable from adding someone off-roster,
-- and that is an account-creation power the arbetsledare does not have.
create temporary table snabb_call(ok boolean, err text);
-- The DO block below runs as `authenticated`, so it needs INSERT as well as
-- SELECT on this temp table: it belongs to the session user, not to them.
grant select, insert on snabb_call to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
do $snabb$
begin
  perform public.create_snabb_pass(
    'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
    (select id from wid where k = 'w3'),
    app.stockholm_today() - 10, '16:00'::time, '19:00'::time, 2.50);
  insert into snabb_call values (true, null);
exception when others then
  insert into snabb_call values (false, sqlerrm);
end $snabb$;
reset role;

select pg_temp.ok((select ok from snabb_call),
  'SNABB.admin_may_create',
  'the admin creates a Snabb Pass: ' || coalesce((select err from snabb_call), ''));

-- The arbetsledare assigned to this very project is still refused.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  select public.create_snabb_pass(
    'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
    (select id from wid where k = 'w2'),
    app.stockholm_today() + 83, '07:00'::time, '16:00'::time, 8.00)
$$, 'SNABB.leader_cannot_create');
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where fx.k = 'w3' and t.work_date = app.stockholm_today() - 10
     and t.released_at is null) = 2,
  'SNABB.both_shifts_stand',
  'back to back is two shifts, and the Snabb Pass removed nothing');

select pg_temp.ok(
  (select t.released_at is null from public.tilldelning t
   where t.id = 'dddddddd-0000-0000-0000-000000000030'),
  'SNABB.earlier_shift_untouched',
  'the morning shift is still live: a Snabb Pass never releases anybody');

select pg_temp.ok(
  (select bool_and(t.source = 'snabb') from public.tilldelning t
   join public.worker w on w.id = t.worker_id join fx on fx.v = w.account_id
   where fx.k = 'w3' and t.work_date = app.stockholm_today() - 10
     and t.released_at is null
     and t.id <> 'dddddddd-0000-0000-0000-000000000030'),
  'SNABB.marked_snabb', 'how it entered is recorded, even though it prints the same');

-- ---- it bypasses the headcount, and nothing else does ---------------------
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select 'eeeeeeee-0000-0000-0000-000000000031'::uuid,
       'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       app.stockholm_today() + 80, '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA');

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'eeeeeeee-0000-0000-0000-000000000031', w.id, 'manuell', app.stockholm_today() + 80
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

-- One slot, already taken. An ordinary assignment is refused...
select pg_temp.rejects($$
  insert into public.tilldelning (pass_id, worker_id, source, work_date)
  select 'eeeeeeee-0000-0000-0000-000000000031', w.id, 'manuell', app.stockholm_today() + 80
  from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2'
$$, 'SNABB.headcount_still_guards_others');

-- ...and a Snabb Pass is not.
-- Recorded rather than called bare: with the bypass removed the guard raises,
-- and a raw exception aborts the suite instead of failing THIS assertion --
-- which is what a control has to be able to do.
create temporary table snabb_full(ok boolean, err text);
grant select, insert on snabb_full to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
do $full$
begin
  perform public.assign_snabb('eeeeeeee-0000-0000-0000-000000000031',
    (select id from wid where k = 'w2'));
  insert into snabb_full values (true, null);
exception when others then
  insert into snabb_full values (false, sqlerrm);
end $full$;
reset role;

select pg_temp.ok(
  (select ok from snabb_full)
  and (select count(*) from public.tilldelning t
       where t.pass_id = 'eeeeeeee-0000-0000-0000-000000000031'
         and t.released_at is null
         and t.source <> 'ledare') = 2,
  'SNABB.bypasses_headcount',
  'covering a no-show on a full shift is exactly what the escape hatch is for: ' ||
  coalesce((select err from snabb_full), ''));

-- ---- but not on someone else's project, and not by a worker ---------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.rejects($$
  select public.create_snabb_pass(
    'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
    (select id from wid where k = 'w2'),
    app.stockholm_today() + 82, '07:00'::time, '16:00'::time, 8.00)
$$, 'SNABB.worker_cannot_create');
reset role;

-- ---- it skips the picking, never the confirming ---------------------------
-- The day carries the ordinary pass (its worker still on it) and the Snabb Pass.
-- Confirming it must still demand hours for the Snabb row like any other.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde,
                                  confirmed_at, confirmed_by, confirmed_via)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 10,
          'Snabbinsats på taket', now(),
          (select v from fx where k='leaderA'), 'leader')
$$, 'SNABB.confirm_needs_its_hours');
reset role;

-- Scoped to this project's passes. Unscoped, it reaches every assignment on
-- that date across the whole database -- including days another project has
-- already confirmed, which are final and refuse the write.
update public.tilldelning t
set confirmed_hours = 5.50
where t.released_at is null
  and t.pass_id in (
    select p.id from public.pass p
    where p.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
      and p.work_date = app.stockholm_today() - 10
  );

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
insert into public.project_day (project_id, work_date, vad_vi_gjorde,
                                confirmed_at, confirmed_by, confirmed_via)
values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 10,
        'Snabbinsats på taket', now(),
        (select v from fx where k='leaderA'), 'leader');
reset role;

select pg_temp.ok(
  (select confirmed_via = 'leader' from public.project_day
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and work_date = app.stockholm_today() - 10),
  'SNABB.enters_the_confirmation_queue',
  'a Snabb Pass confirms exactly like any other row');

-- INVARIANT 10, the case that separates confirmed from filed. This day is
-- confirmed, its hours are set, and no Arbetsdagbok covers it. The worker must
-- still see nothing: a confirmed figure can be edited at stage two, a filed one
-- cannot, and only the second has stopped moving.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w3'));

select pg_temp.ok(
  -- bool_and: w3 holds two shifts that day (the morning and the Snabb Pass),
  -- and every one of them must keep its hours hidden.
  (select bool_and(day_confirmed and not filed and confirmed_hours is null)
   from public.my_shift where work_date = app.stockholm_today() - 10),
  'I10.confirmed_is_not_enough',
  'confirmed but not filed: the day shows as confirmed and the hours stay hidden');

reset role;

-- ============================================================================
-- PROFIL -- the narrowest read in the database
--
-- Self or admin. NOT an arbetsledare: a leader is staff for everything to do
-- with shifts and nothing to do with a colleague's bank account.
-- ============================================================================

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));

insert into public.profile (account_id, telefon, clearingnummer, kontonummer)
values ((select v from fx where k = 'w1'), '070-1111111', '8327', '9941234');

select pg_temp.ok(
  (select telefon = '070-1111111' from public.profile
   where account_id = (select v from fx where k = 'w1')),
  'PROFILE.self_can_write', 'a worker fills in their own profile');

-- A colleague is a stranger to this row.
select pg_temp.act_as((select v from fx where k = 'w2'));
select pg_temp.ok(
  (select count(*) from public.profile
   where account_id = (select v from fx where k = 'w1')) = 0,
  'PROFILE.worker_cannot_read_colleague',
  'another arbetare must not see a colleague''s bank details');

-- An UPDATE blocked by RLS filters to zero rows rather than raising, so this
-- asserts on state and not on an exception.
update public.profile set telefon = '070-9999999'
where account_id = (select v from fx where k = 'w1');

select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  (select count(*) from public.profile
   where account_id = (select v from fx where k = 'w1')) = 0,
  'PROFILE.leader_cannot_read_colleague',
  'an arbetsledare runs the shifts, not the payroll');

select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select telefon = '070-1111111' from public.profile
   where account_id = (select v from fx where k = 'w1')),
  'PROFILE.admin_reads_all',
  'the admin sees it, and the colleague''s write never landed');

-- The Konton list needs an address for every account, including one with no
-- worker record. It can only come from auth.users.
select pg_temp.ok(
  (select email like '%@%' from public.account_directory
   where id = (select v from fx where k = 'admin')),
  'DIR.email_from_auth',
  'an account with no worker row still has an identity to show');

reset role;

-- ============================================================================
-- PAUSING AN ACCOUNT -- "the current shift is their last"
-- ============================================================================

-- One shift already running, one still to come, and an offer outstanding.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select p.a, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid, p.b, p.c, p.d, p.e, p.f,
       (select v from fx where k = 'leaderA')
from (values
  -- Started at midnight and running until just before the next: by the clock
  -- this one is happening right now, whenever "now" is.
  ('cccccccc-0000-0000-0000-000000000006'::uuid, app.stockholm_today(),
   '00:00'::time, '23:59'::time, 8.00::numeric, 1::smallint),
  ('cccccccc-0000-0000-0000-000000000007', app.stockholm_today() + 25,
   '07:00', '16:00', 8.00, 2),
  ('cccccccc-0000-0000-0000-000000000008', app.stockholm_today() + 26,
   '07:00', '16:00', 8.00, 1)
) as p(a, b, c, d, e, f);

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
values
  ('dddddddd-0000-0000-0000-000000000006',
   'cccccccc-0000-0000-0000-000000000006', (select id from wid where k = 'w2'),
   'manuell', app.stockholm_today()),
  ('dddddddd-0000-0000-0000-000000000007',
   'cccccccc-0000-0000-0000-000000000007', (select id from wid where k = 'w2'),
   'manuell', app.stockholm_today() + 25);

insert into public.pass_offer (pass_id, worker_id)
values ('cccccccc-0000-0000-0000-000000000008', (select id from wid where k = 'w2'));

-- The pause is made by the admin, through the ordinary column. The release it
-- triggers runs as whoever pressed the button, and a release needs someone who
-- leads the project -- which is why this cannot be done as the database owner
-- with no auth.uid() at all.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
update public.account set active = false where id = (select v from fx where k = 'w2');
reset role;

select pg_temp.ok(
  (select released_at is not null and released_reason = 'account_paused'
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000007'),
  'PAUSE.releases_future',
  'a shift that has not started is released, and the record says why');

select pg_temp.ok(
  (select released_at is null
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000006'),
  'PAUSE.keeps_started_shift',
  'a shift they are standing on is theirs; it is hours they actually worked');

select pg_temp.ok(
  (select state = 'withdrawn' from public.pass_offer
   where pass_id = 'cccccccc-0000-0000-0000-000000000008'
     and worker_id = (select id from wid where k = 'w2')),
  'PAUSE.withdraws_offers',
  'an open offer to a paused person is a question they cannot answer');

-- And the walk stops considering them. w2 has marked this day can-work and
-- nobody else has, so an active w2 would take the slot outright; a paused one
-- must not even be offered it down Tier 3.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000009',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 27,
        '07:00', '16:00', 8.00, 1, (select v from fx where k = 'leaderA'));

insert into public.forval (worker_id, work_date, can_work)
values ((select id from wid where k = 'w2'), app.stockholm_today() + 27, true);

select app.fill_pass('cccccccc-0000-0000-0000-000000000009');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.pass_id = 'cccccccc-0000-0000-0000-000000000009'
     and t.worker_id = (select id from wid where k = 'w2')) = 0
  and
  (select count(*) from public.pass_offer o
   where o.pass_id = 'cccccccc-0000-0000-0000-000000000009'
     and o.worker_id = (select id from wid where k = 'w2')) = 0,
  'PAUSE.excluded_from_tier_walk',
  'a paused account is neither assigned nor offered a future shift');

-- Unpausing makes them assignable again. It does not claw back the slot: the
-- release stands, and pass_block keeps them off that particular shift.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
update public.account set active = true where id = (select v from fx where k = 'w2');
reset role;

select pg_temp.ok(
  (select released_at is not null
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000007'),
  'PAUSE.unpause_does_not_restore',
  'unpausing returns the person, not the shift someone else may now hold');

-- ============================================================================
-- AVBOKA PASS on a worker -- Step 5b
--
-- Four passes, because the rule has two axes and both matter: is anyone free,
-- and is the shift inside five days. The popup fires on the first alone; the
-- Acceptera Pass cards need both.
-- ============================================================================

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select p.a, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid, p.b, '07:00'::time, '16:00'::time,
       8.00::numeric, 1::smallint, (select v from fx where k = 'leaderA')
from (values
  ('cccccccc-0000-0000-0000-00000000000a'::uuid, app.stockholm_today() + 30),  -- far, someone free
  ('cccccccc-0000-0000-0000-00000000000b', app.stockholm_today() + 31),        -- far, nobody free
  ('cccccccc-0000-0000-0000-00000000000c', app.stockholm_today() + 3),         -- near, someone free
  ('cccccccc-0000-0000-0000-00000000000d', app.stockholm_today() + 4),         -- near, nobody free
  ('cccccccc-0000-0000-0000-00000000000e', app.stockholm_today() + 30)         -- to keep w3 busy
) as p(a, b);

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
values
  ('dddddddd-0000-0000-0000-00000000000a', 'cccccccc-0000-0000-0000-00000000000a',
   (select id from wid where k = 'w1'), 'forval', app.stockholm_today() + 30),
  ('dddddddd-0000-0000-0000-00000000000b', 'cccccccc-0000-0000-0000-00000000000b',
   (select id from wid where k = 'w1'), 'forval', app.stockholm_today() + 31),
  ('dddddddd-0000-0000-0000-00000000000c', 'cccccccc-0000-0000-0000-00000000000c',
   (select id from wid where k = 'w1'), 'forval', app.stockholm_today() + 3),
  ('dddddddd-0000-0000-0000-00000000000d', 'cccccccc-0000-0000-0000-00000000000d',
   (select id from wid where k = 'w1'), 'forval', app.stockholm_today() + 4),
  -- w3 marked the same day AND is working it. They are the control for the
  -- exclusion: free means free, not merely willing.
  ('dddddddd-0000-0000-0000-00000000000e', 'cccccccc-0000-0000-0000-00000000000e',
   (select id from wid where k = 'w3'), 'forval', app.stockholm_today() + 30);

-- w2 is free on the two "someone free" days and on nothing else.
insert into public.forval (worker_id, work_date, can_work)
values
  ((select id from wid where k = 'w2'), app.stockholm_today() + 30, true),
  ((select id from wid where k = 'w2'), app.stockholm_today() + 3,  true),
  ((select id from wid where k = 'w3'), app.stockholm_today() + 30, true);

-- A worker in ANOTHER company (Suite Klient AB, above), free on the same day.
-- avboka_pass is SECURITY DEFINER, so RLS cannot hide them: only the
-- function's own tenant condition can (QA 2026-11-28, invariant 12).
--
-- Written with NO acting user, like the fixtures at the top: the claims an
-- earlier act_as left behind are cleared first. Otherwise the caller's tenant
-- is in play while another company's rows are written, and the control that
-- tests tenant derivation dies here on a foreign key instead of reaching
-- TENANT.derives_from_parent.
select set_config('request.jwt.claims', '', true);
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        '77777777-7777-7777-7777-77777777777c', 'authenticated', 'authenticated',
        'avboka-utomstaende@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);
insert into public.account (id, role, active, tenant_id)
values ('77777777-7777-7777-7777-77777777777c', 'arbetare', true,
        '77777777-7777-7777-7777-777777777777');
insert into public.worker (id, account_id, name, email, tenant_id)
values ('77777777-7777-7777-7777-77777777777d', '77777777-7777-7777-7777-77777777777c',
        'Utomstående', 'avboka-utomstaende@suite.test', '77777777-7777-7777-7777-777777777777');
insert into public.forval (worker_id, work_date, can_work, tenant_id)
values ('77777777-7777-7777-7777-77777777777d', app.stockholm_today() + 30, true,
        '77777777-7777-7777-7777-777777777777');

set local role authenticated;

-- A leader on another project cannot take someone off this one.
select pg_temp.act_as((select v from fx where k = 'leaderB'));
select pg_temp.rejects($$
  select public.avboka_pass('dddddddd-0000-0000-0000-00000000000a')
$$, 'AVBOKA.other_leader_refused');

select pg_temp.act_as((select v from fx where k = 'leaderA'));

-- ---- far, and someone is free: the popup, and nothing automatic -----------
select pg_temp.ok(
  -- On the id alone: this runs as leaderA, and worker's own policy lets a
  -- leader read exactly one row -- their own. Looking the name up here would
  -- return NULL and fail an assertion about something else entirely.
  (select (g->'replacements') @> jsonb_build_array(
            jsonb_build_object('worker_id', (select id from wid where k = 'w2')))
   from public.avboka_pass('dddddddd-0000-0000-0000-00000000000a') g),
  'AVBOKA.popup_lists_free_forval',
  'whoever marked the day and is not working it is offered as a replacement');

-- The other half of the same sentence. w3 marked this day too and is standing
-- on another shift on it, so they are not available to take this one.
select pg_temp.ok(
  (select not ((g->'replacements') @> jsonb_build_array(
                 jsonb_build_object('worker_id', (select id from wid where k = 'w3'))))
   -- The same pass again: w3's day is +30, and asking about any other day
   -- would be a question w3 could not appear in whatever the filter did.
   -- Releasing an already-released row is a no-op, so this just recomputes.
   from public.avboka_pass('dddddddd-0000-0000-0000-00000000000a') g),
  'AVBOKA.busy_forval_not_offered',
  'someone already working that day is not a replacement, however they marked it');

-- Another company's worker, free and willing on the same day, is not offered.
-- AVBOKA.popup_lists_free_forval above is the other half: this company's own
-- free worker still is, so the filter is not simply refusing everyone.
select pg_temp.ok(
  (select not ((g->'replacements') @> jsonb_build_array(
                 jsonb_build_object('worker_id', '77777777-7777-7777-7777-77777777777d'::uuid)))
   from public.avboka_pass('dddddddd-0000-0000-0000-00000000000a') g),
  'AVBOKA.other_tenants_forval_not_offered',
  'a replacement comes from the pass''s own company, never another one (invariant 12)');

reset role;

select pg_temp.ok(
  -- Slots, not rows. The project still has w3 on this date, so Step 4b's
  -- arbetsledare row is legitimately sitting on this pass.
  (select count(*) from public.tilldelning t
   where t.pass_id = 'cccccccc-0000-0000-0000-00000000000a' and t.released_at is null
     and t.source <> 'ledare') = 0,
  'AVBOKA.no_autofill_when_someone_free',
  'the slot waits for the leader to choose; it does not fill itself');

select pg_temp.ok(
  (select count(*) from public.pass_offer o
   where o.pass_id = 'cccccccc-0000-0000-0000-00000000000a') = 0,
  'AVBOKA.no_cards_when_someone_free',
  'the cards are for having nobody to ask, and there was somebody');

-- Picking a name fills it on the spot.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select public.place_replacement('cccccccc-0000-0000-0000-00000000000a',
                                (select id from wid where k = 'w2'));
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.pass_id = 'cccccccc-0000-0000-0000-00000000000a'
     and t.worker_id = (select id from wid where k = 'w2')
     and t.released_at is null and t.source = 'manuell') = 1,
  'AVBOKA.place_fills_the_slot', 'the chosen replacement takes the place');

select pg_temp.ok(
  (select headcount from public.pass where id = 'cccccccc-0000-0000-0000-00000000000a') = 1,
  'AVBOKA.headcount_never_drops', 'the pass still needs the same number of people');

-- ---- far, and nobody is free: no popup, cards go out ----------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  (select g->'replacements' = '[]'::jsonb and (g->>'beyond_five_days')::boolean
          and (g->>'offered')::int > 0
   from public.avboka_pass('dddddddd-0000-0000-0000-00000000000b') g),
  'AVBOKA.cards_when_nobody_free',
  'with nobody to ask, the slot goes straight out as Acceptera Pass');
reset role;

select pg_temp.ok(
  (select count(*) from public.pass_offer o
   where o.pass_id = 'cccccccc-0000-0000-0000-00000000000b' and o.state = 'offered') > 0,
  'AVBOKA.offers_exist', 'and the offers are really there');

select pg_temp.ok(
  (select count(*) from public.pass_offer o
   where o.pass_id = 'cccccccc-0000-0000-0000-00000000000b'
     and o.worker_id = (select id from wid where k = 'w1')) = 0,
  'AVBOKA.removed_not_offered_back',
  'the person taken off is never offered their own slot back');

-- ---- near, and someone is free: the popup STILL fires ---------------------
-- Choosing a name is manual placement, which Step 5 allows however close the
-- shift is. This is the assertion that separates the two halves of the rule.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  (select jsonb_array_length(g->'replacements') > 0
          and not (g->>'beyond_five_days')::boolean
          and (g->>'offered')::int = 0
   from public.avboka_pass('dddddddd-0000-0000-0000-00000000000c') g),
  'AVBOKA.popup_inside_five_days',
  'inside five days the popup fires and the cards do not');
reset role;

select pg_temp.ok(
  (select count(*) from public.pass_offer o
   where o.pass_id = 'cccccccc-0000-0000-0000-00000000000c') = 0,
  'AVBOKA.no_cards_inside_five_days', 'nothing automatic went out that close in');

-- ---- near, and nobody is free: nothing at all -----------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  (select g->'replacements' = '[]'::jsonb and (g->>'offered')::int = 0
   from public.avboka_pass('dddddddd-0000-0000-0000-00000000000d') g),
  'AVBOKA.nothing_inside_five_days_with_nobody',
  'the day runs short-staffed, which is a fact and not an error');
reset role;

-- ============================================================================
-- STEP 4b -- the arbetsledare as the day's confirmer (ledare model, 2026-11-05)
--
-- 20261105120000_no_auto_ledare_self_confirmer replaced auto-placement. Being a
-- project's arbetsledare no longer puts anyone on its days. An arbetsledare is
-- placed like any worker (Tilldela, förval, handplocka, an open pass), and the
-- moment their worker row lands on a project-day that has no confirmer, a
-- separate source='ledare' row is created for them: the confirmation authority,
-- its span the envelope of the workers on that project-day, outside headcount.
-- The admin can move that row to anyone on the day (transfer_confirmation) or
-- put an arbetsledare on it (admin_assign_leader). The Arbetsdagbok leaves the
-- confirmer row out (the app's query, not the database -- nothing to assert
-- here).
--
-- WHAT WENT WITH THE OLD MODEL, deliberately, and is no longer asserted:
--   envelope_follows_an_edit, busy_leader_not_placed,
--   released_when_last_worker_leaves, comes_back_when_the_day_does.
-- Each described the leader_day / leader_day_pass triggers the migration
-- dropped. sync_leader_day went too (20261130120000); unpausing now restores
-- only the account's own rows (PAUSE below).
--
-- Runs late, and adds leaderA to project B and a second arbetsledare to
-- project A, so the extra scope cannot reach any assertion above it.
-- ============================================================================

-- A second arbetsledare on project A, with a worker record: the rule under
-- test is "one confirmer per project-day", which needs two people who could be.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-22222222222c',
        'authenticated', 'authenticated', 'leaderc.projekta@suite.test', '', now(), now(), now(),
        '{}'::jsonb, '{}'::jsonb);
insert into public.account (id, role, active)
values ('22222222-2222-2222-2222-22222222222c', 'arbetsledare', true);
insert into public.worker (account_id, name, email)
values ('22222222-2222-2222-2222-22222222222c', 'Leaderc', 'leaderc.projekta@suite.test');
insert into wid select 'leaderC', w.id from public.worker w
where w.account_id = '22222222-2222-2222-2222-22222222222c';
insert into public.project_leader (project_id, account_id)
values ('aaaaaaaa-0000-0000-0000-00000000000a', '22222222-2222-2222-2222-22222222222c');

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values
  -- +120: two shifts on project A. The envelope must be 06:00 -> 16:00.
  ('fafafafa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000000a',
   app.stockholm_today() + 120, '07:00', '16:00', 8.00, 1,
   (select v from fx where k = 'leaderA')),
  ('fafafafa-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-00000000000a',
   app.stockholm_today() + 120, '06:00', '14:00', 7.50, 1,
   (select v from fx where k = 'leaderA')),
  -- +121: leaderA works project B as a worker, and is put on project A as its confirmer.
  ('fafafafa-0000-0000-0000-000000000003', 'bbbbbbbb-0000-0000-0000-00000000000b',
   app.stockholm_today() + 121, '08:00', '17:00', 8.00, 1,
   (select v from fx where k = 'leaderB')),
  ('fafafafa-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-00000000000a',
   app.stockholm_today() + 121, '07:00', '16:00', 8.00, 1,
   (select v from fx where k = 'leaderA')),
  -- +122: two arbetsledare work the same project-day.
  ('fafafafa-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-00000000000a',
   app.stockholm_today() + 122, '07:00', '16:00', 8.00, 2,
   (select v from fx where k = 'leaderA'));

-- ---- workers alone put nobody on the day as confirmer ----------------------
-- w2 is an arbetare; leaderA leads project A. Under the old model this insert
-- placed leaderA. Now membership places nobody, and an arbetare never
-- confirms by being placed.
insert into public.tilldelning (id, pass_id, worker_id, source)
values ('fbfbfbfb-0000-0000-0000-000000000002', 'fafafafa-0000-0000-0000-000000000002',
        (select id from wid where k = 'w2'), 'manuell');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() + 120
     and t.source = 'ledare') = 0,
  'STEP4B.workers_alone_place_no_confirmer',
  'an arbetare on the day, and the project''s arbetsledare off it: nobody is the confirmer');

-- ---- an arbetsledare placed on the day becomes its confirmer ---------------
insert into public.tilldelning (id, pass_id, worker_id, source)
values ('fbfbfbfb-0000-0000-0000-000000000001', 'fafafafa-0000-0000-0000-000000000001',
        (select id from wid where k = 'leaderA'), 'manuell');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() + 120
     and t.source = 'ledare' and t.released_at is null
     and t.worker_id = (select id from wid where k = 'leaderA')) = 1,
  'STEP4B.leader_placed',
  'an arbetsledare placed on a project-day with no confirmer becomes its confirmer');

select pg_temp.ok(
  (select t.own_start = '06:00'::time and t.own_end = '16:00'::time
   from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() + 120
     and t.source = 'ledare' and t.released_at is null),
  'STEP4B.envelope_is_the_workers_span',
  'earliest start to latest end across every worker on that project that day');

-- The confirmer row hangs on leaderA's own pass, whose one slot leaderA's
-- worker row holds. Both rows are there and the headcount guard never fired.
select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.pass_id = 'fafafafa-0000-0000-0000-000000000001'
     and t.released_at is null and t.source <> 'ledare') = 1
  and (select count(*) from public.tilldelning t
       where t.pass_id = 'fafafafa-0000-0000-0000-000000000001'
         and t.released_at is null and t.source = 'ledare') = 1,
  'STEP4B.no_headcount_consumed',
  'the confirmer row is not a slot the pass demanded');

-- ---- one confirmer per project-day ------------------------------------------
-- The unique index is per worker, so two arbetsledare on one day would be two
-- confirmers but for the trigger's own check. That check is the rule.
insert into public.tilldelning (pass_id, worker_id, source)
values ('fafafafa-0000-0000-0000-000000000005',
        (select id from wid where k = 'leaderA'), 'manuell');
insert into public.tilldelning (pass_id, worker_id, source)
values ('fafafafa-0000-0000-0000-000000000005',
        (select id from wid where k = 'leaderC'), 'manuell');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() + 122
     and t.source = 'ledare' and t.released_at is null) = 1
  and (select t.worker_id = (select id from wid where k = 'leaderA')
       from public.tilldelning t
       where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
         and t.work_date = app.stockholm_today() + 122
         and t.source = 'ledare' and t.released_at is null),
  'STEP4B.one_confirmer_per_day',
  'a second arbetsledare on a day that has a confirmer works it, and does not confirm it');

-- ---- invariant 2's exception: a confirmer day on each of two projects ------
-- leaderA works project B as a worker (and so confirms it), and the admin puts
-- leaderA on project A the same day as its confirmer. The two envelopes
-- overlap; ledare rows are exempt from the overlap test, and only from it.
insert into public.project_leader (project_id, account_id)
values ('bbbbbbbb-0000-0000-0000-00000000000b', (select v from fx where k = 'leaderA'));
insert into public.tilldelning (pass_id, worker_id, source)
values ('fafafafa-0000-0000-0000-000000000003',
        (select id from wid where k = 'leaderA'), 'manuell');
insert into public.tilldelning (pass_id, worker_id, source)
values ('fafafafa-0000-0000-0000-000000000004',
        (select id from wid where k = 'w1'), 'manuell');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('fafafafa-0000-0000-0000-000000000004',
                                  (select id from wid where k = 'leaderA'));
reset role;

select pg_temp.ok(
  (select count(distinct t.project_id) from public.tilldelning t
   where t.worker_id = (select id from wid where k = 'leaderA')
     and t.work_date = app.stockholm_today() + 121
     and t.source = 'ledare' and t.released_at is null) = 2,
  'STEP4B.two_projects_one_day',
  'an arbetsledare can be the confirmer of two projects on one day');

-- leaderB leads project B and has no worker record at all. Nothing to place,
-- and nothing wrong.
select pg_temp.ok(
  (select count(*) from public.tilldelning t
   join public.worker w on w.id = t.worker_id
   where w.account_id = (select v from fx where k = 'leaderB')
     and t.source = 'ledare') = 0,
  'STEP4B.no_worker_record_is_not_placed',
  'an arbetsledare who never works shifts has no row to place');

-- ---- admin_assign_leader is for arbetsledare only --------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($ar$
  select public.admin_assign_leader('fafafafa-0000-0000-0000-000000000004',
                                    (select id from wid where k = 'w1'))
$ar$, 'STEP4B.assign_leader_refuses_an_arbetare');

-- ---- transfer_confirmation: the admin moves the confirmer ------------------
-- Only the admin, only to someone on the day as a worker.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($ar$
  select public.transfer_confirmation('fafafafa-0000-0000-0000-000000000001',
                                      (select id from wid where k = 'w2'))
$ar$, 'STEP4B.transfer_is_the_admins');

select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($ar$
  select public.transfer_confirmation('fafafafa-0000-0000-0000-000000000001',
                                      (select id from wid where k = 'w3'))
$ar$, 'STEP4B.transfer_target_on_the_day');

select public.transfer_confirmation('fafafafa-0000-0000-0000-000000000001',
                                    (select id from wid where k = 'w2'));
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() + 120
     and t.source = 'ledare' and t.released_at is null) = 1
  and (select t.worker_id = (select id from wid where k = 'w2')
       from public.tilldelning t
       where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
         and t.work_date = app.stockholm_today() + 120
         and t.source = 'ledare' and t.released_at is null)
  and (select t.released_reason = 'removed_by_leader'
       from public.tilldelning t
       where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
         and t.work_date = app.stockholm_today() + 120
         and t.source = 'ledare'
         and t.worker_id = (select id from wid where k = 'leaderA')),
  'STEP4B.transfer_moves_the_confirmer',
  'the previous confirmer is released as a removal and the arbetare now confirms the day');

-- ---- and the worker's route off a shift is not the confirmer's -------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($ar$
  select public.avboka_pass(
    (select t.id from public.tilldelning t
     where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
       and t.work_date = app.stockholm_today() + 120
       and t.source = 'ledare' and t.released_at is null))
$ar$, 'STEP4B.avboka_refuses_a_leader');
reset role;

-- ============================================================================
-- The surveyed day's arbetsledare figure -- checked here, after STEP 4b
--
-- Deliberately last. The value was written when the bristsurvey ran, much
-- earlier, and a confirmed day cannot be edited afterwards, so reading it here
-- reads the same number. Asserting it up there made it the first thing in the
-- suite that needs the leader_day trigger alive, which quietly stole the
-- target of the control that turns that trigger off.
-- ============================================================================
-- STEP 4b, and the reason this needed its own case. leaderA is on this day
-- automatically, and their row hangs on PASS5 -- whose planned figure is 8.00
-- because that is what the leader typed for the WORKERS. The leader's own day
-- is the envelope, 07:00 to 16:00, and the survey has to take it from the row
-- rather than from the pass underneath it. 9.00, not 8.00: the two differ on
-- purpose, so reading the wrong one cannot pass by coincidence.
select pg_temp.ok(
  (select t.confirmed_hours = 9.00
   from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() - 2
     and t.source     = 'ledare'
     and t.released_at is null),
  'BRIST.leader_hours_from_the_envelope',
  'a surveyed day gives the arbetsledare their own span, not the pass''s');

-- ============================================================================
-- PAUSING AND UNPAUSING AN ARBETSLEDARE -- Step 4b's other direction
--
-- Last in the suite, because pausing leaderA lets go of every future day they
-- lead and nothing after this should have to work around that.
-- ============================================================================

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-00000000000f',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 50,
        '07:00', '16:00', 8.00, 1, (select v from fx where k = 'leaderA'));

insert into public.tilldelning (pass_id, worker_id, source, work_date)
values ('cccccccc-0000-0000-0000-00000000000f',
        (select id from wid where k = 'w3'), 'manuell', app.stockholm_today() + 50);

-- The confirmer, put there by the admin (ledare model, 2026-11-05: w3 taking
-- the day no longer places anyone).
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('cccccccc-0000-0000-0000-00000000000f',
                                  (select id from wid where k = 'leaderA'));
reset role;

-- A second day leaderA holds, +51. While leaderA is paused, the admin gives
-- it to leaderC -- so on the way back it is no longer leaderA's to take.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-0000000000f1',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 51,
        '07:00', '16:00', 8.00, 1, (select v from fx where k = 'leaderA'));

insert into public.tilldelning (pass_id, worker_id, source, work_date)
values ('cccccccc-0000-0000-0000-0000000000f1',
        (select id from wid where k = 'w3'), 'manuell', app.stockholm_today() + 51);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('cccccccc-0000-0000-0000-0000000000f1',
                                  (select id from wid where k = 'leaderA'));
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() + 50
     and t.source = 'ledare' and t.released_at is null) = 1,
  'PAUSE.leader_on_the_day_to_begin_with',
  'the arbetsledare is the day''s confirmer before the pause');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
update public.account set active = false where id = (select v from fx where k = 'leaderA');
reset role;

select pg_temp.ok(
  (select released_reason = 'account_paused'
   from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() + 50
     and t.source = 'ledare'),
  'PAUSE.leader_row_says_what_happened',
  'the row records the pause, not a departure the workers never made');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() + 50
     and t.source = 'ledare' and t.released_at is null) = 0,
  'PAUSE.leader_off_the_day',
  'a paused arbetsledare is not on a shift that has not started');

-- +51 is handed to leaderC while leaderA is away.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('cccccccc-0000-0000-0000-0000000000f1',
                                  (select id from wid where k = 'leaderC'));

-- The half that was missing. Nothing used to run in this direction at all.
update public.account set active = true where id = (select v from fx where k = 'leaderA');
reset role;

-- THE BUG FOUND 2026-11-30. Unpausing leaderA ran app.sync_leader_day(), which
-- still put every project_leader member on the day: leaderC -- project A's
-- other arbetsledare, never on +50 -- came back as a second confirmer. Asserted
-- before unpause_puts_the_leader_back so the old behaviour lands here, on the
-- leader who should not be there, rather than on a count.
select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() + 50
     and t.source = 'ledare' and t.released_at is null
     and t.worker_id = (select id from wid where k = 'leaderC')) = 0,
  'PAUSE.unpause_does_not_place_other_leaders',
  'unpausing one arbetsledare puts nobody else on the day, members or not');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() + 50
     and t.source = 'ledare' and t.released_at is null) = 1,
  'PAUSE.unpause_puts_the_leader_back',
  'reactivating an arbetsledare puts them back on the days their people are on');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() + 50
     and t.source = 'ledare' and t.released_at is null
     and t.worker_id = (select id from wid where k = 'leaderA')) = 1,
  'PAUSE.unpause_returns_their_own_day',
  'the confirmer back on +50 is the one who was paused off it');

-- A day somebody else took while the account was paused stays theirs.
select pg_temp.ok(
  (select count(*) = 1
          and bool_and(t.worker_id = (select id from wid where k = 'leaderC'))
   from public.tilldelning t
   where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date  = app.stockholm_today() + 51
     and t.source = 'ledare' and t.released_at is null),
  'PAUSE.unpause_leaves_a_taken_day',
  'a day handed to another arbetsledare during the pause is not taken back');

-- ============================================================================
-- STEP 5c -- Avboka Pass on an arbetsledare, and the three answers
--
-- Three past days, one per route, because the routes do different things to
-- the record and the difference is the whole point.
--
-- leaderB gets a worker record here. Until now they had none, which is what
-- STEP4B.no_worker_record_is_not_placed is about -- so this comes after it,
-- and after everything else, because taking leaders off days is not a thing
-- later assertions should have to work around.
-- ============================================================================

insert into public.worker (account_id, name, email)
select v, 'Leaderb', 'leaderb.worker@suite.test' from fx where k = 'leaderB'
on conflict do nothing;

-- Into the fixture lookup as well. Assertions below run as leaderA, and the
-- worker table's own policy lets a leader read exactly one row -- their own --
-- so reading leaderB's id from public.worker there returns NULL and fails an
-- assertion about something else entirely.
insert into wid (k, id)
select 'leaderB', w.id from public.worker w
where w.account_id = (select v from fx where k = 'leaderB');

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select p.a, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid, p.b, '07:00'::time, '16:00'::time,
       8.00::numeric, 1::smallint, (select v from fx where k = 'leaderA')
from (values
  ('cccccccc-0000-0000-0000-000000000010'::uuid, app.stockholm_today() - 4),  -- route 1
  ('cccccccc-0000-0000-0000-000000000011', app.stockholm_today() - 5),        -- route 2
  ('cccccccc-0000-0000-0000-000000000012', app.stockholm_today() - 6)         -- route 3
) as p(a, b);

-- A worker on each day, and leaderA as each day's confirmer. The admin puts
-- them there (ledare model, 2026-11-05: a worker taking the day places nobody).
insert into public.tilldelning (pass_id, worker_id, source, work_date, confirmed_hours)
values
  ('cccccccc-0000-0000-0000-000000000010', (select id from wid where k = 'w1'),
   'manuell', app.stockholm_today() - 4, 8.00),
  ('cccccccc-0000-0000-0000-000000000011', (select id from wid where k = 'w2'),
   'manuell', app.stockholm_today() - 5, 8.00),
  ('cccccccc-0000-0000-0000-000000000012', (select id from wid where k = 'w3'),
   'manuell', app.stockholm_today() - 6, 8.00);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader(p, (select id from wid where k = 'leaderA'))
from unnest(array['cccccccc-0000-0000-0000-000000000010',
                  'cccccccc-0000-0000-0000-000000000011',
                  'cccccccc-0000-0000-0000-000000000012']::uuid[]) p;
reset role;

-- The leader rows the routes act on. Hours set now, because confirming a day
-- may not leave anyone's unset and these days get confirmed below.
update public.tilldelning t set confirmed_hours = 9.00
where t.source = 'ledare' and t.released_at is null
  and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
  and t.work_date in (app.stockholm_today() - 4, app.stockholm_today() - 5,
                      app.stockholm_today() - 6);

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date in (app.stockholm_today() - 4, app.stockholm_today() - 5,
                         app.stockholm_today() - 6)) = 3,
  'S5C.three_days_with_a_leader_on_them',
  'each day has its arbetsledare before anyone is taken off it');

-- Another company's arbetsledare, free that day. They are nobody's replacement
-- here, and nobody's reason to refuse a worker as ansvarig (invariant 12).
select set_config('request.jwt.claims', '', true);  -- no acting user, as for the outsider above
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '77777777-7777-7777-7777-7777777777cc', 'authenticated', 'authenticated',
        'klientledare@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);
insert into public.account (id, role, active, tenant_id)
values ('77777777-7777-7777-7777-7777777777cc', 'arbetsledare', true, '77777777-7777-7777-7777-777777777777');
insert into public.worker (id, account_id, name, email, tenant_id)
values ('77777777-0000-0000-0000-00000000000c', '77777777-7777-7777-7777-7777777777cc',
        'Klientledare', 'klientledare@suite.test', '77777777-7777-7777-7777-777777777777');

-- ---- what the popup offers -------------------------------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

select pg_temp.ok(
  (select (g->'leaders') @> jsonb_build_array(
            jsonb_build_object('worker_id', (select id from wid where k = 'leaderB')))
   from public.leader_replacement_options(
     (select t.id from public.tilldelning t
      where t.source = 'ledare' and t.released_at is null
        and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
        and t.work_date = app.stockholm_today() - 4)) g),
  'S5C.options_list_free_leaders',
  'an arbetsledare not working that day is offered as a replacement');

select pg_temp.ok(
  (select not ((g->'leaders') @> '[{"worker_id": "77777777-0000-0000-0000-00000000000c"}]'::jsonb)
   from public.leader_replacement_options(
     (select t.id from public.tilldelning t
      where t.source = 'ledare' and t.released_at is null
        and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
        and t.work_date = app.stockholm_today() - 4)) g),
  'TENANT.other_companies_leaders_are_not_offered',
  'the list of who may take the day names nobody from another company');

select pg_temp.ok(
  (select not ((g->'leaders') @> jsonb_build_array(
                 jsonb_build_object('worker_id', (select id from wid where k = 'leaderA'))))
      and (g->'roster') @> jsonb_build_array(
            jsonb_build_object('worker_id', (select id from wid where k = 'w1')))
   from public.leader_replacement_options(
     (select t.id from public.tilldelning t
      where t.source = 'ledare' and t.released_at is null
        and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
        and t.work_date = app.stockholm_today() - 4)) g),
  'S5C.options_exclude_the_one_leaving',
  'the leader being replaced is not their own replacement, and the roster is the shift');

-- ---- ROUTE 1: another arbetsledare takes the day ---------------------------
select public.replace_leader(
  (select t.id from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() - 4),
  (select id from wid where k = 'leaderB'));
reset role;

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() - 4
     and t.worker_id = (select id from wid where k = 'leaderB')) = 1,
  'S5C.replacement_holds_the_day', 'the arbetsledare who was picked is on the day');

select pg_temp.ok(
  (select released_reason = 'removed_by_leader'
   from public.tilldelning t
   where t.source = 'ledare' and t.released_at is not null
     and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() - 4
     and t.worker_id = (select id from wid where k = 'leaderA')),
  'S5C.replaced_leader_stays_off',
  'a person decided this, so the next schedule edit does not put them back');

select pg_temp.ok(
  (select count(*) from public.notification n
   where n.kind = 'leader_replaced'
     and (n.payload->>'work_date')::date = app.stockholm_today() - 4) = 2,
  'S5C.both_notified', 'neither of them chose it, so neither has to find out by looking');

select pg_temp.ok(
  (select coalesce(bool_and(pd.flagged_as is null), true)
   from public.project_day pd
   where pd.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and pd.work_date = app.stockholm_today() - 4),
  'S5C.a_swap_is_not_a_flag',
  'somebody is answerable for the day, so nothing about it is flagged');

-- ---- ROUTE 2: a worker covers as ansvarig ----------------------------------
-- Admin only. A leader may swap like for like; deciding a day runs without an
-- arbetsledare is the owner's admission to make.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  select public.leave_day_unsupervised(
    (select t.id from public.tilldelning t
     where t.source = 'ledare' and t.released_at is null
       and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
       and t.work_date = app.stockholm_today() - 5))
$$, 'S5C.leader_cannot_flag_a_day');

select pg_temp.act_as((select v from fx where k = 'admin'));

-- Gör Arbetare Ansvarig is the fallback for having NOBODY to hand the day to,
-- so reaching it means arranging exactly that: "nobody is free" is built rather
-- than assumed. THIS company's only: it used to book every company's leaders,
-- because the function counted them all. One filler shift each, on this date, on a project nobody
-- leads: they are now working, so none of them can take this day.
reset role;
do $filler$
declare
  v_project uuid := 'aeaeaeae-0000-0000-0000-00000000000e';
  r         record;
  v_pass    uuid;
begin
  insert into public.project (id, name, site_address, bestallare_address,
                              bestallare_bolag, bestallare_orgnr, services, start_date)
  values (v_project, 'Upptagna Arbetsledare', 'Gata 0', 'Kund 0', 'Bolag AB',
          '556000-0000', 'Bygg', app.stockholm_today() - 30)
  on conflict (id) do nothing;

  for r in
    select w.id
    from public.account a
    join public.worker  w on w.account_id = a.id and w.deleted_at is null
    where a.role = 'arbetsledare' and a.active
      and a.tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'
      and not exists (
        select 1 from public.tilldelning t
        where t.worker_id = w.id and t.work_date = app.stockholm_today() - 5
          and t.released_at is null)
  loop
    insert into public.pass (project_id, work_date, start_time, end_time,
                             planned_hours, headcount, created_by)
    values (v_project, app.stockholm_today() - 5, '07:00', '16:00', 8.00, 1,
            (select v from fx where k = 'admin'))
    returning id into v_pass;

    insert into public.tilldelning (pass_id, worker_id, source)
    values (v_pass, r.id, 'manuell');
  end loop;
end $filler$;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

select pg_temp.ok(
  (select (public.leader_replacement_options(
     (select t.id from public.tilldelning t
      where t.source = 'ledare' and t.released_at is null
        and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
        and t.work_date = app.stockholm_today() - 5)) -> 'leaders')
   = '[]'::jsonb),
  'S5C.ansvarig_only_when_nobody_is_free',
  'the popup offers it only with an empty list, and so does the function');

-- Somebody who was not on the shift cannot have been in charge of it.
select pg_temp.rejects($$
  select public.make_worker_ansvarig(
    (select t.id from public.tilldelning t
     where t.source = 'ledare' and t.released_at is null
       and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
       and t.work_date = app.stockholm_today() - 5),
    (select id from wid where k = 'w3'))
$$, 'S5C.ansvarig_must_be_on_the_shift');

select pg_temp.accepts($$
  select public.make_worker_ansvarig(
    (select t.id from public.tilldelning t
     where t.source = 'ledare' and t.released_at is null
       and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
       and t.work_date = app.stockholm_today() - 5),
    (select id from wid where k = 'w2'))
$$, 'TENANT.another_companys_free_leader_is_no_reason');
reset role;

select pg_temp.ok(
  (select pd.flagged_as = 'worker_ansvarig'
      and pd.ansvarig_worker_id = (select id from wid where k = 'w2')
      and pd.confirmed_at is null
   from public.project_day pd
   where pd.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and pd.work_date = app.stockholm_today() - 5),
  'S5C.worker_ansvarig_flags_the_day',
  'the day is flagged, names who covered, and is not confirmed by doing so');

select pg_temp.ok(
  (select count(*) from public.notification n
   where n.kind = 'day_flagged'
     and n.account_id = (select v from fx where k = 'admin')
     and (n.payload->>'work_date')::date = app.stockholm_today() - 5) = 1,
  'S5C.admin_is_told', 'the admin hears about it without going to look');

-- EVERY admin of the company the day belongs to, and NOBODY outside it. The
-- fan-out selected every active admin in the database, so a client's flagged
-- day -- its project, its date, and the admission of how it ran -- landed in
-- the operator's notifications and in every other client's.
select pg_temp.ok(
  (select count(*) from public.notification n
   where n.kind = 'day_flagged'
     and n.account_id = (select v from fx where k = 'admin2')
     and (n.payload->>'work_date')::date = app.stockholm_today() - 5) = 1,
  'FLAG.notifies_this_companys_admins',
  'the company''s other admin is told too, not only the one who did the flagging');

select pg_temp.ok(
  (select count(*) from public.notification n
   where n.kind = 'day_flagged'
     and n.account_id = '77777777-7777-7777-7777-77777777777a') = 0,
  'FLAG.does_not_notify_another_company',
  'an active admin of another company hears nothing about a day that is not theirs');

-- INVARIANT 4b's last line. Not the project's other leaders, not the one who
-- was taken off, not anyone.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  update public.project_day
  set vad_vi_gjorde = 'Vi jobbade', confirmed_at = now(),
      confirmed_by = (select v from fx where k='leaderA'), confirmed_via = 'leader'
  where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
    and work_date = app.stockholm_today() - 5
$$, 'S5C.leader_cannot_confirm_a_flagged_day');

-- Nor may the admin call it something it was not.
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  update public.project_day
  set vad_vi_gjorde = 'Vi jobbade', confirmed_at = now(),
      confirmed_by = (select v from fx where k='admin'), confirmed_via = 'ingen_ledare'
  where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
    and work_date = app.stockholm_today() - 5
$$, 'S5C.wrong_flag_refused');

-- Confirming AND trying to wipe the flag in the same write. The guard freezes
-- how a day ran before it reads how it is being closed, so this succeeds with
-- the flag intact. Take the freeze away and the route check below catches it
-- instead -- the two are halves of one protection, which is why the control
-- for S5C.wrong_flag_refused covers both.
update public.project_day
set vad_vi_gjorde = 'W2 höll ihop dagen.', confirmed_at = now(),
    confirmed_by = (select v from fx where k='admin'), confirmed_via = 'worker_ansvarig',
    flagged_as = null, ansvarig_worker_id = null
where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
  and work_date = app.stockholm_today() - 5;
reset role;

select pg_temp.ok(
  (select pd.stage = 'admin_confirmed' and pd.confirmed_via = 'worker_ansvarig'
      and pd.flagged_as = 'worker_ansvarig'
      and pd.ansvarig_worker_id = (select id from wid where k = 'w2')
   from public.project_day pd
   where pd.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and pd.work_date = app.stockholm_today() - 5),
  'S5C.flag_survives_confirmation',
  'confirming a day is not a way to forget how it ran');

-- ---- ROUTE 3: nobody ------------------------------------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.leave_day_unsupervised(
  (select t.id from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() - 6));
reset role;

select pg_temp.ok(
  (select pd.flagged_as = 'ingen_ledare' and pd.ansvarig_worker_id is null
   from public.project_day pd
   where pd.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and pd.work_date = app.stockholm_today() - 6),
  'S5C.unsupervised_is_its_own_admission',
  'a day nobody was answerable for is not the same record as a covered one');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and t.work_date = app.stockholm_today() - 6) = 0,
  'S5C.nobody_is_on_the_day', 'and there is genuinely nobody on it');

-- ============================================================================
-- SNABB PASS REPLACES WHAT IT COLLIDES WITH, AND NOTHING ELSE
--
-- It used to clear the whole day: every live assignment the worker held on
-- that date, whatever the hours, ledare rows included. Three reported bugs,
-- one statement. An afternoon Snabb Pass cancelled the morning's work, took
-- the arbetsledare off the day they were leading, and -- when any of those
-- rows sat on an admin_confirmed day -- died on invariant 5 with the raw
-- database error in front of the admin.
-- ============================================================================

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000045',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 46,
        '07:00', '12:00', 5.00, 1, (select v from fx where k = 'leaderA'));

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'dddddddd-0000-0000-0000-000000000045',
       'cccccccc-0000-0000-0000-000000000045',
       (select id from wid where k = 'w2'), 'manuell', app.stockholm_today() + 46;

-- The admin puts the project's arbetsledare on this day (ledare model,
-- 2026-11-05: w2 taking it places nobody). Until 2026-11-30 this relied on
-- auto-placement that no longer exists, and SNABB.leader_row_is_not_a_clash
-- below passed with no leader row to collide with -- its control proved
-- nothing. Deliberately NOT asserted here; the leader's presence is checked
-- below, after the Snabb Pass, where it is this section's business.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('cccccccc-0000-0000-0000-000000000045',
                                  (select id from wid where k = 'leaderA'));
reset role;

-- Through accepts(): with the clash check's time comparison removed, this
-- afternoon pass would be refused as a clash -- and the control has to fail
-- HERE, by name, not as a raw error further down.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.accepts($$
  select public.create_snabb_pass(
    'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
    (select id from wid where k = 'w2'),
    app.stockholm_today() + 46, '14:00'::time, '18:00'::time, 4.00)
$$, 'SNABB.keeps_what_it_does_not_touch');
reset role;

select pg_temp.ok(
  (select released_at is null from public.tilldelning
   where id = 'dddddddd-0000-0000-0000-000000000045'),
  'SNABB.morning_still_stands',
  'an afternoon Snabb Pass does not cancel that morning''s work');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.worker_id = (select id from wid where k = 'w2')
     and t.work_date = app.stockholm_today() + 46
     and t.released_at is null and t.source <> 'ledare') = 2,
  'SNABB.two_shifts_one_day',
  'the morning and the Snabb Pass are two things that happened');

-- AND WHAT IT DOES COLLIDE WITH, IT REFUSES (20261006100000). It used to
-- release the morning and stand in its place; now nothing is written and the
-- admin is told, in Swedish, which shift is in the way.
create temporary table snabb_clash(ok boolean, err text);
grant select, insert on snabb_clash to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
do $clash$
begin
  perform public.create_snabb_pass(
    'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
    (select id from wid where k = 'w2'),
    app.stockholm_today() + 46, '10:00'::time, '15:00'::time, 5.00);
  insert into snabb_clash values (true, null);
exception when others then
  insert into snabb_clash values (false, sqlerrm);
end $clash$;
reset role;

select pg_temp.ok(
  (select not ok and err like '%har redan ett pass som krockar%' from snabb_clash),
  'SNABB.refuses_a_clash',
  'a Snabb Pass across the morning is refused, in Swedish: '
    || coalesce((select err from snabb_clash), '(accepted)'));

select pg_temp.ok(
  (select err not like '%hours overlap%' from snabb_clash),
  'SNABB.clash_not_the_guards_english',
  'the admin reads the RPC''s sentence, not invariant 2''s backstop');

select pg_temp.ok(
  (select released_at is null from public.tilldelning
   where id = 'dddddddd-0000-0000-0000-000000000045')
  and (select count(*) from public.tilldelning t
       where t.worker_id = (select id from wid where k = 'w2')
         and t.work_date = app.stockholm_today() + 46
         and t.released_at is null and t.source <> 'ledare') = 2,
  'SNABB.clash_keeps_the_old_shift',
  'the refused pass removed nothing and added nothing');

-- THE LEADER IS STILL THERE -- and the Snabb Pass has to be given to the
-- LEADER for this to mean anything.
--
-- The release only ever touches rows belonging to the person being given the
-- pass. A Snabb Pass on a worker cannot reach an arbetsledare's row whatever
-- the source filter says, so asserting it there was a control that could not
-- fail. Giving leaderA a Snabb Pass across their own envelope is the one case
-- where `t.source <> 'ledare'` is the only thing standing between them and
-- being taken off the day they are leading -- which is Step 5c's decision to
-- make, never a side effect of booking somebody an afternoon.
-- Through accepts(): with the source filter gone from the clash check, the
-- leader's own row would count as a clash and this would be refused.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.accepts($$
  select public.create_snabb_pass(
    'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
    (select id from wid where k = 'leaderA'),
    app.stockholm_today() + 46, '09:00'::time, '11:00'::time, 2.00)
$$, 'SNABB.leader_row_is_not_a_clash');
reset role;

select pg_temp.ok(
  exists (select 1 from public.tilldelning t
          join public.worker w on w.id = t.worker_id
          where t.project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
            and t.work_date = app.stockholm_today() + 46
            and t.source = 'ledare' and t.released_at is null
            and w.account_id = (select v from fx where k = 'leaderA')),
  'SNABB.never_takes_the_leader_off',
  'a Snabb Pass given to an arbetsledare does not take them off the day');

-- A LOCKED DAY IS REFUSED IN THE ADMIN'S LANGUAGE, NOT THE DATABASE'S.
-- Project B on today-1 reached admin_confirmed through stage 2 above, and w1
-- holds 07:00-16:00 on it. What used to come back was invariant 5's own
-- "day X is admin_confirmed and final", shown raw on the Snabb Pass screen.
create temporary table snabb_locked(ok boolean, err text);
grant select, insert on snabb_locked to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
do $locked$
begin
  perform public.create_snabb_pass(
    'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
    (select id from wid where k = 'w1'),
    app.stockholm_today() - 1, '09:00'::time, '13:00'::time, 4.00);
  insert into snabb_locked values (true, null);
exception when others then
  insert into snabb_locked values (false, sqlerrm);
end $locked$;
reset role;

-- A clash on a locked day is now simply a clash, refused like any other --
-- it never gets as far as invariant 5.
select pg_temp.ok(
  (select not ok and err like '%har redan ett pass som krockar%'
   from snabb_locked),
  'SNABB.locked_day_refused_plainly',
  'it names the clash in Swedish: '
    || coalesce((select err from snabb_locked), ''));

select pg_temp.ok(
  (select err not like '%admin_confirmed%' from snabb_locked),
  'SNABB.no_raw_database_error',
  'and not invariant 5''s own wording, which is what the admin used to see');

-- ============================================================================
-- BYTA PLATS MED ARBETSLEDARE -- two leaders trade the same day
--
-- TWO FRESH PROJECTS, and that is not tidiness. leaderA leads both fixture
-- projects -- STEP4B needs that to test invariant 2's exception -- so a day
-- with passes on both puts leaderA on each of them and leaderB alongside on
-- one. A swap between overlapping leaders is refused, correctly, and the
-- fixture would have ended up testing the refusal instead of the swap.
--
-- The two envelopes are made DIFFERENT on purpose: 07:00-16:00 on one and
-- 06:00-14:00 on the other. Moving the person without the hours, or the hours
-- without the person, would each leave one assertion still passing.
-- ============================================================================

insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values
  ('11111111-aaaa-0000-0000-0000000000c1', 'Projekt C', 'Cgatan 1',
   'Kundgatan 2', 'Kund AB', '556788-2369', 'Bygg', app.stockholm_today() - 30),
  ('11111111-aaaa-0000-0000-0000000000d1', 'Projekt D', 'Dgatan 1',
   'Kundgatan 2', 'Kund AB', '556788-2369', 'Bygg', app.stockholm_today() - 30);

insert into public.project_leader (project_id, account_id)
select '11111111-aaaa-0000-0000-0000000000c1'::uuid, v from fx where k = 'leaderA'
union all
select '11111111-aaaa-0000-0000-0000000000d1'::uuid, v from fx where k = 'leaderB';

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values
  ('cccccccc-0000-0000-0000-000000000020',
   '11111111-aaaa-0000-0000-0000000000c1', app.stockholm_today() - 7,
   -- Two slots: the last assertion adds a second worker to run the placement
   -- again, and a one-slot pass would refuse them for the wrong reason.
   '07:00', '16:00', 8.00, 2, (select v from fx where k = 'leaderA')),
  ('cccccccc-0000-0000-0000-000000000021',
   '11111111-aaaa-0000-0000-0000000000d1', app.stockholm_today() - 7,
   '06:00', '14:00', 7.50, 1, (select v from fx where k = 'leaderB'));

-- A worker on each, and each project's own leader as its confirmer. The admin
-- puts the leaders there (ledare model, 2026-11-05: a worker taking the day
-- places nobody); the envelope still comes from the workers.
insert into public.tilldelning (pass_id, worker_id, source, work_date, confirmed_hours)
values
  ('cccccccc-0000-0000-0000-000000000020', (select id from wid where k = 'w1'),
   'manuell', app.stockholm_today() - 7, 8.00),
  ('cccccccc-0000-0000-0000-000000000021', (select id from wid where k = 'w2'),
   'manuell', app.stockholm_today() - 7, 7.50);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('cccccccc-0000-0000-0000-000000000020',
                                  (select id from wid where k = 'leaderA'));
select public.admin_assign_leader('cccccccc-0000-0000-0000-000000000021',
                                  (select id from wid where k = 'leaderB'));
reset role;

select pg_temp.ok(
  (select t.worker_id = (select id from wid where k = 'leaderA')
      and t.own_start = '07:00' and t.own_end = '16:00'
   from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date  = app.stockholm_today() - 7
     and t.project_id = '11111111-aaaa-0000-0000-0000000000c1')
  and
  (select t.worker_id = (select id from wid where k = 'leaderB')
      and t.own_start = '06:00' and t.own_end = '14:00'
   from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date  = app.stockholm_today() - 7
     and t.project_id = '11111111-aaaa-0000-0000-0000000000d1'),
  'SWAP.each_project_has_its_own_leader',
  'each project starts with its own arbetsledare and its own hours');

-- Another company's leader on a day of their own, the same date.
savepoint their_leader;
select set_config('request.jwt.claims', '', true);  -- no acting user, as for the outsider above
insert into public.project (id, tenant_id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('77777777-0000-0000-0000-0000000000aa', '77777777-7777-7777-7777-777777777777',
        'Klientens Bygge', 'Gata 7', 'Kund 7', 'Bolag AB', '556000-0077', 'Bygg', app.stockholm_today() - 30);
insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by, tenant_id)
values ('77777777-0000-0000-0000-0000000000a1', '77777777-0000-0000-0000-0000000000aa',
        app.stockholm_today() - 7, '09:00', '15:00', 6.00, 1, '77777777-7777-7777-7777-77777777777a',
        '77777777-7777-7777-7777-777777777777');
set local role authenticated;
select pg_temp.act_as('77777777-7777-7777-7777-77777777777a');
select public.admin_assign_leader('77777777-0000-0000-0000-0000000000a1', '77777777-0000-0000-0000-00000000000c');
reset role;
select pg_temp.ok(
  exists (select 1 from public.tilldelning where worker_id = '77777777-0000-0000-0000-00000000000c'
            and source = 'ledare' and released_at is null and work_date = app.stockholm_today() - 7),
  'SWAP.fixture_has_another_company', 'without them on the day the assertion below proves nothing');

-- ---- who can be swapped with ----------------------------------------------
set local role authenticated;

-- A leader may not move somebody else's day.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  select public.swap_partners(
    (select t.id from public.tilldelning t
     where t.source = 'ledare' and t.released_at is null
       and t.work_date  = app.stockholm_today() - 7
       and t.project_id = '11111111-aaaa-0000-0000-0000000000c1'))
$$, 'SWAP.leader_cannot_initiate');

select pg_temp.act_as((select v from fx where k = 'admin'));

select pg_temp.ok(
  (select (g->'partners') @> jsonb_build_array(jsonb_build_object(
            'project_id', '11111111-aaaa-0000-0000-0000000000d1'::text,
            'start_time', '06:00', 'end_time', '14:00'))
      and not ((g->'partners') @> jsonb_build_array(jsonb_build_object(
            'project_id', '11111111-aaaa-0000-0000-0000000000c1'::text)))
   from public.swap_partners(
     (select t.id from public.tilldelning t
      where t.source = 'ledare' and t.released_at is null
        and t.work_date  = app.stockholm_today() - 7
        and t.project_id = '11111111-aaaa-0000-0000-0000000000c1')) g),
  'SWAP.partner_is_the_other_project',
  'the partner offered is the other project''s leader, and never your own');

select pg_temp.ok(
  (select not ((g->'partners') @> '[{"worker_id": "77777777-0000-0000-0000-00000000000c"}]'::jsonb)
   from public.swap_partners(
     (select t.id from public.tilldelning t
      where t.source = 'ledare' and t.released_at is null
        and t.work_date  = app.stockholm_today() - 7
        and t.project_id = '11111111-aaaa-0000-0000-0000000000c1')) g),
  'TENANT.other_companies_leaders_are_not_swap_partners',
  'a swap names nobody, and no site, from another company');
reset role;
rollback to savepoint their_leader;
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- ---- the swap --------------------------------------------------------------
select public.swap_leaders(
  (select t.id from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date  = app.stockholm_today() - 7
     and t.project_id = '11111111-aaaa-0000-0000-0000000000c1'),
  (select t.id from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date  = app.stockholm_today() - 7
     and t.project_id = '11111111-aaaa-0000-0000-0000000000d1'));
reset role;

-- THE PERSON MOVED, AND SO DID THE HOURS. leaderA was on 07:00-16:00 and is
-- now on 06:00-14:00, because the envelope belongs to the project and the
-- people on it, never to the leader.
select pg_temp.ok(
  (select t.worker_id = (select id from wid where k = 'leaderB')
      and t.own_start = '07:00' and t.own_end = '16:00'
   from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date  = app.stockholm_today() - 7
     and t.project_id = '11111111-aaaa-0000-0000-0000000000c1')
  and
  (select t.worker_id = (select id from wid where k = 'leaderA')
      and t.own_start = '06:00' and t.own_end = '14:00'
   from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date  = app.stockholm_today() - 7
     and t.project_id = '11111111-aaaa-0000-0000-0000000000d1'),
  'SWAP.traded_places_and_hours',
  'each holds the other''s project, on that project''s span');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date = app.stockholm_today() - 7
     and t.project_id in ('11111111-aaaa-0000-0000-0000000000c1',
                          '11111111-aaaa-0000-0000-0000000000d1')) = 2,
  'SWAP.both_projects_still_led',
  'nobody lost a leader; they changed places');

-- NEITHER DAY IS FLAGGED. That is the whole difference between a planned swap
-- and somebody dropping out: every project still has someone answerable.
select pg_temp.ok(
  (select coalesce(bool_and(pd.flagged_as is null), true)
   from public.project_day pd
   where pd.work_date = app.stockholm_today() - 7
     and pd.project_id in ('11111111-aaaa-0000-0000-0000000000c1',
                           '11111111-aaaa-0000-0000-0000000000d1')),
  'SWAP.neither_day_is_flagged',
  'a swap leaves nobody unaccounted for, so nothing about it is flagged');

select pg_temp.ok(
  (select count(*) from public.notification n
   where n.kind = 'leader_replaced'
     and (n.payload->>'swapped')::boolean
     and (n.payload->>'work_date')::date = app.stockholm_today() - 7) = 2,
  'SWAP.both_notified', 'neither of them asked for it, so both are told');

-- A LATER ROSTER EDIT MUST NOT UNDO IT. Since 2026-11-05 the only thing that
-- puts an arbetsledare on a day as its confirmer is their own worker row
-- landing there (place_self_as_confirmer). So the edit that could undo the
-- swap is the swapped-out leader -- leaderA, still project C's member -- being
-- booked onto C's shift as a worker. They work it; they do not confirm it.
insert into public.tilldelning (pass_id, worker_id, source, work_date, confirmed_hours)
values ('cccccccc-0000-0000-0000-000000000020', (select id from wid where k = 'leaderA'),
        'manuell', app.stockholm_today() - 7, 8.00);

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.source = 'ledare' and t.released_at is null
     and t.work_date  = app.stockholm_today() - 7
     and t.project_id = '11111111-aaaa-0000-0000-0000000000c1') = 1,
  'SWAP.survives_a_roster_edit',
  'the swap holds; the original leader is not put back on top of it');

-- ---- AND THE DAY IS NOW THE CONFIRMATION SCOPE -----------------------------
--
-- Project C is the interesting one. leaderA is its project_leader and is no
-- longer on it; leaderB stands on it and is not a member of it. Membership and
-- presence have come apart, which is the only state in the system where the
-- two rules give different answers -- so it is the only place either can be
-- tested.
--
-- ORDER MATTERS HERE. Both assertions rest partly on app.confirms_project(),
-- so a control that reverts it to a membership check breaks both; the refusal
-- is asserted first so that control fails at the refusal and the permission
-- keeps a control of its own.

-- The ledare row needs hours like any other, or confirming refuses for a
-- reason that has nothing to do with who is asking.
update public.tilldelning set confirmed_hours = 9.00
where project_id = '11111111-aaaa-0000-0000-0000000000c1'
  and work_date = app.stockholm_today() - 7
  and source = 'ledare' and released_at is null;

set local role authenticated;

-- THE LEADER WHO SWAPPED OUT. Still project_leader of C, was not on it, and
-- may no longer say what happened there. This is the rubber-stamp the two
-- stages exist to prevent, one level below the admin.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde,
                                  confirmed_at, confirmed_by, confirmed_via)
  values ('11111111-aaaa-0000-0000-0000000000c1', app.stockholm_today() - 7,
          'Var inte dar', now(), (select v from fx where k='leaderA'), 'leader')
$$, 'SWAP.swapped_out_cannot_confirm');

-- THE LEADER WHO SWAPPED IN. Not a member of C at all, and the only person who
-- can honestly account for the day.
select pg_temp.act_as((select v from fx where k = 'leaderB'));
select pg_temp.accepts($$
  insert into public.project_day (project_id, work_date, vad_vi_gjorde,
                                  confirmed_at, confirmed_by, confirmed_via)
  values ('11111111-aaaa-0000-0000-0000000000c1', app.stockholm_today() - 7,
          'Gravde och gjot', now(), (select v from fx where k='leaderB'), 'leader')
$$, 'SWAP.swapped_in_can_confirm');
reset role;

select pg_temp.ok(
  (select pd.stage = 'leader_confirmed'
      and pd.confirmed_by = (select v from fx where k = 'leaderB')
   from public.project_day pd
   where pd.project_id = '11111111-aaaa-0000-0000-0000000000c1'
     and pd.work_date  = app.stockholm_today() - 7),
  'SWAP.swapped_in_can_confirm',
  'the arbetsledare who stood on the day confirms it, member of it or not');

-- ============================================================================
-- THE REPLACEMENT COMES BACK, AND ANSVARIG IS A LAST RESORT
--
-- Two holes found by reading Step 5c against the spec.
--
-- F1: app.sync_leader_day() drew only from project_leader, so it could never
-- bring back a leader who was not a member -- which a route 1 replacement and
-- a Step 5d swap-in both are, by construction. Empty the day and refill it and
-- the replacement was gone, with no arbetsledare row and no flag: the
-- unattended day Step 5c exists to make deliberate, reached by accident.
-- (2026-11-30: sync_leader_day is gone, and since 2026-11-05 an emptied day
-- keeps its confirmer, so this now holds by construction. Still asserted.)
--
-- F3: Gör Arbetare Ansvarig is the fallback for having nobody to hand the day
-- to. The popup knew that; the function did not.
-- ============================================================================

-- A third arbetsledare who leads NOTHING. That is the whole point of them:
-- a replacement comes from wherever one is free, and is therefore never a
-- member of the project they are covering.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        'fcfcfcfc-0000-0000-0000-00000000000c', 'authenticated', 'authenticated',
        'leaderC@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);

insert into public.account (id, role, active)
values ('fcfcfcfc-0000-0000-0000-00000000000c', 'arbetsledare', true);

insert into public.worker (id, account_id, name, email)
values ('fcfcfcfc-0000-0000-0000-00000000000f', 'fcfcfcfc-0000-0000-0000-00000000000c',
        'Leaderc', 'leaderC@suite.test');

insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('fdfdfdfd-0000-0000-0000-00000000000d', 'Utbytesprojektet',
        'Gata 9', 'Kund 9', 'Bolag AB', '556000-0009', 'Bygg',
        app.stockholm_today());

insert into public.project_leader (project_id, account_id)
values ('fdfdfdfd-0000-0000-0000-00000000000d', (select v from fx where k = 'leaderA'));

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('fdfdfdfd-0000-0000-0000-000000000001', 'fdfdfdfd-0000-0000-0000-00000000000d',
        app.stockholm_today() + 130, '07:00', '16:00', 8.00, 2,
        (select v from fx where k = 'leaderA'));

insert into public.tilldelning (id, pass_id, worker_id, source)
values ('fdfdfdfd-0000-0000-0000-000000000011', 'fdfdfdfd-0000-0000-0000-000000000001',
        (select id from wid where k = 'w1'), 'manuell');

-- leaderA is the day's confirmer, put there by the admin (ledare model,
-- 2026-11-05: w1 taking the day places nobody).
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('fdfdfdfd-0000-0000-0000-000000000001',
                                  (select id from wid where k = 'leaderA'));

-- Route 1: the member leader hands the day to somebody who leads nothing.
select public.replace_leader(
  (select t.id from public.tilldelning t
   where t.project_id = 'fdfdfdfd-0000-0000-0000-00000000000d'
     and t.source = 'ledare' and t.released_at is null),
  'fcfcfcfc-0000-0000-0000-00000000000f');
reset role;

-- The day empties completely, then gets somebody else.
update public.tilldelning set released_at = now(), released_reason = 'removed_by_leader'
where id = 'fdfdfdfd-0000-0000-0000-000000000011';

insert into public.tilldelning (id, pass_id, worker_id, source)
values ('fdfdfdfd-0000-0000-0000-000000000012', 'fdfdfdfd-0000-0000-0000-000000000001',
        (select id from wid where k = 'w2'), 'manuell');

select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'fdfdfdfd-0000-0000-0000-00000000000d'
     and t.work_date = app.stockholm_today() + 130
     and t.source = 'ledare' and t.released_at is null
     and t.worker_id = 'fcfcfcfc-0000-0000-0000-00000000000f') = 1,
  'S5C.replacement_returns_when_the_day_does',
  'the person who was standing there comes back when there is a day again');

-- And the member who was taken off it does not come back with them.
select pg_temp.ok(
  (select count(*) from public.tilldelning t
   where t.project_id = 'fdfdfdfd-0000-0000-0000-00000000000d'
     and t.work_date = app.stockholm_today() + 130
     and t.source = 'ledare' and t.released_at is null
     and t.worker_id = (select id from wid where k = 'leaderA')) = 0,
  'S5C.removed_member_stays_off_after_a_refill',
  'a person decided they were off this day, and a roster edit is not a reversal');

-- The day is led, so it is not an admission about anything.
select pg_temp.ok(
  not exists (
    select 1 from public.project_day pd
    where pd.project_id = 'fdfdfdfd-0000-0000-0000-00000000000d'
      and pd.work_date = app.stockholm_today() + 130
      and pd.flagged_as is not null),
  'S5C.refilled_day_is_not_flagged',
  'somebody is answerable for it, so there is nothing to admit');

-- ---- F3: ansvarig is the fallback, not an alternative ---------------------
-- leaderA is free that day now: they were taken off this project's day and
-- hold nothing else on it. So a worker must not be made ansvarig instead.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($ans$
  select public.make_worker_ansvarig(
    (select t.id from public.tilldelning t
     where t.project_id = 'fdfdfdfd-0000-0000-0000-00000000000d'
       and t.work_date = app.stockholm_today() + 130
       and t.source = 'ledare' and t.released_at is null),
    (select id from wid where k = 'w2'))
$ans$, 'S5C.ansvarig_needs_no_leader_free');
reset role;

-- ============================================================================
-- THE LATE MARK THE CONFIRMATION WRITES
--
-- Stage 1 bumps worker.late_marks from inside the confirmation guard, and the
-- worker table's own guard refuses late_marks to anyone but an admin. So a
-- leader could not confirm a day ANYBODY was late on -- not merely a day they
-- were late on themselves, because the confirmation runs SECURITY DEFINER and
-- its UPDATE reaches every late row on the day.
--
-- Both halves are asserted here: the confirmation goes through and the marks
-- land, and the guard still refuses the thing it was written for.
-- ============================================================================

insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('fefefefe-0000-0000-0000-00000000000e', 'Sena Dagen',
        'Gata 7', 'Kund 7', 'Bolag AB', '556000-0007', 'Bygg',
        app.stockholm_today() - 60);

insert into public.project_leader (project_id, account_id)
values ('fefefefe-0000-0000-0000-00000000000e', (select v from fx where k = 'leaderA'));

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('fefefefe-0000-0000-0000-000000000001', 'fefefefe-0000-0000-0000-00000000000e',
        app.stockholm_today() - 45, '07:00', '16:00', 8.00, 2,
        (select v from fx where k = 'leaderA'));

insert into public.tilldelning (id, pass_id, worker_id, source)
values ('fefefefe-0000-0000-0000-000000000011', 'fefefefe-0000-0000-0000-000000000001',
        (select id from wid where k = 'w1'), 'manuell');

-- The admin puts leaderA on the day (ledare model, 2026-11-05: w1 taking it
-- places nobody). Both rows get hours, and BOTH are marked late: the reported
-- case is the leader's own row, the wider one is anybody's.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('fefefefe-0000-0000-0000-000000000001',
                                  (select id from wid where k = 'leaderA'));
select pg_temp.act_as((select v from fx where k = 'leaderA'));

update public.tilldelning set confirmed_hours = 8, late = true
where project_id = 'fefefefe-0000-0000-0000-00000000000e'
  and work_date = app.stockholm_today() - 45
  and released_at is null;

-- Marks before, so the assertion is on the change and not on a total that some
-- earlier fixture may already have moved.
reset role;
create temporary table late_done(ok boolean, err text);
grant select, insert on late_done to public;

create temporary table late_before as
select (select late_marks from public.worker where id = (select id from wid where k = 'leaderA')) as leader,
       (select late_marks from public.worker where id = (select id from wid where k = 'w1'))      as worker;
grant select on late_before to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

-- Captured rather than run bare: when this guard is wrong the confirmation
-- RAISES, and an exception that escapes here would kill the suite somewhere
-- that is not an assertion -- which is exactly what a negative control must
-- not be allowed to do.
do $conf$
begin
  insert into public.project_day (project_id, work_date, vad_vi_gjorde,
                                  confirmed_at, confirmed_via)
  values ('fefefefe-0000-0000-0000-00000000000e', app.stockholm_today() - 45,
          'Sent igang, men taket blev klart.', now(), 'leader');
  insert into late_done values (true, null);
exception when others then
  insert into late_done values (false, sqlerrm);
end $conf$;
reset role;

select pg_temp.ok(
  (select ok from late_done)
  and (select pd.stage = 'leader_confirmed' from public.project_day pd
       where pd.project_id = 'fefefefe-0000-0000-0000-00000000000e'
         and pd.work_date = app.stockholm_today() - 45),
  'LATE.leader_confirms_a_late_day',
  'the leader closes their own day even though the day carries late marks: '
    || coalesce((select err from late_done), ''));

select pg_temp.ok(
  (select late_marks from public.worker where id = (select id from wid where k = 'w1'))
    = (select worker + 1 from late_before)
  and (select late_marks from public.worker where id = (select id from wid where k = 'leaderA'))
    = (select leader + 1 from late_before),
  'LATE.marks_land_on_both',
  'the demotion the priority list runs on actually happened, for the leader too');

-- And the guard still does the job it was written for: a person cannot reach
-- for their own late marks by hand, however tidy the update looks.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($late$
  update public.worker set late_marks = late_marks + 1
  where account_id = (select v from fx where k = 'leaderA')
$late$, 'LATE.self_edit_still_refused');
reset role;

-- ============================================================================
-- REDIGERA OCH TA BORT PROJEKT
--
-- Two protections, and they hold each other up.
--
-- The policy filter is what makes a deleted project leave the admin's sight --
-- invariant 8's "every read", for the one role whose reads were not filtered.
-- The function is what makes deletion possible AT ALL once that filter exists,
-- because RLS is re-applied to the row a BEFORE UPDATE produces and the new
-- row fails its own policy the instant deleted_at is set.
--
-- Its own project, so nothing above decides these assertions.
-- ============================================================================

insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values
  ('d0d0d0d0-0000-0000-0000-00000000000d', 'Projekt D', 'Sitegatan 9',
   'Kundgatan 9', 'Kund D AB', '556788-1111', 'Bygg', app.stockholm_today() - 60),
  ('e0e0e0e0-0000-0000-0000-00000000000e', 'Projekt E', 'Sitegatan 11',
   'Kundgatan 11', 'Kund E AB', '556788-2222', 'Service', app.stockholm_today() - 90);

-- leaderB leads BOTH. D's future day therefore carries an auto-assigned ledare
-- row, and E's past day does too -- which is the point of giving E one: a live
-- ledare row on a day behind us must not block a deletion either.
insert into public.project_leader (project_id, account_id)
select p, v from fx, (values
  ('d0d0d0d0-0000-0000-0000-00000000000d'::uuid),
  ('e0e0e0e0-0000-0000-0000-00000000000e'::uuid)
) as x(p) where k = 'leaderB';

-- D: a pass 55 days out. E: a pass 80 days back. Far from every other fixture
-- date above, so invariant 2 never decides these.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
select p.a, p.b, p.c, '07:00'::time, '16:00'::time, 8.00::numeric, 1::smallint,
       (select f.v from fx f where f.k = 'admin')
from (values
  ('c0c0c0c0-0000-0000-0000-00000000000d'::uuid,
   'd0d0d0d0-0000-0000-0000-00000000000d'::uuid, app.stockholm_today() + 55),
  ('c0c0c0c0-0000-0000-0000-00000000000e',
   'e0e0e0e0-0000-0000-0000-00000000000e', app.stockholm_today() - 80)
) as p(a, b, c);

insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'd0d0d0d0-0000-0000-0000-000000000001',
       'c0c0c0c0-0000-0000-0000-00000000000d',
       w.id, 'manuell', app.stockholm_today() + 55
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

-- E's worker is never released. Past work stays on the record; what it must
-- not do is make a finished project undeletable.
insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'e0e0e0e0-0000-0000-0000-000000000001',
       'c0c0c0c0-0000-0000-0000-00000000000e',
       w.id, 'manuell', app.stockholm_today() - 80
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- Somebody is booked onto a day that has not happened yet.
select pg_temp.rejects(
  $pd$select public.delete_project('d0d0d0d0-0000-0000-0000-00000000000d')$pd$,
  'PROJEKT.active_passes_block');

reset role;
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderB'));

-- leaderB LEADS project E. Leading it is not deleting it.
--
-- Aimed at E and not at D on purpose. D is refused by the active-pass rule
-- whoever asks, so a refusal there would have proved nothing about who was
-- asking -- which is exactly what the negative control caught. E is deletable
-- on every other ground, so the admin gate is the only thing left to refuse it.
select pg_temp.rejects(
  $pd$select public.delete_project('e0e0e0e0-0000-0000-0000-00000000000e')$pd$,
  'PROJEKT.admin_only');

reset role;
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- Setting deleted_at by hand is closed to everyone, admin included: the
-- function is the only route in. Asserted on STATE and not on an exception,
-- because which of the two happens depends on whether PostgREST asked for the
-- row back -- USING filters silently, WITH CHECK raises.
do $direct$
begin
  update public.project set deleted_at = now()
  where id = 'd0d0d0d0-0000-0000-0000-00000000000d';
exception when others then
  null;
end $direct$;

reset role;

select pg_temp.ok(
  (select deleted_at is null from public.project
   where id = 'd0d0d0d0-0000-0000-0000-00000000000d'),
  'PROJEKT.no_direct_soft_delete',
  'a client UPDATE must never set project.deleted_at -- delete_project() is the route');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- All seven business fields, which is what the edit page writes.
select pg_temp.accepts($pd$
  update public.project set
    name               = 'Projekt D omdopt',
    site_address       = 'Sitegatan 99',
    start_date         = app.stockholm_today() - 59,
    services           = 'Bygg och rivning',
    bestallare_address = 'Kundgatan 99',
    bestallare_bolag   = 'Kund D Holding AB',
    bestallare_orgnr   = '556788-3333'
  where id = 'd0d0d0d0-0000-0000-0000-00000000000d'
$pd$, 'PROJEKT.admin_edits');

-- E's only work is 80 days behind us, and its worker was never released.
-- A finished project deletes.
select pg_temp.accepts(
  $pd$select public.delete_project('e0e0e0e0-0000-0000-0000-00000000000e')$pd$,
  'PROJEKT.past_does_not_block');

select pg_temp.ok(
  (select count(*) from public.project
   where id = 'e0e0e0e0-0000-0000-0000-00000000000e') = 0,
  'PROJEKT.invisible_after_delete',
  'invariant 8: the admin who deleted it must not still be reading it');

reset role;

-- It really is soft: the row is there, out of every read.
select pg_temp.ok(
  (select deleted_at is not null from public.project
   where id = 'e0e0e0e0-0000-0000-0000-00000000000e'),
  'PROJEKT.delete_is_soft',
  'a hard delete would cascade the arbetsdagbok and the confirmed days away');

-- Take the one person off D's future day and the refusal lifts. The ledare row
-- goes with them -- sync_leader_day releases it as no_workers_left -- so the
-- leader can never be the reason a project with nobody on it stays undeletable.
update public.tilldelning set released_at = now(), released_reason = 'removed_by_leader'
where id = 'd0d0d0d0-0000-0000-0000-000000000001';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

select pg_temp.accepts(
  $pd$select public.delete_project('d0d0d0d0-0000-0000-0000-00000000000d')$pd$,
  'PROJEKT.delete_after_release');

reset role;

-- ============================================================================
-- STÄNG PÅGÅENDE PASS -- ending a shift that is running
--
-- A pass covering right now, on a project whose day is untouched. One worker
-- clocked in, one never came. Closing has to tell them apart: releasing both
-- would erase the hours the first one actually worked, because the Arbetsdagbok
-- and the confirmation guard both read released_at is null.
-- ============================================================================

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000050',
        '11111111-aaaa-0000-0000-0000000000c1', app.stockholm_today(),
        '00:00', '23:59', 8.00, 2, (select v from fx where k = 'leaderA'));

-- w1 turned up. w3 did not. NOT w2: the pause section already has them on a
-- 00:00-23:59 pass today, and invariant 2 now refuses the overlap -- correctly,
-- which is how this fixture found out.
insert into public.tilldelning (id, pass_id, worker_id, source, work_date, clock_in)
values ('dddddddd-0000-0000-0000-000000000050',
        'cccccccc-0000-0000-0000-000000000050',
        (select id from wid where k = 'w1'), 'manuell', app.stockholm_today(), now()),
       ('dddddddd-0000-0000-0000-000000000051',
        'cccccccc-0000-0000-0000-000000000050',
        (select id from wid where k = 'w3'), 'manuell', app.stockholm_today(), null);

set local role authenticated;

-- An arbetsledare runs the day; ending it early is not theirs.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  select public.close_pass('cccccccc-0000-0000-0000-000000000050', 4.00)
$$, 'CLOSE.leader_cannot_close');

select pg_temp.act_as((select v from fx where k = 'admin'));

-- A pass that has not started is a plan, and is deleted rather than closed.
select pg_temp.rejects($$
  select public.close_pass(
    (select id from public.pass
     where project_id = '11111111-aaaa-0000-0000-0000000000c1'
       and work_date = app.stockholm_today() + 11 limit 1), 4.00)
$$, 'CLOSE.future_pass_is_not_closed');

select public.close_pass('cccccccc-0000-0000-0000-000000000050', 4.00);
reset role;

select pg_temp.ok(
  (select released_at is null and confirmed_hours = 4.00
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000050'),
  'CLOSE.clocked_in_keeps_the_hours',
  'somebody who turned up keeps their row and the hours they worked');

select pg_temp.ok(
  (select released_at is not null and released_reason = 'closed_early'
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000051'),
  'CLOSE.never_came_is_released',
  'somebody who never clocked in comes off the pass, and it says why');

-- INVARIANT 3. No stamp is invented for a person who did not make one.
select pg_temp.ok(
  (select clock_out is null
   from public.tilldelning where id = 'dddddddd-0000-0000-0000-000000000050'),
  'CLOSE.no_clock_out_is_invented',
  'the missing stamp is the truth; the admin''s figure is the claim');

select pg_temp.ok(
  (select end_time < '23:59'::time from public.pass
   where id = 'cccccccc-0000-0000-0000-000000000050'),
  'CLOSE.the_pass_ends_now',
  'the span on the record is what the day actually ran');

-- STAGE 1 IS UNTOUCHED. The admin closed the pass; he did not confirm the day.
select pg_temp.ok(
  not exists (select 1 from public.project_day pd
              where pd.project_id = '11111111-aaaa-0000-0000-0000000000c1'
                and pd.work_date = app.stockholm_today()
                and pd.confirmed_at is not null),
  'CLOSE.does_not_confirm_the_day',
  'closing is an administrative act, never a stage 1 claim');

select pg_temp.ok(
  (select count(*) from public.notification n
   where n.kind = 'pass_closed'
     and (n.payload->>'pass_id') = 'cccccccc-0000-0000-0000-000000000050') = 2,
  'CLOSE.everyone_is_told',
  'both of them are told, including the one still standing on site');

-- And it cannot be closed twice: it is no longer running.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.close_pass('cccccccc-0000-0000-0000-000000000050', 4.00)
$$, 'CLOSE.a_finished_pass_is_confirmed_not_closed');
reset role;


-- ============================================================================
-- PLANERADE TIMMAR -- they follow the times, unless somebody chose a figure
--
-- 07:00-15:10 stood with 13,25 h (owner, 2026-12-28): the pass had been closed
-- early, and only its end moved. Every expected figure below is worked out by
-- hand from the times beside it.
-- ============================================================================

-- 13.25 is 07:00-20:45 less 30 min, and that is all this caller says: it knows
-- nothing of a break, like create_snabb_pass and every app already installed.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000060',
        '11111111-aaaa-0000-0000-0000000000c1', app.stockholm_today() + 40,
        '07:00', '20:45', 13.25, 1, (select v from fx where k = 'leaderA')),
       -- 5 h across 07:00-16:00 is no break anybody takes: a chosen figure.
       ('cccccccc-0000-0000-0000-000000000061',
        '11111111-aaaa-0000-0000-0000000000c1', app.stockholm_today() + 41,
        '07:00', '16:00', 5.00, 1, (select v from fx where k = 'leaderA'));
-- Running now, with a break stated, to be closed.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, break_minutes, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000062',
        '11111111-aaaa-0000-0000-0000000000c1', app.stockholm_today(),
        '00:00', '23:59', 1.00, 30, 1, (select v from fx where k = 'leaderA'));

select pg_temp.ok(
  (select break_minutes = 30 and not hours_manual and planned_hours = 13.25
   from public.pass where id = 'cccccccc-0000-0000-0000-000000000060'),
  'HOURS.a_break_is_read_off_the_figure',
  '13.25 h across 13 h 45 min is a half-hour break');

select pg_temp.ok(
  (select hours_manual and planned_hours = 5.00
   from public.pass where id = 'cccccccc-0000-0000-0000-000000000061'),
  'HOURS.a_figure_no_break_explains_is_manual',
  'four hours off a nine-hour span was typed, and the screen must say so');

select pg_temp.ok(
  (select planned_hours = 23.48 from public.pass
   where id = 'cccccccc-0000-0000-0000-000000000062'),
  'HOURS.a_stated_break_decides_the_figure',
  '1439 minutes less 30 is 23.48 h, whatever figure came along');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- What an app installed before this sends: new times, the old figure.
update public.pass set end_time = '15:10', planned_hours = 13.25
where id = 'cccccccc-0000-0000-0000-000000000060';
select pg_temp.ok(
  (select planned_hours = 7.67 from public.pass
   where id = 'cccccccc-0000-0000-0000-000000000060'),
  'HOURS.follow_an_edited_end',
  '07:00-15:10 less 30 min is 7 h 40 min');

update public.pass set break_minutes = 0
where id = 'cccccccc-0000-0000-0000-000000000060';
select pg_temp.ok(
  (select planned_hours = 8.17 from public.pass
   where id = 'cccccccc-0000-0000-0000-000000000060'),
  'HOURS.follow_the_break',
  '07:00-15:10 with no break is 8 h 10 min');

-- A break longer than an hour, sent back with the figure it comes to.
update public.pass set break_minutes = 90
where id = 'cccccccc-0000-0000-0000-000000000060';
update public.pass set end_time = '16:00', planned_hours = 7.50
where id = 'cccccccc-0000-0000-0000-000000000060';
select pg_temp.ok(
  (select planned_hours = 7.50 and break_minutes = 90 and not hours_manual
   from public.pass where id = 'cccccccc-0000-0000-0000-000000000060'),
  'HOURS.a_long_break_is_not_a_manual_figure',
  'nine hours less ninety minutes is 7.5');

-- 22:00-06:00 less 90 min.
update public.pass set start_time = '22:00', end_time = '06:00'
where id = 'cccccccc-0000-0000-0000-000000000060';
select pg_temp.ok(
  (select planned_hours = 6.50 from public.pass
   where id = 'cccccccc-0000-0000-0000-000000000060'),
  'HOURS.follow_across_midnight', 'a night shift is eight hours, not minus sixteen');

-- Chosen, and left alone when the times move.
update public.pass set end_time = '15:10'
where id = 'cccccccc-0000-0000-0000-000000000061';
select pg_temp.ok(
  (select planned_hours = 5.00 and hours_manual from public.pass
   where id = 'cccccccc-0000-0000-0000-000000000061'),
  'HOURS.a_manual_figure_stays',
  'the admin chose it, so the times do not take it back');

update public.pass set hours_manual = false, break_minutes = 45
where id = 'cccccccc-0000-0000-0000-000000000061';
select pg_temp.ok(
  (select planned_hours = 7.42 from public.pass
   where id = 'cccccccc-0000-0000-0000-000000000061'),
  'HOURS.follow_again_when_asked_to', '490 minutes less 45 is 7.42 h');

-- THE BUG ITSELF. The end is the moment this runs, so the expected figure is
-- read off the stored end as the screen shows it, to the minute.
select public.close_pass('cccccccc-0000-0000-0000-000000000062', 4.00);
reset role;
select pg_temp.ok(
  (select p.planned_hours = round((case when m.n > 30 then m.n - 30 else greatest(m.n, 1) end) / 60.0, 2)
   from public.pass p,
        lateral (select (extract(hour from p.end_time) * 60 + extract(minute from p.end_time))::int as n) m
   where p.id = 'cccccccc-0000-0000-0000-000000000062'),
  'HOURS.follow_a_pass_closed_early',
  'closing moves the end, and the plan comes with it');


-- ============================================================================
-- PERSONLIG KALENDER -- a private diary that shares a screen and nothing else
--
-- Driven as the real roles, never as the owner: half of this rule is a WITH
-- CHECK, and a WITH CHECK only fires for a caller RLS applies to.
-- ============================================================================

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

insert into public.personal_event (id, owner_id, title, event_date, all_day, colour)
values ('eeeeeeee-0000-0000-0000-0000000000e1',
        (select v from fx where k = 'admin'),
        'Platsbesök Hörby', app.stockholm_today(), true, '#1b2cc1');

insert into public.personal_event_viewer (event_id, account_id)
values ('eeeeeeee-0000-0000-0000-0000000000e1', (select v from fx where k = 'leaderA'));
reset role;

-- The owner reads their own back.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select count(*) from public.personal_event
   where id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 1,
  'PERSONAL.owner_sees_own',
  'the person who wrote the event can read it');
reset role;

-- Named on it: leaderA sees it.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok(
  (select count(*) from public.personal_event
   where id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 1,
  'PERSONAL.named_can_see',
  'somebody named on the event can read it');
reset role;

-- NOT named on it: leaderB sees nothing. This is the whole point of the
-- feature, and RLS FILTERS rather than raising -- so the assertion is on the
-- count, not on an exception.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderB'));
select pg_temp.ok(
  (select count(*) from public.personal_event
   where id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 0,
  'PERSONAL.unnamed_cannot_see',
  'an arbetsledare who was not named cannot read the event');
reset role;

-- A SECOND ADMIN IS NOT ABOVE THIS. is_admin() is deliberately absent from
-- the read policy: the admin's reach over shift data is not a reach over
-- somebody else's diary, and "personlig" would mean nothing if it were.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin2'));
select pg_temp.ok(
  (select count(*) from public.personal_event
   where id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 0,
  'PERSONAL.another_admin_cannot_see',
  'an admin who did not write the event cannot read it either');
reset role;

-- Being shown an event is not being given it. The UPDATE matches no visible
-- row and is a silent no-op, so this asserts on state.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
update public.personal_event set title = 'Ändrad av fel person'
where id = 'eeeeeeee-0000-0000-0000-0000000000e1';
delete from public.personal_event
where id = 'eeeeeeee-0000-0000-0000-0000000000e1';
reset role;

select pg_temp.ok(
  (select title from public.personal_event
   where id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 'Platsbesök Hörby',
  'PERSONAL.viewer_cannot_edit',
  'a named viewer can read the event and cannot change or delete it');

-- The WITH CHECK, which is the half a USING clause cannot hold up: an account
-- may not write a row that names somebody else as its owner.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin2'));
select pg_temp.rejects($$
  insert into public.personal_event (owner_id, title, event_date, all_day, colour)
  values ((select v from fx where k = 'admin'), 'Falsk',
          app.stockholm_today(), true, '#1b2cc1')
$$, 'PERSONAL.cannot_create_in_another_name');
reset role;

-- "All day" is a different claim from "a long event", and one constraint keeps
-- the two shapes out of the same row.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  insert into public.personal_event (owner_id, title, event_date, all_day,
                                     start_time, end_time, colour)
  values ((select v from fx where k = 'admin'), 'Blandad',
          app.stockholm_today(), true, '07:00', '16:00', '#1b2cc1')
$$, 'PERSONAL.all_day_carries_no_times');

select pg_temp.rejects($$
  insert into public.personal_event (owner_id, title, event_date, all_day, colour)
  values ((select v from fx where k = 'admin'), 'Fel färg',
          app.stockholm_today(), true, '#123456')
$$, 'PERSONAL.colour_is_from_the_palette');
reset role;
-- An app installed before the brand shades still offers the old eight.
select pg_temp.ok(
  (select colour = '#e87a46' from public.personal_event where id = 'eeeeeeee-0000-0000-0000-0000000000e1'),
  'PERSONAL.an_old_shade_becomes_its_new_one', 'the old blue is saved as the brand orange');

-- A reminder is one of the five the form offers: none, at the time, 15
-- minutes, an hour, a day. The owner sets one on their own ärende; a value the
-- form cannot produce is refused, because nothing could show or change it.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
update public.personal_event set reminder_minutes = 15
where id = 'eeeeeeee-0000-0000-0000-0000000000e1';
reset role;
select pg_temp.ok(
  (select reminder_minutes from public.personal_event
   where id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 15,
  'PERSONAL.owner_sets_a_reminder',
  'the owner can put a 15-minute reminder on their own ärende');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  insert into public.personal_event (owner_id, title, event_date, all_day, colour,
                                     reminder_minutes)
  values ((select v from fx where k = 'admin'), 'Udda påminnelse',
          app.stockholm_today(), true, '#1b2cc1', 30)
$$, 'PERSONAL.reminder_is_one_of_the_choices');
reset role;

-- IT IS NOT SHIFT DATA, and this is the assertion that keeps it that way when
-- somebody later reaches for a convenient join. A personal event references
-- nothing the Arbetsdagbok reads, and nothing the tier walk reads.
select pg_temp.ok(
  not exists (
    select 1
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_class r on r.oid = c.confrelid
    where c.contype = 'f'
      and t.relname in ('personal_event', 'personal_event_viewer')
      and r.relname in ('pass', 'tilldelning', 'project_day', 'project', 'arbetsdagbok')
  ),
  'PERSONAL.touches_no_shift_table',
  'a personal event references nothing the shift logic or the document reads');

-- ============================================================================
-- LEDARENS TIDER -- stage 2 corrects the arbetsledare's own span
--
-- ITS OWN FIXTURE, ON A DAY THAT IS OVER AND THAT NOTHING ELSE USES. The Step
-- 4b fixture runs 120 days out and the confirmation guard rightly refuses to
-- confirm a day whose last shift has not ended; day -37 is past, and no other
-- assertion in this file touches it, so the worker below cannot collide with
-- somebody else's booking (invariant 2 refused the first attempt at this, on a
-- date where the worker was already out).
--
-- WHY STAGE 2 IS WHERE THE SPAN IS CORRECTED. On Bekräfta Pass the leader's
-- times are read-only: a person stating when they personally were on site, on
-- the row that pays them, is the conflict of interest the two stages exist to
-- hold. Their HOURS stay theirs to type at stage 1 -- lunch comes off the
-- envelope and nobody else knows how long it was (invariant 1). Times are the
-- claim somebody else checks; hours are the claim they make.
-- ============================================================================

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('fcfcfcfc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000000a',
        app.stockholm_today() - 37, '07:00', '16:00', 8.00, 1,
        (select v from fx where k = 'leaderA'));

-- A worker on the day, and the project's arbetsledare put on it by the admin
-- (ledare model, 2026-11-05: a worker taking the day places nobody). The
-- leader's row comes from admin_assign_leader, not an insert here -- inserting
-- one by hand would test the routing against a row the system would never
-- have made.
insert into public.tilldelning (id, pass_id, worker_id, source)
values ('fdfdfdfd-0000-0000-0000-000000000001',
        'fcfcfcfc-0000-0000-0000-000000000001',
        (select id from wid where k = 'w3'), 'manuell');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.admin_assign_leader('fcfcfcfc-0000-0000-0000-000000000001',
                                  (select id from wid where k = 'leaderA'));
reset role;

select pg_temp.ok(
  exists (select 1 from public.tilldelning t
          where t.pass_id = 'fcfcfcfc-0000-0000-0000-000000000001'
            and t.released_at is null and t.source = 'ledare'),
  'LEDARE.leader_on_the_day',
  'the arbetsledare is on the day, which is what the rest is about');

-- THE MIS-ROUTING IS IMPOSSIBLE, not merely wrong: a worker's row cannot carry
-- an own span at all. So a bug that sent every correction down the leader's
-- branch would stop the approval dead rather than quietly filing a worker's
-- times where no calendar reads them -- which is why there is no mirror
-- negative control for the other direction, only this.
--
-- ASSERTED WHILE THE DAY IS STILL OPEN. After stage 2 the day is
-- admin_confirmed and invariant 5 refuses every write to it, so this would
-- have been passing on the finality guard rather than on the constraint it
-- names -- which is exactly what it did on the first attempt.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  update public.tilldelning set own_start = '06:00', own_end = '15:00'
  where id = 'fdfdfdfd-0000-0000-0000-000000000001'
$$, 'LEDARE.a_workers_row_has_no_own_span');
reset role;

-- Stage 1: the leader types every figure, including their own, and confirms.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

update public.tilldelning t set confirmed_hours = 8.00
where t.pass_id = 'fcfcfcfc-0000-0000-0000-000000000001'
  and t.released_at is null;

insert into public.project_day (project_id, work_date, vad_vi_gjorde,
                                confirmed_at, confirmed_by, confirmed_via)
values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 37,
        'Grävde för dagvatten och la rör.', now(),
        (select v from fx where k = 'leaderA'), 'leader');
reset role;

select pg_temp.ok(
  (select stage = 'leader_confirmed' from public.project_day
   where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a'
     and work_date = app.stockholm_today() - 37),
  'LEDARE.day_reached_stage_one',
  'the fixture is at stage 1, which is where stage 2 picks it up');

-- ONLY THE LEADER'S ROW IS SENT, and it carries no 'pass' key: these times are
-- not the pass's. approve_day decides the destination by reading the row's own
-- source, so a payload that named a pass would be routed the same way -- the
-- omission is a courtesy to a reader, not the thing that makes it safe.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.approve_day(
  'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 37,
  'Grävde för dagvatten och la rör.',
  jsonb_build_array(jsonb_build_object(
    'tilldelning', (select t.id from public.tilldelning t
                    where t.pass_id = 'fcfcfcfc-0000-0000-0000-000000000001'
                      and t.released_at is null and t.source = 'ledare'),
    'hours',  8.5,
    'start',  '06:45',
    'end',    '16:20')));
reset role;

select pg_temp.ok(
  (select t.own_start = '06:45'::time and t.own_end = '16:20'::time
   from public.tilldelning t
   where t.pass_id = 'fcfcfcfc-0000-0000-0000-000000000001'
     and t.released_at is null and t.source = 'ledare'),
  'LEDARE.stage2_writes_the_leaders_own_span',
  'the admin corrected the arbetsledare''s envelope, on the arbetsledare''s row');

-- AND IT MOVED NOBODY ELSE. The assertion above would pass just as well if the
-- times had ALSO gone to the pass, so this is the half that matters: the pass
-- still carries 07:00-16:00, which is what the document prints for everybody
-- standing on that shift.
select pg_temp.ok(
  (select start_time = '07:00'::time and end_time = '16:00'::time
   from public.pass where id = 'fcfcfcfc-0000-0000-0000-000000000001'),
  'LEDARE.stage2_moves_nobody_else',
  'correcting the leader''s span left the pass, and everyone on it, where it was');

-- Hours are hours wherever the row came from: a human typed 8,5 and 8,5 stands.
select pg_temp.ok(
  (select t.confirmed_hours = 8.5
   from public.tilldelning t
   where t.pass_id = 'fcfcfcfc-0000-0000-0000-000000000001'
     and t.released_at is null and t.source = 'ledare'),
  'LEDARE.stage2_hours_stand',
  'the arbetsledare''s hours take the admin''s figure like any other row');

-- ============================================================================
-- ARBETSLEDAREN SKAPAR PROJEKT -- who may create one, and who they may name
--
-- Runs last, on its own projects, so nothing above decides these assertions --
-- and so LEDPROJ.creator_cannot_delete cannot get in front of
-- PROJEKT.admin_only, which holds up the same refusal from the admin's side
-- and has a negative control aimed at it.
-- ============================================================================

-- A paused arbetsledare, for the roster's last assertion. Inserted inactive
-- rather than paused by UPDATE: the pause trigger releases future shifts and
-- walks the tiers, and this account exists only to be absent from a list.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        '22222222-2222-2222-2222-22222222222d', 'authenticated', 'authenticated',
        'leaderD@suite.test', '', now(), now(), now(), '{}'::jsonb,
        '{"name": "Pausad Ledare"}'::jsonb);

insert into public.account (id, role, active)
values ('22222222-2222-2222-2222-22222222222d', 'arbetsledare', false);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

-- The whole of the new right: a leader creates a project. created_by is SENT
-- as the admin's id, the way a client that wanted to claim somebody else's
-- authorship would send it.
select pg_temp.accepts($lp$
  insert into public.project (id, name, site_address, bestallare_address,
                              bestallare_bolag, bestallare_orgnr, services,
                              start_date, created_by)
  values ('9c9c9c9c-0000-0000-0000-00000000000a', 'Ledarens projekt',
          'Ledargatan 1', 'Kundgatan 21', 'Kund L AB', '556788-4444', 'Bygg',
          app.stockholm_today(), '11111111-1111-1111-1111-111111111111')
$lp$, 'LEDPROJ.leader_creates');

-- Read as the OWNER, before anything reads it as the leader. created_by
-- decides who may name the project's leaders, so the assertion that it is the
-- caller's must not itself depend on RLS -- otherwise removing the trigger
-- would land on the read below instead of here.
reset role;

select pg_temp.ok(
  (select created_by from public.project
   where id = '9c9c9c9c-0000-0000-0000-00000000000a')
    = (select v from fx where k = 'leaderA'),
  'LEDPROJ.created_by_is_forced',
  'the caller sent the admin''s id; authorship is the caller''s and nothing else');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

-- The row comes back to the person who made it, WITH NO LEADER ROW ON IT YET.
-- That is the state the client is in between its two statements, and PostgREST
-- inserts with RETURNING -- RLS re-applies the SELECT policy to the row an
-- INSERT produces, so without this the creator would get nothing back and the
-- form would report failure over a project that exists.
select pg_temp.ok(
  (select count(*) from public.project
   where id = '9c9c9c9c-0000-0000-0000-00000000000a') = 1,
  'LEDPROJ.creator_reads_it_back',
  'a leader must be able to read back the project they just created');

-- And through RETURNING itself, which is the shape the client actually sends.
--
-- A policy that looks the row up instead of reading it off the row fails HERE
-- and passes everything above: the helper is STABLE and cannot see the row its
-- own command is inserting. The refusal is caught and renamed rather than left
-- to escape, because an assertion that arrives as a raw error tells a negative
-- control nothing about which protection it removed.
do $lp$
declare
  v_id uuid;
begin
  begin
    insert into public.project (name, site_address, bestallare_address,
                                bestallare_bolag, bestallare_orgnr, services,
                                start_date)
    values ('Ledarens andra projekt', 'Ledargatan 3', 'Kundgatan 23', 'Kund M AB',
            '556788-5555', 'Service', app.stockholm_today())
    returning id into v_id;
  exception when others then
    if sqlerrm like 'ASSERT_FAIL:%' then raise; end if;
    raise exception 'ASSERT_FAIL:LEDPROJ.insert_returns_the_row: %', sqlerrm;
  end;

  perform pg_temp.ok(v_id is not null, 'LEDPROJ.insert_returns_the_row',
    'the insert''s RETURNING clause came back empty -- the client gets no id');
end $lp$;

-- Naming somebody else responsible is the second half of the change.
select pg_temp.accepts($lp$
  insert into public.project_leader (project_id, account_id)
  select '9c9c9c9c-0000-0000-0000-00000000000a'::uuid, v from fx where k = 'leaderB'
$lp$, 'LEDPROJ.names_another_leader');

-- And the creator goes on it too, or they hand a project away and lose sight
-- of it the moment they submit the form.
select pg_temp.accepts($lp$
  insert into public.project_leader (project_id, account_id)
  select '9c9c9c9c-0000-0000-0000-00000000000a'::uuid, v from fx where k = 'leaderA'
$lp$, 'LEDPROJ.creator_joins_too');

-- INVARIANT 4 -- an arbetare never writes hours or confirmation state.
-- app.confirms_project() is pure membership of this table, so a worker's
-- account id in it would make them able to confirm a day, and
-- app.sync_leader_day() would auto-place them as the day's 'ledare' row.
select pg_temp.rejects($lp$
  insert into public.project_leader (project_id, account_id)
  select '9c9c9c9c-0000-0000-0000-00000000000a'::uuid, v from fx where k = 'w1'
$lp$, 'LEDPROJ.arbetare_cannot_be_responsible');

-- Creating is not editing. RLS FILTERS an UPDATE to zero rows rather than
-- raising, so this is asserted on state.
update public.project set name = 'Omdopt av ledaren'
where id = '9c9c9c9c-0000-0000-0000-00000000000a';

reset role;

select pg_temp.ok(
  (select name from public.project
   where id = '9c9c9c9c-0000-0000-0000-00000000000a') = 'Ledarens projekt',
  'LEDPROJ.creator_cannot_edit',
  'a leader may create a project; Redigera Projekt stays the admin''s');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

-- Nor deleting it. public.delete_project() keeps its is_admin() refusal, and
-- having made the thing is not a route around it.
select pg_temp.rejects(
  $lp$select public.delete_project('9c9c9c9c-0000-0000-0000-00000000000a')$lp$,
  'LEDPROJ.creator_cannot_delete');

reset role;
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- An admin's project, so the scope below is about who CREATED it and not
-- about who leads it.
select pg_temp.accepts($lp$
  insert into public.project (id, name, site_address, bestallare_address,
                              bestallare_bolag, bestallare_orgnr, services,
                              start_date)
  values ('9c9c9c9c-0000-0000-0000-00000000000c', 'Adminens projekt',
          'Adminsgatan 1', 'Kundgatan 25', 'Kund N AB', '556788-6666', 'Bygg',
          app.stockholm_today())
$lp$, 'LEDPROJ.admin_still_creates');

-- THE ADMIN CANNOT BE MADE RESPONSIBLE FOR A PROJECT, and this is the one the
-- doctrine rests on: app.confirms_project() is membership of this table and
-- deliberately does not fall back to is_admin(), but it never checked that a
-- member was not one. A row here would hand the owner a stage 1 confirmation,
-- which is the single thing he may never make.
select pg_temp.rejects($lp$
  insert into public.project_leader (project_id, account_id)
  select '9c9c9c9c-0000-0000-0000-00000000000c'::uuid, v from fx where k = 'admin'
$lp$, 'LEDPROJ.admin_cannot_be_responsible');

-- Authorship is a record of what happened, not a field.
select pg_temp.rejects($lp$
  update public.project set created_by = (select v from fx where k = 'admin')
  where id = '9c9c9c9c-0000-0000-0000-00000000000a'
$lp$, 'LEDPROJ.authorship_is_immutable');

reset role;
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));

-- Scoped to what the caller MADE, not to what they lead. leaderA may not add
-- anybody to a project the admin created -- including themselves.
select pg_temp.rejects($lp$
  insert into public.project_leader (project_id, account_id)
  select '9c9c9c9c-0000-0000-0000-00000000000c'::uuid, v from fx where k = 'leaderA'
$lp$, 'LEDPROJ.not_on_someone_elses_project');

-- ---- the picker's list ----------------------------------------------------
-- account_directory shows a leader themselves and nobody else, so choosing who
-- is responsible needs a list of its own.
select pg_temp.ok(
  (select count(*) from public.arbetsledare_roster r
   join fx on fx.v = r.id where fx.k = 'leaderB') = 1,
  'LEDPROJ.roster_names_other_leaders',
  'a leader must be able to name a colleague, or half this change does not exist');

select pg_temp.ok(
  (select count(*) from public.arbetsledare_roster r
   join fx on fx.v = r.id where fx.k not like 'leader%') = 0,
  'LEDPROJ.roster_is_leaders_only',
  'no admin and no arbetare in the list of people who can be made responsible');

select pg_temp.ok(
  (select count(*) from public.arbetsledare_roster
   where id = '22222222-2222-2222-2222-22222222222d') = 0,
  'LEDPROJ.roster_skips_paused',
  'a paused leader cannot log in, so a project handed to them could not be confirmed');

-- Names for scheduling, staff only -- the same rule worker_roster carries.
select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.ok(
  (select count(*) from public.arbetsledare_roster) = 0,
  'LEDPROJ.roster_is_staff_only', 'an arbetare reads no roster at all');

-- An arbetare creates nothing. is_staff() is what the insert policy asks, and
-- a worker is not staff.
select pg_temp.rejects($lp$
  insert into public.project (name, site_address, bestallare_address,
                              bestallare_bolag, bestallare_orgnr, services,
                              start_date)
  values ('Arbetarens projekt', 'Fel gata 1', 'Kundgatan 27', 'Kund O AB',
          '556788-7777', 'Bygg', app.stockholm_today())
$lp$, 'LEDPROJ.arbetare_cannot_create');

reset role;


-- ============================================================================
-- STEP 7b -- SNABB PASS FILES ITS OWN DAY
--
-- Two routes out of one screen. Efter bekräftelse is what Snabb Pass always
-- did and is asserted here because it is now a CHOICE rather than the only
-- behaviour -- a default that stops being exercised is a default that quietly
-- rots. Före bekräftelse closes the day itself, and the four things it
-- refuses are the whole of why it is safe to let it.
--
-- Project B, well away from Project A's fixtures. Since the ledare model of
-- 2026-11-05 a Snabb Pass for an arbetare places no arbetsledare; one lands on
-- the day only by working it, and then becomes its confirmer. So the Före
-- cases below put an arbetsledare on the Snabb Pass itself, which is what
-- makes the leader's figure part of the question.
-- ============================================================================

-- ---- EFTER BEKRÄFTELSE: the day is still the arbetsledare's ---------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select public.create_snabb_pass(
  'bbbbbbbb-0000-0000-0000-00000000000b'::uuid,
  (select id from wid where k = 'w1'),
  app.stockholm_today() - 19, '07:00'::time, '16:00'::time, 8.00);
reset role;

select pg_temp.ok(
  not exists (
    select 1 from public.project_day pd
    where pd.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
      and pd.work_date = app.stockholm_today() - 19),
  'SNABB.efter_leaves_the_day_open',
  'omitting p_direkt writes no confirmation: the day waits for the arbetsledare');

select pg_temp.ok(
  (select t.confirmed_hours is null from public.tilldelning t
   where t.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and t.work_date = app.stockholm_today() - 19
     and t.source = 'snabb' and t.released_at is null),
  'SNABB.efter_states_no_hours',
  'INVARIANT 4: on this route the admin has not made the claim, so the figure is null');

select pg_temp.ok(
  exists (
    select 1 from public.notification n
    where n.kind = 'snabb_review'
      and n.account_id = (select v from fx where k = 'leaderB')
      and (n.payload->>'work_date')::date = app.stockholm_today() - 19),
  'SNABB.efter_tells_the_leader',
  'a day somebody was added to without them does not wait to be noticed');

-- ---- FÖRE BEKRÄFTELSE: the day is finished when the screen closes ---------
-- The arbetsledare's figure travels with the call because there is no later
-- stage to correct it in. 7.50 is what the admin accepted on screen, not what
-- anything computed: the span is 07:00-15:00, so a derived number would be
-- 7.50 too -- which is why the control that proves this asserts on the ROUTE
-- and not on the value.
--
-- leaderB works the Snabb Pass, so the shift places leaderB as the day's
-- confirmer (place_self_as_confirmer) -- a second, paid row with a figure of
-- its own. leaderA is sent a figure too but is not on the day.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
-- accepts(), not a bare select: with the fourth route taken out of the guard
-- this call is REFUSED, and a bare statement would let that escape as a raw
-- error the runner reports as "(not an assertion)" -- which tells a negative
-- control nothing about which protection it just removed.
select pg_temp.accepts($sn0$
  select public.create_snabb_pass(
    'bbbbbbbb-0000-0000-0000-00000000000b'::uuid,
    (select id from wid where k = 'leaderB'),
    app.stockholm_today() - 18, '07:00'::time, '15:00'::time, 7.50,
    true, 'Rivning av innertak, plan 2.',
    jsonb_build_array(
      jsonb_build_object('worker', (select id from wid where k = 'leaderB'), 'hours', 6.25),
      jsonb_build_object('worker', (select id from wid where k = 'leaderA'), 'hours', 5.00)))
$sn0$, 'SNABB.fore_files_the_day');
reset role;

select pg_temp.ok(
  (select pd.stage = 'admin_confirmed'
      and pd.confirmed_via = 'snabb'
      and pd.flagged_as is null
      and pd.vad_vi_gjorde = 'Rivning av innertak, plan 2.'
   from public.project_day pd
   where pd.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and pd.work_date = app.stockholm_today() - 18),
  'SNABB.fore_records_the_route',
  'the fourth route: admin_confirmed, recorded as snabb, and NOT flagged -- the '
  'day had an arbetsledare, it simply was not their claim to make');

-- THE CONFIRMER'S ACCEPTED FIGURE, AND IT IS NOT DERIVABLE. leaderB holds two
-- rows on the day -- the Snabb shift at 7.50 and the confirmer row -- and the
-- confirmer row takes the 6.25 accepted for it. 6.25 against a 07:00-15:00
-- span is neither the shift's 7.50 nor (15:00-07:00)-30min: nothing in the
-- system could have produced it, which is exactly what makes it evidence that
-- a human typed it. And the figure sent for leaderA, who is not on the day,
-- places nobody: the day has one confirmer, leaderB's.
select pg_temp.ok(
  (select t.confirmed_hours = 6.25 from public.tilldelning t
   where t.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and t.work_date = app.stockholm_today() - 18
     and t.source = 'ledare' and t.released_at is null
     and t.worker_id = (select id from wid where k = 'leaderB'))
  and
  (select count(*) = 1 from public.tilldelning t
   where t.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and t.work_date = app.stockholm_today() - 18
     and t.source = 'ledare' and t.released_at is null),
  'SNABB.fore_takes_the_leaders_accepted_hours',
  'INVARIANT 1: the arbetsledare''s hours are the figure accepted for THEM, '
  'never a derived one and never their shift''s');

select pg_temp.ok(
  (select t.confirmed_hours = 7.50 from public.tilldelning t
   where t.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
     and t.work_date = app.stockholm_today() - 18
     and t.source = 'snabb' and t.released_at is null),
  'SNABB.fore_confirms_the_workers_hours',
  'the hours the admin stated are the confirmed hours; no leader is coming');

-- INVARIANT 5. The day is closed, and the project's own arbetsledare is as
-- shut out of it as anyone -- which is the cost of this route and the reason
-- it is offered only on a day nobody else was on.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderB'));
select pg_temp.rejects($sn1$
  update public.project_day
  set vad_vi_gjorde = 'Något annat', confirmed_at = now(),
      confirmed_by = (select auth.uid()), confirmed_via = 'leader'
  where project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
    and work_date = app.stockholm_today() - 18
$sn1$, 'SNABB.fore_is_final_for_the_leader');
reset role;

-- ---- THE FOUR REFUSALS ----------------------------------------------------
-- Each asserts the SWEDISH sentence, not merely that something was refused.
-- Both the RPC and the trigger guard these, so "it raised" proves nothing
-- about which one did it -- and the trigger raises in English, on a phone, on
-- a building site. The message IS the assertion.
create temporary table snabb_fore(k text, ok boolean, err text);
grant select, insert on snabb_fore to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- 1. A DAY SOMEBODY ELSE IS ON. project_day's key is (project, date): filing
--    this would confirm w2's hours from the call above as a side effect.
do $sf1$
begin
  perform public.create_snabb_pass(
    'bbbbbbbb-0000-0000-0000-00000000000b'::uuid,
    (select id from wid where k = 'w3'),
    app.stockholm_today() - 18, '08:00'::time, '12:00'::time, 4.00,
    true, 'Något annat.', '[]'::jsonb);
  insert into snabb_fore values ('delad', true, null);
exception when others then
  insert into snabb_fore values ('delad', false, sqlerrm);
end $sf1$;

-- 2. A DAY THAT HAS NOT HAPPENED. The Arbetsdagbok states work that was done.
do $sf2$
begin
  perform public.create_snabb_pass(
    'bbbbbbbb-0000-0000-0000-00000000000b'::uuid,
    (select id from wid where k = 'w3'),
    app.stockholm_today() + 90, '07:00'::time, '16:00'::time, 8.00,
    true, 'Planerat arbete.', '[]'::jsonb);
  insert into snabb_fore values ('framtid', true, null);
exception when others then
  insert into snabb_fore values ('framtid', false, sqlerrm);
end $sf2$;

-- 3. NO ACCOUNT OF THE DAY. Invariant 6 -- and a confirmed day with the cell
--    empty is a day no document can be generated from.
do $sf3$
begin
  perform public.create_snabb_pass(
    'bbbbbbbb-0000-0000-0000-00000000000b'::uuid,
    (select id from wid where k = 'w3'),
    app.stockholm_today() - 17, '07:00'::time, '16:00'::time, 8.00,
    true, '   ', '[]'::jsonb);
  insert into snabb_fore values ('tomtext', true, null);
exception when others then
  insert into snabb_fore values ('tomtext', false, sqlerrm);
end $sf3$;

-- 4. AN ARBETSLEDARE WITH NO ACCEPTED FIGURE. leaderA works this Snabb Pass,
--    so the shift places leaderA as the day's confirmer and that row is paid;
--    closing the day without a figure against it locks a number nobody
--    looked at.
do $sf4$
begin
  perform public.create_snabb_pass(
    'bbbbbbbb-0000-0000-0000-00000000000b'::uuid,
    (select id from wid where k = 'leaderA'),
    app.stockholm_today() - 17, '07:00'::time, '16:00'::time, 8.00,
    true, 'Rivning, plan 3.', '[]'::jsonb);
  insert into snabb_fore values ('ledarlos', true, null);
exception when others then
  insert into snabb_fore values ('ledarlos', false, sqlerrm);
end $sf4$;
reset role;

select pg_temp.ok(
  (select not ok and err like '%En dag med fler personer på bekräftas av arbetsledaren%'
   from snabb_fore where k = 'delad'),
  'SNABB.fore_refuses_a_shared_day',
  'refused in Swedish, naming the reason: '
    || coalesce((select err from snabb_fore where k = 'delad'), '(accepted)'));

select pg_temp.ok(
  (select not ok and err like '%Ett pass kan bara föras rakt in i arbetsdagboken i efterhand%'
   from snabb_fore where k = 'framtid'),
  'SNABB.fore_refuses_the_future',
  'refused in Swedish, naming the reason: '
    || coalesce((select err from snabb_fore where k = 'framtid'), '(accepted)'));

select pg_temp.ok(
  (select not ok and err like '%Dagen behöver en beskrivning av vad som gjordes%'
   from snabb_fore where k = 'tomtext'),
  'SNABB.fore_needs_the_day_account',
  'refused in Swedish, naming the reason: '
    || coalesce((select err from snabb_fore where k = 'tomtext'), '(accepted)'));

select pg_temp.ok(
  (select not ok and err like '%Timmar saknas för%'
   from snabb_fore where k = 'ledarlos'),
  'SNABB.fore_needs_every_leader_figure',
  'refused in Swedish, naming who: '
    || coalesce((select err from snabb_fore where k = 'ledarlos'), '(accepted)'));

-- Nothing survived any of the four. A subtransaction rolls its own writes
-- back, so a refused Snabb Pass must leave no pass standing -- otherwise the
-- day it refused to file is a day carrying a shift nobody confirmed.
select pg_temp.ok(
  not exists (
    select 1 from public.pass p
    where p.project_id = 'bbbbbbbb-0000-0000-0000-00000000000b'
      and p.work_date in (app.stockholm_today() - 17, app.stockholm_today() + 90)),
  'SNABB.a_refused_snabb_leaves_nothing',
  'the refusals are whole: no pass, no assignment, no half-written day');

-- ============================================================================
-- ALLA KONTON -- removing an account
--
-- Removal is two acts and the FOREIGN KEYS choose between them: an account
-- nothing points at is erased, an account with history is shut down with its
-- rows intact. Invariant 3 is the reason for the second -- a confirmed day
-- cannot name a row that has been deleted -- and invariant 8 is what makes it
-- safe, because the soft path sets worker.deleted_at and every read already
-- skips a deleted worker.
--
-- Fresh accounts rather than w1..w3: by this point in the suite every fixture
-- worker has history, and the 'raderat' path needs one that has none.
-- ============================================================================
insert into fx (k, v) values
  ('kontony',   '55555555-5555-5555-5555-555555555551'),
  ('kontohist', '55555555-5555-5555-5555-555555555552');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated',
       k || '@suite.test', '', now(), now(), now(), '{}'::jsonb,
       jsonb_build_object('name', initcap(k))
from fx where k in ('kontony', 'kontohist');

insert into public.account (id, role, active)
select v, 'arbetare'::public.app_role, true from fx where k in ('kontony', 'kontohist');

insert into public.worker (account_id, name, email)
select v, initcap(k), k || '.w@suite.test' from fx where k in ('kontony', 'kontohist');

-- kontohist gets the one thing that makes an account unerasable: an assignment.
-- tilldelning.worker_id is ON DELETE RESTRICT.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('cccccccc-0000-0000-0000-000000000090',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 60,
        '07:00', '16:00', 8.00, 1, (select v from fx where k = 'admin'));

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'cccccccc-0000-0000-0000-000000000090', w.id, 'forval', app.stockholm_today() - 60
from public.worker w join fx on fx.v = w.account_id where fx.k = 'kontohist';

-- The worker id is captured now: the row is about to be soft-deleted, and the
-- assertions below still have to be able to find it.
create temporary table konto_wid as
select fx.k, w.id from public.worker w join fx on fx.v = w.account_id
where fx.k in ('kontony', 'kontohist');
grant select on konto_wid to public;

select pg_temp.act_as((select v from fx where k = 'admin'));
set local role authenticated;

-- ---- an account nothing points at is genuinely erased ----------------------
select pg_temp.ok(
  public.delete_account((select v from fx where k = 'kontony')) = 'raderat',
  'KONTO.unused_is_erased',
  'an account with no history must be erased outright, not merely shut down');

select pg_temp.ok(
  not exists (select 1 from public.account where id = (select v from fx where k = 'kontony')),
  'KONTO.unused_account_row_goes',
  'the account row survived an erase');

select pg_temp.ok(
  not exists (select 1 from public.worker where id = (select id from konto_wid where k = 'kontony')),
  'KONTO.unused_worker_row_goes',
  'the worker row survived an erase');

-- ---- an account with history is shut down instead --------------------------
select pg_temp.ok(
  public.delete_account((select v from fx where k = 'kontohist')) = 'avstangt',
  'KONTO.history_is_shut_down',
  'an assigned worker must not be erasable -- invariant 3 needs the row');

select pg_temp.ok(
  (select deleted_at is not null and not active
     from public.account where id = (select v from fx where k = 'kontohist')),
  'KONTO.history_account_is_marked',
  'a shut-down account must be marked removed AND inactive');

-- INVARIANT 8 -- from here their shifts count nowhere, in every read.
select pg_temp.ok(
  (select deleted_at is not null
     from public.worker where id = (select id from konto_wid where k = 'kontohist')),
  'KONTO.history_worker_soft_deleted',
  'the worker must be soft-deleted so every read skips them');

-- INVARIANT 3 -- and yet the hours keep the name that was on them.
select pg_temp.ok(
  exists (select 1 from public.tilldelning
           where worker_id = (select id from konto_wid where k = 'kontohist')),
  'KONTO.history_assignment_survives',
  'the assignment must survive the removal');

select pg_temp.ok(
  not exists (select 1 from public.worker_roster
               where id = (select id from konto_wid where k = 'kontohist')),
  'KONTO.removed_leaves_the_roster',
  'a removed worker must not still be pickable');

-- ---- and both leave the admin's sight --------------------------------------
select pg_temp.ok(
  not exists (select 1 from public.account_directory
               where id in (select v from fx where k in ('kontony', 'kontohist'))),
  'KONTO.removed_leaves_the_directory',
  'account_directory still lists a removed account');

-- ---- who may remove --------------------------------------------------------
select pg_temp.rejects($$
  select public.delete_account((select v from fx where k = 'admin'))
$$, 'KONTO.cannot_remove_self');

select pg_temp.rejects($$
  select public.delete_account((select v from fx where k = 'kontohist'))
$$, 'KONTO.cannot_remove_twice');

reset role;
select pg_temp.act_as((select v from fx where k = 'w1'));
set local role authenticated;

select pg_temp.rejects($$
  select public.delete_account((select v from fx where k = 'admin2'))
$$, 'KONTO.arbetare_cannot_remove');

-- An UPDATE blocked by RLS filters to zero rows rather than raising, so the
-- refusal above is asserted on STATE as well: nothing moved.
--
-- reset role first. account_self_or_admin_select would filter admin2's row away
-- from an arbetare, and a scalar subquery over no rows is NULL -- which ok()
-- reads as a failure and which would have looked exactly like the refusal
-- having written something.
reset role;
select pg_temp.ok(
  (select deleted_at is null and active
     from public.account where id = (select v from fx where k = 'admin2')),
  'KONTO.refused_removal_wrote_nothing',
  'a refused removal changed the row anyway');
select pg_temp.act_as((select v from fx where k = 'w1'));
set local role authenticated;

-- ---- the face ---------------------------------------------------------------
-- Keyed on the PATH, not on storage.objects.owner: the admin replacing
-- somebody else's picture must not make the object belong to the admin.
insert into storage.objects (bucket_id, name, owner)
select 'avatars', (select v from fx where k = 'w1')::text || '/me.webp',
       (select v from fx where k = 'w1');

select pg_temp.ok(
  exists (select 1 from storage.objects
           where bucket_id = 'avatars'
             and name = (select v from fx where k = 'w1')::text || '/me.webp'),
  'KONTO.avatar_own_upload_accepted',
  'a worker must be able to put up their own face');

select pg_temp.rejects($$
  insert into storage.objects (bucket_id, name, owner)
  select 'avatars', (select v from fx where k = 'w2')::text || '/stolen.webp',
         (select v from fx where k = 'w1')
$$, 'KONTO.avatar_foreign_upload_rejected');

-- w2 has no face of their own, so the one that exists must be invisible to
-- them. An arbetare is not staff for anything to do with a colleague.
reset role;
select pg_temp.act_as((select v from fx where k = 'w2'));
set local role authenticated;

select pg_temp.ok(
  not exists (select 1 from storage.objects where bucket_id = 'avatars'),
  'KONTO.avatar_is_not_public',
  'an arbetare can read a colleague''s face');

reset role;
select pg_temp.act_as((select v from fx where k = 'admin'));
set local role authenticated;

select pg_temp.ok(
  exists (select 1 from storage.objects where bucket_id = 'avatars'),
  'KONTO.avatar_admin_reads_all',
  'the admin must see every face -- the Alla Konton list is built on it');

reset role;


-- ============================================================================
-- PUSH TOKEN -- one row per DEVICE, and it belongs to whoever signed in last
--
-- The frontend half of push notifications. Nothing sends anything yet; what is
-- asserted here is who a handset is addressed to, because that is the half
-- that can put one person's shifts on another person's screen.
--
-- Driven as the real roles throughout: every rule below is either a SECURITY
-- DEFINER function reading auth.uid(), or RLS -- and neither fires for a
-- caller RLS does not apply to.
-- ============================================================================

-- w1 registers a handset.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select public.register_push_token('device-token-shared', 'ios');
reset role;

select pg_temp.ok(
  (select account_id from public.push_token where token = 'device-token-shared')
    = (select v from fx where k = 'w1'),
  'PUSH.registers_to_the_caller',
  'the token is filed against whoever called, not against anybody named');

-- THE SHARED SITE PHONE. w2 signs in on the same handset, and the row MOVES.
-- Key this on (account_id, token) instead and both rows survive, so the phone
-- in w2's hand goes on buzzing with w1's shifts. That is what this asserts.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select public.register_push_token('device-token-shared', 'android');
reset role;

select pg_temp.ok(
  (select count(*) from public.push_token where token = 'device-token-shared') = 1,
  'PUSH.one_row_per_device',
  'a second account registering the same handset left two rows behind');

select pg_temp.ok(
  (select account_id from public.push_token where token = 'device-token-shared')
    = (select v from fx where k = 'w2'),
  'PUSH.device_moves_to_last_signer',
  'the handset still belongs to the person who had it before');

-- AND w1 SIGNING OUT ELSEWHERE MUST NOT SILENCE IT. The delete is scoped to
-- the caller's own row, so a person signing out on their own phone cannot
-- unregister a site phone somebody else is now holding.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select public.forget_push_token('device-token-shared');
reset role;

select pg_temp.ok(
  (select account_id from public.push_token where token = 'device-token-shared')
    = (select v from fx where k = 'w2'),
  'PUSH.forget_is_scoped_to_the_caller',
  'signing out somewhere else unregistered a handset that had moved on');

-- The owner signing out does hand it back.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select public.forget_push_token('device-token-shared');
reset role;

select pg_temp.ok(
  not exists (select 1 from public.push_token where token = 'device-token-shared'),
  'PUSH.owner_hands_the_device_back',
  'signing out left the handset registered');

-- NOBODY READS OR WRITES THE TABLE FROM A BROWSER. No grant and no policy, so
-- a logged-in user reaches it only through the two functions.
--
-- A REJECTION, NOT AN EMPTY READ, and the difference is the point. Elsewhere
-- in this schema a forbidden read FILTERS to zero rows, because a select
-- policy is what scopes it. Here the table carries no grant at all, so the
-- read never gets as far as a policy: Postgres refuses the table outright.
-- That is the stronger of the two and it is what this asserts -- an empty
-- count would also have passed against a table that merely had nothing in it.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select public.register_push_token('device-token-private', 'ios');

select pg_temp.rejects($$
  select count(*) from public.push_token
$$, 'PUSH.no_direct_read');

select pg_temp.rejects($$
  insert into public.push_token (token, account_id, platform)
  values ('device-token-forged', (select v from fx where k = 'w2'), 'ios')
$$, 'PUSH.no_direct_insert');
reset role;

-- The platform has to be one the app can actually register on.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.rejects($$
  select public.register_push_token('device-token-web', 'web')
$$, 'PUSH.platform_must_be_known');
reset role;

-- A SIGNED-OUT CALLER CANNOT REACH THE FUNCTION AT ALL.
--
-- Asserted on the grant rather than by calling it, and that is not a shortcut.
-- Postgres hands EXECUTE on a new function to PUBLIC by default and anon is a
-- member of PUBLIC, so the outer door is the grant; calling it would raise
-- "permission denied for function", which pg_temp.rejects() deliberately
-- treats as the WRONG reason -- that phrase is how a policy with a missing
-- grant on schema app announces itself (CLAUDE.md, gotcha 2), and the helper
-- refuses to let it pass for a guard doing its job.
select pg_temp.ok(
  not has_function_privilege('anon', 'public.register_push_token(text, text)', 'execute')
  and not has_function_privilege('anon', 'public.forget_push_token(text)', 'execute'),
  'PUSH.anon_cannot_register',
  'a signed-out caller can execute the push token functions');

-- AND THE INNER GUARD, for the caller who does get through the door.
--
-- authenticated holds EXECUTE, so a request carrying a role but no usable
-- token reaches the function body -- which is where auth.uid() being null has
-- to be a refusal rather than a row filed against nobody. The claims have to
-- be cleared first: act_as() sets request.jwt.claims for the whole
-- transaction, so without this auth.uid() still returns the last person
-- tested and the function files a row happily.
select set_config('request.jwt.claims', '{}', true);
set local role authenticated;
select pg_temp.rejects($$
  select public.register_push_token('device-token-nobody', 'ios')
$$, 'PUSH.needs_a_signed_in_account');
reset role;


-- ============================================================================
-- TENANT -- a row's tenant comes from its PARENT, not from whoever wrote it.
--
-- M1c's whole reason for existing. Korperation operates the product from its
-- own tenancy; a client's data lives in theirs. When an operator writes onto a
-- client's project, the row belongs to the CLIENT -- and a column default
-- naming the caller gets that exactly backwards, which is how every admin
-- write in the live database came to fail at a composite key.
-- ============================================================================

reset role;
select set_config('request.jwt.claims', '{}', true);

insert into public.tenant (id, name, org_nr, account_type)
values ('66666666-6666-6666-6666-666666666666', 'Suite Operator AB', '556000-0666', 'owner');

-- ONE COMPANY, ONE TENANCY. create-tenant asks whether a company is already
-- here before it makes one, and answers in Swedish when it is -- but that is a
-- SELECT followed by an INSERT, and two requests in the same second both see
-- nothing and both write.
--
-- What a second tenancy costs is not a duplicate row. Every table carries
-- tenant_id and every child derives it from its parent, so one company holding
-- two tenancies is two disjoint worlds wearing one name: projects in one
-- invisible from the other, staff who cannot see their colleagues' shifts, and
-- an Arbetsdagbok that is complete and wrong because the days it is missing
-- are in the other half. Neither half looks unhealthy from inside, which is
-- why this has to be refused rather than detected.
select pg_temp.rejects($rej$
  insert into public.tenant (name, org_nr, account_type)
  values ('Suite Operator AB, en gang till', '556000-0666', 'sold')
$rej$, 'TENANT.one_company_one_tenancy');

-- A guard, not a wall. Without this the assertion above would pass against a
-- table that refused every insert -- including the one create-tenant makes for
-- a company that really is new, which is the whole product's front door.
select pg_temp.accepts($acc$
  insert into public.tenant (name, org_nr, account_type)
  values ('Suite Annat AB', '556000-0668', 'sold')
$acc$, 'TENANT.a_different_org_nr_is_still_accepted');

-- Straight back out. It has served its purpose, and a stray tenancy would sit
-- under every count further down for no reason a later reader could infer.
delete from public.tenant where org_nr = '556000-0668';

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        '66666666-6666-6666-6666-66666666666a', 'authenticated', 'authenticated',
        'operator@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);

-- A super admin is the one account that can cross tenancies, so nothing inside
-- the app mints one -- not even the single writer, without saying so.
select pg_temp.rejects($rej$
  insert into public.account (id, role, active, tenant_id, super_admin)
  values ('66666666-6666-6666-6666-66666666666a', 'admin', true,
          '66666666-6666-6666-6666-666666666666', true)
$rej$, 'TENANT.super_admin_is_not_self_service');

-- So the fixture goes in the way the migration put the real ones in: with the
-- guard deliberately off, by the single writer, and back on immediately.
alter table public.account disable trigger account_super_admin_insert_guard;
insert into public.account (id, role, active, tenant_id, super_admin)
values ('66666666-6666-6666-6666-66666666666a', 'admin', true,
        '66666666-6666-6666-6666-666666666666', true);
alter table public.account enable trigger account_super_admin_insert_guard;

-- A project belonging to the CLIENT, created by the client's own admin.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('66666666-0000-0000-0000-0000000000aa', 'Tenantprojektet', 'Gata 66',
        'Kund 66', 'Bolag AB', '556000-0066', 'Bygg', app.stockholm_today());

-- The operator now writes onto it, from outside the tenancy that owns it.
select pg_temp.act_as('66666666-6666-6666-6666-66666666666a');

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('66666666-0000-0000-0000-0000000000bb',
        '66666666-0000-0000-0000-0000000000aa',
        app.stockholm_today() + 120, '08:00', '16:00', 7.5, 1,
        '66666666-6666-6666-6666-66666666666a');

select pg_temp.ok(
  (select p.tenant_id from public.pass p
    where p.id = '66666666-0000-0000-0000-0000000000bb')
  = (select pr.tenant_id from public.project pr
      where pr.id = '66666666-0000-0000-0000-0000000000aa'),
  'TENANT.derives_from_parent',
  'a pass the operator wrote must carry its project''s tenant, not the operator''s');

-- Naming a tenant the parent disagrees with is a claim about isolation. It is
-- refused rather than quietly corrected, so the attempt is visible.
select pg_temp.rejects($rej$
  insert into public.pass (project_id, work_date, start_time, end_time,
                           planned_hours, headcount, created_by, tenant_id)
  values ('66666666-0000-0000-0000-0000000000aa',
          app.stockholm_today() + 121, '08:00', '16:00', 7.5, 1,
          '66666666-6666-6666-6666-66666666666a',
          '66666666-6666-6666-6666-666666666666')
$rej$, 'TENANT.rejects_a_forged_tenant');

-- Sending the RIGHT tenant is not punished for being explicit.
select pg_temp.accepts($acc$
  insert into public.pass (project_id, work_date, start_time, end_time,
                           planned_hours, headcount, created_by, tenant_id)
  values ('66666666-0000-0000-0000-0000000000aa',
          app.stockholm_today() + 122, '08:00', '16:00', 7.5, 1,
          '66666666-6666-6666-6666-66666666666a',
          (select tenant_id from public.project
            where id = '66666666-0000-0000-0000-0000000000aa'))
$acc$, 'TENANT.an_explicit_matching_tenant_is_fine');

-- A notification belongs to the tenant of the person being TOLD, never the
-- teller. Written as the owner because notification has no insert policy at
-- all: every one is written by a SECURITY DEFINER function, which is exactly
-- the position this reproduces.
reset role;
insert into public.notification (id, account_id, kind, payload)
values ('66666666-0000-0000-0000-0000000000cc',
        (select v from fx where k = 'w1'), 'shift_offered', '{}'::jsonb);

select pg_temp.ok(
  (select n.tenant_id from public.notification n
    where n.id = '66666666-0000-0000-0000-0000000000cc')
  = (select a.tenant_id from public.account a where a.id = (select v from fx where k = 'w1')),
  'TENANT.notification_follows_the_recipient',
  'a notification belongs to the tenant of the person being told, not the teller');

reset role;


-- ============================================================================
-- TENANT ISOLATION -- one company cannot see another's.
--
-- Everything above this point happens inside ONE tenancy, which is why none of
-- it could ever have failed on a tenant clause. This section adds a second
-- CLIENT company and asks the only question that matters: can either of them
-- reach the other. The operator fixture from the section above is reused for
-- the super-admin half rather than minted again.
--
-- The assertions are ordered so that each negative control lands on its own:
-- a guard removed from the project policy fails at the project assertion, one
-- removed from account fails at the account assertion, and so on. Two of them
-- are deliberately NOT about isolation -- your own rows staying visible is the
-- failure mode a too-broad clause produces, and a suite that only checked for
-- leaks would call an app that shows nobody anything a pass.
-- ============================================================================

reset role;
select set_config('request.jwt.claims', '{}', true);

insert into public.tenant (id, name, org_nr, account_type)
values ('99999999-9999-9999-9999-999999999999', 'Suite Klient AB', '556000-0099', 'sold');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        '99999999-9999-9999-9999-99999999999a', 'authenticated', 'authenticated',
        'klient2admin@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb),
       ('00000000-0000-0000-0000-000000000000',
        '99999999-9999-9999-9999-99999999999b', 'authenticated', 'authenticated',
        'klientarbetare@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);

-- tenant_id is sent explicitly on both: account has no parent to derive from,
-- and the scaffolding at the top of this file points its default at the OTHER
-- client. Same for the project below.
insert into public.account (id, role, active, tenant_id)
values ('99999999-9999-9999-9999-99999999999a', 'admin', true,
        '99999999-9999-9999-9999-999999999999'),
       ('99999999-9999-9999-9999-99999999999b', 'arbetare', true,
        '99999999-9999-9999-9999-999999999999');

-- The worker row derives its tenant from the account, so it is not passed.
insert into public.worker (id, account_id, name, email)
values ('99999999-0000-0000-0000-0000000000bb', '99999999-9999-9999-9999-99999999999b',
        'Klientarbetare', 'klientarbetare@suite.test');

insert into public.project (id, tenant_id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('99999999-0000-0000-0000-0000000000aa', '99999999-9999-9999-9999-999999999999',
        'Klientprojektet', 'Gata 99', 'Kund 99', 'Bolag AB', '556000-0099',
        'Bygg', app.stockholm_today());

-- ---- the other company's admin, looking across the line --------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

select pg_temp.ok(
  (select count(*) from public.project
    where id = '99999999-0000-0000-0000-0000000000aa') = 0,
  'TENANT.another_tenants_projects_are_invisible',
  'an admin must not see a project belonging to another company');

-- The hour log, from a third company. After the line above for the same reason.
select pg_temp.act_as('77777777-7777-7777-7777-77777777777a');
select pg_temp.ok((select count(*) from public.hour_log) = 0,
  'LOG.another_company_reads_nothing', 'another company''s admin gets no row of it');
select pg_temp.act_as((select v from fx where k = 'admin'));

-- ---- BOLAG SETTINGS: company-wide, admin-written (20261128190000) ---------
-- The first three reads name the suite's own company: they are about writing
-- and reading, and leave cross-company visibility to other_company_cannot_read.
-- Placed AFTER TENANT.another_tenants_projects_are_invisible (moved 2026-11-30):
-- these are cross-tenant reads too, and the control that makes app.in_tenant()
-- true must land on the first one it was written for, not on this block.
-- Inställningar's presets and worker counts. Everyone in the company reads the
-- row; only an admin writes it; another company sees nothing. The outsider is
-- the Suite Klient AB arbetare above -- active, so an empty read is the
-- policy's doing and not a dead account's.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
insert into public.bolag_settings
  (preset_1, preset_2, preset_3, workers_1, workers_2, workers_3, workers_4, workers_5, default_workers)
values (20, 40, 60, 2, 4, 6, 8, 10, 6)
on conflict (tenant_id) do update set
  preset_1 = excluded.preset_1, preset_2 = excluded.preset_2, preset_3 = excluded.preset_3,
  workers_1 = excluded.workers_1, workers_2 = excluded.workers_2, workers_3 = excluded.workers_3,
  workers_4 = excluded.workers_4, workers_5 = excluded.workers_5,
  default_workers = excluded.default_workers;
select pg_temp.ok(
  (select preset_1 = 20 and workers_5 = 10 and default_workers = 6 from public.bolag_settings
   where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'),
  'BOLAG.admin_writes', 'an admin saves the company''s presets and worker counts');

select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.ok(
  (select count(*) = 1 and bool_and(preset_2 = 40 and workers_3 = 6) from public.bolag_settings
   where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'),
  'BOLAG.colleague_reads', 'an arbetare in the same company reads the same values');
-- RLS filters an UPDATE it refuses to zero rows: asserted on state, not on a raise.
update public.bolag_settings set preset_1 = 99, workers_5 = 30;

select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select preset_1 = 20 and workers_5 = 10 from public.bolag_settings
   where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'),
  'BOLAG.only_admin_writes', 'an arbetare''s update changes nothing');

select pg_temp.act_as('77777777-7777-7777-7777-77777777777c');
select pg_temp.ok(
  (select count(*) = 0 from public.bolag_settings),
  'BOLAG.other_company_cannot_read', 'another company''s user sees no settings row (invariant 12)');
reset role;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- THE OTHER HALF OF THE SAME GUARD. A tenant clause that hides everything
-- would pass the assertion above and break the product; this is what tells
-- those two apart.
select pg_temp.ok(
  (select count(*) from public.project) > 0,
  'TENANT.your_own_projects_are_still_visible',
  'scoping to a tenant must not empty the tenant');

select pg_temp.ok(
  (select count(*) from public.account
    where id = '99999999-9999-9999-9999-99999999999a') = 0,
  'TENANT.another_tenants_accounts_are_invisible',
  'an admin must not see an account belonging to another company');

select pg_temp.ok(
  (select count(*) from public.worker
    where id = '99999999-0000-0000-0000-0000000000bb') = 0,
  'TENANT.another_tenants_workers_are_invisible',
  'an admin must not see a worker belonging to another company');

select pg_temp.ok(
  (select count(*) from public.tenant) = 1,
  'TENANT.you_read_only_your_own_tenant_row',
  'the tenant list is one row for a member of one tenant');

-- Writing across the line, not merely reading across it. tenant_id derives
-- from the project, so the row lands in the other company and the WITH CHECK
-- refuses it -- which is the write half of isolation and a different code path
-- from every assertion above.
select pg_temp.rejects($rej$
  insert into public.pass (project_id, work_date, start_time, end_time,
                           planned_hours, headcount, created_by)
  values ('99999999-0000-0000-0000-0000000000aa', app.stockholm_today() + 200,
          '08:00', '16:00', 7.5, 1, (select v from fx where k = 'admin'))
$rej$, 'TENANT.you_cannot_write_into_another_tenant');

-- And the other direction: their person onto OUR shift. The row is ours, so
-- every policy says yes, and only the key knows whose the person is.
savepoint their_person;
insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
values ('99999999-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 200,
        '08:00', '16:00', 7.5, 9, (select v from fx where k = 'admin'));
select pg_temp.rejects($rej$
  insert into public.tilldelning (pass_id, worker_id, source)
  values ('99999999-0000-0000-0000-0000000000a2', '99999999-0000-0000-0000-0000000000bb', 'manuell')
$rej$, 'TENANT.a_shift_takes_only_its_own_people');
rollback to savepoint their_person;
select pg_temp.ok(
  exists (select 1 from pg_constraint where conrelid = 'public.project_day'::regclass and contype = 'f' and convalidated
            and pg_get_constraintdef(oid) like 'FOREIGN KEY (ansvarig_worker_id, tenant_id) REFERENCES worker(id, tenant_id)%'),
  'TENANT.a_day_names_only_its_own_people', 'the person responsible for a day is one of the company''s');

-- ---- the VIEWS carry the tenant too ----------------------------------------
--
-- THE 34 POLICIES DO NOT REACH THESE. open_pass, my_offer and my_shift are
-- security_invoker = false -- they run as their OWNER and never meet a policy
-- at all -- which is deliberate and still right, because an arbetare cannot
-- read public.pass directly: the policy is scoped to app.leads_project, so a
-- worker reaches these rows through a view or not at all.
--
-- So the clause has to live in the view BODY, and until
-- 20260920160000_views_carry_the_tenant it did not. Measured before the fix:
-- a Bella Service arbetare read another company's project name, site address
-- and slot count straight off Oppna Pass, while the same pass read from
-- public.pass correctly returned nothing.
--
-- ASSERTED HERE BECAUSE THE SUITE HAD NO open_pass COVERAGE OF ANY KIND. Every
-- TENANT control above reads a base table, and base tables are exactly what
-- these views bypass -- which is why a green M2a could sit on top of an open
-- cross-tenant read for a day.
reset role;

-- One opening in each tenant. The foreign one is inserted as owner, because
-- the control immediately above proves an admin cannot write it themselves.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('99999999-0000-0000-0000-0000000000cc',
        '99999999-0000-0000-0000-0000000000aa', app.stockholm_today() + 210,
        '08:00', '16:00', 7.5, 1, '99999999-9999-9999-9999-99999999999a'),
       ('99999999-0000-0000-0000-0000000000cd',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 211,
        '08:00', '16:00', 7.5, 1, (select v from fx where k = 'admin'));

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

select pg_temp.ok(
  (select count(*) from public.open_pass
    where pass_id = '99999999-0000-0000-0000-0000000000cc') = 0,
  'TENANT.open_pass_hides_another_tenants_opening',
  'Oppna Pass must not offer a shift belonging to another company');

-- THE OTHER HALF, for the same reason it is spelled out above: a view body
-- that returned nothing would pass the assertion above and take Oppna Pass
-- down with it. This is what tells an isolated view from an empty one.
select pg_temp.ok(
  (select count(*) from public.open_pass
    where pass_id = '99999999-0000-0000-0000-0000000000cd') = 1,
  'TENANT.open_pass_still_shows_your_own_opening',
  'scoping the view to a tenant must not empty it');

-- ---- a shared handset crossing the line ------------------------------------
--
-- THE ONE PLACE A ROW IS SUPPOSED TO CHANGE TENANT, and until now the only
-- thing in the file that was not asserted anywhere.
--
-- Everything else about isolation says a row stays where it was born. A push
-- token is the exception, because it is not a record of work -- it is the
-- address of a handset, and a handset is a physical object that gets handed
-- over. When a phone leaves one company and is signed into at another, the row
-- has to follow it or that company's notifications keep arriving on a stranger's
-- screen.
--
-- register_push_token() carries `tenant_id = excluded.tenant_id` in its ON
-- CONFLICT for exactly this. Without that line the upsert moves account_id and
-- leaves tenant_id behind, and the composite foreign key -- (account_id,
-- tenant_id) references account (id, tenant_id), deferrable INITIALLY IMMEDIATE
-- -- refuses the whole statement at statement end. So the failure is a refusal
-- rather than a wrong row, and accepts() is what states it.
--
-- The push block earlier in this file cannot test this: it runs before the
-- second tenant exists, and both its workers are in the same tenancy. Moving a
-- handset between two accounts of ONE company was always going to pass,
-- with or without the line.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select public.register_push_token('device-token-crosses', 'ios');
reset role;

select pg_temp.ok(
  (select tenant_id from public.push_token where token = 'device-token-crosses')
    = (select tenant_id from public.account where id = (select v from fx where k = 'w1')),
  'PUSH.starts_in_the_first_owners_tenant',
  'the handset did not land in the tenancy of whoever registered it');

-- The other company signs in on the same physical phone.
set local role authenticated;
select pg_temp.act_as('99999999-9999-9999-9999-99999999999b');
select pg_temp.accepts($acc$
  select public.register_push_token('device-token-crosses', 'android')
$acc$, 'PUSH.a_handset_can_cross_tenants');
reset role;

select pg_temp.ok(
  (select account_id from public.push_token where token = 'device-token-crosses')
    = '99999999-9999-9999-9999-99999999999b'
  and (select tenant_id from public.push_token where token = 'device-token-crosses')
    = '99999999-9999-9999-9999-999999999999',
  'PUSH.the_tenant_moves_with_the_handset',
  'the handset changed owner but stayed in the old company''s tenancy');

-- THE ROLE IS PUT BACK THE WAY IT WAS FOUND. The two reads above run as the
-- session user because push_token carries no grant to `authenticated` at all
-- -- deliberately, it is written only through its two SECURITY DEFINER
-- functions -- and `reset role` is the only way to see the row. But the
-- operator section below opens with act_as() and no `set local role`, so it
-- inherits whatever is in effect here: left as the session user it bypasses
-- RLS entirely and SUPER.entering_narrows_to_that_tenant fails on a superuser
-- who was never narrowed by anything. Which is exactly what it did.
set local role authenticated;

-- ---- the operator, before and after entering -------------------------------
select pg_temp.act_as('66666666-6666-6666-6666-66666666666a');

select pg_temp.ok(
  (select count(distinct tenant_id) from public.project) >= 2,
  'SUPER.sees_every_tenant_until_they_enter_one',
  'a super admin who has not entered a tenancy sees them all');

select public.enter_tenant('99999999-9999-9999-9999-999999999999');

select pg_temp.ok(
  (select count(*) from public.project
    where tenant_id <> '99999999-9999-9999-9999-999999999999') = 0
  and (select count(*) from public.project) > 0,
  'SUPER.entering_narrows_to_that_tenant',
  'entering a tenancy must narrow the database, not only the screen');

-- Their own account row is in a THIRD tenancy and must still be readable, or
-- the app cannot tell them who they are while they are inside a client.
select pg_temp.ok(
  (select count(*) from public.account
    where id = '66666666-6666-6666-6666-66666666666a') = 1,
  'SUPER.can_still_read_their_own_account_while_acting',
  'your own account row is yours whatever tenancy you are standing in');

select public.exit_tenant();

select pg_temp.ok(
  (select count(distinct tenant_id) from public.project) >= 2,
  'SUPER.leaving_restores_the_view',
  'leaving must put the operator back above the tenancies');

-- Nobody else may enter anything, whatever else they can do.
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($rej$
  select public.enter_tenant('99999999-9999-9999-9999-999999999999')
$rej$, 'SUPER.only_a_super_admin_can_enter');

reset role;


-- ============================================================================
-- EXPIRY -- a demo that has run out is shut, and can still be told why
--
-- tenant.expires_at was carried from M1 and read by nothing: the operator's
-- list printed "Går ut" and the customer went on working past the date. M3
-- enforces it in app.current_tenant_id(), which is the one place all 34
-- policies narrow through -- so the whole database closes at once rather than
-- table by table.
--
-- Three things have to be true at the same time, and only the first is
-- obvious. It must SHUT (nothing readable). It must not shut anybody whose
-- date has not arrived, or the clause is testing the column's existence rather
-- than the date in it. And a shut tenancy must still be able to find out WHY,
-- because an app that has silently emptied is indistinguishable from a broken
-- one -- that is what public.tenant_status() is for, and it is the only thing
-- in this file that deliberately answers from outside the isolation.
-- ============================================================================

reset role;
select set_config('request.jwt.claims', '{}', true);

-- account_type 'demo' is the one that MUST carry a date -- M1's check
-- constraint says so -- which makes it the honest fixture for this.
insert into public.tenant (id, name, org_nr, account_type, expires_at)
values ('88888888-8888-8888-8888-888888888888', 'Suite Utgangen AB', '556000-0088',
        'demo', now() - interval '1 day');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        '88888888-8888-8888-8888-88888888888a', 'authenticated', 'authenticated',
        'utgangen@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);

insert into public.account (id, role, active, tenant_id)
values ('88888888-8888-8888-8888-88888888888a', 'admin', true,
        '88888888-8888-8888-8888-888888888888');

insert into public.project (id, tenant_id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('88888888-0000-0000-0000-0000000000aa', '88888888-8888-8888-8888-888888888888',
        'Utgangna projektet', 'Gata 88', 'Kund 88', 'Bolag AB', '556000-0088',
        'Bygg', app.stockholm_today());

-- ---- their own admin, the morning after --------------------------------
set local role authenticated;
select pg_temp.act_as('88888888-8888-8888-8888-88888888888a');

-- Not "their project is invisible" -- EVERY project is. current_tenant_id()
-- returns NULL, in_tenant() coalesces that to false, and there is no row in
-- any tenancy this account can now reach.
select pg_temp.ok(
  (select count(*) from public.project) = 0,
  'EXPIRY.an_expired_tenancy_is_shut',
  'a tenancy past its date reads nothing, including its own');

-- The claim the migration header makes, asserted rather than assumed: M2a
-- hoisted `id = auth.uid()` outside the tenant clause, so the app can still
-- tell them who they are while telling them they are out. Without this the
-- lockout screen would not know whose name to put on it.
select pg_temp.ok(
  (select count(*) from public.account
    where id = '88888888-8888-8888-8888-88888888888a') = 1,
  'EXPIRY.you_can_still_be_told_who_you_are',
  'your own account row is yours even when your company has run out');

-- The way out of an empty screen. public.tenant is closed to them like
-- everything else, so this is the only route to the sentence the app owes
-- them.
select pg_temp.ok(
  (select expired from public.tenant_status()) is true,
  'EXPIRY.it_can_still_be_told_why',
  'a shut tenancy must be able to learn that it is shut, not merely be empty');

-- ---- a date that has not arrived is not a lockout --------------------------
--
-- Without this, a clause that closed every tenancy carrying a date at all --
-- which is every demo the product has ever sold -- would pass everything
-- above.
reset role;
update public.tenant set expires_at = now() + interval '7 days'
where id = '99999999-9999-9999-9999-999999999999';

set local role authenticated;
select pg_temp.act_as('99999999-9999-9999-9999-99999999999a');

select pg_temp.ok(
  (select count(*) from public.project
    where id = '99999999-0000-0000-0000-0000000000aa') = 1,
  'EXPIRY.a_date_in_the_future_is_not_a_lockout',
  'a demo with time left on it is an ordinary tenancy');

reset role;
update public.tenant set expires_at = null
where id = '99999999-9999-9999-9999-999999999999';

-- ---- the operator is exempt, on purpose ------------------------------------
--
-- The sentence the customer reads says to contact us. An operator who cannot
-- get in to renew them, or to see what they have, makes that instruction
-- impossible to follow -- so the expiry sits only on the branch that reads the
-- caller's OWN tenancy, and never on the one they entered.
set local role authenticated;
select pg_temp.act_as('66666666-6666-6666-6666-66666666666a');
select public.enter_tenant('88888888-8888-8888-8888-888888888888');

select pg_temp.ok(
  (select count(*) from public.project
    where tenant_id = '88888888-8888-8888-8888-888888888888') = 1,
  'EXPIRY.the_operator_can_still_get_in',
  'expiry closes a tenancy to its own people, not to the people it contacts');

select public.exit_tenant();
reset role;


-- ============================================================================
-- PUSH -- the notification dispatch
--
-- The dispatch itself cannot be asserted from here: net.http_post enqueues,
-- delivery happens in a background worker outside this transaction, and every
-- run is rolled back. What IS assertable is the part that decides WHO gets
-- told and WHETHER, which is where the judgement lives -- the HTTP call is
-- plumbing underneath it.
-- ============================================================================
reset role;

-- Far enough out that nothing else in the suite holds these workers that day.
-- Invariant 2 compares real timestamps, so a collision here would fail as an
-- overlap and say nothing about push.
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('7b000000-0000-0000-0000-00000000000a',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 300,
        '08:00', '16:00', 7.5, 4, (select v from fx where k = 'admin')),
       ('7b000000-0000-0000-0000-00000000000b',
        'aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() + 301,
        '08:00', '16:00', 7.5, 4, (select v from fx where k = 'admin'));

-- SOMEBODY ELSE PUTTING A WORKER ON A SHIFT TELLS THEM.
insert into public.tilldelning (pass_id, worker_id, source, work_date)
values ('7b000000-0000-0000-0000-00000000000a',
        (select id from public.worker where account_id = (select v from fx where k = 'w1')),
        'manuell', app.stockholm_today() + 300);

select pg_temp.ok(
  exists (select 1 from public.notification n
           where n.account_id = (select v from fx where k = 'w1')
             and n.kind = 'shift_offered'
             and n.payload ->> 'pass_id' = '7b000000-0000-0000-0000-00000000000a'),
  'PUSH.a_placed_worker_is_told',
  'a worker placed by somebody else gets a shift_offered notification');

-- AND IT GOES TO THE RIGHT TENANCY -- derived from the recipient, never the
-- writer. This is the push side of TENANT.notification_follows_the_recipient:
-- the trigger passes no tenant_id at all and lets the parent rule fill it.
select pg_temp.ok(
  (select n.tenant_id from public.notification n
    where n.account_id = (select v from fx where k = 'w1')
      and n.payload ->> 'pass_id' = '7b000000-0000-0000-0000-00000000000a')
  = (select a.tenant_id from public.account a
      where a.id = (select v from fx where k = 'w1')),
  'PUSH.the_notification_belongs_to_the_worker_told');

-- BOOKING YOURSELF DOES NOT. 'oppen' is the worker tapping Boka Pass; they
-- watched the screen confirm it a moment ago and do not need their own phone
-- to announce it back to them.
insert into public.tilldelning (pass_id, worker_id, source, work_date)
values ('7b000000-0000-0000-0000-00000000000b',
        (select id from public.worker where account_id = (select v from fx where k = 'w2')),
        'oppen', app.stockholm_today() + 301);

select pg_temp.ok(
  not exists (select 1 from public.notification n
               where n.account_id = (select v from fx where k = 'w2')
                 and n.kind = 'shift_offered'
                 and n.payload ->> 'pass_id' = '7b000000-0000-0000-0000-00000000000b'),
  'PUSH.self_booking_is_not_announced',
  'a worker who booked themselves is not told they were given a pass');

-- ============================================================================
-- ANALYTICS -- write-only from the app, read only by the operator.
--
-- Every row here is on '/suite-analys', a path no screen has, so the operator's
-- aggregates below can be hand-computed whatever the live table already holds.
--
--   w1 (this client, arbetare)   exits of 1000 and 3000 ms, two taps
--   klientarbetare (the other)   one exit of 6000 ms
--
--   across every company:  3 visits, avg (1000+3000+6000)/3 = 3333, median 3000
--   this company only:     2 visits, avg 2000, median 2000
--   taps: (x 10 of 100, y 10+0 of 200)   -> column 2,  row 1
--         (x 99 of 100, y 150+200 of 200) -> column 19, row 35
-- ============================================================================

reset role;
select set_config('request.jwt.claims', '{}', true);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));

select pg_temp.accepts($acc$
  insert into public.analytics_event (role, kind, screen, visit_id, client_at, duration_ms)
  values ('arbetare', 'screen_exit', '/suite-analys', gen_random_uuid(), now(), 1000),
         ('arbetare', 'screen_exit', '/suite-analys', gen_random_uuid(), now(), 3000)
$acc$, 'ANALYTICS.a_worker_files_their_own_time');

select pg_temp.accepts($acc$
  insert into public.analytics_event (role, kind, screen, visit_id, client_at,
                                      element, x, y, vw, vh, scroll_y)
  values ('arbetare', 'tap', '/suite-analys', gen_random_uuid(), now(),
          'button:stampla-in', 10, 10, 100, 200, 0),
         ('arbetare', 'tap', '/suite-analys', gen_random_uuid(), now(),
          'button', 99, 150, 100, 200, 200)
$acc$, 'ANALYTICS.a_worker_files_their_taps');

-- The role on the row is the one the database says you hold. A worker filing
-- an admin's time would put their minutes in the owner's average.
select pg_temp.rejects($rej$
  insert into public.analytics_event (role, kind, screen, visit_id, client_at, duration_ms)
  values ('admin', 'screen_exit', '/suite-analys', gen_random_uuid(), now(), 5)
$rej$, 'ANALYTICS.no_filing_as_another_role');

-- Invariant 12, on a table with no parent: the tenancy is the caller's own.
select pg_temp.rejects($rej$
  insert into public.analytics_event (tenant_id, role, kind, screen, visit_id, client_at, duration_ms)
  values ('99999999-9999-9999-9999-999999999999', 'arbetare', 'screen_exit',
          '/suite-analys', gen_random_uuid(), now(), 5)
$rej$, 'ANALYTICS.no_filing_into_another_tenant');

-- A tap names a kind of element, never its text: the labels in this app are
-- people's and projects' names.
select pg_temp.rejects($rej$
  insert into public.analytics_event (role, kind, screen, visit_id, client_at,
                                      element, x, y, vw, vh, scroll_y)
  values ('arbetare', 'tap', '/suite-analys', gen_random_uuid(), now(),
          'Bo T123', 1, 1, 100, 200, 0)
$rej$, 'ANALYTICS.no_text_in_an_element');

select pg_temp.act_as('99999999-9999-9999-9999-99999999999b');
insert into public.analytics_event (role, kind, screen, visit_id, client_at, duration_ms)
values ('arbetare', 'screen_exit', '/suite-analys', gen_random_uuid(), now(), 6000);

-- NOBODY READS THE RAW ROWS, the company's own admin included.
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($rej$ select count(*) from public.analytics_event $rej$,
  'ANALYTICS.raw_rows_are_unreadable');

select pg_temp.rejects($rej$
  select * from public.analytics_screen_times(now() - interval '1 hour', now() + interval '1 hour')
$rej$, 'ANALYTICS.stats_are_the_operators_only');

select pg_temp.rejects($rej$
  select * from public.analytics_taps('/suite-analys', 'arbetare',
                                      now() - interval '1 hour', now() + interval '1 hour')
$rej$, 'ANALYTICS.taps_are_the_operators_only');

-- ---- the operator ------------------------------------------------------------
select pg_temp.act_as('66666666-6666-6666-6666-66666666666a');

-- Files nothing: the operator is not a user of the product.
select pg_temp.rejects($rej$
  insert into public.analytics_event (role, kind, screen, visit_id, client_at, duration_ms)
  values ('admin', 'screen_exit', '/suite-analys', gen_random_uuid(), now(), 5)
$rej$, 'ANALYTICS.the_operator_files_nothing');

select pg_temp.ok(
  (select (s.visits, s.avg_ms, s.median_ms, s.taps) = (3::bigint, 3333, 3000, 2::bigint)
     from public.analytics_screen_times(now() - interval '1 hour', now() + interval '1 hour') s
    where s.screen = '/suite-analys' and s.role = 'arbetare'),
  'ANALYTICS.the_operator_sees_every_company',
  'three visits across two companies: avg 3333, median 3000, two taps');

select pg_temp.ok(
  (select (s.visits, s.avg_ms, s.median_ms) = (2::bigint, 2000, 2000)
     from public.analytics_screen_times(now() - interval '1 hour', now() + interval '1 hour',
                                        (select tenant_id from public.account
                                          where id = (select v from fx where k = 'w1'))) s
    where s.screen = '/suite-analys' and s.role = 'arbetare'),
  'ANALYTICS.one_company_when_asked',
  'narrowed to w1''s company: two visits, avg 2000, median 2000');

select pg_temp.ok(
  (select array_agg(array[t.x_bin, t.y_bin, t.taps::integer] order by t.x_bin)
     from public.analytics_taps('/suite-analys', 'arbetare',
                                now() - interval '1 hour', now() + interval '1 hour') t)
  = array[array[2, 1, 1], array[19, 35, 1]],
  'ANALYTICS.taps_are_binned',
  'column 2 row 1, and column 19 row 35');

reset role;
select set_config('request.jwt.claims', '{}', true);

-- ============================================================================
-- BRANDING -- each company on its own Arbetsdagbok, and its faces kept inside it.
--
-- The fixture tenancy is Bella's own id (see the top of this file), so the row
-- the migration seeded is the one edited here -- rolled back like everything
-- else. The second client (99999999...) has no branding row at all.
-- ============================================================================

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

update public.tenant_branding set phone = '070-111 22 33'
 where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164';
select pg_temp.ok(
  (select phone from public.tenant_branding
    where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164') = '070-111 22 33',
  'BRANDING.admin_edits_their_own',
  'the company''s admin must be able to change its details');

-- An UPDATE refused by RLS filters to zero rows; it does not raise. So the
-- assertion is on the value afterwards, read as the owner.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
update public.tenant_branding set phone = '000'
 where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164';
reset role;
select pg_temp.ok(
  (select phone from public.tenant_branding
    where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164') = '070-111 22 33',
  'BRANDING.a_leader_cannot_edit',
  'an arbetsledare reads the branding but does not change it');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.ok(
  (select count(*) from public.tenant_branding) = 0,
  'BRANDING.an_arbetare_reads_nothing');

select pg_temp.act_as('99999999-9999-9999-9999-99999999999a');
select pg_temp.ok(
  (select count(*) from public.tenant_branding
    where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164') = 0,
  'BRANDING.another_company_cannot_read',
  'one company''s admin must not see another''s details');

select pg_temp.rejects($rej$
  insert into public.tenant_branding (tenant_id, address, contact_name, phone)
  values ('66666666-6666-6666-6666-666666666666', 'Gata 1', 'Någon', '070')
$rej$, 'BRANDING.another_company_cannot_write');

select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($rej$
  update public.tenant_branding
     set logo_path = '99999999-9999-9999-9999-999999999999/logo.png'
   where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'
$rej$, 'BRANDING.logo_is_its_own');

-- ---- the document refuses without a sender ----------------------------------
-- The second client has a project and no branding. Its admin's generation must
-- fail on THAT, not on the shifts it also lacks -- so the message is checked,
-- and then filled in, the same insert must get past it to the next refusal.
select pg_temp.act_as('99999999-9999-9999-9999-99999999999a');
do $$
begin
  insert into public.arbetsdagbok (project_id, covered)
  values ('99999999-0000-0000-0000-0000000000aa',
          daterange(app.stockholm_today(), app.stockholm_today() + 1));
  perform pg_temp.ok(false, 'BRANDING.no_document_without_the_senders_details', 'generation was accepted');
exception when others then
  if sqlerrm like 'ASSERT_FAIL:%' then raise; end if;
  perform pg_temp.ok(sqlerrm like '%own details are incomplete%',
    'BRANDING.no_document_without_the_senders_details',
    'refused for the wrong reason: ' || sqlerrm);
end $$;

insert into public.tenant_branding (address, contact_name, phone)
values ('Gata 99', 'Klientkontakt', '070-999');

do $$
begin
  insert into public.arbetsdagbok (project_id, covered)
  values ('99999999-0000-0000-0000-0000000000aa',
          daterange(app.stockholm_today(), app.stockholm_today() + 1));
exception when others then
  if sqlerrm like 'ASSERT_FAIL:%' then raise; end if;
  perform pg_temp.ok(sqlerrm not like '%own details are incomplete%',
    'BRANDING.the_senders_details_are_enough',
    'still refused for the sender after the details were filled in: ' || sqlerrm);
end $$;

-- ---- the logo's bucket ---------------------------------------------------------
-- logo.JPG, not .png: the fixture tenancy is Bella's own id, and Bella's real
-- logo already lives at <bella>/logo.png -- a second insert of that name
-- collides with the real file, which is a refusal this assertion must not
-- mistake for, or be mistaken as, the policy.
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.accepts($acc$
  insert into storage.objects (bucket_id, name, owner)
  values ('branding', '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164/logo.jpg',
          (select v from fx where k = 'admin'))
$acc$, 'BRANDING.logo_upload_own');

select pg_temp.rejects($rej$
  insert into storage.objects (bucket_id, name, owner)
  values ('branding', '99999999-9999-9999-9999-999999999999/logo.png',
          (select v from fx where k = 'admin'))
$rej$, 'BRANDING.logo_upload_foreign_rejected');

select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.ok(
  (select count(*) from storage.objects where bucket_id = 'branding') = 0,
  'BRANDING.logo_not_for_arbetare');

select pg_temp.act_as('99999999-9999-9999-9999-99999999999a');
select pg_temp.ok(
  (select count(*) from storage.objects
    where bucket_id = 'branding' and name like '2f9a6d15-%') = 0,
  'BRANDING.logo_not_across_companies');

-- ---- the faces, inside their company ---------------------------------------------
-- w1's face was put up in the KONTO section. The second client's admin is an
-- admin -- which used to be the whole test.
select pg_temp.ok(
  (select count(*) from storage.objects
    where bucket_id = 'avatars'
      and name like (select v from fx where k = 'w1')::text || '/%') = 0,
  'AVATAR.another_company_admin_cannot_read',
  'an admin of one company must not see a face from another');

select pg_temp.rejects($rej$
  insert into storage.objects (bucket_id, name, owner)
  values ('avatars', (select v from fx where k = 'w1')::text || '/planted.webp',
          '99999999-9999-9999-9999-99999999999a')
$rej$, 'AVATAR.another_company_admin_cannot_write');

reset role;
select set_config('request.jwt.claims', '{}', true);

-- ---- Tjänster: optional, never blank ------------------------------------------
-- Skapa ett projekt no longer asks for it (20261001100000), so a project with
-- no services line must go in. A line of spaces must still not: absent is a
-- fact, blank is a mistake.
select pg_temp.accepts($$
  insert into public.project (name, site_address, bestallare_address, bestallare_bolag,
                              bestallare_orgnr, start_date, tenant_id)
  select 'Utan tjänster', 'Sitegatan 9', 'Kundgatan 9', 'Kund AB', '556788-2369',
         current_date, tenant_id
  from public.project where id = 'aaaaaaaa-0000-0000-0000-00000000000a'
$$, 'PROJECT.services_optional');

select pg_temp.rejects($$
  insert into public.project (name, site_address, bestallare_address, bestallare_bolag,
                              bestallare_orgnr, services, start_date, tenant_id)
  select 'Tomma tjänster', 'Sitegatan 9', 'Kundgatan 9', 'Kund AB', '556788-2369',
         '   ', current_date, tenant_id
  from public.project where id = 'aaaaaaaa-0000-0000-0000-00000000000a'
$$, 'PROJECT.services_never_blank');

-- ============================================================================
-- THE GATE READS THE PLANNED TIMES; BEKRÄFTA IS ONE TRANSACTION (20261006120000)
--
-- Its own project, so nothing above can share its days. D is YESTERDAY, so a
-- correction that runs it overnight ends tonight -- still ahead of now(); F is
-- a fortnight ahead and not started. Nobody works D: w3 already holds shifts
-- yesterday and today, and an overnight correction would collide with them
-- (invariant 2) before the gate was ever asked. w3 works F; leaderA leads.
-- ============================================================================
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('f1f1f1f1-0000-0000-0000-00000000000f', 'Planerad Tid', 'Gata 61', 'Kund 61',
        'Bolag AB', '556000-0000', 'Bygg', app.stockholm_today() - 40);
insert into public.project_leader (project_id, account_id)
select 'f1f1f1f1-0000-0000-0000-00000000000f'::uuid, v from fx where k = 'leaderA';

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('f1f1f1f1-0000-0000-0000-0000000000a1', 'f1f1f1f1-0000-0000-0000-00000000000f',
        app.stockholm_today() - 1, '10:00', '11:30', 1.00, 1,
        (select v from fx where k = 'admin'));

-- The plan is what the pass was made with, whatever the caller says it was.
select pg_temp.accepts($$
  insert into public.pass (id, project_id, work_date, start_time, end_time,
                           start_time_original, end_time_original,
                           planned_hours, headcount, created_by)
  values ('f1f1f1f1-0000-0000-0000-0000000000a2', 'f1f1f1f1-0000-0000-0000-00000000000f',
          app.stockholm_today() + 15, '07:00', '16:00', '01:00', '02:00', 8.50, 1,
          (select v from fx where k = 'admin'))
$$, 'ORIGINAL.set_on_insert.accepted');
select pg_temp.ok(
  (select start_time_original = '07:00' and end_time_original = '16:00'
   from public.pass where id = 'f1f1f1f1-0000-0000-0000-0000000000a2'),
  'ORIGINAL.set_on_insert', 'a new pass''s planned times are its own, not what the caller sent');

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select p.id, w.id, 'manuell', p.work_date
from public.pass p, public.worker w join fx on fx.v = w.account_id
where fx.k = 'w3'
  and p.id = 'f1f1f1f1-0000-0000-0000-0000000000a2';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- Before the shift starts an edit is a reschedule: the plan moves with it.
update public.pass set end_time = '12:00' where id = 'f1f1f1f1-0000-0000-0000-0000000000a2';
select pg_temp.ok(
  (select end_time_original = '12:00' from public.pass
   where id = 'f1f1f1f1-0000-0000-0000-0000000000a2'),
  'ORIGINAL.follows_before_start', 'rescheduling a shift that has not started moves its plan');

-- From its start on, an edit is a correction: the plan stays.
update public.pass set end_time = '12:00' where id = 'f1f1f1f1-0000-0000-0000-0000000000a1';
select pg_temp.ok(
  (select end_time = '12:00' and end_time_original = '11:30' from public.pass
   where id = 'f1f1f1f1-0000-0000-0000-0000000000a1'),
  'ORIGINAL.frozen_once_started', 'correcting a shift that has started leaves its plan where it was');

select pg_temp.rejects($$
  update public.pass set end_time_original = '05:00'
  where id = 'f1f1f1f1-0000-0000-0000-0000000000a1'
$$, 'ORIGINAL.not_writable');

-- A REFUSED CONFIRMATION WRITES NOTHING. F has not happened, so the gate
-- refuses -- and the time correction and the hours sent with it must not
-- have landed either. That partial save is the bug this replaced.
select pg_temp.act_as((select v from fx where k = 'leaderA'));
do $$
begin
  perform public.confirm_day(
    'f1f1f1f1-0000-0000-0000-00000000000f', app.stockholm_today() + 15, 'Planerat',
    (select jsonb_agg(jsonb_build_object(
       'tilldelning_id', t.id, 'pass_id', t.pass_id, 'start_time', '07:00',
       'end_time', '13:00', 'hours', 5, 'late', true, 'move_times', true))
     from public.tilldelning t
     where t.pass_id = 'f1f1f1f1-0000-0000-0000-0000000000a2' and t.source = 'manuell'));
exception when others then null;
end $$;
select pg_temp.ok(
  (select p.end_time = '12:00'
          and (select t.confirmed_hours is null from public.tilldelning t
               where t.pass_id = p.id and t.source = 'manuell')
   from public.pass p where p.id = 'f1f1f1f1-0000-0000-0000-0000000000a2'),
  'CONFIRM.refusal_writes_nothing',
  'a refused Bekräfta leaves the shift''s times and the hours as they were');

-- THE REPRODUCTION. D was planned to end 11:30 yesterday. The leader corrects
-- the pass to 23:59-23:58 -- a shift that now runs overnight and ends tonight
-- at 23:58 -- and confirms. Measured against the correction the day is "not
-- over yet"; measured against the plan it is long over, and confirms.
-- (Only the two minutes before midnight could make the correction past too.)
update public.pass set start_time = '23:59', end_time = '23:58'
where id = 'f1f1f1f1-0000-0000-0000-0000000000a1';
select pg_temp.accepts($$
  select public.confirm_day(
    'f1f1f1f1-0000-0000-0000-00000000000f', app.stockholm_today() - 1, 'Göt plattan', '[]'::jsonb)
$$, 'CONFIRM.original_end_is_the_gate');

reset role;
select pg_temp.ok(
  (select pd.stage = 'leader_confirmed' and p.end_time = '23:58' and p.end_time_original = '11:30'
   from public.project_day pd
   join public.pass p on p.id = 'f1f1f1f1-0000-0000-0000-0000000000a1'
   where pd.project_id = 'f1f1f1f1-0000-0000-0000-00000000000f'
     and pd.work_date = app.stockholm_today() - 1),
  'CONFIRM.correction_and_confirmation_both_land',
  'the day is confirmed, the correction is on the pass, and the plan is untouched');

-- ============================================================================
-- LUNCH: STAMP EVENTS (20261006130000)
--
-- w3 on the 'Planerad Tid' project, sixteen days out (stamp() has no date
-- window -- the soft clocking window is the browser's), pressing the whole
-- sequence. Then a past day with stamped times and a stamped break, surveyed.
-- ============================================================================
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('f1f1f1f1-0000-0000-0000-0000000000a3', 'f1f1f1f1-0000-0000-0000-00000000000f',
        app.stockholm_today() + 16, '07:00', '16:00', 8.50, 1,
        (select v from fx where k = 'admin'));
insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'f1f1f1f1-0000-0000-0000-0000000000b3', 'f1f1f1f1-0000-0000-0000-0000000000a3',
       w.id, 'manuell', app.stockholm_today() + 16
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w3'));

select pg_temp.rejects($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_start')
$$, 'STAMP.lunch_needs_in');

select pg_temp.accepts($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'in')
$$, 'STAMP.in_accepted');

-- Somebody else's shift is not theirs to press on, at any step.
select pg_temp.act_as((select v from fx where k = 'w2'));
select pg_temp.rejects($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_start')
$$, 'STAMP.not_someone_elses');
select pg_temp.act_as((select v from fx where k = 'w3'));

-- Held twice: here, and by tg_clock_evidence refusing a worker's second
-- clock_in. Asserted for the record; invariant 3's controls cover the trigger.
select pg_temp.rejects($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'in')
$$, 'STAMP.in_once');

select pg_temp.rejects($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_end')
$$, 'STAMP.lunch_end_needs_start');

select pg_temp.accepts($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_start')
$$, 'STAMP.lunch_start_accepted');
select pg_temp.rejects($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_start')
$$, 'STAMP.one_break_at_a_time');

-- A second break is allowed (owner, 2026-10-06).
select pg_temp.accepts($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_end')
$$, 'STAMP.lunch_end_accepted');
select pg_temp.accepts($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_start')
$$, 'STAMP.second_break');

-- Stämpla Ut on a break closes the break at the same instant.
select pg_temp.accepts($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'out')
$$, 'STAMP.out_accepted');

reset role;
select pg_temp.ok(
  (select string_agg(kind::text, ',' order by at, id) = 'in,lunch_start,lunch_end,lunch_start,lunch_end,out'
          and (select max(at) filter (where kind = 'lunch_end') = max(at) filter (where kind = 'out')
               from public.stamp_event where tilldelning_id = 'f1f1f1f1-0000-0000-0000-0000000000b3')
   from public.stamp_event where tilldelning_id = 'f1f1f1f1-0000-0000-0000-0000000000b3')
  and (select clock_out is not null from public.tilldelning
       where id = 'f1f1f1f1-0000-0000-0000-0000000000b3'),
  'STAMP.out_ends_the_break',
  'stamping out on a break ends the break at the same instant, then stamps out');

select pg_temp.ok(
  (select bool_and(e.tenant_id = t.tenant_id)
   from public.stamp_event e join public.tilldelning t on t.id = e.tilldelning_id
   where e.tilldelning_id = 'f1f1f1f1-0000-0000-0000-0000000000b3'),
  'STAMP.tenant_from_parent', 'a stamp belongs to its assignment''s company');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w3'));
select pg_temp.rejects($$
  select public.stamp('f1f1f1f1-0000-0000-0000-0000000000b3', 'lunch_start')
$$, 'STAMP.nothing_after_out');

-- Invariant 3: evidence is not edited or removed -- not even by the owner role.
reset role;
select pg_temp.rejects($$
  update public.stamp_event set at = at - interval '1 hour'
  where tilldelning_id = 'f1f1f1f1-0000-0000-0000-0000000000b3'
$$, 'STAMP.append_only_update');
select pg_temp.rejects($$
  delete from public.stamp_event where tilldelning_id = 'f1f1f1f1-0000-0000-0000-0000000000b3'
$$, 'STAMP.append_only_delete');

-- THE BRISTSURVEY SUBTRACTS STAMPED BREAKS. Four days ago: w3 stamped
-- 07:00-16:00 with a break 12:00-12:45. By hand: 9 h - 0.75 h = 8.25 h.
-- No leader confirmed the day; the admin surveys it.
select pg_temp.act_as((select v from fx where k = 'admin'));   -- staff: the stamps keep their times
insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('f1f1f1f1-0000-0000-0000-0000000000a4', 'f1f1f1f1-0000-0000-0000-00000000000f',
        app.stockholm_today() - 4, '07:00', '16:00', 8.50, 1,
        (select v from fx where k = 'admin'));
insert into public.tilldelning (id, pass_id, worker_id, source, work_date, clock_in, clock_out)
select 'f1f1f1f1-0000-0000-0000-0000000000b4', 'f1f1f1f1-0000-0000-0000-0000000000a4',
       w.id, 'manuell', app.stockholm_today() - 4,
       ((app.stockholm_today() - 4) + time '07:00') at time zone 'Europe/Stockholm',
       ((app.stockholm_today() - 4) + time '16:00') at time zone 'Europe/Stockholm'
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w3';
insert into public.stamp_event (tilldelning_id, kind, at) values
  ('f1f1f1f1-0000-0000-0000-0000000000b4', 'lunch_start',
   ((app.stockholm_today() - 4) + time '12:00') at time zone 'Europe/Stockholm'),
  ('f1f1f1f1-0000-0000-0000-0000000000b4', 'lunch_end',
   ((app.stockholm_today() - 4) + time '12:45') at time zone 'Europe/Stockholm');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.accepts($$
  select public.complete_bristsurvey('f1f1f1f1-0000-0000-0000-00000000000f',
                                     app.stockholm_today() - 4, 'Lunchen drogs av')
$$, 'BRIST.lunch_survey_accepted');

reset role;
select pg_temp.ok(
  (select confirmed_hours = 8.25 from public.tilldelning
   where id = 'f1f1f1f1-0000-0000-0000-0000000000b4'),
  'BRIST.lunch_subtracted',
  'the survey files the clock span less the stamped break: 9 h - 45 min = 8,25 h');


-- ============================================================================
-- NOTISER (20261006140000)
--
-- Two for w1, one for w2. w1 reads only its own, through my_notification,
-- with the project's name beside it; marks one, then all; can change nothing
-- else about a notification and cannot un-read one; and w2's stays unread.
-- ============================================================================
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into public.notification (id, account_id, kind, payload) values
  ('f2f2f2f2-0000-0000-0000-0000000000a1', (select v from fx where k = 'w1'), 'shift_deleted',
   jsonb_build_object('project_id', 'aaaaaaaa-0000-0000-0000-00000000000a',
                      'work_date', app.stockholm_today() + 3, 'pass_id', gen_random_uuid())),
  ('f2f2f2f2-0000-0000-0000-0000000000a2', (select v from fx where k = 'w1'), 'pass_closed',
   jsonb_build_object('project_id', 'aaaaaaaa-0000-0000-0000-00000000000a',
                      'work_date', app.stockholm_today(), 'pass_id', gen_random_uuid(), 'hours', 4)),
  ('f2f2f2f2-0000-0000-0000-0000000000b1', (select v from fx where k = 'w2'), 'shift_deleted',
   jsonb_build_object('project_id', 'aaaaaaaa-0000-0000-0000-00000000000a',
                      'work_date', app.stockholm_today() + 3, 'pass_id', gen_random_uuid()));

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));

select pg_temp.ok(
  (select count(*) filter (where id = 'f2f2f2f2-0000-0000-0000-0000000000b1') = 0
          and count(*) filter (where id in ('f2f2f2f2-0000-0000-0000-0000000000a1',
                                            'f2f2f2f2-0000-0000-0000-0000000000a2')) = 2
          and bool_and(project_name is not null)
                filter (where id in ('f2f2f2f2-0000-0000-0000-0000000000a1',
                                     'f2f2f2f2-0000-0000-0000-0000000000a2'))
   from public.my_notification),
  'NOTIS.view_is_own',
  'my_notification holds the caller''s own notifications, named, and nobody else''s');

select pg_temp.rejects($$
  update public.notification set payload = '{}'::jsonb
  where id = 'f2f2f2f2-0000-0000-0000-0000000000a1'
$$, 'NOTIS.only_read_at');

select pg_temp.accepts($$
  select public.mark_notifications_read(array['f2f2f2f2-0000-0000-0000-0000000000a1'::uuid])
$$, 'NOTIS.mark_one_accepted');
select pg_temp.ok(
  (select read_at is not null from public.my_notification where id = 'f2f2f2f2-0000-0000-0000-0000000000a1')
  and (select read_at is null from public.my_notification where id = 'f2f2f2f2-0000-0000-0000-0000000000a2'),
  'NOTIS.mark_one', 'a tap marks that one notification and no other');

select pg_temp.rejects($$
  update public.notification set read_at = null
  where id = 'f2f2f2f2-0000-0000-0000-0000000000a1'
$$, 'NOTIS.no_unreading');

select pg_temp.accepts($$
  select public.mark_notifications_read()
$$, 'NOTIS.mark_all_accepted');

reset role;
select pg_temp.ok(
  (select read_at is not null from public.notification where id = 'f2f2f2f2-0000-0000-0000-0000000000a2')
  and (select read_at is null from public.notification where id = 'f2f2f2f2-0000-0000-0000-0000000000b1'),
  'NOTIS.mark_all_mine_only',
  'Markera alla som lästa marks every one of mine and none of anybody else''s');


-- ============================================================================
-- "NYTT PASS" GOES QUIET (20261006150000)
--
-- Placing w1 on a shift writes shift_offered. Releasing the place marks it
-- read. And a shift_offered about a day already gone reads as read through
-- my_notification, while one about a coming day stays unread.
-- ============================================================================
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('f1f1f1f1-0000-0000-0000-0000000000a5', 'f1f1f1f1-0000-0000-0000-00000000000f',
        app.stockholm_today() + 20, '18:00', '21:00', 2.50, 1,
        (select v from fx where k = 'admin'));
insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'f1f1f1f1-0000-0000-0000-0000000000b5', 'f1f1f1f1-0000-0000-0000-0000000000a5',
       w.id, 'manuell', app.stockholm_today() + 20
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

update public.tilldelning
   set released_at = now(), released_reason = 'shift_deleted'
 where id = 'f1f1f1f1-0000-0000-0000-0000000000b5';

select pg_temp.ok(
  (select count(*) = 1 and bool_and(read_at is not null)
   from public.notification
   where kind = 'shift_offered'
     and account_id = (select v from fx where k = 'w1')
     and payload ->> 'pass_id' = 'f1f1f1f1-0000-0000-0000-0000000000a5'),
  'NOTIS.cancelled_marks_read',
  'releasing a worker''s place on a shift marks its "Nytt pass" read');

insert into public.notification (id, account_id, kind, payload) values
  ('f2f2f2f2-0000-0000-0000-0000000000c1', (select v from fx where k = 'w1'), 'shift_offered',
   jsonb_build_object('project_id', 'aaaaaaaa-0000-0000-0000-00000000000a',
                      'work_date', app.stockholm_today() - 2, 'pass_id', gen_random_uuid())),
  ('f2f2f2f2-0000-0000-0000-0000000000c2', (select v from fx where k = 'w1'), 'shift_offered',
   jsonb_build_object('project_id', 'aaaaaaaa-0000-0000-0000-00000000000a',
                      'work_date', app.stockholm_today() + 2, 'pass_id', gen_random_uuid()));

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.ok(
  (select read_at is not null from public.my_notification where id = 'f2f2f2f2-0000-0000-0000-0000000000c1')
  and (select read_at is null from public.my_notification where id = 'f2f2f2f2-0000-0000-0000-0000000000c2'),
  'NOTIS.past_day_reads_as_read',
  'a "Nytt pass" for a day already gone reads as read; one for a coming day does not');
reset role;


-- ---- 20261006160100: a confirmed day takes no new passes; two day notices ----
--
-- A day forty days back on Projekt A, one worker on it. Confirmed by writing
-- the row with the confirmation guard stood down: what is under test here is
-- what happens AROUND a confirmation, not the confirmation itself.
-- The two notice triggers are switched on inside this run: on the live
-- database they wait (disabled) for the frontend that renders their kinds.
alter table public.project_day enable trigger notify_day_approved;
alter table public.project_day enable trigger notify_day_awaiting_review;

insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
values ('f3f3f3f3-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-00000000000a',
        app.stockholm_today() - 40, '07:00', '16:00', 8.50, 1, (select v from fx where k = 'admin'));
insert into public.tilldelning (id, pass_id, worker_id, source, work_date)
select 'f3f3f3f3-0000-0000-0000-0000000000b1', 'f3f3f3f3-0000-0000-0000-0000000000a1',
       w.id, 'manuell', app.stockholm_today() - 40
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w1';

alter table public.project_day disable trigger confirmation_guard;
insert into public.project_day (project_id, work_date, vad_vi_gjorde, confirmed_at, confirmed_by, confirmed_via, stage)
values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 40, 'Gjorde saker', now(),
        (select v from fx where k = 'leaderA'), 'leader', 'leader_confirmed');
alter table public.project_day enable trigger confirmation_guard;

select pg_temp.ok(
  (select count(*) from public.notification n
     where n.kind = 'day_awaiting_review'
       and n.payload ->> 'work_date' = (app.stockholm_today() - 40)::text)
  = (select count(*) from public.account a
       join public.project p on p.tenant_id = a.tenant_id
      where p.id = 'aaaaaaaa-0000-0000-0000-00000000000a'
        and a.role = 'admin' and a.active and a.deleted_at is null)
  and (select count(*) from public.notification n
     where n.kind = 'day_awaiting_review'
       and n.payload ->> 'work_date' = (app.stockholm_today() - 40)::text) > 0
  and not exists (select 1 from public.notification n
     where n.kind = 'day_awaiting_review'
       and n.account_id in (select v from fx where k in ('w1', 'leaderA'))),
  'DAYNOTICE.admins_told',
  'a leader-confirmed day tells every active admin of its company, and nobody else');

select pg_temp.rejects($s$
  insert into public.pass (project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', app.stockholm_today() - 40, '17:00', '18:00', 0.50, 1,
          (select v from fx where k = 'admin'))
$s$, 'CLOSED.no_new_pass');

alter table public.project_day disable trigger confirmation_guard;
update public.project_day set stage = 'admin_confirmed'
 where project_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and work_date = app.stockholm_today() - 40;
alter table public.project_day enable trigger confirmation_guard;

select pg_temp.ok(
  (select count(*) = 1 from public.notification n
     where n.kind = 'day_approved' and n.account_id = (select v from fx where k = 'w1')
       and n.payload ->> 'work_date' = (app.stockholm_today() - 40)::text)
  and not exists (select 1 from public.notification n
     where n.kind = 'day_approved'
       and n.account_id in (select v from fx where k in ('leaderA', 'admin'))),
  'DAYNOTICE.workers_told',
  'an approved day tells the worker on it -- not the arbetsledare, not the admin');


-- ============================================================================
-- TA BORT PROJEKT WARNS, THEN CANCELS (20261006170000)
--
-- f3: one pass sixty days out with w2 on it. Without the flag the old refusal
-- stands; with it the pass is cancelled the Ta bort pass way -- w2 released
-- as shift_deleted and told -- and the project goes.
-- f4: a pass running RIGHT NOW (today 00:00-23:59) with a fresh arbetare on
-- it, free all day so invariant 2 is not what refuses. Refused with the flag.
-- ============================================================================
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into public.project (id, name, site_address, bestallare_address,
                            bestallare_bolag, bestallare_orgnr, services, start_date)
values ('d7d7d7d7-0000-0000-0000-00000000000f', 'Borttaget Med Folk', 'Gata 73', 'Kund 73',
        'Bolag AB', '556000-0073', 'Bygg', app.stockholm_today() - 10),
       ('d8d8d8d8-0000-0000-0000-00000000000f', 'Pågår Nu', 'Gata 74', 'Kund 74',
        'Bolag AB', '556000-0074', 'Bygg', app.stockholm_today() - 10);

insert into public.pass (id, project_id, work_date, start_time, end_time,
                         planned_hours, headcount, created_by)
values ('d7d7d7d7-0000-0000-0000-0000000000a1', 'd7d7d7d7-0000-0000-0000-00000000000f',
        app.stockholm_today() + 60, '07:00', '16:00', 8.50, 2, (select v from fx where k = 'admin')),
       ('d8d8d8d8-0000-0000-0000-0000000000a1', 'd8d8d8d8-0000-0000-0000-00000000000f',
        app.stockholm_today(), '00:00', '23:59', 8.00, 1, (select v from fx where k = 'admin'));

insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'd7d7d7d7-0000-0000-0000-0000000000a1', w.id, 'manuell', app.stockholm_today() + 60
from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2';
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000',
        'd8d8d8d8-0000-0000-0000-0000000000cc', 'authenticated', 'authenticated',
        'running@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);
insert into public.account (id, role, active)
values ('d8d8d8d8-0000-0000-0000-0000000000cc', 'arbetare', true);
insert into public.worker (id, account_id, name, email)
values ('d8d8d8d8-0000-0000-0000-0000000000ff', 'd8d8d8d8-0000-0000-0000-0000000000cc',
        'Running', 'running@suite.test');
insert into public.tilldelning (pass_id, worker_id, source, work_date)
values ('d8d8d8d8-0000-0000-0000-0000000000a1', 'd8d8d8d8-0000-0000-0000-0000000000ff',
        'manuell', app.stockholm_today());
-- The same person was on the future pass too and was taken off: the warning
-- must not count them.
insert into public.tilldelning (pass_id, worker_id, source, work_date)
values ('d7d7d7d7-0000-0000-0000-0000000000a1', 'd8d8d8d8-0000-0000-0000-0000000000ff',
        'manuell', app.stockholm_today() + 60);
update public.tilldelning set released_at = now(), released_reason = 'removed_by_leader'
 where pass_id = 'd7d7d7d7-0000-0000-0000-0000000000a1'
   and worker_id = 'd8d8d8d8-0000-0000-0000-0000000000ff';

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));

-- What the warning says before the press: one pass to cancel, one person on it.
select pg_temp.ok(
  (select passes = 1 and people = 1 and not running
   from public.project_delete_impact('d7d7d7d7-0000-0000-0000-00000000000f')),
  'DELPROJ.impact_counts', 'the warning counts the passes and people the press will cancel');

-- No flag: the old refusal, for a bundle that never showed the warning.
select pg_temp.rejects($$
  select public.delete_project('d7d7d7d7-0000-0000-0000-00000000000f')
$$, 'DELPROJ.no_flag_still_refuses');

select pg_temp.accepts($$
  select public.delete_project('d7d7d7d7-0000-0000-0000-00000000000f', true)
$$, 'DELPROJ.cancel_accepted');

reset role;
select pg_temp.ok(
  (select deleted_at is not null from public.project where id = 'd7d7d7d7-0000-0000-0000-00000000000f')
  and (select deleted_at is not null from public.pass where id = 'd7d7d7d7-0000-0000-0000-0000000000a1')
  and (select released_at is not null and released_reason = 'shift_deleted'
       from public.tilldelning where pass_id = 'd7d7d7d7-0000-0000-0000-0000000000a1'
         and worker_id = (select w.id from public.worker w join fx on fx.v = w.account_id where fx.k = 'w2'))
  and exists (select 1 from public.notification
              where account_id = (select v from fx where k = 'w2') and kind = 'shift_deleted'
                and payload ->> 'pass_id' = 'd7d7d7d7-0000-0000-0000-0000000000a1'),
  'DELPROJ.cancel_releases_and_tells',
  'going past the warning cancels the future pass as Ta bort pass does: released, told, then the project goes');

-- Running now: refused, flag or no flag, and the warning says so first.
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select running from public.project_delete_impact('d8d8d8d8-0000-0000-0000-00000000000f')),
  'DELPROJ.impact_sees_running', 'the warning knows a shift is running now');
select pg_temp.rejects($$
  select public.delete_project('d8d8d8d8-0000-0000-0000-00000000000f', true)
$$, 'DELPROJ.running_still_refuses');
reset role;


-- ============================================================================
-- RADERA MITT KONTO -- 20261228200000
--
-- Deleting an account removes access, never the work. w1 has history all over
-- this suite, which is what makes w1 the right person to delete here.
-- ============================================================================
insert into public.push_token (token, account_id, platform)
select 'delreq-admin-token', v, 'ios' from fx where k = 'admin';
insert into public.push_token (token, account_id, platform)
select 'erase-token', v, 'ios' from fx where k = 'w1';
insert into public.profile (account_id, telefon, adress, stad, clearingnummer, kontonummer,
                            anhorig_namn, anhorig_telefon, foretagsnamn, fakturaadress, avatar_path)
select v, '070-1', 'Gatan 1', 'Lund', '8000', '123', 'Kim', '070-2', 'W Ett AB', 'Gatan 2', v || '/bild.webp'
from fx where k = 'w1'
on conflict (account_id) do update
  set telefon = excluded.telefon, adress = excluded.adress, stad = excluded.stad,
      clearingnummer = excluded.clearingnummer, kontonummer = excluded.kontonummer,
      anhorig_namn = excluded.anhorig_namn, anhorig_telefon = excluded.anhorig_telefon,
      foretagsnamn = excluded.foretagsnamn, fakturaadress = excluded.fakturaadress,
      avatar_path = excluded.avatar_path;
select pg_temp.act_as((select v from fx where k = 'admin'));
update public.worker set phone = '070-1', personnummer = '900101-0000', bank_number = '1', clearing_number = '2'
where account_id = (select v from fx where k = 'w1');
insert into public.personal_event (owner_id, title, event_date, all_day, colour)
select v, 'Tandläkaren', app.stockholm_today(), true,
       (select e.colour from public.personal_event e limit 1)
from fx where k = 'w1';

-- One shift still ahead of w1: a person who is gone is not on next month's list.
insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
values ('ed000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000000a',
        app.stockholm_today() + 1234, '07:00', '16:00', 8, 1, (select v from fx where k = 'admin'));
insert into public.tilldelning (pass_id, worker_id, source, work_date)
select 'ed000000-0000-0000-0000-000000000001', w.id, 'manuell', app.stockholm_today() + 1234
from public.worker w where w.account_id = (select v from fx where k = 'w1');

create temporary table shut_before as
select w.id as worker_id, w.name,
       (select count(*) from public.tilldelning t join public.pass p on p.id = t.pass_id
         where t.worker_id = w.id and app.pass_start_at(p.work_date, p.start_time) <= now()) as past_rows,
       (select coalesce(sum(t.confirmed_hours), 0) from public.tilldelning t where t.worker_id = w.id) as hours,
       (select count(*) from public.stamp_event e join public.tilldelning t on t.id = e.tilldelning_id
         where t.worker_id = w.id) as stamps
from public.worker w where w.account_id = (select v from fx where k = 'w1');
grant select on shut_before to public;

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
create temporary table totals_before as select project_id, hours from public.project_hours;
reset role;

select pg_temp.ok((select past_rows > 0 and hours > 0 from shut_before),
  'SHUT.fixture_has_history', 'w1 must have worked, or nothing below proves the hours survive');

-- ---- nothing left of what was wrong ----------------------------------------
select pg_temp.ok(
  (select array_agg(j.command) = array['select app.retention_run()'] from cron.job j),
  'SHUT.one_scheduled_job', 'the night''s retention run and nothing else runs on a timer (owner, 2026-12-30)');
select pg_temp.ok(
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname in ('public', 'app') and p.prosrc ~* 'delete\s+from\s+(only\s+)?public\.tenant\M'
                and (p.oid <> 'app.erase_company(uuid,timestamptz)'::regprocedure or has_function_privilege('authenticated', p.oid, 'execute')))
  and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tenant' and cmd in ('ALL', 'DELETE')),
  'SHUT.no_company_can_be_deleted', 'no function and no policy deletes a tenancy');

-- The face test further up left one behind. The app would have deleted it, and
-- while it is there every refusal below would be the picture's, not the caller's.
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'avatars' and name like (select v from fx where k = 'w1')::text || '/%';

-- ---- who may ---------------------------------------------------------------
select pg_temp.ok(
  not has_function_privilege('authenticated', 'app.shut_account(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.tell_admins_deleted(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.delete_my_account(boolean)', 'execute')
  and not has_function_privilege('anon', 'public.hand_over_and_delete_me(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.clear_pay_details(uuid)', 'execute'),
  'SHUT.internals_are_closed', 'the function that shuts an account must not be callable by a signed-in user');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select pg_temp.rejects($$
  select public.delete_account((select v from fx where k = 'w1'))
$$, 'SHUT.a_colleague_cannot');
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.rejects($$
  select public.delete_account((select v from fx where k = 'w1'))
$$, 'SHUT.a_leader_cannot');
select pg_temp.act_as('77777777-7777-7777-7777-77777777777a');
select pg_temp.rejects($$
  select public.delete_account((select v from fx where k = 'w1'))
$$, 'SHUT.another_companys_admin_cannot');

-- ============================================================================
-- LOGIN -- whose login it is changes in one place, by its own company's admin
-- ============================================================================
reset role;
savepoint login;
delete from auth.identities where user_id = (select v from fx where k = 'w2');
insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), v, v::text, 'email', jsonb_build_object('sub', v::text, 'email', 'fore@suite.test'), now(), now(), now()
from fx where k = 'w2';
update auth.users set recovery_token = 'skickad' where id = (select v from fx where k = 'w2');
create temporary table login_before as
  select email::text, raw_user_meta_data ->> 'name' as name from auth.users where id = (select v from fx where k = 'w2');

select pg_temp.ok(not has_function_privilege('anon', 'public.update_account(uuid, text, text)', 'execute'),
  'LOGIN.not_for_a_visitor', 'a login is changed by somebody signed in');

set local role authenticated;
select pg_temp.act_as('77777777-7777-7777-7777-77777777777a');
select pg_temp.rejects($$
  select public.update_account((select v from fx where k = 'w2'), 'Kapad', 'angripare@suite.test')
$$, 'LOGIN.another_companys_admin_cannot');
create function pg_temp.says(stmt text) returns text language plpgsql as $f$
begin execute stmt; return 'accepted'; exception when others then return sqlstate || ' ' || sqlerrm; end $f$;
select pg_temp.ok(
  pg_temp.says($$ select public.update_account((select v from fx where k = 'w2'), 'Kapad', 'angripare@suite.test') $$)
  = pg_temp.says($$ select public.update_account('99999999-0000-4000-8000-000000000000', 'Kapad', 'angripare@suite.test') $$),
  'LOGIN.a_foreign_id_is_nobodys', 'the refusal must not say which ids exist in another company');
select pg_temp.act_as((select v from fx where k = 'leaderA'));
-- By its own words, here and for the name below: a guard on worker refuses
-- them further in, and would hide that this one had gone.
select pg_temp.ok(
  pg_temp.says($$ select public.update_account((select v from fx where k = 'w2'), 'Kapad', 'angripare@suite.test') $$)
  = '42501 only an admin changes a login',
  'LOGIN.a_leader_cannot', 'changing a login is an admin''s act');
reset role;
select pg_temp.ok(
  (select (u.email::text, u.raw_user_meta_data ->> 'name') is not distinct from (b.email, b.name)
     from auth.users u, login_before b where u.id = (select v from fx where k = 'w2')),
  'LOGIN.a_refusal_changes_nothing', 'the login is as it was after three refusals');

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.update_account((select v from fx where k = 'w2'), 'Namn', 'inte en adress')
$$, 'LOGIN.an_address_is_an_address');
select pg_temp.ok(
  pg_temp.says($$ select public.update_account((select v from fx where k = 'w2'), ' ', 'ny@suite.test') $$)
  = '23514 the login needs a name',
  'LOGIN.a_name_is_needed', 'a login is somebody''s');
select pg_temp.ok(
  pg_temp.says(format($$ select public.update_account((select v from fx where k = 'w2'), 'Namn', %L) $$,
    (select upper(email) from public.account_directory where id = (select v from fx where k = 'leaderA')))) like '23505 User already%',
  'LOGIN.one_address_one_login', 'an address somebody else signs in with is refused, whatever its case');
select pg_temp.accepts($$
  select public.update_account((select v from fx where k = 'w2'), ' Nytt Namn ', ' Ny@Suite.test ')
$$, 'LOGIN.the_own_admin_can');
reset role;
select pg_temp.ok(
  (select u.email = 'ny@suite.test' and u.raw_user_meta_data ->> 'name' = 'Nytt Namn'
      and i.identity_data ->> 'email' = 'ny@suite.test' and i.email = 'ny@suite.test'
      and w.email = 'ny@suite.test' and w.name = 'Nytt Namn'
   from auth.users u join auth.identities i on i.user_id = u.id join public.worker w on w.account_id = u.id
   where u.id = (select v from fx where k = 'w2')),
  'LOGIN.every_copy_moves', 'the address signed in with and the one shown must be the same one');
select pg_temp.ok(
  (select recovery_token = '' from auth.users where id = (select v from fx where k = 'w2')),
  'LOGIN.an_old_reset_link_dies', 'a link sent to the old address must not open the account');
select pg_temp.ok(
  (select count(*) = 1 from public.notification
    where account_id = (select v from fx where k = 'w2') and kind::text = 'login_changed'
      and payload ->> 'email' = 'ny@suite.test'
      and payload ->> 'by' = (select v from fx where k = 'admin')::text),
  'LOGIN.the_person_is_told', 'whoever signs in with it hears which address to use');

-- The auth server's own role cannot be taken on here, so the lock is proved in
-- two parts: that it hangs on the table, and what it says to a role that is not
-- the owner of these functions.
select pg_temp.ok(
  exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
          where t.tgrelid = 'auth.users'::regclass and t.tgenabled = 'O'
            and p.proname = 'tg_login_belongs_to_its_company' and not p.prosecdef
            and pg_get_triggerdef(t.oid) ~ 'BEFORE UPDATE ON auth.users'
            and pg_get_triggerdef(t.oid) ~ 'old\.email.* IS DISTINCT FROM .*new\.email'),
  'LOGIN.the_table_is_locked', 'the service-role key must not be able to move a login');
create temporary table login_lock (email text);
insert into login_lock values ('a');
create trigger lock before update on login_lock for each row execute function app.tg_login_belongs_to_its_company();
grant select, update on login_lock to authenticated;
select pg_temp.accepts($$ update login_lock set email = 'b' $$, 'LOGIN.the_functions_pass');
set local role authenticated;
select pg_temp.rejects($$ update login_lock set email = 'c' $$, 'LOGIN.everybody_else_is_refused');
reset role;
rollback to savepoint login;
set local role authenticated;

-- ---- the picture first -----------------------------------------------------
select pg_temp.act_as((select v from fx where k = 'w1'));
reset role;
savepoint picture;
insert into storage.objects (bucket_id, name) select 'avatars', v || '/kvar.webp' from fx where k = 'w1';
set local role authenticated;
select pg_temp.rejects($$ select public.delete_my_account() $$, 'SHUT.the_picture_goes_first');
reset role;
rollback to savepoint picture;

-- ---- the person does it, and it is done ------------------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w1'));
select pg_temp.ok(public.delete_my_account() = 'avstangt',
  'SHUT.acts_at_once', 'one press, by the person, with nobody approving it');
select pg_temp.ok(
  app.current_worker_id() is null and (select count(*) from public.my_shift) = 0
  and (select count(*) from public.worker) = 0 and (select count(*) from public.profile) = 0,
  'SHUT.the_old_session_reads_nothing', 'a token that has not run out yet opens nothing');
select pg_temp.rejects($$
  insert into storage.objects (bucket_id, name)
  values ('avatars', (select v from fx where k = 'w1')::text || '/igen.webp')
$$, 'SHUT.the_old_session_writes_no_picture');
select pg_temp.act_as((select v from fx where k = 'w2'));
select pg_temp.accepts($$
  insert into storage.objects (bucket_id, name)
  values ('avatars', (select v from fx where k = 'w2')::text || '/ny.webp')
$$, 'SHUT.a_live_account_still_uploads');
select pg_temp.rejects($$
  insert into storage.objects (bucket_id, name)
  values ('avatars', (select v from fx where k = 'w2')::text || '/mapp/gomd.webp')
$$, 'SHUT.a_picture_cannot_hide_in_a_folder');
reset role;

select pg_temp.ok(
  (select not a.active and a.deleted_at is not null from public.account a where a.id = (select v from fx where k = 'w1'))
  and not exists (select 1 from auth.users where id = (select v from fx where k = 'w1')),
  'SHUT.the_login_goes', 'the login is deleted, not merely banned');

select pg_temp.ok(
  (select w.email is null and w.phone is null and w.avatar_url is null
   from public.worker w join shut_before b on b.worker_id = w.id)
  and (select p.telefon is null and p.adress is null and p.stad is null and p.anhorig_namn is null
          and p.anhorig_telefon is null and p.fakturaadress is null and p.avatar_path is null
       from public.profile p where p.account_id = (select v from fx where k = 'w1')),
  'SHUT.the_contact_details_go', 'no e-mail, phone, address, next of kin or picture is left');

select pg_temp.ok(
  not exists (select 1 from public.push_token     where account_id = (select v from fx where k = 'w1'))
  and not exists (select 1 from public.notification where account_id = (select v from fx where k = 'w1'))
  and not exists (select 1 from public.personal_event where owner_id = (select v from fx where k = 'w1')),
  'SHUT.the_private_things_go', 'push tokens, notices and own ärenden are gone');

select pg_temp.ok(
  (select b.past_rows = (select count(*) from public.tilldelning t join public.pass p on p.id = t.pass_id
                          where t.worker_id = b.worker_id and app.pass_start_at(p.work_date, p.start_time) <= now())
      and b.hours = (select coalesce(sum(t.confirmed_hours), 0) from public.tilldelning t where t.worker_id = b.worker_id)
      and b.stamps = (select count(*) from public.stamp_event e join public.tilldelning t on t.id = e.tilldelning_id
                       where t.worker_id = b.worker_id)
   from shut_before b),
  'SHUT.the_work_remains', 'every shift worked, every confirmed hour and every stamp is still there');

select pg_temp.ok(
  (select t.released_at is not null from public.tilldelning t join shut_before b on b.worker_id = t.worker_id
    where t.pass_id = 'ed000000-0000-0000-0000-000000000001'),
  'SHUT.the_future_is_released', 'a shift not started yet is given back');

select pg_temp.ok(not exists (select 1 from app.erasure),
  'SHUT.no_marker_left', 'the marker that opens the guard must not outlive the act');

-- ---- the name stays, and says so -------------------------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select n.name = b.name || ' (borttaget konto)' from public.worker_name n join shut_before b on b.worker_id = n.id),
  'SHUT.the_name_stays_on_the_records', 'a record names who did the work, and that the account is gone');
select pg_temp.ok(
  (select count(*) > 0 and bool_and(h.worker_name like '% (borttaget konto)') and coalesce(sum(h.hours), 0) > 0
   from public.hour_log h join public.worker w on w.id = h.worker_id
   where w.account_id = (select v from fx where k = 'w1')),
  'LOG.a_deleted_accounts_log_remains', 'the admin can still see and export what they worked');
select pg_temp.ok(
  not exists (select 1 from public.worker_roster r join shut_before b on b.worker_id = r.id),
  'SHUT.nobody_can_pick_them', 'a deleted person is in no list of people to place');
select pg_temp.ok(
  not exists (select 1 from totals_before b full join public.project_hours h on h.project_id = b.project_id
              where h.hours is distinct from b.hours),
  'SHUT.the_project_total_is_unchanged', 'invariant 8: work done still counts');
select pg_temp.ok(
  not exists (select 1 from unnest(array['public.worker_name', 'public.removed_account']) v,
                            unnest(array['insert', 'update', 'delete', 'truncate']) p,
                            unnest(array['authenticated', 'anon']) r
              where has_table_privilege(r, v, p)),
  'SHUT.the_name_view_is_read_only', 'a view over one table can be written through, past RLS');

-- ---- the pay details wait for an admin -------------------------------------
select pg_temp.ok(
  (select r.pay_details and r.personnummer = '900101-0000' and r.kontonummer = '123' and r.clearingnummer = '8000'
          and r.foretagsnamn = 'W Ett AB'
   from public.removed_account r where r.id = (select v from fx where k = 'w1')),
  'SHUT.pay_details_are_kept', 'somebody with recorded hours can still be paid');
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select pg_temp.ok((select count(*) from public.removed_account) = 0,
  'SHUT.a_leader_reads_no_pay_details', 'removed_account is the admin''s');
select pg_temp.rejects($$
  select public.clear_pay_details((select v from fx where k = 'w1'))
$$, 'SHUT.a_leader_cannot_clear_them');
select pg_temp.act_as('77777777-7777-7777-7777-77777777777a');
select pg_temp.ok((select count(*) from public.removed_account) = 0
  and not exists (select 1 from public.worker_name n join shut_before b on b.worker_id = n.id),
  'SHUT.another_company_reads_nothing', 'neither the pay details nor the name crosses a tenancy');
select pg_temp.rejects($$
  select public.clear_pay_details((select v from fx where k = 'w1'))
$$, 'SHUT.another_company_cannot_clear_them');
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.clear_pay_details((select v from fx where k = 'w2'))
$$, 'SHUT.a_live_account_keeps_its_details');
select public.clear_pay_details((select v from fx where k = 'w1'));
select pg_temp.ok(
  (select not r.pay_details and r.personnummer is null and r.kontonummer is null and r.foretagsnamn is null
   from public.removed_account r where r.id = (select v from fx where k = 'w1')),
  'SHUT.pay_details_go_when_paid', 'one press clears every one of them');
reset role;
select pg_temp.ok(
  (select b.hours = (select coalesce(sum(t.confirmed_hours), 0) from public.tilldelning t where t.worker_id = b.worker_id)
   from shut_before b),
  'SHUT.clearing_pay_keeps_the_hours', 'clearing the bank details touches no hours');

-- ---- the other admins hear of it -------------------------------------------
select pg_temp.ok(
  (select count(*) from public.notification
   where account_id = (select v from fx where k = 'admin') and kind = 'account_deleted'
     and payload ->> 'account_id' = (select v from fx where k = 'w1')::text) = 1,
  'SHUT.admins_are_told', 'the company''s admin gets one notice naming the person');
select pg_temp.ok(
  not exists (
    select 1 from public.notification n join public.account a on a.id = n.account_id
    where n.kind = 'account_deleted' and n.payload ->> 'account_id' = (select v from fx where k = 'w1')::text
      and (a.role <> 'admin' or not a.active
           or a.tenant_id <> (select tenant_id from public.account where id = (select v from fx where k = 'w1')))),
  'SHUT.nobody_else_is_told', 'no colleague, no paused admin and no other company hears of it');

-- Every push there is goes through this one function, and it failed in
-- silence from the day it was written: its handler makes a warning of any
-- error. So the assertion is on the call itself, waiting in pg_net's queue.
select pg_temp.ok(
  exists (select 1 from net.http_request_queue q
           where q.url like '%/functions/v1/send-push'
             and convert_from(q.body, 'UTF8') like '%har raderat sitt konto%'),
  'SHUT.push_is_dispatched', 'the admin''s phone is actually rung');

-- ---- the bank details of somebody not paid yet ------------------------------
reset role;
select pg_temp.act_as((select v from fx where k = 'admin'));
-- w2 clocked in and had the shift cancelled: no hours, and still owed some.
savepoint unpaid;
insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
values ('ed000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-00000000000a',
        app.stockholm_today() - 1234, '07:00', '16:00', 8, 2, (select v from fx where k = 'admin'));
insert into fx (k, v) values ('avbruten', '55555555-5555-5555-5555-555555555561'), ('oanvand', '55555555-5555-5555-5555-555555555562');
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', k || '@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb
from fx where k in ('avbruten', 'oanvand');
insert into public.account (id, role, active) select v, 'arbetare'::public.app_role, true from fx where k in ('avbruten', 'oanvand');
insert into public.worker (account_id, name, email, personnummer) select v, initcap(k), k || '.w@suite.test', '900101-0001' from fx where k in ('avbruten', 'oanvand');
insert into public.tilldelning (pass_id, worker_id, source, work_date, cancelled_at)
select 'ed000000-0000-0000-0000-000000000002', w.id, 'manuell', app.stockholm_today() - 1234, now()
from public.worker w join fx on fx.v = w.account_id where fx.k = 'avbruten';
-- The other one was only ever on a shift that was given back.
insert into public.tilldelning (pass_id, worker_id, source, work_date, released_at, released_reason)
select 'ed000000-0000-0000-0000-000000000002', w.id, 'manuell', app.stockholm_today() - 1234, now(), 'account_paused'
from public.worker w join fx on fx.v = w.account_id where fx.k = 'oanvand';
set local role authenticated;
select public.delete_account((select v from fx where k = 'avbruten'));
select public.delete_account((select v from fx where k = 'oanvand'));
reset role;
select pg_temp.ok(
  (select w.personnummer = '900101-0001' and w.deleted_at is not null from public.worker w join fx on fx.v = w.account_id where fx.k = 'avbruten'),
  'SHUT.a_day_not_closed_keeps_pay_details', 'hours can still be given to a shift cancelled after they clocked in');
select pg_temp.ok(
  (select w.personnummer is null and w.deleted_at is not null from public.worker w join fx on fx.v = w.account_id where fx.k = 'oanvand'),
  'SHUT.nothing_owed_keeps_nothing', 'with nothing to pay for, the personnummer goes at once');
rollback to savepoint unpaid;

-- ---- a leader who confirmed days deletes themselves -------------------------
create temporary table leader_before as
select w.name, (select count(*) from public.project_day pd where pd.confirmed_by = w.account_id) as days
from public.worker w where w.account_id = (select v from fx where k = 'leaderA');
grant select on leader_before to public;
select pg_temp.ok((select days > 0 from leader_before), 'SHUT.fixture_leader_confirmed', 'leaderA must have confirmed a day');
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'leaderA'));
select public.delete_my_account();
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.ok(
  (select count(*) > 0 from public.day_history h, leader_before b where h.confirmed_by_name = b.name || ' (borttaget konto)')
  and not exists (select 1 from public.day_history h, leader_before b where h.confirmed_by_name = b.name),
  'SHUT.a_confirmation_keeps_its_name', 'Historik still says who confirmed the day');
reset role;

-- ============================================================================
-- THE LAST ADMIN -- a company of its own, with one admin and two others
-- ============================================================================
insert into public.tenant (id, name, org_nr, account_type)
values ('5050aaaa-0000-0000-0000-000000000000', 'Suite Solo AB', '556000-0505', 'sold');
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated',
       mail, '', now(), now(), now(), '{}'::jsonb, jsonb_build_object('name', nm)
from (values ('5050aaaa-0000-0000-0000-00000000000a'::uuid, 'soloadmin@suite.test', 'Solo Admin'),
             ('5050aaaa-0000-0000-0000-00000000000b'::uuid, 'soloworker@suite.test', 'Solo Arbetare'),
             ('5050aaaa-0000-0000-0000-00000000000c'::uuid, 'solopaused@suite.test', 'Solo Pausad')) v(id, mail, nm);
insert into public.account (id, role, active, tenant_id) values
  ('5050aaaa-0000-0000-0000-00000000000a', 'admin', true, '5050aaaa-0000-0000-0000-000000000000'),
  ('5050aaaa-0000-0000-0000-00000000000b', 'arbetare', true, '5050aaaa-0000-0000-0000-000000000000'),
  ('5050aaaa-0000-0000-0000-00000000000c', 'arbetare', false, '5050aaaa-0000-0000-0000-000000000000');
insert into public.worker (id, account_id, name, email) values
  ('5050aaaa-0000-0000-0000-0000000000b1', '5050aaaa-0000-0000-0000-00000000000b', 'Solo Arbetare', 'soloworker@suite.test'),
  ('5050aaaa-0000-0000-0000-0000000000c1', '5050aaaa-0000-0000-0000-00000000000c', 'Solo Pausad', 'solopaused@suite.test');
-- The admin has a history and no worker row: their name is on the login alone.
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000a');
insert into public.project (id, tenant_id, name, site_address, start_date, bestallare_bolag, bestallare_orgnr, bestallare_address, created_by)
values ('5050aaaa-0000-0000-0000-0000000000d1', '5050aaaa-0000-0000-0000-000000000000', 'Solo', 'Gatan 1',
        app.stockholm_today() - 30, 'B', '1', 'A', '5050aaaa-0000-0000-0000-00000000000a');

set local role authenticated;
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000a');
select pg_temp.ok((select last_admin and company = 'Suite Solo AB' from public.my_account_deletion()),
  'SOLO.the_screen_knows', 'the last admin is told so before pressing anything');
select pg_temp.rejects($$ select public.delete_my_account() $$, 'SOLO.the_last_admin_appoints_first');
select pg_temp.ok(
  (select array_agg(c.id) = array['5050aaaa-0000-0000-0000-00000000000b'::uuid] from public.handover_candidates() c),
  'SOLO.candidates_are_the_companys_own', 'only their own active people can take over');
select pg_temp.rejects($$
  select public.hand_over_and_delete_me((select v from fx where k = 'w2'))
$$, 'SOLO.cannot_hand_over_to_another_company');
select pg_temp.rejects($$
  select public.hand_over_and_delete_me('5050aaaa-0000-0000-0000-00000000000c')
$$, 'SOLO.cannot_hand_over_to_a_paused_account');
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000b');
select pg_temp.rejects($$
  select public.hand_over_and_delete_me('5050aaaa-0000-0000-0000-00000000000b')
$$, 'SOLO.an_arbetare_cannot_take_over');

-- A paused account may delete itself, from the only screen it has. This one
-- has no history, so nothing at all is left.
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000c');
select pg_temp.ok(public.delete_my_account() = 'raderat',
  'SOLO.a_paused_account_can_go', 'paused is not a reason to be kept');

select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000a');
select public.hand_over_and_delete_me('5050aaaa-0000-0000-0000-00000000000b');
reset role;
select pg_temp.ok(
  (select role = 'admin' and active from public.account where id = '5050aaaa-0000-0000-0000-00000000000b')
  and not exists (select 1 from auth.users where id = '5050aaaa-0000-0000-0000-00000000000a')
  and not exists (select 1 from public.account where id = '5050aaaa-0000-0000-0000-00000000000a' and deleted_at is null),
  'SOLO.handing_over_works', 'the new admin is in place and the old one is gone, in one act');
select pg_temp.ok(
  (select w.name = 'Solo Admin' and w.deleted_at is not null and w.personnummer is null
   from public.worker w where w.account_id = '5050aaaa-0000-0000-0000-00000000000a'),
  'SOLO.the_name_outlives_the_login', 'a name that was only on the login is written down first');

-- ---- nobody left to hand over to -------------------------------------------
-- The arbetare who took over is alone now, but for somebody paused.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '5050aaaa-0000-0000-0000-00000000000d', 'authenticated', 'authenticated',
        'solokvar@suite.test', '', now(), now(), now(), '{}'::jsonb, jsonb_build_object('name', 'Solo Kvar'));
insert into public.account (id, role, active, tenant_id)
values ('5050aaaa-0000-0000-0000-00000000000d', 'arbetare', true, '5050aaaa-0000-0000-0000-000000000000');

set local role authenticated;
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000b');
select pg_temp.rejects($$ select public.delete_my_account(true) $$, 'SOLO.not_while_somebody_active_is_left');
select pg_temp.ok((select last_admin and not alone from public.my_account_deletion()),
  'SOLO.not_alone_yet', 'one active colleague is enough to hand over to');
reset role;
update public.account set active = false where id = '5050aaaa-0000-0000-0000-00000000000d';
create temporary table solo_before as
select (select count(*) from public.tenant) as companies,
       (select count(*) from public.project where tenant_id = '5050aaaa-0000-0000-0000-000000000000') as projects;

-- Shut by hand is not a way past the guard: all three things or none.
savepoint shut_only;
update public.tenant set closed_at = now() where id = '5050aaaa-0000-0000-0000-000000000000';
select pg_temp.rejects($$
  update public.account set active = false where id = '5050aaaa-0000-0000-0000-00000000000b'
$$, 'SOLO.a_shut_company_still_guards_its_admin');
rollback to savepoint shut_only;

-- The guard looks at each of its three conditions itself, whoever calls.
savepoint guard_alone;
select pg_temp.rejects($$
  select app.shut_account('5050aaaa-0000-0000-0000-00000000000b')
$$, 'SOLO.the_guard_wants_the_company_shut');
update public.account set active = true where id = '5050aaaa-0000-0000-0000-00000000000d';
update public.tenant set closed_at = now() where id = '5050aaaa-0000-0000-0000-000000000000';
select pg_temp.rejects($$
  select app.shut_account('5050aaaa-0000-0000-0000-00000000000b')
$$, 'SOLO.the_guard_counts_colleagues');
rollback to savepoint guard_alone;

set local role authenticated;
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000b');
select pg_temp.ok((select last_admin and alone from public.my_account_deletion()),
  'SOLO.a_paused_colleague_is_nobody', 'somebody who cannot sign in cannot take over');
select pg_temp.rejects($$ select public.delete_my_account() $$, 'SOLO.nobody_shuts_a_company_unasked');
select public.delete_my_account(true);
reset role;
select pg_temp.ok(
  (select closed_at is not null from public.tenant where id = '5050aaaa-0000-0000-0000-000000000000')
  and not exists (select 1 from auth.users where id = '5050aaaa-0000-0000-0000-00000000000b'),
  'SOLO.the_last_one_out_shuts_the_company', 'the login is gone and the company is shut');
select pg_temp.ok(
  (select b.companies = (select count(*) from public.tenant)
      and b.projects > 0
      and b.projects = (select count(*) from public.project where tenant_id = '5050aaaa-0000-0000-0000-000000000000')
   from solo_before b),
  'SOLO.shut_is_not_erased', 'every row the company had is still there');

-- Somebody left behind, even one who is active, reads nothing and is told why.
select pg_temp.rejects($$
  update public.account set active = true where id = '5050aaaa-0000-0000-0000-00000000000d'
$$, 'SOLO.nobody_joins_a_shut_company');
savepoint left_behind;
set constraints all immediate;
alter table public.account disable trigger nobody_joins_a_shut_company;
update public.account set active = true where id = '5050aaaa-0000-0000-0000-00000000000d';
set local role authenticated;
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000d');
select pg_temp.ok(app.current_tenant_id() is null and not exists (select 1 from public.worker_roster),
  'SOLO.a_shut_company_reads_nothing', 'shut means what an expired trial means');
select pg_temp.ok((select closed and expired from public.tenant_status()),
  'SOLO.a_shut_company_says_so', 'the screen can say the company is shut');
reset role;
rollback to savepoint left_behind;

-- ---- only the operator opens it again ---------------------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.reopen_tenant('5050aaaa-0000-0000-0000-000000000000', 'Ny Admin', 'solony@suite.test', 'langtlosen')
$$, 'SOLO.only_the_operator_reopens');
reset role;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '5050aaaa-0000-0000-0000-00000000000e', 'authenticated', 'authenticated',
        'solooperator@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);
insert into public.tenant (id, name, org_nr, account_type)
values ('5050bbbb-0000-0000-0000-000000000000', 'Suite Operator AB', '556000-0506', 'owner');
-- The flag cannot be set from inside the app, which is the point of it.
set constraints all immediate;
alter table public.account disable trigger account_super_admin_insert_guard;
insert into public.account (id, role, active, tenant_id, super_admin)
values ('5050aaaa-0000-0000-0000-00000000000e', 'admin', true, '5050bbbb-0000-0000-0000-000000000000', true);
alter table public.account enable trigger account_super_admin_insert_guard;

set local role authenticated;
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000e');
select pg_temp.rejects($$ select public.delete_my_account(true) $$, 'SOLO.the_operator_company_is_never_shut');
-- An operator's login opens every company: a plain admin beside them cannot take it.
reset role;
savepoint beside;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '5050aaaa-0000-0000-0000-00000000000f', 'authenticated', 'authenticated',
        'solobeside@suite.test', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb);
insert into public.account (id, role, active, tenant_id)
values ('5050aaaa-0000-0000-0000-00000000000f', 'admin', true, '5050bbbb-0000-0000-0000-000000000000');
set local role authenticated;
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000f');
select pg_temp.rejects($$
  select public.update_account('5050aaaa-0000-0000-0000-00000000000e', 'Kapad', 'angripare@suite.test')
$$, 'LOGIN.an_operators_login_is_an_operators');
reset role;
rollback to savepoint beside;
set local role authenticated;
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000e');
select pg_temp.rejects($$
  select public.reopen_tenant('5050bbbb-0000-0000-0000-000000000000', 'Ny Admin', 'solony@suite.test', 'langtlosen')
$$, 'SOLO.an_open_company_is_not_reopened');
reset role;
savepoint expired;
update public.tenant set expires_at = now() - interval '1 day' where id = '5050aaaa-0000-0000-0000-000000000000';
set local role authenticated;
select pg_temp.rejects($$
  select public.reopen_tenant('5050aaaa-0000-0000-0000-000000000000', 'Ny Admin', 'solony@suite.test', 'langtlosen')
$$, 'SOLO.a_passed_date_is_not_reopened');
reset role;
rollback to savepoint expired;
set local role authenticated;
select public.reopen_tenant('5050aaaa-0000-0000-0000-000000000000', 'Ny Admin', 'SoloNy@suite.test', 'langtlosen');
reset role;
select pg_temp.ok(
  (select tn.closed_at is null from public.tenant tn where tn.id = '5050aaaa-0000-0000-0000-000000000000')
  and (select a.role = 'admin' and a.active and a.tenant_id = '5050aaaa-0000-0000-0000-000000000000'
         and u.encrypted_password = extensions.crypt('langtlosen', u.encrypted_password)
       from auth.users u join public.account a on a.id = u.id where u.email = 'solony@suite.test'),
  'SOLO.reopening_puts_an_admin_in', 'open again, with somebody in charge of it, in the company it was');

-- ============================================================================
-- What the privacy policy promises is deleted (20261230120000)
-- ============================================================================
reset role;
set constraints all immediate;

-- ---- the operator's date ----------------------------------------------------
set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'admin'));
select pg_temp.rejects($$
  select public.set_company_end('2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', app.stockholm_today() + 10)
$$, 'RETAIN.only_the_operator_ends_a_company');
select pg_temp.ok(not exists (select 1 from public.retention_status()),
  'RETAIN.the_log_is_the_operators', 'a client admin gets no row');
select pg_temp.act_as('5050aaaa-0000-0000-0000-00000000000e');
select pg_temp.rejects($$
  select public.set_company_end('2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', app.stockholm_today() - 1)
$$, 'RETAIN.an_end_date_is_not_in_the_past');
select pg_temp.rejects($$
  select public.set_company_end('5050bbbb-0000-0000-0000-000000000000', app.stockholm_today() + 10)
$$, 'RETAIN.the_operator_company_has_no_end');
savepoint ended;
select public.set_company_end('2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', app.stockholm_today());
reset role;
select pg_temp.ok(
  (select tn.expires_at > now() and (tn.expires_at at time zone 'Europe/Stockholm') = (app.stockholm_today() + 1)::timestamp
   from public.tenant tn where tn.id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'),
  'RETAIN.the_last_day_is_a_whole_day', 'open until midnight in Stockholm, then shut');
rollback to savepoint ended;
reset role;

-- ---- statistics -------------------------------------------------------------
savepoint objects;
insert into public.analytics_event (tenant_id, role, kind, screen, visit_id, client_at, received_at)
select '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', 'arbetare', 'screen_enter', '/retain-' || v.k, gen_random_uuid(), now(), v.at
from (values ('gammal', now() - interval '12 months 1 day'), ('ny', now() - interval '12 months' + interval '1 day')) v(k, at);

set local role authenticated;
select pg_temp.act_as((select v from fx where k = 'w2'));
select pg_temp.accepts($$
  insert into public.analytics_event (role, kind, screen, visit_id, client_at)
  values ('arbetare', 'screen_enter', '/', gen_random_uuid(), now())
$$, 'RETAIN.statistics_are_counted_until_somebody_objects');
reset role;
update public.account set no_analytics = true where id = (select v from fx where k = 'w2');
set local role authenticated;
select pg_temp.rejects($$
  insert into public.analytics_event (role, kind, screen, visit_id, client_at)
  values ('arbetare', 'screen_enter', '/', gen_random_uuid(), now())
$$, 'RETAIN.an_objection_is_honoured');
-- RLS filters a worker's own write to nothing rather than raising.
update public.account set no_analytics = false where id = (select v from fx where k = 'w2');
reset role;
select pg_temp.ok((select no_analytics from public.account where id = (select v from fx where k = 'w2')),
  'RETAIN.the_flag_is_not_the_workers', 'a worker cannot write their account row');

-- ---- pay details, and the addresses of wrong PIN attempts --------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
                        raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', v.id::uuid, 'authenticated', 'authenticated', v.k || '@retain.test', '',
       now(), now(), now(), '{}'::jsonb, '{}'::jsonb
from (values ('5050aaaa-0000-0000-0000-0000000000a1', 'lange'), ('5050aaaa-0000-0000-0000-0000000000a2', 'nyss')) v(id, k);
insert into public.account (id, role, active, tenant_id, deleted_at)
values ('5050aaaa-0000-0000-0000-0000000000a1', 'arbetare', false, '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', now() - interval '12 months 1 day'),
       ('5050aaaa-0000-0000-0000-0000000000a2', 'arbetare', false, '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', now() - interval '11 months');
insert into public.worker (account_id, name, personnummer, bank_number, deleted_at)
select a.id, 'Borta', '19900101-0000', '123', a.deleted_at from public.account a
where a.id in ('5050aaaa-0000-0000-0000-0000000000a1', '5050aaaa-0000-0000-0000-0000000000a2');
insert into public.profile (account_id, kontonummer)
values ('5050aaaa-0000-0000-0000-0000000000a1', '123'), ('5050aaaa-0000-0000-0000-0000000000a2', '123');
insert into app.rate_limit (ip, window_start, attempts)
values ('suite-old', now() - interval '25 hours', 1), ('suite-new', now(), 1);
select pg_temp.rejects($$
  update public.worker set personnummer = '1990' where account_id = '5050aaaa-0000-0000-0000-0000000000a2'
$$, 'RETAIN.a_personnummer_has_one_shape');

-- ---- recorded work, on both sides of the line --------------------------------
insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
select v.id::uuid, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
       make_date(extract(year from app.stockholm_today())::integer - v.y, v.m, v.d), '07:00'::time, '16:00'::time, 8.00, 1::smallint,
       (select v from fx where k = 'leaderA')
from (values ('eeee0ed0-0000-0000-0000-000000000001', 8, 12, 31), ('eeee0ed0-0000-0000-0000-000000000002', 7, 1, 1)) v(id, y, m, d);

select app.retention_run();
select pg_temp.ok(not exists (select 1 from app.retention_log l where l.error is not null and l.what <> 'filer'),
  'RETAIN.the_night_runs_clean', (select string_agg(l.what || ': ' || l.error, '; ') from app.retention_log l where l.error is not null));
select pg_temp.ok(
  (select array_agg(e.screen) = array['/retain-ny'] from public.analytics_event e where e.screen like '/retain-%'),
  'RETAIN.statistics_go_after_twelve_months', 'the old row is gone and the newer one is not');
select pg_temp.ok(
  (select w.personnummer is null and w.bank_number is null and w.name = 'Borta' from public.worker w where w.account_id = '5050aaaa-0000-0000-0000-0000000000a1')
  and not exists (select 1 from public.profile p where p.account_id = '5050aaaa-0000-0000-0000-0000000000a1'),
  'RETAIN.pay_details_go_after_twelve_months', 'the name stays on the work; what pay needed does not');
select pg_temp.ok(
  (select w.personnummer = '19900101-0000' and w.bank_number = '123' from public.worker w where w.account_id = '5050aaaa-0000-0000-0000-0000000000a2')
  and exists (select 1 from public.profile p where p.account_id = '5050aaaa-0000-0000-0000-0000000000a2'),
  'RETAIN.pay_details_wait_twelve_months', 'eleven months is not twelve');
select pg_temp.ok(
  not exists (select 1 from app.rate_limit where ip = 'suite-old') and exists (select 1 from app.rate_limit where ip = 'suite-new'),
  'RETAIN.pin_addresses_go_after_a_day', 'an address is kept only while it limits anything');
select pg_temp.ok(
  not exists (select 1 from public.pass where id = 'eeee0ed0-0000-0000-0000-000000000001')
  and exists (select 1 from public.pass where id = 'eeee0ed0-0000-0000-0000-000000000002'),
  'RETAIN.work_goes_after_the_seventh_year', '31 December eight years back goes, 1 January after it stays');
rollback to savepoint objects;

-- A confirmed day, with everything on it, goes when its time comes.
savepoint work;
select set_config('suite.days', (select count(*)::text from public.project_day
  where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164' and confirmed_at is not null and work_date < app.stockholm_today()), true);
select app.forget_work('2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', app.stockholm_today());
select pg_temp.ok(
  current_setting('suite.days')::integer > 0
  and not exists (select 1 from public.tilldelning where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164' and work_date < app.stockholm_today())
  and not exists (select 1 from public.project_day where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164' and work_date < app.stockholm_today())
  and exists (select 1 from public.pass where tenant_id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164' and work_date >= app.stockholm_today()),
  'RETAIN.confirmed_days_go_too', 'closed days before the line are gone, and nothing after it');
select pg_temp.ok(not exists (select 1 from app.erasure), 'RETAIN.the_opening_is_shut_again', 'no guard stays open after the job');
rollback to savepoint work;

-- ---- a company ---------------------------------------------------------------
savepoint company;
select set_config('storage.allow_delete_query', 'true', true);
insert into storage.objects (bucket_id, name) values ('branding', '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164/suite.png'),
  ('avatars', (select v from fx where k = 'w2') || '/suite.webp'), ('avatars', '5050aaaa-0000-0000-0000-00000000000e/suite.webp');
select pg_temp.rejects($$ select app.erase_company('2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164', now()) $$,
  'RETAIN.a_live_company_is_not_erased');
update public.tenant set expires_at = now() - interval '88 days' where id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164';
select app.retention_run();
select pg_temp.ok(exists (select 1 from public.tenant where id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164'),
  'RETAIN.eighty_eight_days_is_too_early', 'a company that comes back before then has everything');
update public.tenant set expires_at = now() - interval '89 days' where id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164';
select pg_temp.ok(app.company_erased_at('owner', now() - interval '900 days', now() - interval '900 days') is null
  and app.company_erased_at('sold', null, null) is null,
  'RETAIN.the_operator_is_never_due', 'whatever dates it carries; and no dates is never either');
-- The operator company would be due by the date alone.
update public.tenant set expires_at = now() - interval '900 days' where id = '5050bbbb-0000-0000-0000-000000000000';
select app.retention_run();
select pg_temp.ok(
  not exists (select 1 from public.tenant where id = '2f9a6d15-4c83-4e71-9a2b-5d07e3b8c164')
  and not exists (select 1 from auth.users u join fx on fx.v = u.id where fx.k in ('admin', 'admin2', 'leaderB', 'w2', 'w3')),
  'RETAIN.an_ended_company_goes_within_ninety_days',
  (select string_agg(l.what || ': ' || l.error, '; ') from app.retention_log l where l.error is not null));
select pg_temp.ok(
  exists (select 1 from public.tenant where id = '5050bbbb-0000-0000-0000-000000000000')
  and exists (select 1 from public.tenant where id = '5050aaaa-0000-0000-0000-000000000000')
  and exists (select 1 from auth.users where id = '5050aaaa-0000-0000-0000-00000000000e'),
  'RETAIN.nobody_else_goes', 'the operator company never, and a company that has not ended keeps its rows');
select pg_temp.ok(
  (select count(*) = 2 and bool_and(q.name not like '5050aaaa%') from app.storage_purge q where q.name like '%/suite.%'),
  'RETAIN.its_files_are_listed', 'the logotype and the picture, and not the operator''s');

-- A visitor can delete what is on the list, and cannot read it.
set local role anon;
select set_config('request.jwt.claims', '{}', true);
select pg_temp.ok(not exists (select 1 from storage.objects),
  'RETAIN.a_condemned_file_cannot_be_read', 'the public key opens nothing for reading');
select set_config('storage.operation', 'storage.object.delete', true);
delete from storage.objects where name like '%/suite.%';
reset role;
select pg_temp.ok(
  (select array_agg(o.name) = array['5050aaaa-0000-0000-0000-00000000000e/suite.webp'] from storage.objects o where o.name like '%/suite.%'),
  'RETAIN.only_condemned_files_go', 'the two on the list, and never one that is not');
rollback to savepoint company;

select pg_temp.ok(true, 'SUITE.complete', 'every assertion passed');
