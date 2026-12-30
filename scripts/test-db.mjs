#!/usr/bin/env node
/**
 * Run the assertion suite against the real database, then run it again once
 * per negative control with that guard disabled.
 *
 * From CLAUDE.md: "Every test suite ships with negative controls: disable the
 * protection, confirm the suite fails at the expected assertion. A suite that
 * would pass with the guard removed proves nothing."
 *
 * A negative control passes only when the suite fails at the SPECIFIC
 * assertion that guard is supposed to hold up. Failing somewhere else means
 * the assertion was resting on something other than the guard, and is a red.
 *
 * Everything runs inside a transaction that is always rolled back, so the
 * database is untouched -- including the disabled triggers.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { connectionString } from "./env.mjs";

const SUITE = readFileSync("supabase/tests/suite.sql", "utf8");

/**
 * Some protections are rules INSIDE a function rather than a droppable object.
 * Those controls are generated from the live definition and one documented
 * substitution, so a control can never drift from the function it is testing --
 * if the text is gone, the control fails loudly instead of quietly passing.
 */
const perturbIn = (signature, find, replace) => async (client) => {
  const { rows } = await client.query(
    `select pg_get_functiondef($1::regprocedure) as def`, [signature],
  );
  // Line endings normalised before matching. A function body carries whatever
  // the migration file had, so a CRLF file made every multi-line control
  // unmatchable -- loudly, but for a reason that has nothing to do with the
  // guard. Postgres does not care which it gets back.
  const def = rows[0].def.replace(/\r\n/g, "\n");
  if (!def.includes(find)) {
    throw new Error(`control text no longer present in ${signature}: ${find.slice(0, 60)}…`);
  }
  return def.replace(find, replace);
};

/** One rule held up in two functions: both are opened. */
const together = (...parts) => async (client) => {
  const sql = [];
  for (const part of parts) sql.push(await part(client));
  return sql.join(";\n");
};

/** A view with one piece of its WHERE taken out. */
const perturbView = (view, find, replace) => async (client) => {
  const { rows } = await client.query("select pg_get_viewdef($1::regclass) as def", [view]);
  if (!rows[0].def.includes(find)) throw new Error(`control text no longer present in ${view}: ${find}`);
  return `create or replace view ${view} as ${rows[0].def.replace(find, replace)}`;
};

/** The tier walk lives in app.fill_pass; most generated controls target it. */
const perturb = (find, replace) => perturbIn("app.fill_pass(uuid)", find, replace);

