/**
 * 在线阅读器的「一个正文块」—— `NovelReaderScreen.kt:433-448` 里那段
 * `Text(buildAnnotatedString { … addReaderMarks(marks, offset, length) … }, modifier = …readerTextLongPress(paragraph.text, offset, …))`
 * 的 DOM 等价物。
 *
 * 只服务 `NovelReaderOnlinePage.tsx` 这一个挂载面（`OnlineReaderRoute` 的
 * `textMode` 分支），所以刻意**不**做成通用组件：
 *
 *   · 线上正文的坐标系是「**章节原文**偏移」，块内文本是 `\n\n` 切分后 `trim()` 的
 *     结果（与 `spokenParagraphs` 的逐行切分不同粒度）。`offset` 由页面按
 *     `text.indexOf(block, cursor)` 顺序推出，这里直接按线性关系换算块内偏移。
 *   · 标记只在「原文偏移 + 原文切片仍一致」时才算数（`visibleOnlineMarks`），
 *     章节内容变了就把旧划线整体跳过，而不是画到别的字上。
 *   · 朗读高亮仍挂在块根节点（`data-listening='spoken'`），沿用
 *     `reader.css` 与 `useOnlineListening` 的视口跟随契约；划线/下划线只在其内部
 *     的 `<span>` 上用 `background-color` / `text-decoration`，两层互不覆盖
 *     （与 `ReaderPage.readerTextRuns` 的叠放顺序一致）。
 */
import { useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { addReaderMarks, type ReaderMark } from './readerTextCoordinates';
import type { ReaderTextSelection } from './readerSelection';
import { useReaderTextLongPress } from './useReaderTextLongPress';
import type { OnlineNovelMark } from './onlineNovelMarks';

/**
 * `NovelReaderScreen.kt:132-136` 的 `visibleMarks`：
 * `start >= 0 && end <= text.length && start < end && text.regionMatches(start, it.text, 0, it.text.length)`。
 *
 * `startsWith` 就是 Kotlin `regionMatches(start, text, 0, len)` 的等价物 —— 越界时
 * 返回 false（不会抛错），因此「保存后章节被换掉」的旧记录会被整条滤掉。
 */
export function visibleOnlineMarks(
  marks: readonly OnlineNovelMark[],
  text: string,
): OnlineNovelMark[] {
  return marks.filter(
    (item) =>
      item.mark.start >= 0 &&
      item.mark.end <= text.length &&
      item.mark.start < item.mark.end &&
      text.startsWith(item.text, item.mark.start),
  );
}

/**
 * 每个渲染块（`\n\n` 切分 + `trim`）在**章节原文**里的起点。
 *
 * 顺序 `indexOf(block, cursor)`：同一段文本重复出现时会依次向后命中，不会全部锚到
 * 第一处。找不到（正文被上游改写过）时回落到当前游标，块内偏移仍单调递增。
 */
export function onlineParagraphOffsets(
  text: string,
  paragraphs: readonly string[],
): number[] {
  const out: number[] = [];
  let cursor = 0;
  for (const paragraph of paragraphs) {
    const found = text.indexOf(paragraph, cursor);
    const start = found >= 0 ? found : cursor;
    out.push(start);
    cursor = start + paragraph.length;
  }
  return out;
}

/** Kotlin `Color(0xff71ccba).copy(alpha = .30f)` —— `addReaderMarks` 的高亮底色。 */
function markFill(color: number): string {
  const alpha = ((color >>> 24) & 0xff) / 255;
  const r = (color >>> 16) & 0xff;
  const g = (color >>> 8) & 0xff;
  const b = color & 0xff;
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(
    Math.round(alpha * 0.3 * 1000) / 1000,
  )})`;
}

interface MarkRun {
  readonly from: number;
  readonly to: number;
  readonly underline: boolean;
  readonly fill: string | null;
}

/**
 * 块内按「划线边界」切段。Kotlin 的 `AnnotatedString` 按 span 叠加，DOM 侧必须自己
 * 把区间拆开，否则同一段文字没法同时表达「有划线」与「无划线」。
 *
 * 交叉区间按 `addReaderMarks` 的原顺序取第一个「非下划线」底色，与
 * `ReaderPage.readerTextRuns` 的取舍一致（后写的不覆盖先写的）。
 */
function markRuns(text: string, marks: readonly ReaderMark[], offset: number): MarkRun[] {
  const clipped = addReaderMarks(marks, offset, text.length);
  if (clipped.length === 0) {
    return [{ from: 0, to: text.length, underline: false, fill: null }];
  }
  const stops = [...new Set([0, text.length, ...clipped.flatMap((m) => [m.start, m.end])])]
    .filter((point) => point >= 0 && point <= text.length)
    .sort((a, b) => a - b);
  const out: MarkRun[] = [];
  for (let i = 0; i < stops.length - 1; i += 1) {
    const from = stops[i] as number;
    const to = stops[i + 1] as number;
    if (to <= from) continue;
    const covering = clipped.filter((mark) => mark.start <= from && mark.end > from);
    const fill = covering.find((mark) => !mark.underline);
    out.push({
      from,
      to,
      underline: covering.some((mark) => mark.underline),
      fill: fill === undefined ? null : markFill(fill.color),
    });
  }
  return out;
}

export interface OnlineNovelParagraphProps {
  /** 这一块的显示文本（`\n\n` 切分 + `trim` 后）。 */
  readonly text: string;
  /** 这一块在**章节原文**里的起点（`readerTextLongPress` 的 `offset` 实参）。 */
  readonly offset: number;
  /** 本章全部划线（原文坐标；越界的由 `addReaderMarks` 裁掉）。 */
  readonly marks: readonly ReaderMark[];
  /** 本块第一个朗读段下标（`data-listening-index`，TTS 起播点反推用）。 */
  readonly anchorIndex: number | undefined;
  /** 当前朗读段是否落在本块内。 */
  readonly listening: boolean;
  /** Kotlin `onSelect`；`null` 时不挂手势（等于 Kotlin 的 `if (onSelect == null) return this`）。 */
  readonly onSelect: ((selection: ReaderTextSelection) => void) | null;
}

/**
 * 一个可长按选段的正文块。**必须**是独立组件：`useReaderTextLongPress` 是 hook，
 * 不能写在 `paragraphs.map(...)` 循环体里。
 */
export function OnlineNovelParagraph(props: OnlineNovelParagraphProps): ReactNode {
  const { text, offset, marks, anchorIndex, listening, onSelect } = props;
  const handlers = useReaderTextLongPress({ text, offset, onSelect });
  const runs = useMemo(() => markRuns(text, marks, offset), [marks, offset, text]);

  const style: CSSProperties = {
    fontSize: 'inherit',
    lineHeight: 1.75,
    color: 'rgba(24, 25, 28, 0.9)',
  };

  return (
    <p
      className="reader-paragraph"
      style={style}
      {...(anchorIndex === undefined ? {} : { 'data-listening-index': anchorIndex })}
      {...(listening ? { 'data-listening': 'spoken' } : {})}
      {...handlers}
    >
      {runs.map((run) => {
        const decorated = run.underline || run.fill !== null;
        return (
          <span
            key={run.from}
            {...(decorated
              ? {
                  'data-reader-mark': run.underline ? 'underline' : 'highlight',
                  'data-reader-mark-start': offset + run.from,
                }
              : {})}
            style={{
              ...(run.fill === null ? {} : { backgroundColor: run.fill }),
              ...(run.underline ? { textDecoration: 'underline' } : {}),
            }}
          >
            {text.slice(run.from, run.to)}
          </span>
        );
      })}
    </p>
  );
}
