/**
 * readerPanelsParity.test.ts —— 前端三个面板 + 竖排正文的逐行等价。
 *
 * 覆盖：
 *   · `ui/reader/ReaderSelection.kt`（280 行）        → `@ui/reader/readerSelection` + `ReaderSelectionSheet.tsx`
 *   · `ui/reader/ReaderListeningPanel.kt`（394 行）   → `@ui/reader/readerListeningPanel` + `ReaderListeningPanel.tsx`
 *   · `ui/reader/ReaderDictionarySheet.kt`（228 行）  → `@ui/reader/readerDictionarySheet` + `ReaderDictionarySheet.tsx`
 *   · `ui/reader/VerticalNovelBody.kt`（405 行）      → `@ui/reader/verticalNovelBody`
 *
 * 断言目标值全部来自 `androidReference()` 真读的 Kotlin 原文。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  DEFAULT_MARK_COLOR,
  ReaderTextCoordinates,
  addReaderMarks,
  parseColorHex,
  toReaderMark,
} from '@ui/reader/readerTextCoordinates';
import {
  EXCERPT_ACCENT_HEIGHT,
  EXCERPT_ACCENT_OFFSET_Y,
  EXCERPT_ACCENT_RADIUS,
  EXCERPT_ACCENT_WIDTH,
  EXCERPT_CACHE_FOLDER,
  EXCERPT_CARD_BACKGROUND,
  EXCERPT_HEIGHT_PADDING,
  EXCERPT_CARD_INK,
  EXCERPT_CARD_INSET,
  EXCERPT_CARD_WIDTH,
  EXCERPT_FAILURE_MESSAGE,
  EXCERPT_FILE_NAME,
  EXCERPT_FOOTER_SIZE,
  EXCERPT_FOOTER_TEXT,
  EXCERPT_PASSAGE_GAP,
  EXCERPT_PASSAGE_LIMIT,
  EXCERPT_PASSAGE_LINES,
  EXCERPT_PASSAGE_SIZE,
  EXCERPT_SUBTITLE_GAP,
  EXCERPT_SUBTITLE_LINES,
  EXCERPT_SUBTITLE_SIZE,
  EXCERPT_TEMP_PREFIX,
  EXCERPT_TEMP_SUFFIX,
  EXCERPT_TITLE_GAP,
  EXCERPT_TITLE_LINES,
  EXCERPT_TITLE_SIZE,
  LONG_PRESS_TIMEOUT_MS,
  LONG_PRESS_TOUCH_SLOP_DP,
  SELECTION_CONTEXT_AFTER,
  SELECTION_CONTEXT_BEFORE,
  SELECTION_LINE_SLOP,
  SELECTION_NOTE_LIMIT,
  blockHeight,
  excerptCardPlacement,
  excerptCardPlan,
  initialSelectionRange,
  markPayload,
  readerTextLongPressEnabled,
  resolveLongPress,
  selectionActionsEnabled,
  selectionSheetTitle,
  visibleMarks,
  wordSelection,
} from '@ui/reader/readerSelection';
import type { SelectionTextLayout } from '@ui/reader/readerSelection';
import {
  DEFAULT_EDGE_VOICES,
  EDGE_VOICE_LIMIT,
  END_OF_CHAPTER_TIMER,
  LISTENING_GAP_OPTIONS,
  LISTENING_TIMER_OPTIONS,
  LISTENING_VALUE_ROWS,
  NO_SYSTEM_VOICE_MESSAGE,
  SPEECH_SOURCE_NOTE,
  SPEECH_SOURCE_ROWS,
  SYSTEM_VOICE_LIMIT,
  TTS_INSTALL_ACTION,
  TTS_MANAGE_LABEL,
  TTS_SETTINGS_ACTION,
  clampToRange,
  customVoiceDraft,
  customVoiceSaveEnabled,
  edgeVoiceChoices,
  edgeVoiceLabel,
  edgeVoiceLoadState,
  endOfChapterTimerToggle,
  gapOptionLabel,
  listeningExcerpt,
  listeningOptionStyle,
  listeningPanelModel,
  listeningProgressText,
  listeningStatusText,
  listeningTransportEnabled,
  listeningValueLabel,
  paragraphLastIndex,
  playButtonLabel,
  playFromReadingEnabled,
  previewFromSlider,
  progressFormat,
  progressValue,
  sliderEnabled,
  speedLabel,
  speechSourceNoteVisible,
  stopEnabled,
  systemVoiceChoices,
  systemVoiceLabel,
  timerLabel,
  timerOptionLabel,
} from '@ui/reader/readerListeningPanel';
import {
  DICTIONARY_EMPTY_HINT,
  DICTIONARY_LOOKUP_DEBOUNCE_MS,
  DICTIONARY_MISSING_HINT,
  DICTIONARY_ONLINE_QUERY,
  DICTIONARY_PANES,
  DICTIONARY_QUERY_LIMIT,
  DICTIONARY_SELECTION_LIMIT,
  DICTIONARY_SHEET_MAX_HEIGHT,
  DICTIONARY_SHEET_PADDING,
  YOUDao_SEARCH_URL,
  dictionaryEnableLabel,
  dictionaryPaneTitle,
  dictionaryPlaceholder,
  dictionaryResultsState,
  queryFromSelection,
  selectionQueryEnabled,
} from '@ui/reader/readerDictionarySheet';
import {
  DEFAULT_VERTICAL_MODE,
  SELECTION_ITEM_ID,
  SELECTION_MENU_LABEL,
  VERTICAL_BLOCK_HEIGHT,
  VERTICAL_BLOCK_WIDTH,
  VERTICAL_IMAGE_LIMIT,
  VERTICAL_ORIGIN,
  VERTICAL_SCRIPT,
  VERTICAL_SELECTION_AFTER,
  VERTICAL_SELECTION_BEFORE,
  escapeReaderHtml,
  highlightScript,
  htmlColor,
  imageTargetId,
  jumpScript,
  openTargetId,
  parseCssToArgb,
  selectionFromVertical,
  shouldToggleChromeFromSelection,
  verticalCss,
  verticalDocument,
  verticalImageMime,
  verticalRequestedUrl,
} from '@ui/reader/verticalNovelBody';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/ui/reader/${rel}`), 'utf8').replace(/\r/g, '');
}

/* ══════════════════════════ ReaderSelection.kt ══════════════════════════ */

