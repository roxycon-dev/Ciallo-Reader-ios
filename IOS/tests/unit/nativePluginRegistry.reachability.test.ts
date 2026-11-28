/**
 * nativePluginRegistry.reachability.test.ts
 *
 * iOS 自写 Capacitor 插件「注册 ↔ 桥接 ↔ 调用」三方一致性门禁。
 *
 * 为什么需要这道静态闸（实测，不是推测）：
 *   `@capacitor/core` 的 `registerPlugin` 返回的是 `Proxy`，`get` 对**任意**属性名都返回一个
 *   包装函数（`node_modules/@capacitor/core/dist/index.js:157-173`）。也就是说 TS 里写错一个
 *   方法名，编译器不会报错、构建不会失败，只有在真机调用时才 reject 成
 *   `"Plugin.method()" is not implemented on ios` —— 而本工程的调用点几乎全部
 *   `catch { return null }` / `try { … } catch {}`，于是「方法名写错」与「功能正常降级」
 *   在运行期长得一模一样。同理，`registerPlugin<...>('JsName')` 里的插件名写错，
 *   `isPluginAvailable` 之外没有任何东西会喊。
 *
 * 因此本文件只读**文本**，做四件事：
 *   ① Swift 侧：解析每个 `…: CAPPlugin` 类、它的 `jsName`、`pluginMethods` 里的
 *      `CAPPluginMethod(name:)`、以及以 `@objc func x(_ call: CAPPluginCall)` 形式落地的实现；
 *   ② 注册侧：解析 `ReaderBridgeViewController.swift` 的 `bridge?.registerPluginInstance(X())`；
 *   ③ TS 侧：解析 `registerPlugin<T>('Js')` / `register<T>('Js')` 的插件名与类型实参、
 *      类型实参里声明的接口成员（这就是 JS 对原生下达的契约），以及别名接收者的调用点
 *      （`native.x()` / `this.plugin.y()` / `const documents = registerPlugin(...)` 等）；
 *   ④ 双向对账：TS 声明/调用的方法必须存在于 Swift；Swift 的插件类必须都在桥里注册过。
 *
 * 空壳防护（关键）：所有解析器都是纯函数并单独导出，末尾用**合成负例**证明它们真的会红
 * ——「Swift 缺方法」「插件没注册」「条件编译区里的方法被误当成正式方法」三种都能被抓到。
 *
 * 已知且**故意**未实现的方法/插件不在这里静默放过，而是钉成常量表：表内容与实测不一致
 * （少一条 = 有人补了实现却没更新文档；多一条 = 出现了新的缺口）测试就红。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SWIFT_APP_DIR = path.join(ROOT, 'ios', 'App', 'App');
const SWIFT_PLUGIN_DIR = path.join(SWIFT_APP_DIR, 'Plugins');
const BRIDGE_FILE = path.join(SWIFT_APP_DIR, 'ReaderBridgeViewController.swift');
const TS_DIR = path.join(ROOT, 'src', 'platform', 'ios-native');

/* ══════════════════════════════════════════════════════════════════════════════
 * 解析器（纯函数，可喂合成输入 —— 负例就是这么打的）
 * ════════════════════════════════════════════════════════════════════════════ */

export interface SwiftMethod {
  readonly name: string;
  /** 1-based line of the `@objc func` declaration. */
  readonly line: number;
  /** 方法体落在 `#if DEBUG && targetEnvironment(simulator)` 区里 → Release 构建没有它。 */
  readonly debugOnly: boolean;
}

export interface SwiftPlugin {
  readonly className: string;
  readonly jsName: string;
  readonly file: string;
  /** `@objc func x(_ call: CAPPluginCall)` 落地的实现。 */
  readonly implemented: readonly SwiftMethod[];
  /** `pluginMethods` 里登记的 `CAPPluginMethod(name:)`。 */
  readonly declared: readonly SwiftMethod[];
  /** `CAPPluginMethod` 出现在条件编译区 → 该名字只在 DEBUG+模拟器存在。 */
  readonly declaredDebugOnly: readonly string[];
}

interface SwiftRegion {
  readonly text: string;
  /** 1-based line of the region's first line, so `lineOf(region.text, …)` can be rebased. */
  readonly startLine: number;
  /** 落在 `#if DEBUG && targetEnvironment(simulator)` 里 → Release/真机构建没有这些方法。 */
  readonly debugOnly: boolean;
}

