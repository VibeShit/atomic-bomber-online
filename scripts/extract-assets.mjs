import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const GAME_ROOT = path.resolve(PROJECT_ROOT, "..");
const GAME_DATA = path.join(GAME_ROOT, "DATA");
const PUBLIC_ASSETS = path.join(PROJECT_ROOT, "public", "assets");

// =========================================================================
// PNG ENCODER (zero dependencies)
// =========================================================================
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function writePNG(outPath, w, h, rgba) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outPath, png);
}

// =========================================================================
// PCX DECODER (8-bit palettized)
// =========================================================================
function decodePCX(buf) {
  const xmin = buf.readUInt16LE(4);
  const ymin = buf.readUInt16LE(6);
  const xmax = buf.readUInt16LE(8);
  const ymax = buf.readUInt16LE(10);
  const w = xmax - xmin + 1;
  const h = ymax - ymin + 1;
  const bpl = buf.readUInt16LE(66);
  const palOffset = buf.length - 769;
  const pal = palOffset >= 128 && buf[palOffset] === 12 ? buf.subarray(palOffset + 1) : null;
  const pixels = Buffer.alloc(w * h);
  let p = 128;
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < bpl) {
      const b = buf[p++];
      let count = 1;
      let val = b;
      if ((b & 0xc0) === 0xc0) {
        count = b & 0x3f;
        val = buf[p++];
      }
      for (let i = 0; i < count && x < bpl; i++, x++) {
        if (x < w) pixels[y * w + x] = val;
      }
    }
  }
  return { w, h, pixels, pal };
}

function convertPcxFile(srcPath, dstPath) {
  const buf = fs.readFileSync(srcPath);
  const { w, h, pixels, pal } = decodePCX(buf);
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const idx = pixels[i];
    rgba[i * 4] = pal ? pal[idx * 3] : idx;
    rgba[i * 4 + 1] = pal ? pal[idx * 3 + 1] : idx;
    rgba[i * 4 + 2] = pal ? pal[idx * 3 + 2] : idx;
    rgba[i * 4 + 3] = 255;
  }
  writePNG(dstPath, w, h, rgba);
  return { w, h };
}

// =========================================================================
// CHFILEANI DECODER (16-bit RGB555 PackBits RLE)
// =========================================================================
function parseChunks(buf, start, end) {
  const out = [];
  let p = start;
  while (p + 10 <= end) {
    const tag = buf.subarray(p, p + 4).toString("ascii");
    const len = buf.readUInt32LE(p + 4);
    const flg = buf.readUInt16LE(p + 8);
    if (p + 10 + len > end) break;
    out.push({ tag, len, flg, dataStart: p + 10, dataEnd: p + 10 + len });
    p += 10 + len;
  }
  return out;
}

function decodeCIMG(d) {
  const flags = d.readUInt16LE(2);
  const w = d.readUInt16LE(12);
  const h = d.readUInt16LE(14);
  const hotX = d.readInt16LE(16);
  const hotY = d.readInt16LE(18);
  const transKey = d.readUInt16LE(20);
  const compType = d.readUInt16LE(24);
  const compHdr = d.readUInt16LE(26);
  const compLen = d.readUInt32LE(28);
  let p = 24 + compHdr;
  const end = Math.min(d.length, 24 + compLen);
  const out16 = new Uint16Array(w * h);
  let idx = 0;
  if (compType === 0x11) {
    while (p < end && idx < out16.length) {
      const c = d[p++];
      if (c & 0x80) {
        const count = (c & 0x7f) + 1;
        const px = d.readUInt16LE(p);
        p += 2;
        for (let i = 0; i < count && idx < out16.length; i++) out16[idx++] = px;
      } else {
        const count = c + 1;
        for (let i = 0; i < count && idx < out16.length; i++) {
          out16[idx++] = d.readUInt16LE(p);
          p += 2;
        }
      }
    }
  } else {
    for (let i = 0; i < out16.length && p + 1 < d.length; i++) {
      out16[i] = d.readUInt16LE(p);
      p += 2;
    }
  }

  const rgba = Buffer.alloc(w * h * 4);
  const hasTrans = (flags & 4) !== 0;
  for (let i = 0; i < w * h; i++) {
    const px = out16[i];
    if (hasTrans && px === transKey) {
      rgba[i * 4 + 3] = 0;
    } else {
      const r5 = (px >> 10) & 31;
      const g5 = (px >> 5) & 31;
      const b5 = px & 31;
      rgba[i * 4] = Math.round((r5 * 255) / 31);
      rgba[i * 4 + 1] = Math.round((g5 * 255) / 31);
      rgba[i * 4 + 2] = Math.round((b5 * 255) / 31);
      rgba[i * 4 + 3] = 255;
    }
  }
  return { w, h, hotX, hotY, rgba, flags, transKey };
}

