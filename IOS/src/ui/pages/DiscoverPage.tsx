import { openDownloadCenter } from '@ui/components/library/DownloadCenter';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AppLanguage, getAppLanguage, tr } from '@core/i18n';
import { getLibraryRuntime, type LibraryRuntime } from '@core/library/libraryRuntime';
import { requestFavoriteAdd, subscribeFavoriteCommitted } from '@core/library/favoriteAddController';
import type { DiscoverController } from '@core/discover/controller';
import { acceptsDiscoverSource } from '@core/discover/controller';
import { DISCOVER_DIMENSIONS, catalogRanges, compactMetric, discoverIdentity, discoverTags, mergeDiscoverEntries, normalizeIdentity,
  personalizeWorks, type DiscoverDimension, type DiscoverPartition, type DiscoverWork } from '@core/discover/models';
import { discoverCardTags, discoverSkeletonCount, discoverSkeletonLayout, metric, trendLabel, type DiscoverCardLayout } from '@core/discover/cards';
import { DISCOVER_CATEGORIES, DISCOVER_ALL_CATEGORIES, categoryLabels, matchesCategories } from '@core/discover/taxonomy';
import { allStatusesLabel, discoverStatusOf, discoverStatusScope, filterWorkStatus, serialLabel, workStatusOf } from '@core/discover/status';
import type { FavoriteEntity } from '@core/library/favoriteTypes';
import type { SearchBook } from '@core/source/searchBook';
import { isKnownComicAuthor } from '@core/source/comicInfo';
import { MascotSpriteSheet } from '@core/mascot';
import { getDiscoverRuntime } from '@platform/discoverRuntime';
import { shareFavorites } from '@ui/lib/shareFavorites';
import { useAppStore } from '@ui/state/appStore';
import { openOnlineBook } from '@ui/lib/openOnlineBook';
import { showToast } from '@ui/toast';
import { useFavoriteVisibility } from '@ui/hooks/useFavoriteVisibility';
import { getPrivacyService } from '@platform/privacyRuntime';
import { GlassCard } from '@ui/components/GlassCard';
import { WenkuSectionHeader } from '@ui/components/wenku/WenkuSectionHeader';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
import { SourceCover } from '@ui/components/discover/SourceCover';
import { DiscoverNovelDetails } from '@ui/components/discover/DiscoverNovelDetails';
import { DiscoverEmptyState } from '@ui/components/discover/DiscoverEmptyState';
import { DiscoverSkeleton } from '@ui/components/discover/DiscoverCards';
import { DiscoverSettingToggle } from '@ui/components/discover/DiscoverSettings';
import {
  CACHE_HOUR_OPTIONS, CACHE_SETTING, DISCOVER_LAYOUT_OPTIONS, GREEN_RISE_SETTING, PERSONALIZATION_SETTING,
  UNBLOCK_ALL_LABEL, blockedRows, cacheHoursSelection, cacheHoursValue, shouldClearCacheOnToggle, showsCacheHours,
} from '@core/discover/settingsModel';
import '../../styles/discover.css';

function Sheet({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      const nodes = [...(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input,select,[tabindex="0"]') ?? [])];
      if (!nodes.length) return;
      const first = nodes[0]!, last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); if (previous instanceof HTMLElement) previous.focus(); };
  }, [onClose]);
  return createPortal(<div className="discover-sheet-backdrop" onClick={onClose} role="presentation"><div ref={panel} className="discover-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
    <header><h2>{title}</h2><button onClick={onClose} aria-label={tr('关闭')}>×</button></header><div className="discover-sheet-content">{children}</div><button className="discover-primary" onClick={onClose}>{tr('完成')}</button></div></div>, document.body);
}

/**
 * `DiscoverScreen.kt` L227-229 / L283-299：`splitAt = 960.dp`、`landscapeOnly = true`。
 * Android 用 `AdaptiveWorkspace` 决定是否分栏；iOS 没有分栏容器，这里按同一门槛
 * （实宽 ≥960 且横屏）在页面内切换结构，而不是让筛选区在两种形态里都占位。
 */
function useDiscoverSplitLayout(): boolean {
  const read = (): boolean => typeof window !== 'undefined' && window.innerWidth >= 960 && window.innerWidth > window.innerHeight;
  const [split, setSplit] = useState(read);
  useEffect(() => {
    const update = (): void => setSplit(read());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('orientationchange', update); };
  }, []);
  return split;
}

/**
 * `com.example.i18n.sourcesOf(active, total)`（Kotlin `Strings.kt` L3203-3204）：
 * `来源 $active / $total` / `Sources $active / $total`。TS 词表里还没有这条函数式文案。
 */
function sourcesOfLabel(active: number, total: number): string {
  const body = `${String(active)} / ${String(total)}`;
  return getAppLanguage() === AppLanguage.EN ? `Sources ${body}` : `来源 ${body}`;
}

function discoverResultStatus(loading: boolean, count: number, sources: number, failed: number): string {
  const en = getAppLanguage() === AppLanguage.EN;
  if (loading) return en ? 'Loading works…' : '正在加载原站作品…';
  if (count > 0) return en ? `${count} ${count === 1 ? 'result' : 'results'}` : `共 ${count} 部作品`;
  if (!sources) return en ? 'No available sources' : '还没有可用书源';
  if (failed >= sources) return en ? 'Could not connect to sources' : '暂时无法连接书源';
  if (failed) return en ? 'No results. Some sources are unavailable.' : '暂无匹配作品，部分书源无法连接';
  return en ? 'No matching works' : '暂无匹配作品';
}

