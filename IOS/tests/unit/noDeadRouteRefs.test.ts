/**
 * noDeadRouteRefs.test.ts — 死路由墓地钉子（`godCoverCrop` 收尾）。
 *
 * 背景：`godCoverCrop` 路由于 2026-11-28 删除。Kotlin 的 `GodCoverCropScreen`
 * 从来不是 `composable(...)` 目的地 —— 它是 `god/GodMomentSheet.kt:597-607` 的
 * `if (showCrop)` 内联分支；并且在 TS 侧那条路由的分支恒走「无 target →
 * 渲染 `null`」，因为专用信标（`GodCropTarget` + `setGodCropTarget` /
 * `getGodCropTarget` / `clearGodCropTarget` / `setGodCropResult` /
 * `takeGodCropResult`）零调用方。今天线上路径是 `GodMomentSheet.tsx` 的
 * `showCrop` 分支内联挂 `<GodCoverCropPage>`（e2e
 * `tests/e2e/god-moment-album.spec.ts:49-53` 已证明可达）。
 *
 * 本文件把「删掉的东西不会悄悄长回来」钉成四条断言：
 *
 *   ① 剥离注释后的 `src/**` 里不得出现 `godCoverCrop` 键、`GodCoverCropRoute`
 *      或上述七个信标符号（`GodCropTarget` + 五个访问器）。**剥离注释是关键**：
 *      仓库里另有多处「记录本次删除」的注释（`appStore.ts:102-109`、
 *      `App.tsx:26-33`、`navigation.ts:230-252`、`GodMomentSheet.tsx:59-63`），
 *      它们必须能留着，不该被判红。
 *   ② `src/App.tsx` 的 `ROUTE_NAME_BY_KEY` 键集合必须与 `appStore.RouteKey` 的
 *      字面量成员完全相等：多一个键 = 有条目没有类型支撑；少一个 = 类型里躺着
 *      没人消化的键。
 *   ③ `ROUTE_NAME_BY_KEY` 的每个键都必须在 `App.tsx` 的渲染分支里出现
 *      `route === '<key>'`，反向亦然 —— 「键在表里但没人渲染」与「分支在但表里
 *      没有」两个方向的半死路由都会红。
 *   ④ `ROUTE_NAME_BY_KEY` 的非空取值必须与 `navigation.ts` 的 `ROUTES` 取值
 *      构成**双射**：漏掉一个 Kotlin 目的地、或指向一个不存在的 `RouteName`，
 *      都会红。
 *
 * 防空转（`describe('防空转 …')`）：同一个扫描器跑三段合成片段 —— 重新塞回
 * `godCoverCrop` 的键表片段、整族访问器的代码片段必须被点出来；纯注释版本必须
 * 不被点出来。另加一次真实文件正反对照（`appStore.ts` 原文含 token、剥离注释后
 * 不含），证明剥离器真的在干活而不是把整份源码当注释丢掉。
 *
 * 说明：仓库没有 `@testing-library/react` 之类依赖，本文件只用 `node:fs` 读源码
 * + 纯函数扫描，不挂 DOM、不 import 任何 `src/**` 模块。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = process.cwd();
const SRC_DIR = path.resolve(PROJECT_ROOT, 'src');

/**
 * 禁止在 `src/**` 的**代码**里再次出现的标识符。
 * 全部按「整词、区分大小写」匹配：`GodCoverCropPage`（存活）不会命中
 * `godCoverCrop`，`setGodCropTarget` 里的 `GodCropTarget` 也不会被二次计数。
 */
const FORBIDDEN_SYMBOLS = [
  'godCoverCrop',
  'GodCoverCropRoute',
  'GodCropTarget',
  'setGodCropTarget',
  'getGodCropTarget',
  'clearGodCropTarget',
  'setGodCropResult',
  'takeGodCropResult',
] as const;

/** 现存路由键（`ROUTE_NAME_BY_KEY` 与 `RouteKey` 字面量成员必须同时等于它）。 */
const EXPECTED_ROUTE_KEYS = [
  'splash',
  'onboarding',
  'main',
  'settings',
  'reader',
  'comicReader',
  'comicChapters',
  'sourceManagement',
  'godRanking',
  'godEditor',
  'novelReaderOnline',
  'comicReaderOnline',
  'cacheManagement',
  'themePalette',
  'cardAppearance',
  'deviceTransfer',
  'credentialVault',
] as const;

/** `RouteKey` 里带会话 id 的两条模板成员（不是独立目的地，见 navigation.ts 注释）。 */
const EXPECTED_TEMPLATE_MEMBERS = ['comicChapters/${...}', 'librarySearch/${...}'] as const;

