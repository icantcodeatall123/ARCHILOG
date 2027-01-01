// Draws every app icon file: the logo mark (src/components/ui/mark.tsx) in white on the accent
// red, as src-tauri/icons/{*.png, icon.ico, icon.icns}, with no dependencies.
// Run: node scripts/make-icon.mjs
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const OUT = new URL("../src-tauri/icons/", import.meta.url);
const RED = [0xe4, 0x2b, 0x0c];
const WHITE = [0xff, 0xff, 0xff];

/**
 * The mark: a block seen from above, its top and two sides held apart by joints.
 * x: its middle. y: its top. w: half its width. h: the height of a side.
 * jx: the joint between the sides. jy: the joint under the top, measured straight down.
 */
function mark({ x, y, w, h, jx, jy }) {
  const face = w - jx / 2;
  const side = (dir) => {
    const outer = x + dir * w;
    const inner = outer - dir * face;
    const top = y + w / 2 + jy;
    return [[outer, top], [inner, top + face / 2], [inner, top + face / 2 + h], [outer, top + h]];
  };
  return [[[x, y], [x + w, y + w / 2], [x, y + w], [x - w, y + w / 2]], side(-1), side(1)];
}

// Small sizes are fitted by hand so the joints fall on whole pixels; a scaled-down drawing
// blurs them away. They also drop the clear margin, to give the mark every pixel there is.
const FITTED = {
  16: { margin: 0, mark: { x: 8, y: 1, w: 7, h: 6, jx: 2, jy: 1 } },
  24: { margin: 0, mark: { x: 12, y: 2, w: 9, h: 10, jx: 2, jy: 2 } },
  32: { margin: 0, mark: { x: 16, y: 3, w: 12, h: 13, jx: 2, jy: 2 } },
  48: { margin: 3, mark: { x: 24, y: 9, w: 14, h: 15, jx: 2, jy: 2 } },
};

/** The same mark on a 64-unit grid, scaled to fill 3/4 of the tile. */
function scaled(size, margin, radius = 0) {
  const k = ((size - 2 * margin) * 3) / 4 / 64;
  const o = size / 2 - 32 * k;
  return { margin, radius, mark: { x: size / 2, y: o + 4.5 * k, w: 24 * k, h: 28 * k, jx: 4 * k, jy: 4 * k } };
}

const windowsTile = (size) => FITTED[size] ?? scaled(size, size / 16);
// Apple's icon grid: an 824 tile with a 185 corner on a 1024 canvas. macOS frames an icon of any
// other shape in a tile of its own.
const macTile = (size) => scaled(size, (size * 100) / 1024, (size * 185) / 1024);

function inside(poly, x, y) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

function inTile(size, margin, radius, x, y) {
  const near = (v) => Math.max(margin + radius - v, v - (size - margin - radius), 0);
  if (x < margin || y < margin || x > size - margin || y > size - margin) return false;
  return Math.hypot(near(x), near(y)) <= radius || radius === 0;
}

function draw(size, { margin, radius = 0, mark: geometry }) {
  const faces = mark(geometry);
  const n = size <= 64 ? 16 : 4;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let tile = 0;
      let white = 0;
      for (let s = 0; s < n * n; s++) {
        const sx = x + ((s % n) + 0.5) / n;
        const sy = y + (Math.floor(s / n) + 0.5) / n;
        if (!inTile(size, margin, radius, sx, sy)) continue;
        tile++;
        if (faces.some((face) => inside(face, sx, sy))) white++;
      }
      if (tile === 0) continue;
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(RED[c] + ((WHITE[c] - RED[c]) * white) / tile);
      px[i + 3] = Math.round((255 * tile) / (n * n));
    }
  }
  return png(size, px);
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const u32 = (v) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v);
  return b;
};

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
}

function png(size, px) {
  const stride = size * 4;
  const raw = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const eightBitRgba = Buffer.from([8, 6, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", Buffer.concat([u32(size), u32(size), eightBitRgba])),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = size % 256; // 0 stands for 256
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((image) => image.data)]);
}

function icns(images) {
  const body = Buffer.concat(images.flatMap(({ type, data }) => [Buffer.from(type), u32(data.length + 8), data]));
  return Buffer.concat([Buffer.from("icns"), u32(body.length + 8), body]);
}

const write = (name, data) => writeFileSync(new URL(name, OUT), data);
const windows = (size) => draw(size, windowsTile(size));

write("32x32.png", windows(32));
write("64x64.png", windows(64));
write("128x128.png", windows(128));
write("128x128@2x.png", windows(256));
write("icon.png", windows(512));
// Tauri takes the first image as the window's own icon, so it is 32 and not 16.
write("icon.ico", ico([32, 16, 24, 48, 64, 256].map((size) => ({ size, data: windows(size) }))));

const mac = Object.fromEntries([32, 64, 128, 256, 512, 1024].map((size) => [size, draw(size, macTile(size))]));
write(
  "icon.icns",
  icns([
    { type: "ic11", data: mac[32] }, // 16 at 2x
    { type: "ic12", data: mac[64] }, // 32 at 2x
    { type: "ic07", data: mac[128] },
    { type: "ic13", data: mac[256] }, // 128 at 2x
    { type: "ic08", data: mac[256] },
    { type: "ic14", data: mac[512] }, // 256 at 2x
    { type: "ic09", data: mac[512] },
    { type: "ic10", data: mac[1024] }, // 512 at 2x
  ]),
);