function loadANI(fileName) {
  const buf = fs.readFileSync(path.join(GAME_DATA, "ANI", fileName));
  const top = parseChunks(buf, 16, buf.length);
  const frames = [];
  for (const c of top) {
    if (c.tag === "FRAM") {
      const sub = parseChunks(buf, c.dataStart, c.dataEnd);
      const fn = sub.find((s) => s.tag === "FNAM");
      const name = fn ? buf.subarray(fn.dataStart, fn.dataEnd).toString("ascii").replace(/\0+$/, "") : "";
      const cimg = sub.find((s) => s.tag === "CIMG");
      if (cimg) {
        const decoded = decodeCIMG(buf.subarray(cimg.dataStart, cimg.dataEnd));
        frames.push({ name, ...decoded });
      }
    }
  }
  const seqs = {};
  for (const s of top) {
    if (s.tag === "SEQ ") {
      const sub = parseChunks(buf, s.dataStart, s.dataEnd);
      const head = sub.find((x) => x.tag === "HEAD");
      const seqName = head ? buf.subarray(head.dataStart, head.dataEnd).toString("ascii").split("\0")[0] : "";
      const frameIndices = [];
      for (const st of sub.filter((x) => x.tag === "STAT")) {
        const stSub = parseChunks(buf, st.dataStart, st.dataEnd);
        const fRef = stSub.find((x) => x.tag === "FRAM");
        if (fRef && fRef.len >= 4) {
          frameIndices.push(buf.readUInt16LE(fRef.dataStart + 2));
        }
      }
      seqs[seqName.toLowerCase()] = frameIndices;
    }
  }
  return { frames, seqs };
}

function blitIntoSheet(sheetRgba, sheetW, sheetH, frame, cellX, cellY, cellW, cellH, alignMode = "center") {
  let dstX = cellX;
  let dstY = cellY;
  if (alignMode === "center") {
    dstX = cellX + Math.floor((cellW - frame.w) / 2);
    dstY = cellY + Math.floor((cellH - frame.h) / 2);
  } else if (alignMode === "bottom") {
    dstX = cellX + Math.floor((cellW - frame.w) / 2);
    dstY = cellY + (cellH - frame.h);
  }
  for (let y = 0; y < frame.h; y++) {
    const sy = dstY + y;
    if (sy < 0 || sy >= sheetH) continue;
    for (let x = 0; x < frame.w; x++) {
      const sx = dstX + x;
      if (sx < 0 || sx >= sheetW) continue;
      const srcIdx = (y * frame.w + x) * 4;
      if (frame.rgba[srcIdx + 3] === 0) continue;
      const dstIdx = (sy * sheetW + sx) * 4;
      sheetRgba[dstIdx] = frame.rgba[srcIdx];
      sheetRgba[dstIdx + 1] = frame.rgba[srcIdx + 1];
      sheetRgba[dstIdx + 2] = frame.rgba[srcIdx + 2];
      sheetRgba[dstIdx + 3] = frame.rgba[srcIdx + 3];
    }
  }
}

// =========================================================================
// 1. EXTRACT PCX BACKGROUNDS, VICTORY SCREENS, AND POWER-UPS
// =========================================================================
const resDir = path.join(GAME_DATA, "RES");
for (let i = 0; i <= 10; i++) {
  convertPcxFile(path.join(resDir, `FIELD${i}.PCX`), path.join(PUBLIC_ASSETS, "fields", `field${i}.png`));
}
for (let i = 0; i <= 9; i++) {
  const src = path.join(resDir, `VICTORY${i}.PCX`);
  if (fs.existsSync(src)) {
    convertPcxFile(src, path.join(PUBLIC_ASSETS, "victory", `victory${i}.png`));
  }
}
for (const extra of ["TITLE.PCX", "DRAW.PCX", "MAINMENU.PCX", "RESULTS.PCX", "GLUE1.PCX"]) {
  convertPcxFile(path.join(resDir, extra), path.join(PUBLIC_ASSETS, extra.toLowerCase().replace(".pcx", ".png")));
}

