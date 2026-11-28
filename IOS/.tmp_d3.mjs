import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/unit/transferProtocol.test.ts';
const s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  'class ByteQueue {',
  '  private bytes = new Uint8Array(0);',
  '  private ended = false;',
  '  private wake: (() => void) | undefined;',
  '  push(bytes: Uint8Array) { const joined = new Uint8Array(this.bytes.length + bytes.length); joined.set(this.bytes); joined.set(bytes, this.bytes.length); this.bytes = joined; this.wake?.(); }',
  '  close() { this.ended = true; this.wake?.(); }',
  '  async read(maximum: number, fragment: number): Promise<Uint8Array | null> {',
  '    while (this.bytes.length === 0 && !this.ended) await new Promise<void>((resolve) => { this.wake = resolve; });',
  '    if (!this.bytes.length) return null;',
  '    const size = Math.min(maximum, fragment, this.bytes.length), result = this.bytes.slice(0, size);',
  '    this.bytes = this.bytes.slice(size); return result;',
  '  }',
  '}',
].join(eol);

if (!s.includes(before)) throw new Error('ByteQueue anchor missing');

const after = [
  'class ByteQueue {',
  '  private bytes = new Uint8Array(0);',
  '  private ended = false;',
  '  /**',
  '   * 等待中的读取者。',
  '   *',
  '   * ⚠️ 必须是**集合**而不是单个 `wake` 回调。上一版只存一个（`this.wake = resolve`）：',
  '   * 先后两次 `read()` 挂起时，后者会覆盖前者，前者的 Promise 永远不会 resolve ——',
  '   * 表现就是「单独跑这个用例 1.6s 通过、整个文件一起跑 20s 超时」（前序用例遗留的',
  '   * 挂起读取把唤醒通道占住）。这是**测试脚手架的缺陷**，不是被测实现的缺陷。',
  '   */',
  '  private readonly waiters = new Set<() => void>();',
  '  push(bytes: Uint8Array) {',
  '    const joined = new Uint8Array(this.bytes.length + bytes.length);',
  '    joined.set(this.bytes);',
  '    joined.set(bytes, this.bytes.length);',
  '    this.bytes = joined;',
  '    this.release();',
  '  }',
  '  close() { this.ended = true; this.release(); }',
  '  /** 唤醒**全部**等待者：它们会各自重新检查 `bytes.length` / `ended` 再决定继续或返回。 */',
  '  private release() {',
  '    const pending = [...this.waiters];',
  '    this.waiters.clear();',
  '    for (const resolve of pending) resolve();',
  '  }',
  '  async read(maximum: number, fragment: number): Promise<Uint8Array | null> {',
  '    while (this.bytes.length === 0 && !this.ended) {',
  '      await new Promise<void>((resolve) => {',
  '        this.waiters.add(resolve);',
  '      });',
  '    }',
  '    if (!this.bytes.length) return null;',
  '    const size = Math.min(maximum, fragment, this.bytes.length), result = this.bytes.slice(0, size);',
  '    this.bytes = this.bytes.slice(size);',
  '    return result;',
  '  }',
  '}',
].join(eol);

writeFileSync(f, s.replace(before, after), 'utf8');
console.log('ByteQueue fixed');
