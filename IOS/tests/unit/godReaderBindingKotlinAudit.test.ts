/**
 * godReaderBindingKotlinAudit.test.ts —— 逐行复核 `@core/god/godReaderBinding` 的**绑定半边**
 * 与 Android `god/GodReaderBinding.kt`（183 行）+ `god/GodMomentSheet.kt` 的表单判定。
 *
 * 本文件只钉四件事（都是 `godReaderBinding.ts` 里此前与 Kotlin 不一致、或没有用例覆盖的点）：
 *
 *   ① 已有神回**打开时默认落在哪一页**（`GodReaderBinding.kt` L45）；
 *   ② 来源不是 `CoverSource.ComicPage` 时页号怎么退化（`as?` 的语义）；
 *   ③ `coverRetry` 的**自增 / 归零**规则（`GodMomentSheet.kt` L287 + L492-496）——
 *      是 `++` 而不是「置 1」，且换来源归零；
 *   ④ 「什么都不改就关 / 就存」时**入库字节是否一字不差**
 *      （`GodMomentSheet.kt` L261-272 初值 + L346-355 dirty + L382-383 保存）。
 *
 * Kotlin 一律经 `tests/helpers/androidReference()` 读取（固定快照，缺则回退同级
 * 只读仓库），保证断言锚在真实行号上而不是本文件的记忆。
 *
 * 只读源：`novel-reader/app/src/main/java/com/example/god/`
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  createGodMomentRequest,
  godBindingLoadKey,
  godBindingOpenEdit,
  godSheetInitialCoverTag,
  godSheetIsDirty,
  godSheetNormalizedCropTag,
  godSheetPickPage,
  godSheetShouldRetryCover,
  type GodMomentRequest,
} from '@core/god/godReaderBinding';
import {
  DEFAULT_CROP_PARAMS,
  cropParamsToTag,
  parseCoverSource,
  parseCropParams,
  type CoverSource,
  type GodMoment,
} from '@core/god/godTypes';

import { androidReference } from '../helpers/androidReference';

const read = (rel: string): string => readFileSync(androidReference(rel), 'utf8');

const KT_BINDING = read('app/src/main/java/com/example/god/GodReaderBinding.kt');
const KT_SHEET = read('app/src/main/java/com/example/god/GodMomentSheet.kt');
const KT_MODELS = read('app/src/main/java/com/example/god/GodMomentModels.kt');

/** 取 Kotlin 源码里某一行（1 起），断言失败时能直接看到原文。 */
const ktLine = (src: string, line: number): string => src.split(/\r?\n/)[line - 1] ?? '';

function moment(overrides: Partial<GodMoment> = {}): GodMoment {
  return {
    id: 1,
    contentType: 'comic',
    bookId: 'local_1',
    chapterId: 'c120',
    bookTitle: '诡秘之主',
    chapterTitle: '第一百二十章',
    chapterNumber: 120,
    title: '克莱恩成神之夜',
    titleIsCustom: true,
    rating: 5,
    note: '',
    coverPath: null,
    coverSource: 'page|3|abc',
    cropParams: '1.0,0.0,0.0,0.0,0.0,0.0,1.0,1.0',
    createdAt: 1_000,
    updatedAt: 2_000,
    ...overrides,
  };
}

const toTag = (source: CoverSource): string => {
  if (source.kind === 'comicPage') return `page|${source.pageIndex}|${source.pageId}`;
  if (source.kind === 'album') return `album|${source.uri}`;
  return `novel|${source.chapterId}|${source.start}|${source.end}`;
};

const comicPageTag = (pageIndex: number): string =>
  toTag({ kind: 'comicPage', pageIndex, pageId: '' });

const request = (init: Partial<GodMomentRequest> = {}): GodMomentRequest =>
  createGodMomentRequest({ bookId: 'local_1', chapterId: 'c120', bookTitle: '诡秘之主', ...init });

/* ══════════════ ① 已有神回打开时落在哪一页 ══════════════ */

