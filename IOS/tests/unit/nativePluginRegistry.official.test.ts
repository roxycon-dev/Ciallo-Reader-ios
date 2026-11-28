/**
 * nativePluginRegistry.official.test.ts
 *
 * 官方 Capacitor 插件的「JS 引用 ↔ 原生类 ↔ iOS 桥注册」三方一致性门禁。
 *
 * ## 为什么需要它（与 `nativePluginRegistry.reachability.test.ts` 的分工）
 *
 * 兄弟文件只解析 `ios/App/App/Plugins/*.swift`（11 个自写插件）。但 TS 侧还有
 * **11 个官方 `@capacitor/*` 包**的调用面（`Filesystem` / `CapacitorSQLite` / `Preferences` …），
 * 那部分的可用性完全取决于 `ios/App/App/capacitor.config.json` 的 `packageClassList`
 * —— 它由 `npx cap sync ios` 生成，是 iOS 真正会 `registerPluginInstance` 的类清单。
 * 这份清单在仓库里**没有任何测试覆盖**（实测：`grep packageClassList tests/` 零命中），
 * 也就是说某天有人 `npm i @capacitor/foo` 而忘了 `cap sync`，TS 会编译通过、
 * 单测全绿，只有真机上 `Capacitor.isPluginAvailable('Foo')` 是 false。
 *
 * ## 为什么不能把类名硬编码进测试
 *
 * `packageClassList` 里的是 **Objective-C 运行时类名**，不是 Swift 类名：
 *   · `@capacitor/network` 的 Swift 类是 `NetworkPlugin`，但源码写着 `@objc(CAPNetworkPlugin)`，
 *     所以清单里是 `CAPNetworkPlugin`；
 *   · `@capacitor/keyboard` 根本没有 Swift，只有 `KeyboardPlugin.m` 里的
 *     `CAP_PLUGIN(KeyboardPlugin, "Keyboard", …)`。
 * 硬编码会在升级时静默腐烂。因此本文件从 **`node_modules` 里已安装的包源码**重新推导
 * ObjC 类名，再和清单对账 —— 清单错了、包升级改了类名、依赖装了但没 sync，三种都会红。
 *
 * ## 覆盖面
 *
 *   ① `package.json` 的 `dependencies` 里每个 `@capacitor/*` 包，在 `node_modules` 里
 *      必须真的有 iOS 原生源码，且能从中解析出至少一个 `CAPPlugin` 子类（含 ObjC 宏形式）；
 *   ② TS（`src/**`）`import` 过的每个 `@capacitor/*` 包，其 ObjC 类必须出现在
 *      `packageClassList` 里 —— 否则 JS 有调用点、原生没注册；
 *   ③ `packageClassList` 里的每一条都必须能对上已安装包的真实类名 —— 否则 sync 出了幽灵条目；
 *   ④ 清单无重复、无跨包类名冲突（同名会在链接期互相顶掉）。
 *
 * 解析器全部是导出的纯函数，末尾用**合成负例**逐项证明它们会红（含 `#if DEBUG` 条件编译、
 * `@objc(...)` 重命名、纯 ObjC `CAP_PLUGIN` 三种真实形态）。
 *
 * ⚠️ 本文件**只读文本**：不 import 任何 `@capacitor` 包、不跑 `cap`、不构建。
 *   因此它能在 Windows 上运行；无法验证的部分见 `docs/PLUGIN_REACHABILITY.md`。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const NODE_MODULES = path.join(ROOT, 'node_modules');
const PACKAGE_JSON = path.join(ROOT, 'package.json');
const IOS_CONFIG = path.join(ROOT, 'ios', 'App', 'App', 'capacitor.config.json');
const SRC_DIR = path.join(ROOT, 'src');

/** `@capacitor/x` 与 `@capacitor-community/x` 都算官方插件作用域。 */
const CAPACITOR_PACKAGE_RE = /^@capacitor(?:-community)?\//;

/* ══════════════════════════════════════════════════════════════════════════════
 * 解析器（纯函数 —— 合成负例直接喂它们）
 * ════════════════════════════════════════════════════════════════════════════ */

