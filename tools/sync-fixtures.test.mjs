import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';
import { applyBatch } from './sync-reference.mjs';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const doc = parse(readFileSync(root('api/openapi.yaml'), 'utf8'));
const dir = root('api/fixtures/sync');

const FIXTURES = [
  '01-add-new-item',
  '02-add-increments-item',
  '03-add-reopens-closed-item',
  '04-two-devices-consume',
  '05-consume-more-than-left',
  '06-duplicate-operation',
  '07-open-splits-item',
  '08-open-on-empty-item',
  '09-move-part',
  '10-move-merges-into-target',
  '11-update-last-received-wins',
  '12-duplicate-barcode-merge',
  '13-delete-non-empty-place',
  '14-consume-closed-item',
  '15-add-into-deleted-place',
  '16-grouped-row-two-devices-consume',
  '17-grouped-row-reduced',
  '18-grouped-row-open-closed-target',
  '19-invalid-operation-does-not-block',
  '20-move-target-mismatch',
  '21-move-reduced',
  '22-move-into-deleted-place',
  '23-add-creates-pieces-item',
  '24-consume-one-piece',
  '25-split-unopened-item',
  '26-split-opened-item',
  '27-split-rejections',
  '28-pieces-and-packages-not-identical',
  '29-move-into-item-with-other-sign',
  '30-product-units-per-package',
  '31-add-without-counts-pieces',
];

// The fixture schema refers to the contract with relative refs ("../../openapi.yaml#/...").
// Both documents get a base URI so the refs resolve as they do on disk.
function fixtureValidator() {
  const base = 'https://comelo-shared.invalid/api/';
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema({ $id: `${base}openapi.yaml`, components: doc.components });
  const schema = JSON.parse(readFileSync(`${dir}/fixture.schema.json`, 'utf8'));
  return { ajv, validate: ajv.compile({ ...schema, $id: `${base}fixtures/sync/fixture.schema.json` }) };
}

const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

// Arrays are compared regardless of order.
function canonical(state) {
  return {
    places: [...state.places].sort(byKey('id')),
    deleted_places: [...state.deleted_places].sort(byKey('id')),
    products: [...state.products].sort(byKey('id')),
    items: [...state.items].sort(byKey('id')),
    product_aliases: [...state.product_aliases].sort(byKey('old_product_id')),
    applied_operation_ids: [...state.applied_operation_ids].sort(),
    other_household_ids: [...state.other_household_ids].sort(),
  };
}

function loadFixture(name) {
  return JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'));
}

test('the sync fixtures are exactly the documented set', () => {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f !== 'fixture.schema.json')
    .map((f) => f.replace(/\.json$/, ''))
    .sort();
  assert.deepEqual(files, FIXTURES);
});

test('every sync fixture validates against fixture.schema.json', () => {
  const { ajv, validate } = fixtureValidator();
  for (const name of FIXTURES) {
    const fixture = loadFixture(name);
    assert.ok(validate(fixture), `${name}: ${ajv.errorsText(validate.errors)}`);
    for (const [i, request] of fixture.requests.entries())
      assert.equal(
        request.expected_results.length,
        request.operations.length,
        `${name} request ${i}: one result per operation`,
      );
  }
});

// Fixture requests accept any operation envelope, so that invalid operations can be tested.
// Every other operation must match the typed Operation schema.
test('fixture operations match Operation unless rejected as invalid', () => {
  const { ajv } = fixtureValidator();
  const validate = ajv.getSchema('https://comelo-shared.invalid/api/openapi.yaml#/components/schemas/Operation');
  const invalid = new Set(['invalid_data', 'unsupported_operation']);
  for (const name of FIXTURES)
    for (const [i, request] of loadFixture(name).requests.entries())
      for (const [j, operation] of request.operations.entries()) {
        const expected = request.expected_results[j];
        const rejectedAsInvalid = expected.status === 'rejected' && invalid.has(expected.reason);
        assert.equal(
          validate(operation),
          !rejectedAsInvalid,
          `${name} request ${i} operation ${j}: ${ajv.errorsText(validate.errors)}`,
        );
      }
});

