"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AuthGate } from "@/components/auth-gate";
import { ArbetsdagbokDocument } from "@/components/arbetsdagbok-document";
import {
  C, Card, IconButton, PrimaryButton, SecondaryButton, SoftField, SoftInput, SoftNotice,
  SoftScreen, SoftSelect,
} from "@/components/soft";
import { derivesTenant, getSupabase } from "@/lib/supabase/client";
import { addDays, hhmm, stampToTime, stockholmToday, svDate } from "@/lib/dates";
import { Bristsurvey, fetchGaps, hasGaps, type Gaps } from "@/components/bristsurvey";
import type { DocDay, DocPayload } from "@/lib/doc/arbetsdagbok";
import { arbetsdagbokFilename, buildArbetsdagbokPdf } from "@/lib/doc/pdf";
import { loadSender } from "@/lib/doc/sender";
import { fel } from "@/lib/fel";
import { isNative, shareNativeFile, writeNativeFile } from "@/lib/native-file";
import { tourSignal } from "@/lib/tour/signal";
import { useTourSandbox } from "@/components/tour/tour-provider";
import { SANDBOX_PROJECT } from "@/lib/tour/sandbox";

/**
 * The marker on the date rail. Filled rather than outlined, because it is not
 * an icon the admin can press -- it is a point on a line, and an outline here
 * would read as a third control between the two dates.
 */
const RailPin = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden focusable="false">
    <path
      d="M12 23.5c0 0 7.6-8.7 7.6-14.4a7.6 7.6 0 1 0-15.2 0C4.4 14.8 12 23.5 12 23.5z"
      fill={C.accentInk}
    />
    <circle cx="12" cy="9" r="2.8" fill={C.surface} />
  </svg>
);

/**
 * Dela. The tray and the arrow rather than the three connected dots: what the
 * button opens is the platform's own sheet, and this is the shape the phones
 * this app is installed on draw for it themselves.
 */
const ShareIcon = () => (
  <svg width="19" height="20" viewBox="0 0 19 20" fill="none" aria-hidden focusable="false">
    <path
      d="M9.5 12.4V2M5.9 5.5 9.5 1.9l3.6 3.6M6.5 8.6H2.2v9.7h14.6V8.6h-4.3"
      stroke={C.ink}
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Whether this handset can put a PDF into its own share sheet. Answered once
 * and remembered, because it cannot change while the page is open.
 *
 * READ DURING RENDER, WHICH IS ONLY SAFE WHERE IT IS USED: this is a static
 * export, so the markup is drawn at build time on a machine with no navigator
 * at all. The button it gates lives behind `payload`, which is null on the
 * render that hydrates -- the branch is never in the prerendered HTML and so
 * can never disagree with it. Anything drawn on first paint would need an
 * effect instead.
 *
 * A browser without the API gets no button rather than one that fails when
 * pressed; the file is downloaded either way.
 */
let pdfShareSupport: boolean | null = null;
function canSharePdf() {
  if (pdfShareSupport === null) {
    try {
      const probe = new File([], "arbetsdagbok.pdf", { type: "application/pdf" });
      pdfShareSupport =
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [probe] });
    } catch {
      pdfShareSupport = false;
    }
  }
  return pdfShareSupport;
}

/**
 * One leg of the rail: the marker, the dashed line that reaches the next one,
 * and the field itself at full width.
 *
 * The line is anchored to the INPUT, never to the row -- 13px is half a marker,
 * 39px is half a marker plus the 26px that sits above the input's centre -- so
 * a label that wraps to two lines moves the field and the marker together and
 * the dashes still meet.
 */
function RailLeg({
  label, first, children,
}: {
  label: string;
  /** The first leg's line runs downward out of its marker; the second's runs
   *  upward into it, across the 12px gap between them. */
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`flex gap-[12px] ${first ? "" : "mt-[12px]"}`}>
      <div className="relative w-[26px] shrink-0">
        <span
          aria-hidden
          className={`absolute w-0 border-l-2 border-dashed ${
            first ? "bottom-0 h-[13px]" : "-top-[12px] bottom-[39px]"
          }`}
          style={{ left: "12px", borderColor: C.chevron }}
        />
        <span className="absolute bottom-[13px] left-0">
          <RailPin />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <SoftField label={label}>{children}</SoftField>
      </div>
    </div>
  );
}

type Project = {
  id: string;
  /** Whose document it is: the sender printed in its header and footer. */
  tenant_id: string;
  name: string;
  bestallare_address: string;
  bestallare_bolag: string;
  bestallare_orgnr: string;
};

