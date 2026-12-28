#!/usr/bin/env node
/**
 * Changing somebody's login, end to end, against the real auth server:
 *
 *   a new account is still created (create-account);
 *   the deployed update-account function, which never asked whose company an
 *     account is in, can no longer change an address or a name;
 *   an admin changes both in the app, the new address signs in, the old one
 *     does not, and the person is told;
 *   the person can still choose a new password themselves.
 *
 *   BASE_URL=http://localhost:4175 node scripts/walkthrough-login.mjs
 *
 * SAFETY: the one account it touches it made itself, in Stresstest AB, and it
 * is erased at the end. No other company is involved: the function treated its
 * own company's accounts and everybody else's alike, which was the fault.
 */
import { webkit } from "playwright";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { connectionString, required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const URL_ = required("NEXT_PUBLIC_SUPABASE_URL"), ANON = required("NEXT_PUBLIC_SUPABASE_ANON_KEY");
mkdirSync("artifacts/login", { recursive: true });
const client = () => createClient(URL_, ANON, { auth: { persistSession: false } });
const signIn = async (email, password) => {
  const sb = client();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  return { sb, token: data?.session?.access_token, error };
};
const call = async (fn, token, body) => {
  const r = await fetch(`${URL_}/functions/v1/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const db = new pg.Client({ connectionString: connectionString(), ssl: { rejectUnauthorized: false } });
await db.connect();
let step = 0;
const ok = (cond, what, more = "") => {
  if (!cond) throw new Error(`${what} ${more}`);
  console.log(`  ${String(++step).padStart(2, "0")}. ${what}`);
};

const ADMIN = { email: required("STRESS_ADMIN_EMAIL"), password: required("STRESS_ADMIN_PASSWORD") };
const home = (await db.query("select t.name from public.account a join auth.users u on u.id = a.id join public.tenant t on t.id = a.tenant_id where u.email = $1", [ADMIN.email])).rows[0];
if (home?.name !== "Stresstest AB") throw new Error("STRESS_ADMIN_EMAIL is not in Stresstest AB");

const stamp = Date.now().toString(36), password = randomUUID().slice(0, 18);
const before = `login-${stamp}@example.invalid`, after = `login-ny-${stamp}@example.invalid`;
const admin = await signIn(ADMIN.email, ADMIN.password);
let id, browser;
const login = async () => (await db.query("select u.email, u.raw_user_meta_data ->> 'name' as name, w.email as shown, w.name as worker from auth.users u join public.worker w on w.account_id = u.id where u.id = $1", [id])).rows[0];
try {
  const made = await call("create-account", admin.token, { name: "Lo Login", email: before, password, role: "arbetare" });
  id = made.body.account_id;
  ok(made.status === 200 && id, "an account is still created", JSON.stringify(made));

  for (const [what, body] of [["address", { name: "Lo Login", email: `kapad-${stamp}@example.invalid` }], ["name", { name: "Kapad", email: before }]]) {
    const r = await call("update-account", admin.token, { account_id: id, ...body });
    const now = await login();
    ok(r.status >= 400 && now.email === before && now.shown === before && now.name === "Lo Login" && now.worker === "Lo Login",
      `the old function cannot change the ${what}`, JSON.stringify({ r, now }));
  }

  browser = await webkit.launch();
  const page = await (await browser.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true, locale: "sv-SE" })).newPage();
  await page.goto(`${BASE}/login/`);
  await page.locator('input[type="email"]').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  await page.getByRole("button", { name: "Logga in", exact: true }).click();
  await page.getByRole("button", { name: /^Profil/ }).waitFor({ timeout: 25000 });
  await page.goto(`${BASE}/konto/?id=${id}`);
  const mail = page.locator(`label:has(> span:text-is("E-post"))`).locator("input").first();
  await mail.waitFor({ timeout: 20000 });
  await page.waitForFunction((e) => [...document.querySelectorAll("input")].some((i) => i.value === e), before);
  await mail.fill(ADMIN.email);
  await page.getByRole("button", { name: "Spara", exact: true }).click();
  await page.getByText("Det finns redan ett konto med den e-postadressen.").waitFor({ timeout: 15000 });
  ok((await login()).email === before, "an address in use is refused, in Swedish");
  await mail.fill(after);
  await page.getByRole("button", { name: "Spara", exact: true }).click();
  await page.getByText("Sparat.").waitFor({ timeout: 15000 });
  await page.screenshot({ path: "artifacts/login/sparat.png" });
  const now = await login();
  ok(now.email === after && now.shown === after, "the admin changes the address in the app", JSON.stringify(now));

  const old = await signIn(before, password), fresh = await signIn(after, password);
  ok(old.error && !fresh.error, "the new address signs in and the old one does not", fresh.error?.message);
  const { data: notes } = await fresh.sb.from("my_notification").select("kind, payload");
  ok(notes?.length === 1 && notes[0].kind === "login_changed" && notes[0].payload.email === after, "the person is told", JSON.stringify(notes));

  const next = randomUUID().slice(0, 18);
  const { error: pw } = await fresh.sb.auth.updateUser({ password: next });
  ok(!pw && !(await signIn(after, next)).error, "they can still choose their own password", pw?.message);

  const { error: notAdmin } = await fresh.sb.rpc("update_account", { p_account: id, p_name: "Jag", p_email: before });
  ok(/only an admin/.test(notAdmin?.message ?? ""), "somebody who is not an admin cannot call it", notAdmin?.message);
  console.log("\nAll good.");
} catch (e) {
  console.error(`\nFAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (id) {
    const { data, error } = await admin.sb.rpc("delete_account", { p_account: id });
    console.log(error ? `  CLEANUP FAILED: ${error.message}` : `  (cleaned up: ${data})`);
  }
  await db.end();
}