for (const name of FIXTURES) {
  test(`sync fixture ${name}`, () => {
    const fixture = loadFixture(name);
    let state = structuredClone(fixture.initial);
    for (const [i, request] of fixture.requests.entries()) {
      const out = applyBatch(state, structuredClone(request.operations), { now: request.received_at });
      assert.deepEqual(out.results, request.expected_results, `${name} request ${i} (${request.device}) results`);
      state = out.state;
    }
    assert.deepEqual(canonical(state), canonical(fixture.expected), `${name} final state`);
  });
}

// Rules that no fixture exercises, checked on the reference implementation directly.
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = '2026-12-06T09:00:00Z';
const place = (id, name, type, position) => ({ id, name, type, position });
const item = (fields) => ({
  expiry_date: null,
  expiry_month_only: false,
  opened_on: null,
  opened_shelf_life_days: null,
  closed: false,
  created_at: '2026-12-01T10:00:00Z',
  ...fields,
});
function baseState() {
  return {
    places: [place(ID(1), 'Fridge', 'fridge', 0)],
    deleted_places: [place(ID(2), 'Cellar', 'other', 3)],
    products: [
      {
        id: ID(10),
        barcode: null,
        name: 'Leftovers',
        brand: null,
        package_description: null,
        shape: null,
        resolved_shape: 'generic',
        typical_shelf_life_days: 3,
        opened_shelf_life_days: null,
      },
    ],
    items: [item({ id: ID(20), product_id: ID(10), place_id: ID(1), count: 2 })],
    product_aliases: [],
    applied_operation_ids: [],
    other_household_ids: [ID(90), ID(91)],
  };
}
const op = (n, type, data) => ({ id: ID(n), type, occurred_at: NOW, data });

test('reference: item.add into a deleted place restores it', () => {
  const { state, results } = applyBatch(
    baseState(),
    [op(100, 'item.add', { item_id: ID(21), product_id: ID(10), place_id: ID(2), count: 1 })],
    { now: NOW },
  );
  assert.deepEqual(results, [{ operation_id: ID(100), status: 'applied', reason: 'place_restored' }]);
  assert.deepEqual(state.deleted_places, []);
  assert.ok(state.places.some((p) => p.id === ID(2)));
  assert.equal(state.items.find((i) => i.id === ID(21)).count, 1);
});

test('reference: item.move into a deleted place is rejected', () => {
  const { state, results } = applyBatch(
    baseState(),
    [op(100, 'item.move', { item_id: ID(20), count: 1, place_id: ID(2), target_item_id: ID(21) })],
    { now: NOW },
  );
  assert.deepEqual(results, [{ operation_id: ID(100), status: 'rejected', reason: 'place_deleted' }]);
  assert.equal(state.items.find((i) => i.id === ID(20)).count, 2);
  assert.deepEqual(state.applied_operation_ids, [ID(100)]);
});

test('reference: ids used by another household', () => {
  const { state, results } = applyBatch(
    baseState(),
    [
      op(90, 'item.consume', { item_id: ID(20), count: 1 }),
      op(101, 'place.create', { place_id: ID(91), name: 'Shelf', type: 'pantry', position: 4 }),
      op(102, 'item.consume', { item_id: ID(99), count: 1 }),
    ],
    { now: NOW },
  );
  assert.deepEqual(results, [
    { operation_id: ID(90), status: 'rejected', reason: 'id_conflict' },
    { operation_id: ID(101), status: 'rejected', reason: 'id_conflict' },
    { operation_id: ID(102), status: 'rejected', reason: 'unknown_item' },
  ]);
  assert.equal(state.items.find((i) => i.id === ID(20)).count, 2);
  // The operation id owned by another household is not recorded.
  assert.deepEqual(state.applied_operation_ids, [ID(101), ID(102)]);
});

