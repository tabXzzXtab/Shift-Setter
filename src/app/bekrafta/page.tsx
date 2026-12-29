"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuthGate } from "@/components/auth-gate";
import {
  Bone, BoneCard, C, Card, CountedTextarea, PrimaryButton, SHADOW, SoftField, SoftNotice, SoftScreen,
  Skeleton, Stepper,
} from "@/components/soft";
import { TimeField } from "@/components/time-wheel";
import { JobbadeInteDialog, StampLine } from "@/components/jobbade-inte";
import { getSupabase } from "@/lib/supabase/client";
import { hhmm, longDayHeading, passEndAt, stampToTime } from "@/lib/dates";
import { pendingDays } from "@/lib/pending-days";
import { defaultHours } from "@/lib/hours";
import { lunchLines } from "@/lib/lunch";
import { fel } from "@/lib/fel";
import { tourSignal } from "@/lib/tour/signal";

type Row = {
  tilldelning_id: string;
  worker_name: string;
  pass_id: string;
  start: string;
  end: string;
  planned_hours: number;
  clock_in: string | null;
  clock_out: string | null;
  confirmed_hours: number | null;
  /** Step 4b: an auto-assigned arbetsledare. Their times are the workers'
   *  envelope carried on the row itself, not the times of whichever pass the
   *  row hangs on, and correcting them writes back to the row rather than
   *  moving everybody's shift. */
  is_leader: boolean;
};

/**
 * TIMMAR IS ONE STEPPER IN QUARTER HOURS, AND STORED AS DECIMAL HOURS.
 *
 * (Owner's brief, 2026-10-05: − and +, never a keyboard. The state is still
 * the hours/minutes pair described below; the stepper reads and writes it
 * through joinHours/splitHours, so the quarter grain and the off-grid rule are
 * unchanged.)
 *
 * `confirmed_hours` is `numeric(4,2)`, and it stays that way: every other
 * screen, the Arbetsdagbok and the PDF read a decimal and print "7,5 h". This
 * is a change to the one field where the figure is ENTERED, not to what is
 * kept or shown anywhere else.
 *
 * The field it replaces already accepted a decimal -- it was `inputMode
 * ="decimal"` parsed through `Number(s.replace(",", "."))`, so "7,5" worked.
 * What it could not do is stop "7,15" from meaning seven hours and nine
 * minutes. A leader whose worker arrived a quarter past writes the quarter the
 * way they say it out loud, and the app silently agreed with a different
 * number. Two fields make that unsayable rather than merely discouraged.
 *
 * The quarter hour is the grain because it is the grain the business bills in.
 * Anything else has to arrive from somewhere else, which is what QUARTERS
 * below is careful about.
 */

/**
 * A stored decimal, split into the two fields that edit it.
 *
 * Through minutes rather than through the decimal, because 8.08 is not 8
 * hours and 4.8 minutes to anybody: it is the two-decimal column's way of
 * holding 8 hours and 5. Rounding to whole minutes here is what makes the
 * split reversible.
 */
function splitHours(decimal: number): { h: string; m: string } {
  const total = Math.max(0, Math.round(decimal * 60));
  return { h: String(Math.floor(total / 60)), m: String(total % 60) };
}

/**
 * The two fields, back to the decimal the column stores.
 *
 * Rounded to two places because `numeric(4,2)` rounds to two places: doing it
 * here means the figure this screen shows and the figure the database keeps
 * are the same number, rather than agreeing to within a rounding the browser
 * never saw. The four quarters are exact at two decimals (0, .25, .5, .75), so
 * this only ever bites a value that came from somewhere else.
 */
function joinHours(h: string, m: string): number {
  // An EMPTY hours field is not zero. `Number("")` is 0, and letting that
  // through would turn a field somebody cleared and has not refilled into the
  // deliberate statement "this person did not come" -- which is a claim about
  // a human being, made here by an accident of JavaScript.
  if (h.trim() === "") return NaN;
  const hours = Number(h.replace(",", ".").trim());
  const minutes = Number(m);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return NaN;
  return Math.round((Math.max(0, hours) * 60 + minutes) / 60 * 100) / 100;
}

