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

// Collect every { where, schema, value } example in the document.
function examples() {
  const found = [];
  const addMedia = (where, media) => {
    if (!media?.schema) return;
    if ('example' in media) found.push({ where, schema: media.schema, value: media.example });
    for (const [name, ex] of Object.entries(media.examples ?? {}))
      found.push({ where: `${where}#${name}`, schema: media.schema, value: deref(ex).value });
  };
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {})) {
    const ref = { $ref: `#/components/schemas/${name}` };
    if ('example' in schema) found.push({ where: `schema ${name}`, schema: ref, value: schema.example });
    for (const [i, value] of (schema.examples ?? []).entries())
      found.push({ where: `schema ${name}[${i}]`, schema: ref, value });
  }
  for (const [name, res] of Object.entries(doc.components?.responses ?? {}))
    addMedia(`response ${name}`, res.content?.['application/json']);
  for (const { path, method, op } of operations()) {
    addMedia(`${method} ${path} request`, jsonContent(op.requestBody));
    for (const [code, res] of Object.entries(op.responses ?? {}))
      addMedia(`${method} ${path} ${code}`, jsonContent(res));
  }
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