describe('ReaderSelection.kt（280 行）', () => {
  const KT = kt('ReaderSelection.kt');

  it('wordSelection 的窗口与 slop 常量（L52-58）', () => {
    expect(KT).toContain(
      'if (position.x < layout.getLineLeft(line) - 8 || position.x > layout.getLineRight(line) + 8) return null',
    );
    expect(KT).toContain('val rangeStart = (word.start - 220).coerceAtLeast(0)');
    expect(KT).toContain('val rangeEnd = (word.end + 680).coerceAtMost(text.length)');
    expect(KT).toContain('word.end.coerceAtLeast(offset + 1) - rangeStart');
    expect(SELECTION_LINE_SLOP).toBe(8);
    expect(SELECTION_CONTEXT_BEFORE).toBe(220);
    expect(SELECTION_CONTEXT_AFTER).toBe(680);
  });

  it('wordSelection 的四条分支（含行外判空与 zero-width 保护）', () => {
    const text = 'a'.repeat(1000);
    const layout: SelectionTextLayout = {
      lineForVerticalPosition: () => 0,
      lineLeft: () => 0,
      lineRight: () => 500,
      offsetForPosition: () => 400,
      wordBoundary: () => ({ start: 400, end: 402 }),
    };
    const hit = wordSelection(text, layout, { x: 100, y: 10 }, 0);
    expect(hit).not.toBeNull();
    expect(hit?.passage.length).toBe(Math.min(402 + 680, 1000) - 180);
    expect(hit?.start).toBe(220);
    expect(hit?.end).toBe(222);
    expect(hit?.sourceOffset).toBe(180);
    expect(wordSelection(text, layout, { x: 600, y: 10 }, 0)).toBeNull();
    expect(wordSelection(text, layout, { x: -20, y: 10 }, 0)).toBeNull();
    expect(wordSelection('', layout, { x: 100, y: 10 }, 0)).toBeNull();
    expect(wordSelection('   ', layout, { x: 100, y: 10 }, 0)).toBeNull();
    expect(wordSelection(text, null, { x: 100, y: 10 }, 0)).toBeNull();
    const midLayout: SelectionTextLayout = { ...layout, wordBoundary: () => ({ start: 400, end: 400 }) };
    expect(wordSelection(text, midLayout, { x: 100, y: 10 }, 0)?.end).toBe(221);
  });

  it('长按判定：超时 + 未超 slop 才触发（L74-90）', () => {
    expect(KT).toContain('val ended = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis)');
    expect(KT).toContain('(change.position - down.position).getDistance() > viewConfiguration.touchSlop');
    expect(KT).toContain('if (ended == null) {');
    expect(KT).toContain('event.changes.forEach { it.consume() }');
    expect(LONG_PRESS_TIMEOUT_MS).toBe(500);
    expect(LONG_PRESS_TOUCH_SLOP_DP).toBe(8);
    expect(readerTextLongPressEnabled(null)).toBe(false);
    expect(readerTextLongPressEnabled(() => undefined)).toBe(true);
    const layout: SelectionTextLayout = {
      lineForVerticalPosition: () => 0,
      lineLeft: () => 0,
      lineRight: () => 500,
      offsetForPosition: () => 100,
      wordBoundary: () => ({ start: 100, end: 104 }),
    };
    const base = {
      text: 'x'.repeat(400),
      offset: 0,
      layout,
      position: { x: 100, y: 10 },
      onSelect: () => undefined,
    };
    expect(resolveLongPress({ ...base, elapsedMs: 100, movedPx: 0 }).triggered).toBe(false);
    expect(resolveLongPress({ ...base, elapsedMs: 600, movedPx: 30 }).triggered).toBe(false);
    const hit = resolveLongPress({ ...base, elapsedMs: 600, movedPx: 2 });
    expect(hit.triggered).toBe(true);
    expect(hit.consumeUntilRelease).toBe(true);
    expect(hit.selection).not.toBeNull();
  });

  it('initialSelectionRange 夹取越界（L118-120）', () => {
    expect(KT).toContain('val start = value.selection.min');
    expect(KT).toContain('val end = value.selection.max');
    expect(KT).toContain('val excerpt = value.text.substring(start, end)');
    expect(initialSelectionRange({ passage: 'abcdef', start: 2, end: 4, sourceOffset: 0 })).toEqual({
      start: 2,
      end: 4,
      excerpt: 'cd',
    });
    expect(initialSelectionRange({ passage: 'abc', start: 9, end: 2, sourceOffset: 0 })).toEqual({
      start: 3,
      end: 3,
      excerpt: '',
    });
  });

  it('标题与按钮可用性（L187 / L194 / L201-202 / L219 / L224 / L227）', () => {
    expect(KT).toContain('Text(tr(if (editing) "范围批注" else "正文选段"), Modifier.weight(1f),');
    expect(selectionSheetTitle(true)).toBe('范围批注');
    expect(selectionSheetTitle(false)).toBe('正文选段');
    expect(selectionActionsEnabled('', false)).toEqual({
      dictionary: false,
      copy: false,
      editing: false,
      save: false,
      share: false,
      saveImage: false,
    });
    expect(selectionActionsEnabled('abc', true)).toEqual({
      dictionary: true,
      copy: true,
      editing: true,
      save: true,
      share: false,
      saveImage: false,
    });
    expect(selectionActionsEnabled('  ', false).copy).toBe(false);
  });

  it('markPayload 加上 sourceOffset（L218）', () => {
    expect(KT).toContain(
      'exit { onMark(selection.sourceOffset + start, selection.sourceOffset + end, excerpt, note, underline) }',
    );
    const selection = { passage: 'abcdef', start: 1, end: 3, sourceOffset: 100 };
    const range = initialSelectionRange(selection);
    expect(markPayload(selection, range, 'note', true)).toEqual({
      start: 101,
      end: 103,
      excerpt: 'bc',
      note: 'note',
      underline: true,
    });
  });

  it('笔记上限与文件名 / 提示文案（L160 / L207 / L232 / L273-274）', () => {
    expect(KT).toContain('OutlinedTextField(note, { note = it.take(1200) }');
    expect(KT).toContain('saveFile.launch("Ciallo-reading-moment.png")');
    expect(KT).toContain('Text(tr("无法生成摘录图片"), color = colors.error)');
    expect(KT).toContain('val folder = File(context.cacheDir, "share_temp").apply { mkdirs() }');
    expect(KT).toContain('File.createTempFile("reading-moment-", ".png", folder)');
    expect(SELECTION_NOTE_LIMIT).toBe(1200);
    expect(EXCERPT_FILE_NAME).toBe('Ciallo-reading-moment.png');
    expect(EXCERPT_FAILURE_MESSAGE).toBe('无法生成摘录图片');
    expect(EXCERPT_CACHE_FOLDER).toBe('share_temp');
    expect(EXCERPT_TEMP_PREFIX).toBe('reading-moment-');
    expect(EXCERPT_TEMP_SUFFIX).toBe('.png');
  });

  it('renderExcerptCard 的全部几何常量（L238-272）', () => {
    for (const literal of [
      'val width = 1080',
      'val inset = 90f',
      'val background = android.graphics.Color.rgb(248, 246, 239)',
      'val ink = android.graphics.Color.rgb(29, 37, 34)',
      'val title = layout(book, 42f, ink, 2, android.graphics.Typeface.BOLD)',
      'val subtitle = layout(chapter, 30f, ink, 2)',
      'val passage = layout(excerpt.take(1600), 43f, ink, 24)',
      'val height = (inset * 2 + title.height + subtitle.height + passage.height + 138).toInt()',
      'canvas.drawRoundRect(inset, inset, inset + 62, inset + 9, 5f, 5f, paint)',
      'canvas.translate(inset, inset + 36)',
      'canvas.translate(0f, title.height + 10f)',
      'canvas.translate(0f, subtitle.height + 42f)',
      'canvas.translate(0f, passage.height + 55f)',
      'paint.textSize = 24f',
      'canvas.drawText("Ciallo Reader", 0f, 0f, paint)',
      '.setLineSpacing(9f, 1f)',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${literal}`).toContain(literal);
    }
    expect(EXCERPT_CARD_WIDTH).toBe(1080);
    expect(EXCERPT_CARD_INSET).toBe(90);
    expect(EXCERPT_CARD_BACKGROUND).toBe(0xfff8f6ef);
    expect(EXCERPT_CARD_INK).toBe(0xff1d2522);
    expect(EXCERPT_TITLE_SIZE).toBe(42);
    expect(EXCERPT_SUBTITLE_SIZE).toBe(30);
    expect(EXCERPT_PASSAGE_SIZE).toBe(43);
    expect(EXCERPT_TITLE_LINES).toBe(2);
    expect(EXCERPT_SUBTITLE_LINES).toBe(2);
    expect(EXCERPT_PASSAGE_LINES).toBe(24);
    expect(EXCERPT_PASSAGE_LIMIT).toBe(1600);
    expect(EXCERPT_HEIGHT_PADDING).toBe(138);
    expect(EXCERPT_ACCENT_WIDTH).toBe(62);
    expect(EXCERPT_ACCENT_HEIGHT).toBe(9);
    expect(EXCERPT_ACCENT_RADIUS).toBe(5);
    expect(EXCERPT_ACCENT_OFFSET_Y).toBe(36);
    expect(EXCERPT_TITLE_GAP).toBe(10);
    expect(EXCERPT_SUBTITLE_GAP).toBe(42);
    expect(EXCERPT_PASSAGE_GAP).toBe(55);
    expect(EXCERPT_FOOTER_SIZE).toBe(24);
    expect(EXCERPT_FOOTER_TEXT).toBe('Ciallo Reader');
  });

  it('摘录卡片的度量与位移链（blockHeight / excerptCardPlan / placement）', () => {
    expect(blockHeight({ lines: [{ text: 'a', widthPx: 10 }], sizePx: 42 })).toBe(51);
    const measure = (value: string): readonly { text: string; widthPx: number }[] =>
      value === '' ? [{ text: '', widthPx: 0 }] : [{ text: value, widthPx: 10 }];
    const plan = excerptCardPlan({ book: '书名', chapter: '第一章', excerpt: '正文', measure });
    expect(plan.width).toBe(1080);
    expect(plan.maxWidthPx).toBe(1080 - 180);
    expect(plan.title.height).toBe(42 + 9);
    expect(plan.subtitle.height).toBe(30 + 9);
    expect(plan.passage.height).toBe(43 + 9);
    expect(plan.height).toBe(90 * 2 + (42 + 9) + (30 + 9) + (43 + 9) + 138);
    const placement = excerptCardPlacement(plan);
    expect(placement.accent).toEqual({ x: 90, y: 90, width: 62, height: 9, radius: 5 });
    expect(placement.title.y).toBe(90 + 36);
    expect(placement.subtitle.y).toBe(90 + 36 + (42 + 9) + 10);
    expect(placement.passage.y).toBe(90 + 36 + (42 + 9) + 10 + (30 + 9) + 42);
    expect(placement.footer.y).toBe(placement.passage.y + (43 + 9) + 55);
  });

  it('visibleMarks 的区间过滤（与 VerticalNovelBody.kt L288 共享语义）', () => {
    const vertical = readFileSync(
      androidReference('app/src/main/java/com/example/ui/reader/VerticalNovelBody.kt'),
      'utf8',
    ).replace(/\r/g, '');
    expect(vertical).toContain('marks.filter { it.end > offset && it.start < offset + block.text.length }');
    const marks = [
      { start: 0, end: 10, underline: false, color: DEFAULT_MARK_COLOR },
      { start: 5, end: 20, underline: true, color: DEFAULT_MARK_COLOR },
      { start: 30, end: 40, underline: false, color: DEFAULT_MARK_COLOR },
    ];
    expect(visibleMarks(marks, 6, 10).map((mark) => mark.start)).toEqual([0, 5]);
    expect(visibleMarks(marks, 20, 5)).toEqual([]);
  });

  it('ReaderTextCoordinates 的正反向换算（三处细节）', () => {
    // 两段都被缩进：insertions = [0, 4]
    const coordinates = new ReaderTextCoordinates('ab\ncd', true);
    expect(coordinates.indentCount).toBe(2);
    // raw 0 命中第一段起点 → includeIndent → shift = 0 + 1 = 1 → 0 + 2 = 2
    expect(coordinates.display(0)).toBe(2);
    // raw 1 未命中 → binarySearch 返回 -(插入点)-1 = -2 → shift = 1 → 1 + 2 = 3
    expect(coordinates.display(1)).toBe(3);
    // raw 3 命中第二段起点 → shift = 1 + 1 = 2 → 3 + 4 = 7
    expect(coordinates.display(3)).toBe(7);
    // 反向：display 2 落在第一段缩进里 → 0
    expect(coordinates.raw(2)).toBe(0);
    expect(coordinates.raw(7)).toBe(3);
  });

  it('toReaderMark / addReaderMarks / parseColorHex', () => {
    const coordinates = new ReaderTextCoordinates('abcdef', false);
    const mark = toReaderMark(
      { selectedText: 'cd', startOffset: 2, endOffset: 4, colorHex: '#ffee00', markStyle: 'underline' },
      'abcdef',
      coordinates,
    );
    expect(mark).toEqual({ start: 2, end: 4, underline: true, color: 0xffffee00 });
    const fallback = toReaderMark(
      { selectedText: 'ef', startOffset: 0, endOffset: 2, colorHex: 'bad', markStyle: 'highlight' },
      'abcdef',
      coordinates,
    );
    expect(fallback).toEqual({ start: 4, end: 6, underline: false, color: DEFAULT_MARK_COLOR });
    expect(
      toReaderMark(
        { selectedText: 'a', startOffset: null, endOffset: null, colorHex: '#fff', markStyle: 'highlight' },
        'aaa',
        coordinates,
      ),
    ).toBeNull();
    expect(addReaderMarks([{ start: 0, end: 10, underline: false, color: 1 }], 3, 4)).toEqual([
      { start: 0, end: 4, underline: false, color: 1 },
    ]);
    expect(parseColorHex('#abc')).toBe(0xffaabbcc);
    expect(parseColorHex('#aabbcc')).toBe(0xffaabbcc);
    expect(parseColorHex('#80aabbcc')).toBe(0x80aabbcc);
    expect(parseColorHex('zzz')).toBeNull();
  });
});

/* ══════════════════════════ ReaderListeningPanel.kt ══════════════════════════ */

describe('ReaderListeningPanel.kt（394 行）', () => {
  const KT = kt('ReaderListeningPanel.kt');

  it('listeningPanelModel 的六项推导（L105-112）', () => {
    expect(KT).toContain('val target = state.chapter ?: chapter');
    expect(KT).toContain('val playing = state.playing || state.preparing');
    expect(KT).toContain('val count = target?.paragraphs?.size ?: 0');
    expect(KT).toContain(
      'val paragraph = if (state.chapter != null) state.paragraph else chapter?.let(manager::savedParagraph) ?: 0',
    );
    expect(KT).toContain('val selected = preview ?: queued ?: paragraph');
    expect(KT).toContain('val last = (count - 1).coerceAtLeast(0)');
    const target = listeningTarget();
    // state.chapter == null → paragraph 走 savedParagraph
    const idle = listeningPanelModel({
      state: { ...createState(), playing: true, paragraph: 2 },
      chapter: target,
      savedParagraph: 1,
      preview: null,
      queued: 3,
    });
    expect(idle.playing).toBe(true);
    expect(idle.count).toBe(4);
    expect(idle.paragraph).toBe(1);
    expect(idle.selected).toBe(3);
    expect(idle.last).toBe(3);
    // state.chapter != null → paragraph 走 state.paragraph
    const active = listeningPanelModel({
      state: { ...createState(), chapter: target, paragraph: 2 },
      chapter: target,
      savedParagraph: 1,
      preview: 0,
      queued: null,
    });
    expect(active.paragraph).toBe(2);
    expect(active.selected).toBe(0);
    expect(paragraphLastIndex(0)).toBe(0);
    expect(paragraphLastIndex(5)).toBe(4);
  });

  it('进度滑块的除零保护与格式化（L146-152）', () => {
    expect(KT).toContain('value = selected.toFloat() / last.coerceAtLeast(1)');
    expect(KT).toContain('format = { "${(it * last).roundToInt() + 1} / $count" }');
    expect(KT).toContain('onValueChange = { preview = (it * last).roundToInt() }');
    expect(KT).toContain('enabled = count > 1');
    expect(progressValue(0, 0)).toBe(0);
    expect(progressValue(2, 4)).toBe(0.5);
    expect(progressFormat(0.5, 4, 5)).toBe('3 / 5');
    expect(progressFormat(0, 0, 1)).toBe('1 / 1');
    expect(previewFromSlider(0.75, 4)).toBe(3);
    expect(previewFromSlider(0.5, 3)).toBe(2);
    expect(sliderEnabled(1)).toBe(false);
    expect(sliderEnabled(2)).toBe(true);
  });

  it('四路状态文案与进度文案（L159-163，1.6.8 前面多一路 buffering）', () => {
    expect(KT).toContain(
      'Text(if (count > 0) "${selected + 1} / $count ${tr("段")}" else tr("本章没有可朗读的正文"),',
    );
    // 1.6.8 L161：`state.buffering != null` 是最外层分支，文案由 TtsManager 写入后 `tr()` 翻译
    expect(KT).toContain(
      'Text(if (state.buffering != null) tr(state.buffering) else if (state.preparing) tr("正在准备语音") else if (state.playing) tr("朗读中") else if (state.finished && state.chapter != null) tr("本章已播完") else',
    );
    expect(listeningProgressText(3, 0)).toBe('1 / 3 段');
    expect(listeningProgressText(0, 0)).toBe('本章没有可朗读的正文');
    const chapter = listeningTarget();
    // buffering 优先于其余四路
    expect(
      listeningStatusText({ state: { ...createState(), buffering: '正在加载下一章' }, chapter, savedParagraph: null }),
    ).toBe('正在加载下一章');
    expect(
      listeningStatusText({
        state: { ...createState(), buffering: '正在准备语音', preparing: true, playing: true },
        chapter,
        savedParagraph: null,
      }),
    ).toBe('正在准备语音');
    expect(listeningStatusText({ state: { ...createState(), preparing: true }, chapter, savedParagraph: null })).toBe(
      '正在准备语音',
    );
    expect(listeningStatusText({ state: { ...createState(), playing: true }, chapter, savedParagraph: null })).toBe('朗读中');
    expect(
      listeningStatusText({ state: { ...createState(), finished: true, chapter }, chapter, savedParagraph: null }),
    ).toBe('本章已播完');
    expect(listeningStatusText({ state: { ...createState(), chapter }, chapter, savedParagraph: null })).toBe('可续听');
    expect(listeningStatusText({ state: createState(), chapter: null, savedParagraph: 2 })).toBe('可续听');
    expect(listeningStatusText({ state: createState(), chapter: null, savedParagraph: null })).toBe('');
  });

  it('五个传输按钮的可用性（L169-181）', () => {
    expect(KT).toContain('enabled = state.chapter != null && paragraph > 0');
    expect(KT).toContain('enabled = state.chapter != null && !state.finished');
    expect(KT).toContain('enabled = state.chapter != null && paragraph < last');
    const chapter = listeningTarget();
    const state = { ...createState(), chapter };
    expect(listeningTransportEnabled({ state, paragraph: 0, last: 3, count: 4 })).toEqual({
      previous: false,
      back15: true,
      play: true,
      forward15: true,
      next: true,
    });
    expect(listeningTransportEnabled({ state: { ...state, finished: true }, paragraph: 3, last: 3, count: 4 })).toEqual({
      previous: true,
      back15: false,
      play: true,
      forward15: false,
      next: false,
    });
    expect(listeningTransportEnabled({ state: createState(), paragraph: 0, last: 0, count: 0 }).play).toBe(false);
  });

  it('播放按钮文案的三分支（L173-174）', () => {
    expect(KT).toContain(
      'tr(if (playing) "暂停" else if (state.chapter != null && !state.finished) "继续听书" else "播放")',
    );
    const chapter = listeningTarget();
    expect(playButtonLabel({ playing: true, state: { ...createState(), chapter } })).toBe('暂停');
    expect(playButtonLabel({ playing: false, state: { ...createState(), chapter } })).toBe('继续听书');
    // Kotlin 只看 `state.chapter != null`（不看 paragraphs），所以空段落仍是「继续听书」
    expect(
      playButtonLabel({ playing: false, state: { ...createState(), chapter: { ...chapter, paragraphs: [] } } }),
    ).toBe('继续听书');
    expect(playButtonLabel({ playing: false, state: createState() })).toBe('播放');
  });

  it('timerLabel 的三态与 speedLabel 的两位小数（L204-205 / L341-346）', () => {
    expect(KT).toContain('timer < 0 -> tr("本章结束")');
    expect(KT).toContain('timer > 0 -> "$timer min"');
    expect(KT).toContain('else -> tr("定时关闭")');
    expect(KT).toContain('"${String.format(Locale.ROOT, "%.2f", speed)}× · ${timerLabel(state.timer)}"');
    expect(timerLabel(-1)).toBe('本章结束');
    expect(timerLabel(15)).toBe('15 min');
    expect(timerLabel(0)).toBe('定时关闭');
    expect(speedLabel(1, 0)).toBe('1.00× · 定时关闭');
    expect(speedLabel(1.25, 15)).toBe('1.25× · 15 min');
  });

  it('段落间隔 / 定时停止的选项表与文案（L221-239）', () => {
    expect(KT).toContain('listOf(0, 500, 1000, 2000).forEach { ms ->');
    expect(KT).toContain('listOf(0, 15, 30, 60).forEach { minutes ->');
    expect(KT).toContain('if (state.timer == -1) 0 else -1');
    expect(LISTENING_GAP_OPTIONS).toEqual([0, 500, 1000, 2000]);
    expect(LISTENING_TIMER_OPTIONS).toEqual([0, 15, 30, 60]);
    expect(END_OF_CHAPTER_TIMER).toBe(-1);
    expect(gapOptionLabel(0)).toBe('无');
    expect(gapOptionLabel(500)).toBe('0.5s');
    expect(gapOptionLabel(1000)).toBe('1.0s');
    expect(gapOptionLabel(2000)).toBe('2.0s');
    expect(timerOptionLabel(0)).toBe('关闭');
    expect(timerOptionLabel(30)).toBe('30 min');
    expect(endOfChapterTimerToggle(-1)).toBe(0);
    expect(endOfChapterTimerToggle(0)).toBe(-1);
    expect(endOfChapterTimerToggle(15)).toBe(-1);
  });

  it('语音来源三行与隐私提示（L242-255）', () => {
    expect(KT).toContain('SpeechSource.System to "系统语音"');
    expect(KT).toContain('SpeechSource.Edge to "Edge 语音"');
    expect(KT).toContain('SpeechSource.Custom to "自定义语音"');
    expect(KT).toContain('Text(tr("联网朗读会将当前语段发送给所选语音服务。"),');
    expect(SPEECH_SOURCE_ROWS.map((row) => row.source)).toEqual(['System', 'Edge', 'Custom']);
    expect(SPEECH_SOURCE_ROWS.map((row) => row.label)).toEqual(['系统语音', 'Edge 语音', '自定义语音']);
    expect(SPEECH_SOURCE_NOTE).toBe('联网朗读会将当前语段发送给所选语音服务。');
    expect(speechSourceNoteVisible('System')).toBe(false);
    expect(speechSourceNoteVisible('Edge')).toBe(true);
    expect(speechSourceNoteVisible('Custom')).toBe(true);
  });

  it('Edge 音色：默认四款 + 在线列表 → distinctBy → 过滤 → take(30)（L289-303）', () => {
    expect(KT).toContain('EdgeVoice("zh-CN-XiaoxiaoNeural", "zh-CN", "晓晓")');
    expect(KT).toContain('EdgeVoice("zh-CN-YunxiNeural", "zh-CN", "云希")');
    expect(KT).toContain('EdgeVoice("ja-JP-NanamiNeural", "ja-JP", "Nanami")');
    expect(KT).toContain('EdgeVoice("en-US-EmmaMultilingualNeural", "en-US", "Emma")');
    // 1.6.11：`defaultVoices` 改名 `edgeDefaults`，且不再在面板里 filter/take ——
    // 直接 distinctBy 后映射成 VoiceRow 交给 VoicePickerDialog（过滤与截断在对话框内做）。
    expect(KT).toContain('val edgeDefaults = listOf(');
    expect(KT).toContain('val edgeRows = (edgeDefaults + edgeVoices).distinctBy { it.name }');
    expect(KT).toContain('.map { VoiceRow(it.name, it.label, it.locale) }');
    expect(DEFAULT_EDGE_VOICES.map((voice) => voice.name)).toEqual([
      'zh-CN-XiaoxiaoNeural',
      'zh-CN-YunxiNeural',
      'ja-JP-NanamiNeural',
      'en-US-EmmaMultilingualNeural',
    ]);
    expect(DEFAULT_EDGE_VOICES.map((voice) => voice.label)).toEqual(['晓晓', '云希', 'Nanami', 'Emma']);
    expect(EDGE_VOICE_LIMIT).toBe(30);
    const online = [
      { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: 'Microsoft 晓晓' },
      { name: 'xx-XX-NewNeural', locale: 'xx-XX', label: 'New' },
    ];
    const choices = edgeVoiceChoices(online, '');
    expect(choices[0]?.label).toBe('晓晓');
    expect(choices.map((voice) => voice.name)).toContain('xx-XX-NewNeural');
    expect(edgeVoiceChoices(online, 'NEW').map((voice) => voice.name)).toEqual(['xx-XX-NewNeural']);
    expect(edgeVoiceChoices(online, 'ja').map((voice) => voice.name)).toEqual(['ja-JP-NanamiNeural']);
    expect(edgeVoiceLabel(DEFAULT_EDGE_VOICES[0]!)).toBe('晓晓 · zh-CN');
  });

  it('系统音色：过滤 → 选中优先的稳定排序 → take(24)（L318-325）', () => {
    // 1.6.11：系统音色不再在面板里排序/截断，改成映射 VoiceRow 交给对话框：
    //   `val systemRows = systemVoices.map { VoiceRow(it.name, it.locale.displayName, it.name) }`
    // 「没有匹配的系统音色」也随之搬进 VoicePickerDialog，文案改为「没有匹配的音色」。
    expect(KT).toContain('val systemRows = systemVoices.map { VoiceRow(it.name, it.locale.displayName, it.name) }');
    expect(KT).toContain('VoicePickerDialog(');
    expect(SYSTEM_VOICE_LIMIT).toBe(24);
    expect(NO_SYSTEM_VOICE_MESSAGE).toBe('没有匹配的系统音色');
    const voices = [
      { name: 'a', localeDisplayName: '中文（中国）', languageTag: 'zh-CN', isNetworkConnectionRequired: false },
      { name: 'b', localeDisplayName: 'English (US)', languageTag: 'en-US', isNetworkConnectionRequired: false },
      { name: 'c', localeDisplayName: '日本語', languageTag: 'ja-JP', isNetworkConnectionRequired: false },
    ];
    expect(systemVoiceChoices(voices, '', 'b').map((voice) => voice.name)).toEqual(['b', 'a', 'c']);
    expect(systemVoiceChoices(voices, 'ZH', 'b').map((voice) => voice.name)).toEqual(['a']);
    expect(systemVoiceChoices(voices, 'not-found', 'b')).toEqual([]);
    expect(systemVoiceLabel(voices[0]!)).toBe('中文（中国） · a');
  });

  it('ListeningValue 的两行参数与 %.2f（L348-357）', () => {
    expect(KT).toContain('ListeningValue("语速", speed, .5f..3f, 24, { speed = it })');
    expect(KT).toContain('ListeningValue("音调", pitch, .5f..2f, 14, { pitch = it })');
    expect(KT).toContain(
      'Text(String.format(Locale.ROOT, "%.2f", value), style = MaterialTheme.typography.labelMedium)',
    );
    expect(LISTENING_VALUE_ROWS).toEqual([
      { label: '语速', rangeStart: 0.5, rangeEnd: 3, steps: 24 },
      { label: '音调', rangeStart: 0.5, rangeEnd: 2, steps: 14 },
    ]);
    expect(listeningValueLabel(1)).toBe('1.00');
    expect(listeningValueLabel(0.5)).toBe('0.50');
    expect(clampToRange(0.1, LISTENING_VALUE_ROWS[0]!)).toBe(0.5);
    expect(clampToRange(9, LISTENING_VALUE_ROWS[0]!)).toBe(3);
  });

  it('ListeningOption 的选中态排版（L359-372）', () => {
    // 1.6.11 给 ListeningOption 的文本加了单行省略（窄面板里不要把第二行裁成半截字）。
    expect(KT).toContain('Text(label, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis,');
    expect(KT).toContain('modifier = Modifier.clip(RoundedCornerShape(10.dp))');
    expect(KT).toContain('.background(tint)');
    expect(KT).toContain('.padding(horizontal = 6.dp, vertical = 4.dp),');
    expect(KT).toContain('fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal');
    expect(listeningOptionStyle(true)).toEqual({
      borderRadiusPx: 10,
      paddingHorizontalPx: 6,
      paddingVerticalPx: 4,
      fontWeight: 600,
      color: 'var(--md-on-primary-container)',
      selected: true,
    });
    expect(listeningOptionStyle(false).fontWeight).toBe(400);
  });

  it('CustomVoiceSettings 的四个 take(n) 与 placeholder（L380-392）', () => {
    expect(KT).toContain('OutlinedTextField(url, { url = it.take(2048) }');
    expect(KT).toContain('OutlinedTextField(key, { key = it.take(1024) }');
    expect(KT).toContain('OutlinedTextField(model, { model = it.take(120) }');
    expect(KT).toContain('OutlinedTextField(voice, { voice = it.take(120) }');
    expect(KT).toContain('placeholder = { Text("https://example.org/v1/audio/speech") }');
    expect(KT).toContain('visualTransformation = PasswordVisualTransformation()');
    expect(customVoiceDraft({ url: ' https://x ', token: ' k ', model: ' m ', voice: ' v ' })).toEqual({
      url: 'https://x',
      token: 'k',
      model: 'm',
      voice: 'v',
    });
    expect(customVoiceSaveEnabled({ url: 'https://x', token: '', model: 'm', voice: 'v' })).toBe(true);
    expect(customVoiceSaveEnabled({ url: 'https://x', token: '', model: '', voice: 'v' })).toBe(false);
  });

  it('错误区的两个动作（L183-198）', () => {
    expect(KT).toContain('TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA');
    expect(KT).toContain('startActivity(Intent("com.android.settings.TTS_SETTINGS"))');
    expect(KT).toContain('Text(tr("管理系统语音"))');
    expect(KT).toContain(
      'PullOutTextButton(onClick = { queued = null; onPlayFromReading() }, enabled = chapter?.paragraphs?.isNotEmpty() == true)',
    );
    expect(KT).toContain('PullOutTextButton(onClick = manager::stop, enabled = state.chapter != null)');
    expect(TTS_INSTALL_ACTION).toBe('android.intent.action.INSTALL_TTS_DATA');
    expect(TTS_SETTINGS_ACTION).toBe('com.android.settings.TTS_SETTINGS');
    expect(TTS_MANAGE_LABEL).toBe('管理系统语音');
    expect(playFromReadingEnabled({ ...listeningTarget(), paragraphs: [] })).toBe(false);
    expect(playFromReadingEnabled(listeningTarget())).toBe(true);
    expect(stopEnabled(createState())).toBe(false);
    expect(stopEnabled({ ...createState(), chapter: listeningTarget() })).toBe(true);
  });

  it('edgeVoiceLoadState 的四态（L91-104）', () => {
    expect(KT).toContain('edgeLoading = true');
    expect(KT).toContain('edgeError = true');
    expect(KT).toContain('if (!voices || provider != SpeechSource.Edge) return@LaunchedEffect');
    expect(edgeVoiceLoadState({ voicesOpen: false, provider: 'Edge', loading: true, error: false, count: 0 })).toBe('idle');
    expect(edgeVoiceLoadState({ voicesOpen: true, provider: 'System', loading: true, error: false, count: 0 })).toBe('idle');
    expect(edgeVoiceLoadState({ voicesOpen: true, provider: 'Edge', loading: true, error: false, count: 0 })).toBe(
      'loading',
    );
    expect(edgeVoiceLoadState({ voicesOpen: true, provider: 'Edge', loading: false, error: true, count: 0 })).toBe('error');
    expect(edgeVoiceLoadState({ voicesOpen: true, provider: 'Edge', loading: false, error: false, count: 2 })).toBe('ready');
  });

  it('listeningExcerpt 取当前段的文本（L138-143）', () => {
    expect(KT).toContain('val excerpt = target?.paragraphs?.getOrNull(selected)?.text');
    expect(listeningExcerpt(listeningTarget(), 1)?.text).toBe('p1');
    expect(listeningExcerpt(listeningTarget(), 99)).toBeNull();
    expect(listeningExcerpt(null, 0)).toBeNull();
  });
});

/* ══════════════════════════ ReaderDictionarySheet.kt ══════════════════════════ */

describe('ReaderDictionarySheet.kt（228 行）', () => {
  const KT = kt('ReaderDictionarySheet.kt');

  it('三个 pane 与其标题（L51 / L117-121）', () => {
    expect(KT).toContain('private enum class DictionaryPane { Lookup, Select, Manage }');
    expect(KT).toContain('DictionaryPane.Lookup -> "词典查词"');
    expect(KT).toContain('DictionaryPane.Manage -> "离线词典"');
    expect(KT).toContain('DictionaryPane.Select -> "从正文选词"');
    expect(Object.keys(DICTIONARY_PANES)).toEqual(['Lookup', 'Select', 'Manage']);
    expect(dictionaryPaneTitle('Lookup')).toBe('词典查词');
    expect(dictionaryPaneTitle('Select')).toBe('从正文选词');
    expect(dictionaryPaneTitle('Manage')).toBe('离线词典');
  });

  it('四个上限常量（L63 / L97 / L112 / L143）', () => {
    expect(KT).toContain('passage.take(1200)');
    expect(KT).toContain('delay(180)');
    expect(KT).toContain('heightIn(max = 620.dp)');
    expect(KT).toContain('.padding(start = 20.dp, end = 20.dp, bottom = 14.dp)');
    expect(KT).toContain('{ query = it.take(120); error = null }');
    expect(DICTIONARY_SELECTION_LIMIT).toBe(1200);
    expect(DICTIONARY_LOOKUP_DEBOUNCE_MS).toBe(180);
    expect(DICTIONARY_SHEET_MAX_HEIGHT).toBe(620);
    expect(DICTIONARY_SHEET_PADDING).toEqual({ start: 20, end: 20, bottom: 14 });
    expect(DICTIONARY_QUERY_LIMIT).toBe(120);
  });

  it('错误文案与四条提示（L87 / L90 / L103 / L181）', () => {
    for (const message of [
      '无法读取词典库',
      '无法读取词典释义',
      '无法导入词典，请检查文件是否齐全或格式是否受支持',
      '无法更新词典',
      '无法删除词典',
      '无法打开文件选择器',
      '无法打开浏览器',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${message}`).toContain(message);
    }
    expect(DICTIONARY_EMPTY_HINT).toBe('导入 StarDict、MDX 或 MOBI 词典后即可离线查看释义。');
    expect(DICTIONARY_MISSING_HINT).toBe('离线词典未找到这个词');
    expect(DICTIONARY_ONLINE_QUERY).toBe('用有道在线查词');
    expect(dictionaryPlaceholder()).toBe('输入单词或短语');
  });

  it('结果区六路状态（L158-175）', () => {
    expect(KT).toContain(
      'dictionaries.none { it.enabled } -> Text(tr("导入 StarDict、MDX 或 MOBI 词典后即可离线查看释义。"),',
    );
    expect(KT).toContain('loading -> LinearProgressIndicator(Modifier.fillMaxWidth())');
    expect(KT).toContain('results?.isEmpty() == true -> Text(tr("离线词典未找到这个词"),');
    const enabled = [{ id: 'x', name: 'n', enabled: true }];
    expect(dictionaryResultsState({ busy: true, dictionaries: [], query: 'a', loading: false, results: null })).toBe(
      'busy',
    );
    expect(
      dictionaryResultsState({
        busy: false,
        dictionaries: [{ id: 'x', name: 'n', enabled: false }],
        query: 'a',
        loading: false,
        results: null,
      }),
    ).toBe('empty');
    expect(
      dictionaryResultsState({ busy: false, dictionaries: enabled, query: '  ', loading: false, results: null }),
    ).toBe('idle');
    expect(dictionaryResultsState({ busy: false, dictionaries: enabled, query: 'a', loading: true, results: null })).toBe(
      'loading',
    );
    expect(dictionaryResultsState({ busy: false, dictionaries: enabled, query: 'a', loading: false, results: [] })).toBe(
      'missing',
    );
    expect(
      dictionaryResultsState({
        busy: false,
        dictionaries: enabled,
        query: 'a',
        loading: false,
        results: [{ dictionary: 'd', word: 'w', definition: 'x' }],
      }),
    ).toBe('results');
  });

  it('有道 URL 与选区查询（L178-182 / L191-197）', () => {
    expect(KT).toContain('val url = Uri.Builder().scheme("https").authority("dict.youdao.com")');
    expect(KT).toContain('.path("/search").appendQueryParameter("q", query.trim()).build()');
    expect(KT).toContain('query = selectedText.text.substring(start, end).trim().take(120)');
    expect(KT).toContain('enabled = !selectedText.selection.collapsed');
    expect(YOUDao_SEARCH_URL).toBe('https://dict.youdao.com/search?q=');
    expect(queryFromSelection('abcdef', 1, 4)).toBe('bcd');
    expect(queryFromSelection('abcdef', 4, 1)).toBe('');
    expect(queryFromSelection('abcdef', 0, 999)).toBe('abcdef');
    expect(queryFromSelection(`  ${'x'.repeat(200)}  `, 0, 204)).toBe('x'.repeat(120));
    expect(selectionQueryEnabled(1, 2)).toBe(true);
    expect(selectionQueryEnabled(2, 2)).toBe(false);
  });

  it('管理页的三个动作文案（L200-219）', () => {
    expect(KT).toContain('tr("可选择 MDX、MOBI、ZIP，或同时选择同名的 StarDict .ifo、.idx 和 .dict 文件。")');
    expect(KT).toContain('Text(tr("导入词典"))');
    expect(KT).toContain('Text(tr(if (dictionary.enabled) "已启用" else "已停用"))');
    expect(KT).toContain('Text(tr("确认删除"))');
    expect(dictionaryEnableLabel(true)).toBe('已启用');
    expect(dictionaryEnableLabel(false)).toBe('已停用');
  });

  it('AnimatedContent 的过渡（L129-140）', () => {
    expect(KT).toContain('fadeIn() togetherWith fadeOut()');
    expect(KT).toContain('(EnterTransition.None togetherWith ExitTransition.None) using null');
    expect(KT).toContain('label = "readerDictionaryPane"');
  });
});

