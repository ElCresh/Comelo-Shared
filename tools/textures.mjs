// Regenerates assets/textures/*.webp from CC0 source images (ambientCG).
//
// Usage: node tools/textures.mjs <source-dir>
//
// <source-dir> holds the unzipped 1K-JPG downloads, one sub-folder per asset
// (e.g. <source-dir>/Wood092/Wood092_1K-JPG_Color.jpg). See assets/CREDITS.md for the
// asset ids. Each texture is cropped to a centered square, made seamlessly tileable when
// requested, desaturated, brightness/contrast adjusted so it stays a quiet backdrop, resized and
// exported as WebP under the size budget.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'textures');
const MAX_BYTES = 58 * 1024; // the test budget is 60 KB

// asset: ambientCG id. blend: mirror-free cross-fade so opposite edges match.
export const TEXTURES = [
  { out: 'wood-dark', asset: 'Wood092', size: 512, saturation: 0.85, brightness: 0.55, contrast: 0.8, blend: false },
  { out: 'wood-light', asset: 'Wood094', size: 512, saturation: 0.9, brightness: 1.0, contrast: 1.0, blend: true },
  { out: 'wall', asset: 'WoodFloor051', size: 512, saturation: 0.7, brightness: 0.75, contrast: 0.7, blend: false },
  { out: 'paper', asset: 'Paper003', size: 512, saturation: 0.7, brightness: 1.0, contrast: 0.7, blend: false },
  { out: 'frost', asset: 'Snow014', size: 512, saturation: 0.5, brightness: 1.0, contrast: 0.45, blend: true, blur: 2 },
];

// Cross-fades the image with a copy rolled by half its size, weighted so that the edges come
// entirely from the rolled copy (whose edges are neighbouring pixels of the original).
function makeTileable(raw, n, ch) {
  const out = Buffer.alloc(raw.length);
  const w = (i) => {
    const t = Math.sin((Math.PI * (i + 0.5)) / n);
    return t * t;
  };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const k = w(x) * w(y);
      const a = (y * n + x) * ch;
      const b = (((y + n / 2) % n) * n + ((x + n / 2) % n)) * ch;
      for (let c = 0; c < ch; c++) out[a + c] = Math.round(raw[a + c] * k + raw[b + c] * (1 - k));
    }
  }
  return out;
}

// Mean wrap-around edge difference relative to the mean difference of neighbouring columns/rows.
export function seamRatio(raw, n, ch) {
  let edge = 0, inner = 0;
  for (let y = 0; y < n; y++)
    for (let c = 0; c < ch; c++) {
      edge += Math.abs(raw[(y * n) * ch + c] - raw[(y * n + n - 1) * ch + c]);
      inner += Math.abs(raw[(y * n + n / 2) * ch + c] - raw[(y * n + n / 2 - 1) * ch + c]);
    }
  for (let x = 0; x < n; x++)
    for (let c = 0; c < ch; c++) {
      edge += Math.abs(raw[x * ch + c] - raw[((n - 1) * n + x) * ch + c]);
      inner += Math.abs(raw[((n / 2) * n + x) * ch + c] - raw[((n / 2 - 1) * n + x) * ch + c]);
    }
  return edge / inner;
}

async function render(t, srcDir) {
  const file = join(srcDir, t.asset, `${t.asset}_1K-JPG_Color.jpg`);
  const meta = await sharp(file).metadata();
  const side = Math.min(meta.width, meta.height);
  let img = sharp(file)
    .extract({ left: Math.floor((meta.width - side) / 2), top: Math.floor((meta.height - side) / 2), width: side, height: side })
    .resize(t.size, t.size, { kernel: 'lanczos3' })
    .removeAlpha();
  if (t.blur) img = img.blur(t.blur);
  // Contrast is lowered around the image mean so the overall tone is kept.
  const adjusted = await img
    .modulate({ saturation: t.saturation, brightness: t.brightness })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { channels } = await sharp(adjusted.data, { raw: adjusted.info }).stats();
  const mean = channels.reduce((a, c) => a + c.mean, 0) / channels.length;
  let { data } = await sharp(adjusted.data, { raw: adjusted.info })
    .linear(t.contrast, mean * (1 - t.contrast))
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (t.blend) data = makeTileable(data, t.size, 3);
  return { data, seam: seamRatio(data, t.size, 3) };
}

async function main() {
  const srcDir = process.argv[2];
  if (!srcDir) {
    console.error('Usage: node tools/textures.mjs <source-dir>');
    process.exit(1);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  for (const t of TEXTURES) {
    const { data, seam } = await render(t, srcDir);
    let q = 90, buf;
    do {
      buf = await sharp(data, { raw: { width: t.size, height: t.size, channels: 3 } })
        .webp({ quality: q, effort: 6 })
        .toBuffer();
      q -= 5;
    } while (buf.length > MAX_BYTES && q >= 30);
    if (buf.length > MAX_BYTES) throw new Error(`${t.out}: ${buf.length} bytes over budget`);
    writeFileSync(join(OUT_DIR, `${t.out}.webp`), buf);
    console.log(`${t.out}.webp  ${t.size}px  q${q + 5}  ${(buf.length / 1024).toFixed(1)} KB  seam ratio ${seam.toFixed(2)}`);
  }
}

// Run only when invoked directly, so the module can be imported (e.g. by tests).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
