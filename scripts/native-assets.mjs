// Draws the iOS and Android app icons and launch splashes from
// assets/native/icon-source.png.
//
//   node scripts/native-assets.mjs
//
// The source is a presentation mockup: a rounded tile with a drop shadow
// around it, on transparency. iOS wants neither -- it masks its own corners
// and refuses an icon with an alpha channel -- so the clock is lifted out of
// the tile and drawn onto a flat, full-bleed square of the tile's own colour.
// Rerun after `npx cap add ios` or `add android`, which write Capacitor's
// placeholder images.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const SRC = "assets/native/icon-source.png";
const IOS = "ios/App/App/Assets.xcassets";

// Measured from the source: the tile spans x/y 77..1099, the clock is centred
// on (588, 588), and its face plus shadow stay inside a 345 px radius. The
// tile's ground is a faint radial gradient, reproduced so no seam shows.
const TILE = { x: 77, size: 1022 };
const CLOCK = { cx: 588, cy: 588, r: 345 };
export const GROUND = "#fffcfa";

const src = await loadImage(SRC);

function ground(ctx, size) {
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.7);
  g.addColorStop(0, "rgb(255,251,248)");
  g.addColorStop(1, "rgb(255,253,252)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
}

/** The clock, clipped to a circle, scaled so its radius is `r` at (cx, cy). */
function clock(ctx, cx, cy, r) {
  const k = r / CLOCK.r;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(src, cx - CLOCK.cx * k, cy - CLOCK.cy * k, src.width * k, src.height * k);
  ctx.restore();
}

// App Store Connect refuses an icon whose PNG HAS an alpha channel, even a
// fully opaque one (ITMS-90717), and the canvas encoder always writes RGBA. So
// the PNG is written here by hand as colour type 2: RGB, no alpha at all.
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function opaquePng(canvas) {
  const { width: w, height: h } = canvas;
  const rgba = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0, o = 0; y < h; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      raw[o++] = rgba[i]; raw[o++] = rgba[i + 1]; raw[o++] = rgba[i + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// App icon, 1024 x 1024: the tile's proportions, without the tile's frame.
{
  const size = 1024;
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");
  ground(ctx, size);
  const k = size / TILE.size;
  clock(ctx, (CLOCK.cx - TILE.x) * k, (CLOCK.cy - TILE.x) * k, CLOCK.r * k);
  writeFileSync(`${IOS}/AppIcon.appiconset/AppIcon-512@2x.png`, opaquePng(c));
}

// Splash, 2732 x 2732, the clock smaller and centred. The storyboard scales it
// aspect-fill, so it must read at the centre of any crop.
{
  const size = 2732;
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, size, size);
  clock(ctx, size / 2, size / 2, 300);
  const png = opaquePng(c);
  for (const f of ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"]) {
    writeFileSync(`${IOS}/Splash.imageset/${f}`, png);
  }
}

// ---------------------------------------------------------------------------
// Android. PNGs may carry alpha here, so the canvas encoder is used as is.
// ---------------------------------------------------------------------------
const RES = "android/app/src/main/res";
// The clock's radius as a share of the iOS icon, so both read the same.
const ICON_R = (CLOCK.r * (1024 / TILE.size)) / 1024;

if (existsSync(RES)) {
  const density = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(density)) {
    const dir = `${RES}/mipmap-${d}`;

    // Legacy square icon, for launchers without adaptive icons.
    {
      const size = Math.round(48 * k);
      const c = createCanvas(size, size);
      const ctx = c.getContext("2d");
      ground(ctx, size);
      clock(ctx, size / 2, size / 2, size * ICON_R);
      writeFileSync(`${dir}/ic_launcher.png`, c.toBuffer("image/png"));
    }
    // Round icon: the same, cut to a circle.
    {
      const size = Math.round(48 * k);
      const c = createCanvas(size, size);
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();
      ground(ctx, size);
      ctx.restore();
      clock(ctx, size / 2, size / 2, size * ICON_R);
      writeFileSync(`${dir}/ic_launcher_round.png`, c.toBuffer("image/png"));
    }
    // Adaptive foreground, 108dp with a transparent ground. The launcher masks
    // it to any shape and only the central 66dp circle is safe, so the clock
    // stays inside 0.29 of the width (33/108 = 0.31 is the edge).
    {
      const size = Math.round(108 * k);
      const c = createCanvas(size, size);
      clock(c.getContext("2d"), size / 2, size / 2, size * 0.29);
      writeFileSync(`${dir}/ic_launcher_foreground.png`, c.toBuffer("image/png"));
    }
  }

  // The adaptive icon's background: the tile's colour.
  writeFileSync(
    `${RES}/values/ic_launcher_background.xml`,
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${GROUND.toUpperCase()}</color>
</resources>
`,
  );

  // Splashes, every size Capacitor generated, the clock centred on the ground.
  const splashDirs = readdirSync(RES).filter((d) => d === "drawable" || d.startsWith("drawable-land-") || d.startsWith("drawable-port-"));
  for (const d of splashDirs) {
    const file = `${RES}/${d}/splash.png`;
    if (!existsSync(file)) continue;
    const img = await loadImage(file);
    const c = createCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = GROUND;
    ctx.fillRect(0, 0, img.width, img.height);
    clock(ctx, img.width / 2, img.height / 2, Math.min(img.width, img.height) * 0.17);
    writeFileSync(file, opaquePng(c));
  }
}

console.log("icons and splashes written");
