#!/usr/bin/env node
/**
 * How fast the app is on a slow phone, as numbers. Reads only.
 *
 *   BASE_URL=http://localhost:4175 node scripts/perf.mjs
 *   BEFORE_URL=http://localhost:4174 BASE_URL=... node scripts/perf.mjs   both, side by side
 *   RUNS=3 CPU=4 ONLY=start,pages,frames
 *
 *   start   a cold start of the startsida, per role: first paint, the screen
 *           with its data on it, and blocking time (long tasks over 50 ms)
 *   pages   moving to a page inside the app, first time and again: when its
 *           title is there, and when its data is
 *   frames  frames later than 25 ms while something moves
 *
 * Chromium at 393x852 with the processor slowed CPU times, against the real
 * database, so the network's own weather is in every figure: the median of
 * RUNS, with the two builds taking turns.
 */
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { required } from "./env.mjs";

const BUILDS = [["before", process.env.BEFORE_URL], ["now", process.env.BASE_URL ?? "http://localhost:4175"]].filter(([, u]) => u);
const RUNS = Number(process.env.RUNS ?? 3), CPU = Number(process.env.CPU ?? 4);
const want = (n) => !process.env.ONLY || process.env.ONLY.split(",").includes(n);
const people = Object.values(JSON.parse(readFileSync("artifacts/stress/accounts.json", "utf8")));
const WHO = {
  admin: { email: required("STRESS_ADMIN_EMAIL"), password: required("STRESS_ADMIN_PASSWORD") },
  arbetsledare: people.find((a) => a.role === "arbetsledare"),
  arbetare: people.filter((a) => a.role === "arbetare")[5],
};
const PAGES = {
  admin: ["/kalender/", "/projekt/", "/historik/", "/konton/", "/snabb/", "/dag/?datum=2026-11-12", "/arbetsdagbok/", "/notiser/"],
  arbetare: ["/mina-pass/", "/oppna-pass/", "/konto/"],
};

const browser = await chromium.launch();
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const rows = {};
const note = (row, build, ms) => ((rows[row] ??= {})[build] ??= []).push(ms);

/** In the page: is there a screen, and is nothing on it still being fetched? */
const PROBE = () => {
  window.__long = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push([e.startTime, e.duration]); }).observe({ type: "longtask", buffered: true });
  const busy = () => [...document.querySelectorAll("p,span,div,h1")].some((e) => !e.children.length && /^\s*(Laddar|Hämtar)/.test(e.textContent)) || !!document.querySelector("[aria-busy=true]:not([inert] *)");
  /** Resolves with [title there, data there]; data counts once it has held for 250 ms. */
  window.__shown = (path, from) => new Promise((done) => {
    let title = 0, still = 0;
    const look = () => {
      const t = performance.now() - from;
      const here = !path || location.pathname === path;
      const head = here && document.querySelector("h1, main, [data-screen]");
      if (head && !title) title = t;
      if (head && !busy()) { still ||= t; if (t - still > 250) return done([title, still]); } else still = 0;
      if (t > 15000) return done([title, 15000]);
      requestAnimationFrame(look);
    };
    look();
  });
};

const states = {};
async function open(build, url, role) {
  if (!states[build + role]) {
    const c = await browser.newContext(); const p = await c.newPage();
    await p.goto(`${url}/login/`);
    await p.locator('input[type="email"]').fill(WHO[role].email);
    await p.locator('input[type="password"]').fill(WHO[role].password);
    await p.getByRole("button", { name: "Logga in", exact: true }).click();
    await p.getByRole("button", { name: /^Profil/ }).waitFor({ timeout: 25000 });
    states[build + role] = await c.storageState();
    await c.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true, locale: "sv-SE", timezoneId: "Europe/Stockholm", storageState: states[build + role] });
  const page = await ctx.newPage();
  await page.addInitScript(PROBE);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  return { ctx, page, cdp };
}