test('reference: unknown operation types are rejected and recorded', () => {
  const { state, results } = applyBatch(
    baseState(),
    [
      { id: ID(100), type: 'item.freeze', occurred_at: NOW, data: { item_id: ID(20) } },
      op(101, 'item.consume', { item_id: ID(20), count: 1 }),
    ],
    { now: NOW },
  );
  assert.deepEqual(results, [
    { operation_id: ID(100), status: 'rejected', reason: 'unsupported_operation' },
    { operation_id: ID(101), status: 'applied' },
  ]);
  assert.equal(state.items.find((i) => i.id === ID(20)).count, 1);
  assert.deepEqual(state.applied_operation_ids, [ID(100), ID(101)]);
});

test('reference: data that does not match the type is invalid_data', () => {
  const { state, results } = applyBatch(
    baseState(),
    [
      op(100, 'item.consume', { item_id: ID(20) }),
      { id: ID(101), type: 'item.consume', occurred_at: NOW },
      op(102, 'place.create', { place_id: ID(3), name: 'Shelf', type: 'garage', position: 1 }),
      op(103, 'item.consume', { item_id: ID(20), count: 1, extra: true }),
    ],
    { now: NOW },
  );
  assert.deepEqual(
    results.map((r) => r.reason),
    ['invalid_data', 'invalid_data', 'invalid_data', 'invalid_data'],
  );
  assert.equal(state.items.find((i) => i.id === ID(20)).count, 2);
  assert.equal(state.places.length, 1);
});

test('reference: restricted barcodes are rejected, never cleared', () => {
  const { state, results } = applyBatch(
    baseState(),
    [
      op(100, 'product.create', { product_id: ID(11), barcode: '2012345678906', name: 'Ham' }),
      op(101, 'product.update', { product_id: ID(10), barcode: '2912345678908' }),
    ],
    { now: NOW },
  );
  assert.deepEqual(results, [
    { operation_id: ID(100), status: 'rejected', reason: 'invalid_barcode' },
    { operation_id: ID(101), status: 'rejected', reason: 'invalid_barcode' },
  ]);
  assert.equal(state.products.length, 1);
  assert.equal(state.products[0].barcode, null);
});

// Spill-over: identical items of a row shown as one.
function rowState() {
  const s = baseState();
  s.places.push(place(ID(3), 'Pantry', 'pantry', 1));
  s.items = [
    item({ id: ID(20), product_id: ID(10), place_id: ID(1), count: 1, expiry_date: '2026-12-20' }),
    // Identical, created later.
    item({ id: ID(21), product_id: ID(10), place_id: ID(1), count: 2, expiry_date: '2026-12-20', created_at: '2026-12-03T10:00:00Z' }),
    // Identical, same created_at as 21: the lower id comes first, so 21 before 22.
    item({ id: ID(22), product_id: ID(10), place_id: ID(1), count: 1, expiry_date: '2026-12-20', created_at: '2026-12-03T10:00:00Z' }),
    // Not identical: opened, other expiry, other place.
    item({ id: ID(23), product_id: ID(10), place_id: ID(1), count: 1, expiry_date: '2026-12-20', opened_on: '2026-12-05' }),
    item({ id: ID(24), product_id: ID(10), place_id: ID(1), count: 5, expiry_date: '2026-12-21' }),
    item({ id: ID(25), product_id: ID(10), place_id: ID(3), count: 5, expiry_date: '2026-12-20' }),
  ];
  return s;
}
const counts = (state) => Object.fromEntries(state.items.map((i) => [i.id.slice(-2), [i.count, i.closed]]));

test('reference: discard and remove spill over to identical items in order', () => {
  const { state, results } = applyBatch(
    rowState(),
    [
      op(100, 'item.discard', { item_id: ID(20), count: 2 }),
      op(101, 'item.remove', { item_id: ID(20), count: 3 }),
    ],
    { now: NOW },
  );
  assert.deepEqual(results, [
    { operation_id: ID(100), status: 'applied' },
    { operation_id: ID(101), status: 'reduced', reason: 'insufficient_count' },
  ]);
  assert.deepEqual(counts(state), {
    20: [0, true], 21: [0, true], 22: [0, true], 23: [1, false], 24: [5, false], 25: [5, false],
  });
});

