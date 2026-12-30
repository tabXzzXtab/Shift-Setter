#!/usr/bin/env node
/**
 * One look on every page: each page of each role at an iPhone size, photographed
 * whole and measured. In WebKit, against a build served on BASE_URL:
 *
 *   BASE_URL=http://localhost:4173 node scripts/look-check.mjs
 *
 *   - every field is 52px high with the same radius, native ones included;
 *   - a button with words on it is a pill, 56 or 48px high (40 for a choice in a row);
 *   - boxes standing in one row share their top, height and radius;
 *   - a page title is one line, unless it is a name somebody typed;
 *   - nothing scrolls sideways.
 *
 * Reads only; signs in as the Stresstest AB accounts (artifacts/stress).
 * OUT=<dir> for the pictures (artifacts/look). ONLY=admin,ledare,arbetare,ut.
 * W=375 H=667 for another phone. It cannot show iOS's own date control:
 * Playwright's WebKit draws a different one.
 */
import { webkit } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { required } from "./env.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:4173";
const OUT = process.env.OUT ?? "artifacts/look";
const W = Number(process.env.W ?? 393), H = Number(process.env.H ?? 852);
mkdirSync(OUT, { recursive: true });

const acc = JSON.parse(readFileSync("artifacts/stress/accounts.json", "utf8"));
const ROLES = {
  admin: { email: required("STRESS_ADMIN_EMAIL"), password: required("STRESS_ADMIN_PASSWORD") },
  ledare: Object.values(acc).find((a) => a.role === "arbetsledare"),
  arbetare: Object.values(acc).find((a) => a.role === "arbetare"),
};
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
const FEMTIO = "1d678e0a-3360-496d-81d8-b0a7914dc561";
const press = (name) => (p) => p.getByRole("button", { name }).first().click({ timeout: 6000 });
const link = (part) => (p) => p.locator(`a[href*="${part}"]`).first().click({ timeout: 6000 });

/** [name, address, what to press once it is there] */
const PAGES = {
  ut: [["login", "/login/"], ["glomt", "/glomt-losenord/"], ["aterstall", "/aterstall-losenord/"], ["onboarding", "/onboarding/"], ["support", "/support/"]],
  admin: [
    ["hem", "/"], ["meny", "/", press(/^Meny/)], ["profil", "/", press(/^Profil/)],
    ["projekt", "/projekt/"], ["projekt-oppet", "/projekt/", (p) => p.locator("main button[aria-expanded]").first().click()],
    ["projekt-radera", "/projekt/", async (p) => { await p.locator("main button[aria-expanded]").first().click(); await press("Radera projekt")(p); }],
    ["projekt-ny", "/projekt/ny/"], ["projekt-redigera", `/projekt/redigera/?id=${FEMTIO}`],
    ["pass", "/pass/"], ["pass-projekt", `/pass/?projekt=${FEMTIO}`], ["pass-ny", `/pass/ny/?datum=${today}`], ["pass-ny-rader", `/pass/ny/?datum=${today}`, press("Fortsätt")],
    ["snabb", "/snabb/"], ["kalender", "/kalender/"], ["dag", "/dag/?datum=2026-12-03"], ["dag-ny", `/dag/ny/?datum=${today}`],
    ["dag-arende", `/dag/arende/?datum=${today}`],
    ["dag-arende-tid", `/dag/arende/?datum=${today}`, (p) => p.getByRole("checkbox", { name: "Hela dagen" }).click()],
    ["dag-projekt", `/dag/projekt/?datum=2026-12-03&projekt=${FEMTIO}`],
    ["dag-projekt-andra", `/dag/projekt/?datum=2026-12-03&projekt=${FEMTIO}`, press("Ändra detta pass")],
    ["dag-projekt-avboka", `/dag/projekt/?datum=2026-12-03&projekt=${FEMTIO}`, press(/^(Avboka|Ta bort) .*(g8pl2|Arbetare)/)],
    ["dag-projekt-byt", `/dag/projekt/?datum=2026-12-03&projekt=${FEMTIO}`, press("Byt ansvarig")],
    ["konton", "/konton/"], ["konto", "/konto/"], ["konto-annan", "/konton/", link("/konto")],
    ["installningar", "/installningar/"], ["foretag", "/foretag/"], ["historik", "/historik/"], ["notiser", "/notiser/"],
    ["arbetsdagbok", "/arbetsdagbok/"],
    ["redigera-datum", `/projekt/redigera/?id=${FEMTIO}`, (p) => p.getByLabel("Startdatum").click()], ["arbetsdagbok-datum", "/arbetsdagbok/", (p) => p.getByLabel("Från och med").click()], ["arbetare-ny", "/arbetare/ny/"], ["arbetare-bulk", "/arbetare/ny-bulk/"],
    ["granska", "/granska/"], ["granska-dag", "/granska/?projekt=475666cc-2854-480d-a538-55a2691b3936&datum=2026-10-14"],
    ["stall-in", "/stall-in/"],
  ],
  ledare: [
    ["hem", "/"], ["meny", "/", press(/^Meny/)], ["profil", "/", press(/^Profil/)], ["pass-ny", "/pass/ny/"], ["snabb", "/snabb/"],
    ["historik", "/historik/"], ["bekrafta", "/bekrafta/"], ["bekrafta-dag", "/historik/", link("/bekrafta")], ["kalender", "/kalender/"],
    ["dag", `/dag/?datum=${today}`], ["projekt", "/projekt/"], ["projekt-ny", "/projekt/ny/"], ["konto", "/konto/"],
    ["installningar", "/installningar/"], ["notiser", "/notiser/"], ["arbetsdagbok", "/arbetsdagbok/"],
  ],
  arbetare: [
    ["hem", "/"], ["meny", "/", press(/^Meny/)], ["profil", "/", press(/^Profil/)], ["mina-pass", "/mina-pass/"],
    ["mina-pass-kalender", "/mina-pass/", press(/Kalender/)], ["min-kalender", "/min-kalender/"], ["oppna-pass", "/oppna-pass/"],
    ["acceptera", "/acceptera/"], ["dag", `/dag/?datum=${today}&fran=%2Fmina-pass`], ["konto", "/konto/"], ["notiser", "/notiser/"],
    ["installningar", "/installningar/"],
  ],
};
const roles = Object.keys(PAGES).filter((r) => !process.env.ONLY || process.env.ONLY.split(",").includes(r));

