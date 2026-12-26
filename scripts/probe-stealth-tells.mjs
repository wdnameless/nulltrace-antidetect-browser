// Structural detection self-check: runs the same real Chromium kernel twice, once
// stock and once with the generated JS stealth extension, and compares what an
// antifraud script reads in two lines: descriptors, own properties, function
// source/name/length, constructibility, receiver brand checks, fresh-iframe
// toString, and the shape of returned WebIDL objects.
//
// Value differences (voice/device counts and fingerprint values) are expected and
// not compared; only structural/behavioural tells fail the gate.
//
// Run: npm run build:main && node scripts/probe-stealth-tells.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { buildStealthScript } = require(path.join(ROOT, 'dist/src/main/proxy/stealthInjection.js'));
const KERNEL_EXE_SUBPATHS = {
  win32: path.join('ungoogled-chromium_148.0.7778.215-1.1_windows_x64', 'chrome.exe'),
  linux: 'ungoogled-chromium-148.0.7778.215-1-x86_64.AppImage',
  darwin: path.join('Chromium.app', 'Contents', 'MacOS', 'Chromium'),
};
const EXE = process.env.NT_KERNEL_EXE
  ? path.resolve(process.env.NT_KERNEL_EXE)
  : path.join(ROOT, 'data', 'chromium', 'fingerprint-chromium', KERNEL_EXE_SUBPATHS[process.platform] || '');
if (!fs.existsSync(EXE)) { console.error('[tells] kernel not found at', EXE); process.exit(2); }

