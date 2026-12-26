// Package the install-free macOS web build.
//
// The bundle is a folder with the compiled backend + renderer, the production
// node_modules, the compiled MCP server, and the pinned arm64 Node runtime.
// `start.command` runs the local service and opens the web UI in the default
// browser. No .app bundle and no Gatekeeper check are involved.
//
// Build prerequisites (run before this script):
//   npm run build && npm run copy:prod-deps
//   node scripts/vendor-node.mjs --target node-aarch64-apple-darwin
//
// Usage: node scripts/package-macos-web.mjs [--out <dir>] [--node <path>] [--keep-stage]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const keepStage = process.argv.includes('--keep-stage');
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const outDir = path.resolve(arg('--out', path.join(ROOT, 'dist-release')));
const nodeSrc = path.resolve(
  arg('--node', path.join(ROOT, 'src-tauri', 'binaries', 'node-aarch64-apple-darwin')),
);

const required = [
  path.join(ROOT, 'dist', 'src', 'main', 'index.js'),
  path.join(ROOT, 'dist', 'renderer', 'index.html'),
  path.join(ROOT, 'dist', 'node_modules'),
  path.join(ROOT, 'mcp', 'dist', 'mcp', 'src', 'index.js'),
];
for (const p of required) {
  if (!fs.existsSync(p)) {
    throw new Error(`missing build output: ${p}\nRun: npm run build && npm run copy:prod-deps`);
  }
}
if (!fs.existsSync(nodeSrc)) {
  throw new Error(
    `missing arm64 Node runtime: ${nodeSrc}\nRun: node scripts/vendor-node.mjs --target node-aarch64-apple-darwin`,
  );
}
// Mach-O 64-bit little-endian, CPU_TYPE_ARM64 (0x0100000c).
const nodeHeader = fs.readFileSync(nodeSrc).subarray(0, 8);
const expectedHeader = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01]);
if (!nodeHeader.equals(expectedHeader)) {
  throw new Error(
    `refusing non-arm64 macOS Node binary: ${nodeSrc} (header ${nodeHeader.toString('hex')})`,
  );
}

const stageName = `NullTrace-${version}-web-macos-arm64`;
const stageParent = path.join(outDir, '.web-macos-stage');
const stage = path.join(stageParent, stageName);
fs.rmSync(stageParent, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

 fs.cpSync(path.join(ROOT, 'dist'), path.join(stage, 'dist'), { recursive: true });
 fs.cpSync(path.join(ROOT, 'mcp', 'dist'), path.join(stage, 'mcp', 'dist'), { recursive: true });
 // The macOS archive is a self-contained server on Apple Silicon arm64, not a
 // host-native install. `copy:prod-deps` runs on the build host (Linux in CI,
 // Windows locally) and can bring optional `.node` addons for that host; they
 // cannot load in the arm64 Node runtime and are not required (ssh2 uses its
 // pure-JS fallback). Strip them so the bundle has no foreign binaries.
let removedNative = 0;
function stripNativeAddons(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) stripNativeAddons(full);
    else if (entry.isFile() && entry.name.endsWith('.node')) {
      fs.rmSync(full, { force: true });
      removedNative++;
    }
  }
}
stripNativeAddons(path.join(stage, 'dist', 'node_modules'));
if (removedNative > 0) {
  console.log(`[package-macos-web] stripped ${removedNative} host-native addon(s) from dist/node_modules`);
}
fs.copyFileSync(nodeSrc, path.join(stage, 'node'));
fs.chmodSync(path.join(stage, 'node'), 0o755);

const dataDir = path.join(stage, 'data');
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, '.nulltrace-data-root'), 'nulltrace\n', 'utf8');

