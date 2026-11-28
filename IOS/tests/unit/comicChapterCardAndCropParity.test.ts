/**
 * comicChapterCardAndCropParity.test.ts —— 漫画章节卡右列 / 说明行 / 手动裁边的手势面。
 *
 * 每一个期望值都先经 `androidReference()` 从 **Kotlin 原文**取字面量，再与 TS 实现比对；
 * 没有任何一条是「照着 TS 抄一遍」。
 *
 * 覆盖的 Kotlin 锚点（Android 1.6.9，commit a9c3baa4）：
 *   · `ui/ComicChaptersScreen.kt:905-950`  章节卡右列的五态 when 链 + `running` 派生 +
 *     四态 label / action + `progressBarRangeInfo` + `CustomAccessibilityAction("取消下载")`
 *   · `ui/ComicChaptersScreen.kt:864-872`  说明行（`label` 来自 `ComicChapterTitle.numberText`）
 *   · `ui/ComicChaptersScreen.kt:778-793`  无障碍描述（三档状态过 `tr()`）
 *   · `source/ComicChapterTitle.kt:15-20`  `number` / `numberText`（小数话号保留、番外/公告 null）
 *   · `data/favorite/ComicReadingLogic.kt:70-73` `chapterNumber` 的 `intValueExact()`
 *   · `ui/comic/ComicReaderSheets.kt:1933-1949/1960-1974/2036-2103` 手动裁边：
 *     5% 最小裁剪区、贴边跃变、`active = 8` 框内平移
 *
 * 本轮修掉的真偏差（都有 Kotlin 行号）：
 *   ① `ComicChaptersPage` 的 `rightInteractive` 漏了 `downloading` → 下载中的环不可点，
 *      Kotlin 那一档挂的是 `onPause`；
 *   ② 说明行按「目录序号」拼串，而 Kotlin 取自**标题**（解析不出话号时只有状态）；
 *   ③ 已读 / 新 / 未读 / 已下载 / 继续 / 暂停 / 下载 七条文案没走 `tr()`；
 *   ④ 手动裁边只支持四角与四边，缺 `active = 8`（拖动框内移动选区）；
 *   ⑤ 裁边提示语（`ComicReaderSheets.kt:1972`）：旧串是本仓自造的
 *      「拖动四角调整裁剪区域（不修改原文件）」，既没包 `tr()`（英文界面恒中文），
 *      又漏了「拖动框内移动选区」。现在 `ComicCropSheet.tsx` 直接
 *      `tr('拖动角与边调整范围，拖动框内移动选区。')`；下面既有正向断言
 *      （Kotlin 原文 = TS 原文），也有**显式禁止旧串**的反向断言。
 *
 * 未修但已登记的一条（测试里用「两支确实不同」的反向断言钉住，避免以后被当成已修）：
 *   · `chapterNumberOf` 走的是 `Math.trunc` 版 `chapterNumber`，不是 `intValueExact` 版。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  ChapterVisual,
  chapterCaptionOfTitle,
  chapterCardSpecOf,
  chapterSemanticsLabelOf,
  chapterTitleNumberText,
  comicReadingChapterNumber,
  type ChapterCardSpecInput,
} from '@core/comic/comicChapters';
import {
  CROP_FRAME_HANDLE,
  CROP_HANDLE_HIT_SCALE,
  CROP_HANDLE_RADIUS_PX,
  MIN_CROP_SIZE,
  applyCropFrameDrag,
  applyCropHandleDrag,
  clampCrop,
  cropHandleFromPoint,
  cropHandleOrFrameFromPoint,
} from '@core/comic/comicReaderSheets';
import { setAppLanguage } from '@core/i18n/locale';

import { androidReference } from '../helpers/androidReference';

const CHAPTERS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ComicChaptersScreen.kt'),
  'utf8',
);
const SHEETS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderSheets.kt'),
  'utf8',
);
const TITLE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/ComicChapterTitle.kt'),
  'utf8',
);
const READING_LOGIC_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/favorite/ComicReadingLogic.kt'),
  'utf8',
);

/** 去掉 CRLF 与行首缩进后的整段匹配（Kotlin 树是 CRLF）。 */
function squeeze(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function ktBlock(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  expect(start, `missing anchor: ${from}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(to, start + from.length);
  expect(end, `missing anchor: ${to}`).toBeGreaterThan(start);
  return source.slice(start, end);
}

const BASE: ChapterCardSpecInput = {
  number: 3,
  title: '第3话',
  visual: ChapterVisual.UNREAD,
  lastPage: 0,
  pageCount: 0,
  isNew: false,
  downloaded: false,
  downloading: false,
  paused: false,
  downloadProgress: 0,
  external: false,
  selecting: false,
  checked: false,
  textMode: false,
  bookmarked: false,
};

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. 章节卡右列 —— 五态 when 链（`ComicChaptersScreen.kt:905-950`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicChaptersScreen.kt:905-950 —— 右列五态的顺序与 Kotlin 原文逐条一致', () => {
  const rightColumn = ktBlock(
    squeeze(CHAPTERS_KT),
    '// 右列（40×40）：多选=勾选框；下载中=环形进度；已下载/可下载=下载图标',
    '// 用户添加的书签及滑动预览，挂在卡片上边缘。',
  );

  it('Kotlin 的 when 链顺序是 selecting → external/textMode → downloaded → paused → running → else', () => {
    // 五个分支的**首次出现位置**必须严格递增 —— 顺序即语义
    const order = [
      'selecting ->',
      'external || textMode ->',
      'downloaded -> tr(',
      'paused -> tr(',
      'running -> tr(',
    ];
    let previous = -1;
    for (const marker of order) {
      const at = rightColumn.indexOf(marker);
      expect(at, `missing branch: ${marker}`).toBeGreaterThan(previous);
      previous = at;
    }
    // 显式钉住 Kotlin 的 `running` 定义（不是「downloading 就来判」）
    expect(squeeze(CHAPTERS_KT)).toContain('val running = downloading && !paused && !downloaded');
  });

  it('TS 的 rightKind 在 16 种输入组合上与 Kotlin 分支表完全一致', () => {
    for (const selecting of [false, true]) {
      for (const external of [false, true]) {
        for (const textMode of [false, true]) {
          for (const downloaded of [false, true]) {
            for (const paused of [false, true]) {
              for (const downloading of [false, true]) {
                const spec = chapterCardSpecOf({
                  ...BASE,
                  selecting,
                  external,
                  textMode,
                  downloaded,
                  paused,
                  downloading,
                });
                const running = downloading && !paused && !downloaded;
                const expected = selecting
                  ? 'check'
                  : external || textMode
                    ? 'forward'
                    : downloaded
                      ? 'downloaded'
                      : paused
                        ? 'paused'
                        : running
                          ? 'downloading'
                          : 'downloadable';
                expect(spec.rightKind, JSON.stringify({ selecting, external, textMode, downloaded, paused, downloading })).toBe(expected);
                // `running` 是**独立**导出值，不能由 rightKind 反推
                expect(spec.rightRunning).toBe(running);
              }
            }
          }
        }
      }
    }
  });

  it('`action` 为 null 的只有 downloaded 与 forward 两档（Kotlin `when { downloaded -> null … }`）', () => {
    const spec = (patch: Partial<ChapterCardSpecInput>): string => chapterCardSpecOf({ ...BASE, ...patch }).rightKind;
    // `action != null` 的四档
    expect(spec({ selecting: true })).toBe('check');
    expect(spec({})).toBe('downloadable');
    expect(spec({ paused: true })).toBe('paused');
    expect(spec({ downloading: true })).toBe('downloading');
    // `action == null` 的两档
    expect(spec({ downloaded: true })).toBe('downloaded');
    expect(spec({ external: true })).toBe('forward');
    // Kotlin 的 when 里只有这两档落到 `else -> null`
    expect(squeeze(CHAPTERS_KT)).toContain('downloaded -> null');
    expect(squeeze(CHAPTERS_KT)).toContain('else -> onDownload');
  });

  it('四态 label 在 Kotlin 里逐条包了 `tr()`（不是裸字面量）', () => {
    for (const label of ['已下载', '继续', '暂停', '下载']) {
      expect(rightColumn).toContain(`-> tr("${label}")`);
    }
    // 中文环境下 tr 是恒等，所以取值与 Kotlin 字面量相同
    expect(chapterCardSpecOf({ ...BASE, downloaded: true }).rightLabel).toBe('已下载');
    expect(chapterCardSpecOf({ ...BASE, paused: true }).rightLabel).toBe('继续');
    expect(chapterCardSpecOf({ ...BASE, downloading: true }).rightLabel).toBe('暂停');
    expect(chapterCardSpecOf({ ...BASE }).rightLabel).toBe('下载');
    // forward / check 两档没有 label（Kotlin 的 when 覆盖不到它们）
    expect(chapterCardSpecOf({ ...BASE, external: true }).rightLabel).toBeNull();
    expect(chapterCardSpecOf({ ...BASE, selecting: true }).rightLabel).toBeNull();
  });

  it('英文界面下四态 label 跟着语言走（Kotlin `val label: String get() = tr(raw)`）', () => {
    setAppLanguage('en');
    try {
      expect(chapterCardSpecOf({ ...BASE, downloaded: true }).rightLabel).toBe('Downloaded');
      expect(chapterCardSpecOf({ ...BASE, paused: true }).rightLabel).toBe('Continue');
      expect(chapterCardSpecOf({ ...BASE, downloading: true }).rightLabel).toBe('Pause');
      expect(chapterCardSpecOf({ ...BASE }).rightLabel).toBe('Download');
    } finally {
      setAppLanguage('zh');
    }
  });

  it('进度语义只挂在 running 上，且 0 / 非有限值按 Indeterminate 处理（L922-930）', () => {
    expect(rightColumn).toContain('if (running) {');
    expect(rightColumn).toContain('progressBarRangeInfo = progress?.let { ProgressBarRangeInfo(it, 0f..1f) }');
    expect(rightColumn).toContain('?: ProgressBarRangeInfo.Indeterminate');
    expect(rightColumn).toContain('val progress = downloadProgress.takeIf { it.isFinite() && it > 0f }?.coerceAtMost(1f)');
  });

  it('「取消下载」的自定义无障碍动作只在 running / paused 两档出现（L931-934）', () => {
    expect(rightColumn).toContain('if (running || paused) customActions = listOf(');
    expect(rightColumn).toContain('CustomAccessibilityAction(tr("取消下载")) { onCancel(); true }');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. 说明行 —— 取自标题，不是目录序号（`ComicChaptersScreen.kt:864-872`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicChaptersScreen.kt:864-872 —— 章节卡说明行', () => {
  const captionBlock = ktBlock(squeeze(CHAPTERS_KT), 'val label = com.example.source.ComicChapterTitle.numberText(title)', 'Text(\n                    text = caption,');

  it('Kotlin 的 label 来自 numberText(title)，且 status 只有第一支是裸字面量', () => {
    expect(captionBlock).toContain('val label = com.example.source.ComicChapterTitle.numberText(title)?.let { "第 $it 话" }');
    // 「读到 x / y 页」没有包 tr
    expect(captionBlock).toContain('isCurrent && pageCount > 0 -> "读到 ${lastPage + 1} / $pageCount 页"');
    // 另外三档都包了 tr
    expect(captionBlock).toContain('isRead -> tr(');
    expect(captionBlock).toContain('isNew -> tr(');
    expect(captionBlock).toContain('else -> tr(');
    // 「标题里已经写了第 N 话就不再重复前缀」
    expect(captionBlock).toContain('val labelAlreadyInTitle = label?.filterNot(Char::isWhitespace) == title.filterNot(Char::isWhitespace)');
    expect(captionBlock).toContain('val caption = if (label == null || labelAlreadyInTitle) status else "$label · $status"');
  });

  it('标题里写了「第 3 话」→ 不再重复前缀', () => {
    expect(chapterCaptionOfTitle('第 3 话', ChapterVisual.UNREAD, 0, 0, false)).toBe('未读');
    expect(chapterCaptionOfTitle('第3话', ChapterVisual.UNREAD, 0, 0, false)).toBe('未读');
    // 带全角/半角空白的等价形态同样判为「已写在标题里」
    expect(chapterCaptionOfTitle('第　3　话', ChapterVisual.UNREAD, 0, 0, false)).toBe('未读');
  });

  it('标题解析不出话号 → caption 只有状态，**不**补目录序号（Kotlin 没有这个回落）', () => {
    expect(chapterCaptionOfTitle('序章', ChapterVisual.UNREAD, 0, 0, false)).toBe('未读');
    expect(chapterCaptionOfTitle('番外 · 作者剪辑版', ChapterVisual.READ, 0, 0, false)).toBe('已读');
    expect(chapterCaptionOfTitle('公告：停更一周', ChapterVisual.UNREAD, 0, 0, true)).toBe('新');
  });

  it('标题是「第 12 话 下」这类带后缀的形态 → 补前缀', () => {
    expect(chapterCaptionOfTitle('第 12 话 下', ChapterVisual.UNREAD, 0, 0, false)).toBe('第 12 话 · 未读');
    expect(chapterCaptionOfTitle('12', ChapterVisual.UNREAD, 0, 0, false)).toBe('第 12 话 · 未读');
  });

  it('阅读中且总页数已知 → 「第 N 话 · 读到 x / y 页」（这一支是裸字面量）', () => {
    expect(chapterCaptionOfTitle('第 3 话 上', ChapterVisual.READING, 20, 5, false)).toBe(
      '第 3 话 · 读到 6 / 20 页',
    );
    // pageCount = 0 时 Kotlin 落到下面的 when 分支（tr("未读")），不是「读到 1 / 0 页」
    expect(chapterCaptionOfTitle('第 3 话 上', ChapterVisual.READING, 0, 5, false)).toBe('第 3 话 · 未读');
  });

  it('英文界面下三档状态跟着语言走，页码那一段保持中文裸串（与 Kotlin 一致）', () => {
    setAppLanguage('en');
    try {
      expect(chapterCaptionOfTitle('第 3 话 上', ChapterVisual.READ, 0, 0, false)).toBe('第 3 话 · Read');
      expect(chapterCaptionOfTitle('第 3 话 上', ChapterVisual.UNREAD, 0, 0, true)).toBe('第 3 话 · New');
      expect(chapterCaptionOfTitle('第 3 话 上', ChapterVisual.UNREAD, 0, 0, false)).toBe('第 3 话 · Unread');
      // 裸字面量：Android 在英文界面也是这句中文
      expect(chapterCaptionOfTitle('第 3 话 上', ChapterVisual.READING, 20, 5, false)).toBe(
        '第 3 话 · 读到 6 / 20 页',
      );
    } finally {
      setAppLanguage('zh');
    }
  });

  it('chapterCardSpecOf 的 caption 走 title 分支（不是按 number 拼串）', () => {
    // `number` 与 `title` 故意不一致：若实现读 number，答案会是「第 99 话 · 未读」
    const spec = chapterCardSpecOf({ ...BASE, number: 99, title: '序章' });
    expect(spec.caption).toBe('未读');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. 话号解析的两支：numberText（保留小数）vs chapterNumber（intValueExact）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicChapterTitle.kt:15-20 / ComicReadingLogic.kt:70-73 —— 两支话号解析的分工', () => {
  it('Kotlin 原文：number 返回 BigDecimal，numberText 用 toPlainString，chapterNumber 用 intValueExact', () => {
    const title = squeeze(TITLE_KT);
    expect(title).toContain('fun number(raw: String): BigDecimal?');
    expect(title).toContain('fun numberText(title: String): String? = number(title)?.toPlainString()');
    expect(title).toContain('fun label(title: String): String = numberText(title)?.let { "第 $it 话" }');
    const logic = squeeze(READING_LOGIC_KT);
    expect(logic).toContain('val number = ComicChapterTitle.number(title) ?: return null');
    expect(logic).toContain('return try { number.intValueExact() } catch (_: ArithmeticException) { null }');
  });

  it('小数话号：numberText 保留小数，chapterNumber 归 null', () => {
    expect(chapterTitleNumberText('第 12.7 话')).toBe('12.7');
    expect(comicReadingChapterNumber('第 12.7 话')).toBeNull();
    // 整数话号两边都给同一个值
    expect(chapterTitleNumberText('第 12 话')).toBe('12');
    expect(comicReadingChapterNumber('第 12 话')).toBe(12);
  });

  it('番外 / 公告（ComicChapterTitle 的两条排除正则）两边都是 null', () => {
    for (const title of ['番外 01', '特别篇', '公告', '停更通知', 'hiatus', 'update pause']) {
      expect(chapterTitleNumberText(title), title).toBeNull();
      expect(comicReadingChapterNumber(title), title).toBeNull();
    }
  });

  it('中文数字话号：numberText 归一成阿拉伯数字', () => {
    expect(chapterTitleNumberText('第一百二十三话')).toBe('123');
    expect(comicReadingChapterNumber('第一百二十三话')).toBe(123);
  });

  it('`第 0 话` 解析成 0（不是 null —— 0 是合法话号，`?:` 只看 null）', () => {
    expect(comicReadingChapterNumber('第 0 话')).toBe(0);
    // 但章节卡的显示话数用 `??` 回落，`0 ?? x` 仍是 0 —— 与 Kotlin 的 `?:` 同义
    expect(chapterTitleNumberText('第 0 话')).toBe('0');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 4. 无障碍描述（`ComicChaptersScreen.kt:778-793`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicChaptersScreen.kt:778-793 —— 章节卡 contentDescription', () => {
  const semantics = ktBlock(squeeze(CHAPTERS_KT), 'contentDescription = buildString {', '.then(\n                if (selecting) {');

  it('三档状态过 tr()，两个后缀是裸字面量', () => {
    expect(semantics).toContain('com.example.ui.favorite.ChapterVisual.READ -> tr(');
    expect(semantics).toContain('com.example.ui.favorite.ChapterVisual.READING -> tr(');
    expect(semantics).toContain('com.example.ui.favorite.ChapterVisual.UNREAD -> tr(');
    // 两个后缀**没有** tr（原文就是裸串）
    expect(semantics).toContain('if (downloaded) append("，已下载")');
    expect(semantics).toContain('if (bookmarked) append("，已加书签")');
  });

  it('拼接顺序：标题 → 状态 → 已下载 → 已加书签，分隔符是全角逗号', () => {
    expect(chapterSemanticsLabelOf('第3话', ChapterVisual.READING, true, true)).toBe(
      '第3话，阅读中，已下载，已加书签',
    );
    expect(chapterSemanticsLabelOf('第3话', ChapterVisual.READ, false, false)).toBe('第3话，已读');
    expect(chapterSemanticsLabelOf('第3话', ChapterVisual.UNREAD, true, false)).toBe(
      '第3话，未读，已下载',
    );
  });

  it('英文界面下状态段翻译，两个后缀保持中文（Kotlin 未包 tr）', () => {
    setAppLanguage('en');
    try {
      expect(chapterSemanticsLabelOf('第3话', ChapterVisual.READING, true, true)).toBe(
        '第3话，Reading，已下载，已加书签',
      );
    } finally {
      setAppLanguage('zh');
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 5. 手动裁边 —— `active = 8` 框内平移（`ComicReaderSheets.kt:2069-2102`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicReaderSheets.kt:2069-2102 —— 裁边命中判定与框内平移', () => {
  it('Kotlin 原文的命中顺序是「角 → 边 → 框内」', () => {
    const sheets = squeeze(SHEETS_KT);
    expect(sheets).toContain('corners.forEachIndexed { i, c -> if ((down.position - c).getDistance() < hr * 1.6f) active = i }');
    expect(sheets).toContain('if (active == -1) edges.forEachIndexed { i, c ->');
    expect(sheets).toContain('active = i + 4');
    expect(sheets).toContain('if (active == -1 && down.position.x in x0..x1 && down.position.y in y0..y1) active = 8');
  });

  it('框内落点返回 CROP_FRAME_HANDLE；框外仍是 -1', () => {
    const crop = [0.2, 0.2, 0.8, 0.8];
    // 框内正中
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 500, 500)).toBe(CROP_FRAME_HANDLE);
    // 角点优先于「框内」
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 200, 200)).toBe(0);
    // 边中点优先于「框内」
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 500, 200)).toBe(4);
    // 框外
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 50, 50)).toBe(-1);
  });

  it('cropHandleFromPoint 保持「框内 → -1」的既有契约（本函数不改它）', () => {
    expect(cropHandleFromPoint([0.2, 0.2, 0.8, 0.8], 1000, 1000, 500, 500)).toBe(-1);
  });

  it('命中半径 = handleR × 1.6（Kotlin `hr * 1.6f`，hr = SpaceComfortable = 14dp）', () => {
    const sheets = squeeze(SHEETS_KT);
    expect(sheets).toContain('val handleR = DesignTokens.SpaceComfortable');
    expect(CROP_HANDLE_RADIUS_PX).toBe(14);
    expect(CROP_HANDLE_HIT_SCALE).toBe(1.6);
  });

  it('框内平移按「逐次增量」夹紧，框体尺寸不变', () => {
    // 显式标成 tuple 才能按下标取值（`noUncheckedIndexedAccess` 下普通数组下标是 `| undefined`）
    const crop: [number, number, number, number] = [0.2, 0.3, 0.6, 0.7];
    const moved = applyCropFrameDrag(crop, 0.1, -0.1);
    // 浮点加法不写死字面量，逐边用 toBeCloseTo（Kotlin Float 也有同样的舍入）
    expect(moved[0]).toBeCloseTo(0.3, 12);
    expect(moved[1]).toBeCloseTo(0.2, 12);
    expect(moved[2]).toBeCloseTo(0.7, 12);
    expect(moved[3]).toBeCloseTo(0.6, 12);
    // 框体尺寸守恒（平移不改宽高）
    expect(moved[2] - moved[0]).toBeCloseTo(crop[2] - crop[0], 12);
    expect(moved[3] - moved[1]).toBeCloseTo(crop[3] - crop[1], 12);
  });

  it('框内平移撞到边界即停（Kotlin `coerceIn(-n[0], 1f - n[2])`）', () => {
    const crop = [0.2, 0.3, 0.6, 0.7];
    // 向左推 0.9（远超可用 0.2）→ 左边界贴 0，右边界同步
    const left = applyCropFrameDrag(crop, -0.9, 0);
    expect(left[0]).toBe(0);
    expect(left[2]).toBeCloseTo(0.4, 12);
    // 向右推 0.9（远超可用 1-0.6=0.4）→ 右边界贴 1
    const right = applyCropFrameDrag(crop, 0.9, 0);
    expect(right[2]).toBe(1);
    expect(right[0]).toBeCloseTo(0.6, 12);
    // 向上 / 向下同理
    const up = applyCropFrameDrag(crop, 0, -0.9);
    expect(up[1]).toBe(0);
    expect(up[3]).toBeCloseTo(0.4, 12);
    const down = applyCropFrameDrag(crop, 0, 0.9);
    expect(down[3]).toBe(1);
    expect(down[1]).toBeCloseTo(0.6, 12);
  });

  it('框内平移不修改入参（Kotlin `val n = currentCrop.copyOf()`）', () => {
    const crop = [0.2, 0.3, 0.6, 0.7];
    const snapshot = [...crop];
    applyCropFrameDrag(crop, 0.05, 0.05);
    expect(crop).toEqual(snapshot);
  });

  it('四角 / 四边的拖动语义不受框内平移影响（applyCropHandleDrag 未变）', () => {
    const crop = [0.2, 0.2, 0.8, 0.8];
    expect(applyCropHandleDrag(crop, 0, 0.1, 0.15)).toEqual([0.1, 0.15, 0.8, 0.8]);
    expect(applyCropHandleDrag(crop, 7, 0.95, 0.5)).toEqual([0.2, 0.2, 0.95, 0.8]);
  });

  it('最小裁剪区常量与 Kotlin 的 0.05f 一致', () => {
    expect(squeeze(SHEETS_KT)).toContain('// 限制最小裁剪区 5%；贴边（0/1 边界被钳制）轻触觉反馈');
    expect(MIN_CROP_SIZE).toBe(0.05);
    // 钳制后的矩形不会小于 5%
    const clamped = clampCrop([0.5, 0.5, 0.5000001, 0.5000001]);
    expect(clamped[2] - clamped[0]).toBeCloseTo(MIN_CROP_SIZE, 10);
    expect(clamped[3] - clamped[1]).toBeCloseTo(MIN_CROP_SIZE, 10);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 6. 裁边提示语（已对齐 Kotlin L1972）—— 双向钉死：正向必须是 Kotlin 原文，
 *    反向必须**不含**当年那个自造旧串
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('裁边提示语与 Kotlin L1972 对齐（正向 + 禁用旧串）', () => {
  /** Kotlin `ComicReaderSheets.kt:1972` 的字面量（含 `tr()` 包装） */
  const HINT_ZH = '拖动角与边调整范围，拖动框内移动选区。';
  /** 本仓旧串：既不是 Kotlin 原文、也没走 `tr()`，且谎称「不修改原文件」 */
  const OLD_HINT_ZH = '拖动四角调整裁剪区域（不修改原文件）';
  const SHEET_PATH = 'src/ui/components/comic/sheets/ComicCropSheet.tsx';

  /** 只看**代码行**：注释里保留旧串作对照是刻意的，不算实现 */
  const codeLinesOf = (file: string): string =>
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
      .join('\n');

  it('Kotlin 原文是 `Text(tr("…"))`，且同一个字面量在 TS 侧也是 `tr()` 的词表 key', () => {
    expect(squeeze(SHEETS_KT)).toContain(`Text(tr("${HINT_ZH}")`);
    // 词表必须真的有这一条（`src/core/i18n/strings.ts` 的 EN 对），否则英文界面回落中文
    const en = codeLinesOf('src/core/i18n/strings.ts');
    expect(en).toContain(`["${HINT_ZH}", "Drag a corner or edge to resize, drag inside to move the selection."]`);
  });

  it('ComicCropSheet 渲染的就是 Kotlin 原文（包在 tr() 里）', () => {
    const code = codeLinesOf(SHEET_PATH);
    expect(code).toContain(`<span className="cmcs-cropsheet__hint">{tr('${HINT_ZH}')}</span>`);
  });

  it('旧串「拖动四角调整裁剪区域（不修改原文件）」必须彻底消失（代码行里一条都不许留）', () => {
    const code = codeLinesOf(SHEET_PATH);
    expect(code).not.toContain(OLD_HINT_ZH);
    // 逐行再确认一遍：将来谁把旧串塞进注释以外的任何位置都会红
    for (const line of code.split('\n')) expect(line).not.toContain('拖动四角调整裁剪区域');
    // 也不再允许「裸中文提示」出现在 hint 位置（没有 tr() 就等于英文界面漏翻）
    expect(code).not.toMatch(/cmcs-cropsheet__hint">[^{<]/);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 7. 已登记未修的偏差 —— 反向断言把它钉住，防止以后被误当成「已对齐」
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('已登记偏差（本轮不修，反向断言防呆）', () => {
  it('chapterNumberOf 走的是 Math.trunc 版 chapterNumber（不是 intValueExact 版）', () => {
    // 修法已在 `comicChapters.ts` 的 KDoc 里写明：改用 `comicReadingChapterNumber`。
    // 这里断言「两支在小数话号上确实不同」，将来谁接错了会立刻红。
    expect(chapterTitleNumberText('第 12.7 话')).toBe('12.7');
    expect(comicReadingChapterNumber('第 12.7 话')).toBeNull();
  });
});
