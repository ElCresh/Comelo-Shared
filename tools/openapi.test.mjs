import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lint, createConfig } from '@redocly/openapi-core';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const file = fileURLToPath(new URL('../api/openapi.yaml', import.meta.url));
const doc = parse(readFileSync(file, 'utf8'));
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace'];

function operations() {
  const out = [];
  for (const [path, item] of Object.entries(doc.paths ?? {}))
    for (const method of METHODS)
      if (item[method]) out.push({ path, method, op: item[method] });
  return out;
}

// Resolve a local $ref ("#/components/...") against the document.
function deref(node) {
  while (node && typeof node === 'object' && typeof node.$ref === 'string') {
    assert.ok(node.$ref.startsWith('#/'), `unsupported ref ${node.$ref}`);
    node = node.$ref
      .slice(2)
      .split('/')
      .reduce((acc, key) => acc[key.replace(/~1/g, '/').replace(/~0/g, '~')], doc);
  }
  return node;
}

function jsonContent(container) {
  return deref(container)?.content?.['application/json'];
}

// Collect every { where, schema, value } example in the document: schema, parameter and
// media examples, including the ones that point to components.examples.
function examples() {
  const found = [];
  const usedNamed = new Set();
  const named = (ex) => {
    if (typeof ex?.$ref === 'string') usedNamed.add(ex.$ref);
    return deref(ex).value;
  };
  const addMedia = (where, media) => {
    if (!media?.schema) return;
    if ('example' in media) found.push({ where, schema: media.schema, value: media.example });
    for (const [name, ex] of Object.entries(media.examples ?? {}))
      found.push({ where: `${where}#${name}`, schema: media.schema, value: named(ex) });
  };
  const addParameters = (where, parameters) => {
    for (const p of (parameters ?? []).map(deref)) {
      if (!p?.schema) continue;
      const label = `${where} parameter ${p.name}`;
      if ('example' in p) found.push({ where: label, schema: p.schema, value: p.example });
      for (const [name, ex] of Object.entries(p.examples ?? {}))
        found.push({ where: `${label}#${name}`, schema: p.schema, value: named(ex) });
    }
  };
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {})) {
    const ref = { $ref: `#/components/schemas/${name}` };
    if ('example' in schema) found.push({ where: `schema ${name}`, schema: ref, value: schema.example });
    for (const [i, value] of (schema.examples ?? []).entries())
      found.push({ where: `schema ${name}[${i}]`, schema: ref, value });
  }
  for (const [name, res] of Object.entries(doc.components?.responses ?? {}))
    addMedia(`response ${name}`, res.content?.['application/json']);
  addParameters('components', Object.values(doc.components?.parameters ?? {}));
  for (const [path, item] of Object.entries(doc.paths ?? {})) addParameters(path, item.parameters);
  for (const { path, method, op } of operations()) {
    addParameters(`${method} ${path}`, op.parameters);
    addMedia(`${method} ${path} request`, jsonContent(op.requestBody));
    for (const [code, res] of Object.entries(op.responses ?? {}))
      addMedia(`${method} ${path} ${code}`, jsonContent(res));
  }
  // A named example that nothing references would never be validated.
  for (const name of Object.keys(doc.components?.examples ?? {}))
    assert.ok(usedNamed.has(`#/components/examples/${name}`), `components.examples.${name} is unused`);
  return found;
}

test('openapi lints without errors', async () => {
  const config = await createConfig({ extends: ['recommended'] });
  const problems = await lint({ ref: file, config });
  const errors = problems.filter((p) => p.severity === 'error');
  assert.deepEqual(
    errors.map((p) => `${p.location?.[0]?.pointer ?? ''} ${p.ruleId}: ${p.message}`),
    [],
  );
});

test('every example validates against its schema', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema({ $id: 'doc', components: doc.components });
  const all = examples();
  assert.ok(all.length > 0, 'no examples found');
  const refToDoc = (n) =>
    JSON.parse(JSON.stringify(n).replaceAll('"#/components/', '"doc#/components/'));
  for (const { where, schema, value } of all) {
    const validate = ajv.compile(refToDoc(schema));
    assert.ok(validate(value), `${where}: ${ajv.errorsText(validate.errors)}`);
  }
});

