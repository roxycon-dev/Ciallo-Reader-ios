/**
 * comicTouchProfiles.test.ts —— Android 1.6.9 `ComicReaderConfig.kt` 的触控分区 profiles。
 *
 * Kotlin 权威（current HEAD，L86-123 / L207-210 / L246 / L292-312）：
 *   ```kotlin
 *   val touchZones: List<TouchZone>? = null
 *   val touchZoneProfiles: Map<String, List<TouchZone>> = emptyMap()
 *
 *   val touchProfileKey get() = when (mode) {
 *       ComicMode.WEBTOON, ComicMode.CONTINUOUS -> mode.name
 *       else -> "${mode.name}_${direction.name}_${pageAnim.name}"
 *   }
 *   fun zonesForCurrentMode() = touchZones ?: touchZoneProfiles[touchProfileKey]
 *   fun withTouchZones(zones) = copy(touchZones = null,
 *       touchZoneProfiles = if (zones.isNullOrEmpty()) touchZoneProfiles - touchProfileKey
 *                           else touchZoneProfiles + (touchProfileKey to zones))
 *
 *   // toJson L207-210：touchZones 并入当前 profile，空 map 时整键不写
 *   val profiles = touchZones?.let { touchZoneProfiles + (touchProfileKey to it) } ?: touchZoneProfiles
 *   if (profiles.isNotEmpty()) put("touchZoneProfiles", …)
 *
 *   // fromJson L246 / L292-294 / L311-312：只认 profiles；没有 profiles 键的旧存档
 *   // 才把单份 touchZones 迁移到**保存时的模式**
 *   val profiles = json.optJSONObject("touchZoneProfiles")
 *   …
 *   val legacy = if (profiles == null) TouchZone.decode(json.optJSONArray("touchZones")?.toString()) else null
 *   return if (legacy == null) decoded else decoded.withTouchZones(legacy.migrateLegacyTouchZones())
 *   ```
 *
 * 这四条是 1.6.9 的真实行为差异，全部逐值钉住：
 *   ① 分档键：条漫 / 无缝滚动各占一档；翻页模式按 `mode_direction_pageAnim`；
 *   ② 持久化只写 profile map（`touchZones` 是阅读器注入的当前值，不单独落盘）；
 *   ③ 旧存档迁移：单份 `touchZones` **只**写到保存时的模式，其它模式取不到；
 *   ④ 旧滚动区的 `swipe = NONE` 迁移成 `PAGE`（`migrateLegacyTouchZones`）；
 *   ⑤ 选择跨模式保留：切走再切回，各档仍在。
 */
import { describe, expect, it } from 'vitest';

import { createMemoryComicStore, ComicSettingsStore } from '@core/comic/comicSettingsStore';
import {
  DEFAULT_COMIC_READER_CONFIG,
  comicReaderConfigFromJson,
  comicReaderConfigToJson,
  comicReaderConfigToJsonString,
  createComicReaderConfig,
  touchProfileKey,
  touchZonesOf,
  withComicTouchZones,
  zonesForCurrentMode,
} from '@core/comic/comicReaderConfig';
import { createTouchZone, encodeZonesArray, migrateLegacyTouchZones, type TouchZone } from '@core/reader/touchZones';

const ZONES: readonly TouchZone[] = [
  createTouchZone('left', { left: 0, top: 0, right: 1 / 3, bottom: 1, tap: 'PREVIOUS' }),
  createTouchZone('middle', { left: 1 / 3, top: 0, right: 2 / 3, bottom: 1, tap: 'CONTROLS' }),
  createTouchZone('right', { left: 2 / 3, top: 0, right: 1, bottom: 1, tap: 'NEXT' }),
];

const OTHER: readonly TouchZone[] = [createTouchZone('single', { tap: 'SETTINGS' })];

describe('touchProfileKey（Kotlin L114-117）', () => {
  it('WEBTOON / CONTINUOUS 只按模式分档', () => {
    expect(touchProfileKey(createComicReaderConfig({ mode: 'WEBTOON' }))).toBe('WEBTOON');
    expect(touchProfileKey(createComicReaderConfig({ mode: 'CONTINUOUS' }))).toBe('CONTINUOUS');
    // 方向 / 翻页动画在这两个模式下不参与分档
    expect(
      touchProfileKey(
        createComicReaderConfig({ mode: 'WEBTOON', direction: 'TTB', pageAnim: 'CURL' }),
      ),
    ).toBe('WEBTOON');
  });

  it('翻页模式用 mode_direction_pageAnim', () => {
    expect(touchProfileKey(DEFAULT_COMIC_READER_CONFIG)).toBe('SINGLE_RTL_SLIDE');
    expect(
      touchProfileKey(createComicReaderConfig({ mode: 'DOUBLE', direction: 'LTR', pageAnim: 'FADE' })),
    ).toBe('DOUBLE_LTR_FADE');
    expect(
      touchProfileKey(createComicReaderConfig({ mode: 'MAGNETIC', direction: 'TTB', pageAnim: 'NONE' })),
    ).toBe('MAGNETIC_TTB_NONE');
  });
});

