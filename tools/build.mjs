import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTokens, toCss, toDart } from './tokens.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = loadTokens(resolve(root, 'tokens/tokens.json'));
const outputs = {
  'css/tokens.css': toCss(tokens),
  'lib/src/tokens.g.dart': toDart(tokens),
};
const check = process.argv.includes('--check');
const stale = [];
for (const [rel, content] of Object.entries(outputs)) {
  const file = resolve(root, rel);
  if (check) {
    const current = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
    if (current !== content) stale.push(rel);
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    console.log(`wrote ${rel}`);
  }
}
if (stale.length) {
  console.error(`Out of date (run npm run build):\n${stale.map((s) => `  ${s}`).join('\n')}`);
  process.exit(1);
}
