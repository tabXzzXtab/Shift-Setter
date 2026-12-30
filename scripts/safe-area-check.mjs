#!/usr/bin/env node
/**
 * Edge to edge, on every screen, in WebKit: nothing sits under the clock or the
 * home indicator, the page's colour reaches the edges, every overlay covers the
 * whole phone, and each tour step fits without scrolling and opens at its top.
 * Scrolled, the strip the clock stands on is the page's colour and nothing else.
 *
 *   BASE_URL=http://localhost:4173 node scripts/safe-area-check.mjs
 *
 * Playwright's WebKit has no notch, so --sat and --sab (globals.css) are set to
 * what each phone reports. That is why the app reads those and never env()
 * directly. It proves the page, NOT the native shell: the status bar plugin and
 * capacitor.config.ts are only seen on a phone.
 *
 * Reads only. Signs in as the Stresstest AB accounts (artifacts/stress).
 * NEGATIVE=1 drops the page's own top padding; the run must then fail.
 */
import { webkit } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:4173";
const ART = "artifacts/safe-area";
mkdirSync(ART, { recursive: true });
const NEGATIVE = process.env.NEGATIVE === "1";

const PHONES = [
  { key: "se", w: 375, h: 667, sat: 20, sab: 0 },
  { key: "notch", w: 390, h: 844, sat: 47, sab: 34 },
  { key: "island", w: 393, h: 852, sat: 59, sab: 34 },
  { key: "island-max", w: 440, h: 956, sat: 62, sab: 34 },
  { key: "web", w: 390, h: 664, sat: 0, sab: 0 },
  { key: "desktop", w: 1280, h: 800, sat: 0, sab: 0 },
].filter((p) => !process.env.ONLY || process.env.ONLY.split(",").includes(p.key));

const acc = JSON.parse(readFileSync("artifacts/stress/accounts.json", "utf8"));
const ROLES = {
  admin: { email: required("STRESS_ADMIN_EMAIL"), password: required("STRESS_ADMIN_PASSWORD") },
  ledare: Object.values(acc).find((a) => a.role === "arbetsledare"),
  arbetare: Object.values(acc).find((a) => a.role === "arbetare"),
};
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
const ROUTES = {
  ut: ["/login/", "/glomt-losenord/", "/aterstall-losenord/", "/onboarding/", "/support/"],
  admin: ["/", "/projekt/", "/projekt/ny/", "/pass/", `/pass/ny/?datum=${today}`, "/snabb/", "/kalender/",
    `/dag/?datum=${today}`, `/dag/ny/?datum=${today}`, `/dag/arende/?datum=${today}`, "/konton/", "/konto/",
    "/installningar/", "/foretag/", "/historik/", "/notiser/", "/arbetsdagbok/", "/arbetare/ny/",
    "/arbetare/ny-bulk/", "/granska/", "/stall-in/"],
  ledare: ["/", "/pass/ny/", "/historik/", "/bekrafta/", "/kalender/"],
  arbetare: ["/", "/mina-pass/", "/min-kalender/", "/oppna-pass/", "/acceptera/", "/konto/", "/notiser/"],
};