describe('zonesForCurrentMode / withTouchZones（Kotlin L119-123）', () => {
  it('没有分区时返回 null（= 完整 legacy 手势）', () => {
    expect(zonesForCurrentMode(DEFAULT_COMIC_READER_CONFIG)).toBeNull();
    expect(touchZonesOf(DEFAULT_COMIC_READER_CONFIG)).toBeNull();
  });

  it('withTouchZones 写入当前模式的档，并把 touchZones 置空（Kotlin copy）', () => {
    const next = withComicTouchZones(DEFAULT_COMIC_READER_CONFIG, ZONES);
    expect(next.touchZones).toBeNull();
    expect(Object.keys(next.touchZoneProfiles)).toEqual(['SINGLE_RTL_SLIDE']);
    expect(next.touchZoneProfiles['SINGLE_RTL_SLIDE']?.map((zone) => zone.id)).toEqual([
      'left',
      'middle',
      'right',
    ]);
    expect(zonesForCurrentMode(next)?.map((zone) => zone.id)).toEqual(['left', 'middle', 'right']);
    // 归一化 + 按 id 去重（Kotlin normalized() L137-140）
    expect(withComicTouchZones(next, ZONES).touchZoneProfiles['SINGLE_RTL_SLIDE']).toHaveLength(3);
  });

  it('null 与空数组都删除当前档，其它档保留（isNullOrEmpty）', () => {
    const webtoon = withComicTouchZones(createComicReaderConfig({ mode: 'WEBTOON' }), ZONES);
    const single = withComicTouchZones(DEFAULT_COMIC_READER_CONFIG, OTHER);
    const merged = createComicReaderConfig({
      ...single,
      touchZoneProfiles: { ...webtoon.touchZoneProfiles, ...single.touchZoneProfiles },
    });
    expect(Object.keys(merged.touchZoneProfiles).sort()).toEqual(['SINGLE_RTL_SLIDE', 'WEBTOON']);
    expect(zonesForCurrentMode(merged)?.map((zone) => zone.id)).toEqual(['single']);

    const cleared = withComicTouchZones(merged, []);
    expect(Object.keys(cleared.touchZoneProfiles)).toEqual(['WEBTOON']);
    expect(cleared.touchZones).toBeNull();
  });

  it('选择跨模式保留：A 档 / B 档互不覆盖，切回仍取得到', () => {
    const single = withComicTouchZones(DEFAULT_COMIC_READER_CONFIG, ZONES);
    const double = withComicTouchZones(
      createComicReaderConfig({ mode: 'DOUBLE', touchZoneProfiles: single.touchZoneProfiles }),
      OTHER,
    );
    expect(zonesForCurrentMode(double)?.map((zone) => zone.id)).toEqual(['single']);

    const back = createComicReaderConfig({ ...double, mode: 'SINGLE' });
    expect(back.mode).toBe('SINGLE');
    expect(zonesForCurrentMode(back)?.map((zone) => zone.id)).toEqual(['left', 'middle', 'right']);

    const webtoon = createComicReaderConfig({ ...double, mode: 'WEBTOON' });
    expect(zonesForCurrentMode(webtoon)).toBeNull(); // 条漫档没存过 ⇒ legacy 手势
  });

  it('withComicTouchZones（既有 iOS API）= withTouchZones：写当前档并清空注入值', () => {
    const merged = withComicTouchZones(DEFAULT_COMIC_READER_CONFIG, ZONES);
    expect(merged.touchZones).toBeNull();
    expect(merged.touchZoneProfiles['SINGLE_RTL_SLIDE']).toHaveLength(3);
    expect(touchZonesOf(merged)?.map((zone) => zone.id)).toEqual(['left', 'middle', 'right']);
    // 归一化：越界坐标被夹紧，重复 id 只留第一条
    const deduped = withComicTouchZones(DEFAULT_COMIC_READER_CONFIG, [
      createTouchZone('a', { left: -1, top: 0.95, right: 5, bottom: -3 }),
      createTouchZone('a', { left: 0.5 }),
    ]);
    expect(touchZonesOf(deduped)?.map((zone) => zone.id)).toEqual(['a']);
    expect(touchZonesOf(deduped)?.[0]).toMatchObject({ left: 0, top: 0.92, right: 1, bottom: 1 });
    // 换模式（翻页动画不同 ⇒ 不同档）就取不到
    expect(touchZonesOf({ ...merged, pageAnim: 'CURL' })).toBeNull();
  });
});

