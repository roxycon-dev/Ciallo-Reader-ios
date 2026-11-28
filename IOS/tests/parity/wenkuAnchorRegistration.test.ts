/**
 * wenkuAnchorRegistration.test.ts —— 封面矩形的「谁写、何时失效、陈旧保护」三条语义
 * （`ui/wenku/WenkuAnchors.kt` + `WenkuCoverSnapshots.kt:56-72` + `library/NovelBookUi.kt:78-105`）。
 *
 * Kotlin 侧事实（全部由 `androidReference()` 读原文确认，不看注释）：
 *   · 唯一的**生产写入点**是 `NovelBookUi.kt:80-82`
 *     `Modifier.onGloballyPositioned { WenkuFlightSources.put(flightKey, it.boundsInRoot()) }`
 *     —— 挂在**封面 Box** 上，每次布局回调都写。
 *   · `WenkuAnchors.kt` 的两个符号（`rememberWenkuAnchor` / `Modifier.wenkuAnchor`）
 *     全仓**零调用**（`wenkuFiveComponentsWiring.test.ts` 已用全仓扫描锁住），所以
 *     端口里 `wenkuAnchor()` 的定位是「那个 onGloballyPositioned 的等价物」，
 *     而不是「Kotlin 有调用方、iOS 没有」。
 *   · **失效**：`WenkuFlightSources.remove/clear` 同样零调用 → 卸载**不**删条目。
 *     陈旧保护在消费端：`WenkuFlightBridge.begin`（L59）要求 `bounds.width/height > 0`，
 *     且 `NovelDetailSheet` 的 `read()` 起飞前**重测一次**（`LibraryPage.tsx:1521-1549`）。
 */
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { WenkuFlightSources } from '@core/wenku/parityNames';
import { coverFlightBegin, EMPTY_COVER_FLIGHT_STATE } from '@core/wenku/flight';

import { androidReference } from '../helpers/androidReference';

const ktText = (relative: string): string =>
  readFileSync(androidReference(`app/src/main/java/com/example/${relative}`), 'utf8');

const ANCHORS_KT = ktText('ui/wenku/WenkuAnchors.kt');
const SNAPSHOTS_KT = ktText('ui/wenku/WenkuCoverSnapshots.kt');
const BOOK_UI_KT = ktText('library/NovelBookUi.kt');
const BRIDGE_KT = ktText('ui/wenku/WenkuFlightBridge.kt');

const ANCHORS_TSX = readFileSync('src/ui/components/wenku/WenkuAnchors.tsx', 'utf8');
const LIBRARY_TSX = readFileSync('src/ui/pages/LibraryPage.tsx', 'utf8');

/** 全仓扫描 `.kt`，排除定义文件，找 `WenkuFlightSources.put/remove/clear` 的调用点。 */
function flightSourceCallers(action: 'put' | 'remove' | 'clear'): string[] {
  const root = androidReference('app/src/main/java/com/example');
  const pattern = new RegExp(`WenkuFlightSources\\.${action}\\(`);
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.kt')) continue;
      if (entry.name === 'WenkuCoverSnapshots.kt') continue; // 定义文件
      readFileSync(full, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
          if (pattern.test(trimmed)) hits.push(`${entry.name}:${String(index + 1)}`);
        });
    }
  };
  walk(root);
  return hits;
}

describe('Kotlin 原文锚点', () => {
  it('rememberWenkuAnchor 的 state 语义（初始 null，set 即覆盖）', () => {
    expect(ANCHORS_KT).toContain('var anchor by remember { mutableStateOf<Rect?>(null) }');
    expect(ANCHORS_KT).toContain('return anchor to { anchor = it }');
  });

  it('Modifier.wenkuAnchor = composed { onGloballyPositioned { onAnchor(boundsInRoot()) } }', () => {
    expect(ANCHORS_KT).toContain('fun Modifier.wenkuAnchor(onAnchor: (Rect) -> Unit): Modifier = composed {');
    expect(ANCHORS_KT).toContain('onGloballyPositioned { onAnchor(it.boundsInRoot()) }');
  });

  it('唯一生产写入点是 NovelBookUi.kt 的封面 Box', () => {
    expect(BOOK_UI_KT).toContain(
      'com.example.ui.wenku.WenkuFlightSources.put(flightKey, it.boundsInRoot())',
    );
    expect(BOOK_UI_KT).toContain('.then(if (flightKey != null) Modifier.onGloballyPositioned {');
    expect(flightSourceCallers('put')).toEqual(['NovelBookUi.kt:81']);
  });

  it('WenkuFlightSources 从不被 remove/clear（陈旧几何靠消费端保护）', () => {
    expect(flightSourceCallers('remove')).toEqual([]);
    expect(flightSourceCallers('clear')).toEqual([]);
    expect(SNAPSHOTS_KT).toContain('fun remove(key: String) {');
    expect(SNAPSHOTS_KT).toContain('bounds.remove(key)');
  });

  it('消费端的陈旧保护：begin 要求宽高 > 0', () => {
    expect(BRIDGE_KT).toContain('request = if (bounds.width > 0f && bounds.height > 0f) {');
  });
});

