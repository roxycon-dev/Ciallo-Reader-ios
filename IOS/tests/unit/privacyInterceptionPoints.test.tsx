// @vitest-environment jsdom
/**
 * privacyInterceptionPoints.test.tsx — C 项：每个入口的拦截点。
 *
 * Android 侧的拦截**不在阅读器里**（`ReaderScreen.kt` / `ComicReaderScreen.kt` /
 * `StatisticsScreen.kt` 三个文件对 `privacy` 的引用数都是 0），而是：
 *   · `HomeScreen.kt:278 / 334-343` `inaccessibleCategories`（受保护 − 已解锁）+ 分类锁
 *   · `HomeScreen.kt:286`          `favoritesLocked = favoritesProtected && privacyModeEnabled && !favoritesUnlocked`
 *   · `HomeScreen.kt:943-950`      Hero「正在阅读」卡片 `heroCategoryLocked`（整卡隐藏）
 *   · `HomeScreen.kt:2169-2177`    进受保护分类前 `PrivacyPinOverlay(VERIFY)`
 *   · `HomeScreen.kt:591-599`      「我喜欢的」PIN 覆盖层
 *   · `MainActivity.kt:1076`       `onVerifyPrivacyPin` 注入（统计/设置两条 tab 通路）
 *   · `BackupManager.kt:24-26`     `authorizeProtectedExport(pin, selection)` 发送侧
 *   · `BackupManager.kt:44`        接收侧 `require(!containsProtected || isEnabled())`
 *
 * iOS 把这些判定落成若干「闸门」，本文件逐个断言它们**读同一个服务**
 * （`PrivacyService.canAccessCategory` / `getSnapshot()`），并且受保护分类的书
 * **不能**靠直连路由（深链 / 冷启动恢复）绕过。
 *
 * 只读源码 + 纯判定，不挂真实 App（那部分由
 * `statisticsOpenRecordProtectedRoute.test.tsx` 在真实路由上钉住）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { PrivacyService } from '@core/privacy/privacyService';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import {
  categoryOfBook,
  readerGateDecision,
  resolveReaderBook,
  type GateBook,
  type GateCategory,
} from '@ui/components/privacy/privacyGate';
import { androidReference } from '../helpers/androidReference';

const SRC = 'src/';
function src(rel: string): string {
  return readFileSync(SRC + rel, 'utf8');
}

const HOME = src('ui/pages/HomePage.tsx');
const STATS = src('ui/pages/StatisticsTab.tsx');
const APP = src('App.tsx');
const GATE = src('ui/components/privacy/ReaderPrivacyGate.tsx');
const GATE_CORE = src('ui/components/privacy/privacyGate.ts');
const DOWNLOADS = src('ui/components/library/DownloadCenter.tsx');
const DISCOVER = src('ui/pages/DiscoverPage.tsx');
const COMIC_ROUTE = src('ui/pages/LocalComicReaderRoute.tsx');
const FAVVIS = src('ui/hooks/useFavoriteVisibility.ts');
const EXPORT = src('platform/ios-native/archiveExportRuntime.ts');
const IMPORT = src('platform/ios-native/archiveImportRuntime.ts');
const UNDO = src('platform/ios-native/archiveUndoRuntime.ts');
const STATS_WRITER = src('core/reader/readingStatisticsWriter.ts');

const HOME_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/HomeScreen.kt'),
  'utf8',
);
const ACTIVITY_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainActivity.kt'),
  'utf8',
);
const BACKUP_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/BackupManager.kt'),
  'utf8',
);

const CATEGORIES: readonly GateCategory[] = [
  { id: 1, name: '默认', isProtected: false },
  { id: 7, name: '私密', isProtected: true },
];
const BOOKS: readonly GateBook[] = [
  { id: 10, category: '私密' },   // books[0] 恰好在受保护分类里
  { id: 11, category: '默认' },
  { id: 12, category: '私密' },
];

async function serviceWith(pin = '123456'): Promise<PrivacyService> {
  const service = new PrivacyService(new MemorySecureStore());
  expect(await service.enable(pin)).toBe(true);
  return service;
}

describe('Kotlin 的拦截点全都不在阅读器里（所以在 iOS 只能抬到路由层）', () => {
  it('HomeScreen 里三条判据逐字存在', () => {
    expect(HOME_KT).toContain('val favoritesLocked = favoritesProtected && privacyModeEnabled && !favoritesUnlocked');
    expect(HOME_KT).toContain('protectedCategoryNames: Set<String> = emptySet(),');
    expect(HOME_KT).toContain('protectedCategoryNames - unlockedNames');
  });

  it('统计页/设置页的 PIN 通路由 MainActivity 注入（`onVerifyPrivacyPin`）', () => {
    const injections = [...ACTIVITY_KT.matchAll(/onVerifyPrivacyPin = \{ pin -> viewModel\.verifyPrivacyPin\(pin\) \}/g)];
    // 底部 tab 设置（L1204）+ 独立设置页（L1308）
    expect(injections.length).toBeGreaterThanOrEqual(2);
    expect(ACTIVITY_KT).toContain('onUnlockCategory = { cat, pin -> viewModel.unlockCategory(cat.id, pin) }');
  });

  it('发送侧 `authorizeProtectedExport` 与接收侧 `isEnabled` 才是传输闸门', () => {
    expect(BACKUP_KT).toContain('PrivacyManager(context).verifyPin(pin)');
    expect(BACKUP_KT).toContain('require(!preview.containsProtected || PrivacyManager(context).isEnabled())');
  });
});

/* ══════════════════ ① 书架 / ② 书库 ══════════════════ */