describe('① 已有神回 → 打开时的页号（GodReaderBinding.kt L36-47）', () => {
  it('Kotlin 取 `existing.source`（parse 过的）里的 pageIndex，缺省 0', () => {
    // L45 是唯一一处决定"打开编辑窗时页面选择器选中哪一页"
    expect(ktLine(KT_BINDING, 45)).toContain(
      'initialPageIndex = (existing.source as? CoverSource.ComicPage)?.pageIndex ?: 0',
    );
    // `existing.source` 不是原始字符串，而是 getter parse 出来的对象（L229）
    expect(ktLine(KT_MODELS, 229)).toContain('val source: CoverSource get() = parseCoverSource(coverSource)');
  });

  it('TS 与 Kotlin 同值：页号直接透传，不做钳制（钳制在 Sheet L263 做）', () => {
    expect(godBindingOpenEdit(moment({ coverSource: 'page|3|abc' }), [], parseCoverSource).initialPageIndex).toBe(3);
    expect(godBindingOpenEdit(moment({ coverSource: 'page|0|' }), [], parseCoverSource).initialPageIndex).toBe(0);
    // 负页号 Kotlin 也不拦（parse 出 -5 → `?: 0` 不触发）
    expect(godBindingOpenEdit(moment({ coverSource: 'page|-5|' }), [], parseCoverSource).initialPageIndex).toBe(-5);
    // 脏页号 → parseCoverSource 回 0（toIntOrNull 语义）→ 打开即第 0 页
    expect(godBindingOpenEdit(moment({ coverSource: 'page|3abc|' }), [], parseCoverSource).initialPageIndex).toBe(0);
  });

  it('负页号到了 Sheet 才被 `coerceAtLeast(0)` 收成第 0 页（GodMomentSheet.kt L263）', () => {
    expect(ktLine(KT_SHEET, 263)).toContain('request.initialPageIndex.coerceAtLeast(0)');
    const negative = godBindingOpenEdit(moment({ coverSource: 'page|-5|' }), [], parseCoverSource);
    expect(negative.initialPageIndex).toBe(-5); // 请求里保留原值（与 Kotlin 一致）
    expect(godSheetInitialCoverTag(null, negative, toTag)).toBe('page|0|'); // 初值钳到 0
  });

  it('其余字段逐个透传，contentType 取实体自己的（不是固定 COMIC）', () => {
    // L38 `contentType = existing.contentTypeEnum`（阅读器入口 L72 才是固定 COMIC）
    expect(ktLine(KT_BINDING, 38)).toContain('contentType = existing.contentTypeEnum');
    expect(ktLine(KT_BINDING, 72)).toContain('contentType = GodContentType.COMIC');
    const novel = godBindingOpenEdit(
      moment({ contentType: 'novel', bookId: 'b9', chapterId: 'ch9', coverSource: 'novel|ch9|1|5' }),
      [],
      parseCoverSource,
    );
    expect(novel.contentType).toBe('novel');
    expect(novel.bookId).toBe('b9');
    expect(novel.chapterId).toBe('ch9');
  });

  it('pages 默认空列表（GodMomentEditHost 的 `pages = emptyList()`，L144）', () => {
    expect(ktLine(KT_BINDING, 144)).toContain('pages: List<GodPageRef> = emptyList()');
    expect(godBindingOpenEdit(moment(), undefined as never, parseCoverSource).pages).toEqual([]);
  });
});

/* ══════════════ ② 来源不是 ComicPage ══════════════ */

describe('② 来源不是 ComicPage → 页号 0（`as?` 的语义）', () => {
  it('相册 / 小说摘录 / 空 / 未知 tag 一律回 0', () => {
    const fallbacks: Array<[string, string]> = [
      ['相册', 'album|content://media/1'],
      ['小说摘录', 'novel|ch|1|5'],
      ['空串', ''],
      ['未知前缀', 'whatever|x|y'],
    ];
    for (const [label, tag] of fallbacks) {
      expect(
        godBindingOpenEdit(moment({ coverSource: tag }), [], parseCoverSource).initialPageIndex,
        label,
      ).toBe(0);
    }
  });

  it('`as?` 只是判型：pageId 非空仍然是 ComicPage（页号照取）', () => {
    expect(godBindingOpenEdit(moment({ coverSource: 'page|7|sig' }), [], parseCoverSource).initialPageIndex).toBe(7);
  });

  it('type 判型与 parseCoverSource 的判别方式一致（都看 kind，不看字符串前缀）', () => {
    // 宿主注入的 parseSource 只要返回 kind 就能决定分支
    const weird = (): CoverSource => ({ kind: 'comicPage', pageIndex: 11, pageId: '' });
    expect(godBindingOpenEdit(moment({ coverSource: 'garbage' }), [], weird).initialPageIndex).toBe(11);
  });
});

