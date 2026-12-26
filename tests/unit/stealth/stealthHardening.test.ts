import { describe, it, expect } from 'vitest';
import * as vm from 'vm';
import { buildStealthScript, StealthOptions } from '../../../src/main/proxy/stealthInjection';
import { deriveSubSeeds, getSyntheticVoicePool, getSyntheticMediaDevices } from '../../../src/main/proxy/stealthNoise';

function createMockBrowserContext(opts: StealthOptions, extraSandbox: Record<string, unknown> = {}) {
  const scriptContent = buildStealthScript(opts);

  // Define realistic mock classes and prototypes
  class MockDOMRect {
    x: number;
    y: number;
    width: number;
    height: number;
    top: number;
    left: number;
    right: number;
    bottom: number;

    constructor(x = 0, y = 0, width = 0, height = 0) {
      this.x = x;
      this.y = y;
      this.width = width;
      this.height = height;
      this.top = y;
      this.left = x;
      this.right = x + width;
      this.bottom = y + height;
    }

    toJSON() {
      return {
        x: this.x,
        y: this.y,
        width: this.width,
        height: this.height,
        top: this.top,
        left: this.left,
        right: this.right,
        bottom: this.bottom,
      };
    }
  }

  class MockDOMRectList {
    private _rects: MockDOMRect[];
    length: number;

    constructor(rects: MockDOMRect[] = []) {
      this._rects = rects;
      this.length = rects.length;
      for (let i = 0; i < rects.length; i++) {
        (this as unknown as Record<number, MockDOMRect>)[i] = rects[i];
      }
    }

    item(index: number) {
      return this._rects[index] ?? null;
    }
  }

  class MockElement {
    getBoundingClientRect() {
      return new MockDOMRect(10, 20, 100, 50);
    }

    getClientRects() {
      return new MockDOMRectList([
        new MockDOMRect(10, 20, 100, 50),
        new MockDOMRect(110, 20, 80, 50),
      ]);
    }
  }

  class MockRange {
    getBoundingClientRect() {
      return new MockDOMRect(5, 15, 60, 30);
    }

    getClientRects() {
      return new MockDOMRectList([new MockDOMRect(5, 15, 60, 30)]);
    }
  }

  class MockCanvasRenderingContext2D {
    canvas: MockHTMLCanvasElement | null = null;

    getImageData(sx: number, sy: number, sw: number, sh: number) {
      const length = sw * sh * 4;
      const data = new Uint8ClampedArray(length);
      for (let i = 0; i < length; i += 4) {
        data[i] = 128; // R
        data[i + 1] = 128; // G
        data[i + 2] = 128; // B
        data[i + 3] = 255; // A
      }
      return {
        data,
        width: sw,
        height: sh,
      };
    }

    putImageData(imageData: unknown, dx: number, dy: number) {
      void imageData;
      void dx;
      void dy;
    }

    drawImage(img: unknown, dx: number, dy: number) {
      void img;
      void dx;
      void dy;
    }
  }

  class MockHTMLCanvasElement {
    width = 100;
    height = 100;
    private _ctx = new MockCanvasRenderingContext2D();

    constructor() {
      this._ctx.canvas = this;
    }

    getContext(type: string) {
      if (type === '2d') return this._ctx;
      return null;
    }

    toDataURL(type = 'image/png') {
      const ctx = this._ctx;
      const img = ctx.getImageData(0, 0, this.width, this.height);
      let sum = 0;
      for (let i = 0; i < img.data.length; i++) {
        sum = (sum + img.data[i]) & 0xffffff;
      }
      return `data:${type};base64,mock_${sum}_${img.data[0]}_${img.data[1]}_${img.data[2]}`;
    }

    toBlob(callback: (blob: unknown) => void, type = 'image/png') {
      const url = this.toDataURL(type);
      callback({ size: url.length, type });
    }
  }

  class MockWebGLRenderingContext {
    getParameter(param: number) {
      return `param_${param}`;
    }

    readPixels(
      x: number,
      y: number,
      width: number,
      height: number,
      format: number,
      type: number,
      pixels: Uint8Array | Uint8ClampedArray
    ) {
      void x;
      void y;
      void width;
      void height;
      void format;
      void type;
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = 100;
        pixels[i + 1] = 100;
        pixels[i + 2] = 100;
        pixels[i + 3] = 255;
      }
    }
  }

  class MockWebGL2RenderingContext extends MockWebGLRenderingContext {}

  class MockAudioBuffer {
    numberOfChannels = 2;
    length = 100;
    sampleRate = 44100;
    private _channelData: Float32Array[];

    constructor() {
      this._channelData = [new Float32Array(100), new Float32Array(100)];
      for (let i = 0; i < 100; i++) {
        this._channelData[0][i] = 0.5;
        this._channelData[1][i] = 0.5;
      }
    }

    getChannelData(channel: number) {
      return this._channelData[channel] || this._channelData[0];
    }

    copyFromChannel(destination: Float32Array, channelNumber: number) {
      const src = this._channelData[channelNumber] || this._channelData[0];
      const count = Math.min(destination.length, src.length);
      destination.set(src.subarray(0, count));
    }
  }

  class MockAnalyserNode {
    getFloatFrequencyData(array: Float32Array) {
      for (let i = 0; i < array.length; i++) {
        array[i] = -50.0;
      }
    }
  }

  class MockNotification {
    static permission = 'denied';
  }

  class MockScreen {
    orientation = { type: 'landscape-primary', angle: 0 };
  }

  class MockSpeechSynthesisVoice {}
  class MockMediaDeviceInfo {}
  class MockBatteryManager {}

  const mockDocument = {
    createElement(tag: string) {
      if (tag === 'canvas') return new MockHTMLCanvasElement();
      return {};
    },
  };

  const mockNavigator: Record<string, unknown> = {
    userAgent: 'Mozilla/5.0 ...',
    permissions: {
      query: (desc: { name: string }) =>
        Promise.resolve({ state: 'denied', name: desc.name }),
    },
    mediaDevices: {
      enumerateDevices: () => Promise.resolve([]),
    },
    getBattery: () => Promise.resolve(null),
  };

  const mockWindow: Record<string, unknown> = {
    chrome: {},
    speechSynthesis: {
      getVoices: () => [],
    },
  };

  const sandbox: Record<string, unknown> = {
    window: mockWindow,
    document: mockDocument,
    Screen: MockScreen,
    Notification: MockNotification,
    Element: MockElement,
    Range: MockRange,
    DOMRect: MockDOMRect,
    DOMRectList: MockDOMRectList,
    HTMLCanvasElement: MockHTMLCanvasElement,
    CanvasRenderingContext2D: MockCanvasRenderingContext2D,
    WebGLRenderingContext: MockWebGLRenderingContext,
    WebGL2RenderingContext: MockWebGL2RenderingContext,
    AudioBuffer: MockAudioBuffer,
    AnalyserNode: MockAnalyserNode,
    SpeechSynthesisVoice: MockSpeechSynthesisVoice,
    MediaDeviceInfo: MockMediaDeviceInfo,
    BatteryManager: MockBatteryManager,
    ...extraSandbox,
  };
  class MockNavigator {}
  const mockNavigatorInstance = new MockNavigator();
  Object.assign(mockNavigatorInstance, mockNavigator);
  sandbox.Navigator = MockNavigator;
  sandbox.navigator = mockNavigatorInstance;

  const context = vm.createContext(sandbox);
  vm.runInContext(scriptContent, context);

  return { context, sandbox, scriptContent };
}