/** 把文本按 `#if`/`#endif` 切段，并标注每段是否落在「DEBUG + 模拟器」条件区内。 */
function splitConditionalRegions(source: string): readonly SwiftRegion[] {
  const lines = source.split(/\r?\n/);
  const segments: SwiftRegion[] = [];
  let buffered: string[] = [];
  let regionStartLine = 1;
  let debugDepth = 0;
  const flush = (endLine: number): void => {
    if (buffered.length > 0) {
      segments.push({ text: buffered.join('\n'), startLine: regionStartLine, debugOnly: debugDepth > 0 });
    }
    buffered = [];
    regionStartLine = endLine;
  };
  lines.forEach((line, index) => {
    const directive = /^\s*#(if|elseif|else|endif)\b(.*)$/.exec(line);
    if (directive === null) {
      if (buffered.length === 0) regionStartLine = index + 1;
      buffered.push(line);
      return;
    }
    flush(index + 2);
    const [, keyword, rest] = directive;
    if (keyword === 'if' && /DEBUG/.test(rest ?? '') && /simulator/.test(rest ?? '')) debugDepth += 1;
    else if (keyword === 'endif') debugDepth = Math.max(0, debugDepth - 1);
  });
  flush(lines.length + 1);
  return segments;
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split(/\r?\n/).length;
}

const SWIFT_CLASS_RE =
  /(^|\n)[ \t]*(?:@objc\([^)]*\)\s*)?(?:public\s+|final\s+|open\s+|internal\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+){/g;
const SWIFT_JS_NAME_RE = /(?:public\s+)?let\s+jsName\s*=\s*"([^"]+)"/;
const SWIFT_OBJC_METHOD_RE = /@objc\s+func\s+([A-Za-z_]\w*)\s*\(\s*_\s*call\s*:\s*CAPPluginCall/g;
const SWIFT_PLUGIN_METHOD_RE = /CAPPluginMethod\s*\(\s*name:\s*"([^"]+)"/g;

/**
 * 找到每个 `…: CAPPlugin` 类的**自身**花括号区间。
 *
 * 必须按类切片：一个 `Plugins/*.swift` 文件里可以有多个类型（`ReaderMangaModelsPlugin.swift`
 * 就有 1100+ 行、含引擎辅助类型），整文件扫描会把别处的方法挪到插件头上。
 */
function findPluginClassSpans(source: string): { className: string; body: string; bodyStart: number }[] {
  const spans: { className: string; body: string; bodyStart: number }[] = [];
  for (const match of source.matchAll(SWIFT_CLASS_RE)) {
    const [, , className, inherits] = match;
    if (!/\bCAPPlugin\b/.test(inherits ?? '')) continue;
    const open = (match.index ?? 0) + match[0].length - 1;
    const body = balancedBody(source, open);
    // `balancedBody` 从 `{` 起算，所以正文第一行就是 `{` 所在行。
    spans.push({ className: className!, body, bodyStart: lineOf(source, open) });
  }
  return spans;
}

/** 解析一个 Swift 文件里的全部 `CAPPlugin` 子类。非插件文件返回空数组。 */
export function parseSwiftPlugins(source: string, file: string): SwiftPlugin[] {
  const spans = findPluginClassSpans(source);
  if (spans.length === 0) return [];

  return spans.map(({ className, body, bodyStart }) => {
    // `jsName` 也按类取：合成语料里一个文件放两个插件时，整文件 `exec` 只会拿到第一个。
    const jsName = SWIFT_JS_NAME_RE.exec(body)?.[1];
    const methods: SwiftMethod[] = [];
    const declared: SwiftMethod[] = [];
    for (const segment of splitConditionalRegions(body)) {
      const base = bodyStart + segment.startLine - 1;
      for (const match of segment.text.matchAll(SWIFT_OBJC_METHOD_RE)) {
        methods.push({
          name: match[1]!,
          line: base + lineOf(segment.text, match.index ?? 0),
          debugOnly: segment.debugOnly,
        });
      }
      for (const match of segment.text.matchAll(SWIFT_PLUGIN_METHOD_RE)) {
        declared.push({
          name: match[1]!,
          line: base + lineOf(segment.text, match.index ?? 0),
          debugOnly: segment.debugOnly,
        });
      }
    }
    return {
      className,
      jsName: jsName ?? `MISSING_JS_NAME_IN_${className}`,
      file,
      implemented: methods,
      declared,
      declaredDebugOnly: declared.filter((method) => method.debugOnly).map((method) => method.name),
    };
  });
}