/**
 * The row's figure as the stepper shows it: "8,25", or "" while the hours are
 * blank. An off-grid figure (8 h 05 from a stamp) shows as itself, "8,08", and
 * stays until somebody presses -- the stepper never snaps a number nobody asked
 * to change (invariant 1).
 */
function shownHours(h: string, m: string): string {
  const n = joinHours(h, m);
  return Number.isFinite(n) ? String(n).replace(".", ",") : "";
}

type Day = {
  project_id: string;
  project_name: string;
  site_address: string;
  work_date: string;
  /** Set when the admin sent this day back. The reason he gave, verbatim. */
  rejection_note: string | null;
  rows: Row[];
};

/**
 * A field that is not a field: the label in the same place, the value as text.
 *
 * NOT a disabled input. A greyed-out box invites the reader to try it and then
 * refuses them, and it looks like something that is broken rather than
 * something that belongs to somebody else. Plain text says "this is a fact you
 * are being shown", which is what it is.
 */
function LockedField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span
        className="mb-[6px] block text-[12px] font-bold uppercase"
        style={{ letterSpacing: ".9px", color: C.text2 }}
      >
        {label}
      </span>
      <span className="block py-[6px] text-[16px] font-semibold" style={{ color: C.ink }}>
        {value}
      </span>
    </div>
  );
}

/**
 * Bekräfta Pass -- the mechanism the whole system depends on.
 *
 * A day appears here only once its last shift has ENDED by the clock, not at
 * midnight and not the next morning. Days are oldest first, so the leader
 * never scrolls to find what is overdue, and each day is split by project:
 * one leader may run several sites and each needs its own account of what
 * happened.
 *
 * Every field on a WORKER's row is editable. If any of the three is changed,
 * that row is marked late ONCE -- three corrections to one person's shift is
 * one deviation, not three, and the demotion moves them one position, not
 * three.
 *
 * A LEADER'S OWN ROW IS DIFFERENT: their times are shown and not typed, and
 * only their hours are theirs to set. Stage 2 corrects the span. See the row
 * itself for why.
 *
 * Confirmation is final for the leader. The one thing that puts a day back in
 * their hands is the admin rejecting it at stage 2 -- and such a day returns
 * here flagged, carrying the reason he gave, with the text and the figures as
 * they were left so the correction is a correction and not a re-typing.
 *
 * The database enforces the finality; this screen says so.
 *
 * A day may be ASKED FOR by name -- Bekräftelser' "Att bekräfta" list points at
 * one. The ask is a preference, never a permission: the day still has to be in
 * the queue pendingDays() returns, so naming a day that is confirmed, flagged,
 * or somebody else's falls back to the oldest waiting one rather than opening
 * it. Nothing here decides who may write; the guard does that.
 */