function createRealisticContext(opts: StealthOptions) {
  const valid = new WeakSet<object>();
  const brand = (self: unknown): void => {
    if (!self || typeof self !== 'object' || !valid.has(self)) {
      throw new TypeError('Illegal invocation');
    }
  };

  class MockEventTarget {
    addEventListener() { brand(this); }
    removeEventListener() { brand(this); }
    dispatchEvent() { brand(this); return true; }
  }
  class RealNavigator {
    get userAgent() { brand(this); return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'; }
    getBattery(): Promise<unknown> { brand(this); return Promise.resolve(null); }
  }
  class RealPermissions {
    query(desc: { name?: string }) {
      if (!valid.has(this)) {
        return Promise.reject(new TypeError("Failed to execute 'query' on 'Permissions': Illegal invocation"));
      }
      return Promise.resolve({ state: 'prompt', name: desc && desc.name });
    }
  }
  class RealMediaDevices {
    get ondevicechange() { brand(this); return null; }
    enumerateDevices(): Promise<unknown[]> { brand(this); return Promise.resolve([]); }
  }
  class RealGPU {
    getPreferredCanvasFormat() { brand(this); return 'bgra8unorm'; }
    requestAdapter(): Promise<unknown> { brand(this); return Promise.resolve(null); }
  }
  class RealSpeechSynthesis {
    get onvoiceschanged() { brand(this); return null; }
    getVoices(): unknown[] { brand(this); return []; }
  }
  class RealNavigatorUAData {
    get brands() { brand(this); return []; }
    get mobile() { brand(this); return false; }
    get platform() { brand(this); return ''; }
    getHighEntropyValues() { brand(this); return Promise.resolve({}); }
    toJSON() { brand(this); return {}; }
  }
  class RealBatteryManager extends MockEventTarget {
    get charging() { brand(this); return true; }
    get chargingTime() { brand(this); return 0; }
    get dischargingTime() { brand(this); return Infinity; }
    get level() { brand(this); return 1; }
    get onchargingchange() { brand(this); return null; }
    get onchargingtimechange() { brand(this); return null; }
    get ondischargingtimechange() { brand(this); return null; }
    get onlevelchange() { brand(this); return null; }
  }
  class RealMediaDeviceInfo {
    get deviceId() { brand(this); return ''; }
    get groupId() { brand(this); return ''; }
    get kind() { brand(this); return ''; }
    get label() { brand(this); return ''; }
    toJSON() { brand(this); return {}; }
  }
  class RealSpeechSynthesisVoice {
    get voiceURI() { brand(this); return ''; }
    get name() { brand(this); return ''; }
    get lang() { brand(this); return ''; }
    get localService() { brand(this); return true; }
    get default() { brand(this); return false; }
  }

  const namedInterfaces: Array<[Function, string]> = [
    [RealNavigator, 'Navigator'],
    [RealPermissions, 'Permissions'],
    [RealMediaDevices, 'MediaDevices'],
    [RealGPU, 'GPU'],
    [RealSpeechSynthesis, 'SpeechSynthesis'],
  ];
  for (const [Ctor, name] of namedInterfaces) {
    Object.defineProperty(Ctor, 'name', { value: name, configurable: true });
  }
  const tagged: Array<[Function, string]> = [
    [RealNavigatorUAData, 'NavigatorUAData'],
    [RealBatteryManager, 'BatteryManager'],
    [RealMediaDeviceInfo, 'MediaDeviceInfo'],
    [RealSpeechSynthesisVoice, 'SpeechSynthesisVoice'],
  ];
  for (const [Ctor, tag] of tagged) {
    Object.defineProperty(Ctor.prototype, Symbol.toStringTag, { value: tag, configurable: true });
  }

  const navigator = Object.create(RealNavigator.prototype) as Record<string, unknown>;
  valid.add(navigator);
  const permissions = Object.create(RealPermissions.prototype);
  valid.add(permissions);
  const mediaDevices = Object.create(RealMediaDevices.prototype);
  valid.add(mediaDevices);
  const gpu = Object.create(RealGPU.prototype);
  valid.add(gpu);
  const speechSynthesis = Object.create(RealSpeechSynthesis.prototype);
  valid.add(speechSynthesis);
  navigator.permissions = permissions;
  navigator.mediaDevices = mediaDevices;
  navigator.gpu = gpu;

  const sandbox: Record<string, unknown> = {
    window: { speechSynthesis },
    navigator,
    Navigator: RealNavigator,
    Permissions: RealPermissions,
    MediaDevices: RealMediaDevices,
    GPU: RealGPU,
    SpeechSynthesis: RealSpeechSynthesis,
    EventTarget: MockEventTarget,
    NavigatorUAData: RealNavigatorUAData,
    BatteryManager: RealBatteryManager,
    MediaDeviceInfo: RealMediaDeviceInfo,
    SpeechSynthesisVoice: RealSpeechSynthesisVoice,
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(buildStealthScript(opts), context);
  return { context };
}

describe('Stealth Hardening & Noise Integration (Slice A)', () => {
  it('includes // TODO(engine-parity): comments on all hooked surfaces', () => {
    const script = buildStealthScript({
      mobile: false,
      logicalPlatform: 'windows',
      seed: 42,
    });

    const requiredSurfaces = [
      'Function.prototype.toString',
      'Navigator.prototype.userAgentData',
      'Navigator.prototype.platform',
      'CanvasRenderingContext2D.prototype.getImageData',
      'HTMLCanvasElement.prototype.toDataURL',
      'HTMLCanvasElement.prototype.toBlob',
      'WebGLRenderingContext.prototype.getParameter',
      'WebGLRenderingContext.prototype.readPixels',
      'WebGL2RenderingContext.prototype.getParameter',
      'WebGL2RenderingContext.prototype.readPixels',
      'AudioBuffer.prototype.getChannelData',
      'AudioBuffer.prototype.copyFromChannel',
      'AnalyserNode.prototype.getFloatFrequencyData',
      'Element.prototype.getBoundingClientRect',
      'Element.prototype.getClientRects',
      'Range.prototype.getBoundingClientRect',
      'Range.prototype.getClientRects',
      'speechSynthesis.getVoices',
      'navigator.mediaDevices.enumerateDevices',
      'navigator.getBattery',
    ];

    for (const surface of requiredSurfaces) {
      const regex = new RegExp(`//\\s*TODO\\(engine-parity\\):\\s*${surface.replace(/\./g, '\\.')}`);
      expect(script).toMatch(regex);
    }
  });

  describe('Function.prototype.toString interception', () => {
    it('returns native representation function name() { [native code] } for overrides', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
        seed: 12345,
      });

      const res = vm.runInContext(
        `(() => {
          const toStr = Function.prototype.toString;
          const getImageDataStr = CanvasRenderingContext2D.prototype.getImageData.toString();
          const toDataURLStr = HTMLCanvasElement.prototype.toDataURL.toString();
          const getParamStr = WebGLRenderingContext.prototype.getParameter.toString();
          const getVoicesStr = window.speechSynthesis.getVoices.toString();
          const toStringStr = Function.prototype.toString.toString();
          const toStringCallSelf = Function.prototype.toString.call(Function.prototype.toString);

          // Normal un-hooked user function
          function customUserFunc(a, b) { return a + b; }
          const customStr = customUserFunc.toString();

          return {
            getImageDataStr,
            toDataURLStr,
            getParamStr,
            getVoicesStr,
            toStringStr,
            toStringCallSelf,
            customStr,
          };
        })()`,
        context
      );

      expect(res.getImageDataStr).toBe('function getImageData() { [native code] }');
      expect(res.toDataURLStr).toBe('function toDataURL() { [native code] }');
      expect(res.getParamStr).toBe('function getParameter() { [native code] }');
      expect(res.getVoicesStr).toBe('function getVoices() { [native code] }');
      expect(res.toStringStr).toBe('function toString() { [native code] }');
      expect(res.toStringCallSelf).toBe('function toString() { [native code] }');
      expect(res.customStr).toContain('customUserFunc');
      expect(res.customStr).not.toContain('[native code]');
    });

    it('has correct property descriptor (writable: true, enumerable: false, configurable: true)', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
      });

      const desc = vm.runInContext(
        `Object.getOwnPropertyDescriptor(Function.prototype, 'toString')`,
        context
      );

      expect(desc.writable).toBe(true);
      expect(desc.enumerable).toBe(false);
      expect(desc.configurable).toBe(true);
    });

    it('matches native WebIDL descriptors for hooked prototype methods', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
      });
      const desc = vm.runInContext(
        `(() => {
          const d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'getImageData');
          const g = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
          return {
            method: d && { writable: d.writable, enumerable: d.enumerable, configurable: d.configurable, hasValue: !!d.value },
            getter: g && { enumerable: g.enumerable, configurable: g.configurable, hasGet: !!g.get },
          };
        })()`,
        context
      );
      expect(desc.method).toEqual({ writable: true, enumerable: true, configurable: true, hasValue: true });
      expect(desc.getter).toEqual({ enumerable: true, configurable: true, hasGet: true });
    });

    it('exposes only native own properties on hooked methods and getters', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
      });

      const res = vm.runInContext(
        `(() => {
          const inspect = (fn) => {
            let ctorError = null;
            try { new fn(); } catch (e) { ctorError = e && e.name; }
            return {
              ownNames: Object.getOwnPropertyNames(fn),
              hasPrototype: 'prototype' in fn,
              ctorError,
              source: Function.prototype.toString.call(fn),
            };
          };
          const platformGetter = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform').get;
          return {
            getImageData: inspect(CanvasRenderingContext2D.prototype.getImageData),
            toDataURL: inspect(HTMLCanvasElement.prototype.toDataURL),
            getParameter: inspect(WebGLRenderingContext.prototype.getParameter),
            toString: inspect(Function.prototype.toString),
            platformGetter: inspect(platformGetter),
          };
        })()`,
        context
      );

      expect(res.getImageData.ownNames).toEqual(['length', 'name']);
      expect(res.getImageData.hasPrototype).toBe(false);
      expect(res.getImageData.ctorError).toBe('TypeError');
      expect(res.getImageData.source).toBe('function getImageData() { [native code] }');

      expect(res.toDataURL.ownNames).toEqual(['length', 'name']);
      expect(res.toDataURL.hasPrototype).toBe(false);
      expect(res.toDataURL.source).toBe('function toDataURL() { [native code] }');

      expect(res.getParameter.ownNames).toEqual(['length', 'name']);
      expect(res.getParameter.hasPrototype).toBe(false);

      expect(res.toString.ownNames).toEqual(['length', 'name']);
      expect(res.toString.hasPrototype).toBe(false);
      expect(res.toString.ctorError).toBe('TypeError');

      expect(res.platformGetter.ownNames).toEqual(['length', 'name']);
      expect(res.platformGetter.hasPrototype).toBe(false);
      expect(res.platformGetter.ctorError).toBe('TypeError');
      expect(res.platformGetter.source).toBe('function get platform() { [native code] }');
    });

    it('reports hooked functions as native code from an unmodified fresh realm toString', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
      });
      const freshContext = vm.createContext({});
      const freshToString = vm.runInContext('Function.prototype.toString', freshContext);
      const mainToString = vm.runInContext('Function.prototype.toString', context);
      const method = vm.runInContext('CanvasRenderingContext2D.prototype.getImageData', context);
      const getter = vm.runInContext(
        `Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform').get`,
        context
      );

      for (const fn of [method, getter, mainToString]) {
        const source = freshToString.call(fn);
        expect(source).toContain('[native code]');
        expect(source).not.toContain('return fn.apply');
        expect(source).not.toContain('fn.apply(thisArg');
      }
    });

    it('rejects invalid receivers on hooked WebIDL getters like the native getter', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
      });
      const res = vm.runInContext(
        `(() => {
          const getter = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform').get;
          const probe = (receiver) => {
            try { return { value: getter.call(receiver) }; }
            catch (e) { return { error: e && e.name }; }
          };
          return {
            plain: probe({}),
            proto: probe(Navigator.prototype),
            live: probe(navigator),
          };
        })()`,
        context
      );

      expect(res.plain.error).toBe('TypeError');
      expect(res.proto.error).toBe('TypeError');
      expect(res.live.value).toBe('Win32');
    });

    it('keeps synthetic sensor constructors constructible without ordinary-function own properties', () => {
      const { context } = createMockBrowserContext({
        mobile: true,
        logicalPlatform: 'android',
      });

      const res = vm.runInContext(
        `(() => {
          const Ctor = Accelerometer;
          const instance = new Ctor({ frequency: 50 });
          const names = Object.getOwnPropertyNames(Ctor);
          const hasOwnArguments = Object.prototype.hasOwnProperty.call(Ctor, 'arguments');
          const hasOwnCaller = Object.prototype.hasOwnProperty.call(Ctor, 'caller');
          return {
            names,
            hasOwnArguments,
            hasOwnCaller,
            instanceOk: instance instanceof Ctor,
            hasStart: typeof instance.start === 'function',
            source: Function.prototype.toString.call(Ctor),
          };
        })()`,
        context
      );

      expect(res.instanceOk).toBe(true);
      expect(res.hasStart).toBe(true);
      expect(res.names).toEqual(['length', 'name', 'prototype']);
      expect(res.hasOwnArguments).toBe(false);
      expect(res.hasOwnCaller).toBe(false);
      expect(res.source).toBe('function Accelerometer() { [native code] }');
    });
  });

  describe('Canvas 2D & WebGL Noise', () => {
    it('applies deterministic noise to Canvas 2D getImageData with same seed yielding identical results and different seeds diverging', () => {
      const ctx1 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 1001 });
      const ctx2 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 1001 });
      const ctx3 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 9999 });

      const runTest = (ctx: vm.Context) => {
        return vm.runInContext(
          `(() => {
            const ctx2d = new CanvasRenderingContext2D();
            const imgData = ctx2d.getImageData(0, 0, 10, 10);
            return Array.from(imgData.data);
          })()`,
          ctx
        );
      };

      const data1 = runTest(ctx1.context);
      const data2 = runTest(ctx2.context);
      const data3 = runTest(ctx3.context);

      // Same seed -> exact identical output
      expect(data1).toEqual(data2);
      // Different seed -> divergent output
      expect(data1).not.toEqual(data3);

      // Sub-perceptual bounds: initial is 128 for RGB, noise is ±2, Alpha remains 255
      for (let i = 0; i < data1.length; i += 4) {
        expect(data1[i]).toBeGreaterThanOrEqual(126);
        expect(data1[i]).toBeLessThanOrEqual(130);
        expect(data1[i + 1]).toBeGreaterThanOrEqual(126);
        expect(data1[i + 1]).toBeLessThanOrEqual(130);
        expect(data1[i + 2]).toBeGreaterThanOrEqual(126);
        expect(data1[i + 2]).toBeLessThanOrEqual(130);
        expect(data1[i + 3]).toBe(255); // Alpha channel untouched
      }
    });

    it('applies noise to HTMLCanvasElement toDataURL & toBlob', () => {
      const ctx1 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 1001 });
      const ctx2 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 1001 });
      const ctx3 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 9999 });

      const runToDataURL = (ctx: vm.Context) => {
        return vm.runInContext(
          `(() => {
            const canvas = document.createElement('canvas');
            return canvas.toDataURL();
          })()`,
          ctx
        );
      };

      const url1 = runToDataURL(ctx1.context);
      const url2 = runToDataURL(ctx2.context);
      const url3 = runToDataURL(ctx3.context);

      expect(url1).toBe(url2);
      expect(url1).not.toBe(url3);
    });

    it('spoofs WebGL vendor / renderer and applies subtle noise to readPixels', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
        seed: 7777,
        webglVendor: 'Custom Vendor Inc.',
        webglRenderer: 'Custom Renderer RTX',
      });

      const res = vm.runInContext(
        `(() => {
          const gl = new WebGLRenderingContext();
          const vendor = gl.getParameter(0x9245);
          const renderer = gl.getParameter(0x9246);

          const gl2 = new WebGL2RenderingContext();
          const vendor2 = gl2.getParameter(0x9245);
          const renderer2 = gl2.getParameter(0x9246);

          const pixels = new Uint8Array(16);
          gl.readPixels(0, 0, 2, 2, 0x1908, 0x1401, pixels);

          return {
            vendor,
            renderer,
            vendor2,
            renderer2,
            pixels: Array.from(pixels),
          };
        })()`,
        context
      );

      expect(res.vendor).toBe('Custom Vendor Inc.');
      expect(res.renderer).toBe('Custom Renderer RTX');
      expect(res.vendor2).toBe('Custom Vendor Inc.');
      expect(res.renderer2).toBe('Custom Renderer RTX');

      // Base was 100 for RGB, noise ±2
      for (let i = 0; i < res.pixels.length; i += 4) {
        expect(res.pixels[i]).toBeGreaterThanOrEqual(98);
        expect(res.pixels[i]).toBeLessThanOrEqual(102);
        expect(res.pixels[i + 1]).toBeGreaterThanOrEqual(98);
        expect(res.pixels[i + 1]).toBeLessThanOrEqual(102);
        expect(res.pixels[i + 2]).toBeGreaterThanOrEqual(98);
        expect(res.pixels[i + 2]).toBeLessThanOrEqual(102);
      }
    });
  });

  describe('Audio Buffer & Analyser Noise', () => {
    it('applies deterministic sub-audible noise (±0.0001) to AudioBuffer and AnalyserNode', () => {
      const ctx1 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 555 });
      const ctx2 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 555 });
      const ctx3 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 777 });

      const runAudioTest = (ctx: vm.Context) => {
        return vm.runInContext(
          `(() => {
            const buf = new AudioBuffer();
            const channel0 = Array.from(buf.getChannelData(0));

            const copyDest = new Float32Array(50);
            buf.copyFromChannel(copyDest, 1);

            const analyser = new AnalyserNode();
            const freqData = new Float32Array(50);
            analyser.getFloatFrequencyData(freqData);

            return {
              channel0,
              copyDest: Array.from(copyDest),
              freqData: Array.from(freqData),
            };
          })()`,
          ctx
        );
      };

      const res1 = runAudioTest(ctx1.context);
      const res2 = runAudioTest(ctx2.context);
      const res3 = runAudioTest(ctx3.context);

      // Determinism
      expect(res1).toEqual(res2);
      expect(res1.channel0).not.toEqual(res3.channel0);

      // Bounds: base was 0.5, jitter within ±0.0001
      for (let i = 0; i < res1.channel0.length; i++) {
        expect(Math.abs(res1.channel0[i] - 0.5)).toBeLessThanOrEqual(0.00010001);
      }

      // Analyser base was -50.0, jitter within ±0.0001
      for (let i = 0; i < res1.freqData.length; i++) {
        expect(Math.abs(res1.freqData[i] - -50.0)).toBeLessThanOrEqual(0.00010001);
      }
    });

    it('stands down audio hooks when the kernel covers audio', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
        seed: 555,
        audioNoise: true,
        engineCovers: { audio: true },
      });

      const res = vm.runInContext(
        `(() => {
          const buf = new AudioBuffer();
          const channel0 = Array.from(buf.getChannelData(0));
          const copyDest = new Float32Array(50);
          buf.copyFromChannel(copyDest, 1);
          const analyser = new AnalyserNode();
          const freqData = new Float32Array(50);
          analyser.getFloatFrequencyData(freqData);
          return { channel0, copyDest: Array.from(copyDest), freqData: Array.from(freqData) };
        })()`,
        context
      );

      expect(res.channel0.every((v: number) => v === 0.5)).toBe(true);
      expect(res.copyDest.every((v: number) => v === 0.5)).toBe(true);
      expect(res.freqData.every((v: number) => v === -50.0)).toBe(true);
    });
  });

  describe('DOMRect & ClientRects Noise', () => {
    it('applies deterministic sub-pixel fraction dithering (±0.0001px) to getBoundingClientRect and getClientRects', () => {
      const ctx1 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 123 });
      const ctx2 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 123 });
      const ctx3 = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 456 });

      const runRectTest = (ctx: vm.Context) => {
        return vm.runInContext(
          `(() => {
            const elem = new Element();
            const elemRect = elem.getBoundingClientRect();
            const elemRects = elem.getClientRects();
            const elemRect0 = elemRects.item(0);

            const range = new Range();
            const rangeRect = range.getBoundingClientRect();
            const rangeRects = range.getClientRects();
            const rangeRect0 = rangeRects[0];

            return {
              elemRect: elemRect.toJSON ? elemRect.toJSON() : elemRect,
              elemRect0: elemRect0.toJSON ? elemRect0.toJSON() : elemRect0,
              rangeRect: rangeRect.toJSON ? rangeRect.toJSON() : rangeRect,
              rangeRect0: rangeRect0.toJSON ? rangeRect0.toJSON() : rangeRect0,
            };
          })()`,
          ctx
        );
      };

      const res1 = runRectTest(ctx1.context);
      const res2 = runRectTest(ctx2.context);
      const res3 = runRectTest(ctx3.context);

      expect(res1).toEqual(res2);
      expect(res1.elemRect).not.toEqual(res3.elemRect);

      // Base was x=10, y=20, width=100, height=50
      expect(Math.abs(res1.elemRect.x - 10)).toBeLessThanOrEqual(0.00010001);
      expect(Math.abs(res1.elemRect.y - 20)).toBeLessThanOrEqual(0.00010001);
      expect(Math.abs(res1.elemRect.width - 100)).toBeLessThanOrEqual(0.00010001);
      expect(Math.abs(res1.elemRect.height - 50)).toBeLessThanOrEqual(0.00010001);
    });

    it('keeps DOMRectList item and method identities stable across reads', () => {
      const { context } = createMockBrowserContext({ mobile: false, logicalPlatform: 'windows', seed: 123 });

      const res = vm.runInContext(
        `(() => {
          const list = new Element().getClientRects();
          const item = list.item;
          return {
            itemStable: list.item === list.item,
            itemIsSame: item === list.item,
            ownNames: Object.getOwnPropertyNames(item),
            hasPrototype: 'prototype' in item,
            source: Function.prototype.toString.call(item),
            firstX: list.item(0).x,
          };
        })()`,
        context
      );

      expect(res.itemStable).toBe(true);
      expect(res.itemIsSame).toBe(true);
      expect(res.ownNames).toEqual(['length', 'name']);
      expect(res.hasPrototype).toBe(false);
      expect(res.source).toBe('function item() { [native code] }');
      expect(Math.abs(res.firstX - 10)).toBeLessThanOrEqual(0.00010001);
    });

    it('stands down the DOMRect hook when the kernel covers clientrects', () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
        seed: 123,
        rectsNoise: true,
        engineCovers: { rects: true },
      });

      const res = vm.runInContext(
        `(() => {
          const list = new Element().getClientRects();
          return {
            itemStable: list.item === list.item,
            first: list.item(0).toJSON(),
          };
        })()`,
        context
      );

      expect(res.itemStable).toBe(true);
      expect(res.first.x).toBe(10);
      expect(res.first.y).toBe(20);
      expect(res.first.width).toBe(100);
      expect(res.first.height).toBe(50);
    });
  });

  describe('Peripherals, Voices & Battery Coherence', () => {
    it('hooks inherited WebIDL methods on the owning prototype, not the instance', async () => {
      class BaseNavigator {
        getBattery() {
          return Promise.resolve({ charging: false, level: 0.1 });
        }
      }
      class MockNavigator extends BaseNavigator {}
      const instance = new MockNavigator();
      const context = vm.createContext({ Navigator: MockNavigator, MockNavigator, BaseNavigator, navigator: instance });
      vm.runInContext(
        buildStealthScript({ mobile: false, logicalPlatform: 'windows', seed: 42 }),
        context
      );

      const res = await vm.runInContext(
        `(async () => {
          const battery = await navigator.getBattery();
          return {
            own: Object.getOwnPropertyNames(navigator),
            baseHooked: Object.prototype.hasOwnProperty.call(BaseNavigator.prototype, 'getBattery'),
            subOwn: Object.prototype.hasOwnProperty.call(MockNavigator.prototype, 'getBattery'),
            charging: battery.charging,
            level: battery.level,
          };
        })()`,
        context
      );

      expect(res.own).toEqual([]);
      expect(res.baseHooked).toBe(true);
      expect(res.subOwn).toBe(false);
      expect(res.charging).toBe(true);
      expect(res.level).toBe(1);
    });

    it('returns realistic Windows voice pool matching profile locale', () => {
      const { context: ctxUs } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
        locale: 'en-US',
      });

      const voicesUs = vm.runInContext(
        `window.speechSynthesis.getVoices()`,
        ctxUs
      );

      expect(voicesUs.length).toBeGreaterThanOrEqual(3);
      expect(voicesUs.some((v: { name: string }) => v.name.includes('David'))).toBe(true);
      expect(voicesUs.some((v: { name: string }) => v.name.includes('Zira'))).toBe(true);
      expect(voicesUs.some((v: { name: string }) => v.name.includes('Mark'))).toBe(true);

      const { context: ctxRu } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
        locale: 'ru-RU',
      });

      const voicesRu = vm.runInContext(
        `window.speechSynthesis.getVoices()`,
        ctxRu
      );

      expect(voicesRu.some((v: { name: string }) => v.name.includes('Irina'))).toBe(true);
    });

    it('returns deterministic virtual audio/video inputs with MediaDeviceInfo', async () => {
      const { context } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
        seed: 8888,
      });

      const devices = await vm.runInContext(
        `navigator.mediaDevices.enumerateDevices()`,
        context
      );

      expect(devices.length).toBeGreaterThanOrEqual(3);
      expect(devices.some((d: { kind: string }) => d.kind === 'audioinput')).toBe(true);
      expect(devices.some((d: { kind: string }) => d.kind === 'audiooutput')).toBe(true);
      expect(devices.some((d: { kind: string }) => d.kind === 'videoinput')).toBe(true);

      for (const d of devices) {
        expect(d.deviceId).toBeDefined();
        expect(typeof d.deviceId).toBe('string');
        expect(d.deviceId.length).toBe(64); // SHA-256 hex string
      }
    });

    it('returns battery status coherent with desktop vs mobile', async () => {
      const { context: desktopCtx } = createMockBrowserContext({
        mobile: false,
        logicalPlatform: 'windows',
      });

      const desktopBattery = await vm.runInContext(
        `navigator.getBattery()`,
        desktopCtx
      );

      expect(desktopBattery.charging).toBe(true);
      expect(desktopBattery.level).toBe(1.0);
      expect(desktopBattery.chargingTime).toBe(0);

      const { context: mobileCtx } = createMockBrowserContext({
        mobile: true,
        logicalPlatform: 'android',
      });

      const mobileBattery = await vm.runInContext(
        `navigator.getBattery()`,
        mobileCtx
      );

      expect(mobileBattery.charging).toBe(false);
      expect(mobileBattery.level).toBeLessThan(1.0);
      expect(mobileBattery.chargingTime).toBe(Infinity);
    });
  });

  describe('Sub-seeds derivation helper', () => {
    it('produces distinct 32-bit unsigned integers from master seed', () => {
      const seeds1 = deriveSubSeeds(12345);
      const seeds2 = deriveSubSeeds(12345);
      const seeds3 = deriveSubSeeds(99999);

      expect(seeds1).toEqual(seeds2);
      expect(seeds1.canvas).not.toEqual(seeds3.canvas);
      expect(seeds1.webgl).not.toEqual(seeds3.webgl);
      expect(seeds1.audio).not.toEqual(seeds3.audio);
      expect(seeds1.rects).not.toEqual(seeds3.rects);

      expect(seeds1.canvas).toBeGreaterThanOrEqual(0);
      expect(seeds1.canvas).toBeLessThanOrEqual(0xffffffff);
    });
  });
});

