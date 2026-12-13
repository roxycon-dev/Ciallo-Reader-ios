/**
 * NovelReaderOnlinePage.tsx — line-by-line port of Android `com/example/ui/NovelReaderScreen.kt`
 * (`novel-reader/app/src/main/java/com/example/ui/NovelReaderScreen.kt`, 220 lines / 211 non-blank).
 *
 * Line map (Kotlin → this file):
 *   1-25    package + Compose imports → React imports; Compose imports SKIPPED
 *   27-30   KDoc                             → component KDoc
 *   31-47   @OptIn + signature              → NovelReaderOnlinePageProps + component
 *   48-55   ReadingTimerEffect(...)          → useReadingTimer() (core/reader/readingTimer)
 *   56      fontSizeSp (17f)                → fontSizeSp state (17)
 *   57      showBars (true)                  → showBars state
 *   58      rememberLazyListState()          → scrollRef + scrollTo(0,0)
 *   60-63   LaunchedEffect(chapter?.id, text) { listState.scrollToItem(0) } →
 *                                              useEffect on [chapterId, text] → scrollTop
 *   65-69   paragraphs = text.split("\n\n") → useMemo (verbatim split on "\n\n")
 *   71      Box(background = colorScheme.background) → .reader-root (LIGHT theme)
 *   72-111  Column + AnimatedVisibility(showBars) + TopAppBar → top bar (title/author
 *                                              + A-/A+ + back) with CSS visibility toggle
 *   93-97   navigationIcon (ArrowBack, "返回") → back button
 *   103-108 actions: A- (if > 12f) / A+ (if < 26f) → the same bounds, MintPrimary on A+
 *   113-122 loading && paragraphs.isEmpty() → ChasingDots + 正在加载正文…
 *   124-138 error != null && paragraphs.isEmpty() → error text + 重试 (AppLiquidButton)
 *   140-145 paragraphs.isEmpty()            → 本章没有内容
 *   147-175 LazyColumn + item("title") + items(paragraphs) → scroll container
 *   155-167 title item (fontSizeSp + 4, divider, spacer 14.dp) → same
 *   168-175 items(paragraphs.size) { i -> Text(paragraphs[i]) } → mapped paragraphs
 *   176-214 item("nav") 底部翻章: hasPrevChapter → OutlinedButton 上一章;
 *              hasNextChapter → Button 下一章 (MintPrimary) → same, both weight(1f)
 *   213     Spacer(24.dp)                  → bottom padding 24px
 *   293-305 if (page != null) { OnlineNovelControls(…, align(BottomCenter)) } →
 *              `{loaded ? <OnlineNovelControls …/> : null}`（同一门控，同一份
 *              `canPrevious/canNext` 与 `title`）
 *   466-527 OnlineNovelControls            → `OnlineNovelControls()`（本文件，见下方
 *              独立小节：480 宽上限 / 16·8 内边距 / 行距 10 / 24 圆角胶囊 / 本章进度滑杆
 *              / 标题浮层；进度值 = `firstVisibleItemIndex / (totalItemsCount - 1)`）
 *
 * ── Skipped lines with reasons ────────────────────────────────────────────────────
 *  L1     `package com.example.ui` — TS module system.
 *  L3-11  Compose `AnimatedVisibility` / `background` / `clickable` / `layout.*` /
 *         `LazyColumn` / `rememberLazyListState` imports → CSS + refs.
 *  L12-14 `material.icons.automirrored.filled.{ArrowBack,NavigateBefore,NavigateNext}` →
 *         inline SVG glyphs (same shapes).
 *  L15-20 `material3.*` (TopAppBar, Text, Button, OutlinedButton, ButtonDefaults,
 *         HorizontalDivider) + `runtime.*` → React + `.reader-*` CSS.
 *   L17  `AppIconButton` → local `.reader-icon-btn` button (see reader.css).
 *   L18  `ChasingDots` → CSS dots (three-dot pulse) in `.reader-loading-dots`.
 *   L19  `AppLiquidButton` → `AppButton` variant primary (same label 重试).
 *   L20  `MintPrimary` → `var(--color-primary, #059669)` (theme token).
 *   L31  `@OptIn(ExperimentalMaterial3Api::class)` — Compose opt-in, no TS equivalent.
 *   L31-47 the Compose signature's default values (`onRecordTime`, `onSessionEnd`) →
 *         optional props defaulting to no-ops, preserving the Kotlin defaults.
 *   L58-63 `rememberLazyListState` + `scrollToItem(0)` → `div.scrollTo({ top: 0 })` in a
 *         `useEffect` keyed by `(chapter?.id, text)` — the same "回到顶部" behaviour.
 *   L74  `AnimatedVisibility(visible = showBars)` (no animation spec → default
 *         fade+expand) → `visibility`/`transform` CSS transition (200ms fade), preserving
 *         the hide/show semantics used by the tap-to-toggle handler (L151).
 *   L120 `MaterialTheme.colorScheme.error` → `var(--color-danger, #dc2626)`.
 *   L154 `Arrangement.spacedBy(10.dp)` → CSS `gap: 10px`.
 *   L156 `contentPadding = PaddingValues(horizontal = 20.dp, vertical = 16.dp)` →
 *         CSS `padding: 16px 20px`.
 *   L173 `onSurface.copy(alpha = 0.9f)` → `rgba(24,25,28,0.9)`.
 *
 * ── Platform adaptations ─────────────────────────────────────────────────────────
 *  * `ReadingTimerEffect(bookId = null, bookTitle = bookTitle ?: "在线小说", …)` →
 *    `createReadingTimer(null, bookTitle ?? '在线小说', …)` from
 *    `@core/reader/readingTimer`, wired through a `useEffect` whose cleanup calls
 *    `stop()` (Android `DisposableEffect.onDispose`).
 *  * Lifecycle ON_START/ON_STOP → `document.visibilityState` through the same
 *    `ReadingTimerVisibilityPort`.
 *  * `Text.split("\n\n")` — Kotlin's `String.split(String)` keeps empty segments, so the
 *    subsequent `filter { it.isNotEmpty() }` drops them. Ported with `split('\n\n')`
 *    (no limit argument) to keep that exact behaviour.
 *  * This page previously owned the source-fetch/parsing layer used by the demo shell;
 *    that layer stays intact (it is the data source, not part of NovelReaderScreen.kt)
 *    and the reader surface below is what this port replaces.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { decodeTextWithCharsetDetection } from '@core/parser/charsetSniffer';
import { extractCleanTextFromHtml } from '@core/parser/htmlToText';
import { evalValues, parseHtml } from '@core/parser/legadoRule';
import { parseBookSourceList, type BookSourceConfig } from '@core/source/bookSourceTypes';
import type { ComicChapter } from '@core/source/comicChapter';
import {
  createReadingTimer,
  type ReadingTimerVisibilityPort,
} from '@core/reader/readingTimer';
import { getPlatform } from '@platform/index';
import type { HttpClient } from '@platform/interfaces';
import { AppButton } from '@ui/components/AppButton';
import { showToast } from '@ui/components/Toast';
import { useAppStore } from '@ui/state/appStore';
import { getAppLanguage, tr } from '@core/i18n';
import {
  createListeningState,
  spokenParagraphs,
  type ListeningChapter,
  type ListeningState,
} from '@core/data/listeningChapter';
import type { TtsManager } from '@core/data/ttsManager';
import { ReaderListeningPanel } from '@ui/components/reader/ReaderListeningPanel';
import { ReaderSelectionSheet } from '@ui/components/reader/ReaderSelectionSheet';
import { ReaderDictionarySheet } from '@ui/components/reader/ReaderDictionarySheet';
import { ReaderSheet } from '@ui/components/reader/ReaderSheet';
import { createReaderDictionaryDeps, pickDictionaryFiles } from '@ui/reader/dictionaryHost';
import {
  ONLINE_NOVEL_MARKS_STORE,
  OnlineNovelMarks,
  type OnlineNovelMark,
} from '@ui/reader/onlineNovelMarks';
import { trackOnlineNovelPosition } from '@ui/reader/onlineNovelPosition';
import { useOnlineNovelPagination } from '@ui/reader/onlineNovelPagination';
import { charOffsetForPage, PAGE_TURN_SCROLL, PAGE_TURN_TYPES } from '@core/reader/readerScreenLogic';
import { PageTurnHost } from './ReaderPage';
import '../../styles/onlinePagedText.css';
import type { ReaderMark } from '@ui/reader/readerTextCoordinates';
import type { ReaderTextSelection } from '@ui/reader/readerSelection';
import {
  OnlineNovelParagraph,
  onlineParagraphOffsets,
  visibleOnlineMarks,
} from '@ui/reader/onlineNovelParagraph';
import { createListeningManager } from '@ui/reader/listeningManagerAdapter';
import type { ListeningPanelManager } from '@ui/reader/listeningPanelTypes';
import type { ListeningContinuation } from '@ui/reader/localListeningContinuation';
import { getListeningManager, getListeningPanelManager } from '@ui/reader/listeningHost';
import { wenkuReaderCapsule } from '@core/wenku/motion';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
/**
 * `WenkuMotion.kt:493-525 WenkuReaderProgressSlider` 的共享移植 —— 本页只喂数据：
 * `value`（`preview ?? measured`）/ `label` / `format` / `enabled` / 预览 / 提交；
 * `aria-label`、`aria-valuetext`、轨道配色、键盘步进都在组件里。
 * （模块路径直接指向文件而不是 `@ui/components/wenku` 桶：本仓既有写法如此，
 * 桶文件仍导出同一个组件供其它调用点使用。）
 */
import { WenkuReaderProgressSlider } from '@ui/components/wenku/WenkuReaderProgressSlider';
import { AppIconButton } from '@ui/components/CustomButtons';
import '../../styles/reader.css';

/* ── Demo source payload (pre-existing shell data, unchanged) ── */

interface OnlineChapter {
  id: string;
  title: string;
  url: string;
}

interface DemoSourcePayload {
  book: { title: string; author: string; chapters: OnlineChapter[] };
  chapters: Record<string, { title: string; content: string }>;
}

const DEMO_SOURCE_JSON = JSON.stringify([
  {
    id: 'demo-novel-source',
    name: '示例在线小说源',
    enabled: true,
    group: '自定义',
    bookSourceUrl: 'https://demo.invalid',
    searchUrl: 'https://demo.invalid/search?q={{key}}',
    ruleBookList: '$.data.list.*',
    ruleBookName: 'name',
    ruleAuthor: 'author',
    ruleChapterList: '$.data.chapters.*',
    ruleChapterName: 'title',
    ruleChapterUrl: 'url',
    ruleContent: 'content',
  },
]);

const DEMO_PAYLOAD: DemoSourcePayload = {
  book: {
    title: '深夜书屋',
    author: '纯洁滴小龙',
    chapters: [
      { id: 'd1', title: '第一章 便利店', url: 'https://demo.invalid/c/1' },
      { id: 'd2', title: '第二章 雨夜', url: 'https://demo.invalid/c/2' },
      { id: 'd3', title: '第三章 镜子', url: 'https://demo.invalid/c/3' },
    ],
  },
  chapters: {
    d1: {
      title: '第一章 便利店',
      content:
        '凌晨两点，便利店的灯还亮着。\n\n林默把最后一箱牛奶码上货架，玻璃门上凝着一层薄薄的雾。\n\n门铃响了。进来的客人没有脸。',
    },
    d2: {
      title: '第二章 雨夜',
      content:
        '雨从屋檐连成线。\n\n林默追出去时，积水里只有一串正在消失的脚印。\n\n脚印尽头，霓虹灯忽然熄灭。',
    },
    d3: {
      title: '第三章 镜子',
      content:
        '更衣室的镜子里映出两个人影。\n\n林默举起手，镜中的自己却慢了半拍。\n\n然后，镜子里的人先笑了。',
    },
  },
};

function parseHeaderJson(header: string | undefined): Record<string, string> {
  if (header === undefined || header.trim() === '') return {};
  try {
    const raw: unknown = JSON.parse(header);
    if (typeof raw !== 'object' || raw === null) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string') out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function applyTemplate(template: string, key: string): string {
  return template.replace(/\{\{key\}\}/g, encodeURIComponent(key));
}

function extractWithRule(html: string, rule: string | undefined, fallback: string): string {
  if (rule === undefined || rule.trim() === '') return fallback;
  try {
    const doc = parseHtml(html);
    const values = evalValues(doc, rule);
    if (values.length > 0) return values.join('\n\n');
    return fallback;
  } catch {
    return fallback;
  }
}

function extractChapters(html: string, listRule: string, urlRule: string): OnlineChapter[] {
  void listRule;
  void urlRule;
  try {
    const matches = Array.from(
      html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([^<]{1,80})<\/a>/gi),
    );
    return matches.map((match, index) => ({
      id: `c-${String(index)}`,
      title: (match[2] ?? '').trim() || `第 ${String(index + 1)} 章`,
      url: match[1] ?? '',
    }));
  } catch {
    return [];
  }
}

function loadDemoPayload(sourceId: string): DemoSourcePayload {
  void sourceId;
  return DEMO_PAYLOAD;
}

/* ── Icons (Kotlin L12-14 automirrored material icons) ── */

function ArrowBackIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" />
    </svg>
  );
}

function NavigateBeforeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
    </svg>
  );
}

function NavigateNextIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
    </svg>
  );
}

/** Material `filled.Headphones`（Kotlin L23 `Icons.Filled.Headphones`）。 */
function HeadphonesIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 3a9 9 0 0 0-9 9v7a3 3 0 0 0 3 3h2v-8H5v-2a7 7 0 0 1 14 0v2h-3v8h2a3 3 0 0 0 3-3v-7a9 9 0 0 0-9-9z" />
    </svg>
  );
}

/** Material `automirrored.filled.VolumeUp`（Kotlin L30）。 */
function VolumeUpIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06a9 9 0 0 0 0-17.54z" />
    </svg>
  );
}

/** Kotlin L18 `ChasingDots(size = 46.dp, color = MintPrimary)`. */
function ChasingDots() {
  return (
    <span className="reader-loading-dots" aria-hidden>
      <span />
      <span />
      <span />
    </span>
  );
}

/** Material `filled.Refresh`（Kotlin L22 / L332 胶囊提示里的重试键）。 */
function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M17.65 6.35A7.958 7.958 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
    </svg>
  );
}

/** Material `filled.Bookmarks`（Kotlin L24 / L268 范围批注入口）。 */
function BookmarksIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M19 18l2 1V3c0-1.1-.9-2-2-2H8.99C7.89 1 7 1.9 7 3h10c1.1 0 2 .9 2 2v13zM15 5H5c-1.1 0-2 .9-2 2v16l7-3 7 3V7c0-1.1-.9-2-2-2z" />
    </svg>
  );
}

/** Material `automirrored.filled.MenuBook`（Kotlin L29 / L270 词典查词入口）。 */
function MenuBookIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zM21 18.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z" />
    </svg>
  );
}

