"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import {
  C, Card, ChevronRight, PrimaryButton, SecondaryButton, SectionLabel, SHADOW, SoftInput,
  SoftNotice, SoftScreen, SoftToast,
} from "@/components/soft";
import {
  DEFAULT_PRESETS, DEFAULT_WORKER_OPTIONS, loadCompanySettings, MAX_WORKERS,
  saveBreakPresets, saveWorkerSettings, saveWorkYears, WORK_YEARS, type Presets, type WorkerOptions,
} from "@/lib/presets";
import { tapLight } from "@/lib/haptics";
import { useTourReplay } from "@/components/tour/tour-provider";
import { PolicyLink } from "@/components/policy-link";

/**
 * Inställningar — the company's settings hub.
 *
 * Sections:
 *   1. Lunch & Rast — the three break-duration presets shown on shift creation.
 *   2. Antal arbetare — the five counts Skiftfabrik offers, and which is pre-selected.
 *   3. Företaget — link to the company's document details (address etc.).
 *   4. Sparade uppgifter — how many years recorded work is kept.
 *   5. Guide — replay the first-launch tour.
 *
 * 1 and 2 are one row per company in public.bolag_settings, read by everyone
 * in it and written only by its admin (RLS). They used to be localStorage, so
 * "Värdena gäller för hela bolaget" held on one browser only (QA 2026-11-28).
 *
 * "Alla Konton" moved to /konton; this URL is now the settings hub,
 * matching the Inställningar entry that replaced Guide in every home menu.
 */
/** Typed values that differ from the saved ones; "15" typed back over 15 is no change. */
function differs(typed: readonly string[], saved: readonly number[]) {
  return typed.some((v, i) => v.trim() === "" || Number(v) !== saved[i]);
}

/**
 * White and resting while there is nothing to save, orange once there is
 * (owner, 2026-12-29).
 */
function SaveButton({ changed, busy, onClick, children }: {
  changed: boolean;
  busy: boolean;
  onClick: () => void;
  children: string;
}) {
  return changed
    ? <PrimaryButton onClick={onClick} disabled={busy}>{busy ? "Sparar…" : children}</PrimaryButton>
    : <SecondaryButton disabled>{children}</SecondaryButton>;
}