describe('iOS wenkuAnchor：挂载即测、变化即测、卸载只回收观察器', () => {
  it('实现与 `onGloballyPositioned` 同构：挂载时同步测一次', () => {
    expect(ANCHORS_TSX).toContain('measure();');
    expect(ANCHORS_TSX).toContain('onMeasure(rectOf(element));');
  });

  it('用 ResizeObserver + scroll(capture) + resize + transitionend/animationend 覆盖「位置变了」', () => {
    expect(ANCHORS_TSX).toContain('ResizeObserver');
    expect(ANCHORS_TSX).toContain("window.addEventListener('scroll', onScroll, true)");
    expect(ANCHORS_TSX).toContain("window.addEventListener('resize', onScroll)");
    // 纯 transform 入场（`.lib-sheet` 的 translateY(100%) → 0）只有动画结束事件能补测
    expect(ANCHORS_TSX).toContain("window.addEventListener('transitionend', onScroll, true)");
    expect(ANCHORS_TSX).toContain("window.addEventListener('animationend', onScroll, true)");
    expect(ANCHORS_TSX).toContain('fonts.ready.then(measure)');
  });

  it('卸载只撤观察器、不清几何（Kotlin 同样不 remove）', () => {
    // `ref(null)` 走的是「先 cleanup 再 return」，`anchor.current` 不被改写
    expect(ANCHORS_TSX).toContain('for (const cleanup of cleanups.splice(0)) cleanup();');
    expect(ANCHORS_TSX).toContain('if (element === null) return;');
    expect(ANCHORS_TSX).not.toContain('anchor.current = null');
  });

  it('两份测量实现合并成一份（useWenkuAnchor 与 wenkuAnchor 共用 measuredRef）', () => {
    expect(ANCHORS_TSX).toContain('function measuredRef(');
    expect(ANCHORS_TSX).toContain('binding.current = measuredRef(');
    expect(ANCHORS_TSX).toContain('return measuredRef(onAnchor);');
  });
});

describe('陈旧锚点的消费端保护（iOS 侧两道）', () => {
  it('① `coverFlightBegin` 在任一边退化时不产生请求', () => {
    const zero = coverFlightBegin(EMPTY_COVER_FLIGHT_STATE, {
      bookKey: 'k',
      bounds: { left: 10, top: 10, right: 10, bottom: 200 },
      image: null,
      radiusPx: 12,
      returnBounds: null,
      seamless: false,
    });
    expect(zero.request).toBeNull();
  });

  it('② `NovelDetailSheet.read()` 在 begin 之前从本面板子树重测并写回同一 key', () => {
    expect(LIBRARY_TSX).toContain("panel.current?.querySelector<HTMLElement>('.lib-detail__cover .lib-cover')");
    expect(LIBRARY_TSX).toContain('WenkuFlightSources.register(flightKey, live);');
    expect(LIBRARY_TSX).toContain('const bounds = WenkuFlightSources.take(flightKey);');
    // 顺序必须是「重测 → 写回 → take → begin → onRead」
    const read = LIBRARY_TSX.indexOf('const read = useCallback');
    expect(read).toBeGreaterThan(0);
    const body = LIBRARY_TSX.slice(read, read + 1600);
    expect(body.indexOf('WenkuFlightSources.register')).toBeLessThan(body.indexOf('WenkuFlightSources.take'));
    expect(body.indexOf('WenkuFlightSources.take')).toBeLessThan(body.indexOf('wenkuFlightBridge.begin'));
    expect(body.indexOf('wenkuFlightBridge.begin')).toBeLessThan(body.indexOf('onReadProp()'));
  });

  it('③ 登记表读写同一份进程级实例（WenkuFlightSources）', () => {
    WenkuFlightSources.clear();
    WenkuFlightSources.register('k', { left: 1, top: 2, right: 3, bottom: 4 });
    expect(WenkuFlightSources.take('k')).toEqual({ left: 1, top: 2, right: 3, bottom: 4 });
    // `take` 不清条目（Kotlin `get` 语义；端口名容易误读成「弹出」）
    expect(WenkuFlightSources.take('k')).not.toBeNull();
    WenkuFlightSources.remove('k');
    expect(WenkuFlightSources.take('k')).toBeNull();
  });
});