const failures = [];
const bad = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  !! ${where}: ${what}`); };
const browser = await webkit.launch();

async function context(phone, storageState, extra = {}) {
  const ctx = await browser.newContext({
    viewport: { width: phone.w, height: phone.h }, deviceScaleFactor: 1,
    hasTouch: phone.key !== "desktop", locale: "sv-SE", timezoneId: "Europe/Stockholm", storageState,
  });
  await ctx.addInitScript(({ sat, sab, neg, extra }) => {
    try { for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v); } catch { /* */ }
    const put = () => {
      if (!document.documentElement) return false;
      const s = document.createElement("style");
      s.textContent = `:root{--sat:${sat}px!important;--sab:${sab}px!important;${neg ? "--page-top:0px!important" : ""}} nextjs-portal{display:none}`;
      document.documentElement.append(s);
      return true;
    };
    if (!put()) new MutationObserver((_, o) => { if (put()) o.disconnect(); }).observe(document, { childList: true });
  }, { sat: phone.sat, sab: phone.sab, neg: NEGATIVE, extra });
  return ctx;
}

/** Loaded: a screen is there, nothing says it is loading, and its text stood still for 600 ms. */
async function settle(page) {
  await page.waitForFunction(() => {
    const t = document.body.innerText + document.documentElement.scrollHeight;
    const w = window;
    if (t !== w.__t || !document.querySelector("main,[data-screen]") || /Laddar…|Hämtar/.test(t)) { w.__t = t; w.__at = performance.now(); return false; }
    return performance.now() - w.__at > 600;
  }, null, { timeout: 15000, polling: 100 }).catch(() => {});
}

/** Text, controls and fields that are drawn under the clock or the home indicator. */
const under = (page, zone) => page.evaluate((zone) => {
  const px = (v) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(v)) || 0;
  const sat = px("--sat"), limit = innerHeight - px("--sab");
  const out = [];
  for (const el of document.querySelectorAll("button,a,input,textarea,select,h1,h2,p,span,label")) {
    if (el.closest("[aria-hidden=true],[data-status-fade]") || el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue;
    if (el.matches("p,span,label") && !el.textContent.trim()) continue;
    if (el.getAttribute("aria-label") === "Stäng" && el.classList.contains("inset-0")) continue; // the scrim
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (zone === "top" ? r.top < sat - 0.5 && r.bottom > 0 : r.bottom > limit + 0.5 && r.top < innerHeight)
      out.push(`${el.tagName} "${(el.getAttribute("aria-label") ?? el.textContent).trim().slice(0, 30)}" ${Math.round(r.top)}-${Math.round(r.bottom)}`);
  }
  return out.slice(0, 3);
}, zone);

/** How far the strip behind the clock is from the page's own colour, 0-255. */
async function strip(page, phone) {
  if (!phone.sat) return 0;
  const ground = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor.match(/\d+/g).map(Number));
  // From 2 px in: Playwright's WebKit on Windows darkens the very first pixel, with no element there.
  const { data, info } = await sharp(await page.screenshot({ clip: { x: 2, y: 2, width: phone.w - 2, height: Math.floor(phone.sat * 0.75) - 2 } }))
    .raw().toBuffer({ resolveWithObject: true });
  let far = 0;
  for (let i = 0; i < data.length; i += info.channels) for (let c = 0; c < 3; c++) far = Math.max(far, Math.abs(data[i + c] - ground[c]));
  return far;
}

async function screen(phone, role, route, state) {
  // One context per phone and role, so the bundle is fetched once.
  const key = `${phone.key} ${role}`;
  const ctx = await (shared[key] ??= context(phone, state, role === "ut" ? { "UrKoll.welcome-test": "1" } : {}));
  const page = await ctx.newPage();
  const where = `${phone.key} ${role} ${route}`;
  const name = `${phone.key}-${role}-${route.split("?")[0].replace(/\W+/g, "_")}`;
  page.on("pageerror", (e) => bad(where, `page error: ${e.message}`));
  try {
    await page.goto(BASE + route);
    await settle(page);
    const t = await under(page, "top");
    if (t.length) bad(where, `under the clock: ${t.join(" | ")}`);
    const g = await page.evaluate(() => {
      const bg = (e) => getComputedStyle(e).backgroundColor;
      const main = document.querySelector("main,[data-screen]");
      const fade = document.querySelector("[data-status-fade]").getBoundingClientRect();
      return { html: bg(document.documentElement), body: bg(document.body), main: main && bg(main),
        fadeTop: fade.top, fadeH: fade.height,
        sideways: document.documentElement.scrollWidth - innerWidth };
    });
    if (g.html !== g.body || (g.main && g.main !== g.body)) bad(where, `colours differ: ${JSON.stringify(g)}`);
    if (g.fadeTop !== 0 || (phone.sat === 0) !== (g.fadeH === 0)) bad(where, `fade ${g.fadeTop} ${g.fadeH}`);
    if (g.sideways > 0) bad(where, `scrolls sideways by ${g.sideways}`);
    await page.screenshot({ path: `${ART}/${name}-0.png` });
    await page.evaluate(() => scrollTo(0, 90));
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${ART}/${name}-1.png` });
    for (const y of [90, 140, 220, 330]) {
      await page.evaluate((y) => scrollTo(0, y), y);
      await page.waitForTimeout(60);
      const s = await strip(page, phone);
      if (s > 4) { bad(where, `something shows behind the clock at ${y}: ${s}`); break; }
    }
    // A list still filling in moves the end; ask again until it has settled.
    let b = [];
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => scrollTo(0, 1e6));
      await page.waitForTimeout(300);
      b = await under(page, "bottom");
      if (!b.length) break;
    }
    if (b.length) bad(where, `under the home indicator: ${b.join(" | ")}`);
    await page.screenshot({ path: `${ART}/${name}-2.png` });
    if (route === "/" ) for (const label of ["Meny", "Profil"]) {
      await page.evaluate(() => scrollTo(0, 60));
      await page.getByRole("button", { name: new RegExp(`^${label}`) }).first().click();
      await page.waitForTimeout(400);
      await overlay(page, `${where} ${label}`, phone);
      await page.screenshot({ path: `${ART}/${name}-${label}.png` });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);
    }
  } catch (e) { bad(where, e.message.split("\n")[0]); }
  await page.close();
}
const shared = {};

