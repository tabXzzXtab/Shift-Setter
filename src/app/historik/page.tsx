"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import {
  C, Card, ChevronRight, EmptyState, Segmented, SoftNotice, SoftScreen, Tag,
} from "@/components/soft";
import { Bone, BoneBox, BoneCard, Pulse, repeat, Skeleton } from "@/components/skeleton";
import { useKept, NOTHING } from "@/lib/use-kept";
import { getSupabase } from "@/lib/supabase/client";
import { hhmm, longDayHeading, svDate } from "@/lib/dates";
import { pendingSummaries, type PendingSummary } from "@/lib/pending-days";
import { reviewSummaries, type ReviewSummary } from "@/lib/review-days";
import { useAccount } from "@/lib/account";
import { fel } from "@/lib/fel";

type Act = { action: string; note: string | null; acted_at: string };

type Row = { worker_name: string; tider: string; hours: number | null };

type Day = {
  key: string;
  project_id: string;
  project_name: string;
  work_date: string;
  vad_vi_gjorde: string;
  stage: string | null;
  route: string | null;
  confirmed_by_name: string | null;
  reviewed_by_name: string | null;
  filed: boolean;
  rows: Row[];
  log: Act[];
};

type View = "att" | "historik";

/** Swedish decimal comma, and no trailing ",0" on a whole number. */
const hh = (n: number) => {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r).replace(".", ",");
};

/** How a day was closed, in the words the record actually distinguishes. */
function routeLabel(route: string | null, reviewer: string | null): string {
  if (route === "bristsurvey") return "Bristsurvey — admin rekonstruerade dagen";
  if (reviewer) return "Bekräftad av arbetsledaren, godkänd av admin";
  return "Bekräftad av arbetsledaren";
}

/** 12/700/+1 uppercase, the handoff's day header. */
/** Rows of days; `done` is a finished one, with its people and what was done. */
function BoneDays({ done = false }: { done?: boolean }) {
  return (
    <Skeleton className="px-4">
      {repeat(done ? 3 : 4, (
        <div className="pt-[14px]">
          <BoneCard radius={done ? 16 : 14}>
            <span className="mb-[2px] flex justify-between"><Bone t={12} w={96} />{done && <Bone t={13} w={72} />}</span>
            <Bone t={done ? 22 : 18} w="58%" strong />
            <Bone w="66%" className="mt-[6px]" />
            {done && <><Bone t={14} w="48%" className="mt-[2px]" /><BoneBox h={89} radius={10} className="mt-[14px]" /><Bone w="76%" className="mt-[14px]" /></>}
          </BoneCard>
        </div>
      ))}
    </Skeleton>
  );
}

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="pb-[2px] text-[12px] font-bold uppercase"
      style={{ letterSpacing: "1px", color: C.text2 }}
    >
      {children}
    </div>
  );
}

/**
 * Bekräftelser -- one day's confirmation, before and after, on one screen.
 *
 * "Att bekräfta" is what is still owed and "Historik" is what is settled. They
 * were two menu entries pointing at two screens, and the leader had to know
 * which of them a given day had already reached in order to look for it. One
 * switch says the same thing without asking.
 *
 * BOTH ROLES GET THE SWITCH, AND THEY ARE NOT THE SAME QUEUE. "Att bekräfta"
 * is whatever is outstanding for the person reading it: for the arbetsledare
 * that is stage 1, the days they stood on and have not yet accounted for; for
 * the admin it is stage 2, the days a leader has already accounted for and the
 * flagged ones nobody could. The admin is never offered a stage 1 day --
 * CLAUDE.md's "the admin cannot make a stage 1 confirmation", invariant 4b --
 * and a queue of days the database would refuse him is not a queue.
 *
 * THE HANDOFF DOES NOT DRAW THIS SCREEN -- it predates the merge, and lists
 * "Bekräftelse historik" as one of the leader's eight. So it is composed from
 * the vocabulary the handoff does define: its segmented control, its cards,
 * its day kicker, its empty state and its status tags. Nothing here invents a
 * value; everything here is a value used somewhere else in the bundle.
 */
