import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTokens, hexToDartColor, contrastRatio, composite, toCss, toDart } from './tokens.mjs';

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
  assert.match(css, /--comelo-color-wood-dark-top: #5b3a1c;/);
  assert.match(css, /--comelo-shadow-field: inset 0px 2px 3px #00000059;/);
});
test('toDart emits lowerCamelCase constants', () => {
  const dart = toDart(loadTokens('tokens/tokens.json'));
  assert.match(dart, /static const woodDarkTop = Color\(0xFF5B3A1C\);/);
  assert.match(dart, /static const field = ComeloShadowSpec\(x: 0, y: 2, blur: 3, color: Color\(0x59000000\), inset: true\);/);
  assert.match(dart, /'egg-carton': Rect\.fromLTWH\(/);
});

const TEXT_PAIRS = [['ink','paper'],['ink','label'],['ink','postit'],['ink-muted','paper'],
  ['urgent','label'],['soon','label'],['expired','label'],
  ['cream','wood-dark-top'],['cream','wood-dark-bottom'],
  ['cream','pad-header-top'],['cream','pad-header-bottom'],
  ['ink-on-wood','wood-light-top'],['frost-ink','frost']];

test('composite blends alpha over an opaque background', () => {
  assert.equal(composite('#000000ff', '#ffffff'), '#000000');
  assert.equal(composite('#00000000', '#ffffff'), '#ffffff');
  assert.equal(composite('#00000080', '#ffffff'), '#7f7f7f');
  assert.throws(() => composite('#000000', '#ffffff'));
});
test('ink-on-wood matches ink in the day palette', () => {
  const c = loadTokens('tokens/tokens.json').color;
  assert.equal(c['ink-on-wood'], c.ink);
});
test('evening overrides only known colours', () => {
  const t = loadTokens('tokens/tokens.json');
  for (const k of Object.keys(t.evening.color)) assert.ok(k in t.color, k);
});
test('evening text pairs meet WCAG AA', () => {
  const t = loadTokens('tokens/tokens.json');
  const c = { ...t.color, ...t.evening.color };
  const veil = t.evening['wood-veil'];
  const woodDarkTop = composite(veil, c['wood-dark-top']);
  const woodDarkBottom = composite(veil, c['wood-dark-bottom']);
  const woodLightTop = composite(veil, c['wood-light-top']);
  const bg = (name) => ({ 'wood-dark-top': woodDarkTop, 'wood-dark-bottom': woodDarkBottom,
    'wood-light-top': woodLightTop })[name] ?? c[name];
  for (const [fg, back] of TEXT_PAIRS)
    assert.ok(contrastRatio(c[fg], bg(back)) >= 4.5, `${fg} on ${back}`);
});
test('toCss emits the evening block', () => {
  const css = toCss(loadTokens('tokens/tokens.json'));
  assert.match(css, /\n\.dark \{\n/);
  const block = css.slice(css.indexOf('.dark {'));
  assert.match(block, /--comelo-color-paper: #/);
  assert.match(block, /--comelo-evening-wood-veil: #/);
  assert.match(block, /--comelo-evening-wall-veil: #/);
  assert.match(block, /--comelo-evening-lamp-glow: #/);
});
test('toDart emits ComeloEveningColors', () => {
  const dart = toDart(loadTokens('tokens/tokens.json'));
  assert.match(dart, /class ComeloEveningColors \{/);
  assert.match(dart, /static const woodVeil = Color\(0x/);
});

// Text pairs added by the web components (labels, pad, place tabs and dividers, sheet, notices),
// checked in the day and the evening palette. Gradients are checked at their darkest stop.
const COMPONENT_PAIRS = [
  ['ink', 'package-box'],          // "other" place: cardboard tab and divider
  ['ink', 'fridge-card-bottom'],   // "fridge" place: label card, darkest stop
  ['ink', 'sheet-button-bottom'],  // plain raised button
  ['urgent', 'paper'], ['soon', 'paper'], ['expired', 'paper'], // pad rows, sheet and field errors
  ['ink-muted', 'label'],          // field hint and placeholder, empty due on labels
  ['ink', 'label'], ['urgent', 'label'], // field text and notices
];

// label mixed with 45% label-border, as the fridge card gradient ends.
const mix45 = (over, under) => composite(`${over}73`, under);

for (const [name, palette] of [['day', (t) => t.color], ['evening', (t) => ({ ...t.color, ...t.evening.color })]]) {
  test(`component text pairs meet WCAG AA (${name})`, () => {
    const c = palette(loadTokens('tokens/tokens.json'));
    const bg = (back) => back === 'fridge-card-bottom' ? mix45(c['label-border'], c.label) : c[back];
    for (const [fg, back] of COMPONENT_PAIRS) {
      const ratio = contrastRatio(c[fg], bg(back));
      assert.ok(ratio >= 4.5, `${fg} on ${back}: ${ratio.toFixed(2)}`);
    }
  });
}