const BODY = `(async () => {
  const out = {};
  const tag = (v) => Object.prototype.toString.call(v);
  const fnInfo = (fn) => {
    if (typeof fn !== 'function') return { notFn: typeof fn };
    const o = { name: fn.name, len: fn.length };
    try { o.own = Object.getOwnPropertyNames(fn).sort(); } catch (e) { o.own = 'err:' + e.message; }
    o.hasProto = 'prototype' in fn;
    try { new fn(); o.ctor = 'ok'; } catch (e) { o.ctor = e && e.name; }
    try { o.src = String(Function.prototype.toString.call(fn)); } catch (e) { o.src = 'err:' + e.name; }
    return o;
  };
  const callInfo = (fn, recv) => {
    try {
      const r = fn.call(recv);
      if (r && typeof r.then === 'function') return { async: true, ok: true };
      return { ok: true, val: typeof r === 'string' ? r.slice(0, 40) : Array.isArray(r) ? 'array:' + r.length : typeof r };
    } catch (e) { return { ok: false, err: e && e.name, msg: e && e.message ? String(e.message).slice(0, 80) : '' }; }
  };
  const inspectProp = (ownerName, proto, prop) => {
    try {
      const d = Object.getOwnPropertyDescriptor(proto, prop);
      if (!d) return out[ownerName + '.' + prop] = { absent: true };
      const o = { w: !!d.writable, e: !!d.enumerable, c: !!d.configurable, kind: d.get ? 'getter' : 'data' };
      const fn = d.get || d.value;
      o.fn = fnInfo(fn);
      o.callBare = callInfo(fn, {});
      let fake; try { fake = Object.create(proto); } catch { fake = null; }
      o.callFake = fake ? callInfo(fn, fake) : { ok: null };
      return out[ownerName + '.' + prop] = o;
    } catch (e) { return out[ownerName + '.' + prop] = { inspectErr: e.name }; }
  };
  const iface = (name) => { try { return typeof globalThis[name] === 'function' ? globalThis[name].prototype : null; } catch { return null; } };

  inspectProp('Function', Function.prototype, 'toString');
  inspectProp('Object', Object, 'defineProperty');
  inspectProp('globalThis', globalThis, 'Proxy');
  try { if (typeof HTMLIFrameElement !== 'undefined' && HTMLIFrameElement.prototype) { inspectProp('HTMLIFrameElement', HTMLIFrameElement.prototype, 'contentWindow'); inspectProp('HTMLIFrameElement', HTMLIFrameElement.prototype, 'contentDocument'); } } catch {}
  try { if (typeof Document !== 'undefined' && Document.prototype) inspectProp('Document', Document.prototype, 'defaultView'); } catch {}
  try { if (typeof Node !== 'undefined' && Node.prototype) { inspectProp('Node', Node.prototype, 'appendChild'); inspectProp('Node', Node.prototype, 'insertBefore'); } } catch {}
  try { if (typeof Element !== 'undefined' && Element.prototype) { inspectProp('Element', Element.prototype, 'append'); inspectProp('Element', Element.prototype, 'innerHTML'); const d = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML'); if (d && d.set) out.innerHTMLSetter = fnInfo(d.set); } } catch {}
  const nav = iface('Navigator');
  if (nav) {
    for (const p of ['platform', 'hardwareConcurrency', 'deviceMemory', 'maxTouchPoints', 'userAgentData', 'languages', 'getBattery']) inspectProp('Navigator', nav, p);
  }
  const canonical = (name) => {
    try {
      const el = document.createElement('div'); el.setAttribute('data-x', '1');
      if (name === 'CanvasRenderingContext2D') { const c = document.createElement('canvas'); return c.getContext('2d'); }
      if (name === 'HTMLCanvasElement') return document.createElement('canvas');
      if (name === 'WebGLRenderingContext') { const c = document.createElement('canvas'); return c.getContext('webgl'); }
      if (name === 'WebGL2RenderingContext') { const c = document.createElement('canvas'); return c.getContext('webgl2'); }
      if (name === 'AudioBuffer') { const AC = window.AudioContext || window.webkitAudioContext; return new AC(1, 1, 44100).createBuffer(1, 1, 44100); }
      if (name === 'AnalyserNode') { const AC = window.AudioContext || window.webkitAudioContext; const ac = new AC(1, 1, 44100); return ac.createAnalyser(); }
      if (name === 'Element' || name === 'HTMLElement') return el;
      if (name === 'Range') return document.createRange();
      if (name === 'SpeechSynthesis') return window.speechSynthesis;
      if (name === 'MediaDevices') return navigator.mediaDevices;
      if (name === 'Permissions') return navigator.permissions;
      if (name === 'GPU') return navigator.gpu;
      return null;
    } catch { return null; }
  };
  for (const [owner, props] of Object.entries({
    CanvasRenderingContext2D: ['getImageData'],
    HTMLCanvasElement: ['toDataURL', 'toBlob'],
    WebGLRenderingContext: ['getParameter', 'readPixels'],
    WebGL2RenderingContext: ['getParameter', 'readPixels'],
    AudioBuffer: ['getChannelData', 'copyFromChannel'],
    AnalyserNode: ['getFloatFrequencyData'],
    Element: ['getBoundingClientRect', 'getClientRects'],
    HTMLElement: ['offsetWidth', 'offsetHeight'],
    Range: ['getBoundingClientRect', 'getClientRects'],
    SpeechSynthesis: ['getVoices'],
    MediaDevices: ['enumerateDevices'],
    Permissions: ['query'],
    GPU: ['requestAdapter'],
    FontFaceSet: ['check'],
    CanvasRenderingContext2D2: [],
  })) {
    if (!props.length) continue;
    const proto = owner === 'HTMLElement' ? iface('HTMLElement') : (owner === 'SpeechSynthesis' ? (iface('SpeechSynthesis') || Object.getPrototypeOf(canonical('SpeechSynthesis'))) : iface(owner));
    if (!proto) { out[owner] = { noInterface: true }; continue; }
    for (const p of props) inspectProp(owner, proto, p);
  }
  try { const pk = typeof PublicKeyCredential !== 'undefined' ? PublicKeyCredential : null; if (pk) inspectProp('PublicKeyCredential', pk, 'isUserVerifyingPlatformAuthenticatorAvailable'); } catch {}
  try {
    const ua = navigator.userAgentData;
    if (ua) out.uaDataObject = {
      proto: Object.getPrototypeOf(ua) && Object.getPrototypeOf(ua).constructor && Object.getPrototypeOf(ua).constructor.name,
      own: Object.getOwnPropertyNames(ua).sort(),
      tag: tag(ua),
      instanceOfUA: typeof NavigatorUAData !== 'undefined' ? (ua instanceof NavigatorUAData) : 'no-ctor',
      getHigh: fnInfo(ua.getHighEntropyValues),
      toJSON: fnInfo(ua.toJSON),
      highOnFake: typeof NavigatorUAData !== 'undefined' && NavigatorUAData.prototype.getHighEntropyValues ? callInfo(NavigatorUAData.prototype.getHighEntropyValues, {}) : 'no-proto',
      getterDesc: (() => { try { const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgentData'); return d ? { kind: d.get ? 'getter' : 'data', e: d.enumerable, c: d.configurable } : 'none'; } catch { return 'err'; } })(),
    };
  } catch (e) { out.uaDataObject = { err: e.name }; }
  try {
    const b = await navigator.getBattery();
    out.battery = { proto: b && Object.getPrototypeOf(b) && Object.getPrototypeOf(b).constructor.name, own: Object.getOwnPropertyNames(b).sort(), tag: tag(b), hasLevelGetterOnProto: !!(typeof BatteryManager !== 'undefined' && Object.getOwnPropertyDescriptor(BatteryManager.prototype, 'level')), levelOwn: Object.prototype.hasOwnProperty.call(b, 'level') };
  } catch (e) { out.battery = { err: e && e.name }; }
  try {
    const vs = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    out.voices = { count: vs.length, sample: vs[0] ? { proto: Object.getPrototypeOf(vs[0]).constructor.name, own: Object.getOwnPropertyNames(vs[0]).sort(), tag: tag(vs[0]) } : null };
  } catch (e) { out.voices = { err: e && e.name }; }
  try {
    const ds = await navigator.mediaDevices.enumerateDevices();
    out.devices = { count: ds.length, sample: ds[0] ? { proto: Object.getPrototypeOf(ds[0]).constructor.name, own: Object.getOwnPropertyNames(ds[0]).sort(), tag: tag(ds[0]) } : null };
  } catch (e) { out.devices = { err: e && e.name }; }
  out.protos = {};
  for (const n of ['NavigatorUAData','BatteryManager','MediaDeviceInfo','SpeechSynthesisVoice','MediaDevices','SpeechSynthesis','GPU','Permissions']) {
    try {
      const p = globalThis[n] && globalThis[n].prototype;
      out.protos[n] = p ? Object.getOwnPropertyNames(p).map((k) => { const d = Object.getOwnPropertyDescriptor(p, k); return k + ':' + (d.get ? 'get' : typeof d.value === 'function' ? 'fn' : 'data'); }) : 'no-iface';
    } catch (e) { out.protos[n] = 'err'; }
  }
  out.asyncBrand = {};
  out.asyncBrand = {};
  for (const [k, owner, prop] of [['getBattery','Navigator','getBattery'],['enumerateDevices','MediaDevices','enumerateDevices'],['query','Permissions','query'],['requestAdapter','GPU','requestAdapter']]) {
    const proto = iface(owner);
    if (!proto) continue;
    const d = Object.getOwnPropertyDescriptor(proto, prop);
    const fn = d && (d.value || d.get);
    if (typeof fn !== 'function') { out.asyncBrand[k] = 'not-found'; continue; }
    const fake = Object.create(proto);
    for (const [label, recv] of [['bare', {}], ['fake', fake]]) {
      try {
        const p = fn.call(recv);
        if (p && typeof p.then === 'function') {
          let r;
          try {
            const v = await Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT')), 1500))]);
            r = { resolved: true, type: typeof v };
          } catch (e) { r = { resolved: false, err: e && e.name, msg: e && e.message ? String(e.message).slice(0, 80) : '' }; }
          out.asyncBrand[k + '.' + label] = r;
        } else out.asyncBrand[k + '.' + label] = { syncValue: typeof p };
      } catch (e) { out.asyncBrand[k + '.' + label] = { threwSync: e && e.name, msg: e && e.message ? String(e.message).slice(0, 80) : '' }; }
    }
  }
  try {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const w = frame.contentWindow;
    const freshToString = w.Function.prototype.toString;
    const probes = {};
    const fns = {
      getImageData: [CanvasRenderingContext2D.prototype.getImageData],
      platformGetter: [Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform').get],
      patchedToString: [Function.prototype.toString],
    };
    for (const [k, [fn]] of Object.entries(fns)) {
      let s = null; try { s = String(freshToString.call(fn)); } catch (e) { s = 'err:' + e.name; }
      let own = null; try { own = Object.getOwnPropertyNames(fn).sort(); } catch {}
      probes[k] = { freshToString: s, own };
    }
    const viaContentDocument = (() => {
      try {
        const f2 = document.createElement('iframe');
        document.body.appendChild(f2);
        const dw = f2.contentDocument && f2.contentDocument.defaultView;
        if (!dw) return 'no-doc-window';
        return String(dw.Function.prototype.toString.call(CanvasRenderingContext2D.prototype.getImageData));
      } catch (e) { return 'err:' + e.name; }
    })();
    const viaFrames = (() => {
      try {
        const f3 = document.createElement('iframe');
        document.body.appendChild(f3);
        const fw = window.frames[window.frames.length - 1];
        if (!fw) return 'no-frame-window';
        return String(fw.Function.prototype.toString.call(CanvasRenderingContext2D.prototype.getImageData));
      } catch (e) { return 'err:' + e.name; }
    })();
    const viaInnerHtml = (() => {
      try {
        const host = document.createElement('div');
        document.body.appendChild(host);
        host.innerHTML = '<iframe title="h"></iframe>';
        const fw = host.querySelector('iframe').contentWindow;
        return String(fw.Function.prototype.toString.call(CanvasRenderingContext2D.prototype.getImageData));
      } catch (e) { return 'err:' + e.name; }
    })();
    await new Promise((r) => setTimeout(r, 400));
    const afterDelay = String(w.Function.prototype.toString.call(CanvasRenderingContext2D.prototype.getImageData));
    const afterDelaySelf = String(w.Function.prototype.toString.call(Function.prototype.toString));
    out.iframeRealm = { sameToString: w.Function.prototype.toString === Function.prototype.toString, probes, viaContentDocument, viaFrames, viaInnerHtml, afterDelay, afterDelaySelf };
  } catch (e) { out.iframeRealm = { err: e && e.name }; }
  return out;
})()`;

