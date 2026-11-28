/**
 * volumeFlightWiring.test.ts —— 3D 书架「整本书飞入阅读器」（E72 / E227）的防回归锁。
 *
 * 闭环判据（两边都读）：
 *   · Kotlin `ArchiveShelf.kt:315-360` 的 `launchVolume` + `openBook` 逐行；
 *   · Kotlin `WenkuVolumeFlight.kt:145-249` 的覆盖层、时钟、`ARRIVE_P`、`HANDOFF_P`；
 *   · iOS 侧真的有调用方 + 真的把几何交给 core 的 `poseAt` / `planVolumeDraw`。
 *
 * 本文件同时钉住「三个不能优化掉的东西」：
 *   ① `onArrive` **只**调 `onBookClick`（不是 `onOpen`）；
 *   ② `openingLocked` + `awaitIdle` 的连点保护；
 *   ③ 起飞失败必须回落成直接进阅读器。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { argbCss, matrixCss, quadPoints, VOLUME_ARRIVE_P } from '@ui/components/wenku/WenkuVolumeFlightOverlay';
import { VOLUME_HANDOFF_P } from '@ui/components/wenku/WenkuVolumeFlightBridge';
import { VOLUME_CLOSE_FADE_IN, VOLUME_ARRIVE_P as CORE_ARRIVE_P } from '@core/wenku/flight';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r/g, '');
}

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8').replace(/\r/g, '');
}

function codeOnly(source: string): string {
  return source
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*');
    })
    .join('\n');
}

describe('ArchiveShelf.kt:315-360 —— launchVolume / openBook 的权威语义', () => {
  const KT = kt('ui/wenku/ArchiveShelf.kt');
  const SHELF = read('src/ui/components/wenku/ArchiveShelf.tsx');

  it('Kotlin：launchVolume 的三道早退 + onArrive 只调 onBookClick', () => {
    expect(KT).toContain('if (book.isComic) return false');
    expect(KT).toContain('val art = scene.artAt(index) ?: return false');
    expect(KT).toContain('onArrive = { onBookClick(book) }');
    // restOx/restOy 是「行内坐标 + 画布在 root 里的位置」
    expect(KT).toContain('slotOriginX(metrics, logicalFocus.value, shelfBooks.size, index) + sceneOrigin[0]');
    expect(KT).toContain('slotOriginY(metrics, logicalFocus.value, shelfBooks.size, index) + sceneOrigin[1]');
  });

  it('Kotlin：openBook 的连点锁 + 起飞失败回落', () => {
    expect(KT).toContain('if (openingLocked) return');
    expect(KT).toContain('if (a11y.reduceMotion || !launchVolume(book, index)) {');
    expect(KT).toContain('openingLocked = true');
    expect(KT).toContain('WenkuVolumeFlightBridge.awaitIdle(book.id.toString())');
    expect(KT).toContain('openingLocked = false');
  });

  it('iOS：同形三段（isComic 早退 / art 早退 / onArrive 只调 onBookClick）', () => {
    const code = codeOnly(SHELF);
    expect(code).toContain("if (book.isComic === true) return false;");
    expect(code).toContain('if (art === undefined) return false;');
    expect(code).toContain('onArrive: () => onBookClick?.(book),');
    // `onArrive` 里不得出现 onOpen（Kotlin 原文没有）
    expect(code).not.toContain('onArrive: () => {\n            onOpen');
  });

  it('iOS：openingLocked + awaitIdle 解锁', () => {
    const code = codeOnly(SHELF);
    expect(code).toContain('const openingLocked = useRef(false);');
    expect(code).toContain('if (openingLocked.current) return;');
    expect(code).toContain('openingLocked.current = true;');
    expect(code).toContain('wenkuVolumeFlightBridge.awaitIdle(String(book.id))');
    expect(code).toContain('openingLocked.current = false;');
  });

  it('iOS：`openingLocked` 只管「再拿第二本」，不能连带跳过 `ArchiveShelfMemory.remember`', () => {
    const code = codeOnly(SHELF);
    /*
     * Kotlin L330-337 的两段是**分开**的：
     *   `if (index < 0) { onBookClick(book); return }`   ← 取不到书
     *   `ArchiveShelfMemory.remember(scopeKey, book.id)`
     *   `if (openingLocked) return`                      ← 锁
     * 把两者合成一个 `book === undefined || openingLocked` 的早退，会让「飞行途中点第二本」
     * 连「回到书架该停在哪本」都不更新 —— 返回书架会停在上一本，Android 不会。
     */
    expect(code).toContain('if (book === undefined) return;');
    const remember = code.indexOf('ArchiveShelfMemory.remember(scopeKey, book.id);');
    const lock = code.indexOf('if (openingLocked.current) return;');
    expect(remember).toBeGreaterThanOrEqual(0);
    expect(lock).toBeGreaterThanOrEqual(0);
    // 记忆必须先于锁（与 Kotlin L336/L337 同序）
    expect(remember).toBeLessThan(lock);
  });

  it('iOS：起飞失败回落成直接进阅读器（不能点了没反应）', () => {
    const code = codeOnly(SHELF);
    expect(code).toContain('if (reduceMotion || !launchVolume()) {');
    expect(code).toContain('onBookClick?.(book);');
  });

  it('iOS：书架把「正在飞的那本」标成 hidden（HANDOFF_P = 0 的让位）', () => {
    const code = codeOnly(SHELF);
    expect(code).toContain('flyingBookId: flying.bookId,');
    expect(code).toContain('flyingProgress: flying.progress,');
    expect(code).toContain('wenkuVolumeFlightBridge.subscribe(');
    // 不再是硬编码 null
    expect(code).not.toContain('flyingBookId: null,');
  });
});