const browser = await webkit.launch();
const open = (storageState) => browser.newContext({
  viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true, locale: "sv-SE", timezoneId: "Europe/Stockholm", storageState,
});
const settle = (page) => page.waitForFunction(() => {
  const t = document.body.innerText + document.documentElement.scrollHeight, w = window;
  if (t !== w.__t || !document.querySelector("main,[data-screen]") || /Laddar…|Hämtar/.test(t)) { w.__t = t; w.__at = performance.now(); return false; }
  return performance.now() - w.__at > 500;
}, null, { timeout: 15000, polling: 100 }).catch(() => {});

/** What is wrong on the page as it stands. */
const measure = () => {
  const bad = [], seen = new Set();
  const say = (kind, s) => { if (!seen.has(kind + s)) { seen.add(kind + s); bad.push(`${kind}: ${s}`); } };
  const name = (e) => `"${(e.getAttribute("aria-label") || e.innerText || e.name || e.type || e.tagName).trim().replace(/\s+/g, " ").slice(0, 28)}"`;
  const top = document.querySelector("[aria-modal=true]") ?? document.body;
  const visible = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !e.closest("[aria-hidden=true]") && e.getBoundingClientRect().width > 4;
  const drawn = (e) => { const s = getComputedStyle(e); return parseFloat(s.borderTopWidth) > 0 || !/rgba\(0, 0, 0, 0\)|transparent/.test(s.backgroundColor); };
  // A field is the box that carries its edge, which for some is around the input.
  const box = (e) => { let b = e; for (let i = 0; i < 3 && !(parseFloat(getComputedStyle(b).borderTopWidth) > 0); i++) { if (!b.parentElement) break; b = b.parentElement; } return parseFloat(getComputedStyle(b).borderTopWidth) > 0 ? b : e; };
  const fields = [...top.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]),select,button[aria-haspopup=listbox]")]
    .filter((e) => visible(e) && !e.closest("[data-hero-field]"));
  const r = (e) => e.getBoundingClientRect(), radius = (e) => Math.min(parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0, r(e).height / 2);
  const boxes = [];
  for (const f of fields) {
    const b = box(f), h = Math.round(r(b).height);
    boxes.push(b);
    if (h !== 52) say("field", `${name(f)} is ${h}px high`);
    if (Math.abs(radius(b) - 14) > 0.5) say("field", `${name(f)} has radius ${radius(b)}`);
  }
  for (const b of top.querySelectorAll("button,a")) {
    if (!visible(b) || !drawn(b) || fields.includes(b) || boxes.some((x) => x.contains(b))) continue;
    if (b.closest("[role=grid],[data-day-grid]")) continue;
    const h = Math.round(r(b).height), words = b.innerText.trim();
    if (!words || r(b).width < 60) { if (r(b).width > 30) boxes.push(b); continue; }
    // A tile holds more than a label, or a label and a chevron at its two ends: a row in a list, not a button.
    const s = getComputedStyle(b);
    const tile = s.justifyContent === "space-between" || s.textAlign === "left" || s.textAlign === "start" || s.flexDirection === "column" || r(b).height > 70 || b.matches("[role=switch]");
    if (tile) continue;
    boxes.push(b);
    if (!b.closest("[data-segmented]") && ![56, 48, 40].includes(h)) say("button", `${name(b)} is ${h}px high`);
    if (!b.closest("[data-segmented]") && radius(b) < h / 2 - 0.5) say("button", `${name(b)} has radius ${radius(b)}`);
  }
  // A bar that floats over the page is beside nothing on it.
  const floats = (e) => { for (let p = e; p && p !== top; p = p.parentElement) if (/fixed|sticky/.test(getComputedStyle(p).position)) return true; return false; };
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = r(boxes[i]), b = r(boxes[j]);
    if (floats(boxes[i]) !== floats(boxes[j])) continue;
    const over = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (over < Math.min(a.height, b.height) * 0.5 || boxes[i].contains(boxes[j]) || boxes[j].contains(boxes[i])) continue;
    if (Math.abs(a.height - b.height) > 1 || Math.abs(a.top - b.top) > 1)
      say("row", `${name(boxes[i])} ${Math.round(a.top)}+${Math.round(a.height)} beside ${name(boxes[j])} ${Math.round(b.top)}+${Math.round(b.height)}`);
  }
  for (const h of top.querySelectorAll("h1,h2")) {
    if (!visible(h)) continue;
    const lines = Math.round(r(h).height / parseFloat(getComputedStyle(h).lineHeight) || 1);
    if (lines > 1 && h.innerText.length <= 30) say("title", `${name(h)} on ${lines} lines`);
  }
  const over = document.documentElement.scrollWidth - innerWidth;
  if (over > 0) say("page", `scrolls sideways by ${over}`);
  return bad;
};

