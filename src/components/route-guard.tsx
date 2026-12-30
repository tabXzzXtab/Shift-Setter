"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAccount, type Role } from "@/lib/account";
import { isNative } from "@/lib/native";
import { ClockLoader } from "./clock-loader";

/**
 * Sends anybody on a screen that is not theirs back to their own startsida.
 *
 * A COURTESY, NOT A BOUNDARY. RLS decides what anybody can read or write; an
 * arbetare who renders /arbetsdagbok in devtools still gets nothing out of the
 * database. What this stops is a worker following a pasted link or typing an
 * address and landing on a screen whose every control fails -- which reads as
 * a broken app, not as "this is the admin's".
 *
 * ONE TABLE FOR THE WHOLE APP. The screens used to guard themselves one at a
 * time, each in its own way (a redirect on Redigera, a notice on Snabb Pass and
 * Kalender, nothing at all on Arbetsdagbok, Alla Konton or Granska), so a new
 * admin screen was open to everybody until somebody remembered.
 *
 * The role is the DATABASE's (useAccount), never the operator's "agera som"
 * preference: an operator acting as an arbetare is still an admin and must be
 * able to reach /super to leave.
 *
 * Prefix match: "/pass" covers "/pass/ny". A route not listed here is open to
 * every signed-in role -- the startsida, Mina pass, Öppna pass, the day screen,
 * an ärende someone was named on, the own profile.
 */
const ADMIN: Role[] = ["admin"];
const STAFF: Role[] = ["admin", "arbetsledare"];

const RULES: [prefix: string, roles: Role[]][] = [
  // The admin's alone (spec Section 2).
  ["/arbetsdagbok", ADMIN],
  ["/granska", ADMIN],
  ["/snabb", ADMIN],
  ["/installningar", ADMIN],   // Alla Konton
  ["/arbetare/ny", ADMIN],
  ["/projekt/redigera", ADMIN],
  ["/stall-in", ADMIN],
  ["/super", ADMIN],           // and RLS narrows it to super admins
  // Admin and arbetsledare -- the company's schedule, not one worker's.
  ["/kalender", STAFF],
  ["/pass", STAFF],
  ["/projekt", STAFF],
  ["/bekrafta", STAFF],
  ["/historik", STAFF],
  ["/foretag", STAFF],         // a leader may look, and is told who changes it
  ["/dag/ny", STAFF],
  ["/dag/projekt", STAFF],
];

/**
 * Operator screens that do not exist in the native app (owner, 2026-12-01).
 * /onboarding sells and hands out tenancies -- free periods, "ska betala",
 * an invoice address -- and /super lists them with their expiry dates. That is
 * Korperation's back office, not the product a company's staff install, and
 * App Review reads talk of payment outside in-app purchase as a problem. On
 * the website both stay exactly as they are; in the shell they go home.
 *
 * /support is the App Store's support link and nothing in the app shows it
 * (owner, 2026-12-30).
 */
const NATIVE_HIDDEN = ["/onboarding", "/super", "/support"];

export function hiddenInNative(path: string): boolean {
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return NATIVE_HIDDEN.some((prefix) => p === prefix || p.startsWith(prefix + "/"));
}

const noSubscribe = () => () => {};

/** Who may open `path`, or null when every signed-in role may. */
export function allowedRoles(path: string): Role[] | null {
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  // Longest prefix first, so "/projekt/redigera" wins over "/projekt".
  const hit = RULES
    .filter(([prefix]) => p === prefix || p.startsWith(prefix + "/"))
    .sort((a, b) => b[0].length - a[0].length)[0];
  return hit ? hit[1] : null;
}

export function RouteGuard({ children }: { children: React.ReactNode }) {
  const path = usePathname() ?? "/";
  const router = useRouter();
  const { account, loading } = useAccount();
  const roles = allowedRoles(path);
  const refused = roles !== null && !loading && !(account && roles.includes(account.role));
  // Read after hydration (server snapshot false): the export is rendered with
  // no native bridge, and the first client render must match it.
  const native = useSyncExternalStore(noSubscribe, isNative, () => false);
  const hidden = native && hiddenInNative(path);

  useEffect(() => {
    if (refused || hidden) router.replace("/");
  }, [refused, hidden, router]);

  if (hidden) return <ClockLoader />;

  // Only the clock on a guarded screen until the role is known, so an arbetare
  // never sees an admin form flash up before being sent home.
  if (roles !== null && (loading || refused)) return <ClockLoader wait={!loading} />;
  return <>{children}</>;
}

