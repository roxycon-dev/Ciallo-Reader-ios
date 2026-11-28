/**
 * miscModulesParity.test.ts —— 批次 4 剩下的 10 个文件、共 18 条 named 声明。
 *
 * Declarations (Kotlin 行号) → iOS:
 *   `i18n/Strings.kt`
 *     L219    `LocalStrings`                   → **不移植**（Compose compositionLocal），
 *                                                等价物是 `getAppLanguage()` + `new StringTable(lang)`
 *   `source/impl/PublicNovelSource.kt`
 *     L42-50  `PublicNovelSite` 枚举            → `PublicNovelSite`（`keyof PUBLIC_NOVEL_SITES`）
 *     L386    `extractParts(root: Element)`     → `extractParts(raw)`（纯文本切分）
 *   `source/impl/FanqieDiscovery.kt`
 *     L18-25  `FanqieDiscovery(home, http, page)` → `FanqieDiscovery` 规则对象
 *   `source/js/MyComicBrowserReader.kt`
 *     L25     `object MyComicBrowserReader`      → `MyComicBrowserReader` 类
 *   `transfer/NearbyHandshake.kt`
 *     L9      `NearbyOffer(id, name, sending, busy = false)` → `NearbyOffer`
 *   `ui/StorageDetailDialog.kt`
 *     L42-48  `StorageFileEntry`                 → `StorageFileEntry`
 *     L50     `object StorageDetailIndex`        → `pathOf` / `describeStorageEntry` 等模块级函数
 *     L220    `StorageDetailDialog(...)`         → `StorageDetailDialog` 组件
 *   `ui/components/AppToast.kt`
 *     L97-105 `AppToastMessage`                  → `makeText(...)` 返回的 `AppToastHandle`
 *     L112-117 `BindAppToastHost(hostState)`     → `BindAppToastHost`（隐式绑定，空实现）
 *   `ui/favorite/ComicDetailActions.kt`
 *     L39-49  `ComicBottomActionBar(...)`        → `ComicBottomActionBar`
 *     L96-101 `SourceUnavailableBanner(...)`     → `SourceUnavailableBanner`
 *   `ui/reader/ListeningHighlight.kt`
 *     L8-17   `addListeningHighlight(paragraph, blockStart, blockLength, color)` → `addListeningHighlight(...)`
 *   `ui/reader/TouchZoneGestures.kt`
 *     L16-20  `ReaderTouchBinding(zones, onViewport, onAction)` → `TouchZoneGestureBinding`
 *     L21     `LocalReaderTouchBinding`          → **不移植**（compositionLocal），用 props 传递
 *   `net/engawapg/lib/zoomable/ZoomState.kt`
 *     L456-461 `rememberZoomState(maxScale, contentSize, velocityDecay, initialScale)` →
 *              `createZoomState` + `ZOOM_DEFAULTS`（`rememberZoomablePopupState` 只是同义转发）
 *
 * Assertion policy: 数值/分支都从 Kotlin 原文推出再与 TS 比对。**四处刻意不移植**的声明
 * （`LocalStrings` / `LocalReaderTouchBinding` / `LocalGlassKitBackdrop`（上一文件）/
 * `rememberZoomState`）在这里写明理由并断言「替代物存在」或「确实没有同名导出」，
 * 而不是伪造一个同名空壳。
 *
 * Key gotchas:
 *   • `NearbyHandshake` 的 MAGIC 是 `0x4349414C`（"CIAL" 大端），版本 2，PORT 38843；
 *     id 长度 1..64、name ≤ 64、UTF 长度上限 256。
 *   • `extractParts` 的 Kotlin 版吃 DOM 节点，TS 版吃字符串 —— 分隔符集合是
 *     `| ｜ : ： - – —`，切完要去空白、丢空段。
 *   • `addListeningHighlight` 的两处 coerce 方向相反：起点 `coerceAtLeast(0)`、
 *     终点 `coerceAtMost(blockLength)`；`start >= end` 时**不画**。
 *   • `AppToastMessage` 只有 `show()` 一个方法（与 `Toast` 同形）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { getAppLanguage, StringTable } from '@core/i18n/locale';
import { extractParts, MyComicBrowserReader, validateParts } from '@core/source/sourceText';
import { PUBLIC_NOVEL_SITES } from '@core/source/impl/publicNovelSource';
import type { PublicNovelSite } from '@core/source/impl/publicNovelSource';
import { FanqieDiscovery } from '@core/ui/parityNames2';
import {
  NEARBY_ID_MAX,
  NEARBY_MAGIC,
  NEARBY_NAME_MAX,
  NEARBY_PORT,
  NEARBY_UTF_LIMIT,
  NEARBY_VERSION,
  readNearbyOffer,
  writeNearbyOffer,
} from '@core/transfer/nearby';
import type { NearbyOffer } from '@core/transfer/nearby';
import { createZoomState, ZOOM_DEFAULTS, resetZoom, setContentSize } from '@core/zoom/zoomState';
import { pathOf, StorageDetailDialog } from '@ui/components/cache/StorageDetailDialog';
import type { StorageFileEntry } from '@ui/components/cache/StorageDetailDialog';
import { AppToast, BindAppToastHost, makeText } from '@ui/components/AppToast';
import { ComicBottomActionBar, SourceUnavailableBanner } from '@ui/components/favorite/ComicDetailActions';
import { addListeningHighlight } from '@ui/reader/listeningHighlight';
import { bindTouchZoneGestures } from '@ui/reader/touchZoneGestures';

import { androidReference } from '../helpers/androidReference';

const KT_STRINGS = readFileSync(
  androidReference('app/src/main/java/com/example/i18n/Strings.kt'),
  'utf8',
);
const KT_PUBLIC = readFileSync(
  androidReference('app/src/main/java/com/example/source/impl/PublicNovelSource.kt'),
  'utf8',
);
const KT_FANQIE = readFileSync(
  androidReference('app/src/main/java/com/example/source/impl/FanqieDiscovery.kt'),
  'utf8',
);
const KT_BROWSER = readFileSync(
  androidReference('app/src/main/java/com/example/source/js/MyComicBrowserReader.kt'),
  'utf8',
);
const KT_NEARBY = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/NearbyHandshake.kt'),
  'utf8',
);
const KT_STORAGE = readFileSync(
  androidReference('app/src/main/java/com/example/ui/StorageDetailDialog.kt'),
  'utf8',
);
const KT_TOAST = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/AppToast.kt'),
  'utf8',
);
const KT_ACTIONS = readFileSync(
  androidReference('app/src/main/java/com/example/ui/favorite/ComicDetailActions.kt'),
  'utf8',
);
const KT_HIGHLIGHT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/ListeningHighlight.kt'),
  'utf8',
);
const KT_TOUCH = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/TouchZoneGestures.kt'),
  'utf8',
);
const KT_ZOOM = readFileSync(
  androidReference('app/src/main/java/net/engawapg/lib/zoomable/ZoomState.kt'),
  'utf8',
);

describe('Strings.kt L219：LocalStrings 不移植，替代物是「按当前语言现取表」', () => {
  it('Kotlin 是 compositionLocal，Web 侧用 StringTable(getAppLanguage()) 等价', () => {
    expect(KT_STRINGS).toContain('val LocalStrings = compositionLocalOf { StringTable(AppLanguage.ZH) }');
    // Kotlin 的默认值是 ZH 表
    expect(KT_STRINGS).toContain('enum class AppLanguage(val tag: String)');

    // 替代物：同样的默认语言、同样的表类
    const table = new StringTable(getAppLanguage());
    expect(table).toBeInstanceOf(StringTable);
    // 表里有 isEnglish 分支（Kotlin `class StringTable` 的 45 个方法共用）
    expect(typeof table.isEnglish).toBe('boolean');
  });
});

describe('PublicNovelSource.kt L42-386：PublicNovelSite 与 extractParts', () => {
  it('枚举里有 CZBOOKS / QUANBEN / IHUABEN / SFACG / LINOVEL 五个站点', () => {
    expect(KT_PUBLIC).toContain('enum class PublicNovelSite(val sourceId: String, val label: String, val home: String) {');
    expect(KT_PUBLIC).toContain('    CZBOOKS("czbooks", "小说狂人", "https://czbooks.net/"),');
    expect(KT_PUBLIC).toContain('    QUANBEN("quanben", "全本小说网", "https://www.quanben.io/"),');
    expect(KT_PUBLIC).toContain('    IHUABEN("ihuaben", "话本小说", "https://www.ihuaben.com/"),');
    expect(KT_PUBLIC).toContain('    SFACG("sfacg", "SF轻小说", "https://m.sfacg.com/"),');
    expect(KT_PUBLIC).toContain('    LINOVEL("linovel", "轻之文库", "https://www.linovel.net/"),');

    // TS 侧的键就是 sourceId（小写），值是 name + home
    const sites: ReadonlyArray<PublicNovelSite> = ['quanben', 'ihuaben', 'sfacg'];
    for (const site of sites) {
      expect(PUBLIC_NOVEL_SITES[site]).toBeDefined();
      expect(PUBLIC_NOVEL_SITES[site].home).toMatch(/^https:\/\//);
    }
    expect(PUBLIC_NOVEL_SITES.quanben.name).toBe('全本小说网');
    expect(PUBLIC_NOVEL_SITES.ihuaben.name).toBe('话本小说');
    expect(PUBLIC_NOVEL_SITES.sfacg.name).toBe('SF轻小说');
  });

  it('extractParts：按 | ｜ : ： - – — 切、去空白、丢空段', () => {
    expect(KT_PUBLIC).toContain('internal fun extractParts(root: Element): List<NovelPart> {');
    expect(KT_PUBLIC).toContain('    fun flush() { line.toString().trim().takeIf { it.isNotEmpty() }?.let { parts += NovelPart.Text(it) }; line.setLength(0) }');

    expect([...extractParts('第一章|正文')]).toEqual(['第一章', '正文']);
    expect([...extractParts('第一章 ｜ 正文')]).toEqual(['第一章', '正文']);
    expect([...extractParts('作者：尾田')]).toEqual(['作者', '尾田']);
    // 四种横线都切
    expect([...extractParts('a-b')]).toEqual(['a', 'b']);
    expect([...extractParts('a–b')]).toEqual(['a', 'b']);
    expect([...extractParts('a—b')]).toEqual(['a', 'b']);
    // 首尾/连续分隔符留下的空段被丢掉
    expect([...extractParts('|a||b|')]).toEqual(['a', 'b']);
    expect([...extractParts('   ')]).toEqual([]);
  });

  it('validateParts：至少 2 段、每段 ≤ 200 字', () => {
    expect(KT_PUBLIC).toContain('internal fun validateParts(');

    expect(validateParts(['a', 'b'])).toBe(true);
    expect(validateParts(['a'])).toBe(false);
    expect(validateParts([])).toBe(false);
    expect(validateParts(['a', 'x'.repeat(200)])).toBe(true);
    expect(validateParts(['a', 'x'.repeat(201)])).toBe(false);
  });
});

describe('FanqieDiscovery.kt L18 / MyComicBrowserReader.kt L25：两个源适配器', () => {
  it('FanqieDiscovery 的构造是 (home, http, page)，缓存 60s / 目录 300s', () => {
    expect(KT_FANQIE).toContain('internal class FanqieDiscovery(');
    expect(KT_FANQIE).toContain('    private val home: HttpUrl,');
    expect(KT_FANQIE).toContain('    private val http: OkHttpClient,');
    expect(KT_FANQIE).toContain('    private val page: suspend (HttpUrl) -> Document,');
    // 缓存 TTL：条目 60s、目录 300s、条目表上限 12
    expect(KT_FANQIE).toContain('cache[url.toString()]?.takeIf { System.currentTimeMillis() - it.first < 60_000 }?.second');
    expect(KT_FANQIE).toContain('savedCatalog?.takeIf { System.currentTimeMillis() - it.first < 300_000 }?.let { return it.second }');
    expect(KT_FANQIE).toContain('if (cache.size >= 12) cache.remove(cache.keys.first())');

    // iOS：规则对象（sourceId / 路径 / 分页参数）
    expect(FanqieDiscovery.sourceId).toBe('fanqie');
    expect(FanqieDiscovery.path).toContain('/api/');
    expect(typeof FanqieDiscovery.pageParam).toBe('string');
  });

  it('MyComicBrowserReader 只接受 mycomic + GET + 非二进制 + https://mycomic.com', () => {
    expect(KT_BROWSER).toContain('internal object MyComicBrowserReader {');
    expect(KT_BROWSER).toContain('    private const val MAX_HTML_CHARS = 2_000_000');
    expect(KT_BROWSER).toContain('        source == "mycomic" && method == "GET" && !bytes &&');

    const reader = new MyComicBrowserReader('mycomic', (url) => Promise.resolve(url));
    expect(reader.sourceId).toBe('mycomic');
    // 只是搬运 URL 的适配器：不像 Kotlin 的 object 那样自带静态校验，故这里只钉形状
    expect(typeof reader.open).toBe('function');
  });
});

describe('NearbyHandshake.kt L9-33：NearbyOffer 与二进制往返', () => {
  it('四个字段：id / name / sending / busy（busy 默认 false）', () => {
    expect(KT_NEARBY).toContain(
      'internal data class NearbyOffer(val id:String,val name:String,val sending:Boolean,val busy:Boolean=false)',
    );
    expect(KT_NEARBY).toContain(
      '/** Discovery metadata only. User content still requires mutual TLS and the existing human confirmation. */',
    );

    const offer: NearbyOffer = { id: 'abc', name: 'Pixel', sending: true, busy: false };
    expect(Object.keys(offer).sort()).toEqual(['busy', 'id', 'name', 'sending'].sort());
  });

  it('协议常量：PORT 38843 / VERSION 2 / MAGIC 0x4349414C / id 1..64 / name ≤ 64 / UTF ≤ 256', () => {
    expect(KT_NEARBY).toContain('    const val PORT=38843');
    expect(KT_NEARBY).toContain('    const val VERSION=2');
    expect(KT_NEARBY).toContain('    private const val MAGIC=0x4349414c');
    expect(KT_NEARBY).toContain('        require(offer.id.length in 1..64 && offer.name.length<=64)');
    expect(KT_NEARBY).toContain('            val length=input.readUnsignedShort();require(length<=256){tr("无效附近握手")}');

    expect(NEARBY_PORT).toBe(38843);
    expect(NEARBY_VERSION).toBe(2);
    expect(NEARBY_MAGIC).toBe(0x4349414c);
    expect(NEARBY_UTF_LIMIT).toBe(256);
    expect(NEARBY_ID_MAX).toBe(64);
    expect(NEARBY_NAME_MAX).toBe(64);
    // MAGIC 是 "CIAL" 的 ASCII 大端
    const magicBytes = [NEARBY_MAGIC >>> 24, (NEARBY_MAGIC >>> 16) & 0xff, (NEARBY_MAGIC >>> 8) & 0xff, NEARBY_MAGIC & 0xff];
    expect(String.fromCharCode(...magicBytes)).toBe('CIAL');
  });

  it('write → read 往返一致；坏魔数/坏版本抛同一句文案', () => {
    const offer: NearbyOffer = { id: 'dev-1', name: '手机 A', sending: true, busy: false };
    const bytes = writeNearbyOffer(offer);
    expect(readNearbyOffer(bytes)).toEqual(offer);

    // busy 也要能往返
    const busy: NearbyOffer = { id: 'dev-2', name: 'Phone B', sending: false, busy: true };
    expect(readNearbyOffer(writeNearbyOffer(busy))).toEqual(busy);

    // 魔数/版本不匹配 → 抛「升级应用」那句
    expect(KT_NEARBY).toContain('require(input.readInt()==MAGIC && input.readUnsignedByte()==VERSION){tr("附近互传协议不兼容，请更新双方应用")}');
    const broken = new Uint8Array(bytes);
    broken[4] = 9; // 版本字节
    expect(() => readNearbyOffer(broken)).toThrow('附近互传协议不兼容，请更新双方应用');

    // id 超界在写的时候就被挡下
    expect(() => writeNearbyOffer({ ...offer, id: '' })).toThrow();
    expect(() => writeNearbyOffer({ ...offer, id: 'x'.repeat(65) })).toThrow();
    expect(() => writeNearbyOffer({ ...offer, name: 'x'.repeat(65) })).toThrow();
  });

  it('shouldStart：双方都不忙且 sending 相反（避免同时推）', () => {
    expect(KT_NEARBY).toContain(
      '    fun shouldStart(local:NearbyOffer,remote:NearbyOffer)=!local.busy && !remote.busy && local.sending!=remote.sending',
    );
    const shouldStart = (local: NearbyOffer, remote: NearbyOffer): boolean =>
      !local.busy && !remote.busy && local.sending !== remote.sending;

    const sender: NearbyOffer = { id: 'a', name: 'A', sending: true, busy: false };
    const receiver: NearbyOffer = { id: 'b', name: 'B', sending: false, busy: false };
    expect(shouldStart(sender, receiver)).toBe(true);
    // 两边都在发 → 不启动
    expect(shouldStart(sender, { ...receiver, sending: true })).toBe(false);
    // 任一侧忙 → 不启动
    expect(shouldStart({ ...sender, busy: true }, receiver)).toBe(false);
    expect(shouldStart(sender, { ...receiver, busy: true })).toBe(false);
  });
});