async function overlay(page, where, phone) {
  await page.waitForFunction(() => {
    const d = document.querySelector("[aria-modal=true]");
    return d && d.getAnimations().length === 0 && d.getBoundingClientRect().bottom <= innerHeight;
  }, null, { timeout: 4000 }).catch(() => {});
  const o = await page.evaluate(() => {
    const d = document.querySelector("[aria-modal=true]");
    let f = d; while (f && getComputedStyle(f).position !== "fixed") f = f.parentElement;
    const r = f.getBoundingClientRect(), s = d.getBoundingClientRect();
    const buttons = [...d.querySelectorAll("button,a")].map((b) => b.getBoundingClientRect().bottom);
    const hit = document.elementFromPoint(innerWidth / 2, 2);
    return { top: r.top, left: r.left, h: r.height, w: r.width, sheetBottom: s.bottom, sheetTop: s.top, last: Math.max(...buttons), covered: f.contains(hit) };
  });
  if (o.top !== 0 || o.left !== 0 || o.h !== phone.h || o.w < phone.w - 20 || !o.covered) bad(where, `overlay is not the whole screen: ${JSON.stringify(o)}`);
  if (o.sheetBottom !== phone.h || o.last > phone.h - phone.sab || o.sheetTop < phone.sat) bad(where, `sheet: ${JSON.stringify(o)}`);
}

