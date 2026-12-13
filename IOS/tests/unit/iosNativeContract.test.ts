/**
 * iosNativeContract.test.ts
 *
 * **JS ↔ Swift 的契约诚实性**（不只是「方法名存不存在」）。
 *
 * 姊妹门禁 `nativePluginRegistry.reachability.test.ts` 只回答一件事：TS 里写出的**方法名**
 * 在 Swift 的 `pluginMethods` / `@objc func` 里存在。本文件回答它没覆盖的四问：
 *
 *   ① **参数名**：TS 声明的每个参数键，Swift 是否真的 `call.getString/getBool/…` 读？
 *      反方向同样查 —— Swift 读的键 TS 必须声明（少声明 = 原生读到 nil = 静默走默认值）；
 *   ② **参数顺序**：Swift 的读取顺序与 TS 的声明顺序一致（例外必须逐条登记 + 写明理由）；
 *   ③ **resolve 载荷形状**：Swift `call.resolve([...])` 里出现的键 TS 声明了没有？TS 声明的
 *      键 Swift 真的会给出吗（“想象的字段”）？
 *   ④ **错误路径**：Swift 里每一处 `reject(` 都是一条会 reject 的 Promise；把每个方法的
 *      reject 数量钉成常量，Swift 改了错误面（新增/删掉一条 reject）必须显式更新这里，
 *      而不是让调用点继续 `catch { return 默认值 }`。
 *
 * 数据来源全部是**源码文本**（Swift 插件 + TS 声明），不手抄：表是解析出来的，断言是循环
 * 跑的 —— 新增一个 TS 方法、改一个参数名，都会自动进表。
 *
 * 为什么必须抓这些（实测，不是推测）：`registerPlugin` 返回的是 Proxy，任意属性名都是函数
 * （见 `src/platform/ios-native/pluginContract.ts:1-31`），所以**参数名写错**在 Capacitor 里
 * 既不报错也不警告：Swift 的 `call.getString("fileName")` 拿到 nil，方法要么在 `guard` 里
 * reject（看起来“功能坏了”），要么用默认值继续跑（看起来“功能正常但行为怪”）——
 * 两种都不是编译期能发现的。
 *
 * 已知缺口（插件整体不存在 / 方法只声明不调用 / 载荷无法从源码直读）不静默放过，而是钉成
 * 常量表；表与实测不一致（补了实现却没更新文档 / 出现了新缺口）测试就红。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { NativeByteHttpTransport, type ByteHttpNative } from '@platform/ios-native/nativeByteHttpTransport';
import { NativeBackgroundDownloads } from '@platform/ios-native/nativeBackgroundDownloads';
import { NativePdfRender } from '@platform/ios-native/pdfRender';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SWIFT_PLUGIN_DIR = path.join(ROOT, 'ios', 'App', 'App', 'Plugins');
const TS_DIR = path.join(ROOT, 'src', 'platform', 'ios-native');
/**
 * 目录外唯一的自写插件调用点：`ReaderDocuments.shareFile`（该方法的**只有**这一个调用方）。
 * 不纳入语料，那条契约就没有任何 TS 声明可比。
 */
const EXTRA_TS = [path.join(ROOT, 'src', 'platform', 'bookSharing.ts')];
/**
 * TS 参数/载荷里跨文件引用的类型（`TransferPeer`、`TtsSpeakOptions` …）。
 * 只索引这些目录，避免把整个 `src/` 读进语料。
 */
const TS_TYPE_DIRS = [path.join(ROOT, 'src', 'platform'), path.join(ROOT, 'src', 'core', 'transfer')];

const rel = (file: string): string => path.relative(ROOT, file).replace(/\\/g, '/');

/* ══════════════════════════════════════════════════════════════════════════════
 * 文本扫描小工具（跳过注释 / 字符串，按括号配平）
 * ════════════════════════════════════════════════════════════════════════════ */

/** `index` 指向引号；返回闭引号下标（未闭合则返回末尾）。 */
function skipQuoted(source: string, index: number): number {
  const quote = source[index]!;
  let i = index + 1;
  while (i < source.length) {
    const char = source[i];
    if (char === '\\') {
      i += 2;
      continue;
    }
    if (char === quote) return i;
    i += 1;
  }
  return source.length - 1;
}

/** 跳过 `//` 行注释 / `/* *\/` 块注释；不是注释起点就原样返回。 */
function skipComment(source: string, index: number): number {
  if (source.startsWith('//', index)) {
    const end = source.indexOf('\n', index);
    return end < 0 ? source.length : end;
  }
  if (source.startsWith('/*', index)) {
    const end = source.indexOf('*/', index + 2);
    return end < 0 ? source.length : end + 2;
  }
  return index;
}

/** `open` 指向 `{` / `[` / `(`；返回 [内部文本, 闭括号下标]。 */
function balanced(source: string, open: number): [body: string, close: number] {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const skippedComment = skipComment(source, index);
    if (skippedComment !== index) {
      index = skippedComment - 1;
      continue;
    }
    const char = source[index];
    if (char === '"' || char === "'" || char === '`') {
      index = skipQuoted(source, index);
      continue;
    }
    if (char === '{' || char === '[' || char === '(') depth += 1;
    else if (char === '}' || char === ']' || char === ')') {
      depth -= 1;
      if (depth === 0) return [source.slice(open + 1, index), index];
    }
  }
  return [source.slice(open + 1), source.length];
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split(/\r?\n/).length;
}

/** 前一个「有意义」的字符（跳过空白）。调用方传入的是**已抹掉注释**的文本。 */
function previousMeaningful(source: string, index: number): string {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    if (/\s/.test(source[cursor]!)) continue;
    return source[cursor]!;
  }
  return '';
}