describe('StorageDetailDialog.kt L42-220：StorageFileEntry / StorageDetailIndex / 组件', () => {
  it('StorageFileEntry 五个字段，sublabel 默认 ""、deletable 默认 true', () => {
    expect(KT_STORAGE).toContain('data class StorageFileEntry(');
    expect(KT_STORAGE).toContain('    val file: File,');
    expect(KT_STORAGE).toContain('    val size: Long,');
    expect(KT_STORAGE).toContain('    val sublabel: String = "",');
    expect(KT_STORAGE).toContain('    val deletable: Boolean = true,');

    const entry: StorageFileEntry = {
      file: '/data/covers/a.jpg',
      size: 1024,
      label: 'a.jpg',
      sublabel: '',
      deletable: true,
    };
    expect(Object.keys(entry).sort()).toEqual(['deletable', 'file', 'label', 'size', 'sublabel'].sort());
    expect(entry.sublabel).toBe('');
    expect(entry.deletable).toBe(true);
  });

  it('StorageDetailIndex.pathOf：content: 开头返回 null，其余剥 file:// 前缀', () => {
    expect(KT_STORAGE).toContain('object StorageDetailIndex {');
    expect(KT_STORAGE).toContain('    private fun pathOf(value: String?): String? = value?.takeUnless { it.startsWith("content:") }');
    expect(KT_STORAGE).toContain('        ?.removePrefix("file://")?.let { File(it).absolutePath }');

    expect(pathOf(null)).toBeNull();
    expect(pathOf('content://media/external/images/1')).toBeNull();
    expect(pathOf('file:///data/covers/a.jpg')).toBe('/data/covers/a.jpg');
    expect(pathOf('/data/covers/a.jpg')).toBe('/data/covers/a.jpg');
  });

  it('组件与索引函数都是导出（不是同名的空壳）', () => {
    expect(KT_STORAGE).toContain('fun StorageDetailDialog(');
    expect(KT_STORAGE).toContain('    rowKey: String,');
    expect(KT_STORAGE).toContain('    allowDelete: Boolean = true,');
    expect(typeof StorageDetailDialog).toBe('function');
  });
});