function Bekrafta({ askedProject, askedDate }: { askedProject: string | null; askedDate: string | null }) {
  const [day, setDay] = useState<Day | null | undefined>(undefined);
  const [edits, setEdits] = useState<
    Record<string, { start: string; end: string; h: string; m: string }>
  >({});
  const [gjorde, setGjorde] = useState("");
  // Stamped breaks per row, beside the stamps (lib/lunch.ts). Never hours.
  const [lunch, setLunch] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** The row whose "did they not come" question is open, if any. */
  const [asking, setAsking] = useState<Row | null>(null);

  /**
   * The running-shift bar, once dismissed, stays dismissed FOR THAT DAY.
   *
   * Reset when a day loads rather than never: confirming one day hands the
   * leader the next one, and a bar silenced on Tuesday must not silence the
   * same warning about Wednesday. The minute timer re-renders this screen
   * sixty times an hour, so anything that forgot the dismissal would put the
   * bar back under the leader's thumb while they typed.
   */
  const [barGone, setBarGone] = useState(false);

  // Everything settles after an await: no synchronous setState in the effect
  // body. `reload` is how confirming asks for the next day.
  const [reload, setReload] = useState(0);

  /**
   * The clock, re-read once a minute.
   *
   * A row is editable from the moment its shift has ended, and "has ended" is
   * a fact about the time of day rather than about this render. A leader with
   * the screen open while a shift runs out would otherwise sit in front of a
   * card that stays dimmed until they reload -- and reloading is the thing
   * they would have to guess at, because nothing on screen says the state is
   * stale.
   *
   * A minute is the grain because the shifts are: end_time is HH:MM, so
   * nothing here can change more often than that, and a faster timer would
   * re-render the form under somebody's thumb for nothing.
   */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    let active = true;

    void (async () => {
      const sb = getSupabase();

      // WHICH days are waiting is defined once, in lib/pending-days, and the
      // landing page's widget reads the same function. A preview that
      // disagreed with the page it opens would be worse than no preview.
      let open;
      try {
        open = await pendingDays();
      } catch (e) {
        if (!active) return;
        setError(fel(e, "Kunde inte läsa dagarna som väntar. Ladda om sidan, eller kontakta administratören."));
        setDay(null);
        return;
      }

      if (!active) return;
      if (open.length === 0) { setDay(null); return; }

      // Oldest first unless a specific day was asked for and is still waiting.
      const first =
        (askedProject !== null && askedDate !== null
          ? open.find((d) => d.project_id === askedProject && d.work_date === askedDate)
          : undefined) ?? open[0];
      const samePasses = first.passes;

      const { data: assignments, error: aErr } = await sb
        .from("tilldelning")
        .select("id, pass_id, worker_id, clock_in, clock_out, confirmed_hours, source, own_start, own_end")
        .in("pass_id", samePasses.map((p) => p.id))
        .is("released_at", null);

      if (!active) return;
      if (aErr) {
        setError(fel(aErr, "Kunde inte läsa vilka som stod på dagen. Kontakta administratören."));
        setDay(null);
        return;
      }

      const { data: roster } = await sb.from("worker_name").select("id, name");
      if (!active) return;
      const names = new Map((roster ?? []).map((w) => [w.id, w.name ?? ""]));

      const rows: Row[] = (assignments ?? []).map((a) => {
        const p = samePasses.find((x) => x.id === a.pass_id)!;
        const leader = a.source === "ledare";
        const start = hhmm(leader && a.own_start ? a.own_start : p.start_time);
        const end = hhmm(leader && a.own_end ? a.own_end : p.end_time);
        return {
          tilldelning_id: a.id,
          worker_name: names.get(a.worker_id) ?? "Okänd",
          pass_id: a.pass_id,
          start,
          end,
          // A leader's figure is prefilled from the envelope less the same
          // half-hour break as anyone's (lib/hours.ts). A worker's is the
          // pass's planned number.
          planned_hours: leader
            ? Number(defaultHours(start, end).replace(",", "."))
            : Number(p.planned_hours),
          clock_in: a.clock_in,
          clock_out: a.clock_out,
          confirmed_hours: a.confirmed_hours === null ? null : Number(a.confirmed_hours),
          is_leader: leader,
        };
      });

      setDay({
        project_id: first.project_id,
        project_name: first.project_name,
        site_address: first.site_address,
        work_date: first.work_date,
        rejection_note: first.rejection_note,
        rows,
      });
      setEdits(
        Object.fromEntries(
          rows.map((r) => [
            r.tilldelning_id,
            {
              start: r.start,
              end: r.end,
              // A figure already typed is the one to correct. Only a day that
              // has never been confirmed falls back to the planned number.
              ...splitHours(r.confirmed_hours ?? r.planned_hours),
            },
          ]),
        ),
      );
      setGjorde(first.vad_vi_gjorde);
      setBarGone(false);
      // The stamped breaks, beside the stamps. Shown, never summed into hours.
      const breaks = await lunchLines(rows.map((r) => r.tilldelning_id));
      if (active) setLunch(breaks);
    })();

    return () => { active = false; };
  }, [reload, askedProject, askedDate]);

  async function confirm() {
    if (!day) return;
    setSaving(true);
    setError(null);
    const sb = getSupabase();

    // ONE CALL, ALL OR NOTHING (20261006120000). This was three kinds of write
    // from the browser -- the corrected times, then each person's hours, then
    // the day -- and when the guard refused the day the first two had already
    // landed. public.confirm_day runs them in one transaction as the leader
    // (security invoker: the same policies and triggers), so a refusal now
    // leaves the day exactly as it was.
    const payload = day.rows.map((row) => {
      const e = edits[row.tilldelning_id]!;
      const hours = joinHours(e.h, e.m);
      const timesChanged = e.start !== row.start || e.end !== row.end;
      // COMPARED IN WHOLE MINUTES, not as two decimals. A row that arrived
      // holding 8.08 splits to 8 h 05 and joins back to 8.08, but going the
      // long way round through 8.0833 would make an untouched field look
      // edited -- and `late` is a mark against the person on the row, not a
      // note about floating point.
      const before = row.confirmed_hours ?? row.planned_hours;
      const hoursChanged = Math.round(hours * 60) !== Math.round(before * 60);
      // A leader's span is read-only on this screen, so it cannot have moved --
      // and this says so rather than relying on two strings still being equal.
      // Stage 2 is where own_start/own_end are corrected, through approve_day,
      // which routes them by the row's source rather than trusting a caller.
      const moveTimes = timesChanged && !row.is_leader;
      return {
        tilldelning_id: row.tilldelning_id,
        pass_id: row.pass_id,
        start_time: e.start,
        end_time: e.end,
        hours,
        // One row, one late mark, however many fields were edited.
        late: moveTimes || hoursChanged,
        move_times: moveTimes,
      };
    });

    // The database refuses a confirmation whose "Vad Vi Gjorde" is blank, and
    // refuses it from anyone who is not the leader on the day. A day the admin
    // sent back already has its row, rejection and all; the call upserts it and
    // the guard keeps the rejection whatever this says.
    const { error: dErr } = await sb.rpc("confirm_day", {
      p_project: day.project_id,
      p_date: day.work_date,
      p_vad_vi_gjorde: gjorde.trim(),
      p_rows: payload,
    });

    // SOMEBODY ELSE CLOSED IT FIRST -- the same leader in another browser, or
    // the admin. The day is no longer this screen's to edit, so it goes at
    // once, exactly as it does for the browser that won: the form left on
    // screen under the refusal stayed editable with Bekräfta dagen pressable,
    // asking for an answer the database had already taken (stress test 4).
    if (dErr && /stage 1 is final|admin_confirmed and final/.test(dErr.message)) {
      setDay(null);
      setSaving(false);
      setReload((r) => r + 1);
      return;
    }

    if (dErr) {
      setError(fel(dErr, "Dagen kunde inte bekräftas. Kontakta administratören."));
      setSaving(false);
      return;
    }

    tourSignal("day-confirmed");
    setSaving(false);
    setReload((r) => r + 1);
  }

  if (day === undefined) {
    return (
      <SoftScreen title="Bekräfta dagen" back="/" subtitle={<Bone w="85%" line={22} />}>
        <Skeleton>
          <Bone w="38%" h={11} line={18} className="mx-1 -mb-[8px]" />
          <Bone w="66%" h={22} line={39} strong className="mx-1" />
          <BoneCard sub fields={[2, 1]} />
          <BoneCard sub fields={[2, 1]} />
        </Skeleton>
      </SoftScreen>
    );
  }

  // The handoff's empty state: a check glyph in a white 46px tile, then the
  // headline and the line under it.
  if (day === null) {
    return (
      <SoftScreen title="Bekräfta dagen" back="/">
        <div className="px-4 pt-[2px]">
          {error && <div className="pb-[10px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}
          {/* Left-aligned, no box: one sentence and what happens next. */}
          <div className="px-1 pt-[6px]">
            <div className="mb-1 text-[17px] font-bold" style={{ letterSpacing: "-.2px" }}>
              Inget att bekräfta
            </div>
            <div className="text-[15px] font-medium" style={{ color: C.text2 }}>
              När ett pass är över dyker dagen upp här.
            </div>
          </div>
        </div>
      </SoftScreen>
    );
  }

  /**
   * Every row carries a figure the column will accept.
   *
   * Checked across the whole day rather than per card: confirm() writes every
   * row in one pass, so one unfillable row is the whole day refused. A row
   * whose edits have not loaded yet counts as not ok, which is the honest
   * answer for a figure that does not exist.
   */
  const hoursOk = day.rows.every((r) => {
    const e = edits[r.tilldelning_id];
    if (!e) return false;
    const n = joinHours(e.h, e.m);
    return Number.isFinite(n) && n >= 0 && n <= 24;
  });

  /**
   * IS ANYBODY STILL ON SITE?
   *
   * Asked across the whole day, on each row's own span, because the leader is
   * being told about the day rather than about a card -- and an arbetsledare's
   * envelope can outlast every shift inside it.
   */
  const dayRunning = day.rows.some(
    (r) => passEndAt(day.work_date, r.start, r.end).getTime() > now,
  );

  /**
   * The line under the title: the one thing to check on THIS day. A worker
   * with no stamp at either end is the row most likely to carry the wrong
   * figure, so when there is one, it is named; otherwise the hours in general.
   * Leaders are placed, never clocked, and are never the unstamped row.
   */
  const unstamped = day.rows
    .filter((r) => !r.is_leader && !r.clock_in && !r.clock_out)
    .map((r) => r.worker_name);
  const check = unstamped.length > 0
    ? `${new Intl.ListFormat("sv", { type: "conjunction" }).format(unstamped)} har inte stämplat, kontrollera timmarna.`
    : "Kontrollera att timmarna stämmer innan du bekräftar.";

  return (
    <SoftScreen title="Bekräfta dagen" back="/" subtitle={check}>
      {/*
        THE ONE THING ON THIS SCREEN NOBODY ASKED FOR.
        
        A leader who opens a day while somebody is still working can fill the
        whole form in and press nothing, because the rows that matter are
        disabled -- and the reason sits below the fold, in the dimming of a
        card they have not scrolled to. The bar says it where the eye already
        is, and closes because it is a notice and not a gate.
      */}
      {dayRunning && !barGone && (
        <div className="animate-slidedown fixed inset-x-0 top-0 z-40 px-4 pt-[calc(10px+var(--page-top))]">
          <div
            className="mx-auto flex max-w-[520px] items-center gap-[10px] rounded-[12px] py-[13px] pl-4 pr-[6px]"
            style={{ background: C.warnBg, color: C.warnInk, boxShadow: SHADOW.hero }}
            role="status"
          >
            <span className="min-w-0 flex-1 text-[15px] font-bold" style={{ letterSpacing: "-.2px" }}>
              Passet är fortfarande pågående
            </span>
            <button
              type="button"
              aria-label="Stäng"
              onClick={() => setBarGone(true)}
              className="press-scale flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] transition-transform duration-[110ms] active:scale-[.92]"
            >
              <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden>
                <path d="M1.2 1.2 11.8 11.8M11.8 1.2 1.2 11.8" stroke={C.warnInk}
                  strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {error && <div className="px-4 pb-[10px] pt-[2px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      {/* Day kicker, project at 26/800, the site under it. */}
      <div className="px-4 pt-[2px]">
        <div
          className="px-1 pb-[2px] text-[12px] font-bold uppercase"
          style={{ letterSpacing: "1px", color: C.text2 }}
        >
          {longDayHeading(day.work_date)}
        </div>
        <div className="px-1 text-[26px] font-extrabold" style={{ letterSpacing: "-.9px" }}>
          {day.project_name}
        </div>
        {day.site_address && (
          <div className="px-1 pt-[2px] text-[15px] font-medium" style={{ color: C.text2 }}>
            {day.site_address}
          </div>
        )}
      </div>

      {day.rejection_note !== null && (
        <div className="px-4 pt-[14px]">
          <SoftNotice tone="stop">Återsänd av admin: {day.rejection_note}</SoftNotice>
        </div>
      )}

      {day.rows.map((r) => {
        const e = edits[r.tilldelning_id]!;
        /**
         * IS THIS PERSON'S SHIFT STILL RUNNING?
         *
         * Measured on the ROW's own span, not the day's. A worker's row is the
         * pass's times; an auto-assigned leader's is their own envelope, which
         * runs from the first arrival to the last departure across the day's
         * shifts -- so a leader can still be on site after the shift that
         * brought this day into the queue has ended, and their row is the one
         * this actually dims. passEndAt is the same function the queue uses,
         * so a 22:00-06:00 night shift ends tomorrow morning here too rather
         * than reading as sixteen hours ago.
         */
        const endsAt = passEndAt(day.work_date, r.start, r.end);
        const running = endsAt.getTime() > now;
        return (
          <div
            key={r.tilldelning_id}
            data-row={r.is_leader ? "ledare" : "arbetare"}
            data-running={running ? "1" : "0"}
            className="px-4 pt-[14px]"
          >
            {/* Dimmed rather than hidden, and the fields are disabled rather
                than removed: the leader should see that the person is there
                and that their turn has not come, not wonder where they went.
                The bar at the top of the screen says in words what the dimming
                says at a glance. */}
            <div style={running ? { opacity: 0.4 } : undefined}>
            <Card>
              <div className="min-w-0 text-[18px] font-bold" style={{ letterSpacing: "-.4px" }}>
                {r.worker_name}
              </div>

              {/* The stamps, as one line under the name (StampLine): quiet
                  when both ends are in, amber when one or both are missing,
                  and the press that asks "Jobbade X inte idag?" when neither
                  is. A WORKER's row only: an arbetsledare is placed, not
                  clocked, so a line there would be a permanent blank. */}
              {!r.is_leader ? (
                <StampLine
                  name={r.worker_name}
                  clockIn={stampToTime(r.clock_in)}
                  clockOut={stampToTime(r.clock_out)}
                  lunch={lunch.get(r.tilldelning_id)}
                  disabled={running}
                  onAsk={() => setAsking(r)}
                />
              ) : (
                <div className="mb-[10px]" />
              )}

              {/*
                A LEADER'S OWN TIMES ARE NOT THEIRS TO SET HERE, and their
                hours still are. Stating when you personally were on site, on
                the row that pays you, is the one conflict of interest the two
                stages exist to hold -- so the span is shown and the admin
                corrects it at stage 2. The HOURS stay editable, because lunch
                comes off the envelope and nobody else knows how long it was
                (invariant 1). Times are the claim somebody else checks; hours
                are the claim they make.

                Worker rows are untouched: their times are the pass's, the
                leader is the one who was there, and correcting them is the
                whole job of this screen.
              */}
              <div className={`relative mb-[14px] flex gap-[10px] ${r.is_leader ? "mt-[14px]" : ""}`}>
                {r.is_leader ? (
                  <>
                    <div className="min-w-0 flex-1"><LockedField label="Börjar" value={e.start} /></div>
                    <div className="min-w-0 flex-1"><LockedField label="Slutar" value={e.end} /></div>
                  </>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <TimeField
                        label="Börjar"
                        disabled={running}
                        value={e.start}
                        onChange={(v) => setEdits((p) => ({ ...p, [r.tilldelning_id]: { ...e, start: v } }))}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <TimeField
                        label="Slutar"
                        disabled={running}
                        value={e.end}
                        onChange={(v) => setEdits((p) => ({ ...p, [r.tilldelning_id]: { ...e, end: v } }))}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* ONE FIGURE, chosen with − and + in quarter hours. The label is
                  a real <label> holding the word "Timmar", which is how the
                  walkthroughs find the field. */}
              <SoftField label="Timmar" htmlFor={`timmar-${r.tilldelning_id}`}>
                <Stepper
                  id={`timmar-${r.tilldelning_id}`}
                  label="Timmar"
                  decLabel={`Färre, ${r.worker_name}`}
                  incLabel={`Fler, ${r.worker_name}`}
                  step={0.25}
                  min={0}
                  max={24}
                  unit="h"
                  value={shownHours(e.h, e.m)}
                  onChange={(v) => {
                    const n = Number(v.replace(",", ".").trim());
                    const next = v.trim() === "" ? { h: "", m: "0" }
                      : Number.isFinite(n) ? splitHours(n) : null;
                    if (next) setEdits((p) => ({ ...p, [r.tilldelning_id]: { ...e, ...next } }));
                  }}
                />
              </SoftField>

              {/*
                ONLY WHEN THERE IS NOTHING TO STORE.
                
                The line used to run under every card on every render: the
                decimal the two fields add up to, the end time on a running
                row, and the note about zero hours. None of the three was news.
                The decimal repeated the fields above it, the end time repeated
                the Slutar field beside it, and the zero-hours note is now the
                question the red mark asks. What survives is the one state the
                leader cannot see for themselves -- a figure the column will
                not take.
              */}
              {!Number.isFinite(joinHours(e.h, e.m)) && (
                <div className="mt-[6px] text-[14px] font-medium" style={{ color: C.text2 }}>
                  Fyll i ett antal timmar.
                </div>
              )}
            </Card>
            </div>
          </div>
        );
      })}

      <div className="px-4 pt-[14px]">
        <Card>
          {/*
            ONE ASTERISK, and it is inside the label.

            "Krävs" sat on the far side of the card in the stop ink, which made
            the only required field on the screen look like the only thing
            wrong with it. The asterisk says the same thing in the place every
            form has said it, and being part of the label means a screen reader
            reaches it with the field rather than as a stray word at the end of
            the row.
          */}
          <label
            htmlFor="vad-vi-gjorde"
            className="block text-[12px] font-bold uppercase"
            style={{ letterSpacing: ".9px", color: C.text2 }}
          >
            Vad vi gjorde <span style={{ color: C.stopInk }}>*</span>
          </label>
          <div className="mt-2">
            <CountedTextarea
              id="vad-vi-gjorde"
              rows={4}
              value={gjorde}
              onChange={(e) => setGjorde(e.target.value)}
              placeholder="Beskriv kortfattat vad som gjordes."
            />
          </div>
        </Card>
      </div>

      <div className="px-4 pt-[14px]">
        {/*
          THE CHECK CONSTRAINT, SAID BEFORE THE PRESS. `confirmed_hours` is
          numeric(4,2) check (>= 0 and <= 24), so a blank field or 25 hours is
          refused by the database whatever this screen sends. The button is
          disabled for the same two cases so nobody is told no after filling a
          form in -- the gate is the courtesy, the constraint is the boundary.
        */}
        <PrimaryButton
          onClick={confirm}
          disabled={saving || gjorde.trim() === "" || !hoursOk}
        >
          {saving ? "Bekräftar…" : "Bekräfta dagen"}
        </PrimaryButton>
        {!hoursOk && (
          <div className="pt-[10px]">
            <SoftNotice tone="warn">
              Varje person behöver ett antal timmar mellan 0 och 24.
            </SoftNotice>
          </div>
        )}
      </div>

      {/*
        THE ANSWER IS A FIGURE, NOT A WRITE. Confirming fills the row's hours
        with zero and leaves it there, editable, exactly as if the leader had
        typed it -- which is what invariant 1 asks of every number on this
        screen. Nothing reaches the database until "Bekräfta dagen", and this
        changes neither what that sends nor who may send it.
      */}
      {asking && (
        <JobbadeInteDialog
          name={asking.worker_name}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setEdits((p) => ({
              ...p,
              [asking.tilldelning_id]: { ...p[asking.tilldelning_id]!, h: "0", m: "0" },
            }));
            setAsking(null);
          }}
        />
      )}
    </SoftScreen>
  );
}

/**
 * The day arrives as ?projekt=&datum=. useSearchParams needs a Suspense
 * boundary in a statically exported app -- the query string is not known when
 * the page is prerendered, only when a browser opens it.
 *
 * Shape-checked before it is used: a uuid and a date, or nothing.
 */
function BekraftaFromUrl() {
  const q = useSearchParams();
  const projekt = q.get("projekt");
  const datum = q.get("datum");
  const ok =
    projekt !== null &&
    datum !== null &&
    /^[0-9a-f-]{36}$/i.test(projekt) &&
    /^\d{4}-\d{2}-\d{2}$/.test(datum);
  return <Bekrafta askedProject={ok ? projekt : null} askedDate={ok ? datum : null} />;
}

export default function Page() {
  return (
    <AuthGate>
      <Suspense fallback={<SoftScreen title="Bekräfta dagen" back="/"><span /></SoftScreen>}>
        <BekraftaFromUrl />
      </Suspense>
    </AuthGate>
  );
}