export interface ObjcPluginClass {
  /** Objective-C 运行时类名 —— 也就是 `packageClassList` 里该出现的那个字符串。 */
  readonly objcName: string;
  /** 源码里 `class` 关键字后面的 Swift 类名（ObjC 形式时与 `objcName` 相同）。 */
  readonly declaredClass: string;
  readonly jsName: string | null;
  readonly file: string;
  readonly line: number;
  readonly language: 'swift' | 'objc';
  /** 声明落在 `#if DEBUG …` 区里 → Release 构建没有这个类。 */
  readonly debugOnly: boolean;
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split(/\r?\n/).length;
}

/** 逐行标注「这一行是否落在 `#if DEBUG` 条件区内」。 */
function debugOnlyLineFlags(source: string): boolean[] {
  const flags: boolean[] = [];
  let depth = 0;
  for (const line of source.split(/\r?\n/)) {
    const directive = /^\s*#(if|elseif|else|endif)\b(.*)$/.exec(line);
    if (directive !== null) {
      const [, keyword, rest] = directive;
      if (keyword === 'if' && /\bDEBUG\b/.test(rest ?? '')) depth += 1;
      else if (keyword === 'endif') depth = Math.max(0, depth - 1);
    }
    flags.push(depth > 0);
  }
  return flags;
}

/** 从 `start`（指向 `{`）起做花括号平衡，返回内部文本。 */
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

/** `@objc(ObjcName)` 紧邻 `class SwiftName: … CAPPlugin …` —— 官方包最常见形态。 */
const SWIFT_OBJC_NAMED_PLUGIN_RE =
  /@objc\(([A-Za-z_]\w*)\)\s*(?:public\s+|final\s+|open\s+|internal\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
/** 无 `@objc(...)` 的插件类：Swift 类名即 ObjC 运行时名（CAPPlugin 继承 NSObject）。 */
const SWIFT_PLAIN_PLUGIN_RE =
  /(^|\n)[ \t]*(?:public\s+|final\s+|open\s+|internal\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
/** 纯 ObjC 插件：`CAP_PLUGIN(KeyboardPlugin, "Keyboard", …)`。 */
const OBJC_CAP_PLUGIN_RE = /CAP_PLUGIN\s*\(\s*([A-Za-z_]\w*)\s*,\s*"([^"]+)"/g;
const SWIFT_JS_NAME_RE = /(?:public\s+)?(?:let|var)\s+jsName\s*=\s*"([^"]+)"/;

/**
 * 从一个 Swift/ObjC 源文件里解析出全部 Capacitor 插件类。
 *
 * 三种声明形态都要认，且必须区分「类名」与「ObjC 运行时名」——
 * 把 `NetworkPlugin` 当成清单条目，就会对着正确的 `CAPNetworkPlugin` 报假错。
 */
export function parseObjcPluginClasses(source: string, file: string, language: 'swift' | 'objc'): ObjcPluginClass[] {
  const flags = debugOnlyLineFlags(source);
  const out: ObjcPluginClass[] = [];

  if (language === 'swift') {
    const claimed = new Set<number>();
    for (const match of source.matchAll(SWIFT_OBJC_NAMED_PLUGIN_RE)) {
      const [, objcName, declaredClass, inherits] = match;
      if (!/\bCAPPlugin\b/.test(inherits ?? '')) continue;
      const open = (match.index ?? 0) + match[0].length - 1;
      claimed.add(match.index ?? 0);
      out.push({
        objcName: objcName!,
        declaredClass: declaredClass!,
        jsName: SWIFT_JS_NAME_RE.exec(balancedBody(source, open))?.[1] ?? null,
        file,
        line: lineOf(source, match.index ?? 0),
        language,
        debugOnly: flags[lineOf(source, match.index ?? 0) - 1] === true,
      });
    }
    for (const match of source.matchAll(SWIFT_PLAIN_PLUGIN_RE)) {
      const at = match.index ?? 0;
      if (claimed.has(at)) continue;
      const [, , declaredClass, inherits] = match;
      if (!/\bCAPPlugin\b/.test(inherits ?? '')) continue;
      // 同一行前面若已带 `@objc(Name)`，第一轮已经收过，别把类名再记一条。
      const lineStart = source.lastIndexOf('\n', at) + 1;
      const before = source.slice(Math.max(0, lineStart - 200), at + (match[1]?.length ?? 0));
      if (/@objc\([A-Za-z_]\w*\)\s*$/.test(before)) continue;
      const open = at + match[0].length - 1;
      out.push({
        objcName: declaredClass!,
        declaredClass: declaredClass!,
        jsName: SWIFT_JS_NAME_RE.exec(balancedBody(source, open))?.[1] ?? null,
        file,
        line: lineOf(source, at),
        language,
        debugOnly: flags[lineOf(source, at) - 1] === true,
      });
    }
  } else {
    for (const match of source.matchAll(OBJC_CAP_PLUGIN_RE)) {
      const [, declaredClass, jsName] = match;
      const at = match.index ?? 0;
      out.push({
        objcName: declaredClass!,
        declaredClass: declaredClass!,
        jsName: jsName!,
        file,
        line: lineOf(source, at),
        language,
        debugOnly: flags[lineOf(source, at) - 1] === true,
      });
    }
  }
  return out;
}