test('reference: a closed item with no identical items left is still item_closed', () => {
  const s = rowState();
  s.items = s.items.filter((i) => i.id !== ID(21) && i.id !== ID(22));
  const { results } = applyBatch(
    s,
    [
      op(100, 'item.consume', { item_id: ID(20), count: 1 }),
      op(101, 'item.consume', { item_id: ID(20), count: 1 }),
      op(102, 'item.open', { item_id: ID(20), new_item_id: ID(30), opened_on: '2026-12-06' }),
      op(103, 'item.move', { item_id: ID(20), count: 1, place_id: ID(3), target_item_id: ID(25) }),
    ],
    { now: NOW },
  );
  assert.deepEqual(results.map((r) => [r.status, r.reason]), [
    ['applied', undefined],
    ['rejected', 'item_closed'],
    ['rejected', 'item_closed'],
    ['rejected', 'item_closed'],
  ]);
});

test('reference: an opened item never spills over', () => {
  const { state, results } = applyBatch(rowState(), [op(100, 'item.consume', { item_id: ID(23), count: 2 })], {
    now: NOW,
  });
  assert.deepEqual(results, [{ operation_id: ID(100), status: 'reduced', reason: 'insufficient_count' }]);
  assert.deepEqual(counts(state)[21], [2, false]);
});

test('reference: item.move spills over to identical items', () => {
  const { state, results } = applyBatch(
    rowState(),
    [
      op(100, 'item.move', { item_id: ID(20), count: 3, place_id: ID(3), target_item_id: ID(25) }),
      op(101, 'item.consume', { item_id: ID(20), count: 1 }),
      op(102, 'item.move', { item_id: ID(20), count: 1, place_id: ID(3), target_item_id: ID(26) }),
    ],
    { now: NOW },
  );
  assert.deepEqual(results.map((r) => [r.status, r.reason]), [
    ['applied', undefined],
    ['applied', undefined],
    ['rejected', 'item_closed'],
  ]);
  assert.deepEqual(counts(state), {
    20: [0, true], 21: [0, true], 22: [0, true], 23: [1, false], 24: [5, false], 25: [8, false],
  });
});

test('applyBatch requires now', () => {
  assert.throws(() => applyBatch(baseState(), []), /now/);
});

test('reference: off_shape in the state decides the resolved shape and is kept', () => {
  const state = baseState();
  state.products[0].off_shape = 'jar';
  state.products[0].resolved_shape = 'jar';
  const { state: out } = applyBatch(
    state,
    [op(100, 'product.update', { product_id: ID(10), shape: 'bag' }), op(101, 'product.update', { product_id: ID(10), shape: null })],
    { now: NOW },
  );
  assert.equal(out.products[0].resolved_shape, 'jar');
  assert.equal(out.products[0].off_shape, 'jar');
});

test('fixture schema accepts the fixture-only off_shape on products', () => {
  const { validate } = fixtureValidator();
  const fixture = loadFixture('09-move-part');
  for (const st of [fixture.initial, fixture.expected]) st.products[0].off_shape = 'jar';
  assert.ok(validate(fixture));
  fixture.initial.products[0].off_shape = 'nope';
  assert.ok(!validate(fixture));
});

test('reference: item.split data outside the contract is invalid_data', () => {
  const { state, results } = applyBatch(
    baseState(),
    [
      op(100, 'item.split', { item_id: ID(20), units_per_package: 1, new_item_id: ID(21) }),
      op(101, 'item.split', { item_id: ID(20), units_per_package: 100, new_item_id: ID(21) }),
      op(102, 'item.split', { item_id: ID(20), units_per_package: 4 }),
    ],
    { now: NOW },
  );
  assert.deepEqual(
    results.map((r) => r.reason),
    ['invalid_data', 'invalid_data', 'invalid_data'],
  );
  assert.equal(state.items.length, 1);
});