/* ══════════════════ 注释剥离 ══════════════════ */

/**
 * 去掉 `//` 行注释与 `/* … *\/` 块注释，**保留字符串/模板字面量的内容与换行**。
 *
 * 之所以不写成两条正则：源码里到处是 `'https://…'`，正则版会把 `//` 当成注释吃掉
 * 后半行代码。这里逐字符走一个最小状态机：字符串/模板一旦进入，`//` 与 `/*` 都不再
 * 有特殊含义；块注释内部保留换行符，行号才不会错位。
 */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source.charAt(i);
    const next = source.charAt(i + 1);
    if (ch === '/' && next === '/') {
      while (i < source.length && source.charAt(i) !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source.charAt(i) === '*' && source.charAt(i + 1) === '/')) {
        if (source.charAt(i) === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < source.length) {
        const inner = source.charAt(i);
        out += inner;
        i += 1;
        if (inner === '\\') {
          out += source.charAt(i);
          i += 1;
          continue;
        }
        if (inner === quote) break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function lineNumberAt(code: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (code.charAt(i) === '\n') line += 1;
  }
  return line;
}

/** 整词扫描，返回 `symbol@L<行号>` 列表（已按出现顺序）。 */
function scanForbidden(code: string): string[] {
  const hits: string[] = [];
  for (const symbol of FORBIDDEN_SYMBOLS) {
    const pattern = new RegExp(`(?<![\\w$])${symbol}(?![\\w$])`, 'g');
    let match = pattern.exec(code);
    while (match !== null) {
      hits.push(`${symbol}@L${lineNumberAt(code, match.index)}`);
      match = pattern.exec(code);
    }
  }
  return hits;
}

/* ══════════════════ 源码结构解析 ══════════════════ */

function readProjectFile(relative: string): string {
  return readFileSync(path.resolve(PROJECT_ROOT, relative), 'utf8');
}

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...sourceFiles(full));
      continue;
    }
    if (!/\.tsx?$/.test(entry.name) || /\.d\.ts$/.test(entry.name)) continue;
    found.push(full);
  }
  return found.sort();
}

/** 从 `openIndex` 处的 `{` 找配对的 `}`（本仓库这几块都是扁平字面量，无嵌套对象）。 */
function matchBrace(code: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < code.length; i += 1) {
    const ch = code.charAt(i);
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function braceBodyAfter(code: string, anchor: string): string {
  const anchorIndex = code.indexOf(anchor);
  if (anchorIndex < 0) throw new Error(`锚点未找到：${anchor}`);
  const openIndex = code.indexOf('{', anchorIndex);
  if (openIndex < 0) throw new Error(`锚点后没有对象字面量：${anchor}`);
  const closeIndex = matchBrace(code, openIndex);
  if (closeIndex < 0) throw new Error(`对象字面量括号不配对：${anchor}`);
  return code.slice(openIndex + 1, closeIndex);
}

interface RouteNameEntry {
  readonly key: string;
  readonly name: string | null;
}

/** 解析 `App.tsx` 的 `ROUTE_NAME_BY_KEY` 条目（键 → `ROUTES.x` / `null`）。 */
function routeNameByKeyEntries(code: string): RouteNameEntry[] {
  const body = braceBodyAfter(code, 'const ROUTE_NAME_BY_KEY');
  const entries: RouteNameEntry[] = [];
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const match = /^([A-Za-z_$][\w$]*)\s*:\s*(?:ROUTES\.([A-Za-z_$][\w$]*)|(null))\s*,?$/.exec(line);
    if (match === null) throw new Error(`无法解析 ROUTE_NAME_BY_KEY 条目：${line}`);
    const key = match[1] ?? '';
    const routed = match[2];
    entries.push({ key, name: routed === undefined ? null : routed });
  }
  return entries;
}