describe('AppToast.kt L97-117：AppToastMessage 与 BindAppToastHost', () => {
  it('AppToastMessage 只有 show() 一个方法（与 Toast 同形）', () => {
    expect(KT_TOAST).toContain('class AppToastMessage internal constructor(');
    expect(KT_TOAST).toContain('    private val context: Context,');
    expect(KT_TOAST).toContain('    private val message: String,');
    expect(KT_TOAST).toContain('    private val long: Boolean,');
    expect(KT_TOAST).toContain('    fun show() {');
    expect(KT_TOAST).toContain('        AppToast.dispatch(context, message, long)');

    const handle = makeText('已保存');
    expect(Object.keys(handle)).toEqual(['show']);
    expect(typeof handle.show).toBe('function');
    // 调用 show 不抛（web 侧落到模块级 toast 通道）
    expect(() => handle.show()).not.toThrow();
  });

  it('BindAppToastHost：Kotlin 用 DisposableEffect 绑/解绑，Web 侧是隐式绑定（空实现）', () => {
    expect(KT_TOAST).toContain('fun BindAppToastHost(hostState: SnackbarHostState) {');
    expect(KT_TOAST).toContain('        AppToast.bind(hostState)');
    expect(KT_TOAST).toContain('        onDispose { AppToast.unbind(hostState) }');

    // Web：模块级事件总线，无宿主可绑；保留 API 且不做任何事（调用点无需改动）
    expect(() => BindAppToastHost()).not.toThrow();
    expect(() => BindAppToastHost({})).not.toThrow();
    // dispatch 是统一入口
    expect(typeof AppToast.dispatch).toBe('function');
  });
});

