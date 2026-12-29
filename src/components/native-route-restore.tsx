"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ClockLoader } from "./clock-loader";

/**
 * Puts the native shell back on the page it asked for.
 *
 * Capacitor's WebView serves index.html -- the ROOT page -- for every path
 * without a file extension. A cold start, a reload or a hard navigation to
 * /konton/ therefore loads the "/" document at the /konton/ address. The
 * static export does hold /konton/index.html, but the WebView never asks for
 * it. Client-side navigation is unaffected: it fetches the route's .txt
 * payload, which has an extension and is served as itself.
 *
 * So the root page, rendered anywhere but "/", hands the address to the
 * client router and draws the clock meanwhile. On the website GitHub Pages
 * serves each route's own document, the root page only ever renders at "/",
 * and this is inert.
 *
 * A route that does not exist would loop: the router's fetch 404s, Next falls
 * back to a hard navigation, the WebView serves the root again. The second
 * attempt at the same path within a few seconds goes home instead.
 */

const KEY = "native-route-restore";

function subscribe() {
  return () => {};
}

function offRoot() {
  return window.location.pathname !== "/";
}

export function NativeRouteRestore({ children }: { children: ReactNode }) {
  const router = useRouter();
  // Server snapshot false: the export renders the root page, and hydration
  // must match it before the real address is read.
  const misplaced = useSyncExternalStore(subscribe, offRoot, () => false);

  useEffect(() => {
    if (!misplaced) return;
    const target = window.location.pathname + window.location.search + window.location.hash;
    let previous: { target: string; at: number } | null = null;
    try {
      previous = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    } catch {
      previous = null;
    }
    const looping = previous?.target === target && Date.now() - previous.at < 5000;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ target, at: Date.now() }));
    } catch {
      // Storage unavailable: the loop guard is lost, the restore still works.
    }
    router.replace(looping ? "/" : target);
  }, [misplaced, router]);

  return misplaced ? <ClockLoader /> : <>{children}</>;
}
