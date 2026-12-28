"use client";

import { useEffect, useRef } from "react";

/**
 * What scrolls up under the clock fades out before it gets there (.status-fade
 * in globals.css). One for the whole app, in the layout, so no screen can be
 * without it. No height where there is no safe area: the website draws nothing.
 *
 * Longer once the page has moved: at rest it would veil the top of the title
 * row, which starts just below the clock.
 */
export function StatusFade() {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const check = () => el.current?.toggleAttribute("data-scrolled", window.scrollY > 2);
    check();
    window.addEventListener("scroll", check, { passive: true });
    return () => window.removeEventListener("scroll", check);
  }, []);
  return <div ref={el} aria-hidden data-status-fade className="status-fade no-print" />;
}