/** Each control: disable one protection, name the assertion that must then fail. */
const CONTROLS = [
  ["tenant -- the clause every policy is wrapped in",
   // app.in_tenant() made unconditionally true. The one control that proves
   // the whole of M2a rather than any single policy: with it neutered, all 34
   // clauses are decoration and the first cross-tenant read goes through.
   perturbIn("app.in_tenant(uuid)",
             "    p_tenant = app.current_tenant_id()\n" +
             "    or (app.is_super_admin() and not app.is_acting()),",
             "    true,"),
   "TENANT.another_tenants_projects_are_invisible"],

  ["tenant -- one company's projects are not another's to read",
   // The same assertion as above, reached by removing ONE policy's clause
   // instead of the helper. Both matter: the first proves the mechanism is
   // load-bearing, this proves the wiring on a specific table is.
   "drop policy project_staff_select on public.project; " +
   "create policy project_staff_select on public.project for select to authenticated " +
   "using ((deleted_at is null) and (app.leads_project(id) or app.holds_a_day(id) " +
   "or (created_by = (select auth.uid()))))",
   "TENANT.another_tenants_projects_are_invisible"],

  ["tenant -- one company's accounts are not another's to read",
   // account_self_or_admin_select is one of the fourteen that was satisfiable
   // by role alone before M2a: is_admin() with no object reference, true for
   // any admin of any company.
   "drop policy account_self_or_admin_select on public.account; " +
   "create policy account_self_or_admin_select on public.account for select to authenticated " +
   "using ((id = (select auth.uid())) or app.is_admin())",
   "TENANT.another_tenants_accounts_are_invisible"],

  ["tenant -- one company's workers are not another's to read",
   "drop policy worker_self_or_admin_select on public.worker; " +
   "create policy worker_self_or_admin_select on public.worker for select to authenticated " +
   "using ((account_id = (select auth.uid())) or app.is_admin())",
   "TENANT.another_tenants_workers_are_invisible"],

  ["tenant -- the tenant list is your own tenancy, not the customer list",
   // Without the scope a client's admin reads every other client's name and
   // organisationsnummer -- a leak of who else buys the product, which is
   // commercial rather than operational and easy to miss for that reason.
   "drop policy tenant_member_select on public.tenant; " +
   "create policy tenant_member_select on public.tenant for select to authenticated using (true)",
   "TENANT.you_read_only_your_own_tenant_row"],

  ["tenant -- reading across the line is refused; so is writing across it",
   // The WITH CHECK half. Isolation that only covered reads would let one
   // company put shifts on another company's project.
   "drop policy pass_leader_insert on public.pass; " +
   "create policy pass_leader_insert on public.pass for insert to authenticated " +
   "with check (app.leads_project(project_id))",
   "TENANT.you_cannot_write_into_another_tenant"],

  ["tenant -- a view running as its owner still carries the clause",
   // NOT A POLICY, WHICH IS THE POINT. open_pass is security_invoker = false,
   // so it runs as its owner and every one of the 34 policies is skipped. This
   // restores the pre-20260920160000 body -- the live definition with the one
   // app.in_tenant() predicate removed and nothing else touched -- which is
   // precisely the state in which a Bella Service arbetare read another
   // company's project name and site address off Oppna Pass.
   "create or replace view public.open_pass with (security_invoker = false) as " +
   "select p.id as pass_id, p.work_date, p.start_time, p.end_time, " +
   "       p.planned_hours, p.headcount, pr.name as project_name, " +
   "       pr.site_address, p.headcount - count(t.id) as slots_open " +
   "from public.pass p " +
   "  join public.project pr on pr.id = p.project_id and pr.deleted_at is null " +
   "  left join public.tilldelning t on t.pass_id = p.id and t.released_at is null " +
   "where p.deleted_at is null " +
   "  and app.pass_start_at(p.work_date, p.start_time) > now() " +
   "  and not exists (select 1 from public.tilldelning mine " +
   "                  where mine.worker_id = app.current_worker_id() " +
   "                    and mine.work_date = p.work_date " +
   "                    and mine.released_at is null) " +
   "group by p.id, p.work_date, p.start_time, p.end_time, p.planned_hours, " +
   "         p.headcount, pr.name, pr.site_address " +
   "having p.headcount - count(t.id) > 0",
   "TENANT.open_pass_hides_another_tenants_opening"],

  ["tenant -- entering a tenancy narrows the database, not the screen",
   // app.is_acting() forced false, so the super-admin bypass is never
   // suppressed and "entering" becomes a client-side pretence -- which is the
   // exact failure this project's architecture rule exists to forbid.
   perturbIn("app.is_acting()",
             "  select exists (select 1 from app.acting_tenant t where t.account_id = (select auth.uid()))",
             "  select false"),
   "SUPER.entering_narrows_to_that_tenant"],

  ["tenant -- only an operator may enter somebody else's tenancy",
   perturbIn("public.enter_tenant(uuid)", "if not app.is_super_admin() then", "if false then"),
   "SUPER.only_a_super_admin_can_enter"],

  ["tenant -- your own account row is yours wherever you are standing",
   // The policy put back the way M2a first wrote it, with the self test INSIDE
   // the tenant clause. An operator inside a client tenancy then cannot read
   // their own account, and the app cannot tell them who they are.
   "drop policy account_self_or_admin_select on public.account; " +
   "create policy account_self_or_admin_select on public.account for select to authenticated " +
   "using (app.in_tenant(tenant_id) and ((id = (select auth.uid())) or app.is_admin()))",
   "SUPER.can_still_read_their_own_account_while_acting"],

  ["tenant -- the way out works",
   // exit_tenant made a no-op. An operator who entered a client tenancy is
   // then stuck inside it with no route back, which is worse than never
   // having been able to enter.
   perturbIn("public.exit_tenant()",
             "  delete from app.acting_tenant where account_id = (select auth.uid());",
             "  null;"),
   "SUPER.leaving_restores_the_view"],

  ["tenant -- a child row takes its parent's tenant, not the writer's",
   // THE CALLER WINS OVER THE PARENT -- precisely the rule that broke every
   // admin write on the live database, reinstated inside the trigger rather
   // than by restoring the old column default.
   //
   // The first version of this control DID restore the default, and it failed
   // at the wrong place: the suite inserts passes during fixture setup with no
   // acting user, so app.current_tenant_id() was NULL there and the suite died
   // on a not-null constraint long before reaching this assertion. The
   // coalesce keeps those fixture inserts working -- they fall through to the
   // parent exactly as today -- and changes the answer only for a caller who
   // HAS a tenant of their own and is writing onto somebody else's row. That
   // is the one case this assertion is about.
   //
   // The composite key goes too: with the wrong tenant derived, it catches the
   // row first and the suite would die on a foreign key instead of reaching
   // the assertion. Disabling half a protection tests the other half.
   async (client) => {
     const def = await perturbIn(
       "app.tg_tenant_from_parent()",
       "  new.tenant_id := v_tenant;",
       "  new.tenant_id := coalesce(app.current_tenant_id(), v_tenant);")(client);
     return def + "; alter table public.pass drop constraint pass_tenant_matches_project";
   },
   "TENANT.derives_from_parent"],

  ["tenant -- a forged tenant_id is refused, not quietly corrected",
   // Only the mismatch check removed; the derivation still runs. So the forged
   // row is silently rewritten to the parent's tenant and the insert SUCCEEDS
   // -- which is the failure mode worth having a control for. A guard that
   // corrects an attempt without reporting it looks identical to one that
   // never saw it.
   perturbIn("app.tg_tenant_from_parent()",
             "if new.tenant_id is not null and new.tenant_id <> v_tenant then",
             "if false then"),
   "TENANT.rejects_a_forged_tenant"],

  ["tenant -- a notification belongs to the person being told",
   // Same shape as derives_from_parent, on the other parent kind: a
   // notification takes its tenant from the RECIPIENT's account, not from a
   // project. Without it the operator's own tenancy is stamped on a message to
   // somebody else's worker.
   //
   // PERTURBED IN THE FUNCTION, NOT BY DISABLING IT. This used to disable the
   // trigger and put app.current_tenant_id() on the column as a default, which
   // worked only while notifications were written during ASSERTIONS. The push
   // dispatch made them a fixture-time event too -- notify_shift_offered fires
   // on every tilldelning insert, and the fixtures create six. Fixture setup
   // runs with no acting user, so the default evaluated to NULL and the suite
   // died on notification's not-null tenant_id long before reaching this
   // assertion. It went RED reporting a constraint, not a leak.
   //
   // coalesce keeps the fixtures alive -- with no auth the derivation is
   // unchanged -- and changes the answer only for a caller who HAS a tenant of
   // their own and is writing to somebody else's account. That is the one case
   // this assertion is about. The same reason derives_from_parent is written
   // this way, arrived at the same way: by a control that failed somewhere else.
   async (client) => {
     const def = await perturbIn(
       "app.tg_tenant_from_parent()",
       "  new.tenant_id := v_tenant;",
       "  new.tenant_id := case when v_parent = 'account' then coalesce(app.current_tenant_id(), v_tenant) else v_tenant end;")(client);
     // SCOPED TO ACCOUNT-PARENTED ROWS, or this control cannot be reached.
     // tg_tenant_from_parent serves every child table, so perturbing it
     // wholesale is the same change TENANT.derives_from_parent already tests --
     // and that assertion sits earlier in the suite, so the run failed there
     // and never arrived here. Narrowing it to v_parent = 'account' leaves the
     // project-parented tables deriving correctly, lets derives_from_parent
     // pass on its own terms, and breaks exactly the path a notification takes.
     return def +
       '; alter table public.notification drop constraint notification_tenant_matches_account';
   },
   "TENANT.notification_follows_the_recipient"],

  ["push -- a worker placed by somebody else is told",
   // The whole trigger removed. Without it a worker is put on a shift and
   // nothing reaches them -- which is the state this system was in before the
   // dispatch existed, and it looked exactly like working software.
   "drop trigger notify_shift_offered on public.tilldelning",
   "PUSH.a_placed_worker_is_told"],

  ["push -- booking yourself is not announced back to you",
   // The filter widened to the bare <> 'ledare' it nearly shipped as. Every
   // other source stays notified, so the suite gets no further than the one
   // assertion that distinguishes them: 'oppen' is the worker tapping Boka
   // Pass, and a phone buzzing to report what you just did is a system that
   // is not paying attention.
   "drop trigger notify_shift_offered on public.tilldelning; " +
   "create trigger notify_shift_offered after insert on public.tilldelning " +
   "for each row when (new.source <> 'ledare') " +
   "execute function app.tg_notify_shift_offered()",
   "PUSH.self_booking_is_not_announced"],

  ["tenant -- a super admin cannot be minted from inside the app",
   "alter table public.account disable trigger account_super_admin_insert_guard",
   "TENANT.super_admin_is_not_self_service"],

  ["expiry -- a demo that has run out is shut",
   // The clause removed from the one place every policy narrows through. With
   // it gone the tenancy reads exactly as it did the day before its date, which
   // is the state that existed until M3: expires_at printed on the operator's
   // list and enforced nowhere.
   perturbIn("app.current_tenant_id()",
             "        and (tn.expires_at is null or tn.expires_at > now())",
             "        and true"),
   "EXPIRY.an_expired_tenancy_is_shut"],

  ["expiry -- a shut tenancy can still learn that it is shut",
   // tenant_status() made to answer for nobody. The lockout still happens --
   // the assertion above is untouched -- but the app has no way to tell a
   // tenancy that has run out from a product that has broken, which is the
   // difference between a bill and a support call.
   perturbIn("public.tenant_status()",
             "   where a.id = (select auth.uid())",
             "   where a.id = (select auth.uid()) and false"),
   "EXPIRY.it_can_still_be_told_why"],

  ["invariant 11 -- a shut-down admin is not cover",
   // deleted_at dropped from the count, so an account that was removed from
   // the product counts as the admin a company still has.
   perturbIn("app.tg_last_admin_guard()",
             "    and a.deleted_at is null\n", ""),
   "I11.a_shut_down_admin_is_not_cover"],

  ["tenant -- one company cannot hold two tenancies",
   // Back to what create-tenant alone could promise: a SELECT then an INSERT,
   // which two requests in the same second both pass. With the constraint gone
   // the duplicate lands and the suite's rejects() reports a statement that was
   // accepted and must not have been -- at this assertion and no other, since
   // nothing else in the suite inserts a tenancy twice.
   "alter table public.tenant drop constraint tenant_org_nr_key",
   "TENANT.one_company_one_tenancy"],

  ["project -- Tjänster may be absent, never blank",
   // 20261001100000 dropped the NOT NULL and kept the check on purpose. With
   // the check gone a line of spaces lands, and rejects() reports it at this
   // assertion -- nothing else in the suite writes a blank services line.
   "alter table public.project drop constraint project_services_check",
   "PROJECT.services_never_blank"],

  ["stage 2 -- a leader's times go to the leader's row",
   // The routing forced down the OLD path: every corrected span written to the
   // pass. The leader's own_start then never moves, which is the gap this
   // change closed -- an admin could not correct a leader's span at all
   // without moving every worker on the shift to do it.
   perturbIn("public.approve_day(uuid,date,text,jsonb)",
             "if coalesce(v_ledare, false) then", "if false then"),
   "LEDARE.stage2_writes_the_leaders_own_span"],

  // THERE IS NO MIRROR CONTROL FOR "a worker's times still go to the pass",
  // and that is a better answer than a control. Forcing the routing the other
  // way does not silently misfile a worker's span: the check constraint
  // tilldelning_own_span_is_the_leaders refuses the row outright, so the
  // perturbed run dies on the constraint instead of reaching an assertion.
  // The guarantee is stronger than the test would have been, and
  // LEDARE.a_workers_row_has_no_own_span is what states it.

  ["stage 2 -- only a leader's row may carry its own span",
   "alter table public.tilldelning drop constraint tilldelning_own_span_is_the_leaders",
   "LEDARE.a_workers_row_has_no_own_span"],

  ["personlig kalender -- an event is private to its owner and whoever they named",
   // The read policy made permissive. Everything else about the feature still
   // works, which is the point: a calendar that showed everybody everything
   // would look entirely correct to whoever wrote it.
   "drop policy personal_event_select on public.personal_event; " +
   "create policy personal_event_select on public.personal_event for select using (true)",
   "PERSONAL.unnamed_cannot_see"],

  ["personlig kalender -- nobody writes an event in another person's name",
   // ONLY THE WITH CHECK IS PERTURBED. The USING clause is left owner-scoped
   // on purpose: personal_event_write is FOR ALL, so its USING also serves
   // SELECT, and removing it would land on PERSONAL.unnamed_cannot_see -- the
   // control above -- rather than on anything about writing. What is left is
   // the half a USING clause cannot hold up, which is the half that decides
   // whose name a new row may carry.
   "drop policy personal_event_write on public.personal_event; " +
   "create policy personal_event_write on public.personal_event for all " +
   "using (owner_id = (select auth.uid())) with check (true)",
   "PERSONAL.cannot_create_in_another_name"],

  ["personlig kalender -- a reminder is one of the five the form offers",
   // Without the constraint a phone would be handed an offset no screen can
   // show, and the ärende would remind at a time nobody chose.
   "alter table public.personal_event drop constraint personal_event_reminder_is_a_choice",
   "PERSONAL.reminder_is_one_of_the_choices"],

  ["push token -- a handset belongs to whoever signed in last",
   // The primary key moved off the token and onto (account_id, token), which
   // is the shape that looks perfectly reasonable in review: every account
   // keeps its own registration for the device it uses. On a shared site
   // phone it means two live rows for one handset, and the person holding it
   // receives the other one's shifts.
   //
   // THE FUNCTION MOVES WITH IT. Perturbing the key alone makes the upsert die
   // on its own ON CONFLICT clause, which fails the run somewhere that says
   // nothing about who owns a handset. The composite world has to be
   // internally consistent or the control is testing a typo.
   "alter table public.push_token drop constraint push_token_pkey; " +
   "alter table public.push_token add primary key (account_id, token); " +
   "create or replace function public.register_push_token(p_token text, p_platform text) " +
   "returns void language plpgsql security definer set search_path = '' as $ctl$ " +
   "declare v_account uuid := (select auth.uid()); begin " +
   "if v_account is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if; " +
   "insert into public.push_token (token, account_id, platform, updated_at) " +
   "values (btrim(p_token), v_account, p_platform, now()) " +
   "on conflict (account_id, token) do update set platform = excluded.platform, updated_at = now(); " +
   "end $ctl$",
   "PUSH.one_row_per_device"],

  ["push token -- a handset handed to another company changes tenancy too",
   // ONE LINE REMOVED from the ON CONFLICT: the tenant stops following the
   // account. Everything else about the upsert still works, and a handset
   // moving between two people at the SAME company still passes every other
   // PUSH assertion -- which is why this went in unasserted and would have
   // stayed that way.
   //
   // The perturbed run does not produce a wrong row; the composite foreign key
   // (account_id, tenant_id) -> account (id, tenant_id) is INITIALLY IMMEDIATE
   // and refuses the statement outright. So it lands on the accepts(), not on
   // the state check after it.
   perturbIn("public.register_push_token(text,text)",
             "        tenant_id  = excluded.tenant_id,\n",
             ""),
   "PUSH.a_handset_can_cross_tenants"],

  ["push token -- signing out elsewhere cannot silence a handset that moved on",
   // The delete widened to the token alone. Still deletes the right row in the
   // ordinary case, which is why it needs a control: it only misbehaves once a
   // device has changed hands.
   "create or replace function public.forget_push_token(p_token text) " +
   "returns void language sql security definer set search_path = '' as " +
   "$$ delete from public.push_token where token = btrim(p_token) $$",
   "PUSH.forget_is_scoped_to_the_caller"],

  ["push token -- device tokens are not readable from a browser",
   // A select policy that looks like every other one in the schema. Nothing
   // else about the feature changes; what changes is that a logged-in user can
   // enumerate the addresses of other people's phones.
   "create policy push_token_select on public.push_token for select to authenticated using (true); " +
   "grant select on public.push_token to authenticated",
   "PUSH.no_direct_read"],

  ["invariant 2 -- no two assignments whose hours overlap",
   // The index this used to drop is gone: invariant 2 is a no-overlap rule
   // now, and a trigger is what holds it up.
   "drop trigger no_overlapping_assignment on public.tilldelning",
   "I2.two_projects_same_day"],

  ["invariant 2 -- back to back is not an overlap",
   // Half-open made closed. A shift starting exactly where another ends would
   // then count as a clash, which is the case the whole rule exists to allow.
   // Only the second comparison is perturbed; the first would break the
   // refusals above instead and the control would land on the wrong one.
   perturbIn("app.tg_no_overlapping_assignment()",
             "and v_start < app.pass_end_at(p.work_date, p.start_time, p.end_time)",
             "and v_start <= app.pass_end_at(p.work_date, p.start_time, p.end_time)"),
   "I2.back_to_back_is_allowed"],

  // ---- Snabb Pass refuses what it collides with, and nothing else --------
  // (20261006100000: it used to release the clash; now it refuses it.)
  ["a Snabb Pass is not refused by a shift it does not overlap",
   // The time predicate removed from the clash check: every shift that week
   // becomes "a clash". The first Snabb Pass in the suite is back to back
   // with a morning shift and is refused at its own assertion.
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "and app.pass_start_at(p.work_date, p.start_time) < app.pass_end_at(p_date, p_start, p_end)\n" +
             "    and app.pass_start_at(p_date, p_start) < app.pass_end_at(p.work_date, p.start_time, p.end_time)\n" +
             "  order by",
             "  order by"),
   "SNABB.admin_may_create"],

  // ---- planned hours follow the times (20261228180000) -------------------
  ["planned hours follow the times",
   // The sum taken out of the trigger: the bug as it was found, 13,25 h on
   // a pass that ends at 15:10.
   perturbIn("app.tg_pass_derive_hours()",
             "  -- A FIGURE WITHOUT A BREAK",
             "  if tg_op = 'UPDATE' then return new; end if;\n  -- A FIGURE WITHOUT A BREAK"),
   "HOURS.follow_an_edited_end"],

  ["a pass closed early brings its hours with it",
   // Only close_pass exempted, by the seconds nothing else stores.
   perturbIn("app.tg_pass_derive_hours()",
             "  -- A FIGURE WITHOUT A BREAK",
             "  if tg_op = 'UPDATE' and extract(second from new.end_time) <> 0 then return new; end if;\n  -- A FIGURE WITHOUT A BREAK"),
   "HOURS.follow_a_pass_closed_early"],

  ["a manual figure is left alone",
   perturbIn("app.tg_pass_derive_hours()", "  if new.hours_manual then", "  if new.hours_manual and tg_op = 'INSERT' then"),
   "HOURS.a_manual_figure_stays"],

  ["an arbetsledare's own day is not a clash",
   // The source filter removed from the clash check. A leader's ledare row is
   // exempt from invariant 2, so a Snabb Pass on a leader must still go in.
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "and t.source     <> 'ledare'", "and true"),
   "SNABB.leader_row_is_not_a_clash"],

  ["a clash is refused in the admin's own language",
   // The RPC's check removed. Invariant 2's guard still refuses -- the call
   // still fails -- but in its own English, which is what the assertion on
   // the Swedish sentence exists to catch.
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "if v_stuck is not null then", "if false then"),
   "SNABB.refuses_a_clash"],

  // ---- Snabb Pass filing its own day, and the four things it refuses ------
  //
  // EVERY ONE OF THESE IS GUARDED TWICE -- once by the RPC in Swedish, once by
  // app.tg_confirmation_guard() or a CHECK in English -- so removing either
  // layer still leaves the call refused. A control asserting only "it was
  // refused" would pass with the guard gone and prove nothing. That is why
  // each suite assertion tests the SWEDISH SENTENCE: with the RPC's check
  // removed the deeper layer answers instead, in the database's own words,
  // and the assertion fails at exactly the right place.
  ["Före is refused on a day somebody else is already on",
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "if v_other > 0 then", "if false then"),
   "SNABB.fore_refuses_a_shared_day"],

  ["Före is refused on a day that has not happened",
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "if p_date > app.stockholm_today() then", "if false then"),
   "SNABB.fore_refuses_the_future"],

  ["Före is refused with no account of the day",
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "if p_text is null or btrim(p_text) = '' then", "if false then"),
   "SNABB.fore_needs_the_day_account"],

  ["Före is refused while an arbetsledare row has no accepted figure",
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "if v_missing is not null then", "if false then"),
   "SNABB.fore_needs_every_leader_figure"],

  // INVARIANT 1. The accepted figure replaced by the worker's own hours -- the
  // exact failure this route has to be incapable of, because Före closes the
  // day and nobody can correct it afterwards. The fixture accepts 6.25 against
  // a 07:00-15:00 span precisely so that neither the worker's 7.50 nor any
  // derived number can satisfy the assertion by coincidence.
  ["the arbetsledare's accepted hours are what gets filed",
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "set confirmed_hours = (r->>'hours')::numeric",
             "set confirmed_hours = p_hours"),
   "SNABB.fore_takes_the_leaders_accepted_hours"],

  ["the snabb route reaches admin_confirmed at all",
   perturbIn("app.tg_confirmation_guard()",
             "elsif new.confirmed_via = 'snabb' then", "elsif false then"),
   "SNABB.fore_files_the_day"],

  ["Efter bekräftelse tells the arbetsledare",
   perturbIn("public.create_snabb_pass(uuid,uuid,date,time,time,numeric,boolean,text,jsonb)",
             "'snabb_review',", "'day_flagged',"),
   "SNABB.efter_tells_the_leader"],

  ["headcount -- exactly one winner for the last slot",
   "alter table public.tilldelning disable trigger headcount_guard",
   "HEADCOUNT.overfill"],

  ["invariant 3 -- clock stamps are append-only",
   "alter table public.tilldelning disable trigger clock_evidence",
   "I3.original_captured"],

  ["invariants 4/4b/5 on assignments",
   "alter table public.tilldelning disable trigger assignment_write_guard",
   "I5.hours_after_confirm"],

  ["confirmation scope and provenance",
   // Two objects, one protection. The CHECK is a tripwire ON the trigger --
   // it exists to catch a confirmed row whose stage the trigger never set --
   // so leaving it armed while the trigger is off makes every confirmation in
   // the suite die on the tripwire instead of reaching the assertion this
   // control is about. Disabling half a protection tests the other half.
   "alter table public.project_day disable trigger confirmation_guard; " +
   "alter table public.project_day drop constraint project_day_stage_matches_confirmation",
   // I4b.wrong_leader still holds without the trigger -- the project_day RLS
   // policy also scopes leaders to their own projects. Defence in depth, so
   // the first assertion that actually depends on the trigger is this one.
   "BRIST.admin_cannot_confirm_as_leader"],

  ["a surveyed day lands at admin_confirmed, not stage 1",
   // The route stays 'bristsurvey' either way, which is the point: if stage
   // could be read off the route this control would be impossible to write.
   perturbIn("app.tg_confirmation_guard()",
             "new.stage := 'admin_confirmed';", "new.stage := 'leader_confirmed';"),
   "BRIST.survey_is_admin_confirmed"],

  ["the survey derives hours from the clock, not the plan",
   // Invariant 1's one exception, removed. A small, distinctive fragment: the
   // "when " prefix is what keeps this off the identical predicate in the
   // overflow check above it. Both branches then fall back to the planned
   // figure, so a worker who clocked a 6.5 hour day is billed 8.
   perturbIn("public.complete_bristsurvey(uuid, date, text)",
             "when t.clock_in is not null and t.clock_out is not null", "when false"),
   "BRIST.survey_hours_from_clock"],

  // ---- STEP 5c, the flagged day -------------------------------------------
  ["invariant 4b's last line -- a flagged day is outside every leader's scope",
   perturbIn("app.tg_confirmation_guard()",
             "if new.flagged_as is not null then", "if false then"),
   "S5C.leader_cannot_confirm_a_flagged_day"],

  ["a flagged day is confirmed as what it actually was",
   // Without it, a day a worker covered can be closed as one nobody was on,
   // and the two admissions stop being different.
   perturbIn("app.tg_confirmation_guard()",
             "if new.flagged_as is distinct from new.confirmed_via then", "if false then"),
   "S5C.wrong_flag_refused"],

  ["letting a day run unsupervised is the admin's alone",
   perturbIn("app.flag_day(uuid, public.confirmation_source, uuid)",
             "if not app.is_admin() then", "if false then"),
   "S5C.leader_cannot_flag_a_day"],

  ["the ansvarig was on the shift",
   perturbIn("public.make_worker_ansvarig(uuid, uuid)",
             "if not exists (", "if false and not exists ("),
   "S5C.ansvarig_must_be_on_the_shift"],

  ["unpausing puts the arbetsledare back",
   // The pause has a trigger and the reactivation had none, so a leader came
   // back only when some worker's assignment next happened to move.
   "drop trigger account_unpause on public.account",
   "PAUSE.unpause_puts_the_leader_back"],

  ["the survey reads an arbetsledare's own span",
   // Dropped, the fallback takes p.planned_hours off whichever pass the
   // leader's row happens to hang on -- somebody else's figure, frozen into a
   // legal document by the one path that exists to get a day right.
   perturbIn("public.complete_bristsurvey(uuid, date, text)",
             "when t.source = 'ledare' and t.own_start is not null", "when false"),
   "BRIST.leader_hours_from_the_envelope"],

  ["the survey is the admin's alone",
   perturbIn("public.bristsurvey_gaps(uuid, date, date)",
             "if not app.is_admin() then", "if false then"),
   "BRIST.gaps_admin_only"],

  ["\"Vad Vi Gjorde\" required before confirming",
   "alter table public.project_day drop constraint vad_vi_gjorde_required_to_confirm",
   "I6.gjorde_required"],

  ["confirmation provenance is mandatory",
   "alter table public.project_day drop constraint confirmed_fields_together",
   // provenance_required is raised by the trigger too; this is the case only
   // the constraint catches.
   "BRIST.confirmed_by_without_confirmation"],

  // ---- STAGE 2 -------------------------------------------------------------
  // Invariant 5 is two walls now, and each is a separate line in a separate
  // guard. A control per wall, so "confirmation is final" cannot quietly come
  // to mean "final at whichever stage still happens to be enforced".
  ["stage 1 is final for the leader",
   perturbIn("app.tg_confirmation_guard()",
             "if not app.is_admin() then   -- stage 2 is the admin's alone", "if false then"),
   // STAGE2.leader_cannot_approve rests on this wall too, but the leader
   // editing his own confirmed day comes first in the suite and is the same
   // rule: stage 1 is final for whoever made it.
   "I5.day_after_confirm"],

  ["admin_confirmed is terminal -- the day record",
   perturbIn("app.tg_confirmation_guard()",
             "if old.stage = 'admin_confirmed' then", "if false then"),
   // The surveyed day is the first admin_confirmed day the suite tries to
   // move, and re-surveying it is the same wall from the other side. Note it
   // only gets through because now() is transaction-start time and constant --
   // the re-survey writes back the identical confirmed_at, so nothing about
   // the claim looks changed and the approve branch accepts it.
   "BRIST.surveyed_day_is_final"],

  ["admin_confirmed is terminal -- the hours",
   perturbIn("app.tg_assignment_write_guard()",
             "if v_stage = 'admin_confirmed' then", "if false then"),
   "STAGE2.hours_final_after_approval"],

  ["admin_confirmed is terminal -- the times",
   // PASS TIDER lives on the pass, not the assignment, so it has its own guard.
   // Without it the wall protects half a row.
   "drop trigger pass_edit_guard on public.pass",
   "STAGE2.times_final_after_approval"],

  ["reviewing a claim is not making one",
   // The admin may approve the leader's confirmation; he may not put his own
   // name on it. Removed, and stage 2 becomes a way to author a stage 1 claim.
   perturbIn("app.tg_confirmation_guard()",
             "if v_claim_moved and new.stage is not null then", "if false then"),
   "STAGE2.claim_stays_the_leaders"],

  ["a rejection carries the admin's note",
   // Three objects, one rule. The trigger refuses a blank note, and two CHECKs
   // stand behind it -- on the day and on the log row it writes. Leaving either
   // armed makes the suite die on the tripwire instead of reaching the
   // assertion this control is about, so the whole rule comes off at once.
   async (client) =>
     (await perturbIn("app.tg_confirmation_guard()",
                      "if new.rejection_note is null or btrim(new.rejection_note) = '' then",
                      "if false then")(client)) +
     "; alter table public.project_day drop constraint project_day_rejection_fields_together" +
     "; alter table public.day_review drop constraint rejection_carries_a_note",
   "STAGE2.reject_needs_note"],

  ["invariant 11 -- the last active admin",
   "alter table public.account disable trigger last_admin_guard",
   "I11.demote_last_admin"],

  ["invariant 6 -- the document cannot generate with gaps",
   "alter table public.arbetsdagbok disable trigger arbetsdagbok_guard",
   "I6.unconfirmed_day_blocks"],

  ["shift deletion rules",
   "alter table public.pass disable trigger pass_delete_guard",
   "DEL.leader_cannot_delete"],

  ["a deleted shift is never re-offered",
   "alter table public.tilldelning disable trigger block_guard",
   "DEL.no_reoffer_enforced"],

  ["a shift already under way cannot be erased",
   // Only the start-time check. The other assertion about a started shift sits
   // on a pass somebody had clocked in on, so it survives this and the control
   // lands on the fixture nobody touched -- which is why that fixture exists.
   perturbIn("app.tg_pass_delete_guard()",
             "if now() >= app.pass_start_at(old.work_date, old.start_time) then",
             "if false then"),
   "DEL.started_shift_with_nobody_clocked_in"],

  ["a cancelled day is cancelled only when nothing survives",
   // The NOT EXISTS dropped: one shift called off makes the whole day read as
   // called off, with people still working it.
   `create or replace view public.cancelled_day with (security_invoker = false) as ` +
   `select p.project_id, p.work_date, pr.name as project_name, ` +
   `count(*)::integer as cancelled_passes, max(p.deleted_at) as cancelled_at ` +
   `from public.pass p ` +
   `join public.project pr on pr.id = p.project_id and pr.deleted_at is null ` +
   `where p.deleted_at is not null and app.leads_project(p.project_id) ` +
   `group by p.project_id, p.work_date, pr.name`,
   "DEL.a_live_shift_keeps_the_day"],

  ["invariant 10 -- hours hidden until FILED",
   // The masking removed: hours leak the moment a day is confirmed, before any
   // Arbetsdagbok covers it.
   //
   // Generated from the LIVE view, the masking CASE swapped for the bare
   // column (2026-11-30). It used to be a hand-written copy, and every column
   // added since (cancelled_at, the tenant predicate) made `create or replace`
   // refuse -- the control died on "cannot drop columns from view" instead of
   // reaching the assertion.
   async (client) => {
     const { rows } = await client.query(
       `select pg_get_viewdef('public.my_shift'::regclass, true) as d`);
     const mask = /CASE\s+WHEN \(EXISTS \( SELECT 1\s+FROM arbetsdagbok a\s+WHERE a\.project_id = p\.project_id AND p\.work_date <@ a\.covered\)\) THEN [\s\S]*?\s+END AS confirmed_hours/;
     if (!mask.test(rows[0].d)) throw new Error("control text no longer present in public.my_shift");
     return "create or replace view public.my_shift with (security_invoker = false) as " +
            rows[0].d.replace(mask, "t.confirmed_hours::numeric AS confirmed_hours");
   },
   "I10.hours_hidden_until_filed"],

  ["a worker must never see a colleague's personal data",
   "alter table public.worker disable row level security",
   "RLS.worker_sees_only_self"],

  ["the exclusion filter, before any tier",
   perturb("and f.worker_id not in (select worker_id from excluded)", "and true"),
   // Without it, w3 is hand-picked AND already working that date, so they sort
   // into the second slot ahead of w2 -- and their insert then dies on
   // invariant 2's index, leaving the slot unfilled. w2 never gets it.
   "TIER.tier2_other_forvalda"],

  ["lateness pushes a worker down the list",
   perturb("+ late_unspent as rank_in_tier", "+ 0 as rank_in_tier"),
   "TIER.lateness_demotes"],

  ["Handplocka is for arbetare",
   // Hand-picking fills the slots a pass demanded, and an arbetsledare never
   // occupies one. Off, and a leader can be picked onto a worker slot -- which
   // is how Step 4b then skips them and the day loses the person answerable
   // for it. The list in Skapa Pass is decorative; this is the boundary.
   "alter table public.pass_batch_handpick disable trigger handpick_is_an_arbetare",
   "HANDPICK.leader_refused"],

  ["and an arbetare can still be hand-picked",
   // The other direction of the same guard, and the reason it needs its own
   // control: switching the trigger OFF cannot fail HANDPICK.arbetare_accepted,
   // so nothing above holds up the ordinary case. Refuse everyone instead and
   // Handplocka becomes a list that names people it will not accept -- which
   // the refusal control would happily report as a pass.
   //
   // The `if` and the `then` are load-bearing: `<> 'arbetare'` appears in the
   // comment above the test, and a find that matched prose would rewrite the
   // comment and prove nothing.
   perturbIn("app.tg_handpick_is_an_arbetare()",
             "if v_role is distinct from 'arbetare' then", "if true then"),
   "HANDPICK.arbetare_can_be_picked"],

  ["cant-work is not asked again",
   // A small, distinctive fragment rather than the whole clause: reindenting
   // the function must not silently un-target its own control. Flipping the
   // predicate to false makes the NOT EXISTS always true, so the exclusion
   // stops applying and everyone is offered the day.
   perturb("and not f.can_work", "and false"),
   "TIER3.no_offer_when_cant_work"],

  ["invariant 11 -- the last admin is THIS company's",
   // The count put back the way it was: every admin in the database. Another
   // company's admins then stand in for a client's, and the client can be
   // left with nobody who can administer their own site.
   perturbIn("app.tg_last_admin_guard()",
             "    and a.tenant_id = old.tenant_id;", ";"),
   "I11.last_admin_of_a_company_is_protected"],

  ["invariant 11 -- an admin moved out is an admin lost",
   // The early exit put back: "still an active admin" without asking of WHICH
   // company, which is true of an account moved to another tenancy -- and the
   // count that would have caught it never runs.
   perturbIn("app.tg_last_admin_guard()",
             "and new.active\n     and new.tenant_id = old.tenant_id then",
             "and new.active then"),
   "I11.moving_the_last_admin_out_is_refused"],

  ["a flagged day is told to its own company",
   // The fan-out widened back to every active admin everywhere. The `or` that
   // follows is left standing, so what this removes is the tenancy clause and
   // nothing else.
   perturbIn("app.flag_day(uuid, public.confirmation_source, uuid)",
             "and (a.tenant_id = v_row.tenant_id", "and (true"),
   "FLAG.does_not_notify_another_company"],

  ["a decline is this worker's own answer, and reversible",
   // The gate put back the way it was: `offered` only. Öppna Pass then lists
   // the shift they turned down and refuses to book it -- the state this
   // change exists to end, and the state a passing suite must not tolerate.
   perturbIn("public.accept_offer(uuid)",
             "and o.state in ('offered', 'declined')) then",
             "and o.state = 'offered') then"),
   "OPPNA.a_decline_can_be_taken_back"],

  ["a shift nobody offered you is not yours to book",
   // The other direction: the gate stops asking WHOSE offer it is, so any
   // open row on the pass lets anybody in and the tier walk's ranking becomes
   // advisory. Two lines, because `where o.pass_id = p_pass` alone appears
   // again in the close-out below.
   perturbIn("public.accept_offer(uuid)",
             "where o.pass_id = p_pass and o.worker_id = v_worker\n"
               + "                   and o.state in ('offered', 'declined')) then",
             "where o.pass_id = p_pass) then"),
   "OPPNA.never_offered_is_still_refused"],

  ["the five-day cutoff on the cascade",
   // Inside five days nothing fires automatically. Move the cutoff to zero and
   // the near case starts cascading, which is exactly what it must not do.
   perturbIn("public.release_assignment(uuid, public.release_reason)",
             "interval '5 days'", "interval '0 days'"),
   "CASCADE.no_autofill_inside_five_days"],

  ["Snabb Pass bypasses the headcount",
   // One line, so the control cannot be broken by reindenting the function.
   // Flipping the condition to false makes the guard apply to Snabb Pass too,
   // and the full pass then refuses the second person.
   perturbIn("app.tg_headcount_guard()", "if new.source = 'snabb' then", "if false then"),
   "SNABB.bypasses_headcount"],

  // ---- AVBOKA PASS, Step 5b -----------------------------------------------
  ["the cards wait until there is nobody to ask",
   // Dropping the "nobody free" half sends Acceptera Pass out over the top of
   // a popup that is about to be answered -- the exact thing Step 5b's
   // ordering exists to prevent.
   perturbIn("public.avboka_pass(uuid)",
             "if v_people = '[]'::jsonb and v_beyond then", "if v_beyond then"),
   // fill_pass walks the förval tiers before it offers anything, so the first
   // thing that breaks is the slot filling itself while the popup is open --
   // the same guard, caught one assertion earlier.
   "AVBOKA.no_autofill_when_someone_free"],

  ["the popup fires inside five days too",
   // Making the popup obey the five-day rule as well collapses manual
   // placement into the automatic path, and a leader standing in front of the
   // day loses the one thing they were there to do.
   perturbIn("public.avboka_pass(uuid)",
             "if v_people = '[]'::jsonb and v_beyond then",
             "if not v_beyond then v_people := '[]'::jsonb; end if; if v_people = '[]'::jsonb and v_beyond then"),
   "AVBOKA.popup_inside_five_days"],

  ["a replacement must not already be working that day",
   // INVARIANT 2 as a question rather than a refusal: without the filter the
   // popup offers someone who is already booked, and picking them raises.
   perturbIn("public.avboka_pass(uuid)",
             "where t2.worker_id = w.id and t2.work_date = v_pass.work_date",
             "where t2.worker_id = w.id and t2.work_date = 'epoch'::date"),
   "AVBOKA.busy_forval_not_offered"],

  ["a replacement comes from the pass's own company",
   // INVARIANT 12. The function is SECURITY DEFINER, so this condition is the
   // only thing between the popup and every company's förval (QA 2026-11-28).
   perturbIn("public.avboka_pass(uuid)",
             "and w.tenant_id = v_pass.tenant_id", ""),
   "AVBOKA.other_tenants_forval_not_offered"],

  // ---- BOLAG SETTINGS (20261128190000) -------------------------------------
  ["a company's settings are not another company's to read",
   "drop policy bolag_settings_select on public.bolag_settings;" +
   "create policy bolag_settings_select on public.bolag_settings for select to authenticated using (true);",
   "BOLAG.other_company_cannot_read"],

  ["only an admin writes the company's settings",
   "drop policy bolag_settings_update on public.bolag_settings;" +
   "create policy bolag_settings_update on public.bolag_settings for update to authenticated" +
   " using (app.in_tenant(tenant_id)) with check (app.in_tenant(tenant_id));",
   "BOLAG.only_admin_writes"],

  ["taking someone off is the project's leader's to do",
   perturbIn("public.avboka_pass(uuid)",
             "if not app.leads_project(v_pass.project_id) then", "if false then"),
   "AVBOKA.other_leader_refused"],

  // ---- STEP 4b, the arbetsledare as the day's confirmer (2026-11-05) -------
  //
  // The four controls that stood here aimed at the leader_day trigger and
  // app.sync_leader_day(), both gone by design. These aim at what replaced
  // them: app.tg_place_self_as_confirmer() and the two admin routes.

  ["an arbetsledare placed on a day becomes its confirmer",
   "alter table public.tilldelning disable trigger place_self_as_confirmer",
   "STEP4B.leader_placed"],

  ["only an arbetsledare's worker row makes a confirmer",
   // The role test gone: any worker landing on a day with no confirmer becomes
   // it, so an arbetare placed alone is suddenly the one who confirms.
   //
   // Lands on I2, not STEP4B.workers_alone_place_no_confirmer, and that is the
   // truth rather than a workaround: the first arbetare the suite places (w1,
   // day -1) gets a confirmer row on top of their shift, two live rows where
   // invariant 2's fixture expects one. I2 rests on this guard as much as
   // STEP4B does, and comes first.
   perturbIn("app.tg_place_self_as_confirmer()",
             "where a.role       = 'arbetsledare'", "where true"),
   "I2.release_frees_day"],

  ["the confirmer's span is the workers' envelope, not one shift's times",
   // Earliest start becomes latest start: the leader arrives when the last
   // person does, which is precisely what the envelope exists to deny.
   perturbIn("app.tg_place_self_as_confirmer()",
             "select min(p2.start_time), max(p2.end_time)",
             "select max(p2.start_time), max(p2.end_time)"),
   "STEP4B.envelope_is_the_workers_span"],

  ["a day that has a confirmer gets no second one",
   // The unique index is per worker, so this check is the whole rule.
   perturbIn("app.tg_place_self_as_confirmer()",
             "-- Is there already an active confirmer for this project-day?\n  if exists (",
             "-- Is there already an active confirmer for this project-day?\n  if false and exists ("),
   "STEP4B.one_confirmer_per_day"],

  ["admin_assign_leader puts only an arbetsledare on the day",
   perturbIn("public.admin_assign_leader(uuid,uuid)",
             "where a.role      = 'arbetsledare'", "where true"),
   "STEP4B.assign_leader_refuses_an_arbetare"],

  ["moving the confirmer is the admin's to do",
   perturbIn("public.transfer_confirmation(uuid,uuid)",
             "if not app.is_admin() then", "if false then"),
   "STEP4B.transfer_is_the_admins"],

  ["the confirmer moves only to someone on the day",
   perturbIn("public.transfer_confirmation(uuid,uuid)",
             "if not exists (", "if false and not exists ("),
   "STEP4B.transfer_target_on_the_day"],

  // ---- unpausing an arbetsledare (20261130120000) ---------------------------

  ["unpausing one arbetsledare puts nobody else on the day",
   // The functions exactly as they were before the fix: unpause ran
   // sync_leader_day(), which placed every member of the project.
   readFileSync("supabase/tests/controls/unpause-before-20261130.sql", "utf8"),
   "PAUSE.unpause_does_not_place_other_leaders"],

  ["a day taken while the account was paused stays taken",
   // The "nobody holds the day" test gone: the paused leader is put back on
   // top of the arbetsledare given the day in the meantime.
   perturbIn("app.tg_account_unpause()",
             "and o.released_at is null", "and false"),
   "PAUSE.unpause_leaves_a_taken_day"],

  // ---- BYTA PLATS, two leaders trading a day ------------------------------
  ["a swap is the admin's to make",
   perturbIn("public.swap_partners(uuid)",
             "if not app.is_admin() then", "if false then"),
   "SWAP.leader_cannot_initiate"],

  // SWAP.survives_a_roster_edit lost its own control on 2026-11-30. It aimed
  // at the release reason sync_leader_day read as "a person decided this";
  // that function is gone and the reason no longer decides anything. What
  // keeps the swapped-out leader off the day now is place_self_as_confirmer's
  // one-confirmer check, and disabling that lands first on
  // STEP4B.one_confirmer_per_day (above), which is the same guard.

  // ---- INVARIANT 4b, day-scoped -------------------------------------------
  //
  // Two controls because the rule has two halves and they are held up by two
  // different pieces. Reverting confirms_project() to a membership test breaks
  // BOTH assertions, so the refusal is asserted first in the suite and this
  // control lands on it; the permission is left to a control that touches only
  // the trigger's gate, where the refusal still holds.
  ["a leader who was not on the day cannot confirm it",
   // Straight back to the old rule: membership, whoever actually stood there.
   perturbIn("app.confirms_project(uuid, date)",
             "then app.holds_the_day(p_project, p_work_date)",
             "then exists (select 1 from public.project_leader pl2 " +
             "where pl2.project_id = p_project and pl2.account_id = (select auth.uid()))"),
   "SWAP.swapped_out_cannot_confirm"],

  ["a leader who WAS on the day can reach it",
   // The gate before the stage 1 test. Without the day clause it admits only
   // members, so the swapped-in leader is turned away one step early -- while
   // the swapped-out leader, who is a member, still reaches confirms_project()
   // and is still correctly refused there.
   perturbIn("app.tg_confirmation_guard()",
             "if not (app.leads_project(new.project_id) or app.holds_the_day(new.project_id, new.work_date)) then",
             "if not app.leads_project(new.project_id) then"),
   "SWAP.swapped_in_can_confirm"],

  // ---- PAUSE, both halves of it -------------------------------------------
  ["a paused account gives up what it has not started",
   // The whole trigger. Without it a paused person keeps every future shift
   // and the schedule shows somebody who can no longer sign in.
   "drop trigger account_pause on public.account",
   "PAUSE.releases_future"],

  ["a pause takes the future, never the shift already running",
   // The time filter alone. Everything else about the pause still works, so
   // releases_future passes and this lands on the one assertion the filter
   // holds up. Perturbed to the DAY rather than removed outright: releasing
   // every past shift makes the pause collide with invariant 5 on a day that
   // is already admin_confirmed, and the suite would die on that instead of
   // on the assertion. This releases today and nothing earlier, which is
   // exactly the mistake the filter prevents.
   perturbIn("app.tg_account_pause()",
             "      and app.pass_start_at(p.work_date, p.start_time) > now()\n" +
             "      and not exists",
             "      and p.work_date >= app.stockholm_today()\n      and not exists"),
   "PAUSE.keeps_started_shift"],

  // ---- the two holes found reading Step 5c against the spec ---------------

  // S5C.replacement_returns_when_the_day_does lost its control on 2026-11-30.
  // It removed sync_leader_day's memory of a released 'no_workers_left' row;
  // that function is gone, and since 2026-11-05 nothing releases a confirmer
  // when the day empties, so there is no memory left to remove. The assertion
  // stays: it still states the property, which now holds by construction.

  ["a worker is made ansvarig only when no arbetsledare is free",
   // The candidate set emptied, so the guard can never find anybody and the
   // fallback becomes an alternative -- which is the whole difference between
   // covering a gap and choosing to run a day without a supervisor.
   perturbIn("public.make_worker_ansvarig(uuid,uuid)",
             "and a.role = 'arbetsledare'", "and false"),
   "S5C.ansvarig_needs_no_leader_free"],

  // ---- the late mark the confirmation writes -------------------------------
  // One line, perturbed both ways: it has to let the confirmation through AND
  // keep everyone out of their own late marks, and breaking either direction
  // has to be caught by a different assertion.

  ["the confirmation's own late mark gets through",
   // The `if ` matters: the same expression appears in the comment above the
   // test, and a bare find would rewrite that instead and prove nothing.
   perturbIn("app.tg_worker_self_edit_guard()", "if pg_trigger_depth() > 1", "if false"),
   "LATE.leader_confirms_a_late_day"],

  ["and nobody reaches their own late marks by hand",
   // The depth test is the only thing separating the confirmation's write from
   // a person's. Without it a tidy +1 on your own row looks identical.
   perturbIn("app.tg_worker_self_edit_guard()", "if pg_trigger_depth() > 1", "if true"),
   "LATE.self_edit_still_refused"],

  // ---- redigera och ta bort projekt ---------------------------------------
  // Four controls, because the feature rests on four separate things: two
  // rules inside the function, and both halves of the policy.

  ["a project with somebody on a future day cannot be deleted",
   // The refusal short-circuited. Past work still would not block -- that is
   // the assertion below this one, and it must keep passing.
   perturbIn("public.delete_project(uuid,boolean)", "if not p_cancel_future and exists (", "if false and exists ("),
   "PROJEKT.active_passes_block"],

  ["deleting a project is an admin act",
   // Without the gate the leader of the project deletes it, which is exactly
   // the confusion app.leads_project() would have introduced here.
   perturbIn("public.delete_project(uuid,boolean)", "if not app.is_admin() then", "if false then"),
   "PROJEKT.admin_only"],

  ["invariant 8 -- a deleted project leaves the admin's reads",
   // USING widened back to what it was before this migration. WITH CHECK is
   // left strict, so the direct-update assertion still passes and this control
   // can only land on the read.
   "drop policy if exists project_admin_write on public.project; " +
   "create policy project_admin_write on public.project for all to authenticated " +
   "using (app.is_admin()) with check (app.is_admin() and deleted_at is null)",
   "PROJEKT.invisible_after_delete"],

  // ---- ta bort projekt varnar, och avbokar sedan (20261006170000) ---------

  ["going past the warning cancels the passes the Ta bort pass way",
   // Without the loop the project goes and its future pass stays live with
   // somebody on it -- booked onto a project that no longer exists.
   perturbIn("public.delete_project(uuid,boolean)",
             "    perform public.delete_pass(r.id);", "    null;"),
   "DELPROJ.cancel_releases_and_tells"],

  ["a shift running now refuses even past the warning",
   perturbIn("public.delete_project(uuid,boolean)",
             "refused whatever the caller says.\n  if exists (",
             "refused whatever the caller says.\n  if false and exists ("),
   "DELPROJ.running_still_refuses"],

  ["the warning counts only the people a press would cancel",
   // Counting the leader too, or released rows, inflates the number the
   // admin reads before deciding.
   perturbIn("public.project_delete_impact(uuid)",
             "and t.released_at is null and t.source <> 'ledare'),", "),"),
   "DELPROJ.impact_counts"],

  ["deleted_at is never set by a client UPDATE",
   // The policy exactly as it stood BEFORE this migration, both halves widened.
   //
   // Widening one half proves nothing, and this control failed until it was
   // measured: on an ALL policy the USING expression is applied to the row an
   // UPDATE produces as well as to the row it reads, so USING alone refuses
   // the write and WITH CHECK alone refuses it too. Either half is sufficient
   // and neither is necessary, which makes the pair the guard and the whole
   // pre-migration policy the only honest thing to remove.
   //
   // Hand-checked against the live database, all four ways round: shipped,
   // USING-widened and CHECK-widened all raise; both-widened sets deleted_at.
   "drop policy if exists project_admin_write on public.project; " +
   "create policy project_admin_write on public.project for all to authenticated " +
   "using (app.is_admin()) with check (app.is_admin())",
   "PROJEKT.no_direct_soft_delete"],

  // ---- arbetsledaren skapar projekt ---------------------------------------
  // Ten controls, because the feature is ten separate things: two policies
  // added, one widened, one written a particular way, two triggers and the
  // three clauses of a view. Removing any one of them has to land somewhere
  // different from the other nine.

  ["an arbetsledare creates a project at all",
   // The insert policy dropped. project_admin_write is untouched, so the admin
   // keeps creating and the suite lands on the leader's insert and nowhere
   // else -- which is the whole of what this migration handed over.
   "drop policy if exists project_staff_insert on public.project",
   "LEDPROJ.leader_creates"],

  ["a project is not created in somebody else's name",
   // The forced authorship made a passthrough, so the id the client sent
   // stands. created_by decides who may name a project's leaders, so a column
   // the caller controls is a claim on somebody else's project.
   perturbIn("app.tg_project_created_by()",
             "new.created_by := (select auth.uid());",
             "new.created_by := new.created_by;"),
   "LEDPROJ.created_by_is_forced"],

  ["a leader reads back the project they just made",
   // The select policy exactly as it stood before this migration. Between the
   // client's two statements there is no project_leader row yet, so without
   // the created_project clause the row is invisible to its own author: the
   // RETURNING comes back empty and the form reports failure over a project
   // that exists.
   "drop policy if exists project_staff_select on public.project; " +
   "create policy project_staff_select on public.project for select " +
   "using (deleted_at is null and (app.leads_project(id) or app.holds_a_day(id)))",
   "LEDPROJ.creator_reads_it_back"],

  ["the read-back clause tests the row, not the table",
   // The same policy written with app.created_project(id) -- which is what it
   // looked like first, and it passes every assertion but one. The helper is
   // STABLE, so it sees the snapshot the command started with and cannot see
   // the row that command is inserting: ordinary SELECTs are fine and the
   // RETURNING clause the client actually sends raises "new row violates
   // row-level security policy". This control is the difference between the
   // two forms, and nothing else distinguishes them.
   "drop policy if exists project_staff_select on public.project; " +
   "create policy project_staff_select on public.project for select " +
   "using (deleted_at is null and (app.leads_project(id) or app.holds_a_day(id) " +
   "or app.created_project(id)))",
   "LEDPROJ.insert_returns_the_row"],

  ["naming a project's leaders is scoped to the project you made",
   // The scope removed, leaving "any member of staff may add anybody to
   // anything" -- which is what keying this on leads_project() would have come
   // to as well.
   "drop policy if exists project_leader_creator_insert on public.project_leader; " +
   "create policy project_leader_creator_insert on public.project_leader " +
   "for insert to authenticated with check (app.is_staff())",
   "LEDPROJ.not_on_someone_elses_project"],

  ["only an arbetsledare can be made responsible for a project",
   // The role trigger dropped. It lands on the arbetare first, which is the
   // invariant 4 half; the admin half is the assertion directly after it and
   // rests on the same object.
   "drop trigger project_leader_is_a_leader on public.project_leader",
   "LEDPROJ.arbetare_cannot_be_responsible"],

  ["creating a project is not editing it",
   // The UPDATE the split withheld, handed back as a policy of its own rather
   // than by widening project_staff_insert to FOR ALL: a FOR ALL policy's
   // USING would widen what a leader can READ as well, and the control would
   // land on a visibility assertion instead of on the edit.
   "create policy project_staff_update on public.project for update to authenticated " +
   "using (app.is_staff() and deleted_at is null) " +
   "with check (app.is_staff() and deleted_at is null)",
   "LEDPROJ.creator_cannot_edit"],

  // The three clauses of the picker's list. It is a view and not a policy, so
  // each clause is removed on its own -- the same reason worker_roster carries
  // its guard in a WHERE rather than in a grant.

  ["the picker's list is staff only",
   "create or replace view public.arbetsledare_roster with (security_invoker = false) as " +
   "select a.id, coalesce(w.name, u.raw_user_meta_data->>'name') as name " +
   "from public.account a " +
   "left join public.worker w on w.account_id = a.id and w.deleted_at is null " +
   "left join auth.users u on u.id = a.id " +
   "where a.role = 'arbetsledare' and a.active",
   "LEDPROJ.roster_is_staff_only"],

  ["the picker's list holds arbetsledare and nobody else",
   "create or replace view public.arbetsledare_roster with (security_invoker = false) as " +
   "select a.id, coalesce(w.name, u.raw_user_meta_data->>'name') as name " +
   "from public.account a " +
   "left join public.worker w on w.account_id = a.id and w.deleted_at is null " +
   "left join auth.users u on u.id = a.id " +
   "where a.active and app.is_staff()",
   "LEDPROJ.roster_is_leaders_only"],

  ["the picker's list skips a paused leader",
   "create or replace view public.arbetsledare_roster with (security_invoker = false) as " +
   "select a.id, coalesce(w.name, u.raw_user_meta_data->>'name') as name " +
   "from public.account a " +
   "left join public.worker w on w.account_id = a.id and w.deleted_at is null " +
   "left join auth.users u on u.id = a.id " +
   "where a.role = 'arbetsledare' and app.is_staff()",
   "LEDPROJ.roster_skips_paused"],

  // ---- Stäng Pågående Pass ------------------------------------------------
  ["ending a running pass is the admin's alone",
   perturbIn("public.close_pass(uuid,numeric)",
             "if not app.is_admin() then", "if false then"),
   "CLOSE.leader_cannot_close"],

  ["closing keeps the hours of whoever turned up",
   // The clock_in split removed from the release, so everyone comes off the
   // pass -- and the Arbetsdagbok reads released_at is null, so the hours the
   // first one actually worked would print nowhere. This is the whole reason
   // closing is not "delete, but for active passes".
   perturbIn("public.close_pass(uuid,numeric)",
             "    and t.clock_in is null;", "    and true;"),
   "CLOSE.clocked_in_keeps_the_hours"],

  ["closing never invents a clock-out",
   // Invariant 3. Stamping one at closure would read as the worker having
   // stamped out themselves, in the one place the system treats as evidence.
   perturbIn("public.close_pass(uuid,numeric)",
             "  set confirmed_hours = p_hours",
             "  set confirmed_hours = p_hours, clock_out = v_now"),
   "CLOSE.no_clock_out_is_invented"],

  // NO CONTROL FOR CLOSE.does_not_confirm_the_day, and not for want of trying.
  // The assertion guards an ABSENCE: close_pass simply contains no confirmation,
  // so there is no guard to disable -- the same shape as the flag-freeze and
  // the swap project filter, both dropped earlier for the same reason.
  //
  // The attempt was still worth making. Perturbing close_pass to write the day
  // to admin_confirmed does not produce a wrong value, it produces a REFUSAL:
  // "day X is not over yet; its last shift ends ...". Invariant 5 stops a
  // fourth route to admin_confirmed from existing at all while the pass it
  // closes is still running, which is a stronger answer than the control would
  // have been. The assertion stays as a tripwire for the day somebody adds one.

  ["invariant 7 -- project creation is a gate",
   `alter table public.project drop constraint ` +
   `"${"project_bestallare_orgnr_check"}"`,
   "I7.blank_orgnr_rejected"],

  // ---- ALLA KONTON ---------------------------------------------------------

  ["alla konton -- a removed account leaves the admin's sight",
   // The view put back the way it was before the migration. Removal still
   // works in every other respect; the admin simply goes on seeing the people
   // they removed, which is the whole of what the filter is for.
   //
   // Generated from the LIVE view with only that filter removed (2026-11-30).
   // The hand-written copy lost has_seen_tour and the tenant predicate as the
   // view grew, and died on "cannot drop columns from view".
   async (client) => {
     const { rows } = await client.query(
       `select pg_get_viewdef('public.account_directory'::regclass, true) as d`);
     const filter = "WHERE a.deleted_at IS NULL AND ";
     if (!rows[0].d.includes(filter)) throw new Error("control text no longer present in public.account_directory");
     return "create or replace view public.account_directory with (security_invoker = false) as " +
            rows[0].d.replace(filter, "WHERE ");
   },
   "KONTO.removed_leaves_the_directory"],

  ["alla konton -- history is what makes an account unerasable",
   // The RESTRICT dropped. delete_account can no longer tell the two cases
   // apart and erases somebody who has stood on a shift -- taking the name off
   // hours an Arbetsdagbok already reports. Invariant 3. The function asks the
   // constraint precisely so that it cannot be wrong about this, and this is
   // the control that proves it is the constraint being asked.
   // Both keys to worker: the one that carries the tenancy holds it up as well.
   "alter table public.tilldelning drop constraint tilldelning_worker_id_fkey, drop constraint tilldelning_worker_tenant",
   "KONTO.history_is_shut_down"],

  ["alla konton -- a shut-down account's worker is soft-deleted",
   // INVARIANT 8. Without it the account is inactive but the worker row is
   // still live, so every roster and every sum goes on counting them.
   perturbIn("app.shut_account(uuid)",
             "avatar_url = null, deleted_at = coalesce(deleted_at, now()),", "avatar_url = null,"),
   "KONTO.history_worker_soft_deleted"],

  ["alla konton -- only an admin removes an account",
   perturbIn("public.may_delete_account(uuid,uuid,boolean)",
             "if not app.is_admin() then", "if false then"),
   "KONTO.arbetare_cannot_remove"],

  ["alla konton -- nobody removes their own account",
   perturbIn("public.delete_account(uuid)",
             "if p_account = (select auth.uid()) then", "if false then"),
   "KONTO.cannot_remove_self"],

  ["alla konton -- a face belongs to one account",
   // The path test dropped from the write policy, so anyone may write into
   // anyone's folder -- including over somebody else's face.
   "drop policy avatars_write on storage.objects; " +
   "create policy avatars_write on storage.objects for insert to authenticated " +
   "with check (bucket_id = 'avatars')",
   "KONTO.avatar_foreign_upload_rejected"],

  ["alla konton -- a face is not public",
   // The read policy made permissive. Every screen still looks right; a
   // colleague's photograph is simply readable by every logged-in person.
   "drop policy avatars_read on storage.objects; " +
   "create policy avatars_read on storage.objects for select to authenticated " +
   "using (bucket_id = 'avatars')",
   "KONTO.avatar_is_not_public"],

  // ---- ANALYTICS -------------------------------------------------------------
  // The insert policy's three clauses, one at a time, then the column check,
  // the read wall and the operator guard. Each leaves the rest of the table
  // working, so each lands on its own assertion.

  ["analytics -- you file as the role you hold",
   "drop policy analytics_event_insert on public.analytics_event; " +
   "create policy analytics_event_insert on public.analytics_event for insert to authenticated " +
   "with check (app.in_tenant(tenant_id) and not app.is_super_admin())",
   "ANALYTICS.no_filing_as_another_role"],

  ["analytics -- you file into your own company",
   "drop policy analytics_event_insert on public.analytics_event; " +
   "create policy analytics_event_insert on public.analytics_event for insert to authenticated " +
   "with check (coalesce(role = app.current_role(), false) and not app.is_super_admin())",
   "ANALYTICS.no_filing_into_another_tenant"],

  ["analytics -- the operator files nothing",
   "drop policy analytics_event_insert on public.analytics_event; " +
   "create policy analytics_event_insert on public.analytics_event for insert to authenticated " +
   "with check (app.in_tenant(tenant_id) and coalesce(role = app.current_role(), false))",
   "ANALYTICS.the_operator_files_nothing"],

  ["analytics -- an element is an identifier, never text",
   "alter table public.analytics_event drop constraint analytics_event_element_check",
   "ANALYTICS.no_text_in_an_element"],

  ["analytics -- the raw rows are nobody's to read",
   // What a well-meant "let admins see their own numbers" would look like.
   "grant select on public.analytics_event to authenticated; " +
   "create policy analytics_leak on public.analytics_event for select to authenticated " +
   "using (app.in_tenant(tenant_id))",
   "ANALYTICS.raw_rows_are_unreadable"],

  ["analytics -- the aggregates are the operator's only",
   perturbIn("app.require_super_admin()",
             "if not app.is_super_admin() then", "if false then"),
   "ANALYTICS.stats_are_the_operators_only"],

  // ---- BRANDING ---------------------------------------------------------------

  ["branding -- only the admin edits it",
   "drop policy tenant_branding_update on public.tenant_branding; " +
   "create policy tenant_branding_update on public.tenant_branding for update to authenticated " +
   "using (app.in_tenant(tenant_id) and app.is_staff()) with check (app.in_tenant(tenant_id) and app.is_staff())",
   "BRANDING.a_leader_cannot_edit"],

  ["branding -- one company does not read another's",
   "drop policy tenant_branding_select on public.tenant_branding; " +
   "create policy tenant_branding_select on public.tenant_branding for select to authenticated " +
   "using (app.is_staff())",
   "BRANDING.another_company_cannot_read"],

  ["branding -- one company does not write another's",
   "drop policy tenant_branding_insert on public.tenant_branding; " +
   "create policy tenant_branding_insert on public.tenant_branding for insert to authenticated " +
   "with check (app.is_admin())",
   "BRANDING.another_company_cannot_write"],

  ["branding -- the logo path is the row's own",
   "alter table public.tenant_branding drop constraint tenant_branding_logo_is_its_own",
   "BRANDING.logo_is_its_own"],

  ["branding -- no document without the sender's details",
   perturbIn("app.tg_arbetsdagbok_guard()",
             "  if not exists (\n    select 1 from public.tenant_branding b",
             "  if false and not exists (\n    select 1 from public.tenant_branding b"),
   "BRANDING.no_document_without_the_senders_details"],

  ["branding -- a logo goes into your own company's folder",
   "drop policy branding_write on storage.objects; " +
   "create policy branding_write on storage.objects for insert to authenticated " +
   "with check (bucket_id = 'branding' and storage.filename(name) in ('logo.png','logo.jpg') and app.is_admin())",
   "BRANDING.logo_upload_foreign_rejected"],

  ["branding -- a logo is read inside its company",
   "drop policy branding_read on storage.objects; " +
   "create policy branding_read on storage.objects for select to authenticated " +
   "using (bucket_id = 'branding' and app.is_staff())",
   "BRANDING.logo_not_across_companies"],

  ["avatars -- an admin reads faces in their own company only",
   // The policy as it was before 20260929140000: any admin, any face.
   "drop policy avatars_read on storage.objects; " +
   "create policy avatars_read on storage.objects for select to authenticated " +
   "using (bucket_id = 'avatars' and (app.is_admin() or " +
   "(storage.foldername(name))[1] = (select auth.uid())::text))",
   "AVATAR.another_company_admin_cannot_read"],

  ["avatars -- an admin writes faces in their own company only",
   "drop policy avatars_write on storage.objects; " +
   "create policy avatars_write on storage.objects for insert to authenticated " +
   "with check (bucket_id = 'avatars' and (app.is_admin() or " +
   "(storage.foldername(name))[1] = (select auth.uid())::text))",
   "AVATAR.another_company_admin_cannot_write"],

  // ---- 20261006120000: the gate reads the planned times ---------------------
  ["the gate measures the day by its planned end, not the edited one",
   // The lockout as it was: the leader's own correction made the day "not
   // over yet" the moment it was stated.
   perturbIn("app.tg_confirmation_guard()",
             "app.pass_end_at(p.work_date, p.start_time_original, p.end_time_original)",
             "app.pass_end_at(p.work_date, p.start_time, p.end_time)"),
   "CONFIRM.original_end_is_the_gate"],

  ["the planned times freeze when the shift starts",
   perturbIn("app.tg_pass_original_times()",
             "if now() < app.pass_start_at(old.work_date, old.start_time_original) then",
             "if true then"),
   "ORIGINAL.frozen_once_started"],

  ["the planned times follow a reschedule before the shift starts",
   perturbIn("app.tg_pass_original_times()",
             "if now() < app.pass_start_at(old.work_date, old.start_time_original) then",
             "if false then"),
   "ORIGINAL.follows_before_start"],

  ["nobody writes the planned times directly",
   // The raise itself, not its condition: the condition is an OR of two
   // tests, and "false and A or B" still raises on B.
   perturbIn("app.tg_pass_original_times()",
             "raise exception 'the planned times of a pass are not written directly; they follow start_time and end_time until the shift starts'\n" +
             "      using errcode = 'insufficient_privilege';",
             "null;"),
   "ORIGINAL.not_writable"],

  ["a new pass's plan is its own times, not the caller's",
   // Honour whatever the insert sent; coalesce keeps every other fixture's
   // NOT NULL satisfied so the suite reaches this assertion.
   perturbIn("app.tg_pass_original_times()",
             "    new.start_time_original := new.start_time;\n    new.end_time_original   := new.end_time;\n    return new;",
             "    new.start_time_original := coalesce(new.start_time_original, new.start_time);\n" +
             "    new.end_time_original   := coalesce(new.end_time_original, new.end_time);\n    return new;"),
   "ORIGINAL.set_on_insert"],

  ["Bekräfta is one transaction -- a refusal writes nothing",
   // The day's write made survivable inside the call: the row writes above it
   // stay, which is the partial save the browser's separate writes produced.
   async (client) =>
     (await perturbIn("public.confirm_day(uuid,date,text,jsonb)", "/*day*/", "begin /*day*/")(client))
       .replace("/*end day*/", "exception when others then return; end; /*end day*/"),
   "CONFIRM.refusal_writes_nothing"],

  // ---- 20261006130000: lunch is stamped ---------------------------------------
  ["a break needs a shift that has begun",
   perturbIn("public.stamp(uuid,stamp_kind)",
             "elsif v_row.clock_in is null then", "elsif false then"),
   "STAMP.lunch_needs_in"],

  ["nobody presses on somebody else's shift",
   perturbIn("public.stamp(uuid,stamp_kind)",
             "where t.id = p_tilldelning and t.worker_id = v_worker and t.released_at is null",
             "where t.id = p_tilldelning and t.released_at is null"),
   "STAMP.not_someone_elses"],

  ["a break ends only once it has begun",
   perturbIn("public.stamp(uuid,stamp_kind)",
             "    if not v_lunch then\n      raise exception 'not on a break'",
             "    if false then\n      raise exception 'not on a break'"),
   "STAMP.lunch_end_needs_start"],

  ["one break at a time",
   perturbIn("public.stamp(uuid,stamp_kind)",
             "    if v_lunch then\n      raise exception 'already on a break'",
             "    if false then\n      raise exception 'already on a break'"),
   "STAMP.one_break_at_a_time"],

  ["stamping out on a break ends the break",
   perturbIn("public.stamp(uuid,stamp_kind)",
             "    if v_lunch then\n      insert into public.stamp_event",
             "    if false then\n      insert into public.stamp_event"),
   "STAMP.out_ends_the_break"],

  ["nothing is pressed after stamping out",
   perturbIn("public.stamp(uuid,stamp_kind)",
             "  if v_row.clock_out is not null then\n    raise exception 'already clocked out",
             "  if false then\n    raise exception 'already clocked out"),
   "STAMP.nothing_after_out"],

  ["invariant 3 -- a stamp event is not edited",
   "alter table public.stamp_event disable trigger stamp_event_append_only",
   "STAMP.append_only_update"],

  ["invariant 3 -- a stamp event is not deleted, except with its assignment",
   perturbIn("app.tg_stamp_event_append_only()",
             "if pg_trigger_depth() <= 1 then", "if false then"),
   "STAMP.append_only_delete"],

  ["the bristsurvey subtracts stamped breaks (invariant 1's one exception)",
   perturbIn("public.complete_bristsurvey(uuid,date,text)",
             "then round((extract(epoch from (t.clock_out - t.clock_in)) - app.lunch_seconds(t.id, t.clock_out))",
             "then round((extract(epoch from (t.clock_out - t.clock_in)))"),
   "BRIST.lunch_subtracted"],

  // ---- 20261006140000: notiser ------------------------------------------------
  ["my_notification is the caller's own",
   // The view without its account clause: it runs as its owner, so nothing
   // underneath would stop it showing everybody's.
   `create or replace view public.my_notification with (security_invoker = false) as
      select n.id, n.kind, n.payload, n.created_at, n.read_at,
             nullif(n.payload ->> 'work_date', '')::date as work_date,
             pr.name as project_name
      from public.notification n
      left join public.project pr
        on pr.id = nullif(n.payload ->> 'project_id', '')::uuid and pr.tenant_id = n.tenant_id
      where app.in_tenant(n.tenant_id)`,
   "NOTIS.view_is_own"],

  ["a notification is only ever marked read",
   "alter table public.notification disable trigger notification_only_read",
   "NOTIS.only_read_at"],

  ["a read notification stays read",
   perturbIn("app.tg_notification_only_read()",
             "if old.read_at is not null and new.read_at is distinct from old.read_at then",
             "if false then"),
   "NOTIS.no_unreading"],

  ["Markera alla som lästa marks only the caller's",
   perturbIn("public.mark_notifications_read(uuid[])",
             "where n.account_id = (select auth.uid())", "where true"),
   "NOTIS.mark_all_mine_only"],

  // ---- 20261006150000: "Nytt pass" goes quiet ----------------------------------
  ["a cancelled shift's Nytt pass is marked read",
   "drop trigger quiet_offer_on_release on public.tilldelning",
   "NOTIS.cancelled_marks_read"],

  ["a past day's Nytt pass reads as read",
   // The view with read_at as stored: a past day's offer stays unread forever.
   `create or replace view public.my_notification with (security_invoker = false) as
      select n.id, n.kind, n.payload, n.created_at, n.read_at,
             nullif(n.payload ->> 'work_date', '')::date as work_date,
             pr.name as project_name
      from public.notification n
      left join public.project pr
        on pr.id = nullif(n.payload ->> 'project_id', '')::uuid and pr.tenant_id = n.tenant_id
      where app.in_tenant(n.tenant_id) and n.account_id = (select auth.uid())`,
   "NOTIS.past_day_reads_as_read"],

  // ---- 20261006160100: a confirmed day takes no new passes; two notices -------
  ["a confirmed day takes no new passes",
   "drop trigger pass_on_closed_day on public.pass",
   "CLOSED.no_new_pass"],

  ["a leader-confirmed day tells the company's admins",
   perturbIn("app.tg_notify_day_awaiting_review()",
             "where a.tenant_id  = new.tenant_id", "where false and a.tenant_id  = new.tenant_id"),
   "DAYNOTICE.admins_told"],

  ["an approved day tells the workers on it",
   perturbIn("app.tg_notify_day_approved()",
             "where t.project_id  = new.project_id", "where false and t.project_id  = new.project_id"),
   "DAYNOTICE.workers_told"],
  // ---- ärende colours are the brand's (20261228220000) ----------------------
  ["arende -- a colour outside the palette",
   "alter table public.personal_event drop constraint personal_event_colour_in_palette",
   "PERSONAL.colour_is_from_the_palette"],

  ["arende -- an old app's shade is turned into the brand's",
   "alter table public.personal_event drop constraint personal_event_colour_in_palette; " +
   "alter table public.personal_event disable trigger brand_shade; " +
   "alter table public.personal_event add constraint personal_event_colour_in_palette check (colour <> '#123456')",
   "PERSONAL.an_old_shade_becomes_its_new_one"],

  // ---- Timmar (20261228230000) ---------------------------------------------
  ["hour log -- no number before the day is filed",
   perturbView("public.hour_log", "WHEN f.filed THEN", "WHEN (NOT f.filed) THEN t.confirmed_hours WHEN f.filed THEN"),
   "LOG.a_day_not_filed_has_no_number"],

  ["hour log -- a worker reads their own rows",
   perturbView("public.hour_log", "(app.is_admin() OR (t.worker_id = app.current_worker_id()))", "true"),
   "LOG.a_worker_reads_only_their_own"],

  ["hour log -- an arbetsledare is not an admin of it",
   perturbView("public.hour_log", "(app.is_admin() OR (t.worker_id = app.current_worker_id()))",
               "(app.is_staff() OR (t.worker_id = app.current_worker_id()))"),
   "LOG.a_leader_reads_only_their_own"],

  ["hour log -- no number on a day nobody has confirmed",
   perturbView("public.hour_log", "WHEN (pd.stage IS NOT NULL) THEN", "WHEN true THEN"),
   "LOG.an_unconfirmed_day_has_no_number"],

  ["hour log -- it stays inside the tenancy",
   perturbView("public.hour_log", "app.in_tenant(t.tenant_id)", "true"),
   "LOG.another_company_reads_nothing"],

  ["hour log -- it is read and never written",
   "grant update on public.hour_log to authenticated",
   "LOG.read_only"],

  ["invariant 10 -- the number is the one that was filed",
   perturbView("public.my_shift", "SELECT f.hours", "SELECT t.confirmed_hours AS hours"),
   "I10.the_number_is_the_filed_one"],

  ["hour log -- the worker's number is the one that was filed",
   perturbView("public.hour_log", "SELECT fh.hours", "SELECT t.confirmed_hours AS hours"),
   "LOG.the_worker_reads_what_was_filed"],

  ["hour log -- filing writes the number down",
   "alter table public.arbetsdagbok disable trigger zz_file_the_hours",
   "I10.hours_shown_once_filed"],

  ["hour log -- a deleted project is not in it",
   perturbView("public.hour_log", "AND (pr.deleted_at IS NULL)", ""),
   "LOG.a_deleted_project_counts_nowhere"],

  ["hour log -- a deleted account stays in it",
   perturbView("public.hour_log", "(w.id = t.worker_id)", "((w.id = t.worker_id) AND (w.deleted_at IS NULL))"),
   "LOG.a_deleted_accounts_log_remains"],

  // ---- Radera mitt konto (20261228200000) ----------------------------------
  ["radera -- one job runs on a timer, and no other",
   "select cron.schedule('annat', '0 3 * * *', 'select 1')",
   "SHUT.one_scheduled_job"],

  ["radera -- no company can be deleted",
   "create function public.delete_my_company() returns void language plpgsql security definer as " +
   "$x$ begin delete from public.tenant where id = app.current_tenant_id(); end $x$",
   "SHUT.no_company_can_be_deleted"],

  ["radera -- a signed-in user cannot call the function that shuts an account",
   "grant execute on function app.shut_account(uuid) to authenticated",
   "SHUT.internals_are_closed"],

  ["radera -- only an admin deletes somebody else",
   // KONTO's own caller is still refused, so this control reaches the leader.
   perturbIn("public.may_delete_account(uuid,uuid,boolean)",
             "if not app.is_admin() then", "if app.current_role() = 'arbetare' then"),
   "SHUT.a_leader_cannot"],

  ["radera -- an admin deletes only in their own company",
   perturbIn("public.may_delete_account(uuid,uuid,boolean)",
             "perform app.guard_tenant('account', p_account);", "null;"),
   "SHUT.another_companys_admin_cannot"],

  ["radera -- the picture goes first",
   perturbIn("app.shut_account(uuid)", "where o.bucket_id = 'avatars'", "where false and o.bucket_id = 'avatars'"),
   "SHUT.the_picture_goes_first"],

  ["radera -- a session that has not run out opens nothing",
   perturbIn("app.current_worker_id()", " and w.deleted_at is null", ""),
   "SHUT.the_old_session_reads_nothing"],

  ["radera -- the login is deleted, not left behind",
   perturbIn("app.shut_account(uuid)", "delete from auth.users where id = p_account;", "null;"),
   "SHUT.the_login_goes"],

  ["radera -- the contact details go",
   perturbIn("app.shut_account(uuid)", "anhorig_namn = null, ", ""),
   "SHUT.the_contact_details_go"],

  ["radera -- own ärenden go",
   perturbIn("app.shut_account(uuid)",
             "delete from public.personal_event        where owner_id   = p_account;", "null;"),
   "SHUT.the_private_things_go"],

  ["radera -- the work outlives the account",
   perturbIn("app.shut_account(uuid)",
             "    delete from public.pass_offer          o",
             "    alter table public.tilldelning disable trigger user;\n" +
             "    delete from public.tilldelning t using public.worker w where w.id = t.worker_id " +
             "and w.account_id = p_account and t.confirmed_hours is not null;\n" +
             "    alter table public.tilldelning enable trigger user;\n" +
             "    delete from public.pass_offer          o"),
   "SHUT.the_work_remains"],

  ["radera -- a shift not started is given back",
   perturbIn("app.shut_account(uuid)",
             "and app.pass_start_at(p.work_date, p.start_time) > now()", "and false"),
   "SHUT.the_future_is_released"],

  ["radera -- the marker does not outlive the act",
   perturbIn("app.shut_account(uuid)", "delete from app.erasure where target = p_account;", "null;"),
   "SHUT.no_marker_left"],

  ["radera -- the name stays on the records",
   // What 20261228190000 did.
   perturbIn("app.shut_account(uuid)", "set email = null, phone = null,",
             "set name = 'Borttagen användare', email = null, phone = null,"),
   "SHUT.the_name_stays_on_the_records"],

  ["radera -- the project total still counts them",
   // project_hours as it was, leaving a deleted worker's hours out.
   `create or replace view public.project_hours as
      select pr.id as project_id, pr.name, pr.site_address, pr.start_date,
             coalesce(sum(t.confirmed_hours) filter (where w.id is not null), 0::numeric) as hours
      from public.project pr
      left join public.pass p on p.project_id = pr.id and p.deleted_at is null
      left join public.tilldelning t on t.pass_id = p.id and t.released_at is null
      left join public.worker w on w.id = t.worker_id and w.deleted_at is null
      where pr.deleted_at is null and app.leads_project(pr.id) and app.in_tenant(pr.tenant_id)
      group by pr.id, pr.name, pr.site_address, pr.start_date`,
   "SHUT.the_project_total_is_unchanged"],

  ["radera -- the name view cannot be written through",
   "grant delete on public.worker_name to authenticated",
   "SHUT.the_name_view_is_read_only"],

  ["radera -- the pay details wait for the pay",
   perturbIn("app.shut_account(uuid)", "    if v_unpaid then\n", "    if false then\n"),
   "SHUT.the_contact_details_go"],

  ["radera -- the personnummer waits with them",
   perturbIn("app.shut_account(uuid)", "case when v_unpaid then personnummer end", "null"),
   "SHUT.pay_details_are_kept"],

  ["radera -- a leader reads no pay details",
   perturbView("public.removed_account", " AND app.is_admin()", ""),
   "SHUT.a_leader_reads_no_pay_details"],

  ["radera -- a leader clears no pay details",
   perturbIn("public.clear_pay_details(uuid)", "if not app.is_admin() then", "if false then"),
   "SHUT.a_leader_cannot_clear_them"],

  ["radera -- names stay inside the tenancy",
   perturbView("public.worker_name", "app.in_tenant(tenant_id) AND ", ""),
   "SHUT.another_company_reads_nothing"],

  ["radera -- pay details stay inside the tenancy",
   perturbView("public.removed_account", " AND app.in_tenant(a.tenant_id)", ""),
   "SHUT.another_company_reads_nothing"],

  ["radera -- a day not closed yet can still be paid for",
   perturbIn("app.shut_account(uuid)", "or not exists (select 1 from public.project_day pd", "or false and not exists (select 1 from public.project_day pd"),
   "SHUT.a_day_not_closed_keeps_pay_details"],

  ["radera -- with nothing owed nothing is kept",
   perturbIn("app.shut_account(uuid)", "      into v_unpaid;", "      into v_unpaid; v_unpaid := true;"),
   "SHUT.nothing_owed_keeps_nothing"],

  ["radera -- the old session uploads no picture",
   "create or replace function app.my_account_exists() returns boolean language sql stable security definer set search_path to '' as $x$ select true $x$",
   "SHUT.the_old_session_writes_no_picture"],

  ["radera -- a picture lies flat in its folder",
   "drop policy avatars_write on storage.objects; create policy avatars_write on storage.objects for insert with check " +
   "(bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and app.my_account_exists())",
   "SHUT.a_picture_cannot_hide_in_a_folder"],

  ["radera -- a confirmation keeps its name",
   perturbView("public.day_history", "(cw.account_id = pd.confirmed_by)", "((cw.account_id = pd.confirmed_by) AND (cw.deleted_at IS NULL))"),
   "SHUT.a_confirmation_keeps_its_name"],

  ["radera -- another company clears nothing",
   perturbIn("public.clear_pay_details(uuid)", "perform app.guard_tenant('account', p_account);", "null;"),
   "SHUT.another_company_cannot_clear_them"],

  ["radera -- a live account keeps its details",
   perturbIn("public.clear_pay_details(uuid)", "and a.deleted_at is not null", ""),
   "SHUT.a_live_account_keeps_its_details"],

  ["radera -- one press clears all of them",
   perturbIn("public.clear_pay_details(uuid)", "delete from public.profile where account_id = p_account;", "null;"),
   "SHUT.pay_details_go_when_paid"],

  ["radera -- the other admins are told",
   perturbIn("public.delete_my_account(boolean)", "perform app.tell_admins_deleted(v_me);", "null;"),
   "SHUT.admins_are_told"],

  ["radera -- and nobody else",
   perturbIn("app.tell_admins_deleted(uuid)", "and o.role = 'admin' and o.active", "and o.active"),
   "SHUT.nobody_else_is_told"],

  ["push -- the admin's phone is rung",
   // The bug as it was: the alias nobody declared, swallowed by the handler.
   perturbIn("app.tg_notification_push()",
             "select decrypted_secret into v_secret", "select vault.decrypted_secret into v_secret"),
   "SHUT.push_is_dispatched"],

  ["last admin -- appoints somebody first",
   // Held up twice: the guard on account refuses as well. Opened for this one
   // company only, or invariant 11's own assertions would fail first.
   together(
     perturbIn("public.may_delete_account(uuid,uuid,boolean)", "elsif app.is_last_admin() then", "elsif false then"),
     perturbIn("app.tg_last_admin_guard()", "if v_remaining = 0\n",
               "if v_remaining = 0 and old.tenant_id <> '5050aaaa-0000-0000-0000-000000000000'\n")),
   "SOLO.the_last_admin_appoints_first"],

  ["last one out -- one active colleague is enough to hand over to",
   // Everything that asks "is anybody left" asks one function.
   "create or replace function app.others_in_company(p_account uuid) returns boolean language sql stable security definer " +
   "set search_path to '' as $x$ select p_account <> '5050aaaa-0000-0000-0000-00000000000b' $x$",
   "SOLO.not_while_somebody_active_is_left"],

  ["last one out -- a paused colleague is nobody",
   "create or replace function app.others_in_company(p_account uuid) returns boolean language sql stable security definer " +
   "set search_path to '' as $x$ select exists (select 1 from public.account me join public.account o " +
   "on o.tenant_id = me.tenant_id and o.id <> me.id where me.id = p_account and o.deleted_at is null) $x$",
   "SOLO.a_paused_colleague_is_nobody"],

  ["last one out -- a shut company still guards its admin",
   perturbIn("app.tg_last_admin_guard()", "app.being_erased(old.id)", "true"),
   "SOLO.a_shut_company_still_guards_its_admin"],

  ["last one out -- the guard wants the company shut",
   perturbIn("app.tg_last_admin_guard()", "tn.closed_at is not null", "true"),
   "SOLO.the_guard_wants_the_company_shut"],

  ["last one out -- the guard counts colleagues itself",
   perturbIn("app.tg_last_admin_guard()", "and not app.others_in_company(old.id)", ""),
   "SOLO.the_guard_counts_colleagues"],

  ["last one out -- closing is something the person said",
   perturbIn("public.may_delete_account(uuid,uuid,boolean)", "if p_close is not true then", "if false then"),
   "SOLO.nobody_shuts_a_company_unasked"],

  ["last one out -- the company is shut",
   perturbIn("public.delete_my_account(boolean)", "return app.shut_account(v_me);",
             "if v_me <> '5050aaaa-0000-0000-0000-00000000000b' then return app.shut_account(v_me); end if; perform app.shut_account(v_me); update public.tenant set closed_at = null where id = v_tenant; return 'x';"),
   "SOLO.the_last_one_out_shuts_the_company"],

  ["last one out -- nothing is erased with it",
   perturbIn("public.delete_my_account(boolean)", "return app.shut_account(v_me);",
             "if v_me <> '5050aaaa-0000-0000-0000-00000000000b' then return app.shut_account(v_me); end if; perform app.shut_account(v_me); delete from public.project where tenant_id = v_tenant; return 'x';"),
   "SOLO.shut_is_not_erased"],

  ["last one out -- nobody becomes active in a shut company",
   "alter table public.account disable trigger nobody_joins_a_shut_company",
   "SOLO.nobody_joins_a_shut_company"],

  ["last one out -- a passed date is not reopened",
   perturbIn("public.reopen_tenant(uuid,text,text,text)", "tn.expires_at <= now()", "false"),
   "SOLO.a_passed_date_is_not_reopened"],

  ["last one out -- it is opened with an admin in it",
   perturbIn("public.reopen_tenant(uuid,text,text,text)", "(v_id, 'admin', true,", "(v_id, 'arbetare', true,"),
   "SOLO.reopening_puts_an_admin_in"],

  ["last one out -- shut closes everything",
   perturbIn("app.current_tenant_id()", "and tn.closed_at is null", ""),
   "SOLO.a_shut_company_reads_nothing"],

  ["last one out -- the screen can say so",
   "create or replace function public.tenant_status() returns table (tenant_id uuid, name text, account_type public.tenant_account_type, " +
   "expires_at timestamptz, expired boolean, closed boolean) language sql stable security definer set search_path to '' as $x$ " +
   "select tn.id, tn.name, tn.account_type, tn.expires_at, (tn.expires_at is not null and tn.expires_at <= now()), false " +
   "from public.account a join public.tenant tn on tn.id = a.tenant_id where a.id = (select auth.uid()) $x$",
   "SOLO.a_shut_company_says_so"],

  ["last one out -- only the operator reopens",
   perturbIn("public.reopen_tenant(uuid,text,text,text)", "if not app.is_super_admin() then", "if false then"),
   "SOLO.only_the_operator_reopens"],

  ["last one out -- the operator company is never shut",
   perturbIn("public.may_delete_account(uuid,uuid,boolean)", "tn.account_type = 'owner'", "false"),
   "SOLO.the_operator_company_is_never_shut"],

  ["last one out -- an open company is not reopened",
   perturbIn("public.reopen_tenant(uuid,text,text,text)", "and closed_at is not null", ""),
   "SOLO.an_open_company_is_not_reopened"],

  ["last admin -- hands over inside their own company",
   together(
     perturbIn("public.may_delete_account(uuid,uuid,boolean)", "and a.tenant_id = v_target.tenant_id ", ""),
     perturbIn("public.hand_over_and_delete_me(uuid)", "perform app.shut_account(v_me);", "null;")),
   "SOLO.cannot_hand_over_to_another_company"],

  ["last admin -- hands over to somebody who can sign in",
   together(
     perturbIn("public.may_delete_account(uuid,uuid,boolean)", "and a.tenant_id = v_target.tenant_id and a.active ", "and a.tenant_id = v_target.tenant_id "),
     perturbIn("public.hand_over_and_delete_me(uuid)", "perform app.shut_account(v_me);", "null;")),
   "SOLO.cannot_hand_over_to_a_paused_account"],

  ["last admin -- only they hand it over",
   together(
     perturbIn("public.may_delete_account(uuid,uuid,boolean)", "elsif p_new_admin is not null then", "elsif false then"),
     perturbIn("public.hand_over_and_delete_me(uuid)", "perform app.shut_account(v_me);", "null;")),
   "SOLO.an_arbetare_cannot_take_over"],

  ["last admin -- handing over deletes the old one",
   perturbIn("public.hand_over_and_delete_me(uuid)", "perform app.shut_account(v_me);", "null;"),
   "SOLO.handing_over_works"],

  ["last admin -- a name only the login held is written down",
   perturbIn("app.shut_account(uuid)", "coalesce(nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), 'Namn saknas')", "'Namn saknas'"),
   "SOLO.the_name_outlives_the_login"],

  ["login -- only the own company's admin",
   perturbIn("public.update_account(uuid,text,text)", "and app.in_tenant(a.tenant_id)", ""),
   "LOGIN.another_companys_admin_cannot"],

  ["login -- only an admin",
   perturbIn("public.update_account(uuid,text,text)", "if not app.is_admin() then", "if false then"),
   "LOGIN.a_leader_cannot"],

  ["login -- the address is checked",
   perturbIn("public.update_account(uuid,text,text)", "if v_email !~ ", "if false and v_email !~ "),
   "LOGIN.an_address_is_an_address"],

  ["login -- the name is needed",
   perturbIn("public.update_account(uuid,text,text)", "if v_name = '' then", "if false then"),
   "LOGIN.a_name_is_needed"],

  ["login -- an address in use is refused",
   perturbIn("public.update_account(uuid,text,text)", "raise exception 'User already registered' using errcode = 'unique_violation';", "null;"),
   "LOGIN.one_address_one_login"],

  ["login -- the identity moves with it",
   perturbIn("public.update_account(uuid,text,text)", "identity_data = coalesce(identity_data, '{}'::jsonb) || jsonb_build_object('email', v_email),", ""),
   "LOGIN.every_copy_moves"],

  ["login -- an old reset link dies",
   perturbIn("public.update_account(uuid,text,text)", "recovery_token = '', ", ""),
   "LOGIN.an_old_reset_link_dies"],

  ["login -- the person is told",
   perturbIn("public.update_account(uuid,text,text)", "v_email is distinct from v_old and p_account is distinct from (select auth.uid())", "false"),
   "LOGIN.the_person_is_told"],

  ["login -- an operator's login is an operator's",
   perturbIn("public.update_account(uuid,text,text)", "if v_target.super_admin and not app.is_super_admin() then", "if false then"),
   "LOGIN.an_operators_login_is_an_operators"],

  ["login -- a foreign id gets nobody's answer",
   perturbIn("public.update_account(uuid,text,text)", "raise exception 'no such account' using errcode = 'check_violation';",
             "raise exception '%', case when exists (select 1 from public.account a where a.id = p_account) then 'not yours' else 'no such account' end;"),
   "LOGIN.a_foreign_id_is_nobodys"],

  ["login -- a visitor cannot call it",
   "grant execute on function public.update_account(uuid, text, text) to anon;",
   "LOGIN.not_for_a_visitor"],

  ["login -- the table is locked to the service-role key",
   // CASCADE takes the trigger; auth.users is not ours, so DROP TRIGGER is refused.
   "drop function app.tg_login_belongs_to_its_company() cascade;",
   "LOGIN.the_table_is_locked"],

  ["login -- the lock refuses every other role",
   perturbIn("app.tg_login_belongs_to_its_company()", "if current_user <> 'postgres' then", "if false then"),
   "LOGIN.everybody_else_is_refused"],

  ["tenancy -- a leader's replacement is one of the company's",
   perturbIn("public.leader_replacement_options(uuid)", "a.tenant_id = v_row.tenant_id", "true"),
   "TENANT.other_companies_leaders_are_not_offered"],

  ["tenancy -- only the company's own leaders count as free",
   perturbIn("public.make_worker_ansvarig(uuid,uuid)", "a.tenant_id = v_row.tenant_id", "true"),
   "TENANT.another_companys_free_leader_is_no_reason"],

  ["tenancy -- a swap is within the company",
   perturbIn("public.swap_partners(uuid)", "t.tenant_id   = v_row.tenant_id", "true"),
   "TENANT.other_companies_leaders_are_not_swap_partners"],

  ["tenancy -- a shift takes only its own company's people",
   "alter table public.tilldelning drop constraint tilldelning_worker_tenant;",
   "TENANT.a_shift_takes_only_its_own_people"],

  ["tenancy -- a day names only its own company's people",
   "alter table public.project_day drop constraint project_day_ansvarig_tenant;",
   "TENANT.a_day_names_only_its_own_people"],

  ["late -- a placement spends the marks",
   perturb("where w.id = v_worker and w.late_marks > 0", "where false"),
   "TIER.a_placement_spends_the_marks"],

  ["late -- a spent mark no longer counts",
   perturb("where s.worker_id = w.id), 0), 0)", "where false), 0), 0)"),
   "TIER.a_late_mark_is_not_for_ever"],

  ["retain -- only the operator ends a company",
   perturbIn("public.set_company_end(uuid,date)", "if not app.is_super_admin() then", "if false then"),
   "RETAIN.only_the_operator_ends_a_company"],

  ["retain -- only the operator reads the log",
   perturbIn("public.retention_status()", "having app.is_super_admin()", "having true"),
   "RETAIN.the_log_is_the_operators"],

  ["retain -- an end date is not in the past",
   perturbIn("public.set_company_end(uuid,date)", "if p_last_day < app.stockholm_today() then", "if false then"),
   "RETAIN.an_end_date_is_not_in_the_past"],

  ["retain -- the operator company has no end date",
   perturbIn("public.set_company_end(uuid,date)", "and account_type <> 'owner'", ""),
   "RETAIN.the_operator_company_has_no_end"],

  ["retain -- an objection to the statistics is honoured",
   perturbIn("app.is_counted()", "not a.no_analytics", "true"),
   "RETAIN.an_objection_is_honoured"],

  ["retain -- a personnummer has one shape",
   "alter table public.worker drop constraint worker_personnummer_shape;",
   "RETAIN.a_personnummer_has_one_shape"],

  ["retain -- the statistics are deleted",
   perturbIn("app.retention_run(timestamptz)", "delete from public.analytics_event where received_at", "delete from public.analytics_event where false and received_at"),
   "RETAIN.statistics_go_after_twelve_months"],

  ["retain -- the pay details are deleted",
   perturbIn("app.retention_run(timestamptz)", "delete from public.profile p using public.account a\n     where", "delete from public.profile p using public.account a\n     where false and"),
   "RETAIN.pay_details_go_after_twelve_months"],

  ["retain -- the pay details are not deleted early",
   perturbIn("app.retention_run(timestamptz)", "where a.id = w.account_id and a.deleted_at < p_now - interval '12 months'", "where a.id = w.account_id and a.deleted_at < p_now"),
   "RETAIN.pay_details_wait_twelve_months"],

  ["retain -- the addresses are deleted",
   perturbIn("app.retention_run(timestamptz)", "interval '1 day'", "interval '1 year'"),
   "RETAIN.pin_addresses_go_after_a_day"],

  ["retain -- work is counted from the end of its year",
   perturbIn("app.retention_run(timestamptz)", "- coalesce(s.work_years, 7), 1, 1)", "- coalesce(s.work_years, 7) + 1, 1, 1)"),
   "RETAIN.work_goes_after_the_seventh_year"],

  ["retain -- a company that has not ended is not erased",
   perturbIn("app.erase_company(uuid,timestamptz)", "and app.company_erased_at(tn.account_type, tn.expires_at, tn.closed_at) <= p_now", ""),
   "RETAIN.a_live_company_is_not_erased"],

  ["retain -- a company is not erased early",
   perturbIn("app.company_erased_at(public.tenant_account_type,timestamptz,timestamptz)", "'89 days'", "'80 days'"),
   "RETAIN.eighty_eight_days_is_too_early"],

  ["retain -- a company is erased in time",
   perturbIn("app.company_erased_at(public.tenant_account_type,timestamptz,timestamptz)", "'89 days'", "'91 days'"),
   "RETAIN.an_ended_company_goes_within_ninety_days"],

  ["retain -- the operator company is never due",
   perturbIn("app.company_erased_at(public.tenant_account_type,timestamptz,timestamptz)", "p_type <> 'owner'", "true"),
   "RETAIN.the_operator_is_never_due"],

  ["retain -- only its own files are listed",
   perturbIn("app.erase_company(uuid,timestamptz)", "in (select p::text from unnest(v_people) p)", "is not null"),
   "RETAIN.its_files_are_listed"],

  ["retain -- a condemned file cannot be read",
   "drop policy condemned_select on storage.objects; create policy condemned_select on storage.objects for select to anon using (app.file_is_condemned(bucket_id, name));",
   "RETAIN.a_condemned_file_cannot_be_read"],

  ["retain -- only condemned files can be deleted",
   "drop policy condemned_delete on storage.objects; create policy condemned_delete on storage.objects for delete to anon using (true); " +
   "drop policy condemned_select on storage.objects; create policy condemned_select on storage.objects for select to anon using (storage.operation() = 'storage.object.delete');",
   "RETAIN.only_condemned_files_go"],
];