// Also generate mainmenu_bg.png: exact MAINMENU.PCX with right-side baked yellow text replaced by authentic starry space
{
  const buf = fs.readFileSync(path.join(resDir, "MAINMENU.PCX"));
  const { w, h, pixels, pal } = decodePCX(buf);
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const idx = pixels[i];
      let r = pal[idx * 3];
      let g = pal[idx * 3 + 1];
      let b = pal[idx * 3 + 2];
      // Baked yellow menu text sits in x=[345..622], y=[104..372] (pure starry sky behind it)
      if (x >= 345 && x <= 622 && y >= 104 && y <= 372) {
        const sx = 345 + ((x - 345 + Math.floor((y - 104) / 90) * 73) % 270);
        const sy = 4 + ((y - 104) % 92);
        const si = sy * w + sx;
        const sidx = pixels[si];
        r = pal[sidx * 3];
        g = pal[sidx * 3 + 1];
        b = pal[sidx * 3 + 2];
      }
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = 255;
    }
  }
  writePNG(path.join(PUBLIC_ASSETS, "mainmenu_bg.png"), w, h, rgba);
}

const powMap = {
  bomb: "POWBOMB.PCX",
  flame: "POWFLAME.PCX",
  skate: "POWSKATE.PCX",
  kick: "POWKICK.PCX",
  punch: "POWPUNCH.PCX",
  grab: "POWGRAB.PCX",
  spooger: "POWSPOOG.PCX",
  goldflame: "POWGOLD.PCX",
  trigger: "POWTRIG.PCX",
  jelly: "POWJELLY.PCX",
  disease: "POWDISEA.PCX",
  random: "POWRAND.PCX",
  ebola: "POWEBOLA.PCX",
};
for (const [key, fname] of Object.entries(powMap)) {
  const src = path.join(resDir, fname);
  if (fs.existsSync(src)) {
    convertPcxFile(src, path.join(PUBLIC_ASSETS, "powerups", `${key}.png`));
  }
}
console.log("Extracted PCX backgrounds, 10 victory screens, and powerups.");

// =========================================================================
// 2. EXTRACT ALL 11 ARENA TILES (SOLID + BRICK) & EXPLODING BRICKS
// =========================================================================
for (let i = 0; i <= 10; i++) {
  const ani = loadANI(`TILES${i}.ANI`);
  const solidIdx = ani.seqs[`tile ${i} solid`]?.[0] ?? 0;
  const brickIdx = ani.seqs[`tile ${i} brick`]?.[0] ?? 1;
  const solidFrame = ani.frames[solidIdx] ?? ani.frames[0];
  const brickFrame = ani.frames[brickIdx] ?? ani.frames[1] ?? ani.frames[0];

  // 2-cell sheet: [solid (0..39), brick (40..79)] at 40x36 each
  const tileSheet = Buffer.alloc(80 * 36 * 4);
  blitIntoSheet(tileSheet, 80, 36, solidFrame, 0, 0, 40, 36, "center");
  blitIntoSheet(tileSheet, 80, 36, brickFrame, 40, 0, 40, 36, "center");
  writePNG(path.join(PUBLIC_ASSETS, "tiles", `tiles${i}.png`), 80, 36, tileSheet);

  // Exploding brick strip (XBRICK0..10.ANI)
  const xbFile = `XBRICK${i}.ANI`;
  if (fs.existsSync(path.join(GAME_DATA, "ANI", xbFile))) {
    const xb = loadANI(xbFile);
    const count = Math.min(9, xb.frames.length);
    const stripW = count * 40;
    const strip = Buffer.alloc(stripW * 36 * 4);
    for (let k = 0; k < count; k++) {
      blitIntoSheet(strip, stripW, 36, xb.frames[k], k * 40, 0, 40, 36, "center");
    }
    writePNG(path.join(PUBLIC_ASSETS, "tiles", `xbrick${i}.png`), stripW, 36, strip);
  }
}
console.log("Extracted all 11 arena tile & exploding-brick sprite sheets.");

