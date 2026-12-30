#!/usr/bin/env node
/**
 * Radera mitt konto, end to end:
 *
 *   an arbetare reads what happens, presses, and is out for good -- the hours
 *     and the name stay, the contact details and the picture do not;
 *   a paused account can do the same from the only screen it has;
 *   the admin is told, sees the name marked on the day, removes somebody from
 *     Konton, and clears the pay details when the pay has gone out;
 *   the last admin has to pick who takes over;
 *   and with nobody left, is told the company is shut, which the operator can
 *     open again from /super.
 *
 *   BASE_URL=http://localhost:4173 node scripts/walkthrough-radera.mjs
 *   SIZE=island|notch|web
 *
 * SAFETY: everybody it deletes, it made, in Stresstest AB, and it takes its own
 * rows away again. Nothing can delete a company, a test company included, so
 * the last admin's part runs the real screen against ANSWERED calls. What the
 * database does with them is SOLO.* in supabase/tests/suite.sql.
 */
import { webkit } from "playwright";
import pg from "pg";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { connectionString, required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SIZE = process.env.SIZE ?? "island";
const VIEW = { island: [393, 852], notch: [375, 812], web: [1280, 800] }[SIZE];
mkdirSync("artifacts/radera", { recursive: true });

const stamp = Date.now().toString(36);
const PASSWORD = randomUUID();
const people = {
  admin: { role: "admin", name: `Ada Admin ${stamp}` },
  sjalv: { role: "arbetare", name: `Kim Klar ${stamp}` },
  bort: { role: "arbetare", name: `Bo Bort ${stamp}` },
  pausad: { role: "arbetare", name: `Pia Pausad ${stamp}` },
};
for (const [k, p] of Object.entries(people)) { p.id = randomUUID(); p.email = `radera-${k}-${stamp}@example.invalid`; }
const project = randomUUID(), pass = randomUUID();
const ids = Object.values(people).map((p) => p.id);

const db = new pg.Client({ connectionString: connectionString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const one = async (sql, args) => (await db.query(sql, args)).rows[0];
const as = (id) => db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id })]);
const home = await one("select a.id, a.tenant_id, t.name from public.account a join auth.users u on u.id = a.id join public.tenant t on t.id = a.tenant_id where u.email = $1", [required("STRESS_ADMIN_EMAIL")]);
if (home?.name !== "Stresstest AB") throw new Error("STRESS_ADMIN_EMAIL is not in Stresstest AB");
const day = (await one("select to_char(app.stockholm_today() - 3, 'YYYY-MM-DD') d")).d;

let step = 0;
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
  console.log(`  ${String(++step).padStart(2, "0")}. ${what}`);
};