const BRIDGE_REGISTER_RE = /registerPluginInstance\s*\(\s*([A-Za-z_]\w*)\s*\(/g;

export interface BridgeRegistration {
  readonly className: string;
  readonly line: number;
}

/** 解析 `capacitorDidLoad()` 里的 `bridge?.registerPluginInstance(X())`。 */
export function parseBridgeRegistrations(source: string): BridgeRegistration[] {
  return [...source.matchAll(BRIDGE_REGISTER_RE)].map((match) => ({
    className: match[1]!,
    line: lineOf(source, match.index ?? 0),
  }));
}

export interface TsRegisterSite {
  readonly file: string;
  readonly line: number;
  /** `registerPlugin<...>('ReaderDocuments')` 里的字符串。 */
  readonly plugin: string;
  /** 泛型实参原文（接口名或内联对象字面量类型）。 */
  readonly typeArg: string;
  /** 这个插件对象在 JS 侧可能被叫的名字（用于在文件内配调用点）。 */
  readonly aliases: readonly string[];
}

export interface TsMemberRef {
  readonly plugin: string;
  readonly method: string;
  readonly file: string;
  readonly line: number;
  /** `interface` = 契约声明；`alias` = `native.x()` 这类调用点；`direct` = `registerPlugin(…).x()`。 */
  readonly via: 'interface' | 'alias' | 'direct';
}

export interface TsParse {
  readonly sites: readonly TsRegisterSite[];
  readonly members: readonly TsMemberRef[];
  /** 文件里定义过的全部 `interface X { … }` 成员表，供泛型实参按名解析。 */
  readonly interfaces: ReadonlyMap<string, TsInterface>;
}

const TS_REGISTER_RE = /(?:registerPlugin|register)\s*<([\s\S]{0,1200}?)>\s*\(\s*'([^']+)'\s*\)/g;
const TS_INTERFACE_RE = /interface\s+([A-Za-z_]\w*)(?:\s+extends\s+[^{]+)?\s*{/g;
/** 接口体里的**可调用**成员（属性成员没有 `(`）。 */
const TS_CALLABLE_MEMBER_RE = /([A-Za-z_$][\w$]*)\s*\??\s*\(/g;

/** 从 `start`（指向 `{`）开始做括号平衡，返回内部文本。 */
function balancedBody(source: string, start: number): string {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, index);
    }
  }
  return source.slice(start + 1);
}

export interface MemberOffset {
  readonly name: string;
  /** Offset of the member name *inside the parsed body*, so callers can rebase to a file line. */
  readonly offset: number;
}

export function parseInterfaceMembers(body: string): MemberOffset[] {
  const names = new Map<string, number>();
  for (const match of body.matchAll(TS_CALLABLE_MEMBER_RE)) {
    const name = match[1]!;
    // 排除 `fn(x: { a: string })` 里嵌套对象类型的伪命中：只有当名字前面是
    // 行首/`;`/`{`/`}`/`,`/`|`/`&` 这类成员边界时才认。
    const before = body.slice(0, match.index ?? 0);
    const boundary = /(?:^|[;{},|&\n])\s*$/.test(before) || /\breadonly\s+$/.test(before);
    if (!boundary) continue;
    if (!names.has(name)) names.set(name, match.index ?? 0);
  }
  return [...names].map(([name, offset]) => ({ name, offset }));
}

interface TsInterface {
  readonly members: readonly MemberOffset[];
  /** Absolute offset of the body's first character in the file source. */
  readonly bodyStart: number;
}

/** 从一个 `registerPlugin<…>` 的类型实参里推出「JS 期望的方法名」及其在文件里的绝对位置。 */
export function methodsFromTypeArg(
  typeArg: string,
  typeArgStart: number,
  interfaces: ReadonlyMap<string, TsInterface>,
): { name: string; index: number }[] {
  const out = new Map<string, number>();
  if (typeArg.trim().startsWith('{')) {
    const open = typeArg.indexOf('{');
    const bodyStart = typeArgStart + open + 1;
    for (const member of parseInterfaceMembers(balancedBody(typeArg, open))) {
      if (!out.has(member.name)) out.set(member.name, bodyStart + member.offset);
    }
    return [...out].map(([name, index]) => ({ name, index }));
  }
  for (const match of typeArg.matchAll(/\b([A-Z][\w$]*)\b/g)) {
    const declaration = interfaces.get(match[1]!);
    if (declaration === undefined) continue;
    for (const member of declaration.members) {
      if (!out.has(member.name)) out.set(member.name, declaration.bodyStart + member.offset);
    }
  }
  return [...out].map(([name, index]) => ({ name, index }));
}

/**
 * 从 `registerPlugin<` 往前找「这个 proxy 被赋给了谁」。
 *
 * 每条模式都限定在**同一行**内（`[^;=\n]`），否则 `constructor(a: FileSystemApi,\n
 * private readonly native: … = nonThenablePlugin(` 会把 `fs` 也当成别名 —— 实测如此，
 * 于是 `this.fs.writeFile(...)` 被误判成对 `ReaderMangaModels.writeFile` 的调用。
 */
function aliasesFor(source: string, index: number): string[] {
  const win = source.slice(Math.max(0, index - 400), index);
  const aliases = new Set<string>();
  const cases: RegExp[] = [
    /([A-Za-z_$][\w$]*)\s*\?\?=\s*$/,                                                     // x ??= registerPlugin(
    /([A-Za-z_$][\w$]*)\s*\?\?=\s*nonThenablePlugin\(\s*$/,                                // x ??= nonThenablePlugin(
    /([A-Za-z_$][\w$]*)\s*:\s*[^;=\n]*=\s*(?:await\s+)?(?:nonThenablePlugin\(\s*)?$/,       // private readonly x: T = (nonThenablePlugin|)
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:nonThenablePlugin\(\s*)?$/, // const x = (nonThenablePlugin|)
  ];
  for (const pattern of cases) {
    const match = pattern.exec(win);
    if (match?.[1]) aliases.add(match[1]);
  }
  return [...aliases];
}

export function parseTypeScript(source: string, file: string): TsParse {
  const interfaces = new Map<string, TsInterface>();
  for (const match of source.matchAll(TS_INTERFACE_RE)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    interfaces.set(match[1]!, { members: parseInterfaceMembers(balancedBody(source, open)), bodyStart: open + 1 });
  }

  const sites: TsRegisterSite[] = [];
  const members: TsMemberRef[] = [];
  for (const match of source.matchAll(TS_REGISTER_RE)) {
    const typeArg = match[1]!;
    const plugin = match[2]!;
    const index = match.index ?? 0;
    const typeArgStart = index + match[0].indexOf(typeArg);
    const aliases = aliasesFor(source, index);
    sites.push({ file, line: lineOf(source, index), plugin, typeArg, aliases });
    for (const method of methodsFromTypeArg(typeArg, typeArgStart, interfaces)) {
      members.push({ plugin, method: method.name, file, line: lineOf(source, method.index), via: 'interface' });
    }
    // `registerPlugin<…>('X').method(` —— 直接挂在 proxy 上的调用。
    const tail = source.slice(index + match[0].length, index + match[0].length + 200);
    const direct = /^\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/.exec(tail);
    if (direct !== null) {
      members.push({
        plugin,
        method: direct[1]!,
        file,
        line: lineOf(source, index + match[0].length),
        via: 'direct',
      });
    }
  }

  // 别名调用点：`native.x(...)` / `this.native.x(...)` / `documents?.x(...)`。
  for (const site of sites) {
    for (const alias of site.aliases) {
      const callRe = new RegExp(
        `(?:^|[^\\w$.])(?:this\\.)?${alias.replace(/[$]/g, '\\$')}\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`,
        'g',
      );
      for (const call of source.matchAll(callRe)) {
        members.push({
          plugin: site.plugin,
          method: call[1]!,
          file,
          line: lineOf(source, call.index ?? 0),
          via: 'alias',
        });
      }
    }
  }

  return { sites, members, interfaces };
}

/* ══════════════════════════════════════════════════════════════════════════════
 * 语料装载
 * ════════════════════════════════════════════════════════════════════════════ */

function swiftFiles(): { file: string; source: string }[] {
  return readdirSync(SWIFT_PLUGIN_DIR)
    .filter((name) => name.endsWith('.swift'))
    .sort()
    .map((name) => ({
      file: path.relative(ROOT, path.join(SWIFT_PLUGIN_DIR, name)).replace(/\\/g, '/'),
      source: readFileSync(path.join(SWIFT_PLUGIN_DIR, name), 'utf8'),
    }));
}

function tsFiles(): { file: string; source: string }[] {
  return readdirSync(TS_DIR)
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => ({
      file: path.relative(ROOT, path.join(TS_DIR, name)).replace(/\\/g, '/'),
      source: readFileSync(path.join(TS_DIR, name), 'utf8'),
    }));
}

const bridgeSource = readFileSync(BRIDGE_FILE, 'utf8');
const registrations = parseBridgeRegistrations(bridgeSource);
const swiftCorpus = swiftFiles().flatMap(({ file, source }) => parseSwiftPlugins(source, file));
const tsCorpus = tsFiles().map(({ file, source }) => parseTypeScript(source, file));

/** Capacitor `CAPPlugin` 基类自带、不经 `pluginMethods` 登记的方法。 */
const CAPACITOR_BASE_METHODS = new Set(['addListener', 'removeListener', 'removeAllListeners', 'notifyListeners']);

/**
 * 已知缺口：TS 里出现、Swift 里**没有任何** `jsName` 与之对应的插件。
 *
 * 这些不是「名字写错了」，而是三个端口目前**完全没有原生实现**（Swift 源文件也不存在）：
 * `ReaderHiddenPage.swift` / `ReaderSpeechPlayer.swift` / `ReaderSpeechSocket.swift`
 * 在 `ios/` 全树都搜不到。调用方都有兜底（返回 null / 抛固定文案 / 走 web 实现），
 * 所以功能上是「静默降级」，静态上必须记账 —— 一旦有人补了实现，这张表就对不上，测试会红，
 * 逼着把文档与断言一起更新。
 *
 * 曾经还有第四个：`ReaderPdf`（`pdfRender.ts` 注册 `info`/`render`/`close`）。它已经在同一轮
 * 被改成走真正注册过的 `ReaderDocuments.renderPdf` + `readRange`，所以从这张表里移除。
 * `docs/PLUGIN_REACHABILITY.md` §4 记录了这件事。
 */
const KNOWN_ABSENT_PLUGINS = ['ReaderHiddenPage', 'ReaderSpeechPlayer', 'ReaderSpeechSocket'] as const;

/**
 * 已知缺口：TS 对 `ReaderDevice` 的**可选**方法声明，Swift 的 `pluginMethods` 里没有。
 *
 * 三条都是「契约声明 + 显式降级」，不是笔误：调用点在 Swift 补齐前**不发桥调用**
 * （`processExitHistory.ts` 直接 return `[]`；`transferNotification.ts` 由
 * `TRANSFER_NOTIFICATION_METHODS = false` 闸住），因此这里只允许它们作为**类型声明**存在。
 * 末条断言会检查它们真的没有被调用 —— 声明和调用是两种不同的风险，不能混为一谈。
 */
const KNOWN_ABSENT_METHODS: readonly { plugin: string; method: string; reason: string }[] = [
  { plugin: 'ReaderDevice', method: 'processExitReasons', reason: 'processExitHistory.ts：仅类型声明，Swift 未实现，调用点不发桥请求' },
  { plugin: 'ReaderDevice', method: 'publishTransferNotification', reason: 'transferNotification.ts：仅类型声明，被 TRANSFER_NOTIFICATION_METHODS=false 闸住' },
  { plugin: 'ReaderDevice', method: 'clearTransferNotification', reason: 'transferNotification.ts：仅类型声明，被 TRANSFER_NOTIFICATION_METHODS=false 闸住' },
];

/* ══════════════════════════════════════════════════════════════════════════════
 * 对账
 * ════════════════════════════════════════════════════════════════════════════ */

interface Audit {
  readonly registeredClasses: ReadonlySet<string>;
  readonly unregisteredSwiftPlugins: readonly string[];
  readonly unknownRegistrations: readonly string[];
  /** Swift 有插件、TS 从未 `registerPlugin` 过的 jsName（= 注册了但 JS 摸不到）。 */
  readonly unreachableJsnNames: readonly string[];
  /** TS 用到的插件名，Swift 里没有对应 jsName。 */
  readonly missingPlugins: readonly { plugin: string; sites: readonly TsRegisterSite[] }[];
  /** 针对**存在**的插件：TS 声明/调用、Swift 却没有的方法。 */
  readonly missingMethods: readonly TsMemberRef[];
  /** Swift 暴露但 TS 从未声明/调用的方法（信息性）。 */
  readonly unusedSwiftMethods: readonly { plugin: string; method: string }[];
  /** `pluginMethods` 登记了、但没有 `@objc func` 落地的名字（= 桥会报未实现）。 */
  readonly declaredWithoutImplementation: readonly { plugin: string; method: string; line: number }[];
  /** 有 `@objc func` 但没在 `pluginMethods` 登记（= JS 调不到）。 */
  readonly implementedWithoutDeclaration: readonly { plugin: string; method: string; line: number }[];
}

function audit(
  swiftPlugins: readonly SwiftPlugin[],
  bridgeRegistrations: readonly BridgeRegistration[],
  parses: readonly TsParse[],
): Audit {
  const swiftByJsName = new Map(swiftPlugins.map((plugin) => [plugin.jsName, plugin]));
  const registeredClasses = new Set(bridgeRegistrations.map((entry) => entry.className));
  const swiftClassNames = new Set(swiftPlugins.map((plugin) => plugin.className));

  const sitesByName = new Map<string, TsRegisterSite[]>();
  for (const parse of parses) {
    for (const site of parse.sites) {
      const list = sitesByName.get(site.plugin) ?? [];
      list.push(site);
      sitesByName.set(site.plugin, list);
    }
  }

  const missingPlugins = [...sitesByName.entries()]
    .filter(([name]) => !swiftByJsName.has(name))
    .map(([plugin, sites]) => ({ plugin, sites }));

  // 同一处缺口常被「接口声明 + 每个调用点」各记一次；报告里只保留首次出现。
  const seen = new Set<string>();
  const dedupe = (refs: readonly TsMemberRef[]): TsMemberRef[] =>
    refs.filter((ref) => {
      const key = `${ref.file}:${ref.line} ${ref.plugin}.${ref.method}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  const missingMethods: TsMemberRef[] = [];
  for (const parse of parses) {
    for (const member of parse.members) {
      const plugin = swiftByJsName.get(member.plugin);
      if (plugin === undefined) continue; // 整个插件缺失，已在 missingPlugins 记账
      if (CAPACITOR_BASE_METHODS.has(member.method)) continue;
      if (KNOWN_ABSENT_METHODS.some((entry) => entry.plugin === member.plugin && entry.method === member.method)) continue;
      const has = plugin.implemented.some((method) => method.name === member.method)
        || plugin.declared.some((method) => method.name === member.method);
      if (!has) missingMethods.push(member);
    }
  }

  const calledByName = new Map<string, Set<string>>();
  for (const parse of parses) {
    for (const member of parse.members) {
      const set = calledByName.get(member.plugin) ?? new Set<string>();
      set.add(member.method);
      calledByName.set(member.plugin, set);
    }
  }

  const unusedSwiftMethods: { plugin: string; method: string }[] = [];
  const declaredWithoutImplementation: { plugin: string; method: string; line: number }[] = [];
  const implementedWithoutDeclaration: { plugin: string; method: string; line: number }[] = [];
  for (const plugin of swiftPlugins) {
    const called = calledByName.get(plugin.jsName) ?? new Set<string>();
    for (const method of plugin.implemented) {
      if (!called.has(method.name)) unusedSwiftMethods.push({ plugin: plugin.jsName, method: method.name });
      if (!plugin.declared.some((entry) => entry.name === method.name)) {
        implementedWithoutDeclaration.push({ plugin: plugin.jsName, method: method.name, line: method.line });
      }
    }
    for (const method of plugin.declared) {
      if (!plugin.implemented.some((entry) => entry.name === method.name)) {
        declaredWithoutImplementation.push({ plugin: plugin.jsName, method: method.name, line: method.line });
      }
    }
  }

  return {
    registeredClasses,
    unregisteredSwiftPlugins: [...swiftClassNames].filter((name) => !registeredClasses.has(name)).sort(),
    unknownRegistrations: [...registeredClasses].filter((name) => !swiftClassNames.has(name)).sort(),
    unreachableJsnNames: [...swiftByJsName.keys()].filter((name) => !sitesByName.has(name)).sort(),
    missingPlugins,
    missingMethods: dedupe(missingMethods),
    unusedSwiftMethods,
    declaredWithoutImplementation,
    implementedWithoutDeclaration,
  };
}

const REPORT = audit(swiftCorpus, registrations, tsCorpus);

function describeRef(ref: TsMemberRef): string {
  return `${ref.file}:${ref.line} ${ref.plugin}.${ref.method}() [${ref.via}]`;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * 语料自证：先证明解析器在真实语料上「有东西可抓」
 * ════════════════════════════════════════════════════════════════════════════ */

describe('native plugin registry — 语料自证（防空壳）', () => {
  it('Swift 侧解析到 11 个 CAPPlugin 子类与它们的 jsName', () => {
    const expected = [
      ['OrientationPlugin', 'Orientation'],
      ['ReaderBackgroundDownloadsPlugin', 'ReaderBackgroundDownloads'],
      ['ReaderDevicePlugin', 'ReaderDevice'],
      ['ReaderDocumentsPlugin', 'ReaderDocuments'],
      ['ReaderHttpPlugin', 'ReaderHttp'],
      ['ReaderKeychainPlugin', 'ReaderKeychain'],
      ['ReaderMangaModelsPlugin', 'ReaderMangaModels'],
      ['ReaderTransferArchivePlugin', 'ReaderTransferArchive'],
      ['ReaderTransferPlugin', 'ReaderTransfer'],
      ['ReaderWebsitePlugin', 'ReaderWebsite'],
      ['TtsPlugin', 'Tts'],
    ];
    expect(swiftCorpus.map((plugin) => [plugin.className, plugin.jsName]).sort()).toEqual(expected);
  });

  it('Swift 侧解析到 ≥70 个 pluginMethods 与 ≥70 个 @objc func 实现', () => {
    const declared = swiftCorpus.reduce((total, plugin) => total + plugin.declared.length, 0);
    const implemented = swiftCorpus.reduce((total, plugin) => total + plugin.implemented.length, 0);
    expect(declared).toBeGreaterThanOrEqual(70);
    expect(implemented).toBeGreaterThanOrEqual(70);
    // 登记的 11 个插件在 `pluginMethods` 里合计至少有这么多方法，逐个数出来的下界。
    expect(swiftCorpus.every((plugin) => plugin.declared.length >= 2)).toBe(true);
  });

  it('桥里解析到 11 条 registerPluginInstance，且都落到真实存在的类', () => {
    expect(registrations.map((entry) => entry.className).sort()).toEqual([
      'OrientationPlugin',
      'ReaderBackgroundDownloadsPlugin',
      'ReaderDevicePlugin',
      'ReaderDocumentsPlugin',
      'ReaderHttpPlugin',
      'ReaderKeychainPlugin',
      'ReaderMangaModelsPlugin',
      'ReaderTransferArchivePlugin',
      'ReaderTransferPlugin',
      'ReaderWebsitePlugin',
      'TtsPlugin',
    ]);
    expect(REPORT.unknownRegistrations).toEqual([]);
  });

  it('TS 侧解析到 ≥40 个 registerPlugin/register 站点与 ≥20 条接口契约', () => {
    const sites = tsCorpus.reduce((total, parse) => total + parse.sites.length, 0);
    const interfaceMembers = tsCorpus.reduce(
      (total, parse) => total + [...parse.interfaces.values()].reduce((sum, entry) => sum + entry.members.length, 0),
      0,
    );
    expect(sites).toBeGreaterThanOrEqual(40);
    expect(interfaceMembers).toBeGreaterThanOrEqual(20);
    expect(tsCorpus.some((parse) => parse.interfaces.size > 0)).toBe(true);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 门禁 A：没有「Swift 插件没被注册」
 * ════════════════════════════════════════════════════════════════════════════ */

describe('门禁 A：Swift 的每个 CAPPlugin 都必须在 ReaderBridgeViewController 里注册', () => {
  it('零个未注册的 Swift 插件', () => {
    expect(REPORT.unregisteredSwiftPlugins).toEqual([]);
  });

  it('零个「注册了但 Swift 里没有这个类」', () => {
    expect(REPORT.unknownRegistrations).toEqual([]);
  });

  it('注册过的 jsName 全部被 TS 引用（没有「注册了但 JS 摸不到」）', () => {
    expect(REPORT.unreachableJsnNames).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 门禁 B：没有「TS 调用/声明了 Swift 不存在的方法」
 * ════════════════════════════════════════════════════════════════════════════ */

describe('门禁 B：TS 的每个方法引用都必须能在对应 Swift 插件里找到', () => {
  it('零个缺失方法（已登记的插件）', () => {
    expect(REPORT.missingMethods.map(describeRef)).toEqual([]);
  });

  it('已知缺口被钉死：缺失插件集合必须与该常量表完全一致', () => {
    const missing = REPORT.missingPlugins.map((entry) => entry.plugin).sort();
    expect(missing).toEqual([...KNOWN_ABSENT_PLUGINS].sort());
  });

  it('已知缺失方法被钉死：那三条 ReaderDevice 声明必须仍然「Swift 没有」且「没人调用」', () => {
    const device = swiftCorpus.find((plugin) => plugin.jsName === 'ReaderDevice')!;
    for (const entry of KNOWN_ABSENT_METHODS) {
      // 逐条复核：Swift 侧确实没有这个 `pluginMethods` 条目，也没有 `@objc func` 落地。
      expect(
        device.declared.some((method) => method.name === entry.method),
        `${entry.plugin}.${entry.method} 已经在 Swift 的 pluginMethods 里了 —— 请同步更新 KNOWN_ABSENT_METHODS`,
      ).toBe(false);
      expect(device.implemented.some((method) => method.name === entry.method)).toBe(false);
      // 且 TS 不只是声明：**不得**把它当成真实调用目标（否则「可选降级」会变成
      // 「每次读诊断都发一次注定 reject 的桥调用」—— 这正是本轮修掉的 bug）。
      const invoked = tsCorpus.some((parse) =>
        parse.members.some(
          (member) =>
            member.plugin === entry.plugin && member.method === entry.method && member.via !== 'interface',
        ),
      );
      expect(invoked, `${entry.plugin}.${entry.method} 变成了真实调用：${entry.reason}`).toBe(false);
    }
  });

  it('pluginMethods 登记的名字都有 @objc func 落地（否则桥只会报未实现）', () => {
    expect(
      REPORT.declaredWithoutImplementation.map((entry) => `${entry.plugin}.${entry.method}`),
    ).toEqual([]);
  });

  it('每个 @objc func 都在 pluginMethods 里登记过（否则 JS 调不到）', () => {
    expect(
      REPORT.implementedWithoutDeclaration.map((entry) => `${entry.plugin}.${entry.method}@${entry.line}`),
    ).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 负例：证明上面的绿不是「解析器什么也没抓到」
 * ════════════════════════════════════════════════════════════════════════════ */

describe('负例：合成语料必须能抓出四类问题（证明解析器不空转）', () => {
  const syntheticSwift = `
import Capacitor

@objc(SyntheticPlugin)
public class SyntheticPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SyntheticPlugin"
    public let jsName = "Synthetic"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "realMethod", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "declaredOnly", returnType: CAPPluginReturnPromise),
    ]

    @objc func realMethod(_ call: CAPPluginCall) { call.resolve() }
    @objc func undeclaredMethod(_ call: CAPPluginCall) { call.resolve() }
}

@objc(OrphanPlugin)
public class OrphanPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OrphanPlugin"
    public let jsName = "Orphan"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "ping", returnType: CAPPluginReturnPromise)
    ]
    @objc func ping(_ call: CAPPluginCall) { call.resolve() }
}
`;

  const syntheticBridge = `
