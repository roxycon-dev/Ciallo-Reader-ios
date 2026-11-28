/**
 * novelDownloadPanelParity.test.ts —— 下载任务面板（`library/NovelDownloadPanel.kt`，421 行）。
 *
 * **Android 1.6.8 把这张面板整体重写了**，本文件按新权威源逐条钉：
 *   ① `downloadBytes` 四档（B / KB / MB，**没有 GB 档**）+ 负数 → 未知大小；
 *   ② `downloadStatusLabel` 六态文案（Pending「准备下载」、`progress >= 1` 的「校验入库…」、
 *      两者皆 0 时的「下载中」）；
 *   ③ `downloadRing` 的环几何：25dp / 1.65dp 圆头 / −84° 起 / 348° 扫 / 底环 .18，
 *      不定态是 80° 弧段 1400ms 线性旋转，定态 240ms EaseOutCubic；
 *   ④ 面板结构：`LazyVerticalGrid` 两列断点 840dp + `fontScale < 1.3`、`spacedBy(12/8)`、
 *      `contentPadding 16/4/16/20`；
 *   ⑤ 排序判据由 `status == COMPLETED` 改成**运行时态** `state is DownloadState.Success`，
 *      同组内按 `key` 字典序（1.6.7 是 `updatedAt` 倒序）；
 *   ⑥ 计数行 `"$count 项"`、多选态 `"已选择 n / total"`、空态只有一行「暂无下载任务」；
 *   ⑦ 删除确认面板：标题 = 书名或「n 条下载记录」，正文是固定那句（1.6.7 的
 *      `"$title"的下载记录将被移除。…` 整句在 1.6.8 的 Kotlin 里已不存在）。
 *
 * 本轮修掉的四处漂移（相对 1.6.7 的旧断言）：
 *   · Pending 仍带「· 获取文件与可用线路」后缀；`>=1f` 仍写「校验文件并存入书架…」；
 *     `else` 分支仍是「下载中 · 总大小未知」——1.6.8 三条都收短了；
 *   · 网格内边距/行距仍是 24/12/24 + 10，与 1.6.8 的 16/4/16/20 + 8 不同；
 *   · 面板仍有两列分区标题「离线任务」与计数行 `count = pending + tasks + comics`，
 *     1.6.8 合并成一张 `rows` 表 + 概览行；
 *   · 删除确认仍用自造整句 helper，1.6.8 是「书名 / n 条下载记录」+ 固定正文两段。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { downloadStatusLabel } from '@ui/components/library/DownloadCenter';
import {
  DownloadStatePending,
  downloadingState,
  errorState,
  pausedState,
  successState,
} from '@core/download/downloadState';
import {
  DOWNLOAD_RING,
  NOVEL_DOWNLOAD_PANEL,
  downloadBytes,
  downloadRingArc,
  novelDownloadPanelColumns,
  sortDownloadTasks,
  sortTransferRows,
} from '@core/library/uiHelpers';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/NovelDownloadPanel.kt'),
  'utf8',
);
const UI = readFileSync('src/ui/components/library/DownloadCenter.tsx', 'utf8');

describe('NovelDownloadPanel.kt：downloadBytes 四档', () => {
  it('负数 → 未知大小；< 1024 → 原样 B；< 1MiB → KB；其余 MB（**没有 GB 档**）', () => {
    expect(KT).toContain('bytes < 0 -> tr("未知大小")');
    expect(KT).toContain('bytes < 1024 -> "$bytes B"');
    expect(KT).toContain('String.format(Locale.ROOT, "%.1f KB", bytes / 1024.0)');
    expect(KT).toContain('String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024))');
    // Kotlin 里没有 GB 分支
    expect(KT).not.toContain('GB');

    expect(downloadBytes(-1)).toBe('未知大小');
    expect(downloadBytes(-1024)).toBe('未知大小');
    expect(downloadBytes(0)).toBe('0 B');
    expect(downloadBytes(1)).toBe('1 B');
    expect(downloadBytes(1023)).toBe('1023 B');
    expect(downloadBytes(1024)).toBe('1.0 KB');
    expect(downloadBytes(1536)).toBe('1.5 KB');
    expect(downloadBytes(1024 * 1024 - 1)).toBe('1024.0 KB');
    expect(downloadBytes(1024 * 1024)).toBe('1.0 MB');
    expect(downloadBytes(1500 * 1024)).toBe('1.5 MB');
    // 关键：GB 级仍按 MB 显示（Kotlin 到 MB 为止）
    expect(downloadBytes(1024 * 1024 * 1024)).toBe('1024.0 MB');
    expect(downloadBytes(3 * 1024 * 1024 * 1024)).toBe('3072.0 MB');
  });

  it('单位是大写 KB / MB（此前是小写 kB）', () => {
    const kb = downloadBytes(2048);
    const mb = downloadBytes(2 * 1024 * 1024);
    expect(kb.endsWith(' KB')).toBe(true);
    expect(mb.endsWith(' MB')).toBe(true);
    expect(kb).not.toContain('kB');
  });

  it('小数一律一位（与 `%.1f` 一致）', () => {
    for (const bytes of [1200, 2000, 1024 * 1024 + 1, 5 * 1024 * 1024]) {
      const text = downloadBytes(bytes);
      expect(text).toMatch(/\.\d /);
    }
  });
});

describe('NovelDownloadPanel.kt：六态文案（1.6.8 的三处收缩）', () => {
  it('Pending / Downloading / Paused / Success / Error / Idle 逐字', () => {
    // 1.6.8 L57：Pending 不再带「· 获取文件与可用线路」
    expect(KT).toContain('DownloadState.Pending -> tr("准备下载")');
    // 1.6.8 L58：`>= 1f` 的文案收成「校验入库…」
    expect(KT).toContain('if (state.progress >= 1f) tr("校验入库…")');
    expect(KT).toContain('DownloadState.Paused -> tr("已暂停")');
    expect(KT).toContain('is DownloadState.Success -> tr("已完成 · 已存入书架")');
    expect(KT).toContain('is DownloadState.Error -> tr("下载失败")');
    expect(KT).toContain('DownloadState.Idle -> tr("等待下载")');

    expect(downloadStatusLabel(DownloadStatePending)).toBe('准备下载');
    expect(downloadStatusLabel(downloadingState(0, 0, 0.42))).toBe('下载中 · 42%');
    expect(downloadStatusLabel(downloadingState(10, 100, 1))).toBe('校验入库…');
    // 1.6.8 L59：两侧都是 0 时只写「下载中」，不再拼「· 总大小未知」
    expect(downloadStatusLabel(downloadingState(0, 0, 0))).toBe('下载中');
    expect(downloadStatusLabel(pausedState(1, 2))).toBe('已暂停');
    expect(downloadStatusLabel(successState('/tmp/a.epub'))).toBe('已完成 · 已存入书架');
    expect(downloadStatusLabel(errorState('boom'))).toBe('下载失败');
  });

  it('百分比是截断而非四舍五入（Kotlin `.toInt()`）', () => {
    expect(KT).toContain('${(state.progress * 100).toInt()}%');
    expect(downloadStatusLabel(downloadingState(0, 0, 0.999))).toBe('下载中 · 99%');
    expect(downloadStatusLabel(downloadingState(0, 0, 0.005))).toBe('下载中 · 0%');
  });

  it('「下载中」只在不带百分比时出现（total 或 progress 任一 > 0 就走百分比分支）', () => {
    expect(KT).toContain('else if (state.totalBytes > 0 || state.progress > 0)');
    // 有 totalBytes 但 progress 为 0 → 走百分比分支（0%），不是裸「下载中」
    expect(downloadStatusLabel(downloadingState(0, 4096, 0))).toBe('下载中 · 0%');
    // `progress >= 1` 优先级更高：即使 downloadedBytes 也是 0 也走「校验入库…」
    expect(downloadStatusLabel(downloadingState(0, 0, 1))).toBe('校验入库…');
  });
});

describe('NovelDownloadPanel.kt：进度环几何', () => {
  it('25dp 直径 / 1.65dp 圆头 / −84° 起 / 348° 扫 / 底环 .18', () => {
    expect(KT).toContain('val diameter = 25.dp.toPx()');
    expect(KT).toContain('val stroke = Stroke(1.65.dp.toPx(), cap = StrokeCap.Round)');
    expect(KT).toContain('drawArc(color.copy(alpha = .18f), -84f, 348f, false, topLeft, size, style = stroke)');
    expect(DOWNLOAD_RING.diameterDp).toBe(25);
    expect(DOWNLOAD_RING.strokeWidthDp).toBe(1.65);
    expect(DOWNLOAD_RING.startAngle).toBe(-84);
    expect(DOWNLOAD_RING.trackSweep).toBe(348);
    expect(DOWNLOAD_RING.trackAlpha).toBe(0.18);
    // 348 = 360 − 12，缺口留在正上方
    expect(360 - DOWNLOAD_RING.trackSweep).toBe(12);
  });

  it('定态：sweep = 348 × progress，起点恒 −84°，不旋转', () => {
    expect(KT).toContain('val sweep = if (progress == null) 80f else 348f * fill.value');
    const half = downloadRingArc(0.5);
    expect(half.indeterminate).toBe(false);
    expect(half.sweep).toBeCloseTo(174, 9);
    expect(half.startAngle).toBe(-84);
    expect(half.rotation).toBe(0);
    expect(half.trackStart).toBe(-84);
    expect(half.trackSweep).toBe(348);

    expect(downloadRingArc(0).sweep).toBe(0);
    expect(downloadRingArc(1).sweep).toBe(348);
    // 越界钳制（Kotlin `.coerceIn(0f, 1f)`）
    expect(downloadRingArc(2).sweep).toBe(348);
    expect(downloadRingArc(-1).sweep).toBe(0);
  });

  it('不定态：80° 弧段 + 整圈旋转（1400ms 线性）；减少动态效果时退化成定态 0', () => {
    expect(KT).toContain('val turn = if (progress == null && !reduceMotion)');
    expect(KT).toContain('infiniteRepeatable(tween(1400, easing = LinearEasing))');
    expect(DOWNLOAD_RING.indeterminateSweep).toBe(80);
    expect(DOWNLOAD_RING.spinMs).toBe(1400);

    const spin = downloadRingArc(null, 90);
    expect(spin.indeterminate).toBe(true);
    expect(spin.sweep).toBe(80);
    expect(spin.rotation).toBe(90);
    expect(spin.startAngle).toBe(-84 + 90);

    // 减少动态效果 → 不转，且仍是 80° 弧段（Kotlin 的 `progress == null` 分支）
    const still = downloadRingArc(null, 90, true);
    expect(still.indeterminate).toBe(false);
    expect(still.sweep).toBe(80);
    expect(still.rotation).toBe(0);
    expect(still.startAngle).toBe(-84);
  });

  it('填充动画 240ms（减少动态效果时 0）', () => {
    expect(KT).toContain('animationSpec = tween(if (reduceMotion) 0 else 240, easing = EaseOutCubic)');
    expect(DOWNLOAD_RING.fillMs).toBe(240);
  });
});

describe('NovelDownloadPanel.kt：网格几何（1.6.8 收边距）', () => {
  it('两列断点 840dp 且 fontScale < 1.3；列间距 12、行间距 8；内边距 16/4/16/20', () => {
    expect(KT).toContain('val columns = if (maxWidth >= 840.dp && androidx.compose.ui.platform.LocalDensity.current.fontScale < 1.3f) 2 else 1');
    expect(KT).toContain('horizontalArrangement = Arrangement.spacedBy(12.dp)');
    // 1.6.8 L209 行间距由 10 收到 8
    expect(KT).toContain('verticalArrangement = Arrangement.spacedBy(8.dp)');
    // 1.6.8 L208 内边距由 24/12/24 收到 16/4/16/20（外层 GlassManagementPage 已给 24 横向）
    expect(KT).toContain('contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 20.dp)');
    expect(NOVEL_DOWNLOAD_PANEL.twoColumnMinWidthDp).toBe(840);
    expect(NOVEL_DOWNLOAD_PANEL.twoColumnMaxFontScale).toBe(1.3);
    expect(NOVEL_DOWNLOAD_PANEL.columnGapDp).toBe(12);
    expect(NOVEL_DOWNLOAD_PANEL.rowGapDp).toBe(8);
    expect(NOVEL_DOWNLOAD_PANEL.paddingStartDp).toBe(16);
    expect(NOVEL_DOWNLOAD_PANEL.paddingEndDp).toBe(16);
    expect(NOVEL_DOWNLOAD_PANEL.paddingTopDp).toBe(4);
    expect(NOVEL_DOWNLOAD_PANEL.paddingBottomDp).toBe(20);

    expect(novelDownloadPanelColumns(839, 1)).toBe(1);
    expect(novelDownloadPanelColumns(840, 1)).toBe(2);
    expect(novelDownloadPanelColumns(1200, 1.29)).toBe(2);
    // 字号放大到 1.3 以上 → 退回单列（否则书名会被挤成三行）
    expect(novelDownloadPanelColumns(1200, 1.3)).toBe(1);
    expect(novelDownloadPanelColumns(1200, 2)).toBe(1);
  });
});

describe('NovelDownloadPanel.kt：排序与计数（1.6.8 换判据）', () => {
  it('排序：已完成在后，同组按 key 字典序（不再是 updatedAt 倒序）', () => {
    // 1.6.8 L172：`compareBy<TransferRow> { it.state is DownloadState.Success }.thenBy { it.key }`
    expect(KT).toContain('}.sortedWith(compareBy<TransferRow> { it.state is DownloadState.Success }.thenBy { it.key })');
    const input = [
      { key: 'novel:done-old', done: true },
      { key: 'novel:run-new', done: false },
      { key: 'novel:done-new', done: true },
      { key: 'novel:run-old', done: false },
    ];
    expect(sortTransferRows(input).map((row) => row.key)).toEqual([
      'novel:run-new',
      'novel:run-old',
      'novel:done-new',
      'novel:done-old',
    ]);
    // 不改动入参
    expect(input[0]?.key).toBe('novel:done-old');
  });

  it('计数 = 预处理 + 小说任务 + 漫画任务（概览行 `"$count 项"`）', () => {
    expect(KT).toContain('} ${tr("项")}"');
    expect(UI).toContain('const count = preparations.length + tasks.length + comics.length;');
    expect(UI).toContain('`${String(count)} ${tr(\'项\')}`');
  });

  it('多选态概览行是「已选择 n / total」，且空表时禁止进入多选', () => {
    expect(KT).toContain('if (selecting) "${tr("已选择")} ${selected.size} / ${rows.size}" else "${rows.size} ${tr("项")}"');
    expect(UI).toContain('`${tr(\'已选择\')} ${String(selected.length)} / ${String(sorted.length)}`');
    expect(UI).toContain('disabled={sorted.length === 0}');
  });

  it('`LaunchedEffect(rows.isEmpty())` 清空多选（BackHandler 的同一条前置条件）', () => {
    expect(KT).toContain('BackHandler(selecting && deletion.isEmpty()) { exitSelection() }');
    expect(KT).toContain('LaunchedEffect(rows.isEmpty()) { if (rows.isEmpty()) exitSelection() }');
    // iOS 侧把「表空即退出多选」做成派生值（effect 里 setState 会触发级联渲染），
    // 与 Kotlin 同一条判据：`rows.isEmpty()` → `sorted.length === 0`
    expect(UI).toContain('const effectiveSelectionMode = selectionMode && sorted.length > 0;');
    expect(UI).toContain('if (effectiveSelectionMode && deletion === null) { exitSelection(); return; }');
  });
});

describe('NovelDownloadPanel.kt：文案与删除确认', () => {
  it('标题 / 多选按钮 / 空态逐字', () => {
    expect(KT).toContain('tr("下载任务")');
    expect(KT).toContain('tr("暂无下载任务")');
    expect(KT).toContain('if (selecting) tr("退出多选") else tr("多选")');

    expect(UI).toContain("tr('下载任务')");
    expect(UI).toContain("tr('暂无下载任务')");
    expect(UI).toContain("selectionMode ? tr('退出多选') : tr('多选')");
    // 1.6.8 的空态只有一行（「从书库或漫画章节开始下载。」这句 Kotlin 里已不再使用）
    expect(UI).not.toContain("tr('从书库或漫画章节开始下载。')");
    expect(KT).not.toContain('tr("从书库或漫画章节开始下载。")');
  });

  it('删除确认：标题 = 书名 / 「n 条下载记录」，正文是固定那句', () => {
    expect(KT).toContain('if (deletion.size == 1) deletion.single().book.title else "${deletion.size} ${tr("条下载记录")}"');
    expect(KT).toContain('tr("未完成的任务会停止，已存入书架的书籍保留。")');
    // 1.6.7 的自造整句 helper 在 1.6.8 的 Kotlin 里已不存在
    expect(KT).not.toContain('的下载记录将被移除');

    /*
     * iOS 侧把同一段渲染收进 `downloadDeletionNotice(titles)`，返回 `{ title, body }` 两段；
     * 组件只负责画这两个字段（不再在内联表达式里各写一遍，两处各演化一次就是漂移来源）。
     * 行为对拍见 `tests/unit/novelDownloadPanelStatus.test.tsx`。
     */
    expect(UI).toContain('export function downloadDeletionNotice(titles: readonly string[]): { title: string; body: string }');
    expect(UI).toContain("`${String(titles.length)} ${tr('条下载记录')}`");
    expect(UI).toContain("body: tr('未完成的任务会停止，已存入书架的书籍保留。')");
    // 两条都画出来：标题行 + 正文行
    expect(UI).toContain('{downloadDeletionNotice(deletion.titles).title}');
    expect(UI).toContain('{downloadDeletionNotice(deletion.titles).body}');
    expect(UI).not.toContain('novelDownloadDeleteNotice');
    expect(UI).not.toContain('的记录将被删除');
  });

  it('行内加粗文案：完成态是「已完成」，错误态走 failureMessage', () => {
    // 1.6.8 L336-338
    expect(KT).toContain('state is DownloadState.Success -> tr("已完成")');
    expect(KT).toContain('state is DownloadState.Error -> DownloadWorker.failureMessage(state.message)');
    expect(KT).toContain('else -> downloadStatusLabel(state)');
    /*
     * 同上一节：三分支现在住进 `downloadRowStatusText(state)`（`DownloadRow` 只读它的返回值）。
     * 顺序与文案仍需逐条对上 Kotlin 的三行 `when`。
     */
    expect(UI).toContain('export function downloadRowStatusText(state: DownloadState): string {');
    expect(UI).toContain("if (state.kind === 'Success') return tr('已完成');");
    expect(UI).toContain("if (state.kind === 'Error') return failureMessage(state.message);");
    expect(UI).toContain('return downloadStatusLabel(state);');
    // 行内**不再**自己拼三分支（那是上一版的写法，会和 helper 各演化一份）
    expect(UI).toContain('const statusText = downloadRowStatusText(state);');
  });

  it('进度环真的被渲染（不再是 <progress>），且 Pending / Downloading 各有一处', () => {
    expect(UI).toContain('function DownloadRing(');
    expect(UI).toContain('<DownloadRing progress={null} />');
    // 环用 currentColor，颜色归主题
    expect(UI).toContain('stroke="currentColor"');
    expect(UI).toContain('strokeLinecap="round"');
    expect(UI).not.toContain('<progress');
  });

  it('右侧动作：Pending 只有环、Success 不画图标、Error 是重试', () => {
    expect(KT).toContain('DownloadState.Pending::class -> Spacer(Modifier.size(48.dp).downloadRing(null))');
    expect(KT).toContain('DownloadState.Success::class -> Unit');
    expect(KT).toContain('Icons.Default.Refresh, tr("重新获取并重试")');
    expect(UI).toContain("{state.kind === 'Pending' && <DownloadRing progress={null} />}");
    expect(UI).toContain("aria-label={tr('重新获取并重试')}");
  });
});