// =========================================================================
// 3. EXTRACT EXACT BOMBERMAN WALK, STAND, DEATH, SHADOW, HURRY, BOMBS, FLAMES
// =========================================================================
{
  // WALK.ANI: 4 rows (east, north, south, west) x 15 frames of 110x110 (green-channel base)
  const walk = loadANI("WALK.ANI");
  const cols = 15;
  const rows = 4;
  const cell = 110;
  const sheetW = cols * cell;
  const sheetH = rows * cell;
  const sheet = Buffer.alloc(sheetW * sheetH * 4);
  const dirs = ["WLKE", "WLKN", "WLKS", "WLKW"];
  for (let r = 0; r < rows; r++) {
    const matching = walk.frames.filter((f) => f.name.toUpperCase().startsWith(dirs[r]));
    for (let c = 0; c < cols; c++) {
      const fr = matching[c] ?? matching[0];
      if (fr) blitIntoSheet(sheet, sheetW, sheetH, fr, c * cell, r * cell, cell, cell, "center");
    }
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "walk.png"), sheetW, sheetH, sheet);
}

{
  // STAND.ANI: 4 frames (east, north, south, west) in 4x1 strip of 110x110
  const stand = loadANI("STAND.ANI");
  const cell = 110;
  const sheet = Buffer.alloc(4 * cell * cell * 4);
  const dirs = ["WLKE", "WLKN", "WLKS", "WLKW"];
  for (let i = 0; i < 4; i++) {
    const fr = stand.frames.find((f) => f.name.toUpperCase().startsWith(dirs[i])) ?? stand.frames[i];
    if (fr) blitIntoSheet(sheet, 4 * cell, cell, fr, i * cell, 0, cell, cell, "center");
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "stand.png"), 4 * cell, cell, sheet);
}

{
  // ALL 24 classic Atomic Bomberman death animations across XPLODE1..17.ANI (die0..die23.png, 16 frames at 110x110)
  const count = 16;
  const cell = 110;
  let dieOutIdx = 0;
  for (let fileIdx = 1; fileIdx <= 17; fileIdx++) {
    const die = loadANI(`XPLODE${fileIdx}.ANI`);
    const seqEntries = Object.entries(die.seqs);
    const lists = seqEntries.length > 0 ? seqEntries.map(([, arr]) => arr) : [die.frames.map((_, i) => i)];
    for (const seqFrames of lists) {
      const valid = seqFrames.filter((idx) => idx >= 0 && idx < die.frames.length);
      if (valid.length === 0) continue;
      const sheet = Buffer.alloc(count * cell * cell * 4);
      for (let i = 0; i < count; i++) {
        const srcPos = Math.min(valid.length - 1, Math.floor((i * valid.length) / count));
        const frame = die.frames[valid[srcPos]];
        if (frame) blitIntoSheet(sheet, count * cell, cell, frame, i * cell, 0, cell, cell, "bottom");
      }
      writePNG(path.join(PUBLIC_ASSETS, "sprites", `die${dieOutIdx}.png`), count * cell, cell, sheet);
      dieOutIdx++;
    }
  }
  console.log(`Extracted ${dieOutIdx} death explosion animations (die0..die${dieOutIdx - 1}.png).`);
}

{
  // SHADOW.ANI & HURRY.ANI
  const sh = loadANI("SHADOW.ANI").frames[0];
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "shadow.png"), sh.w, sh.h, sh.rgba);
  const hu = loadANI("HURRY.ANI").frames[0];
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "hurry.png"), hu.w, hu.h, hu.rgba);
}

{
  // CORNER0..7.ANI: All 8 classic cornered/trapped panic animations (16 frames each at 110x110)
  const count = 16;
  const cell = 110;
  for (let cIdx = 0; cIdx < 8; cIdx++) {
    const ani = loadANI(`CORNER${cIdx}.ANI`);
    const sheet = Buffer.alloc(count * cell * cell * 4);
    for (let i = 0; i < count; i++) {
      const srcIdx = Math.min(ani.frames.length - 1, Math.floor((i * ani.frames.length) / count));
      blitIntoSheet(sheet, count * cell, cell, ani.frames[srcIdx], i * cell, 0, cell, cell, "center");
    }
    writePNG(path.join(PUBLIC_ASSETS, "sprites", `corner${cIdx}.png`), count * cell, cell, sheet);
  }
}

