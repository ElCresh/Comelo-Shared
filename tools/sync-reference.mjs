// Reference implementation of how the server applies sync operations, used only by the tests
// in tools/sync-fixtures.test.mjs to check the fixtures in api/fixtures/sync/. It is not a
// library: Comelo-Web implements the same rules in PHP and Comelo-App replays the fixtures in Dart.
//
// State (see api/fixtures/sync/fixture.schema.json):
//   { places, deleted_places, products, items, product_aliases,
//     applied_operation_ids, other_household_ids }
// Cursors and sequence numbers are left out.

import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const shapeMap = JSON.parse(readFileSync(new URL('../data/packaging-shapes.json', import.meta.url), 'utf8'));

// One validator per operation type, from the typed Operation schemas of the contract. The
// request schema only checks the envelope of each operation; type and data are checked here.
const contract = parse(readFileSync(new URL('../api/openapi.yaml', import.meta.url), 'utf8'));
const operationValidators = (() => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema({ $id: 'contract', components: contract.components });
  const mapping = contract.components.schemas.Operation.discriminator.mapping;
  return new Map(
    Object.entries(mapping).map(([type, ref]) => [type, ajv.compile({ $ref: `contract${ref}` })]),
  );
})();

// Barcode rule (cases in api/fixtures/barcodes.json): digits only, 8, 12 or 13 characters,
// padded to 13. Restricted 12 and 13 digit codes (in-store or restricted circulation) do not
// identify a product: operations reject them like invalid codes. 8 digit codes (EAN-8,
// including store brands) are never restricted.
export function normalizeBarcode(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length)) return { valid: false, barcode: null };
  const normalized = code.padStart(13, '0');
  let restricted = false;
  if (code.length !== 8) {
    const prefix = Number(normalized.slice(0, 2));
    restricted = prefix === 2 || prefix === 4 || (prefix >= 20 && prefix <= 29);
  }
  return restricted ? { valid: false, barcode: null } : { valid: true, barcode: normalized };
}

// Shape derived from Open Food Facts data: first mapped packaging shape, then categories
// from the most to the least specific; null when nothing maps.
export function offShape({ packagingShapes = [], categoriesTags = [] } = {}) {
  for (const s of packagingShapes) if (shapeMap.packaging_shapes[s]) return shapeMap.packaging_shapes[s];
  for (const c of [...categoriesTags].reverse()) if (shapeMap.categories[c]) return shapeMap.categories[c];
  return null;
}

export function resolvedShape(shape, off) {
  return shape ?? off ?? 'generic';
}

const PRODUCT_FIELDS = [
  'barcode',
  'name',
  'brand',
  'package_description',
  'shape',
  'typical_shelf_life_days',
  'opened_shelf_life_days',
  'units_per_package',
];

const byOrder = (a, b) =>
  a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

const firstOfMonth = (date) => `${date.slice(0, 8)}01`;

function normalizeExpiry(expiry_date, expiry_month_only) {
  if (expiry_date == null) return { expiry_date: null, expiry_month_only: false };
  if (expiry_month_only) return { expiry_date: firstOfMonth(expiry_date), expiry_month_only: true };
  return { expiry_date, expiry_month_only: false };
}

const ok = (reason) => ({ status: 'applied', reason });
const reduced = (reason) => ({ status: 'reduced', reason });
const rejected = (reason) => ({ status: 'rejected', reason });

/**
 * Applies operations in order, as one sync request does.
 * @param {object} state household state; not modified
 * @param {object[]} operations operations as sent by the device
 * @param {{ now: string }} options server time of the request (created_at of new items)
 * @returns {{ state: object, results: object[] }}
 */
