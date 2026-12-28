import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { AuthProvider } from "@/lib/supabase/auth";
import { AccountProvider } from "@/lib/account";
import { AgerarBanner } from "@/components/agerar-banner";
import { Utgangen } from "@/components/utgangen";
import { TourProvider } from "@/components/tour/tour-provider";
import { AnalyticsTracker } from "@/components/analytics-tracker";
import { RouteGuard } from "@/components/route-guard";
import { NativeShell } from "@/components/native-shell";
import { StatusFade } from "@/components/status-fade";
import { FlashToast } from "@/components/flash-toast";
import "./globals.css";

/**
 * Inter, self-hosted, as a VARIABLE rather than a body font.
 *
 * The arbetare startsida's design handoff calls for it. Setting it on <body>
 * would re-font every other screen in the app as a side effect of one redesign,
 * so it is exposed as --font-inter and applied by the screen that asked for it.
 * next/font fetches at build time and serves the file from our own origin, so
 * there is no request to Google from a phone on a building site.
 */
const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

/**
 * Icon and manifest URLs are absolute from the root of our own domain.
 *
 * They used to carry a "/Shift-Setter" prefix by hand, because Next does not
 * prefix basePath onto metadata.icons or metadata.manifest -- it does that for
 * file-based conventions only. With the app on app.bellaserviceab.se there is
 * no prefix to carry, and the hand-written one would now be the thing that
 * 404s every icon.
 */
const BASE = "";

export const metadata: Metadata = {
  title: "UrKoll",
  description: "Skiftplanering och Arbetsdagbok",
  applicationName: "UrKoll",
  manifest: `${BASE}/manifest.json`,
  icons: {
    icon: [
      { url: `${BASE}/favicon.ico`, sizes: "32x32 16x16", type: "image/x-icon" },
      { url: `${BASE}/favicon-32.png`, sizes: "32x32", type: "image/png" },
      { url: `${BASE}/favicon-16.png`, sizes: "16x16", type: "image/png" },
      { url: `${BASE}/icon-192.png`, sizes: "192x192", type: "image/png" },
    ],
    // iOS ignores transparency, so this one is flattened onto the app's ground
    // rather than left to be painted black behind.
    apple: [{ url: `${BASE}/apple-touch-icon.png`, sizes: "180x180", type: "image/png" }],
  },
};

// Mobile first: the phone is the design target, so the viewport is declared
// rather than inherited.
//
// PINCH-ZOOM IS OFF (owner, 2026-11-30), so the app feels like an app and not
// a web page -- App Store guideline 4.2. It reverses the earlier choice to
// leave zoom alone, and the cost is the one that choice named: nobody can
// enlarge a form by pinching. What keeps text readable instead: the scale is
// pinned at 1 rather than shrunk, every input is at least 16px (an input under
// 16px is what makes iOS zoom on focus), and the phone may not rescale text on
// rotation (globals.css).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  // The page runs to the edges of the phone; without this every
  // env(safe-area-inset-*) is 0. Padding is globals.css's --sat and --sab.
  viewportFit: "cover",
  // The colour the phone paints its chrome with when the app is installed.
  // Next wants this on viewport rather than metadata since 14.
  themeColor: "#24180f",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="sv" className={inter.variable}>
      {/* The first question to the database is the slowest: shake hands early. */}
      <head><link rel="preconnect" href={process.env.NEXT_PUBLIC_SUPABASE_URL} crossOrigin="anonymous" /></head>
      <body className="text-[#24180f] antialiased">
        <AuthProvider>
          <NativeShell />
          <StatusFade />
          <FlashToast />
          {/* The banner is here rather than on each screen because "every
              screen" is what it has to mean: an operator inside a client's
              tenancy must be able to leave from wherever they got to, and a
              Lämna button that only exists on the page they entered from is
              one they cannot reach. It renders nothing when nobody is acting. */}
          {/* Utgangen wraps rather than sits beside, because a tenancy past
              its date has to be REPLACED rather than annotated -- the screens
              underneath are not wrong, they are empty, and an empty app with a
              banner over it still reads as a fault. The banner stays outside
              it: an operator acting in an expired client is not locked out,
              and must be able to leave from here like anywhere else. */}
          {/* The first-launch tour sits inside Utgangen: an expired tenancy
              has no screens to be shown round, and the tour must not draw over
              the one that says so. */}
          <AccountProvider>
            <AgerarBanner />
            {/* The operator's analytics. Draws nothing; see the component. */}
            <AnalyticsTracker />
            <Utgangen><TourProvider><RouteGuard>{children}</RouteGuard></TourProvider></Utgangen>
          </AccountProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

