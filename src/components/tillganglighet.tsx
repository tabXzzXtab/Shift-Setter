"use client";

import { useEffect, useRef, useState } from "react";
import { C, Segmented, SoftNotice } from "./soft";
import { PaintCalendar } from "./paint-calendar";
import { derivesTenant, getSupabase } from "@/lib/supabase/client";
import { addDays, stockholmToday } from "@/lib/dates";
import { useAccount } from "@/lib/account";
import { fel } from "@/lib/fel";
import { tourSignal } from "@/lib/tour/signal";

type Mark = boolean; // true = can work, false = cannot
type Marks = Record<string, Mark>;

/**
 * Tillgänglighet -- the worker paints the days they can work.
 *
 * The body of what used to be the Arbetsdagar page and nothing else: no
 * SoftScreen, no title, no back arrow. It is rendered in two places now --
 * standalone at /min-kalender, which is how the arbetare still reaches it, and
 * as the third tab of Mina Pass, which is how the arbetsledare does. One
 * component, so the two cannot drift into two calendars that write the same
 * table differently.
 *
 * The grid and the gesture come from PaintCalendar, shared with Skiftfabrik and
 * the leader's day picker: one interaction, so one place it can be wrong. A tap
 * toggles a day; a sideways drag from an unmarked day marks every day it
 * passes, and from a marked one clears them; an up-or-down start only scrolls
 * (owner, 2026-12-28). "Marked" is marked as what the switch above says.
 *
 * The three states are told apart by fill, not by colour alone: solid accent
 * is can-work, a ringed stop fill is cannot, panel is unsaid.
 *
 * No instruction line of its own: both screens that draw it say what to check
 * in their own subtitle, which follows the tab on Mina pass.
 */