/** Material `filled.Close`（Kotlin L25 / L363 范围批注面板关闭）。 */
function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  );
}

/** Material `filled.DeleteOutline`（Kotlin L26 / L375 删除一条批注）。 */
function DeleteOutlineIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

/* ══════════════════════════════════════════════════════════════════════════════
   NovelReaderScreen — Kotlin lines 31-220
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * `OnlineNovelMarks.kt:13` `getSharedPreferences("online_reader_marks", MODE_PRIVATE)` 的
 * iOS 投影 —— 与 `dictionaryHost` / `listeningHost` 同一套「`<store>:<key>`」命名。
 *
 * 每个桶键本身已经是 `SHA-256(book + "\0" + chapter)` 的十六进制，所以这里再拼一层
 * 存储名只为与其它 SharedPreferences 分域；**不需要**也不允许跨书共享（key 里带书身份）。
 */
function onlineMarksStorage(): {
  getString(key: string): string | null;
  putString(key: string, value: string): void;
} {
  const store = getPlatform().keyValue;
  return {
    getString: (key) => store.get(`${ONLINE_NOVEL_MARKS_STORE}:${key}`),
    putString: (key, value) => {
      store.set(`${ONLINE_NOVEL_MARKS_STORE}:${key}`, value);
    },
  };
}

/**
 * 顶栏「词典查词」的选段：Kotlin `NovelReaderScreen.kt:271-273`
 * `paragraphs.drop((firstVisibleItemIndex - 1).coerceAtLeast(0)).take(6).joinToString("\n"){it.text}.take(1200)`。
 *
 * DOM 侧没有 `LazyListState`，所以从**视口顶部那一块**反推朗读段下标（每块用
 * `data-listening-index` 标了它的第一个朗读段），再按同一「前一段起、取 6 段」的
 * 窗口取文。找不到任何块时回落到整章首段的 6 段 —— 与 Kotlin 的 `?: 0` 同向。
 */
function visibleDictionaryPassage(
  scroll: HTMLDivElement | null,
  paragraphs: readonly { readonly text: string }[],
): string {
  if (paragraphs.length === 0) return '';
  let first = 0;
  if (scroll !== null) {
    const box = scroll.getBoundingClientRect();
    const nodes = Array.from(scroll.querySelectorAll<HTMLElement>('[data-listening-index]'));
    const hit = nodes.find((node) => {
      const rect = node.getBoundingClientRect();
      return rect.bottom >= box.top + 1 && rect.top <= box.bottom;
    });
    if (hit !== undefined) {
      const parsed = Number.parseInt(hit.dataset.listeningIndex ?? '0', 10);
      if (Number.isFinite(parsed)) first = Math.max(parsed, 0);
    }
  }
  const from = Math.max(first - 1, 0);
  return paragraphs
    .slice(from, from + 6)
    .map((item) => item.text)
    .join('\n')
    .slice(0, 1200);
}

/**
 * Kotlin L65-69 `text.split("\n\n").map { it.trim() }.filter { it.isNotEmpty() }`。
 *
 * Kotlin 的 `String.split(String)` 保留空串，随后的 `filter` 再丢掉它们；这里不加
 * limit，行为一致。抽成模块级函数是因为「有没有正文」这个判据（整屏加载态 vs 延迟
 * 提示）要在 `useMemo` 之前用一次，而两处必须用同一条切分规则，否则会出现
 * 「`paragraphs` 为空但仍被当成有正文」的错判。
 */
