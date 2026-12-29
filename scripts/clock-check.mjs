#!/usr/bin/env node
/**
 * The loading clock and the skeletons (src/components/clock-loader.tsx), with
 * the network slowed down, against a build served on BASE_URL:
 *
 *   BASE_URL=http://localhost:4175 node scripts/clock-check.mjs
 *
 *   open      every role at notch, Dynamic Island and web size, in WebKit and
 *             the first two in Chromium: the clock covers the screen to its
 *             edges, is one clock from the first frame until the page is there
 *             with no empty frame after it, and is gone when the data is
 *   ratio     both hands' angles over time: 12 to 1, clockwise, from 10:06, and
 *             going on while the page's own thread is blocked
 *   still     prefers-reduced-motion: 10:06 and staying there
 *   late      "Försök igen" after ten seconds and not before, and it reloads;
 *             also when none of the app's script ever arrives
 *   moves     a quick page change never shows it, a slow one does, and the day
 *             page never does, swiped or tapped
 *   skeletons every page that used to say "Laddar…": nothing says it now
 *
 * ONLY=open,ratio,... runs parts. NEGATIVE=ratio gives the hour hand the wrong
 * speed, NEGATIVE=twice restarts the clock at each handover: both must fail.
 * Reads only, as the Stresstest AB accounts. Pictures in artifacts/clock.
 */
import { chromium, webkit } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:4175";
const NEG = process.env.NEGATIVE ?? "";
const want = (n) => !process.env.ONLY || process.env.ONLY.split(",").includes(n);
const ART = "artifacts/clock";
mkdirSync(ART, { recursive: true });

const acc = Object.values(JSON.parse(readFileSync("artifacts/stress/accounts.json", "utf8")));
const WHO = {
  admin: { email: required("STRESS_ADMIN_EMAIL"), password: required("STRESS_ADMIN_PASSWORD") },
  ledare: acc.find((a) => a.role === "arbetsledare"),
  arbetare: acc.find((a) => a.role === "arbetare"),
};
const SIZES = { notch: [390, 844, 47, 34], island: [393, 852, 59, 34], web: [1280, 800, 0, 0] };
const FEMTIO = "1d678e0a-3360-496d-81d8-b0a7914dc561";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const check = (cond, m, extra = "") => { if (!cond) failed++; console.log(cond ? `  ok  ${m}` : `  !!  ${m} ${extra}`); };

const engines = { webkit: await webkit.launch(), chromium: await chromium.launch() };
const states = {};

