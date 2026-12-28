#!/usr/bin/env node
/**
 * What a phone does that a page load cannot show, in WebKit against the export:
 *
 *   logout   "Logga ut" clears the session and lands on /login, in a browser
 *            and with a stand-in for Capacitor's native bridge -- including a
 *            phone where push never answers, which is what TestFlight has
 *   calendar on Skiftfabrik a tap picks a day; a finger that moves does not
 *   back     Spara ändringar returns to the page before, with the toast on it,
 *            and to the project's own page when there is none
 *   foretag  side padding, and a wide and a tall logo shown whole
 *   bounce   rubber-banding is allowed on a page and not under a dialog
 *
 *   BASE_URL=http://localhost:4173 node scripts/app-feel-check.mjs
 *
 * The stand-in is OURS, not iOS: it answers as the plugins' own source says
 * they do. Writes one unchanged project row in Stresstest AB, nothing else.
 */
import { chromium, webkit } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:4173";
const ONLY = process.env.ONLY?.split(",");
const ART = "artifacts/app-feel";
mkdirSync(ART, { recursive: true });

const acc = Object.values(JSON.parse(readFileSync("artifacts/stress/accounts.json", "utf8")));
const ADMIN = { email: required("STRESS_ADMIN_EMAIL"), password: required("STRESS_ADMIN_PASSWORD") };
// Signing out ends an account's every session, so each run signs out its own.
const WORKERS = acc.filter((a) => a.role === "arbetare").slice(2, 6);

let failed = 0;
const ok = (m) => console.log(`  ok  ${m}`);
const bad = (m) => { failed++; console.log(`  !!  ${m}`); };
const check = (cond, m, extra = "") => (cond ? ok(m) : bad(`${m} ${extra}`));

/** Capacitor's bridge as the iOS shell injects it. `push`: granted | denied. */
function nativeBridge(push) {
  const P = (...names) => names.map((name) => ({ name, rtype: "promise" }));
  const L = [{ name: "addListener", rtype: "callback" }, { name: "removeListener", rtype: "callback" }];
  Object.defineProperty(window, "webkit", { value: { messageHandlers: { bridge: { postMessage() {} } } }, configurable: true });
  window.Capacitor = {
    PluginHeaders: [
      { name: "PushNotifications", methods: [...L, ...P("register", "checkPermissions", "requestPermissions")] },
      { name: "LocalNotifications", methods: [...L, ...P("checkPermissions", "requestPermissions", "schedule", "cancel", "getPending")] },
      { name: "StatusBar", methods: P("setStyle") },
      { name: "SplashScreen", methods: P("hide") },
      { name: "Haptics", methods: P("impact") },
    ],
    nativePromise: (plugin, method) => {
      (window.__native ??= []).push(`${plugin}.${method}`);
      if (method.endsWith("Permissions")) return Promise.resolve({ receive: push, display: "denied" });
      if (method === "getPending") return Promise.resolve({ notifications: [] });
      return Promise.resolve();
    },
    // The registration event never comes: no APNs entitlement on this build.
    nativeCallback: () => "1",
  };
}

const browsers = {};
const engine = (e) => (browsers[e.name()] ??= e.launch());
async function phone(e = webkit, opt = {}) {
  const ctx = await (await engine(e)).newContext({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: e === chromium || undefined, locale: "sv-SE", timezoneId: "Europe/Stockholm", ...opt });
  const page = await ctx.newPage();
  page.on("pageerror", (x) => console.log(`      (page error: ${x.message.slice(0, 140)})`));
  return page;
}
async function login(page, who) {
  await page.goto(`${BASE}/login/`);
  await page.locator('input[type="email"]').fill(who.email);
  await page.locator('input[type="password"]').fill(who.password);
  await page.getByRole("button", { name: "Logga in", exact: true }).click();
  await page.getByRole("button", { name: /^Profil/ }).waitFor({ timeout: 25000 });
}