export function DiscoverPage({ refreshRequest = 0 }: { refreshRequest?: number }) {
  const [partition, setPartition] = useState<DiscoverPartition>('COMIC');
  const [loaded, setLoaded] = useState<{ partition: DiscoverPartition; controller: DiscoverController } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runtime = getLibraryRuntime();
  useEffect(() => {
    let cancelled = false;
    if (!runtime?.sourceManager) return;
    void getDiscoverRuntime(runtime.sourceManager, partition).then((controller) => { if (!cancelled) setLoaded({ partition, controller }); })
      .catch((error: unknown) => { if (!cancelled) setError(error instanceof Error ? error.message : '发现初始化失败'); });
    return () => { cancelled = true; };
  }, [runtime, partition]);
  if (!runtime || loaded?.partition !== partition) return <main className="discover-page"><p role={error ? 'alert' : 'status'}>{error ?? '正在准备发现…'}</p></main>;
  return <DiscoverPartitionPage key={partition} runtime={runtime} model={loaded.controller} partition={partition} onPartition={setPartition} refreshRequest={refreshRequest} />;
}

/** Keep settings scoped to the currently selected comic/novel partition. */
function DiscoverPreferences({ store, onClose }: { store: DiscoverController['store']; onClose(): void }) {
  const cacheEnabled = store.flag('cache', CACHE_SETTING.defaultChecked);
  const hours = cacheHoursSelection(store.string('cache_hours', '24'));
  const blocked = blockedRows(store.blockedWorks());
  const en = getAppLanguage() === AppLanguage.EN;
  const clearCache = (announce: boolean): void => {
    void store.clearCache().then(() => {
      if (announce) showToast(en ? 'Offline cache cleared' : '离线缓存已清除');
    }).catch(() => showToast(en ? 'Could not clear cache' : '清除缓存失败，请重试'));
  };
  return (
    <Sheet title={tr('发现设置')} onClose={onClose}>
      <h3>{tr('浏览布局')}</h3>
      <div className="discover-chips">
        {DISCOVER_LAYOUT_OPTIONS.map(({ name, label }) => (
          <button key={name} aria-pressed={store.string('layout', 'GRID') === name}
            onClick={() => store.put('layout', name)}>{tr(label)}</button>
        ))}
      </div>
      <DiscoverSettingToggle title={tr(PERSONALIZATION_SETTING.title)} description={tr(PERSONALIZATION_SETTING.description)}
        checked={store.flag('personalization')} onChange={(next) => store.put('personalization', next)} />
      <DiscoverSettingToggle title={tr(GREEN_RISE_SETTING.title)} description={tr(GREEN_RISE_SETTING.description)}
        checked={store.flag('green_rise', false)} onChange={(next) => store.put('green_rise', next)} />
      <DiscoverSettingToggle title={tr(CACHE_SETTING.title)} description={tr(CACHE_SETTING.description)}
        checked={cacheEnabled} onChange={(next) => {
          store.put('cache', next);
          if (shouldClearCacheOnToggle(next)) clearCache(false);
        }} />
      {showsCacheHours(cacheEnabled) && (
        <div className="discover-chips" role="group" aria-label={en ? 'Cache duration' : '缓存有效期'}>
          {CACHE_HOUR_OPTIONS.map((option) => (
            <button key={option.hours} aria-pressed={hours === option.hours}
              onClick={() => store.put('cache_hours', cacheHoursValue(option.hours))}>{tr(option.label)}</button>
          ))}
        </div>
      )}
      <button className="discover-option" onClick={() => clearCache(true)}>{tr('清除离线缓存')}</button>
      <h3>{tr('屏蔽管理')}</h3>
      {blocked.length === 0 ? <p>{tr('还没有屏蔽作品')}</p> : (
        <>
          {blocked.map((row) => (
            <button className="discover-option" key={row.key} onClick={() => store.unblock(row.key)}>
              {en ? `Unblock · ${row.title}` : row.label}
            </button>
          ))}
          <button className="discover-option" onClick={() => store.clearBlocked()}>{tr(UNBLOCK_ALL_LABEL)}</button>
        </>
      )}
    </Sheet>
  );
}