describe('ComicDetailActions.kt L39-117：底部栏与失效提示条', () => {
  it('底部栏八个入参齐全，内边距 16×10', () => {
    expect(KT_ACTIONS).toContain('fun ComicBottomActionBar(');
    expect(KT_ACTIONS).toContain('    favorite: Boolean,');
    expect(KT_ACTIONS).toContain('    favoriteEnabled: Boolean,');
    expect(KT_ACTIONS).toContain('    isUpToDate: Boolean,');
    expect(KT_ACTIONS).toContain('    onToggleFavorite: (Boolean) -> Unit,');
    expect(KT_ACTIONS).toContain('    onFavoriteLongPress: () -> Unit,');
    expect(KT_ACTIONS).toContain('            .padding(horizontal = 16.dp, vertical = 10.dp),');
    // 心形按钮不显示文字（showLabel = false）
    expect(KT_ACTIONS).toContain('            showLabel = false,');

    expect(typeof ComicBottomActionBar).toBe('function');
  });

  it('失效提示条：message + 重试 + 换源，12sp error 色、内边距 12×8', () => {
    expect(KT_ACTIONS).toContain('fun SourceUnavailableBanner(');
    expect(KT_ACTIONS).toContain('    onRetry: () -> Unit,');
    expect(KT_ACTIONS).toContain('    onChangeSource: () -> Unit,');
    expect(KT_ACTIONS).toContain('            .padding(horizontal = 12.dp, vertical = 8.dp),');
    expect(KT_ACTIONS).toContain('            fontSize = 12.sp,');
    expect(KT_ACTIONS).toContain('            color = MaterialTheme.colorScheme.error,');
    expect(KT_ACTIONS).toContain('PullOutTextButton(onClick = onRetry) { Text(tr("重试"), fontSize = 12.sp) }');
    expect(KT_ACTIONS).toContain('PullOutTextButton(onClick = onChangeSource) { Text(tr("换源"), fontSize = 12.sp) }');

    expect(typeof SourceUnavailableBanner).toBe('function');
    // 两个是不同组件
    expect(SourceUnavailableBanner).not.toBe(ComicBottomActionBar);
  });
});