test('every operation has an operationId and a 4xx response', () => {
  const ids = new Set();
  for (const { path, method, op } of operations()) {
    const label = `${method.toUpperCase()} ${path}`;
    assert.match(op.operationId ?? '', /^[a-z][A-Za-z0-9]*$/, `${label} operationId`);
    assert.ok(!ids.has(op.operationId), `${label} duplicate operationId`);
    ids.add(op.operationId);
    assert.ok(
      Object.keys(op.responses ?? {}).some((c) => /^4\d\d$/.test(c)),
      `${label} has no 4xx response`,
    );
  }
});

test('household paths require membership', () => {
  const household = operations().filter(({ path }) => path.startsWith('/households/{householdId}'));
  assert.ok(household.length > 0, 'no household paths');
  for (const { path, method, op } of household)
    assert.ok('404' in op.responses, `${method.toUpperCase()} ${path} lacks a 404 response`);
});

test('security: bearerAuth everywhere except the public operations', () => {
  const open = new Set([
    'GET /instance',
    'POST /auth/register',
    'POST /auth/token',
    'GET /invitations/{token}',
  ]);
  for (const { path, method, op } of operations()) {
    const label = `${method.toUpperCase()} ${path}`;
    const security = op.security ?? doc.security ?? [];
    if (open.has(label)) assert.equal(security.length, 0, `${label} must be public`);
    else assert.ok(security.some((s) => 'bearerAuth' in s), `${label} needs bearerAuth`);
  }
});

test('every component schema and every 2xx response has an example', () => {
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {}))
    assert.ok(
      'example' in schema || (schema.examples ?? []).length > 0,
      `schema ${name} has no example`,
    );
  for (const { path, method, op } of operations())
    for (const [code, res] of Object.entries(op.responses ?? {})) {
      if (!/^2\d\d$/.test(code)) continue;
      const media = jsonContent(res);
      if (!media) continue;
      assert.ok(
        'example' in media || Object.keys(media.examples ?? {}).length > 0,
        `${method.toUpperCase()} ${path} ${code} has no example`,
      );
    }
});

// The 13 operation types and the required and optional fields of their `data`, as described
// by the `*Data` schemas and exercised by api/fixtures/sync/.
const OPERATION_DATA = {
  'place.create': { required: ['place_id', 'name', 'type', 'position'], optional: [] },
  'place.update': { required: ['place_id'], optional: ['name', 'type', 'position'] },
  'place.delete': { required: ['place_id'], optional: [] },
  'product.create': {
    required: ['product_id'],
    optional: ['barcode', 'name', 'brand', 'package_description', 'shape', 'typical_shelf_life_days', 'opened_shelf_life_days', 'units_per_package'],
  },
  'product.update': {
    required: ['product_id'],
    optional: ['barcode', 'name', 'brand', 'package_description', 'shape', 'typical_shelf_life_days', 'opened_shelf_life_days', 'units_per_package'],
  },
  'item.add': {
    required: ['item_id', 'product_id', 'place_id', 'count'],
    optional: ['expiry_date', 'expiry_month_only', 'counts_pieces'],
  },
  'item.consume': { required: ['item_id', 'count'], optional: [] },
  'item.discard': { required: ['item_id', 'count'], optional: [] },
  'item.remove': { required: ['item_id', 'count'], optional: [] },
  'item.open': { required: ['item_id', 'new_item_id', 'opened_on'], optional: ['opened_shelf_life_days'] },
  'item.move': { required: ['item_id', 'count', 'place_id', 'target_item_id'], optional: [] },
  'item.split': { required: ['item_id', 'units_per_package', 'new_item_id'], optional: [] },
  'item.update': {
    required: ['item_id'],
    optional: ['expiry_date', 'expiry_month_only', 'opened_on', 'opened_shelf_life_days'],
  },
};

const REASONS = [
  'insufficient_count', 'merged', 'place_restored', 'unknown_item', 'unknown_product',
  'unknown_place', 'item_closed', 'item_opened', 'already_opened', 'already_split', 'not_opened',
  'opened_on_required', 'same_place', 'target_mismatch', 'place_deleted', 'place_not_empty',
  'id_conflict', 'invalid_barcode', 'barcode_in_use', 'invalid_data', 'unsupported_operation',
];

