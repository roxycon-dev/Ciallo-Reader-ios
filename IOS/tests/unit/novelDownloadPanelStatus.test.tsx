/**
 * novelDownloadPanelStatus.test.tsx —— 下载面板的四条口径，逐条与 Kotlin 原文对拍 + 行为用例。
 *
 * 权威源（经 `tests/helpers/androidReference()` 读原文）：
 *   `com/example/library/NovelDownloadPanel.kt`
 *     L56-64  `downloadStatusLabel` 六态
 *     L172    `.sortedWith(compareBy<TransferRow> { it.state is DownloadState.Success }.thenBy { it.key })`
 *     L275-280 删除确认：标题 = 书名 / 「n 条下载记录」，正文是固定那句
 *     L335-339 行内 `Success -> tr("已完成")` / `Error -> DownloadWorker.failureMessage(state.message)` / `else -> downloadStatusLabel(state)`
 *   `com/example/download/DownloadWorker.kt` L49-60 两个 `failureMessage` 重载
 *
 * 与 `tests/parity/novelDownloadPanelParity.test.ts` 的分工：那边是**源码文本**对拍
 * （断言 UI 文件里有哪行字），这边是**行为**对拍（把真实的 state / rows / titles 喂进生产函数，
 * 再断言渲染结果）。两侧的期望值都从 Kotlin 原文抽，不 copy 常量。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
  DownloadRow,
  downloadDeletionNotice,
  downloadRowStatusText,
  downloadStatusLabel,
} from '@ui/components/library/DownloadCenter';
import {
  DownloadStateIdle,
  DownloadStatePending,
  downloadingState,
  errorState,
  pausedState,
  successState,
} from '@core/download/downloadState';
import {
  IO_INTERRUPTED_FAILURE,
  STORAGE_FULL_FAILURE,
  failureMessage,
  ioError,
} from '@core/download/downloadWorker';
import { sortTransferRows } from '@core/library/uiHelpers';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/NovelDownloadPanel.kt'),
  'utf8',
);
const WORKER_KT = readFileSync(
  androidReference('app/src/main/java/com/example/download/DownloadWorker.kt'),
  'utf8',
);

/** 从 Kotlin 原文抓一段；抓不到就让用例失败（防「正则没命中 → 空断言」）。 */
function ktCapture(pattern: RegExp, source = KT): string {
  const match = pattern.exec(source);
  expect(match, `Kotlin 原文里匹配不到：${String(pattern)}`).not.toBeNull();
  return match?.[1] ?? '';
}

/* ── 六态文案：逐条从 L56-64 抓 ──────────────────────────────────────────── */