const T = {
  async logout() {
    await Promise.all([["web", null], ["app, push granted but silent", "granted"], ["app, push denied", "denied"]].map(async ([name, push], i) => {
      const page = await phone();
      if (push) await page.addInitScript(nativeBridge, push);
      await login(page, WORKERS[i]);
      if (push) check(await page.evaluate(() => window.Capacitor.isNativePlatform()), `${name}: the app believes it is native`);
      await page.getByRole("button", { name: /^Profil/ }).click();
      const t0 = Date.now();
      await page.getByRole("button", { name: "Logga ut" }).click();
      const there = await page.waitForURL(/\/login/, { timeout: 12000 }).then(() => true, () => false);
      check(there, `${name}: Logga ut lands on /login`, `(still at ${page.url()} after 12 s)`);
      if (there) {
        check(Date.now() - t0 < 5000, `${name}: in ${Date.now() - t0} ms`);
        check((await page.evaluate(() => localStorage.getItem("shift-setter-auth"))) === null, `${name}: the session is gone`);
        await page.goto(BASE + "/");
        check(await page.waitForURL(/\/login/, { timeout: 8000 }).then(() => true, () => false), `${name}: opening it again asks for a login`);
      }
      await page.context().close();
    }));
  },

  async calendar() {
    // Chromium: real touch gestures go through CDP, where a scroll is a scroll.
    const page = await phone(chromium);
    await login(page, ADMIN);
    await page.goto(`${BASE}/snabb/`);
    const cell = (d) => page.locator("[data-date]").nth(d);
    await cell(10).waitFor({ timeout: 20000 });
    check(!(await page.getByText("egna tider per person").count()), "the subtitle is gone");
    const picked = () => page.locator('[data-date][aria-label$=" vald"]:not([aria-label$="inte vald"])').count();
    const cdp = await page.context().newCDPSession(page);
    const finger = async (from, dx, dy, steps = 8) => {
      const b = await from.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= steps; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }] }); await page.waitForTimeout(12); }
      // At rest before it lifts: with momentum left, the next touch stops the page and is no tap.
      if (steps > 2) await page.waitForTimeout(120);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(600);
    };
    await finger(cell(17), 0, -160);
    check((await picked()) === 0, "a vertical scroll over the calendar picks nothing", `(${await picked()})`);
    check((await page.evaluate(() => scrollY)) > 30, "and it scrolls the page");
    await finger(cell(17), 120, 0);
    check((await picked()) === 0, "a sideways drag picks nothing", `(${await picked()})`);
    await finger(cell(17), 0, 14, 2);
    check((await picked()) === 0, "14 px of movement picks nothing", `(${await picked()})`);
    await finger(cell(17), 0, 0, 1);
    check((await picked()) === 1, "a tap picks one day", `(${await picked()})`);
    await finger(cell(17), 0, -120);
    check((await picked()) === 1, "a scroll over a picked day keeps it", `(${await picked()})`);
    await finger(cell(17), 3, 2, 1);
    check((await picked()) === 0, "a second tap, 4 px off, clears it", `(${await picked()})`);
    await page.context().close();
  },

  /** The date chips: tapped through and swiped, measured on every frame. */
  async strip() {
    for (const e of [webkit, chromium]) {
      const page = await phone(e);
      const n = e.name();
      await login(page, ADMIN);
      await page.goto(`${BASE}/snabb/`);
      await page.locator("[data-date]").nth(10).waitFor({ timeout: 20000 });
      for (const i of [2, 5, 9, 13, 17, 21, 24]) await page.locator("[data-date]").nth(i).tap();
      if (!(await page.locator("[data-day-chip]").count())) await page.getByRole("button", { name: "3 st" }).tap();
      const chips = page.locator("[data-day-chip]");
      check((await chips.count()) === 7, `${n}: seven days, seven chips`, `(${await chips.count()})`);
      await page.locator("[data-day-strip]").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 200));
      // Every frame from here on: equal widths, equal gaps, one orange, no transform, nothing above the row.
      await page.evaluate(() => {
        window.__bad = []; window.__frames = 0;
        const look = () => {
          const c = [...document.querySelectorAll("[data-day-chip]")], r = c.map((x) => x.getBoundingClientRect());
          window.__frames++;
          r.forEach((x, i) => {
            if (Math.abs(x.width - r[0].width) > 0.6) window.__bad.push(`width ${x.width}`);
            if (i && Math.abs(x.left - r[i - 1].right - 8) > 0.6) window.__bad.push(`gap ${x.left - r[i - 1].right}`);
            if (Math.abs(x.top - r[0].top) > 0.6) window.__bad.push("row");
          });
          const on = c.filter((x) => getComputedStyle(x).backgroundColor === "rgb(232, 122, 70)").length;
          if (on !== 1) window.__bad.push(`${on} orange`);
          if (c.some((x) => getComputedStyle(x).transform !== "none" || getComputedStyle(x).opacity !== "1")) window.__bad.push("transform or opacity");
          requestAnimationFrame(look);
        };
        look();
      });
      const centred = () => page.evaluate(() => { const on = document.querySelector('[data-day-chip]:has([aria-selected="true"])').getBoundingClientRect(); return Math.round(on.left + on.width / 2 - innerWidth / 2); });
      const chosen = () => page.evaluate(() => [...document.querySelectorAll('[data-day-chip] [role="tab"]')].findIndex((t) => t.getAttribute("aria-selected") === "true"));
      const wrong = [];
      for (const i of [1, 2, 3, 4, 5, 6, 5, 4, 3]) {
        await chips.nth(i).locator('[role="tab"]').evaluate((b) => b.click());
        await page.waitForTimeout(i === 3 ? 90 : 60);
        if (i === 3) await page.screenshot({ path: `${ART}/strip-${n}-mid.png` });
        await page.waitForTimeout(650);
        if ((await chosen()) !== i || Math.abs(await centred()) > 1) wrong.push(`${i}: chosen ${await chosen()}, off by ${await centred()}`);
      }
      check(!wrong.length, `${n}: each tapped day ends up centred`, wrong.join("; "));
      // Fast taps, before the last animation is over.
      for (const i of [4, 5, 6, 5, 4]) { await chips.nth(i).locator('[role="tab"]').evaluate((b) => b.click()); await page.waitForTimeout(80); }
      await page.waitForTimeout(900);
      check((await chosen()) === 4 && Math.abs(await centred()) <= 1, `${n}: quick taps land on the last one`, `chosen ${await chosen()}, off by ${await centred()}`);
      if (e === chromium) {
        const cdp = await page.context().newCDPSession(page);
        const swipe = async (sel, dx) => { const b = await page.locator(sel).boundingBox(); const y = b.y + Math.min(b.height / 2, 200), x = 196 - dx / 2;
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
          for (let i = 1; i <= 10; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 10, y }] }); await page.waitForTimeout(16); }
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await page.waitForTimeout(1300); };
        await swipe("[data-day-strip]", 230);
        const a = await chosen();
        check(a < 4 && Math.abs(await centred()) <= 1, `${n}: swiping the chips chooses the day they stop on`, `chosen ${a}, off by ${await centred()}`);
        await swipe("[data-day-col]:not([inert])", -200);
        check((await chosen()) === a + 1 && Math.abs(await centred()) <= 1, `${n}: swiping the cards moves the chips along`, `chosen ${await chosen()}, off by ${await centred()}`);
      }
      const f = await page.evaluate(() => ({ n: window.__frames, bad: [...new Set(window.__bad)].slice(0, 5) }));
      check(f.bad.length === 0, `${n}: chips whole and apart in all ${f.n} frames`, f.bad.join(", "));
      await page.locator("[data-day-strip]").screenshot({ path: `${ART}/strip-${n}.png` });
      await page.screenshot({ path: `${ART}/strip-${n}-page.png` });
      await page.context().close();
    }
  },

  async back() {
    const page = await phone();
    await login(page, ADMIN);
    for (const [from, name] of [["/projekt/", "Alla Projekt"], ["/", "startsidan"]]) {
      await page.goto(BASE + from);
      await page.locator('[aria-expanded]:has-text("Storgatan"), button:has-text("Storgatan")').first().click();
      await page.getByRole("link", { name: "Redigera Projekt" }).first().click();
      await page.getByRole("button", { name: "Spara ändringar" }).click();
      const there = await page.waitForURL((u) => u.pathname === from, { timeout: 12000 }).then(() => true, () => false);
      check(there, `saving returns to ${name}`, page.url());
      check(await page.getByRole("status").filter({ hasText: "Ändringarna är sparade." }).waitFor({ timeout: 4000 }).then(() => true, () => false), `and the toast shows there`);
    }
    await page.locator('button:has-text("Storgatan")').first().click();
    const href = await page.getByRole("link", { name: "Redigera Projekt" }).first().getAttribute("href");
    const direct = await page.context().newPage();
    await direct.goto(BASE + href.replace("redigera?", "redigera/?"));
    await direct.getByRole("button", { name: "Spara ändringar" }).click();
    check(await direct.waitForURL(/\/pass\/?\?projekt=/, { timeout: 12000 }).then(() => true, () => false), "a direct link goes to the project's page", direct.url());
    check(await direct.getByRole("status").filter({ hasText: "sparade" }).waitFor({ timeout: 4000 }).then(() => true, () => false), "with the toast");
    await page.context().close();
  },

  async foretag() {
    const page = await phone();
    await login(page, ADMIN);
    for (const [name, w, h] of [["wide", 1200, 260], ["tall", 260, 1200], ["square", 900, 900]]) {
      await page.unrouteAll();
      await page.route("**/rest/v1/tenant_branding*", async (r) => {
        const res = await r.fetch(); const rows = await res.json();
        await r.fulfill({ response: res, json: rows.map((x) => ({ ...x, logo_path: `${x.tenant_id}/logo.png` })) });
      });
      await page.route("**/object/sign/branding/**", (r) => r.request().method() === "POST"
        ? r.fulfill({ json: { signedURL: "/object/sign/branding/x.svg?token=x" }, headers: { "access-control-allow-origin": "*" } })
        : r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%"/><rect x="4%" y="4%" width="92%" height="92%" fill="none" stroke="#0f0" stroke-width="16"/><text x="50%" y="54%" fill="#fff" font-size="${Math.min(w, h) * 0.24}" text-anchor="middle">Korpera</text></svg>` }));
      await page.goto(`${BASE}/foretag/`);
      const img = page.getByAltText("Företagets logotyp");
      await img.waitFor({ timeout: 15000 }); await page.waitForTimeout(400);
      const m = await img.evaluate((i) => { const s = i.closest("[data-logo-slot]").getBoundingClientRect(), r = i.getBoundingClientRect(); const cs = getComputedStyle(i);
        return { fit: cs.objectFit, inside: r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom, slot: [s.width, s.height], img: [r.width, r.height], natural: [i.naturalWidth, i.naturalHeight] }; });
      check(m.fit === "contain" && m.inside, `${name} logo is shown whole`, JSON.stringify(m));
      await page.locator("[data-logo-slot]").screenshot({ path: `${ART}/logo-${name}.png` });
    }
    const pad = await page.evaluate(() => [...document.querySelectorAll("main input:not([type=file]),main button,main [data-logo-slot]")].map((e) => { let c = e; while (c.parentElement && !(getComputedStyle(c).borderRadius !== "0px" && c.offsetWidth > 300)) c = c.parentElement; const r = c.getBoundingClientRect(); return [Math.round(r.left), Math.round(innerWidth - r.right)]; }).filter(([l, r]) => l < 16 || r < 16));
    check(pad.length === 0, "Företaget has 16 px on both sides", JSON.stringify(pad.slice(0, 4)));
    await page.screenshot({ path: `${ART}/foretag.png`, fullPage: true });
    await page.context().close();
  },

  async bounce() {
    const page = await phone(chromium); // Playwright's Windows WebKit lacks the property
    const over = () => page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY);
    await login(page, ADMIN);
    check((await over()) !== "none", "a page may bounce", await over());
    await page.getByRole("button", { name: /^Meny/ }).click();
    await page.locator("[aria-modal=true]").waitFor();
    check((await over()) === "none", "not under an open sheet", await over());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    check((await over()) !== "none", "and again once it is closed", await over());
    await page.context().close();
  },
};

const names = Object.keys(T).filter((n) => !ONLY || ONLY.includes(n));
await Promise.all(names.map((n) => T[n]().catch((e) => bad(`${n}: ${e.message.split("\n").slice(0, 2).join(" ")}`))));
for (const b of Object.values(browsers)) await (await b).close();
console.log(failed ? `\nFAILED (${failed})` : "\nAll good.");
process.exit(failed ? 1 : 0);
