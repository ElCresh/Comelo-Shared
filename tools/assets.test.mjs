import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import * as fontkit from 'fontkit';

test('fonts cover English, Italian and Spanish', () => {
  const needed = 'AaZz09àèéìòùÀÈÉÌÒÙáíóúüñÑ¿¡€’“”…';
  for (const f of ['PatrickHand-Regular.ttf', 'Lora[wght].ttf', 'Inter[opsz,wght].ttf']) {
    const font = fontkit.openSync(`assets/fonts/${f}`);
    for (const ch of needed) assert.ok(font.hasGlyphForCodePoint(ch.codePointAt(0)), `${f} ${ch}`);
  }
});

test('textures are small', () => {
  for (const f of readdirSync('assets/textures'))
    assert.ok(statSync(`assets/textures/${f}`).size <= 60 * 1024, f);
});

test('every font and texture is credited', () => {
  const credits = readFileSync('assets/CREDITS.md', 'utf8');
  for (const dir of ['assets/fonts', 'assets/textures'])
    for (const f of readdirSync(dir).filter((f) => !f.endsWith('.txt')))
      assert.ok(credits.includes(f), `${f} missing from CREDITS.md`);
});
