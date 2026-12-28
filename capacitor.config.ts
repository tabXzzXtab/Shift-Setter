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
  // The page's own ground (C.ground, --page-ground in globals.css), EXACTLY.
  // Wherever the WebView shows past the page, it must not be another colour.
  backgroundColor: "#f7f6f3",
  // EDGE TO EDGE. No contentInset: "always" inset the page and left a strip of
  // the WebView above and below it. Every screen pads itself instead, by --sat
  // and --sab (globals.css). The scroll view must stay enabled -- the document
  // is what scrolls -- and its bounce, which Capacitor turns off, is turned back
  // on in ios/App/App/SceneDelegate.swift. A long press on a link opens no
  // Safari preview.
  ios: { scrollEnabled: true, allowsLinkPreview: false },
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
    // The clock floats on the page, with no bar behind it. Dark text at launch;
    // after that each screen decides (src/lib/screen-edge.ts).
    StatusBar: { style: "LIGHT", overlaysWebView: true },
    LocalNotifications: { iconColor: "#e87a46" },
  },
};

export default config;