function Bekraftelser() {
  const { account, loading } = useAccount();
  const role = account?.role;
  const isLeader = role === "arbetsledare";
  const isAdmin = role === "admin";
  const queue = isLeader || isAdmin;
  const [view, setView] = useState<View>("att");

  if (loading) {
    return (
      <SoftScreen title="Bekräftelser" back="/">
        <Skeleton className="px-4 pt-[2px]"><Pulse><BoneBox radius={13} strong /></Pulse></Skeleton>
        <BoneDays />
      </SoftScreen>
    );
  }

  const showing: View = queue ? view : "historik";

  // THE TITLE IS THE ACT OF THE TAB, per role: picking a day to confirm or to
  // review, or looking back at the ones already closed. No line on any of
  // them -- picking a day is not where anything goes wrong; the day it opens
  // carries its own check.
  const title = showing === "att"
    ? (isAdmin ? "Välj en dag att granska" : "Välj en dag att bekräfta")
    : (isAdmin ? "Se godkända dagar" : "Se bekräftade dagar");

  return (
    <SoftScreen title={title} back="/">
      {/* Both states always visible, the current one on the white thumb. A
          control that hides the thing it switches to makes people press it to
          find out. */}
      {queue && (
        <div className="px-4 pt-[2px]">
          <Segmented
            label="Visa"
            value={view}
            onChange={setView}
            options={[
              { value: "att", label: "Att bekräfta" },
              { value: "historik", label: "Historik" },
            ]}
          />
        </div>
      )}

      {showing === "att"
        ? (isAdmin ? <AttGranska /> : <AttBekrafta />)
        : <Historik />}
    </SoftScreen>
  );
}

/**
 * The days waiting on the ADMIN at stage 2, flagged first then oldest first.
 *
 * WHICH days is lib/review-days' answer and nobody else's, so this list and
 * Granska Pass cannot disagree, and every row opens the day it names rather
 * than dropping the owner at the head of the queue.
 *
 * A flagged day is called out here rather than only inside: it is the one kind
 * of day where nobody was answerable, so it is the one an owner should be able
 * to pick out of a list without opening anything.
 *
 * The hours shown are the LEADER'S FIGURES, totalled -- what the admin is
 * being asked to approve. A flagged day has none, because nobody stated any,
 * and it says so rather than showing a 0 that would read as a claim that
 * nobody worked.
 */
function AttGranska() {
  const [days, setDays] = useKept<ReviewSummary[] | undefined>("att-granska", undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const q = await reviewSummaries();
        if (active) setDays(q);
      } catch (e) {
        if (!active) return;
        setError(fel(e, "Kunde inte läsa dagarna som väntar på godkännande. Ladda om sidan."));
        setDays((d) => d ?? NOTHING);
      }
    })();
    return () => { active = false; };
  }, [setDays]);

  if (days === undefined) {
    return (
      <BoneDays />
    );
  }

  return (
    <>
      {error && <div className="px-4 pt-[14px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      {days.length === 0 ? (
        <div className="px-4 pt-[26px]">
          <EmptyState headline="Inget att godkänna">
            Dagar arbetsledarna bekräftat hamnar här.
          </EmptyState>
        </div>
      ) : (
        days.map((d) => (
          <div key={d.key} className="px-4 pt-[14px]">
            <Link href={`/granska?projekt=${d.project_id}&datum=${d.work_date}`} className="block">
              <Card radius={14} className="hover:bg-[#f4f3f0]">
                <Kicker>{longDayHeading(d.work_date)}</Kicker>
                <div className="flex items-baseline justify-between gap-[10px]">
                  <div className="text-[18px] font-bold" style={{ letterSpacing: "-.4px" }}>
                    {d.project_name}
                  </div>
                  {/* Accent only for a real figure. A day with no hours yet is
                      #5e5a53, as "0 h" is on the startsida -- in accent the dash
                      read as a minus or a collapse control (UI audit). */}
                  <div className="shrink-0 text-[15px] font-bold"
                       style={{ color: d.hours === null ? C.text2 : C.accentInk }}>
                    {d.hours === null ? "—" : `${hh(d.hours)} h`}
                  </div>
                </div>

                {(d.flagged_as || d.came_back) && (
                  <div className="flex flex-wrap gap-[6px] pt-[8px]">
                    {d.flagged_as && (
                      <Tag tone="warn">
                        {d.flagged_as === "ingen_ledare" ? "Utan arbetsledare" : "Arbetare ansvarig"}
                      </Tag>
                    )}
                    {d.came_back && <Tag tone="quiet">Återsänd en gång</Tag>}
                  </div>
                )}

                <div className="mt-[6px] flex items-center justify-between gap-[10px]">
                  <div className="text-[15px] font-medium" style={{ color: C.text2 }}>
                    {d.workers.length > 0 ? d.workers.join(", ") : "Ingen tilldelad"}
                  </div>
                  <ChevronRight />
                </div>
              </Card>
            </Link>
          </div>
        ))
      )}
    </>
  );
}

/**
 * The days still waiting on this leader, oldest first.
 *
 * WHICH days is lib/pending-days' answer and nobody else's, so this list, the
 * landing page's widget and Bekräfta Pass itself cannot disagree. Every row
 * opens that day by name rather than dropping the leader at the top of the
 * queue: a list you can point at and a page that ignores where you pointed
 * would be a worse lie than no list.
 */
