import { getSupabase } from "@/lib/supabase/client";
import { addDays, hhmm } from "@/lib/dates";

/**
 * The monthly hour log, from public.hour_log. The VIEW decides what each
 * reader gets: an admin everybody in the company, anybody else their own rows
 * with hours only on days that are filed (invariant 10). Nothing here masks.
 */
export type HourRow = {
  id: string;
  worker_id: string;
  worker_name: string;
  company: string;
  work_date: string;
  project_name: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  hours: number | null;
  filed: boolean;
  /** Admin only; null for everybody else. */
  stage: "leader_confirmed" | "admin_confirmed" | null;
};

/** The server hands out a thousand rows at a time. */
const PAGE = 1000;

export async function loadMonth(month: string, workerId?: string): Promise<HourRow[]> {
  const first = `${month}-01`;
  const next = `${addDays(first, 31).slice(0, 7)}-01`;
  const rows: HourRow[] = [];
  for (;;) {
    let q = getSupabase().from("hour_log").select("*")
      .gte("work_date", first).lt("work_date", next)
      .order("work_date").order("start_time").order("id")
      .range(rows.length, rows.length + PAGE - 1);
    if (workerId) q = q.eq("worker_id", workerId);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...(data as HourRow[]));
    if (data.length < PAGE) return rows;
  }
}

/** Counted in hundredths: 0,1 + 0,2 is 0,3 on a payslip. */
export function total(rows: HourRow[], keep: (r: HourRow) => boolean = () => true): number {
  return rows.reduce((sum, r) => sum + (r.hours !== null && keep(r) ? Math.round(r.hours * 100) : 0), 0) / 100;
}

export const comma = (n: number) => String(n).replace(".", ",");
export const span = (r: HourRow) => `${hhmm(r.start_time)}–${hhmm(r.end_time)}`;

/** The same word on the screen and in both files. */
export function status(r: HourRow, admin: boolean): string {
  if (r.hours === null) return "Ej fastställt";
  if (!admin) return "Fastställt";
  return r.stage === "admin_confirmed" ? "Godkänd av admin" : "Bekräftad av arbetsledare";
}

export function monthTitle(month: string): string {
  const t = new Intl.DateTimeFormat("sv-SE", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-01T12:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function filename(name: string, month: string, ext: "pdf" | "csv"): string {
  const slug = name.toLowerCase()
    .replace(/[åä]/g, "a").replace(/ö/g, "o").replace(/[éè]/g, "e")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "person";
  return `timmar-${month}-${slug}.${ext}`;
}

/**
 * Semicolons and a decimal comma, with a byte order mark: what a Swedish Excel
 * opens as columns, with å ä ö intact.
 */
export function hoursCsv(rows: HourRow[], admin: boolean): Uint8Array {
  const cell = (v: string) => {
    // A cell that starts with one of these is a formula to a spreadsheet.
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [
    ["Namn", "Datum", "Projekt", "Start", "Slut", "Rast (min)", "Timmar", "Status"],
    ...rows.map((r) => [
      r.worker_name, r.work_date, r.project_name, hhmm(r.start_time), hhmm(r.end_time),
      String(r.break_minutes), r.hours === null ? "" : comma(r.hours), status(r, admin),
    ]),
    ["Summa", "", "", "", "", "", comma(total(rows)), ""],
  ];
  return new TextEncoder().encode("\ufeff" + lines.map((l) => l.map(cell).join(";")).join("\r\n") + "\r\n");
}
