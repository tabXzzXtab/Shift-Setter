import { Capacitor } from "@capacitor/core";

/**
 * The public address of the web app.
 *
 * Inside the native shell window.location.origin is capacitor://localhost
 * (iOS) or https://localhost (Android): an address that exists only inside
 * that one phone. Anything that leaves the device -- a password-reset link,
 * a login link texted to a new worker -- must name the website instead.
 */
export const PUBLIC_ORIGIN = "https://urkoll.se";

/** True inside the iOS or Android shell, false in every browser. */
export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * True in the iPhone app only. No statistics are recorded there (owner,
 * 2026-12-30): Apple wants consent for usage data even when it names nobody,
 * and the app does not ask. PrivacyInfo.xcprivacy and the App Privacy answers
 * say so, and have to change first if this does.
 */
export function isIosApp(): boolean {
  return Capacitor.getPlatform() === "ios";
}

/**
 * Where a new person gets the app, for the text an admin sends with a login.
 *
 * EMPTY UNTIL THE APP IS RELEASED (owner, 2026-12-28): it is only on
 * TestFlight, and nobody can be told to download it. While it is empty the web
 * link is the only instruction, and the CSV's App column is blank. When the
 * owner says the app is live, set it to
 * "Ladda ner UrKoll från App Store (iPhone)" and every text follows.
 */
export const APP_LINE: string = "";

/** How to get in, the first line or lines of every login text. */
export function accessLines(webUrl: string): string {
  return APP_LINE
    ? `App: ${APP_LINE}\nWebb (Android och dator): ${webUrl}`
    : `Länk: ${webUrl}`;
}

/**
 * The origin to put in a link somebody else will open. The browser's own
 * origin on the web (so a preview or localhost build links to itself), the
 * public site on a phone.
 */
export function shareableOrigin(): string {
  if (typeof window === "undefined") return PUBLIC_ORIGIN;
  return isNative() ? PUBLIC_ORIGIN : window.location.origin;
}