export function applyBatch(state, operations, { now } = {}) {
  if (!now) throw new Error('applyBatch requires now');
  const s = structuredClone(state);
  // The off shape is not part of Product. A fixture product can state it with the fixture-only
  // field off_shape (kept in the state); without it, a product without a user shape whose
  // resolved shape is not generic is read as having that off shape.
  const offShapes = new Map(
    s.products.map((p) => [
      p.id,
      'off_shape' in p ? p.off_shape : p.shape == null && p.resolved_shape !== 'generic' ? p.resolved_shape : null,
    ]),
  );
  const other = new Set(s.other_household_ids);
  const recorded = new Set(s.applied_operation_ids);

  const findPlace = (id) => s.places.find((p) => p.id === id);
  const findDeletedPlace = (id) => s.deleted_places.find((p) => p.id === id);
  const findProduct = (id) => s.products.find((p) => p.id === id);
  const findItem = (id) => s.items.find((i) => i.id === id);
  const findAlias = (id) => s.product_aliases.find((a) => a.old_product_id === id);
  const refreshShape = (p) => {
    p.resolved_shape = resolvedShape(p.shape, offShapes.get(p.id) ?? null);
    if ('off_shape' in p) p.off_shape = offShapes.get(p.id) ?? null;
  };
  const restorePlace = (id) => {
    const place = findDeletedPlace(id);
    s.deleted_places = s.deleted_places.filter((p) => p.id !== id);
    s.places.push(place);
  };
  const close = (item) => {
    if (item.count === 0) item.closed = true;
  };
  // Items identical to `item` (same product, place, expiry and counts_pieces, not opened, not
  // closed), oldest first: created_at, then id. An opened item has no identical items.
  const identicalTo = (item) =>
    item.opened_on != null
      ? []
      : s.items
          .filter(
            (i) =>
              i.id !== item.id &&
              i.product_id === item.product_id &&
              i.place_id === item.place_id &&
              i.expiry_date === item.expiry_date &&
              i.expiry_month_only === item.expiry_month_only &&
              i.counts_pieces === item.counts_pieces &&
              i.opened_on == null &&
              !i.closed,
          )
          .sort((a, b) => byOrder(a, b));
  // The item itself, then its identical items: a row shown as one on the devices.
  const group = (item) => [item, ...identicalTo(item)];
  const available = (item) => group(item).reduce((n, i) => n + (i.closed ? 0 : i.count), 0);
  // Takes up to `count` packages from the group of `item`; returns the number taken.
  const takeFromGroup = (item, count) => {
    let taken = 0;
    for (const i of group(item)) {
      if (taken === count) break;
      if (i.closed) continue;
      const k = Math.min(count - taken, i.count);
      i.count -= k;
      close(i);
      taken += k;
    }
    return taken;
  };

  const rules = {
    'place.create'(d) {
      if (findPlace(d.place_id) || findDeletedPlace(d.place_id) || other.has(d.place_id)) return rejected('id_conflict');
      s.places.push({ id: d.place_id, name: d.name, type: d.type, position: d.position });
      return ok();
    },
    'place.update'(d) {
      if (findDeletedPlace(d.place_id)) return rejected('place_deleted');
      const place = findPlace(d.place_id);
      if (!place) return rejected('unknown_place');
      for (const f of ['name', 'type', 'position']) if (f in d) place[f] = d[f];
      return ok();
    },
    'place.delete'(d) {
      if (findDeletedPlace(d.place_id)) return ok();
      const place = findPlace(d.place_id);
      if (!place) return rejected('unknown_place');
      if (s.items.some((i) => i.place_id === d.place_id && !i.closed)) return rejected('place_not_empty');
      s.places = s.places.filter((p) => p.id !== d.place_id);
      s.deleted_places.push(place);
      return ok();
    },
    'product.create'(d) {
      if (findProduct(d.product_id) || findAlias(d.product_id) || other.has(d.product_id)) return rejected('id_conflict');
      const fields = Object.fromEntries(PRODUCT_FIELDS.map((f) => [f, d[f] ?? null]));
      if (fields.barcode != null) {
        const { valid, barcode } = normalizeBarcode(fields.barcode);
        if (!valid) return rejected('invalid_barcode');
        fields.barcode = barcode;
      }
      if (fields.barcode == null && fields.name == null) return rejected('invalid_data');
      const existing = fields.barcode != null && s.products.find((p) => p.barcode === fields.barcode);
      if (existing) {
        s.product_aliases.push({ old_product_id: d.product_id, product_id: existing.id });
        for (const f of PRODUCT_FIELDS) if (existing[f] == null) existing[f] = fields[f];
        refreshShape(existing);
        return ok('merged');
      }
      const product = { id: d.product_id, ...fields, resolved_shape: 'generic' };
      offShapes.set(product.id, null);
      refreshShape(product);
      s.products.push(product);
      return ok();
    },
    'product.update'(d) {
      const product = findProduct(d.product_id);
      if (!product) return rejected('unknown_product');
      const changes = Object.fromEntries(PRODUCT_FIELDS.filter((f) => f in d).map((f) => [f, d[f]]));
      if (changes.barcode != null) {
        const { valid, barcode } = normalizeBarcode(changes.barcode);
        if (!valid) return rejected('invalid_barcode');
        changes.barcode = barcode;
        if (barcode != null && s.products.some((p) => p.id !== product.id && p.barcode === barcode))
          return rejected('barcode_in_use');
      }
      const after = { ...product, ...changes };
      if (after.barcode == null && after.name == null) return rejected('invalid_data');
      Object.assign(product, changes);
      refreshShape(product);
      return ok();
    },
    'item.add'(d) {
      const existing = findItem(d.item_id);
      if (existing) {
        if (existing.opened_on != null) return rejected('item_opened');
        existing.count += d.count;
        existing.closed = false;
        if (findDeletedPlace(existing.place_id)) {
          restorePlace(existing.place_id);
          return ok('place_restored');
        }
        return ok();
      }
      if (other.has(d.item_id)) return rejected('id_conflict');
      if (!findProduct(d.product_id)) return rejected('unknown_product');
      const deleted = findDeletedPlace(d.place_id);
      if (!deleted && !findPlace(d.place_id)) return rejected('unknown_place');
      if (deleted) restorePlace(d.place_id);
      s.items.push({
        id: d.item_id,
        product_id: d.product_id,
        place_id: d.place_id,
        count: d.count,
        ...normalizeExpiry(d.expiry_date ?? null, d.expiry_month_only ?? false),
        opened_on: null,
        opened_shelf_life_days: null,
        closed: false,
        counts_pieces: d.counts_pieces ?? false,
        created_at: now,
      });
      return deleted ? ok('place_restored') : ok();
    },
    'item.consume': take,
    'item.discard': take,
    'item.remove': take,
    'item.open'(d) {
      const target = findItem(d.item_id);
      if (!target) return rejected('unknown_item');
      // A closed item opens a package of its oldest identical item instead.
      const source = target.closed ? identicalTo(target)[0] : target;
      if (!source) return rejected('item_closed');
      if (source.opened_on != null) return rejected('already_opened');
      if (findItem(d.new_item_id) || other.has(d.new_item_id)) return rejected('id_conflict');
      const product = findProduct(source.product_id);
      source.count -= 1;
      close(source);
      s.items.push({
        id: d.new_item_id,
        product_id: source.product_id,
        place_id: source.place_id,
        count: 1,
        expiry_date: source.expiry_date,
        expiry_month_only: source.expiry_month_only,
        opened_on: d.opened_on,
        opened_shelf_life_days: d.opened_shelf_life_days ?? product?.opened_shelf_life_days ?? null,
        closed: false,
        counts_pieces: source.counts_pieces,
        created_at: now,
      });
      if (d.opened_shelf_life_days != null && product) {
        product.opened_shelf_life_days = d.opened_shelf_life_days;
        refreshShape(product);
      }
      return ok();
    },
    'item.move'(d) {
      const source = findItem(d.item_id);
      if (!source) return rejected('unknown_item');
      if (available(source) === 0) return rejected('item_closed');
      if (findDeletedPlace(d.place_id)) return rejected('place_deleted');
      if (!findPlace(d.place_id)) return rejected('unknown_place');
      if (d.place_id === source.place_id) return rejected('same_place');
      const target = findItem(d.target_item_id);
      if (target) {
        const identical =
          target.product_id === source.product_id &&
          target.expiry_date === source.expiry_date &&
          target.expiry_month_only === source.expiry_month_only &&
          target.counts_pieces === source.counts_pieces &&
          target.place_id === d.place_id &&
          target.opened_on == null &&
          source.opened_on == null;
        if (!identical) return rejected('target_mismatch');
      } else if (other.has(d.target_item_id)) return rejected('id_conflict');
      const k = takeFromGroup(source, d.count);
      if (target) {
        target.count += k;
        target.closed = false;
      } else {
        s.items.push({ ...source, id: d.target_item_id, place_id: d.place_id, count: k, closed: false, created_at: now });
      }
      return k < d.count ? reduced('insufficient_count') : ok();
    },
    'item.split'(d) {
      const item = findItem(d.item_id);
      if (!item) return rejected('unknown_item');
      if (item.closed) return rejected('item_closed');
      if (item.counts_pieces) return rejected('already_split');
      if (item.opened_on != null) {
        if (findItem(d.new_item_id) || other.has(d.new_item_id)) return rejected('id_conflict');
        // The opened package stays one opened piece; the others are new unopened pieces.
        s.items.push({
          ...item,
          id: d.new_item_id,
          count: d.units_per_package - 1,
          opened_on: null,
          opened_shelf_life_days: null,
          counts_pieces: true,
          created_at: now,
        });
      } else {
        item.count *= d.units_per_package;
      }
      item.counts_pieces = true;
      return ok();
    },
    'item.update'(d) {
      const item = findItem(d.item_id);
      if (!item) return rejected('unknown_item');
      if (item.closed) return rejected('item_closed');
      if (('opened_on' in d || 'opened_shelf_life_days' in d) && item.opened_on == null) return rejected('not_opened');
      if ('opened_on' in d && d.opened_on === null) return rejected('opened_on_required');
      if ('expiry_date' in d) Object.assign(item, normalizeExpiry(d.expiry_date, d.expiry_month_only));
      if ('opened_on' in d) item.opened_on = d.opened_on;
      if ('opened_shelf_life_days' in d) item.opened_shelf_life_days = d.opened_shelf_life_days;
      return ok();
    },
  };

  function take(d) {
    const item = findItem(d.item_id);
    if (!item) return rejected('unknown_item');
    if (available(item) === 0) return rejected('item_closed');
    const k = takeFromGroup(item, d.count);
    return k < d.count ? reduced('insufficient_count') : ok();
  }

  const results = [];
  for (const op of operations) {
    if (recorded.has(op.id)) {
      results.push({ operation_id: op.id, status: 'duplicate' });
      continue;
    }
    if (other.has(op.id)) {
      results.push({ operation_id: op.id, status: 'rejected', reason: 'id_conflict' });
      continue;
    }
    const validate = operationValidators.get(op.type);
    const invalid = !validate ? 'unsupported_operation' : !validate(op) ? 'invalid_data' : null;
    if (invalid) {
      recorded.add(op.id);
      s.applied_operation_ids.push(op.id);
      results.push({ operation_id: op.id, status: 'rejected', reason: invalid });
      continue;
    }
    const data = { ...op.data };
    if (typeof data.product_id === 'string') {
      const alias = findAlias(data.product_id);
      // product.create keeps its own id: an alias id there is an id_conflict.
      if (alias && op.type !== 'product.create') data.product_id = alias.product_id;
    }
    const { status, reason } = rules[op.type](data);
    recorded.add(op.id);
    s.applied_operation_ids.push(op.id);
    results.push(reason ? { operation_id: op.id, status, reason } : { operation_id: op.id, status });
  }
  return { state: s, results };
}