function operationVariants() {
  const operation = doc.components?.schemas?.Operation;
  assert.ok(operation?.oneOf, 'Operation must be a oneOf');
  assert.equal(operation.discriminator?.propertyName, 'type');
  const variants = {};
  for (const ref of operation.oneOf) {
    const variant = deref(ref);
    const type = variant.properties?.type?.const;
    assert.ok(type, `${ref.$ref} lacks a const type`);
    assert.equal(operation.discriminator.mapping?.[type], ref.$ref, `mapping for ${type}`);
    variants[type] = variant;
  }
  return variants;
}

test('operation data schemas have the expected fields', () => {
  const variants = operationVariants();
  assert.deepEqual(Object.keys(variants).sort(), Object.keys(OPERATION_DATA).sort());
  for (const [type, { required, optional }] of Object.entries(OPERATION_DATA)) {
    const variant = variants[type];
    assert.deepEqual([...variant.required].sort(), ['data', 'id', 'occurred_at', 'type'], type);
    const data = deref(variant.properties.data);
    assert.deepEqual([...(data.required ?? [])].sort(), [...required].sort(), `${type} required`);
    assert.deepEqual(
      Object.keys(data.properties ?? {}).sort(),
      [...required, ...optional].sort(),
      `${type} properties`,
    );
    assert.equal(data.additionalProperties, false, `${type} additionalProperties`);
  }
});

test('operation result reasons are the documented codes', () => {
  const result = doc.components?.schemas?.OperationResult;
  assert.ok(result, 'OperationResult missing');
  assert.deepEqual([...result.properties.status.enum].sort(), ['applied', 'duplicate', 'reduced', 'rejected']);
  assert.deepEqual([...deref(result.properties.reason).enum].sort(), [...REASONS].sort());
  assert.deepEqual([...result.required].sort(), ['operation_id', 'status']);
});

test('sync request example covers every operation type', () => {
  const op = doc.paths?.['/households/{householdId}/sync']?.post;
  assert.ok(op, 'POST /households/{householdId}/sync missing');
  const media = jsonContent(op.requestBody);
  assert.equal(deref(media.schema), doc.components.schemas.SyncRequest);
  const values = [
    ...('example' in media ? [media.example] : []),
    ...Object.values(media.examples ?? {}).map((e) => deref(e).value),
  ];
  assert.ok(values.length > 0, 'no SyncRequest example');
  const types = new Set(values.flatMap((v) => v.operations.map((o) => o.type)));
  assert.deepEqual([...types].sort(), Object.keys(OPERATION_DATA).sort());
});

function compileSchema(name) {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema({ $id: 'doc', components: doc.components });
  return ajv.compile({ $ref: `doc#/components/schemas/${name}` });
}

test('sync request validates only the envelope of each operation', () => {
  const validate = compileSchema('SyncRequest');
  const envelope = (fields) => ({
    id: '41d2a6f0-1b3c-4e5d-8f7a-9b0c1d2e3f40',
    type: 'item.consume',
    occurred_at: '2026-12-06T08:00:00Z',
    data: { item_id: 'b8d0f2a4-6c8e-4a1b-9d3f-5e7a9c1b3d5f', count: 1 },
    ...fields,
  });
  const request = (...operations) => ({ cursor: 0, operations });
  // Accepted, then rejected per operation by the server.
  assert.ok(validate(request(envelope({ type: 'item.freeze' }))), 'unknown type');
  assert.ok(validate(request(envelope({ data: { item_id: 'x', count: 0 } }))), 'invalid data');
  assert.ok(validate(request(envelope({ data: undefined }))), 'missing data');
  // The envelope itself is strict.
  assert.ok(!validate(request(envelope({ id: 'not-a-uuid' }))), 'id must be a uuid');
  assert.ok(!validate(request(envelope({ type: 3 }))), 'type must be a string');
  assert.ok(!validate(request(envelope({ occurred_at: 'yesterday' }))), 'occurred_at must be a date-time');
  const { occurred_at, ...noTime } = envelope({});
  assert.ok(!validate(request(noTime)), 'occurred_at is required');
  assert.ok(!validate(request(...Array.from({ length: 501 }, () => envelope({})))), 'at most 500');
  assert.ok(!validate({ operations: [] }), 'cursor is required');
});