/** Every full-screen step the tour reaches by "Nästa" and "Hoppa över". */
async function tour(phone, role, state) {
  const ctx = await context(phone, state, { "UrKoll.tour-test": "1" });
  const page = await ctx.newPage();
  const where = `${phone.key} ${role} tour`;
  let seen = 0;
  try {
    // The database remembers that these accounts have had the tour; a step
    // saved in this session is what brings it back, from the first one.
    const id = state.origins.flatMap((o) => o.localStorage).filter((x) => x.name.endsWith("-auth-token"))
      .map((x) => JSON.parse(x.value).user.id)[0];
    await ctx.addInitScript((id) => {
      try { sessionStorage.setItem(`onboarding_step_${id}`, sessionStorage.getItem(`onboarding_step_${id}`) ?? "0"); } catch { /* */ }
    }, id);
    await page.goto(BASE + "/");
    for (let i = 0; i < 14; i++) {
      const next = page.locator("[data-tour-next] button");
      if (!(await next.waitFor({ timeout: 6000 }).then(() => true, () => false))) break;
      await page.waitForTimeout(550);
      const m = await page.evaluate(() => {
        const f = document.querySelector("[data-tour-next]").closest("[role=dialog]");
        const skip = [...f.querySelectorAll("button")].at(-1).getBoundingClientRect();
        const img = f.querySelector("img")?.getBoundingClientRect();
        return { label: f.getAttribute("aria-label"), over: f.scrollHeight - f.clientHeight, at: f.scrollTop, last: skip.bottom,
          x: f.querySelector("button").getBoundingClientRect().top, img: img ? Math.round(img.height) : null };
      });
      seen++;
      if (m.over > 0 || m.at !== 0 || m.last > phone.h - phone.sab + 12 || m.x < phone.sat - 0.5) bad(`${where} "${m.label}"`, JSON.stringify(m));
      await page.screenshot({ path: `${ART}/${phone.key}-tour-${role}-${i}.png` });
      const skip = page.getByRole("button", { name: "Hoppa över" });
      await ((await skip.count()) ? skip : next).first().click();
      await page.waitForTimeout(300);
    }
    if (!seen) bad(where, "never opened");
  } catch (e) { bad(where, e.message.split("\n")[0]); }
  await ctx.close();
  return seen;
}

/** The states a visit does not open by itself. */
async function extras(phone, state) {
  const where = `${phone.key} admin`;
  // Alla Konton: the search bar stuck under the clock, then a dialog.
  const ctx = await context(phone, state);
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + "/konton/");
    await page.locator("[data-konto]").first().waitFor({ timeout: 20000 });
    await page.evaluate(() => scrollTo(0, 500));
    await page.locator('[data-stuck="true"]').waitFor({ timeout: 3000 });
    const top = await page.getByLabel("Sök bland kontona").evaluate((e) => e.getBoundingClientRect().top);
    if (top < phone.sat) bad(where, `the stuck search field is under the clock at ${top}`);
    await page.screenshot({ path: `${ART}/${phone.key}-x-konton.png` });
    await page.locator('[data-konto] button').last().click();
    await page.locator("[aria-modal=true]").waitFor({ timeout: 5000 });
    const d = await page.evaluate(() => { const s = document.querySelector("[aria-modal=true]"), r = s.getBoundingClientRect(), c = s.firstElementChild.getBoundingClientRect();
      return { top: r.top, h: r.height, cardTop: c.top, cardBottom: c.bottom, covered: s.contains(document.elementFromPoint(innerWidth / 2, 1)) }; });
    if (d.top !== 0 || d.h !== phone.h || !d.covered || d.cardTop < phone.sat || d.cardBottom > phone.h - phone.sab) bad(where, `dialog: ${JSON.stringify(d)}`);
    await page.screenshot({ path: `${ART}/${phone.key}-x-dialog.png` });

    // Skiftfabrik: two days and five people, scrolled until the date floats in.
    await page.goto(BASE + "/snabb/");
    await settle(page);
    await page.locator('input[placeholder], [role=combobox], button:has-text("Välj…")').first().click();
    await page.locator('button:has-text("Storgatan"), [role=option]').first().click();
    for (const n of ["29", "30"]) await page.getByRole("button", { name: new RegExp(`(^|\\D)${n}(\\D|$)`) }).first().click();
    await page.getByRole("button", { name: "5 st" }).click();
    await page.waitForTimeout(400);
    for (let y = 60; y < 1400; y += 110) {
      await page.evaluate((y) => scrollTo(0, y), y);
      await page.waitForTimeout(60);
      const s = await strip(page, phone);
      if (s > 4) { bad(where, `Skiftfabrik: something shows behind the clock at ${y}: ${s}`); await page.screenshot({ path: `${ART}/${phone.key}-x-strip.png` }); break; }
    }
    await page.evaluate(() => scrollTo(0, 1400));
    await page.locator('[data-floating-date="shown"]').waitFor({ timeout: 5000 });
    await page.waitForTimeout(500);
    const f = await page.locator("[data-floating-date]").evaluate((e) => { const r = e.getBoundingClientRect(), t = e.firstElementChild.lastElementChild.getBoundingClientRect(); return { top: r.top, h: r.height, text: t.top }; });
    if (f.top !== 0 || f.h !== 84 + phone.sat || f.text < phone.sat) bad(where, `date header: ${JSON.stringify(f)}`);
    await page.screenshot({ path: `${ART}/${phone.key}-x-snabb.png` });

    // The operator's banner, answered here rather than by entering a tenancy.
    await page.route("**/rpc/acting_tenant", (r) => r.fulfill({ json: [{ tenant_id: "00000000-0000-0000-0000-000000000000", tenant_name: "Provbolaget" }] }));
    await page.goto(BASE + "/projekt/");
    await page.locator("[data-agerar-banner]").waitFor({ timeout: 10000 });
    await settle(page);
    const u = await under(page, "top");
    if (u.length) bad(where, `banner under the clock: ${u.join(" | ")}`);
    const gap = await page.evaluate(() => document.querySelector("h1").getBoundingClientRect().top - document.querySelector("[data-agerar-banner]").getBoundingClientRect().bottom);
    if (gap > 40) bad(where, `the safe area is there twice under the banner: ${gap}`);
    await page.screenshot({ path: `${ART}/${phone.key}-x-banner.png` });
  } catch (e) { bad(where, e.message.split("\n").slice(0, 3).join(" ")); await page.screenshot({ path: `${ART}/${phone.key}-x-FAILED.png` }); }
  await ctx.close();
}