describe('toJson（Kotlin L207-210）', () => {
  it('默认不写 touchZoneProfiles 键', () => {
    const json = comicReaderConfigToJson(DEFAULT_COMIC_READER_CONFIG);
    expect(Object.keys(json)).not.toContain('touchZoneProfiles');
    expect(Object.keys(json)).not.toContain('touchZones');
  });

  it('写 profile map，且 touchZones 并入当前模式的档', () => {
    const config = createComicReaderConfig({
      mode: 'DOUBLE',
      direction: 'LTR',
      pageAnim: 'FADE',
      touchZones: ZONES,
      touchZoneProfiles: { WEBTOON: OTHER },
    });
    const json = comicReaderConfigToJson(config);
    expect(json['touchZoneProfiles']).toEqual({
      WEBTOON: encodeZonesArray(OTHER),
      DOUBLE_LTR_FADE: encodeZonesArray(ZONES),
    });
    // 1.6.9 起顶层 `touchZones` 不再落盘
    expect(Object.keys(json)).not.toContain('touchZones');
  });

  it('条漫模式的 touchZones 只写 WEBTOON 档', () => {
    const json = comicReaderConfigToJson(
      createComicReaderConfig({ mode: 'WEBTOON', touchZones: ZONES }),
    );
    expect(Object.keys(json['touchZoneProfiles'] as Record<string, unknown>)).toEqual(['WEBTOON']);
  });
});

describe('fromJson：profiles（Kotlin L246 / L292-294）', () => {
  it('解码各档并归一化；坏档只丢自己', () => {
    const config = comicReaderConfigFromJson({
      touchZoneProfiles: {
        WEBTOON: encodeZonesArray(ZONES),
        'SINGLE_RTL_SLIDE': [{ id: 'bad' }], // 缺 l/t/r/b ⇒ decode 失败 ⇒ 丢该档
        'DOUBLE_RTL_SLIDE': encodeZonesArray(OTHER),
        'MAGNETIC_TTB_NONE': 'not-an-array', // 非数组 ⇒ 丢该档
      },
    });
    expect(Object.keys(config.touchZoneProfiles).sort()).toEqual([
      'DOUBLE_RTL_SLIDE',
      'WEBTOON',
    ]);
    expect(config.touchZones).toBeNull();
    expect(zonesForCurrentMode(config)).toBeNull(); // 当前模式没有档
  });

  it('超过 64 档只取前 64 个键', () => {
    const profiles: Record<string, unknown> = {};
    for (let i = 0; i < 70; i += 1) {
      profiles[`P${String(i)}`] = encodeZonesArray(OTHER);
    }
    expect(Object.keys(comicReaderConfigFromJson({ touchZoneProfiles: profiles }).touchZoneProfiles)).toHaveLength(64);
  });

  it('toJson → fromJson 往返保留全部档（含条漫档）', () => {
    const source = createComicReaderConfig({
      mode: 'WEBTOON',
      touchZones: ZONES,
      touchZoneProfiles: { 'SINGLE_RTL_SLIDE': OTHER },
    });
    const restored = comicReaderConfigFromJson(JSON.parse(comicReaderConfigToJsonString(source)));
    expect(Object.keys(restored.touchZoneProfiles).sort()).toEqual(['SINGLE_RTL_SLIDE', 'WEBTOON']);
    expect(restored.touchZoneProfiles['WEBTOON']?.map((zone) => zone.id)).toEqual([
      'left',
      'middle',
      'right',
    ]);
    expect(restored.touchZones).toBeNull();
    expect(zonesForCurrentMode(restored)?.map((zone) => zone.id)).toEqual(['left', 'middle', 'right']);
  });
});

