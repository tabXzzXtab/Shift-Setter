#!/usr/bin/env node
/**
 * Timmar, end to end. Writes nothing.
 *
 *   The admin's half reads Stresstest AB's own month: every total on the screen
 *   is compared with a sum made here from the tables, and both files are saved
 *   and read back.
 *   The worker's half runs the real screen against ANSWERED rows, because a
 *   filed day cannot be taken away again afterwards. What the database gives a
 *   worker is LOG.* in supabase/tests/suite.sql.
 *
 *   BASE_URL=http://localhost:4173 SIZE=island|notch|web node scripts/walkthrough-timmar.mjs
 */
import { webkit } from "playwright";
import pg from "pg";
import { mkdirSync, readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { connectionString, required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SIZE = process.env.SIZE ?? "island";
const VIEW = { island: [393, 852], notch: [375, 812], web: [1280, 800] }[SIZE];
mkdirSync("artifacts/timmar", { recursive: true });
const EMAIL = required("STRESS_ADMIN_EMAIL"), PASSWORD = required("STRESS_ADMIN_PASSWORD");

let step = 0;
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
  console.log(`  ${String(++step).padStart(2, "0")}. ${what}`);
};
const comma = (n) => String(Number(n)).replace(".", ",");

const db = new pg.Client({ connectionString: connectionString(), ssl: { rejectUnauthorized: false } });
await db.connect();
// Summed from the tables, not from the view the screen reads.
const WORKED = `from public.tilldelning t
  join public.pass p on p.id = t.pass_id and p.deleted_at is null
  join public.project pr on pr.id = p.project_id and pr.deleted_at is null
  left join public.project_day pd on pd.project_id = p.project_id and pd.work_date = p.work_date
  where t.tenant_id = (select a.tenant_id from public.account a join auth.users u on u.id = a.id where u.email = $1)
    and t.released_at is null and (t.cancelled_at is null or t.confirmed_hours > 0)
    and app.pass_start_at(p.work_date, p.start_time) <= now()`;
const months = (await db.query(`select to_char(p.work_date, 'YYYY-MM') m, count(*)::int n,
    coalesce(sum(t.confirmed_hours) filter (where pd.stage is not null), 0)::float h ${WORKED} group by 1 order by h desc, n desc limit 1`, [EMAIL])).rows;
const month = months[0];
const top = month && (await db.query(`select t.worker_id id, count(*)::int n, count(distinct p.work_date)::int days,
    coalesce(sum(t.confirmed_hours) filter (where pd.stage is not null), 0)::float h ${WORKED}
    and to_char(p.work_date, 'YYYY-MM') = $2 group by 1 order by h desc, n desc limit 1`, [EMAIL, month.m])).rows[0];
const people = month && (await db.query(`select count(distinct t.worker_id)::int n ${WORKED} and to_char(p.work_date, 'YYYY-MM') = $2`, [EMAIL, month.m])).rows[0].n;
await db.end();

const browser = await webkit.launch();
async function signIn(before) {
  const ctx = await browser.newContext({
    viewport: { width: VIEW[0], height: VIEW[1] }, deviceScaleFactor: 2, hasTouch: SIZE !== "web",
    locale: "sv-SE", timezoneId: "Europe/Stockholm", acceptDownloads: true,
  });
  await ctx.addInitScript(() => { /* the tour covers the screen on a new device */
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) { return k.startsWith("onboarding_complete_") ? "1" : get.call(this, k); };
  });
  const page = await ctx.newPage();
  if (before) await before(page);
  await page.goto(`${BASE}/login/`, { waitUntil: "networkidle" });
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Logga in" }).click();
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 20000 });
  page.shot = (n) => page.screenshot({ path: `artifacts/timmar/${SIZE}-${n}.png`, fullPage: true });
  page.total = async () => (await page.locator("[data-total]").innerText()).split("\n")[0].replace(/\s*h$/, "");
  page.fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  return page;
}
const save = async (page, name) => {
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.getByRole("button", { name, exact: true }).click()]);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
};