function Installningar() {
  const replay = useTourReplay();
  /** The row has been read; nothing saves before it has, so a save never overwrites unseen values. */
  const [loaded, setLoaded] = useState(false);
  const [inputs, setInputs] = useState<[string, string, string]>(
    DEFAULT_PRESETS.map(String) as [string, string, string],
  );
  const [savedPresets, setSavedPresets] = useState<Presets>([...DEFAULT_PRESETS]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Skiftfabrik's starting worker count; null until someone picks one. */
  const [defaultWorkers, setDefaultWorkers] = useState<number | null>(null);
  /** The five counts Skiftfabrik offers: saved, and as being typed. */
  const [workerOptions, setWorkerOptions] = useState<WorkerOptions>([...DEFAULT_WORKER_OPTIONS]);
  const [optionInputs, setOptionInputs] = useState<string[]>(DEFAULT_WORKER_OPTIONS.map(String));
  const [optionError, setOptionError] = useState<string | null>(null);
  const [workYears, setWorkYears] = useState(7);
  const [yearsError, setYearsError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const s = await loadCompanySettings();
      if (!live) return;
      setInputs(s.presets.map(String) as [string, string, string]);
      setSavedPresets(s.presets);
      setWorkerOptions(s.workerOptions);
      setOptionInputs(s.workerOptions.map(String));
      setDefaultWorkers(s.defaultWorkers);
      setWorkYears(s.workYears);
      setLoaded(true);
    })();
    return () => { live = false; };
  }, []);

  function handleInput(i: 0 | 1 | 2, v: string) {
    setInputs((prev) => {
      const next = [...prev] as [string, string, string];
      next[i] = v;
      return next;
    });
  }

  async function handleSave() {
    const parsed = inputs.map((s) => {
      const n = parseInt(s, 10);
      return Number.isFinite(n) && n > 0 && n <= 240 ? n : NaN;
    });
    if (parsed.some(Number.isNaN)) {
      setError("Ange hela minuter mellan 1 och 240 för varje preset.");
      return;
    }
    setError(null);
    setBusy(true);
    const err = await saveBreakPresets(parsed as unknown as Presets);
    setBusy(false);
    if (err) { setError(err); return; }
    setSavedPresets(parsed as unknown as Presets);
    // Shown as saved, unless somebody typed on while it was saving.
    setInputs((now) => (now === inputs ? parsed.map(String) as [string, string, string] : now));
    setSaved("Preseter sparade.");
  }

  async function handleSaveOptions() {
    const parsed = optionInputs.map((s) => {
      const n = Number(s.trim());
      return Number.isInteger(n) && n >= 1 && n <= MAX_WORKERS ? n : NaN;
    });
    if (parsed.some(Number.isNaN)) {
      setOptionError(`Ange hela antal mellan 1 och ${MAX_WORKERS} för varje val.`);
      return;
    }
    if (new Set(parsed).size !== parsed.length) {
      setOptionError("Två val har samma antal. Ge varje val ett eget antal.");
      return;
    }
    setOptionError(null);
    const next = [...parsed].sort((a, b) => a - b) as WorkerOptions;
    // A default that is no longer one of the options would pre-select a
    // button that does not exist, so it goes with the option it named.
    const keep = defaultWorkers !== null && next.includes(defaultWorkers) ? defaultWorkers : null;
    setBusy(true);
    const err = await saveWorkerSettings(next, keep);
    setBusy(false);
    if (err) { setOptionError(err); return; }
    setWorkerOptions(next);
    setOptionInputs(next.map(String));
    setDefaultWorkers(keep);
    setSaved("Antal sparade.");
  }

  async function chooseDefault(n: number) {
    // Shown at once, and put back if the database says no.
    const before = defaultWorkers;
    tapLight();
    setDefaultWorkers(n);
    setOptionError(null);
    setBusy(true);
    const err = await saveWorkerSettings(workerOptions, n);
    setBusy(false);
    if (err) { setDefaultWorkers(before); setOptionError(err); return; }
    setSaved(`Standard antal arbetare: ${n} st.`);
  }

  async function chooseYears(n: number) {
    const before = workYears;
    tapLight();
    setWorkYears(n);
    setYearsError(null);
    setBusy(true);
    const err = await saveWorkYears(n);
    setBusy(false);
    if (err) { setWorkYears(before); setYearsError(err); return; }
    setSaved(`Arbete sparas i ${n} år.`);
  }

  return (
    <SoftScreen title="Inställningar" back="/">
      <SoftToast message={saved} onDone={() => setSaved(null)} />

      {/* ---- 1. Lunch & Rast presets ---- */}
      <div className="px-4 pb-[14px] pt-[2px]">
        <SectionLabel>Lunch & Rast</SectionLabel>
        <Card radius={16} pad="p-[18px]">
          <p className="mb-[16px] text-[14px] font-medium" style={{ color: C.text2 }}>
            Tre knappar visas vid passskapande. Tryck en knapp för att dra av den
            break-längden från timfältet. Värdena gäller för hela bolaget.
          </p>

          {error && (
            <div className="mb-[14px]">
              <SoftNotice tone="stop">{error}</SoftNotice>
            </div>
          )}

          <div className="flex flex-col gap-[12px]">
            {(["Preset 1", "Preset 2", "Preset 3"] as const).map((label, i) => (
              <div key={i} className="flex items-center gap-[12px]">
                <span
                  className="w-[64px] shrink-0 text-[14px] font-semibold"
                  style={{ color: C.text2 }}
                >
                  {label}
                </span>
                <div className="flex flex-1 items-center gap-[8px]">
                  <SoftInput
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={240}
                    value={inputs[i as 0 | 1 | 2]}
                    onChange={(e) => handleInput(i as 0 | 1 | 2, e.target.value)}
                    aria-label={`${label} minuter`}
                  />
                  <span className="shrink-0 text-[14px] font-medium" style={{ color: C.text2 }}>
                    min
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-[18px]">
            <SaveButton changed={loaded && differs(inputs, savedPresets)} busy={busy} onClick={() => void handleSave()}>
              Spara Rast Förslag
            </SaveButton>
          </div>
        </Card>
      </div>

      {/* ---- Antal arbetare ----
          The five counts are typed and saved like the break presets, with their
          own Spara. The default under them is still saved on the tap. */}
      <div className="px-4 pb-[14px]">
        <SectionLabel>Antal arbetare</SectionLabel>
        <Card radius={16} pad="p-[18px]">
          <p className="mb-[16px] text-[14px] font-medium" style={{ color: C.text2 }}>
            Fem knappar visas under &quot;Hur många arbetare?&quot; i Skiftfabriken.
            Värdena gäller för hela bolaget.
          </p>

          {optionError && (
            <div className="mb-[14px]">
              <SoftNotice tone="stop">{optionError}</SoftNotice>
            </div>
          )}

          <div className="flex flex-col gap-[12px]">
            {optionInputs.map((v, i) => (
              <div key={i} className="flex items-center gap-[12px]">
                <span className="w-[64px] shrink-0 text-[14px] font-semibold" style={{ color: C.text2 }}>
                  Val {i + 1}
                </span>
                <div className="flex flex-1 items-center gap-[8px]">
                  <SoftInput
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_WORKERS}
                    value={v}
                    onChange={(e) =>
                      setOptionInputs((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))
                    }
                    aria-label={`Val ${i + 1} antal arbetare`}
                  />
                  <span className="shrink-0 text-[14px] font-medium" style={{ color: C.text2 }}>
                    st
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-[18px]">
            <SaveButton changed={loaded && differs(optionInputs, workerOptions)} busy={busy} onClick={() => void handleSaveOptions()}>
              Spara antal
            </SaveButton>
          </div>

          <div
            className="mb-[10px] mt-[22px] text-[12px] font-bold uppercase"
            style={{ letterSpacing: ".9px", color: C.text2 }}
          >
            Förvalt i Skiftfabriken
          </div>
          <div className="flex gap-[8px]">
            {workerOptions.map((n) => {
              const active = defaultWorkers === n;
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={active}
                  disabled={busy || !loaded}
                  onClick={() => void chooseDefault(n)}
                  className="flex-1 rounded-full py-[10px] text-[15px] font-bold transition-colors disabled:opacity-40"
                  style={{
                    background: active ? C.accent : C.panel2,
                    color: active ? C.onAccent : C.ink,
                    border: `1px solid ${active ? C.accent : C.border}`,
                  }}
                >
                  {n} st
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      {/* ---- 2. Företaget ---- */}
      <div className="px-4 pb-[14px]">
        <SectionLabel>Företaget</SectionLabel>
        <div
          className="overflow-hidden rounded-[14px]"
          style={{ background: C.surface, boxShadow: SHADOW.group }}
        >
          <Link
            href="/foretag"
            className="flex h-[60px] items-center justify-between px-[18px] hover:bg-[#f4f3f0]"
            style={{ color: C.ink }}
          >
            <span className="text-[16px] font-bold" style={{ letterSpacing: "-.2px" }}>
              Företagets uppgifter
            </span>
            <ChevronRight />
          </Link>
          <div className="mx-[18px] h-px" style={{ background: C.hairline }} />
          <Link
            href="/konton"
            className="flex h-[60px] items-center justify-between px-[18px] hover:bg-[#f4f3f0]"
            style={{ color: C.ink }}
          >
            <span className="text-[16px] font-bold" style={{ letterSpacing: "-.2px" }}>
              Alla Konton
            </span>
            <ChevronRight />
          </Link>
        </div>
      </div>

      {/* ---- Sparade uppgifter ---- */}
      <div className="px-4 pb-[14px]">
        <SectionLabel>Sparade uppgifter</SectionLabel>
        <Card radius={16} pad="p-[18px]">
          <p className="mb-[16px] text-[14px] font-medium" style={{ color: C.text2 }}>
            Pass, timmar och arbetsdagböcker sparas så här länge efter årets slut och raderas
            sedan automatiskt. Bokföringslagen kräver 7 år. Välj 8 om ni har brutet räkenskapsår.
          </p>
          {yearsError && <div className="mb-[14px]"><SoftNotice tone="stop">{yearsError}</SoftNotice></div>}
          <div className="flex gap-[8px]" role="group" aria-label="Antal år arbetet sparas">
            {WORK_YEARS.map((n) => {
              const active = loaded && workYears === n;
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={active}
                  disabled={busy || !loaded}
                  onClick={() => void chooseYears(n)}
                  className="flex-1 rounded-full py-[10px] text-[15px] font-bold transition-colors disabled:opacity-40"
                  style={{
                    background: active ? C.accent : C.panel2,
                    color: active ? C.onAccent : C.ink,
                    border: `1px solid ${active ? C.accent : C.border}`,
                  }}
                >
                  {n} år
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      {/* ---- 3. Guide ---- */}
      {replay && (
        <div className="px-4 pb-[14px]">
          <SectionLabel>Guide</SectionLabel>
          <div
            className="overflow-hidden rounded-[14px]"
            style={{ background: C.surface, boxShadow: SHADOW.group }}
          >
            <button
              type="button"
              onClick={replay}
              className="flex h-[60px] w-full items-center justify-between px-[18px] text-left hover:bg-[#f4f3f0]"
              style={{ color: C.ink }}
            >
              <span className="text-[16px] font-bold" style={{ letterSpacing: "-.2px" }}>
                Starta guiden igen
              </span>
              <ChevronRight />
            </button>
          </div>
        </div>
      )}
      <PolicyLink />
    </SoftScreen>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <Installningar />
    </AuthGate>
  );
}
