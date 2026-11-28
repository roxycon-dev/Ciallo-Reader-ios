/**
 * readerImagesInline.test.ts — `src/core/reader/novelInlineImages.ts` ↔ Android
 * `ui/reader/NovelInlineImages.kt` + `ui/ReaderScreen.kt` 的内联插图尺寸链路。
 *
 * 覆盖用户关心的四件事，每条**先读 Kotlin 原文**（`tests/helpers/androidReference()`），
 * 再断言端口的可观察结果 —— 断言的目标值不是手抄的文档，是 Kotlin 源码本身：
 *   ① `<img>` 在正文里如何按列宽定尺寸（`displaySize` 的 `naturalWidthPx` 上限）；
 *   ② 加载占位 / 失败兜底（Kotlin 侧由 `NovelInlineImage` 与调用方块高共同决定，
 *      端口这一层只管「块高度」和「换行」，渲染在 ReaderPage.tsx）；
 *   ③ 相邻 token 强制断行，且**全部**出现位置都断（Kotlin `String.replace` 语义）；
 *   ④ `[IMG:…|w|h]` 的 `w`/`h` 走 Kotlin `toIntOrNull()` 的 Int 边界。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  TOKEN_REGEX,
  displaySize,
  hasImages,
  inlineImageChunkEnd,
  normalizeTokenBreaks,
  splitIntoBlocks,
  stripTokens,
} from '@core/reader/novelInlineImages';

import { androidReference } from '../helpers/androidReference';

const INLINE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/NovelInlineImages.kt'),
  'utf8',
);
const SCREEN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ReaderScreen.kt'),
  'utf8',
);

// ─────────────────────────────────────────────────────────────────────────────
// ① 按列宽定尺寸
// ─────────────────────────────────────────────────────────────────────────────

describe('displaySize —— `<img>` 按列宽等比、小图不放大（NovelInlineImages.kt:320-339）', () => {
  it('Kotlin 原文就是这两行：naturalWidthPx 封顶 + contentWidthPx 收敛', () => {
    expect(INLINE_KT).toContain('val naturalWidthPx = iw * densityScale.coerceIn(0.5f, 4f)');
    expect(INLINE_KT).toContain('var dw = contentWidthPx.coerceAtMost(naturalWidthPx).coerceAtLeast(1f)');
    expect(INLINE_KT).toContain('var dh = dw * ih / iw');
    expect(INLINE_KT).toContain('if (dh > maxHeightPx) {');
    expect(INLINE_KT).toContain('dh = maxHeightPx');
    expect(INLINE_KT).toContain('dw = dh * iw / ih');
  });

  it('大图铺满列宽、小图保持原图宽（列宽 400）', () => {
    // dw = min(400, 800) = 400 ⇒ dh = 400 * 400 / 800
    expect(displaySize(800, 400, 400, 600)).toEqual({ width: 400, height: 200 });
    // 20×20 的装饰小图：dw = min(400, 20) = 20 —— 端口曾在这里拉成整栏宽
    expect(displaySize(20, 20, 400, 600)).toEqual({ width: 20, height: 20 });
    // 100×200：原图宽就是上限
    expect(displaySize(100, 200, 400, 800)).toEqual({ width: 100, height: 200 });
  });

  it('竖版长图按页高等比回缩（dh > maxHeightPx 分支）', () => {
    // 400×1600 进 400×600：dw=400 ⇒ dh=1600 > 600 ⇒ dh=600, dw=600*400/1600
    expect(displaySize(400, 1600, 400, 600)).toEqual({ width: 150, height: 600 });
    // 正好顶到页高时不触发回缩（Kotlin 是严格大于）
    const [block] = splitIntoBlocks('[IMG:/a.png|1600|3200]', 1000, 2000);
    expect(block).toMatchObject({ kind: 'image', widthPx: 1000, heightPx: 2000 });
  });

  it('`densityScale.coerceIn(0.5f, 4f)`：两端夹取，非有限值不特殊处理', () => {
    // 每条都对应 Kotlin 的 `coerceIn`：< 0.5 → 0.5、> 4 → 4、其余原样。
    expect(displaySize(20, 20, 400, 600, 10)).toEqual({ width: 80, height: 80 }); // 20 * 4
    expect(displaySize(20, 20, 400, 600, 0.1)).toEqual({ width: 10, height: 10 }); // 20 * 0.5
    expect(displaySize(20, 20, 400, 600, 2)).toEqual({ width: 40, height: 40 });
    expect(displaySize(20, 20, 400, 600, 1)).toEqual({ width: 20, height: 20 });
    // `Float.POSITIVE_INFINITY.coerceIn(0.5f, 4f)` 在 Kotlin 里是 4f，不是 1f。
    expect(displaySize(20, 20, 400, 600, Number.POSITIVE_INFINITY)).toEqual({ width: 80, height: 80 });
  });

  it('w/h 各自 coerceAtLeast(1)（Kotlin L327-328）', () => {
    expect(displaySize(0, 0, 400, 600)).toEqual({ width: 1, height: 1 });
    expect(displaySize(-5, -5, 400, 600)).toEqual({ width: 1, height: 1 });
  });
});

describe('分页侧如何用这个块高（ReaderScreen.kt:4853-4857 / ReaderPagination.kt:478-486）', () => {
  it('渲染端 Box 是 fillMaxWidth + height(block.heightPx.toDp())，宽度不受 widthPx 影响', () => {
    expect(SCREEN_KT).toContain('.fillMaxWidth()');
    expect(SCREEN_KT).toContain('.height(with(blockDensity) { block.heightPx.toDp() })');
    // `splitIntoBlocks` 传的是同一套 blockDensity.density
    expect(SCREEN_KT).toContain(
      'pageText, contentWidthPx, maxImageHeightPx, blockDensity.density',
    );
  });

  it('splitIntoBlocks 产出的 heightPx 就是渲染高度（不需要再 clamp）', () => {
    // 100×2000 装饰长条进 400 宽列：dw = 100 ⇒ dh = 2000 ⇒ 超页高 800 ⇒ dh=800, dw=40
    const [block] = splitIntoBlocks('[IMG:/a/long.png|100|2000]', 400, 800);
    expect(block).toMatchObject({ kind: 'image', widthPx: 40, heightPx: 800 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ② 相邻 token 断行 —— Kotlin `String.replace` 替换**全部**出现位置
// ─────────────────────────────────────────────────────────────────────────────

describe('normalizeTokenBreaks —— 相邻图强制断行（NovelInlineImages.kt:56-57）', () => {
  it('Kotlin 原文：`text.replace("][IMG:", "]\\n[IMG:")`（CharSequence 版 = replaceAll）', () => {
    expect(INLINE_KT).toContain('fun normalizeTokenBreaks(text: String): String =');
    // Kotlin 源码里是字面量反斜杠 + n，不是真的换行
    expect(INLINE_KT).toContain(String.raw`text.replace("][IMG:", "]\n[IMG:")`);
  });

  it('**每一处** `][IMG:` 都断行，不是只断第一处（JS String.replace 只替换首个）', () => {
    // 三图连排（Kotlin 注释里的「EPUB 彩页常两图连排」场景）
    expect(normalizeTokenBreaks('a[IMG:x|1|2][IMG:y|3|4][IMG:z|5|6]b')).toBe(
      'a[IMG:x|1|2]\n[IMG:y|3|4]\n[IMG:z|5|6]b',
    );
    // 四处连排
    expect(normalizeTokenBreaks('[IMG:a|1|1][IMG:b|1|1][IMG:c|1|1][IMG:d|1|1]')).toBe(
      '[IMG:a|1|1]\n[IMG:b|1|1]\n[IMG:c|1|1]\n[IMG:d|1|1]',
    );
  });

  it('无 token 原样返回；单个 token 前面没有 `][IMG:` 时不改动', () => {
    expect(normalizeTokenBreaks('无图')).toBe('无图');
    expect(normalizeTokenBreaks('前[IMG:a/b.jpg|1|2]后')).toBe('前[IMG:a/b.jpg|1|2]后');
    expect(normalizeTokenBreaks('')).toBe('');
  });

  it('对已断行的文本是幂等的（重复调用不再插入换行）', () => {
    const once = normalizeTokenBreaks('[IMG:a|1|1][IMG:b|1|1]');
    expect(normalizeTokenBreaks(once)).toBe(once);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ③ token 尺寸的 Int 边界（Kotlin `toIntOrNull()`）
// ─────────────────────────────────────────────────────────────────────────────

describe('splitIntoBlocks —— `[IMG:…|w|h]` 的尺寸解析（NovelInlineImages.kt:288-309）', () => {
  it('Kotlin 原文用 `toIntOrNull()?.coerceAtLeast(1) ?: 1`', () => {
    expect(INLINE_KT).toContain('val w = m.groupValues[2].toIntOrNull()?.coerceAtLeast(1) ?: 1');
    expect(INLINE_KT).toContain('val h = m.groupValues[3].toIntOrNull()?.coerceAtLeast(1) ?: 1');
  });

  it('超过 Int.MAX_VALUE 的位数落回 1×1，而不是被 parse 成一个更大的数', () => {
    // Kotlin: "2147483648".toIntOrNull() == null ⇒ 1；`Number.parseInt` 会给出 2147483648。
    const [overflow] = splitIntoBlocks('[IMG:/a.png|2147483648|2147483648]', 400, 600);
    expect(overflow).toMatchObject({ kind: 'image', widthPx: 1, heightPx: 1 });
    // 边界值本身仍是合法 Int
    const [edge] = splitIntoBlocks('[IMG:/a.png|2147483647|2147483647]', 400, 600);
    expect(edge).toMatchObject({ kind: 'image', widthPx: 400, heightPx: 400 });
  });

  it('块 raw 顺序拼接 == 输入（含多 token 与纯文本段）', () => {
    const chunk = '开头[IMG:/x/1.png|100|100]中段[IMG:/y/2.png|200|200]结尾';
    const rebuilt = splitIntoBlocks(chunk, 400, 600)
      .map((block) => (block.kind === 'text' ? block.text : block.raw))
      .join('');
    expect(rebuilt).toBe(chunk);
  });

  it('空输入返回 []（Kotlin 返回一个空 Text 块；端口为了让测量得到 0 而丢弃，见文件头 ADAPTATION）', () => {
    expect(splitIntoBlocks('', 400, 600)).toEqual([]);
    expect(splitIntoBlocks('纯文本', 400, 600)).toEqual([{ kind: 'text', text: '纯文本' }]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ④ token 契约 + 分块不切断 token
// ─────────────────────────────────────────────────────────────────────────────

describe('TOKEN_REGEX / hasImages / stripTokens（NovelInlineImages.kt:46-60）', () => {
  it('正则与 Kotlin 同形：一个路径组 + 两个数字组', () => {
    expect(INLINE_KT).toContain(String.raw`val TOKEN_REGEX = Regex("""\[IMG:([^|\]]+)\|(\d+)\|(\d+)]""")`);
    expect(TOKEN_REGEX.source).toBe(String.raw`\[IMG:([^|\]]+)\|(\d+)\|(\d+)]`);
    const match = new RegExp(TOKEN_REGEX.source).exec('[IMG:epzip:/a/b.epub!OEBPS/x.png|800|1600]');
    expect(match?.[1]).toBe('epzip:/a/b.epub!OEBPS/x.png');
    expect(match?.[2]).toBe('800');
    expect(match?.[3]).toBe('1600');
  });

  it('`hasImages` / `stripTokens` 与 Kotlin 一致', () => {
    expect(INLINE_KT).toContain('fun hasImages(text: String): Boolean = text.contains("[IMG:")');
    expect(INLINE_KT).toContain('fun stripTokens(text: String): String = TOKEN_REGEX.replace(text, "")');
    expect(hasImages('a[IMG:x|1|2]')).toBe(true);
    expect(hasImages('纯文本')).toBe(false);
    expect(stripTokens('a[IMG:/p.png|1|1]b[IMG:/q.png|2|2]c')).toBe('abc');
    // 无 lastIndex 残留：同一串连续两次结果相同
    expect(stripTokens('a[IMG:/p.png|1|1]b')).toBe('ab');
    expect(stripTokens('a[IMG:/p.png|1|1]b')).toBe('ab');
  });

  it('inlineImageChunkEnd 不会在 token 中间切块', () => {
    const chunk = 'x'.repeat(10) + '[IMG:/a/pic.png|800|400]' + 'y'.repeat(10);
    const end = inlineImageChunkEnd(chunk);
    const tokenStart = 10;
    const tokenEnd = tokenStart + '[IMG:/a/pic.png|800|400]'.length;
    // 切点落在 token 内部 → 推到 token 前面
    expect(end(5, tokenStart + 4)).toBe(tokenStart);
    // 切点正好在 token 起点 → 允许（token 整体进下一块）
    expect(end(0, tokenStart)).toBe(tokenStart);
    // 切点在 token 之后 → 原样
    expect(end(0, tokenEnd + 1)).toBe(tokenEnd + 1);
  });
});