function AttBekrafta() {
  const [waiting, setWaiting] = useKept<PendingSummary[] | undefined>("att-bekrafta", undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const days = await pendingSummaries();
        if (active) setWaiting(days);
      } catch (e) {
        if (!active) return;
        setError(fel(e, "Kunde inte läsa dagarna som väntar på dig. Ladda om sidan."));
        setWaiting((w) => w ?? NOTHING);
      }
    })();
    return () => { active = false; };
  }, [setWaiting]);

  if (waiting === undefined) {
    return (
      <BoneDays />
    );
  }

  return (
    <>
      {error && <div className="px-4 pt-[14px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      {waiting.length === 0 ? (
        <div className="px-4 pt-[26px]">
          <EmptyState headline="Inget väntar på dig">
            Dagar som behöver dig hamnar här.
          </EmptyState>
        </div>
      ) : (
        waiting.map((d) => (
          <div key={d.key} className="px-4 pt-[14px]">
            <Link href={`/bekrafta?projekt=${d.project_id}&datum=${d.work_date}`} className="block">
              <Card radius={14} className="hover:bg-[#f4f3f0]">
                {/* NO HOURS ON THE ROW. The leader is here to pick a day, and
                    the hours are what they state on the page this opens; a
                    figure here was the card's only accent and drew the eye to
                    something that is not the choice being made. */}
                <Kicker>{longDayHeading(d.work_date)}</Kicker>
                <div className="text-[18px] font-bold" style={{ letterSpacing: "-.4px" }}>
                  {d.project_name}
                </div>
                <div className="mt-[6px] flex items-center justify-between gap-[10px]">
                  <div className="text-[15px] font-medium" style={{ color: C.text2 }}>
                    {d.workers.length > 0 ? d.workers.join(", ") : "Ingen tilldelad"}
                  </div>
                  <ChevronRight />
                </div>
              </Card>
            </Link>
          </div>
        ))
      )}
    </>
  );
}

/**
 * The readable log of days that are finished with.
 *
 * A day arrives here by either of two routes and can arrive by both: the admin
 * approved it at stage 2, or an Arbetsdagbok was generated over it, which
 * consumes a day whatever stage it had reached.
 *
 * WHAT IS SHOWN IS CURRENT, NOT PRINTED. If the admin edited a day at stage 2
 * after the document was produced, the new figures show here and the PDF does
 * not change -- it is a snapshot of the moment it was made, and regenerating
 * the range is how a corrected document is obtained. The two disagreeing is
 * intended.
 *
 * Admin and arbetsledare both read it. The scoping is the database's:
 * public.day_history answers the same question for both, so a leader and the
 * owner can never be looking at two different versions of the same log.
 *
 * A DAY THE LEADER HAS JUST CONFIRMED IS IN NEITHER VIEW. day_history takes a
 * day once it is finished with -- approved at stage 2 or consumed by a
 * document -- so between the leader's claim and the admin's sign-off the day
 * is out of the leader's queue and not yet in the log. The note under the
 * title says so rather than letting the day appear to have been lost.
 */
