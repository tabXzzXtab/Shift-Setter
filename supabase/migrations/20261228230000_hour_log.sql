-- ============================================================================
-- THE MONTHLY HOUR LOG (owner, 2026-12-28): one row per shift somebody worked.
--
-- 1. What was FILED is written down when it is filed. Invariant 10 promises a
--    worker "exactly what was filed", and nothing recorded it: my_shift showed
--    confirmed_hours as it is now, so a stage 2 edit after the Arbetsdagbok was
--    generated changed the worker's figure and not the document's.
-- 2. public.hour_log, which the Timmar screens and their files read.
-- ============================================================================
create table app.filed_hours (
  tilldelning_id uuid primary key references public.tilldelning (id) on delete cascade,
  hours          numeric(4,2),
  filed_at       timestamptz not null default now()
);
comment on table app.filed_hours is
  'The hours on a row when an Arbetsdagbok covering its day was last generated. '
  'Written by that act and by nothing else; not exposed, read through views.';
revoke all on app.filed_hours from public, anon, authenticated;

create function app.tg_file_the_hours()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  insert into app.filed_hours (tilldelning_id, hours)
  select t.id, t.confirmed_hours
  from public.tilldelning t
  join public.pass p on p.id = t.pass_id and p.deleted_at is null
  where p.project_id = new.project_id and p.work_date <@ new.covered and t.released_at is null
  on conflict (tilldelning_id) do update set hours = excluded.hours, filed_at = now();
  return null;
end $$;
create trigger zz_file_the_hours after insert on public.arbetsdagbok
  for each row execute function app.tg_file_the_hours();

-- Documents generated before today: what they said was not kept, so the figure
-- each worker is shown now is the one that is kept.
insert into app.filed_hours (tilldelning_id, hours, filed_at)
select t.id, t.confirmed_hours, max(a.generated_at)
from public.arbetsdagbok a
join public.pass p        on p.project_id = a.project_id and p.work_date <@ a.covered and p.deleted_at is null
join public.tilldelning t on t.pass_id = p.id and t.released_at is null
group by t.id, t.confirmed_hours;

do $patch$
declare
  v_def  text := pg_get_viewdef('public.my_shift'::regclass);
  v_find text := 'THEN t.confirmed_hours';
begin
  if (length(v_def) - length(replace(v_def, v_find, ''))) <> length(v_find) then
    raise exception 'my_shift is not the view this migration was written against';
  end if;
  execute 'create or replace view public.my_shift with (security_invoker = false) as '
    || replace(v_def, v_find,
         'THEN (select f.hours from app.filed_hours f where f.tilldelning_id = t.id)::numeric');
end $patch$;

-- ----------------------------------------------------------------------------
-- One view for both readers, and the DATABASE tells them apart:
--
--   Anybody        their own rows, with the filed hours once an Arbetsdagbok
--                  covers the day, as my_shift does it (invariant 10).
--   An admin       every row in their company, deleted accounts included, with
--                  the stage the day is at. No figure on a day nobody has
--                  confirmed: an arbetsledare's hours are prefilled, and a day
--                  sent back is not confirmed any more.
--
-- The times are the ones the Arbetsdagbok prints: a leader's own span, the
-- stamps on a surveyed day, otherwise the shift's.
-- ----------------------------------------------------------------------------
create view public.hour_log with (security_invoker = false) as
select t.id,
       t.worker_id,
       app.person_name(w.name, w.deleted_at) as worker_name,
       tn.name as company,
       t.work_date,
       p.project_id,
       pr.name as project_name,
       case when s.surveyed then (t.clock_in at time zone 'Europe/Stockholm')::time
            else coalesce(t.own_start, p.start_time) end as start_time,
       case when s.surveyed then (t.clock_out at time zone 'Europe/Stockholm')::time
            else coalesce(t.own_end, p.end_time) end as end_time,
       case when s.surveyed then round(app.lunch_seconds(t.id, t.clock_out) / 60.0)::integer
            else p.break_minutes::integer end as break_minutes,
       case when app.is_admin() then case when pd.stage is not null then t.confirmed_hours end
            when f.filed then (select fh.hours from app.filed_hours fh where fh.tilldelning_id = t.id)
       end as hours,
       f.filed,
       case when app.is_admin() then pd.stage end as stage
from public.tilldelning t
join public.pass p     on p.id = t.pass_id and p.deleted_at is null
join public.project pr on pr.id = p.project_id and pr.deleted_at is null
join public.worker w   on w.id = t.worker_id
join public.tenant tn  on tn.id = t.tenant_id
left join public.project_day pd on pd.project_id = p.project_id and pd.work_date = p.work_date
cross join lateral (select exists (
  select 1 from public.arbetsdagbok a
  where a.project_id = p.project_id and p.work_date <@ a.covered) as filed) f
cross join lateral (select coalesce(pd.confirmed_via = 'bristsurvey', false)
  and t.clock_in is not null and t.clock_out is not null as surveyed) s
where app.in_tenant(t.tenant_id)
  and (app.is_admin() or t.worker_id = app.current_worker_id())
  and t.released_at is null
  -- A shift called off is not a day worked, unless somebody was given hours.
  and (t.cancelled_at is null or t.confirmed_hours > 0)
  and app.pass_start_at(p.work_date, p.start_time) <= now();

revoke all on public.hour_log from public, anon, authenticated;
grant select on public.hour_log to authenticated;
