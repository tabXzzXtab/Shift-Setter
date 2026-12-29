#!/usr/bin/env node
/**
 * The loading clock and the skeletons (src/components/clock-loader.tsx), with
 * the network slowed down, against a build served on BASE_URL:
 *
 *   BASE_URL=http://localhost:4175 node scripts/clock-check.mjs
 *
 *   open      every role at notch, Dynamic Island, 375x667 and web size, in WebKit
 *             and once in Chromium: the clock covers the screen to its
 *             edges, is one clock from the first frame until the page is there
 *             with no empty frame after it, and is gone when the data is
 *   ratio     both hands' angles over time: 12 to 1, clockwise, from 10:06, and
 *             going on while the page's own thread is blocked
 *   still     prefers-reduced-motion: 10:06 and staying there
 *   late      "Försök igen" after ten seconds and not before, and it reloads;
 *             also when none of the app's script ever arrives
 *   leave     the page is there from the first frame of the clock's fade, which
 *             is opacity only, about 180 ms, and lets a tap through; none with
 *             reduced motion
 *   moves     a quick page change never shows it, a slow one does, and the day
 *             page never does, swiped or tapped
 *   skeletons every page that used to say "Laddar…": nothing says it now
 *   shapes    the grey shapes against the cards that replace them: same place,
 *             height and corners; and all of them at the same point of the pulse
 *
 * ONLY=open,ratio,... runs parts. NEGATIVE=ratio gives the hour hand the wrong
 * speed, NEGATIVE=twice restarts the clock at each handover, NEGATIVE=block lets
 * the fading clock take taps, NEGATIVE=shapes makes every shape 12px taller: all
 * must fail.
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
const SIZES = { notch: [390, 844, 47, 34], island: [393, 852, 59, 34], small: [375, 667, 20, 0], web: [1280, 800, 0, 0] };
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
      + (neg === "ratio" ? ".clock-hour{animation-duration:12s!important}" : "")
      + (neg === "block" ? "[data-clock-leaving]{pointer-events:auto!important}" : "") + (neg === "shapes" ? "[aria-busy] .bone-pulse{padding-bottom:12px}" : "");
    document.documentElement.append(s);
    return true;
  };
  if (!put()) new MutationObserver((_, o) => { if (put()) o.disconnect(); }).observe(document, { childList: true });
  if (neg === "block") Object.defineProperty(HTMLElement.prototype, "inert", { set() {}, get: () => false });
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
      const off = run.filter((s) => s[0] - run[0][0] > 100).map(([t, , a]) => ((a - end[2] - (t - end[0]) * 0.18) % 360 + 540) % 360 - 180);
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
      check(Math.abs(speed - 180) < 1, `${engine}: the minute hand takes ${(360 / speed).toFixed(2)} s a turn`);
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

  async leave() {
    const WATCHFADE = (slowly) => {
      window.__fade = [];
      const look = () => {
        const e = document.querySelector("[data-clock-leaving]");
        if (e) {
          const s = getComputedStyle(e), fade = e.getAnimations()[0], t = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
          if (slowly && fade) fade.playbackRate = 0.02;
          window.__fade.push({ t: document.timeline.currentTime, o: Number(s.opacity), page: !!document.querySelector("main,[data-screen]"), through: !!t && !e.contains(t), only: fade ? Object.keys(fade.effect.getKeyframes()[0]).filter((k) => !/offset|easing|composite/i.test(k)).join() : "", ms: fade?.effect.getTiming().duration, busy: !!e.querySelector("[aria-busy],[role=status]"), n: document.querySelectorAll("[data-clock-leaving]").length });
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    };
    // One at a time: 180 ms is timed here, and a busy processor would be what it measured.
    for (const [engine, slowly] of [["webkit", false], ["chromium", false], ["webkit", true], ["chromium", true]]) {
      const page = await open(engine, "ledare", "island");
      await page.addInitScript(WATCHFADE, slowly);
      await slow(page, 500);
      await page.goto(`${BASE}/`, { waitUntil: "commit" });
      await clockUp(page);
      await clockGone(page);
      if (slowly) {
        await page.locator("[data-clock-leaving]").waitFor({ state: "attached", timeout: 3000 }).catch(() => {});
        // The middle of the bell, by coordinates: a tap as a finger makes it.
        const b = await page.getByRole("button", { name: "Meny" }).boundingBox();
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        const up = await page.getByRole("dialog").first().waitFor({ timeout: 2500 }).then(() => true, () => false);
        const still = await page.evaluate(() => Number(getComputedStyle(document.querySelector("[data-clock-leaving]") ?? document.body).opacity));
        check(up && still < 1, `${engine}: a tap under the fading clock opens the menu (clock at ${still.toFixed(2)})`);
        await page.screenshot({ path: `${ART}/leave-${engine}.png` });
      } else {
        await wait(700);
        const f = await page.evaluate(() => window.__fade), left = await page.evaluate(() => document.querySelectorAll("[data-clock-leaving]").length);
        // The frames counted are the page script's: WebKit here draws the page in ~120 ms and gets two.
        const took = f.length ? f.at(-1).t - f[0].t : 0;
        check(f.length > 1 && f[0].page && f[0].o === 1 && f[0].ms === 180 && took < 260 && !left, `${engine}: the page is there at the first frame, the clock gone after ${Math.round(took)} ms`, JSON.stringify(f[0]));
        check(f.every((x, i) => x.only === "opacity" && x.n === 1 && !x.busy && (!i || x.o <= f[i - 1].o)), `${engine}: opacity only, always down (${f.map((x) => x.o.toFixed(2)).join(" ")})`);
        check(f.length > 0 && f.every((x) => x.through), `${engine}: a touch goes through it from the first frame`);
      }
      await page.context().close();
    }
    const page = await open("webkit", "ledare", "island", { reducedMotion: "reduce" });
    await page.addInitScript(WATCHFADE, false);
    await slow(page, 500);
    await page.goto(`${BASE}/`, { waitUntil: "commit" });
    await clockUp(page); await clockGone(page); await wait(400);
    check(await page.evaluate(() => window.__fade.length) === 0, "reduced motion: no fade");
    await page.context().close();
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

T.shapes = async () => {
  // Cards of 60px and more, by the hour they stand in the page; the first `n` are compared.
  const F = `datum=2026-12-03&projekt=${FEMTIO}`;
  const JOBS = [["admin", "/timmar/", 5], ["admin", "/pass/", 3], ["admin", "/konton/", 5], ["admin", "/projekt/", 5], ["admin", "/konto/", 3], ["admin", "/granska/?projekt=475666cc-2854-480d-a538-55a2691b3936&datum=2026-10-14", 1],
    ["ledare", "/", 5], ["ledare", "/timmar/", 2], ["ledare", "/historik/", 1], ["arbetare", "/", 2], ["arbetare", "/konto/", 3], ["arbetare", "/mina-pass/", 1], ["ledare", "/notiser/", 4], ["admin", "/super/", 3], ["admin", `/dag/projekt/?${F}`, 0]];
  const cards = () => [...document.querySelectorAll("main *,[data-screen] *")].filter((e) => getComputedStyle(e).backgroundColor === "rgb(255, 255, 255)")
    .map((e) => { const r = e.getBoundingClientRect(); return [r.top + scrollY, r.height, parseFloat(getComputedStyle(e).borderTopLeftRadius), r.width]; })
    .filter((r) => r[1] >= 60 && r[3] > 300).map((r) => r.slice(0, 3).map((x) => Math.round(x * 10) / 10));
  await pool(JOBS, 5, async ([role, path, n]) => {
    // At 375 the admin's Timmar rows wrap to a second line where there is much to say.
    const page = await open("webkit", role, role === "admin" && path === "/timmar/" ? "island" : "small"), who = `${role} ${path.split("?")[0]}`;
    // Not who is signed in, which the clock waits for; the list of accounts is the same table.
    await slow(page, 2000, /rest\/v1\/(?!account_directory\?.*id=eq\.|rpc\/tenant_status|rpc\/current)/);
    // The operator's page, for an admin who is not one: the answers are given here, nothing is entered.
    if (path === "/super/") {
      await page.route(/rest\/v1\/account\?.*super_admin/, async (r) => { await wait(800); await r.fulfill({ json: { super_admin: true } }); });
      await page.route(/rest\/v1\/tenant\?/, async (r) => { await wait(1500); await r.fulfill({ json: [1, 2, 3, 4].map((n) => ({ id: `0000000${n}-0000-4000-8000-000000000000`, name: `Företag ${n}`, org_nr: "556000-0000", account_type: "sold", expires_at: null, closed_at: null })) }); });
    }
    // Notiser is reached by the bell, which knows whether anything is unread.
    if (path === "/notiser/") { await page.goto(`${BASE}/`); await page.locator('[data-notis-bell]:not([data-notis-bell="0"])').click({ timeout: 25000 }); await page.waitForURL(/notiser/); }
    else await page.goto(BASE + path);
    await page.waitForFunction(() => document.querySelector("main [aria-busy=true], [data-screen] [aria-busy=true]") && !document.querySelector("[data-clock-loader],[data-clock-leaving]"), null, { timeout: 20000 });
    const grey = await page.evaluate(cards);
    const pulse = await page.evaluate(() => { const a = document.getAnimations().filter((x) => x.animationName === "bone-pulse"); return { n: a.length, starts: [...new Set(a.map((x) => x.startTime))], all: document.querySelectorAll(".bone-pulse").length, nested: document.querySelectorAll(".bone-pulse .bone-pulse").length }; });
    check(pulse.n > 0 && pulse.n === pulse.all && pulse.starts.length === 1 && pulse.starts[0] !== null && !pulse.nested, `${who}: ${pulse.n} groups of shapes pulse as one`, JSON.stringify(pulse));
    if (path === "/timmar/") {
      const mid = await page.evaluate(() => { const box = document.querySelector("[data-total]").getBoundingClientRect(); return [...document.querySelectorAll("[data-total] .bone-pulse > *")].map((e) => { const r = e.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - box.left - box.width / 2); }); });
      check(mid.length === 2 && Math.max(...mid) < 1, `${who}: the month card has shapes for its total and the line under it, centred`, JSON.stringify(mid));
    }
    await page.waitForFunction(() => !document.querySelector("[aria-busy=true]:not([inert] *)"), null, { timeout: 25000 });
    await wait(300);
    const real = await page.evaluate(cards);
    const off = grey.slice(0, n).map((g, i) => real[i] ? Math.max(...g.map((x, k) => Math.abs(x - real[i][k]))) : 999);
    if (n) check(off.length === n && Math.max(...off) <= 4, `${who}: the first ${n} cards stay where their shapes were (${Math.max(...off).toFixed(1)} px off at most)`, JSON.stringify([grey.slice(0, n), real.slice(0, n)]));
    await page.context().close();
  });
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