test('barcode lookup texts fit the product columns', () => {
  const lookup = doc.components.schemas.BarcodeLookup.properties;
  const product = doc.components.schemas.Product.properties;
  assert.equal(lookup.name.maxLength, 150);
  assert.equal(lookup.brand.maxLength, 100);
  assert.equal(lookup.quantity.maxLength, 50);
  assert.equal(lookup.name.maxLength, product.name.maxLength);
  assert.equal(lookup.brand.maxLength, product.brand.maxLength);
  assert.equal(lookup.quantity.maxLength, product.package_description.maxLength);
});

test('rate limits on registration and invitations', () => {
  for (const [path, method] of [
    ['/auth/register', 'post'],
    ['/auth/token', 'post'],
    ['/invitations/{token}', 'get'],
    ['/invitations/{token}/accept', 'post'],
  ])
    assert.equal(
      doc.paths[path][method].responses['429']?.$ref,
      '#/components/responses/TooManyRequests',
      `${method.toUpperCase()} ${path}`,
    );
});

test('the source code example points to Comelo-Web', () => {
  const text = readFileSync(file, 'utf8');
  const urls = [...text.matchAll(/source_url: (\S+)/g)].map((m) => m[1]);
  assert.ok(urls.length > 0);
  for (const url of urls) assert.equal(url, 'https://github.com/ElCresh/Comelo-Web');
});

test('changing the email needs the current password', () => {
  const validate = compileSchema('UserUpdate');
  assert.ok(validate({ name: 'Giulia R.' }));
  assert.ok(validate({ email: 'g@example.com', current_password: 'secret' }));
  assert.ok(!validate({ email: 'g@example.com' }), 'email without current_password');
  assert.ok(!validate({ current_password: 'secret' }), 'nothing to change');
  assert.ok(!validate({}), 'empty');
});

// Reference implementation of the effective expiry (cases in api/fixtures/effective-expiry.json).
// Printed expiry: `expiry_date`, or the last day of its month when `expiry_month_only`.
// Opened expiry: `opened_on + opened_shelf_life_days` days, when both are set.
// Effective expiry: the earlier of the two that exist; null if neither does.
// Dates are calendar dates; arithmetic is done in UTC so no time zone shifts the day.
export function effectiveExpiry({ expiry_date, expiry_month_only, opened_on, opened_shelf_life_days }) {
  const parse = (d) => {
    const [y, m, day] = d.split('-').map(Number);
    return Date.UTC(y, m - 1, day);
  };
  const format = (t) => new Date(t).toISOString().slice(0, 10);
  let printed = null;
  if (expiry_date != null) {
    const t = parse(expiry_date);
    if (expiry_month_only) {
      const d = new Date(t);
      printed = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
    } else printed = t;
  }
  const opened =
    opened_on != null && opened_shelf_life_days != null
      ? parse(opened_on) + opened_shelf_life_days * 86_400_000
      : null;
  const candidates = [printed, opened].filter((t) => t !== null);
  return candidates.length ? format(Math.min(...candidates)) : null;
}

test('effective expiry fixtures', () => {
  const cases = JSON.parse(
    readFileSync(fileURLToPath(new URL('../api/fixtures/effective-expiry.json', import.meta.url)), 'utf8'),
  );
  const required = [
    [{ expiry_date: '2026-12-15', expiry_month_only: false, opened_on: null, opened_shelf_life_days: null }, '2026-12-15'],
    [{ expiry_date: '2027-02-01', expiry_month_only: true, opened_on: null, opened_shelf_life_days: null }, '2027-02-28'],
    [{ expiry_date: '2028-02-01', expiry_month_only: true, opened_on: null, opened_shelf_life_days: null }, '2028-02-29'],
    [{ expiry_date: '2026-12-20', expiry_month_only: false, opened_on: '2026-12-06', opened_shelf_life_days: 3 }, '2026-12-09'],
    [{ expiry_date: '2026-12-07', expiry_month_only: false, opened_on: '2026-12-06', opened_shelf_life_days: 3 }, '2026-12-07'],
    [{ expiry_date: null, expiry_month_only: false, opened_on: '2026-12-06', opened_shelf_life_days: 2 }, '2026-12-08'],
    [{ expiry_date: null, expiry_month_only: false, opened_on: null, opened_shelf_life_days: null }, null],
  ];
  const key = (c) =>
    JSON.stringify([c.expiry_date, c.expiry_month_only, c.opened_on, c.opened_shelf_life_days]);
  for (const [input, expected] of required) {
    const found = cases.find((c) => key(c) === key(input));
    assert.ok(found, `missing case ${key(input)}`);
    assert.equal(found.expected, expected, key(input));
  }
  for (const c of cases) {
    assert.deepEqual(
      Object.keys(c).sort(),
      ['expected', 'expiry_date', 'expiry_month_only', 'opened_on', 'opened_shelf_life_days'],
    );
    assert.equal(effectiveExpiry(c), c.expected, key(c));
  }
});