const KT_PENDING = ktCapture(/DownloadState\.Pending -> tr\("([^"]+)"\)/);
const KT_CHECKING = ktCapture(/state\.progress >= 1f\) tr\("([^"]+)"\)/);
const KT_DOWNLOADING = ktCapture(/\) "\$\{tr\("([^"]+)"\)\} · \$\{/);
const KT_PAUSED = ktCapture(/DownloadState\.Paused -> tr\("([^"]+)"\)/);
const KT_SUCCESS_LABEL = ktCapture(/is DownloadState\.Success -> tr\("([^"]+)"\)/);
const KT_ERROR_LABEL = ktCapture(/is DownloadState\.Error -> tr\("([^"]+)"\)/);
const KT_IDLE = ktCapture(/DownloadState\.Idle -> tr\("([^"]+)"\)/);
/** L336 行内成功态：**另一条**短文案，不等于 L61 的 `downloadStatusLabel(Success)`。 */
const KT_ROW_DONE = ktCapture(/state is DownloadState\.Success -> tr\("([^"]+)"\),?\s*$/m);
/** L279 删除确认的固定正文。 */
const KT_DELETE_BODY = ktCapture(/Text\(tr\("(未完成的任务会停止[^"]+)"\)/);
/** L276 `"${deletion.size} ${tr("条下载记录")}"` 的「条下载记录」。 */
const KT_DELETE_COUNT_UNIT = ktCapture(/tr\("(条下载记录)"\)/);

describe('NovelDownloadPanel.kt:56-64 六态文案 —— 期望值从原文抓', () => {
  it('Kotlin 的七条文案都抓到了，且互不相同', () => {
    const all = [
      KT_PENDING, KT_CHECKING, KT_DOWNLOADING, KT_PAUSED, KT_SUCCESS_LABEL, KT_ERROR_LABEL, KT_IDLE,
    ];
    for (const text of all) expect(text).not.toBe('');
    expect(new Set(all).size).toBe(all.length);
  });

  it('六态逐字命中（Pending / 校验入库… / 下载中 / 已暂停 / 已完成 · 已存入书架 / 下载失败 / 等待下载）', () => {
    expect(downloadStatusLabel(DownloadStatePending)).toBe(KT_PENDING);
    expect(downloadStatusLabel(downloadingState(10, 100, 1))).toBe(KT_CHECKING);
    expect(downloadStatusLabel(downloadingState(0, 0, 0))).toBe(KT_DOWNLOADING);
    expect(downloadStatusLabel(pausedState(1, 2))).toBe(KT_PAUSED);
    expect(downloadStatusLabel(successState('/tmp/a.epub'))).toBe(KT_SUCCESS_LABEL);
    expect(downloadStatusLabel(errorState('boom'))).toBe(KT_ERROR_LABEL);
    expect(downloadStatusLabel(DownloadStateIdle)).toBe(KT_IDLE);
  });

  it('百分比分支：`"${tr("下载中")} · ${(state.progress * 100).toInt()}%"`（截断，不是四舍五入）', () => {
    // L59 的原文形态
    expect(KT).toContain('"${tr("下载中")} · ${(state.progress * 100).toInt()}%"');
    expect(downloadStatusLabel(downloadingState(0, 0, 0.42))).toBe(`${KT_DOWNLOADING} · 42%`);
    expect(downloadStatusLabel(downloadingState(0, 0, 0.999))).toBe(`${KT_DOWNLOADING} · 99%`);
    expect(downloadStatusLabel(downloadingState(0, 0, 0.005))).toBe(`${KT_DOWNLOADING} · 0%`);
    // `totalBytes > 0 || progress > 0` 任一成立就走百分比（不是裸「下载中」）
    expect(KT).toContain('else if (state.totalBytes > 0 || state.progress > 0)');
    expect(downloadStatusLabel(downloadingState(0, 4096, 0))).toBe(`${KT_DOWNLOADING} · 0%`);
    // `progress >= 1` 的优先级更高（即使 downloadedBytes 也是 0）
    expect(downloadStatusLabel(downloadingState(0, 0, 1))).toBe(KT_CHECKING);
  });

  it('行内成功态用的是**短**文案（L336），不是 downloadStatusLabel 的 L61', () => {
    expect(KT_ROW_DONE).not.toBe('');
    expect(KT_ROW_DONE).not.toBe(KT_SUCCESS_LABEL);
    expect(downloadRowStatusText(successState('/tmp/a.epub'))).toBe(KT_ROW_DONE);
    expect(downloadRowStatusText(successState('/tmp/a.epub'))).not.toBe(KT_SUCCESS_LABEL);
  });

  it('四态其余（Pending / Downloading / Paused / Idle）复用 downloadStatusLabel，不另写文案', () => {
    for (const state of [DownloadStatePending, DownloadStateIdle, pausedState(0, 0), downloadingState(0, 0, 0.5)]) {
      expect(downloadRowStatusText(state)).toBe(downloadStatusLabel(state));
    }
  });
});

describe('NovelDownloadPanel.kt:337 行内错误态 = failureMessage(state.message)', () => {
  it('Kotlin 原文：错误态走 String 重载，其余四态走 downloadStatusLabel', () => {
    expect(KT).toContain('state is DownloadState.Error -> DownloadWorker.failureMessage(state.message)');
    expect(KT).toContain('else -> downloadStatusLabel(state)');
  });

  it('四种失败在行内渲染出四条**不同**的文字（不塌成一句）', () => {
    /*
     * 关键口径：`NovelDownloadPanel.kt:337` 传的是 `state.message`，即 **String 重载**。
     * 字符串重载里**没有** IOException 那一支（它只认前台受限 / ENOSPC / 首行）——
     * 所以「连接中断，请重试」不是面板自己算出来的，而是 `DownloadWorker` 在
     * `catch` 里用 **Throwable 重载** 分类后写进 broadcast / DB 的那条 message
     * （`DownloadWorker.kt:367 val message = failureMessage(e)`）。
     * 面板的职责只是把它**原样**显示出来（不能二次改写成泛化的「下载失败」）。
     */
    const classifiedIo = failureMessage(ioError('connection reset'));
    expect(classifiedIo).toBe(IO_INTERRUPTED_FAILURE);
    const ioText = downloadRowStatusText(errorState(classifiedIo));
    const storageText = downloadRowStatusText(errorState('ENOSPC: no space left on device'));
    const corruptText = downloadRowStatusText(errorState('下载文件损坏，请重新下载'));
    const plainText = downloadRowStatusText(errorState('下载失败（HTTP 404）'));
    expect(ioText).toBe(IO_INTERRUPTED_FAILURE);
    expect(storageText).toBe(STORAGE_FULL_FAILURE);
    expect(corruptText).toBe('下载文件损坏，请重新下载');
    expect(plainText).toBe('下载失败（HTTP 404）');
    expect(new Set([ioText, storageText, corruptText, plainText]).size).toBe(4);
    // 也**不是** `downloadStatusLabel(Error)` 的泛化「下载失败」
    expect(ioText).not.toBe(KT_ERROR_LABEL);
    expect(corruptText).not.toBe(KT_ERROR_LABEL);
  });

  it('未分类的裸 message 也不会被面板吞成「下载失败」（String 重载的兜底只在首行空白时生效）', () => {
    expect(downloadRowStatusText(errorState('connection reset'))).toBe('connection reset');
    // NBSP 不是 Kotlin 的空白 → 不回落兜底
    expect(downloadRowStatusText(errorState('\u00A0'))).not.toBe(KT_ERROR_LABEL);
  });

  it('渲染出的 DOM 文本就是分类结果（不是只算了没画）', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root: Root = createRoot(host);
    const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    flags.IS_REACT_ACT_ENVIRONMENT = true;
    const noop = () => undefined;
    try {
      for (const message of [
        'ENOSPC: no space left',
        '下载文件损坏，请重新下载',
        failureMessage(ioError('reset')),
      ]) {
        act(() => {
          root.render(
            <DownloadRow
              title="书名"
              detail="EPUB"
              state={errorState(message)}
              selecting={false}
              checked={false}
              cover={null}
              onSelect={noop}
              onPause={noop}
              onResume={noop}
              onRetry={noop}
              onRemove={noop}
            />,
          );
        });
        const status = host.querySelector('.download-center__error');
        expect(status).not.toBeNull();
        expect(status?.textContent).toBe(downloadRowStatusText(errorState(message)));
      }
    } finally {
      act(() => { root.unmount(); });
      host.remove();
      flags.IS_REACT_ACT_ENVIRONMENT = false;
    }
  });
});