/* ══════════════ ③ coverRetry 的自增 / 归零 ══════════════ */

describe('③ coverRetry：L287 归零 + L493 `++`（GodMomentSheet.kt）', () => {
  it('Kotlin 原文：remember 的 key 是 coverSourceTag（换来源即归零）', () => {
    expect(ktLine(KT_SHEET, 287)).toContain(
      'var coverRetry by remember(coverSourceTag) { mutableIntStateOf(0) }',
    );
    // 两个 remember 的 key 里都带 coverRetry，所以计数必须真的变，否则不会重解码
    expect(ktLine(KT_SHEET, 288)).toContain('coverRetry');
    expect(ktLine(KT_SHEET, 290)).toContain('coverRetry');
  });

  it('Kotlin 原文：`coverRetry++`（自增，不是置 1）', () => {
    expect(ktLine(KT_SHEET, 493)).toContain(
      'if (coverSource == CoverSource.ComicPage(idx) && !loadingCover && sourceBitmap == null) coverRetry++',
    );
    expect(ktLine(KT_SHEET, 494)).toContain('setCoverSource(CoverSource.ComicPage(idx))');
    expect(ktLine(KT_SHEET, 495)).toContain('setCrop(CropParams.DEFAULT)');
  });

  it('同页 + 解码失败：每次重选都 +1（不是恒 1）', () => {
    const samePage = { kind: 'comicPage' as const, pageIndex: 4, pageId: '' };
    const args = { currentSource: samePage, pageIndex: 4, loading: false, hasBitmap: false };
    expect(godSheetPickPage({ ...args, coverRetry: 0 }).retry).toBe(1);
    expect(godSheetPickPage({ ...args, coverRetry: 1 }).retry).toBe(2);
    expect(godSheetPickPage({ ...args, coverRetry: 2 }).retry).toBe(3);
    expect(godSheetPickPage({ ...args, coverRetry: 9 }).retry).toBe(10);
    // 第二个、第三个参数变化都必须体现出来 —— 否则 remember 的 key 不变
    const keys = [0, 1, 2].map((retry) => godSheetPickPage({ ...args, coverRetry: retry }).retry);
    expect(new Set(keys).size).toBe(3);
  });

  it('同页但正在加载 / 已有位图：不 +1（Kotlin 两个否定条件）', () => {
    const samePage = { kind: 'comicPage' as const, pageIndex: 4, pageId: '' };
    const base = { currentSource: samePage, pageIndex: 4, hasBitmap: false, coverRetry: 3 };
    expect(godSheetPickPage({ ...base, loading: true }).retry).toBe(3);
    expect(godSheetPickPage({ ...base, loading: false, hasBitmap: true }).retry).toBe(3);
    expect(
      godSheetShouldRetryCover({ currentSource: samePage, pageIndex: 4, loading: true, hasBitmap: false }),
    ).toBe(false);
    expect(
      godSheetShouldRetryCover({ currentSource: samePage, pageIndex: 4, loading: false, hasBitmap: true }),
    ).toBe(false);
  });

  it('换来源（换页 / 从相册换页 / 从页换相册…）→ 归零', () => {
    const album = { kind: 'album' as const, uri: 'content://x' } as CoverSource;
    expect(
      godSheetPickPage({ currentSource: album, pageIndex: 4, loading: false, hasBitmap: false, coverRetry: 5 })
        .retry,
    ).toBe(0);
    expect(
      godSheetPickPage({
        currentSource: { kind: 'comicPage', pageIndex: 2, pageId: '' },
        pageIndex: 4,
        loading: false,
        hasBitmap: false,
        coverRetry: 5,
      }).retry,
    ).toBe(0);
    // 选中的页号始终回写成 ComicPage(idx, "")（Kotlin `ComicPage(idx)` 的默认 pageId）
    expect(
      godSheetPickPage({ currentSource: album, pageIndex: 4, loading: false, hasBitmap: true }).coverSource,
    ).toEqual({ kind: 'comicPage', pageIndex: 4, pageId: '' });
  });

  it('判等是 data class 整体相等：pageId 非空 ≠ `ComicPage(idx)`（不 +1）', () => {
    // Kotlin `CoverSource.ComicPage(idx)` 的 pageId 是默认 ""，与 ComicPage(4,"sig") 不相等
    const withPageId = { kind: 'comicPage' as const, pageIndex: 4, pageId: 'sig' };
    expect(
      godSheetShouldRetryCover({ currentSource: withPageId, pageIndex: 4, loading: false, hasBitmap: false }),
    ).toBe(false);
    expect(
      godSheetPickPage({ currentSource: withPageId, pageIndex: 4, loading: false, hasBitmap: false, coverRetry: 7 })
        .retry,
    ).toBe(0); // tag 变了（page|4|sig → page|4|）→ remember 归零
  });

  it('加载 key 随计数变化（L288/L290 的 remember 键）', () => {
    // 计数变了 → 宿主解码 effect 的依赖才会变；这里只钉"计数是 key 的一部分"
    const a = godSheetPickPage({
      currentSource: { kind: 'comicPage', pageIndex: 4, pageId: '' },
      pageIndex: 4,
      loading: false,
      hasBitmap: false,
      coverRetry: 0,
    });
    const b = godSheetPickPage({
      currentSource: { kind: 'comicPage', pageIndex: 4, pageId: '' },
      pageIndex: 4,
      loading: false,
      hasBitmap: false,
      coverRetry: a.retry,
    });
    expect(b.retry).toBe(a.retry + 1);
  });

  it('`godSheetPickPage` 与 `godSheetShouldRetryCover` 逐格一致（同页时才可能 +1）', () => {
    const sources: CoverSource[] = [
      { kind: 'comicPage', pageIndex: 4, pageId: '' },
      { kind: 'comicPage', pageIndex: 4, pageId: 'sig' },
      { kind: 'comicPage', pageIndex: 2, pageId: '' },
      { kind: 'album', uri: 'content://x' },
      { kind: 'novelExcerpt', chapterId: 'c', start: 1, end: 2 },
    ];
    for (const currentSource of sources) {
      for (const loading of [false, true]) {
        for (const hasBitmap of [false, true]) {
          const args = { currentSource, pageIndex: 4, loading, hasBitmap };
          const shouldRetry = godSheetShouldRetryCover(args);
          const bumped = godSheetPickPage({ ...args, coverRetry: 7 }).retry === 8;
          const kept = godSheetPickPage({ ...args, coverRetry: 7 }).retry === 7;
          const reset = godSheetPickPage({ ...args, coverRetry: 7 }).retry === 0;
          const label = `${currentSource.kind}/${currentSource.kind === 'comicPage' ? currentSource.pageIndex + ':' + currentSource.pageId : ''}/${loading}/${hasBitmap}`;
          // 三种结局必须恰好命中一种
          expect([bumped, kept, reset].filter(Boolean).length, label).toBe(1);
          // 「+1」与谓词严格同真同假
          expect(bumped, label).toBe(shouldRetry);
        }
      }
    }
  });
});

