import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The native shell. It SHIPS THE BUILD; it does not load the live site.
 *
 * There is no `server.url`. The WebView serves the static export that
 * `npm run build` writes to `out/`, copied into each native project by
 * `npx cap sync`. That is what App Store guideline 4.2 asks for: a shell whose
 * only content is a remote website is the shape Apple rejects. The cost is the
 * one server.url existed to avoid -- a web deploy no longer updates installed
 * copies; a release is a store build again.
 *
 * Supabase is unaffected: the bundle talks to PostgREST and the Edge Functions
 * over HTTPS exactly as the website does, and both answer any origin. Links
 * that leave the app (a password-reset address, a login link handed to a new
 * worker) are built from PUBLIC_ORIGIN in src/lib/native.ts, never from
 * window.location, because on a phone the origin is capacitor://localhost.
 *
 * The WebView serves index.html for every path without a file extension, so a
 * cold start or a reload on /konton/ gets the root document;
 * NativeRouteRestore (src/components/native-route-restore.tsx) routes it back.
 *
 * NO CLEARTEXT. The auth token lives in the WebView and HTTPS is the only
 * thing protecting it in transit.
 */
const config: CapacitorConfig = {
  appId: "se.bellaserviceab.urkoll",
  appName: "UrKoll",
  webDir: "out",
  // Behind the page before its first paint: the splash's ground, so the
  // hand-over from splash to app shows no flash of another colour.
  backgroundColor: "#fffcfa",
  // iOS: keep the page out from under the status bar and the home indicator.
  // Most screens do not pad for env(safe-area-inset-*), and "always" makes the
  // WebView do it for them.
  ios: { contentInset: "always" },
  android: { allowMixedContent: false },
  plugins: {
    // NativeShell hides it as soon as the first screen mounts; the duration is
    // the fallback if the page never gets that far.
    SplashScreen: {
      launchShowDuration: 3000,
      launchAutoHide: true,
      backgroundColor: "#fffcfa",
      showSpinner: false,
      androidScaleType: "CENTER_CROP",
    },
    // Dark text on the app's stone ground; NativeShell sets the same at
    // runtime, this covers the launch.
    StatusBar: { style: "LIGHT", backgroundColor: "#f7f6f3", overlaysWebView: false },
    LocalNotifications: { iconColor: "#e87a46" },
  },
};

export default config;
