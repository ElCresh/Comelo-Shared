import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTokens, hexToDartColor, contrastRatio, toCss, toDart } from './tokens.mjs';

test('hexToDartColor handles rgb and rgba', () => {
  assert.equal(hexToDartColor('#3e2612'), 'Color(0xFF3E2612)');
  assert.equal(hexToDartColor('#00000066'), 'Color(0x66000000)');
  assert.throws(() => hexToDartColor('3e2612'));
});
test('contrastRatio matches WCAG', () => {
  assert.equal(contrastRatio('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(contrastRatio('#777777', '#ffffff').toFixed(2), '4.48');
});
test('contrastRatio rejects alpha colors', () => {
  assert.throws(() => contrastRatio('#00000066', '#ffffff'));
});
test('text pairs meet WCAG AA', () => {
  const c = loadTokens('tokens/tokens.json').color;
  // Every text colour / background pair the apps render (flat or as the tint of a texture).
  for (const [fg, bg] of [['ink','paper'],['ink','label'],['ink','postit'],['ink-muted','paper'],
      ['urgent','label'],['soon','label'],['expired','label'],
      ['cream','wood-dark-top'],['cream','wood-dark-bottom'],
      ['cream','pad-header-top'],['cream','pad-header-bottom'],
      ['ink','wood-light-top'],['frost-ink','frost']])
    assert.ok(contrastRatio(c[fg], c[bg]) >= 4.5, `${fg} on ${bg}`);
});
test('toCss emits prefixed custom properties', () => {
  const css = toCss(loadTokens('tokens/tokens.json'));
  assert.match(css, /--entro-color-wood-dark-top: #5b3a1c;/);
  assert.match(css, /--entro-shadow-field: inset 0px 2px 3px #00000059;/);
});
test('toDart emits lowerCamelCase constants', () => {
  const dart = toDart(loadTokens('tokens/tokens.json'));
  assert.match(dart, /static const woodDarkTop = Color\(0xFF5B3A1C\);/);
  assert.match(dart, /static const field = EntroShadowSpec\(x: 0, y: 2, blur: 3, color: Color\(0x59000000\), inset: true\);/);
  assert.match(dart, /'egg-carton': Rect\.fromLTWH\(/);
});