describe('①书架 ②书库：受保护分类的书在列表层面就不可见', () => {
  it('书架：分类锁 + Hero 卡 + 收藏锁三条判据都在，且走 `getPrivacyService()`', () => {
    expect(HOME).toContain('const inaccessibleCategories = useMemo<ReadonlySet<string>>');
    expect(HOME).toContain('heroCategoryLocked({');
    expect(HOME).toContain('const favsLocked = favoritesLocked(favoritesProtected, privacyModeEnabled, favoritesUnlocked)');
    // 授权来源唯一：服务快照的订阅
    expect(HOME).toContain("setUnlockedCategoryIds(new Set(state.unlockedCategoryIds))");
    expect(HOME).toContain('getPrivacyService().canAccessCategory(cat)');
  });

  it('书库：下载中心按服务遮封面（`downloadCoverHidden`），来源是服务快照', () => {
    expect(DOWNLOADS).toContain('privacy.unlockedCategoryIds.includes(category.id)');
    expect(DOWNLOADS).toContain('getPrivacyService()');
    // 发现页也不把受保护分类的「正在阅读」喂给推荐
    expect(DISCOVER).toContain('privacy.enabled && protectedNames.has(book.category)');
  });
});

/* ══════════════════ ③ 统计 ══════════════════ */

describe('③统计：点记录打开受保护书 → 仍要过阅读器闸门', () => {
  it('StatisticsTab 只负责导航，不开授权（注释里写明的契约）', () => {
    expect(STATS).toContain('await state.openBook(bookId)');
    expect(STATS).toContain("after.setRoute(row.contentType === 'COMIC' ? 'comicReader' : 'reader')");
    // 统计页**不**调用 unlockCategory / unlockFavorites。
    expect(STATS).not.toContain('unlockCategory');
    expect(STATS).not.toContain('unlockFavorites');
  });

  it('统计写入本身也按受保护分类跳过（`ReadingStatisticsWriter.mayRecord`）', () => {
    expect(STATS_WRITER).toContain('const privacy = await this.privacy.ready()');
    expect(STATS_WRITER).toContain('return !category?.isProtected');
    expect(STATS_WRITER).toContain('if (await this.prefs.incognitoBrowsingEnabled()) return false');
  });
});

/* ══════════════════ ④ 阅读器 / ⑤ 漫画阅读器 ══════════════════ */

describe('④阅读器 ⑤漫画阅读器：同一个闸门包住两条路由', () => {
  it('App.tsx 用 ReaderPrivacyGate 包住 reader 与 comicReader，且只有这两处', () => {
    expect(APP).toContain("{route === 'reader' ? <ReaderPrivacyGate><ReaderPage /></ReaderPrivacyGate> : null}");
    expect(APP).toContain("{route === 'comicReader' ? <ReaderPrivacyGate><LocalComicReaderRoute /></ReaderPrivacyGate> : null}");
    const uses = [...APP.matchAll(/<ReaderPrivacyGate>/g)];
    expect(uses).toHaveLength(2);
  });

  it('闸门只认 `PrivacyService.canAccessCategory`（不自己重算三元组）', () => {
    expect(GATE).toContain('canAccess: (category) => service.canAccessCategory(category)');
    expect(GATE).toContain('service.unlockCategory(categoryId, pin)');
    // 反证：闸门里不得直接读 enabled/unlockedCategoryIds 做判定
    expect(GATE).not.toContain('privacy.enabled && category');
    expect(GATE).not.toContain('privacy.unlockedCategoryIds.includes');
  });

  it('漫画相邻卷导航也按同一服务过滤（受保护未解锁的卷不出现在上一卷/下一卷）', () => {
    expect(COMIC_ROUTE).toContain('return service.canAccessCategory({ id: category.id ?? 0, isProtected: true })');
    expect(COMIC_ROUTE).toContain('category.isProtected !== 1 || input.canAccessProtected(category)');
  });

  it('「我喜欢的」在漫画/阅读上下文里同样按服务放行', () => {
    expect(FAVVIS).toContain('return privacy.loaded && (!privacy.enabled || protectedFavorites === false || privacy.favoritesUnlocked)');
  });
});

