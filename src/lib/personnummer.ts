/**
 * A personnummer or samordningsnummer as the database keeps it
 * ("ÅÅÅÅMMDD-XXXX"), or null when it is not one.
 *
 * Ten digits are given their century: the latest that is not in the future,
 * and one earlier when the separator is the "+" of somebody who has turned 100.
 */
export function personnummer(typed: string, today = new Date()): string | null {
  const m = /^(\d{2})?(\d{2})(\d{2})(\d{2})([-+]?)(\d{4})$/.exec(typed.replace(/\s/g, ""));
  if (!m) return null;
  const [, cc, yy, mm, dd, sep, last] = m as unknown as [string, string | undefined, string, string, string, string, string];

  const sum = [...(yy + mm + dd + last)].reduce((acc, d, i) => {
    const n = Number(d) * (i % 2 ? 1 : 2);
    return acc + (n > 9 ? n - 9 : n);
  }, 0);
  if (sum % 10 !== 0) return null;

  const now = today.getFullYear();
  let year = Number((cc ?? String(now).slice(0, 2)) + yy);
  if (!cc && year > now) year -= 100;
  if (!cc && sep === "+") year -= 100;
  // A samordningsnummer has 60 added to the day.
  const day = Number(dd) > 60 ? Number(dd) - 60 : Number(dd);
  const date = new Date(Date.UTC(year, Number(mm) - 1, day));
  if (date.getUTCMonth() !== Number(mm) - 1 || date.getUTCDate() !== day || date > today) return null;
  return `${year}${mm}${dd}-${last}`;
}