/** 把注释替换成等长空白：后续扫描不必再关心注释，下标也不会错位。 */
export function maskComments(source: string): string {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const skipped = skipComment(source, index);
    if (skipped !== index) {
      out += ' '.repeat(skipped - index);
      index = skipped;
      continue;
    }
    const char = source[index]!;
    if (char === '"' || char === "'" || char === '`') {
      const end = skipQuoted(source, index);
      out += source.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

/**
 * Swift 字典字面量 `["a": …, "b": …]` 的**第一层**键。
 *
 * 只看「前一个有意义的字符是 `[` / `,`」的字符串，否则三元表达式里的
 * `… ? "directory" : "file"` 会把 `directory` 当成键（实测会）。
 */
export function quotedKeys(rawBody: string): string[] {
  const body = maskComments(rawBody);
  const keys: string[] = [];
  let depth = 0;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === '"' || char === "'" || char === '`') {
      const end = skipQuoted(body, index);
      // 键必须紧跟着 `[` / `,`（或就是字面量的第一个键，此时前一个字符是空）。
      const previous = previousMeaningful(body, index);
      if (depth === 0 && (previous === '' || /^[[,]$/.test(previous))) {
        let look = end + 1;
        while (look < body.length && /\s/.test(body[look]!)) look += 1;
        if (body[look] === ':') keys.push(body.slice(index + 1, end));
      }
      index = end;
      continue;
    }
    if (char === '{' || char === '[' || char === '(') depth += 1;
    else if (char === '}' || char === ']' || char === ')') depth -= 1;
  }
  return [...new Set(keys)];
}

/** TS 对象类型 `{ a: X; b?: Y }` 的**第一层属性**键（不含方法成员）。 */
export function propertyKeys(rawBody: string): string[] {
  // `readonly id: string` 的修饰符不是成员名，注释也不是成员：先抹掉再扫。
  const body = maskComments(rawBody).replace(/\breadonly\s+/g, '');
  const keys: string[] = [];
  let depth = 0;
  let index = 0;
  while (index < body.length) {
    const char = body[index]!;
    if (char === '"' || char === "'" || char === '`') {
      index = skipQuoted(body, index) + 1;
      continue;
    }
    if (char === '{' || char === '[' || char === '(') {
      depth += 1;
      index += 1;
      continue;
    }
    if (char === '}' || char === ']' || char === ')') {
      depth -= 1;
      index += 1;
      continue;
    }
    if (depth === 0 && /[A-Za-z_$]/.test(char)) {
      let end = index + 1;
      while (end < body.length && /[\w$]/.test(body[end]!)) end += 1;
      const name = body.slice(index, end);
      let look = end;
      while (look < body.length && /\s/.test(body[look]!)) look += 1;
      if (body[look] === '?') {
        look += 1;
        while (look < body.length && /\s/.test(body[look]!)) look += 1;
      }
      const boundary = /[{;,]$/.test(previousMeaningful(body, index)) || previousMeaningful(body, index) === '';
      if (boundary && body[look] === ':') keys.push(name);
      index = end;
      continue;
    }
    index += 1;
  }
  return [...new Set(keys)];
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Swift 侧：方法 → 读到的参数键 / resolve 的载荷键 / reject 次数
 * ════════════════════════════════════════════════════════════════════════════ */

export interface SwiftArg {
  readonly key: string;
  readonly line: number;
}

export interface SwiftContract {
  readonly jsName: string;
  readonly className: string;
  readonly file: string;
  readonly method: string;
  readonly line: number;
  /** `call.getX("key")` 与方法内调用的私有 helper 读到的键，按出现顺序（去重）。 */
  readonly args: readonly SwiftArg[];
  /** `pluginMethods` 里登记了。 */
  readonly registered: boolean;
  /** `@objc func method(_ call: CAPPluginCall)` 落地了。 */
  readonly implemented: boolean;
  /** 方法体里 `reject(` 的次数 —— 每条都是一个会 reject 的 Promise。 */
  readonly rejects: number;
  /**
   * 载荷：
   *  · `'literal'` —— 键集合是**完整**的（字面量 resolve，或方法自己 `return [""]`）；
   *  · `'mixed'` —— 既有字面量又有 `call.resolve(<表达式>)`，只能保证字面量键 ⊆ 真实键；
   *  · `'opaque'` —— 一次都看不见（载荷在私有 helper / 另一个类型里构造），
   *    必须靠 `OPAQUE_PAYLOADS` 逐条钉。
   */
  readonly payload: 'literal' | 'mixed' | 'opaque';
  readonly payloadKeys: readonly string[];
}

const SWIFT_CLASS_RE =
  /(^|\n)[ \t]*(?:@objc\([^)]*\)\s*)?(?:public\s+|final\s+|open\s+|internal\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
const SWIFT_METHOD_RE = /@objc\s+func\s+([A-Za-z_]\w*)\s*\(\s*_\s*call\s*:\s*CAPPluginCall\s*\)\s*\{/g;
const SWIFT_HELPER_RE =
  /(^|\n)[ \t]*(?:private\s+|fileprivate\s+)?func\s+([A-Za-z_]\w*)\s*\(\s*(?:_\s+)?call\s*:\s*CAPPluginCall[^)]*\)[^{]*\{/g;
const SWIFT_GET_RE =
  /call\.get(?:String|Bool|Int|Double|Float|Array|Object|ObjectArray|StringArray|IntArray|DoubleArray)\(\s*"([^"]+)"/g;
const SWIFT_HELPER_CALL_RE = /\b([A-Za-z_]\w*)\s*\(\s*call\s*[,)]/g;
const SWIFT_RESOLVE_RE = /call\.resolve\s*\(/g;

/** 类里的私有 helper（`id(_ call:)` / `key(_ call:)` / `model(_ call:)` …）读了哪些键。 */
function swiftHelpers(classBody: string): Map<string, string[]> {
  const helpers = new Map<string, string[]>();
  for (const match of classBody.matchAll(SWIFT_HELPER_RE)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const [body] = balanced(classBody, open);
    const keys = [...new Set([...body.matchAll(SWIFT_GET_RE)].map((entry) => entry[1]!))];
    helpers.set(match[2]!, keys);
  }
  return helpers;
}

/** 解析一个 Swift 文件里的全部 `CAPPlugin` 子类契约。 */
export function parseSwiftContracts(source: string, file: string): SwiftContract[] {
  const out: SwiftContract[] = [];
  for (const match of source.matchAll(SWIFT_CLASS_RE)) {
    const [, , className, inherits] = match;
    if (!/\bCAPPlugin\b/.test(inherits ?? '')) continue;
    const open = (match.index ?? 0) + match[0].length - 1;
    const [classBody] = balanced(source, open);
    const jsName = /(?:public\s+)?let\s+jsName\s*=\s*"([^"]+)"/.exec(classBody)?.[1];
    if (jsName === undefined) continue;
    const registered = new Set<string>();
    for (const method of classBody.matchAll(/CAPPluginMethod\s*\(\s*name:\s*"([^"]+)"/g)) {
      registered.add(method[1]!);
    }
    const helpers = swiftHelpers(classBody);
    const classStart = (match.index ?? 0) + match[0].length;
    for (const method of classBody.matchAll(SWIFT_METHOD_RE)) {
      const name = method[1]!;
      const bodyOpen = classStart + (method.index ?? 0) + method[0].length - 1;
      const [body, bodyClose] = balanced(source, bodyOpen);
      const bodyStart = bodyOpen + 1;
      const methodLine = lineOf(source, bodyStart);

      // 参数键：`call.getX("k")` 与 `helper(call)` 按源码顺序合并。
      const events: { offset: number; keys: string[] }[] = [];
      for (const arg of body.matchAll(SWIFT_GET_RE)) events.push({ offset: arg.index ?? 0, keys: [arg[1]!] });
      for (const call of body.matchAll(SWIFT_HELPER_CALL_RE)) {
        const keys = helpers.get(call[1]!);
        if (keys !== undefined && keys.length > 0) events.push({ offset: call.index ?? 0, keys });
      }
      events.sort((left, right) => left.offset - right.offset);
      const args: SwiftArg[] = [];
      const seen = new Set<string>();
      for (const event of events) {
        for (const key of event.keys) {
          if (seen.has(key)) continue;
          seen.add(key);
          args.push({ key, line: methodLine + body.slice(0, event.offset).split('\n').length - 1 });
        }
      }

      // 载荷键：字面量 resolve 直接读；看不见时退回方法体里的 `return [ … ]`。
      const payloadKeys: string[] = [];
      let resolves = 0;
      let dynamicResolve = false;
      let sawReturnArray = false;
      for (const resolve of body.matchAll(SWIFT_RESOLVE_RE)) {
        resolves += 1;
        const parenIndex = (resolve.index ?? 0) + resolve[0].length - 1;
        const [inner] = balanced(body, parenIndex);
        const trimmed = inner.trimStart();
        const innerOffset = parenIndex + 1 + (inner.length - trimmed.length);
        if (trimmed.length === 0) continue; // `call.resolve()`
        if (trimmed.startsWith('[')) {
          payloadKeys.push(...quotedKeys(balanced(body, innerOffset)[0]));
          continue;
        }
        dynamicResolve = true;
      }
      if (payloadKeys.length === 0) {
        // `perform(call) { … return ["k": v] }` 形态（`ReaderMangaModels`）：载荷是闭包里的
        // 字面量 `return`，不是 `call.resolve([...])`。
        for (const returned of body.matchAll(/return\s*\[/g)) {
          sawReturnArray = true;
          const bracket = (returned.index ?? 0) + returned[0].length - 1;
          payloadKeys.push(...quotedKeys(balanced(body, bracket)[0]));
        }
      }
      const payload: SwiftContract['payload'] =
        payloadKeys.length === 0 && !sawReturnArray && (dynamicResolve || resolves === 0)
          ? 'opaque'
          : dynamicResolve
            ? 'mixed'
            : 'literal';
      out.push({
        jsName,
        className: className!,
        file,
        method: name,
        line: methodLine,
        args,
        registered: registered.has(name),
        implemented: bodyClose > bodyOpen,
        rejects: (body.match(/\.reject\s*\(/g) ?? []).length,
        payload,
        payloadKeys: [...new Set(payloadKeys)],
      });
    }
  }
  return out;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * TS 侧：`registerPlugin<T>('Js')` → T 的每个方法 → 参数键 / 载荷键
 * ════════════════════════════════════════════════════════════════════════════ */

export interface TsContract {
  readonly plugin: string;
  readonly method: string;
  readonly file: string;
  readonly line: number;
  /** 参数对象类型的**第一层**键（按声明顺序）。 */
  readonly args: readonly string[];
  readonly payload: 'object' | 'void' | 'unknown';
  readonly payloadKeys: readonly string[];
}

interface Declaration {
  readonly kind: 'interface' | 'alias';
  readonly body: string;
  readonly start: number;
  readonly file: string;
  readonly source: string;
}

/**
 * 类型索引：**按文件** + `import` 解析。
 *
 * 不能用「全局同名先到先得」：`TransferPeer` 在 `transferModels.ts`（Android 模型，9 个字段）
 * 与 `transferSession.ts`（`{id,name}`）里各有一份，先到先得会把参数集合判错。
 */
interface TypeIndex {
  readonly local: Map<string, Map<string, Declaration>>;
  readonly imports: Map<string, Map<string, string>>;
  readonly global: Map<string, Declaration[]>;
}

function newTypeIndex(): TypeIndex {
  return { local: new Map(), imports: new Map(), global: new Map() };
}

const TS_IMPORT_RE = /\bimport\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*'([^']+)'/g;
const TS_INTERFACE_RE = /interface\s+([A-Za-z_$][\w$]*)(?:\s*extends\s+[^{]+)?\s*\{/g;
const TS_ALIAS_RE = /(^|\n)[ \t]*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/g;
const TS_REGISTER_RE = /(?:registerPlugin|register)\s*<([\s\S]{0,2000}?)>\s*\(\s*'([^']+)'\s*\)/g;
/** 接口体里的方法签名（行首起，允许泛型参数）。 */
const TS_METHOD_RE = /(?:^|[;{}])[ \t]*(?:readonly[ \t]+)?([A-Za-z_$][\w$]*)[ \t]*\??[ \t]*(?:<[^>()]*>)?[ \t]*\(/gm;

/** `@core/x` / `@platform/x` / 相对路径 → 仓库内 `.ts` 路径（解析不到返回 null）。 */
function resolveModulePath(fromFile: string, specifier: string): string | null {
  const aliases: Record<string, string> = { '@core': 'src/core', '@platform': 'src/platform', '@ui': 'src/ui', '@': 'src' };
  let base: string;
  if (specifier.startsWith('.')) base = path.posix.join(path.posix.dirname(rel(fromFile)), specifier);
  else {
    const prefix = Object.keys(aliases).find((alias) => specifier === alias || specifier.startsWith(`${alias}/`));
    if (prefix === undefined) return null;
    base = path.posix.join(aliases[prefix]!, specifier.slice(prefix.length));
  }
  return `${base}.ts`;
}

function indexFile(index: TypeIndex, file: string, source: string): void {
  if (index.local.has(file)) return; // 重复装载会让全局索引出现重复条目
  const local = new Map<string, Declaration>();
  index.local.set(file, local);
  collectDeclarationsInto(source, file, local, index.global);
  const imports = new Map<string, string>();
  for (const match of source.matchAll(TS_IMPORT_RE)) {
    const modulePath = resolveModulePath(file, match[2]!);
    if (modulePath === null) continue;
    for (const part of match[1]!.split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) imports.set(name, modulePath);
    }
  }
  index.imports.set(file, imports);
}

/** 在 `file` 的上下文里解析类型名（本地 → import → 全局唯一同名）。 */
function resolveType(index: TypeIndex, name: string, file: string): Declaration | undefined {
  const local = index.local.get(file)?.get(name);
  if (local !== undefined) return local;
  const imported = index.imports.get(file)?.get(name);
  if (imported !== undefined) {
    const target = index.local.get(imported)?.get(name);
    if (target !== undefined) return target;
  }
  const candidates = index.global.get(name);
  return candidates !== undefined && candidates.length === 1 ? candidates[0] : undefined;
}

function collectDeclarationsInto(
  source: string,
  file: string,
  local: Map<string, Declaration>,
  global: Map<string, Declaration[]>,
): void {
  const record = (name: string, declaration: Declaration): void => {
    if (!local.has(name)) local.set(name, declaration);
    const list = global.get(name) ?? [];
    list.push(declaration);
    global.set(name, list);
  };
  for (const match of source.matchAll(TS_INTERFACE_RE)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const [body] = balanced(source, open);
    record(match[1]!, { kind: 'interface', body, start: open + 1, file, source });
  }
  for (const match of source.matchAll(TS_ALIAS_RE)) {
    const start = (match.index ?? 0) + match[0].length;
    let depth = 0;
    let end = start;
    for (; end < source.length; end += 1) {
      const char = source[end]!;
      if (char === '{' || char === '[' || char === '(') depth += 1;
      else if (char === '}' || char === ']' || char === ')') depth -= 1;
      else if (char === ';' && depth === 0) break;
    }
    record(match[2]!, { kind: 'alias', body: source.slice(start, end), start, file, source });
  }
}

/** 顶层按分隔符切分（跳过括号 / 字符串 / 注释）。 */
export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (let index = 0; index < text.length; index += 1) {
    const skippedComment = skipComment(text, index);
    if (skippedComment !== index) {
      index = skippedComment - 1;
      continue;
    }
    const char = text[index]!;
    if (char === '"' || char === "'" || char === '`') {
      index = skipQuoted(text, index);
      continue;
    }
    if (char === '{' || char === '[' || char === '(' || char === '<') depth += 1;
    else if (char === '}' || char === ']' || char === ')' || char === '>') depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(last, index));
      last = index + 1;
    }
  }
  parts.push(text.slice(last));
  return parts.filter((part) => part.trim().length > 0);
}

type PayloadShape = { kind: 'object' | 'void' | 'unknown'; keys: string[] };

/**
 * 类型文本 → 键集合。`Promise<…>` / `X[]` / `A | B` / `A & B` / 命名类型都解开。
 *
 * 先切 `|` / `&` 再看 `{`：`{ text: string } & TtsSpeakOptions` 的两个分支都要算进来。
 */
function objectShapeOf(typeText: string, index: TypeIndex, file: string, depth = 0): PayloadShape {
  if (depth > 6) return { kind: 'unknown', keys: [] };
  let text = typeText.trim().replace(/[;,]$/, '');
  const promised = /^Promise<([\s\S]*)>$/.exec(text);
  if (promised !== null) text = promised[1]!.trim();
  if (text === 'void') return { kind: 'void', keys: [] };
  if (text.length === 0) return { kind: 'unknown', keys: [] };
  for (const separator of ['|', '&'] as const) {
    const branches = splitTopLevel(text, separator);
    if (branches.length > 1) {
      const keys = new Set<string>();
      let kind: 'object' | 'void' | 'unknown' = 'object';
      for (const branch of branches) {
        const resolved = objectShapeOf(branch, index, file, depth + 1);
        if (resolved.kind === 'void') kind = 'void';
        else if (resolved.kind === 'unknown') kind = 'unknown';
        for (const key of resolved.keys) keys.add(key);
      }
      return { kind, keys: [...keys] };
    }
  }
  if (text.startsWith('{')) {
    const [, close] = balanced(text, 0);
    return { kind: 'object', keys: propertyKeys(text.slice(1, close)) };
  }
  const named = /^([A-Za-z_$][\w$]*)(?:\[\])?$/.exec(text);
  if (named === null) return { kind: 'unknown', keys: [] };
  const declaration = resolveType(index, named[1]!, file);
  if (declaration === undefined) return { kind: 'unknown', keys: [] };
  if (declaration.kind === 'interface') return { kind: 'object', keys: propertyKeys(declaration.body) };
  return objectShapeOf(declaration.body, index, declaration.file, depth + 1);
}

interface TsMember {
  readonly name: string;
  readonly line: number;
  readonly args: string[];
  readonly payload: 'object' | 'void' | 'unknown';
  readonly payloadKeys: string[];
}

/** 参数表 `options: { a: X } & Extra` → 第一层键（按声明顺序）。 */
function argsOf(params: string, index: TypeIndex, file: string): string[] {
  const keys: string[] = [];
  for (const param of splitTopLevel(params, ',')) {
    const colon = param.indexOf(':');
    if (colon < 0) continue;
    keys.push(...objectShapeOf(param.slice(colon + 1), index, file).keys);
  }
  return [...new Set(keys)];
}

/** 一个接口 / 类型字面量体 → 方法签名。`offset` 是 `body` 在 `source` 里的起点。 */
function membersOf(body: string, offset: number, source: string, index: TypeIndex, file: string): TsMember[] {
  const members: TsMember[] = [];
  for (const match of body.matchAll(TS_METHOD_RE)) {
    const name = match[1]!;
    const parenIndex = offset + (match.index ?? 0) + match[0].length - 1;
    const [params, parenClose] = balanced(source, parenIndex);
    let cursor = parenClose + 1;
    while (cursor < source.length && /\s/.test(source[cursor]!)) cursor += 1;
    let returnText = '';
    if (source[cursor] === ':') {
      let depth = 0;
      const start = cursor + 1;
      for (; cursor < source.length; cursor += 1) {
        const char = source[cursor]!;
        if (char === '"' || char === "'" || char === '`') {
          cursor = skipQuoted(source, cursor);
          continue;
        }
        if (char === '{' || char === '[' || char === '(' || char === '<') depth += 1;
        else if (char === '}' || char === ']' || char === ')' || char === '>') {
          // 走到外层声明的闭合括号 = 这个成员结束了（内联类型字面量就靠这条）。
          if (depth === 0) break;
          depth -= 1;
        } else if ((char === ';' || char === '\n') && depth === 0) break;
      }
      returnText = source.slice(start, cursor);
    }
    const payload = objectShapeOf(returnText, index, file);
    members.push({
      name,
      line: lineOf(source, parenIndex),
      args: argsOf(params, index, file),
      payload: payload.kind,
      payloadKeys: payload.keys,
    });
  }
  return members;
}

/** 单文件入口：语料装载与负例共用。`index` 为空时会就地建一个（负例的常见用法）。 */
export function parseTsContracts(source: string, file: string, index: TypeIndex = newTypeIndex()): TsContract[] {
  indexFile(index, file, source);
  const out: TsContract[] = [];
  for (const site of source.matchAll(TS_REGISTER_RE)) {
    const typeArg = site[1]!;
    const plugin = site[2]!;
    const typeArgStart = (site.index ?? 0) + site[0].indexOf(typeArg);
    const inline = typeArg.trim().startsWith('{');
    const members: TsMember[] = [];
    if (inline) {
      const open = typeArg.indexOf('{');
      const [inner] = balanced(typeArg, open);
      members.push(...membersOf(inner, typeArgStart + open + 1, source, index, file));
    } else {
      for (const name of typeArg.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
        const declaration = resolveType(index, name[1]!, file);
        if (declaration === undefined) continue;
        members.push(...membersOf(declaration.body, declaration.start, declaration.source, index, declaration.file));
      }
    }
    for (const member of members) {
      out.push({
        plugin,
        method: member.name,
        file,
        line: member.line,
        args: member.args,
        payload: member.payload,
        payloadKeys: member.payloadKeys,
      });
    }
  }
  return out;
}


/* ══════════════════════════════════════════════════════════════════════════════
 * 语料装载
 * ════════════════════════════════════════════════════════════════════════════ */

const swiftFiles = readdirSync(SWIFT_PLUGIN_DIR)
  .filter((name) => name.endsWith('.swift'))
  .sort()
  .map((name) => ({ file: rel(path.join(SWIFT_PLUGIN_DIR, name)), source: readFileSync(path.join(SWIFT_PLUGIN_DIR, name), 'utf8') }));

const tsFiles = [
  ...readdirSync(TS_DIR)
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => ({ file: rel(path.join(TS_DIR, name)), source: readFileSync(path.join(TS_DIR, name), 'utf8') })),
  ...EXTRA_TS.map((file) => ({ file: rel(file), source: readFileSync(file, 'utf8') })),
];

const typeFiles = TS_TYPE_DIRS.flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => ({ file: rel(path.join(dir, name)), source: readFileSync(path.join(dir, name), 'utf8') })),
);