/** 解析 `appStore.ts` 的 `RouteKey` 联合：字面量成员 + 模板成员（`${…}` 归一化）。 */
function routeKeyMembers(code: string): { literals: string[]; templates: string[] } {
  const anchorIndex = code.indexOf('export type RouteKey =');
  if (anchorIndex < 0) throw new Error('锚点未找到：export type RouteKey =');
  const endIndex = code.indexOf(';', anchorIndex);
  if (endIndex < 0) throw new Error('RouteKey 联合没有以 ; 结束');
  const body = code.slice(anchorIndex, endIndex);
  const templates: string[] = [];
  for (const match of body.matchAll(/`([^`]*)`/g)) {
    templates.push((match[1] ?? '').replace(/\$\{[^}]*\}/g, '${...}'));
  }
  const literals: string[] = [];
  for (const match of body.matchAll(/'([^']+)'/g)) {
    const literal = match[1];
    if (literal !== undefined) literals.push(literal);
  }
  return { literals, templates };
}

/**
 * 解析 `navigation.ts` 的 `ROUTES`：**键 → 取值**（取值才是 Kotlin `composable("…")`
 * 的路由名字；键只是 TS 侧的驼峰别名，例如 `comicReader` → `'comic_reader'`）。
 */
function routeNameBySymbol(code: string): Map<string, string> {
  const body = braceBodyAfter(code, 'export const ROUTES = {');
  const names = new Map<string, string>();
  for (const match of body.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*'([^']+)'/g)) {
    const symbol = match[1];
    const value = match[2];
    if (symbol !== undefined && value !== undefined) names.set(symbol, value);
  }
  return names;
}

/** 解析 `App.tsx` 渲染分支里的全部 `route === '<key>'` 字面量。 */
function renderBranchKeys(code: string): string[] {
  const keys = new Set<string>();
  for (const match of code.matchAll(/route === '([^']+)'/g)) {
    const key = match[1];
    if (key !== undefined) keys.add(key);
  }
  return [...keys].sort();
}

const sortedUnique = (values: readonly string[]): string[] => [...new Set(values)].sort();

/* ══════════════════ 源码扫描 ══════════════════ */

const APP_SOURCE = readProjectFile('src/App.tsx');
const APP_STORE_SOURCE = readProjectFile('src/ui/state/appStore.ts');
const NAVIGATION_SOURCE = readProjectFile('src/core/app/navigation.ts');

const APP_CODE = stripComments(APP_SOURCE);
const APP_STORE_CODE = stripComments(APP_STORE_SOURCE);
const NAVIGATION_CODE = stripComments(NAVIGATION_SOURCE);

describe('godCoverCrop 死路由：注释剥离后的 src 里没有活引用', () => {
  it('扫到的源文件数量足够（防止路径写错导致本用例空转）', () => {
    const files = sourceFiles(SRC_DIR);
    expect(files.length).toBeGreaterThan(500);
    expect(files.some((file) => file.endsWith(path.join('src', 'App.tsx')))).toBe(true);
  });

  it('src/** 的代码里不再出现 godCoverCrop / GodCoverCropRoute / 信标访问器', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC_DIR)) {
      const relative = path.relative(PROJECT_ROOT, file).split(path.sep).join('/');
      const code = stripComments(readFileSync(file, 'utf8'));
      for (const hit of scanForbidden(code)) offenders.push(`${relative} ${hit}`);
    }
    expect(offenders).toEqual([]);
  });

  it('记录删除的注释仍然留着（剥离器只影响扫描，不动源码）', () => {
    // 注释还在原文里 —— 这些是「历史记录应当保留」的四行证据。
    expect(APP_STORE_SOURCE).toContain('takeGodCropResult');
    expect(NAVIGATION_SOURCE).toContain('godCoverCrop');
    // 剥离后它们消失，且代码本体没被误删。
    expect(APP_STORE_CODE).not.toContain('takeGodCropResult');
    expect(NAVIGATION_CODE).not.toContain('godCoverCrop');
    expect(APP_STORE_CODE).toContain('export type RouteKey =');
    expect(NAVIGATION_CODE).toContain('export const ROUTES = {');
  });
});

describe('路由键集合：ROUTE_NAME_BY_KEY ↔ RouteKey ↔ ROUTES 三向对齐', () => {
  it('ROUTE_NAME_BY_KEY 的键 = 现存 17 个路由键（多一个/少一个都红）', () => {
    const entries = routeNameByKeyEntries(APP_CODE);
    expect(sortedUnique(entries.map((entry) => entry.key))).toEqual(sortedUnique(EXPECTED_ROUTE_KEYS));
  });

  it('RouteKey 的字面量成员与模板成员 = 同一份清单', () => {
    const members = routeKeyMembers(APP_STORE_CODE);
    expect(sortedUnique(members.literals)).toEqual(sortedUnique(EXPECTED_ROUTE_KEYS));
    expect(sortedUnique(members.templates)).toEqual(sortedUnique(EXPECTED_TEMPLATE_MEMBERS));
  });

  it('App.tsx 渲染分支的 `route === …` 字面量 = 同一份清单（双向：表里的有人渲染，分支里的表里有）', () => {
    const keys = sortedUnique(routeNameByKeyEntries(APP_CODE).map((entry) => entry.key));
    expect(renderBranchKeys(APP_CODE)).toEqual(keys);
  });

  it('ROUTE_NAME_BY_KEY 的非空取值与 ROUTES 取值构成双射（不漏目的地、不指向不存在的 RouteName）', () => {
    const symbols = routeNameBySymbol(NAVIGATION_CODE);
    const entries = routeNameByKeyEntries(APP_CODE);
    const nullKeys = entries.filter((entry) => entry.name === null).map((entry) => entry.key);
    // 今天没有「无 Kotlin 对应物」的键 —— 出现 null 时下面这条会点名是哪个键。
    expect(nullKeys).toEqual([]);

    const resolved: string[] = [];
    for (const entry of entries) {
      if (entry.name === null) continue;
      const value = symbols.get(entry.name);
      expect(value, `ROUTE_NAME_BY_KEY.${entry.key} → ROUTES.${entry.name} 在 navigation.ts 里不存在`).toBeDefined();
      resolved.push(value ?? '(missing)');
    }
    // 双射：17 个键解析出的路由名 == `ROUTES` 的全部取值，不重不漏。
    expect(sortedUnique(resolved)).toEqual(sortedUnique([...symbols.values()]));
    expect(resolved).toHaveLength(symbols.size);
  });
});

/* ══════════════════ 防空转 ══════════════════ */

describe('防空转：合成片段必须被同一台扫描器抓到', () => {
  it('重新塞回 godCoverCrop 键的 ROUTE_NAME_BY_KEY 会被点出（键级 + 符号级两道）', () => {
    const snippet = [
      'const ROUTE_NAME_BY_KEY = {',
      '  splash: ROUTES.splash,',
      '  godCoverCrop: ROUTES.cacheManagement,',
      '};',
    ].join('\n');
    const code = stripComments(snippet);

    expect(scanForbidden(code)).toEqual(['godCoverCrop@L3']);

    const entries = routeNameByKeyEntries(code);
    expect(entries.map((entry) => entry.key)).toContain('godCoverCrop');
    expect(sortedUnique(entries.map((entry) => entry.key))).not.toEqual(sortedUnique(EXPECTED_ROUTE_KEYS));
  });

  it('整族信标访问器重新长回来会被逐个点出', () => {
    const snippet = [
      'export interface GodCropTarget { readonly bookId: number; }',
      'let godCropTargetValue: GodCropTarget | null = null;',
      'let godCropResultValue: CropParams | null = null;',
      'export function setGodCropTarget(target: GodCropTarget | null): void { godCropTargetValue = target; }',
      'export function getGodCropTarget(): GodCropTarget | null { return godCropTargetValue; }',
      'export function clearGodCropTarget(): void { godCropTargetValue = null; }',
      'export function setGodCropResult(result: CropParams): void { godCropResultValue = result; }',
      'export function takeGodCropResult(): CropParams | null { return godCropResultValue; }',
      'export function GodCoverCropRoute() { return getGodCropTarget(); }',
      "type LegacyDeadKey = 'godCoverCrop';",
    ].join('\n');
    const hits = scanForbidden(stripComments(snippet));
    const hitSymbols = new Set(hits.map((hit) => hit.slice(0, hit.lastIndexOf('@'))));

    expect([...hitSymbols].sort()).toEqual([...FORBIDDEN_SYMBOLS].sort());
    // 每个符号都至少被点到一次，且 `GodCoverCropPage` 这类存活标识符不误伤。
    expect(hits.length).toBeGreaterThanOrEqual(FORBIDDEN_SYMBOLS.length);
    expect(scanForbidden(stripComments('const page = <GodCoverCropPage source={src} />;'))).toEqual([]);
  });

  it('纯注释里提到这些符号不算复活（删除记录能一直留着）', () => {
    const snippet = [
      '/*',
      ' * godCoverCrop 已于 2026-11-28 删除：GodCropTarget + setGodCropTarget() /',
      ' * getGodCropTarget() / clearGodCropTarget() / setGodCropResult() / takeGodCropResult()',
      ' * 与 GodCoverCropRoute 一并移除。',
      ' */',
      '// 行注释同样允许提到 godCoverCrop / takeGodCropResult()。',
      "export const ROUTES = { splash: 'splash' } as const;",
    ].join('\n');

    expect(scanForbidden(stripComments(snippet))).toEqual([]);
    // 而同样一行放在字符串里仍然算命中（字符串是代码，不是注释）。
    expect(scanForbidden(stripComments("const route = 'godCoverCrop';"))).toEqual(['godCoverCrop@L1']);
  });
});
