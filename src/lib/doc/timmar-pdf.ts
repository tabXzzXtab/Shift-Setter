import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { comma, monthTitle, span, status, total, type HourRow } from "@/lib/timmar";
import { winAnsi } from "./pdf";

/**
 * One person's month on paper: every shift, and the sum. Plain on purpose --
 * it is a basis for pay, not the Arbetsdagbok, and must not look like one.
 */
const MM = 2.834645669;
const W = 210 * MM, H = 297 * MM, X = 18 * MM, FLOOR = 22 * MM;
const INK = rgb(0.14, 0.09, 0.06), QUIET = rgb(0.42, 0.37, 0.33), RULE = rgb(0.85, 0.83, 0.8);
const COLS: [head: string, width: number, right?: boolean][] = [
  ["Datum", 24], ["Projekt", 54], ["Tid", 22], ["Rast", 16, true], ["Timmar", 18, true], ["Status", 40],
];

export async function buildHoursPdf(p: {
  company: string; name: string; month: string; rows: HourRow[]; admin: boolean;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Timmar ${p.month}`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page!: PDFPage;
  let y = 0;

  const text = (s: string, x: number, size: number, f: PDFFont = font, color = INK) =>
    page.drawText(winAnsi(s), { x, y, size, font: f, color });
  /** Cut to its column, with dots: a name that runs into the next cell is unreadable. */
  const fit = (s: string, w: number, f: PDFFont) => {
    let t = winAnsi(s);
    if (f.widthOfTextAtSize(t, 9) <= w) return t;
    while (t && f.widthOfTextAtSize(`${t}...`, 9) > w) t = t.slice(0, -1);
    return `${t}...`;
  };
  const row = (cells: string[], f: PDFFont, color = INK) => {
    let x = X;
    COLS.forEach(([, mm, right], i) => {
      const w = mm * MM - 6;
      const t = fit(cells[i] ?? "", w, f);
      text(t, right ? x + w - f.widthOfTextAtSize(t, 9) : x, 9, f, color);
      x += mm * MM;
    });
  };
  const rule = () => page.drawLine({
    start: { x: X, y: y - 6 }, end: { x: W - X, y: y - 6 }, thickness: 0.6, color: RULE,
  });
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - 24 * MM;
    text(`Timmar ${monthTitle(p.month).toLowerCase()}`, X, 18, bold);
    y -= 20; text(p.name, X, 12, bold);
    y -= 16; text(p.company, X, 10, font, QUIET);
    y -= 28; row(COLS.map(([h]) => h), bold, QUIET); rule();
    y -= 20;
  };

  newPage();
  for (const r of p.rows) {
    if (y < FLOOR + 30) newPage();
    row([
      r.work_date, r.project_name, span(r), `${r.break_minutes} min`,
      r.hours === null ? "" : comma(r.hours), status(r, p.admin),
    ], font);
    rule();
    y -= 20;
  }
  y -= 6;
  text(`Summa: ${comma(total(p.rows))} timmar`, X, 12, bold);
  const open = p.rows.filter((r) => r.hours === null).length;
  if (open) {
    y -= 16;
    text(`${open} pass är ej fastställda och ingår inte i summan.`, X, 9, font, QUIET);
  }
  const pages = doc.getPages();
  pages.forEach((pg, i) => { page = pg; y = 12 * MM; text(`Sida ${i + 1} av ${pages.length}`, X, 8, font, QUIET); });
  return doc.save();
}
