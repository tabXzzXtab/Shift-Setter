-- ============================================================================
-- Planned hours follow the times.
--
-- Found on the owner's phone, 2026-12-28: a pass read 07:00-15:10 with 13,25 h.
-- It had been planned 07:00-20:45 less half an hour, and close_pass() moved
-- its end to the moment it was closed without touching planned_hours. Editing
-- the times on the day page did the same. Nothing COULD correct it: a pass
-- stored neither its break nor whether the figure had been typed.
--
-- OWNER'S DECISION, 2026-12-28: planned hours always follow start, end and
-- break, unless somebody deliberately types another figure, and then the
-- screen says that it is a manual one. This amends invariant 1 for the PLAN
-- only. tilldelning.confirmed_hours -- what people are paid by and what the
-- Arbetsdagbok prints -- is still typed or accepted by a human, and nothing
-- here writes it.
--
-- IN A TRIGGER, not in each writer. Five functions and two screens move a
-- pass's times, and apps already installed on phones send no break at all.
-- ============================================================================

alter table public.pass
  add column break_minutes smallint,
  add column hours_manual  boolean not null default false;

-- Minutes on the clock from start to end, as HH:MM shows them.
create or replace function app.pass_span_minutes(p_start time, p_end time)
returns integer
language sql immutable
set search_path = ''
as $$
  -- close_pass() stores seconds; the screens show none, and the figure has to
  -- agree with what is on screen. An end at or before the start is next
  -- morning. Never 0: a pass closed in its first minute still lasted.
  select greatest(1,
      floor(extract(epoch from p_end) / 60)::int
    - floor(extract(epoch from p_start) / 60)::int
    + case when p_end <= p_start then 1440 else 0 end);
$$;

-- The hours a span and a break come to. src/lib/hours.ts passHours() is the same sum.
create or replace function app.pass_hours(p_start time, p_end time, p_break integer)
returns numeric
language sql immutable
set search_path = ''
as $$
  -- A pass no longer than its break ended before the break was taken.
  select round((case when s.m > p_break then s.m - p_break else s.m end) / 60.0, 2)
  from (select app.pass_span_minutes(p_start, p_end) as m) s;
$$;

grant execute on function app.pass_span_minutes(time, time) to authenticated;
grant execute on function app.pass_hours(time, time, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- What the existing rows are. planned_hours is not changed on any of them.
-- The break is read off the PLANNED times: the current ones are what drifted.
-- Up to an hour between span and figure is a break; anything else is a figure
-- somebody chose.
-- ---------------------------------------------------------------------------
update public.pass p
set break_minutes = case when g.planned between 0 and 60 then g.planned
                         when g.now     between 0 and 60 then g.now
                         else 0 end,
    hours_manual  = not (g.planned between 0 and 60 or g.now between 0 and 60)
from (
  select q.id,
         app.pass_span_minutes(q.start_time_original, q.end_time_original)
           - round(q.planned_hours * 60)::int as planned,
         app.pass_span_minutes(q.start_time, q.end_time)
           - round(q.planned_hours * 60)::int as now
  from public.pass q
) g
where g.id = p.id;

alter table public.pass
  alter column break_minutes set not null,
  add constraint pass_break_minutes_check check (break_minutes between 0 and 720);

comment on column public.pass.break_minutes is
  'The planned break. planned_hours is the span less this, unless hours_manual.';
comment on column public.pass.hours_manual is
  'planned_hours was typed by somebody and does not follow the times. The screens say so.';

create or replace function app.tg_pass_derive_hours()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_gap integer;
begin
  if tg_op = 'UPDATE'
     and new.start_time    is not distinct from old.start_time
     and new.end_time      is not distinct from old.end_time
     and new.planned_hours is not distinct from old.planned_hours
     and new.break_minutes is not distinct from old.break_minutes
     and new.hours_manual  is not distinct from old.hours_manual then
    return new;
  end if;

  -- The one way out: a figure somebody chose stays as it is.
  if new.hours_manual then
    new.break_minutes := coalesce(new.break_minutes, 0);
    return new;
  end if;

  -- A FIGURE WITHOUT A BREAK is what a caller sends that does not know the
  -- two columns: create_snabb_pass, and every app installed before this. If
  -- the difference is an ordinary break it is one; if not, it was typed.
  if (tg_op = 'INSERT' and new.break_minutes is null)
     or (tg_op = 'UPDATE'
         and new.planned_hours is distinct from old.planned_hours
         and new.break_minutes is not distinct from old.break_minutes
         and not old.hours_manual
         and new.planned_hours <> app.pass_hours(new.start_time, new.end_time, new.break_minutes)) then
    v_gap := app.pass_span_minutes(new.start_time, new.end_time) - round(new.planned_hours * 60)::int;
    if v_gap between 0 and 60 then
      new.break_minutes := v_gap;
    else
      new.break_minutes := coalesce(new.break_minutes, 0);
      new.hours_manual  := true;
      return new;
    end if;
  end if;

  new.planned_hours := app.pass_hours(new.start_time, new.end_time, new.break_minutes);
  return new;
end $$;

grant execute on function app.tg_pass_derive_hours() to authenticated;

-- Before pass_edit_guard in the alphabet, which is the order they fire in, so
-- the guard judges the figure that will be stored.
create trigger pass_derive_hours
  before insert or update on public.pass
  for each row execute function app.tg_pass_derive_hours();