/* ══════════════ ④ 不改动时入库字节是否一致 ══════════════ */

describe('④ 「不改动就关 / 就存」的字节一致性', () => {
  it('Kotlin 初值都过 `toTag()`：coverSource（L263）与 crop（L270）', () => {
    expect(ktLine(KT_SHEET, 263)).toContain(
      '(existing?.source ?: CoverSource.ComicPage(request.initialPageIndex.coerceAtLeast(0))).toTag()',
    );
    expect(ktLine(KT_SHEET, 270)).toContain(
      'var cropTag by rememberSaveable { mutableStateOf((existing?.crop ?: CropParams.DEFAULT).toTag()) }',
    );
    // 保存也写 toTag()，不是原始字符串
    expect(ktLine(KT_SHEET, 382)).toContain('coverSource = coverSource.toTag(),');
    expect(ktLine(KT_SHEET, 383)).toContain('cropParams = crop.toTag(),');
  });

  it('规范 tag：初值 = 库里的字节（恒等，无行为变化）', () => {
    const canonical = 'page|3|abc';
    expect(godSheetInitialCoverTag(moment({ coverSource: canonical }), request(), toTag)).toBe(canonical);
    expect(godSheetInitialCoverTag(moment({ coverSource: 'album|content://a' }), request(), toTag)).toBe(
      'album|content://a',
    );
  });

  it('非规范 tag：初值被规范化（= 安卓 L263 的 `existing.source.toTag()`）', () => {
    const cases: Array<[string, string]> = [
      ['page|3', 'page|3|'], // 缺 pageId 段
      ['page|+3|', 'page|3|'], // 带前导 +
      ['page|3abc|', 'page|0|'], // 脏页号 → parse 回 0
      ['PAGE|3|', 'page|0|'], // 未知前缀 → ComicPage()
      ['', 'page|0|'],
      ['page| 3|', 'page|0|'],
    ];
    for (const [stored, expected] of cases) {
      expect(godSheetInitialCoverTag(moment({ coverSource: stored }), request(), toTag), stored).toBe(expected);
    }
  });

  it('非规范 cover tag 打开即「已改动」—— 与安卓 L353 同判（原始字节 vs 规范化）', () => {
    // Kotlin L353 `coverSource.toTag() != base.coverSource`：左边规范、右边库里的原始字节
    expect(ktLine(KT_SHEET, 353)).toContain('coverSource.toTag() != base.coverSource');
    const stored = 'page|3'; // 非规范
    const initialTag = godSheetInitialCoverTag(moment({ coverSource: stored }), request(), toTag);
    const dirty = godSheetIsDirty({
      existing: moment({ coverSource: stored }),
      rating: 5,
      titleCustom: true,
      titleText: '克莱恩成神之夜',
      note: '',
      coverSourceTag: initialTag,
      cropTag: '1.0,0.0,0.0,0.0,0.0,0.0,1.0,1.0',
      request: request(),
      comicPageTag,
    });
    expect(dirty).toBe(true); // 安卓同样判 true
  });

  it('规范 cover tag + 规范 crop tag → 未改动（关窗不弹二次确认、不写库）', () => {
    const existing = moment();
    const dirty = godSheetIsDirty({
      existing,
      rating: existing.rating,
      titleCustom: existing.titleIsCustom,
      titleText: existing.title,
      note: existing.note,
      coverSourceTag: godSheetInitialCoverTag(existing, request(), toTag),
      cropTag: godSheetNormalizedCropTag(existing.cropParams, parseCropParams, cropParamsToTag),
      request: request(),
      comicPageTag,
    });
    expect(dirty).toBe(false);
    // 初值就是库里的字节 ⇒ 「不改动就存」写回的字节与原来完全一致
    expect(godSheetInitialCoverTag(existing, request(), toTag)).toBe(existing.coverSource);
    expect(godSheetNormalizedCropTag(existing.cropParams, parseCropParams, cropParamsToTag)).toBe(
      existing.cropParams,
    );
  });

  it('老数据的 crop tag（无小数点）：初值被规范化，且 round-trip 稳定（L270 + L383）', () => {
    const legacy = '1,0,0,0,0,0,1,1';
    const normalized = godSheetNormalizedCropTag(legacy, parseCropParams, cropParamsToTag);
    expect(normalized).toBe('1.0,0.0,0.0,0.0,0.0,0.0,1.0,1.0'); // Kotlin round3 → Float.toString
    // 再归一化一次完全不变（保存写回的就是这个字节，重复保存幂等）
    expect(godSheetNormalizedCropTag(normalized, parseCropParams, cropParamsToTag)).toBe(normalized);
    expect(parseCropParams(normalized)).toEqual(DEFAULT_CROP_PARAMS);
    // 与老数据比较 → 安卓 L353 `crop.toTag() != base.cropParams` 判「已改动」
    expect(normalized === legacy).toBe(false);
  });

  it('新建窗口：初值 = ComicPage(initialPageIndex)，负数先钳到 0（L263）', () => {
    expect(godSheetInitialCoverTag(null, request({ initialPageIndex: 0 }), toTag)).toBe('page|0|');
    expect(godSheetInitialCoverTag(null, request({ initialPageIndex: 4 }), toTag)).toBe('page|4|');
    expect(godSheetInitialCoverTag(null, request({ initialPageIndex: -2 }), toTag)).toBe('page|0|');
    // ⚠️ Kotlin L349 的 dirty 用的是**未钳制**的 request.initialPageIndex —— 负数时
    // 新建窗口一打开就是「已改动」（安卓自身的行为，两端保持一致）
    expect(ktLine(KT_SHEET, 349)).toContain('coverSource != CoverSource.ComicPage(request.initialPageIndex)');
    expect(
      godSheetIsDirty({
        existing: null,
        rating: 5,
        titleCustom: false,
        titleText: '',
        note: '',
        coverSourceTag: godSheetInitialCoverTag(null, request({ initialPageIndex: -2 }), toTag),
        cropTag: '1.0,0.0,0.0,0.0,0.0,0.0,1.0,1.0',
        request: request({ initialPageIndex: -2 }),
        comicPageTag,
      }),
    ).toBe(true);
  });
});

