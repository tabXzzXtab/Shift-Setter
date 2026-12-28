"use client";

import { useEffect, useRef, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { MonthCard, monthShape } from "./soft";

export type CellLook = {
  className: string;
  label: string;
  /** The handoff's cells are fills and radii rather than borders, and a fill
   *  that changes per state is a value, not a class. */
  style?: CSSProperties;
};

/** A finger that has moved this far, in px, has said which way it is going. */
export const LOCK_AT = 10;
/** Sideways this far, and the page is held still while the rest of LOCK_AT is awaited. */
export const HOLD_AT = 4;
/** A touch this soon after the page scrolled is the one that stops it, not a tap. */
const SCROLL_SETTLE_MS = 120;

/**
 * A month grid you paint by dragging.
 *
 * The worker's förval calendar, Skiftfabrik and Skapa pass are the same
 * interaction, so they are the same component. THE FIRST DAY TOUCHED DECIDES
 * what the gesture does, and it does that until the finger lifts: from a day
 * that is not chosen it chooses every day it passes, from a chosen day it
 * clears every day it passes (owner, 2026-12-28). A tap is a gesture of one
 * day, so it toggles.
 *
 * Two things make it work with a finger rather than only a mouse:
 *
 *  - The day under the pointer is found by HIT-TESTING, not by hover. Touch
 *    fires no enter/leave on the elements a finger slides across, so a
 *    hover-driven grid marks the first cell and nothing else.
 *  - A finger's FIRST direction decides whether it is a gesture at all,
 *    because every scroll of the page may start on a day:
 *
 *  - a tap toggles one day;
 *  - a finger that has gone LOCK_AT px mostly sideways (|dx| > |dy|) chooses
 *    or clears, until it lifts, every day it passes over -- in any direction,
 *    across rows too -- and the page does not move;
 *  - one that has gone LOCK_AT px mostly up or down (|dy| >= |dx|) only
 *    scrolls the page, until it lifts, even if it then goes sideways.
 *
 * The grid is `touch-action: pan-y`, so a vertical start is the browser's own
 * scroll, with its bounce. The touch listeners are native and not passive:
 * React's are passive, and a passive listener cannot stop the page.
 *
 * The consumer owns the meaning: this reports each date whose state should
 * change, once per gesture, and asks how each cell should look.
 *
 * The chrome is the shared MonthCard and the cells are the handoff's 44px
 * radius-10 tiles. The `soft` variant this carried while the two screens were
 * migrated one at a time is gone: both of them have moved, so there is one
 * look again and nothing to choose between.
 */
export function PaintCalendar({
  month,
  onMonthChange,
  look,
  isOn,
  canPaint,
  onPaint,
  onPaintEnd,
  cellContent,
}: {
  month: string;                       // YYYY-MM
  onMonthChange: (month: string) => void;
  look: (date: string) => CellLook;
  /** Whether a day is chosen now. The first day of a gesture is asked, and the answer turned round is what the gesture does. */
  isOn: (date: string) => boolean;
  /** False for a day that cannot be chosen: a gesture passes over it. */
  canPaint?: (date: string) => boolean;
  onPaint: (date: string, on: boolean) => void;
  onPaintEnd?: () => void;
  cellContent?: (date: string, day: number) => ReactNode;
}) {
  const painting = useRef(false);
  const swept = useRef<Set<string>>(new Set());
  /** What this gesture does, once its first day has said. */
  const choosing = useRef<boolean | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const { daysInMonth, leadingBlanks } = monthShape(month);

  const dateUnder = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-date]")?.dataset.date ?? null;

  const begin = () => {
    painting.current = true;
    swept.current.clear();
    choosing.current = null;
  };

  const sweep = (date: string) => {
    if (swept.current.has(date)) return;   // once per day per gesture
    swept.current.add(date);
    if (canPaint && !canPaint(date)) return;
    const on = isOn(date);
    choosing.current ??= !on;
    if (on !== choosing.current) onPaint(date, choosing.current);
  };

  const end = () => {
    if (!painting.current) return;
    painting.current = false;
    onPaintEnd?.();
  };

  // The touch listeners are bound once; they call this render's functions.
  const live = useRef({ begin, sweep, end });
  useEffect(() => { live.current = { begin, sweep, end }; });

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;

    let scrolledAt = -Infinity;
    const onScroll = () => { scrolledAt = performance.now(); };

    type Gesture = { id: number; x: number; y: number; at: number; calm: boolean; start: string | null; mode: "open" | "select" | "scroll"; lastX: number; lastY: number };
    let g: Gesture | null = null;
    const mine = (e: TouchEvent) => (g ? Array.from(e.changedTouches).find((t) => t.identifier === g!.id) : undefined);

    const drop = () => {
      if (g?.mode === "select") live.current.end();
      g = null;
    };

    const onStart = (e: TouchEvent) => {
      // A second finger is a pinch or a two-finger scroll, never a pick.
      if (e.touches.length > 1) { drop(); return; }
      const t = e.changedTouches[0];
      const now = performance.now();
      g = {
        id: t.identifier, x: t.clientX, y: t.clientY, at: now,
        calm: now - scrolledAt > SCROLL_SETTLE_MS,
        start: dateUnder(t.clientX, t.clientY),
        mode: "open", lastX: t.clientX, lastY: t.clientY,
      };
    };

    const onMove = (e: TouchEvent) => {
      const t = mine(e);
      if (!g || !t) return;
      const dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (g.mode === "open") {
        const sideways = Math.abs(dx) > Math.abs(dy);
        if (Math.hypot(dx, dy) < LOCK_AT) {
          // Not decided yet, but heading sideways: keep the page still so a
          // select that locks at LOCK_AT has not already scrolled it a little.
          // Not from the first pixel: iOS drops the scroll for the whole touch,
          // and a thumb going up often starts with a pixel to the side.
          if (sideways && Math.abs(dx) >= HOLD_AT && e.cancelable) e.preventDefault();
          return;
        }
        if (!sideways) { g.mode = "scroll"; return; }
        g.mode = "select";
        live.current.begin();
        if (g.start) live.current.sweep(g.start);
      }
      if (g.mode === "scroll") return;
      if (e.cancelable) e.preventDefault();
      // Along the line from the last report, not only where it ends: a quick
      // finger crosses more than one day between two of them.
      const steps = Math.max(1, Math.ceil(Math.hypot(t.clientX - g.lastX, t.clientY - g.lastY) / 12));
      for (let i = 1; i <= steps; i++) {
        const d = dateUnder(g.lastX + ((t.clientX - g.lastX) * i) / steps, g.lastY + ((t.clientY - g.lastY) * i) / steps);
        if (d) live.current.sweep(d);
      }
      g.lastX = t.clientX;
      g.lastY = t.clientY;
    };

    const onEnd = (e: TouchEvent) => {
      const t = mine(e);
      if (!g || !t) return;
      const was = g;
      g = null;
      if (was.mode === "select") {
        if (e.cancelable) e.preventDefault();
        live.current.end();
        return;
      }
      if (was.mode === "scroll") return;
      // Never locked: a tap, unless it stopped a scroll or the page moved under it.
      if (!was.calm || scrolledAt >= was.at || !was.start) return;
      if (Math.hypot(t.clientX - was.x, t.clientY - was.y) >= LOCK_AT) return;
      if (e.cancelable) e.preventDefault();   // no click or mouse events after it
      live.current.begin();
      live.current.sweep(was.start);
      live.current.end();
    };

    const onCancel = (e: TouchEvent) => { if (mine(e)) drop(); };

    // The document's own scroll only: a row scrolling inside the page is not the page.
    window.addEventListener("scroll", onScroll, { passive: true });
    grid.addEventListener("touchstart", onStart, { passive: true });
    grid.addEventListener("touchmove", onMove, { passive: false });
    grid.addEventListener("touchend", onEnd, { passive: false });
    grid.addEventListener("touchcancel", onCancel);
    return () => {
      window.removeEventListener("scroll", onScroll);
      grid.removeEventListener("touchstart", onStart);
      grid.removeEventListener("touchmove", onMove);
      grid.removeEventListener("touchend", onEnd);
      grid.removeEventListener("touchcancel", onCancel);
      drop();
    };
  }, []);

  // A finger is the touch listeners' alone; this is the mouse.
  const ours = (e: PointerEvent) => e.pointerType === "mouse";

  const paint = {
    onPointerDown: (e: PointerEvent) => {
      if (!ours(e)) return;
      const d = dateUnder(e.clientX, e.clientY);
      if (!d) return;
      begin();
      // Keeps the gesture ours even if the finger leaves the grid.
      gridRef.current?.setPointerCapture(e.pointerId);
      sweep(d);                        // a click is a one-cell drag
    },
    onPointerMove: (e: PointerEvent) => {
      if (!painting.current || !ours(e)) return;
      const d = dateUnder(e.clientX, e.clientY);
      if (d) sweep(d);
    },
    onPointerUp: (e: PointerEvent) => { if (ours(e)) end(); },
    onPointerCancel: (e: PointerEvent) => { if (ours(e)) end(); },
  };

  /** The grid, with the gesture on it. */
  const grid = (
    <div
      ref={gridRef}
      data-calendar-grid
      className="grid touch-pan-y select-none grid-cols-7 gap-[2px]"
      {...paint}
    >
      {Array.from({ length: leadingBlanks }, (_, i) => (
        <span key={`b${i}`} className="h-11" />
      ))}

      {Array.from({ length: daysInMonth }, (_, i) => {
        const day = i + 1;
        const date = `${month}-${String(day).padStart(2, "0")}`;
        const { className, label, style } = look(date);
        return (
          <div
            key={date}
            data-date={date}
            role="button"
            aria-label={label}
            className={`flex h-11 items-center justify-center rounded-[10px] text-[16px] ${className}`}
            style={{ letterSpacing: "-.2px", ...style }}
          >
            {cellContent ? cellContent(date, day) : day}
          </div>
        );
      })}
    </div>
  );

  return <MonthCard month={month} onMonthChange={onMonthChange} gap={2}>{grid}</MonthCard>;
}
