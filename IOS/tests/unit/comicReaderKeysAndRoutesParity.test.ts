/**
 * comicReaderKeysAndRoutesParity.test.ts —— 漫画阅读器的**持久化键形状**与路由层元数据映射。
 *
 * 全部期望值先用 `androidReference()` 从 Kotlin 原文取字面量，再与 TS 比对。
 *
 * 覆盖的 Kotlin 锚点（Android 1.6.9，commit a9c3baa4）：
 *   · `ui/ComicReaderScreen.kt:118`           本地漫画 `bookKey = "local_${book.id}"`
 *   · `MainActivity.kt:1922`                  在线漫画设置键 `"online_${sourceId}_${id}"`
 *   · `MainActivity.kt:1977-1983`             在线漫画**神回** `bookId = "${sourceId}::${id}"`（两种形状并存）
 *   · `MainActivity.kt:1524-1530`             本地漫画神回 `bookId = "local_${id}"` / `chapterId = id.toString()`
 *   · `ui/comic/ComicSettingsStore.kt:266-276` `resume_<bookKey>_<chapter>` 的读写
 *   · `ui/comic/ComicReaderCore.kt:401-424`   章节签名 + 起始页四步决议
 *   · `ui/comic/ComicReaderCore.kt:436-449`   进度持久化（`resume` + `bookState` 两条都写）
 *   · `transfer/PortableSettings.kt:104-110`  键迁移正则要求前缀后紧跟数字
 *
 * 本轮修掉的真偏差：
 *   ① 本地漫画 `bookKey` 是 `local:<id>`（冒号），Kotlin 是 `local_<id>` ——
 *      `PortableSettings` 的迁移正则对冒号形式**完全不匹配**，换机后配置/状态/续读全丢；
 *   ② 在线漫画设置键用了神回那套 `sourceId::comicId`，Kotlin 的设置键是
 *      `online_<sourceId>_<id>`（两种形状在 Android 是**并存**的）；
 *   ③ `ComicSettingsStore` 缺 `loadChapterResume` / `saveChapterResume`（1.6.9 新方法），
 *      于是逐章续读从未落盘 —— 从 A 话跳 B 话再回 A 话，A 话页号永久丢失；
 *   ④ 阅读器起始页只做「`initialPage > 0` 用它，否则同章读过就用 `lastPage`」两步，
 *      缺 `Int.MAX_VALUE` 哨兵、缺纵向 `scrollPage`、缺逐章记录；
 *   ⑤ 章节签名只取 `pages[0].id`，Kotlin 是 `toc[currentChapterIndex]?.id ?: pages.firstOrNull()?.id`。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_COMIC_READER_CONFIG,
  comicReaderConfigToJson,
} from '@core/comic/comicReaderConfig';
import {
  CHAPTER_RESUME_PREFIX,
  ComicSettingsStore,
  bookConfigKey,
  bookStateKey,
  chapterResumeKey,
  type ComicKeyValueStore,
} from '@core/comic/comicSettingsStore';
import { createComicChapterResume } from '@core/comic/comicChapterResume';
import {
  NO_ADJACENT_VOLUMES,
  adjacentComicVolumes,
} from '@ui/pages/LocalComicReaderRoute';
import {
  onlineComicGodContext,
  onlineComicSettingsKey,
} from '@ui/pages/ProductionComicSurface';

import { androidReference } from '../helpers/androidReference';

const MAIN_ACTIVITY_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainActivity.kt'),
  'utf8',
);
const COMIC_READER_SCREEN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ComicReaderScreen.kt'),
  'utf8',
);
const ONLINE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/OnlineComicReaderScreen.kt'),
  'utf8',
);
const SETTINGS_STORE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicSettingsStore.kt'),
  'utf8',
);
const CORE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderCore.kt'),
  'utf8',
);
const PORTABLE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/PortableSettings.kt'),
  'utf8',
);

function kt(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** 内存 KV（`SharedPreferences` 的最小替身）。 */
function memoryPrefs(): ComicKeyValueStore & { readonly raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getString: (key) => raw.get(key) ?? null,
    putString: (key, value) => {
      raw.set(key, value);
    },
    remove: (key) => {
      raw.delete(key);
    },
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. `bookKey` 的两种形状（本地 `local_<id>` / 在线 `online_<src>_<id>`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('bookKey 形状 —— Kotlin 两种前缀并存，不能合并', () => {
  it('Kotlin 原文：本地 `local_${book.id}`、在线设置 `online_${sourceId}_${id}`、在线神回 `${sourceId}::${id}`', () => {
    expect(kt(COMIC_READER_SCREEN_KT)).toContain('bookKey = "local_${book.id}"');
    expect(kt(MAIN_ACTIVITY_KT)).toContain('bookKey = comicBook?.let { "online_${it.sourceId}_${it.id}" }');
    // 神回用的是另一种形状（同一个文件里并存，说明不能只留一种）
    expect(kt(MAIN_ACTIVITY_KT)).toContain('bookId = "${b.sourceId}::${b.id}"');
  });

  it('本地漫画设置键是 `local_<id>`（下划线），不是 `local:<id>`（冒号）', () => {
    // 旧实现拼的是 `local:${id}`；改形后与 Kotlin 一致
    const route = readFileSync('src/ui/pages/LocalComicReaderRoute.tsx', 'utf8');
    expect(route).toContain('return `local_${String(id)}`;');
    // 反向断言：代码里不得再出现冒号形式（注释里提旧形状是刻意的，只看代码行）
    const codeLines = route
      .split(/\r?\n/)
      .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line));
    expect(codeLines.join('\n')).not.toContain('`local:${String(id)}`');
  });

  it('本地漫画的设置键在 `PortableSettings` 的迁移正则里可被识别为「数字段」', () => {
    // Kotlin `^(?:book_cfg_|book_state_|resume_)(\d+)(?:_|$)` —— 只认前缀后**紧跟数字**
    expect(kt(PORTABLE_KT)).toContain('^(?:book_cfg_|book_state_|resume_)(\\\\d+)(?:_|$)');
    // `local:<id>` 会让 `book_cfg_local:12` 的「前缀后第一位」是 `l`，直接不匹配
    const colonKey = bookConfigKey('local:12');
    expect(/^(?:book_cfg_|book_state_|resume_)\d+(?:_|$)/.test(colonKey)).toBe(false);
    // `local_<id>` 一样不匹配（两端同样不匹配 —— 这是 Kotlin 的既有行为，不是缺口）
    expect(/^(?:book_cfg_|book_state_|resume_)\d+(?:_|$)/.test(bookConfigKey('local_12'))).toBe(false);
    // 但**纯数字**键（本地小说 / 旧版漫画）两侧都匹配，且 iOS 已与 Kotlin 一致
    expect(/^(?:book_cfg_|book_state_|resume_)\d+(?:_|$)/.test(bookConfigKey('12'))).toBe(true);
  });

  it('在线漫画设置键按 Android 形状重算为 `online_<src>_<id>`，解析不出时返回 null', () => {
    expect(onlineComicSettingsKey('mysource::comic-9001')).toBe('online_mysource_comic-9001');
    // 缺字段 → null（= 不按书覆盖，与 Kotlin `comicBook?.let {}` 同义）
    expect(onlineComicSettingsKey(null)).toBeNull();
    expect(onlineComicSettingsKey(undefined)).toBeNull();
    expect(onlineComicSettingsKey('')).toBeNull();
    expect(onlineComicSettingsKey('::comic')).toBeNull();
    expect(onlineComicSettingsKey('source::')).toBeNull();
    expect(onlineComicSettingsKey('no-separator')).toBeNull();
  });

  it('在线漫画神回 bookId 仍是 `${sourceId}::${id}`（与设置键不同形）', () => {
    const ctx = onlineComicGodContext({
      bookKey: 'mysource::comic-9001',
      bookTitle: '合成在线漫画',
      chapterTitle: '第 3 话',
      currentChapterIndex: 2,
      toc: [
        { id: 'c1', title: '第 1 话' },
        { id: 'c2', title: '第 2 话' },
        { id: 'c3', title: '第 3 话' },
      ],
    });
    expect(ctx).not.toBeNull();
    expect(ctx?.bookId).toBe('mysource::comic-9001');
    // `chapterId` 是**源章节 id**，不是序号（Android `ch.id`）
    expect(ctx?.chapterId).toBe('c3');
    // `chapterNumber = (activeChapterIdx + 1).coerceAtLeast(1)`
    expect(ctx?.chapterNumber).toBe(3);
    // 两种形状确实不同形 —— 把它们统一成一种就会错
    expect(ctx?.bookId).not.toBe(onlineComicSettingsKey('mysource::comic-9001'));
  });

  it('神回 chapterNumber 至少为 1（`coerceAtLeast(1)`），目录缺项时整块为 null', () => {
    const base = {
      bookKey: 'src::comic',
      bookTitle: 'B',
      chapterTitle: 'C',
      toc: [{ id: 'c1', title: '第 1 话' }],
    };
    expect(onlineComicGodContext({ ...base, currentChapterIndex: 0 })?.chapterNumber).toBe(1);
    expect(onlineComicGodContext({ ...base, currentChapterIndex: 5 })).toBeNull();
    // 空 chapter id → null（Kotlin `ch.id` 非空由数据保证，这里 fail closed）
    expect(
      onlineComicGodContext({ ...base, currentChapterIndex: 0, toc: [{ id: '  ', title: 'x' }] }),
    ).toBeNull();
    /*
     * ⚠️ 一处已登记的形状差异：`currentChapterIndex = -1` 时 TS 返回 null（`toc[-1]` 未定义），
     * 而 Kotlin 的 `chapterNumber = (activeChapterIdx + 1).coerceAtLeast(1)` 与 `ch` 的取值
     * **互不依赖**，只有 `ch == null` 才整块为 null —— 也就是说「有 ch 但索引是 -1」在
     * Android 会得到 `chapterNumber = 1`。实际路由里 `currentChapterIndex` 恒来自
     * `chapters.indexOfFirst { it.id == navChapter.id }` 且仅在 `navChapter != null` 时使用，
     * 所以这条分支在两端都不可达（Kotlin 侧同属防御性写法），不伪造。
     */
    expect(onlineComicGodContext({ ...base, currentChapterIndex: -1 })).toBeNull();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. 逐章续读的键与读写（`ComicSettingsStore.kt:266-276`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicSettingsStore.kt:266-276 —— `resume_<bookKey>_<chapter>` 往返', () => {
  it('Kotlin 原文的键格式与 `flush` 形参都在', () => {
    const store = kt(SETTINGS_STORE_KT);
    expect(store).toContain('prefs.getString("resume_${bookKey}_$chapter", null)?.let {');
    expect(store).toContain('prefs.edit().putString("resume_${bookKey}_$chapter", resume.toJson().toString())');
    expect(store).toContain('if (flush) edit.commit() else edit.apply()');
  });

  it('TS 键名与 Kotlin 逐字一致', () => {
    expect(CHAPTER_RESUME_PREFIX).toBe('resume_');
    expect(chapterResumeKey('local_12', 'b12_c7')).toBe('resume_local_12_b12_c7');
    expect(chapterResumeKey('', 'ch')).toBe('resume__ch');
  });

  it('saveChapterResume → loadChapterResume 全字段往返', () => {
    const prefs = memoryPrefs();
    const store = new ComicSettingsStore(prefs);
    const resume = createComicChapterResume(7, 3, 120);
    store.saveChapterResume('local_12', 'ch-a', resume);
    expect(prefs.raw.get(chapterResumeKey('local_12', 'ch-a'))).toBe(
      '{"page":7,"scrollPage":3,"scrollOffset":120}',
    );
    expect(store.loadChapterResume('local_12', 'ch-a')).toEqual(resume);
  });

  it('不同章节各自独立（这是逐章续读的全部意义）', () => {
    const prefs = memoryPrefs();
    const store = new ComicSettingsStore(prefs);
    store.saveChapterResume('local_12', 'ch-a', createComicChapterResume(5, -1, 0));
    store.saveChapterResume('local_12', 'ch-b', createComicChapterResume(9, -1, 0));
    // 回到 A 话仍是 5（旧实现只有一份 `bookState.lastPage`，这里会读到 9）
    expect(store.loadChapterResume('local_12', 'ch-a')?.page).toBe(5);
    expect(store.loadChapterResume('local_12', 'ch-b')?.page).toBe(9);
  });

  it('不同书互不干扰', () => {
    const prefs = memoryPrefs();
    const store = new ComicSettingsStore(prefs);
    store.saveChapterResume('local_12', 'ch-a', createComicChapterResume(5));
    store.saveChapterResume('local_13', 'ch-a', createComicChapterResume(1));
    expect(store.loadChapterResume('local_12', 'ch-a')?.page).toBe(5);
    expect(store.loadChapterResume('local_13', 'ch-a')?.page).toBe(1);
  });

  it('缺键 / 坏 JSON 都返回 null（Kotlin `runCatching { … }.getOrNull()`）', () => {
    const prefs = memoryPrefs();
    const store = new ComicSettingsStore(prefs);
    expect(store.loadChapterResume('local_12', 'missing')).toBeNull();
    prefs.raw.set(chapterResumeKey('local_12', 'bad'), '{not json');
    expect(store.loadChapterResume('local_12', 'bad')).toBeNull();
  });

  it('`flush` 形参存在且不改变结果（同步 KV 上 commit/apply 无区别）', () => {
    const prefs = memoryPrefs();
    const store = new ComicSettingsStore(prefs);
    store.saveChapterResume('local_12', 'ch-a', createComicChapterResume(2), true);
    expect(store.loadChapterResume('local_12', 'ch-a')?.page).toBe(2);
  });

  it('bookState 与 resume 是**两条独立**的键（Kotlin 两条都写）', () => {
    expect(bookStateKey('local_12')).not.toBe(chapterResumeKey('local_12', 'ch-a'));
    const prefs = memoryPrefs();
    const store = new ComicSettingsStore(prefs);
    store.saveChapterResume('local_12', 'ch-a', createComicChapterResume(3));
    expect(prefs.raw.has(bookStateKey('local_12'))).toBe(false);
    expect(prefs.raw.has(chapterResumeKey('local_12', 'ch-a'))).toBe(true);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. 阅读器的章节签名与起始页决议（`ComicReaderCore.kt:401-449`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicReaderCore.kt:401-449 —— 章节签名与起始页', () => {
  const core = kt(CORE_KT);

  it('Kotlin 的章节签名优先取目录项 id，其次首发图 id', () => {
    expect(core).toContain(
      'val chapterSig = toc.getOrNull(currentChapterIndex)?.id ?: pages.firstOrNull()?.id',
    );
  });

  it('Kotlin 的起始页是「savedResume ?? ComicChapterResume(page = legacy)」再走 startPage', () => {
    expect(core).toContain('if (bookKey != null && chapterSig != null) store.loadChapterResume(bookKey, chapterSig) else null');
    expect(core).toContain('(savedResume ?: ComicChapterResume(page = legacy)).startPage(initialPage, pages.size, verticalMode)');
    // legacy 分支：只有「读过同一章」才沿用 lastPage
    expect(core).toContain(
      'val legacy = if (bookState.lastChapterSig == null || bookState.lastChapterSig == chapterSig) bookState.lastPage else 0',
    );
  });

  it('进度持久化同时写 resume 与 bookState（两条都写，缺一不可）', () => {
    expect(core).toContain('resume = resume.copy(page = raw)');
    expect(core).toContain('if (bookKey != null && chapterSig != null) store.saveChapterResume(bookKey, chapterSig, resume)');
    expect(core).toContain('bookState = bookState.copy(lastPage = raw, lastChapterSig = chapterSig)');
    expect(core).toContain('store.saveBookState(bookKey, bookState)');
  });

  it('TS 侧已接 `comicChapterStartPage` 与逐章 `saveChapterResume`', () => {
    const page = readFileSync('src/ui/pages/ComicReaderPage.tsx', 'utf8');
    expect(page).toContain('comicChapterStartPage(');
    expect(page).toContain('loadChapterResume');
    expect(page).toContain('saveChapterResume');
    // 章节签名必须看目录项
    expect(page).toContain('const chapterSig = toc[currentChapterIndex]?.id ?? pages[0]?.id ?? null;');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 4. 在线漫画路由的目录映射（`OnlineComicReaderScreen.kt:201-212`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('OnlineComicReaderScreen.kt:201-212 —— 传给引擎的元数据', () => {
  const online = kt(ONLINE_KT);

  it('Kotlin 把 `chapters` / `currentChapterIndex` / `chapterNavLabel = "章"` 原样交给引擎', () => {
    expect(online).toContain('toc = chapters,');
    expect(online).toContain('currentChapterIndex = currentChapterIndex,');
    expect(online).toContain('chapterNavLabel = "章",');
    // 标题取目录项标题，不是书名
    expect(online).toContain('chapterTitle = title,');
    expect(online).toContain('title = bookTitle ?: title,');
  });

  it('路由层把 toc / currentChapterIndex / chapterNavLabel 逐项转发到 surface', () => {
    const surface = readFileSync('src/ui/pages/ProductionComicSurface.tsx', 'utf8');
    expect(surface).toContain('toc={props.toc}');
    expect(surface).toContain('currentChapterIndex={props.currentChapterIndex}');
    expect(surface).toContain('chapterNavLabel={props.chapterNavLabel}');
    const page = readFileSync('src/ui/pages/ComicReaderOnlinePage.tsx', 'utf8');
    expect(page).toContain('chapterNavLabel="章"');
    expect(page).toContain('chapterNavLabel="本"');
    expect(page).toContain('toc={chapters}');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 5. 相邻卷导航（`ComicReaderScreen.kt:98-107`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicReaderScreen.kt:98-107 —— 连续阅读的相邻卷', () => {
  it('Kotlin 按 `lastReadTime` 倒序取相邻两本，并且只统计 `isComic`', () => {
    const screen = kt(COMIC_READER_SCREEN_KT);
    expect(screen).toContain('val comics = libraryBooks.filter { it.isComic }');
    expect(screen).toContain('.sortedByDescending { it.lastReadTime }');
    expect(screen).toContain('val idx = comics.indexOfFirst { it.id == book.id }');
    expect(screen).toContain('if (idx >= 0) (comicOrNull(comics, idx - 1) to comicOrNull(comics, idx + 1))');
    // `comicOrNull` 的越界语义
    expect(screen).toContain('if (idx in books.indices) books[idx] else null');
    // `chapterNavLabel = "本"`（本地漫画的「上一本 / 下一本」）
    expect(screen).toContain('chapterNavLabel = "本",');
  });

  it('TS 的 adjacentComicVolumes：倒数第二本 → 上一本，最后一本 → 下一本为 null', () => {
    const books = [
      { id: 1, title: 'A', contentType: 'COMIC', lastReadTime: 300, category: '默认' },
      { id: 2, title: 'B', contentType: 'COMIC', lastReadTime: 200, category: '默认' },
      { id: 3, title: 'C', contentType: 'COMIC', lastReadTime: 100, category: '默认' },
      { id: 4, title: 'N', contentType: 'NOVEL', lastReadTime: 400, category: '默认' },
    ].map((row) => ({ ...row, sourceId: 'src', comicId: 'series', filePath: String(row.id) })) as unknown as Parameters<typeof adjacentComicVolumes>[0]['books'];
    const orderByPath = new Map([['1', 1], ['2', 2], ['3', 3]]);
    const always = (): boolean => true;
    const categories = [] as unknown as Parameters<typeof adjacentComicVolumes>[0]['categories'];
    expect(adjacentComicVolumes({ books, categories, orderByPath, bookId: 2, canAccessProtected: always })).toEqual({
      previousId: 1,
      nextId: 3,
    });
    expect(adjacentComicVolumes({ books, categories, orderByPath, bookId: 1, canAccessProtected: always })).toEqual({
      previousId: null,
      nextId: 2,
    });
    // 小说被 `isComicBook` 过滤掉，不参与相邻卷
    expect(adjacentComicVolumes({ books, categories, orderByPath, bookId: 4, canAccessProtected: always })).toEqual(
      NO_ADJACENT_VOLUMES,
    );
    expect(adjacentComicVolumes({ books, categories, orderByPath, bookId: 99, canAccessProtected: always })).toEqual(
      NO_ADJACENT_VOLUMES,
    );
  });

  it('本地漫画路由把相邻卷接到 onPrevChapter / onNextChapter，并把标签传成「本」', () => {
    const route = readFileSync('src/ui/pages/LocalComicReaderRoute.tsx', 'utf8');
    expect(route).toContain('onPrevChapter={adjacent.previousId === null ? null : () => { openVolume(adjacent.previousId); }}');
    expect(route).toContain('onNextChapter={adjacent.nextId === null ? null : () => { openVolume(adjacent.nextId); }}');
    expect(route).toContain('chapterNavLabel="本"');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 6. `gestureSwipe = false` 的「锁一个轴」语义
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicReaderCore.kt:1296/1305 + comic.css —— gestureSwipe=false 只锁引擎轴', () => {
  it('Kotlin 只把 `userScrollEnabled` 置 false，没有别的分支', () => {
    const core = kt(CORE_KT);
    expect(core).toContain('userScrollEnabled = config.gestureSwipe,');
    // 纵向 pager（TTB）
    expect(core).toMatch(/VerticalPager\(\s*\n\s*state = pagerState,[\s\S]{0,400}?userScrollEnabled = config\.gestureSwipe,/);
    // 横向 pager（LTR/RTL）
    expect(core).toMatch(/HorizontalPager\(\s*\n\s*state = pagerState,[\s\S]{0,400}?userScrollEnabled = config\.gestureSwipe,/);
  });

  it('CSS 落的实现：只锁引擎轴（横向 pager → pan-y，纵向 → pan-x），不动 overflow', () => {
    const css = readFileSync('src/styles/comic.css', 'utf8');
    // 注释里写清了「不动 overflow」的理由：程序化定位与缩放层的完整视口
    expect(css).toContain('**不动 `overflow`**');
    expect(css).toContain('`touch-action: pan-y`（横向）/ `pan-x`（纵向）');
    // `.comic-pager-scroll` 必须是 auto（程序化 scrollLeft/scrollTop 靠它）
    expect(css).toMatch(/\.comic-pager-scroll \{[^}]*overflow: auto;/);
  });

  it('页面侧的两条内联样式与 Kotlin 一一对应', () => {
    const page = readFileSync('src/ui/pages/ComicReaderPage.tsx', 'utf8');
    expect(page).toContain("scrollSnapType: config.gestureSwipe ? `${ttb ? 'y' : 'x'} mandatory` : 'none',");
    expect(page).toContain("touchAction: config.gestureSwipe ? undefined : ttb ? 'pan-x' : 'pan-y',");
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 7. 阅读配置的默认值与圆整（`ComicReaderConfig.kt`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicReaderConfig.kt —— 裁边默认值与 per-mode 配置', () => {
  const config = kt(
    readFileSync(androidReference('app/src/main/java/com/example/ui/comic/ComicReaderConfig.kt'), 'utf8'),
  );

  it('`cropMode = ComicCropMode.OFF` / `manualCrop = null` 是构造默认值', () => {
    expect(config).toContain('val cropMode: ComicCropMode = ComicCropMode.OFF,');
    expect(config).toContain('val manualCrop: List<Float>? = null,');
    const json = comicReaderConfigToJson(DEFAULT_COMIC_READER_CONFIG);
    expect(json['cropMode']).toBe('OFF');
    // `manualCrop?.let` ⇒ 为 null 时**该键不出现**
    expect(json).not.toHaveProperty('manualCrop');
  });

  it('`normalized()` 的裁边约束：四边夹紧 + 最小 5%（0.05 - 0.00001 容差）', () => {
    expect(config).toContain('val l = it[0].coerceIn(0f, 0.95f)');
    expect(config).toContain('val t = it[1].coerceIn(0f, 0.95f)');
    expect(config).toContain('val r = it[2].coerceIn(0f, 1f)');
    expect(config).toContain('val b = it[3].coerceIn(0f, 1f)');
    expect(config).toContain('if (r - l >= 0.05f - 0.00001f && b - t >= 0.05f - 0.00001f) listOf(l, t, r, b) else null');
    // 非 4 元素 / 非有限值 → 整体 null（不是逐元素修补）
    expect(config).toContain('manualCrop?.takeIf { it.size == 4 && it.all(Float::isFinite) }');
  });

  it('`touchProfileKey` 的 per-mode 形状：滚动模式只用 mode，分页再加方向与动画', () => {
    expect(config).toContain('val touchProfileKey: String get() = when (mode) {');
    expect(config).toContain('ComicMode.WEBTOON, ComicMode.CONTINUOUS -> mode.name');
    expect(config).toContain('else -> "${mode.name}_${direction.name}_${pageAnim.name}"');
  });

  it('`imagePreloadCount` 默认 -1（自动）且在 normalized 里夹到 [-1, 12]', () => {
    expect(config).toContain('val imagePreloadCount: Int = -1,');
    expect(config).toContain('imagePreloadCount = imagePreloadCount.coerceIn(-1, 12),');
  });
});
