/**
 * onlineNovelLoadingNotice.test.tsx —— 在线小说「换章期间旧正文仍可读」的三种界面态。
 *
 * 对齐 Android `NovelReaderScreen.kt:110-120 / L306-335`（提示与翻章键）与
 * `LibraryViewModel.kt:359-402`（`page` 在成功前不换）：
 *   ① 冷启动（无正文）→ 整屏加载态，**没有**胶囊提示；
 *   ② 有旧正文 + 正在取新章 → 旧正文照旧渲染，提示延迟 500ms 才浮出，翻章键立刻禁用；
 *   ③ 取新章失败 → 旧正文仍在，提示换成错误 + 重试键（重试键真的回调 `onRetry`）。
 *
 * 只挂生产 `NovelReaderScreen`；时间用假的，不碰网络 / 音频 / 模拟器。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ComicChapter } from '@core/source/comicChapter';
import { NovelReaderScreen } from '@ui/pages/NovelReaderOnlinePage';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const FIRST: ComicChapter = {
  id: 'n1',
  title: '第一章 灯下',
  volume: null,
  order: 1,
  external: false,
  externalUrl: null,
};
const SECOND: ComicChapter = {
  id: 'n2',
  title: '第二章 雨里',
  volume: null,
  order: 2,
  external: false,
  externalUrl: null,
};

const FIRST_TEXT = '第一段正文\n\n第二段正文';
const SECOND_TEXT = '新章第一段\n\n新章第二段';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  vi.useRealTimers();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

function render(props: {
  chapter: ComicChapter | null;
  requestedChapter?: ComicChapter | null;
  requestGeneration?: number;
  text: string;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
}): void {
  act(() => {
    root.render(
      <NovelReaderScreen
        bookTitle="换章验收"
        chapter={props.chapter}
        requestedChapter={props.requestedChapter ?? props.chapter}
        requestGeneration={props.requestGeneration ?? 0}
        text={props.text}
        loading={props.loading}
        error={props.error ?? null}
        hasNextChapter={props.chapter?.id === FIRST.id}
        hasPrevChapter={props.chapter?.id === SECOND.id}
        onBack={() => undefined}
        onRetry={props.onRetry ?? (() => undefined)}
        onLoadPrev={() => undefined}
        onLoadNext={() => undefined}
        // 听书关掉：本用例只测正文 / 提示 / 翻章键。
        listeningManager={null}
      />,
    );
  });
}

const notice = (): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-testid="reader-online-notice"]');

describe('在线小说换章期间的可读性', () => {
  it('冷启动只出整屏加载态，不出胶囊提示', () => {
    render({ chapter: FIRST, text: '', loading: true });
    expect(host.querySelector('[data-testid="reader-online-initial-loading"]')).not.toBeNull();
    expect(notice()).toBeNull();
  });

  it('旧正文保留可读；提示延迟 500ms 浮出；期间翻章键禁用', () => {
    render({ chapter: FIRST, text: FIRST_TEXT, loading: true, requestedChapter: SECOND });

    // 旧正文仍在，且不是整屏加载态。
    expect(host.textContent).toContain('第一段正文');
    expect(host.querySelector('[data-testid="reader-online-initial-loading"]')).toBeNull();

    // 未满 500ms：还没有提示。
    expect(notice()).toBeNull();

    // 翻章键立刻禁用（Kotlin `canNext = hasNextChapter && !state.loading`）。
    const next = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('下一章'),
    );
    expect(next?.disabled).toBe(true);

    // 满了 500ms：浮出「正在准备章节，当前正文仍可阅读」，没有重试键（仍在 loading）。
    act(() => {
      vi.advanceTimersByTime(500);
    });
    const box = notice();
    expect(box).not.toBeNull();
    expect(box?.dataset.noticeKind).toBe('loading');
    expect(box?.textContent).toContain('正在准备章节，当前正文仍可阅读');
    expect(host.querySelector('[data-testid="reader-online-notice-retry"]')).toBeNull();
    // 提示是覆盖层：正文一块都没少。
    expect(host.textContent).toContain('第二段正文');
  });

  it('取新章失败后旧正文仍在，提示变成错误并带可点的重试键', () => {
    const onRetry = vi.fn();
    render({
      chapter: FIRST,
      requestedChapter: SECOND,
      text: FIRST_TEXT,
      loading: false,
      error: '第二章取文失败',
      onRetry,
    });

    const box = notice();
    expect(box?.dataset.noticeKind).toBe('error');
    expect(box?.textContent).toContain('第二章取文失败');
    expect(host.textContent).toContain('第一段正文');
    // 不是整屏失败态（旧正文还在，就不该走 `OnlineNovelFailure`）。
    expect(host.querySelector('[data-testid="reader-online-initial-error"]')).toBeNull();

    const retry = host.querySelector<HTMLButtonElement>(
      '[data-testid="reader-online-notice-retry"]',
    );
    expect(retry).not.toBeNull();
    act(() => {
      retry!.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
    // 失败态下翻章键可用（loading 已结束）——重试之外仍可换别的章。
    const next = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('下一章'),
    );
    expect(next?.disabled).toBe(false);
  });

  it('重试同一章会重新计 500ms，而不是立刻复用上一次的提示', () => {
    // 第一次等待等满了 → 提示在。
    render({ chapter: FIRST, requestedChapter: SECOND, text: FIRST_TEXT, loading: true });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(notice()?.dataset.noticeKind).toBe('loading');

    // 失败 → 提示换成错误。
    render({
      chapter: FIRST,
      requestedChapter: SECOND,
      text: FIRST_TEXT,
      loading: false,
      error: '第二章取文失败',
    });
    expect(notice()?.dataset.noticeKind).toBe('error');

    // 重试同一章（id 未变，只有代次 +1）：又要重新等 500ms，不能立刻弹 loading 提示。
    render({
      chapter: FIRST,
      requestedChapter: SECOND,
      requestGeneration: 1,
      text: FIRST_TEXT,
      loading: true,
    });
    expect(notice()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(notice()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(notice()?.dataset.noticeKind).toBe('loading');
    expect(host.textContent).toContain('第一段正文');
  });

  it('新章成功后才换正文与标题', () => {
    render({
      chapter: SECOND,
      requestedChapter: SECOND,
      text: SECOND_TEXT,
      loading: false,
    });
    expect(host.textContent).toContain('新章第一段');
    expect(host.textContent).not.toContain('第一段正文');
    expect(notice()).toBeNull();
  });
});
