-- avboka_pass offered other companies' workers as replacements.
--
-- Found by the waterboard QA run, 2026-11-28: removing a worker from a
-- Stresstest AB pass listed "test arbetare", a Bella Service AB employee who
-- had marked förval for that date. The function is SECURITY DEFINER, so RLS
-- on forval/worker/account does not apply inside it, and its "who is free"
-- query had no tenant condition at all. app.guard_tenant() at the top checks
-- the tilldelning being released, not the candidates. Invariant 12: no read
-- crosses a tenancy.
--
-- The write was already safe: place_replacement() calls
-- app.guard_tenant('worker', ...) and refuses with "that worker belongs to
-- another company". What leaked was another employer's staff names, ids and
-- availability.
--
-- Fix: the candidate's worker row must be in the pass's tenancy. app.fill_pass
-- already compares w.tenant_id = r.tenant_id; this is the same condition.
-- Tested by AVBOKA.other_tenants_forval_not_offered, with a negative control
-- that removes it.
--
-- Also: 20261112120000_cancelled_at_tilldelning dropped and recreated
-- public.my_shift, which handed anon the default grants that
-- 20260920160000_views_carry_the_tenant had revoked. Revoked again.

CREATE OR REPLACE FUNCTION public.avboka_pass(p_tilldelning uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row     public.tilldelning;
  v_pass    public.pass;
  v_beyond  boolean;
  v_people  jsonb;
  v_offered integer := 0;
  v         record;
begin
  -- M2b: whose row is this? See app.guard_tenant.
  perform app.guard_tenant('tilldelning', p_tilldelning);
  select t.* into v_row from public.tilldelning t where t.id = p_tilldelning;
  if v_row.id is null then
    raise exception 'no such assignment' using errcode = 'check_violation';
  end if;

  select p.* into v_pass from public.pass p where p.id = v_row.pass_id;

  if not app.leads_project(v_pass.project_id) then
    raise exception 'not your project' using errcode = 'insufficient_privilege';
  end if;

  -- STEP 4b. A leader's row is not a slot and this is not the way off it.
  -- Taking an arbetsledare off a day forces the question of who is answerable
  -- for it, which is Step 5c's popup, not this one.
  if v_row.source = 'ledare' then
    raise exception 'an arbetsledare is not removed this way; a replacement must be chosen'
      using errcode = 'insufficient_privilege';
  end if;

  update public.tilldelning t
  set released_at = now(), released_reason = 'removed_by_leader', released_by = (select auth.uid())
  where t.id = p_tilldelning and t.released_at is null;

  -- Never re-offered to the person taken off. Snabb Pass is the way back.
  insert into public.pass_block (pass_id, worker_id)
  values (v_row.pass_id, v_row.worker_id)
  on conflict do nothing;

  update public.pass_offer o
  set state = 'withdrawn', responded_at = now()
  where o.pass_id = v_row.pass_id and o.worker_id = v_row.worker_id and o.state = 'offered';

  -- WHO IS FREE. Marked the day can-work, still employed, still able to sign
  -- in, not already working that date, and not someone taken off this very
  -- pass. The same filters the tier walk applies, asked as a question instead
  -- of acted on.
  select coalesce(jsonb_agg(jsonb_build_object('worker_id', c.id, 'name', c.name)
                            order by c.name), '[]'::jsonb)
    into v_people
  from (
    select w.id, w.name
    from public.forval f
    join public.worker w  on w.id = f.worker_id and w.deleted_at is null
                         and w.tenant_id = v_pass.tenant_id
    join public.account a on a.id = w.account_id and a.active
    where f.work_date = v_pass.work_date
      and f.can_work
      and not exists (
        select 1 from public.tilldelning t2
        where t2.worker_id = w.id and t2.work_date = v_pass.work_date
          and t2.released_at is null
      )
      and not exists (
        select 1 from public.pass_block b
        where b.pass_id = v_row.pass_id and b.worker_id = w.id
      )
  ) c;

  v_beyond := app.pass_start_at(v_pass.work_date, v_pass.start_time) > now() + interval '5 days';

  -- Cards only when there is nobody to ask. app.fill_pass is reused rather
  -- than reimplemented: with the candidate list empty its förval tiers find
  -- nobody by construction, so what it does here is exactly Tier 3.
  if v_people = '[]'::jsonb and v_beyond then
    select * into v from app.fill_pass(v_row.pass_id);
    v_offered := v.offered;
  end if;

  return jsonb_build_object(
    'pass_id',      v_row.pass_id,
    'work_date',    v_pass.work_date,
    'beyond_five_days', v_beyond,
    'offered',      v_offered,
    'replacements', v_people
  );
end $function$


;

revoke all on public.my_shift from anon;