const found = [], missed = [];
const jobs = [];
await Promise.all(roles.map(async (role) => {
  let ctx = await open();
  if (role !== "ut") {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login/`);
    await page.locator('input[type="email"]').fill(ROLES[role].email);
    await page.locator('input[type="password"]').fill(ROLES[role].password);
    await page.getByRole("button", { name: "Logga in", exact: true }).click();
    await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30000 });
    await settle(page);
    await page.close();
  }
  for (const [key, url, act] of PAGES[role]) jobs.push(async () => {
    const page = await ctx.newPage();
    try {
      await page.goto(BASE + url);
      await settle(page);
      if (act) {
        await act(page).catch(() => missed.push(`${role} ${key}: nothing to press`));
        await page.waitForTimeout(500);
        await settle(page);
      }
      for (const b of await page.evaluate(measure)) found.push(`${role} ${key} -- ${b}`);
      const sheet = await page.locator("[aria-modal=true]").count();
      await page.screenshot({ path: `${OUT}/${role}-${key}.png`, fullPage: !sheet });
    } catch (e) { missed.push(`${role} ${key}: ${e.message.split("\n")[0]}`); }
    await page.close();
  });
}));
const total = jobs.length;
await Promise.all(Array.from({ length: 6 }, async () => { while (jobs.length) await jobs.shift()(); }));
await browser.close();

// One picture per role to look at.
for (const role of roles) {
  const cols = 8, w = 300, h = 900;
  const tiles = await Promise.all(PAGES[role].map(async ([key], i) => {
    const input = await sharp(`${OUT}/${role}-${key}.png`).resize({ width: w }).toBuffer()
      .then(async (b) => ((await sharp(b).metadata()).height > h ? sharp(b).extract({ left: 0, top: 0, width: w, height: h }).toBuffer() : b)).catch(() => null);
    return { input, left: (i % cols) * (w + 8), top: Math.floor(i / cols) * (h + 8) };
  }));
  await sharp({ create: { width: cols * (w + 8), height: Math.ceil(PAGES[role].length / cols) * (h + 8), channels: 3, background: "#335" } })
    .composite(tiles.filter((t) => t.input)).png().toFile(`${OUT}/sheet-${role}.png`);
}
console.log(found.sort().join("\n"));
if (missed.length) console.log(`\nNOT SEEN:\n  ${missed.join("\n  ")}`);
console.log(`\n${total} pages, ${found.length} outliers. Pictures in ${OUT}.`);
process.exit(found.length || missed.some((m) => !m.endsWith("nothing to press")) ? 1 : 0);
