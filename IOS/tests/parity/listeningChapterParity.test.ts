/**
 * listeningChapterParity.test.ts —— `data/ListeningChapter.kt`（42 行）→ `src/core/data/listeningChapter.ts`。
 *
 * 批次 8 覆盖的 5 条 named 声明：
 *   L3   `data class SpokenParagraph(text, start, end)`  → `SpokenParagraph`（同名导出）
 *   L25  `private val inlineImage`                      → `LISTENING_INLINE_IMAGE`（**改名**，见下）
 *   L26  `private val paragraphLine`                    → `paragraphLine`（同名导出）
 *   L28  `internal fun spokenParagraphs(content)`        → `spokenParagraphs`
 *   L39  `internal fun formatNovelReadingText`           → `formatNovelReadingText`
 *
 * ⚠️ `inlineImage` 在 iOS 侧不是这个名字：Kotlin 的 `inlineImage` 只被 `spokenParagraphs`
 * 用一次，移植时改成了大写的模块常量 `LISTENING_INLINE_IMAGE`（与 `paragraphLine` 同一个
 * 文件里还有 `LISTENING_PARAGRAPH_LINE`）。所以这里断言的是「Kotlin 声明逐字存在 +
 * 改名的常量语义等价」，不是「iOS 导出了 `inlineImage`」。
 *
 * 断言口径（全部先读 Kotlin 再对 iOS）：
 *   · `SpokenParagraph.end` 是 **range.last + 1**（半开区间），不是 last；
 *   · `spokenParagraphs` 剥掉 `[IMG:…]` 后仍用**原始行**的偏移，空串整段丢弃；
 *   · `paragraphAt` 未命中时 `(-index - 2).coerceAtLeast(0)` = 插入点 − 1，下限 0。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  LISTENING_INLINE_IMAGE,
  LISTENING_PARAGRAPH_LINE,
  createListeningState,
  formatNovelReadingText,
  paragraphAt,
  paragraphLine,
  spokenParagraphs,
  type SpokenParagraph,
} from '@core/data/listeningChapter';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/ListeningChapter.kt'),
  'utf8',
);

describe('ListeningChapter.kt L3：SpokenParagraph 的三字段与半开区间偏移', () => {
  it('Kotlin 是 `data class SpokenParagraph(val text, val start, val end)`', () => {
    expect(KT).toContain('data class SpokenParagraph(val text: String, val start: Int, val end: Int)');
    expect(KT).toContain('internal fun List<SpokenParagraph>.paragraphAt(offset: Int): Int {');
  });

  it('iOS 结构照实：三个只读字段，且来自 spokenParagraphs 的实例是对齐的', () => {
    const content = '第一段\n第二段';
    const [first, second] = spokenParagraphs(content) as [SpokenParagraph, SpokenParagraph];
    expect(Object.keys(first).sort()).toEqual(['end', 'start', 'text']);
    expect(first).toEqual({ text: '第一段', start: 0, end: 3 });
    // 第二段起点 = 第一段 end + 换行符 1 个
    expect(second.start).toBe(first.end + 1);
    expect(second).toEqual({ text: '第二段', start: 4, end: 7 });
  });
});

describe('ListeningChapter.kt L25-26：inlineImage / paragraphLine 两个 Regex', () => {
  it('Kotlin 原文两个正则逐字存在', () => {
    expect(KT).toContain('private val inlineImage = Regex("\\\\[IMG:[^\\\\]]*]")');
    expect(KT).toContain('private val paragraphLine = Regex("[^\\\\r\\\\n]+")');
  });

  it('inlineImage 在 iOS 侧改名为 LISTENING_INLINE_IMAGE，语义等价（剥掉 [IMG:…]）', () => {
    // 同一个正则：\[IMG: 开头、] 结尾、中间不含 ]
    expect(LISTENING_INLINE_IMAGE.source).toBe('\\[IMG:[^\\]]*\\]');
    expect('前[IMG:a.png]后'.replace(LISTENING_INLINE_IMAGE, '')).toBe('前后');
    expect('[IMG:]'.replace(LISTENING_INLINE_IMAGE, '')).toBe('');
    // 没有闭合 `]` 的残片不剥（Kotlin 的 `[^\]]*]` 同样要求闭合）
    expect('[IMG:a'.replace(LISTENING_INLINE_IMAGE, '')).toBe('[IMG:a');
  });

  it('paragraphLine 是 `[^\\r\\n]+`：一行一段，不含换行符本身', () => {
    expect(paragraphLine.source).toBe('[^\\r\\n]+');
    // 不带 g：单次 exec 不会推进 lastIndex（Kotlin 的 Regex 也一样无状态）
    expect(paragraphLine.global).toBe(false);
    const matched = paragraphLine.exec('甲\n乙');
    expect(matched?.[0]).toBe('甲');
    expect(paragraphLine.lastIndex).toBe(0);
    // 共享实例带 g（文档写明 exec() 会推进 lastIndex），所以用前必须归零
    expect(LISTENING_PARAGRAPH_LINE.global).toBe(true);
    expect(LISTENING_PARAGRAPH_LINE.source).toBe('[^\\r\\n]+');
  });
});

describe('ListeningChapter.kt L28-32：spokenParagraphs', () => {
  it('Kotlin 逐字：replace 后 trim，空串丢弃，end = range.last + 1', () => {
    expect(KT).toContain('internal fun spokenParagraphs(content: String): List<SpokenParagraph> =');
    expect(KT).toContain('val speech = inlineImage.replace(line.value, "").trim()');
    expect(KT).toContain('if (speech.isEmpty()) null else SpokenParagraph(speech, line.range.first, line.range.last + 1)');
  });

  it('纯图片行整段丢弃，但后续段落的偏移仍按原始正文计算', () => {
    const content = '甲\n[IMG:a.png]\n乙';
    const paragraphs = spokenParagraphs(content);
    expect(paragraphs.map((p) => p.text)).toEqual(['甲', '乙']);
    // 「乙」在原文里的真实下标是 14（甲=1 + \n + [IMG:a.png]=11 + \n）
    expect(paragraphs[1]?.start).toBe(content.indexOf('乙'));
    expect(paragraphs[1]?.start).toBe(14);
  });

  it('行内图片只从文本里去掉，end 仍按原始行宽（含图片标记）', () => {
    const content = '[IMG:a.png]正文';
    const [only] = spokenParagraphs(content) as [SpokenParagraph];
    expect(only.text).toBe('正文');
    expect(only.start).toBe(0);
    expect(only.end).toBe(content.length);
    expect(only.end - only.start).toBe(13);
  });

  it('CRLF 与行首行尾空白：trim 掉空白，偏移仍指向原始行区间', () => {
    const content = '  甲  \r\n乙';
    const paragraphs = spokenParagraphs(content);
    expect(paragraphs.map((p) => p.text)).toEqual(['甲', '乙']);
    // `[^\r\n]+` 在 `\r` 前停：第一行原文区间 [0,5)，第二行从 7 起
    expect(paragraphs[0]).toEqual({ text: '甲', start: 0, end: 5 });
    expect(paragraphs[1]).toEqual({ text: '乙', start: 7, end: 8 });
    // 空正文 / 只有分隔符 → 空数组
    expect(spokenParagraphs('')).toEqual([]);
    expect(spokenParagraphs('\n\r\n')).toEqual([]);
  });
});

describe('ListeningChapter.kt L34-37：paragraphAt 的二分查找', () => {
  const paragraphs = spokenParagraphs('甲\n乙\n丙');

  it('Kotlin 逐字：binarySearchBy + (-index - 2).coerceAtLeast(0)', () => {
    expect(KT).toContain('val index = binarySearchBy(offset) { it.start }');
    expect(KT).toContain('return if (index >= 0) index else (-index - 2).coerceAtLeast(0)');
  });

  it('命中返回下标', () => {
    expect(paragraphAt(paragraphs, 0)).toBe(0);
    expect(paragraphAt(paragraphs, 2)).toBe(1);
    expect(paragraphAt(paragraphs, 4)).toBe(2);
  });

  it('未命中返回插入点 − 1（前一段），正文开头之前夹到 0', () => {
    // 插入点 1（0 < 1 < 2）→ 1 - 1 = 0
    expect(paragraphAt(paragraphs, 1)).toBe(0);
    // 插入点 2（2 == 第二段 start，命中）已在上一条覆盖；这里取 3 → 插入点 2 → 1
    expect(paragraphAt(paragraphs, 3)).toBe(1);
    // 插入点 0（offset 比第 0 段还小）→ -1 → 夹到 0
    expect(paragraphAt(paragraphs, -100)).toBe(0);
  });

  it('超出末段起点时停在最后一段', () => {
    expect(paragraphAt(paragraphs, 4)).toBe(2);
    expect(paragraphAt(paragraphs, 10_000)).toBe(2);
    // 空列表：插入点 0 → -1 → 夹到 0（与 Kotlin 一致，不会返回 -1）
    expect(paragraphAt([], 42)).toBe(0);
  });
});

describe('ListeningChapter.kt L39-42：formatNovelReadingText', () => {
  it('Kotlin 逐字：isNotBlank 且不以两个全角空格开头才加缩进', () => {
    expect(KT).toContain('internal fun formatNovelReadingText(text: String, indent: Boolean): String =');
    expect(KT).toContain('if (line.isNotBlank() && !line.startsWith("\\u3000\\u3000")) "\\u3000\\u3000" + line else line');
  });

  it('indent = false 原样返回（含首尾空白）', () => {
    expect(formatNovelReadingText('甲\n\n  乙', false)).toBe('甲\n\n  乙');
  });

  it('indent = true：非空行加两个全角空格，空行与已有缩进不加', () => {
    expect(formatNovelReadingText('甲\n\n乙', true)).toBe('\u3000\u3000甲\n\n\u3000\u3000乙');
    // 已经是两个全角空格开头 → 不重复加
    expect(formatNovelReadingText('\u3000\u3000甲', true)).toBe('\u3000\u3000甲');
    // 只加一个全角空格的仍要补到两个（startsWith 判的是完整的两枚 U+3000）
    expect(formatNovelReadingText('\u3000甲', true)).toBe('\u3000\u3000\u3000甲');
    // 纯空白行 isNotBlank() == false → 不加
    expect(formatNovelReadingText('甲\n   \n乙', true)).toBe('\u3000\u3000甲\n   \n\u3000\u3000乙');
  });

  it('ListeningState 的十个字段默认值（Kotlin 具名默认参数，1.6.8 新增 buffering）', () => {
    expect(KT).toContain('data class ListeningState(');
    // `ListeningChapter.kt:23`（1.6.8）`val buffering: String? = null`
    expect(KT).toContain('val buffering: String? = null');
    expect(createListeningState()).toEqual({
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
    });
    expect(createListeningState({ playing: true, paragraph: 3 })).toMatchObject({
      playing: true,
      paragraph: 3,
      finished: false,
    });
    // buffering 可以带一段由 TtsManager 写入的文案
    expect(createListeningState({ buffering: '正在加载下一章' }).buffering).toBe('正在加载下一章');
  });
});