/** What each frame shows, from the first one; read back as window.__seen. */
const WATCH = ({ sat, sab, neg }) => {
  const put = () => {
    if (!document.documentElement) return false;
    const s = document.createElement("style");
    s.textContent = `:root{--sat:${sat}px!important;--sab:${sab}px!important}`
      + (neg === "ratio" ? ".clock-hour{animation-duration:9s!important}" : "");
    document.documentElement.append(s);
    return true;
  };
  if (!put()) new MutationObserver((_, o) => { if (put()) o.disconnect(); }).observe(document, { childList: true });
  if (neg === "twice") Element.prototype.getAnimations = () => [];
  window.__angle = (name) => {
    const e = document.querySelector(`.clock-${name}`);
    if (!e) return null;
    const m = new DOMMatrix(getComputedStyle(e).transform);
    return (Math.atan2(m.b, m.a) * 180 / Math.PI + 360) % 360;
  };
  window.__seen = [];
  const look = () => {
    if (document.body) {
      const clock = document.querySelector("[data-clock-loader]");
      const shown = !!clock && getComputedStyle(clock).visibility === "visible";
      const page = !!document.querySelector("main,[data-screen]");
      window.__seen.push([document.timeline.currentTime, shown ? "clock" : page ? "page" : "empty", shown ? window.__angle("minute") : null, location.pathname]);
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

async function open(engine, role, size, extra = {}) {
  const [width, height, sat, sab] = SIZES[size];
  const ctx = await engines[engine].newContext({
    viewport: { width, height }, deviceScaleFactor: 2, hasTouch: size !== "web", locale: "sv-SE",
    timezoneId: "Europe/Stockholm", storageState: role ? await (states[role] ??= login(role)) : undefined, ...extra,
  });
  const page = await ctx.newPage();
  await page.addInitScript(WATCH, { sat, sab, neg: NEG });
  return page;
}
async function login(role) {
  const ctx = await engines.webkit.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login/`);
  await page.locator('input[type="email"]').fill(WHO[role].email);
  await page.locator('input[type="password"]').fill(WHO[role].password);
  await page.getByRole("button", { name: "Logga in", exact: true }).click();
  await page.getByRole("button", { name: /^Profil/ }).waitFor({ timeout: 25000 });
  const s = await ctx.storageState();
  await ctx.close();
  return s;
}
/** Every question to the database takes `ms` longer; `only` narrows it by address. */
const slow = (page, ms, only = /./) => page.route("**/rest/v1/**", async (r) => {
  if (only.test(r.request().url())) await wait(ms);
  await r.continue().catch(() => {});
});
const clockUp = (page) => page.waitForFunction(() => window.__seen?.at(-1)?.[1] === "clock", null, { timeout: 10000 });
const clockGone = (page) => page.waitForFunction(() => document.querySelector("main,[data-screen]") && !document.querySelector("[data-clock-loader]"), null, { timeout: 30000 });

const brief = (seen) => seen.filter((s, i, a) => s[1] !== a[i - 1]?.[1] || s[3] !== a[i - 1]?.[3]).map((s) => `${Math.round(s[0] - seen[0][0])}ms ${s[1]} ${s[3]}`).join(" | ");

/** Both hands sampled every frame for `ms`, as degrees turned and degrees a second. */
const turns = (page, ms) => page.evaluate((ms) => new Promise((done) => requestAnimationFrame(() => {
  const t0 = document.timeline.currentTime, at = { hour: window.__angle("hour"), minute: window.__angle("minute") };
  const first = { ...at }, sum = { hour: 0, minute: 0 };
  let back = 0;
  const step = () => {
    for (const n of ["hour", "minute"]) {
      const now = window.__angle(n), d = ((now - at[n] + 540) % 360) - 180;
      sum[n] += d; at[n] = now;
      if (d < -0.01) back++;
    }
    const t = document.timeline.currentTime - t0; // the frame's time, not the script's
    if (t < ms) requestAnimationFrame(step); else done({ first, last: { ...at }, sum, t, back });
  };
  requestAnimationFrame(step);
})), ms);

const T = {
  async open() {
    const jobs = [];
    for (const role of Object.keys(WHO)) for (const size of Object.keys(SIZES)) jobs.push(["webkit", role, size]);
    for (const role of Object.keys(WHO)) jobs.push(["chromium", role, "island"]);
    await pool(jobs, 4, async ([engine, role, size]) => {
      const w = `${engine} ${role} ${size}:`;
      const page = await open(engine, role, size);
      await slow(page, 700);
      await page.goto(`${BASE}/`, { waitUntil: "commit" });
      await clockUp(page);
      const c = await page.evaluate(() => {
        const e = document.querySelector("[data-clock-loader]"), r = e.getBoundingClientRect(), W = innerWidth, H = innerHeight;
        const d = document.querySelector(".clock-dial").getBoundingClientRect();
        const top = [[1, 1], [W - 2, 1], [1, H - 2], [W - 2, H - 2], [W / 2, H - 10], [W / 2, H / 2]].every(([x, y]) => e.contains(document.elementFromPoint(x, y)));
        return { full: r.left === 0 && r.top === 0 && r.width === W && r.height === H, top, white: getComputedStyle(e).backgroundColor === "rgb(255, 255, 255)",
          mid: Math.abs(d.left + d.width / 2 - W / 2) < 1 && Math.abs(d.top + d.height / 2 - H / 2) < 1, dial: Math.round(d.width * 10) / 10,
          word: document.querySelector("[data-clock-loader] [role=status][aria-busy=true]")?.textContent.trim() };
      });
      check(c.full && c.top && c.white && c.mid, `${w} white to every edge and on top, dial ${c.dial}px in the middle`, JSON.stringify(c));
      check(c.word === "Laddar…", `${w} says Laddar… to a screen reader only`, c.word);
      if (engine === "webkit") await page.screenshot({ path: `${ART}/clock-${role}-${size}.png` });
      await clockGone(page);
      const seen = await page.evaluate(() => window.__seen);
      const from = seen.findIndex((s) => s[1] === "clock");
      const parts = seen.slice(from).map((s) => s[1]).filter((s, i, a) => s !== a[i - 1]);
      check(parts.join(" > ") === "clock > page" || parts.join() === "clock", `${w} one clock, then the page, nothing empty between`, parts.join(" > "));
      // The hand is where the time says it is, all the way: no clock started over.
      const run = seen.slice(from).filter((s) => s[1] === "clock");
      // Measured back from the last frame; Chromium holds a new animation still for its first few.
      const end = run.at(-1);
      const off = run.filter((s) => s[0] - run[0][0] > 100).map(([t, , a]) => ((a - end[2] - (t - end[0]) * 0.24) % 360 + 540) % 360 - 180);
      const worst = Math.max(...off.map(Math.abs));
      check(run.length > 5 && worst < 5, `${w} the hand never jumps (${run.length} frames over ${Math.round(run.at(-1)[0] - run[0][0])} ms, ${worst.toFixed(1)} deg off at most)`);
      await page.context().close();
    });
  },

  async ratio() {
    await Promise.all(["webkit", "chromium"].map(async (engine) => {
      const page = await open(engine, "admin", "island");
      await slow(page, 60000, /account_directory/);
      await page.goto(`${BASE}/`, { waitUntil: "commit" });
      await clockUp(page);
      const start = await page.evaluate(() => Object.fromEntries(document.querySelector("[data-clock-loader]").getAnimations({ subtree: true })
        .filter((a) => /hour|minute/.test(a.animationName)).map((a) => [a.animationName, a.effect.getKeyframes()[0].transform])));
      check(start["clock-hour"] === "rotate(303deg)" && start["clock-minute"] === "rotate(36deg)", `${engine}: starts at 10:06`, JSON.stringify(start));
      const a = await turns(page, 4000);
      const ratio = a.sum.minute / a.sum.hour;
      console.log(`      ${engine}: hour ${a.first.hour.toFixed(1)} -> ${a.last.hour.toFixed(1)} deg, minute ${a.first.minute.toFixed(1)} -> ${a.last.minute.toFixed(1)} deg in ${Math.round(a.t)} ms`
        + `; turned ${a.sum.hour.toFixed(1)} and ${a.sum.minute.toFixed(1)}, so ${ratio.toFixed(3)} : 1`);
      check(Math.abs(ratio - 12) < 0.05 && a.back === 0, `${engine}: twelve to one, clockwise`, `(${ratio.toFixed(3)}, ${a.back} steps back)`);
      const speed = a.sum.minute / a.t * 1000;
      check(Math.abs(speed - 240) < 1, `${engine}: the minute hand takes ${(360 / speed).toFixed(2)} s a turn`);
      await page.context().close();
    }));
    // The page's thread is blocked for 1.5 s; the frames the screen still gets are the compositor's.
    const page = await open("chromium", "admin", "island");
    await slow(page, 60000, /account_directory/);
    await page.goto(`${BASE}/`, { waitUntil: "commit" });
    await clockUp(page);
    await wait(500);
    const cdp = await page.context().newCDPSession(page);
    let frames = 0, blocked = false;
    cdp.on("Page.screencastFrame", (f) => { if (blocked) frames++; cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 20 });
    await wait(300);
    blocked = true;
    await page.evaluate(() => { const t = performance.now(); while (performance.now() - t < 1500); });
    blocked = false;
    check(frames > 8, `chromium: turns while the page's thread is blocked (${frames} new frames in 1.5 s)`);
    await page.context().close();
  },

  async still() {
    const page = await open("webkit", "admin", "island", { reducedMotion: "reduce" });
    await slow(page, 60000, /account_directory/);
    await page.goto(`${BASE}/`, { waitUntil: "commit" });
    await clockUp(page);
    const at = () => page.evaluate(() => [window.__angle("hour"), window.__angle("minute")].map((x) => Math.round(x * 10) / 10));
    const a = await at(); await wait(1100); const b = await at();
    check(a.join() === "303,36" && b.join() === "303,36", `reduced motion: stands at 10:06 (${a} then ${b})`);
    await page.screenshot({ path: `${ART}/clock-reduced.png` });
    await page.context().close();
  },

  async late() {
    await Promise.all([["the account never answers", (p) => slow(p, 60000, /account_directory/)], ["no script arrives", (p) => p.route("**/_next/**/*.js", (r) => r.abort())],
      ["the account never answers, chromium", (p) => slow(p, 60000, /account_directory/)]].map(async ([name, block], i) => {
      const page = await open(i === 2 ? "chromium" : "webkit", "admin", i ? "notch" : "island");
      await block(page);
      await page.goto(`${BASE}/`, { waitUntil: "commit" });
      await clockUp(page);
      const again = page.getByRole("button", { name: "Försök igen" });
      const since = () => page.evaluate(() => performance.now() - window.__seen.find((s) => s[1] === "clock")[0]);
      await wait(9000 - await since());
      check(!(await again.isVisible()), `${name}: nothing extra after 9 s`);
      await again.waitFor({ timeout: 5000 });
      const t = await since();
      check(t > 9700 && t < 11500 && await page.getByText("Det tar längre tid än vanligt.").isVisible(), `${name}: the way out after ${(t / 1000).toFixed(1)} s`);
      await page.screenshot({ path: `${ART}/clock-late-${i}.png` });
      const [nav] = await Promise.all([page.waitForEvent("framenavigated", { timeout: 5000 }).catch(() => null), again.click()]);
      check(!!nav, `${name}: Försök igen reloads the page`);
      await page.context().close();
    }));
  },

  async moves() {
    await Promise.all([80, 1500].map(async (ms) => {
      const page = await open("webkit", "admin", "island");
      await page.goto(`${BASE}/projekt/`);
      await clockGone(page);
      await page.waitForFunction(() => window.next?.router && !document.querySelector("[aria-busy=true]"), null, { timeout: 20000 });
      // Answered here, so the time is exactly what it says.
      await page.route("**/rest/v1/project?*", async (r) => {
        if (!r.request().url().includes("id=eq.")) return r.continue();
        await wait(ms);
        await r.fulfill({ json: { id: FEMTIO, name: "Ett projekt", site_address: "Gatan 1", start_date: "2026-12-01", services: null, bestallare_address: "Gatan 2", bestallare_bolag: "Bolaget AB", bestallare_orgnr: "556000-0000" } });
      });
      await page.goto(`${BASE}/projekt/`); // prefetched
      await clockGone(page);
      await wait(2500);
      await page.evaluate((id) => { window.__seen.length = 0; window.next.router.push(`/projekt/redigera/?id=${id}`); }, FEMTIO);
      await page.getByRole("button", { name: "Spara ändringar" }).waitFor({ timeout: 15000 });
      const seen = await page.evaluate(() => window.__seen);
      const here = seen.findIndex((s) => s[3].includes("redigera")), first = seen.findIndex((s) => s[1] === "clock");
      if (ms < 150) check(first < 0, `a move that takes ${ms} ms shows no clock`, brief(seen));
      else check(first >= 0 && seen[first][0] - seen[here][0] > 120 && seen[first][0] - seen[here][0] < 450, `a move that takes ${ms} ms shows it after ${Math.round(seen[first]?.[0] - seen[here]?.[0])} ms`);
      check(!seen.some((s) => s[1] === "empty"), `a move that takes ${ms} ms has no empty frame`, brief(seen));
      await page.context().close();
    }));

    const page = await open("chromium", "admin", "island", { isMobile: true });
    await page.goto(`${BASE}/dag/?datum=2026-12-03`);
    await page.locator('[data-day-timeline="2026-12-03"]').waitFor({ timeout: 20000 });
    await clockGone(page);
    await slow(page, 800);
    await page.evaluate(() => { window.__seen.length = 0; });
    const cdp = await page.context().newCDPSession(page);
    const url = page.url();
    for (let n = 0; n < 3; n++) {
      const at = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 520 }] });
      await at("touchStart", 340);
      for (let x = 320; x >= 60; x -= 26) { await at("touchMove", x); await wait(12); }
      await at("touchEnd");
      await wait(600);
    }
    const seen = await page.evaluate(() => window.__seen);
    check(page.url() !== url, `three swipes moved the day (${new URL(page.url()).searchParams.get("datum")})`);
    check(seen.length > 60 && !seen.some((s) => s[1] !== "page"), `the day page never shows the clock while swiped (${seen.length} frames)`);
    await page.context().close();
  },

  async skeletons() {
    const day = "projekt=475666cc-2854-480d-a538-55a2691b3936&datum=2026-10-14";
    const PAGES = [
      ["admin", "/timmar/"], ["admin", "/pass/"], ["admin", `/granska/?${day}`], ["admin", "/konto/"], ["admin", "/dag/projekt/?datum=2026-12-03&projekt=" + FEMTIO],
      ["admin", "/dag/arende/?id=00000000-0000-4000-8000-000000000000"], ["ledare", "/"], ["ledare", "/bekrafta/"], ["ledare", "/timmar/"], ["arbetare", "/"], ["arbetare", "/acceptera/"], ["arbetare", "/konto/"], ["arbetare", "/timmar/"],
    ];
    const jobs = PAGES.flatMap(([role, path], i) => [[role, path, "island"], [role, path, i % 2 ? "web" : "notch"]]);
    await pool(jobs, 5, async ([role, path, size]) => {
      const page = await open("webkit", role, size);
      const who = `${role} ${path.split("?")[0]} ${size}`;
      const file = `${ART}/skeleton-${role}-${path.split("?")[0].replace(/\W+/g, "_")}-${size}`;
      await slow(page, 2500, /rest\/v1\/(?!account_directory|rpc\/tenant_status|rpc\/current)/);
      await page.goto(BASE + path);
      const up = await page.waitForFunction(() => document.querySelector("main [aria-busy=true], [data-screen] [aria-busy=true]") && !document.querySelector("[data-clock-loader]"), null, { timeout: 20000 }).then(() => true, () => false);
      check(up, `${who}: grey shapes while it waits`);
      const words = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => !e.children.length && /Laddar|Hämtar/.test(e.textContent) && !e.matches("script,style") && e.getBoundingClientRect().width > 2).map((e) => e.textContent));
      check(!words.length, `${who}: no loading word to be seen`, words.join());
      await page.screenshot({ path: `${file}-a.png` });
      await page.waitForFunction(() => !document.querySelector("[aria-busy=true]:not([inert] *)"), null, { timeout: 25000 }).then(() => check(true, `${who}: and they go`), () => check(false, `${who}: still waiting after 25 s`));
      await wait(300);
      await page.screenshot({ path: `${file}-b.png` });
      await page.context().close();
    });
  },
};

async function pool(jobs, n, run) {
  const left = [...jobs];
  await Promise.all(Array.from({ length: n }, async () => {
    for (let j; (j = left.shift());) await run(j).catch((e) => check(false, `${j.join(" ")}: ${e.message.split("\n")[0]}`));
  }));
}

for (const [name, run] of Object.entries(T)) if (want(name)) {
  console.log(`\n${name}`);
  await run().catch((e) => check(false, `${name}: ${e.message.split("\n")[0]}`));
}
for (const b of Object.values(engines)) await b.close();
console.log(failed ? `\n${failed} FAILED` : "\nall green");
process.exit(failed ? 1 : 0);