/* ══════════════ ⑤ 加载门 key 的抗碰撞（L100 / L153 `remember(a, b)`） ══════════════ */

describe('⑤ 加载门 key：Kotlin 是两个独立 key，TS 用一个字符串', () => {
  it('Kotlin 原文：`remember(request.bookId, request.chapterId)` × 4 + `LaunchedEffect(…)` × 2', () => {
    // 每个宿主两处状态 remember（existing / loaded）+ 一处 LaunchedEffect，共 2 个宿主
    expect(KT_BINDING.split('remember(request.bookId, request.chapterId)').length - 1).toBe(4);
    expect(KT_BINDING.split('LaunchedEffect(request.bookId, request.chapterId)').length - 1).toBe(2);
    expect(ktLine(KT_BINDING, 100)).toContain('remember(request.bookId, request.chapterId)');
    expect(ktLine(KT_BINDING, 153)).toContain('remember(request.bookId, request.chapterId)');
  });

  it('拼接无歧义：`("ab","c")` 与 `("a","bc")` 不能撞 key（否则换章节不重挂载）', () => {
    const a = godBindingLoadKey(request({ bookId: 'ab', chapterId: 'c' }));
    const b = godBindingLoadKey(request({ bookId: 'a', chapterId: 'bc' }));
    expect(a).not.toBe(b);
    // 空串拼接（历史写法）会撞成一个 "abc"
    expect('ab' + 'c').toBe('a' + 'bc');
  });

  it('同 book + 同 chapter 稳定，任一变化即变化', () => {
    const base = request({ bookId: 'local_1', chapterId: 'c120' });
    expect(godBindingLoadKey(base)).toBe(godBindingLoadKey({ ...base, bookTitle: '别的书名' }));
    expect(godBindingLoadKey(base)).not.toBe(godBindingLoadKey({ ...base, chapterId: 'c121' }));
    expect(godBindingLoadKey(base)).not.toBe(godBindingLoadKey({ ...base, bookId: 'local_2' }));
  });

  it('分隔符是 NUL（且源码里是转义，不是裸字节）', () => {
    const key = godBindingLoadKey(request({ bookId: 'b', chapterId: 'c' }));
    expect(key).toBe('b\u0000c');
    const sourceBytes = readFileSync(
      path.join(import.meta.dirname, '..', '..', 'src', 'core', 'god', 'godReaderBinding.ts'),
    );
    expect(sourceBytes.includes(0)).toBe(false); // 文件里不能有裸 NUL 字节
    expect(sourceBytes.toString('utf8')).toContain('${request.bookId}\\u0000${request.chapterId}');
  });
});