{
  // BOMBWALK.ANI: 4 rows (east, north, south, west) x 15 cols of 74x146 (carrying bomb overhead!)
  const bw = loadANI("BOMBWALK.ANI");
  const seqOrder = ["bombwalk east green", "bombwalk north green", "bombwalk south green", "bombwalk west green"];
  const cols = 15;
  const cw = 74;
  const ch = 146;
  const sheet = Buffer.alloc(cols * cw * 4 * ch * 4);
  for (let r = 0; r < 4; r++) {
    const indices = bw.seqs[seqOrder[r]] || [];
    for (let c = 0; c < cols; c++) {
      const fIdx = indices[c % Math.max(1, indices.length)] ?? (r * 15 + c);
      const fr = bw.frames[fIdx] ?? bw.frames[0];
      if (fr) blitIntoSheet(sheet, cols * cw, 4 * ch, fr, c * cw, r * ch, cw, ch, "bottom");
    }
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "bombwalk.png"), cols * cw, 4 * ch, sheet);
}

{
  // PUNCH.ANI: 4 rows (east, north, south, west) x 10 cols of 74x74
  const pu = loadANI("PUNCH.ANI");
  const seqOrder = ["punch east green", "punch north green", "punch south green", "punch west green"];
  const cols = 10;
  const cell = 74;
  const sheet = Buffer.alloc(cols * cell * 4 * cell * 4);
  for (let r = 0; r < 4; r++) {
    const indices = pu.seqs[seqOrder[r]] || [];
    for (let c = 0; c < cols; c++) {
      const fIdx = indices[c % Math.max(1, indices.length)] ?? (r * 10 + c);
      const fr = pu.frames[fIdx] ?? pu.frames[0];
      if (fr) blitIntoSheet(sheet, cols * cell, 4 * cell, fr, c * cell, r * cell, cell, cell, "bottom");
    }
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "punch.png"), cols * cell, 4 * cell, sheet);
}

{
  // KICK.ANI: 4 rows (east, north, south, west) x 10 cols of 52x66
  const ki = loadANI("KICK.ANI");
  const seqOrder = ["kick east", "kick north", "kick south", "kick west"];
  const cols = 10;
  const cw = 52;
  const ch = 66;
  const sheet = Buffer.alloc(cols * cw * 4 * ch * 4);
  for (let r = 0; r < 4; r++) {
    const indices = ki.seqs[seqOrder[r]] || [];
    for (let c = 0; c < cols; c++) {
      const fIdx = indices[c % Math.max(1, indices.length)] ?? (r * 10 + c);
      const fr = ki.frames[fIdx] ?? ki.frames[0];
      if (fr) blitIntoSheet(sheet, cols * cw, 4 * ch, fr, c * cw, r * ch, cw, ch, "bottom");
    }
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "kick.png"), cols * cw, 4 * ch, sheet);
}

{
  // KFONT.ANI (Timer digits 0..9 + colon, 11 cells of 20x28) & BFONT.ANI (Score digits 0..9 + colon, 11 cells of 18x18)
  const kf = loadANI("KFONT.ANI");
  const kSheet = Buffer.alloc(11 * 20 * 28 * 4);
  for (let i = 0; i < Math.min(11, kf.frames.length); i++) {
    blitIntoSheet(kSheet, 11 * 20, 28, kf.frames[i], i * 20, 0, 20, 28, "center");
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "kfont.png"), 11 * 20, 28, kSheet);

  const bf = loadANI("BFONT.ANI");
  const bSheet = Buffer.alloc(11 * 18 * 18 * 4);
  for (let i = 0; i < Math.min(11, bf.frames.length); i++) {
    blitIntoSheet(bSheet, 11 * 18, 18, bf.frames[i], i * 18, 0, 18, 18, "center");
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "bfont.png"), 11 * 18, 18, bSheet);
}

{
  // KFACE.ANI: Exact mini player HUD face icons (4x1 of 40x40)
  const kf = loadANI("KFACE.ANI");
  const cell = 40;
  const sheet = Buffer.alloc(4 * cell * cell * 4);
  for (let i = 0; i < Math.min(4, kf.frames.length); i++) {
    blitIntoSheet(sheet, 4 * cell, cell, kf.frames[i], i * cell, 0, cell, cell, "center");
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "kface.png"), 4 * cell, cell, sheet);
}

