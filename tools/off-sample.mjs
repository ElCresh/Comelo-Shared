// Usage: node tools/off-sample.mjs <out.json>
// Downloads 3 pages of 100 Italian products from Open Food Facts (one request every 6 seconds)
// and writes frequency statistics used to build data/packaging-shapes.json.
import { writeFileSync } from 'node:fs';

const out = process.argv[2];
if (!out) {
  console.error('usage: node tools/off-sample.mjs <out.json>');
  process.exit(1);
}

const UA = 'Comelo-Shared/0.1 (https://github.com/ElCresh/Comelo-Shared)';
const BASE =
  'https://world.openfoodfacts.org/api/v2/search?countries_tags_en=italy' +
  '&fields=code,product_name,packagings,packaging_shapes_tags,categories_tags&page_size=100&page=';
const PAGES = 3;
const DELAY_MS = 6000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(n) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(BASE + n, { headers: { 'User-Agent': UA } });
    if (res.ok) return res.json();
    console.error(`page ${n}: HTTP ${res.status} (attempt ${attempt})`);
    await sleep(DELAY_MS * attempt);
  }
  throw new Error(`page ${n} failed`);
}

const products = [];
for (let n = 1; n <= PAGES; n++) {
  if (n > 1) await sleep(DELAY_MS);
  let data;
  try {
    data = await fetchPage(n);
  } catch (e) {
    console.error(e.message + '; keeping the pages fetched so far');
    break;
  }
  products.push(...(data.products ?? []));
}

const bump = (o, k) => (o[k] = (o[k] ?? 0) + 1);
const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
const shapes = {};
const categories = {};
const shapeByCategory = {};
let withShape = 0;
for (const p of products) {
  const ps = (p.packagings ?? []).map((x) => x.shape).filter(Boolean);
  if (ps.length) withShape++;
  for (const s of new Set(ps)) bump(shapes, s);
  for (const c of new Set(p.categories_tags ?? [])) bump(categories, c);
  if (ps.length) {
    for (const c of new Set(p.categories_tags ?? [])) {
      shapeByCategory[c] ??= {};
      bump(shapeByCategory[c], ps[0]);
    }
  }
}

const stats = {
  fetched_at: new Date().toISOString(),
  products: products.length,
  with_packaging_shape: withShape,
  with_packaging_shape_pct: products.length ? +((100 * withShape) / products.length).toFixed(1) : 0,
  shapes: sorted(shapes),
  categories: sorted(categories),
  shape_by_category: shapeByCategory,
};
writeFileSync(out, JSON.stringify(stats, null, 2));
console.log(`products=${stats.products} with_shape=${stats.with_packaging_shape_pct}%`);
