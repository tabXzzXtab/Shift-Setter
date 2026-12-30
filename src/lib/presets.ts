/**
 * Inställningar's company-wide values: the three Lunch/Rast presets, the five
 * counts under Skiftfabrik's "Hur många arbetare?", and which of them is
 * pre-selected.
 *
 * STORAGE: public.bolag_settings, one row per company (20261128190000).
 * Everyone in the company reads it, only an admin writes it, and RLS keeps
 * each company to its own row. No row means the defaults below.
 *
 * These used to live in localStorage, so "Värdena gäller för hela bolaget" was
 * only true on one browser (waterboard QA, 2026-11-28). Old localStorage values
 * are ignored, not migrated: the database row is the only source.
 */
import { getSupabase } from "@/lib/supabase/client";
import { fel } from "@/lib/fel";

/** Break minutes, 1–240. */
export type Presets = [number, number, number];
export const DEFAULT_PRESETS: Presets = [15, 30, 45];

/** Worker counts, whole numbers 1–MAX_WORKERS, distinct and ascending. */
export type WorkerOptions = [number, number, number, number, number];
export const DEFAULT_WORKER_OPTIONS: WorkerOptions = [1, 2, 3, 4, 5];
/** One card per worker per day is drawn, so the ceiling is what a phone can scroll. */
export const MAX_WORKERS = 30;

export type CompanySettings = {
  presets: Presets;
  workerOptions: WorkerOptions;
  /** One of workerOptions, or null when nobody has chosen one. */
  defaultWorkers: number | null;
  /** Whole years recorded work is kept after the year it was done; then app.retention_run() deletes it. */
  workYears: number;
};

export const DEFAULT_SETTINGS: CompanySettings = {
  presets: [...DEFAULT_PRESETS],
  workerOptions: [...DEFAULT_WORKER_OPTIONS],
  defaultWorkers: null,
  workYears: 7,
};

/** The caller's company's row, or the defaults when there is none or it cannot be read. */
export async function loadCompanySettings(): Promise<CompanySettings> {
  const { data } = await getSupabase()
    .from("bolag_settings")
    .select("preset_1, preset_2, preset_3, workers_1, workers_2, workers_3, workers_4, workers_5, default_workers, work_years")
    .maybeSingle();
  if (!data) return { ...DEFAULT_SETTINGS, presets: [...DEFAULT_PRESETS], workerOptions: [...DEFAULT_WORKER_OPTIONS] };
  return {
    presets: [data.preset_1, data.preset_2, data.preset_3],
    workerOptions: [data.workers_1, data.workers_2, data.workers_3, data.workers_4, data.workers_5],
    defaultWorkers: data.default_workers,
    workYears: data.work_years,
  };
}

/**
 * Write some of the row. The company is never sent: tenant_id defaults to the
 * caller's company in the database, and RLS refuses anyone who is not its
 * admin. Returns a Swedish error, or null on success.
 */
async function write(fields: {
  preset_1?: number; preset_2?: number; preset_3?: number;
  workers_1?: number; workers_2?: number; workers_3?: number; workers_4?: number; workers_5?: number;
  default_workers?: number | null;
  work_years?: number;
}): Promise<string | null> {
  const { error } = await getSupabase()
    .from("bolag_settings")
    .upsert(fields, { onConflict: "tenant_id" });
  return error ? fel(error, "Inställningarna kunde inte sparas. Försök igen.") : null;
}

export function saveBreakPresets(p: Presets): Promise<string | null> {
  return write({ preset_1: p[0], preset_2: p[1], preset_3: p[2] });
}

/** The five counts and the default together: the database refuses a default that is not one of them. */
export function saveWorkerSettings(options: WorkerOptions, defaultWorkers: number | null): Promise<string | null> {
  return write({
    workers_1: options[0], workers_2: options[1], workers_3: options[2],
    workers_4: options[3], workers_5: options[4], default_workers: defaultWorkers,
  });
}

export const WORK_YEARS = [7, 8, 9, 10] as const;
export function saveWorkYears(years: number): Promise<string | null> {
  return write({ work_years: years });
}
