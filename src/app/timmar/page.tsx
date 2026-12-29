"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthGate } from "@/components/auth-gate";
import { ClockLoader } from "@/components/clock-loader";
import {
  BigNumber, C, Card, EmptyState, SecondaryButton, SectionLabel, SoftNotice, SoftScreen, Tag,
} from "@/components/soft";
import { Bone, BoneCard, BoneLabel, Pulse, repeat, Skeleton } from "@/components/skeleton";
import { getSupabase } from "@/lib/supabase/client";
import { useAccount } from "@/lib/account";
import { addDays, longDayHeading, stockholmToday } from "@/lib/dates";
import { fel } from "@/lib/fel";
import { saveFile } from "@/lib/native-file";
import {
  comma, filename, hoursCsv, loadMonth, monthTitle, span, status, total, type HourRow,
} from "@/lib/timmar";

/**
 * Timmar: a month, day by day.
 *
 *   Anybody        their own month. A day that is not filed says "Ej
 *                  fastställt" and carries no number (invariant 10).
 *   An admin       everybody in the company, then one person (?person=),
 *                  deleted accounts included, with the stage of every day.
 *
 * The month is in the address, so back from a person lands on the month that
 * was being read.
 */
function Timmar() {
  const q = useSearchParams();
  const router = useRouter();
  const { account, loading } = useAccount();
  const asked = q.get("manad");
  const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : stockholmToday().slice(0, 7);
  const admin = account?.role === "admin";
  const person = admin ? q.get("person") : null;
  const key = `${month}|${person ?? ""}|${account?.id ?? ""}`;

  const [got, setGot] = useState<{ key: string; rows: HourRow[]; name: string | null } | null>(null);
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!account) return;
    let live = true;
    void (async () => {
      const sb = getSupabase();
      try {
        const [rows, who] = await Promise.all([
          loadMonth(month, person ?? undefined),
          person ? sb.from("worker_name").select("name").eq("id", person).maybeSingle() : null,
        ]);
        if (!live) return;
        setGot({
          key, rows,
          name: person ? who?.data?.name ?? rows[0]?.worker_name ?? null : account.name,
        });
        setFailed(null);
      } catch (e) {
        if (live) setFailed({ key, text: fel(e, "Kunde inte läsa timmarna. Försök igen.") });
      }
    })();
    return () => { live = false; };
  }, [account, month, person, key, tick]);

  const data = got?.key === key ? got : null;
  const error = failed?.key === key ? failed.text : null;
  const overview = admin && !person;
  const go = (m: string) => {
    setExportError(null);
    router.replace(`/timmar?manad=${m}${person ? `&person=${person}` : ""}`, { scroll: false });
  };

  async function save(kind: "pdf" | "csv") {
    if (!data) return;
    setBusy(true); setExportError(null);
    try {
      const name = data.name ?? "Namn saknas";
      const bytes = kind === "csv" ? hoursCsv(data.rows, admin)
        : await (await import("@/lib/doc/timmar-pdf")).buildHoursPdf({
          company: data.rows[0]?.company ?? "", name, month, rows: data.rows, admin,
        });
      await saveFile(bytes, filename(name, month, kind), kind === "csv" ? "text/csv" : "application/pdf");
    } catch (e) {
      setExportError(fel(e, "Filen kunde inte sparas. Försök igen."));
    }
    setBusy(false);
  }

  if (loading || !account) return <ClockLoader />;

  const first = `${month}-01`;
  return (
    <SoftScreen
      title={person ? data?.name ?? "Timmar" : "Timmar"}
      back={person ? `/timmar?manad=${month}` : "/"}
    >
      <div className="px-4 pt-[2px]">
        <Card radius={16} pad="px-[14px] pb-[18px] pt-[14px]">
          <div className="flex items-center justify-between">
            <Pager label="Föregående månad" d="M7.5 1.5 2 7.5l5.5 6" onClick={() => go(addDays(first, -1).slice(0, 7))} />
            <div className="text-[17px] font-bold" aria-live="polite" data-month={month}>{monthTitle(month)}</div>
            <Pager label="Nästa månad" d="M1.5 1.5 7 7.5l-5.5 6" onClick={() => go(addDays(first, 31).slice(0, 7))} />
          </div>
          <div className="min-h-[74px] pt-4 text-center" data-total>
            {data && (
              <BigNumber
                align="center" unit="h" value={comma(total(data.rows))}
                label={summary(data.rows, admin)}
              />
            )}
            {!data && !error && (
              <Pulse>
                <Bone t={34} line={34} w={96} strong className="mx-auto" />
                <Bone t={13} w={208} className="mx-auto mt-[6px]" />
              </Pulse>
            )}
          </div>
        </Card>
      </div>

      {error && (
        <div className="px-4 pt-[14px]">
          <SoftNotice tone="stop">{error}</SoftNotice>
          <div className="pt-3"><SecondaryButton onClick={() => setTick((n) => n + 1)}>Försök igen</SecondaryButton></div>
        </div>
      )}
      {!data && !error && (
        <Skeleton className="px-4 pt-[26px]">
          {overview ? (
            <>
              <BoneLabel w={88} />
              <div className="flex flex-col gap-2">
                {repeat(6, (
                  <BoneCard shadow="none" pad="px-[18px] py-[12px]" className="flex items-center justify-between gap-3">
                    <span className="block"><Bone t={17} w={156} strong /><Bone t={13} w={204} /></span>
                    <Bone t={17} w={36} strong />
                  </BoneCard>
                ))}
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-[22px]">
              {repeat(4, (
                <div>
                  <BoneLabel />
                  <BoneCard radius={14} pad="px-4 py-[14px]">
                    <span className="flex justify-between"><Bone t={17} w={172} strong /><Bone t={17} w={56} strong /></span>
                    <Bone t={14} w={164} className="mt-[3px]" />
                  </BoneCard>
                </div>
              ))}
            </div>
          )}
        </Skeleton>
      )}
      {data && data.rows.length === 0 && (
        <div className="px-4 pt-[22px]"><EmptyState headline="Inga pass den här månaden">Bläddra till en annan månad ovanför.</EmptyState></div>
      )}

      {data && data.rows.length > 0 && overview && <People rows={data.rows} month={month} />}
      {data && data.rows.length > 0 && !overview && (
        <>
          <Days rows={data.rows} admin={admin} />
          <div className="flex gap-[10px] px-4 pt-[26px]">
            <SecondaryButton onClick={() => void save("pdf")} disabled={busy}>Spara PDF</SecondaryButton>
            <SecondaryButton onClick={() => void save("csv")} disabled={busy}>Spara CSV</SecondaryButton>
          </div>
          {exportError && <div className="px-4 pt-3"><SoftNotice tone="stop">{exportError}</SoftNotice></div>}
        </>
      )}
    </SoftScreen>
  );
}

