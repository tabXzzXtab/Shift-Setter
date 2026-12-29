"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { C } from "./soft";

/**
 * THE CLOCK: the app icon's dial over the whole screen, hands turning, for as
 * long as there is nothing real to draw. Where a page's title can be drawn and
 * only a part of it is waiting, use Skeleton (skeleton.tsx) instead.
 *
 * CSS does all of it (.clock-* in globals.css), so it turns in the exported
 * HTML before any script has loaded, and off the main thread while the phone
 * is busy. Each hand is its own box for that reason: a transform on something
 * INSIDE an svg is animated by the main thread.
 *
 * It says "Laddar…" to a screen reader, and the test scripts wait for that.
 *
 * After ten seconds it offers "Försök igen". That is CSS too, and the button
 * carries a plain onclick, because the case it is for includes the one where
 * the app's own script never arrived.
 */

/** The clock that was up last: when its hands started, and when it went. */
let last: { start: number; gone: number } | null = null;

/** Clocks on the screen now. */
let up = 0;

/**
 * LEAVING. The page is already there and already takes taps; the clock React
 * has just let go of is laid over it once more and fades, opacity only, so the
 * page is never a frame later for it. Not when another clock has taken over
 * (that one goes on turning), nor when the element is still in the document
 * (React has only hidden it), nor under reduced motion.
 */
function fade(el: HTMLElement, start: number) {
  if (up > 0 || el.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.removeAttribute("data-clock-loader");
  el.removeAttribute("data-wait");
  el.setAttribute("data-clock-leaving", "");
  el.setAttribute("aria-hidden", "true");
  el.inert = true;
  // Nobody is waiting any more: not for a screen reader, nor for a test.
  const dial = el.querySelector(".clock-dial")!;
  dial.removeAttribute("role");
  dial.removeAttribute("aria-busy");
  dial.querySelector(".sr-only")?.remove();
  document.body.append(el);
  for (const a of el.getAnimations({ subtree: true })) a.startTime = start;
  const out = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: "ease-out", fill: "forwards" });
  // Counted from the page's first frame. WebKit counts from now, and drawing the
  // page would use up half of it before anybody had seen any.
  out.pause();
  requestAnimationFrame(() => out.play());
  out.onfinish = out.oncancel = () => el.remove();
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function ClockLoader({ wait = false }: {
  /** On a move inside the app: shown after 150 ms, so a quick load never flashes it. */
  wait?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Decided once. A prop that changed under a running clock would hide it again.
  const [waits] = useState(wait);

  /*
   * ONE CLOCK PER OPENING. The session, the account and the page each have
   * their own reason to wait, one after the other, and each draws this. A clock
   * that takes over from another takes its start time as well: the hands go on
   * from where they were, and the ten seconds are counted from the first.
   */
  useIsoLayoutEffect(() => {
    const moving = () => box.current?.getAnimations?.({ subtree: true }) ?? [];
    if (last && performance.now() - last.gone < 250) {
      for (const a of moving()) a.startTime = last.start;
    }
    up++;
    const el = box.current;
    return () => {
      up--;
      const a = el?.getAnimations?.({ subtree: true }).find((x) => x.startTime !== null);
      last = { start: Number(a?.startTime ?? performance.now()), gone: performance.now() };
      // Not yet shown (a move still inside its 150 ms) has nothing to fade.
      if (el && getComputedStyle(el).visibility === "visible") queueMicrotask(() => fade(el, last!.start));
    };
  }, []);

  return (
    <div ref={box} data-clock-loader data-wait={waits ? "" : undefined} className="clock-cover no-print">
      <div role="status" aria-busy="true" className="clock-dial">
        <span className="sr-only">Laddar…</span>
        {/* In the icon's own pixels, its centre at 0,0. */}
        <svg viewBox="-318 -318 636 636" aria-hidden>
          <circle r="318" fill={C.accent} />
          <g fill={C.dialDot}>
            <circle cy="-270" r="14" /><circle cx="270" r="14" /><circle cy="270" r="14" /><circle cx="-270" r="14" />
          </g>
        </svg>
        <Hand name="hour" length={122} width={68} />
        <Hand name="minute" length={200} width={50} />
      </div>
      <div className="clock-late">
        <p>Det tar längre tid än vanligt.</p>
        <span dangerouslySetInnerHTML={{ __html: `<button type="button" onclick="location.reload()">Försök igen</button>` }} />
      </div>
    </div>
  );
}

/**
 * Drawn straight up; the turn is the animation's. The minute hand is the
 * slimmer and carries the pin they turn on, so that the two are still two when
 * they lie on top of each other.
 */
function Hand({ name, length, width }: { name: "hour" | "minute"; length: number; width: number }) {
  return (
    <svg viewBox="-318 -318 636 636" aria-hidden data-hand={name} className={`clock-hand clock-${name}`}>
      <path d={`M0 0V-${length}`} stroke={C.dialHand} strokeWidth={width} strokeLinecap="round" />
      {name === "minute" && <circle r="14" fill={C.accent} />}
    </svg>
  );
}