{
  // BOMBS.ANI: Row 0 = 10 regular bomb frames (BMB1001..1010), Row 1 = 7 jelly bomb frames (BMBC1..7), 40x40 cells
  const bombs = loadANI("BOMBS.ANI");
  const cols = 10;
  const cell = 40;
  const sheetW = cols * cell;
  const sheetH = 2 * cell;
  const sheet = Buffer.alloc(sheetW * sheetH * 4);
  const reg = bombs.frames.filter((f) => f.name.toUpperCase().startsWith("BMB1"));
  const jelly = bombs.frames.filter((f) => f.name.toUpperCase().startsWith("BMBC"));
  for (let i = 0; i < Math.min(10, reg.length); i++) {
    blitIntoSheet(sheet, sheetW, sheetH, reg[i], i * cell, 0, cell, cell, "bottom");
  }
  for (let i = 0; i < Math.min(7, jelly.length); i++) {
    blitIntoSheet(sheet, sheetW, sheetH, jelly[i], i * cell, cell, cell, cell, "bottom");
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "bombs.png"), sheetW, sheetH, sheet);
}

{
  // TRIGBOMB.ANI: 7 clockwork trigger bomb frames (POS1SIZ..POS7SIZ), 40x40 cells
  const trig = loadANI("TRIGBOMB.ANI");
  const frames = trig.frames.filter((f) => f.name.toUpperCase().startsWith("POS"));
  const cell = 40;
  const sheetW = frames.length * cell;
  const sheet = Buffer.alloc(sheetW * cell * 4);
  for (let i = 0; i < frames.length; i++) {
    blitIntoSheet(sheet, sheetW, cell, frames[i], i * cell, 0, cell, cell, "bottom");
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "trigbomb.png"), sheetW, cell, sheet);
}

{
  // FLAME.ANI: 7 rows x 5 cols of 40x36:
  // Row 0: center (SQUARE1..5)
  // Row 1: horiz (STREAM1..5)
  // Row 2: vert (STRMU1..5)
  // Row 3: end_right (END1..5)
  // Row 4: end_left (ENDL1..5)
  // Row 5: end_up (ENDU1..5)
  // Row 6: end_down (ENDD1..5)
  const flame = loadANI("FLAME.ANI");
  const prefixes = ["SQUARE", "STREAM", "STRMU", "END", "ENDL", "ENDU", "ENDD"];
  const cw = 40;
  const ch = 36;
  const sheetW = 5 * cw;
  const sheetH = 7 * ch;
  const sheet = Buffer.alloc(sheetW * sheetH * 4);
  for (let r = 0; r < prefixes.length; r++) {
    const pref = prefixes[r];
    for (let c = 0; c < 5; c++) {
      const targetName = `${pref}${c + 1}.TGA`;
      const fr = flame.frames.find((f) => f.name.toUpperCase() === targetName);
      if (fr) blitIntoSheet(sheet, sheetW, sheetH, fr, c * cw, r * ch, cw, ch, "center");
    }
  }
  writePNG(path.join(PUBLIC_ASSETS, "sprites", "flames.png"), sheetW, sheetH, sheet);
}
console.log("Extracted character, bomb, flame, death, shadow, and hurry sprite sheets.");

// =========================================================================
// 4. EXTRACT EXACT 1997 MUSIC TRACKS & SOUND EFFECTS (.RSS -> .MP3 via ffmpeg)
//    All .RSS files are raw 22050 Hz, 16-bit Signed LE, Stereo PCM!
// =========================================================================
const soundDir = path.join(GAME_DATA, "SOUND");
const musicOut = path.join(PUBLIC_ASSETS, "music");
const sfxOut = path.join(PUBLIC_ASSETS, "sfx");
fs.mkdirSync(musicOut, { recursive: true });
fs.mkdirSync(sfxOut, { recursive: true });

function findRssCaseInsensitive(baseName) {
  const target = (baseName + ".rss").toLowerCase();
  const entries = fs.readdirSync(soundDir);
  const found = entries.find((e) => e.toLowerCase() === target);
  return found ? path.join(soundDir, found) : null;
}

function encodeRssToMp3(baseName, outPath, bitrate = "96k") {
  if (fs.existsSync(outPath)) return true;
  const src = findRssCaseInsensitive(baseName);
  if (!src) {
    console.warn(`Missing RSS audio: ${baseName}`);
    return false;
  }
  execFileSync(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-f", "s16le", "-ar", "22050", "-ac", "2", "-i", src, "-codec:a", "libmp3lame", "-b:a", bitrate, outPath],
    { stdio: "inherit" }
  );
  return true;
}