for (let run = 0; run < RUNS; run++) for (const [build, url] of BUILDS) {
  if (want("start")) for (const role of Object.keys(WHO)) {
    const { ctx, page } = await open(build, url, role);
    await page.goto(`${url}/`, { waitUntil: "commit" });
    await page.waitForFunction(() => document.querySelector("[data-screen], h1") && window.__shown);
    const [, data] = await page.evaluate(() => window.__shown("/", 0));
    await page.waitForTimeout(600);
    const m = await page.evaluate(() => ({
      fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0,
      tbt: window.__long.reduce((s, [, d]) => s + d - 50, 0),
    }));
    note(`start ${role}: first paint`, build, m.fcp);
    note(`start ${role}: data shown`, build, data);
    note(`start ${role}: blocked`, build, m.tbt);
    await ctx.close();
  }

  if (want("pages")) for (const role of Object.keys(PAGES)) {
    const { ctx, page } = await open(build, url, role);
    await page.goto(`${url}/`);
    await page.evaluate(() => window.__shown("/", performance.now()));
    await page.waitForTimeout(1500);            // what is prefetched, is
    for (const round of ["first", "again"]) for (const path of PAGES[role]) {
      const [title, data] = await page.evaluate((p) => { const t = performance.now(); window.next.router.push(p); return window.__shown(p.split("?")[0], t); }, path);
      const name = path.split("/")[1];
      note(`${name} ${round}: page`, build, title);
      note(`${name} ${round}: data`, build, data);
      await page.evaluate(() => { const t = performance.now(); window.next.router.push("/"); return window.__shown("/", t); });
      await page.waitForTimeout(200);
    }
    await ctx.close();
  }

  if (want("frames")) {
    const { ctx, page, cdp } = await open(build, url, "admin");
    /** Late frames while `act` runs and for the time it takes to settle. */
    const frames = async (name, act, ms = 700) => {
      await page.waitForTimeout(500);
      await page.evaluate(() => { window.__f = []; let last = performance.now(); const tick = (t) => { window.__f?.push(t - last); last = t; if (window.__f) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await act();
      await page.waitForTimeout(ms);
      const late = await page.evaluate(() => { const f = window.__f.slice(1); window.__f = null; return [f.filter((d) => d > 25).length, Math.max(...f)]; });
      note(`${name}: late frames`, build, late[0]);
      note(`${name}: longest frame`, build, late[1]);
    };
    const swipe = async (dx, y) => {
      const send = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      const x = 196 - dx / 2;
      await send("touchStart", x);
      for (let i = 1; i <= 15; i++) { await send("touchMove", x + (dx * i) / 15); await page.waitForTimeout(10); }
      await send("touchEnd");
    };
    await page.goto(`${url}/`);
    await page.evaluate(() => window.__shown("/", performance.now()));
    await frames("menu opens", () => page.getByRole("button", { name: /^Meny/ }).tap());
    await page.goto(`${url}/kalender/`);
    await page.locator("[data-date]").nth(10).waitFor({ timeout: 20000 });
    await frames("calendar, next month", () => page.getByRole("button", { name: /Nästa månad/i }).first().tap(), 1200);
    await page.goto(`${url}/snabb/`);
    await page.locator("[data-date]").nth(10).waitFor({ timeout: 20000 });
    await frames("Skiftfabrik, a day chosen", () => page.locator("[data-date]").nth(12).tap());
    for (const i of [14, 16, 18, 20]) await page.locator("[data-date]").nth(i).tap();
    if (!(await page.locator("[data-day-chip]").count())) await page.getByRole("button", { name: "3 st" }).tap();
    await page.locator("[data-day-strip]").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 200));
    await frames("Skiftfabrik, day wheel", () => swipe(-200, 520), 1200);
    await ctx.close();
  }
}
await browser.close();

const names = BUILDS.map(([b]) => b);
console.log("".padEnd(40) + names.map((n) => n.padStart(9)).join(""));
for (const [row, by] of Object.entries(rows)) console.log(row.padEnd(40) + names.map((n) => String(Math.round(median(by[n] ?? [0]))).padStart(9)).join(""));
mkdirSync("artifacts/perf", { recursive: true });
writeFileSync("artifacts/perf/latest.json", JSON.stringify(rows, null, 1));
