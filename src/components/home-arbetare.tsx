"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { SoftNastaPass } from "./nasta-pass-card";
import { BoneOffer, OfferStack, type Offer } from "./offer-stack";
import { GroupedList, NewDot, SignOut, SoftSheet } from "./soft";
import { Skeleton } from "./skeleton";
import { useKept } from "@/lib/use-kept";
import { tapLight } from "@/lib/haptics";
import { getSupabase } from "@/lib/supabase/client";
import { addDays, hhmm, passEndAt, stampToTime, stockholmToday } from "@/lib/dates";
import { GEOFENCE_ENABLED, stampGate } from "@/lib/geo";
import { fel } from "@/lib/fel";
import { tourSignal } from "@/lib/tour/signal";
import { NotisBell } from "./notis-bell";
import { useAccount } from "@/lib/account";
import { hasUnseenOpenPasses } from "@/lib/oppna-pass-seen";

type Shift = {
  id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  project_name: string;
  /** Geofenced against this. my_shift already carries it. */
  site_address: string | null;
  clock_in: string | null;
  clock_out: string | null;
  cancelled_at: string | null;
  /** When the break now running began, or null. From the stamp events. */
  lunch_since: string | null;
};


/* ---------------------------------------------------------------------------
 * The design handoff, as values.
 *
 * Named rather than inlined at each use so a colour that appears in six places
 * is one string, and so a reader can check this block against the handoff
 * instead of hunting through markup. These are exact: the handoff is marked
 * high fidelity and the hexes come from it, not from an eyedropper.
 * ------------------------------------------------------------------------- */
const INK = "#24180f";          // primary text, primary fill, icon strokes
const INK_HOVER = "#3a2a20";    // primary fill hover, "Neka" label
const ACCENT = "#e87a46";       // brand fill: Stämpla In, live dot (text on it is INK -- white is 2.9:1)
const TEXT_2 = "#5e5a53";       // secondary copy, section labels, kickers
const CHEVRON = "#89867f";      // chevrons, inactive dot
const GROUND = "#f7f6f3";       // app background
const SURFACE = "#ffffff";      // cards
const PANEL = "#f1f0ed";        // empty states, map ground, "Neka"
const HAIRLINE = "#e4e3df";     // row divider
const BORDER = "#d3d1cd";       // the 1px edge of a white second-rank button

const SHADOW_FLAT = "0 1px 3px rgba(36,24,15,.08)";
const SHADOW_GROUP = "0 4px 18px rgba(36,24,15,.07), 0 1px 2px rgba(36,24,15,.05)";
const SHADOW_HERO = "0 8px 28px rgba(36,24,15,.09), 0 1px 2px rgba(36,24,15,.05)";

/** #f1f0ed, radius 14, 22px, centred, 15/500. Used by both empty states. */
function EmptyPanel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="rounded-[14px] p-[22px] text-center text-[15px] font-medium"
      style={{ background: PANEL, color: TEXT_2 }}
    >
      {children}
    </div>
  );
}

