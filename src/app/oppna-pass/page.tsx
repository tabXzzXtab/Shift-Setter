"use client";

import { useEffect, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import {
  C, EmptyState, SHADOW, SoftNotice, SoftScreen, Tag,
} from "@/components/soft";
import { BoneLabel, BoneShift, repeat, Skeleton } from "@/components/skeleton";
import { useKept, NOTHING } from "@/lib/use-kept";
import { tapLight } from "@/lib/haptics";
import { getSupabase } from "@/lib/supabase/client";
import { hhmm, longDayHeading } from "@/lib/dates";
import { fel } from "@/lib/fel";
import { useAccount } from "@/lib/account";
import { markOpenPassesSeen } from "@/lib/oppna-pass-seen";

type Open = {
  pass_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  planned_hours: number;
  project_name: string;
  site_address: string;
  slots_open: number;
};

type Toast = { tone: "live" | "stop"; text: string };

/**
 * Öppna Pass -- every slot still going spare, including the ones this worker
 * turned down.
 *
 * Acceptera Pass is the cards, and a card answered is a card gone. This is the
 * list behind them, and the difference is deliberate: declining an offer does
 * not block the pass, it only answers the question, so someone whose plans
 * changed on Tuesday can still see the Wednesday they said no to.
 *
 * Every card carries Boka Pass, and it presses the SAME `accept_offer` the
 * cards do -- one route into a slot, not two. The database is the only real
 * boundary (CLAUDE.md), so this screen decides nothing: `accept_offer` takes
 * the pass row lock, checks the offer is still open to this worker, and
 * invariant 2 is the partial unique index underneath it. A refusal comes back
 * as itself, through `fel()`, rather than as a guess made here.
 *
 * A DECLINE IS NOT A BAR, AND NEVER HAVING BEEN ASKED IS. `accept_offer`
 * takes a `pass_offer` row in `offered` OR in `declined`, so the Wednesday
 * this worker said no to on Tuesday is theirs to book here -- their own Neka
 * is the one answer they are entitled to give again. `withdrawn` is the
 * system's word rather than theirs (the pass filled, the shift was called
 * off, Avboka took them off it and blocked them), and a pass the tier walk
 * never offered them has no row at all: both are refused, because booking
 * past the ranking would make förval, lateness and can't-work advisory. This
 * list is filtered on none of that -- it shows every opening -- so a refusal
 * is possible on a card that is drawn, and it says so in Swedish rather than
 * being guessed at here.
 *
 * Days this worker is already working are left out however many places are
 * open on them: invariant 2 means they could not take one, and a list of
 * things you cannot have is a worse list. That filter lives in the `open_pass`
 * view, which is why a successful booking is followed by a refetch rather than
 * by local bookkeeping -- taking a Wednesday closes every other Wednesday
 * opening to this worker, and the view already knows that.
 *
 * GROUPED BY DAY, per the handoff: a kicker with the day and an `N pass` count
 * on the right, then the cards. The rows arrive ordered by work_date, so the
 * grouping is a fold rather than a sort.
 */
function OppnaPass() {
  const [rows, setRows] = useKept<Open[] | null>("oppna-pass", null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  /** The pass in flight, so a second thumb cannot start a second accept. */
  const [busy, setBusy] = useState<string | null>(null);

  /** Bumped to refetch. The read stays inside its own effect, as everywhere
   *  else in the app -- a reload is a dependency, not a function call. */
  const [reload, setReload] = useState(0);

  // Everything on this screen counts as seen: the startsida's dot on Meny
  // stays away until a pass appears that was not in this list
  // (lib/oppna-pass-seen).
  const { account } = useAccount();
  const accountId = account?.id;

  const live = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error } = await getSupabase()
        .from("open_pass")
        .select("*")
        .order("work_date");
      if (!active) return;
      if (error) {
        setError(fel(error, "Kunde inte läsa de öppna passen. Ladda om sidan."));
        setRows((r) => r ?? NOTHING);
        return;
      }
      setError(null);
      setRows((data ?? []) as Open[]);
      if (accountId) markOpenPassesSeen(accountId, (data ?? []).flatMap((r) => (r.pass_id ? [r.pass_id] : [])));
    })();
    return () => { active = false; };
  }, [reload, accountId, setRows]);

  /**
   * A confirmation is a flash; a refusal is something to read. Only the
   * confirmation is put on a timer -- an error that clears itself before a
   * thumb has come off the button has told nobody anything.
   */
  function say(tone: Toast["tone"], text: string) {
    if (timer.current) clearTimeout(timer.current);
    setToast({ tone, text });
    if (tone === "live") {
      timer.current = setTimeout(() => {
        if (live.current) setToast(null);
      }, 2600);
    }
  }

  async function boka(passId: string) {
    tapLight();
    setBusy(passId);
    setToast(null);
    // The card goes under the thumb. Only the database's yes says it is theirs;
    // a no puts the card back with the reason.
    const before = rows;
    setRows((r) => (r ?? []).filter((x) => x.pass_id !== passId));

    const { error } = await getSupabase().rpc("accept_offer", { p_pass: passId });

    if (!live.current) return;

    if (error) {
      setRows(before);
      say("stop", fel(error, "Passet kunde inte bokas. Prata med din arbetsledare."));
    } else {
      say("live", "Passet är ditt.");
    }

    setBusy(null);
    setReload((r) => r + 1);
  }

  const byDay = new Map<string, Open[]>();
  for (const o of rows ?? []) {
    if (!byDay.has(o.work_date)) byDay.set(o.work_date, []);
    byDay.get(o.work_date)!.push(o);
  }

  return (
    <SoftScreen
      title="Boka ett ledigt pass"
      back="/"
      subtitle="Kontrollera att passet inte krockar med något du redan har."
    >
      {error && (
        <div className="px-4 pt-2"><SoftNotice tone="stop">{error}</SoftNotice></div>
      )}

      {rows === null && (
        <Skeleton className="px-4">{repeat(3, <div className="pt-5"><BoneLabel right={42} /><BoneShift action /></div>)}</Skeleton>
      )}

      {rows !== null && rows.length === 0 && (
        <div className="px-4 pt-5">
          <EmptyState headline="Inga öppna pass">
            Allt är tillsatt just nu.
          </EmptyState>
        </div>
      )}

      {[...byDay.entries()].map(([date, list]) => (
        <div key={date} className="px-4 pt-5">
          <div className="flex items-baseline justify-between px-1 pb-[10px]">
            <div
              className="text-[12px] font-bold uppercase"
              style={{ letterSpacing: "1px", color: C.text2 }}
            >
              {longDayHeading(date)}
            </div>
            <div className="text-[12px] font-bold" style={{ color: C.text2 }}>
              {list.length} pass
            </div>
          </div>

          <div className="flex flex-col gap-[10px]">
            {list.map((o) => (
              <div
                key={o.pass_id}
                data-open-pass={o.pass_id}
                className="rounded-[14px] px-4 pb-[14px] pt-[15px]"
                style={{ background: C.surface, boxShadow: SHADOW.group }}
              >
                <div className="mb-[3px] flex items-baseline justify-between gap-[10px]">
                  <div className="text-[18px] font-bold" style={{ letterSpacing: "-.4px" }}>
                    {o.project_name}
                  </div>
                  {/*
                    Typed by a human, never derived from the span -- invariant 1.
                    This is the planned figure the shift was created with, which
                    is what is being offered.
                  */}
                  <div
                    className="whitespace-nowrap text-[15px] font-bold"
                    style={{ color: C.accentInk }}
                  >
                    {String(o.planned_hours).replace(".", ",")} h
                  </div>
                </div>

                <div className="mb-3 text-[15px] font-medium" style={{ color: C.text2 }}>
                  {o.site_address}
                </div>

                <div className="flex items-center justify-between gap-[10px]">
                  <div className="text-[16px] font-bold" style={{ letterSpacing: "-.2px" }}>
                    {hhmm(o.start_time)}–{hhmm(o.end_time)}
                  </div>
                  <Tag tone="quiet">
                    {o.slots_open} {o.slots_open === 1 ? "plats" : "platser"} kvar
                  </Tag>
                </div>

                {/* The SECONDARY weight, not the accent. A screen of five offers
                    carried five equally loud primaries, and the handoff keeps
                    the accent for the single most important action on a
                    screen (UI audit). Same 54px as Acceptera: the size says
                    it is the same act, the fill that there are several. */}
                <button
                  type="button"
                  onClick={() => void boka(o.pass_id)}
                  disabled={busy !== null}
                  className="press-scale mt-[14px] h-14 w-full rounded-full text-[17px] font-bold transition-transform duration-[120ms] hover:bg-[#e4e3df] active:scale-[.985] disabled:opacity-60"
                  style={{ letterSpacing: "-.2px", background: C.surface, border: `1px solid ${C.border}`, color: C.inkHover }}
                >
                  {busy === o.pass_id ? "Bokar…" : "Boka Pass"}
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}

      {/* Anchored to the thumb rather than to the top of a scrolled list: the
          press happened down here, and so should its answer. */}
      {toast && (
        <div
          data-toast={toast.tone}
          className="fixed bottom-[calc(22px+var(--sab))] left-1/2 z-50 w-[calc(100%-32px)] max-w-[358px] -translate-x-1/2"
          style={{ borderRadius: 12, boxShadow: SHADOW.hero }}
        >
          <SoftNotice tone={toast.tone}>{toast.text}</SoftNotice>
        </div>
      )}
    </SoftScreen>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <OppnaPass />
    </AuthGate>
  );
}

