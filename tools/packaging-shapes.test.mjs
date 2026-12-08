import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const SHAPES = ['jar', 'bottle', 'can', 'box', 'carton', 'bag', 'tray', 'egg-carton', 'generic'];
const map = JSON.parse(readFileSync('data/packaging-shapes.json', 'utf8'));
const shapeCases = JSON.parse(readFileSync('api/fixtures/packaging-shape-cases.json', 'utf8'));
const barcodes = JSON.parse(readFileSync('api/fixtures/barcodes.json', 'utf8'));

// Reference implementation of the barcode rule (cases in api/fixtures/barcodes.json).
// Digits only, 8, 12 or 13 characters; 12 and 13 digit codes are padded to 13 digits,
// 8 digit codes are padded to 13 digits as well and are never restricted (store-brand
// EAN-8 codes are looked up). Restricted codes are in-store or restricted-circulation
// prefixes and must never be looked up on Open Food Facts: a 12 or 13 digit code whose
// normalized EAN-13 starts with 02, 04 or 20-29.
export function classifyBarcode(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length)) {
    return { normalized: null, restricted: false };
  }
  const normalized = code.padStart(13, '0');
  let restricted = false;
  if (code.length !== 8) {
    const prefix = Number(normalized.slice(0, 2));
    restricted = prefix === 2 || prefix === 4 || (prefix >= 20 && prefix <= 29);
  }
  return { normalized, restricted };
}

// Reference implementation of the shape rule: user choice, first mapped packaging shape,
// product categories from most to least specific, then generic.
export function resolveShape({ userShape, packagingShapes = [], categoriesTags = [] }) {
  if (userShape) return userShape;
  for (const s of packagingShapes) if (map.packaging_shapes[s]) return map.packaging_shapes[s];
  for (const c of [...categoriesTags].reverse()) if (map.categories[c]) return map.categories[c];
  return 'generic';
}

test('every mapped value is a known shape', () => {
  const files = readdirSync('assets/shapes').map((f) => f.replace(/\.svg$/, '')).sort();
  assert.deepEqual(files, [...SHAPES].sort());
  assert.equal(map.version, 1);
  for (const section of ['packaging_shapes', 'categories'])
    for (const [k, v] of Object.entries(map[section])) assert.ok(SHAPES.includes(v), `${section} ${k} -> ${v}`);
});

test('keys are OFF tags', () => {
  for (const section of ['packaging_shapes', 'categories'])
    for (const k of Object.keys(map[section])) assert.match(k, /^en:[a-z0-9-]+$/, k);
  assert.ok(Object.keys(map.categories).length >= 30);
});

test('packaging components never decide the shape', () => {
  // Shapes of a part of the package, not of the container that holds the food.
  const components = [
    'en:bottle-cap', 'en:film', 'en:wrapper', 'en:lid', 'en:lid-or-cap', 'en:label', 'en:fastener',
    'en:sheet', 'en:capsule', 'en:seal', 'en:tie', 'en:overpack', 'en:tube', 'en:packaging', 'en:unknown',
  ];
  for (const c of components) assert.equal(map.packaging_shapes[c], undefined, c);
  assert.equal(resolveShape({ packagingShapes: ['en:bottle-cap', 'en:film', 'en:jar'] }), 'jar');
});

test('barcode fixtures are consistent', () => {
  const required = {
    '8076809513753': { normalized: '8076809513753', restricted: false },
    '2012345678906': { normalized: '2012345678906', restricted: true },
    '212345678908': { normalized: '0212345678908', restricted: true },
    '20123450': { normalized: '0000020123450', restricted: false },
    '20158408': { normalized: '0000020158408', restricted: false },
    '12345': { normalized: null, restricted: false },
    '80768095137a3': { normalized: null, restricted: false },
  };
  for (const [code, expected] of Object.entries(required)) {
    const f = barcodes.find((b) => b.code === code);
    assert.ok(f, `missing fixture ${code}`);
    assert.equal(f.normalized, expected.normalized, code);
    assert.equal(f.restricted, expected.restricted, code);
  }
  for (const b of barcodes) assert.deepEqual(classifyBarcode(b.code), { normalized: b.normalized, restricted: b.restricted }, b.code);
});

test('shape resolution order', () => {
  assert.equal(resolveShape({ userShape: 'tray', packagingShapes: ['en:bottle'] }), 'tray');
  assert.equal(resolveShape({ packagingShapes: ['en:unknown', 'en:bottle'] }), 'bottle');
  assert.equal(resolveShape({ categoriesTags: ['en:dairies', 'en:yogurts'] }), 'jar');
  assert.equal(resolveShape({ categoriesTags: ['en:nothing'] }), 'generic');
});

test('shape cases fixture', () => {
  assert.ok(shapeCases.length >= 6);
  for (const c of shapeCases) {
    assert.ok(SHAPES.includes(c.expected), c.expected);
    assert.equal(
      resolveShape({ userShape: c.shape, packagingShapes: c.packaging_shapes, categoriesTags: c.categories_tags }),
      c.expected,
      JSON.stringify(c),
    );
  }
});
