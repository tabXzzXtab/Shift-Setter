"use client";

import { useEffect } from "react";
import { isNative } from "@/lib/native";
import { useAuth } from "@/lib/supabase/auth";
import { syncReminders } from "@/lib/reminders";

/**
 * What the iOS and Android shells do that a browser tab does not. Renders
 * nothing, and does nothing at all on the website.
 *
 * - Status bar: dark text on the app's stone ground.
 * - Splash: hidden as soon as the first screen has mounted, instead of waiting
 *   out its timeout (capacitor.config.ts keeps the timeout as the fallback).
 * - Links to another site open in the system browser sheet, not inside the
 *   app's WebView -- where there is no address bar and no way back.
 * - Reminders on the signed-in person's own ärenden are reconciled with the
 *   database, so one saved on the website still buzzes on the phone.
 */

const GROUND = "#f7f6f3";

export function NativeShell() {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;

  useEffect(() => {
    if (!isNative()) return;
    void (async () => {
      try {
        const { StatusBar, Style } = await import("@capacitor/status-bar");
        // Style.Light is "for light backgrounds": dark text.
        await StatusBar.setStyle({ style: Style.Light });
        await StatusBar.setBackgroundColor({ color: GROUND }).catch(() => {}); // Android only
      } catch { /* no status bar plugin: the OS default stands */ }
      try {
        const { SplashScreen } = await import("@capacitor/splash-screen");
        await SplashScreen.hide();
      } catch { /* it hides itself on its timeout */ }
    })();

    function onClick(ev: MouseEvent) {
      if (ev.defaultPrevented || ev.button !== 0) return;
      const a = (ev.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      let url: URL;
      try {
        url = new URL(a.href, window.location.href);
      } catch {
        return;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") return; // tel:, mailto: go to the OS
      if (url.origin === window.location.origin) return; // the app's own pages
      ev.preventDefault();
      void import("@capacitor/browser").then(({ Browser }) => Browser.open({ url: url.href }));
    }
    // Capture phase, so a link inside a component that stops propagation is
    // still caught before the WebView follows it.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    if (userId) void syncReminders(userId);
  }, [userId]);

  return null;
}
