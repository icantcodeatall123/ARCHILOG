// Generates browser-mode fixture images in public/fixtures (abstract "architecture" studies:
// beams, columns, openings, stairs) with no dependencies. Run: node scripts/make-fixtures.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const OUT = "public/fixtures";
mkdirSync(OUT, { recursive: true });

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, px) {
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Deterministic PRNG
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

const PALETTES = [
  [[214, 208, 198], [168, 160, 148], [92, 86, 78]], // concrete
  [[196, 160, 122], [140, 96, 62], [64, 44, 30]], // timber
  [[180, 184, 188], [120, 126, 134], [40, 44, 50]], // steel
  [[226, 220, 206], [190, 176, 150], [110, 98, 80]], // stone
  [[170, 196, 206], [96, 128, 142], [36, 52, 60]], // glass
  [[198, 120, 92], [150, 80, 60], [80, 40, 30]], // brick
];

function draw(w, h, kind, pal) {
  const px = Buffer.alloc(w * h * 3);
  const [light, mid, dark] = pal;
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 3;
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
  };
  const rect = (x0, y0, x1, y1, c) => {
    for (let y = Math.max(0, y0 | 0); y < Math.min(h, y1 | 0); y++)
      for (let x = Math.max(0, x0 | 0); x < Math.min(w, x1 | 0); x++) set(x, y, c);
  };
  // Sky-to-ground gradient
  for (let y = 0; y < h; y++) {
    const t = y / h;
    const c = light.map((v, i) => Math.round(v * (1 - t * 0.35) + mid[i] * t * 0.35));
    rect(0, y, w, y + 1, c);
  }
  // Noise texture
  for (let i = 0; i < (w * h) / 6; i++) {
    const x = (rnd() * w) | 0, y = (rnd() * h) | 0, d = (rnd() * 14 - 7) | 0;
    const j = (y * w + x) * 3;
    px[j] = Math.max(0, Math.min(255, px[j] + d));
    px[j + 1] = Math.max(0, Math.min(255, px[j + 1] + d));
    px[j + 2] = Math.max(0, Math.min(255, px[j + 2] + d));
  }
  const ground = h * 0.78;
  rect(0, ground, w, h, mid);
  if (kind === "frame") {
    // Columns and a beam with an overhang
    const beamY = h * 0.18, beamH = h * 0.07;
    rect(w * 0.05, beamY, w * 0.98, beamY + beamH, dark);
    for (let i = 0; i < 5; i++) rect(w * (0.12 + i * 0.18), beamY + beamH, w * (0.12 + i * 0.18) + w * 0.025, ground, dark);
    rect(w * 0.42, h * 0.48, w * 0.54, ground, mid); // door
  } else if (kind === "stair") {
    const steps = 9;
    for (let i = 0; i < steps; i++) {
      const x0 = w * 0.15 + (i * w * 0.7) / steps;
      const y0 = ground - ((i + 1) * (ground - h * 0.2)) / steps;
      rect(x0, y0, w * 0.88, y0 + (ground - h * 0.2) / steps, i % 2 ? mid : dark);
    }
    rect(w * 0.12, h * 0.15, w * 0.9, h * 0.16, dark); // handrail
  } else if (kind === "facade") {
    rect(w * 0.08, h * 0.1, w * 0.92, ground, mid);
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 5; c++)
        rect(w * (0.13 + c * 0.16), h * (0.16 + r * 0.15), w * (0.13 + c * 0.16) + w * 0.09, h * (0.16 + r * 0.15) + h * 0.09, dark);
  } else if (kind === "vault") {
    for (let x = 0; x < w; x++) {
      const t = (x / w) * 2 - 1;
      const y = h * 0.15 + (h * 0.25) * t * t;
      rect(x, 0, x + 1, y, dark);
    }
    rect(w * 0.47, h * 0.3, w * 0.53, ground, dark);
  } else {
    // plan drawing
    rect(0, 0, w, h, [244, 242, 238]);
    const line = [30, 30, 30];
    const box = (x0, y0, x1, y1) => {
      rect(x0, y0, x1, y0 + 3, line);
      rect(x0, y1 - 3, x1, y1, line);
      rect(x0, y0, x0 + 3, y1, line);
      rect(x1 - 3, y0, x1, y1, line);
    };
    box(w * 0.1, h * 0.1, w * 0.9, h * 0.9);
    box(w * 0.1, h * 0.1, w * 0.45, h * 0.55);
    box(w * 0.45, h * 0.55, w * 0.9, h * 0.9);
    rect(w * 0.3, h * 0.55 - 2, w * 0.38, h * 0.55 + 2, [244, 242, 238]);
  }
  return px;
}

const specs = [
  ["frame", 3, 2], ["stair", 2, 3], ["facade", 4, 3], ["vault", 16, 9], ["plan", 1, 1], ["frame", 3, 1],
  ["stair", 3, 4], ["facade", 2, 3], ["frame", 4, 3], ["vault", 1, 1], ["plan", 3, 2], ["frame", 5, 2],
  ["facade", 3, 2], ["stair", 4, 5], ["vault", 3, 2], ["frame", 2, 3], ["plan", 2, 3], ["facade", 16, 9],
  ["stair", 3, 2], ["frame", 1, 1], ["vault", 4, 5], ["facade", 5, 4], ["frame", 10, 4], ["plan", 4, 3],
];

const manifest = [];
specs.forEach(([kind, aw, ah], i) => {
  const long = 640;
  const w = aw >= ah ? long : Math.round((long * aw) / ah);
  const h = aw >= ah ? Math.round((long * ah) / aw) : long;
  const pal = PALETTES[i % PALETTES.length];
  const file = `img-${String(i + 1).padStart(2, "0")}.png`;
  writeFileSync(`${OUT}/${file}`, png(w, h, draw(w, h, kind, pal)));
  manifest.push({ file, kind, width: w, height: h });
});
writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
console.log(`wrote ${manifest.length} fixtures to ${OUT}`);