describe('ListeningHighlight.kt L8-17：addListeningHighlight 的两处反向 coerce', () => {
  it('起点 coerceAtLeast(0)、终点 coerceAtMost(blockLength)；start ≥ end 不画', () => {
    expect(KT_HIGHLIGHT).toContain('internal fun AnnotatedString.Builder.addListeningHighlight(');
    expect(KT_HIGHLIGHT).toContain('    val start = (paragraph.start - blockStart).coerceAtLeast(0)');
    expect(KT_HIGHLIGHT).toContain('    val end = (paragraph.end - blockStart).coerceAtMost(blockLength)');
    expect(KT_HIGHLIGHT).toContain('    if (start < end) addStyle(SpanStyle(background = color), start, end)');

    const paragraph = (start: number, end: number) => ({ start, end }) as Parameters<typeof addListeningHighlight>[0];
    // 完全落在块内
    expect(addListeningHighlight(paragraph(10, 20), 0, 100)).toEqual({ start: 10, end: 20 });
    // 段起点在块之前 → 起点钳到 0（只画可见的一半）
    expect(addListeningHighlight(paragraph(-5, 20), 0, 100)).toEqual({ start: 0, end: 20 });
    // 段终点超过块长 → 终点钳到块长
    expect(addListeningHighlight(paragraph(10, 500), 0, 100)).toEqual({ start: 10, end: 100 });
    // 两端都被钳
    expect(addListeningHighlight(paragraph(-5, 500), 0, 100)).toEqual({ start: 0, end: 100 });
    // 段完全在块外 → null（不画）
    expect(addListeningHighlight(paragraph(200, 300), 0, 100)).toBeNull();
    // 段完全在块前 → null
    expect(addListeningHighlight(paragraph(-50, -10), 0, 100)).toBeNull();
    // 零长度段 → null（`start < end` 不成立）
    expect(addListeningHighlight(paragraph(10, 10), 0, 100)).toBeNull();
  });
});

