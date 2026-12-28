import { getSupabase } from "./supabase/client";
import { passEndAt } from "./dates";

export type PendingPass = {
  id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  planned_hours: number;
};

export type PendingDay = {
  project_id: string;
  project_name: string;
  /** The site. Bekräfta Pass prints it under the project name. */
  site_address: string;
  work_date: string;
  passes: PendingPass[];
  /** The admin's words, on a day he sent back. Null on a day never rejected. */
  rejection_note: string | null;
  /** What was written last time, so a correction is a correction. */
  vad_vi_gjorde: string;
};

/**
 * The days actually waiting on this arbetsledare, oldest first.
 *
 * ONE definition, used by both the landing page's widget and the Bekräfta Pass
 * page itself. A leader who is shown "3 dagar" and then finds two would stop
 * believing the number, and a preview that disagrees with the page it opens is
 * worse than no preview.
 *
 * A day is waiting when its last shift has ENDED and no confirmation sits on
 * it. Rejection needs no special case: the admin sending a day back removes
 * its confirmation, so it falls into this list on its own.
 *
 * A FLAGGED DAY IS NOT WAITING ON ANYONE HERE. Step 5c: a day that ran with a
 * worker covering, or with nobody, has no stage 1 claim in it to make -- not
 * by the project's other leaders and not by the one taken off it. Invariant
 * 4b's last line, and the database refuses such a confirmation outright; this
 * only keeps the queue from showing a day nobody can answer.
 *
 * A DAY WHOSE ARBETSLEDARE IS SOMEBODY ELSE IS NOT WAITING ON YOU. Invariant
 * 4b scopes confirmation to the day, not to the project: if the day has an
 * arbetsledare row, the person on it confirms it. After a swap (Step 5d) the
 * leader who left is still project_leader of the site and can still SEE its
 * shifts, so without this they would be offered a day the database would then
 * refuse them -- a queue that hands out work it knows will bounce.
 *
 * That last filter is the only scoping this function does itself, and it is
 * the queue agreeing with the boundary rather than being one.
 * app.tg_confirmation_guard() is what actually refuses the write, and the
 * SWAP.swapped_out_cannot_confirm control is what proves it. Everything else
 * here is RLS's: the pass policy limits rows to projects the caller leads or
 * days they hold, so an admin sees every project and an arbetare sees nothing.
 */
export async function pendingDays(): Promise<PendingDay[]> {
  const sb = getSupabase();

  /*
   * THE FK HINT IS NOT DECORATION. M1 gave every tenant-scoped table a second
   * foreign key to its parent -- `(project_id, tenant_id) references
   * project(id, tenant_id)` alongside the original `project_id references
   * project(id)` -- so that a row can never point at a project belonging to
   * another tenant. Two relationships between the same pair of tables is two
   * ways to embed, and PostgREST refuses to choose: `project(...)` answers
   * 300 Multiple Choices, which is not an error status the client treats as
   * one, so the request simply came back without rows and this queue reported
   * that it could not read the days.
   *
   * Naming the constraint says which of the two to join on. It is the plain
   * one; the composite exists to constrain writes, not to be travelled.
   * Removing the hint puts every arbetsledare back in front of "Kunde inte
   * läsa dagarna som väntar", so it stays until the tenant column stops
   * carrying its own foreign key.
   */
  // Three questions that do not need each other's answers, asked together.
  const [{ data: passes, error }, { data: days }, mine] = await Promise.all([
    sb.from("pass")
      .select("id, project_id, work_date, start_time, end_time, start_time_original, end_time_original, planned_hours, project!pass_project_id_fkey(name, site_address)")
      .is("deleted_at", null)
      .order("work_date"),
    sb.from("project_day")
      .select("project_id, work_date, confirmed_at, vad_vi_gjorde, rejected_at, rejection_note, flagged_as"),
    myWorkerId(),
  ]);

  if (error) throw new Error(error.message);

  const now = Date.now();
  // THE PLANNED END, as tg_confirmation_guard measures it. Filtering on the
  // edited end made a day the leader had just corrected to 12:30 vanish from
  // the queue until 12:30 -- the other half of the lockout (20261006120000).
  const ended = (passes ?? []).filter(
    (p) => passEndAt(p.work_date, p.start_time_original, p.end_time_original).getTime() <= now,
  );
  if (ended.length === 0) return [];

  const done = new Set(
    (days ?? [])
      .filter((d) => d.confirmed_at || d.flagged_as)
      .map((d) => `${d.project_id}|${d.work_date}`),
  );
  const record = new Map((days ?? []).map((d) => [`${d.project_id}|${d.work_date}`, d]));

  const unconfirmed = ended.filter((p) => !done.has(`${p.project_id}|${p.work_date}`));
  const open = await onlyMine(unconfirmed, mine);

  // Grouped by project and date: one day is one confirmation, however many
  // shifts ran on it.
  const byDay = new Map<string, PendingDay>();
  for (const p of open) {
    const key = `${p.project_id}|${p.work_date}`;
    if (!byDay.has(key)) {
      const r = record.get(key);
      byDay.set(key, {
        project_id: p.project_id,
        project_name: (p.project as { name: string } | null)?.name ?? "Projekt",
        site_address: (p.project as { site_address: string } | null)?.site_address ?? "",
        work_date: p.work_date,
        passes: [],
        rejection_note: r?.rejected_at ? (r.rejection_note ?? null) : null,
        vad_vi_gjorde: r?.vad_vi_gjorde ?? "",
      });
    }
    byDay.get(key)!.passes.push({
      id: p.id,
      work_date: p.work_date,
      start_time: p.start_time,
      end_time: p.end_time,
      planned_hours: Number(p.planned_hours),
    });
  }

  // Oldest first, then whichever project comes first on that date.
  return [...byDay.values()].sort(
    (a, b) =>
      a.work_date.localeCompare(b.work_date) || a.project_id.localeCompare(b.project_id),
  );
}