const startScript = `#!/bin/bash
# NullTrace web launcher for macOS (Apple Silicon).
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

export ANTIDETECT_DATA_DIR="$DIR/data"
export ANTIDETECT_SETTINGS_DIR="$DIR/data"
export ANTIDETECT_APP_VERSION="${version}"
export ANTIDETECT_PACKAGED=1
export NODE_ENV=production
export API_HOST="127.0.0.1"
PORT="\${API_PORT:-50325}"
export API_PORT="$PORT"

mkdir -p "$ANTIDETECT_DATA_DIR"
echo "NullTrace web ${version}"
echo "Data: $ANTIDETECT_DATA_DIR"
echo "URL:  http://127.0.0.1:$PORT"

"$DIR/node" "$DIR/dist/src/main/index.js" &
CHILD=$!
cleanup() {
  trap - INT TERM EXIT
  kill -TERM "$CHILD" 2>/dev/null || true
  wait "$CHILD" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

READY=0
for _ in $(seq 1 120); do
  if ! kill -0 "$CHILD" 2>/dev/null; then
    wait "$CHILD"
    CODE=$?
    echo "NullTrace exited before becoming ready (code $CODE)." >&2
    exit "$CODE"
  fi
  if curl -fsS --max-time 1 "http://127.0.0.1:$PORT/ui/key" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.5
done

if [ "$READY" -eq 1 ]; then
  if [ "\${NO_OPEN:-0}" != "1" ] && command -v open >/dev/null 2>&1; then
    open "http://127.0.0.1:$PORT"
  fi
  echo "Open http://127.0.0.1:$PORT in your browser. Press Ctrl+C to stop."
else
  echo "Server did not answer within 60 seconds; see output above." >&2
fi
wait "$CHILD"
`;
fs.writeFileSync(path.join(stage, 'start.command'), startScript, 'utf8');
fs.chmodSync(path.join(stage, 'start.command'), 0o755);

const readme = `NullTrace — локальный веб-режим для macOS (Apple Silicon)
============================================================
Версия ${version}

Что это
-------
NullTrace работает как локальный HTTP-сервис и открывается в обычном браузере.
Устанавливать .app не нужно, Gatekeeper не блокирует запуск.

Запуск
------
1. Распакуйте архив в любую папку, например ~/NullTrace-web.
2. Откройте Terminal и выполните:
     cd ~/NullTrace-web/${stageName}
     bash start.command
   (Можно также дважды кликнуть start.command в Finder. Если macOS не даёт
    запустить скрипт или node из-за карантина, выполните один раз:
       xattr -dr com.apple.quarantine .
    затем снова bash start.command.)
3. Скрипт откроет http://127.0.0.1:50325 в браузере по умолчанию.
4. API-ключ печатается в терминале; веб-панель получает его сама.
5. Остановить сервис: Ctrl+C в терминале.

Данные
------
Профили, база, ядра браузеров и расширения лежат в папке data/ рядом со скриптом.
Перенос папки переносит все данные. В /Applications ничего не записывается.

Если порт 50325 занят
---------------------
  API_PORT=50326 bash start.command

Браузерные ядра
---------------
Fury (Chromium) и Camoucat (Firefox) устанавливаются из Settings → Browser Engines.
Нужен Apple Silicon (arm64).

Ограничения веб-режима
----------------------
- Нет системного трея, автообновления приложения и защиты экрана от скриншотов.
- Обновление: скачать новый архив и перенести папку data/ (или сохранить её при замене).
- Сервер работает, пока открыт Terminal; закрытие вкладки браузера его не останавливает.
`;
fs.writeFileSync(path.join(stage, 'README-FIRST.txt'), readme, 'utf8');

const archive = path.join(outDir, `NullTrace-${version}-web-macos-arm64.zip`);
fs.rmSync(archive, { force: true });
const zip = new AdmZip();
zip.addLocalFolder(stageParent);
for (const entry of zip.getEntries()) {
  const rel = entry.entryName.replace(/\\/g, '/');
  if (rel === `${stageName}/node` || rel === `${stageName}/start.command`) {
    // Unix mode in the high 16 bits: 0100755 (regular file, rwxr-xr-x).
    entry.attr = (0o100755 << 16) >>> 0;
  }
}
zip.writeZip(archive);

if (!keepStage) fs.rmSync(stageParent, { recursive: true, force: true });

const sizeMb = (fs.statSync(archive).size / (1024 * 1024)).toFixed(1);
console.log(`[package-macos-web] ${path.basename(archive)} (${sizeMb} MB)`);
console.log('[package-macos-web] layout: node + dist/ + mcp/dist/ + data/ + start.command + README-FIRST.txt');
if (keepStage) console.log(`[package-macos-web] stage: ${stage}`);