const MUSIC_TRACKS = [
  "menu",
  "title",
  "win",
  "draw",
  "grnacres",
  "battle",
  "hockey",
  "pyramid",
  "mineshft",
  "ocean",
  "gieger",
  "haunted",
  "generic",
  "swamp",
  "sewer",
];

console.log("Encoding 15 original 1997 music tracks (.RSS -> .mp3)...");
for (const m of MUSIC_TRACKS) {
  encodeRssToMp3(m, path.join(musicOut, `${m}.mp3`), "96k");
}

const SFX_LIST = [
  // Menu clicks & blips
  "letter1",
  "letter2",
  "menuexit",
  // Bomb drop
  "bmdrop2",
  "bmdrop3",
  // Explosions
  "expl6",
  "explo1",
  "explode2",
  "explode3",
  "explode4",
  // Kick / Punch / Grab / Throw / Stop / Bounce / Bonk
  "kbomb1",
  "kbomb2",
  "kicker3",
  "grab1",
  "bmbthrw1",
  "bombhit1",
  "bombhit2",
  "bombstop",
  "bombboun",
  // Sudden Death / Hurry / Falling wall slam
  "hurry",
  "hurytuf",
  "sqrdrop2",
  "sqrdrop4",
  "clikplat",
  // Powerups
  "get1",
  "get2",
  "coolpop",
  "woohoo1",
  "allrite",
  "schwing",
  // Disease & Ploppy Poop / Fart SFX (SOUNDLST.RES 550-554)
  "disease1",
  "disease2",
  "disease3",
  "ohno1",
  "poops1",
  "poops2",
  "poops3",
  "poops4",
  "poops5",
  // Death screams & voice taunts
  "scream1",
  "die1",
  "cribrown",
  "cul8r",
  "gotahurt",
  "gotcha",
  "roasted",
  "toeasy",
  "youblow",
  "eatdust",
  "tastpain",
  // Announcer & Victory
  "gen8a",
  "youwin1",
  "theman",
  "proud",
];

console.log(`Encoding ${SFX_LIST.length} original 1997 SFX & voice lines (.RSS -> .mp3)...`);
for (const s of SFX_LIST) {
  encodeRssToMp3(s, path.join(sfxOut, `${s}.mp3`), "80k");
}

// =========================================================================
// 5. READ EXACT 0.RMP..9.RMP REMAP TRIPLETS & GENERATE src/shared/schemes.ts
// =========================================================================
const rmpColors = [];
for (let i = 0; i <= 9; i++) {
  const rb = fs.readFileSync(path.join(GAME_ROOT, `${i}.RMP`));
  rmpColors.push([rb[256], rb[257], rb[258]]);
}

// Include ALL 67 original .SCH schemes (with BASIC.SCH first, then alphabetical)
const schemesDir = path.join(GAME_DATA, "SCHEMES");
const allSchFiles = fs.readdirSync(schemesDir).filter((f) => f.toUpperCase().endsWith(".SCH")).sort((a, b) => a.localeCompare(b));
const chosen = [];
const basicMatch = allSchFiles.find((x) => x.toUpperCase() === "BASIC.SCH");
if (basicMatch) chosen.push(basicMatch);
for (const f of allSchFiles) {
  if (!chosen.includes(f)) chosen.push(f);
}

function parseScheme(filePath, id) {
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  let name = id;
  let brickDensity = 85;
  const rows = new Array(11).fill("...............");
  const spawns = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith(";")) continue;
    if (line.startsWith("-N,")) name = line.slice(3).trim();
    else if (line.startsWith("-B,")) {
      const n = parseInt(line.slice(3).trim(), 10);
      if (!Number.isNaN(n)) brickDensity = Math.max(0, Math.min(100, n));
    } else if (line.startsWith("-R,")) {
      const parts = line.split(",");
      const rowIdx = parseInt(parts[1].trim(), 10);
      const rowData = (parts[2] ?? "").trim();
      if (rowIdx >= 0 && rowIdx < 11 && rowData.length >= 15) rows[rowIdx] = rowData.slice(0, 15);
    } else if (line.startsWith("-S,")) {
      const parts = line.split(",").map((s) => parseInt(s.trim(), 10));
      if (parts.length >= 4 && !Number.isNaN(parts[2]) && !Number.isNaN(parts[3])) {
        spawns.push({ x: Math.max(0, Math.min(14, parts[2])), y: Math.max(0, Math.min(10, parts[3])) });
      }
    }
  }
  const fallbackSpawns = [
    { x: 0, y: 0 }, { x: 14, y: 10 }, { x: 0, y: 10 }, { x: 14, y: 0 }, { x: 6, y: 4 },
    { x: 8, y: 0 }, { x: 12, y: 4 }, { x: 2, y: 6 }, { x: 10, y: 8 }, { x: 6, y: 10 },
  ];
  while (spawns.length < 10) spawns.push(fallbackSpawns[spawns.length]);
  return { id, name, brickDensity, rows, spawns: spawns.slice(0, 10) };
}

