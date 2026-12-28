"use client";

import { useRef, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { MonthCard, monthShape } from "./soft";

export type CellLook = {
  className: string;
  label: string;
  /** The handoff's cells are fills and radii rather than borders, and a fill
   *  that changes per state is a value, not a class. */
  style?: CSSProperties;
};

/** Further than this and it was not a tap, in px. */
const TAP_SLOP = 10;

/**
 * A month grid you paint by dragging -- or, with `tapOnly`, by tapping.
 *
 * The worker's förval calendar and the leader's day picker are the same
 * interaction, so they are the same component: drag across days to mark them,
 * drag back over one to unmark it, and a single tap toggles one day — a leader
 * picking three scattered days should not have to drag each one.
 *
 * Two things make it work with a finger rather than only a mouse:
 *
 *  - The day under the pointer is found by HIT-TESTING, not by hover. Touch
 *    fires no enter/leave on the elements a finger slides across, so a
 *    hover-driven grid marks the first cell and nothing else.
 *  - `touch-action: none` on the grid. Without it the browser claims the
 *    gesture as a scroll and cancels the drag partway through.
 *
 * The consumer owns the meaning: this reports each date the finger crosses,
 * once per gesture, and asks how each cell should look.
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
  onPaint,
  onPaintEnd,
  cellContent,
  tapOnly = false,
}: {
  month: string;                       // YYYY-MM
  onMonthChange: (month: string) => void;
  look: (date: string) => CellLook;
  onPaint: (date: string) => void;
  onPaintEnd?: () => void;
  cellContent?: (date: string, day: number) => ReactNode;
  /**
   * One tap, one day, and the page scrolls through the grid. For a calendar in
   * the middle of a long page (Skiftfabrik), where every scroll starts on it:
   * dragging there marked every day the finger passed.
   */
  tapOnly?: boolean;
}) {
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  const painting = useRef(false);
  const swept = useRef<Set<string>>(new Set());
  const gridRef = useRef<HTMLDivElement>(null);

  const { daysInMonth, leadingBlanks } = monthShape(month);

  const dateUnder = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-date]")?.dataset.date ?? null;

  const sweep = (date: string) => {
    if (swept.current.has(date)) return;   // one toggle per day per gesture
    swept.current.add(date);
    onPaint(date);
  };

  const end = () => {
    if (!painting.current) return;
    painting.current = false;
    onPaintEnd?.();
  };

  // The browser's own click: it sends none after a scroll, nor for the touch
  // that stops one. The distance is for a mouse, whose drag still ends in one.
  const tap = {
    onPointerDown: (e: PointerEvent) => { pressedAt.current = { x: e.clientX, y: e.clientY }; },
    onClick: (e: MouseEvent) => {
      const from = pressedAt.current;
      pressedAt.current = null;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_SLOP) return;
      const d = (e.target as Element).closest<HTMLElement>("[data-date]")?.dataset.date;
      if (!d) return;
      onPaint(d);
      onPaintEnd?.();
    },
  };

  const paint = {
      onPointerDown: (e: PointerEvent) => {
        const d = dateUnder(e.clientX, e.clientY);
        if (!d) return;
        painting.current = true;
        swept.current.clear();
        // Keeps the gesture ours even if the finger leaves the grid.
        gridRef.current?.setPointerCapture(e.pointerId);
        sweep(d);                       // a tap is a one-cell drag
      },
      onPointerMove: (e: PointerEvent) => {
        if (!painting.current) return;
        const d = dateUnder(e.clientX, e.clientY);
        if (d) sweep(d);
      },
      onPointerUp: end,
      onPointerCancel: end,
  };

  /** The grid, with the gesture on it. */
  const grid = (
    <div
      ref={gridRef}
      data-calendar-grid
      className={`grid select-none grid-cols-7 gap-[2px] ${tapOnly ? "touch-manipulation" : "touch-none"}`}
      {...(tapOnly ? tap : paint)}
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