class SyntheticBridge: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SyntheticPlugin())
        bridge?.registerPluginInstance(GhostPlugin())
    }
}
`;

  it('抓到「Swift 有插件但没注册」与「注册了不存在的类」', () => {
    const plugins = parseSwiftPlugins(syntheticSwift, 'Synthetic.swift');
    expect(plugins.map((plugin) => plugin.className)).toEqual(['SyntheticPlugin', 'OrphanPlugin']);
    const parsed = audit(plugins, parseBridgeRegistrations(syntheticBridge), []);
    expect(parsed.unregisteredSwiftPlugins).toEqual(['OrphanPlugin']);
    expect(parsed.unknownRegistrations).toEqual(['GhostPlugin']);
  });

  it('抓到「登记了但没实现」与「实现了但没登记」', () => {
    const plugins = parseSwiftPlugins(syntheticSwift, 'Synthetic.swift');
    const parsed = audit(plugins, [], []);
    expect(parsed.declaredWithoutImplementation.map((entry) => `${entry.plugin}.${entry.method}`)).toEqual([
      'Synthetic.declaredOnly',
    ]);
    expect(parsed.implementedWithoutDeclaration.map((entry) => `${entry.plugin}.${entry.method}`)).toEqual([
      'Synthetic.undeclaredMethod',
    ]);
  });

  it('抓到「TS 调了 Swift 没有的方法」与「TS 用了不存在的插件」', () => {
    const ts = `
