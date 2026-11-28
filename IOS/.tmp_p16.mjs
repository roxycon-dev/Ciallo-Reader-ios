import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/platform/ios-native/pdfRender.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  'export class NativePdfRender implements PdfRenderPort {',
  '  private readonly native: ReaderPdfNative;',
  '',
  '  constructor(native?: ReaderPdfNative) {',
  "    this.native = native ?? nonThenablePlugin(registerPlugin<ReaderPdfNative>('ReaderPdf'));",
  '  }',
].join(eol);
if (!s.includes(before)) throw new Error('constructor anchor missing');

const after = [
  'export class NativePdfRender implements PdfRenderPort {',
  '  private readonly injected: ReaderPdfNative | null;',
  '  private cached: ReaderPdfNative | null = null;',
  '',
  '  constructor(native?: ReaderPdfNative) {',
  '    this.injected = native ?? null;',
  '  }',
  '',
  '  /**',
  '   * **惰性**求值 `registerPlugin`。',
  '   *',
  '   * 为什么不能在构造期注册：`createIosNativePlatform()` 会在模块装载时构造整个 bundle，',
  '   * 而 `registerPlugin` 在测试环境里是 mock（只接受白名单内的插件名）—— 构造期调用会让',
  '   * 「只是想拿 TTS 引擎」的用例直接炸在无关的 `ReaderPdf` 上（本轮实测 12 个用例红）。',
  '   * 本工程其它原生端口（`createNativeAppInfoPort` / `statusBarPort` / `hapticsPort`）',
  '   * 都是「用时才碰插件」的同一惯例。',
  '   */',
  '  private get native(): ReaderPdfNative {',
  '    if (this.injected !== null) return this.injected;',
  '    if (this.cached === null) {',
  "      this.cached = nonThenablePlugin(registerPlugin<ReaderPdfNative>('ReaderPdf'));",
  '    }',
  '    return this.cached;',
  '  }',
].join(eol);
s = s.replace(before, after);
writeFileSync(f, s, 'utf8');
console.log('lazy plugin done');