const pass = (n: number) => `${n} pass`;

function summary(rows: HourRow[], admin: boolean): string {
  const open = rows.filter((r) => r.hours === null).length;
  const parts = admin
    ? [`${comma(total(rows, (r) => r.stage === "admin_confirmed"))} h godkända av admin`]
    : ["fastställda timmar"];
  if (open) parts.push(`${pass(open)} ej fastställda`);
  return parts.join(" · ");
}

function Days({ rows, admin }: { rows: HourRow[]; admin: boolean }) {
  const days = [...new Set(rows.map((r) => r.work_date))];
  return (
    <div className="flex flex-col gap-[22px] px-4 pt-[26px]">
      {days.map((d) => (
        <section key={d} data-day={d}>
          <SectionLabel>{longDayHeading(d)}</SectionLabel>
          <div className="flex flex-col gap-[10px]">
            {rows.filter((r) => r.work_date === d).map((r) => (
              <Card key={r.id} radius={14} pad="px-4 py-[14px]">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0 truncate text-[17px] font-bold" style={{ letterSpacing: "-.3px" }}>{r.project_name}</div>
                  <div data-hours className="shrink-0 whitespace-nowrap text-[17px] font-bold"
                       style={{ color: r.hours === null ? C.text2 : C.ink }}>
                    {r.hours === null ? "Ej fastställt" : `${comma(r.hours)} h`}
                  </div>
                </div>
                <div className="flex items-baseline justify-between gap-3 pt-[3px] text-[14px] font-medium" style={{ color: C.text2 }}>
                  <span>{span(r)} · {r.break_minutes ? `${r.break_minutes} min rast` : "ingen rast"}</span>
                  {admin && r.hours !== null && (
                    <Tag tone={r.stage === "admin_confirmed" ? "live" : "quiet"}>
                      {r.stage === "admin_confirmed" ? "Godkänd" : status(r, true)}
                    </Tag>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function People({ rows, month }: { rows: HourRow[]; month: string }) {
  const by = new Map<string, HourRow[]>();
  for (const r of rows) by.set(r.worker_id, [...(by.get(r.worker_id) ?? []), r]);
  const people = [...by].sort((a, b) => a[1][0]!.worker_name.localeCompare(b[1][0]!.worker_name, "sv"));
  return (
    <div className="px-4 pt-[26px]">
      <SectionLabel>{people.length} {people.length === 1 ? "person" : "personer"}</SectionLabel>
      <div className="flex flex-col gap-2">
        {people.map(([id, own]) => (
          <Link
            key={id} href={`/timmar?manad=${month}&person=${id}`} data-person={id}
            className="press-scale flex min-h-[68px] items-center justify-between gap-3 rounded-[16px] px-[18px] py-[12px] hover:bg-[#f4f3f0]"
            style={{ background: C.surface, color: C.ink }}
          >
            <span className="min-w-0">
              <span className="block truncate text-[17px] font-bold" style={{ letterSpacing: "-.2px" }}>{own[0]!.worker_name}</span>
              <span className="block text-[13px] font-medium" style={{ color: C.text2 }}>
                {summary(own, true)}
              </span>
            </span>
            <span className="shrink-0 whitespace-nowrap text-[17px] font-bold">{comma(total(own))} h</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function Pager({ label, d, onClick }: { label: string; d: string; onClick: () => void }) {
  return (
    <button
      type="button" aria-label={label} onClick={onClick}
      className="press-scale flex h-11 w-11 items-center justify-center rounded-[11px] hover:bg-[#e4e3df]"
      style={{ background: C.panel2 }}
    >
      <svg width="8" height="14" viewBox="0 0 9 15" fill="none" aria-hidden>
        <path d={d} stroke={C.ink} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <Suspense fallback={<SoftScreen title="Timmar" back="/"><span /></SoftScreen>}>
        <Timmar />
      </Suspense>
    </AuthGate>
  );
}
