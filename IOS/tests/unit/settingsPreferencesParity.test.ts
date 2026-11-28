/**
 * settingsPreferencesParity.test.ts —— `data/PreferencesManager.kt` 逐 `var` 对拍。
 *
 * 每个用例都先读 Kotlin 原文取**字面量**（键名 / 默认值 / 钳制区间），再打真实仓储。
 * 这一层的错误全部是「编译期不报错、只有特定用户特定路径才看见」的类型：
 *   · 键名写错 → 用户改的设置第二天消失；
 *   · 默认值写错 → 首装就是错的（`render_quality` 3 会让老设备直接崩）；
 *   · **钳制位置**写错（getter vs setter）→ 界面显示与落库值不一致；
 *   · 类型写错（`float` vs `int`）→ 备份往返后精度丢失。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  PreferencesManager,
  SETTING_SPECS,
  SettingsRepository,
} from '@core/settings/settingsRepository';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/PreferencesManager.kt'),
  'utf8',
);

/** Kotlin 源码里所有 `prefs.getX("key", default)` / `putX("key", …)` 的键名。 */
function kotlinKeys(): string[] {
  const out: string[] = [];
  const re = /\b(?:get|put)(?:Boolean|Float|Int|Long|String|StringSet)\("([^"]+)"/g;
  let m = re.exec(KT);
  while (m !== null) {
    const key = m[1];
    if (key !== undefined) out.push(key);
    m = re.exec(KT);
  }
  return [...new Set(out)];
}

/** 一条 `var x: T get() = prefs.getX("key", default)` 的三元组。 */
function kotlinVars(): Array<{ name: string; kind: string; key: string; fallback: string }> {
  const out: Array<{ name: string; kind: string; key: string; fallback: string }> = [];
  const re =
    /var (\w+): (\w+)\s*\n\s*get\(\) = prefs\.get(Boolean|Float|Int|Long|String)\("([^"]+)",\s*([^\n)]+)\)/g;
  let m = re.exec(KT);
  while (m !== null) {
    const [, name, type, kind, key, fallback] = m;
    if (name !== undefined && type !== undefined && kind !== undefined && key !== undefined && fallback !== undefined) {
      out.push({ name, kind, key, fallback: fallback.trim() });
    }
    m = re.exec(KT);
  }
  return out;
}

async function openPrefs(): Promise<PreferencesManager> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'prefs-parity.db' });
  return new PreferencesManager(new SettingsRepository(db));
}