describe('④⑤ 深链 / 冷启动恢复：受保护的书不能靠直连路由打开', () => {
  it('闸门的书解析口径与阅读器**完全一致**（`books.find(id) ?? books[0]`）', () => {
    // 阅读器那条式子（只读源码钉住）
    expect(src('ui/pages/ReaderPage.tsx')).toContain(
      'books.find((item) => item.id === currentBookId) ?? books[0] ?? null',
    );
    // 闸门用同一个纯函数
    expect(GATE_CORE).toContain('return books.find((item) => item.id === bookId) ?? books[0] ?? null;');
    expect(resolveReaderBook(null, BOOKS)).toEqual({ id: 10, category: '私密' });
    expect(resolveReaderBook(999, BOOKS)).toEqual({ id: 10, category: '私密' });
    expect(resolveReaderBook(11, BOOKS)).toEqual({ id: 11, category: '默认' });
    expect(resolveReaderBook(11, [])).toBeNull();
  });

  it('`currentBookId === null`（深链不带 id）→ 仍按 `books[0]` 判定，受保护就锁', async () => {
    const service = await serviceWith();
    expect(
      readerGateDecision({
        privacyLoaded: true,
        libraryReady: true,
        bookId: null,
        books: BOOKS,
        categories: CATEGORIES,
        canAccess: (category) => service.canAccessCategory(category),
      }),
    ).toEqual({ kind: 'locked', categoryId: 7 });
  });

  it('`currentBookId` 指向已删除的书 → 回落 `books[0]`，不因 id 失配而放行', async () => {
    const service = await serviceWith();
    expect(
      readerGateDecision({
        privacyLoaded: true,
        libraryReady: true,
        bookId: 424242,
        books: BOOKS,
        categories: CATEGORIES,
        canAccess: (category) => service.canAccessCategory(category),
      }),
    ).toEqual({ kind: 'locked', categoryId: 7 });
  });

  it('解锁那一本所在分类之后才放行；换到另一本受保护的书仍要再验', async () => {
    const service = await serviceWith();
    const canAccess = (category: GateCategory): boolean => service.canAccessCategory(category);
    const decide = (bookId: number | null) =>
      readerGateDecision({ privacyLoaded: true, libraryReady: true, bookId, books: BOOKS, categories: CATEGORIES, canAccess });

    expect(decide(12)).toEqual({ kind: 'locked', categoryId: 7 });
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(decide(12)).toEqual({ kind: 'open' });
    expect(decide(null)).toEqual({ kind: 'open' });   // books[0] 同属分类 7
    // 未受保护的书一直放行
    expect(decide(11)).toEqual({ kind: 'open' });
    // 切后台锁回去
    service.lock();
    expect(decide(12)).toEqual({ kind: 'locked', categoryId: 7 });
  });

  it('隐私未加载 / 书库未就绪一律 fail closed（不放行也不报「无内容」）', () => {
    const canAccess = (): boolean => true;   // 即使判定函数说「可访问」
    expect(
      readerGateDecision({ privacyLoaded: false, libraryReady: true, bookId: 10, books: BOOKS, categories: CATEGORIES, canAccess }),
    ).toEqual({ kind: 'checking' });
    expect(
      readerGateDecision({ privacyLoaded: true, libraryReady: false, bookId: 10, books: BOOKS, categories: CATEGORIES, canAccess }),
    ).toEqual({ kind: 'pending' });
  });

  it('隐私模式关闭时受保护分类照常可读（Kotlin：分类标记保留但开关关闭期间不生效）', async () => {
    const service = await serviceWith();
    expect(await service.disable('123456')).toBe(true);
    expect(
      readerGateDecision({
        privacyLoaded: true,
        libraryReady: true,
        bookId: 12,
        books: BOOKS,
        categories: CATEGORIES,
        canAccess: (category) => service.canAccessCategory(category),
      }),
    ).toEqual({ kind: 'open' });
  });

  it('分类行缺失（分类被删）按 Android `protectedCategoryNames` 同名语义放行', () => {
    expect(categoryOfBook({ id: 10, category: '已删除的分类' }, CATEGORIES)).toBeNull();
    expect(
      readerGateDecision({
        privacyLoaded: true,
        libraryReady: true,
        bookId: 10,
        books: [{ id: 10, category: '已删除的分类' }],
        categories: CATEGORIES,
        canAccess: () => false,
      }),
    ).toEqual({ kind: 'open' });
  });
});

/* ══════════════════ ⑥ 传输 / 备份 ══════════════════ */

describe('⑥传输备份：导出、导入、撤销三条都读同一个服务', () => {
  it('导出：受保护内容必须带 PIN 重新验证（不是「之前验过一次就一直放」）', () => {
    expect(EXPORT).toContain("await getPrivacyService().verify(options.pin)");
    expect(EXPORT).toContain('if (selection.protectedAuthorized)');
  });

  it('导入：接收端没开隐私 PIN 就拒绝导入受保护内容', () => {
    expect(IMPORT).toContain('const privacy = await getPrivacyService().ready()');
    expect(IMPORT).toContain("requireTransfer(!archive.preview.containsProtected || privacy.enabled");
  });

  it('撤销整机迁移：`needsPin` 与 PIN 校验都来自服务', () => {
    expect(UNDO).toContain('needsPin: (await getPrivacyService().ready()).enabled');
    expect(UNDO).toContain("requireTransfer(!enabled || pin && await privacy.verify(pin)");
  });

  it('自动备份**不带**受保护内容（Kotlin `ExportSelection()` 默认值）', () => {
    expect(src('platform/autoBackupRuntime.ts')).toContain('protectedAuthorized: false');
  });
});
