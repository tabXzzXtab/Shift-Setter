"use client";

import { useState } from "react";
import { C, Stepper } from "@/components/soft";
import { passHours } from "@/lib/hours";
import type { Presets } from "@/lib/presets";

export type PlannedHours = {
  /** Minutes. */
  breakMin: number;
  /** As the field shows it, "7,67". */
  hours: string;
  /** Somebody typed the figure, so the times no longer move it. */
  manual: boolean;
};

const LABEL = "mb-[6px] block text-[12px] font-bold uppercase";

/** The figure again after the times or the break moved. A manual one stays. */
export const withTimes = ({ breakMin, hours, manual }: PlannedHours, start: string, end: string): PlannedHours =>
  ({ breakMin, manual, hours: manual ? hours : passHours(start, end, breakMin) });

/**
 * Rast and Timmar for a pass, on every screen that plans one.
 *
 * THE HOURS FOLLOW THE TIMES (owner, 2026-12-28): start to end, less the break.
 * The database does the same sum (app.pass_hours), so a pass whose times are
 * moved anywhere else -- Stäng pågående pass, a leader's correction -- agrees
 * with what this shows. Typing another figure makes it a manual one, and the
 * line under the field says so, with the way back beside it.
 */
export function HoursField({
  start, end, value, onChange, presets, row,
}: {
  start: string;
  end: string;
  value: PlannedHours;
  onChange: (v: PlannedHours) => void;
  presets: Presets;
  /** "rad 1", where a screen has several of these. */
  row?: string;
}) {
  const following = passHours(start, end, value.breakMin);
  // A break that is no preset -- from an older pass, or changed settings -- is
  // still the one that counts, so it is still shown. The one the form opened
  // with stays a choice after it is taken off, or there is no way back to it.
  const [opened] = useState(value.breakMin);
  const breaks = [...new Set([...presets, opened, value.breakMin].filter((m) => m > 0))].sort((a, b) => a - b);
  const setBreak = (breakMin: number) =>
    onChange({ breakMin, manual: false, hours: passHours(start, end, breakMin) });

  return (
    <div data-hours-field>
      <div className="mb-[14px]">
        <span className={LABEL} style={{ letterSpacing: ".9px", color: C.text2 }}>Rast</span>
        <div className="flex gap-[6px]">
          {breaks.map((min) => {
            const active = value.breakMin === min && !value.manual;
            return (
              <button
                key={min}
                type="button"
                aria-pressed={active}
                aria-label={`${min} minuters rast${active ? ", aktiv" : ""}`}
                // Pressed again it is taken off: no break at all.
                onClick={() => setBreak(active ? 0 : min)}
                className="h-10 min-w-0 flex-1 whitespace-nowrap rounded-full text-[13px] font-bold transition-colors"
                style={{
                  background: active ? C.accent : C.panel2,
                  color: active ? C.onAccent : C.ink,
                  border: `1px solid ${active ? C.accent : C.border}`,
                }}
              >
                {min} min
              </button>
            );
          })}
        </div>
      </div>

      <span className={LABEL} style={{ letterSpacing: ".9px", color: C.text2 }}>Timmar</span>
      <Stepper
        label={row ? `Timmar på ${row}` : "Timmar"}
        decLabel={row ? `Färre timmar, ${row}` : "Färre timmar"}
        incLabel={row ? `Fler timmar, ${row}` : "Fler timmar"}
        step={0.25}
        min={0}
        max={24}
        unit="h"
        value={value.hours}
        onChange={(hours) => onChange({ ...value, hours, manual: hours !== following })}
      />
      <div
        data-hours-source={value.manual ? "manual" : "times"}
        className="mt-[6px] flex min-h-[24px] items-center justify-between gap-3 text-[13px] font-medium"
        style={{ color: C.text2 }}
      >
        {value.manual ? (
          <>
            <span><b style={{ color: C.ink }}>Manuellt värde.</b> Tiderna ger {following} h.</span>
            <button
              type="button"
              onClick={() => setBreak(value.breakMin)}
              className="-my-3 h-11 shrink-0 whitespace-nowrap font-bold"
              style={{ color: C.accentInk }}
            >
              Följ tiderna
            </button>
          </>
        ) : (
          <span>Följer tiderna, {value.breakMin > 0 ? `minus ${value.breakMin} min rast` : "utan rast"}.</span>
        )}
      </div>
    </div>
  );
}