interface SyntheticNative {
  realMethod(options: { a: string }): Promise<void>;
  typoMethod(options: { a: string }): Promise<void>;
}
const nativePlugin: SyntheticNative = nonThenablePlugin(registerPlugin<SyntheticNative>('Synthetic'));
const other = registerPlugin<{ ghostMethod(): Promise<void> }>('GhostPlugin');
export async function run(): Promise<void> {
  await nativePlugin.realMethod({ a: 'x' });
  await nativePlugin.typoMethod({ a: 'x' });
  await other.ghostMethod();
}
`;
    const parsedTs = parseTypeScript(ts, 'synthetic.ts');
    expect(parsedTs.sites.map((site) => site.plugin)).toEqual(['Synthetic', 'GhostPlugin']);
    // 别名必须真的配到调用点，否则「缺方法」可能只是因为一条调用都没识别出来。
    expect(parsedTs.members.filter((member) => member.via === 'alias').map((member) => member.method).sort()).toEqual([
      'ghostMethod',
      'realMethod',
      'typoMethod',
    ]);
    const plugins = parseSwiftPlugins(syntheticSwift, 'Synthetic.swift');
    const parsed = audit(plugins, [], [parsedTs]);
    expect(parsed.missingPlugins.map((entry) => entry.plugin)).toEqual(['GhostPlugin']);
    // 声明处 + 调用处各一条：两处都必须指向 `typoMethod`，且行号落在真实行上。
    const reported = parsed.missingMethods.map(describeRef).sort();
    expect(reported).toHaveLength(2);
    expect(reported.every((line) => line.includes('Synthetic.typoMethod()'))).toBe(true);
    expect(reported.some((line) => line.endsWith('[interface]'))).toBe(true);
    expect(reported.some((line) => line.endsWith('[alias]'))).toBe(true);
    // 反面确认：`realMethod` 与 Capacitor 基类的 `addListener` 不会被误报。
    expect(parsed.missingMethods.some((member) => member.method === 'realMethod')).toBe(false);
  });

  it('抓到「方法只写在 #if DEBUG && targetEnvironment(simulator) 里」', () => {
    const conditional = `