/** 类型索引：所有 `ios-native/*.ts`（声明在这里）+ `TS_TYPE_DIRS`（被引用的类型）。 */
const TYPE_INDEX = newTypeIndex();
for (const { file, source } of tsFiles) indexFile(TYPE_INDEX, file, source);
for (const { file, source } of typeFiles) indexFile(TYPE_INDEX, file, source);

const swiftContracts = swiftFiles.flatMap(({ file, source }) => parseSwiftContracts(source, file));
const swiftSourceByPlugin = new Map<string, string>();
for (const contract of swiftContracts) {
  const source = swiftFiles.find((entry) => entry.file === contract.file)!.source;
  swiftSourceByPlugin.set(contract.jsName, source);
}

/** Capacitor 基类自带、不经 `pluginMethods` 登记的方法。 */
const CAPACITOR_BASE_METHODS = new Set([
  'addListener',
  'removeListener',
  'removeAllListeners',
  'checkPermissions',
  'requestPermissions',
  'notifyListeners',
]);

/**
 * 已知缺口：TS 里出现、Swift 里**没有任何** `jsName` 与之对应的插件。
 * 三个端口目前完全没有原生实现（`ios/` 全树都搜不到这些 Swift 文件）。
 */
const KNOWN_ABSENT_PLUGINS: readonly { plugin: string; reason: string }[] = [
  { plugin: 'ReaderHiddenPage', reason: 'hiddenPageLoader.ts：WKWebView 取页插件未实现；取不到插件时 return null' },
  { plugin: 'ReaderSpeechPlayer', reason: 'speechClipPlayer.ts：原生播放器插件未实现；抛固定文案' },
  { plugin: 'ReaderSpeechSocket', reason: 'speechWebSocket.ts：原生 WebSocket 插件未实现；抛固定文案' },
];