const client = new pg.Client({
  connectionString: connectionString(),
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
  statement_timeout: 120000,
});

/** Runs the suite in a transaction, always rolls back. Returns the failure, or null. */
async function runSuite(disableSql) {
  await client.query("begin");
  try {
    if (disableSql) {
      const sql = typeof disableSql === "function" ? await disableSql(client) : disableSql;
      await client.query(sql);
    }
    await client.query(SUITE);
    return null;
  } catch (e) {
    const m = /ASSERT_FAIL:([^:]+):/.exec(e.message);
    return { assertion: m ? m[1] : null, message: e.message.split("\n")[0] };
  } finally {
    await client.query("rollback");
  }
}

await client.connect();
let reds = 0;

console.log("=".repeat(74));
console.log("BASELINE -- every guard in place, the suite must pass");
console.log("=".repeat(74));

let ran = 0;
const baseline = await runSuite(null);
if (baseline) {
  console.log(`  FAIL at ${baseline.assertion ?? "(not an assertion)"}`);
  console.log(`        ${baseline.message}`);
  reds++;
} else {
  console.log("  PASS -- all assertions held");
}

if (!baseline) {
  console.log("\n" + "=".repeat(74));
  console.log("NEGATIVE CONTROLS -- remove one guard, the named assertion must fail");
  console.log("=".repeat(74));

  // TEST_DB_ONLY=<text> runs only the controls whose expected assertion
  // contains <text> -- for iterating on one guard. A filtered run is never a
  // status report: the closing line says how many of the controls it ran.
  const only = process.env.TEST_DB_ONLY;
  const chosen = only ? CONTROLS.filter(([, , e]) => e.includes(only)) : CONTROLS;
  if (only) console.log(`  (TEST_DB_ONLY=${only}: ${chosen.length} of ${CONTROLS.length} controls)`);
  ran = chosen.length;

  for (const [label, disable, expected] of chosen) {
    const r = await runSuite(disable);
    if (!r) {
      console.log(`  RED    ${label}`);
      console.log(`         suite PASSED with the guard removed -- it proves nothing`);
      reds++;
    } else if (r.assertion !== expected) {
      console.log(`  RED    ${label}`);
      console.log(`         expected ${expected}, got ${r.assertion ?? "(not an assertion): " + r.message}`);
      reds++;
    } else {
      console.log(`  ok     ${label}`);
      console.log(`         -> failed at ${expected}, as it must`);
    }
  }
}

await client.end();

console.log("\n" + "=".repeat(74));
console.log(reds === 0
  ? (ran === CONTROLS.length
      ? `ALL GREEN -- baseline passes and all ${CONTROLS.length} negative controls fail where they should`
      : `GREEN FOR THE ${ran} OF ${CONTROLS.length} CONTROLS RUN -- not a full run`)
  : `${reds} RED`);
console.log("The database is unchanged: every run was rolled back.");
process.exit(reds === 0 ? 0 : 1);