function Historik() {
  const [days, setDays] = useKept<Day[] | undefined>("historik", undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    void (async () => {
      const sb = getSupabase();

      const { data: history, error: hErr } = await sb
        .from("day_history")
        .select("*")
        .order("work_date", { ascending: false })
        .limit(60);

      if (!active) return;
      if (hErr) {
        setError(fel(hErr, "Kunde inte läsa historiken. Ladda om sidan, eller kontakta administratören."));
        setDays((d) => d ?? NOTHING);
        return;
      }
      if (!history || history.length === 0) { setDays([]); return; }

      const projectIds = [...new Set(history.map((h) => h.project_id!).filter(Boolean))];
      const dates = [...new Set(history.map((h) => h.work_date!).filter(Boolean))];

      // Two coarse filters and an exact match in the browser. PostgREST has no
      // tuple IN, and asking per day would be one round trip per row.
      const { data: passes } = await sb
        .from("pass")
        .select("id, project_id, work_date, start_time, end_time")
        .in("project_id", projectIds)
        .in("work_date", dates);

      const { data: assignments } = await sb
        .from("tilldelning")
        .select("id, pass_id, worker_id, confirmed_hours")
        .in("pass_id", (passes ?? []).map((p) => p.id))
        .is("released_at", null);

      const { data: roster } = await sb.from("worker_name").select("id, name");

      const { data: log } = await sb
        .from("day_review")
        .select("project_id, work_date, action, note, acted_at")
        .in("project_id", projectIds)
        .in("work_date", dates)
        .order("acted_at");

      if (!active) return;

      const names = new Map((roster ?? []).map((w) => [w.id, w.name ?? ""]));
      const passById = new Map((passes ?? []).map((p) => [p.id, p]));

      setDays(
        history.map((h) => {
          const key = `${h.project_id}|${h.work_date}`;

          const rows: Row[] = (assignments ?? [])
            .filter((a) => {
              const p = passById.get(a.pass_id);
              return p && p.project_id === h.project_id && p.work_date === h.work_date;
            })
            .map((a) => {
              const p = passById.get(a.pass_id)!;
              return {
                worker_name: names.get(a.worker_id) ?? "Okänd",
                tider: `${hhmm(p.start_time)}–${hhmm(p.end_time)}`,
                hours: a.confirmed_hours === null ? null : Number(a.confirmed_hours),
              };
            })
            .sort((a, b) => a.worker_name.localeCompare(b.worker_name, "sv"));

          return {
            key,
            project_id: h.project_id!,
            project_name: h.project_name ?? "Projekt",
            work_date: h.work_date!,
            vad_vi_gjorde: h.vad_vi_gjorde ?? "",
            stage: h.stage,
            route: h.confirmed_via,
            confirmed_by_name: h.confirmed_by_name,
            reviewed_by_name: h.reviewed_by_name,
            filed: h.filed ?? false,
            rows,
            log: (log ?? [])
              .filter((l) => `${l.project_id}|${l.work_date}` === key)
              .map((l) => ({ action: l.action, note: l.note, acted_at: l.acted_at })),
          };
        }),
      );
    })();

    return () => { active = false; };
  }, [setDays]);

  if (days === undefined) {
    return (
      <BoneDays done />
    );
  }

  return (
    <>
      {error && <div className="px-4 pt-[14px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      {days.length === 0 ? (
        <div className="px-4 pt-[14px]">
          <EmptyState headline="Inga avslutade dagar än">
            Dagar som är klara hamnar här.
          </EmptyState>
        </div>
      ) : (
        days.map((d) => (
          <div key={d.key} className="px-4 pt-[14px]">
            <Card radius={16}>
              <div className="flex items-center justify-between gap-[10px]">
                <Kicker>{longDayHeading(d.work_date)}</Kicker>
                <Tag tone={d.stage === "admin_confirmed" ? "live" : "quiet"}>
                  {/* The handoff pairs the word with a check on an approved
                      day. Colour is never the only carrier, and neither is a
                      glyph -- the word is still there. */}
                  {d.stage === "admin_confirmed" && (
                    <svg width="11" height="9" viewBox="0 0 11 9" fill="none" aria-hidden>
                      <path d="M1 4.6 4 7.6 10 1.4" stroke={C.liveInk} strokeWidth="2.2"
                        strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                  {d.stage === "admin_confirmed" ? "Godkänd" : "Bekräftad"}
                </Tag>
              </div>
              <div className="text-[22px] font-extrabold" style={{ letterSpacing: "-.7px" }}>
                {d.project_name}
              </div>

              <div className="mt-[6px] text-[15px] font-medium" style={{ color: C.text2 }}>
                {routeLabel(d.route, d.reviewed_by_name)}
              </div>
              {/* #5e5a53, not #89867f: the handoff keeps that for chevrons and
                  disabled labels, never text. Kept rather than dropped -- it
                  carries the names and "arkiverad", which the line above does not. */}
              <div className="mt-[2px] text-[14px] font-medium" style={{ color: C.text2 }}>
                {d.confirmed_by_name ?? "—"}
                {d.reviewed_by_name ? ` · godkänd av ${d.reviewed_by_name}` : ""}
                {d.filed ? " · arkiverad i en arbetsdagbok" : ""}
              </div>

              <div className="mt-[14px] rounded-[10px] px-[14px] py-[6px]" style={{ background: C.panel2 }}>
                {d.rows.map((r, i) => (
                  <div
                    key={i}
                    className="flex items-baseline justify-between gap-3 py-[8px]"
                    style={i > 0 ? { boxShadow: "inset 0 1px 0 #e4e3df" } : undefined}
                  >
                    {/* The name gives way, on one line; the span and hours hold
                        the right edge, so a long name never wraps under them. */}
                    <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{r.worker_name}</span>
                    <span className="shrink-0 text-right text-[15px] font-bold">
                      {r.tider} · {r.hours === null ? "—" : String(r.hours).replace(".", ",")} h
                    </span>
                  </div>
                ))}
              </div>

              {d.vad_vi_gjorde && (
                <p className="mt-[14px] text-[15px] font-medium" style={{ textWrap: "pretty" }}>
                  {d.vad_vi_gjorde}
                </p>
              )}

              {d.log.length > 0 && (
                <div className="mt-[14px] pt-[10px]" style={{ boxShadow: `inset 0 1px 0 ${C.hairline}` }}>
                  {d.log.map((a, i) => (
                    <div key={i} className="text-[14px] font-medium" style={{ color: C.text2 }}>
                      {a.action === "rejected" ? "Underkänd" : "Godkänd"} {svDate(a.acted_at)}
                      {a.note ? ` — ${a.note}` : ""}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        ))
      )}
    </>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <Bekraftelser />
    </AuthGate>
  );
}

