"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { isNative } from "./native";

/**
 * Whether the phone's clock is dark or light on this screen.
 *
 * The app draws edge to edge -- there is no bar behind the clock -- so the
 * clock stands on the page itself. The default is dark, for the stone ground,
 * and most screens never call this. One that is dark at the top (the operator's
 * banner) says so for as long as it is mounted; the orange greeting keeps the
 * dark clock, which reads better on it. The
 * COLOUR at the edges is CSS, --page-ground in globals.css, because it has to
 * be right before any script has run.
 */
let lightScreens = 0;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Re-applies the current state. NativeShell calls it once at start. */
export function applyClock() {
  if (!isNative()) return;
  void import("@capacitor/status-bar")
    .then(({ StatusBar, Style }) => {
      // Read when the plugin answers, not when it was asked: the first load of
      // the module can finish after the screen that asked has gone.
      // Style.Dark is "for dark backgrounds": light text. Style.Light the reverse.
      return StatusBar.setStyle({ style: lightScreens > 0 ? Style.Dark : Style.Light });
    })
    .catch(() => { /* no status bar plugin: the OS default stands */ });
}

export function useLightClock(on = true) {
  useIsoLayoutEffect(() => {
    if (!on) return;
    lightScreens++;
    applyClock();
    return () => {
      lightScreens--;
      applyClock();
    };
  }, [on]);
}

/**
 * The height the page must keep clear at the top, in px. env() cannot be read
 * from script; html's scroll-padding-top is set to it and computes to px.
 */
export function pageTop(): number {
  return parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
}

/**
 * Whether a sticky bar has reached the top and stopped there. For a bar that
 * starts further down its page: .app-topbar extends behind the clock only
 * while it is stuck.
 */
export function useStuck(): [(el: HTMLElement | null) => void, boolean] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!el) return;
    const check = () => setStuck(window.scrollY > 0 && el.getBoundingClientRect().top <= pageTop() + 1);
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, [el]);
  return [useCallback((n) => setEl(n), []), stuck];
}