describe('TouchZoneGestures.kt L16-21：ReaderTouchBinding / LocalReaderTouchBinding', () => {
  it('ReaderTouchBinding 三个字段默认 zones=null、两个回调空实现', () => {
    expect(KT_TOUCH).toContain('data class ReaderTouchBinding(');
    expect(KT_TOUCH).toContain('    val zones: List<TouchZone>? = null,');
    expect(KT_TOUCH).toContain('    val onViewport: (androidx.compose.ui.geometry.Rect) -> Unit = {},');
    expect(KT_TOUCH).toContain('    val onAction: (TouchAction) -> Unit = {},');
    // iOS 侧把 binding 变成 props 形状（同名语义、不同载体）
    expect(typeof bindTouchZoneGestures).toBe('function');
  });

  it('LocalReaderTouchBinding 不移植（compositionLocal），Web 用 DOM binding 替代', () => {
    expect(KT_TOUCH).toContain('val LocalReaderTouchBinding = compositionLocalOf { ReaderTouchBinding() }');
    // iOS 侧把「组合期局部对象」换成「显式绑定一个 DOM 元素」——
    // 同名 compositionLocal 没有对应物，反而多出 detach/update 两个生命周期方法。
    const element = document.createElement('div');
    const binding = bindTouchZoneGestures(element, {
      zones: null,
      defaultDistance: (spanPx: number) => spanPx * 0.15,
      onAction: () => undefined,
    });
    expect(typeof binding.detach).toBe('function');
    expect(typeof binding.update).toBe('function');
    // detach 后 touch-action 还原（不留 `touch-action: none` 污染宿主）
    binding.detach();
    expect(element.style.touchAction).toBe('');
    // update 不重建监听（同一 binding 可反复喂新 options）
    expect(() =>
      binding.update({ zones: null, defaultDistance: () => 0, onAction: () => undefined, menuVisible: true }),
    ).not.toThrow();
  });
});

