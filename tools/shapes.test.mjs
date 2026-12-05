import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { loadTokens } from './tokens.mjs';

const names = Object.keys(loadTokens('tokens/tokens.json').shapes);

test('every token shape has an svg and vice versa', () => {
  const files = readdirSync('assets/shapes').map((f) => f.replace(/\.svg$/, ''));
  assert.deepEqual(files.sort(), [...names].sort());
});

test('shapes are self-contained and tintable', () => {
  for (const n of names) {
    const svg = readFileSync(`assets/shapes/${n}.svg`, 'utf8');
    assert.match(svg, /viewBox="0 0 64 80"/, n);
    assert.match(svg, /currentColor/, n);
    assert.doesNotMatch(svg, /<image|xlink:href="http|href="http|<script|<text/, n);
  }
});
