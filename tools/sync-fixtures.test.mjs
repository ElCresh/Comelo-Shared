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
];

// The fixture schema refers to the contract with relative refs ("../../openapi.yaml#/...").
// Both documents get a base URI so the refs resolve as they do on disk.
function fixtureValidator() {
  const base = 'https://entro-shared.invalid/api/';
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
