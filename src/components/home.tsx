"use client";

import { RaderaMittKonto } from "@/components/radera-konto";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAccount, type Role } from "@/lib/account";
import { useKept } from "@/lib/use-kept";
import { begin } from "@/lib/cache";
import { SETUP_ROUTE, companySetupNeeded } from "@/lib/company-setup";
import { automatedWithoutOptIn, sessionStep, tourComplete } from "@/lib/tour/storage";
import { useTourSandbox } from "./tour/tour-provider";
import { registerToken } from "@/lib/push";
import { HomeAdmin, readHomeProjects } from "./home-admin";
import { HomeArbetsledare } from "./home-arbetsledare";
import { HomeArbetare } from "./home-arbetare";
import { ClockLoader } from "./clock-loader";
import { EmptyState, SignOut, SoftScreen } from "./soft";

/**
 * One landing page per role, showing only what that role actually does.
 *
 * This is convenience, not protection. A worker who forces their way to
 * /projekt/ny sees an empty form that the database refuses to accept.
 *
 * The role is read from the database on every load rather than from the token
 * (spec Section 6), which is why this renders the clock first: a role change
 * takes effect on the next load instead of persisting stale until the token
 * expires.
 */
const NEXT_PAGES: Record<Role, string[]> = {
  admin: ["/kalender/", "/dag/", "/projekt/", "/historik/", "/snabb/", "/pass/ny/", "/timmar/", "/konton/", "/notiser/"],
  arbetsledare: ["/bekrafta/", "/mina-pass/", "/kalender/", "/dag/", "/historik/", "/projekt/", "/timmar/", "/notiser/"],
  arbetare: ["/mina-pass/", "/oppna-pass/", "/min-kalender/", "/dag/", "/timmar/", "/notiser/"],
};

export function Home() {
  const { account, loading } = useAccount();

  /**
   * FILE THE HANDSET AGAINST WHOEVER IS SIGNED IN, for all three roles.
   *
   * Here rather than in the login form, because logging in is not the only way
   * to arrive signed in: a restored session goes straight to this screen and
   * never touches /login, and a handset registered only on the password form
   * would stop being addressable the day somebody simply reopened the app.
   * This runs whenever an account becomes known, which is the condition that
   * actually matters.
   *
   * KEYED ON THE ACCOUNT ID so it re-runs when a different person signs in on
   * the same handset. That is the whole point of the table's design -- the row
   * moves to the last signer -- and it only moves if somebody asks it to.
   *
   * It prompts nobody. registerToken() files a token only where permission
   * already stands, so the two roles that are never asked simply do nothing,
   * and so does every browser.
   */
  const accountId = account?.id ?? null;
  useEffect(() => {
    if (!accountId) return;
    void registerToken();
  }, [accountId]);

  /**
   * THE COMPANY BEFORE THE APP, for its admin. While the company has no
   * address, kontaktperson or telefon, the admin is sent to Ställ in ditt
   * företag first (src/lib/company-setup.ts, which asks the database and
   * fails open). The clock until the answer is in, so the start page is never
   * glimpsed on the way past.
   */
  const router = useRouter();
  // The pages this home leads to, fetched while nothing else is going on, so
  // that opening one is only its data. The menus are not links until opened,
  // which is why Next's own prefetch does not reach them.
  const role = account?.role;
  useEffect(() => {
    if (!role) return;
    // One at a time and late: started with the first load, it slowed it down.
    let i = 0;
    let t = setTimeout(function next() {
      const page = NEXT_PAGES[role][i++];
      if (!page) return;
      router.prefetch(page);
      t = setTimeout(next, 250);
    }, 2500);
    return () => clearTimeout(t);
  }, [role, router]);

  const [homeFor, setHomeFor] = useKept<string | null>("hem-for", null);
  // THE GUIDE FIRST (owner, 2026-10-06): the admin's guide runs on the
  // sandbox's company (lib/tour/sandbox.ts), so Ställ in ditt företag waits
  // until it is over -- not started yet on this device, or running now. When
  // it ends the tour provider goes home and `guiding` turning false re-asks.
  // A browser the tour never runs in (automated, not opted in) is sent on at
  // once, as before.
  const guiding = useTourSandbox();
  useEffect(() => {
    if (!account || account.role !== "admin") return;
    let live = true;
    // The list behind the question, asked for at the same time.
    begin("hem-admin", readHomeProjects);
    void (async () => {
      const needed = await companySetupNeeded(account.id, account.role);
      if (!live) return;
      const guideFirst = !automatedWithoutOptIn()
        && (guiding || !tourComplete(account.id) || sessionStep(account.id) !== null);
      if (needed && !guideFirst) router.replace(SETUP_ROUTE);
      else setHomeFor(account.id);
    })();
    return () => { live = false; };
  }, [account, router, guiding, setHomeFor]);

  // One element for both waits, so the clock goes on turning from one to the other.
  if (loading || (account?.role === "admin" && homeFor !== account.id)) return <ClockLoader wait={!loading} />;

  // No account row, or a paused one: app.current_role() is NULL and every
  // guard in the database denies. There is nothing to draw but the way out.
  if (!account) {
    return (
      <SoftScreen title="Shift Setter">
        <div className="px-4 pt-[2px]">
          <EmptyState headline="Kontot är inte aktivt">
            Kontakta administratören.
          </EmptyState>
          <SignOut />
        </div>
        {/* A paused account is still an account, and can still be deleted. */}
        <RaderaMittKonto />
      </SoftScreen>
    );
  }

  if (account.role === "admin") return <HomeAdmin />;
  if (account.role === "arbetsledare") return <HomeArbetsledare />;
  return <HomeArbetare />;
}