const parsedSchemes = chosen.map((fname) => parseScheme(path.join(schemesDir, fname), fname.replace(/\.sch$/i, "").toLowerCase()));

const schemesTs = `// Auto-generated from original 1997 Atomic Bomberman DATA/ files
export interface SchemeSpawn {
  x: number;
  y: number;
}

export interface ArenaScheme {
  id: string;
  name: string;
  brickDensity: number;
  rows: string[];
  spawns: SchemeSpawn[];
}

export interface ArenaTheme {
  id: number;
  name: string;
  fieldImage: string;
  tilesImage: string;
  xbrickImage: string;
  musicTrack: string;
}

export const RMP_COLOR_TRIPLETS: Array<[number, number, number]> = ${JSON.stringify(rmpColors)};

export const ARENA_THEMES: ArenaTheme[] = [
  { id: 0, name: "New Green Acres", fieldImage: "/assets/fields/field0.png", tilesImage: "/assets/tiles/tiles0.png", xbrickImage: "/assets/tiles/xbrick0.png", musicTrack: "grnacres" },
  { id: 1, name: "Classic Green Acres", fieldImage: "/assets/fields/field1.png", tilesImage: "/assets/tiles/tiles1.png", xbrickImage: "/assets/tiles/xbrick1.png", musicTrack: "battle" },
  { id: 2, name: "Hockey Rink", fieldImage: "/assets/fields/field2.png", tilesImage: "/assets/tiles/tiles2.png", xbrickImage: "/assets/tiles/xbrick2.png", musicTrack: "hockey" },
  { id: 3, name: "Ancient Egypt", fieldImage: "/assets/fields/field3.png", tilesImage: "/assets/tiles/tiles3.png", xbrickImage: "/assets/tiles/xbrick3.png", musicTrack: "pyramid" },
  { id: 4, name: "Coal Mine", fieldImage: "/assets/fields/field4.png", tilesImage: "/assets/tiles/tiles4.png", xbrickImage: "/assets/tiles/xbrick4.png", musicTrack: "mineshft" },
  { id: 5, name: "Beach", fieldImage: "/assets/fields/field5.png", tilesImage: "/assets/tiles/tiles5.png", xbrickImage: "/assets/tiles/xbrick5.png", musicTrack: "ocean" },
  { id: 6, name: "Aliens", fieldImage: "/assets/fields/field6.png", tilesImage: "/assets/tiles/tiles6.png", xbrickImage: "/assets/tiles/xbrick6.png", musicTrack: "gieger" },
  { id: 7, name: "Haunted House", fieldImage: "/assets/fields/field7.png", tilesImage: "/assets/tiles/tiles7.png", xbrickImage: "/assets/tiles/xbrick7.png", musicTrack: "haunted" },
  { id: 8, name: "Under the Ocean", fieldImage: "/assets/fields/field8.png", tilesImage: "/assets/tiles/tiles8.png", xbrickImage: "/assets/tiles/xbrick8.png", musicTrack: "generic" },
  { id: 9, name: "Deep Forest Green", fieldImage: "/assets/fields/field9.png", tilesImage: "/assets/tiles/tiles9.png", xbrickImage: "/assets/tiles/xbrick9.png", musicTrack: "swamp" },
  { id: 10, name: "Inner City Trash", fieldImage: "/assets/fields/field10.png", tilesImage: "/assets/tiles/tiles10.png", xbrickImage: "/assets/tiles/xbrick10.png", musicTrack: "sewer" }
];

export const ARENA_SCHEMES: ArenaScheme[] = ${JSON.stringify(parsedSchemes, null, 2)};
`;

fs.writeFileSync(path.join(PROJECT_ROOT, "src", "shared", "schemes.ts"), schemesTs, "utf8");
console.log("ALL EXACT 1997 ATOMIC BOMBERMAN ASSETS EXTRACTED SUCCESSFULLY!");