export interface CapacitorDependency {
  readonly pkg: string;
  readonly version: string;
}

/**
 * `package.json` 的 **`dependencies`** 里全部官方 Capacitor 插件包。
 *
 * 刻意不读 `devDependencies`：`@capacitor/ios` / `@capacitor/cli` 不是插件，
 * 读进来只会制造「这个包没有 CAPPlugin」的假错。
 */
export function parseCapacitorDependencies(packageJsonText: string): CapacitorDependency[] {
  const parsed = JSON.parse(packageJsonText) as { dependencies?: Record<string, unknown> };
  const dependencies = parsed.dependencies ?? {};
  return Object.keys(dependencies)
    .filter((name) => CAPACITOR_PACKAGE_RE.test(name) && name !== '@capacitor/core')
    .sort()
    .map((pkg) => ({ pkg, version: String(dependencies[pkg]) }));
}

/** TS 里 `import … from '@capacitor/x'` 与动态 `import('@capacitor/x')` 用到的插件包。 */
const TS_IMPORT_RE = /from\s+'(@capacitor(?:-community)?\/[^']+)'/g;
const TS_DYNAMIC_IMPORT_RE = /import\s*\(\s*'(@capacitor(?:-community)?\/[^']+)'\s*\)/g;

export function parseTsCapacitorImports(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(TS_IMPORT_RE)) found.add(match[1]!.split('/').slice(0, 2).join('/'));
  for (const match of source.matchAll(TS_DYNAMIC_IMPORT_RE)) found.add(match[1]!.split('/').slice(0, 2).join('/'));
  return [...found];
}