/**
 * Generera Arbetsdagbok.
 *
 * The date range is chosen per export, because a project runs open-ended and
 * the admin logs it in slices. Generated ranges are remembered, so an overlap
 * is warned about -- a warning, not a block: re-issuing a document is
 * legitimate, it just must never happen unknowingly.
 *
 * The no-empty-cells rule is not decided here. Inserting the arbetsdagbok row
 * IS the generation and the database refuses it outright; what this screen
 * does first is ASK the database what is in the way, and open the bristsurvey
 * on the answer. Same source of truth, a different question -- working it out
 * in the browser would be a second opinion that could disagree with the only
 * one that matters.
 */
/** "adress", "adress och telefonnummer", "adress, kontaktperson och telefonnummer". */
function joinSv(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} och ${items[items.length - 1]}`;
}

function Arbetsdagbok() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [from, setFrom] = useState(addDays(stockholmToday(), -7));
  const [to, setTo] = useState(stockholmToday());
  const [overlap, setOverlap] = useState<string | null>(null);
  /**
   * What the COMPANY still lacks for its own footer (invariant 7): the fields
   * Företaget holds, named one by one. null until read. Asked as soon as a
   * project is chosen, so the admin is told before pressing anything, and told
   * only what is actually missing -- the old sentence listed all three
   * whatever was there.
   */
  const [companyMissing, setCompanyMissing] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payload, setPayload] = useState<DocPayload | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [gaps, setGaps] = useState<Gaps | null>(null);
  /**
   * The file the download produced, kept so Dela hands the system sheet the
   * SAME bytes rather than drawing a second copy of them -- and, the reason
   * it is a ref rather than a rebuild, so that nothing is awaited between the
   * tap and navigator.share(). iOS drops the user activation across an await
   * and refuses the share with no way to tell that apart from a real failure.
   */
  const shareFile = useRef<File | null>(null);
  // In the native shell: where the PDF was written, so Dela reopens the sheet
  // on the same file instead of building it again.
  const nativeUri = useRef<string | null>(null);

  // THE ADMIN GUIDE'S SANDBOX (lib/tour/sandbox.ts). While it runs this page
  // shows the sandbox's project with nothing missing and nothing documented
  // before, and reads none of it from the database; the guide catches
  // Generera Arbetsdagbok and shows the sandbox's document instead.
  const sandbox = useTourSandbox();
  useEffect(() => {
    if (!sandbox) return;
    const id = window.setTimeout(() => {
      setProjects([{ ...SANDBOX_PROJECT, tenant_id: "" }]);
      setProjectId(SANDBOX_PROJECT.id);
      setCompanyMissing([]);
      setOverlap(null);
    }, 0);
    return () => window.clearTimeout(id);
  }, [sandbox]);

  useEffect(() => {
    if (sandbox) return;
    getSupabase()
      .from("project")
      .select("id, tenant_id, name, bestallare_address, bestallare_bolag, bestallare_orgnr")
      .order("name")
      .then(({ data }) => {
        const rows = (data ?? []) as Project[];
        setProjects(rows);
        // The document lives inside the project (spec Section 1), so the admin
        // arrives here by pressing a project row and should not have to pick it
        // again. Read from location rather than useSearchParams: this is a
        // static export, and the value is only needed once, after mount.
        const asked = new URLSearchParams(window.location.search).get("projekt");
        if (asked && rows.some((r) => r.id === asked)) setProjectId(asked);
        else if (rows.length === 1) setProjectId(rows[0]!.id);
      });
  }, [sandbox]);

  useEffect(() => {
    if (sandbox) return;
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    let active = true;
    void (async () => {
      const { data } = await getSupabase()
        .from("tenant_branding")
        .select("address, contact_name, phone")
        .eq("tenant_id", project.tenant_id)
        .maybeSingle();
      if (!active) return;
      const missing: string[] = [];
      if (!data?.address?.trim()) missing.push("adress");
      if (!data?.contact_name?.trim()) missing.push("kontaktperson");
      if (!data?.phone?.trim()) missing.push("telefonnummer");
      setCompanyMissing(missing);
    })();
    return () => { active = false; };
  }, [projectId, projects, sandbox]);

  // Half-open [from, to+1). Invariant 9: adjacent documents abut without
  // overlapping by a day, and the picker stays inclusive for the human.
  const covered = `[${from},${addDays(to, 1)})`;

  useEffect(() => {
    if (!projectId || sandbox) return;
    let active = true;

    void (async () => {
      const { data } = await getSupabase()
        .from("arbetsdagbok")
        .select("covered")
        .eq("project_id", projectId);

      if (!active) return;
      const hit = (data ?? []).find((r) => {
        const m = /^\[(.+),(.+)\)$/.exec(String(r.covered));
        if (!m) return false;
        return m[1]! < addDays(to, 1) && from < m[2]!;
      });
      // covered is half-open, [from, to+1): the last day DOCUMENTED is the
      // day before its upper bound, and that is the one to name.
      const m = hit ? /^\[(.+),(.+)\)$/.exec(String(hit.covered)) : null;
      setOverlap(m ? `${svDate(m[1]!)} – ${svDate(addDays(m[2]!, -1))}` : null);
    })();

    return () => { active = false; };
  }, [projectId, from, to, sandbox]);

  /**
   * Stopped before generation, not after: the spec's warning is about what is
   * ABOUT to be booked, and a failed insert would already have been an attempt
   * to book it.
   */
  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const found = await fetchGaps(projectId, from, to);
      if (hasGaps(found)) { setGaps(found); setBusy(false); return; }
    } catch (e) {
      setError(fel(e, "Kunde inte läsa vad som saknas i perioden. Ladda om sidan, eller kontakta administratören."));
      setBusy(false);
      return;
    }
    await produce();
  }

  async function produce() {
    setBusy(true);
    setError(null);
    const sb = getSupabase();

    const project = projects.find((p) => p.id === projectId)!;

    // THE SENDER FIRST, THEN THE RECORD. The period used to be recorded as
    // documented before the company's details were read, so a read that
    // failed left a range marked done with no PDF behind it -- and the next
    // attempt opened on "Du har redan gjort en arbetsdagbok".
    let sender;
    try {
      sender = await loadSender(project.tenant_id);
    } catch (e) {
      setError(fel(e, "Företagets egna uppgifter kunde inte läsas. Ladda om sidan."));
      setBusy(false);
      return;
    }

    // The database is still the gate. If anything is missing this fails, and
    // the message says what.
    const { error: gErr } = await sb.from("arbetsdagbok").insert(derivesTenant({
      project_id: projectId,
      covered,
      generated_by: (await sb.auth.getUser()).data.user!.id,
    }));

    if (gErr) {
      setError(fel(gErr, "Arbetsdagboken kunde inte skapas. Kontakta administratören."));
      setBusy(false);
      return;
    }

    const { data: passes } = await sb
      .from("pass")
      .select("id, work_date, start_time, end_time")
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .gte("work_date", from)
      .lte("work_date", to)
      .order("work_date");

    const { data: assignments } = await sb
      .from("tilldelning")
      .select("pass_id, worker_id, confirmed_hours, clock_in, clock_out, source, own_start, own_end")
      .in("pass_id", (passes ?? []).map((p) => p.id))
      .is("released_at", null)
      .neq("source", "ledare");

    const { data: roster } = await sb.from("worker_roster").select("id, name");
    const names = new Map((roster ?? []).map((w) => [w.id, w.name ?? ""]));

    const { data: days } = await sb
      .from("project_day")
      .select("work_date, vad_vi_gjorde, confirmed_via")
      .eq("project_id", projectId)
      .gte("work_date", from)
      .lte("work_date", to);

    const gjorde = new Map((days ?? []).map((d) => [d.work_date, d.vad_vi_gjorde ?? ""]));
    // On a surveyed day the times printed are the ones that were REGISTERED --
    // the stamps where a worker made them, the planned span where they did not.
    // A leader-confirmed day prints the planned span, because a leader stood
    // behind those times; on a surveyed day nobody did.
    const surveyed = new Set(
      (days ?? []).filter((d) => d.confirmed_via === "bristsurvey").map((d) => d.work_date),
    );

    const byDate = new Map<string, DocDay>();
    for (const p of passes ?? []) {
      const day = byDate.get(p.work_date) ?? { date: p.work_date, rows: [] };
      for (const a of (assignments ?? []).filter((x) => x.pass_id === p.id)) {
        day.rows.push({
          arbetare: names.get(a.worker_id) ?? "",
          hours: String(a.confirmed_hours ?? "").replace(".", ","),
          // An auto-assigned arbetsledare's day is the workers' envelope, not
          // the times of whichever pass their row hangs on (Step 4b). The
          // document does not mark the row as different -- the customer is
          // buying hours on their site -- but the times have to be the ones
          // that person was actually there for.
          passTider:
            surveyed.has(p.work_date) && a.clock_in && a.clock_out
              ? `${stampToTime(a.clock_in)}–${stampToTime(a.clock_out)}`
              : a.source === "ledare" && a.own_start && a.own_end
                ? `${hhmm(a.own_start)}–${hhmm(a.own_end)}`
                : `${hhmm(p.start_time)}–${hhmm(p.end_time)}`,
          // Written once per day, repeated down every row of that day's table.
          vadViGjorde: gjorde.get(p.work_date) ?? "",
        });
      }
      byDate.set(p.work_date, day);
    }

    setPayload({
      cover: {
        adress: project.bestallare_address,
        bolag: project.bestallare_bolag,
        orgnr: project.bestallare_orgnr,
        project: project.name,
      },
      sender,
      days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    });
    tourSignal("arbetsdagbok-generated");
    setBusy(false);
  }

  /**
   * One tap, one file. The PDF is built here and handed to the browser as a
   * blob through an anchor with `download` -- no print dialog, because
   * window.print() cannot be told to save a file and always opens one.
   */
  async function download() {
    if (!payload) return;
    setDownloading(true);
    setError(null);
    try {
      const bytes = await buildArbetsdagbokPdf(payload);
      const name = arbetsdagbokFilename(from, to, payload.cover.project);
      // Uint8Array -> ArrayBuffer slice keeps TypeScript and the Blob
      // constructor agreed about the backing buffer.
      //
      // A File rather than a Blob, and ONE object for both routes: a File is
      // a Blob, so the anchor saves exactly the bytes the share sheet would
      // send and the two can never be different documents.
      const file = new File([bytes.slice().buffer as ArrayBuffer], name, {
        type: "application/pdf",
      });
      shareFile.current = file;

      // THE NATIVE APP CANNOT DOWNLOAD. Its WebView ignores <a download> on
      // a blob, so the file is written to the app's cache and the system
      // share sheet opens on it: Spara i Filer, Mail, AirDrop. The web below
      // is unchanged.
      if (isNative()) {
        const uri = await writeNativeFile(bytes, name);
        nativeUri.current = uri;
        setSaved(name);
        setDownloading(false);
        // The file exists whatever the sheet does; a failed sheet is said,
        // and Dela beside the file name tries again.
        await shareNativeFile(uri, name).catch((e) =>
          setError(fel(e, "PDF-filen kunde inte delas. Tryck på Dela för att försöka igen.")));
        return;
      }

      const href = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = href;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoked on the next tick: Safari needs the URL to still resolve when
      // the click is handled.
      setTimeout(() => URL.revokeObjectURL(href), 10000);
      setSaved(name);
    } catch (e) {
      setError(fel(e, "PDF-filen kunde inte skapas. Försök igen, eller kontakta administratören."));
    }
    setDownloading(false);
  }

  /**
   * Dela. Offered only once the file exists, which is also what makes it
   * safe: the bytes are already in hand, so the sheet opens inside the tap
   * that asked for it. Sharing is the platform's job from there -- e-post,
   * the bestallare's chat, whatever the handset has. The app has no channel
   * of its own and should not pretend to.
   */
  async function share() {
    setError(null);
    if (isNative()) {
      if (!nativeUri.current) return;
      try {
        await shareNativeFile(nativeUri.current, saved ?? "Arbetsdagbok");
      } catch (e) {
        setError(fel(e, "PDF-filen kunde inte delas. Försök igen."));
      }
      return;
    }
    const file = shareFile.current;
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: file.name });
    } catch (e) {
      // Changing your mind is not a failure. Reporting a dismissal as one
      // would make every closed sheet look like something broke.
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(fel(e, "PDF-filen kunde inte delas. Den är nedladdad och kan delas därifrån."));
    }
  }

  if (payload) {
    return (
      <>
        {/* The toolbar is the app; the sheet below it is the document. Only
            the toolbar gets the design language -- the preview must not drift
            from the PDF, which is the thing that actually leaves the building
            (CLAUDE.md, "The Arbetsdagbok has two renderers"). */}
        <div
          className="no-print mx-auto w-full max-w-[390px] px-4 pb-4 pt-[calc(16px+var(--page-top))]"
          style={{
            background: C.ground,
            color: C.ink,
            fontFamily: "var(--font-inter), system-ui, sans-serif",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {error && <div className="pb-[10px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}
          {/* The company has a logo and it could not be read: the name prints
              in its place, and that is said here rather than discovered by the
              customer. */}
          {payload.sender.logoFailed && (
            <div className="pb-[10px]">
              <SoftNotice tone="warn">
                Logotypen kunde inte läsas. Företagets namn står i dess ställe i dokumentet.
              </SoftNotice>
            </div>
          )}
          {/* Shown alongside an error rather than instead of it, now that the
              likeliest error is a share that failed: the file named here IS
              on the phone, and hiding that would answer "kunde inte delas"
              with a screen that no longer admits anything was downloaded. */}
          {saved && (
            <div className="flex items-center gap-[10px] pb-[10px]">
              <div className="min-w-0 flex-1">
                <SoftNotice tone="live">{isNative() ? "Skapad" : "Nedladdad"}: {saved}</SoftNotice>
              </div>
              {/* Beside the file it shares, at icon size. The document below
                  is what the screen is for, and a second full-width button
                  would argue with the one action above it. Nothing is offered
                  before the download, because there is nothing to send yet. */}
              {(isNative() || canSharePdf()) && (
                <IconButton label="Dela PDF" onClick={share}><ShareIcon /></IconButton>
              )}
            </div>
          )}
          <PrimaryButton onClick={download} disabled={downloading}>
            {downloading ? "Skapar PDF…" : "Ladda ner PDF"}
          </PrimaryButton>
          <div className="pt-[10px]">
            {/* The work ends at the file. Until it exists the second button is
                the way back to the picker; once it does, the admin is finished
                with this period and the way out is the one thing left to
                offer -- going back to re-generate a range already documented
                is what the overlap warning exists to discourage. */}
            {saved ? (
              <SecondaryButton href="/">Hem</SecondaryButton>
            ) : (
              <SecondaryButton onClick={() => setPayload(null)}>
                Tillbaka
              </SecondaryButton>
            )}
          </div>
        </div>
        <div data-selectable className="ad-doc mx-auto w-full max-w-[210mm] pb-[var(--sab)]">
          <ArbetsdagbokDocument payload={payload} />
        </div>
      </>
    );
  }

  return (
    <SoftScreen
      title="Skapa arbetsdagboken"
      back="/"
      subtitle="Kontrollera att perioden inte redan är dokumenterad."
    >
      {gaps && (
        <Bristsurvey
          gaps={gaps}
          from={from}
          to={to}
          onAbandon={() => setGaps(null)}
          onDone={() => { setGaps(null); void produce(); }}
        />
      )}

      {error && <div className="px-4 pb-[4px] pt-[10px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      <div className="px-4 pt-[14px]">
        <Card radius={16} pad="p-[18px]">
          <div className="mb-[14px]">
            <SoftField label="Projekt">
              <SoftSelect value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Välj…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </SoftSelect>
            </SoftField>
          </div>

          {/* From and to are one period, not two independent fields, so they are
              drawn as a route: two markers on one dashed line. Side by side
              they also broke the card -- a native date control keeps the width
              its own text needs and runs out of anything narrower (SoftInput),
              and half a phone is narrower. Down the rail each date gets the
              full width it wanted. */}
          <RailLeg label="Från och med" first>
            <SoftInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </RailLeg>
          <RailLeg label="Till och med">
            <SoftInput type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </RailLeg>
        </Card>
      </div>

      {/* The company's own details, named one by one, with the way to them.
          Before anything is pressed: the document cannot be made without
          them (invariant 7), so saying so after the press was too late. */}
      {companyMissing && companyMissing.length > 0 && (
        <div className="px-4 pt-[14px]" data-company-missing={companyMissing.join(",")}>
          <SoftNotice tone="stop">
            {`Företagets ${joinSv(companyMissing)} saknas. ${companyMissing.length === 1 ? "Det" : "De"} trycks på arbetsdagboken. `}
            <Link href="/foretag" className="font-bold underline">Fyll i under Företaget</Link>
          </SoftNotice>
        </div>
      )}

      {/* A warning, not a block. Re-issuing a document is legitimate -- it just
          must never happen unknowingly. And only when the document could
          actually be made: with the company's details missing it asked "Vill
          du gå vidare?" about something nobody could go on to, beside the
          message saying so. */}
      {overlap && !companyMissing?.length && (
        <div className="px-4 pt-[14px]">
          <SoftNotice tone="warn">
            Du har redan gjort en arbetsdagbok som dokumenterar {overlap}. Vill du gå vidare?
          </SoftNotice>
        </div>
      )}

      <div className="px-4 pt-[22px]">
        <PrimaryButton onClick={generate} disabled={busy || !projectId || to < from || Boolean(companyMissing?.length)}>
          {busy ? "Genererar…" : "Generera Arbetsdagbok"}
        </PrimaryButton>
      </div>
    </SoftScreen>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <Arbetsdagbok />
    </AuthGate>
  );
}

