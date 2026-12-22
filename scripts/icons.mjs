// Draws the toolbar icons, so no binary design file is needed.
import { deflateSync, crc32 } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([n, b, c]); };
mkdirSync("public/icon", { recursive: true });
for (const s of [16, 32, 48, 128]) {
  const px = Buffer.alloc(s * (s * 4 + 1));
  const cover = (f) => { let n = 0; for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) n += f((a + 0.5) / 4, (b + 0.5) / 4) ? 1 : 0; return n / 16; };
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const at = (f) => cover((a, b) => f((x + a) / s, (y + b) / s));
    const r = 0.24;
    const box = at((u, v) => { const dx = Math.max(r - u, u - (1 - r), 0), dy = Math.max(r - v, v - (1 - r), 0); return dx * dx + dy * dy <= r * r; });
    const pill = at((u, v) => { const dx = Math.max(0.36 - u, u - 0.64, 0); return dx * dx + (v - 0.5) ** 2 <= 0.17 ** 2; });
    const eye = at((u, v) => (u - 0.4) ** 2 + (v - 0.5) ** 2 <= 0.055 ** 2 || (u - 0.6) ** 2 + (v - 0.5) ** 2 <= 0.055 ** 2);
    const w = pill * (1 - eye);
    [0x51, 0x45, 0xcd].forEach((c, i) => { px[y * (s * 4 + 1) + 1 + x * 4 + i] = Math.round(c + (255 - c) * w); });
    px[y * (s * 4 + 1) + 1 + x * 4 + 3] = Math.round(box * 255);
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(s, 0); head.writeUInt32BE(s, 4); head.set([8, 6, 0, 0, 0], 8);
  writeFileSync(`public/icon/${s}.png`, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(px)), chunk("IEND", Buffer.alloc(0))]));
}