describe('NovelDownloadPanel.kt：TransferStatusAction（L369-393）', () => {
  it('五种态各自的右侧动作（Success 什么都不画）', () => {
    expect(KT).toContain('private fun TransferStatusAction(state: DownloadState, onPause: () -> Unit, onResume: () -> Unit, onRetry: () -> Unit) {');
    // Pending：48dp 的空白槽 + 不定态细环
    expect(KT).toContain('DownloadState.Pending::class -> Spacer(Modifier.size(48.dp).downloadRing(null))');
    // Downloading：暂停按钮挂环；`takeIf { it > 0f || running.totalBytes > 0 }` 决定定态/不定态
    expect(KT).toContain('val progress = running?.progress?.takeIf { it > 0f || running.totalBytes > 0 }');
    expect(KT).toContain('modifier = Modifier.downloadRing(progress), wenkuSymbol = WenkuSymbol.Pause, glyphSize = 16.dp)');
    expect(KT).toContain('DownloadState.Paused::class -> AppIconButton(Icons.Default.PlayArrow, tr("继续"), onClick = onResume,');
    expect(KT).toContain('DownloadState.Error::class -> AppIconButton(Icons.Default.Refresh, tr("重新获取并重试"), onClick = onRetry,');
    expect(KT).toContain('DownloadState.Success::class -> Unit');
    // 每种子态切换的动效（150/190/110ms，reduceMotion 时全 None）
    expect(KT).toContain('else (fadeIn(tween(150)) + scaleIn(tween(190), initialScale = .82f)) togetherWith fadeOut(tween(110))');
    expect(KT).toContain('// Progress samples update the ring without restarting the status transition.');
  });

  it('环形动作在 iOS 侧落到 DownloadRow 的同名分支', () => {
    // Pending 只有环
    expect(UI).toContain("{state.kind === 'Pending' && <DownloadRing progress={null} />}");
    // Downloading 是「暂停按钮 + 环」，两者的不定态判据一致
    expect(UI).toContain("state.totalBytes > 0 || state.progress > 0 ? Math.min(1, Math.max(0, state.progress)) : null");
    expect(UI).toContain("aria-label={tr('暂停')} onClick={onPause}");
    expect(UI).toContain("aria-label={tr('继续')} onClick={onResume}");
    // Success 不画任何动作图标（Kotlin `DownloadState.Success::class -> Unit`），只剩删除
    expect(UI).not.toContain("{state.kind === 'Success' && <DownloadRing progress={1} />}");
    expect(UI).toContain("{state.kind === 'Error' && <button type=\"button\" className=\"lib-icon-button\" aria-label={tr('重新获取并重试')} onClick={onRetry}>↻</button>}");
  });
});

describe('NovelDownloadPanel.kt：旧口径的 helper 仍在但不再是面板判据', () => {
  it('`sortDownloadTasks` 保留（downloadIndicatorState 侧旧调用点），面板改用 sortTransferRows', () => {
    const input = [
      { id: 'done-old', status: 'COMPLETED', updatedAt: 100 },
      { id: 'run-new', status: 'DOWNLOADING', updatedAt: 300 },
      { id: 'done-new', status: 'COMPLETED', updatedAt: 400 },
      { id: 'run-old', status: 'PAUSED', updatedAt: 200 },
    ];
    expect(sortDownloadTasks(input).map((task) => task.id)).toEqual([
      'run-new',
      'run-old',
      'done-new',
      'done-old',
    ]);
    expect(input[0]?.id).toBe('done-old');
    // 面板不再 import 这个函数
    expect(UI).not.toContain('sortDownloadTasks');
    expect(UI).toContain('sortTransferRows');
  });
});