/**
 * 已知缺口：插件存在，但 TS 只**声明**、调用点不发桥请求的方法
 * （`processExitHistory.ts` / `transferNotification.ts`，判据是 `hasRegisteredMethod`）。
 */
const KNOWN_ABSENT_METHODS: readonly { plugin: string; method: string; reason: string }[] = [
  { plugin: 'ReaderDevice', method: 'processExitReasons', reason: 'processExitHistory.ts：仅类型声明，Swift 未实现' },
  { plugin: 'ReaderDevice', method: 'publishTransferNotification', reason: 'transferNotification.ts：仅类型声明，被 hasRegisteredMethod 闸住' },
  { plugin: 'ReaderDevice', method: 'clearTransferNotification', reason: 'transferNotification.ts：仅类型声明，被 hasRegisteredMethod 闸住' },
];

/**
 * 参数顺序例外：Swift 读键的顺序**确实**与 TS 声明顺序不同。
 *
 * 名字仍必须完全一致（集合相等是硬断言）；这里只放宽“顺序”一项，并写明理由 ——
 * 顺序差异几乎总是「Swift 要在解码/分配之前先校验某个标量」，属于实现细节，
 * 但必须显式记账，不允许悄悄不同。
 */
const ARG_ORDER_EXCEPTIONS: readonly { plugin: string; method: string; why: string }[] = [
  {
    plugin: 'ReaderDevice',
    method: 'shareText',
    why: 'TS 接口把 title 写在 text 前面（readerDevicePort.ts:14），Swift 先取必填的 text 再取可选的 title（ReaderDevicePlugin.swift:81/91）',
  },
  {
    plugin: 'ReaderDocuments',
    method: 'openedTransfer',
    why: 'Swift 先判 discard 再取 take（ReaderDocumentsPlugin.swift:152-155）：丢弃分支根本不会读 take',
  },
  {
    plugin: 'ReaderHttp',
    method: 'begin',
    why: 'Swift 在 guard 里先校验 id/url/method，再依次取 timeoutMs/redirect/…，最后才遍历 headers（ReaderHttpPlugin.swift:82-121）',
  },
  {
    plugin: 'ReaderMangaModels',
    method: 'infer',
    why: 'Swift 先取 validWidth 再取 image（ReaderMangaModelsPlugin.swift:210-211）：宽度决定张量尺寸、必须在解码前校验',
  },
  {
    plugin: 'ReaderTransfer',
    method: 'checkpoint',
    why: 'Swift 先处理 remove 分支再读 value（ReaderTransferPlugin.swift:257-260）：两者互斥，顺序不影响语义',
  },
  {
    plugin: 'ReaderWebsite',
    method: 'verify',
    why: 'Swift 先取 isolatedCookies 判 URL scheme，再取 requestId/url（ReaderWebsitePlugin.swift:22-27）',
  },
  {
    plugin: 'Tts',
    method: 'speak',
    why: 'Swift 在 speak 里先取 voice/lang，再在 performSpeak 里取 rate/pitch（TtsPlugin.swift:44-45/73-81）',
  },
];

/**
 * Swift 会给出、但 TS 声明里没有的载荷键（**允许**存在：多给的字段不影响调用方）。
 * 逐条登记，避免“Swift 悄悄多给一个字段”被当成噪音忽略掉。
 */
const EXTRA_SWIFT_PAYLOAD_KEYS: readonly { plugin: string; method: string; keys: readonly string[]; why: string }[] = [
  {
    plugin: 'ReaderHttp',
    method: 'fixture',
    keys: ['slowStarted', 'cancelledSlowConnections', 'activeRequests', 'detail'],
    why: 'nativeHttpProbe.ts 的 FixtureStatus / policy 分支各自声明了用到的键，其余是同一方法的其它 action',
  },
];

/**
 * Swift 的**委托回调**里才读的参数：`pickFile` 把 `call` 存进 `pending`，真正读
 * `allowPartial` 是在 `documentPicker(_:didPickDocumentsAt:)` 里（拿不到方法体上下文）。
 */
const SWIFT_DELEGATE_ARGS: readonly { plugin: string; method: string; keys: readonly string[]; evidence: string; why: string }[] = [
  {
    plugin: 'ReaderDocuments',
    method: 'pickFile',
    keys: ['allowPartial'],
    evidence: 'let allowsPartial = call.getBool("allowPartial") ?? false',
    why: 'ReaderDocumentsPlugin.swift:501 —— 委托回调里读，方法体本身读不到',
  },
  {
    plugin: 'ReaderDocuments',
    method: 'pickFile',
    keys: ['bookHandles'],
    evidence: 'if allowsPartial && call.getBool("bookHandles") == true',
    why: '书架多选导入逐本读取；仅该入口在委托回调中启用句柄。',
  },
];

/**
 * 载荷无法从 `call.resolve([...])` 字面量读出的方法。
 *
 * `keys` 是人工从 Swift 源码读出的**完整**键集合；`evidence` 是必须出现在该插件文件里的
 * 原文片段 —— Swift 一改载荷，`evidence` 先失效，测试就逼着回来核对这张表。
 */
const OPAQUE_PAYLOADS: readonly {
  plugin: string;
  method: string;
  keys: readonly string[];
  evidence: string;
  why: string;
}[] = [
  {
    plugin: 'ReaderDocuments',
    method: 'pickFile',
    keys: ['files'],
    evidence: 'else if let files = files { call?.resolve(["files": files]) }',
    why: 'ReaderDocumentsPlugin.swift:543 —— resolve 在 finish(files:) 里',
  },
  {
    plugin: 'ReaderDocuments',
    method: 'saveFile',
    keys: [],
    evidence: 'else { call?.resolve() }',
    why: 'ReaderDocumentsPlugin.swift:544 —— 导出完成后 resolve 空',
  },
  {
    plugin: 'ReaderDocuments',
    method: 'pickTransfer',
    keys: ['file'],
    evidence: 'else if let file = transferFile { call?.resolve(["file": file]) }',
    why: 'ReaderDocumentsPlugin.swift:542 —— 选择器回调里 resolve {file}（取消时 file 为 NSNull）',
  },
  {
    plugin: 'ReaderHttp',
    method: 'begin',
    keys: ['status', 'headers', 'url', 'size'],
    evidence:
      'return ["status": response.statusCode, "headers": headers, "url": response.url?.absoluteString ?? request.url!.absoluteString, "size": length]',
    why: 'ReaderHttpPlugin.swift:442 —— 载荷由 NativeByteRequest.info 构造后 call.resolve(response)',
  },
  {
    plugin: 'ReaderTransfer',
    method: 'start',
    keys: ['port', 'fingerprint'],
    evidence: 'self.starting?.resolve(["port": Int(listener.port?.rawValue ?? 0), "fingerprint": identity.fingerprint])',
    why: 'ReaderTransferPlugin.swift:78 —— resolve 挂在 self.starting 上',
  },
  {
    plugin: 'ReaderTransfer',
    method: 'connect',
    keys: ['connectionId', 'localFingerprint', 'peerFingerprint'],
    evidence: '"connectionId": id, "localFingerprint": identity.fingerprint, "peerFingerprint": peer',
    why: 'ReaderTransferPlugin.swift:136 —— 元数据在 track() 的 .ready 分支里 resolve',
  },
  {
    plugin: 'ReaderBackgroundDownloads',
    method: 'start',
    keys: [],
    evidence: 'downloads.start(call, key: key, request: request, fingerprint: fingerprint)',
    why: 'ReaderBackgroundDownloadsPlugin.swift:457 → 同文件 :239 `call.resolve()`',
  },
  {
    plugin: 'ReaderBackgroundDownloads',
    method: 'status',
    keys: ['state', 'status', 'headers', 'url', 'size', 'written', 'total', 'error', 'resume'],
    evidence: 'call.resolve(["state": "missing"])',
    why: 'ReaderBackgroundDownloadsPlugin.swift:245-269 —— 四种状态各自 resolve',
  },
  {
    plugin: 'ReaderBackgroundDownloads',
    method: 'read',
    keys: ['data'],
    evidence: 'call.resolve(["data": bytes.base64EncodedString()])',
    why: 'ReaderBackgroundDownloadsPlugin.swift:280',
  },
  {
    plugin: 'ReaderBackgroundDownloads',
    method: 'stop',
    keys: [],
    evidence: 'downloads.stop(call, key: key, keep: call.getBool("keep") == true)',
    why: 'ReaderBackgroundDownloadsPlugin.swift:460 → 同文件 :294/:300/:325 只有 call.resolve()',
  },
  {
    plugin: 'ReaderMangaModels',
    method: 'mangaJaNaiSelfTest',
    keys: ['model', 'page', 'input', 'output', 'result', 'probes', 'digests', 'budget', 'provider'],
    evidence: '"provider": "CPUExecutionProvider",',
    why: 'ReaderMangaModelsPlugin.swift:1077-1087 —— janaiRun 构造的 9 个键（DEBUG+模拟器专用钩子）',
  },
  {
    plugin: 'ReaderTransfer',
    method: 'selfTest',
    keys: ['detail'],
    evidence: 'case .success(let detail): call.resolve(["detail": detail])',
    why: 'ReaderTransferPlugin.swift:48 —— runLoopbackTest 的回调里 resolve',
  },
  {
    plugin: 'Tts',
    method: 'getVoices',
    keys: ['voices'],
    evidence: 'call.resolve(["voices": voices])',
    why: 'TtsPlugin.swift:137 —— resolve 在 performGetVoices 里',
  },
  {
    plugin: 'Tts',
    method: 'speak',
    keys: [],
    evidence: 'pending.resolve()',
    why: 'TtsPlugin.swift:150 —— 朗读结束/取消时由 finishPendingSpeak 落地',
  },
  {
    plugin: 'Tts',
    method: 'stop',
    keys: [],
    evidence: 'self.performStop(call)',
    why: 'TtsPlugin.swift:96-101 —— performStop 只有 call.resolve()',
  },
  {
    plugin: 'Tts',
    method: 'pause',
    keys: [],
    evidence: 'self.performPause(call)',
    why: 'TtsPlugin.swift:107-112 —— performPause 只有 call.resolve()',
  },
  {
    plugin: 'Tts',
    method: 'resume',
    keys: [],
    evidence: 'self.performResume(call)',
    why: 'TtsPlugin.swift:118-123 —— performResume 只有 call.resolve()',
  },
];

