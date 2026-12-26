// Remove compiled outputs before a build.
//
// `npm run build` used to overwrite files in place, so a tree that had once
// been built with a different entry set kept stale files in `dist/` and
// `mcp/dist/` (14 extra entries in the macOS web archive locally vs CI).
// Deleting both roots first makes every build reproducible; `build:sdk` writes
// under packages/sdk-node and is unaffected.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const rel of ['dist', 'mcp/dist']) {
  const target = path.join(root, rel);
  fs.rmSync(target, { recursive: true, force: true });
  console.log(`[clean] removed ${rel}`);
}