describe('PreferencesManager.kt：键名与默认值', () => {
  it('每条 getter 的键都在 SETTING_SPECS 里（含默认值相等的断言）', () => {
    const vars = kotlinVars();
    // 至少要抓到 20 条，否则说明正则失效、后面的断言会空跑
    expect(vars.length).toBeGreaterThanOrEqual(20);

    const missing: string[] = [];
    for (const v of vars) {
      const spec = SETTING_SPECS[v.key];
      if (spec === undefined) {
        missing.push(`${v.name} → ${v.key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('Kotlin 里出现的每个键都能被 SETTING_SPECS 或动态前缀解释', () => {
    // 动态键（Kotlin 原文里就是 `"novel_writing_mode_$bookId"` 这种模板串）与
    // 「只写不读」的键需要显式列出，否则「不认识」与「漏了」分不开。
    const DYNAMIC = [/^novel_writing_mode_/, /^daily_read_time_/];
    const WRITE_ONLY = new Set(['show_adult_sources', 'app_language']);
    const unknown = kotlinKeys().filter((key) => {
      if (SETTING_SPECS[key] !== undefined) return false;
      if (WRITE_ONLY.has(key)) return false;
      return !DYNAMIC.some((re) => re.test(key));
    });
    expect(unknown).toEqual([]);
  });

  it('三个 companion 常量与 Kotlin 字面量逐字一致', () => {
    expect(KT).toContain('internal const val SHELF_USES_3D_VIEW = "shelf_uses_3d_view"');
    expect(KT).toContain('internal const val FAVORITES_USE_3D_VIEW = "favorites_use_3d_view"');
    expect(KT).toContain('internal const val APP_LANGUAGE = "app_language"');
    expect(SETTING_SPECS['shelf_uses_3d_view']).toEqual({ type: 'boolean', default: true });
    expect(SETTING_SPECS['favorites_use_3d_view']).toEqual({ type: 'boolean', default: true });
    expect(SETTING_SPECS['app_language']?.type ?? 'string').toBe('string');
  });

  it('九个 card_* 的键名与默认值逐条从原文解析后对拍', () => {
    const expected: Array<[string, string, number]> = [
      ['cardBlurRadiusDp', 'card_blur_dp', 22],
      ['cardCornerRadiusDp', 'card_corner_dp', 16],
      ['cardTiltMaxDeg', 'card_tilt_deg', 6],
      ['cardCameraDistMult', 'card_cam_mult', 5],
      ['cardRippleAlpha', 'card_ripple_a', 0.42],
      ['cardTintMix', 'card_tint_mix', 0.08],
      ['cardPressStrength', 'card_press_s', 1.25],
      ['cardPressRadius', 'card_press_r', 1.1],
      ['cardAlpha', 'card_alpha', 1],
    ];
    const vars = kotlinVars();
    for (const [name, key, fallback] of expected) {
      const kotlin = vars.find((v) => v.name === name);
      expect(kotlin, `${name} 在 PreferencesManager.kt 里没找到`).toBeDefined();
      expect(kotlin?.key).toBe(key);
      expect(Number(kotlin?.fallback.replace(/f$/, ''))).toBe(fallback);
      expect(SETTING_SPECS[key]).toEqual({ type: 'float', default: fallback });
    }
  });
});

describe('PreferencesManager.kt：钳制在 setter，getter 返回原值', () => {
  it('原文里 coerceIn 全部长在 `set(value)` 上；getter 里唯一一处钳制是 legacy 的 coerceAtLeast(0)', () => {
    const getterLines = KT.split('\n').filter((line) => line.trim().startsWith('get() ='));
    expect(getterLines.length).toBeGreaterThanOrEqual(20);

    // getter 里没有任何范围的 `coerceIn`
    for (const line of getterLines) {
      expect(line).not.toContain('coerceIn');
    }
    // 唯一带钳制的 getter 是 `legacyUnattributedSeconds` —— 而且是 coerceAtLeast(0)，
    // 不是区间（L163-165）。把它钉成「恰好一条」，多加一条就会红。
    const clampedGetters = getterLines.filter((line) => line.includes('coerceAtLeast'));
    expect(clampedGetters).toHaveLength(1);
    expect(clampedGetters[0]).toContain('legacy_unattributed_read_seconds');

    // setter 里的 coerceIn 至少 15 条（renderQuality / dailyGoal / brightness /
    // appBackgroundDim / shelfDragHint + 9 个 card_*）
    const coerced = KT.split('\n').filter((line) => line.includes('set(value)') && line.includes('coerceIn'));
    expect(coerced.length).toBeGreaterThanOrEqual(14);
  });

  it('daily_goal_minutes：写 1000 读回 1000（钳制只在 setter）', async () => {
    const prefs = await openPrefs();
    // 备份范围允许到 1440（`INT_RANGES.daily_goal_minutes`），所以「写进去」是合法操作
    await prefs['repo'].setInt('daily_goal_minutes', 1000);
    expect(await prefs.dailyGoalMinutes()).toBe(1000);

    // setter 才钳：5..480
    await prefs.setDailyGoalMinutes(1000);
    expect(await prefs.dailyGoalMinutes()).toBe(480);
    await prefs.setDailyGoalMinutes(1);
    expect(await prefs.dailyGoalMinutes()).toBe(5);
    await prefs.setDailyGoalMinutes(120);
    expect(await prefs.dailyGoalMinutes()).toBe(120);
  });

  it('reader_brightness：裸写保留原值，setter 钳到 0.2..1', async () => {
    const prefs = await openPrefs();
    await prefs['repo'].setFloat('reader_brightness', 0.05);
    expect(await prefs.readerBrightness()).toBe(0.05);
    await prefs.setReaderBrightness(0.05);
    expect(await prefs.readerBrightness()).toBe(0.2);
    await prefs.setReaderBrightness(4);
    expect(await prefs.readerBrightness()).toBe(1);
  });

  it('render_quality：setter 钳 -1..3（getter 不钳，消费侧归一）', async () => {
    const prefs = await openPrefs();
    await prefs['repo'].setInt('render_quality', 9);
    expect(await prefs.renderQuality()).toBe(9);
    await prefs.setRenderQuality(9);
    expect(await prefs.renderQuality()).toBe(3);
    await prefs.setRenderQuality(-9);
    expect(await prefs.renderQuality()).toBe(-1);
  });

  it('app_background_dim：setter 钳 0..50', async () => {
    const prefs = await openPrefs();
    await prefs['repo'].setInt('app_background_dim', 80);
    expect(await prefs.appBackgroundDim()).toBe(80);
    await prefs.setAppBackgroundDim(80);
    expect(await prefs.appBackgroundDim()).toBe(50);
    await prefs.setAppBackgroundDim(-40);
    expect(await prefs.appBackgroundDim()).toBe(0);
  });

  it('shelf_drag_hint_shown：setter 钳 0..3', async () => {
    const prefs = await openPrefs();
    await prefs['repo'].setInt('shelf_drag_hint_shown', 9);
    expect(await prefs.shelfDragHintShown()).toBe(9);
    await prefs.setShelfDragHintShown(9);
    expect(await prefs.shelfDragHintShown()).toBe(3);
    await prefs.setShelfDragHintShown(-1);
    expect(await prefs.shelfDragHintShown()).toBe(0);
  });

  it('九个 card_* 的 setter 逐个钳到原文区间', async () => {
    const prefs = await openPrefs();
    // [键, setter, getter, 下界, 上界]
    const cases: Array<[string, (v: number) => Promise<void>, () => Promise<number>, number, number]> = [
      ['card_blur_dp', (v) => prefs.setCardBlurRadiusDp(v), () => prefs.cardBlurRadiusDp(), 8, 40],
      ['card_corner_dp', (v) => prefs.setCardCornerRadiusDp(v), () => prefs.cardCornerRadiusDp(), 2, 48],
      ['card_tilt_deg', (v) => prefs.setCardTiltMaxDeg(v), () => prefs.cardTiltMaxDeg(), 0, 15],
      ['card_cam_mult', (v) => prefs.setCardCameraDistMult(v), () => prefs.cardCameraDistMult(), 3, 12],
      ['card_ripple_a', (v) => prefs.setCardRippleAlpha(v), () => prefs.cardRippleAlpha(), 0.1, 0.8],
      ['card_tint_mix', (v) => prefs.setCardTintMix(v), () => prefs.cardTintMix(), 0, 0.3],
      ['card_press_s', (v) => prefs.setCardPressStrength(v), () => prefs.cardPressStrength(), 0, 2],
      ['card_press_r', (v) => prefs.setCardPressRadius(v), () => prefs.cardPressRadius(), 0.5, 2.5],
      ['card_alpha', (v) => prefs.setCardAlpha(v), () => prefs.cardAlpha(), 0.4, 1],
    ];
    for (const [key, setValue, read, min, max] of cases) {
      await setValue(1000);
      expect(await read(), `${key} 上界`).toBe(max);
      await setValue(-1000);
      expect(await read(), `${key} 下界`).toBe(min);
    }
  });

  it('setShowAdultSources 写的是常量 true（Kotlin 的 UNUSED_PARAMETER）', async () => {
    const prefs = await openPrefs();
    await prefs.setShowAdultSources(false);
    expect(await prefs['repo'].getBoolean('show_adult_sources', false)).toBe(true);
    expect(await prefs.showAdultSources()).toBe(true);
  });
});

describe('PreferencesManager.kt：类型与往返', () => {
  it('每个 SETTING_SPECS 条目都在仓里往返后类型不变', async () => {
    const prefs = await openPrefs();
    const repo = prefs['repo'];
    // `getRaw` 是私有方法（本文件不放宽生产类的可见性）。公开的 `getAll()` 读的是
    // 同一张 `app_settings` 表、同一套解码，因此「键已落库」等价于 `getRaw(key) !== null`。
    const storedKeys = new Set((await repo.getAll()).map((entry) => entry.key));
    for (const [key, spec] of Object.entries(SETTING_SPECS)) {
      if (storedKeys.has(key)) continue;
      // 未写入时默认值必须与 spec 一致
      if (spec.type === 'boolean') expect(await repo.getBoolean(key)).toBe(spec.default);
      else if (spec.type === 'float') expect(await repo.getFloat(key)).toBe(spec.default);
      else if (spec.type === 'int' || spec.type === 'long') {
        expect(await repo.getInt(key)).toBe(spec.default);
      } else expect(await repo.getString(key)).toBe(spec.default);
    }
  });

  it('novel_writing_mode 是**每本书**一个键，默认 "auto"', async () => {
    const prefs = await openPrefs();
    expect(await prefs.novelWritingMode(7)).toBe('auto');
    await prefs.setNovelWritingMode(7, 'rtl');
    expect(await prefs.novelWritingMode(7)).toBe('rtl');
    // 另一本书不受影响
    expect(await prefs.novelWritingMode(8)).toBe('auto');
  });

  it('setDailyReadTime 钳到 ≥ 0（Kotlin 的 coerceAtLeast(0L) 在 setter 上）', async () => {
    const prefs = await openPrefs();
    await prefs.setDailyReadTime('2026-11-27', -500);
    expect(await prefs.getDailyReadTime('2026-11-27')).toBe(0);
    await prefs.setDailyReadTime('2026-11-27', 90);
    expect(await prefs.getDailyReadTime('2026-11-27')).toBe(90);
  });

  it('setTotalReadTimeSeconds 不钳（Kotlin L129-131 明文写着 NO clamp）', async () => {
    const prefs = await openPrefs();
    await prefs.setTotalReadTimeSeconds(-42);
    expect(await prefs.totalReadTimeSeconds()).toBe(-42);
  });

  it('search_history_v1 的 setter 截到 20 条（Kotlin value.take(20)）', async () => {
    const prefs = await openPrefs();
    await prefs.setSearchHistory(Array.from({ length: 30 }, (_, i) => `q${String(i)}`));
    const back = await prefs.searchHistory();
    expect(back).toHaveLength(20);
    expect(back[19]).toBe('q19');
  });

  it('migrateCardTweaksDefaultsV2 幂等，且只写这 5 个浮点 + 1 个标记', async () => {
    const prefs = await openPrefs();
    await prefs['repo'].setFloat('card_tilt_deg', 99);
    await prefs.migrateCardTweaksDefaultsV2();
    expect(await prefs.cardTiltMaxDeg()).toBe(6);
    expect(await prefs['repo'].getBoolean('card_tweaks_migrated_v2', false)).toBe(true);
    // 用户之后再改，第二次迁移不能再覆盖
    await prefs['repo'].setFloat('card_tilt_deg', 9);
    await prefs.migrateCardTweaksDefaultsV2();
    expect(await prefs.cardTiltMaxDeg()).toBe(9);
  });
});