/**
 * 同一方法在多个文件里声明了**不同**契约时的登记（窄契约是合法的：
 * `nativeHttpProbe` 只需要 `url` + `requestId`，不需要完整验证参数）。
 */
const NARROWER_DECLARATIONS: readonly { key: string; detail: string }[] = [
  {
    key: 'ReaderWebsite.verify',
    detail: '[requestId,url] vs [requestId,url,userAgent,extractPage,isolatedCookies]',
  },
  {
    // `fixture` 的四个 action 里 `stop` 就是 resolve 空，所以同一方法既有 object 又有 void。
    key: 'ReaderHttp.fixture',
    detail: 'payload: object | void',
  },
];

export interface ContractRow {
  readonly plugin: string;
  readonly method: string;
  readonly swift: SwiftContract;
  readonly tsArgs: readonly string[];
  readonly tsPayload: 'object' | 'void' | 'unknown';
  readonly tsPayloadKeys: readonly string[];
  readonly declaredIn: readonly string[];
}

interface BuiltRows {
  readonly rows: ContractRow[];
  readonly conflicts: { key: string; detail: string }[];
  readonly absentPlugins: string[];
  readonly absentMethods: string[];
}

function buildRows(): BuiltRows {
  const byKey = new Map<string, SwiftContract>();
  for (const contract of swiftContracts) byKey.set(`${contract.jsName}.${contract.method}`, contract);

  const grouped = new Map<string, TsContract[]>();
  for (const { file, source } of tsFiles) {
    for (const contract of parseTsContracts(source, file, TYPE_INDEX)) {
      const key = `${contract.plugin}.${contract.method}`;
      const list = grouped.get(key) ?? [];
      list.push(contract);
      grouped.set(key, list);
    }
  }

  const rows: ContractRow[] = [];
  const conflicts: { key: string; detail: string }[] = [];
  const absentPlugins = new Set<string>();
  const absentMethods = new Set<string>();
  for (const [key, list] of [...grouped].sort(([left], [right]) => left.localeCompare(right))) {
    const plugin = list[0]!.plugin;
    const method = list[0]!.method;
    if (CAPACITOR_BASE_METHODS.has(method)) continue;
    if (!swiftContracts.some((contract) => contract.jsName === plugin)) {
      absentPlugins.add(plugin);
      continue;
    }
    const swift = byKey.get(key);
    if (swift === undefined) {
      absentMethods.add(key);
      continue;
    }
    const argVariants = new Set(list.map((contract) => contract.args.join(',')));
    if (argVariants.size > 1) {
      conflicts.push({ key, detail: [...argVariants].map((variant) => `[${variant}]`).join(' vs ') });
    }
    const payloadVariants = new Set(list.map((contract) => contract.payload));
    if (payloadVariants.size > 1) conflicts.push({ key, detail: `payload: ${[...payloadVariants].join(' | ')}` });
    rows.push({
      plugin,
      method,
      swift,
      tsArgs: [...new Set(list.flatMap((contract) => contract.args))],
      tsPayload: list[0]!.payload,
      tsPayloadKeys: [...new Set(list.flatMap((contract) => contract.payloadKeys))],
      declaredIn: list.map((contract) => `${contract.file}:${contract.line}`),
    });
  }
  return { rows, conflicts, absentPlugins: [...absentPlugins], absentMethods: [...absentMethods] };
}

const BUILT = buildRows();
const CONTRACT_ROWS = BUILT.rows;

const rowKey = (row: ContractRow): string => `${row.plugin}.${row.method}`;
/** Swift 读到的参数键 = 方法体里的读取 + 委托回调里才读的那些（逐条登记）。 */
const swiftArgKeys = (row: ContractRow): string[] => [
  ...row.swift.args.map((arg) => arg.key),
  ...SWIFT_DELEGATE_ARGS.filter((entry) => entry.plugin === row.plugin && entry.method === row.method)
    .flatMap((entry) => entry.keys),
];
const opaqueEntry = (row: ContractRow): (typeof OPAQUE_PAYLOADS)[number] | undefined =>
  OPAQUE_PAYLOADS.find((entry) => entry.plugin === row.plugin && entry.method === row.method);

/** 契约表的 markdown 渲染（报告用；断言失败时先看这里）。 */
export function renderContractTable(rows: readonly ContractRow[]): string {
  const header = '| # | plugin.method | TS args | Swift args | TS payload | Swift payload | rejects | 声明处 |';
  const divider = '|---|---|---|---|---|---|---|---|';
  const body = rows.map((row, index) => {
    const opaque = opaqueEntry(row);
    const swiftPayload =
      row.swift.payload === 'opaque' ? `${opaque?.keys.join(',') ?? '?'} (opaque)` : row.swift.payloadKeys.join(',') || '—';
    return `| ${index + 1} | \`${rowKey(row)}\` | ${row.tsArgs.join(', ') || '—'} | ${swiftArgKeys(row).join(', ') || '—'} | ${
      row.tsPayloadKeys.join(', ') || (row.tsPayload === 'void' ? 'void' : '—')
    } | ${swiftPayload} | ${row.swift.rejects} | ${row.declaredIn[0]} |`;
  });
  return [header, divider, ...body].join('\n');
}

const swiftOf = (plugin: string, method: string): SwiftContract => {
  const found = swiftContracts.find((contract) => contract.jsName === plugin && contract.method === method);
  if (found === undefined) throw new Error(`Swift 侧没有 ${plugin}.${method}`);
  return found;
};

const row = (plugin: string, method: string): ContractRow => {
  const found = CONTRACT_ROWS.find((entry) => entry.plugin === plugin && entry.method === method);
  if (found === undefined) throw new Error(`契约表缺少 ${plugin}.${method}`);
  return found;
};

/* ══════════════════════════════════════════════════════════════════════════════
 * 门禁 0：语料自证（防空壳）
 * ════════════════════════════════════════════════════════════════════════════ */