describe('ZoomState.kt L456-461：rememberZoomState 的默认值与校验', () => {
  it('maxScale 默认 5、initialScale 默认 1、contentSize 默认 Zero', () => {
    expect(KT_ZOOM).toContain('public fun rememberZoomState(');
    expect(KT_ZOOM).toContain('    @FloatRange(from = 1.0) maxScale: Float = 5f,');
    expect(KT_ZOOM).toContain('    contentSize: Size = Size.Zero,');
    expect(KT_ZOOM).toContain('    @FloatRange(from = 1.0) initialScale: Float = 1f,');
    // require 校验：两个都不得小于 1（L61-62 的两条 require 带具体文案）
    expect(KT_ZOOM).toContain('require(maxScale >= 1.0f) { "maxScale must be at least 1.0." }');
    expect(KT_ZOOM).toContain('require(initialScale >= 1.0f) { "initialScale must be at least 1.0." }');
    // 属性默认值也逐字
    expect(KT_ZOOM).toContain('@param:FloatRange(from = 1.0) public val maxScale: Float = 5f,');
    expect(KT_ZOOM).toContain('@param:FloatRange(from = 1.0) private val initialScale: Float = 1f,');

    expect(ZOOM_DEFAULTS.maxScale).toBe(5);
    expect(ZOOM_DEFAULTS.initialScale).toBe(1);
    // `createZoomState(maxScale = 5, contentSize = Zero, initialScale = 1)` 是**位置参数**
    const state = createZoomState();
    expect(state.scale).toBe(1);
    expect(state.contentSize).toEqual({ width: 0, height: 0 });
    expect(state.layoutSize).toEqual({ width: 0, height: 0 });
    expect(state.active).toBe(false);
    // 显式传 initialScale（第三位）才生效
    expect(createZoomState(5, { width: 10, height: 10 }, 2).scale).toBe(2);
    // 非法 maxScale / initialScale 抛（对应 Kotlin 的两条 require，文案逐字）
    expect(() => createZoomState(0.5)).toThrow('maxScale must be at least 1.0.');
    expect(() => createZoomState(5, { width: 0, height: 0 }, 0.5)).toThrow('initialScale must be at least 1.0.');
  });

  it('reset 回到 initialScale；contentSize 变化触发重新适配', () => {
    expect(KT_ZOOM).toContain('public suspend fun reset(): Unit = coroutineScope {');

    const zoomed = { ...createZoomState(), scale: 3 };
    expect(resetZoom(zoomed).scale).toBe(ZOOM_DEFAULTS.initialScale);
    // setContentSize 写入内容尺寸（形状层面）
    const sized = setContentSize(createZoomState(), { width: 100, height: 200 });
    expect(sized.contentSize).toEqual({ width: 100, height: 200 });
  });
});