// ---- run ----------------------------------------------------------------------
const states = {};
await Promise.all(Object.entries(ROLES).map(async ([role, a]) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login/`);
  await page.locator('input[type="email"]').fill(a.email);
  await page.locator('input[type="password"]').fill(a.password);
  await page.getByRole("button", { name: "Logga in", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30000 });
  await settle(page);
  states[role] = await ctx.storageState();
  await ctx.close();
}));
const jobs = [];
for (const phone of PHONES) {
  jobs.push(() => extras(phone, states.admin));
  for (const [role, routes] of Object.entries(ROUTES)) for (const r of routes) jobs.push(() => screen(phone, role, r, states[role]));
  for (const role of Object.keys(ROLES)) jobs.push(async () => { const n = await tour(phone, role, states[role]); console.log(`  tour ${phone.key} ${role}: ${n} steps`); });
}
const total = jobs.length;
await Promise.all(Array.from({ length: 6 }, async () => { while (jobs.length) await jobs.shift()(); }));
await browser.close();

/** One picture per phone and position, to look at. */
for (const phone of PHONES) for (const pos of ["0", "1", "2"]) {
  const files = Object.entries(ROUTES).flatMap(([role, rs]) => rs.map((r) => `${ART}/${phone.key}-${role}-${r.split("?")[0].replace(/\W+/g, "_")}-${pos}.png`));
  const cols = 10, w = 190, h = Math.round((w * phone.h) / phone.w);
  const tiles = await Promise.all(files.map(async (f, i) => ({
    input: await sharp(f).resize(w, h).toBuffer().catch(() => null), left: (i % cols) * (w + 6), top: Math.floor(i / cols) * (h + 6) })));
  await sharp({ create: { width: cols * (w + 6), height: Math.ceil(files.length / cols) * (h + 6), channels: 3, background: "#335" } })
    .composite(tiles.filter((t) => t.input)).png().toFile(`${ART}/sheet-${phone.key}-${pos}.png`);
}

console.log(`\n${total} screens and tours on ${PHONES.length} sizes.`);
if (failures.length) { console.error(`\nFAILED (${failures.length}):\n  ${failures.join("\n  ")}`); process.exit(1); }
console.log("Everything clear of the clock and the home indicator.");