describe('NovelDownloadPanel.kt:172 行序 —— 完成态在后，组内按 key 字典序且稳定', () => {
  it('Kotlin 原文判据', () => {
    expect(KT).toContain(
      '}.sortedWith(compareBy<TransferRow> { it.state is DownloadState.Success }.thenBy { it.key })',
    );
  });

  it('完成态行排最后；同组内按 key 字典序（不是 updatedAt 倒序）', () => {
    const rows = [
      { key: 'novel:done-old', done: true },
      { key: 'novel:run-new', done: false },
      { key: 'novel:done-new', done: true },
      { key: 'novel:run-old', done: false },
    ];
    expect(sortTransferRows(rows).map((row) => row.key)).toEqual([
      'novel:run-new',
      'novel:run-old',
      'novel:done-new',
      'novel:done-old',
    ]);
    // 不改入参（Kotlin 的 `sortedWith` 返回新 list）
    expect(rows[0]?.key).toBe('novel:done-old');
  });

  it('稳定：组内顺序与「完成度」以外的字段无关；已排序输入逐位保持', () => {
    const rows = [
      { key: 'comic:x', done: true, updatedAt: 5 },
      { key: 'novel:a', done: false, updatedAt: 900 },
      { key: 'novel:b', done: false, updatedAt: 1 },
      { key: 'comic:a', done: true, updatedAt: 999 },
    ];
    // 未完成组按 key 字典序 → novel:a, novel:b（updatedAt 完全不参与）
    expect(sortTransferRows(rows).map((row) => row.key)).toEqual([
      'novel:a',
      'novel:b',
      'comic:a',
      'comic:x',
    ]);
    const sorted = sortTransferRows(rows);
    expect(sortTransferRows(sorted).map((row) => row.key)).toEqual(sorted.map((row) => row.key));
  });
});