const PAGE = '<!doctype html><meta charset="utf-8"><title>tells</title><body></body>';

async function run(withExt) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nt-tells-'));
  if (withExt) {
    const extDir = path.join(dir, 'ext');
    fs.mkdirSync(extDir, { recursive: true });
    const opts = {
      mobile: false, logicalPlatform: 'macos', platformVersion: '14.5.0', hardwareConcurrency: 10,
      deviceMemory: 8, maxTouchPoints: 0, seed: 2023, locale: 'en-US',
      webglVendor: 'Google Inc. (Apple)', webglRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
      chip: 'Apple M2', architecture: 'arm', fontList: ['Arial', 'Helvetica', 'Times New Roman'],
    };
    fs.writeFileSync(path.join(extDir, 'stealth.js'), buildStealthScript(opts), 'utf8');
    fs.writeFileSync(path.join(extDir, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name: 'Stealth Layer', version: '1.0.0',
      content_scripts: [{ matches: ['<all_urls>'], js: ['stealth.js'], run_at: 'document_start', world: 'MAIN', all_frames: true, match_about_blank: true, match_origin_as_fallback: true }],
    }), 'utf8');
  }
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}/`;
  const args = [
    `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-sandbox',
    '--disable-gpu', '--headless=new', '--no-first-run', '--no-default-browser-check',
    ...(withExt ? [`--load-extension=${path.join(dir, 'ext')}`] : []),
    origin,
  ];
  const child = spawn(EXE, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = ''; child.stderr.on('data', (d) => (stderr += d.toString()));
  const portFile = path.join(dir, 'DevToolsActivePort');
  let wsUrl = null;
  for (let i = 0; i < 120; i++) {
    try {
      if (fs.existsSync(portFile)) {
        const [port] = fs.readFileSync(portFile, 'utf8').split('\n');
        if (port && port.trim()) {
          const list = await (await fetch(`http://127.0.0.1:${port.trim()}/json/list`)).json();
          const page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
          if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!wsUrl) { child.kill(); server.close(); throw new Error('no CDP: ' + stderr.slice(-500)); }
  const { default: WS } = await import('ws');
  const ws = new WS(wsUrl, { maxPayload: 64 * 1024 * 1024 });
  await new Promise((r) => ws.on('open', r));
  let id = 0; const pending = new Map();
  ws.on('message', (raw) => { let m; try { m = JSON.parse(raw.toString()); } catch { return; } if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
  // Wait for stealth extension if present.
  const readyExpr = "(location.protocol === 'http:' && document.readyState === 'complete' && !!navigator.userAgentData)" + (withExt ? " && !!Object.getOwnPropertyDescriptor(Navigator.prototype,'deviceMemory')" : "");
  for (let i = 0; i < 100; i++) {
    const r = await send('Runtime.evaluate', { expression: `(() => { try { return ${readyExpr}; } catch { return false; } })()`, returnByValue: true });
    if (r.result?.result?.value === true) break;
    await new Promise((r2) => setTimeout(r2, 100));
  }
  const r = await send('Runtime.evaluate', { expression: BODY, awaitPromise: true, returnByValue: true });
  ws.close(); child.kill(); server.close();
  await new Promise((r2) => setTimeout(r2, 300));
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  if (r.result?.exceptionDetails) throw new Error('eval exception: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
}

const stock = await run(false);
const stealth = await run(true);
const diffs = [];
const VALUE_ONLY = new Set(['voices.count', 'devices.count']);
function diff(a, b, p) {
  if (VALUE_ONLY.has(p)) return;
  // A headless stock run has no system voices, so there is no stock sample to
  // compare; the spoofed sample is validated for shape below instead.
  if ((p === 'voices.sample' || p === 'devices.sample') && (a === null || b === null)) return;
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) diff(a[k], b[k], p ? p + '.' + k : k);
    return;
  }
  diffs.push({ path: p, stock: a, stealth: b });
}
diff(stock, stealth, '');
for (const d of diffs) console.log(JSON.stringify(d));

for (const [name, sample] of [['voices', stealth.voices?.sample], ['devices', stealth.devices?.sample]]) {
  if (!sample) continue;
  if (!Array.isArray(sample.own) || sample.own.length !== 0) {
    console.log(JSON.stringify({ path: name + '.sample.own', expected: [], stealth: sample.own }));
    diffs.push({ path: name + '.sample.own' });
  }
}

if (diffs.length > 0) {
  console.error(`FAIL: ${diffs.length} structural tell(s) between stock Chromium and the JS stealth layer.`);
  process.exit(1);
}
console.log('OK: no structural tells — descriptors, toString, prototypes, brand checks, and object shapes match stock Chromium.');