describe('fromJson：旧存档（只有顶层 touchZones）迁移', () => {
  it('只迁移到保存时的模式，其它模式仍是 legacy', () => {
    const restored = comicReaderConfigFromJson({
      mode: 'DOUBLE',
      direction: 'LTR',
      pageAnim: 'CURL',
      touchZones: encodeZonesArray(ZONES),
    });
    expect(Object.keys(restored.touchZoneProfiles)).toEqual(['DOUBLE_LTR_CURL']);
    expect(restored.touchZones).toBeNull();
    expect(zonesForCurrentMode(restored)?.map((zone) => zone.id)).toEqual([
      'left',
      'middle',
      'right',
    ]);
    // 换到另一个模式就取不到
    expect(zonesForCurrentMode(createComicReaderConfig({ ...restored, mode: 'SINGLE' }))).toBeNull();
  });

  it('条漫旧存档 ⇒ WEBTOON 档（不含方向/动画）', () => {
    const restored = comicReaderConfigFromJson({
      mode: 'WEBTOON',
      direction: 'TTB',
      pageAnim: 'NONE',
      touchZones: encodeZonesArray(OTHER),
    });
    expect(Object.keys(restored.touchZoneProfiles)).toEqual(['WEBTOON']);
  });

  it('旧 `scroll` + swipe NONE ⇒ PAGE；其它区不动（migrateLegacyTouchZones）', () => {
    const legacy = [
      { id: 'scroll', l: 0, t: 0, r: 1, b: 0.2, tap: 'CONTROLS', swipe: 'NONE' },
      { id: 'page', l: 0, t: 0.2, r: 1, b: 1, tap: 'NEXT', swipe: 'NONE' },
    ];
    const restored = comicReaderConfigFromJson({ mode: 'SINGLE', touchZones: legacy });
    const zones = restored.touchZoneProfiles['SINGLE_RTL_SLIDE'] ?? [];
    expect(zones.map((zone) => [zone.id, zone.swipe])).toEqual([
      ['scroll', 'PAGE'],
      ['page', 'NONE'],
    ]);
    expect(
      migrateLegacyTouchZones([
        createTouchZone('scroll', { swipe: 'NONE' }),
        createTouchZone('scroll', { swipe: 'PAGE' }),
      ]).map((zone) => zone.swipe),
    ).toEqual(['PAGE', 'PAGE']);
  });

  it('已有 touchZoneProfiles 键时忽略旧 touchZones（Kotlin `if (profiles == null)`）', () => {
    const restored = comicReaderConfigFromJson({
      mode: 'SINGLE',
      touchZones: encodeZonesArray(ZONES),
      touchZoneProfiles: { 'SINGLE_RTL_SLIDE': encodeZonesArray(OTHER) },
    });
    expect(restored.touchZoneProfiles['SINGLE_RTL_SLIDE']?.map((zone) => zone.id)).toEqual(['single']);

    // 空 map 也算「有 profiles 键」⇒ 不迁移
    expect(
      Object.keys(
        comicReaderConfigFromJson({ mode: 'SINGLE', touchZones: encodeZonesArray(ZONES), touchZoneProfiles: {} })
          .touchZoneProfiles,
      ),
    ).toEqual([]);
  });

  it('坏旧存档 ⇒ 不迁移、不抛错', () => {
    expect(
      comicReaderConfigFromJson({ touchZones: [{ id: 'bad' }] }).touchZoneProfiles,
    ).toEqual({});
    expect(comicReaderConfigFromJson({ touchZones: 'nope' }).touchZoneProfiles).toEqual({});
  });

  it('65 条旧存档 ⇒ decode 失败（require(<= 64)）⇒ 不迁移', () => {
    const legacy = Array.from({ length: 65 }, (_v, i) => ({
      id: `z${String(i)}`,
      l: 0,
      t: 0,
      r: 1,
      b: 1,
    }));
    expect(comicReaderConfigFromJson({ touchZones: legacy }).touchZoneProfiles).toEqual({});
  });
});

describe('仓库路径：每本 / 全局 / 预设都保存 profile map', () => {
  it('saveGlobalConfig → loadGlobalConfig 保留当前档', () => {
    const store = new ComicSettingsStore(createMemoryComicStore());
    const saved = withComicTouchZones(
      createComicReaderConfig({ mode: 'WEBTOON' }),
      ZONES,
    );
    store.saveGlobalConfig(saved);
    const loaded = store.loadGlobalConfig();
    expect(Object.keys(loaded.touchZoneProfiles)).toEqual(['WEBTOON']);
    expect(zonesForCurrentMode(loaded)?.map((zone) => zone.id)).toEqual(['left', 'middle', 'right']);
  });

  it('saveBookConfig → loadBookConfig 保留 profile map（每本覆盖）', () => {
    const store = new ComicSettingsStore(createMemoryComicStore());
    store.saveBookConfig(
      '42',
      withComicTouchZones(createComicReaderConfig({ mode: 'SINGLE' }), OTHER),
    );
    const loaded = store.loadBookConfig('42');
    expect(loaded?.touchZoneProfiles['SINGLE_RTL_SLIDE']?.map((zone) => zone.id)).toEqual(['single']);
    expect(loaded?.touchZones).toBeNull();
  });

  it('预设往返保留 profile map', () => {
    const store = new ComicSettingsStore(createMemoryComicStore(), {
      randomUuid: () => '0123456789abcdef0123456789abcdef',
    });
    const preset = store.createPreset(
      '自定义',
      'XX',
      withComicTouchZones(DEFAULT_COMIC_READER_CONFIG, ZONES),
    );
    const loaded = store.loadPresets().find((item) => item.id === preset.id);
    expect(loaded?.config.touchZoneProfiles['SINGLE_RTL_SLIDE']).toHaveLength(3);
  });
});