/** `ios/App/App/capacitor.config.json` 的 `packageClassList`（ObjC 运行时类名）。 */
export function parsePackageClassList(configText: string): string[] {
  const parsed = JSON.parse(configText) as { packageClassList?: unknown };
  return Array.isArray(parsed.packageClassList)
    ? parsed.packageClassList.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

export interface InstalledPluginPackage {
  readonly pkg: string;
  readonly installed: boolean;
  /** 包里是否带 iOS 原生源码目录（`ios/`）。 */
  readonly hasIosSources: boolean;
  readonly classes: readonly ObjcPluginClass[];
}

/**
 * 从 `node_modules` 已安装包推导 ObjC 类名。
 *
 * `listSwiftFiles` 由调用方注入（真实环境读盘 / 负例喂合成文件名），
 * 这样纯逻辑部分可以脱离磁盘测试。
 */
export function deriveInstalledPlugins(
  dependencies: readonly CapacitorDependency[],
  readPackage: (pkg: string) => InstalledPluginPackage,
): InstalledPluginPackage[] {
  return dependencies.map(({ pkg }) => readPackage(pkg));
}

export interface OfficialRegistryAudit {
  /** TS 有调用点、但已安装包里找不到可用的 CAPPlugin 原生类。 */
  readonly unlinkablePackages: readonly string[];
  /** TS 有调用点、类也存在，但没进 `packageClassList`（= 忘了 `cap sync`）。 */
  readonly unregisteredPackages: readonly { pkg: string; classes: readonly string[] }[];
  /** `packageClassList` 里有、但对不上任何已安装包 —— 幽灵条目。 */
  readonly ghostClassListEntries: readonly string[];
  /** 清单里的重复条目。 */
  readonly duplicateClassListEntries: readonly string[];
  /** 两个包解析出同一个 ObjC 类名（链接期冲突）。 */
  readonly classNameCollisions: readonly string[];
  /** 声明为依赖但根本没装上（`npm ci` 没跑）。 */
  readonly missingPackages: readonly string[];
}

/** 纯对账逻辑：输入都是可合成的数据，负例直接喂它。 */
export function auditOfficialRegistry(
  installed: readonly InstalledPluginPackage[],
  classList: readonly string[],
  importedPackages: readonly string[],
): OfficialRegistryAudit {
  const listed = new Set(classList);
  const imported = new Set(importedPackages);
  const owner = new Map<string, string>();
  const collisions = new Set<string>();

  for (const entry of installed) {
    for (const pluginClass of entry.classes) {
      const previous = owner.get(pluginClass.objcName);
      if (previous !== undefined && previous !== entry.pkg) collisions.add(pluginClass.objcName);
      else owner.set(pluginClass.objcName, entry.pkg);
    }
  }

  const unlinkablePackages: string[] = [];
  const unregisteredPackages: { pkg: string; classes: readonly string[] }[] = [];
  for (const entry of installed) {
    if (!imported.has(entry.pkg)) continue;
    // `#if DEBUG` 里的类 Release 构建不存在，不能当成可用。
    const usable = entry.classes.filter((pluginClass) => !pluginClass.debugOnly);
    if (usable.length === 0) {
      unlinkablePackages.push(entry.pkg);
      continue;
    }
    if (!usable.some((pluginClass) => listed.has(pluginClass.objcName))) {
      unregisteredPackages.push({ pkg: entry.pkg, classes: usable.map((pluginClass) => pluginClass.objcName) });
    }
  }

  return {
    unlinkablePackages: unlinkablePackages.sort(),
    unregisteredPackages,
    ghostClassListEntries: classList.filter((entry) => !owner.has(entry)).sort(),
    duplicateClassListEntries: classList.filter((entry, index) => classList.indexOf(entry) !== index).sort(),
    classNameCollisions: [...collisions].sort(),
    missingPackages: installed.filter((entry) => !entry.installed).map((entry) => entry.pkg).sort(),
  };
}

function describeAudit(audit: OfficialRegistryAudit): string {
  const lines: string[] = [];
  if (audit.missingPackages.length > 0) lines.push(`未安装：${audit.missingPackages.join(', ')}`);
  if (audit.unlinkablePackages.length > 0) lines.push(`无原生类：${audit.unlinkablePackages.join(', ')}`);
  for (const entry of audit.unregisteredPackages) {
    lines.push(`未进 packageClassList：${entry.pkg}（原生类 ${entry.classes.join('/')}）`);
  }
  if (audit.ghostClassListEntries.length > 0) lines.push(`幽灵条目：${audit.ghostClassListEntries.join(', ')}`);
  if (audit.duplicateClassListEntries.length > 0) lines.push(`重复条目：${audit.duplicateClassListEntries.join(', ')}`);
  if (audit.classNameCollisions.length > 0) lines.push(`类名冲突：${audit.classNameCollisions.join(', ')}`);
  return lines.join('；') || 'ok';
}

/* ══════════════════════════════════════════════════════════════════════════════
 * 语料装载
 * ════════════════════════════════════════════════════════════════════════════ */

function walkSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSourceFiles(full, acc);
    else if (/\.(ts|tsx)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

function nativeSourcesOf(pkgDir: string): { file: string; language: 'swift' | 'objc' }[] {
  const iosDir = path.join(pkgDir, 'ios');
  if (!existsSync(iosDir)) return [];
  const out: { file: string; language: 'swift' | 'objc' }[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      // `Tests/` 里的同名测试插件不是产品代码。
      if (entry.isDirectory()) {
        if (!/^(Tests|test|tests)$/.test(entry.name)) walk(full);
        continue;
      }
      if (entry.name.endsWith('.swift')) out.push({ file: full, language: 'swift' });
      else if (entry.name.endsWith('.m') || entry.name.endsWith('.mm')) out.push({ file: full, language: 'objc' });
    }
  };
  walk(iosDir);
  return out;
}

function readInstalledPackage(pkg: string): InstalledPluginPackage {
  const pkgDir = path.join(NODE_MODULES, pkg);
  if (!existsSync(pkgDir)) return { pkg, installed: false, hasIosSources: false, classes: [] };
  const sources = nativeSourcesOf(pkgDir);
  const classes: ObjcPluginClass[] = [];
  for (const { file, language } of sources) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    classes.push(...parseObjcPluginClasses(readFileSync(file, 'utf8'), rel, language));
  }
  return { pkg, installed: true, hasIosSources: sources.length > 0, classes };
}

