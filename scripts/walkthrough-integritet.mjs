#!/usr/bin/env node
/**
 * The privacy policy and the screens that keep it: the page opens for anybody,
 * a personnummer is checked and saved, an admin chooses how long work is kept,
 * and the operator gives a company its last day.
 *
 * Two accounts of its own in Stresstest AB, erased afterwards. The operator's
 * screen is answered by this script: there is no operator login to test with,
 * and the database's half is RETAIN.* in supabase/tests/suite.sql. Only the
 * page itself: ONLY=page (touches no database). SIZE=island|notch|web
 */
import { webkit } from "playwright";
import pg from "pg";
import { mkdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { connectionString, required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SIZE = process.env.SIZE ?? "island";
const VIEW = { island: [393, 852], notch: [375, 812], web: [1280, 800] }[SIZE];
mkdirSync("artifacts/integritet", { recursive: true });

let step = 0;
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
  console.log(`  ${String(++step).padStart(2, "0")}. ${what}`);
};
const browser = await webkit.launch();
async function open() {
  const ctx = await browser.newContext({
    viewport: { width: VIEW[0], height: VIEW[1] }, deviceScaleFactor: 2, hasTouch: SIZE !== "web",
    locale: "sv-SE", timezoneId: "Europe/Stockholm",
  });
  const page = await ctx.newPage();
  page.shot = (n, fullPage = false) => page.screenshot({ path: `artifacts/integritet/${SIZE}-${n}.png`, fullPage });
  return page;
}

const stamp = Date.now().toString(36), PASSWORD = randomUUID();
const people = ["arbetare", "admin"].map((role) => ({
  role, id: randomUUID(), name: `Pia ${role} ${stamp}`, email: `integritet-${role}-${stamp}@example.invalid`,
}));
let db = null, before = null, home = null, failed = null;

try {
  // ---- the page, signed out --------------------------------------------------
  const page = await open();
  await page.addInitScript(() => localStorage.setItem("UrKoll.welcome-test", "1"));
  await page.goto(`${BASE}/login/`, { waitUntil: "networkidle" });
  await page.shot("1-valkommen");
  await page.getByRole("link", { name: "Integritetspolicy" }).click();
  await page.waitForURL(/integritetspolicy/);
  const text = await page.locator("main").innerText();
  const source = readFileSync("src/lib/integritetspolicy.ts", "utf8");
  const heads = [...source.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  ok(heads.length > 10 && heads.every((h) => text.includes(h)), `the policy opens signed out, all ${heads.length} sections`);
  const points = [...source.matchAll(/^- (.+)$/gm)].map((m) => m[1].replaceAll("**", ""));
  ok(points.every((p) => text.includes(p)) && !text.includes("**"), `and all ${points.length} points, with no markup left in them`);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the screen");
  await page.shot("2-policy");
  await page.shot("2-policy-hela", true);
  await page.goto(`${BASE}/login/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Logga in" }).click();
  ok(await page.getByRole("link", { name: "Integritetspolicy" }).isVisible(), "Logga in links to it too");
  await page.shot("3-logga-in");

  if (process.env.ONLY !== "page") {
    db = new pg.Client({ connectionString: connectionString(), ssl: { rejectUnauthorized: false } });
    await db.connect();
    const one = async (sql, args) => (await db.query(sql, args)).rows[0];
    home = await one("select a.tenant_id id, t.name from public.account a join auth.users u on u.id = a.id join public.tenant t on t.id = a.tenant_id where u.email = $1", [required("STRESS_ADMIN_EMAIL")]);
    if (home?.name !== "Stresstest AB") throw new Error("STRESS_ADMIN_EMAIL is not in Stresstest AB");
    before = (await one("select work_years from public.bolag_settings where tenant_id = $1", [home.id])) ?? null;
    await db.query("begin");
    for (const p of people) {
      await db.query(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change, email_change_token_new)
        values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
          extensions.crypt($3, extensions.gen_salt('bf')), now(), now(), now(),
          '{"provider":"email","providers":["email"]}', jsonb_build_object('name', $4::text), '', '', '', '')`, [p.id, p.email, PASSWORD, p.name]);
      await db.query(`insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
        values (gen_random_uuid(), $1::uuid, $1::text, 'email', jsonb_build_object('sub', $1::text, 'email', $2::text), now(), now(), now())`, [p.id, p.email]);
      await db.query("insert into public.account (id, role, active, tenant_id, has_seen_tour) values ($1, $2, true, $3, true)", [p.id, p.role, home.id]);
      await db.query("insert into public.worker (account_id, name, email) values ($1, $2, $3)", [p.id, p.name, p.email]);
    }
    await db.query("commit");

    const signIn = async (p, setup) => {
      const pg_ = await open();
      if (setup) await setup(pg_);
      await pg_.goto(`${BASE}/login/`, { waitUntil: "networkidle" });
      await pg_.locator('input[type="email"]').fill(p.email);
      await pg_.locator('input[type="password"]').fill(PASSWORD);
      await pg_.getByRole("button", { name: "Logga in" }).click();
      await pg_.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 20000 });
      return pg_;
    };
    const stored = async () => (await one("select personnummer from public.worker where account_id = $1", [people[0].id])).personnummer;

    // ---- personnummer --------------------------------------------------------
    // 19121212-1212 is Skatteverket's own published example number.
    const w = await signIn(people[0]);
    await w.goto(`${BASE}/konto/`, { waitUntil: "networkidle" });
    const field = w.getByLabel("Personnummer (frivilligt)");
    await field.fill("19121212-1213");
    await w.getByRole("button", { name: "Spara", exact: true }).click();
    await w.getByText("Personnumret stämmer inte").waitFor();
    ok((await stored()) === null, "a wrong control digit is refused and nothing is saved");
    ok(await w.getByText("Personnumret stämmer inte").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    }), "and the reason is on the screen, not above it");
    await w.shot("4-fel-personnummer");
    await field.fill("191212121212");
    await w.getByRole("button", { name: "Spara", exact: true }).click();
    await w.getByText("Sparat.").waitFor();
    ok((await stored()) === "19121212-1212", "a right one is saved in one shape");
    await w.reload({ waitUntil: "networkidle" });
    ok((await field.inputValue()) === "19121212-1212", "and is there after a reload");
    ok((await w.getByText("Räknas i statistiken").count()) === 0, "a worker is not shown the operator's switch");
    ok(await w.getByRole("link", { name: "Integritetspolicy" }).isVisible(), "the profile links to the policy");
    await field.fill("");
    await w.getByRole("button", { name: "Spara", exact: true }).click();
    await w.waitForTimeout(1500);
    ok((await stored()) === null, "emptied, it is gone");

    // ---- how long work is kept -----------------------------------------------
    const a = await signIn(people[1]);
    await a.goto(`${BASE}/installningar/`, { waitUntil: "networkidle" });
    const years = a.getByRole("group", { name: "Antal år arbetet sparas" });
    await years.scrollIntoViewIfNeeded();
    ok((await years.getByRole("button", { pressed: true }).innerText()) === `${before?.work_years ?? 7} år`, "Inställningar shows the years that hold");
    await years.getByRole("button", { name: "9 år" }).click();
    await a.getByText("Arbete sparas i 9 år.").waitFor();
    await a.shot("5-installningar");
    ok((await one("select work_years from public.bolag_settings where tenant_id = $1", [home.id])).work_years === 9, "an admin changes them");

    // ---- the operator, answered from here ------------------------------------
    const tenants = [
      { id: randomUUID(), name: "Slutar AB", org_nr: "556000-0001", account_type: "demo", expires_at: "2027-03-01T23:00:00Z", closed_at: null },
      { id: randomUUID(), name: "Kvar AB", org_nr: "556000-0002", account_type: "sold", expires_at: null, closed_at: null },
      { id: randomUUID(), name: "Vi AB", org_nr: "556000-0003", account_type: "owner", expires_at: null, closed_at: null },
    ];
    let sent = null;
    const json = (body) => (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: JSON.stringify(body) });
    await a.route("**/rest/v1/account?select=super_admin*", json({ super_admin: true }));
    await a.route("**/rest/v1/tenant?*", json(tenants));
    await a.route("**/rpc/retention_status", json([{ last_run: "2026-01-01T02:17:00Z", last_error: null }]));
    await a.route("**/rpc/set_company_end", (r) => { if (r.request().method() === "POST") sent = r.request().postDataJSON(); return json(null)(r); });
    await a.goto(`${BASE}/super/`, { waitUntil: "networkidle" });
    // 1 March 23:00 UTC is 2 March here; 89 days on is 30 May.
    ok(/30 maj/.test(await a.locator('[data-raderas="Slutar AB"]').innerText()), "the operator sees the day a company is erased");
    ok((await a.locator("[data-raderas]").count()) === 1, "and none for a company without an end");
    ok(await a.getByText("Den automatiska raderingen har inte körts").isVisible(), "a night that did not run is said");
    ok((await a.getByRole("button", { name: /slutdatum/ }).count()) === 2, "our own company has no end date to set");
    await a.shot("6-operator", true);
    await a.getByRole("button", { name: "Sätt slutdatum" }).click();
    const save = a.getByRole("button", { name: "Spara slutdatum" });
    ok(await save.isDisabled(), "nothing is saved without a day");
    await a.getByLabel("Sista dag").fill("2099-06-30");
    await a.getByLabel("Sista dag").blur();
    await a.shot("7-slutdatum");
    await save.click();
    await save.waitFor({ state: "detached" });
    ok(sent?.p_tenant === tenants[1].id && sent.p_last_day === "2099-06-30", "the right company and day are sent");
  }
} catch (e) {
  failed = e;
} finally {
  await browser.close();
  if (db) {
    const ids = people.map((p) => p.id);
    await db.query("rollback").catch(() => {});
    await db.query("begin");
    if (before) await db.query("update public.bolag_settings set work_years = $2 where tenant_id = $1", [home.id, before.work_years]);
    else if (home) await db.query("delete from public.bolag_settings where tenant_id = $1", [home.id]);
    await db.query("update public.bolag_settings set updated_by = null where updated_by = any ($1)", [ids]);
    for (const t of ["profile", "worker"]) await db.query(`delete from public.${t} where account_id = any ($1)`, [ids]);
    await db.query("delete from public.account where id = any ($1)", [ids]);
    await db.query("delete from auth.users where id = any ($1)", [ids]);
    await db.query("commit");
    const { rows } = await db.query("select count(*)::int n from auth.users where id = any ($1)", [ids]);
    console.log(`  (own people left: ${rows[0].n})`);
    await db.end();
  }
}
if (failed) { console.error(`\n  FAILED: ${failed.message}`); process.exit(1); }
console.log("\nALL GREEN");
