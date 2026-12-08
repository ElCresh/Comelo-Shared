import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cases = JSON.parse(readFileSync('api/fixtures/package-quantities.json', 'utf8'));

// Reference implementation of the "N x Q" package quantity rule (cases in
// api/fixtures/package-quantities.json). Looks for `N <sep> Q [unit]` with <sep> one of
// x X × * (optional spaces), 2 <= N <= 99, Q with `.` or `,` decimals and an optional
// unit (g gr kg mg ml cl dl l lt, any case) that is not followed by a letter. Identical
// repeated matches count once; two or more different matches are ambiguous and give
// null. unit_quantity is Q plus a space and the unit as written (only Q without a unit).
export function packageUnits(text) {
  const none = { units: null, unit_quantity: null };
  if (typeof text !== 'string' || text === '') return none;
  const re = /(?<![\d.,])(\d+)\s*[xX×*]\s*(\d+(?:[.,]\d+)?)(?:\s*(kg|mg|ml|cl|dl|lt|gr|g|l))?(?![a-zA-Z])/gi;
  const found = new Map();
  for (const m of text.matchAll(re)) {
    const n = Number(m[1]);
    if (n < 2 || n > 99) continue;
    const unitQuantity = m[3] ? `${m[2]} ${m[3]}` : m[2];
    found.set(`${n}|${unitQuantity}`, { units: n, unit_quantity: unitQuantity });
  }
  return found.size === 1 ? [...found.values()][0] : none;
}

test('package quantities follow the fixture', () => {
  assert.ok(cases.length >= 17);
  for (const c of cases) {
    assert.deepEqual(packageUnits(c.text), { units: c.units, unit_quantity: c.unit_quantity }, JSON.stringify(c.text));
  }
});