const DEPENDENCIES = parseCapacitorDependencies(readFileSync(PACKAGE_JSON, 'utf8'));
const INSTALLED = deriveInstalledPlugins(DEPENDENCIES, readInstalledPackage);
const CLASS_LIST = parsePackageClassList(readFileSync(IOS_CONFIG, 'utf8'));
const IMPORTED_PACKAGES = [
  ...new Set(
    walkSourceFiles(SRC_DIR).flatMap((file) => parseTsCapacitorImports(readFileSync(file, 'utf8'))),
  ),
].sort();
const REPORT = auditOfficialRegistry(INSTALLED, CLASS_LIST, IMPORTED_PACKAGES);

/* ══════════════════════════════════════════════════════════════════════════════
 * 语料自证：先证明解析器在真实语料上「有东西可抓」
 * ════════════════════════════════════════════════════════════════════════════ */

describe('官方 Capacitor 插件注册 — 语料自证（防空壳）', () => {
  it('从 node_modules 解析到 11 个插件包，且每包至少一个 CAPPlugin 类', () => {
    expect(DEPENDENCIES.length).toBe(11);
    expect(INSTALLED.every((entry) => entry.installed)).toBe(true);
    expect(INSTALLED.every((entry) => entry.hasIosSources)).toBe(true);
    expect(INSTALLED.filter((entry) => entry.classes.length === 0).map((entry) => entry.pkg)).toEqual([]);
  });

  it('三种声明形态都真的解析到了（@objc 重命名 / Swift 原名 / 纯 ObjC）', () => {
    const all = INSTALLED.flatMap((entry) => entry.classes);
    expect(all.length).toBeGreaterThanOrEqual(11);
    // `@objc(...)` 重命名：Swift 类名与 ObjC 运行时名不同。
    // 实测只有 `@capacitor/network` 是这种形态（`NetworkPlugin` → `CAPNetworkPlugin`）。
    // `@capacitor/browser` 虽然也写了 `@objc(CAPBrowserPlugin)`，但类名本来就是
    // `CAPBrowserPlugin`，属于**冗余重命名**，不能算进这一组 —— 否则断言会掩盖真实差异。
    const renamed = all.filter((entry) => entry.objcName !== entry.declaredClass);
    expect(renamed.map((entry) => [entry.objcName, entry.declaredClass])).toEqual([
      ['CAPNetworkPlugin', 'NetworkPlugin'],
    ]);
    // 纯 ObjC：只有 `CAP_PLUGIN(...)` 宏。
    const objc = all.filter((entry) => entry.language === 'objc');
    expect(objc.map((entry) => entry.objcName)).toEqual(['KeyboardPlugin']);
    // 无 @objc(...) 的纯 Swift 类名。
    expect(all.filter((entry) => entry.language === 'swift' && entry.objcName === entry.declaredClass).length)
      .toBeGreaterThanOrEqual(8);
    // jsName 真的抓到了（不是全 null）。
    expect(all.filter((entry) => entry.jsName !== null).length).toBeGreaterThanOrEqual(10);
  });

  it('TS 侧真的 import 到 10 个官方插件包（SplashScreen 由 config 驱动，不经 TS）', () => {
    const pluginPackages = IMPORTED_PACKAGES.filter((pkg) => pkg !== '@capacitor/core');
    // 11 个依赖里有 10 个在 TS 有 import；`@capacitor/splash-screen` 是唯一的例外 ——
    // 它由 `capacitor.config.json` 的 `plugins.SplashScreen` 与原生启动流程驱动，
    // TS 侧**没有**调用点。这是真实语料形状，不是漏抓：把它写成 ≥11 会让断言撒谎。
    expect(pluginPackages).toEqual([
      '@capacitor-community/sqlite',
      '@capacitor/app',
      '@capacitor/browser',
      '@capacitor/device',
      '@capacitor/filesystem',
      '@capacitor/haptics',
      '@capacitor/keyboard',
      '@capacitor/network',
      '@capacitor/preferences',
      '@capacitor/status-bar',
    ]);
    expect(DEPENDENCIES.map((entry) => entry.pkg)).toContain('@capacitor/splash-screen');
    expect(CLASS_LIST.length).toBe(11);
    expect(IMPORTED_PACKAGES.every((pkg) => CAPACITOR_PACKAGE_RE.test(pkg))).toBe(true);
    // `@capacitor/core` 只是运行时，没有原生插件类；它必须被排除在对账之外，
    // 否则会凭空多出一个「TS 有调用点但没有原生类」的假缺口。
    expect(IMPORTED_PACKAGES).toContain('@capacitor/core');
    expect(DEPENDENCIES.map((entry) => entry.pkg)).not.toContain('@capacitor/core');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 门禁：TS 能调的每个官方包，iOS 都必须真的注册过对应 ObjC 类
 * ════════════════════════════════════════════════════════════════════════════ */

describe('门禁：官方插件 JS 引用 ↔ 原生类 ↔ packageClassList', () => {
  it('没有「TS 有调用点但原生包未安装」', () => {
    expect(REPORT.missingPackages, describeAudit(REPORT)).toEqual([]);
  });

  it('没有「TS 有调用点但包内无可用 CAPPlugin 类」', () => {
    expect(REPORT.unlinkablePackages, describeAudit(REPORT)).toEqual([]);
  });

  it('TS 引用过的每个官方包，其 ObjC 类都在 packageClassList 里（没有忘记 cap sync）', () => {
    expect(REPORT.unregisteredPackages.map((entry) => entry.pkg), describeAudit(REPORT)).toEqual([]);
  });

  it('packageClassList 没有幽灵条目（每条都能对上已安装包的真实类名）', () => {
    expect(REPORT.ghostClassListEntries, describeAudit(REPORT)).toEqual([]);
  });

  it('packageClassList 无重复、无跨包类名冲突', () => {
    expect(REPORT.duplicateClassListEntries).toEqual([]);
    expect(REPORT.classNameCollisions).toEqual([]);
  });

  it('清单与「已安装包推导出的 ObjC 类名集合」完全一致（双向，不是单向包含）', () => {
    const derived = [...new Set(INSTALLED.flatMap((entry) => entry.classes.map((c) => c.objcName)))].sort();
    expect([...CLASS_LIST].sort()).toEqual(derived);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 负例：证明解析器真的会红（不是「什么都没抓到所以绿」）
 * ════════════════════════════════════════════════════════════════════════════ */

describe('负例：合成语料必须被抓出来（证明解析器不空转）', () => {
  it('抓到 @objc(...) 重命名：清单用类名而不是 ObjC 名时报警', () => {
    const swift = `
@objc(CAPFancyPlugin)
public class FancyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let jsName = "Fancy"
    @objc func ping(_ call: CAPPluginCall) { call.resolve() }
}
`;
    const parsed = parseObjcPluginClasses(swift, 'Fancy.swift', 'swift');
    expect(parsed.map((entry) => [entry.objcName, entry.declaredClass, entry.jsName])).toEqual([
      ['CAPFancyPlugin', 'FancyPlugin', 'Fancy'],
    ]);
    // 把 Swift 类名当作清单条目 —— 必须被认成幽灵条目 + 未注册。
    const installed = [{ pkg: '@capacitor/fancy', installed: true, hasIosSources: true, classes: parsed }];
    const audit = auditOfficialRegistry(installed, ['FancyPlugin'], ['@capacitor/fancy']);
    expect(audit.ghostClassListEntries).toEqual(['FancyPlugin']);
    expect(audit.unregisteredPackages.map((entry) => entry.pkg)).toEqual(['@capacitor/fancy']);
    // 正确写法则全绿。
    expect(describeAudit(auditOfficialRegistry(installed, ['CAPFancyPlugin'], ['@capacitor/fancy']))).toBe('ok');
  });

  it('抓到纯 ObjC 的 CAP_PLUGIN 宏声明', () => {
    const objc = `
CAP_PLUGIN(LegacyPlugin, "Legacy",
  CAP_PLUGIN_METHOD(show, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(hide, CAPPluginReturnPromise);
)
`;
    expect(parseObjcPluginClasses(objc, 'LegacyPlugin.m', 'objc').map((entry) => [entry.objcName, entry.jsName]))
      .toEqual([['LegacyPlugin', 'Legacy']]);
  });

  it('抓到「插件类只在 #if DEBUG 里」——Release 构建没有它，不能算已注册', () => {
    const swift = `
public class StablePlugin: CAPPlugin, CAPBridgedPlugin {
    public let jsName = "Stable"
}
#if DEBUG
public class DebugOnlyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let jsName = "DebugOnly"
}
#endif
`;
    const parsed = parseObjcPluginClasses(swift, 'Conditional.swift', 'swift');
    expect(parsed.map((entry) => `${entry.objcName}:${entry.debugOnly}`)).toEqual([
      'StablePlugin:false',
      'DebugOnlyPlugin:true',
    ]);
    const installed = [
      { pkg: '@capacitor/debugonly', installed: true, hasIosSources: true, classes: parsed.filter((c) => c.debugOnly) },
    ];
    // 即便清单里写了它，也不能当作可用 —— 它落在 unlinkable 里。
    const audit = auditOfficialRegistry(installed, ['DebugOnlyPlugin'], ['@capacitor/debugonly']);
    expect(audit.unlinkablePackages).toEqual(['@capacitor/debugonly']);
  });

  it('抓到「依赖装了但没 cap sync」与「清单里有幽灵条目」', () => {
    const installed = [
      { pkg: '@capacitor/one', installed: true, hasIosSources: true,
        classes: [{ objcName: 'OnePlugin', declaredClass: 'OnePlugin', jsName: 'One', file: 'a.swift', line: 1, language: 'swift' as const, debugOnly: false }] },
      { pkg: '@capacitor/two', installed: true, hasIosSources: true,
        classes: [{ objcName: 'TwoPlugin', declaredClass: 'TwoPlugin', jsName: 'Two', file: 'b.swift', line: 1, language: 'swift' as const, debugOnly: false }] },
    ];
    const audit = auditOfficialRegistry(installed, ['OnePlugin', 'GhostPlugin'], ['@capacitor/one', '@capacitor/two']);
    expect(audit.unregisteredPackages.map((entry) => entry.pkg)).toEqual(['@capacitor/two']);
    expect(audit.ghostClassListEntries).toEqual(['GhostPlugin']);
  });

  it('抓到「依赖声明了但 npm ci 没跑」与「两个包类名冲突」与「清单重复」', () => {
    const installed = [
      { pkg: '@capacitor/absent', installed: false, hasIosSources: false, classes: [] },
      { pkg: '@capacitor/left', installed: true, hasIosSources: true,
        classes: [{ objcName: 'SharedPlugin', declaredClass: 'SharedPlugin', jsName: 'Left', file: 'l.swift', line: 1, language: 'swift' as const, debugOnly: false }] },
      { pkg: '@capacitor/right', installed: true, hasIosSources: true,
        classes: [{ objcName: 'SharedPlugin', declaredClass: 'SharedPlugin', jsName: 'Right', file: 'r.swift', line: 1, language: 'swift' as const, debugOnly: false }] },
    ];
    const audit = auditOfficialRegistry(
      installed,
      ['SharedPlugin', 'SharedPlugin'],
      ['@capacitor/absent', '@capacitor/left', '@capacitor/right'],
    );
    expect(audit.missingPackages).toEqual(['@capacitor/absent']);
    expect(audit.classNameCollisions).toEqual(['SharedPlugin']);
    expect(audit.duplicateClassListEntries).toEqual(['SharedPlugin']);
    // `absent` 没装上，因此也进 unlinkable —— 两个信号都要有。
    expect(audit.unlinkablePackages).toContain('@capacitor/absent');
  });

  it('依赖解析只读 dependencies，不把 @capacitor/ios、@capacitor/cli 当成插件', () => {
    const manifest = JSON.stringify({
      dependencies: { '@capacitor/core': '8.5.2', '@capacitor/filesystem': '8.1.4', react: '19.3.0' },
      devDependencies: { '@capacitor/ios': '8.5.2', '@capacitor/cli': '8.5.2' },
    });
    expect(parseCapacitorDependencies(manifest)).toEqual([{ pkg: '@capacitor/filesystem', version: '8.1.4' }]);
  });

  it('TS import 解析同时认静态 import 与动态 import()', () => {
    const ts = `
import { Filesystem } from '@capacitor/filesystem';
const mod = (await import('@capacitor/core')) as unknown;
export const x = 1;
`;
    expect(parseTsCapacitorImports(ts).sort()).toEqual(['@capacitor/core', '@capacitor/filesystem']);
  });

  it('packageClassList 缺失或形状不对时返回空数组（不静默当成「全都注册了」）', () => {
    expect(parsePackageClassList('{}')).toEqual([]);
    expect(parsePackageClassList('{"packageClassList":"nope"}')).toEqual([]);
    expect(parsePackageClassList('{"packageClassList":["A",3,null,"B"]}')).toEqual(['A', 'B']);
  });
});
