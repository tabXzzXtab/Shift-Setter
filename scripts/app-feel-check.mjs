#!/usr/bin/env node
/**
 * What a phone does that a page load cannot show, in WebKit against the export:
 *
 *   logout   "Logga ut" clears the session and lands on /login, in a browser
 *            and with a stand-in for Capacitor's native bridge -- including a
 *            phone where push never answers, which is what TestFlight has
 *   calendar on all three a finger's first direction decides: a tap toggles
 *            a day, a sideways start selects every day passed (or clears them,
 *            from a selected day), across rows too, with the page still; an
 *            up-or-down start only scrolls
 *   swipe    the day page: left is tomorrow, right is yesterday, the week
 *            strip follows, the page stays where it was scrolled to
 *   atonce   a tap shows its result before the database has answered, and a
 *            refusal puts it back with a message; a screen opened again shows
 *            what it showed last, and nothing of it survives a sign-out
 *   deleted  shifts on a deleted project are on no calendar and no day
 *   back     Spara ändringar returns to the page before, with the toast on it,
 *            and to the project's own page when there is none
 *   iphone   the iPhone app sends no statistics and has no /support
 *   foretag  side padding, and a wide and a tall logo shown whole
 *   settings Inställningar: each Spara is white until its own values change,
 *            orange then, white again when typed back or saved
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

  /** No statistics from the iPhone app, and /support is the website's alone. Rows are answered here, never written. */
  async iphone() {
    await Promise.all([["web", null], ["app", "denied"]].map(async ([name, push]) => {
      const page = await phone();
      const rows = [];
      await page.route("**/rest/v1/analytics_event*", (r) => { rows.push(...r.request().postDataJSON()); return r.fulfill({ status: 201, body: "" }); });
      await page.addInitScript(() => localStorage.setItem("UrKoll.analytics-test", "1"));
      if (push) await page.addInitScript(nativeBridge, push);
      await page.goto(`${BASE}/support/`);
      const mail = page.getByRole("link", { name: "info@korpera.se" });
      if (push) check(await page.waitForURL(/\/login/, { timeout: 12000 }).then(() => true, () => false), `${name}: /support goes home`, page.url());
      else check(await mail.waitFor({ timeout: 8000 }).then(() => true, () => false), `${name}: /support opens signed out`);
      await login(page, WORKERS[3]);
      await page.waitForTimeout(1500);
      await page.getByRole("button", { name: /^Profil/ }).click();
      await page.waitForTimeout(12000); // a buffer is sent every ten seconds
      check((await page.locator('a[href*="/support"]').count()) === 0, `${name}: nothing links to /support`);
      if (push) check(rows.length === 0, `${name}: no statistics are sent`, `(${rows.length} rows)`);
      else check(rows.some((r) => r.kind === "screen_enter") && rows.some((r) => r.kind === "tap"), `${name}: visits and taps are still sent (${rows.length} rows)`);
      await page.context().close();
    }));
  },

  /** Tap, drag and scroll on all three calendars. Chromium: real touch goes through CDP. */
  async calendar() {
    const SIZES = [["notch", 390, 844], ["island", 393, 852], ["se", 375, 667]];
    const CALENDARS = [["Skiftfabrik", ADMIN, "/snabb/", / vald$/, /inte vald$/], ["Tillgänglighet", WORKERS[3], "/min-kalender/", /kan jobba$/, /^$/], ["Skapa pass", ADMIN, "/pass/ny/", / vald$/, /inte vald$/]];
    await Promise.all(CALENDARS.map(async ([title, who, path, yes, no]) => {
      const first = await phone(chromium);
      await login(first, who);
      const storageState = await first.context().storageState();
      await first.context().close();
      for (const [size, width, height] of SIZES) {
        const w = `${title} ${size}:`;
        const page = await phone(chromium, { viewport: { width, height }, storageState });
        // Answered here, so nothing is written to the worker's own calendar.
        const saved = new Set();
        await page.route("**/rest/v1/forval*", (r) => {
          const q = r.request();
          if (q.method() === "GET") return r.fulfill({ json: [] });
          if (q.method() === "POST") for (const x of q.postDataJSON()) saved.add(x.work_date);
          else for (const d of decodeURIComponent(q.url()).match(/\d{4}-\d\d-\d\d/g) ?? []) saved.delete(d);
          return new Promise((go) => setTimeout(go, 150)).then(() => r.fulfill({ status: 201, json: [] }));
        });
        await page.goto(BASE + path);
        await page.locator("[data-date]").nth(10).waitFor({ timeout: 20000 });
        await page.getByRole("button", { name: /Nästa månad/i }).first().click();
        if (path === "/snabb/") check(!(await page.getByText("egna tider per person").count()), `${w} the subtitle is gone`);
        // Room to scroll in, whatever the screen's own length.
        await page.evaluate(() => { const d = document.createElement("div"); d.style.height = "900px"; document.body.append(d); scrollTo(0, 60); });
        await page.waitForTimeout(400);
        const picked = async () => (await page.locator("[data-date]").evaluateAll((x) => x.map((e) => [e.dataset.date, e.getAttribute("aria-label")])))
          .filter(([, l]) => yes.test(l) && !no.test(l)).map(([d]) => d);
        const top = () => page.evaluate(() => Math.round(scrollY));
        const cdp = await page.context().newCDPSession(page);
        /** Through the points, one move about every `px`; at rest before it lifts. */
        const finger = async (points, px = 9) => {
          const send = (type, p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
          await send("touchStart", points[0]);
          for (let k = 1; k < points.length; k++) {
            const [a, b] = [points[k - 1], points[k]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / px));
            for (let i = 1; i <= n; i++) { await send("touchMove", [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]); await page.waitForTimeout(8); }
          }
          if (points.length > 1) await page.waitForTimeout(120);
          await send("touchEnd");
          await page.waitForTimeout(350);
        };
        /** Rows of whole weeks: date and centre of each day, where they are now. */
        const weeks = async () => {
          const c = await page.locator("[data-date]").evaluateAll((x) => x.map((e) => { const r = e.getBoundingClientRect(); return { d: e.dataset.date, y: r.top + r.height / 2, x: r.left + r.width / 2 }; }));
          return Object.values(Object.groupBy(c, (q) => Math.round(q.y))).filter((r) => r.length === 7);
        };
        const at = (c) => [c.x, c.y];
        const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
        const say = (a) => a.map((d) => d.slice(8)).join(",");

        let r = await weeks(), y = await top();
        await finger([at(r[1][2]), [r[1][2].x, r[1][2].y - 130]]);
        check((await picked()).length === 0 && (await top()) > y + 60, `${w} a vertical swipe scrolls and selects nothing`, `${say(await picked())} moved ${(await top()) - y}`);

        r = await weeks(); y = await top();
        await finger([at(r[1][1]), [r[1][1].x, r[1][1].y + 60], [r[1][5].x, r[1][1].y + 60]]);
        check((await picked()).length === 0 && (await top()) < y, `${w} a vertical start that turns sideways still only scrolls`, say(await picked()));

        r = await weeks(); y = await top();
        await finger([at(r[1][0]), at(r[1][6])]);
        let want = r[1].map((q) => q.d);
        check(same(await picked(), want) && (await top()) === y, `${w} a horizontal drag selects the week, page still`, `${say(await picked())} moved ${(await top()) - y}`);

        await finger([at(r[1][3]), [r[1][3].x, r[1][3].y - 60]]);
        check(same(await picked(), want), `${w} a vertical swipe from a selected day changes nothing`, say(await picked()));
        r = await weeks(); y = await top();

        await finger([at(r[1][6]), at(r[1][0])]);
        check((await picked()).length === 0 && (await top()) === y, `${w} a drag from a selected day deselects the week, page still`, say(await picked()));
        await finger([at(r[1][2]), at(r[1][4])]);
        await finger([at(r[1][0]), at(r[1][6])]);
        check(same(await picked(), want), `${w} a drag from an empty day selects past days already selected`, say(await picked()));
        await finger([at(r[1][5]), at(r[1][2])], 160);
        check(same(await picked(), [0, 1, 6].map((i) => r[1][i].d)), `${w} a quick drag from a selected day skips none`, say(await picked()));
        await finger([at(r[1][2]), at(r[1][5])]);
        check(same(await picked(), want), `${w} and back again`, say(await picked()));

        await finger([at(r[1][3])]);
        want = want.filter((d) => d !== r[1][3].d);
        check(same(await picked(), want), `${w} a tap deselects one day`, say(await picked()));
        await finger([at(r[1][3])]);
        want.push(r[1][3].d);
        check(same(await picked(), want), `${w} and a tap selects it again`, say(await picked()));
        for (const q of r[1]) await finger([at(q)]);
        check((await picked()).length === 0, `${w} seven taps clear the week`, say(await picked()));

        r = await weeks(); y = await top();
        await finger([at(r[0][1]), at(r[0][3]), at(r[2][3])]);
        want = [r[0][1], r[0][2], r[0][3], r[1][3], r[2][3]].map((q) => q.d);
        check(same(await picked(), want) && (await top()) === y, `${w} sideways, then down two rows: every day passed, page still`, `${say(await picked())} moved ${(await top()) - y}`);

        await finger([at(r[1][6]), at(r[1][0])], 160);
        want = [...new Set([...want, ...r[1].map((q) => q.d)])];
        check(same(await picked(), want), `${w} a quick drag skips no day`, say(await picked()));

        if (path === "/min-kalender/") {
          for (const q of [r[2][0], r[2][1], r[2][0]]) { const t = [{ x: q.x, y: q.y }]; await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: t }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await page.waitForTimeout(40); }
          await page.waitForTimeout(1200);
          want.push(r[2][1].d);
          check(same(await picked(), want) && same(saved, want), `${w} what is shown is what was saved, quick taps too`, `shown ${say(await picked())} saved ${say([...saved])}`);
        }
        await page.screenshot({ path: `${ART}/calendar-${size}-${path.replaceAll("/", "")}.png` });
        await page.context().close();
      }
    }));
  },

  /** The day page, moved a day at a time by a finger. Chromium: real touch goes through CDP. */
  async swipe() {
    const first = await phone(chromium);
    await login(first, ADMIN);
    const storageState = await first.context().storageState();
    await first.context().close();
    const plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
    // A Thursday, so that both a day inside the week and the week's edge are near.
    const thu = "2026-11-12";
    await Promise.all([["notch", 390, 844], ["island", 393, 852], ["se", 375, 667], ["web", 1280, 800]].map(async ([size, width, height]) => {
      const page = await phone(chromium, { viewport: { width, height }, storageState });
      const w = `dag ${size}:`;
      await page.goto(`${BASE}/dag/?datum=${thu}`);
      await page.locator(`[data-day-timeline="${thu}"][aria-busy=false]`).waitFor({ timeout: 20000 });
      const cdp = await page.context().newCDPSession(page);
      const send = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      const finger = async (dx, dy, { hold = false, steps = 12, wait = 8, shot } = {}) => {
        const x = width / 2 - dx / 2, y = height * 0.6;
        await send("touchStart", x, y);
        for (let i = 1; i <= steps; i++) { await send("touchMove", x + (dx * i) / steps, y + (dy * i) / steps); await page.waitForTimeout(wait); }
        if (hold) await page.waitForTimeout(150);
        if (shot) await page.screenshot({ path: `${ART}/${shot}.png` });
        await send("touchEnd");
        await page.waitForTimeout(500);
      };
      const now = () => page.evaluate(() => ({
        days: [...document.querySelectorAll("[data-day-timeline]")].map((x) => x.dataset.dayTimeline).join(),
        strip: [...document.querySelectorAll('nav a[aria-current="date"]')].map((a) => new URL(a.href).searchParams.get("datum")).join(),
        url: new URLSearchParams(location.search).get("datum"),
        y: Math.round(scrollY), wide: document.documentElement.scrollWidth - innerWidth,
      }));
      const on = async (d, what, y) => {
        const s = await now();
        check(s.days === d && s.strip === d && s.url === d && s.wide <= 0 && (y === undefined || Math.abs(s.y - y) <= 1), `${w} ${what}`, JSON.stringify(s));
      };
      await page.evaluate(() => scrollTo(0, 180));
      await page.waitForTimeout(200);
      const y = (await now()).y;
      if (size !== "web") check(y > 30, `${w} the page is scrolled down first`, `(${y})`);
      await finger(-190, 6, { hold: true, shot: `dag-${size}-mid` });
      await on(plus(thu, 1), "a swipe left is the next day, page where it was", y);
      await finger(190, 6, { hold: true });
      await on(thu, "a swipe right is the day before", y);
      // Timed by the page's own events: a flick is 0.3 px per ms, so 45 px in
      // 150. A busy computer can stretch the gesture past that, and then
      // staying put is the right answer and it is made again. One under 140 ms
      // has to change the day.
      await page.evaluate(() => { for (const t of ["touchstart", "touchend"]) addEventListener(t, (e) => { (window.__t ??= {})[t] = e.timeStamp; }, { capture: true, passive: true }); });
      let took = Infinity;
      for (let i = 0; i < 8 && took >= 140; i++) {
        await finger(-45, 0, { steps: 3, wait: 4 });
        took = await page.evaluate(() => window.__t.touchend - window.__t.touchstart);
        if (process.env.VERBOSE || took >= 140) console.log(`      (${w} flick took ${Math.round(took)} ms, day ${(await now()).days})`);
        if (took >= 140 && (await now()).days !== thu) break;
      }
      await on(plus(thu, 1), "a short flick is enough", y);
      await finger(-40, 0, { hold: true });
      await on(plus(thu, 1), "a short slow one goes back", y);
      await finger(-190, 0); await finger(-190, 0);
      await on(plus(thu, 3), "to Sunday");
      await finger(-190, 0);
      await on(plus(thu, 4), "and into the next week, the strip with it");
      await finger(190, 0);
      await on(plus(thu, 3), "and back into the one before");
      await page.evaluate(() => scrollTo(0, 0));
      const before = 0;
      await finger(20, -120, { hold: true });
      const after = await now();
      check(after.days === plus(thu, 3) && (size === "web" || after.y > before), `${w} up and down only scrolls`, JSON.stringify(after));
      await page.locator("nav a", { hasText: "10" }).first().tap();
      await page.waitForTimeout(500);
      await on(plus(thu, -2), "a tap in the strip still works");
      for (let i = 0; i < 4; i++) await finger(-120, 0, { steps: 4 }).then(() => {});
      await on(plus(thu, 2), "four quick ones are four days");
      await page.context().close();
    }));
  },

  /** Shown at once, put back on a no. The writes are answered here: nothing reaches the database. */
  async atonce() {
    const page = await phone(webkit);
    await login(page, WORKERS[3]);
    const no = (r) => new Promise((go) => setTimeout(go, 700)).then(() => r.fulfill({ status: 500, json: { message: "nej" } }));

    let refuse = false;
    await page.route("**/rest/v1/forval*", (r) => r.request().method() === "GET" ? r.fulfill({ json: [] }) : refuse ? no(r) : r.fulfill({ status: 201, json: [] }));
    await page.goto(`${BASE}/min-kalender/`);
    await page.locator("[data-date]").nth(10).waitFor({ timeout: 20000 });
    await page.getByRole("button", { name: /Nästa månad/i }).first().click();
    await page.waitForTimeout(500);
    const marked = () => page.locator("[data-date]").evaluateAll((x) => x.filter((e) => /kan jobba$/.test(e.getAttribute("aria-label"))).map((e) => e.dataset.date.slice(8)).join());
    await page.locator("[data-date]").nth(8).tap();
    await page.waitForTimeout(400);
    refuse = true;
    await page.locator("[data-date]").nth(10).tap();
    await page.waitForTimeout(100);
    const quick = await marked();
    await page.getByText(/kunde inte markeras/).waitFor({ timeout: 5000 });
    check(quick === "09,11" && (await marked()) === "09", "a day is marked at once, and unmarked with a message when refused", `${quick} then ${await marked()}`);

    const offer = (n) => ({ pass_id: `00000000-0000-0000-0000-00000000000${n}`, work_date: `2099-01-0${n}`, start_time: "07:00:00", end_time: "16:00:00", planned_hours: 8, project_name: n === 5 ? "Villa Björken" : "Villa Granen", site_address: "Björkvägen 3" });
    await page.route("**/rest/v1/my_offer*", (r) => r.fulfill({ json: [offer(5), offer(6)] }));
    await page.route("**/rest/v1/rpc/accept_offer", no);
    await page.goto(`${BASE}/`);
    await page.getByText("Villa Björken").waitFor({ timeout: 20000 });
    await page.getByRole("button", { name: /^Acceptera/i }).first().tap();
    await page.waitForTimeout(100);
    const gone = !(await page.getByText("Villa Björken").count());
    const early = await page.getByText("Passet är ditt").count();
    await page.getByText(/Passet kunde inte tas/).waitFor({ timeout: 5000 });
    check(gone && !early && (await page.getByText("Villa Björken").count()) === 1, "an offer leaves at once, is not called booked, and comes back when refused", `gone ${gone} early ${early}`);

    // Opened again: last time's rows while the question is on its way.
    const go = (p) => page.evaluate((x) => window.next.router.push(x), p);
    await page.route("**/rest/v1/my_shift*", (r) => r.fulfill({ json: [{ id: "00000000-0000-0000-0000-000000000001", work_date: "2099-01-04", start_time: "07:00:00", end_time: "16:00:00", project_name: "Kvarteret Eken", site_address: "Storgatan 12", confirmed_hours: null, filed: false, day_confirmed: false }] }));
    await go("/mina-pass/");
    await page.getByText("Kvarteret Eken").first().waitFor({ timeout: 10000 });
    await go("/");
    await page.waitForURL((u) => u.pathname === "/");
    await page.unroute("**/rest/v1/my_shift*");
    await page.route("**/rest/v1/my_shift*", (r) => new Promise((ok) => setTimeout(ok, 3000)).then(() => r.fulfill({ json: [] })));
    await page.waitForTimeout(300);
    const t = Date.now();
    await go("/mina-pass/");
    await page.waitForURL(/mina-pass/);
    await page.getByText("Kvarteret Eken").first().waitFor({ timeout: 2500 });
    check(Date.now() - t < 1000, `a screen opened again shows its rows in ${Date.now() - t} ms, before the database answers`);
    await page.getByText("Kvarteret Eken").first().waitFor({ state: "detached", timeout: 6000 });
    ok("and the answer replaces them");

    await go("/");
    await page.getByRole("button", { name: /^Profil/ }).tap();
    await page.getByRole("button", { name: "Logga ut" }).tap();
    await page.waitForURL(/login/, { timeout: 12000 });
    // The same page load, somebody else: nothing of the last person's is drawn.
    await page.locator('input[type="email"]').fill(WORKERS[2].email);
    await page.locator('input[type="password"]').fill(WORKERS[2].password);
    await page.evaluate(() => { window.__seen = false; new MutationObserver(() => { if (document.body.innerText.includes("Villa")) window.__seen = true; }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
    await page.unroute("**/rest/v1/my_offer*");
    await page.route("**/rest/v1/my_offer*", (r) => r.fulfill({ json: [] }));
    await page.getByRole("button", { name: "Logga in", exact: true }).click();
    await page.getByRole("button", { name: /^Profil/ }).waitFor({ timeout: 25000 });
    await page.waitForTimeout(500);
    check(!(await page.evaluate(() => window.__seen)), "the next person to sign in sees none of it");
    await page.context().close();
  },

  /** Invariant 8 on the calendars: Stresstest AB has shifts on deleted projects on 25 December. */
  async deleted() {
    const page = await phone();
    await login(page, ADMIN);
    await page.goto(`${BASE}/kalender/`);
    await page.locator("[data-date], main a[href*='datum=2026-12-25'], [data-day]").first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
    check(!(await page.locator("body").innerText()).split("\n").includes("Projekt"), "no nameless project on the calendar");
    await page.goto(`${BASE}/dag/?datum=2026-12-25`);
    await page.locator('[data-day-timeline="2026-12-25"][aria-busy=false]').waitFor({ timeout: 20000 });
    check((await page.locator('[data-pass-block]').count()) === 0, "and none on its day");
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

  /** The worker's home, in each state it has, and Mina Pass's three tabs. Answers mocked: nothing is stamped. */
  async hem() {
    const first = await phone();
    await login(first, WORKERS[3]);
    const storageState = await first.context().storageState();
    await first.context().close();
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
    const shift = (over) => ({ id: "00000000-0000-0000-0000-000000000001", work_date: today, start_time: "07:00:00", end_time: "23:59:00", project_name: "Kvarteret Eken", site_address: "Storgatan 12, 111 23 Stockholm", clock_in: null, clock_out: null, cancelled_at: null, lunch_since: null, ...over });
    const offer = { pass_id: "00000000-0000-0000-0000-000000000002", work_date: "2099-01-05", start_time: "07:00:00", end_time: "16:00:00", planned_hours: 8, project_name: "Villa Björken", site_address: "Björkvägen 3" };
    const STATES = { idag: [[shift()], [offer]], inne: [[shift({ clock_in: new Date().toISOString() })], [offer]], kommande: [[shift({ work_date: "2099-01-04" })], [offer]], tomt: [[], []] };
    const SIZES = [["320", 320, 568], ["se", 375, 667], ["notch", 390, 844], ["island", 393, 852], ["max", 440, 956], ["desktop", 1280, 800]];
    await Promise.all(SIZES.map(async ([size, width, height]) => {
      const page = await phone(webkit, { viewport: { width, height }, storageState });
      let state = "idag";
      // The query for the clock is bounded by today; a later shift is only in the other one.
      await page.route("**/rest/v1/my_shift*", (r) => r.fulfill({ json: state === "kommande" && r.request().url().includes("lunch_since") ? [] : STATES[state][0] }));
      await page.route("**/rest/v1/my_offer*", (r) => r.fulfill({ json: STATES[state][1] }));
      const navAt = {};
      for (state of Object.keys(STATES)) {
        await page.goto(`${BASE}/`);
        await page.getByText(state === "tomt" ? "Inga pass att svara på." : "Villa Björken").waitFor({ timeout: 20000 });
        await page.getByText(state === "tomt" ? "Inga kommande pass" : "Kvarteret Eken").first().waitFor();
        await page.waitForTimeout(500);
        const m = await page.evaluate(() => {
          const box = (e) => { const r = e?.getBoundingClientRect(); return r && { l: r.left, r: r.right, t: r.top, b: r.bottom, m: (r.top + r.bottom) / 2 }; };
          const by = (sel, re) => [...document.querySelectorAll(sel)].find((e) => re.test(e.getAttribute("aria-label") ?? e.textContent));
          const h = document.querySelector("h1"), range = document.createRange(); range.selectNodeContents(h);
          return { h1: [...document.querySelectorAll("h1")].map((x) => x.textContent).join(), title: box(range), menu: box(by("button", /^Meny/)), bell: box(by("a,button", /^Notis/)),
            card: box(document.querySelector("[data-nasta-empty], a[href*='maps.google']")), stamp: box(by("button", /^Stämpla (In|Ut)$/)), nav: box(by("a", /^Mina Pass/)), offer: box(by("div", /^Acceptera pass$/i)),
            text: document.body.innerText, wide: document.documentElement.scrollWidth - innerWidth };
        });
        const w = `${size} ${state}:`;
        const off = (m.title.l + m.title.r) / 2 - (m.menu.r + m.bell.l) / 2;
        if (m.h1 !== "Hem" || Math.abs(off) > 1.5 || Math.abs(m.title.m - m.menu.m) > 1.5) bad(`${w} title ${m.h1} off ${off}, ${m.title.m - m.menu.m}`);
        const stamps = state === "idag" || state === "inne";
        const order = [m.menu, m.card, ...(stamps ? [m.stamp] : []), m.nav, m.offer];
        if (order.some((x, i) => !x || (i && x.t < order[i - 1].b)) || Boolean(m.stamp) !== stamps) bad(`${w} order ${JSON.stringify(order)}`);
        if (/Svara på pass|Se till att du är ledig/.test(m.text)) bad(`${w} the old lines are still there`);
        if (m.wide > 0) bad(`${w} scrolls sideways`);
        if (size !== "320" && stamps && m.stamp.b > height - 20) bad(`${w} Stämpla is below the fold at ${m.stamp.b}`);
        navAt[state] = m.nav.t;
        await page.screenshot({ path: `${ART}/hem-${size}-${state}.png` });
      }
      check(Math.abs(navAt.kommande - navAt.tomt) <= 4, `${size}: the home in four states; what is under Nästa pass stands still without one`, JSON.stringify(navAt));

      await page.goto(`${BASE}/mina-pass/`);
      const tabs = page.getByRole("group", { name: "Visa som" }).getByRole("button");
      await tabs.first().waitFor({ timeout: 20000 });
      check((await tabs.allTextContents()).join() === "Kommande,Kalender,Tillgänglighet", `${size}: the three tabs`, await tabs.allTextContents());
      const spill = [];
      for (let i = 0; i < 3; i++) {
        await tabs.nth(i).click();
        await page.waitForTimeout(150);
        spill.push(...await tabs.evaluateAll((x) => { const g = x[0].parentElement.getBoundingClientRect(); return x.flatMap((b) => { const q = document.createRange(); q.selectNodeContents(b); const t = q.getBoundingClientRect(), r = b.getBoundingClientRect(); const room = Math.min(t.left - r.left, r.right - t.right); return room < 4 || r.right > g.right || r.left < g.left || t.height > 30 ? [`${b.textContent} ${room.toFixed(1)}`] : []; }); }));
        await page.screenshot({ path: `${ART}/tabs-${size}-${i}.png` });
      }
      check(!spill.length, `${size}: every tab's word is inside its thumb`, spill.join(", "));
      await page.context().close();
    }));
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

  async settings() {
    const page = await phone();
    await login(page, ADMIN);
    // The save is answered here, so the company's own row is never written.
    let refuse = false, writes = 0;
    await page.route("**/rest/v1/bolag_settings*", (r) => {
      if (r.request().method() === "GET") return r.continue();
      writes++;
      return refuse ? r.fulfill({ status: 500, json: { message: "no" } }) : r.fulfill({ status: 201, body: "" });
    });
    await page.goto(`${BASE}/installningar/`);
    const ORANGE = "rgb(232, 122, 70)", WHITE = "rgb(255, 255, 255)";
    const rast = page.getByRole("button", { name: "Spara Rast Förslag", exact: true });
    const antal = page.getByRole("button", { name: "Spara antal", exact: true });
    const colour = (b) => b.evaluate((e) => getComputedStyle(e).backgroundColor);
    const is = async (b, want, m) => {
      let got; for (let i = 0; i < 40 && (got = await colour(b)) !== want; i++) await page.waitForTimeout(100);
      check(got === want, m, got);
    };
    const first = page.getByLabel("Preset 1 minuter"), val5 = page.getByLabel("Val 5 antal arbetare");
    // The default buttons open when the company's own values have arrived.
    await page.locator("button[aria-pressed]:not([disabled])").first().waitFor({ timeout: 15000 });
    await is(rast, WHITE, "Spara Rast Förslag is white with nothing changed");
    await is(antal, WHITE, "Spara antal is white with nothing changed");
    check(await rast.isDisabled() && await antal.isDisabled(), "and neither can be pressed");
    await page.screenshot({ path: `${ART}/settings-rest.png`, fullPage: true });
    const was = await first.inputValue(), was5 = await val5.inputValue();
    const other = was === "20" ? "25" : "20", other5 = was5 === "30" ? "29" : "30";
    await first.fill(other);
    await is(rast, ORANGE, "a changed rast turns its own button orange");
    await is(antal, WHITE, "and not the other one");
    await page.screenshot({ path: `${ART}/settings-changed.png`, fullPage: true });
    await first.fill(was);
    await is(rast, WHITE, "typed back, it is white again");
    await first.fill("");
    await is(rast, ORANGE, "an emptied field is a change");
    await first.fill(other);
    refuse = true;
    await rast.click();
    await page.waitForTimeout(600);
    await is(rast, ORANGE, "a refused save leaves it orange");
    refuse = false;
    await rast.click();
    await is(rast, WHITE, "a saved one is white");
    await val5.fill(other5);
    await is(antal, ORANGE, "a changed antal turns its own button orange");
    await antal.click();
    await is(antal, WHITE, "and white once saved");
    check(writes === 3, "three saves were sent", String(writes));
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