describe('Prototype, brand-check and realm hardening', () => {
  it('matches native receiver brand checks for sync and async hooks', async () => {
    const { context } = createRealisticContext({
      mobile: false,
      logicalPlatform: 'windows',
      seed: 4242,
    });
    const res = await vm.runInContext(
      `(async () => {
        const settle = async (fn) => {
          try {
            const r = fn();
            if (r && typeof r.then === 'function') {
              try { await r; return 'resolved'; } catch (e) { return 'rejected:' + e.name + ':' + e.message; }
            }
            return 'sync-value';
          } catch (e) { return 'threw:' + e.name + ':' + e.message; }
        };
        const fakeNav = Object.create(Navigator.prototype);
        const fakeDevices = Object.create(MediaDevices.prototype);
        const fakeGpu = Object.create(GPU.prototype);
        const fakePermissions = Object.create(Permissions.prototype);
        const fakeSpeech = Object.create(SpeechSynthesis.prototype);
        return {
          getBatteryBare: await settle(() => Navigator.prototype.getBattery.call({})),
          getBatteryFake: await settle(() => Navigator.prototype.getBattery.call(fakeNav)),
          getBatteryReal: await settle(() => navigator.getBattery()),
          enumerateBare: await settle(() => MediaDevices.prototype.enumerateDevices.call({})),
          enumerateFake: await settle(() => MediaDevices.prototype.enumerateDevices.call(fakeDevices)),
          enumerateReal: await settle(() => navigator.mediaDevices.enumerateDevices()),
          adapterBare: await settle(() => GPU.prototype.requestAdapter.call({})),
          adapterFake: await settle(() => GPU.prototype.requestAdapter.call(fakeGpu)),
          adapterReal: await settle(() => navigator.gpu.requestAdapter()),
          queryBare: await settle(() => Permissions.prototype.query.call({})),
          queryFake: await settle(() => Permissions.prototype.query.call(fakePermissions)),
          queryReal: await settle(() => navigator.permissions.query({ name: 'geolocation' })),
          getVoicesBare: await settle(() => SpeechSynthesis.prototype.getVoices.call({})),
          getVoicesFake: await settle(() => SpeechSynthesis.prototype.getVoices.call(fakeSpeech)),
          getVoicesReal: await settle(() => window.speechSynthesis.getVoices()),
        };
      })()`,
      context
    );

    expect(res.getBatteryBare).toBe("rejected:TypeError:Failed to execute 'getBattery' on 'Navigator': Illegal invocation");
    expect(res.getBatteryFake).toBe("rejected:TypeError:Failed to execute 'getBattery' on 'Navigator': Illegal invocation");
    expect(res.getBatteryReal).toBe('resolved');
    expect(res.enumerateBare).toBe("rejected:TypeError:Failed to execute 'enumerateDevices' on 'MediaDevices': Illegal invocation");
    expect(res.enumerateFake).toBe("rejected:TypeError:Failed to execute 'enumerateDevices' on 'MediaDevices': Illegal invocation");
    expect(res.enumerateReal).toBe('resolved');
    expect(res.adapterBare).toBe("rejected:TypeError:Failed to execute 'requestAdapter' on 'GPU': Illegal invocation");
    expect(res.adapterFake).toBe("rejected:TypeError:Failed to execute 'requestAdapter' on 'GPU': Illegal invocation");
    expect(res.adapterReal).toBe('resolved');
    expect(res.queryBare).toBe("rejected:TypeError:Failed to execute 'query' on 'Permissions': Illegal invocation");
    expect(res.queryFake).toBe("rejected:TypeError:Failed to execute 'query' on 'Permissions': Illegal invocation");
    expect(res.queryReal).toBe('resolved');
    expect(res.getVoicesBare).toBe('threw:TypeError:Illegal invocation');
    expect(res.getVoicesFake).toBe('threw:TypeError:Illegal invocation');
    expect(res.getVoicesReal).toBe('sync-value');
  });

  it('builds virtual WebIDL instances with prototype getters and zero own properties', async () => {
    const { context } = createRealisticContext({
      mobile: false,
      logicalPlatform: 'windows',
      seed: 4242,
    });
    const res = await vm.runInContext(
      `(async () => {
        const ownOf = (v) => Object.getOwnPropertyNames(v);
        const getterThrows = (proto, prop) => {
          try { Object.getOwnPropertyDescriptor(proto, prop).get.call({}); return false; }
          catch (e) { return e.name === 'TypeError'; }
        };
        const ua = navigator.userAgentData;
        const high = await ua.getHighEntropyValues(['architecture']);
        const uaJson = ua.toJSON();
        const battery = await navigator.getBattery();
        const devices = await navigator.mediaDevices.enumerateDevices();
        const voices = window.speechSynthesis.getVoices();
        let batteryEvents = true;
        try {
          battery.addEventListener('levelchange', function () {});
          battery.dispatchEvent({ type: 'levelchange' });
          battery.removeEventListener('levelchange', function () {});
        } catch (e) { batteryEvents = false; }
        return {
          ua: {
            own: ownOf(ua),
            proto: Object.getPrototypeOf(ua) === NavigatorUAData.prototype,
            inst: ua instanceof NavigatorUAData,
            tag: Object.prototype.toString.call(ua),
            brands: Array.isArray(ua.brands),
            mobile: ua.mobile,
            platformType: typeof ua.platform,
            highArch: typeof high.architecture,
            jsonPlatform: uaJson.platform,
            getterThrows: getterThrows(NavigatorUAData.prototype, 'brands'),
          },
          battery: {
            own: ownOf(battery),
            proto: Object.getPrototypeOf(battery) === BatteryManager.prototype,
            inst: battery instanceof BatteryManager,
            tag: Object.prototype.toString.call(battery),
            level: battery.level,
            charging: battery.charging,
            events: batteryEvents,
            getterThrows: getterThrows(BatteryManager.prototype, 'level'),
          },
          device: {
            own: ownOf(devices[0]),
            proto: Object.getPrototypeOf(devices[0]) === MediaDeviceInfo.prototype,
            inst: devices[0] instanceof MediaDeviceInfo,
            tag: Object.prototype.toString.call(devices[0]),
            kindType: typeof devices[0].kind,
            json: devices[0].toJSON(),
            getterThrows: getterThrows(MediaDeviceInfo.prototype, 'deviceId'),
          },
          voice: {
            own: ownOf(voices[0]),
            proto: Object.getPrototypeOf(voices[0]) === SpeechSynthesisVoice.prototype,
            inst: voices[0] instanceof SpeechSynthesisVoice,
            tag: Object.prototype.toString.call(voices[0]),
            nameType: typeof voices[0].name,
            getterThrows: getterThrows(SpeechSynthesisVoice.prototype, 'name'),
          },
          voicesCount: voices.length,
          devicesCount: devices.length,
        };
      })()`,
      context
    );

    expect(res.ua).toMatchObject({
      own: [],
      proto: true,
      inst: true,
      tag: '[object NavigatorUAData]',
      brands: true,
      mobile: false,
      platformType: 'string',
      highArch: 'string',
      getterThrows: true,
    });
    expect(res.ua.jsonPlatform).toBeTypeOf('string');
    expect(res.battery).toMatchObject({
      own: [],
      proto: true,
      inst: true,
      tag: '[object BatteryManager]',
      level: 1,
      charging: true,
      events: true,
      getterThrows: true,
    });
    expect(res.device).toMatchObject({
      own: [],
      proto: true,
      inst: true,
      tag: '[object MediaDeviceInfo]',
      kindType: 'string',
      getterThrows: true,
    });
    expect(res.device.json).toHaveProperty('deviceId');
    expect(res.voice).toMatchObject({
      own: [],
      proto: true,
      inst: true,
      tag: '[object SpeechSynthesisVoice]',
      nameType: 'string',
      getterThrows: true,
    });
    expect(res.voicesCount).toBeGreaterThan(0);
    expect(res.devicesCount).toBeGreaterThanOrEqual(3);
  });

  it('patches a fresh iframe realm synchronously when contentWindow is read', () => {
    const iframeCtx = vm.createContext({});
    const realm = vm.runInContext('({ Function, Object, Proxy })', iframeCtx) as {
      Function: FunctionConstructor;
      Object: ObjectConstructor;
      Proxy: ProxyConstructor;
    };
    class MockFrameElement {
      private _win: unknown;
      constructor(win: unknown) { this._win = win; }
      get contentWindow(): unknown { return this._win; }
    }
    const frameWindow = { Function: realm.Function, Object: realm.Object, Proxy: realm.Proxy };
    const { context } = createMockBrowserContext(
      { mobile: false, logicalPlatform: 'windows', seed: 2023 },
      { HTMLIFrameElement: MockFrameElement, __frameWindow: frameWindow }
    );

    const res = vm.runInContext(
      `(() => {
        const el = new HTMLIFrameElement(__frameWindow);
        const win = el.contentWindow;
        const fn = CanvasRenderingContext2D.prototype.getImageData;
        const freshToString = win.Function.prototype.toString;
        const d = win.Object.getOwnPropertyDescriptor(win.Function.prototype, 'toString');
        return {
          source: freshToString.call(fn),
          toStringSource: freshToString.call(Function.prototype.toString),
          own: Object.getOwnPropertyNames(fn),
          realmProto: Object.getPrototypeOf(win.Function.prototype.toString) === win.Function.prototype,
          desc: { w: d.writable, e: d.enumerable, c: d.configurable },
          frameGetterSource: Function.prototype.toString.call(Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow').get),
        };
      })()`,
      context
    );

    expect(res.source).toBe('function getImageData() { [native code] }');
    expect(res.toStringSource).toBe('function toString() { [native code] }');
    expect(res.own).toEqual(['length', 'name']);
    expect(res.realmProto).toBe(true);
    expect(res.desc).toEqual({ w: true, e: false, c: true });
    expect(res.frameGetterSource).toBe('function get contentWindow() { [native code] }');
  });
});
