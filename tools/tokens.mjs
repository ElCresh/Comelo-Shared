import { readFileSync } from 'node:fs';

export function loadTokens(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const HEX = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/;

export function hexToDartColor(hex) {
  const m = HEX.exec(hex);
  if (!m) throw new Error(`Invalid hex color: ${hex}`);
  const alpha = (m[2] ?? 'FF').toUpperCase();
  return `Color(0x${alpha}${m[1].toUpperCase()})`;
}

function luminance(hex) {
  const m = HEX.exec(hex);
  if (!m) throw new Error(`Invalid hex color: ${hex}`);
  if (m[2] !== undefined) throw new Error(`Color with alpha not allowed for contrast: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fg, bg) {
  const [a, b] = [luminance(fg), luminance(bg)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Alpha-blend a '#rrggbbaa' foreground over an opaque '#rrggbb' background.
export function composite(fg, bg) {
  const f = HEX.exec(fg);
  const b = HEX.exec(bg);
  if (!f || f[2] === undefined) throw new Error(`Foreground needs an alpha channel: ${fg}`);
  if (!b || b[2] !== undefined) throw new Error(`Background must be opaque: ${bg}`);
  const alpha = parseInt(f[2], 16) / 255;
  const mix = [0, 2, 4].map((i) => {
    const fv = parseInt(f[1].slice(i, i + 2), 16);
    const bv = parseInt(b[1].slice(i, i + 2), 16);
    return Math.floor(fv * alpha + bv * (1 - alpha)).toString(16).padStart(2, '0');
  });
  return `#${mix.join('')}`;
}

const camel = (s) => s.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

const cssShadow = (s) =>
  `${s.inset ? 'inset ' : ''}${s.x}px ${s.y}px ${s.blur}px ${s.color}`;

const EVENING_EXTRAS = ['wood-veil', 'wall-veil', 'lamp-glow'];

export function toCss(t) {
  const lines = [];
  const add = (group, name, value) => lines.push(`  --comelo-${group}-${name}: ${value};`);
  for (const [n, v] of Object.entries(t.color)) add('color', n, v);
  for (const [n, v] of Object.entries(t.shadow)) add('shadow', n, cssShadow(v));
  for (const [n, v] of Object.entries(t.radius)) add('radius', n, `${v}px`);
  for (const [n, v] of Object.entries(t.size)) add('size', n, `${v}px`);
  for (const [n, v] of Object.entries(t.font)) add('font', n, `"${v}"`);
  for (const [n, v] of Object.entries(t.shapes)) add('shape', `${n}-label`, v.label.join(' '));
  const evening = [];
  for (const [n, v] of Object.entries(t.evening.color)) evening.push(`  --comelo-color-${n}: ${v};`);
  for (const n of EVENING_EXTRAS) evening.push(`  --comelo-evening-${n}: ${t.evening[n]};`);
  return `/* GENERATED FILE - DO NOT EDIT. Source: tokens/tokens.json */\n:root {\n${lines.join('\n')}\n}\n\n.dark {\n${evening.join('\n')}\n}\n`;
}

const dartDouble = (v) => String(v);

export function toDart(t) {
  const cls = (name, members) =>
    `class ${name} {\n  ${name}._();\n${members.map((m) => `  ${m}`).join('\n')}\n}\n`;
  const out = [
    '// GENERATED FILE - DO NOT EDIT. Source: tokens/tokens.json',
    '',
    "import 'package:flutter/painting.dart';",
    '',
    "import 'shadow_spec.dart';",
    '',
  ];
  out.push(cls('ComeloColors', Object.entries(t.color)
    .map(([n, v]) => `static const ${camel(n)} = ${hexToDartColor(v)};`)));
  out.push(cls('ComeloEveningColors', [
    ...Object.entries(t.evening.color).map(([n, v]) => `static const ${camel(n)} = ${hexToDartColor(v)};`),
    ...EVENING_EXTRAS.map((n) => `static const ${camel(n)} = ${hexToDartColor(t.evening[n])};`),
  ]));
  out.push(cls('ComeloShadows', Object.entries(t.shadow).map(([n, s]) =>
    `static const ${camel(n)} = ComeloShadowSpec(x: ${dartDouble(s.x)}, y: ${dartDouble(s.y)}, ` +
    `blur: ${dartDouble(s.blur)}, color: ${hexToDartColor(s.color)}, inset: ${s.inset});`)));
  out.push(cls('ComeloRadii', Object.entries(t.radius)
    .map(([n, v]) => `static const double ${camel(n)} = ${v};`)));
  out.push(cls('ComeloSizes', Object.entries(t.size)
    .map(([n, v]) => `static const double ${camel(n)} = ${v};`)));
  out.push(cls('ComeloFonts', Object.entries(t.font)
    .map(([n, v]) => `static const ${camel(n)} = '${v}';`)));
  const rects = Object.entries(t.shapes).map(([n, v]) => {
    const [x, y, w, h] = v.label;
    return `    '${n}': Rect.fromLTWH(${x}, ${y}, ${w}, ${h}),`;
  });
  out.push(`class ComeloShapeLabels {\n  ComeloShapeLabels._();\n  static const Map<String, Rect> rects = {\n${rects.join('\n')}\n  };\n}\n`);
  return out.join('\n');
}