const Chevron = () => (
  <svg width="9" height="15" viewBox="0 0 9 15" fill="none" aria-hidden>
    <path
      d="M1.5 1.5 7 7.5l-5.5 6"
      stroke={CHEVRON}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * The arbetare's startsida.
 *
 * Nästa pass is the first thing on it and the largest (owner, 2026-12-28).
 * Clocking comes straight under, on the days there is a shift to stamp: it is
 * the only thing anyone does standing in the rain with one glove off, so it is
 * never further away than the card it belongs to.
 *
 * THE STAMP IS THE SERVER'S. clock_in() and clock_out() write now() in the
 * database and this screen sends no time at all -- a phone running ten minutes
 * fast would otherwise write ten minutes of error into evidence of hours
 * worked, and nobody would notice.
 *
 * The visual layer is the "Arbetare startsida" handoff, reproduced at the
 * values it specifies. Everything below the styling -- the query, the geofence
 * gate, the two RPCs, the offer responses -- is unchanged from before it.
 *
 * IT DRAWS ITS OWN TOP BAR rather than using AppBar, because the handoff's icon
 * buttons are a different shape and AppBar is shared with the admin screens,
 * which this redesign does not cover. Behind those buttons are soft.tsx's
 * bottom sheets, the same two the arbetsledare's startsida opens, and the
 * "Logga ut" inside one of them is the app's single SignOut.
 */
export function HomeArbetare() {
  const [shift, setShift] = useKept<Shift | null | undefined>("hem-pass", undefined);
  const [offers, setOffers] = useKept<Offer[] | null>("hem-erbjudanden", null);
  /** Stamped when the offers arrive; see `front` below. */
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  /** Waiting on the phone's position and the site's coordinates. */
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState<"menu" | "profile" | null>(null);
  /** Shown only where the OS has actually refused. See the effect below. */
  const [pushDenied, setPushDenied] = useState(false);
  /**
   * Öppna Pass holds a pass this worker has not seen there (lib/oppna-pass-seen):
   * an orange dot on Meny and on the Öppna Pass row inside it. Asked again
   * after every answer on this screen, because taking a shift changes what
   * Öppna Pass lists.
   */
  const { account } = useAccount();
  const accountId = account?.id;
  const [unseenOpen, setUnseenOpen] = useState(false);
  useEffect(() => {
    if (!accountId) return;
    let live = true;
    void hasUnseenOpenPasses(accountId).then((v) => { if (live) setUnseenOpen(v); });
    return () => { live = false; };
  }, [accountId, reload]);

  /**
   * ASK FOR NOTIFICATIONS, ONCE, ON THE SCREEN THAT NEEDS THEM.
   *
   * The worker is the role a push is FOR -- a shift offered, a shift taken
   * away, a day that needs clocking out. So the ask happens here rather than
   * at login: a system dialog on the login screen asks somebody to agree to
   * something before they have seen what it is for.
   *
   * ONCE EVER, and the OS is the one keeping count. iOS shows its dialog a
   * single time per install and returns the standing answer silently
   * afterwards; asking again is not rude, it is simply a no-op. So there is no
   * flag to remember and nothing to get out of step with the real setting --
   * `prompt` means it has never been answered, and that is the only state that
   * asks.
   *
   * A DENIAL CANNOT BE UNDONE FROM HERE. Once refused, only Settings can
   * change it, so the panel below explains where to go instead of offering a
   * button that would do nothing. It is drawn from the live permission state
   * rather than from a stored flag, so it disappears by itself the moment
   * somebody turns notifications back on.
   *
   * All of this no-ops in a browser: checkPermission() answers "unavailable"
   * off a native platform, which is neither "prompt" nor "denied".
   */
  useEffect(() => {
    let live = true;
    void (async () => {
      const { checkPermission, requestPermission, registerToken } = await import("@/lib/push");
      let state = await checkPermission();
      if (!live) return;

      if (state === "prompt") {
        state = await requestPermission();
        if (!live) return;
        // Newly granted: file the handset now rather than waiting for the next
        // time this screen mounts.
        if (state === "granted") void registerToken();
      }
      setPushDenied(state === "denied");
    })();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;

    void (async () => {
      const sb = getSupabase();
      const today = stockholmToday();

      // Yesterday too: the clocking window is soft, because a night shift ends
      // at 06:00 and bad signal on site is normal.
      const [{ data: shifts }, { data: offered }] = await Promise.all([
        sb.from("my_shift")
          .select("id, work_date, start_time, end_time, project_name, site_address, clock_in, clock_out, cancelled_at, lunch_since")
          .gte("work_date", addDays(today, -1))
          .lte("work_date", today)
          .order("work_date"),
        // Earliest day, then earliest start. The tiebreak is load-bearing now
        // that the startsida shows ONE offer: two offers on the same date have
        // to be ordered by something, and "nästa" means the one that starts
        // first. Same rule as the next-shift card, for the same reason.
        sb.from("my_offer").select("*").order("work_date").order("start_time"),
      ]);

      if (!live) return;

      // The one to act on: a shift already running beats one not started, and
      // a day finished with is not offered a button at all.
      const rows = (shifts ?? []) as Shift[];
      const running = rows.find((s) => s.clock_in && !s.clock_out);
      const fresh = rows.find((s) => !s.clock_in && s.work_date === today);
      setShift(running ?? fresh ?? null);

      setOffers((offered ?? []) as Offer[]);
      setNow(Date.now());
    })();

    return () => { live = false; };
  }, [reload, setOffers, setShift]);

  /**
   * THE GEOFENCE, AND WHAT IT IS NOT.
   *
   * A 4 km check between the phone's own position and the site's address,
   * asked before the stamp and never after. It changes nothing about the
   * stamp itself: clock_in() and clock_out() still write the SERVER's now(),
   * this screen still sends no time, and a stamp that gets through is the same
   * stamp it always was.
   *
   * It lives in the browser, so it is a courtesy and not a boundary -- anyone
   * who wants to defeat it can. It is here to catch the honest mistake, the
   * one where somebody remembers at the kitchen table that they never stamped
   * out. The check that actually holds is invariant 3: the leader sees the
   * stamp and has the last word on it.
   *
   * `checking` is separate from `busy` so the button can say which of the two
   * waits it is in -- looking for the phone, or talking to the database.
   */
  async function stamp(kind: "in" | "out" | "lunch_start" | "lunch_end") {
    if (!shift || busy || checking) return;
    tapLight();
    setError(null);

    // Only arriving and leaving are fenced. A break is often taken off site
    // -- the van, the café across the road -- so Lunch Paus and Fortsätt
    // Passet ask nothing of the phone (owner, 2026-10-06).
    if (kind === "in" || kind === "out") {
      // Set before the first await. Geolocation can take seconds, and a second
      // tap in that window would ask twice and stamp twice.
      setChecking(true);
      const gate = await stampGate(shift.site_address);
      setChecking(false);
      if (!gate.ok) { setError(gate.message); return; }
    }

    // ONE DOOR, public.stamp: the database keeps the order of the four
    // buttons, writes the server's time, and logs every press as evidence
    // (stamp_event). Stämpla Ut during a break closes the break first.
    setBusy(true);
    const { error } = await getSupabase()
      .rpc("stamp", { p_tilldelning: shift.id, p_kind: kind });
    if (error) setError(fel(error, "Stämplingen gick inte igenom. Försök igen, eller prata med din arbetsledare."));
    else if (kind === "in") tourSignal("stamped-in");
    setBusy(false);
    setReload((r) => r + 1);
  }

  async function respond(passId: string, take: boolean) {
    tapLight();
    setBusy(true);
    // The card goes under the thumb; the words come with the database's
    // answer, and a no puts the card back. The buttons stay shut until then.
    const before = offers;
    setOffers((o) => (o ?? []).filter((x) => x.pass_id !== passId));
    setError(null);
    setNote(null);
    const { error } = await getSupabase()
      .rpc(take ? "accept_offer" : "decline_offer", { p_pass: passId });

    if (error) {
      setOffers(before);
      // Losing a race is normal here, so it is worded as a fact, not a fault.
      setNote(/full|not offered/i.test(error.message)
        ? "Någon annan hann först. Passet är taget."
        // Anything else is the database's sentence, so it goes through fel():
        // a closed day once reached a worker as raw English.
        : fel(error, take ? "Passet kunde inte tas. Försök igen." : "Svaret kunde inte sparas. Försök igen."));
    } else if (take) {
      setNote("Passet är ditt.");
      tourSignal("offer-accepted");
    } else {
      setNote("Passet ligger kvar under Öppna Pass om du ändrar dig.");
    }
    setBusy(false);
    setReload((r) => r + 1);
  }

  const clockedIn = Boolean(shift?.clock_in && !shift.clock_out);
  /** On a break right now: the primary press becomes Fortsätt Passet. */
  const onLunch = clockedIn && Boolean(shift?.lunch_since);
  const lunchFrom = shift?.lunch_since ? stampToTime(shift.lunch_since) : "";
  /**
   * The next offer that has not already been and gone.
   *
   * my_offer applies no test to the date at all -- an offer nobody answered
   * stays on it after its day has passed. That was survivable while this
   * section was a queue with a count on it and the stale ones sat behind the
   * front card; it is not, now that the front card IS the section. The test is
   * the END of the span, the same one the next-shift card above uses, so a
   * shift running right now still counts as the next thing to answer.
   *
   * `now` is taken with the rows rather than read during render -- render has
   * to be pure, and this screen refetches on every answer and every mount, so
   * the two are never far apart. An offer going stale between two paints
   * changes nothing a thumb can reach.
   */
  const front =
    offers?.find((o) => passEndAt(o.work_date, o.start_time, o.end_time).getTime() > now)
    ?? null;
  const waiting = busy || checking;

  /** Filled variant. Ink when clocked in, accent when out -- handoff §2. */
  const primaryFill = clockedIn ? INK : ACCENT;
  const primaryShadow = clockedIn
    ? "0 6px 18px rgba(36,24,15,.26)"
    : "0 6px 18px rgba(232,122,70,.28)";

  return (
    <div
      data-screen="arbetare"
      className="mx-auto min-h-dvh w-full max-w-[390px] pb-[calc(40px+var(--sab))]"
      style={{
        background: GROUND,
        color: INK,
        fontFamily: "var(--font-inter), system-ui, sans-serif",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {/* ---- 1. top bar, sticky ------------------------------------------ */}
      <div
        className="app-topbar sticky top-0 z-[5] flex items-center justify-between gap-2 px-4 pb-[10px] pt-[calc(14px+var(--page-top))]"
      >
        <button
          type="button"
          aria-label={unseenOpen ? "Meny, nya öppna pass" : "Meny"}
          aria-expanded={open === "menu"}
          onClick={() => setOpen("menu")}
          className="press-scale relative flex h-11 w-11 items-center justify-center rounded-[11px] p-0 transition-transform duration-[120ms] hover:bg-[#f4f3f0] active:scale-[.985] active:bg-[#e4e3df]"
          style={{ background: SURFACE, boxShadow: SHADOW_FLAT }}
        >
          <svg width="20" height="14" viewBox="0 0 20 14" fill="none" aria-hidden>
            <path d="M1 1.5h18M1 7h18M1 12.5h18" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          {/* Where the bell keeps its count: the top right corner. */}
          {unseenOpen && <NewDot className="absolute -right-[3px] -top-[3px]" />}
        </button>

        <h1 className="min-w-0 flex-1 text-center text-[18px] font-bold" style={{ letterSpacing: "-.3px" }}>
          Hem
        </h1>

        <div className="flex items-center gap-2">
          <NotisBell />
          <button
            type="button"
            aria-label="Profil"
            aria-expanded={open === "profile"}
            onClick={() => setOpen("profile")}
            className="press-scale flex h-11 w-11 items-center justify-center rounded-[11px] p-0 transition-transform duration-[120ms] hover:bg-[#f4f3f0] active:scale-[.985] active:bg-[#e4e3df]"
            style={{ background: SURFACE, boxShadow: SHADOW_FLAT }}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
              <circle cx="10" cy="6.4" r="3.4" stroke={INK} strokeWidth="2" />
              <path d="M3.6 17c.9-3.3 3.4-5 6.4-5s5.5 1.7 6.4 5" stroke={INK} strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      {/* ---- 2. nästa pass ------------------------------------------------
          First and largest: where they are next is what a worker opens the
          app for (owner, 2026-12-28). The same card the arbetsledare gets,
          from the same component and the same rows, with a taller map. */}
      <div className="px-4 pt-[4px]">
        <SoftNastaPass large />
      </div>

      {/* Not in the handoff, which designs the happy path only. Kept in the
          same language: a panel, not a shout, because a stamp refused by the
          geofence is an ordinary answer and not a fault. */}
      {(error || note) && (
        <div className="px-4 pt-[14px]">
          <div
            className="rounded-[14px] p-[18px] text-[15px] font-medium"
            style={{ background: PANEL, color: error ? INK_HOVER : TEXT_2 }}
            role={error ? "alert" : "status"}
          >
            {error ?? note}
          </div>
        </div>
      )}

      {/* ---- 3. the clock ------------------------------------------------ */}
      {/* Only while there is a shift to stamp, straight under the shift it
          stamps. Nothing to stamp draws nothing. */}
      {shift && (
      <div className="px-4 pt-[14px]">
        <div
          className="relative rounded-[16px] px-5 pb-[18px] pt-5"
          style={{ background: SURFACE, boxShadow: SHADOW_HERO }}
        >
            <>
              {/*
                The dot is the ONLY status indicator -- the handoff removed the
                text on purpose. So it carries the label instead, or the one
                piece of state on this card would be invisible to a screen
                reader (handoff, Accessibility).
              */}
              {/* Admin cancelled this shift: show a notice inside the card */}
              {shift.cancelled_at && (
                <div
                  className="mb-[14px] rounded-[10px] px-[14px] py-3 text-[14px] font-semibold"
                  style={{ background: "#f1f0ed", color: "#c11c04" }}
                  role="status"
                >
                  Ditt skift avbröts av administratören
                </div>
              )}

              <span
                role="status"
                aria-label={onLunch ? `Lunchpaus sedan ${lunchFrom}` : clockedIn ? "Instämplad" : "Inte instämplad"}
                className={`absolute right-5 top-5 block h-[9px] w-[9px] rounded-full ${
                  clockedIn ? "animate-livedot" : ""
                }`}
                style={
                  clockedIn
                    ? {
                        background: ACCENT,
                        boxShadow: "0 0 0 5px rgba(232,122,70,.25)",
                      }
                    : { background: CHEVRON }
                }
              />

              <div
                className="mb-[2px] text-[15px] font-semibold"
                style={{ color: TEXT_2 }}
              >
                {shift.project_name}
              </div>
              <div
                className="mb-[18px] text-[34px] font-extrabold leading-[1.05]"
                style={{ letterSpacing: "-1.4px" }}
              >
                {hhmm(shift.start_time)}–{hhmm(shift.end_time)}
              </div>

              {/* THE FOUR PRESSES, one in front at a time:
                    not in      -> Stämpla In
                    working     -> Stämpla Ut, and Lunch Paus under it
                    on a break  -> Fortsätt Passet, and Stämpla Ut under it
                  The one in front is what the moment most likely needs; the
                  one under it is the other thing that is allowed now. */}
              <button
                type="button"
                onClick={() => stamp(onLunch ? "lunch_end" : clockedIn ? "out" : "in")}
                disabled={waiting}
                aria-busy={waiting}
                className="press-scale flex h-14 w-full items-center justify-center rounded-full text-[17px] font-bold transition-transform duration-[110ms] active:scale-[.985] disabled:opacity-60"
                style={{
                  letterSpacing: "-.5px",
                  background: onLunch ? ACCENT : primaryFill,
                  color: clockedIn && !onLunch ? SURFACE : INK,
                  boxShadow: onLunch ? "0 6px 18px rgba(232,122,70,.28)" : primaryShadow,
                }}
              >
                {checking
                  ? "Söker plats…"
                  : busy
                    ? "Stämplar…"
                    : onLunch
                      ? "Fortsätt Passet"
                      : clockedIn
                        ? "Stämpla Ut"
                        : "Stämpla In"}
              </button>

              {clockedIn && (
                <button
                  type="button"
                  onClick={() => stamp(onLunch ? "out" : "lunch_start")}
                  disabled={waiting}
                  className="press-scale mt-[10px] flex h-14 w-full items-center justify-center rounded-full text-[17px] font-bold transition-transform duration-150 active:scale-[.985] disabled:opacity-60"
                  style={{ background: SURFACE, border: `1px solid ${BORDER}`, color: INK }}
                >
                  {onLunch ? "Stämpla Ut" : "Lunch Paus"}
                </button>
              )}

              {/* What to check before pressing. */}
              <p className="mt-[12px] text-center text-[14px] font-medium" style={{ color: TEXT_2, textWrap: "pretty" }}>
                {onLunch ? `Lunch sedan ${lunchFrom}. Tryck Fortsätt Passet när du är tillbaka.`
                  : clockedIn ? "Stämpla ut innan du lämnar platsen."
                    : GEOFENCE_ENABLED ? "Du måste vara inom 4 km från arbetsplatsen."
                      : "Stämpla in när du är på plats."}
              </p>
            </>
        </div>
      </div>
      )}

      {/* ---- 4. grouped nav ---------------------------------------------- */}
      <div className="px-4 pt-[14px]">
        <div
          className="overflow-hidden rounded-[14px]"
          style={{ background: SURFACE, boxShadow: SHADOW_GROUP }}
        >
          {[
            { href: "/mina-pass", label: "Mina Pass" },
            { href: "/min-kalender", label: "Arbetsdagar" },
            { href: "/timmar", label: "Timmar" },
          ].map((row, i) => (
            <div key={row.href}>
              {i > 0 && <div className="ml-[18px] h-px" style={{ background: HAIRLINE }} />}
              <Link
                href={row.href}
                className="flex h-[60px] items-center justify-between px-[18px] hover:bg-[#f4f3f0]"
                style={{ color: INK }}
              >
                <span className="text-[17px] font-bold" style={{ letterSpacing: "-.2px" }}>
                  {row.label}
                </span>
                <Chevron />
              </Link>
            </div>
          ))}
        </div>
      </div>

      {/* ---- 5. acceptera pass -------------------------------------------- */}
      <div className="px-4 pt-[26px]">
        {/* No count beside the label any more. This screen answers "what is
            next", once per section: the next shift above, the next offer here.
            A number saying 31 more made the section a queue to work through,
            and a phone on a building site is not where that belongs. */}
        <div className="flex items-center justify-between px-1 pb-[10px]">
          <div
            className="text-[12px] font-bold uppercase"
            style={{ letterSpacing: "1px", color: TEXT_2 }}
          >
            Acceptera pass
          </div>
          {/* The way to the whole queue. A word, not a number, for the reason
              above; and only while there is an offer, since the page behind
              it would say the same "nothing to answer" the panel already
              does. 44px tall, pulled back into the kicker's line so the row
              does not grow. */}
          {front && (
            <Link
              href="/acceptera"
              className="-my-4 flex h-11 items-center gap-[8px] rounded-[10px] px-[6px] text-[15px] font-bold hover:bg-[#f4f3f0]"
              style={{ color: INK }}
            >
              Visa alla
              <Chevron />
            </Link>
          )}
        </div>

        {offers === null && <Skeleton><BoneOffer /></Skeleton>}
        {offers !== null && !front && <EmptyPanel>Inga pass att svara på.</EmptyPanel>}

        {/* ONE OFFER, THE MOST UPCOMING ONE. The stack behind the card is what
            drew the others, so it is handed a list of one and draws none of
            them. Answering the card refetches, and the next offer takes its
            place -- nothing becomes unreachable, it simply arrives one at a
            time. The card itself is untouched, and Acceptera Pass still shows
            the whole queue. */}
        {front && (
          <OfferStack
            offers={[front]}
            busy={waiting}
            onRespond={respond}
            // One primary per screen: while Stämpla is showing it is that,
            // and the offer steps down to the secondary weight.
            quiet={Boolean(shift)}
          />
        )}
      </div>

      {/* ---- 6. notiser är avstängda --------------------------------------
          SUBTLE, AND NOT A CALL TO ACTION. The app cannot reopen the OS
          dialog, so there is no button here that could work -- a tapped
          "Tillåt" that did nothing would be worse than the quiet line. It sits
          in the panel fill rather than an amber warn: nothing is wrong, a
          setting is simply off, and the day's work is unaffected. It goes away
          on its own when the setting changes, because it is drawn from the
          live permission rather than from anything remembered. */}
      {pushDenied && (
        <div className="px-4 pt-[26px]">
          <div
            data-push-denied
            className="rounded-[14px] px-4 py-[14px]"
            style={{ background: PANEL, color: TEXT_2 }}
          >
            <div className="text-[15px] font-bold" style={{ color: INK, letterSpacing: "-.2px" }}>
              Notiser är avstängda
            </div>
            <div className="mt-[2px] text-[14px] font-medium" style={{ textWrap: "pretty" }}>
              Du får inga aviseringar om nya pass eller ändringar. Slå på dem
              för UrKoll i telefonens inställningar.
            </div>
          </div>
        </div>
      )}

      {/* ---- the two sheets ------------------------------------------------
          The handoff draws a menu as a bottom sheet, not a panel from the top:
          it opens where a thumb already is, and the home behind it stays
          legible under the scrim rather than being blacked out. All three
          landing pages open this same sheet now. */}
      {open === "menu" && (
        <SoftSheet onClose={() => setOpen(null)} label="Meny">
          {/* Mina Pass and Arbetsdagar are already grouped rows on the page
              itself, so the menu carries the one route that is not. */}
          <GroupedList rows={[{ href: "/oppna-pass", label: "Öppna Pass", dot: unseenOpen }]} />
        </SoftSheet>
      )}

      {open === "profile" && (
        <SoftSheet onClose={() => setOpen(null)} label="Profil">
          <GroupedList rows={[{ href: "/konto", label: "Min profil" }, { href: "/installningar", label: "Inställningar" }]} />
          {/* One place signs out, whatever the screen around it looks like. */}
          <SignOut quiet />
        </SoftSheet>
      )}
    </div>
  );
}