async function setup() {
  await db.query("begin");
  for (const p of Object.values(people)) {
    await db.query(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change, email_change_token_new)
      values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
        extensions.crypt($3, extensions.gen_salt('bf')), now(), now(), now(),
        '{"provider":"email","providers":["email"]}', jsonb_build_object('name', $4::text), '', '', '', '')`, [p.id, p.email, PASSWORD, p.name]);
    await db.query(`insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), $1::uuid, $1::text, 'email', jsonb_build_object('sub', $1::text, 'email', $2::text), now(), now(), now())`, [p.id, p.email]);
    await db.query("insert into public.account (id, role, active, tenant_id, has_seen_tour) values ($1, $2, true, $3, true)", [p.id, p.role, home.tenant_id]);
    await db.query("insert into public.worker (account_id, name, email, phone, personnummer) values ($1, $2, $3, '070-1', '900101-0000')", [p.id, p.name, p.email]);
    await db.query("insert into public.profile (account_id, telefon, adress, clearingnummer, kontonummer, anhorig_namn) values ($1, '070-1', 'Gatan 1', '8000', '123456', 'Mor')", [p.id]);
  }
  // Made by the company's own admin, who stays: a shift is never hard-deleted,
  // so whoever made it cannot be either.
  await as(home.id);
  await db.query(`insert into public.project (id, tenant_id, name, site_address, start_date, bestallare_bolag, bestallare_orgnr, bestallare_address, created_by)
    values ($1, $2, $4, 'Gatan 1', app.stockholm_today() - 30, 'B', '1', 'A', $3)`, [project, home.tenant_id, home.id, `Radera ${stamp}`]);
  await db.query(`insert into public.pass (id, project_id, work_date, start_time, end_time, planned_hours, headcount, created_by)
    values ($1, $2, app.stockholm_today() - 3, '07:00', '16:00', 8, 3, $3)`, [pass, project, home.id]);
  for (const k of ["sjalv", "bort", "pausad"]) {
    await db.query(`insert into public.tilldelning (pass_id, worker_id, source, work_date)
      select $1, w.id, 'manuell', app.stockholm_today() - 3 from public.worker w where w.account_id = $2`, [pass, people[k].id]);
  }
  await db.query("update public.tilldelning set confirmed_hours = 8 where pass_id = $1", [pass]);
  await db.query("update public.account set active = false where id = $1", [people.pausad.id]);
  await db.query("commit");
}

/**
 * This run's own rows, by their own ids, and nothing else in the company. The
 * project goes the way the app deletes one, so it and its shift stay behind
 * marked deleted and count nowhere.
 */
async function cleanUp() {
  await db.query("rollback").catch(() => {});
  await db.query("begin");
  try {
    await as(home.id);
    await db.query("select public.delete_project($1)", [project]);
    await db.query("delete from public.notification where payload ->> 'account_id' = any ($1::text[]) or payload ->> 'project_id' = $2", [ids, project]);
    await db.query("delete from public.tilldelning where pass_id = $1", [pass]);
    await db.query("delete from public.project_day where project_id = $1", [project]);
    await db.query("delete from public.project_leader where project_id = $1", [project]);
    await db.query("delete from public.profile where account_id = any ($1)", [ids]);
    await db.query("delete from public.worker where account_id = any ($1)", [ids]);
    await db.query("delete from public.account where id = any ($1)", [ids]);
    await db.query("delete from auth.users where id = any ($1)", [ids]);
    await db.query("commit");
    console.log("  (its own people are gone again, and its project is deleted)");
  } catch (e) {
    await db.query("rollback");
    console.error(`  !! clean-up refused: ${e.message}\n     left in Stresstest AB: project ${project}, accounts ${ids.join(", ")}`);
    process.exitCode = 1;
  }
}

const browser = await webkit.launch();
async function signIn(p, before) {
  const ctx = await browser.newContext({
    viewport: { width: VIEW[0], height: VIEW[1] }, deviceScaleFactor: 2, hasTouch: SIZE !== "web",
    locale: "sv-SE", timezoneId: "Europe/Stockholm",
  });
  const page = await ctx.newPage();
  if (before) await before(page);
  await page.goto(`${BASE}/login/`, { waitUntil: "networkidle" });
  await page.locator('input[type="email"]').fill(p.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Logga in" }).click();
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 20000 });
  page.shot = (n) => page.screenshot({ path: `artifacts/radera/${SIZE}-${n}.png` });
  return page;
}
const box = (page) => page.locator("[data-radera-konto]");
const dialog = (page) => page.getByRole("dialog");
const press = (scope, name) => scope.getByRole("button", { name, exact: true }).click();
const API = process.env.NEXT_PUBLIC_SUPABASE_URL, KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const signInRaw = (p) => fetch(`${API}/auth/v1/token?grant_type=password`, {
  method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ email: p.email, password: PASSWORD }),
});
const left = (p) => one(`select w.name, w.email, w.phone, w.personnummer, w.deleted_at is not null gone, p.telefon, p.adress, p.anhorig_namn, p.kontonummer,
    exists (select 1 from auth.users u where u.id = $1) login,
    (select coalesce(sum(t.confirmed_hours), 0)::float from public.tilldelning t where t.worker_id = w.id) hours,
    (select count(*)::int from storage.objects o where o.bucket_id = 'avatars' and o.name like $1::text || '/%') pictures
  from public.worker w left join public.profile p on p.account_id = w.account_id where w.account_id = $1::uuid`, [p.id]);
const shut = (r, p) => r.name === p.name && r.gone && !r.login && !r.email && !r.phone && !r.telefon && !r.adress && !r.anhorig_namn && r.hours === 8 && r.pictures === 0;

let failed = null;
try {
  await setup();
  console.log(`\nRadera konto at ${BASE}, ${SIZE}, in ${home.name}\n`);

  // ---- an arbetare deletes themselves --------------------------------------
  const sjalv = await signIn(people.sjalv);
  const token = (await (await signInRaw(people.sjalv)).json()).access_token;
  const up = await fetch(`${API}/storage/v1/object/avatars/${people.sjalv.id}/${randomUUID()}.webp`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, apikey: KEY, "Content-Type": "image/webp" },
    body: Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64"),
  });
  ok(up.ok, "a picture is in storage");
  await sjalv.goto(`${BASE}/konto/`, { waitUntil: "networkidle" });
  await box(sjalv).scrollIntoViewIfNeeded();
  await press(box(sjalv), "Radera mitt konto");
  const words = (await dialog(sjalv).innerText()).replace(/\s+/g, " ");
  await sjalv.shot("1-arbetare-dialog");
  ok(["Du loggas ut direkt", "aldrig logga in", "e-post, telefon, adress, profilbild, närmast anhörig", "timmar och pass du har arbetat, med ditt namn", "lönen som utbetald"].every((w) => words.includes(w))
    && !/dagar|automatiskt|Borttagen användare/.test(words), "the dialog says what goes, what stays, and that it is now");
  await press(dialog(sjalv), "Ja, radera mitt konto");
  await sjalv.waitForURL(/\/login/, { timeout: 20000 });
  ok(shut(await left(people.sjalv), people.sjalv), "at once: signed out, no login, no contact details, no picture; the name and 8 hours stay");
  ok(!(await signInRaw(people.sjalv)).ok, "and the same e-mail and password no longer sign in");

  // ---- a paused one can too ------------------------------------------------
  const pausad = await signIn(people.pausad);
  await pausad.getByText("Kontot är inte aktivt").waitFor({ timeout: 20000 });
  await press(box(pausad), "Radera mitt konto");
  await pausad.shot("2-pausad");
  await press(dialog(pausad), "Ja, radera mitt konto");
  await pausad.waitForURL(/\/login/, { timeout: 20000 });
  ok(shut(await left(people.pausad), people.pausad), "a paused account goes the same way, from the only screen it has");

  // ---- the admin -----------------------------------------------------------
  const admin = await signIn(people.admin);
  await admin.goto(`${BASE}/notiser/`, { waitUntil: "networkidle" });
  await admin.getByText(`${people.sjalv.name} har raderat sitt konto`).first().waitFor({ timeout: 20000 });
  ok(true, "the admin is told, and nothing is asked of them");

  await admin.goto(`${BASE}/konton/`, { waitUntil: "networkidle" });
  await admin.getByRole("button", { name: `Ta bort ${people.bort.name}` }).click();
  await admin.shot("3-admin-tar-bort");
  await press(dialog(admin), "Ta bort kontot");
  await admin.getByText(`${people.bort.name} är borttagen.`).waitFor({ timeout: 20000 });
  ok(shut(await left(people.bort), people.bort), "the admin's removal does the same");

  const card = admin.locator(`[data-borttaget="${people.bort.id}"]`);
  await card.getByText("Borttaget konto").waitFor({ timeout: 20000 });
  await press(card, "Visa bankuppgifter");
  const shown = await dialog(admin).innerText();
  ok(["123456", "8000", "900101-0000"].every((v) => shown.includes(v)), "Borttagna konton shows what pay needs");
  await admin.shot("4-bankuppgifter");
  await press(dialog(admin), "Lön utbetald, ta bort bankuppgifter");
  await dialog(admin).waitFor({ state: "detached", timeout: 20000 });
  const paid = await left(people.bort);
  ok(!paid.kontonummer && !paid.personnummer && paid.hours === 8 && (await card.getByRole("button").count()) === 0, "one press clears them, and the hours stay");
  ok((await left(people.sjalv)).kontonummer === "123456", "and nobody else's");

  await admin.goto(`${BASE}/dag/projekt/?datum=${day}&projekt=${project}`, { waitUntil: "networkidle" });
  await admin.getByText(`${people.bort.name} (borttaget konto)`).first().waitFor({ timeout: 20000 });
  await admin.shot("5-dagen");
  ok(true, "the day still names them, marked (borttaget konto)");

  // ---- the last admin, against answered calls ------------------------------
  let asked = null;
  const last = await signIn(people.admin, async (page) => {
    const answer = (body) => (r) => (r.request().method() === "OPTIONS" ? r.continue() : r.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } }));
    await page.route("**/rpc/my_account_deletion", answer([{ last_admin: true, company: home.name, alone: false }]));
    await page.route("**/rpc/handover_candidates", answer([{ id: people.sjalv.id, name: "Leo Ledare", role: "arbetsledare" }]));
    const asks = [];
    page.asks = asks;
    await page.route("**/rpc/may_delete_account", (r) => {
      if (r.request().method() === "OPTIONS") return r.continue();
      asks.push(r.request().postDataJSON());
      return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    });
    await page.route("**/rpc/hand_over_and_delete_me", (r) => {
      if (r.request().method() === "OPTIONS") return r.continue();
      asked = r.request().postDataJSON();
      return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    });
  });
  await last.goto(`${BASE}/konto/`, { waitUntil: "networkidle" });
  await press(box(last), "Radera mitt konto");
  const go = dialog(last).getByRole("button", { name: "Lämna över och radera mig", exact: true });
  ok(await go.isDisabled(), "the last admin cannot press before somebody is picked");
  await dialog(last).getByRole("radio", { name: /Leo Ledare/ }).click();
  await last.shot("6-lamna-over");
  ok(!/hela företaget/i.test(await dialog(last).innerText()), "and is never offered to delete the company");
  await go.click();
  await last.waitForURL(/\/login/, { timeout: 20000 });
  ok(last.asks[0]?.p_new_admin === people.sjalv.id && asked?.p_new_admin === people.sjalv.id,
    "the one they picked is the one who is asked for, before the picture goes and after");

  // ---- nobody left: the company is shut (invariant 11) ----------------------
  const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "*" };
  const fake = (body, status = 200) => (r) => (r.request().method() === "OPTIONS" ? r.continue()
    : r.fulfill(status === 204 ? { status, headers: cors } : { status, json: body, headers: cors }));
  let pressed = 0;
  const alone = await signIn(people.admin, async (page) => {
    await page.route("**/rpc/my_account_deletion", fake([{ last_admin: true, company: home.name, alone: true }]));
    await page.route("**/rpc/handover_candidates", fake([]));
    await page.route("**/rpc/may_delete_account", fake(null, 204));
    await page.route("**/rpc/delete_my_account", (r) => { if (r.request().method() !== "OPTIONS") pressed++; return fake("raderat")(r); });
  });
  await alone.goto(`${BASE}/konto/`, { waitUntil: "networkidle" });
  await press(box(alone), "Radera mitt konto");
  ok(/företaget stängs/.test(await dialog(alone).innerText()) && /raderas inom 90 dagar/.test(await dialog(alone).innerText()),
    "with nobody left the dialog says the company is shut and erased within 90 days");
  await alone.shot("7-stanger");
  await dialog(alone).getByRole("button", { name: "Radera mig och stäng företaget", exact: true }).click();
  await alone.waitForURL(/\/login/, { timeout: 20000 });
  ok(pressed === 1, "one press, and they are out");

  const behind = await signIn(people.admin, async (page) => {
    await page.route("**/rpc/tenant_status", fake([{ tenant_id: home.tenant_id, name: home.name, account_type: "sold", expires_at: null, expired: true, closed: true }]));
  });
  await behind.getByRole("heading", { name: "Företaget är stängt" }).waitFor({ timeout: 20000 });
  await box(behind).getByRole("button", { name: "Radera mitt konto" }).waitFor({ timeout: 20000 });
  ok(true, "somebody left behind reads that it is shut, and can still leave");
  await behind.shot("8-stangt");

  let opened = null;
  const closedAt = "2026-12-28T10:00:00+00:00";
  const op = await signIn(people.admin, async (page) => {
    await page.route(/\/rest\/v1\/account\?.*super_admin/, (r) => fake(
      (r.request().headers().accept ?? "").includes("vnd.pgrst.object") ? { super_admin: true } : [{ super_admin: true }])(r));
    await page.route(/\/rest\/v1\/tenant\?/, (r) => fake([
      { id: home.tenant_id, name: "Stängda Bygg AB", org_nr: "556000-0000", account_type: "sold", expires_at: null, closed_at: opened ? null : closedAt }])(r));
    await page.route("**/rpc/reopen_tenant", (r) => {
      if (r.request().method() !== "OPTIONS") opened = r.request().postDataJSON();
      return fake(randomUUID())(r);
    });
  });
  await op.goto(`${BASE}/super/`, { waitUntil: "networkidle" });
  await op.getByRole("button", { name: "Öppna igen", exact: true }).click();
  const confirm = dialog(op).getByRole("button", { name: "Öppna företaget", exact: true });
  ok(await confirm.isDisabled(), "the operator cannot open it without a new admin");
  await dialog(op).getByLabel("Namn").fill("Nya Admin");
  await dialog(op).getByLabel("E-post").fill("ny@example.invalid");
  await dialog(op).locator("#ny-losen").fill("langtlosen");
  await op.shot("9-oppna");
  await confirm.click();
  await op.locator("[data-stangt]").waitFor({ state: "detached", timeout: 20000 });
  ok(opened?.p_tenant === home.tenant_id && opened.p_name === "Nya Admin" && opened.p_email === "ny@example.invalid",
    "and with one, the company is open again");
} catch (e) {
  failed = e;
} finally {
  await browser.close();
  await cleanUp();
  await db.end();
}
if (failed) { console.error(`\nFAILED: ${failed.message}\n`); process.exit(1); }
console.log("\nOK: every kind of account can be deleted from inside the app, the work stays, and a shut company can be opened again.\n");
process.exit(process.exitCode ?? 0);
