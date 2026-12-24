// Regenerates resources/icon.png and resources/tray-icon.png from the generated brand PNGs.
// The authoritative source and full icon pipeline live in scripts/generate-icons.py
// (`assets/brand/nulltrace-icon-source.webp`).
//
// Usage: npm run icon:generate
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'resources');

const copies = [
  ['assets/brand/nulltrace-icon.256.png', 'resources/icon.png'],
  ['assets/brand/nulltrace-icon.32.png', 'resources/tray-icon.png'],
];

mkdirSync(OUT_DIR, { recursive: true });
for (const [fromRel, toRel] of copies) {
  const from = path.join(ROOT, fromRel);
  if (!existsSync(from)) {
    throw new Error(`missing generated icon ${fromRel}; run python scripts/generate-icons.py first`);
  }
  const to = path.join(ROOT, toRel);
  copyFileSync(from, to);
  console.log(`[icon] copied ${fromRel} -> ${toRel}`);
}