public class ConditionalPlugin: CAPPlugin, CAPBridgedPlugin {
    let jsName = "Conditional"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "always", returnType: CAPPluginReturnPromise),
    ]
    @objc func always(_ call: CAPPluginCall) { call.resolve() }
    #if DEBUG && targetEnvironment(simulator)
    @objc func debugOnly(_ call: CAPPluginCall) { call.resolve() }
    #endif
}
`;
    const [plugin] = parseSwiftPlugins(conditional, 'Conditional.swift');
    expect(plugin!.implemented.map((method) => `${method.name}:${method.debugOnly}`)).toEqual([
      'always:false',
      'debugOnly:true',
    ]);
  });

  it('真实语料里确实存在条件编译方法（说明 debugOnly 标注不是恒假）', () => {
    const debugOnly = swiftCorpus.flatMap((plugin) =>
      plugin.implemented.filter((method) => method.debugOnly).map((method) => `${plugin.jsName}.${method.name}`),
    );
    // `ReaderMangaModels.mangaJaNaiSelfTest` 的方法体在 `#if DEBUG && targetEnvironment(simulator)`
    // 里（`ReaderMangaModelsPlugin.swift:938-1135`），且它的 `pluginMethods` 条目也在条件区内
    // （`:29-31`）—— 这条断言同时证明解析器真的读到了 `#if` 而不是把所有东西都当常驻。
    expect(debugOnly).toEqual(['ReaderMangaModels.mangaJaNaiSelfTest']);
    const manga = swiftCorpus.find((plugin) => plugin.jsName === 'ReaderMangaModels')!;
    expect(manga.declaredDebugOnly).toEqual(['mangaJaNaiSelfTest']);
    // 对照组：`ReaderHttp.fixture` 的 **方法** 常驻（`pluginMethods` 里也常驻，见 `:20`），
    // 只有方法体内部用 `#if` 分支 —— 不能把它误判成「Release 里不存在」。
    const http = swiftCorpus.find((plugin) => plugin.jsName === 'ReaderHttp')!;
    expect(http.declaredDebugOnly).toEqual([]);
    expect(http.implemented.find((method) => method.name === 'fixture')?.debugOnly).toBe(false);
  });

  it('真实语料里 attas 与接口契约都非空（不是只靠单一来源）', () => {
    const viaCount = new Map<string, number>();
    for (const parse of tsCorpus) {
      for (const member of parse.members) {
        viaCount.set(member.via, (viaCount.get(member.via) ?? 0) + 1);
      }
    }
    expect(viaCount.get('interface') ?? 0).toBeGreaterThanOrEqual(20);
    expect(viaCount.get('alias') ?? 0).toBeGreaterThanOrEqual(40);
    expect(viaCount.get('direct') ?? 0).toBeGreaterThanOrEqual(1);
  });
});
