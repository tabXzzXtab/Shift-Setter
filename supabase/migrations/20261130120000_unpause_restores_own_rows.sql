-- ============================================================================
-- Unpausing an arbetsledare gives back THEIR OWN days, and nobody else's.
--
-- The bug. tg_account_unpause ran app.sync_leader_day() over every future day
-- on the unpaused leader's projects. sync_leader_day still carried the rule the
-- 2026-11-05 model dropped: put every project_leader member with a worker record
-- on the day as a confirmer. Unpausing leaderA therefore also placed leaderC --
-- the project's other arbetsledare, never on that day -- as a second confirmer.
-- Two confirmers on one project-day, one of whom never stood there: exactly
-- what invariant 4b exists to prevent.
--
-- The rule now (owner, 2026-11-30):
--   * Only the unpaused account's OWN ledare rows, released as 'account_paused'.
--   * Only on future days (the pause took nothing that had started, so the way
--     back takes nothing that has started either).
--   * Only on days not yet confirmed, at either stage.
--   * Only where the day has NO other active confirmer. If somebody was put on
--     the day while this account was paused, that day is theirs now and stays
--     theirs; the paused leader does not get it back.
--   * Never by project membership. Nothing here reads project_leader.
--
-- A fresh row is inserted rather than the released one un-released: the
-- released row is the record that the pause happened (invariant 3's spirit --
-- history is kept, not rewritten). Its envelope is recomputed from the workers
-- now on the day, falling back to the row's own span if nobody is.
--
-- Worker rows released by the pause stay released, as they always have: their
-- slots may already have been refilled, and unpause has never restored them
-- (PAUSE.unpause_does_not_restore).
--
-- app.sync_leader_day() had one caller left, this trigger. With it gone it has
-- none -- swap_leaders, admin_assign_leader, admin_release_leader and
-- create_snabb_pass mention it only in comments -- so it is dropped.
-- ============================================================================

create or replace function app.tg_account_unpause()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  r       record;
  v_start time;
  v_end   time;
begin
  -- Only an arbetsledare holds a confirmer row. An account whose role changed
  -- while paused gets none back.
  if new.role is distinct from 'arbetsledare' or new.deleted_at is not null then
    return null;
  end if;

  for r in
    -- One row per project-day: the most recent pause release, should the
    -- account have been paused more than once.
    select distinct on (t.project_id, t.work_date)
           t.pass_id, t.worker_id, t.project_id, t.work_date,
           t.own_start, t.own_end
    from public.tilldelning t
    join public.worker w on w.id = t.worker_id and w.deleted_at is null
    join public.pass   p on p.id = t.pass_id   and p.deleted_at is null
    left join public.project_day pd
           on pd.project_id = t.project_id and pd.work_date = t.work_date
    where w.account_id      = new.id
      and t.source          = 'ledare'
      and t.released_reason = 'account_paused'
      -- Future: the same test the pause used to take it.
      and app.pass_start_at(p.work_date, p.start_time) > now()
      -- Unconfirmed at either stage.
      and pd.confirmed_at is null
      and pd.stage is distinct from 'admin_confirmed'
      -- Nobody holds the day. Covers this account already being back on it
      -- as well as another arbetsledare placed while it was paused.
      and not exists (
        select 1 from public.tilldelning o
        where o.project_id  = t.project_id
          and o.work_date   = t.work_date
          and o.source      = 'ledare'
          and o.released_at is null
      )
    order by t.project_id, t.work_date, t.released_at desc
  loop
    select min(p2.start_time), max(p2.end_time)
      into v_start, v_end
    from public.tilldelning t
    join public.pass p2 on p2.id = t.pass_id and p2.deleted_at is null
    where t.project_id  = r.project_id
      and t.work_date   = r.work_date
      and t.released_at is null
      and t.source     <> 'ledare';

    insert into public.tilldelning
      (pass_id, worker_id, source, work_date, project_id, own_start, own_end)
    values
      (r.pass_id, r.worker_id, 'ledare', r.work_date, r.project_id,
       coalesce(v_start, r.own_start), coalesce(v_end, r.own_end))
    on conflict do nothing;
  end loop;

  return null;
end $function$;

drop function app.sync_leader_day(uuid, date);
