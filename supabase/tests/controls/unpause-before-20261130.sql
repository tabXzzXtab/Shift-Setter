-- NEGATIVE CONTROL ONLY. Never applied.
--
-- app.tg_account_unpause() and app.sync_leader_day() exactly as they were live
-- before migration 20261130120000, captured from pg_get_functiondef. Loaded by
-- scripts/test-db.mjs inside a rolled-back transaction to prove that
-- PAUSE.unpause_does_not_place_other_leaders fails against the old behaviour:
-- unpausing one arbetsledare put every member of the project on the day.

CREATE OR REPLACE FUNCTION app.sync_leader_day(p_project uuid, p_date date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start time;
  v_end   time;
  v_pass  uuid;
begin
  -- THE ENVELOPE -- earliest shift start to latest shift end, across every
  -- worker on this project that day. A leader who arrives before the first
  -- person and leaves after the last is the ordinary case.
  select min(p.start_time), max(p.end_time)
    into v_start, v_end
  from public.tilldelning t
  join public.pass p on p.id = t.pass_id and p.deleted_at is null
  where t.project_id  = p_project
    and t.work_date   = p_date
    and t.released_at is null
    and t.source <> 'ledare';

  if v_start is null then
    -- Nobody is on the day, so the reason for the row is gone. Released, not
    -- deleted: if the leader had already clocked in, that stamp is evidence
    -- and invariant 3 does not lose evidence because a schedule changed.
    update public.tilldelning t
    set released_at     = now(),
        released_reason = 'no_workers_left'
    where t.project_id  = p_project
      and t.work_date   = p_date
      and t.source      = 'ledare'
      and t.released_at is null;
    return;
  end if;

  -- The row hangs on the day's first pass. Which one is bookkeeping -- it
  -- occupies no slot there and reads its times from own_start/own_end.
  select p.id into v_pass
  from public.pass p
  where p.project_id = p_project
    and p.work_date  = p_date
    and p.deleted_at is null
  order by p.start_time, p.id
  limit 1;

  -- The envelope moves when workers are added, removed, or their times edited.
  update public.tilldelning t
  set own_start = v_start, own_end = v_end
  where t.project_id  = p_project
    and t.work_date   = p_date
    and t.source      = 'ledare'
    and t.released_at is null
    and (t.own_start is distinct from v_start or t.own_end is distinct from v_end);

  insert into public.tilldelning
    (pass_id, worker_id, source, work_date, project_id, own_start, own_end)
  select v_pass, w.id, 'ledare', p_date, p_project, v_start, v_end
  from public.project_leader pl
  join public.account a on a.id = pl.account_id and a.active
  -- An arbetsledare who never works shifts holds an account with no worker
  -- record (spec Section 3). There is nothing to place, and nothing is wrong.
  join public.worker  w on w.account_id = pl.account_id and w.deleted_at is null
  where pl.project_id = p_project
    and not exists (
      select 1 from public.tilldelning t
      where t.worker_id   = w.id
        and t.work_date   = p_date
        and t.project_id  = p_project
        and t.source      = 'ledare'
        and t.released_at is null
    )
    -- Taken off this day BY A PERSON. A later edit to the schedule must not
    -- quietly put them back on it.
    --
    -- Only a deliberate removal counts. A row released because the shift it
    -- hung on was deleted, or because the last worker left, is the basis
    -- disappearing rather than anyone deciding anything -- and the leader
    -- belongs back on the day the moment there is a day again.
    and not exists (
      select 1 from public.tilldelning t
      where t.worker_id       = w.id
        and t.work_date       = p_date
        and t.project_id      = p_project
        and t.source          = 'ledare'
        and t.released_at    is not null
        and t.released_reason = 'removed_by_leader'
    )
    -- Committed elsewhere that day. Invariant 2's exception is a leader on two
    -- PROJECTS, not a leader working a shift as a worker.
    and not exists (
      select 1 from public.tilldelning t
      where t.worker_id   = w.id
        and t.work_date   = p_date
        and t.released_at is null
        and t.source     <> 'ledare'
    );

  -- ---- THE OTHER HALF OF THE SAME MEMORY --------------------------------
  --
  -- The insert above draws only from project_leader, so it can never bring
  -- back a leader who was not a member of the project: a Step 5c replacement,
  -- or a leader swapped in by Step 5d. Both are placed by hand precisely
  -- BECAUSE they are not members.
  --
  -- When the day emptied, their row was released as 'no_workers_left' -- the
  -- basis disappearing, not a decision anyone made -- and nothing above would
  -- ever consider them again. The day came back led by nobody and flagged as
  -- nothing, which is the unattended day Step 5c exists to make deliberate,
  -- reached without anyone pressing anything. Worse, with no arbetsledare row
  -- on it, invariant 4b falls back to membership and the leader who was
  -- explicitly taken off the day could confirm it.
  --
  -- So the memory is symmetric. 'removed_by_leader' remembers that a person
  -- decided somebody should be off this day and keeps them off it;
  -- 'no_workers_left' remembers who was standing there and puts them back
  -- when there is a day to stand on again.
  insert into public.tilldelning
    (pass_id, worker_id, source, work_date, project_id, own_start, own_end)
  -- DISTINCT resolves an unknown literal before the insert's target type can,
  -- so the cast is explicit here where the plain insert above needs none.
  select distinct v_pass, r.worker_id, 'ledare'::public.assignment_source,
         p_date, p_project, v_start, v_end
  from public.tilldelning r
  join public.worker  w on w.id = r.worker_id and w.deleted_at is null
  join public.account a on a.id = w.account_id and a.active
  where r.project_id      = p_project
    and r.work_date       = p_date
    and r.source          = 'ledare'
    and r.released_reason = 'no_workers_left'
    -- Members are the insert above's business. Letting both reach one worker
    -- would race for the same unique index to no purpose.
    and not exists (
      select 1 from public.project_leader pl
      where pl.project_id = p_project and pl.account_id = w.account_id
    )
    -- Already back on the day.
    and not exists (
      select 1 from public.tilldelning t
      where t.worker_id   = w.id
        and t.work_date   = p_date
        and t.project_id  = p_project
        and t.source      = 'ledare'
        and t.released_at is null
    )
    -- Taken off it by a person since. That decision outranks this memory.
    and not exists (
      select 1 from public.tilldelning t
      where t.worker_id       = w.id
        and t.work_date       = p_date
        and t.project_id      = p_project
        and t.source          = 'ledare'
        and t.released_reason = 'removed_by_leader'
    )
    -- Committed elsewhere that day, exactly as above.
    and not exists (
      select 1 from public.tilldelning t
      where t.worker_id   = w.id
        and t.work_date   = p_date
        and t.released_at is null
        and t.source     <> 'ledare'
    );
end $function$
;

CREATE OR REPLACE FUNCTION app.tg_account_unpause()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
begin
  for r in
    select distinct t.project_id, t.work_date
    from public.project_leader pl
    join public.tilldelning t on t.project_id = pl.project_id
    join public.pass p        on p.id = t.pass_id and p.deleted_at is null
    left join public.project_day pd
           on pd.project_id = t.project_id and pd.work_date = t.work_date
    where pl.account_id = new.id
      and t.released_at is null
      -- Days that still have PEOPLE on them. A leader's own row is not a
      -- reason to place a leader.
      and t.source <> 'ledare'
      and app.pass_start_at(p.work_date, p.start_time) > now()
      and pd.confirmed_at is null
  loop
    perform app.sync_leader_day(r.project_id, r.work_date);
  end loop;

  return null;
end $function$
;