let failed = null;
try {
  console.log(`\nTimmar at ${BASE}, ${SIZE}\n`);
  ok(month && top, `Stresstest AB has worked days to read (${month?.m}: ${month?.n})`);

  // ---- the admin, against the real month ------------------------------------
  const admin = await signIn();
  await admin.goto(`${BASE}/timmar/?manad=${month.m}`, { waitUntil: "networkidle" });
  await admin.locator("[data-person]").first().waitFor({ timeout: 20000 });
  ok(await admin.locator("[data-person]").count() === people, `the overview lists all ${people} who worked`);
  ok(await admin.total() === comma(month.h), `and the month adds up to ${comma(month.h)} h`);
  ok(await admin.fits(), "nothing is wider than the screen");
  await admin.shot("1-oversikt");
  await admin.locator(`[data-person="${top.id}"]`).click();
  await admin.locator("[data-day]").first().waitFor({ timeout: 20000 });
  ok(await admin.total() === comma(top.h) && await admin.locator("[data-day]").count() === top.days,
    `one person: ${top.days} days, ${comma(top.h)} h`);
  await admin.shot("2-person");

  const csv = await save(admin, "Spara CSV");
  const lines = csv.bytes.toString("utf8").trimEnd().split("\r\n");
  ok(csv.name.startsWith(`timmar-${month.m}-`) && csv.name.endsWith(".csv") && lines[0].charCodeAt(0) === 0xfeff
    && lines.length === top.n + 2 && lines.at(-1).includes(`"${comma(top.h)}"`), `the CSV holds ${top.n} rows and the same sum`);
  const pdf = await save(admin, "Spara PDF");
  ok(pdf.name.endsWith(".pdf") && (await PDFDocument.load(pdf.bytes)).getPageCount() >= 1, "the PDF opens");
  (await import("node:fs")).writeFileSync(`artifacts/timmar/${SIZE}.pdf`, pdf.bytes);

  await admin.getByRole("button", { name: "Föregående månad" }).click();
  await admin.waitForFunction((m) => document.querySelector("[data-month]")?.dataset.month < m, month.m);
  ok(admin.url().includes(`person=${top.id}`), "another month stays on the same person");
  await admin.getByRole("link", { name: "Tillbaka" }).click();
  await admin.waitForURL((u) => !u.search.includes("person="));
  ok(!admin.url().includes(`manad=${month.m}`) && admin.url().includes("manad="), "and back lands on the month that was being read");

  // ---- a worker, against answered rows ---------------------------------------
  const asWorker = async (page) => {
    await page.route(/\/rest\/v1\/account_directory\?/, async (r) => {
      if (r.request().method() === "OPTIONS") return r.continue();
      const res = await r.fetch();
      const body = await res.json();
      const one = (a) => ({ ...a, role: "arbetare" });
      return r.fulfill({ response: res, json: Array.isArray(body) ? body.map(one) : one(body) });
    });
    const row = (id, d, hours) => ({
      id, worker_id: "w", worker_name: "Kim Kvist", company: "Stresstest AB", work_date: `2026-11-${d}`, project_id: "p",
      project_name: "Kv. Björken med ett långt namn på projektet", start_time: "07:00:00", end_time: "16:00:00",
      break_minutes: 60, hours, filed: hours !== null, stage: null,
    });
    await page.route(/\/rest\/v1\/hour_log\?/, (r) => (r.request().method() === "OPTIONS" ? r.continue()
      : r.fulfill({ json: r.request().url().includes("2026-11-01") ? [row("a", "02", 8), row("b", "03", 7.67), row("c", "04", null)] : [],
        headers: { "access-control-allow-origin": "*" } })));
  };
  const worker = await signIn(asWorker);
  await worker.goto(`${BASE}/timmar/?manad=2026-11`, { waitUntil: "networkidle" });
  await worker.locator("[data-day]").first().waitFor({ timeout: 20000 });
  ok(await worker.total() === "15,67", "the worker's total is the filed days and nothing else");
  const last = worker.locator("[data-day]").last();
  ok((await last.locator("[data-hours]").innerText()) === "Ej fastställt" && !/\d+ h/.test(await last.innerText()),
    "a day not filed says so and carries no number");
  ok(!/Godkänd|Bekräftad/.test(await worker.locator("main").innerText()), "and no stage is shown to them");
  ok(await worker.fits(), "nothing is wider than the screen");
  await worker.shot("3-arbetare");
  const own = await save(worker, "Spara CSV");
  ok(own.bytes.toString("utf8").includes('"Ej fastställt"') && own.bytes.toString("utf8").includes('"15,67"'), "the worker's file says the same");
  await worker.getByRole("button", { name: "Nästa månad" }).click();
  await worker.getByText("Inga pass den här månaden").waitFor({ timeout: 20000 });
  ok(true, "an empty month says it is empty");
} catch (e) {
  failed = e;
} finally {
  await browser.close();
}
if (failed) { console.error(`\nFAILED: ${failed.message}\n`); process.exit(1); }
console.log("\nOK: the hour log adds up, and says nothing about a day that is not filed.\n");