describe('iosNativeContract — 语料自证', () => {
  it('解析到 11 个自写插件，且每个插件都至少有一条 TS 契约行', () => {
    const plugins = [...new Set(swiftContracts.map((contract) => contract.jsName))].sort();
    expect(plugins).toEqual([
      'Orientation',
      'ReaderBackgroundDownloads',
      'ReaderDevice',
      'ReaderDocuments',
      'ReaderHttp',
      'ReaderKeychain',
      'ReaderMangaModels',
      'ReaderTransfer',
      'ReaderTransferArchive',
      'ReaderWebsite',
      'Tts',
    ]);
    for (const plugin of plugins) {
      expect(CONTRACT_ROWS.some((entry) => entry.plugin === plugin), `${plugin} 没有任何 TS 契约行`).toBe(true);
    }
  });

  it('契约表足够大，且参数/载荷列都有真实内容（不是只抓了空壳）', () => {
    expect(CONTRACT_ROWS.length).toBeGreaterThanOrEqual(70);
    expect(CONTRACT_ROWS.filter((entry) => entry.tsArgs.length > 0).length).toBeGreaterThanOrEqual(45);
    expect(CONTRACT_ROWS.filter((entry) => entry.swift.args.length > 0).length).toBeGreaterThanOrEqual(45);
    expect(CONTRACT_ROWS.filter((entry) => entry.tsPayloadKeys.length > 0).length).toBeGreaterThanOrEqual(30);
    expect(CONTRACT_ROWS.filter((entry) => entry.swift.payloadKeys.length > 0).length).toBeGreaterThanOrEqual(20);
  });

  it('打印契约表（供人复核）', () => {
    console.log(`\n${renderContractTable(CONTRACT_ROWS)}\n`);
    expect(CONTRACT_ROWS.length).toBeGreaterThan(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 门禁 1：一张表、一个循环 —— 名字 / 参数 / 载荷 / 错误路径
 * ════════════════════════════════════════════════════════════════════════════ */

describe('iosNativeContract — 一张表、一个循环', () => {
  it('已知缺口被钉死：缺插件 / 缺方法的集合与常量表完全一致', () => {
    expect(BUILT.absentPlugins.sort()).toEqual(KNOWN_ABSENT_PLUGINS.map((entry) => entry.plugin).sort());
    expect(BUILT.absentMethods.sort()).toEqual(KNOWN_ABSENT_METHODS.map((entry) => `${entry.plugin}.${entry.method}`).sort());
  });

  it('“同一方法多处声明”只有已登记的窄契约', () => {
    expect(BUILT.conflicts.map((entry) => `${entry.key}: ${entry.detail}`).sort()).toEqual(
      NARROWER_DECLARATIONS.map((entry) => `${entry.key}: ${entry.detail}`).sort(),
    );
  });

  it('每一行的四类契约都成立（名字 / 参数名 / 参数顺序 / 载荷）', () => {
    const failures: string[] = [];
    let orderChecked = 0;
    for (const entry of CONTRACT_ROWS) {
      const key = rowKey(entry);
      const where = `${entry.declaredIn[0]} ↔ ${entry.swift.file}:${entry.swift.line}`;

      // ① 名字：登记 + 落地。缺一都是“调了不该调的 / 调不到”。
      if (!entry.swift.registered) failures.push(`${key}: Swift 的 pluginMethods 里没有它（${entry.swift.file}）`);
      if (!entry.swift.implemented) failures.push(`${key}: Swift 没有 @objc func 落地（${entry.swift.file}）`);

      // ② 参数名：双向集合相等。
      const tsArgs = [...entry.tsArgs].sort();
      const inSwift = [...swiftArgKeys(entry)].sort();
      const tsOnly = tsArgs.filter((arg) => !inSwift.includes(arg));
      const swiftOnly = inSwift.filter((arg) => !tsArgs.includes(arg));
      if (tsOnly.length > 0) failures.push(`${key}: TS 声明了 Swift 从不读的参数 [${tsOnly.join(', ')}]（${where}）`);
      if (swiftOnly.length > 0) failures.push(`${key}: Swift 读了 TS 没声明的参数 [${swiftOnly.join(', ')}]（${where}）`);

      // ③ 参数顺序：去掉 TS 多出来的键后必须逐位相同（例外逐条登记）。
      const expectedOrder = entry.tsArgs.filter((arg) => inSwift.includes(arg));
      const actualOrder = swiftArgKeys(entry);
      if (expectedOrder.join(',') !== actualOrder.join(',')) {
        const reason = ARG_ORDER_EXCEPTIONS.find((item) => item.plugin === entry.plugin && item.method === entry.method);
        const detail = `${key}: TS 顺序 [${expectedOrder.join(', ')}] ≠ Swift 读取顺序 [${actualOrder.join(', ')}]（${where}）`;
        if (reason === undefined) failures.push(detail);
        else orderChecked += 1;
      }

      // ④ 载荷。
      if (entry.swift.payload === 'opaque') {
        const evidence = opaqueEntry(entry);
        if (evidence === undefined) {
          failures.push(`${key}: Swift 的载荷无法从源码直读（opaque），必须在 OPAQUE_PAYLOADS 里登记键集合与证据片段`);
        } else {
          const declared = [...entry.tsPayloadKeys].sort().join(',');
          const pinned = [...evidence.keys].sort().join(',');
          if (declared !== pinned) {
            failures.push(`${key}: TS 载荷 [${declared}] ≠ 登记的 Swift 载荷 [${pinned}]（${evidence.why}）`);
          }
          if (!swiftSourceByPlugin.get(entry.plugin)!.includes(evidence.evidence)) {
            failures.push(`${key}: 证据片段已不在 ${entry.swift.file} 里 —— 载荷可能变了：${evidence.evidence}`);
          }
        }
      } else if (entry.tsPayload === 'void') {
        if (entry.swift.payloadKeys.length > 0) {
          failures.push(`${key}: TS 声明 Promise<void>，但 Swift resolve 了 [${entry.swift.payloadKeys.join(', ')}]（${where}）`);
        }
      } else {
        const phantom = entry.tsPayloadKeys.filter((declared) => !entry.swift.payloadKeys.includes(declared));
        const undeclared = entry.swift.payloadKeys.filter(
          (actual) =>
            !entry.tsPayloadKeys.includes(actual) &&
            !EXTRA_SWIFT_PAYLOAD_KEYS.some(
              (allowed) => allowed.plugin === entry.plugin && allowed.method === entry.method && allowed.keys.includes(actual),
            ),
        );
        if (undeclared.length > 0) {
          failures.push(`${key}: Swift resolve 了 TS 没声明的键 [${undeclared.join(', ')}]（${where}）`);
        }
        if (entry.swift.payload === 'literal' && phantom.length > 0) {
          failures.push(`${key}: TS 声明了 Swift 不会给出的键 [${phantom.join(', ')}]（${where}）`);
        }
      }
    }
    expect(failures).toEqual([]);
    // 顺序例外必须仍然是“真例外”：命中数少于表长说明有例外过时了。
    expect(orderChecked).toBe(ARG_ORDER_EXCEPTIONS.length);
  });

  it('每个 Swift reject 都还是一条会 reject 的 Promise（数量钉死，改错误面必须显式更新）', () => {
    const actual = Object.fromEntries(
      CONTRACT_ROWS.filter((entry) => entry.swift.rejects > 0).map((entry) => [rowKey(entry), entry.swift.rejects]),
    );
    // 说明：`ReaderKeychain.get/remove` 与 `ReaderMangaModels.*` 的 reject 在私有 helper
    // （`reject(_:status:)` / `perform`）里，所以这里是 0 —— 不代表没有错误路径，
    // 那几条由各自的显式用例覆盖。
    expect(actual).toEqual({
      'Orientation.lock': 1,
      'ReaderBackgroundDownloads.read': 1,
      'ReaderBackgroundDownloads.start': 2,
      'ReaderDevice.reportCapabilities': 3,
      'ReaderDevice.reportStartup': 1,
      'ReaderDevice.setScreenAwake': 1,
      'ReaderDevice.shareText': 3,
      'ReaderDevice.writeClipboard': 1,
      'ReaderDevice.volumeStats': 2,
      'ReaderDocuments.claimOpenedBook': 1,
      'ReaderDocuments.digest': 2,
      'ReaderDocuments.openedTransfer': 2,
      'ReaderDocuments.pickFile': 1,
      'ReaderDocuments.pickTransfer': 2, // Invalid session ID and an occupied picker.
      'ReaderDocuments.readOpenedBook': 2,
      'ReaderDocuments.readRange': 2,
      'ReaderDocuments.releaseOpenedBook': 1,
      'ReaderDocuments.renderPdf': 6,
      'ReaderDocuments.saveFile': 2,
      'ReaderDocuments.shareFile': 4,
      'ReaderDocuments.shareTransfer': 5,
      'ReaderDocuments.transferFileSelfTest': 3,
      'ReaderDocuments.writeAtomic': 2,
      'ReaderHttp.begin': 14,
      'ReaderHttp.fixture': 7,
      'ReaderHttp.read': 3,
      'ReaderKeychain.set': 1,
      'ReaderMangaModels.mangaJaNaiSelfTest': 1,
      'ReaderTransfer.checkpoint': 2,
      'ReaderTransfer.close': 1,
      'ReaderTransfer.connect': 3,
      'ReaderTransfer.file': 2,
      'ReaderTransfer.read': 4,
      'ReaderTransfer.selfTest': 2,
      'ReaderTransfer.start': 5,
      'ReaderTransfer.write': 3,
      'ReaderTransferArchive.discard': 2,
      'ReaderTransferArchive.extract': 3, // Invalid path, invalid stage ID, or extraction failure.
      'ReaderTransferArchive.journal': 2,
      'ReaderTransferArchive.journalSelfTest': 3,
      'ReaderTransferArchive.pack': 2,
      'ReaderTransferArchive.prepare': 1,
      'ReaderTransferArchive.promote': 2,
      'ReaderTransferArchive.resource': 2,
      'ReaderTransferArchive.rows': 2,
      'ReaderTransferArchive.selfTest': 3,
      'ReaderTransferArchive.undo': 2,
      'ReaderTransferArchive.write': 2,
      'ReaderWebsite.verify': 2,
      'Tts.speak': 1,
      'Tts.synthesize': 1,
    });
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 显式用例：四个高风险插件
 * ════════════════════════════════════════════════════════════════════════════ */

describe('ReaderDocuments — 文件 / PDF 插件', () => {
  it('15 个登记方法都在表里；除 cancelTransfer 外每条都有 reject 路径', () => {
    const methods = swiftContracts
      .filter((contract) => contract.jsName === 'ReaderDocuments')
      .map((contract) => contract.method)
      .sort();
    expect(methods).toEqual([
      'cancelTransfer',
      'claimOpenedBook',
      'digest',
      'openedTransfer',
      'pickFile',
      'pickTransfer',
      'readOpenedBook',
      'readRange',
      'releaseOpenedBook',
      'renderPdf',
      'saveFile',
      'shareFile',
      'shareTransfer',
      'transferFileSelfTest',
      'writeAtomic',
    ]);
    for (const method of methods) {
      expect(row('ReaderDocuments', method), `${method} 不在契约表里`).toBeDefined();
      if (method === 'cancelTransfer') continue; // 纯取消：成功与失败都是 resolve
      expect(swiftOf('ReaderDocuments', method).rejects, `${method} 没有任何 reject 路径`).toBeGreaterThan(0);
    }
  });

  it('shareFile 的参数与载荷（唯一的调用点在 bookSharing.ts）', () => {
    const share = row('ReaderDocuments', 'shareFile');
    expect([...share.tsArgs].sort()).toEqual(['fileNames', 'paths', 'title']);
    expect([...swiftArgKeys(share)].sort()).toEqual(['fileNames', 'paths', 'title']);
    expect(share.tsPayloadKeys).toContain('presented');
    expect(share.tsPayloadKeys).toContain('completed');
  });

  it('pickFile 的单文件失败用 error 键回报，TS 侧据此抛错（不给空字节）', () => {
    expect(swiftSourceByPlugin.get('ReaderDocuments')).toContain(
      'return ["name": name, "mime": mime, "error": error.localizedDescription]',
    );
    const pick = row('ReaderDocuments', 'pickFile');
    expect(pick.swift.payload).toBe('opaque');
    expect(opaqueEntry(pick)?.keys).toEqual(['files']);
    expect([...swiftArgKeys(pick)].sort()).toEqual(['accept', 'allowPartial', 'bookHandles', 'multiple']);
  });

  it('saveFile 只送 Swift 读得到的两个键（mime 留在端口签名里，不进桥）', () => {
    const save = row('ReaderDocuments', 'saveFile');
    expect(swiftArgKeys(save)).toEqual(['fileName', 'data']);
    expect([...save.tsArgs].sort()).toEqual(['data', 'fileName']);
    expect(save.tsPayload).toBe('void');
  });

  it('readRange / digest / writeAtomic / renderPdf 的参数名与 Swift 逐字一致', () => {
    for (const method of ['readRange', 'digest', 'writeAtomic', 'renderPdf'] as const) {
      const entry = row('ReaderDocuments', method);
      expect([...entry.tsArgs].sort(), method).toEqual([...swiftArgKeys(entry)].sort());
    }
    expect([...swiftArgKeys(row('ReaderDocuments', 'readRange'))].sort()).toEqual(['length', 'offset', 'path']);
  });

  it('NativePdfRender 把原生 readRange 的失败原样抛出（不返回空页）', async () => {
    const bridge = {
      renderPdf: vi.fn(async () => ({ pages: ['pdf-pages/page_00001.jpg'], title: '', author: '' })),
      readRange: vi.fn(async () => {
        throw new Error('文件读取范围无效');
      }),
    };
    const render = new NativePdfRender(bridge);
    const pages: unknown[] = [];
    await expect(
      (async () => {
        for await (const page of render.renderPages({ path: 'books/a.pdf', maxPages: 10 } as never)) pages.push(page);
      })(),
    ).rejects.toThrow('文件读取范围无效');
    expect(pages).toEqual([]);
  });
});

describe('ReaderDevice — 诊断 / 系统能力插件', () => {
  it('插件只登记 7 个方法；TS 声明的三个“可选方法”仍未登记', () => {
    const registered = swiftContracts
      .filter((contract) => contract.jsName === 'ReaderDevice')
      .map((contract) => contract.method)
      .sort();
    expect(registered).toEqual([
      'reportCapabilities',
      'reportStartup',
      'setScreenAwake',
      'shareText',
      'testConfiguration',
      'volumeStats',
      'writeClipboard',
    ]);
    for (const entry of KNOWN_ABSENT_METHODS) expect(registered).not.toContain(entry.method);
  });

  it('shareText 的 title 是第二个（可选）参数，volumeStats 无参数', () => {
    expect(swiftArgKeys(row('ReaderDevice', 'shareText'))).toEqual(['text', 'title']);
    expect([...row('ReaderDevice', 'shareText').tsArgs].sort()).toEqual(['text', 'title']);
    expect(swiftArgKeys(row('ReaderDevice', 'volumeStats'))).toEqual([]);
    expect([...row('ReaderDevice', 'volumeStats').tsPayloadKeys].sort()).toEqual(['freeBytes', 'totalBytes']);
  });

  it('reportStartup / testConfiguration / reportCapabilities 的声明与读取一致', () => {
    expect([...row('ReaderDevice', 'reportStartup').tsArgs].sort()).toEqual(['detail', 'phase']);
    expect(swiftArgKeys(row('ReaderDevice', 'reportStartup'))).toEqual(['phase', 'detail']);
    expect(row('ReaderDevice', 'testConfiguration').tsPayloadKeys).toEqual(['enabled']);
    expect([...row('ReaderDevice', 'reportCapabilities').tsArgs].sort()).toEqual(['checks', 'complete', 'expected']);
  });

  it('未登记的方法只允许「类型声明 + hasRegisteredMethod 闸门」，不得成为真实桥调用', () => {
    for (const entry of KNOWN_ABSENT_METHODS) {
      const declared = tsFiles.filter(({ source }) => source.includes(entry.method)).map(({ file }) => file);
      expect(declared.length, `${entry.method} 连声明都没有了`).toBeGreaterThan(0);
      const guarded = tsFiles.filter(({ source }) => source.includes(`hasRegisteredMethod('ReaderDevice', '${entry.method}')`));
      expect(guarded.length, `${entry.method} 的调用点没有 hasRegisteredMethod 闸门`).toBe(1);
    }
  });
});

describe('ReaderHttp / ReaderWebsite — 网络插件', () => {
  it('ReaderHttp 只登记 6 个方法，begin 的 11 个参数双向一致', () => {
    const registered = swiftContracts
      .filter((contract) => contract.jsName === 'ReaderHttp')
      .map((contract) => contract.method)
      .sort();
    expect(registered).toEqual(['begin', 'cancel', 'fixture', 'read', 'release', 'restrictedSourceCapability']);
    const begin = row('ReaderHttp', 'begin');
    expect([...begin.tsArgs].sort()).toEqual([...swiftArgKeys(begin)].sort());
    expect([...begin.tsArgs].sort()).toEqual([
      'body',
      'headers',
      'id',
      'insecureTls',
      'maxBytes',
      'method',
      'progressive',
      'redirect',
      'restrictedSource',
      'timeoutMs',
      'url',
    ]);
  });

  it('begin 的载荷就是 NativeByteRequest.info 的那四个键', () => {
    const begin = row('ReaderHttp', 'begin');
    expect(opaqueEntry(begin)?.keys).toEqual(['status', 'headers', 'url', 'size']);
    expect([...begin.tsPayloadKeys].sort()).toEqual(['headers', 'size', 'status', 'url']);
  });

  it('NativeByteHttpTransport 只送 Swift 读得到的参数（不多送字段）', async () => {
    const seen: Record<string, unknown>[] = [];
    const native: ByteHttpNative = {
      begin: vi.fn(async (options: Record<string, unknown>) => {
        seen.push(options);
        return { status: 200, headers: { 'content-type': 'text/plain' }, url: 'https://a.test/', size: 0 };
      }),
      read: vi.fn(async () => ({ data: '' })),
      cancel: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    };
    const transport = new NativeByteHttpTransport(native);
    await transport.request({ url: 'https://a.test/x', method: 'GET', readTimeout: 5_000 });
    await transport.request({
      url: 'https://a.test/y',
      method: 'POST',
      data: 'hi',
      readTimeout: 5_000,
      maxResponseBytes: 1024,
      progressive: true,
    });
    const known = new Set(swiftArgKeys(row('ReaderHttp', 'begin')));
    for (const payload of seen) expect(Object.keys(payload).filter((key) => !known.has(key))).toEqual([]);
    expect(Object.keys(seen[0]!).sort()).toEqual(['headers', 'id', 'maxBytes', 'method', 'redirect', 'timeoutMs', 'url']);
    expect(Object.keys(seen[1]!).sort()).toEqual([
      'body',
      'headers',
      'id',
      'maxBytes',
      'method',
      'progressive',
      'redirect',
      'timeoutMs',
      'url',
    ]);
  });

  it('restrictedSourceCapability 以原生插件表为准：未登记时不发桥调用', async () => {
    const capability = vi.fn(async () => ({ available: true }));
    const native: ByteHttpNative = {
      begin: vi.fn(async () => ({ status: 200, headers: {}, url: 'https://a.test/', size: 0 })),
      read: vi.fn(async () => ({ data: '' })),
      cancel: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
      restrictedSourceCapability: capability,
    };
    const methods: { name: string }[] = [{ name: 'begin' }, { name: 'read' }];
    const globals = globalThis as { Capacitor?: unknown };
    const previous = globals.Capacitor;
    globals.Capacitor = { PluginHeaders: [{ name: 'ReaderHttp', methods }] };
    try {
      expect(await new NativeByteHttpTransport(native).restrictedSourceCapability()).toEqual({ available: false });
      expect(capability).not.toHaveBeenCalled();
      methods.push({ name: 'restrictedSourceCapability' });
      expect(await new NativeByteHttpTransport(native).restrictedSourceCapability()).toEqual({ available: true });
      expect(capability).toHaveBeenCalledTimes(1);
    } finally {
      globals.Capacitor = previous;
    }
  });

  it('ReaderWebsite 的四个方法参数与 Swift 一致', () => {
    const verify = row('ReaderWebsite', 'verify');
    expect([...verify.tsArgs].sort()).toEqual(['extractPage', 'isolatedCookies', 'requestId', 'url', 'userAgent']);
    expect([...swiftArgKeys(verify)].sort()).toEqual([...verify.tsArgs].sort());
    const download = row('ReaderWebsite', 'resolveDownload');
    expect([...download.tsArgs].sort()).toEqual(['cookies', 'downloadUrl', 'entryUrl', 'requestId']);
    expect([...swiftArgKeys(download)].sort()).toEqual([...download.tsArgs].sort());
  });

  it('verify 的取消/成功载荷都是 {verified, cookies}，extractPage 才追加 html/url', () => {
    expect(row('ReaderWebsite', 'verify').swift.payload).toBe('mixed');
    expect([...row('ReaderWebsite', 'verify').swift.payloadKeys].sort()).toEqual(['cookies', 'verified']);
    const source = swiftSourceByPlugin.get('ReaderWebsite')!;
    expect(source).toContain('call.resolve(["verified": false, "cookies": []])');
    expect(source).toContain('result["html"] = page["html"]; result["url"] = self.web.url?.absoluteString');
    // resolveDownload 用 NSNull 表示“没拿到下载”，TS 侧必须当 null 而不是空串。
    expect(source).toContain('call.resolve(["url": NSNull(), "cookies": NSNull()])');
  });
});

describe('ReaderBackgroundDownloads — 后台下载插件', () => {
  it('四个方法、参数名与 Swift 完全一致（key 由私有 key(_:) helper 读取）', () => {
    const registered = swiftContracts
      .filter((contract) => contract.jsName === 'ReaderBackgroundDownloads')
      .map((contract) => contract.method)
      .sort();
    expect(registered).toEqual(['read', 'start', 'status', 'stop']);
    for (const method of registered) {
      const entry = row('ReaderBackgroundDownloads', method);
      expect([...entry.tsArgs].sort(), method).toEqual([...swiftArgKeys(entry)].sort());
    }
    expect(swiftArgKeys(row('ReaderBackgroundDownloads', 'stop'))).toEqual(['key', 'keep']);
  });

  it('status 的四种状态键都被 TS 声明（missing / running / ready / failed+resume）', () => {
    const status = row('ReaderBackgroundDownloads', 'status');
    expect(status.tsPayload).toBe('object');
    expect([...status.tsPayloadKeys].sort()).toEqual([
      'error',
      'headers',
      'resume',
      'size',
      'state',
      'status',
      'total',
      'url',
      'written',
    ]);
    expect([...opaqueEntry(status)!.keys].sort()).toEqual([...status.tsPayloadKeys].sort());
  });

  it('restorable 不把“没有 checkpoint”当成可恢复（failed 且无 resume → false）', async () => {
    const native = {
      start: vi.fn(async () => undefined),
      status: vi.fn(async () => ({ state: 'failed' as const, error: '连接中断' })),
      read: vi.fn(async () => ({ data: '' })),
      stop: vi.fn(async () => undefined),
    };
    const downloads = new NativeBackgroundDownloads(native as never);
    expect(await downloads.restorable('book-1')).toBe(false);
    native.status.mockResolvedValue({ state: 'failed' as never, error: '连接中断', resume: true } as never);
    expect(await downloads.restorable('book-1')).toBe(true);
  });

  it('原生 read 失败 → consume 拒绝（不会静默产出不完整文件）', async () => {
    const native = {
      start: vi.fn(async () => undefined),
      status: vi.fn(async () => ({
        state: 'ready' as const,
        status: 200,
        headers: {},
        url: 'https://a.test/b',
        size: 8,
      })),
      read: vi.fn(async () => {
        throw new Error('后台下载读取参数无效');
      }),
      stop: vi.fn(async () => undefined),
    };
    const downloads = new NativeBackgroundDownloads(native as never);
    await expect(
      downloads.consume(
        'book-1',
        'source-1',
        { url: 'https://a.test/b', method: 'GET' },
        () => {},
        async (response) => {
          for await (const chunk of response.chunks) void chunk;
          return 'unreachable';
        },
      ),
    ).rejects.toThrow('后台下载读取参数无效');
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: false });
  });

  it('原生 start 拒绝（凭据 / 非 HTTPS）→ 明确的“不走原生”回落，并保留 checkpoint', async () => {
    const native = {
      start: vi.fn(async () => {
        throw new Error('后台下载不能附带登录凭据');
      }),
      status: vi.fn(async () => ({ state: 'missing' as const })),
      read: vi.fn(async () => ({ data: '' })),
      stop: vi.fn(async () => undefined),
    };
    const downloads = new NativeBackgroundDownloads(native as never);
    const result = await downloads.consume(
      'book-1',
      'source-1',
      { url: 'https://a.test/b', method: 'GET' },
      () => {},
      async () => 'unreachable',
    );
    expect(result).toBeNull();
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: true });
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 负例：合成语料必须抓得到（证明解析器不空转）
 * ════════════════════════════════════════════════════════════════════════════ */

describe('负例：合成语料', () => {
  const syntheticSwift = `
import Capacitor

@objc(SyntheticPlugin)
public class SyntheticPlugin: CAPPlugin, CAPBridgedPlugin {
    public let jsName = "Synthetic"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "declaredOnly", returnType: CAPPluginReturnPromise),
    ]

    private func identifier(_ call: CAPPluginCall) -> String? {
        guard let id = call.getString("id") else { return nil }
        return id
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let id = identifier(call), let path = call.getString("path"), let length = call.getInt("length") else {
            call.reject("bad range"); return
        }
        guard length > 0 else { call.reject("空读取"); return }
        call.resolve(["data": "x", "eof": false, "kind": flag ? "directory" : "file"])
    }

    @objc func undeclared(_ call: CAPPluginCall) {
        call.resolve(["hidden": true])
    }
}
`;

  it('抓到参数名写错、顺序不同、以及三元表达式里的假键', () => {
    const contracts = parseSwiftContracts(syntheticSwift, 'Synthetic.swift');
    expect(contracts.map((contract) => `${contract.method}:${contract.args.map((arg) => arg.key).join('|')}`)).toEqual([
      'read:id|path|length',
      'undeclared:',
    ]);
    const read = contracts[0]!;
    // helper 里的 `id` 必须算进来；`? "directory" : "file"` 不能被当成键。
    expect([...read.payloadKeys].sort()).toEqual(['data', 'eof', 'kind']);
    const ts = `
interface SyntheticNative {
  read(options: { length: number; path: string; offset: number }): Promise<{ data: string; eof: boolean; error: string }>;
}
const native: SyntheticNative = nonThenablePlugin(registerPlugin<SyntheticNative>('Synthetic'));
`;
    const parsed = parseTsContracts(ts, 'synthetic.ts');
    expect(parsed.map((contract) => contract.method)).toEqual(['read']);
    const contract = parsed[0]!;
    expect(contract.args).toEqual(['length', 'path', 'offset']); // 顺序与 offset 都可见
    expect([...contract.payloadKeys].sort()).toEqual(['data', 'eof', 'error']);
  });

  it('抓到方法没登记、以及载荷无法直读（opaque）', () => {
    const contracts = parseSwiftContracts(syntheticSwift, 'Synthetic.swift');
    expect(contracts.find((contract) => contract.method === 'undeclared')!.registered).toBe(false);
    const opaque = parseSwiftContracts(
      `public class Op: CAPPlugin {
        let jsName = "Op"
        let pluginMethods = [CAPPluginMethod(name: "begin", returnType: CAPPluginReturnPromise)]
        @objc func begin(_ call: CAPPluginCall) { self.queue.async { call.resolve(self.info()) } }
      }`,
      'Op.swift',
    )[0]!;
    expect(opaque.payload).toBe('opaque');
    expect(opaque.payloadKeys).toEqual([]);
  });

  it('抓到「TS 声明 Promise<void> 但 Swift resolve 了字典」', () => {
    expect(parseSwiftContracts(syntheticSwift, 'Synthetic.swift').find((entry) => entry.method === 'undeclared')!.payloadKeys).toEqual([
      'hidden',
    ]);
    const ts = `interface V { undeclared(): Promise<void>; }
const p = registerPlugin<V>('Synthetic');`;
    expect(parseTsContracts(ts, 'v.ts')[0]!.payload).toBe('void');
  });

  it('抓到「同名方法在两个文件里声明不一致」', () => {
    const shared = newTypeIndex();
    const a = parseTsContracts(
      `interface A { read(options: { path: string }): Promise<{ data: string }>; }
const p = registerPlugin<A>('Synthetic');`,
      'a.ts',
      shared,
    );
    const b = parseTsContracts(
      `interface B { read(options: { path: string; offset: number }): Promise<{ data: string }>; }
const p = registerPlugin<B>('Synthetic');`,
      'b.ts',
      shared,
    );
    expect(a[0]!.args).toEqual(['path']);
    expect(b[0]!.args).toEqual(['path', 'offset']);
  });

  it('解析器不把注释或三元表达式里的字符串当成键', () => {
    // 传进来的是 `[` 之后的内容，与真实调用一致（`quotedKeys(balanced(body, bracket)[0])`）。
    const body = `"first": a, /* "alsoFake": 2 */ "second": flag ? "directory" : "file"`;
    expect(quotedKeys(body)).toEqual(['first', 'second']);
  });

  it('跨文件类型按 import 解析（TransferPeer / TtsSpeakOptions 形态）', () => {
    const shared = newTypeIndex();
    indexFile(shared, 'src/core/transfer/peer.ts', 'export interface Peer { id: string; name: string; }');
    indexFile(
      shared,
      'src/platform/other.ts',
      `import type { Peer } from '@core/transfer/peer';
export interface Extra { voice?: string; rate?: number }`,
    );
    const parsed = parseTsContracts(
      `import type { Peer } from '@core/transfer/peer';
import type { Extra } from '@platform/other';
interface Bridge { start(options: Peer): Promise<{ port: number; fingerprint: string }>;
  speak(options: { text: string } & Extra): Promise<void>; }
const p = registerPlugin<Bridge>('Synthetic');`,
      'src/platform/bridge.ts',
      shared,
    );
    expect(parsed[0]!.args).toEqual(['id', 'name']);
    expect([...parsed[0]!.payloadKeys].sort()).toEqual(['fingerprint', 'port']);
    // 交叉类型 `{ text } & Extra` 的两个分支都要算进来。
    expect(parsed[1]!.args).toEqual(['text', 'voice', 'rate']);
    expect(parsed[1]!.payload).toBe('void');
  });
});