function paragraphsOf(text: string): readonly string[] {
  return text
    .split('\n\n')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Kotlin L349-357 `paragraphs.indexOfLast { it.start <= offset }.coerceAtLeast(0)` →
 * `listState.scrollToItem(index + 1)` 的 DOM 版：把「范围批注」里点中的那一条滚到视口顶部。
 *
 * 两处必要偏差：
 *   · Kotlin 的列表是「一项一段」，DOM 的块是 `\n\n` 切分（一块可能覆盖多行/多段），
 *     所以只能找**锚点下标 ≤ 目标**的最后一块 —— 直接找相等会漏掉块内第 2..n 段。
 *   · 用容器自身的 `scrollTop` 而不是 `scrollIntoView`：后者会连带滚动外层页面，
 *     在 `position: fixed` 的阅读器里表现为整页跳动。
 */
function scrollToSpokenParagraph(
  scroll: HTMLDivElement | null,
  paragraphs: readonly { readonly start: number }[],
  offset: number,
): void {
  if (scroll === null || paragraphs.length === 0) return;
  let target = 0;
  paragraphs.forEach((item, position) => {
    if (item.start <= offset) target = position;
  });
  const nodes = Array.from(scroll.querySelectorAll<HTMLElement>('[data-listening-index]'));
  let best: HTMLElement | null = null;
  let bestIndex = -1;
  for (const node of nodes) {
    const parsed = Number.parseInt(node.dataset.listeningIndex ?? '-1', 10);
    if (!Number.isFinite(parsed) || parsed > target) continue;
    if (parsed >= bestIndex) {
      bestIndex = parsed;
      best = node;
    }
  }
  if (best === null) return;
  const top =
    best.getBoundingClientRect().top -
    scroll.getBoundingClientRect().top +
    scroll.scrollTop;
  scroll.scrollTo({ top: Math.max(top, 0), behavior: 'auto' });
}


/* ══════════════════════════════════════════════════════════════════════════════
   底部控件 —— NovelReaderScreen.kt:293-305（调用点）/ 466-527（OnlineNovelControls）
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Kotlin 的调用点（`NovelReaderScreen.kt:293-305`）：
 * ```kotlin
 * if (page != null) {
 *     OnlineNovelControls(
 *         chrome = chrome, visible = showBars, title = title, scroll = listState,
 *         canPrevious = canPrevious, canNext = canNext,
 *         onPrevious = onLoadPrev, onNext = onLoadNext,
 *         onSeek = { index -> scope.launch { listState.scrollToItem(index) } },
 *         modifier = Modifier.align(Alignment.BottomCenter)
 *     )
 * }
 * ```
 *
 * 三条必须逐字保留的细节（`L466-527`）：
 *   1. 整块由 `page != null` 门控 —— 还没有任何一章装载成功时它**不存在**（不是隐藏）。
 *   2. 进度值不是像素比例，而是**列表项比例**：
 *      `firstVisibleItemIndex / (totalItemsCount - 1)`，不可滚动时 `0f`、到底时 `1f`；
 *      松手才 `scrollToItem(round(value * lastItem))`，拖拽期间只改浮层上的数字。
 *   3. 标题浮层在拖拽时变成 `"$title · ${round(value*100)}%"`，松手回标题原文。
 *
 * ── 与 Kotlin 的两处结构性差异 ──────────────────────────────────────────────────
 *   · Kotlin 的两个翻章键是 `AppIconButton(Icons.Filled.SkipPrevious/SkipNext, …)`
 *     （`CustomButtons.kt:59-99`：48dp 圆形、无底色、glyph 22dp、禁用 glyph `@.35`）。
 *     这里复用本移植的**同名原语** `@ui/components/CustomButtons.AppIconButton`
 *     （`.app-icon-button` 本身就是 48×48 / 圆形 / 无底色 / 无边框），
 *     glyph 用 `WenkuIcon`（`WenkuButtonGlyph` 的手绘映射：`SkipPrevious → Previous`、
 *     `SkipNext → Next`），`title` 承担 Kotlin 的 `contentDescription`。
 *     正文里的那两个 `WenkuPillButton`（54 高 / 148 最小宽）是 `item("nav")`
 *     那一行，与本控件无关，已在此前的移植里就位。
 *   · Kotlin 的 `WenkuReaderProgressSlider`（`WenkuMotion.kt:493-525`）现在是共享原语
 *     `@ui/components/wenku/WenkuReaderProgressSlider`（同样从
 *     `@ui/components/wenku` 出口导出）。本页不再自带 DOM 版：
 *     `value / label / format / enabled / onValueChange / onCommit` 逐项对着 Kotlin 的
 *     形参表传，`contentDescription = label` → `aria-label`、
 *     `stateDescription = format(value)` → `aria-valuetext`、
 *     `onValueChange` / `onValueChangeFinished` → 拖拽预览 / 松手提交。
 *     轨道仍复用 `reader.css` 的 `.rd-chapter-slider*`（组件内部引入）。
 *   · 仍未收敛的两处私有滑杆（契约与本页不同，见组件文件头）：
 *     `ReaderPage` 的 `ReaderProgressSlider`（position/valueText/keyboardStep，提交带
 *     `null` 取消分支）与 `ReaderListeningPanel` 的 `ListeningSlider`
 *     （`valueRange` + `steps` 离散、头部自带 label/value 文本）。
 */

/** Kotlin `WenkuReaderChromePart.Progress.start`（`WenkuMotion.kt:438`）—— 本页用 `showBars` 近似 chrome 相位。 */
export const ONLINE_NOVEL_PROGRESS_ONSTAGE = 0.1;

/** Kotlin `Modifier.widthIn(max = 480.dp)`（L482）。 */
export const ONLINE_NOVEL_CONTROLS_MAX_WIDTH_PX = 480;
/** Kotlin `.padding(horizontal = 16.dp, vertical = 8.dp)` + `spacedBy(10.dp)`（L483-484）。 */
export const ONLINE_NOVEL_CONTROLS_PADDING_X_PX = 16;
export const ONLINE_NOVEL_CONTROLS_PADDING_Y_PX = 8;
export const ONLINE_NOVEL_CONTROLS_GAP_PX = 10;
/** Kotlin `Row(… .padding(horizontal = 4.dp))`（L496-498）。 */
export const ONLINE_NOVEL_PROGRESS_PADDING_X_PX = 4;
/** Kotlin 进度条胶囊 `wenkuReaderCapsule` = `RoundedCornerShape(24.dp)`（`WenkuMotion.kt:489`）。 */
export const ONLINE_NOVEL_CAPSULE_RADIUS_PX = 24;
/** Kotlin 标题浮层 `.padding(horizontal = 16.dp, vertical = 14.dp)`（L519）。 */
export const ONLINE_NOVEL_DOCK_PADDING_PX = 16;
/** Kotlin 标题浮层 `fontSize = 13.sp`（L523）。 */
export const ONLINE_NOVEL_DOCK_FONT_SP = 13;
/** Kotlin `AppIconButton` 的 `Modifier.size(48.dp)` + `glyphSize = 22.dp`（`CustomButtons.kt:77/67`）。 */
export const ONLINE_NOVEL_KEY_SIZE_PX = 48;
export const ONLINE_NOVEL_KEY_GLYPH_PX = 22;
/** Kotlin 禁用 glyph `tint.copy(alpha = .35f)`（`CustomButtons.kt:95`）。 */
export const ONLINE_NOVEL_KEY_DISABLED_ALPHA = 0.35;
/** Kotlin `contentPadding = PaddingValues(…, bottom = 132.dp)`（L422）—— 控件不压住正文末尾。 */
export const ONLINE_NOVEL_CONTENT_PADDING_BOTTOM_PX = 132;

/** Kotlin 滑杆标签（`L502 label = tr("本章进度")`）。 */
export const ONLINE_NOVEL_PROGRESS_LABEL = '本章进度';

/**
 * 列表项（`LazyColumn` 的 item）→ DOM 节点的映射。
 *
 * Kotlin 的 item 依次是 `item("title")` / `items(paragraphs.size)` / `item("empty")`
 * / `item("nav")` —— 这四类在本页的 DOM 里已经是独立子节点，且 class 互不重叠，
 * 所以「第几项」可以直接从子节点顺序读出（尾部那个 24px 间距块不是 item，被排除）。
 */
const ONLINE_NOVEL_ITEM_CLASSES = [
  'reader-novel-title-block',
  'reader-paragraph',
  'reader-novel-nav',
] as const;

export function onlineNovelListItems(container: HTMLElement): HTMLElement[] {
  return Array.from(container.children).filter(
    (node): node is HTMLElement =>
      node instanceof HTMLElement &&
      ONLINE_NOVEL_ITEM_CLASSES.some((name) => node.classList.contains(name)),
  );
}

export interface OnlineNovelProgress {
  /** Kotlin `value`（0…1）。 */
  readonly value: number;
  /** Kotlin `lastItem = totalItemsCount - 1`（`onstage` 为假时按 0 处理）。 */
  readonly lastItem: number;
  /** Kotlin `scrollable = onstage && (canScrollForward || canScrollBackward)`。 */
  readonly scrollable: boolean;
}

/**
 * item 顶边相对滚动内容的偏移（Kotlin 的 `item.offset` 在 DOM 侧的等价物）。
 * `base` = 容器顶边的内容坐标（`rect.top - scrollTop`），由调用方取一次。
 */
function onlineNovelItemTop(node: HTMLElement, base: number): number {
  return node.getBoundingClientRect().top - base;
}

/**
 * Kotlin `L487-494` 的 `value` 计算，逐分支照搬：
 * ```kotlin
 * val lastItem = if (onstage) (scroll.layoutInfo.totalItemsCount - 1).coerceAtLeast(0) else 0
 * val scrollable = onstage && (scroll.canScrollForward || scroll.canScrollBackward)
 * val value = preview ?: when {
 *     !scrollable -> 0f
 *     !scroll.canScrollForward -> 1f
 *     else -> scroll.firstVisibleItemIndex.toFloat() / lastItem.coerceAtLeast(1)
 * }
 * ```
 * `firstVisibleItemIndex` = 第一个「底边还没滚出视口」的 item（Kotlin 的定义）。
 */
export function measureOnlineNovelProgress(
  container: HTMLElement,
  onstage: boolean,
): OnlineNovelProgress {
  const items = onlineNovelListItems(container);
  const lastItem = onstage ? Math.max(items.length - 1, 0) : 0;
  const scrollTop = container.scrollTop;
  const viewport = container.clientHeight;
  const canScrollForward = container.scrollHeight - (scrollTop + viewport) > 0.5;
  const canScrollBackward = scrollTop > 0.5;
  const scrollable = onstage && (canScrollForward || canScrollBackward);
  if (!scrollable) return { value: 0, lastItem, scrollable };
  if (!canScrollForward) return { value: 1, lastItem, scrollable };
  const base = container.getBoundingClientRect().top - scrollTop;
  let firstVisible = lastItem;
  for (let index = 0; index < items.length; index += 1) {
    const node = items[index];
    if (node === undefined) break;
    const rect = node.getBoundingClientRect();
    if (onlineNovelItemTop(node, base) + rect.height > scrollTop + 0.5) {
      firstVisible = index;
      break;
    }
  }
  return { value: firstVisible / Math.max(lastItem, 1), lastItem, scrollable };
}

/**
 * Kotlin `L508 onSeek((target * lastItem).roundToInt())` → `listState.scrollToItem(index)`：
 * 把第 `index` 个 item 的顶边对齐滚动视口顶部。返回落到的 `scrollTop`（测试用）。
 */
export function scrollOnlineNovelToItem(container: HTMLElement, index: number): number {
  const items = onlineNovelListItems(container);
  if (items.length === 0) return container.scrollTop;
  const target = items[Math.min(Math.max(index, 0), items.length - 1)];
  if (target === undefined) return container.scrollTop;
  const base = container.getBoundingClientRect().top - container.scrollTop;
  const top = Math.max(onlineNovelItemTop(target, base), 0);
  container.scrollTop = top;
  return top;
}

/** `wenkuReaderCapsule(colors.background.copy(alpha = .97f), colors.outlineVariant)`（L496/518）。 */
function onlineNovelCapsuleStyle(): CSSProperties {
  return wenkuReaderCapsule(
    'color-mix(in srgb, var(--wenku-paper, #F4F3EF) 97%, transparent)',
    'color-mix(in srgb, var(--wenku-outline, #3C3C3C) 60%, transparent)',
  );
}

/**
 * `NovelReaderScreen.kt:466-527 OnlineNovelControls`。
 *
 * 进度值走 `useSyncExternalStore`：Kotlin 在组成期间直接读 `LazyListState`
 * （`firstVisibleItemIndex` / `canScrollForward`），DOM 里同一份事实只存在于滚动
 * 容器上，所以「订阅 = 容器 scroll 事件、快照 = measureOnlineNovelProgress」。
 * 用快照而不是 `useEffect` 里 `setState` 的原因有两个：换章后首帧就能量到正确的
 * 可滚动状态（不需要用户先滚一次），也不触犯 `react-hooks/set-state-in-effect`。
 */
function OnlineNovelControls(props: {
  readonly pagination?: ReturnType<typeof useOnlineNovelPagination> | undefined;
  readonly switchMode: (mode: number) => void;
  /** Kotlin `visible`（= `showBars`）—— 决定 chrome 是否在场内。 */
  readonly visible: boolean;
  /** Kotlin `title`（`page?.chapter?.title ?: state.requested?.title`）。 */
  readonly title: string;
  /** Kotlin `scroll: LazyListState`。 */
  readonly scrollRef: { readonly current: HTMLDivElement | null };
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
}): ReactNode {
  const { canNext, canPrevious, scrollRef, title, visible } = props;
  /** Kotlin `var preview by remember(scroll, visible) { mutableStateOf<Float?>(null) }`（L480）。 */
  const [preview, setPreviewState] = useState<number | null>(null);
  /** 提交要读「此刻的」预览值：同一 tick 里 `onValueChange` 之后紧跟 `onCommit`。 */
  const previewRef = useRef<number | null>(null);
  const setPreview = useCallback((next: number | null): void => {
    previewRef.current = next;
    setPreviewState(next);
  }, []);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const node = scrollRef.current;
      if (node === null) return () => undefined;
      node.addEventListener('scroll', onStoreChange, { passive: true });
      return () => {
        node.removeEventListener('scroll', onStoreChange);
      };
    },
    [scrollRef],
  );
  /** 快照必须是原始值（React 会逐帧比较），所以打包成 `"value‰|scrollable"`。 */
  const snapshot = useCallback((): string => {
    const node = scrollRef.current;
    if (node === null) return '0|0';
    const progress = measureOnlineNovelProgress(node, visible);
    return `${String(Math.round(progress.value * 1000))}|${progress.scrollable ? '1' : '0'}`;
  }, [scrollRef, visible]);
  const key = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [valuePart = '0', scrollablePart = '0'] = key.split('|');
  const pager = props.pagination?.enabled && props.pagination.ready ? props.pagination : null;
  const measured = pager ? pager.index / Math.max(1, pager.pages.length - 1) : Number(valuePart) / 1000;
  const scrollable = pager ? pager.pages.length > 1 : scrollablePart === '1';
  const value = preview ?? measured;

  /** Kotlin `onCommit`（L505-509）：`preview = null`，再按 `lastItem` 换算成 item 下标。 */
  const commit = useCallback((): void => {
    const node = scrollRef.current;
    const target = previewRef.current;
    setPreview(null);
    if (target === null) return;
    if (pager) { pager.go(Math.round(target * (pager.pages.length - 1))); return; }
    if (node === null) return;
    const { lastItem } = measureOnlineNovelProgress(node, true);
    if (lastItem <= 0) return;
    scrollOnlineNovelToItem(node, Math.round(target * lastItem));
  }, [scrollRef, setPreview, pager]);

  const format = (next: number): string => `${String(Math.round(next * 100))}%`;
  /** Kotlin `L515 val label = preview?.let { "$title · ${(it * 100).roundToInt()}%" } ?: title`。 */
  const dockLabel = preview !== null ? `${title} · ${format(preview)}`
    : pager?.ready ? `${pager.index + 1}/${pager.pages.length} · ${title}` : title;

  return (
    <div
      className="reader-online-controls"
      data-testid="reader-online-controls"
      data-controls-visible={visible ? 'true' : 'false'}
      style={{
        // Kotlin `OnlineNovelControls(…, modifier = Modifier.align(Alignment.BottomCenter))`
        // 贴的是正文 `Box` 的底边。本页的等价物是根节点
        // （`.reader-root--novel-online`：100dvh + overflow hidden，见 statistics.css:974-993），
        // 根节点在下面被声明成 `position: relative`，所以这里 `absolute; bottom: 0`
        // 就是那份 `align(BottomCenter)`。刻意不用 `position: fixed`
        // （statistics.css:985-987 记录过本仓 WebKit 探针里 fixed 的层叠上下文陷阱）。
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 4,
        display: 'flex',
        justifyContent: 'center',
        pointerEvents: 'none',
        // AnimatedVisibility(visible = showBars)：Kotlin 侧是 chrome 时钟
        // （Dock 0→.90、Progress .10→1，向下平移 travel×高度），这里用同向位移 + 淡出近似。
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(120%)',
        transition:
          'opacity 320ms cubic-bezier(0.2, 1.08, 0.34, 1), transform 320ms cubic-bezier(0.2, 1.08, 0.34, 1)',
      }}
    >
      {/* Kotlin `Column(widthIn(max = 480.dp).fillMaxWidth().navigationBarsPadding()
          .padding(horizontal = 16.dp, vertical = 8.dp), spacedBy(10.dp))`（L481-485）。 */}
      <div
        style={{
          width: '100%',
          maxWidth: `${String(ONLINE_NOVEL_CONTROLS_MAX_WIDTH_PX)}px`,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: `${String(ONLINE_NOVEL_CONTROLS_GAP_PX)}px`,
          paddingTop: `${String(ONLINE_NOVEL_CONTROLS_PADDING_Y_PX)}px`,
          paddingBottom: `calc(${String(ONLINE_NOVEL_CONTROLS_PADDING_Y_PX)}px + env(safe-area-inset-bottom, 0px))`,
          paddingLeft: `${String(ONLINE_NOVEL_CONTROLS_PADDING_X_PX)}px`,
          paddingRight: `${String(ONLINE_NOVEL_CONTROLS_PADDING_X_PX)}px`,
          // Column 自身不吃点击（Kotlin 里它没有 pointerInput），胶囊各自收回 auto。
          pointerEvents: 'none',
        }}
      >
        {/* Kotlin L495-512：胶囊行 = 上一章 + 本章进度 + 下一章。 */}
        <div
          className="reader-online-controls-progress"
          style={{
            ...onlineNovelCapsuleStyle(),
            display: 'flex',
            alignItems: 'center',
            paddingLeft: `${String(ONLINE_NOVEL_PROGRESS_PADDING_X_PX)}px`,
            paddingRight: `${String(ONLINE_NOVEL_PROGRESS_PADDING_X_PX)}px`,
            pointerEvents: 'auto',
          }}
        >
          <AppIconButton
            enabled={canPrevious}
            data-testid="reader-online-controls-prev"
            onClick={props.onPrevious}
            style={{
              color: 'var(--wenku-ink, #161613)',
              // Kotlin `tint.copy(alpha = .35f)`（`CustomButtons.kt:95`）作用在 glyph 上；
              // 共享的 `AppIconButton` 没有 tint 实参，所以整枚键吃同一个 alpha。
              opacity: canPrevious ? 1 : ONLINE_NOVEL_KEY_DISABLED_ALPHA,
            }}
          >
            <WenkuIcon symbol="Previous" size={ONLINE_NOVEL_KEY_GLYPH_PX} title={tr('上一章')} />
          </AppIconButton>
          {/* Kotlin L502 `WenkuReaderProgressSlider(value, label = tr("本章进度"),
              format = { "…%" }, tint = colors.onSurface, enabled = scrollable,
              modifier = Modifier.weight(1f), onValueChange = { preview = it }, onCommit = …)`。
              `weight(1f)` = `.rd-chapter-slider` 自带的 `flex: 1`；`tint = onSurface` = 根节点
              的 `--wenku-ink`（`currentColor`），与胶囊里的文字同色。 */}
          <WenkuReaderProgressSlider
            value={value}
            label={tr(ONLINE_NOVEL_PROGRESS_LABEL)}
            format={format}
            enabled={scrollable}
            onValueChange={setPreview}
            onCommit={commit}
            data-testid="reader-online-controls-slider"
          />
          <AppIconButton
            enabled={canNext}
            data-testid="reader-online-controls-next"
            onClick={props.onNext}
            style={{
              color: 'var(--wenku-ink, #161613)',
              opacity: canNext ? 1 : ONLINE_NOVEL_KEY_DISABLED_ALPHA,
            }}
          >
            <WenkuIcon symbol="Next" size={ONLINE_NOVEL_KEY_GLYPH_PX} title={tr('下一章')} />
          </AppIconButton>
        </div>
        {/* Kotlin L514-525：标题浮层（`maxLines = 1` + `TextOverflow.Ellipsis`，13.sp）。 */}
        <div
          style={{
            ...onlineNovelCapsuleStyle(),
            ...(props.pagination ? { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } : {}),
            paddingLeft: `${String(ONLINE_NOVEL_DOCK_PADDING_PX)}px`,
            paddingRight: `${String(ONLINE_NOVEL_DOCK_PADDING_PX)}px`,
            paddingTop: '14px',
            paddingBottom: '14px',
            // Text 没有 clickable —— 浮层下面的正文照旧能点（Kotlin 同）。
            pointerEvents: 'none',
          }}
        >
          <span
            data-testid="reader-online-controls-dock"
            style={{
              display: 'block',
              fontSize: `${String(ONLINE_NOVEL_DOCK_FONT_SP)}px`,
              color: 'var(--wenku-ink, #161613)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {dockLabel}
          </span>
          {props.pagination ? (
            <select aria-label={tr('翻页模式')} value={props.pagination.mode}
              onChange={event => props.switchMode(Number(event.target.value))}
              style={{ pointerEvents: visible ? 'auto' : 'none', marginLeft: 'auto', color: 'inherit', background: 'transparent', border: 0 }}>
              {PAGE_TURN_TYPES.map(type => <option key={type.id} value={type.id}>{tr(type.title)}</option>)}
            </select>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface OnlineCatalog {
  chapters: readonly ComicChapter[];
  currentIndex: number;
  onSelect: (index: number) => void;
}

export interface NovelReaderOnlinePageProps {
  catalog?: OnlineCatalog;
  /** Kotlin `bookTitle: String?` (the reader title line). */
  bookTitle?: string | null;
  /** Kotlin `chapter: ComicChapter?`. */
  chapter?: ComicChapter | null;
  /**
   * Kotlin `state.requested` —— **正在请求**的章节（可能还没取到正文）。
   *
   * Android `NovelReaderScreen.kt:112` `title = page?.chapter?.title ?: state.requested?.title`：
   * 还没有任何正文时顶栏已经显示目标章标题。与 `chapter`（已显示正文所属章）分开传，
   * 换章 / 失败期间二者会暂时不同。
   */
  requestedChapter?: ComicChapter | null;
  /**
   * 请求代次（宿主每发一次取文就 +1）。
   *
   * Kotlin 的延迟提示是 `LaunchedEffect(state.requested?.id, state.loading, page != null)`
   * —— `loading` 从 false 翻到 true（含**重试同一章**）就会重新计 500ms。DOM 侧拿不到
   * 那个 effect 键，所以由宿主显式给出代次：同一章重试时 `requestedChapter.id` 不变，
   * 只有它能区分「新的一次等待」。省略时按 `0`（本地 / 演示壳的用法不变）。
   */
  requestGeneration?: number;
  /** Kotlin `text: String` — chapter body, paragraphs separated by `\n\n`. */
  text: string;
  /**
   * Kotlin `page != null` —— 「屏幕上已经有一个已装载的章节」。
   *
   * 与「正文切出至少一段」不是一回事：Kotlin 的成功分支不校验正文非空
   * （`LibraryViewModel.kt:385-389`），空章一样是 `page != null`，由
   * `NovelReaderScreen.kt:449` 的 `item("empty")` 显示「本章没有内容」，
   * 而 `item("nav")` 的翻章键照旧在。`OnlineReaderRoute` 有 `LoadedBody.chapterId`
   * 作为唯一可靠判据，所以由它显式传入。
   *
   * 省略时回落到 `text` 里是否有段落（演示壳 / 只给 props 的挂载面行为不变）。
   */
  bodyLoaded?: boolean;
  /** True only after the route confirms that incognito browsing is off. */
  allowPositionHistory?: boolean;
  /** Kotlin `loading: Boolean`. */
  loading: boolean;
  /** Kotlin `error: String?`. */
  error?: string | null;
  /** Kotlin `hasNextChapter: Boolean`. */
  hasNextChapter: boolean;
  /** Kotlin `hasPrevChapter: Boolean`. */
  hasPrevChapter: boolean;
  onBack: () => void;
  onRetry: () => void;
  /** Android 1.7.1 OnlineBookReader: dismiss a failed jump or leave a cold failure. */
  onReturnToLoaded?: () => void;
  /** Android `onLoadPrev: () -> Unit`. */
  onLoadPrev: () => void;
  /** Android `onLoadNext: () -> Unit`. */
  onLoadNext: () => void;
  /** Kotlin default `{}` — seconds since the last flush. */
  onRecordTime?: (seconds: number) => void;
  /** Kotlin default `{}` — one continuous foreground span. */
  onSessionEnd?: (session: {
    id: number;
    bookId: number | null;
    bookTitle: string;
    dateStr: string;
    startTimeMs: number;
    endTimeMs: number;
    durationSeconds: number;
    startHour: number;
  }) => void;
  /**
   * Kotlin `listeningBookKey: String`（`"online:$bookTitle"` 的归属键）。
   *
   * 省略时用 `bookTitle` 现推（`online:${bookTitle ?? '在线小说'}`）。**必须**与
   * `TtsManager` 里那份 `ListeningChapter.bookKey` 用同一个值，否则 `ownsListening`
   * 判 false —— 面板会永远显示成「别人的朗读」，连暂停键都点不到。
   */
  listeningBookKey?: string;
  /**
   * Kotlin `ttsManager: TtsManager`。
   *
   * 三种取值（`OnlineReaderRoute` 之后按需接线）：
   *   · 省略  → 复用本地单例（`@ui/reader/listeningHost` 的 `getListeningManager()`），
   *             即与 `ReaderPage` 共享同一个播放器：本地书在播时，在线页会正确判成
   *             「不是我这本书」，不会抢状态。
   *   · `null` → 明确关掉听书入口（不建管理器、不订阅、不渲染耳机按钮）。
   *   · 实例  → 由路由/宿主注入（测试与将来的 `OnlineReaderRoute` 所有者）。
   */
  listeningManager?: TtsManager | null;
  /** 面板接口；省略时按 `listeningManager` 现建/复用（见 `listeningPanelTypes`）。 */
  listeningPanelManager?: ListeningPanelManager;
  /** `prefs.ttsSpeed` / `prefs.ttsPitch` / `prefs.firstLineIndent`（Kotlin `PreferencesManager`）。 */
  prefs?: {
    readonly ttsSpeed: number;
    readonly ttsPitch: number;
    readonly firstLineIndent?: boolean;
  };
  /**
   * Kotlin `listeningContinuation: (suspend (ListeningChapter) -> ListeningChapter?)?` ——
   * `TtsManager.play` 的第 5 个实参。省缺时由管理器走「无 loader」的 15s + `completion`
   * 路径（这时 `completion` 那条 effect 负责请求下一章，`continueWith` 负责接上）。
   */
  listeningContinuation?: ListeningContinuation;
  /**
   * Kotlin `onOpenListeningChapter: ((String) -> Unit)? = null` —— 朗读自己翻到下一章时
   * 通知宿主把阅读器跟过去（横向 follow）。参数是目标 `chapterKey`（= `ComicChapter.id`）。
   */
  onOpenListeningChapter?: (chapterKey: string) => void;
  /** 面板改语速/音调时回写（Kotlin `prefs` 由面板直接写 `PreferencesManager`）。 */
  onSpeedChange?: (speed: number) => void;
  /** 面板改音调时回写。 */
  onPitchChange?: (pitch: number) => void;
}

/** Android 1.7.1 ReaderScreen.kt:3578–3708: filter titles but keep the original chapter order. */
function OnlineContentsSheet(props: OnlineCatalog & { onDismiss: () => void }) {
  const [filter, setFilter] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const needle = filter.trim().toLowerCase();
  const rows = useMemo(() => props.chapters.map((chapter, index) => ({ chapter, index })),
    [props.chapters]);
  const visible = needle ? rows.filter(({ chapter }) => chapter.title.toLowerCase().includes(needle)) : rows;
  useLayoutEffect(() => {
    const scroller = list.current;
    const row = active.current;
    if (!scroller) return;
    // Confine the jump to the sheet; scrollIntoView can also move the book behind it.
    scroller.scrollTop = !needle && row
      ? row.offsetTop - (scroller.clientHeight - row.offsetHeight) / 2
      : 0;
  }, [needle, props.currentIndex]);
  useLayoutEffect(() => {
    // Only on open: filtering or clearing the query must not steal keyboard focus.
    active.current?.focus({ preventScroll: true });
  }, []);

  return (
    <ReaderSheet onDismissRequest={props.onDismiss} testId="reader-online-toc" fitKeyboard>
      <div className="wenku-sheet__head">
        <h2 className="wenku-sheet__title">{tr('目录')} ({rows.length})</h2>
        <button type="button" className="reader-icon-btn" aria-label={tr('关闭')} onClick={props.onDismiss}>
          <CloseIcon />
        </button>
      </div>
      <input
        type="search"
        className="reader-online-toc-search"
        aria-label={tr('搜索章节...')}
        placeholder={tr('搜索章节...')}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <div className="reader-online-toc-list" ref={list}>
        {visible.length === 0 ? (
          <p role="status">{getAppLanguage() === 'en' ? 'No matching chapters' : '没有匹配的章节'}</p>
        ) : null}
        {visible.map(({ chapter, index }) => (
          <button
            key={chapter.id}
            type="button"
            ref={index === props.currentIndex ? active : null}
            aria-current={index === props.currentIndex ? 'true' : undefined}
            onClick={() => props.onSelect(index)}
          >
            <span>{index + 1}</span>
            <span>{chapter.title}</span>
          </button>
        ))}
      </div>
    </ReaderSheet>
  );
}

/** Exported separately so other online-reader pages can share the Kotlin behaviour. */
export function NovelReaderScreen(props: NovelReaderOnlinePageProps) {
  const {
    bookTitle,
    chapter,
    text,
    loading,
    error = null,
    hasNextChapter,
    hasPrevChapter,
    onBack,
    onRetry,
    onLoadPrev,
    onLoadNext,
  } = props;
  const onRecordTime = props.onRecordTime ?? (() => {});
  const onSessionEnd = props.onSessionEnd;

  // 在线阅读计时（阅读统计修复①）：与在线漫画同款——只在 App 前台 + 屏幕亮时累计，
  // 此前在线小说阅读完全不写阅读记录，统计页看不到读过的网文
  // (Kotlin L48-55)
  useReadingTimer(bookTitle ?? '在线小说', onRecordTime, onSessionEnd);

  // Kotlin L56-57
  const [fontOverride, setFontSizeSp] = useState<number | null>(null);
  const [showBars, setShowBars] = useState(true);
  const [showCatalog, setShowCatalog] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dismissCatalog = () => {
    setShowCatalog(false);
    scrollRef.current?.focus({ preventScroll: true });
  };

  // Kotlin L65-69 `text.split("\n\n").map { it.trim() }.filter { it.isNotEmpty() }`
  const paragraphs = useMemo(() => paragraphsOf(text), [text]);

  // ── 延迟提示 (Kotlin L110-120 / L306-335) ────────────────────────────────────
  //
  // ```kotlin
  // val canPrevious = hasPrevChapter && !state.loading
  // val canNext     = hasNextChapter && !state.loading
  // val title = page?.chapter?.title ?: state.requested?.title.orEmpty()
  // LaunchedEffect(state.requested?.id, state.loading, page != null) {
  //     delayedLoading = false
  //     if (state.loading && page != null) { delay(500); delayedLoading = true }
  // }
  // val showNotice = (state.loading && delayedLoading) || state.error != null
  // ```
  //
  // 换章**不**清空旧正文（`page` 仍在），所以这条提示只在「有旧正文 + 正在取新章」
  // 且超过 500ms 时浮出；冷启动（没有旧正文）走整屏加载态，不弹这条提示 —— 与
  // Kotlin 的 `state.loading && page != null` 同一个判据。旧正文期间它不遮正文，
  // 也不抢占点击（见 `.reader-online-notice` 的 `pointer-events`）。
  // Kotlin L112 `val title = page?.chapter?.title ?: state.requested?.title.orEmpty()`
  const requestedId = props.requestedChapter?.id ?? null;
  /**
   * 这一次等待的身份 ——（请求目标, 代次, 是否在等）。
   *
   * 与 Kotlin `LaunchedEffect(state.requested?.id, state.loading, page != null)` 的三个
   * 键一一对应：换章换 id、重试同章靠代次、取完 / 失败靠 `loading` 翻回 false。
   */
  const delayKey = `${requestedId ?? '-'}|${String(props.requestGeneration ?? 0)}|${String(loading)}`;
  /**
   * 「屏幕上已经有一个**已装载**的章节」—— Kotlin 的 `page != null`（`pane != null`）。
   *
   * 它不等于「正文切出至少一段」：Kotlin 的成功分支不校验正文非空
   * （`LibraryViewModel.kt:385-389`），一个空章照样 `page != null`，由
   * `NovelReaderScreen.kt:449` 的 `item("empty")` 显示「本章没有内容」，而
   * `item("nav")` 的上一章 / 下一章仍然在。所以空章**不是**冷启动。
   *
   * 路由（`OnlineReaderRoute`）手里有 `LoadedBody.chapterId`，它是唯一可靠的判据，
   * 因此由它显式传 `bodyLoaded`；省略时（演示壳 / 只有 props 的挂载面）回落到
   * 「正文非空」—— 与改动前完全一致，`loading && 无正文` 仍是冷启动整屏态。
   */
  const loaded = props.bodyLoaded ?? paragraphs.length > 0;
  const pendingChapter = loading && loaded;
  /**
   * 「哪一次等待已经等满 500ms」。
   *
   * 存的是**这一次等待的键**而不是布尔量，因此换章 / 取完 / 失败时都不需要在 effect
   * 里同步 `setState(false)` 把标志清回去（那会触发级联渲染，也被
   * `react-hooks/set-state-in-effect` 拦下）：键一变，`delayedFor === delayKey` 自然为假。
   * effect 里唯一的 `setState` 在定时器回调内，属于外部系统回调，与 Kotlin 的
   * `delay(500)` 一一对应。
   */
  const [delayedFor, setDelayedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingChapter) return undefined;
    const key = delayKey;
    const timer = setTimeout(() => {
      setDelayedFor(key);
    }, 500);
    return () => {
      clearTimeout(timer);
    };
  }, [delayKey, pendingChapter]);
  const delayedLoading = pendingChapter && delayedFor === delayKey;
  const noticeVisible = error !== null || (pendingChapter && delayedLoading);
  const noticeText =
    error !== null
      ? error
      : pendingChapter && delayedLoading
        ? tr('正在准备章节，当前正文仍可阅读')
        : '';
  /** Kotlin L331 `if (displayedNotice.second) AppIconButton(Refresh, tr("重试"), onRetry)`. */
  const noticeRetryable = error !== null;

  // Kotlin L110-111 `canPrevious/canNext = has… && !state.loading`：取新章期间翻章键
  // 一律禁用（不等 500ms），避免连点把在途请求挤成无谓的竞态。
  const canPrevious = hasPrevChapter && !loading;
  const canNext = hasNextChapter && !loading;
  /**
   * Kotlin L112 `val title = page?.chapter?.title ?: state.requested?.title.orEmpty()`
   * —— 顶栏副标题与底部控件标题浮层（`OnlineNovelControls(title = title)`）共用这一个值。
   */
  const headerTitle = chapter?.title ?? props.requestedChapter?.title ?? '';

  // The old body stays visible while the next chapter loads or fails.
  // Never reset or re-key it just because the requested id changed.
  const displayedId = loaded ? chapter?.id : undefined;
  const positionBook = props.listeningBookKey;
  const pageStageRef = useRef<HTMLDivElement>(null);
  const pager = useOnlineNovelPagination(
    props.catalog ? positionBook : undefined, displayedId, text, props.allowPositionHistory === true, fontOverride, pageStageRef,
    !loading && error === null && requestedId === displayedId ? props.catalog?.currentIndex : undefined,
  );
  const fontSizeSp = pager.fontSize;
  // Keep the scroll body usable until the real page viewport can be measured.
  const paged = pager.enabled && pager.ready;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el !== null) el.scrollTop = 0;
  }, [positionBook, displayedId, paged]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (paged || !el || !displayedId || !positionBook || !props.allowPositionHistory) return;
    return trackOnlineNovelPosition(el, positionBook, displayedId, getPlatform().keyValue);
  }, [positionBook, displayedId, props.allowPositionHistory, paged]);

  // ── 听书：NovelReaderScreen.kt L78-93 / L135-183 / L275-278 ──────────────────
  const listening = useOnlineListening({
    bookTitle,
    chapter,
    text,
    managerProp: props.listeningManager,
    panelProp: props.listeningPanelManager,
    listeningBookKeyProp: props.listeningBookKey,
    prefs: props.prefs,
    continuation: props.listeningContinuation,
    hasNextChapter,
    loading,
    error,
    onLoadNext,
    onOpenListeningChapter: props.onOpenListeningChapter,
    onSpeedChange: props.onSpeedChange,
    onPitchChange: props.onPitchChange,
    scrollRef,
  });

  /**
   * 渲染段（`\n\n` 切分，一个块可能含多行）→ 该块覆盖的**朗读段下标集合**。
   *
   * 两套切分粒度不同：朗读按**行**成段（`spokenParagraphs`），而这里渲染按空行成块。
   * 一个块因此可能覆盖 1..n 个朗读段，高亮必须看「当前段是否落在本块内」而不是
   * 「本块是不是第 N 段」—— 否则多行块里只有第一行会高亮，其余朗读段丢高亮。
   *
   * 用文本匹配建立映射（而不是按偏移反算）：`spokenParagraphs` 会剔除 `[IMG:…]` 再
   * `trim()`，`end` 用的是**原始行**的长度，两套坐标不能直接换算。匹配不上的行不参与，
   * 该块的高亮集合只会变小，不会错锚到别的块。
   */
  const spokenIndicesByDisplay = useMemo<readonly (readonly number[])[]>(() => {
    const spoken = listening.chapter?.paragraphs ?? [];
    const byText = new Map<string, number>();
    spoken.forEach((item, index) => {
      if (!byText.has(item.text)) byText.set(item.text, index);
    });
    return paragraphs.map((paragraph) => {
      const indices: number[] = [];
      for (const line of paragraph.split('\n')) {
        const index = byText.get(line.trim());
        if (index !== undefined && !indices.includes(index)) indices.push(index);
      }
      return indices;
    });
  }, [listening.chapter, paragraphs]);

  // ── 范围批注 / 选段 / 词典（NovelReaderScreen.kt L123-136 / L267-274 / L345-393）──
  //
  // 桶键用**真实归属键 + 章节 id**（Kotlin `OnlineNovelMarks(context, listeningBookKey,
  // page?.chapter?.id)`）：同一本书的不同章分开存，不同书（同名不同源）也不会互认。
  const marksBookKey = props.listeningBookKey ?? onlineListeningBookKey(bookTitle);
  const chapterKey = chapter?.id ?? '';
  const markStore = useMemo(
    () => new OnlineNovelMarks(onlineMarksStorage(), marksBookKey, chapterKey),
    [chapterKey, marksBookKey],
  );
  /**
   * Kotlin `var marks by remember(markStore) { mutableStateOf(markStore.load()) }`。
   *
   * 换章 = 换 store，必须**立刻**读新桶而不是等 effect（否则先在旧章的列表里画一帧
   * 新章正文）。这里按 store 身份派生：`loaded.store !== markStore` 时当帧读盘，
   * 读盘是同步的（localStorage 投影），不会出现空列表闪烁。
   */
  const [markState, setMarkState] = useState<{
    readonly store: OnlineNovelMarks;
    readonly marks: readonly OnlineNovelMark[];
  }>(() => ({ store: markStore, marks: markStore.load() }));
  const marks = useMemo(
    () => (markState.store === markStore ? markState.marks : markStore.load()),
    [markState, markStore],
  );
  /**
   * 面板状态的「换章即失效」。
   *
   * Kotlin 三个 state 都以章 id 为 `remember` 键：
   *   L125 `var selection by remember(page?.chapter?.id) { mutableStateOf(null) }`
   *   L130 `var marks  by remember(markStore) { mutableStateOf(markStore.load()) }`
   *   L131 `var showMarks by remember(markStore) { mutableStateOf(false) }`
   * 换章时它们自动回到初值。React 的 `useState` 没有这层绑定，所以在**渲染期**
   * 把「打开时那一章」记在 state 里、与当前 `chapterKey` 比对 —— 不一致就当关着。
   * 这样切章动画期间旧面板不会残留，也不可能把批注写进新章的桶。
   */
  const [marksSheet, setMarksSheet] = useState<{
    readonly chapterId: string;
    readonly store: OnlineNovelMarks;
  } | null>(null);
  const showMarks = marksSheet !== null && marksSheet.chapterId === chapterKey;
  const [selectionState, setSelectionState] = useState<{
    readonly chapterId: string;
    readonly store: OnlineNovelMarks;
    readonly body: string;
    readonly value: ReaderTextSelection;
  } | null>(null);
  const selection =
    selectionState !== null && selectionState.chapterId === chapterKey
      ? selectionState.value
      : null;
  const [dictionaryPassage, setDictionaryPassage] = useState<string | null>(null);
  const [dictionaryWord, setDictionaryWord] = useState('');

  // 异步保存落盘时用来判「还是同一章吗」（Kotlin 侧保存是同步的，没有这个窗口）。
  const markStoreRef = useRef(markStore);
  const chapterTextRef = useRef(text);
  useEffect(() => {
    markStoreRef.current = markStore;
    chapterTextRef.current = text;
  });
  /** 选段触发后的一小段「吞点击」窗口（见正文容器 `onClick` 处的注释）。 */
  const suppressChromeUntil = useRef(0);

  const dictionaryStore = useMemo(() => createReaderDictionaryDeps(), []);

  /** Kotlin `visibleMarks`（L132-136）：偏移越界或原文已变的一律不画。 */
  const visibleMarks = useMemo(() => visibleOnlineMarks(marks, text), [marks, text]);
  const markRanges = useMemo<readonly ReaderMark[]>(
    () => visibleMarks.map((item) => item.mark),
    [visibleMarks],
  );
  /** 每块在章节原文里的起点（长按选段的 `sourceOffset` 与批注偏移都靠它）。 */
  const paragraphOffsets = useMemo(
    () => onlineParagraphOffsets(text, paragraphs),
    [paragraphs, text],
  );
  // A manual mode change takes priority over this chapter's older saved cursor.
  // Transfer the visible paragraph and its in-paragraph fraction in memory only.
  const switchAnchor = useRef<{ chapter: string; offset: number; scrollTop: number } | null>(null);
  const switchMode = (next: number) => {
    const node = scrollRef.current;
    if (paged && next === PAGE_TURN_SCROLL) {
      switchAnchor.current = { chapter: chapterKey, offset: pager.offset, scrollTop: -1 };
    } else if (!paged && next !== PAGE_TURN_SCROLL && node) {
      const prior = switchAnchor.current;
      if (prior?.chapter === chapterKey && prior.scrollTop === node.scrollTop) {
        pager.chooseMode(next, prior.offset);
        return;
      }
      const top = node.getBoundingClientRect().top;
      const blocks = Array.from(node.querySelectorAll<HTMLElement>('.reader-paragraph'));
      const i = blocks.findIndex(block => block.getBoundingClientRect().bottom > top);
      const rect = blocks[i]?.getBoundingClientRect();
      const fraction = rect && rect.height > 0 ? Math.max(0, (top - rect.top) / rect.height) : 0;
      const offset = (paragraphOffsets[i] ?? 0) + Math.floor(fraction * (paragraphs[i]?.length ?? 0));
      pager.chooseMode(next, offset);
      return;
    }
    pager.chooseMode(next);
  };
  useLayoutEffect(() => {
    const anchor = switchAnchor.current;
    const node = scrollRef.current;
    if (anchor?.chapter !== chapterKey) { switchAnchor.current = null; return; }
    if (paged || !node || anchor.scrollTop !== -1) return;
    let i = 0;
    while (i + 1 < paragraphOffsets.length && (paragraphOffsets[i + 1] ?? Infinity) <= anchor.offset) i++;
    const block = node.querySelectorAll<HTMLElement>('.reader-paragraph')[i];
    if (!block) return;
    const rect = block.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (anchor.offset - (paragraphOffsets[i] ?? 0)) / Math.max(1, paragraphs[i]?.length ?? 0)));
    node.scrollTop = anchor.offset === 0 ? 0 :
      node.scrollTop + rect.top - node.getBoundingClientRect().top + rect.height * fraction;
    anchor.scrollTop = node.scrollTop;
  }, [paged, chapterKey, paragraphOffsets, paragraphs]);
  const spokenOffset = listening.activeParagraph !== null && listening.follow
    ? listening.chapter?.paragraphs[listening.activeParagraph]?.start : undefined;
  const seekPage = pager.seek;
  useEffect(() => {
    if (paged && spokenOffset !== undefined) seekPage(spokenOffset);
  }, [paged, spokenOffset, seekPage]);
  const pagedSlot = (page: number): ReactNode => {
    const body = pager.pages[page];
    if (body === undefined) return null;
    const offset = charOffsetForPage(pager.pages, page);
    const current = page === pager.index;
    const anchor = listening.chapter?.paragraphs.findIndex(item => item.end > offset) ?? -1;
    return (
      <div className="online-paged-text" data-page-index={page} aria-hidden={!current}
        ref={current ? scrollRef : undefined}
        style={{
          fontFamily: pager.fontFamily, fontSize: fontSizeSp, lineHeight: `${pager.lineHeight}px`,
          paddingInline: pager.margin, color: pager.theme.text, background: pager.theme.bg,
        }}>
        <OnlineNovelParagraph text={body} offset={offset} marks={markRanges}
          anchorIndex={anchor < 0 ? undefined : anchor}
          listening={spokenOffset !== undefined && spokenOffset >= offset && spokenOffset < offset + body.length}
          onSelect={!current ? null : value => {
            suppressChromeUntil.current = Date.now() + 600;
            setSelectionState({ chapterId: chapterKey, store: markStore, body: text, value });
          }} />
      </div>
    );
  };
  const turnPaged = (delta: -1 | 1) => {
    if (Date.now() < suppressChromeUntil.current) return;
    const target = pager.index + delta;
    if (target < 0) { if (canPrevious) onLoadPrev(); }
    else if (target >= pager.pages.length) { if (canNext) onLoadNext(); }
    else pager.go(target);
  };
  const toggleBars = () => {
    if (Date.now() >= suppressChromeUntil.current) setShowBars(value => !value);
  };

  /**
   * Kotlin L388-390 `onMark = { start, end, text, note, underline -> marks = markStore.save(...) }`。
   *
   * Android 的保存是同步的，选段面板打开期间不可能换章；iOS 的 `onMark` 是
   * `Promise`，中间隔着微任务 / 落库 / 图片导出，所以必须再核两道：
   *   1. 当前桶仍是选段时那一个（`store` 身份 === 现在的 `markStoreRef`）；
   *   2. 保存的 `excerpt` 仍等于当前正文的 `[start, end)`（正文被上游改写时宁可不落盘，
   *      也不写一条指向别处文字、下次渲染又因 `visibleMarks` 校验失败而消失的批注）。
   */
  const saveMarkFor = useCallback(
    (store: OnlineNovelMarks, body: string) =>
      async (payload: {
        readonly start: number;
        readonly end: number;
        readonly excerpt: string;
        readonly note: string;
        readonly underline: boolean;
      }): Promise<void> => {
        if (markStoreRef.current !== store || chapterTextRef.current !== body) {
          throw new Error('章节已变更');
        }
        const start = Math.min(Math.max(payload.start, 0), body.length);
        const end = Math.min(Math.max(payload.end, start + 1), body.length);
        if (end <= start || body.slice(start, end) !== payload.excerpt) {
          throw new Error('章节已变更');
        }
        const next = store.save(marks, start, end, payload.excerpt, payload.note, payload.underline);
        setMarkState({ store, marks: next });
      },
    [marks],
  );

  return (
    <div
      className="reader-root reader-root--novel-online"
      // Kotlin `Box(Modifier.fillMaxSize().background(colors.background)…)`（L418）：底部控件
      // 靠 `align(Alignment.BottomCenter)` 贴这个 Box 的底边。根节点已经是整屏高的 flex
      // 容器（`statistics.css:974-993`），补一条 `position: relative` 让它成为定位父级，
      // 控件就能用 `absolute; bottom: 0` 精确对齐阅读面底边（而不是对 viewport 取位）。
      style={{ position: 'relative' }}
    >
      {/* 顶栏 (Kotlin L73-111) */}
      <div
        className="reader-top-bar"
        style={{
          // AnimatedVisibility(visible = showBars) — default fade + expand
          opacity: showBars ? 1 : 0,
          transform: showBars ? 'translateY(0)' : 'translateY(-8px)',
          transition: 'opacity 200ms ease, transform 200ms ease',
          pointerEvents: showBars ? 'auto' : 'none',
        }}
      >
        <button
          type="button"
          className="reader-icon-btn"
          onClick={onBack}
          aria-label="返回"
        >
          <ArrowBackIcon />
        </button>
        <button
          type="button"
          className="reader-online-contents"
          aria-label={tr('目录')}
          aria-haspopup="dialog"
          aria-expanded={showCatalog}
          disabled={!props.catalog || loading}
          onClick={() => setShowCatalog(true)}
        >
          {props.catalog ? <WenkuIcon symbol="Contents" size={19} /> : null}
          <span className="reader-online-title">
            <span className="reader-online-title-main">{bookTitle ?? '阅读'}</span>
            <span className="reader-online-title-sub">{headerTitle}</span>
          </span>
        </button>
        {/* Kotlin L267-269 `if (marks.isNotEmpty()) AppIconButton(Bookmarks, tr("范围批注"), { showMarks = true })` */}
        {marks.length > 0 ? (
          <button
            type="button"
            className="reader-icon-btn"
            onClick={() => setMarksSheet({ chapterId: chapterKey, store: markStore })}
            aria-label={tr('范围批注')}
          >
            <BookmarksIcon />
          </button>
        ) : null}
        {/* Kotlin L270-274 `AppIconButton(MenuBook, tr("词典查词"), { …visible passage… }, enabled = page != null)` */}
        <button
          type="button"
          className="reader-icon-btn"
          onClick={() => {
            setDictionaryWord('');
            setDictionaryPassage(
              paged ? pager.pages[pager.index] ?? '' : visibleDictionaryPassage(scrollRef.current, listening.chapter?.paragraphs ?? []),
            );
          }}
          disabled={chapter === null || chapter === undefined}
          aria-label={tr('词典查词')}
        >
          <MenuBookIcon />
        </button>
        {/* Kotlin L275-278 `AppIconButton(Headphones / VolumeUp, tr("听书模式"), …)`：
            有正文才可点；正在播自己的这本书时换成 VolumeUp 并高亮（`active = isListening`）。 */}
        {listening.available ? (
          <button
            type="button"
            className="reader-icon-btn"
            onClick={listening.openPanel}
            disabled={chapter === null || chapter === undefined}
            aria-label={tr('听书模式')}
            aria-pressed={listening.isListening}
            // 不复用 `data-listening`：那个属性名在 reader.css 里是「正文段落被朗读」
            // 的高亮契约（`[data-listening='spoken']`），挂到按钮上会误导样式作者。
            data-listening-active={listening.isListening ? 'true' : undefined}
            style={{
              color: listening.isListening
                ? 'var(--color-primary, #059669)'
                : undefined,
            }}
          >
            {listening.isListening ? <VolumeUpIcon /> : <HeadphonesIcon />}
          </button>
        ) : null}
        <button
          type="button"
          className="reader-icon-btn"
          onClick={() => {
            if (fontSizeSp > 12) setFontSizeSp(fontSizeSp - 1);
          }}
        >
          <span className="reader-font-btn">A-</span>
        </button>
        <button
          type="button"
          className="reader-icon-btn"
          onClick={() => {
            if (fontSizeSp < 26) setFontSizeSp(fontSizeSp + 1);
          }}
        >
          <span className="reader-font-btn reader-font-btn--primary">A+</span>
        </button>
      </div>

      {loading && !loaded ? (
        /* Kotlin L114-122：冷启动 / 首章（`page == null && state.loading`）。
           整屏态，不给「旧正文仍可读」提示。 */
        <div className="reader-center" data-testid="reader-online-initial-loading">
          <ChasingDots />
          <div style={{ height: 10 }} />
          <p className="reader-center-text">正在加载正文…</p>
        </div>
      ) : null}

      {error !== null && !loaded ? (
        /* Kotlin L124-138 + L545-551 `OnlineNovelFailure`：整屏失败（含重试）。 */
        <div className="reader-center" data-testid="reader-online-initial-error">
          <p role="alert" className="reader-center-text reader-center-text--error">{error}</p>
          <div style={{ height: 12 }} />
          <AppButton size="sm" onClick={onRetry}>
            {tr('重试')}
          </AppButton>
          {props.onReturnToLoaded ? (
            <button
              type="button"
              className="reader-online-return"
              data-testid="reader-online-return"
              onClick={props.onReturnToLoaded}
            >
              {getAppLanguage() === 'en' ? 'Back to contents' : '返回目录'}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Kotlin L306-335：有旧正文时的胶囊提示（延迟 500ms 的「正在准备章节」或
          取新章失败的错误），带重试键；进场/退场滑入滑出 240ms / 180ms。

          `pointer-events` 必须**内联**写死：Kotlin 这条提示是覆盖层，`Row` 本身不消费
          点击（`wenkuReaderCapsule` 没有 clickable，只有错误态那个 `AppIconButton` 可点），
          所以旧正文在提示浮出后仍要能滚、能长按选段。`.reader-online-notice` 在
          `statistics.css` 里也写了同一条，但那个样式表由漫画阅读器 / 统计页 import ——
          只挂本页时不会加载，靠 class 就等于没保证。重试键单独收回 `auto`。 */}
      {loaded && noticeVisible ? (
        <div
          className="reader-online-notice"
          role="status"
          aria-live="polite"
          data-testid="reader-online-notice"
          data-notice-kind={noticeRetryable ? 'error' : 'loading'}
          style={{ pointerEvents: 'none' }}
        >
          <p className="reader-online-notice-text">{noticeText}</p>
          {noticeRetryable ? (
            <button
              type="button"
              className="reader-online-notice-retry"
              onClick={onRetry}
              aria-label={tr('重试')}
              data-testid="reader-online-notice-retry"
              style={{ pointerEvents: 'auto' }}
            >
              <RefreshIcon />
            </button>
          ) : null}
          {noticeRetryable && props.onReturnToLoaded ? (
            <button
              type="button"
              className="reader-online-return"
              data-testid="reader-online-return"
              style={{ pointerEvents: 'auto' }}
              onClick={() => {
                props.onReturnToLoaded?.();
                scrollRef.current?.focus({ preventScroll: true });
              }}
            >
              {getAppLanguage() === 'en' ? 'Back to reading' : '返回阅读'}
            </button>
          ) : null}
        </div>
      ) : null}

      {!loading && error === null && !loaded ? (
        /* Kotlin L140-145：`page == null` 且既不在加载也没报错 —— 冷启动落空。 */
        <div className="reader-center">
          <p className="reader-center-text">本章没有内容</p>
        </div>
      ) : null}

      {/* Both the measuring layer and the ready page must be sized below the header.
          Otherwise each resize invalidates the pages and remounts chapter navigation. */}
      <div className="online-reading-viewport">
      {pager.enabled ? (
        <div ref={pageStageRef} className={paged ? "online-paged-stage" : "online-paged-stage online-paged-stage--measuring"}
          aria-hidden={!paged} role={paged ? "region" : undefined} aria-label={paged ? (headerTitle || bookTitle || undefined) : undefined}
          tabIndex={paged ? 0 : -1} onKeyDown={event => {
            if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
              event.preventDefault();
              turnPaged(event.key === 'ArrowRight' ? 1 : -1);
            }
          }}
          style={{ background: pager.theme.bg, marginBottom: showBars ? 'calc(112px + var(--safe-bottom, 0px))' : 'var(--safe-bottom, 0px)' }}>
          {paged ? (
            <PageTurnHost mode={pager.mode} pageKey={`${chapterKey}:${pager.index}`}
              currentSlot={pagedSlot(pager.index)} prevSlot={pagedSlot(pager.index - 1)}
              nextSlot={pagedSlot(pager.index + 1)} menuVisible={showBars}
              isBookmarked={pager.bookmarked} paperColor={pager.theme.bg}
              onNextPage={() => turnPaged(1)} onPrevPage={() => turnPaged(-1)}
              onClickCenter={toggleBars} onToggleBookmark={() => pager.toggleBookmark(props.catalog?.currentIndex ?? -1)}
              onLongPressCenter={() => setShowBars(true)} onImageTapAt={() => false} touchZones={null}
              onTouchAction={action => {
                if (action === 'NEXT') turnPaged(1);
                else if (action === 'PREVIOUS') turnPaged(-1);
                else if (action === 'CONTROLS') toggleBars();
              }} />
          ) : null}
        </div>
      ) : null}

      {loaded && !paged ? (
        /* Kotlin L147-215 LazyColumn（`page != null` 就渲染，与正文是否为空无关） */
        <div
          className="reader-content reader-content--novel-online"
          role="region"
          aria-label={headerTitle || bookTitle || undefined}
          tabIndex={-1}
          ref={scrollRef}
          style={{
            fontSize: `${String(fontSizeSp)}px`,
            // Kotlin `contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 80.dp,
            // bottom = 132.dp)`（L422）：底部控件是**覆盖层**（`align(Alignment.BottomCenter)`），
            // 正文末尾必须让出这一条高度，否则滚到底时 `item("nav")`（上一章 / 下一章）
            // 会被「上一章 · 本章进度 · 下一章」胶囊压住。
            paddingBottom: `calc(${String(ONLINE_NOVEL_CONTENT_PADDING_BOTTOM_PX)}px + var(--safe-bottom, 0px))`,
          }}
          onClick={() => {
            // 长按选段后浏览器仍会补发一次 click：那一下不许顺手把顶栏收起来
            // （Kotlin 里 `pullOutClickable` 的 click 与 `readerTextLongPress` 是同一个
            // 手势竞技场里的两个 recognizer，长按胜出后 click 不会派发）。
            if (Date.now() < suppressChromeUntil.current) return;
            setShowBars(!showBars);
          }}
        >
          <div className="reader-novel-title-block">
            <h2
              className="reader-novel-title"
              style={{ fontSize: `${String(fontSizeSp + 4)}px` }}
            >
              {chapter?.title ?? ''}
            </h2>
            <div style={{ height: 6 }} />
            <div className="cache-divider cache-divider--soft" />
            <div style={{ height: 14 }} />
          </div>
          {paragraphs.map((paragraph, index) => {
            const spokenIndices = spokenIndicesByDisplay[index] ?? [];
            // 跟随锚点取本块**第一个**朗读段（`readingParagraphIndex` 反推起播点用）。
            const anchor = spokenIndices[0];
            const active =
              listening.activeParagraph !== null && spokenIndices.includes(listening.activeParagraph);
            return (
              <OnlineNovelParagraph
                // 块身份用「原文起点 + 序号」：同一章重排（字号变化不换 key）时手势
                // hook 的 `pointerInput(text, offset)` 语义才不会被打断；纯用起点会在
                // 「同一段文本重复出现 / 找不到锚点」时撞 key。
                key={`${String(paragraphOffsets[index] ?? 0)}:${String(index)}`}
                text={paragraph}
                offset={paragraphOffsets[index] ?? 0}
                marks={markRanges}
                anchorIndex={anchor}
                listening={active}
                // Kotlin L238 `onSelect = if (active) ({ … selection = value }) else null` ——
                // 只在「正在显示的这一章」上挂手势（切章动画期间的旧块不挂）。
                onSelect={
                  chapter === null || chapter === undefined
                    ? null
                    : (value) => {
                        suppressChromeUntil.current = Date.now() + 600;
                        setSelectionState({
                          chapterId: chapterKey,
                          store: markStore,
                          body: text,
                          value,
                        });
                      }
                }
              />
            );
          })}

          {/* Kotlin L449 `if (paragraphs.isEmpty()) item(key = "empty") { Text(tr("本章没有内容"), color = onSurfaceVariant) }`
              —— 空章的空态是**列表里的一项**，标题与下面的翻章行都还在。 */}
          {paragraphs.length === 0 ? (
            <p
              className="reader-paragraph"
              // Kotlin `color = colors.onSurfaceVariant`（`WenkuTokens.kt:36/45`）。
              style={{ color: 'var(--wenku-ink-secondary, rgba(24, 25, 28, 0.62))' }}
            >
              本章没有内容
            </p>
          ) : null}

          {/* 底部翻章 (Kotlin L176-214 `WenkuPillButton(..., enabled = active && canPrevious/canNext)`)。
              两个键**始终**渲染，到书头 / 书尾只是 `disabled`（= `canPrevious` / `canNext`
              为 false）而不是消失 —— Kotlin 那两行 `WenkuPillButton` 没有 `if`，`canPrevious =
              hasPrevChapter && !state.loading` 只决定 `enabled`。所以「第一章」页面上仍看得见
              一个灰掉的「上一章」，取新章期间两个键一起灰，失败后一起恢复。 */}
          <div className="reader-novel-nav">
            <button
              type="button"
              className="reader-novel-nav-btn"
              data-testid="reader-novel-nav-prev"
              onClick={onLoadPrev}
              disabled={!canPrevious}
            >
              <NavigateBeforeIcon />
              <span className="reader-novel-nav-gap" />
              <span>上一章</span>
            </button>
            <button
              type="button"
              className="reader-novel-nav-btn reader-novel-nav-btn--primary"
              data-testid="reader-novel-nav-next"
              onClick={onLoadNext}
              disabled={!canNext}
            >
              <span>下一章</span>
              <span className="reader-novel-nav-gap" />
              <NavigateNextIcon />
            </button>
          </div>
          <div style={{ height: 24 }} />
        </div>
      ) : null}

      </div>
      {/* Kotlin L293-305 `if (page != null) { OnlineNovelControls(…, modifier = align(BottomCenter)) }`
          —— 门控与正文同一个 `page != null`（= `loaded`）：还没有任何一章装载成功时
          这整块**不存在**，而不是隐藏。`canPrevious/canNext` 与正文里那行翻章键同源
          （`has… && !state.loading`，L654-657）。 */}
      {loaded ? (
        <OnlineNovelControls
          // Kotlin `remember(scroll, visible)` 之外，预览值也要跟着**正文身份**复位：
          // 换章后锚点全变，沿用旧章的 item 下标会滚到别的地方。
          key={chapterKey + (paged ? ':paged' : ':scroll')}
          pagination={props.catalog && positionBook ? pager : undefined}
          switchMode={switchMode}
          visible={showBars}
          title={headerTitle}
          scrollRef={scrollRef}
          canPrevious={canPrevious}
          canNext={canNext}
          onPrevious={onLoadPrev}
          onNext={onLoadNext}
        />
      ) : null}

      {/* Kotlin L337-344 `if (showListening) ReaderListeningPanel(...)`。
          归属不属于本书时把章节清空（Kotlin 的 `listening.copy(chapter = null, …)`），
          面板因此显示「可续听」而不是「继续听书」。 */}
      {listening.showPanel && listening.panelManager !== null ? (
        <ReaderListeningPanel
          manager={listening.panelManager}
          state={listening.panelState}
          chapter={listening.chapter}
          speed={listening.speed}
          pitch={listening.pitch}
          follow={listening.follow}
          onFollow={listening.setFollow}
          onPlay={listening.play}
          onPlayFromReading={listening.playFromReading}
          onSpeedChange={listening.setSpeed}
          onPitchChange={listening.setPitch}
          onDismiss={listening.closePanel}
        />
      ) : null}

      {showCatalog && props.catalog ? (
        <OnlineContentsSheet
          {...props.catalog}
          onDismiss={dismissCatalog}
          onSelect={(index) => {
            dismissCatalog();
            if (index === props.catalog?.currentIndex && loaded) {
              if (paged) pager.go(0);
              else if (scrollRef.current) scrollRef.current.scrollTop = 0;
              if (error !== null) props.onReturnToLoaded?.();
            } else {
              props.catalog?.onSelect(index);
            }
          }}
        />
      ) : null}

      {/* Kotlin L345-383 `if (showMarks) WenkuSheetDialog { … 列表 + 跳转 + 删除 … }`。
          关闭时按 Kotlin `onDismissRequest` 的语义「若选中过一条就滚到它的段落」
          （L349-357：`paragraphs.indexOfLast { it.start <= offset }.coerceAtLeast(0)` → `scrollToItem(index + 1)`）。 */}
      {showMarks ? (
        <OnlineNovelMarksSheet
          marks={marks}
          onJump={(offset) =>
            paged ? pager.seek(offset) : scrollToSpokenParagraph(
              scrollRef.current,
              listening.chapter?.paragraphs ?? [],
              offset,
            )
          }
          onRemove={(id) => {
            // 面板可能是「上一章」打开的（同一次渲染里 `showMarks` 已按章 id 判过，
            // 这里再核一次桶身份）：不同桶一律不写，避免把删除操作落到新章。
            if (marksSheet === null || marksSheet.store !== markStore) return;
            setMarkState({ store: markStore, marks: markStore.remove(marks, id) });
          }}
          onDismiss={() => setMarksSheet(null)}
        />
      ) : null}

      {/* Kotlin L384-391 `selection?.let { ReaderSelectionSheet(...) }` */}
      {selection !== null && selectionState !== null ? (
        <ReaderSelectionSheet
          selection={selection}
          book={bookTitle ?? ''}
          chapter={chapter?.title ?? ''}
          onDismiss={() => setSelectionState(null)}
          onDictionary={(word) => {
            setDictionaryWord(word);
            setDictionaryPassage(word);
          }}
          // Kotlin L387 `onMark = { … }`（粗体/下划线落盘到本章的桶）；保存时再核一次
          // 「还是打开面板时那一章、正文仍是那一份」——见 `saveMarkFor`。
          onMark={saveMarkFor(selectionState.store, selectionState.body)}
          copyText={async (label, value) => {
            void label;
            await getPlatform().clipboard.writeText(value);
          }}
          saveImage={async (fileName, bytes) => {
            await getPlatform().documents.saveFile({ fileName, mime: 'image/png', bytes });
          }}
          shareImage={async (fileName, bytes) => {
            // `Intent.createChooser(ACTION_SEND)` 在 Web/WKWebView 侧没有「发图片」的系统
            // 分享，落到 `saveFile`（用户可见的落盘动作）；与 `ReaderPage` 同一取舍。
            await getPlatform().documents.saveFile({ fileName, mime: 'image/png', bytes });
          }}
        />
      ) : null}

      {/* Kotlin L392-393 `dictionaryPassage?.let { ReaderDictionarySheet(...) }` */}
      {dictionaryPassage !== null ? (
        <ReaderDictionarySheet
          store={dictionaryStore}
          passage={dictionaryPassage}
          initialQuery={dictionaryWord}
          pickFiles={pickDictionaryFiles}
          openExternal={async (url) => {
            await getPlatform().externalBrowser.open(url);
          }}
          onDismiss={() => {
            setDictionaryPassage(null);
            setDictionaryWord('');
          }}
        />
      ) : null}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════════════
   范围批注列表 —— NovelReaderScreen.kt L345-383
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Kotlin L345-383 的 `WenkuSheetDialog` 面板：标题 + 关闭、逐条「正文摘要 / 笔记」+
 * 删除键、整行可点（点了就滚到那条批注所在的段并关面板）。
 *
 * 与 Kotlin 的差异：Kotlin 用 `target` 暂存偏移、在 `onDismissRequest` 里滚动；这里
 * 点击即 `onJump` 再 `onDismiss` —— 面板退场动画期间正文已经滚到位，观感一致且不会
 * 因为「点了别的按钮而关面板」误触发滚动（Kotlin 那个 `target` 只在点击行时置位，
 * 行为等价）。
 */
function OnlineNovelMarksSheet(props: {
  readonly marks: readonly OnlineNovelMark[];
  readonly onJump: (offset: number) => void;
  readonly onRemove: (id: string) => void;
  readonly onDismiss: () => void;
}): ReactNode {
  const [close, setClose] = useState(false);
  return (
    <ReaderSheet
      onDismissRequest={props.onDismiss}
      requestDismiss={close}
      grabber
      testId="reader-online-marks-sheet"
    >
      <div style={{ maxHeight: 440, overflowY: 'auto', padding: '8px 20px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            justifyContent: 'space-between',
          }}
        >
          <p style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{tr('范围批注')}</p>
          <button
            type="button"
            className="reader-icon-btn"
            onClick={() => setClose(true)}
            aria-label={tr('关闭')}
          >
            <CloseIcon />
          </button>
        </div>
        {props.marks.map((item) => (
          <div key={item.id}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                onClick={() => {
                  props.onJump(item.mark.start);
                  setClose(true);
                }}
                style={{
                  flex: '1 1 auto',
                  minWidth: 0,
                  border: 0,
                  background: 'transparent',
                  textAlign: 'left',
                  font: 'inherit',
                  color: 'inherit',
                  padding: '8px 0',
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  } as CSSProperties}
                >
                  {item.text}
                </span>
                {item.note.trim() === '' ? null : (
                  <span
                    style={{
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      fontSize: 12,
                      color: 'var(--wenku-ink-secondary)',
                    } as CSSProperties}
                  >
                    {item.note}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="reader-icon-btn"
                onClick={() => props.onRemove(item.id)}
                aria-label={tr('删除')}
              >
                <DeleteOutlineIcon />
              </button>
            </div>
            <hr
              style={{ border: 0, borderTop: '1px solid var(--wenku-outline)', margin: 0 }}
            />
          </div>
        ))}
      </div>
    </ReaderSheet>
  );
}

/* ── ReadingTimerEffect binding — Kotlin lines 48-55 → core/reader/readingTimer ── */
function useReadingTimer(
  bookTitle: string,
  onFlush: (seconds: number) => void,
  onSessionEnd?: (session: {
    id: number;
    bookId: number | null;
    bookTitle: string;
    dateStr: string;
    startTimeMs: number;
    endTimeMs: number;
    durationSeconds: number;
    startHour: number;
  }) => void,
): void {
  const flushRef = useRef(onFlush);
  const endRef = useRef(onSessionEnd);
  const titleRef = useRef(bookTitle);
  // 「最新值」ref 同步：写在 effect 里而不是渲染期，声明在下面的定时器 effect 之前，
  // 所以挂载时定时器 effect 读到的仍是同一个初值。
  useEffect(() => {
    flushRef.current = onFlush;
    endRef.current = onSessionEnd;
    titleRef.current = bookTitle;
  });

  useEffect(() => {
    // Android `LifecycleEventObserver` → `document.visibilityState`
    const visibility: ReadingTimerVisibilityPort = {
      start: () => {},
      stop: () => {},
      subscribe: (onVisibility) => {
        const handler = (): void => {
          onVisibility(document.visibilityState === 'visible');
        };
        document.addEventListener('visibilitychange', handler);
        return () => {
          document.removeEventListener('visibilitychange', handler);
        };
      },
    };
    const timer = createReadingTimer(null, titleRef.current, {
      visibility,
      onFlush: (seconds) => {
        flushRef.current(seconds);
      },
      onSessionEnd: (session) => {
        endRef.current?.(session);
      },
    });
    // DisposableEffect(lifecycleOwner) + onDispose { endCurrentSession() }
    return () => {
      timer.stop();
    };
  }, []);
}

/* ══════════════════════════════════════════════════════════════════════════════
   listen —— NovelReaderScreen.kt L78-93 / L135-183 / L275-278 / L337-344
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Kotlin `listeningBookKey` 的在线版：`"online:${bookTitle}"`。
 *
 * 与 `ReaderPage` 的 `"local:${id}"` 同构但**前缀不同** —— 在线书的身份只有书名，
 * 用不同前缀保证在线页与本地书永远不会互认成「同一本书在播」。同书不同源同名时
 * 仍会互认，这是 Kotlin `NovelReaderScreen` 原本的取舍（`listeningBookKey` 是实参，
 * 由 `MainActivity` 决定；这里给了 `listeningBookKey` prop 让宿主覆盖）。
 */
export function onlineListeningBookKey(bookTitle: string | null | undefined): string {
  return `online:${bookTitle ?? '在线小说'}`;
}

/**
 * 朗读段落：Kotlin `spokenParagraphs(it.text)`。
 *
 * 注意**不是**页面渲染用的 `paragraphs`（`\n\n` 切分 + `trim`）——朗读按原文行切段，
 * `SpokenParagraph.start/end` 是原文偏移，高亮与 `paragraphAt` 都靠它。
 */
export function onlineListeningChapter(input: {
  readonly listeningBookKey: string;
  readonly chapter: ComicChapter | null | undefined;
  readonly text: string;
  readonly bookTitle: string | null;
}): ListeningChapter | null {
  const chapter = input.chapter;
  if (chapter === null || chapter === undefined) return null;
  return {
    bookKey: input.listeningBookKey,
    chapterKey: chapter.id,
    bookTitle: input.bookTitle ?? '',
    title: chapter.title,
    paragraphs: spokenParagraphs(input.text),
  };
}

/** `TtsManager.play(..., continuation)` 的第 5 个实参（`TtsManager.kt:191`）。 */
export type { ListeningContinuation };

export interface OnlineListeningOptions {
  readonly bookTitle: string | null | undefined;
  /** `props.chapter` 是可选 prop：`undefined` 与 `null` 同义（无当前章）。 */
  readonly chapter: ComicChapter | null | undefined;
  /** Kotlin `page?.text` —— 原样送进 `spokenParagraphs`（偏移必须基于原文）。 */
  readonly text: string;
  readonly managerProp: TtsManager | null | undefined;
  readonly panelProp: ListeningPanelManager | undefined;
  readonly listeningBookKeyProp: string | undefined;
  readonly prefs:
    | {
        readonly ttsSpeed: number;
        readonly ttsPitch: number;
        readonly firstLineIndent?: boolean;
      }
    | undefined;
  readonly continuation: ListeningContinuation | undefined;
  readonly hasNextChapter: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadNext: () => void;
  readonly onOpenListeningChapter: ((chapterKey: string) => void) | undefined;
  /** 面板改语速/音调时回写（Kotlin 侧面板直接写 `PreferencesManager`）。 */
  readonly onSpeedChange: ((speed: number) => void) | undefined;
  readonly onPitchChange: ((pitch: number) => void) | undefined;
  readonly scrollRef: { readonly current: HTMLDivElement | null };
}

export interface OnlineListening {
  /** `false` = 宿主明确传了 `listeningManager: null`：不建管理器、不渲染耳机入口。 */
  readonly available: boolean;
  readonly manager: TtsManager | null;
  /** 面板接口；`null` 只可能出现在「听书被关掉」时（此时 `showPanel` 恒 `false`）。 */
  readonly panelManager: ListeningPanelManager | null;
  readonly state: ListeningState;
  /** `ownsListening` —— `listening.chapter?.bookKey === listeningBookKey`。 */
  readonly ownsListening: boolean;
  /** `ownsListening && (playing || preparing)`。 */
  readonly isListening: boolean;
  /** 传给面板的章节（永远是「本页这一章」，供「从开始听」用）。 */
  readonly chapter: ListeningChapter | null;
  /**
   * 传给面板的 state。不是本书的朗读时清空章节与播放位（Kotlin
   * `listening.copy(chapter = null, playing = false, preparing = false)`）——面板据此
   * 显示「可续听」而不是「继续听书」，也不会给出一个点了没反应的暂停键。
   */
  readonly panelState: ListeningState;
  readonly speed: number;
  readonly pitch: number;
  readonly follow: boolean;
  /** Kotlin L146-148 `activeParagraph` —— 当前要上高亮的朗读段下标；`null` = 不上高亮。 */
  readonly activeParagraph: number | null;
  readonly showPanel: boolean;
  readonly openPanel: () => void;
  readonly closePanel: () => void;
  readonly setFollow: (follow: boolean) => void;
  readonly play: (from: number | null) => void;
  readonly playFromReading: () => void;
  readonly setSpeed: (speed: number) => void;
  readonly setPitch: (pitch: number) => void;
}

/** 进程内缓存：首次**渲染**才求值（同 `ReaderPage.listeningManagers`，避免 import 副作用）。 */
let cachedFallback: { readonly manager: TtsManager; readonly panel: ListeningPanelManager } | null = null;

function fallbackListening(): { readonly manager: TtsManager; readonly panel: ListeningPanelManager } {
  if (cachedFallback === null) {
    cachedFallback = { manager: getListeningManager(), panel: getListeningPanelManager() };
  }
  return cachedFallback;
}

/**
 * `TtsManager.followText = value`。
 *
 * 放在模块级：`react-hooks` 的编译器规则会把「改写渲染期取到的值」判成非法
 * （与 `ReaderPage.persistFollowText` 同一取舍）。
 */
function persistFollowText(manager: TtsManager, value: boolean): void {
  manager.followText = value;
}

/**
 * 在线阅读器的听书接线 —— Kotlin `NovelReaderScreen` 的六段。
 *
 * ```
 *  L78-93    listeningBookKey / ttsManager / prefs / listeningContinuation / onOpenListeningChapter
 *  L137      followListening = ttsManager.followText
 *  L138      pendingNext（等下一章正文就绪）
 *  L139-141  state / ownsListening / isListening
 *  L142-145  listeningChapter = ListeningChapter(bookKey, chapter.id, …, spokenParagraphs(text))
 *  L146-148  activeParagraph（高亮位置，同一章且跟随才给）
 *  L150-156  play(from, useReadingPosition)
 *  L158-164  LaunchedEffect(listening.chapter?.chapterKey, ownsListening)：朗读翻章 → 宿主跟过去
 *  L166-173  LaunchedEffect(listening.completion)：本章播完 → 请求下一章
 *  L174-183  LaunchedEffect(pendingNext, …)：正文就绪 → continueWith；失败/停播 → finishBook
 *  L184-191  LaunchedEffect(activeParagraph)：把高亮段横向跟到视口里
 *  L275-278  顶栏耳机 / VolumeUp
 *  L337-344  面板
 * ```
 *
 * 三处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`completion` 那条路径天然只对「没有 loader」的播放负责**。`TtsManager.advance()`
 *    （`ttsManager.ts` L1183-1225）只在 `nextChapter === null`（= 本次起播没给 loader）时
 *    才 `completion + 1` 并等外部 `continueWith`；给了 loader 时它自己 await loader，
 *    不会动 completion。所以这条 effect 与 loader 路径**不会**并发抢章，也就无需额外
 *    闸门 —— 唯一要补的是 React 侧的去重（Kotlin 的 `LaunchedEffect(completion)` 只在
 *    值变化时跑，而这里依赖数组会因 `state.chapter` 换引用重跑）。
 * 2. **`pendingNext` 必须在「已经不是本章」时才 `continueWith`**。若拿
 *    `listeningChapter !== null` 就续，切章动画期间的旧章节会被当成新章播出去；
 *    Kotlin 的判据是 `listeningChapter.chapterKey != previous`。
 * 3. **`activeParagraph` 只在「同一章 + 跟随开着 + 自己这本书在播」时非空**。
 *    否则别的书的朗读进度会把本书滚动位置拽走（Kotlin 的
 *    `listening.chapter?.chapterKey == page?.chapter?.id` 就是这道闸）。
 */
export function useOnlineListening(options: OnlineListeningOptions): OnlineListening {
  const {
    bookTitle,
    chapter,
    text,
    managerProp,
    panelProp,
    listeningBookKeyProp,
    prefs,
    continuation,
    hasNextChapter,
    loading,
    error,
    onLoadNext,
    onOpenListeningChapter,
    onSpeedChange,
    onPitchChange,
    scrollRef,
  } = options;

  // `listeningManager: null` 是「明确关闭」；`undefined` 才回落到本地单例。
  const disabled = managerProp === null;
  const fallback = useMemo(
    () => (disabled || managerProp !== undefined ? null : fallbackListening()),
    [disabled, managerProp],
  );
  const manager = managerProp ?? fallback?.manager ?? null;
  const panelManager = useMemo<ListeningPanelManager | null>(() => {
    if (panelProp !== undefined) return panelProp;
    if (manager === null) return null;
    if (fallback !== null && fallback.manager === manager) return fallback.panel;
    // 宿主注入了自己的 `TtsManager`：按同一套适配器现建一份面板接口。
    return createListeningManager({
      manager,
      refreshVoices: async () => {
        await manager.refreshVoices();
      },
    });
  }, [fallback, manager, panelProp]);

  const [state, setState] = useState<ListeningState>(() =>
    manager === null ? createListeningState() : manager.get(),
  );
  const [follow, setFollow] = useState<boolean>(() => manager?.followText ?? true);
  const [showPanel, setShowPanel] = useState(false);
  const [pendingNext, setPendingNext] = useState<string | null>(null);

  // Kotlin L139 `val listening by ttsManager.state.collectAsState()`
  //
  // 与 `ReaderPage` 同款：**只订阅**，初值由 `useState` 的惰性初始化取 `manager.get()`。
  // 在 effect 体里同步 `setState(manager.get())` 会触发级联渲染（`react-hooks/set-state-in-effect`），
  // 而且 `stateFlow.get()` 与订阅回调拿的是同一份快照，重设一次没有语义收益。
  useEffect(() => {
    if (manager === null) return undefined;
    return manager.stateFlow.subscribe(setState);
  }, [manager]);

  const listeningBookKey = listeningBookKeyProp ?? onlineListeningBookKey(bookTitle);
  const ownsListening = state.chapter?.bookKey === listeningBookKey;
  const isListening = ownsListening && (state.playing || state.preparing);
  const speed = prefs?.ttsSpeed ?? 1;
  const pitch = prefs?.ttsPitch ?? 1;

  // Kotlin L142-145
  const listeningChapter = useMemo(
    () =>
      onlineListeningChapter({ listeningBookKey, chapter, text, bookTitle: bookTitle ?? '' }),
    [bookTitle, chapter, listeningBookKey, text],
  );

  // Kotlin L146-148
  const activeParagraph =
    isListening && follow && state.chapter?.chapterKey === chapter?.id ? state.paragraph : null;

  // Kotlin L158-164：朗读自己翻到下一章 → 宿主把阅读器跟过去（横向 follow）。
  const observed = useRef<string | null>(null);
  useEffect(() => {
    const previous = observed.current;
    const next = ownsListening ? (state.chapter?.chapterKey ?? null) : null;
    observed.current = next;
    if (next === null || previous === null) return;
    if (previous !== chapter?.id || next === previous) return;
    // 与 Kotlin `LaunchedEffect` 的提交后时序对齐。
    queueMicrotask(() => {
      onOpenListeningChapter?.(next);
    });
  }, [chapter?.id, onOpenListeningChapter, ownsListening, state.chapter?.chapterKey]);

  // Kotlin L166-173 `LaunchedEffect(listening.completion)`。
  //
  // 为什么这不算「抢独立下载」：`TtsManager.advance()`（ttsManager.ts L1183-1225）只在
  // `nextChapter === null`（= 本次起播没给 loader）时才 `completion + 1` 并等外部
  // `continueWith`；有 loader 时它自己 await loader，**不会**动 completion。所以这条
  // effect 天然只服务于「无 loader」的那条路径，与 loader 路径不会同时抢章。
  //
  // Kotlin 的 `LaunchedEffect(completion)` 只在 completion 变化时跑；React 的依赖数组
  // 会因 `state.chapter` 换引用而重跑，因此用 `handledCompletion` 去重，否则同一章末
  // 会连发多次 `onLoadNext()`。
  const handledCompletion = useRef<number | null>(null);
  useEffect(() => {
    const finished = state.chapter;
    if (finished === null || manager === null) return;
    if (!ownsListening || !manager.awaitingChapter(finished)) return;
    if (handledCompletion.current === state.completion) return;
    handledCompletion.current = state.completion;
    if (finished.chapterKey === chapter?.id && hasNextChapter) {
      // `LaunchedEffect` 在组合提交后才跑；microtask 对齐同一时序，并避开
      // `react-hooks/set-state-in-effect`（与 `ReaderPage` 的续章 effect 同款）。
      queueMicrotask(() => {
        setPendingNext(finished.chapterKey);
      });
      onLoadNext();
      return;
    }
    manager.finishBook();
  }, [
    chapter?.id,
    hasNextChapter,
    manager,
    onLoadNext,
    ownsListening,
    state.chapter,
    state.completion,
  ]);

  // Kotlin L174-183：下一章正文就绪 → 无缝续播；失败 / 停播 → finishBook。
  useEffect(() => {
    if (pendingNext === null || manager === null) return;
    const abandon = (): void => {
      setPendingNext(null);
      if (ownsListening) manager.finishBook();
    };
    if (error !== null || !isListening) {
      abandon();
      return;
    }
    if (loading || listeningChapter === null) return;
    if (listeningChapter.chapterKey === pendingNext) return;
    // 正文已换成新章：接上播放（`continueWith` 自己校验 `waitingForChapter` / bookKey）。
    queueMicrotask(() => {
      setPendingNext(null);
      if (listeningChapter.paragraphs.length === 0) {
        manager.finishBook();
        return;
      }
      void manager.continueWith(listeningChapter, speed, pitch);
    });
  }, [
    error,
    isListening,
    listeningChapter,
    loading,
    manager,
    ownsListening,
    pendingNext,
    pitch,
    speed,
  ]);

  // Kotlin L184-191：把高亮段跟到视口里 —— 已可见就不动，避免逐段抖动。
  //
  // Kotlin 是 `listState.scrollToItem(index + 1)`（一项一段）；这里一个块可能覆盖多个
  // 朗读段，所以按**可见性**判定（`[data-listening='spoken']` 由上面的映射打在块上），
  // 而不是拿下标去找元素 —— 否则多行块里第 2..n 段永远找不到锚点、视口不跟。
  useEffect(() => {
    if (activeParagraph === null) return;
    const el = scrollRef.current;
    if (el === null) return;
    const box = el.getBoundingClientRect();
    const spot = el.querySelector<HTMLElement>("[data-listening='spoken']");
    if (spot === null) return;
    const rect = spot.getBoundingClientRect();
    if (rect.top >= box.top && rect.bottom <= box.bottom) return;
    spot.scrollIntoView({ block: 'center', behavior: 'auto' });
  }, [activeParagraph, scrollRef]);

  // Kotlin L150-156 `play(from, useReadingPosition)`
  const play = useCallback(
    (from: number | null, useReadingPosition = false): void => {
      if (manager === null || listeningChapter === null) return;
      const target = listeningChapter;
      if (target.paragraphs.length === 0) return;
      const existing = ownsListening && !useReadingPosition ? state.chapter : null;
      let start: number | null;
      if (from !== null) start = from;
      else if (useReadingPosition) start = readingParagraphIndex(scrollRef.current);
      else if (existing !== null) start = null;
      else if (manager.savedParagraph(target) !== null) start = null;
      else start = readingParagraphIndex(scrollRef.current);
      void manager.play(target, start, speed, pitch, continuation);
    },
    [continuation, listeningChapter, manager, ownsListening, pitch, scrollRef, speed, state.chapter],
  );

  const openPanel = useCallback((): void => {
    setFollow(manager?.followText ?? true);
    setShowPanel(true);
  }, [manager]);

  return {
    available: !disabled && panelManager !== null,
    manager,
    panelManager,
    state,
    ownsListening,
    isListening,
    chapter: listeningChapter,
    panelState: ownsListening
      ? state
      : { ...state, chapter: null, paragraph: 0, playing: false, preparing: false },
    speed,
    pitch,
    follow,
    activeParagraph,
    showPanel: showPanel && panelManager !== null,
    openPanel,
    closePanel: () => {
      setShowPanel(false);
    },
    setFollow: (next: boolean) => {
      setFollow(next);
      if (manager !== null) persistFollowText(manager, next);
    },
    play: (from: number | null) => {
      play(from);
    },
    playFromReading: () => {
      play(null, true);
    },
    setSpeed: (next: number) => {
      // 面板自己已经 `manager.setSpeech(next, pitch)`（ReaderListeningPanel.tsx L533-534），
      // 这里只负责把新值落盘给宿主（Kotlin 侧是 `prefs` 由面板直接写 `PreferencesManager`）。
      // 再调一次 `setSpeech` 是幂等的，但会掩盖「宿主没接线」的事实，所以只在没有回调时兜底。
      if (onSpeedChange !== undefined) onSpeedChange(next);
      else manager?.setSpeech(next, pitch);
    },
    setPitch: (next: number) => {
      if (onPitchChange !== undefined) onPitchChange(next);
      else manager?.setSpeech(speed, next);
    },
  };
}

/**
 * 起播点：视口顶那一行落在哪个渲染块上，就用该块的**第一个**朗读段下标
 * （Kotlin `getLineForVerticalPosition` + `paragraphAt` 的 DOM 简化版）。
 *
 * `data-listening-index` 每块只标第一个朗读段（一个块可能覆盖多行/多段），所以多行块里
 * 「读到块中部」会被算成块首 —— 与 Kotlin 逐行成段的精度差一个块内偏移，但起播点仍落在
 * 用户正在看的那一块，不会出现整章错位。
 *
 * 找不到任何命中时回落 0 —— Kotlin 的 `?: 0`。
 */
function readingParagraphIndex(container: HTMLDivElement | null): number {
  if (container === null) return 0;
  const nodes = container.querySelectorAll<HTMLElement>('[data-listening-index]');
  if (nodes.length === 0) return 0;
  const box = container.getBoundingClientRect();
  const y = box.top + 1;
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.bottom >= y && rect.top <= y) {
      const raw = Number.parseInt(node.dataset.listeningIndex ?? '0', 10);
      return Number.isFinite(raw) ? Math.max(raw, 0) : 0;
    }
  }
  return 0;
}

/* ══════════════════════════════════════════════════════════════════════════════
   NovelReaderOnlinePage — the routed shell (data source, unchanged from the
   pre-existing page; the reader surface above is the NovelReaderScreen.kt port)
   ══════════════════════════════════════════════════════════════════════════════ */

export function NovelReaderOnlinePage() {
  const setRoute = useAppStore((s) => s.setRoute);
  const platform = useMemo(() => getPlatform(), []);
  const [sources, setSources] = useState<BookSourceConfig[]>(() =>
    parseBookSourceList(DEMO_SOURCE_JSON),
  );
  const [selectedSourceId, setSelectedSourceId] = useState(() => sources[0]?.id ?? '');
  const [keyword, setKeyword] = useState('深夜书屋');
  const [bookTitle, setBookTitle] = useState('');
  const [bookAuthor, setBookAuthor] = useState('');
  const [chapters, setChapters] = useState<OnlineChapter[]>([]);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceInput, setSourceInput] = useState('');
  const [showSourcePanel, setShowSourcePanel] = useState(false);
  const [showSourceDrawer, setShowSourceDrawer] = useState(false);

  const source = useMemo(
    () => sources.find((s) => s.id === selectedSourceId) ?? sources[0] ?? null,
    [selectedSourceId, sources],
  );

  const chapter = chapters[chapterIndex] ?? null;

  const loadSourceText = useCallback(
    async (url: string, headers: Record<string, string>): Promise<string> => {
      if (source === null) throw new Error('未选择书源');
      if (source.id.startsWith('demo-')) return 'demo';
      const http: HttpClient = platform.http;
      const res = await http.request({ url, method: 'GET', headers });
      if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${String(res.status)}`);
      return decodeTextWithCharsetDetection(res.body);
    },
    [platform.http, source],
  );

  const searchAndOpen = useCallback(async () => {
    if (source === null) {
      showToast('请先选择书源');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const headers = parseHeaderJson(source.header);
      if (source.id.startsWith('demo-')) {
        const demo = loadDemoPayload(source.id);
        setBookTitle(demo.book.title);
        setBookAuthor(demo.book.author);
        setChapters(demo.book.chapters);
        setChapterIndex(0);
        const first = demo.book.chapters[0];
        if (first) setText(demo.chapters[first.id]?.content ?? '');
        showToast('已从示例源加载');
        return;
      }
      if (source.searchUrl === undefined) throw new Error('书源缺少 searchUrl');
      const searchUrl = applyTemplate(source.searchUrl, keyword);
      const searchHtml = await loadSourceText(searchUrl, headers);
      const parsedChapters = extractChapters(
        searchHtml,
        source.ruleChapterList ?? '$.data.chapters.*',
        source.ruleChapterUrl ?? 'url',
      );
      setBookTitle(extractWithRule(searchHtml, source.ruleBookName, keyword));
      setBookAuthor(extractWithRule(searchHtml, source.ruleAuthor, ''));
      setChapters(parsedChapters);
      setChapterIndex(0);
      if (parsedChapters.length > 0) {
        const first = parsedChapters[0];
        if (first !== undefined && first.url !== '') {
          const contentHtml = await loadSourceText(first.url, headers);
          setText(
            extractWithRule(contentHtml, source.ruleContent, extractCleanTextFromHtml(contentHtml)),
          );
        } else {
          setText('');
        }
      } else {
        setText('');
        showToast('未解析到章节');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
      showToast(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [keyword, loadSourceText, source]);

  const loadChapter = useCallback(
    async (index: number) => {
      const target = chapters[index];
      if (!target) return;
      setLoading(true);
      setError(null);
      setChapterIndex(index);
      try {
        if (source?.id.startsWith('demo-') === true) {
          const demo = loadDemoPayload(source.id);
          setText(demo.chapters[target.id]?.content ?? '');
          return;
        }
        if (source === null || target.url === '') {
          setText('');
          showToast('该章节缺少 URL');
          return;
        }
        const headers = parseHeaderJson(source.header);
        const html = await loadSourceText(target.url, headers);
        setText(extractWithRule(html, source.ruleContent, extractCleanTextFromHtml(html)));
      } catch (err) {
        setError(err instanceof Error ? err.message : '章节加载失败');
        showToast(err instanceof Error ? err.message : '章节加载失败');
      } finally {
        setLoading(false);
      }
    },
    [chapters, loadSourceText, source],
  );

  useEffect(() => {
    if (source === null) return undefined;
    if (source.id.startsWith('demo-') && chapters.length === 0) {
      const t = setTimeout(() => {
        void searchAndOpen();
      }, 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [chapters.length, searchAndOpen, source]);

  // Kotlin `chapter: ComicChapter?` — the routed shell tracks the lightweight chapter.
  const readerChapter: ComicChapter | null =
    chapter === null
      ? null
      : {
          id: chapter.id,
          title: chapter.title,
          volume: null,
          order: chapterIndex,
          external: false,
          externalUrl: null,
        };

  return (
    <div className="reader-root reader-root--novel-shell">
      {/* NovelReaderScreen.kt port (Kotlin L31-220) — the reader surface. */}
      <NovelReaderScreen
        bookTitle={bookTitle}
        chapter={readerChapter}
        text={text}
        loading={loading}
        error={error}
        hasNextChapter={chapterIndex < chapters.length - 1}
        hasPrevChapter={chapterIndex > 0}
        onBack={() => setRoute('main')}
        onRetry={() => void loadChapter(chapterIndex)}
        onLoadPrev={() => void loadChapter(Math.max(0, chapterIndex - 1))}
        onLoadNext={() => void loadChapter(Math.min(chapters.length - 1, chapterIndex + 1))}
      />

      {/* Source picker drawer (pre-existing shell chrome, not part of
          NovelReaderScreen.kt — kept so the demo/web build can still pick a source). */}
      <button
        type="button"
        className="reader-icon-btn reader-shell-fab"
        onClick={() => setShowSourceDrawer((prev) => !prev)}
        aria-label="在线书源"
      >
        源
      </button>

      {showSourceDrawer ? (
        <div className="reader-shell-drawer">
          <div className="glass-card">
            <p className="source-name" style={{ marginBottom: 8 }}>
              在线书源
            </p>
            <select
              value={selectedSourceId}
              onChange={(event) => setSelectedSourceId(event.target.value)}
              style={{
                width: '100%',
                borderRadius: 12,
                border: '1px solid rgba(232, 201, 122, 0.25)',
                background: 'rgba(24, 25, 28, 0.4)',
                color: 'inherit',
                padding: '10px 12px',
                font: 'inherit',
              }}
              aria-label="选择书源"
            >
              {sources.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="书名 / 关键词"
                style={{
                  flex: 1,
                  borderRadius: 12,
                  border: '1px solid rgba(232, 201, 122, 0.25)',
                  background: 'rgba(24, 25, 28, 0.4)',
                  color: 'inherit',
                  padding: '10px 12px',
                  font: 'inherit',
                }}
                aria-label="搜索关键词"
              />
              <AppButton size="sm" onClick={() => void searchAndOpen()}>
                加载
              </AppButton>
            </div>
            <div className="settings-button-row" style={{ padding: '10px 0 0' }}>
              <AppButton
                size="sm"
                variant="tertiary"
                onClick={() => setShowSourcePanel((prev) => !prev)}
              >
                {showSourcePanel ? '收起源配置' : '导入书源'}
              </AppButton>
            </div>
            {showSourcePanel ? (
              <div style={{ marginTop: 10 }}>
                <textarea
                  value={sourceInput}
                  onChange={(event) => setSourceInput(event.target.value)}
                  placeholder="粘贴 Legado 书源 JSON"
                  style={{
                    width: '100%',
                    minHeight: 90,
                    borderRadius: 12,
                    border: '1px solid rgba(232, 201, 122, 0.25)',
                    background: 'rgba(24, 25, 28, 0.4)',
                    color: 'inherit',
                    padding: 10,
                    font: 'inherit',
                  }}
                  aria-label="书源 JSON"
                />
                <AppButton
                  size="sm"
                  onClick={() => {
                    try {
                      const incoming = parseBookSourceList(sourceInput);
                      setSources((prev) => {
                        const map = new Map(prev.map((s) => [s.id, s]));
                        for (const item of incoming) map.set(item.id, item);
                        return [...map.values()];
                      });
                      setSelectedSourceId(incoming[0]?.id ?? '');
                      showToast(`已导入 ${String(incoming.length)} 个书源`);
                      setSourceInput('');
                      setShowSourcePanel(false);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : '导入失败');
                    }
                  }}
                >
                  导入
                </AppButton>
              </div>
            ) : null}
          </div>

          {bookAuthor !== '' ? (
            <p className="book-author" style={{ marginTop: 0 }}>
              {bookTitle} · {bookAuthor} · {String(chapters.length)} 章
            </p>
          ) : null}

          {chapters.length > 0 ? (
            <div className="glass-card" style={{ marginTop: 16 }}>
              <p className="source-name" style={{ marginBottom: 8 }}>
                章节目录
              </p>
              <div className="chapter-list">
                {chapters.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    className="chapter-item"
                    style={
                      index === chapterIndex
                        ? {
                            borderColor: 'rgba(232, 201, 122, 0.5)',
                            background: 'rgba(232, 201, 122, 0.08)',
                          }
                        : undefined
                    }
                    onClick={() => void loadChapter(index)}
                  >
                    <p className="chapter-item-title">{item.title}</p>
                    <span className="chapter-item-meta">›</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