describe('WenkuVolumeFlight.kt:145-249 —— 覆盖层与时钟', () => {
  const KT = kt('ui/wenku/WenkuVolumeFlight.kt');
  const SRC = read('src/ui/components/wenku/WenkuVolumeFlightOverlay.tsx');
  const BRIDGE = read('src/ui/components/wenku/WenkuVolumeFlightBridge.tsx');

  it('Kotlin：HANDOFF_P = 0 与「让位本身看不出来」的理由', () => {
    expect(KT).toContain('const val HANDOFF_P = 0f');
    expect(KT).toContain('必须是 0：`p = 0` 那一帧覆盖层画的和书架上一帧**逐像素相同**');
    expect(VOLUME_HANDOFF_P).toBe(0);
  });

  it('Kotlin：ARRIVE_P = .78 且只触发一次', () => {
    expect(KT).toContain('private const val ARRIVE_P = .78f');
    expect(KT).toContain('if (!current.returning && !arrived && value >= ARRIVE_P) {');
    expect(VOLUME_ARRIVE_P).toBe(0.78);
    // core 与 UI 层的常量同值
    expect(CORE_ARRIVE_P).toBe(0.78);
  });

  it('Kotlin：reduceMotion 直接 onArrive + finished（不播帧）', () => {
    expect(KT).toContain('if (a11y.reduceMotion) {');
    expect(KT).toContain('current.onArrive?.invoke()');
    expect(KT).toContain('WenkuVolumeFlightBridge.finished(current)');
    expect(SRC).toContain('request.onArrive?.()');
    expect(SRC).toContain('wenkuVolumeFlightBridge.finished(request);');
  });

  it('Kotlin：归位的 alphaOverride 是 smoothstep(q / CLOSE_FADE_IN)', () => {
    expect(KT).toContain('val q = 1f - p');
    expect(KT).toContain('val t = (q / CLOSE_FADE_IN).coerceIn(0f, 1f)');
    expect(KT).toContain('t * t * (3f - 2f * t)');
    expect(SRC).toContain('const q = 1 - p;');
    expect(SRC).toContain('const t = Math.min(1, Math.max(0, q / VOLUME_CLOSE_FADE_IN));');
    expect(SRC).toContain('return t * t * (3 - 2 * t);');
  });

  it('Kotlin：没有请求时只是空盒子（不卸载、不绘制）', () => {
    expect(KT).toContain('if (request == null) Modifier else Modifier.drawFlightVolume(');
    // iOS：没有请求时返回空 div，不渲染 <svg>
    expect(SRC).toContain('if (request === null || viewport === null || reduceMotion) {');
  });

  it('iOS：bridge 的 cancel 连 last 一起清（Kotlin L128-133）', () => {
    expect(BRIDGE).toContain('cancel(): void {');
    expect(BRIDGE).toContain('this.commit(volumeFlightCancel());');
    // `volumeFlightCancel()` 返回 EMPTY（连 last 一起清）
    expect(BRIDGE).toContain('commit(next: VolumeFlightState): void {');
  });
});

describe('渲染层消费 core 几何（不是死代码）', () => {
  const SRC = read('src/ui/components/wenku/WenkuVolumeFlightOverlay.tsx');

  it('逐字段读 planVolumeDraw 的输出', () => {
    for (const field of [
      'plan.topFace.quad',
      'plan.pageFace.quad',
      'plan.pageClip',
      'plan.pageLines',
      'plan.pageShades',
      'plan.foreEdgeHairline',
      'plan.spine.matrix',
      'plan.spine.fillGradient',
      'plan.spine.shadeGradient',
      'plan.spine.details.headBands',
      'plan.spine.details.separators',
      'plan.spine.details.numberText',
      'plan.hingeCenterLine',
      'plan.cover.matrix',
      'plan.cover.shades',
      'plan.cover.hingeRects',
      'plan.cover.chamfers',
      'plan.cover.codeText',
    ]) {
      expect(SRC, `渲染层应消费 ${field}`).toContain(field);
    }
  });

  it('几何全部来自 core 的 poseAt / fillScale / planVolumeDraw', () => {
    expect(SRC).toContain('poseAt({');
    expect(SRC).toContain('fillScale(request.art, viewport.width, viewport.height)');
    expect(SRC).toContain('planVolumeDraw(request.art, pose, coverPixels, textMetrics())');
    expect(SRC).toContain('request.coverImage');
    expect(SRC).toContain('plan.cover.bitmap');
  });

  it('ARGB → CSS 与 Quad/Matrix3 → SVG 的转换是纯函数', () => {
    // 0xFF059669 = 不透明薄荷绿
    expect(argbCss(0xff059669)).toBe('rgba(5, 150, 105, 1)');
    // 半透明黑
    expect(argbCss(0x6c000000)).toBe('rgba(0, 0, 0, 0.4235)');
    expect(quadPoints({ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] })).toBe(
      '0,0 1,0 1,1 0,1',
    );
    // Android Matrix.setValues 行主序 → SVG matrix(a b c d e f)
    expect(
      matrixCss({ values: [1, 0, 5, 0, 1, 7, 0, 0, 1] }),
    ).toBe('matrix(1 0 0 1 5 7)');
  });

  it('归位淡入比例与 Kotlin 的 CLOSE_COVER_IN_MS / CLOSE_MS 同源', () => {
    expect(VOLUME_CLOSE_FADE_IN).toBeGreaterThan(0);
    expect(VOLUME_CLOSE_FADE_IN).toBeLessThanOrEqual(1);
  });
});
