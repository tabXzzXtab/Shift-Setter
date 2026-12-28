"use client";

/**
 * Two small things that have to outlive a navigation: a confirmation shown on
 * the page the person lands on, and whether there is a page to go back to.
 *
 * Module state, not storage. A reload forgets both, and that is right: the
 * toast has been seen, and after a reload the way back is not ours to promise.
 */
let message: string | null = null;
const listeners = new Set<() => void>();

export const flashNow = () => message;
export function onFlash(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
/** Show a toast that stays through the next navigation. Null takes it away. */
export function flash(text: string | null) {
  message = text;
  listeners.forEach((fn) => fn());
}

/** The pages opened inside the app since it loaded, the current one last. */
const trail: string[] = [];

export function visited(path: string, byBackButton: boolean) {
  if (trail.at(-1) === path) return;
  if (byBackButton && trail.at(-2) === path) trail.pop();
  else trail.push(path);
}

/** False on a direct link: router.back() would leave the app, or do nothing. */
export const cameFromInside = () => trail.length > 1;