test('item.split data is validated', () => {
  const validate = compileSchema('ItemSplitData');
  const data = (fields) => ({
    item_id: 'f1a3c5e7-9b0d-4f2a-8c4e-6a8b0c2d4e6f',
    units_per_package: 2,
    new_item_id: 'd3f5a7c9-1b2e-4c4a-9e6f-8a0b2c4d6e8f',
    ...fields,
  });
  assert.ok(validate(data({})), 'two pieces');
  assert.ok(validate(data({ units_per_package: 99 })), 'ninety-nine pieces');
  assert.ok(!validate(data({ units_per_package: 1 })), 'one piece is not a split');
  assert.ok(!validate(data({ units_per_package: 100 })), 'at most 99');
  assert.ok(!validate(data({ units_per_package: 2.5 })), 'integer');
  assert.ok(!validate(data({ extra: true })), 'no extra field');
  const { new_item_id, ...noNew } = data({});
  assert.ok(!validate(noNew), 'new_item_id is required');
  const reason = deref(doc.components.schemas.OperationResult.properties.reason);
  assert.ok(reason.enum.includes('already_split'));
  assert.match(reason.description, /\| `already_split` \| `rejected` \|/);
});

test('Product requires units_per_package and Item requires counts_pieces', () => {
  const { Product, Item } = doc.components.schemas;
  assert.ok(Product.required.includes('units_per_package'));
  assert.deepEqual(Product.properties.units_per_package.type, ['integer', 'null']);
  assert.equal(Product.properties.units_per_package.minimum, 1);
  assert.equal(Product.properties.units_per_package.maximum, 99);
  assert.ok(Item.required.includes('counts_pieces'));
  assert.equal(Item.properties.counts_pieces.type, 'boolean');
});

test('older clients may omit the new fields', () => {
  const add = compileSchema('ItemAddData');
  assert.ok(
    add({
      item_id: 'f1a3c5e7-9b0d-4f2a-8c4e-6a8b0c2d4e6f',
      product_id: '3f9d7b5a-1c3e-4a6f-8d2b-4e6a8c0e2f4a',
      place_id: '9b1f6c2e-4a7d-4e1b-8c3f-1d2e3f4a5b6c',
      count: 1,
    }),
    'item.add without counts_pieces',
  );
  assert.ok(add({
    item_id: 'f1a3c5e7-9b0d-4f2a-8c4e-6a8b0c2d4e6f',
    product_id: '3f9d7b5a-1c3e-4a6f-8d2b-4e6a8c0e2f4a',
    place_id: '9b1f6c2e-4a7d-4e1b-8c3f-1d2e3f4a5b6c',
    count: 4,
    counts_pieces: true,
  }), 'item.add with counts_pieces');
  const update = compileSchema('ProductUpdateData');
  const productId = '3f9d7b5a-1c3e-4a6f-8d2b-4e6a8c0e2f4a';
  assert.ok(update({ product_id: productId, name: 'Yogurt' }), 'product.update without units_per_package');
  assert.ok(update({ product_id: productId, units_per_package: 4 }));
  assert.ok(update({ product_id: productId, units_per_package: null }));
  assert.ok(!update({ product_id: productId, units_per_package: 100 }));
  assert.ok(compileSchema('ProductCreateData')({ product_id: productId, name: 'Yogurt' }), 'product.create');
});
