import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cases = JSON.parse(readFileSync('api/fixtures/package-quantities.json', 'utf8'));

// Reference implementation of the "N x Q" package quantity rule (cases in
// api/fixtures/package-quantities.json). Looks for `N <sep> Q [unit]` with <sep> one of
// x X × * (optional spaces), 2 <= N <= 99, Q with `.` or `,` decimals and an optional
// unit (g gr kg mg ml cl dl l lt, any case) that is not followed by any letter (accented included).
// A match preceded by a separator, or whose Q is followed by another separator and a
// number (chained "12 x 6 x 100 g"), is not a match. Identical repeated matches (unit
// compared case-insensitively, first spelling kept) count once; two or more different matches are ambiguous and give
// null. unit_quantity is Q plus a space and the unit as written (only Q without a unit).
export function packageUnits(text) {
  const none = { units: null, unit_quantity: null };
  if (typeof text !== 'string' || text === '') return none;
  const re = /(?<![\d.,]|[xX×*]\s*)(\d+)\s*[xX×*]\s*(\d+(?:[.,]\d+)?)(?:\s*(kg|mg|ml|cl|dl|lt|gr|g|l))?(?!\p{L})(?!\s*[xX×*]\s*\d)/giu;
  const found = new Map();
  for (const m of text.matchAll(re)) {
    const n = Number(m[1]);
    if (n < 2 || n > 99) continue;
    const unitQuantity = m[3] ? `${m[2]} ${m[3]}` : m[2];
    const key = `${n}|${unitQuantity.toLowerCase()}`;
    if (!found.has(key)) found.set(key, { units: n, unit_quantity: unitQuantity });
  }
  return found.size === 1 ? [...found.values()][0] : none;
}

test('package quantities follow the fixture', () => {
  for (const c of cases) {
    assert.deepEqual(packageUnits(c.text), { units: c.units, unit_quantity: c.unit_quantity }, JSON.stringify(c.text));
  }
});