function DiscoverPartitionPage({ runtime, model, partition, onPartition, refreshRequest }: { runtime: LibraryRuntime; model: DiscoverController; partition: DiscoverPartition; onPartition(partition: DiscoverPartition): void; refreshRequest: number }) {
  const store = model.store, manager = model.manager;
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  const revision = useSyncExternalStore(store.subscribe, store.getRevision, store.getRevision);
  const available = useSyncExternalStore(useCallback((listener) => manager.availableSources.subscribe(listener), [manager]), useCallback(() => manager.availableSources.value, [manager]));
  const [sourceId, setSourceId] = useState(() => {
    const last = store.string('last_source', 'aggregate');
    return available.some((item) => item.id === last && acceptsDiscoverSource(partition, item)) ? last : 'aggregate';
  });
  const [dimension, setDimension] = useState<DiscoverDimension>(() => store.string('last_dimension', 'UPDATES') === 'RANKING' ? 'RANKING' : 'UPDATES');
  const [range, setRange] = useState(() => {
    const saved = store.string(`range_${dimension}`, DISCOVER_DIMENSIONS[dimension].ranges[0]);
    return (DISCOVER_DIMENSIONS[dimension].ranges as readonly string[]).includes(saved) ? saved : DISCOVER_DIMENSIONS[dimension].ranges[0];
  });
  const [feed, setFeed] = useState<string | null>(() => store.string(`feed_${sourceId}`, 'native') || null);
  const [category, setCategory] = useState<string | null>(() => store.string(`category_${sourceId}`, '') || null);
  const [selected, setSelected] = useState(() => [...store.selection('categories')].filter((id) => !DISCOVER_CATEGORIES.some((root) => root.id === id)));
  /**
   * Kotlin `DiscoverScreen.kt:134` `var statusFilter by rememberSaveable(sourceId) { mutableStateOf(AppLocale.t("全部")) }`
   * —— 初值就是**本地化后的**「全部」，因为全文各处都拿它当哨兵比较
   * （`filterWorkStatus` 的 `status == t("全部")`、空态分支的 `statusFilter != t("全部")`）。
   */
  const [status, setStatus] = useState(allStatusesLabel);
  const [sheet, setSheet] = useState<'sources' | 'categories' | 'settings' | 'notices' | null>(null);
  const [choice, setChoice] = useState<DiscoverWork | null>(null);
  const [novel, setNovel] = useState<SearchBook | null>(null);
  const [favorites, setFavorites] = useState<FavoriteEntity[]>([]);
  const favoritesVisible = useFavoriteVisibility();
  const [scan, setScan] = useState(0);
  const [pullDistance, setPullDistance] = useState(0);
  const sentinel = useRef<HTMLDivElement | null>(null), scroll = useRef<HTMLElement | null>(null);
  const sources = available.filter((source) => acceptsDiscoverSource(partition, source));
  const [coverRevision, setCoverRevision] = useState(0);
  const [sourceSearch, setSourceSearch] = useState('');
  const matchingSources = sources.filter(({ name, id }) => (name + ' ' + id).toLowerCase().includes(sourceSearch.trim().toLowerCase()));
  const actualSourceId = sourceId === 'aggregate' || sources.some((source) => source.id === sourceId) ? sourceId : 'aggregate';
  const catalog = state.catalogs[actualSourceId];
  const scope = discoverStatusScope(dimension, range, feed, category, catalog);
  const effectiveStatus = scope.effectiveStatus(status);
  const queryKey = JSON.stringify([actualSourceId, dimension, range, feed, category, selected, effectiveStatus]);
  const readingBooks = useAppStore((state) => state.books);
  const categories = useAppStore((state) => state.categories);
  const privacyService = getPrivacyService();
  const privacy = useSyncExternalStore(privacyService.subscribe, privacyService.getSnapshot, privacyService.getSnapshot);
  const preferences = useMemo(() => ({ revision, blocked: store.selection('blocked'), personalization: store.flag('personalization') }), [store, revision]);
  const layout = store.string('layout', 'GRID');
  /**
   * `DiscoverScreen.kt:130` `val layout = DiscoverLayout.entries.firstOrNull { it.name == store.string("layout","GRID") } ?: DiscoverLayout.GRID`
   * —— store 里的值非法时回落 GRID（而不是把非法串直接拼进类名）。
   */
  const cardLayout: DiscoverCardLayout =
    layout === 'LIST' || layout === 'LARGE' || layout === 'GRID' ? layout : 'GRID';
  /**
   * `DiscoverScreen.kt:367` 传给 `DiscoverCard` 的布局：
   * `if (dimension == RANKING && nativeFeed == null && nativeCategory == null && selected.isEmpty()) LIST else layout`
   * —— 榜单在无筛选时**强制列表**（聚合榜单要显示名次）。
   */
  const rankingPlain = dimension === 'RANKING' && feed === null && category === null && selected.length === 0;
  const renderedLayout: DiscoverCardLayout = rankingPlain ? 'LIST' : cardLayout;
  const setRoute = useAppStore((state) => state.setRoute);
  useEffect(() => {
    let cancelled = false;
    void runtime.favorites?.favorites().then((items) => { if (!cancelled) setFavorites(items); });
    return () => { cancelled = true; };
  }, [runtime]);
  /** 查重弹窗确认后才真正写库：订阅提交事件补刷一次收藏列表。 */
  useEffect(
    () =>
      subscribeFavoriteCommitted(() => {
        void runtime.favorites?.favorites().then((items) => setFavorites(items));
      }),
    [runtime],
  );
  useEffect(() => () => model.pause(), [model]);
  if (sourceId !== actualSourceId) {
      setSourceId(actualSourceId);
      setFeed('native');
      setCategory(null);
      setStatus(allStatusesLabel());
  }
  useEffect(() => {
    if (sourceId !== actualSourceId) return;
    void model.configure(actualSourceId, { dimension, range, feedId: feed, categoryId: category, standardCategories: selected, status: effectiveStatus === allStatusesLabel() ? null : effectiveStatus });
    store.put('last_source', actualSourceId); store.put('last_dimension', dimension); store.put(`range_${dimension}`, range);
    store.put(`feed_${actualSourceId}`, feed ?? ''); store.put(`category_${actualSourceId}`, category ?? ''); store.put('categories', new Set(selected));
    /* DiscoverScreen.kt:175 `if (nativeFeed != null) store.put("native_feed_$sourceId", nativeFeed!!)` */
    if (feed !== null) store.put(`native_feed_${actualSourceId}`, feed);
  }, [model, store, actualSourceId, dimension, range, feed, category, selected, available, effectiveStatus, sourceId]);
  const rows = useMemo(() => {
    const blocked = preferences.blocked;
    const works = filterWorkStatus(mergeDiscoverEntries(state.entries, dimension, actualSourceId === 'aggregate'), effectiveStatus).filter((work) =>
      !blocked.has(work.key) && !work.variants.some((entry) => blocked.has(discoverIdentity(entry))) && matchesCategories(work.variants.flatMap((entry) => discoverTags(entry.book)), new Set(selected)));
    const authors = new Set((favoritesVisible ? favorites : []).filter((item) => isKnownComicAuthor(item.author)).map((item) => item.author));
    const protectedNames = new Set(categories.filter((item) => item.isProtected).map((item) => item.name));
    const reading = new Set(readingBooks.filter((book) => privacy.loaded && book.lastReadTime > 0 && !(privacy.enabled && protectedNames.has(book.category))).map((book) => normalizeIdentity(book.title)));
    return preferences.personalization && feed === null && category === null ? personalizeWorks(works, dimension, (work) =>
      (work.variants.some((entry) => authors.has(entry.book.author)) ? 1 : 0) - (work.variants.some((entry) => reading.has(normalizeIdentity(entry.book.title))) ? 1 : 0)) : works;
  }, [state.entries, actualSourceId, dimension, effectiveStatus, selected, preferences, favorites, favoritesVisible, readingBooks, privacy, categories, feed, category]);
  useEffect(() => {
    const root = scroll.current;
    if (!root) return;
    root.scrollTop = model.viewport(queryKey);
    return () => model.saveViewport(queryKey, root.scrollTop);
  }, [model, queryKey]);
  useEffect(() => {
    const element = sentinel.current; if (!element || typeof IntersectionObserver === 'undefined' || state.loading || !state.more.length || !rows.length) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void model.more(); }, { root: scroll.current, rootMargin: '350px' });
    observer.observe(element); return () => observer.disconnect();
  }, [model, state.loading, state.more, rows.length]);
  useEffect(() => {
    if (rows.length >= 4 || state.loading || !state.more.length || scan >= 3 || !(selected.length || effectiveStatus !== allStatusesLabel() || !feed && dimension === 'UPDATES' && range !== '最新')) return;
    void model.more().then(() => setScan((value) => value + 1));
  }, [rows.length, state.loading, state.more, model, scan, selected.length, effectiveStatus, feed, dimension, range]);
  const closeSheet = useCallback(() => setSheet(null), []);
  const chooseSource = (id: string): void => { setSourceId(id); setFeed(store.string(`feed_${id}`, 'native') || null); setCategory(store.string(`category_${id}`, '') || null); setStatus(allStatusesLabel()); setScan(0); setSheet(null); };
  const chooseDimension = (next: DiscoverDimension): void => { setFeed(null); setCategory(null); setDimension(next); setRange(store.string(`range_${next}`, DISCOVER_DIMENSIONS[next].ranges[0])); setStatus(allStatusesLabel()); setScan(0); };
  const open = (book: SearchBook): void => {
    const source = manager.getSource(book.sourceId);
    if (!source?.capabilities.supportComic && !source?.capabilities.supportOnlineText) setNovel(book); else openOnlineBook(book);
  };
  const follow = (work: DiscoverWork): void => {
    if (!favoritesVisible) { showToast('请先在书架验证「我喜欢的」隐私密码'); return; }
    const repository = runtime.favorites; if (!repository) return;
    const followed = work.variants.filter((entry) => favorites.some((favorite) => favorite.sourceId === entry.book.sourceId && favorite.comicId === entry.book.id));
    void (async () => {
      if (followed.length) for (const entry of followed) await repository.remove(entry.book.sourceId, entry.book.id);
      // MainViewModel.toggleFavorite（L112-144）：加入收藏先查重，命中候选挂起等用户确认；
      // 取消收藏仍直接落库（L104-106）。
      else await requestFavoriteAdd({ book: work.variants[0]!.book, repository });
      setFavorites(await repository.favorites());
    })().catch((error: unknown) => showToast(error instanceof Error ? error.message : '收藏保存失败'));
  };
  const activeSources = sources.filter((source) => actualSourceId === 'aggregate' || source.id === actualSourceId);
  const activeCatalogs = activeSources.flatMap((source) => state.catalogs[source.id] ? [state.catalogs[source.id]!] : []);
  const ranges = [...DISCOVER_DIMENSIONS[dimension].ranges].filter((range) => !activeCatalogs.length || activeCatalogs.some((catalog) => catalogRanges(catalog, dimension).includes(range)));
  /*
   * DiscoverScreen.kt L248-262 —— 状态行只在「已知状态」且 `showStatusChoices` 时出现，
   * 且「停更」「状态未知」只在数据里真的存在时才追加。此前 iOS 无条件恒显五项，
   * 于是 Android 手机上根本没有「停更」时，iOS 仍会给出一个永远筛不出东西的 chip。
   */
  const serializedLabels = new Set([tr('连载'), tr('完结')]);
  const statusKnown = activeCatalogs.some((catalog) =>
    catalog.statuses.length > 0 ||
    catalog.categories.some((item) => serializedLabels.has(serialLabel(item.label)))) ||
    state.entries.some((entry) =>
      activeSources.some((source) => source.id === entry.book.sourceId) &&
      serializedLabels.has(serialLabel(discoverStatusOf(entry.book))));
  const hasHiatus = state.entries.some((entry) => serialLabel(discoverStatusOf(entry.book)) === tr('停更'));
  const hasUnknownStatus = state.entries.some((entry) => serialLabel(discoverStatusOf(entry.book)) === tr('状态未知'));
  const statusOptions = statusKnown && scope.showStatusChoices
    ? [allStatusesLabel(), tr('连载'), tr('完结'), ...(hasHiatus ? [tr('停更')] : []), ...(hasUnknownStatus ? [tr('状态未知')] : [])]
    : [];
  const refresh = useCallback((): void => { scroll.current?.scrollTo({ top: 0 }); void model.refresh(); setCoverRevision((n) => n + 1); setScan(0); }, [model]);
  const consumedRefresh = useRef(refreshRequest);
  useEffect(() => { if (consumedRefresh.current !== refreshRequest) { consumedRefresh.current = refreshRequest; refresh(); } }, [refreshRequest, refresh]);
  useEffect(() => {
    const root = scroll.current; if (!root) return;
    let start: { x: number; y: number } | null = null, distance = 0;
    const reset = (): void => { start = null; distance = 0; setPullDistance(0); };
    const begin = (event: TouchEvent): void => {
      const touch = event.touches[0];
      if (!state.loading && root.scrollTop <= 0 && event.touches.length === 1 && touch) start = { x: touch.clientX, y: touch.clientY };
    };
    const move = (event: TouchEvent): void => {
      const touch = event.touches[0]; if (!start || !touch) return;
      const dy = touch.clientY - start.y;
      if (event.touches.length !== 1 || dy < 0 || Math.abs(touch.clientX - start.x) > Math.max(16, dy)) { reset(); return; }
      if (dy > 12 && event.cancelable) event.preventDefault();
      distance = Math.min(120, Math.max(0, dy - 12) * 0.55); setPullDistance(distance);
    };
    const end = (): void => { const shouldRefresh = distance >= 64; reset(); if (shouldRefresh) refresh(); };
    root.addEventListener('touchstart', begin, { passive: true }); root.addEventListener('touchmove', move, { passive: false });
    root.addEventListener('touchend', end); root.addEventListener('touchcancel', reset);
    return () => { root.removeEventListener('touchstart', begin); root.removeEventListener('touchmove', move); root.removeEventListener('touchend', end); root.removeEventListener('touchcancel', reset); };
  }, [refresh, state.loading]);
  /** DiscoverScreen.kt L325 `rows.flatMap { it.variants }.map { it.book.sourceId }.distinct().size`。 */
  const participantCount = rows
    .flatMap((work) => work.variants)
    .map((entry) => entry.book.sourceId)
    .filter((id, position, all) => all.indexOf(id) === position).length;
  /*
   * Android `AdaptiveWorkspace` 在非分栏时把 `browseControls()` 作为 grid 的首个
   * item 渲染（L319-321），结果头紧随其后；分栏时筛选整体搬到左栏。两条路径共用
   * 同一份控件 JSX，不复制内容。
   */
  const splitLayout = useDiscoverSplitLayout();
  const sourceProgress = (
    <button type="button" className="discover-source-progress" onClick={() => setSheet('notices')}>
      {state.pendingSources.length ? '加载中 ' + Math.max(0, activeSources.length - state.pendingSources.length) + ' / ' + activeSources.length :
        actualSourceId === 'aggregate' ? <span>{sourcesOfLabel(participantCount, sources.length)}</span> : tr('书源状态')}
      <WenkuIcon symbol="Forward" size={14} />
    </button>
  );
  const browseControls = <>
    {/* DiscoverScreen.kt L290-299：`DISCOVER / FILTERS` 只出现在 `AdaptiveWorkspace` 的
        `split` 侧栏（实宽 ≥960dp 且横屏）。手机/竖屏 Android 只在结果区上方出
        `01 / BROWSE / CATALOGUE`，这一块在分栏之外不渲染。 */}
    {splitLayout ? <WenkuSectionHeader index="01" latin="DISCOVER / FILTERS" title={tr('浏览筛选')} /> : null}
    <div className="discover-partitions" role="tablist" aria-label={getAppLanguage() === AppLanguage.EN ? 'Discover content' : '发现内容'}>
      <button type="button" role="tab" aria-selected={partition === 'COMIC'} onClick={() => onPartition('COMIC')}>
        <WenkuIcon symbol="Image" size={18} active={partition === 'COMIC'} />
        <span>{tr('漫画')}</span>
      </button>
      <button type="button" role="tab" aria-selected={partition === 'NOVEL'} onClick={() => onPartition('NOVEL')}>
        <WenkuIcon symbol="Book" size={18} active={partition === 'NOVEL'} />
        <span>{tr('小说')}</span>
      </button>
    </div>
    <GlassCard className="discover-filters" padding={12}>
      <div className="discover-chips"><button aria-pressed={feed !== null || category !== null} onClick={() => { setFeed('native'); setCategory(null); setStatus(allStatusesLabel()); }}>{tr('原站推荐')}</button><button aria-pressed={feed === null && category === null && dimension === 'UPDATES'} onClick={() => chooseDimension('UPDATES')}>{tr('更新')}</button><button aria-pressed={feed === null && category === null && dimension === 'RANKING'} onClick={() => chooseDimension('RANKING')}>{tr('榜单')}</button></div>
      <div className="discover-toolbar"><button onClick={() => { setSourceSearch(''); setSheet('sources'); }}>{actualSourceId === 'aggregate' ? '聚合发现' : manager.getSource(actualSourceId)?.name ?? tr('选择书源')} ▾</button><button onClick={() => { setSheet('categories'); if (actualSourceId !== 'aggregate') void model.loadCategories(actualSourceId); }}>分类{selected.length ? ` · ${selected.length}` : ''}</button><button aria-label={tr('刷新发现')} onClick={refresh}><WenkuIcon symbol="Refresh" size={18} /></button></div>
      {!feed && !category && <div className="discover-chips" aria-label="榜单范围">{ranges.map((value) => <button key={value} aria-pressed={range === value} onClick={() => { setRange(value); setScan(0); }}>{tr(value)}</button>)}</div>}
      {feed && catalog && catalog.feeds.length > 1 && <label className="discover-select-label">原站频道<select aria-label="原站频道" value={feed} onChange={(event) => { setFeed(event.target.value); setCategory(null); setStatus(allStatusesLabel()); }}><option value="native">{tr('原站推荐')}</option>{catalog.feeds.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
      {statusOptions.length > 0 && <div className="discover-chips" aria-label="连载状态">{statusOptions.map((value) => <button key={value} aria-pressed={status === value} onClick={() => { setStatus(value); setScan(0); }}>{value}</button>)}</div>}
      {scope.hint && <p className="discover-muted">{scope.hint}</p>}
      {selected.length > 0 && <div className="discover-chips">{selected.map((id) => <button key={id} onClick={() => { setSelected((values) => values.filter((value) => value !== id)); setScan(0); }}>{DISCOVER_ALL_CATEGORIES.find((category) => category.id === id)?.label ?? id} ×</button>)}<button onClick={() => setSelected([])}>{tr('清空')}</button></div>}
    </GlassCard>
  </>;
  return <main className="discover-page" ref={scroll} data-testid="discover-page" data-split={splitLayout ? 'true' : 'false'}>
    {pullDistance > 0 && <p className="discover-pull" role="status" style={{ height: pullDistance }}>{pullDistance >= 64 ? '松开刷新' : '下拉刷新'}</p>}
    {/*
     * DiscoverScreen.kt L271-282 `CollapsingTabScreenHeader(title = t("发现"), subtitle = "DISCOVER",
     * trailing = { downloadEntry(); PullOutIconButton(Icons.Outlined.Tune, t("发现设置")) })`。
     * 上一版副标题写成 "DISCOVER YOUR NEXT STORY"、齿轮用 `⚙` 文本，并把下载中心留在右下角
     * 悬浮球 —— Android 1.6.11 的页头是「标题 + DISCOVER 副标题」，右侧同时有
     * 下载任务入口和 Tune（设置）两颗图标按钮。
     */}
    <GlassCard className="discover-header-card" padding={0}>
      <header className="discover-header">
        <div className="discover-header__copy"><h1>{tr('发现')}</h1><p>DISCOVER</p></div>
        <div className="discover-header__actions">
          <button type="button" className="discover-download-entry" aria-label={tr('下载任务')} onClick={openDownloadCenter}>
            <WenkuIcon symbol="Download" size={22} />
          </button>
          {/* 保留「发现设置」这条真实用户路由：Android 的 Tune 图标 → `showSettings = true`。 */}
          <button type="button" className="discover-icon-button" aria-label={tr('发现设置')} onClick={() => setSheet('settings')}>
            <WenkuIcon symbol="Sliders" size={22} />
          </button>
        </div>
      </header>
    </GlassCard>
    <div className="discover-workspace">
      <div className="discover-controls">
        {splitLayout ? browseControls : null}
      </div>
      <div className="discover-results-pane">
        {splitLayout ? null : browseControls}
        {/* DiscoverScreen.kt L322–340：空态只留聚合进度，有作品才显示结果标题。 */}
        {rows.length > 0 ? (
          <WenkuSectionHeader
            index="01"
            latin="BROWSE / CATALOGUE"
            title={tr('浏览结果')}
            trailing={sourceProgress}
          />
        ) : actualSourceId === 'aggregate' ? sourceProgress : null}
    {/* DiscoverScreen.kt L343-355 `discover_error_summary` 的两支文案：
        `if (rows.isEmpty()) t("连接中断，已保留上次内容") else "${state.errors.size} 个书源暂时连接不上"`，
        右侧两颗按钮 `t("重试")` → `model::retry`、`t("查看详情")` → 打开来源详情面板。
        此前这里是自造的固定文案 + 逐源错误行（Kotlin 在该位置不显示逐源错误，那是详情面板的内容）。 */}
    {Object.keys(state.errors).length > 0 && (
      <GlassCard className="discover-source-status">
        {/* DiscoverScreen.kt L344-354：`Row(verticalAlignment = CenterVertically)`，
            文案 `Modifier.weight(1f)`，右侧两颗 `PullOutIconButton(glyphSize = 18.dp)`。 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <p style={{ flex: 1, margin: 0 }}>{rows.length === 0 ? (state.loading ? '部分书源未响应，其他书源仍在加载' : '暂时无法连接书源') : `${String(Object.keys(state.errors).length)} 个书源暂时连接不上`}</p>
          <button type="button" onClick={() => { void model.retry(); }}>{tr('重试')}</button>
          <button type="button" onClick={() => setSheet('notices')}>{tr('查看详情')}</button>
        </div>
      </GlassCard>
    )}
    {state.cached && rows.length > 0 && <p className="discover-muted">部分内容来自缓存</p>}
    {!sources.length && <GlassCard><h2>还没有可用书源</h2><p>启用书源后，发现会展示原站提供的真实作品。</p><button onClick={() => setRoute('sourceManagement')}>书源管理</button></GlassCard>}
    {/* DiscoverScreen.kt L356-364：标题与动作看「有分类 **或** 状态不是全部」，
        **说明**第二支只看「有分类」—— Kotlin 原文就是这种不对称，不要「顺手统一」。 */}
    {rows.length === 0 && !state.loading && sources.length > 0 && (
      <DiscoverEmptyState
        mascot={selected.length > 0 ? MascotSpriteSheet.sadDrawable : MascotSpriteSheet.idleDrawable}
        title={
          state.more.length > 0
            ? tr('已加载作品暂无匹配')
            : selected.length > 0 || status !== allStatusesLabel()
              ? tr('换个分类，遇见新故事')
              : tr('这个书源暂时没有数据')
        }
        description={
          state.more.length > 0
            ? tr('还有更多原站内容，可以继续查找')
            : selected.length > 0
              ? tr('试试其他分类，或清除筛选继续浏览')
              : tr('下拉刷新，或换个书源继续发现')
        }
        actionLabel={
          state.more.length > 0
            ? tr('继续查找')
            : selected.length > 0 || status !== allStatusesLabel()
              ? tr('清除筛选')
              : feed === 'native' && !category ? tr('选择书源') : tr('原站推荐')
        }
        onAction={() => {
          if (state.more.length > 0) void model.more();
          else if (selected.length > 0 || status !== allStatusesLabel()) {
            setSelected([]);
            setStatus(allStatusesLabel());
          } else if (feed === 'native' && !category) { setSourceSearch(''); setSheet('sources'); }
          else { setCategory(null); setFeed('native'); }
        }}
      />
    )}
    <section className={`discover-results discover-results--${renderedLayout.toLowerCase()}`} aria-label={getAppLanguage() === AppLanguage.EN ? 'Discover results' : '发现作品'} aria-busy={state.loading}>{rows.map((work, index) => {
      const first = work.variants[0]!, book = first.book;
      const followed = favoritesVisible && work.variants.some((entry) => favorites.some((favorite) => favorite.sourceId === entry.book.sourceId && favorite.comicId === entry.book.id));
      /*
       * DiscoverCards.kt L95 / L117 / L134 —— TagRow 三个调用点的参数各不相同：
       *   LIST  `TagRow(work.tags, workStatus(work).takeUnless { it == "状态未知" })`
       *   GRID  `TagRow(work.tags.take(2))`
       *   LARGE `TagRow(work.tags)`
       * 且 TagRow 内部是「最多 3 个 + `+N` 溢出」，不是原来那句 `slice(0, 4)`。
       */
      const workTags = categoryLabels(work.variants.flatMap((entry) => discoverTags(entry.book)));
      const tagRow = discoverCardTags(workTags, renderedLayout, workStatusOf(work), tr('状态未知'));
      /*
       * DiscoverCards.kt L288-303 `metric(work, dimension)`：UPDATES 取「最新章 · 日期」、
       * DISCUSSION / CLICKS 取**跨源求和**、RANKING 取「源内 #最小名次」，最后拼 origins。
       * 此前是逐字段手拼（只取第一个变体的 discussions/clicks、RANKING 写「原站第 N 名」），
       * 且完全没渲染 `origins`（origin / statistic）。
       */
      const dataLine = metric(work, dimension);
      /*
       * DiscoverScreen.kt L367-368 `rank`：只在 RANKING 且没有原生 feed / 分类 / 标准分类筛选时给；
       * 聚合模式用列表序位（index + 1），单源用 `work.variants.first().rank ?: index + 1`。
       */
      const rank = rankingPlain ? (actualSourceId === 'aggregate' ? index + 1 : first.rank ?? index + 1) : null;
      const serialized = serialLabel(discoverStatusOf(book));
      const trend = trendLabel({ value: dimension === 'RANKING' ? first.rankChange : first.growth, dimension, newEntry: first.newEntry });
      const trendValue = dimension === 'RANKING' ? first.rankChange ?? 0 : first.growth ?? 0;
      const trendTone = first.newEntry ? 'discover-trend-new' : trendValue === 0 ? '' : (trendValue > 0) !== store.flag('green_rise', false) ? 'discover-trend-rise' : 'discover-trend-fall';
      return <GlassCard key={work.key} className="discover-work" padding={0}><button className="discover-work-open" onClick={() => { if (work.variants.length > 1) setChoice(work); else open(book); }} aria-label={`打开 ${book.title}`}>
        <SourceCover key={coverRevision} entry={first} model={model} url={book.cover} title={book.title} source={manager.getSource(book.sourceId)} /><div className="discover-work-copy"><h2>{book.title}</h2><p>{isKnownComicAuthor(book.author) ? book.author : tr('作者未提供')}</p><p className="discover-muted">{rank === null ? '' : `No.${String(rank)} · `}{manager.getSource(book.sourceId)?.name ?? book.sourceId} · {serialized}</p>
        {(tagRow.visible.length > 0 || tagRow.overflow !== null) && <div className="discover-tags">{[...tagRow.visible, ...(tagRow.overflow === null ? [] : [tagRow.overflow])].map((tag) => <span key={tag}>{tag}</span>)}</div>}
        {dataLine !== '' && <p>{dataLine}</p>}
        {trend !== null && <p className={`discover-trend ${trendTone}`}>{trend}</p>}
        {dimension === 'DISCUSSION' && first.discussions !== null && <p>讨论 {compactMetric(first.discussions)}</p>}{dimension === 'CLICKS' && first.clicks !== null && <p>{tr('阅读')} {compactMetric(first.clicks)}</p>}</div></button>
        <div className="discover-card-actions"><button aria-label={`${followed ? tr('取消喜欢') : tr('喜欢')} ${book.title}`} aria-pressed={followed} onClick={() => follow(work)}>{followed ? '♥ 已喜欢' : '♡ 喜欢'}</button><button onClick={() => store.block(work)}>屏蔽</button><button onClick={() => { void shareFavorites([{ sourceId: book.sourceId, comicId: book.id, title: book.title }]).catch((error: unknown) => showToast(error instanceof Error ? error.message : '分享失败，请重试')); }}>{tr('分享')}</button></div></GlassCard>;
    })}</section>
    {/* DiscoverScreen.kt L381-383 `items(if (rows.isEmpty()) 6 else 2) { DiscoverSkeleton(if (RANKING) LIST else layout) }`。 */}
    {state.loading && !rows.length ? (
      <DiscoverSkeleton
        layout={discoverSkeletonLayout(dimension, renderedLayout)}
        count={discoverSkeletonCount(rows.length === 0)}
      />
    ) : null}
    {/* DiscoverScreen.kt L384-386 的收尾句原文是「已看完当前书源的可用内容 · 换个维度继续发现」，
        此前写成了自造的「已显示当前可用作品」。 */}
    <div ref={sentinel} className="discover-load-more">
      {/* Keep one live region outside the busy grid. Announce the filtered total, not each incoming card. */}
      <p role="status" aria-live="polite" aria-atomic="true" className={state.loading ? undefined : 'discover-sr-only'}>
        {discoverResultStatus(state.loading, rows.length, activeSources.length, Object.keys(state.errors).length)}
      </p>
      {!state.loading && (state.more.length > 0
        ? <button type="button" onClick={() => { void model.more(); }}>加载更多</button>
        : rows.length > 0 ? <p>{tr('已看完当前书源的可用内容 · 换个维度继续发现')}</p> : null)}
    </div>
      </div>
    </div>
    {sheet === 'sources' && <Sheet title="选择发现书源" onClose={closeSheet}>
      <input className="discover-source-search" type="search" aria-label="搜索书源" placeholder="搜索书源" value={sourceSearch} onChange={(e) => setSourceSearch(e.target.value)} />
      <button className="discover-option" onClick={() => chooseSource('aggregate')}>聚合发现{actualSourceId === 'aggregate' ? ' ✓' : ''}</button>{matchingSources.map((source) => <button aria-label={source.name} aria-pressed={source.id === actualSourceId} className="discover-option" key={source.id} onClick={() => chooseSource(source.id)}>{source.name}{source.id === actualSourceId ? ' ✓' : ''}</button>)}<button className="discover-option" onClick={() => setRoute('sourceManagement')}>书源管理</button></Sheet>}
    {sheet === 'categories' && <Sheet title="发现分类" onClose={closeSheet}>{catalog && catalog.categories.length > 0 && <label>原站分类<select aria-label="原站分类" value={category ?? ''} onChange={(event) => { setCategory(event.target.value || null); setFeed(event.target.value ? null : 'native'); }}><option value="">不限原站分类</option>{catalog.categories.map((category) => <option key={category.id} value={category.id}>{category.group ? `${category.group} · ` : ''}{category.label}</option>)}</select></label>}{DISCOVER_CATEGORIES.map((root) => <section key={root.id}><h3>{root.label}</h3>{root.children.map((branch) => <div key={branch.id}><h4>{branch.label}</h4><div className="discover-chips">{[branch, ...branch.children].map((item) => <button key={item.id} aria-pressed={selected.includes(item.id)} onClick={() => { setSelected((values) => values.includes(item.id) ? values.filter((id) => id !== item.id) : [...values, item.id]); setScan(0); }}>{item.label}</button>)}</div></div>)}</section>)}</Sheet>}
    {sheet === 'settings' && <DiscoverPreferences store={store} onClose={closeSheet} />}
    {choice && <Sheet title="选择作品来源" onClose={() => setChoice(null)}>{choice.variants.map((entry) => <button className="discover-option" key={entry.book.sourceId} onClick={() => { setChoice(null); open(entry.book); }}>{manager.getSource(entry.book.sourceId)?.name ?? entry.book.sourceId} · {entry.book.title}</button>)}</Sheet>}
    {/* DiscoverScreen.kt L427 `DiscoverSourceStatusSheet` —— trailing 那颗按钮打开的书源状态面板。 */}
    {sheet === 'notices' ? (
      <Sheet title={tr('查看详情')} onClose={closeSheet}>
        {activeSources.map(({ id, name }) => {
          const count = state.entries.filter((entry) => entry.book.sourceId === id).length;
          const error = state.errors[id];
          const pending = state.pendingSources.includes(id);
          return <div key={id} className="discover-source-result">
            <div><strong>{name}</strong><p>{pending ? '正在加载…' : error
              ? error.replace(/https?:\/\/\S+/gi, '').slice(0, 110) || '连接失败'
              : state.notices[id] ?? (count ? '已加载 ' + count + ' 部作品' : '当前条件暂无作品')}</p></div>
            {error && !pending ? <button onClick={() => void model.retry(id)}>{tr('重试')}</button>
              : actualSourceId === 'aggregate' && <button onClick={() => chooseSource(id)}>{tr('查看')}</button>}
          </div>;
        })}
        <button className="discover-option" onClick={() => setRoute('sourceManagement')}>{tr('书源管理')}</button>
      </Sheet>
    ) : null}
    {novel && <DiscoverNovelDetails key={`${novel.sourceId}::${novel.id}`} book={novel} runtime={runtime} onDismiss={() => setNovel(null)} />}
  </main>;
}