describe('NovelDownloadPanel.kt:275-280 删除确认 —— 书名 / n 条下载记录 + 固定正文', () => {
  it('Kotlin 原文的三段', () => {
    expect(KT).toContain(
      'if (deletion.size == 1) deletion.single().book.title else "${deletion.size} ${tr("条下载记录")}"',
    );
    expect(KT).toContain('tr("未完成的任务会停止，已存入书架的书籍保留。")');
    // 1.6.7 的自造整句在 1.6.8 的 Kotlin 里已不存在
    expect(KT).not.toContain('的下载记录将被移除');
    expect(KT_DELETE_BODY).not.toBe('');
    expect(KT_DELETE_COUNT_UNIT).not.toBe('');
  });

  it('单条：标题是书名本身，正文是固定那句', () => {
    expect(downloadDeletionNotice(['三体'])).toEqual({ title: '三体', body: KT_DELETE_BODY });
  });

  it('多条：标题是「n 条下载记录」（计数 = 选中行数），**不**拼书名列表', () => {
    const notice = downloadDeletionNotice(['三体', '球状闪电', '超新星纪元']);
    expect(notice.title).toBe(`3 ${KT_DELETE_COUNT_UNIT}`);
    expect(notice.body).toBe(KT_DELETE_BODY);
    // 反面口径：书名一个都不该出现在标题里，整句也不该是自造句
    for (const title of ['三体', '球状闪电', '超新星纪元']) {
      expect(notice.title).not.toContain(title);
    }
    expect(notice.title).not.toContain('的下载记录将被移除');
    expect(notice.title).not.toContain('、');
  });

  it('两条同名的书也按**行数**计（不是去重后的书名数）', () => {
    expect(downloadDeletionNotice(['同名', '同名']).title).toBe(`2 ${KT_DELETE_COUNT_UNIT}`);
  });

  it('一条都没有时按「0 条下载记录」（Kotlin 走 else 支）', () => {
    expect(downloadDeletionNotice([]).title).toBe(`0 ${KT_DELETE_COUNT_UNIT}`);
  });
});

describe('词表口径：进 Kotlin Strings.kt 的必须有英文，裸字面量的两侧都不许进', () => {
  const STRINGS = readFileSync('src/core/i18n/strings.ts', 'utf8');
  const KOTLIN_STRINGS = readFileSync(
    androidReference('app/src/main/java/com/example/i18n/Strings.kt'),
    'utf8',
  );

  it('出现在 Kotlin Strings.kt 里的面板文案，iOS 词表逐条都有', () => {
    const keys = [
      KT_PENDING, KT_CHECKING, KT_DOWNLOADING, KT_PAUSED, KT_SUCCESS_LABEL, KT_ERROR_LABEL, KT_IDLE,
      KT_ROW_DONE, KT_DELETE_BODY, KT_DELETE_COUNT_UNIT,
    ];
    const missing: string[] = [];
    for (const key of keys) {
      if (!KOTLIN_STRINGS.includes(`"${key}" to`)) continue;
      if (!STRINGS.includes(`["${key}",`)) missing.push(key);
    }
    expect(missing).toEqual([]);
  });

  it('`DownloadWorker` 里**裸字面量**的失败文案，两侧都不进词表', () => {
    // 这三条在 Kotlin 的 DownloadWorker.kt 里没有包 tr(...)，所以 Strings.kt 里也没有；
    // 端口同样不许塞进词表，否则英文界面会翻成英文而 Android 永远是中文。
    // 例外：`存储空间不足` 是 Kotlin `ComicParser.kt` 的 `tr(...)` 条目，所以它在词表里是**对的**。
    for (const bare of [IO_INTERRUPTED_FAILURE, '后台启动受限，请重试', '下载失败，请重试']) {
      expect(WORKER_KT).toContain(`"${bare}"`);
      if (bare === STORAGE_FULL_FAILURE) continue;
      expect(KOTLIN_STRINGS).not.toContain(`"${bare}" to`);
      expect(STRINGS).not.toContain(`["${bare}",`);
    }
    // 「存储空间不足」的例外要显式承认，而不是碰巧跳过
    expect(KOTLIN_STRINGS).toContain(`"${STORAGE_FULL_FAILURE}" to`);
    expect(STRINGS).toContain(`["${STORAGE_FULL_FAILURE}",`);
  });
});