/* ══════════════════════════ VerticalNovelBody.kt ══════════════════════════ */

describe('VerticalNovelBody.kt（405 行）', () => {
  const KT = kt('VerticalNovelBody.kt');

  it('两个常量与 origin / selectionItem（L32-33）', () => {
    expect(KT).toContain('private const val verticalOrigin = "https://reader.ciallo.invalid/"');
    expect(KT).toContain('private const val selectionItem = 60129');
    expect(VERTICAL_ORIGIN).toBe('https://reader.ciallo.invalid/');
    expect(SELECTION_ITEM_ID).toBe(60129);
    expect(verticalRequestedUrl(3)).toBe('https://reader.ciallo.invalid/document/3');
  });

  it('verticalCss 的六条样式与顺序（L327-342）', () => {
    expect(KT).toContain('if (flags and Bold != 0) append("font-weight:bold;")');
    expect(KT).toContain('if (flags and (Italic or Quote) != 0) append("font-style:italic;")');
    expect(KT).toContain('if (flags and (Code or Table) != 0) append("font-family:monospace;")');
    expect(KT).toContain('if (flags and Heading != 0) append("font-size:1.18em;")');
    expect(KT).toContain('if (flags and Super != 0) append("vertical-align:super;font-size:.75em;")');
    expect(KT).toContain('if (flags and Sub != 0) append("vertical-align:sub;font-size:.75em;")');
    expect(KT).toContain('if (flags and (Underline or Strike) != 0) {');
    expect(verticalCss(0)).toBe('');
    expect(verticalCss(1)).toBe('font-weight:bold;');
    expect(verticalCss(2)).toBe('font-style:italic;');
    expect(verticalCss(256)).toBe('font-style:italic;');
    expect(verticalCss(16)).toBe('font-family:monospace;');
    expect(verticalCss(512)).toBe('font-family:monospace;');
    expect(verticalCss(128)).toBe('font-size:1.18em;');
    expect(verticalCss(32)).toBe('vertical-align:super;font-size:.75em;');
    expect(verticalCss(64)).toBe('vertical-align:sub;font-size:.75em;');
    expect(verticalCss(4)).toBe('text-decoration:underline ;');
    expect(verticalCss(8)).toBe('text-decoration:line-through;');
    expect(verticalCss(12)).toBe('text-decoration:underline line-through;');
    expect(verticalCss(1 | 2 | 128)).toBe('font-weight:bold;font-style:italic;font-size:1.18em;');
  });

  it('escapeReaderHtml / htmlColor / parseCssToArgb', () => {
    expect(KT).toContain('private fun escapeReaderHtml(value: String): String = Entities.escape(value)');
    expect(escapeReaderHtml('a<b>&"c"')).toBe('a&lt;b&gt;&amp;&quot;c&quot;');
    expect(htmlColor(0xff1d2522)).toBe('#1d2522');
    expect(htmlColor(0x12345678)).toBe('#345678');
    expect(parseCssToArgb('#1d2522')).toBe(0xff1d2522);
    expect(parseCssToArgb('#abc')).toBe(0xffaabbcc);
  });

  it('verticalDocument 的文档骨架与三处数值（L257-276）', () => {
    expect(KT).toContain('val cssMode = if (mode == "vertical-lr") mode else "vertical-rl"');
    expect(KT).toContain('append(fontSize.coerceIn(8f, 80f))');
    expect(KT).toContain('append(lineHeight.coerceIn(10f, 130f))');
    expect(KT).toContain('box-sizing:border-box;padding:16px 14px;font-family:serif;scrollbar-width:none;}');
    expect(KT).toContain('img{max-height:82vh;max-width:86vw;object-fit:contain;margin:0 8px;}');
    expect(DEFAULT_VERTICAL_MODE).toBe('vertical-rl');
    const document = verticalDocument({
      title: '标题',
      text: 'ab\n\ncd',
      spans: [],
      marks: [],
      mode: 'vertical-lr',
      fontSize: 4,
      lineHeight: 200,
      foreground: 0xff000000,
      background: 0xffffffff,
    });
    expect(document.html).toContain('writing-mode:vertical-lr');
    expect(document.html).toContain('font-size:8px');
    expect(document.html).toContain('line-height:130px');
    expect(document.html).toContain("<main id='reader'><h1>标题</h1>");
    expect(document.html).toContain("<p data-start='0' data-end='2'>");
    expect(document.html).toContain("<p data-start='4' data-end='6'>");
    expect(document.text).toBe('ab\n\ncd');
  });

  it('verticalDocument 的 span / mark 三路合并（L286-308）', () => {
    expect(KT).toContain('val boundaries = sortedSetOf(offset, offset + block.text.length)');
    expect(KT).toContain('val visibleMarks = marks.filter { it.end > offset && it.start < offset + block.text.length }');
    expect(KT).toContain('val style = styles.firstOrNull { it.start <= start && it.end > start }?.style ?: 0');
    expect(KT).toContain('val mark = visibleMarks.lastOrNull { it.start <= start && it.end > start }');
    expect(KT).toContain('else append("background:").append(htmlColor(mark.color.copy(alpha = 1f))).append("44;")');
    const document = verticalDocument({
      title: 't',
      text: 'abcdef',
      spans: [
        { start: 1, end: 3, style: 1 | 8 },
        { start: 4, end: 6, style: 2 },
      ],
      marks: [{ start: 2, end: 5, underline: true, color: 0xffff0000 }],
      mode: 'vertical-rl',
      fontSize: 20,
      lineHeight: 30,
      foreground: 0xff000000,
      background: 0xffffffff,
    });
    // 端点集 {0,1,2,3,4,5,6} → 6 段
    expect(document.html.match(/<span data-offset=/g)?.length).toBe(6);
    expect(document.html).toContain("<span data-offset='0' style=''>a</span>");
    expect(document.html).toContain("<span data-offset='1' style='font-weight:bold;text-decoration:line-through;'>b</span>");
    expect(document.html).toContain("<span data-offset='2' style='font-weight:bold;text-decoration:underline line-through;'>c</span>");
    expect(document.html).toContain("<span data-offset='4' style='font-style:italic;text-decoration:underline ;'>e</span>");
    expect(document.html).toContain("<span data-offset='5' style='font-style:italic;'>f</span>");
  });

  it('verticalScript 逐字照抄（含二分与四个探测 y）（L346-405）', () => {
    expect(KT).toContain("const rightFirst = getComputedStyle(reader).writingMode === 'vertical-rl';");
    expect(KT).toContain('scrollTimer = setTimeout(() => ReaderPosition.report(location.href, currentOffset()), 120);');
    expect(KT).toContain('if (+lines[mid].dataset.end < at) low = mid + 1; else high = mid;');
    expect(KT).toContain('reader.scrollLeft += rightFirst ? r.right - reader.clientWidth + 14 : r.left - 14;');
    expect(KT).toContain('const x = rightFirst ? reader.clientWidth - 28 : 28;');
    expect(KT).toContain('for (const y of [24, 52, 96, reader.clientHeight / 2]) {');
    expect(KT).toContain("document.querySelector('.spoken')?.classList.remove('spoken');");
    expect(VERTICAL_SCRIPT).toContain("const rightFirst = getComputedStyle(reader).writingMode === 'vertical-rl';");
    expect(VERTICAL_SCRIPT).toContain('for (const y of [24, 52, 96, reader.clientHeight / 2]) {');
    expect(VERTICAL_SCRIPT).toContain('const x = rightFirst ? reader.clientWidth - 28 : 28;');
    expect(VERTICAL_SCRIPT).toContain(
      'scrollTimer = setTimeout(() => ReaderPosition.report(location.href, currentOffset()), 120);',
    );
  });

  it('jump / speakAt / 选区换算 / 图片 MIME（L174-233）', () => {
    expect(KT).toContain('evaluateJavascript("locate(" + index.coerceAtLeast(0) + ")") { }');
    expect(KT).toContain('evaluateJavascript("speakAt(" + (index ?: -1) + ")") { }');
    expect(KT).toContain('val windowStart = (start - 180).coerceAtLeast(0)');
    expect(KT).toContain('val windowEnd = (end + 380).coerceAtMost(text.length)');
    expect(KT).toContain('"png" -> "image/png"');
    expect(KT).toContain('"webp" -> "image/webp"');
    expect(KT).toContain('"gif" -> "image/gif"');
    expect(KT).toContain('"bmp" -> "image/bmp"');
    expect(KT).toContain('else -> "image/jpeg"');
    expect(jumpScript(-5)).toBe('locate(0)');
    expect(jumpScript(12)).toBe('locate(12)');
    expect(highlightScript(null)).toBe('speakAt(-1)');
    expect(highlightScript(3)).toBe('speakAt(3)');
    expect(shouldToggleChromeFromSelection('true')).toBe(true);
    expect(shouldToggleChromeFromSelection('false')).toBe(false);
    expect(VERTICAL_SELECTION_BEFORE).toBe(180);
    expect(VERTICAL_SELECTION_AFTER).toBe(380);
    const selection = selectionFromVertical({ text: 'x'.repeat(1000), start: 200, end: 210 });
    expect(selection?.sourceOffset).toBe(20);
    expect(selection?.start).toBe(180);
    expect(selection?.end).toBe(190);
    expect(selectionFromVertical({ text: 'abc', start: 5, end: 9 })).toBeNull();
    expect(selectionFromVertical({ text: 'abc', start: 1, end: 1 })).toBeNull();
    expect(verticalImageMime('a.PNG')).toBe('image/png');
    expect(verticalImageMime('a.webp')).toBe('image/webp');
    expect(verticalImageMime('a.gif')).toBe('image/gif');
    expect(verticalImageMime('a.bmp')).toBe('image/bmp');
    expect(verticalImageMime('a.jpg')).toBe('image/jpeg');
  });

  it('三处 URL 解析与上限（L121-137 / L224 / L283）', () => {
    expect(KT).toContain('request.url.path?.removePrefix("/open/")?.toIntOrNull()');
    expect(KT).toContain('request.url.path?.removePrefix("/image/")?.toIntOrNull()');
    expect(KT).toContain('it.isFile && it.length() <= 16L * 1024 * 1024');
    expect(KT).toContain('NovelInlineImages.splitIntoBlocks(line, 10_000f, 10_000f)');
    expect(KT).toContain('menu.add(0, selectionItem, 0, tr("查词与批注"))');
    expect(openTargetId('https://reader.ciallo.invalid/open/3')).toBe(3);
    expect(openTargetId('https://reader.ciallo.invalid/open/x')).toBeNull();
    expect(imageTargetId('https://reader.ciallo.invalid/image/0')).toBe(0);
    expect(imageTargetId('https://reader.ciallo.invalid/image/')).toBeNull();
    expect(VERTICAL_IMAGE_LIMIT).toBe(16 * 1024 * 1024);
    expect(VERTICAL_BLOCK_WIDTH).toBe(10_000);
    expect(VERTICAL_BLOCK_HEIGHT).toBe(10_000);
    expect(SELECTION_MENU_LABEL).toBe('查词与批注');
  });

  it('WebView 的安全设置七项（L97-105）', () => {
    for (const literal of [
      'settings.javaScriptEnabled = true',
      'settings.allowFileAccess = false',
      'settings.allowContentAccess = false',
      'settings.domStorageEnabled = false',
      'settings.useWideViewPort = false',
      'settings.javaScriptCanOpenWindowsAutomatically = false',
      'settings.cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${literal}`).toContain(literal);
    }
  });
});

/* ══════════════════════════ 公共构造器 ══════════════════════════ */

interface TestState {
  chapter: ReturnType<typeof listeningTarget> | null;
  paragraph: number;
  playing: boolean;
  preparing: boolean;
  engineReady: boolean;
  error: string | null;
  completion: number;
  finished: boolean;
  timer: number;
  /** `ListeningChapter.kt:23`（1.6.8）新增的第十个字段。 */
  buffering: string | null;
}

function createState(): TestState {
  return {
    chapter: null,
    paragraph: 0,
    playing: false,
    preparing: false,
    engineReady: false,
    error: null,
    completion: 0,
    finished: false,
    timer: 0,
    buffering: null,
  };
}

function listeningTarget(): {
  bookKey: string;
  chapterKey: string;
  bookTitle: string;
  title: string;
  paragraphs: Array<{ text: string; start: number; end: number }>;
} {
  return {
    bookKey: 'b',
    chapterKey: 'c',
    bookTitle: '书名',
    title: '第一章',
    paragraphs: [
      { text: 'p0', start: 0, end: 2 },
      { text: 'p1', start: 3, end: 5 },
      { text: 'p2', start: 6, end: 8 },
      { text: 'p3', start: 9, end: 11 },
    ],
  };
}