export function Tillganglighet() {
  const { account } = useAccount();
  const [month, setMonth] = useState(() => stockholmToday().slice(0, 7));
  const [marks, setMarks] = useState<Marks>({});
  const [mode, setMode] = useState<Mark>(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // What the current gesture touched, so only those days are written.
  const touched = useRef<Set<string>>(new Set());
  // The write happens in an effect rather than in the pointer-up handler: the
  // handler's closure holds the marks from before the gesture settled, and a
  // ref cannot be read during render to get around that.
  // A count and not a flag: a gesture that ends while the last one is still
  // being written must be written too.
  const [gestures, setGestures] = useState(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  /** What the database holds, as far as this screen knows: what a refused write goes back to. */
  const saved = useRef<Marks>({});

  const workerId = account?.worker_id ?? null;
  const first = `${month}-01`;
  const daysInMonth = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const today = stockholmToday();

  useEffect(() => {
    if (!workerId) return;
    let active = true;
    void (async () => {
      // SCOPED TO THIS WORKER, explicitly.
      //
      // RLS on forval reads "app.is_staff() OR worker_id = current_worker_id()",
      // which for an arbetare narrows this to their own rows and hid the
      // missing filter completely. An arbetsledare IS staff and is also a
      // worker who holds shifts -- so their own calendar came back holding
      // every worker's availability, drawn as if it were theirs. Painting then
      // toggled a day that looked marked because a colleague had marked it,
      // and the leader could not mark themselves available at all.
      const { data, error } = await getSupabase()
        .from("forval")
        .select("work_date, can_work")
        .eq("worker_id", workerId)
        .gte("work_date", first)
        .lte("work_date", addDays(first, daysInMonth - 1));
      if (!active) return;
      if (error) {
        setError(fel(error, "Kunde inte läsa dina markerade dagar. Ladda om sidan."));
        return;
      }
      saved.current = Object.fromEntries((data ?? []).map((r) => [r.work_date, r.can_work]));
      setMarks(saved.current);
    })();
    return () => { active = false; };
  }, [workerId, first, daysInMonth]);

  function paint(date: string, on: boolean) {
    touched.current.add(date);
    setMarks((m) => {
      const next = { ...m };
      if (on) next[date] = mode; else delete next[date];
      return next;
    });
  }

  /** Not saved, so not shown as saved. */
  function putBack(days: string[]) {
    setMarks((m) => {
      const next = { ...m };
      for (const d of days) {
        if (saved.current[d] === undefined) delete next[d]; else next[d] = saved.current[d];
      }
      return next;
    });
  }

  function commit(now: Marks) {
    if (!workerId || touched.current.size === 0) return;
    setSaving(true);
    setError(null);

    // Take the gesture's days AND clear immediately. Clearing after the await
    // swallows a second gesture that starts while this write is in flight --
    // the days it painted would be wiped from the set before they were saved,
    // and the calendar would silently forget them.
    const changed = [...touched.current];
    touched.current.clear();

    // One after the other: marked and cleared again must land in that order.
    waiting.current++;
    queue.current = queue.current.then(() => write(workerId, changed, now)).catch((e: unknown) => {
      putBack(changed);
      setError(fel(e, "Dagarna kunde inte sparas. Försök igen när du har nät."));
    }).finally(() => {
      if (--waiting.current === 0) setSaving(false);
    });
  }

  async function write(workerId: string, changed: string[], now: Marks) {
    const sb = getSupabase();

    const toSet = changed.filter((d) => now[d] !== undefined);
    const toClear = changed.filter((d) => now[d] === undefined);

    if (toSet.length) {
      const { error } = await sb.from("forval").upsert(
        derivesTenant(toSet.map((work_date) => ({ worker_id: workerId, work_date, can_work: now[work_date]! }))),
        { onConflict: "worker_id,work_date" },
      );
      if (error) { putBack(toSet); setError(fel(error, "Dagarna kunde inte markeras. Försök igen när du har nät.")); }
      else for (const d of toSet) saved.current[d] = now[d]!;
      // A day saved as one they CAN work -- what the tour asks for. Marking a
      // day they cannot is saved just the same, and is not that.
      if (!error && toSet.some((d) => now[d] === true)) tourSignal("availability-saved");
    }
    if (toClear.length) {
      const { error } = await sb.from("forval").delete()
        .eq("worker_id", workerId).in("work_date", toClear);
      if (error) { putBack(toClear); setError(fel(error, "Dagarna kunde inte avmarkeras. Försök igen när du har nät.")); }
      else for (const d of toClear) delete saved.current[d];
    }
  }

  useEffect(() => {
    if (gestures > 0) commit(marks);
    // marks is settled by the time the count moves, so this runs once a gesture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gestures]);

  if (!workerId) {
    return (
      <div className="px-4 pt-[2px]">
        <SoftNotice tone="quiet">Ditt konto har ingen arbetarprofil.</SoftNotice>
      </div>
    );
  }

  const yesCount = Object.values(marks).filter((v) => v === true).length;
  const noCount = Object.values(marks).filter((v) => v === false).length;

  return (
    <>
      {error && <div className="px-4 pb-[4px] pt-[10px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      {/* The mode switch decides what a tap WRITES; tapping a day already in
          that state clears it back to "Inte sagt". Three states, one gesture. */}
      <div className="px-4 pt-[14px]">
        <Segmented
          label="Vad en tryckning betyder"
          value={mode ? "yes" : "no"}
          onChange={(v) => setMode(v === "yes")}
          options={[
            { value: "yes", label: "Kan jobba" },
            { value: "no", label: "Kan inte" },
          ]}
        />
      </div>

      <div className="px-4 pt-[14px]">
        <PaintCalendar
          month={month}
          onMonthChange={setMonth}
          isOn={(date) => marks[date] === mode}
          canPaint={(date) => date >= today}
          onPaint={paint}
          onPaintEnd={() => setGestures((n) => n + 1)}
          look={(date) => {
            const mark = marks[date];
            const past = date < today;
            return {
              className: mark === undefined ? "font-semibold" : "font-extrabold",
              style: {
                background: past
                  ? "transparent"
                  : mark === true ? C.accent
                    : mark === false ? C.stopBg
                      : C.panel2,
                // The unavailable day gets a ring as well as a fill, so it is
                // not a colour alone that separates it from an unmarked one.
                boxShadow: !past && mark === false ? `inset 0 0 0 1.5px ${C.stopMark}` : undefined,
                color: past
                  ? C.chevron
                  : mark === true ? C.surface
                    : mark === false ? C.stopInk
                      : C.ink,
                cursor: past ? "default" : "pointer",
              },
              label: `${Number(date.slice(8))} ${
                mark === true ? "kan jobba" : mark === false ? "kan inte" : "omarkerad"
              }`,
            };
          }}
        />
      </div>

      {/* Availability is advisory and autosaves -- so the screen says so in
          the live colour rather than making anybody look for a Spara. A line,
          not a filled strip: it reassures, it does not ask for anything, and
          the grid above is the one thing on this screen a finger should go to. */}
      <div className="px-4 pt-[12px]">
        <div
          className="flex items-center gap-2 px-1"
          aria-live="polite"
        >
          {!saving && (
            <svg width="13" height="10" viewBox="0 0 11 9" fill="none" aria-hidden>
              <path d="M1 4.6 4 7.6 10 1.4" stroke={C.liveInk} strokeWidth="2.2"
                strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <span className="text-[14px] font-semibold" style={{ color: C.liveInk }}>
            {saving ? "Sparar…" : "Sparas automatiskt"}
          </span>
        </div>
      </div>

      {/*
        Colour is never the only carrier: "Kan inte" pairs its fill with an ✕,
        and every row is named in words. The counts are live, because the
        question this screen answers is "how many days have I said yes to".
      */}
      {/* On the ground, not in a card: a key to the grid, so the grid stays the
          only white card on the screen. */}
      <div className="px-4 pt-[22px]">
        <div className="flex flex-col gap-3 px-1">
          <div className="flex items-center gap-[10px]">
            <span
              className="h-[22px] w-[22px] shrink-0 rounded-[7px]"
              style={{ background: C.accent }}
            />
            <span className="text-[15px] font-semibold">Kan jobba</span>
            <span className="ml-auto text-[15px] font-bold" style={{ color: C.text2 }}>
              {yesCount}
            </span>
          </div>

          <div className="flex items-center gap-[10px]">
            <span
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px]"
              style={{ background: C.stopBg, boxShadow: `inset 0 0 0 1.5px ${C.stopMark}` }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
                <path d="M1.6 1.6l6.8 6.8M8.4 1.6l-6.8 6.8" stroke={C.stopInk}
                  strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </span>
            <span className="text-[15px] font-semibold">Kan inte</span>
            <span className="ml-auto text-[15px] font-bold" style={{ color: C.text2 }}>
              {noCount}
            </span>
          </div>

          <div className="flex items-center gap-[10px]">
            <span
              className="h-[22px] w-[22px] shrink-0 rounded-[7px]"
              // A ring, because off the white card the unmarked fill sits one
              // step from the ground and would otherwise all but vanish.
              style={{ background: C.panel2, boxShadow: "inset 0 0 0 1.5px #e4e3df" }}
            />
            <span className="text-[15px] font-semibold" style={{ color: C.text2 }}>
              Inte sagt
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