export type PendingSummary = {
  /** project|date, the same key the rest of the app groups a day under. */
  key: string;
  project_id: string;
  project_name: string;
  work_date: string;
  /** Everyone still assigned that day, in Swedish collation. */
  workers: string[];
  /** Planned hours over the whole day, before anybody confirms a figure. */
  hours: number;
};

/**
 * The waiting days with the crew named, for anything that only PREVIEWS them.
 *
 * Two screens show this list -- the landing widget and Bekräftelser' "Att
 * bekräfta" tab -- and they must not be able to disagree about it, which is
 * the same reason pendingDays() itself exists. `limit` trims the list after it
 * is built, so the widget's three are the first three of the page's list and
 * never a differently-ordered three.
 *
 * The names are read here rather than in the caller because they are the only
 * reason a preview needs a second round trip at all.
 */
export async function pendingSummaries(limit?: number): Promise<PendingSummary[]> {
  const days = await pendingDays();
  const shown = limit === undefined ? days : days.slice(0, limit);
  if (shown.length === 0) return [];

  const sb = getSupabase();
  const passIds = shown.flatMap((d) => d.passes.map((p) => p.id));

  const [{ data: assignments }, { data: roster }] = await Promise.all([
    sb.from("tilldelning")
      .select("pass_id, worker_id")
      .in("pass_id", passIds)
      .is("released_at", null)
      .is("cancelled_at", null),
    sb.from("worker_name").select("id, name"),
  ]);

  const names = new Map((roster ?? []).map((w) => [w.id, w.name ?? ""]));

  return shown.map((d) => {
    const ids = new Set(d.passes.map((p) => p.id));
    const here = (assignments ?? []).filter((a) => ids.has(a.pass_id));
    return {
      key: `${d.project_id}|${d.work_date}`,
      project_id: d.project_id,
      project_name: d.project_name,
      work_date: d.work_date,
      workers: [...new Set(here.map((a) => names.get(a.worker_id) ?? "Okänd"))]
        .sort((a, b) => a.localeCompare(b, "sv")),
      hours: d.passes.reduce((s, p) => s + p.planned_hours, 0),
    };
  });
}

async function myWorkerId(): Promise<string | null> {
  const sb = getSupabase();
  // The id in the session on this device; what it may read is the database's call.
  const { data } = await sb.auth.getSession();
  const { data: me } = await sb
    .from("account_directory")
    .select("worker_id")
    .eq("id", data.session?.user.id ?? "")
    .maybeSingle();
  return me?.worker_id ?? null;
}

/**
 * Drop the days somebody else is standing on.
 *
 * A day with no arbetsledare row at all stays -- that is invariant 4b's other
 * branch, where there is nobody to point at and membership is the only claim
 * available, and it is how a day whose leaders were all committed elsewhere
 * stays confirmable.
 */
async function onlyMine<T extends { project_id: string; work_date: string }>(
  days: T[],
  mine: string | null,
): Promise<T[]> {
  if (days.length === 0) return days;
  const sb = getSupabase();

  const { data: leaders } = await sb
    .from("tilldelning")
    .select("project_id, work_date, worker_id")
    .eq("source", "ledare")
    .is("released_at", null)
    .is("cancelled_at", null)
    .in("work_date", [...new Set(days.map((d) => d.work_date))]);

  const led = new Set<string>();
  const held = new Set<string>();
  for (const t of leaders ?? []) {
    const key = `${t.project_id}|${t.work_date}`;
    led.add(key);
    if (mine && t.worker_id === mine) held.add(key);
  }

  return days.filter((d) => {
    const key = `${d.project_id}|${d.work_date}`;
    return !led.has(key) || held.has(key);
  });
}

