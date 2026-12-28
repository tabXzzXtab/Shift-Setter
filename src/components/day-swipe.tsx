"use client";

import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { addDays } from "@/lib/dates";
import { HOLD_AT, LOCK_AT } from "./paint-calendar";

/** Let go past this, or flick, and the day changes. */
const COMMIT_AT = 60;
const FLICK = 0.3; // px per ms, over the last FLICK_MS and not the last move, which is noise
const FLICK_MS = 120;
const SLIDE_MS = 220;

export type DaySwipeHandle = { go: (date: string) => void };

/**
 * One day at a time, sideways. Left is the next day, right the one before.
 *
 * The first direction of a touch decides, exactly as on the calendars: LOCK_AT
 * px mostly sideways and the day follows the finger, with the page held still;
 * mostly up or down and it only scrolls. `touch-action: pan-y` leaves the
 * vertical one to the browser.
 *
 * The day coming in is mounted beside this one only while something moves.
 * Both are keyed by date, so the one that arrives is the one that stays and
 * nothing is drawn twice. Only `transform` is animated.
 */
export function DaySwipe({ date, onDate, render, ref }: {
  date: string;
  onDate: (date: string) => void;
  render: (date: string) => ReactNode;
  ref?: Ref<DaySwipeHandle>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  /** The day coming in, and the side it comes from: 1 right, -1 left. */
  const [other, setOther] = useState<{ date: string; side: 1 | -1 } | null>(null);
  /** Lands the slide that is running, now. */
  const settle = useRef<(() => void) | null>(null);

  const shift = (x: number) => {
    if (track.current) track.current.style.transform = x ? `translate3d(${x}px,0,0)` : "";
  };

  /** From wherever the track is, to the new day (or back), then rest. */
  const slide = (x: number, then: () => void) => {
    const el = track.current;
    let done = false;
    const land = () => {
      if (done) return;
      done = true;
      settle.current = null;
      run?.cancel();
      flushSync(() => { then(); setOther(null); });
      shift(0);
      if (el) el.style.willChange = "";
    };
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const run = el && !still
      ? el.animate([{ transform: el.style.transform || "translate3d(0,0,0)" }, { transform: `translate3d(${x}px,0,0)` }],
        { duration: SLIDE_MS, easing: "cubic-bezier(.22,.8,.3,1)", fill: "forwards" })
      : null;
    settle.current = land;
    if (run) run.onfinish = land; else land();
  };

  const go = (to: string) => {
    settle.current?.();
    if (to === date) return;
    const side = to > date ? 1 : -1;
    flushSync(() => setOther({ date: to, side }));
    slide(-side * (box.current?.clientWidth ?? 0), () => onDate(to));
  };
  useImperativeHandle(ref, () => ({ go }));

  // The touch listeners are bound once; they read this render through here.
  const live = useRef({ date, onDate, slide });
  useEffect(() => { live.current = { date, onDate, slide }; });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    type G = { id: number; x: number; y: number; dx: number; mode: "open" | "swipe" | "scroll"; side: 0 | 1 | -1; trail: { x: number; t: number }[] };
    let g: G | null = null;
    const mine = (e: TouchEvent) => (g ? Array.from(e.changedTouches).find((t) => t.identifier === g!.id) : undefined);

    const start = (e: TouchEvent) => {
      if (e.touches.length > 1) { finish(false); return; }
      settle.current?.();
      const t = e.changedTouches[0];
      g = { id: t.identifier, x: t.clientX, y: t.clientY, dx: 0, mode: "open", side: 0, trail: [{ x: t.clientX, t: e.timeStamp }] };
    };

    const move = (e: TouchEvent) => {
      const t = mine(e);
      if (!g || !t) return;
      const dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (g.mode === "open") {
        const sideways = Math.abs(dx) > Math.abs(dy);
        if (Math.hypot(dx, dy) < LOCK_AT) {
          if (sideways && Math.abs(dx) >= HOLD_AT && e.cancelable) e.preventDefault();
          return;
        }
        g.mode = sideways ? "swipe" : "scroll";
        if (sideways && track.current) track.current.style.willChange = "transform";
      }
      if (g.mode === "scroll") return;
      if (e.cancelable) e.preventDefault();
      g.trail.push({ x: t.clientX, t: e.timeStamp });
      if (g.trail.length > 24) g.trail.shift();
      g.dx = dx;
      const side = dx < 0 ? 1 : -1;
      if (side !== g.side) {
        g.side = side;
        setOther({ date: addDays(live.current.date, side), side });
      }
      shift(dx);
    };

    const finish = (lifted: boolean, at = 0) => {
      const was = g;
      g = null;
      if (!was || was.mode !== "swipe" || !was.side) return;
      const { date: from, onDate: set, slide: run } = live.current;
      // Up to the lift itself, so a finger held still first has no speed left.
      // Where the finger was when the window opened is the last point BEFORE it:
      // starting from the first one inside lost that stretch, and a flick a
      // hair longer than the window snapped back.
      const early = was.trail.filter((p) => at - p.t >= FLICK_MS).pop() ?? was.trail[0], last = was.trail[was.trail.length - 1];
      const v = at > early.t ? (last.x - early.x) / Math.min(at - early.t, FLICK_MS) : 0;
      const flicked = Math.abs(v) > FLICK && Math.sign(v) === Math.sign(was.dx);
      const change = lifted && (Math.abs(was.dx) > COMMIT_AT || flicked);
      if (change) run(-was.side * el.clientWidth, () => set(addDays(from, was.side as number)));
      else run(0, () => {});
    };

    const end = (e: TouchEvent) => {
      if (!g || !mine(e)) return;
      if (g.mode === "swipe" && e.cancelable) e.preventDefault();   // not a press on the block under it
      finish(true, e.timeStamp);
    };
    const cancel = (e: TouchEvent) => { if (mine(e)) finish(false); };

    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end, { passive: false });
    el.addEventListener("touchcancel", cancel);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", cancel);
    };
  }, []);

  const panels = other ? [{ date, side: 0 }, other] : [{ date, side: 0 }];
  return (
    // Clipped sideways only: the day coming in may be the taller one.
    <div ref={box} data-day-swipe className="relative min-h-[60dvh] touch-pan-y" style={{ overflowX: "clip" }}>
      <div ref={track} className="relative">
        {panels.map((p) => (
          <div
            key={p.date}
            aria-hidden={p.side !== 0 || undefined}
            inert={p.side !== 0}
            className={p.side ? "absolute inset-x-0 top-0" : undefined}
            style={p.side ? { transform: `translateX(${p.side * 100}%)` } : undefined}
          >
            {render(p.date)}
          </div>
        ))}
      </div>
    </div>
  );
}
