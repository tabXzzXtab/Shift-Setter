/**
 * An auto-assigned arbetsledare's hours on Bekräfta, before anybody touched them.
 *
 *   (end - start) - 30 minutes
 *
 * This is a PREFILL, not a derivation. Invariant 1 says nothing derives hours
 * from the span, and for hours somebody is PAID that still holds: this number
 * is put in front of a human who must accept or correct it, and nothing
 * recomputes it afterwards. A pass's PLANNED hours are another matter, and
 * follow its times: passHours() below (owner, 2026-12-28).
 *
 * AN AUTO-ASSIGNED ARBETSLEDARE GETS THE SAME (owner, 2026-10-06). Their
 * prefill on Bekräfta is the workers' envelope minus the same half hour --
 * "lunch comes off the envelope like anyone else's". It used to be the whole
 * envelope, on the reading that the break was theirs to subtract; in testing
 * that gave Lars 0,75 h for a 45-minute envelope where 0,25 was right.
 *
 * Thirty minutes because that is the ordinary unpaid break. Where the real
 * break is longer -- and it often is -- the leader types the real number, which
 * is exactly why the field stays editable and independent of the two times.
 */
export function defaultHours(start: string, end: string, lunchMin = 30): string {
  return format(minutesBetween(start, end) - lunchMin);
}

/**
 * A pass's planned hours: start to end less the break, "7,67". The same sum as
 * app.pass_hours() in the database, which has the last word; this is so the
 * field shows it before it is saved. A pass no longer than its break ended
 * before the break was taken.
 */
export function passHours(start: string, end: string, breakMin: number): string {
  const span = minutesBetween(start, end);
  return format(span > breakMin ? span - breakMin : span);
}

function minutesBetween(start: string, end: string): number {
  const toMinutes = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };

  const s = toMinutes(start);
  const e = toMinutes(end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return NaN;

  // An end at or before the start crosses midnight -- night shifts are real
  // here, and 22:00-06:00 is eight hours, not minus sixteen.
  return (e <= s ? e + 24 * 60 : e) - s;
}

function format(minutes: number): string {
  if (!Number.isFinite(minutes)) return "";
  const hours = Math.round((Math.max(0, minutes) / 60) * 100) / 100;

  // Swedish decimal comma, and no trailing ",0" on a whole number.
  return Number.isInteger(hours) ? String(hours) : String(hours).replace(".", ",");
}

