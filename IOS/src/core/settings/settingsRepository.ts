import { isSafeSettingKey } from '@core/backup/safeSetting';
import { FLOAT_ABS_MAX, floatRangeFor, intRangeFor, settingType } from '@core/backup/settingTypes';
import { replaceFilesPath, restoreFilesPath } from '@core/backup/backupArchiveFormat';
import { backupTransaction } from '@core/backup/backupTransaction';
import type { SQLiteDatabase, SqliteExecutor } from '@platform/interfaces';

export type SettingType = 'boolean' | 'float' | 'int' | 'long' | 'string';

export type SettingValue = boolean | number | string;

export interface StoredSetting {
  key: string;
  type: SettingType;
  value: SettingValue;
}

export interface SettingSpec {
  type: SettingType;
  default: SettingValue;
}

export const SETTINGS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS "app_settings" ("key" TEXT PRIMARY KEY, "type" TEXT NOT NULL, "value" TEXT NOT NULL)`;

export const SETTING_SPECS: Record<string, SettingSpec> = {
  first_line_indent: { type: 'boolean', default: true },
  splash_pure_mode: { type: 'boolean', default: false },
  auto_night_mode: { type: 'boolean', default: false },
  blue_light_filter: { type: 'boolean', default: false },
  preload_wifi_only: { type: 'boolean', default: false },
  keep_screen_on: { type: 'boolean', default: true },
  haptics_enabled: { type: 'boolean', default: true },
  incognito_browsing_enabled: { type: 'boolean', default: false },
  favorites_protected: { type: 'boolean', default: false },
  multi_language_search: { type: 'boolean', default: true },
  multi_language_online_lookup: { type: 'boolean', default: true },
  show_overlay_header_footer: { type: 'boolean', default: true },
  card_tweaks_migrated_v2: { type: 'boolean', default: false },
  has_seen_onboarding: { type: 'boolean', default: false },
  has_seen_welcome: { type: 'boolean', default: false },
  has_configured_source: { type: 'boolean', default: false },
  has_imported_local_book: { type: 'boolean', default: false },
  has_imported_community_comics_v1: { type: 'boolean', default: false },
  show_adult_sources: { type: 'boolean', default: true },
  shelf_uses_3d_view: { type: 'boolean', default: true },
  favorites_use_3d_view: { type: 'boolean', default: true },
  js_source_health_checked_v3: { type: 'boolean', default: false },
  reading_totals_reconciled_v1: { type: 'boolean', default: false },

  font_size: { type: 'float', default: 18 },
  line_height: { type: 'float', default: 28 },
  blue_light_alpha: { type: 'float', default: 0.15 },
  tts_speed: { type: 'float', default: 1 },
  tts_pitch: { type: 'float', default: 1 },
  reader_brightness: { type: 'float', default: 1 },
  card_blur_dp: { type: 'float', default: 22 },
  card_corner_dp: { type: 'float', default: 16 },
  card_tilt_deg: { type: 'float', default: 6 },
  card_cam_mult: { type: 'float', default: 5 },
  card_ripple_a: { type: 'float', default: 0.42 },
  card_tint_mix: { type: 'float', default: 0.08 },
  card_press_s: { type: 'float', default: 1.25 },
  card_press_r: { type: 'float', default: 1.1 },
  card_alpha: { type: 'float', default: 1 },

  margin_horizontal: { type: 'int', default: 16 },
  reader_theme: { type: 'int', default: 1 },
  custom_bg_color: { type: 'int', default: 0xfffbf0d9 },
  custom_text_color: { type: 'int', default: 0xff5f4b32 },
  font_family_index: { type: 'int', default: 0 },
  page_turn_mode: { type: 'int', default: 0 },
  app_background_mode: { type: 'int', default: 0 },
  app_background_dim: { type: 'int', default: 20 },
  screen_orientation_lock: { type: 'int', default: 0 },
  rest_reminder_minutes: { type: 'int', default: 30 },
  shelf_drag_hint_shown: { type: 'int', default: 0 },
  click_zone_left_action: { type: 'int', default: 0 },
  click_zone_center_action: { type: 'int', default: 1 },
  click_zone_right_action: { type: 'int', default: 2 },
  color_primary_index: { type: 'int', default: 2 },
  color_secondary_index: { type: 'int', default: 2 },
  render_quality: { type: 'int', default: 2 },
  daily_goal_minutes: { type: 'int', default: 60 },

  total_read_time_seconds: { type: 'long', default: 0 },
  legacy_unattributed_read_seconds: { type: 'long', default: 0 },

  custom_splash_poster_uri: { type: 'string', default: '' },
  custom_app_background_uri: { type: 'string', default: '' },
  custom_font_path: { type: 'string', default: '' },
  js_source_repo_url: {
    type: 'string',
    default: 'https://cdn.jsdelivr.net/gh/venera-app/venera-configs@main/index.json',
  },
  search_history_v1: { type: 'string', default: '[]' },
};

interface SettingRow {
  key: string;
  type: string;
  value: string;
}

function isSettingType(value: string): value is SettingType {
  return value === 'boolean' || value === 'float' || value === 'int' || value === 'long' || value === 'string';
}

function decodeValue(type: SettingType, raw: string): SettingValue {
  const parsed = JSON.parse(raw) as unknown;
  if (type === 'boolean') {
    if (typeof parsed !== 'boolean') {
      throw new Error(`设置值损坏: ${type}`);
    }
    return parsed;
  }
  if (type === 'string') {
    if (typeof parsed !== 'string') {
      throw new Error(`设置值损坏: ${type}`);
    }
    return parsed;
  }
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
    throw new Error(`设置值损坏: ${type}`);
  }
  return parsed;
}

export class SettingsRepository {
  private ready: Promise<void> | null = null;

  /**
   * @param db           SQLite handle for the `app_settings` table.
   * @param filesRoot    Device files directory. When set, `exportEntries` rewrites owned
   *                     file paths to the `@FILES@` placeholder and `restoreSafeEntries`
   *                     re-localises them back (Kotlin `BackupArchive.kt` L57 / L144).
   *                     Defaults to `''` (no substitution) for callers that do not back up
   *                     to / from disk (e.g. unit tests, in-app reads).
   */
  constructor(
    private readonly db: Pick<SQLiteDatabase, 'execute' | 'query' | 'transaction'>,
    private readonly filesRoot = '',
  ) {}

  private ensureReady(): Promise<void> {
    if (this.ready === null) {
      this.ready = this.db.execute(SETTINGS_TABLE_SQL).then(() => undefined);
    }
    return this.ready;
  }

  async getBoolean(key: string, defaultValue?: boolean): Promise<boolean> {
    const value = await this.getRaw(key);
    if (value !== null && value.type === 'boolean') return value.value as boolean;
    if (defaultValue !== undefined) return defaultValue;
    const spec = SETTING_SPECS[key];
    if (spec !== undefined && spec.type === 'boolean') return spec.default as boolean;
    throw new Error(`未知设置项: ${key}`);
  }

  async getInt(key: string, defaultValue?: number): Promise<number> {
    const value = await this.getRaw(key);
    if (value !== null && (value.type === 'int' || value.type === 'long')) return value.value as number;
    if (defaultValue !== undefined) return defaultValue;
    const spec = SETTING_SPECS[key];
    if (spec !== undefined && (spec.type === 'int' || spec.type === 'long')) return spec.default as number;
    throw new Error(`未知设置项: ${key}`);
  }

  async getFloat(key: string, defaultValue?: number): Promise<number> {
    const value = await this.getRaw(key);
    if (value !== null && value.type === 'float') return value.value as number;
    if (defaultValue !== undefined) return defaultValue;
    const spec = SETTING_SPECS[key];
    if (spec !== undefined && spec.type === 'float') return spec.default as number;
    throw new Error(`未知设置项: ${key}`);
  }

  async getLong(key: string, defaultValue?: number): Promise<number> {
    return this.getInt(key, defaultValue);
  }

  async getString(key: string, defaultValue?: string): Promise<string> {
    const value = await this.getRaw(key);
    if (value !== null && value.type === 'string') return value.value as string;
    if (defaultValue !== undefined) return defaultValue;
    const spec = SETTING_SPECS[key];
    if (spec !== undefined && spec.type === 'string') return spec.default as string;
    throw new Error(`未知设置项: ${key}`);
  }

  async setBoolean(key: string, value: boolean): Promise<void> {
    await this.put(key, 'boolean', value);
  }

  async setInt(key: string, value: number): Promise<void> {
    await this.put(key, 'int', value);
  }

  async setFloat(key: string, value: number): Promise<void> {
    await this.put(key, 'float', value);
  }

  async setLong(key: string, value: number): Promise<void> {
    await this.put(key, 'long', value);
  }

  async setString(key: string, value: string): Promise<void> {
    await this.put(key, 'string', value);
  }

  async remove(key: string): Promise<void> {
    await this.ensureReady();
    await this.db.execute('DELETE FROM "app_settings" WHERE "key" = ?', [key]);
  }

  async getAll(): Promise<StoredSetting[]> {
    await this.ensureReady();
    return this.readAll(this.db);
  }

  private async readAll(tx: SqliteExecutor): Promise<StoredSetting[]> {
    const rows = await tx.query<SettingRow>('SELECT "key", "type", "value" FROM "app_settings"');
    const out: StoredSetting[] = [];
    for (const row of rows) {
      if (!isSettingType(row.type)) continue;
      out.push({ key: row.key, type: row.type, value: decodeValue(row.type, row.value) });
    }
    return out;
  }

  async exportEntries(filesRoot = this.filesRoot): Promise<StoredSetting[]> {
    const all = await this.getAll();
    if (filesRoot === '') return all;
    // Kotlin L79: string settings that embed a files-dir path get the `@FILES@` placeholder.
    return all.map((item) =>
      item.type === 'string' && typeof item.value === 'string'
        ? { ...item, value: replaceFilesPath(item.value, filesRoot) }
        : item,
    );
  }

  async restoreSafeEntries(
    entries: ReadonlyArray<{ key: string; type: string; value: unknown }>,
    filesRoot = this.filesRoot,
  ): Promise<void> {
    await this.ensureReady();
    const validated: StoredSetting[] = [];
    for (const entry of entries) {
      if (!isSafeSettingKey(entry.key)) continue;
      const expected = settingType(entry.key);
      if (expected === null) continue;
      if (entry.type !== expected) {
        throw new Error(`备份设置类型不符: ${entry.key}`);
      }
      const type = expected as SettingType;
      let value = entry.value;
      // Kotlin L144: re-localise the `@FILES@` placeholder to the target files directory.
      if (type === 'string' && typeof value === 'string') {
        value = restoreFilesPath(value, filesRoot);
      }
      validated.push({ key: entry.key, type, value: this.coerce(entry.key, type, value) });
    }

    await backupTransaction(this.db, async (tx) => {
      // 缺口 E13 (Kotlin `BackupArchive.restore` L123-125): only drop keys that are both
      // safe (no credential) AND have a known backup type; credential / unknown keys are kept
      // untouched so a restore never wipes the user's logged-in session. We rebuild the table
      // from the kept rows plus the validated backup rows — the in-memory test store does not
      // support a bound `DELETE ... WHERE key = ?` across multiple rows, so we wipe and replay.
      const existing = await this.readAll(tx);
      const keep = existing.filter(
        (item) => !(isSafeSettingKey(item.key) && settingType(item.key) !== null),
      );
      await tx.execute('DELETE FROM "app_settings"');
      for (const item of [...keep, ...validated]) {
        await tx.execute('INSERT INTO "app_settings" ("key", "type", "value") VALUES (?, ?, ?)', [
          item.key,
          item.type,
          JSON.stringify(item.value),
        ]);
      }
    });
  }

  private async getRaw(key: string): Promise<StoredSetting | null> {
    await this.ensureReady();
    const all = await this.getAll();
    return all.find((item) => item.key === key) ?? null;
  }

  private async put(key: string, type: SettingType, value: SettingValue): Promise<void> {
    await this.ensureReady();
    await this.db.execute(
      'INSERT INTO "app_settings" ("key", "type", "value") VALUES (?, ?, ?) ON CONFLICT("key") DO UPDATE SET "type" = excluded."type", "value" = excluded."value"',
      [key, type, JSON.stringify(value)],
    );
  }

  private coerce(key: string, type: SettingType, raw: unknown): SettingValue {
    if (type === 'boolean') {
      if (typeof raw !== 'boolean') {
        throw new Error(`备份设置类型不符: ${key}`);
      }
      return raw;
    }
    if (type === 'string') {
      if (typeof raw !== 'string') {
        throw new Error(`备份设置类型不符: ${key}`);
      }
      return raw;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > FLOAT_ABS_MAX) {
      throw new Error(`备份设置类型不符: ${key}`);
    }
    if (type === 'int') {
      if (!Number.isInteger(raw)) {
        throw new Error(`备份设置类型不符: ${key}`);
      }
      const range = intRangeFor(key);
      if (raw < range.min || raw > range.max) {
        throw new Error(`备份设置越界: ${key}`);
      }
      return raw;
    }
    if (type === 'long') {
      return raw;
    }
    const range = floatRangeFor(key);
    if (range) {
      return Math.min(Math.max(raw, range.min), range.max);
    }
    return raw;
  }
}

export function createSettingsRepository(db: SQLiteDatabase): SettingsRepository {
  return new SettingsRepository(db);
}

/**
 * PreferencesManager.kt — typed accessors + helpers beyond raw key get/set.
 * Wraps SettingsRepository; defaults mirror Android SharedPreferences.
 *
 * **钳制位置与 Kotlin 一致**：`PreferencesManager.kt` 的每条 `var` 都是
 * `get() = prefs.getX(key, default)` / `set(value) = prefs.edit().putX(key, value.coerceIn(…))`
 * —— 也就是说 **getter 返回原值、setter 才钳**。旧端口把 `coerceIn` 写在 getter 上
 * （`dailyGoalMinutes` / `readerBrightness` / `appBackgroundDim` / `shelfDragHintShown` /
 * 九个 `card*`），setter 一个都没有，于是：
 *   ① 用 `setInt('daily_goal_minutes', 1000)`（备份范围允许到 1440）写进去以后，
 *      Android 读回来是 1000、端口读回来是 480；
 *   ② 任何直接写 `SettingsRepository` 的调用点（`SettingsPage` 就是）都绕过了钳制 ——
 *      Android 的 `prefs.dailyGoalMinutes = x` 不会绕。
 * 现在逐条按原文落位：getter 原值，setter 钳制。
 */
export class PreferencesManager {
  constructor(private readonly repo: SettingsRepository) {}

  /* ── 阅读排版 ─────────────────────────────────────────────── */

  multiLanguageOnlineLookup(): Promise<boolean> {
    return this.repo.getBoolean('multi_language_online_lookup', true)
  }
  setMultiLanguageOnlineLookup(v: boolean): Promise<void> {
    return this.repo.setBoolean('multi_language_online_lookup', v)
  }

  fontSize(): Promise<number> {
    return this.repo.getFloat('font_size', 18)
  }
  setFontSize(v: number): Promise<void> {
    return this.repo.setFloat('font_size', v)
  }

  lineHeight(): Promise<number> {
    return this.repo.getFloat('line_height', 28)
  }
  setLineHeight(v: number): Promise<void> {
    return this.repo.setFloat('line_height', v)
  }

  marginHorizontal(): Promise<number> {
    return this.repo.getInt('margin_horizontal', 16)
  }
  setMarginHorizontal(v: number): Promise<void> {
    return this.repo.setInt('margin_horizontal', v)
  }

  /** Kotlin L28-33 `fun novelWritingMode(bookId: Int)` / `setNovelWritingMode` —— 每本书一个键。 */
  novelWritingMode(bookId: number): Promise<string> {
    return this.repo.getString(`novel_writing_mode_${String(bookId)}`, 'auto')
  }
  setNovelWritingMode(bookId: number, mode: string): Promise<void> {
    return this.repo.setString(`novel_writing_mode_${String(bookId)}`, mode)
  }

  firstLineIndent(): Promise<boolean> {
    return this.repo.getBoolean('first_line_indent', true)
  }
  setFirstLineIndent(v: boolean): Promise<void> {
    return this.repo.setBoolean('first_line_indent', v)
  }

  readerTheme(): Promise<number> {
    return this.repo.getInt('reader_theme', 1)
  }
  setReaderTheme(v: number): Promise<void> {
    return this.repo.setInt('reader_theme', v)
  }

  customBgColor(): Promise<number> {
    return this.repo.getInt('custom_bg_color', 0xfffbf0d9)
  }
  setCustomBgColor(v: number): Promise<void> {
    return this.repo.setInt('custom_bg_color', v)
  }

  customTextColor(): Promise<number> {
    return this.repo.getInt('custom_text_color', 0xff5f4b32)
  }
  setCustomTextColor(v: number): Promise<void> {
    return this.repo.setInt('custom_text_color', v)
  }

  fontFamilyIndex(): Promise<number> {
    return this.repo.getInt('font_family_index', 0)
  }
  setFontFamilyIndex(v: number): Promise<void> {
    return this.repo.setInt('font_family_index', v)
  }

  /** 0: 3D仿真, 1: 覆盖, 2: 平移, 3: 渐变, 4: 滚动 */
  pageTurnMode(): Promise<number> {
    return this.repo.getInt('page_turn_mode', 0)
  }
  setPageTurnMode(v: number): Promise<void> {
    return this.repo.setInt('page_turn_mode', v)
  }

  /* ── 开屏与背景 ───────────────────────────────────────────── */

  /** Kotlin `String?`（null = 未设置）；库层 string 类型只存非 null，故用 `''` 表示未设置。 */
  customSplashPosterUri(): Promise<string> {
    return this.repo.getString('custom_splash_poster_uri', '')
  }
  setCustomSplashPosterUri(v: string): Promise<void> {
    return this.repo.setString('custom_splash_poster_uri', v)
  }

  splashPureMode(): Promise<boolean> {
    return this.repo.getBoolean('splash_pure_mode', false)
  }
  setSplashPureMode(v: boolean): Promise<void> {
    return this.repo.setBoolean('splash_pure_mode', v)
  }

  appBackgroundMode(): Promise<number> {
    return this.repo.getInt('app_background_mode', 0)
  }
  setAppBackgroundMode(v: number): Promise<void> {
    return this.repo.setInt('app_background_mode', v)
  }

  customAppBackgroundUri(): Promise<string> {
    return this.repo.getString('custom_app_background_uri', '')
  }
  setCustomAppBackgroundUri(v: string): Promise<void> {
    return this.repo.setString('custom_app_background_uri', v)
  }

  /** Kotlin L78-80：getter 原值，**setter** 才 `coerceIn(0, 50)`。 */
  appBackgroundDim(): Promise<number> {
    return this.repo.getInt('app_background_dim', 20)
  }
  setAppBackgroundDim(v: number): Promise<void> {
    return this.repo.setInt('app_background_dim', clampInt(v, 0, 50))
  }

  /* ── 系统与外观 ───────────────────────────────────────────── */

  screenOrientationLock(): Promise<number> {
    return this.repo.getInt('screen_orientation_lock', 0)
  }
  setScreenOrientationLock(v: number): Promise<void> {
    return this.repo.setInt('screen_orientation_lock', v)
  }

  restReminderMinutes(): Promise<number> {
    return this.repo.getInt('rest_reminder_minutes', 30)
  }
  setRestReminderMinutes(v: number): Promise<void> {
    return this.repo.setInt('rest_reminder_minutes', v)
  }

  autoNightMode(): Promise<boolean> {
    return this.repo.getBoolean('auto_night_mode', false)
  }
  setAutoNightMode(v: boolean): Promise<void> {
    return this.repo.setBoolean('auto_night_mode', v)
  }

  blueLightFilter(): Promise<boolean> {
    return this.repo.getBoolean('blue_light_filter', false)
  }
  setBlueLightFilter(v: boolean): Promise<void> {
    return this.repo.setBoolean('blue_light_filter', v)
  }

  blueLightAlpha(): Promise<number> {
    return this.repo.getFloat('blue_light_alpha', 0.15)
  }
  setBlueLightAlpha(v: number): Promise<void> {
    return this.repo.setFloat('blue_light_alpha', v)
  }

  preloadWifiOnly(): Promise<boolean> {
    return this.repo.getBoolean('preload_wifi_only', false)
  }
  setPreloadWifiOnly(v: boolean): Promise<void> {
    return this.repo.setBoolean('preload_wifi_only', v)
  }

  /** Kotlin L127 `set(value) { … value.coerceIn(0, 3) }` —— getter 原值。 */
  shelfDragHintShown(): Promise<number> {
    return this.repo.getInt('shelf_drag_hint_shown', 0)
  }
  setShelfDragHintShown(v: number): Promise<void> {
    return this.repo.setInt('shelf_drag_hint_shown', clampInt(v, 0, 3))
  }

  /** Android 1.6.4 `PreferencesManager.shelfUses3dView`（默认 true）。 */
  shelfUses3dView(): Promise<boolean> {
    return this.repo.getBoolean('shelf_uses_3d_view', true)
  }
  setShelfUses3dView(v: boolean): Promise<void> {
    return this.repo.setBoolean('shelf_uses_3d_view', v)
  }

  /** Android 1.6.4 `PreferencesManager.favoritesUse3dView`（默认 true）。 */
  favoritesUse3dView(): Promise<boolean> {
    return this.repo.getBoolean('favorites_use_3d_view', true)
  }
  setFavoritesUse3dView(v: boolean): Promise<void> {
    return this.repo.setBoolean('favorites_use_3d_view', v)
  }

  /** `PreferencesManager.appLanguage`（键 `app_language`，默认 `"zh"`）。 */
  appLanguage(): Promise<string> {
    return this.repo.getString('app_language', 'zh')
  }
  setAppLanguage(v: string): Promise<void> {
    return this.repo.setString('app_language', v)
  }

  keepScreenOn(): Promise<boolean> {
    return this.repo.getBoolean('keep_screen_on', true)
  }
  setKeepScreenOn(v: boolean): Promise<void> {
    return this.repo.setBoolean('keep_screen_on', v)
  }

  hapticsEnabled(): Promise<boolean> {
    return this.repo.getBoolean('haptics_enabled', true)
  }
  setHapticsEnabled(v: boolean): Promise<void> {
    return this.repo.setBoolean('haptics_enabled', v)
  }

  /* ── 朗读与阅读统计 ───────────────────────────────────────── */

  ttsSpeed(): Promise<number> {
    return this.repo.getFloat('tts_speed', 1)
  }
  setTtsSpeed(v: number): Promise<void> {
    return this.repo.setFloat('tts_speed', v)
  }

  ttsPitch(): Promise<number> {
    return this.repo.getFloat('tts_pitch', 1)
  }
  setTtsPitch(v: number): Promise<void> {
    return this.repo.setFloat('tts_pitch', v)
  }

  totalReadTimeSeconds(): Promise<number> {
    return this.repo.getLong('total_read_time_seconds', 0)
  }

  /**
   * Kotlin L157-158 `putLong("total_read_time_seconds", value)` with NO clamp.
   * Deliberately not `Math.max(0, …)`: Android stores whatever the caller passes, so the
   * port must too (every caller already guarantees a non-negative delta).
   */
  setTotalReadTimeSeconds(v: number): Promise<void> {
    return this.repo.setLong('total_read_time_seconds', v)
  }

  getDailyReadTime(dateStr: string): Promise<number> {
    return this.repo.getLong(`daily_read_time_${dateStr}`, 0)
  }

  /** Kotlin L175-177 `putLong(…, seconds.coerceAtLeast(0L))`。 */
  setDailyReadTime(dateStr: string, seconds: number): Promise<void> {
    return this.repo.setLong(`daily_read_time_${dateStr}`, Math.max(0, seconds))
  }

  get readingTotalsReconciled(): Promise<boolean> {
    return this.repo.getBoolean('reading_totals_reconciled_v1', false)
  }
  set readingTotalsReconciled(v: Promise<boolean> | boolean) {
    void this.setReadingTotalsReconciled(v)
  }

  /** Android `readingTotalsReconciled` setter — commit() semantics, so it is awaitable. */
  async setReadingTotalsReconciled(v: Promise<boolean> | boolean): Promise<void> {
    await this.repo.setBoolean('reading_totals_reconciled_v1', await v)
  }

  /** Kotlin L163-165：getter 也要 `coerceAtLeast(0)`。 */
  get legacyUnattributedSeconds(): Promise<number> {
    return this.repo.getLong('legacy_unattributed_read_seconds', 0).then((v) => Math.max(0, v))
  }

  async legacyUnattributedSecondsSet(value: number): Promise<void> {
    await this.repo.setLong('legacy_unattributed_read_seconds', Math.max(0, value))
  }

  /* ── 隐私与搜索 ───────────────────────────────────────────── */

  incognitoBrowsingEnabled(): Promise<boolean> {
    return this.repo.getBoolean('incognito_browsing_enabled', false)
  }
  setIncognitoBrowsingEnabled(v: boolean): Promise<void> {
    return this.repo.setBoolean('incognito_browsing_enabled', v)
  }

  favoritesProtected(): Promise<boolean> {
    return this.repo.getBoolean('favorites_protected', false)
  }
  setFavoritesProtected(v: boolean): Promise<void> {
    return this.repo.setBoolean('favorites_protected', v)
  }

  multiLanguageSearch(): Promise<boolean> {
    return this.repo.getBoolean('multi_language_search', true)
  }
  setMultiLanguageSearch(v: boolean): Promise<void> {
    return this.repo.setBoolean('multi_language_search', v)
  }

  showOverlayHeaderFooter(): Promise<boolean> {
    return this.repo.getBoolean('show_overlay_header_footer', true)
  }
  setShowOverlayHeaderFooter(v: boolean): Promise<void> {
    return this.repo.setBoolean('show_overlay_header_footer', v)
  }

  clickZoneLeftAction(): Promise<number> {
    return this.repo.getInt('click_zone_left_action', 0)
  }
  setClickZoneLeftAction(v: number): Promise<void> {
    return this.repo.setInt('click_zone_left_action', v)
  }

  clickZoneCenterAction(): Promise<number> {
    return this.repo.getInt('click_zone_center_action', 1)
  }
  setClickZoneCenterAction(v: number): Promise<void> {
    return this.repo.setInt('click_zone_center_action', v)
  }

  clickZoneRightAction(): Promise<number> {
    return this.repo.getInt('click_zone_right_action', 2)
  }
  setClickZoneRightAction(v: number): Promise<void> {
    return this.repo.setInt('click_zone_right_action', v)
  }

  /* ── 主题色与画质 ─────────────────────────────────────────── */

  colorPrimaryIndex(): Promise<number> {
    return this.repo.getInt('color_primary_index', 2)
  }
  setColorPrimaryIndex(v: number): Promise<void> {
    return this.repo.setInt('color_primary_index', v)
  }

  colorSecondaryIndex(): Promise<number> {
    return this.repo.getInt('color_secondary_index', 2)
  }
  setColorSecondaryIndex(v: number): Promise<void> {
    return this.repo.setInt('color_secondary_index', v)
  }

  /** Kotlin L236-238：getter 原值（`Renderer.of` 在消费侧归一），**setter** 才 `coerceIn(-1, 3)`。 */
  renderQuality(): Promise<number> {
    return this.repo.getInt('render_quality', 2)
  }
  setRenderQuality(v: number): Promise<void> {
    return this.repo.setInt('render_quality', clampInt(v, -1, 3))
  }

  /** Kotlin L241-243：getter 原值，**setter** 才 `coerceIn(5, 480)`。 */
  dailyGoalMinutes(): Promise<number> {
    return this.repo.getInt('daily_goal_minutes', 60)
  }
  setDailyGoalMinutes(v: number): Promise<void> {
    return this.repo.setInt('daily_goal_minutes', clampInt(v, 5, 480))
  }

  /** Kotlin L246-248：getter 原值，**setter** 才 `coerceIn(0.2f, 1f)`。 */
  readerBrightness(): Promise<number> {
    return this.repo.getFloat('reader_brightness', 1)
  }
  setReaderBrightness(v: number): Promise<void> {
    return this.repo.setFloat('reader_brightness', clampFloat(v, 0.2, 1))
  }

  customFontPath(): Promise<string> {
    return this.repo.getString('custom_font_path', '')
  }
  setCustomFontPath(v: string): Promise<void> {
    return this.repo.setString('custom_font_path', v)
  }

  /* ── 卡片参数（9 个 `var` + 一次迁移）───────────────────────── */

  /** Kotlin L256-258：getter 原值，setter `coerceIn(8f, 40f)`。 */
  cardBlurRadiusDp(): Promise<number> {
    return this.repo.getFloat('card_blur_dp', 22)
  }
  setCardBlurRadiusDp(v: number): Promise<void> {
    return this.repo.setFloat('card_blur_dp', clampFloat(v, 8, 40))
  }

  cardCornerRadiusDp(): Promise<number> {
    return this.repo.getFloat('card_corner_dp', 16)
  }
  setCardCornerRadiusDp(v: number): Promise<void> {
    return this.repo.setFloat('card_corner_dp', clampFloat(v, 2, 48))
  }

  cardTiltMaxDeg(): Promise<number> {
    return this.repo.getFloat('card_tilt_deg', 6)
  }
  setCardTiltMaxDeg(v: number): Promise<void> {
    return this.repo.setFloat('card_tilt_deg', clampFloat(v, 0, 15))
  }

  cardCameraDistMult(): Promise<number> {
    return this.repo.getFloat('card_cam_mult', 5)
  }
  setCardCameraDistMult(v: number): Promise<void> {
    return this.repo.setFloat('card_cam_mult', clampFloat(v, 3, 12))
  }

  cardRippleAlpha(): Promise<number> {
    return this.repo.getFloat('card_ripple_a', 0.42)
  }
  setCardRippleAlpha(v: number): Promise<void> {
    return this.repo.setFloat('card_ripple_a', clampFloat(v, 0.1, 0.8))
  }

  cardTintMix(): Promise<number> {
    return this.repo.getFloat('card_tint_mix', 0.08)
  }
  setCardTintMix(v: number): Promise<void> {
    return this.repo.setFloat('card_tint_mix', clampFloat(v, 0, 0.3))
  }

  cardPressStrength(): Promise<number> {
    return this.repo.getFloat('card_press_s', 1.25)
  }
  setCardPressStrength(v: number): Promise<void> {
    return this.repo.setFloat('card_press_s', clampFloat(v, 0, 2))
  }

  cardPressRadius(): Promise<number> {
    return this.repo.getFloat('card_press_r', 1.1)
  }
  setCardPressRadius(v: number): Promise<void> {
    return this.repo.setFloat('card_press_r', clampFloat(v, 0.5, 2.5))
  }

  cardAlpha(): Promise<number> {
    return this.repo.getFloat('card_alpha', 1)
  }
  setCardAlpha(v: number): Promise<void> {
    return this.repo.setFloat('card_alpha', clampFloat(v, 0.4, 1))
  }

  /** 一次性迁移：v1 出厂参数升到 v2 默认档（幂等）。 */
  async migrateCardTweaksDefaultsV2(): Promise<void> {
    const done = await this.repo.getBoolean('card_tweaks_migrated_v2', false)
    if (done) return
    await this.repo.setFloat('card_tilt_deg', 6)
    await this.repo.setFloat('card_cam_mult', 5)
    await this.repo.setFloat('card_ripple_a', 0.42)
    await this.repo.setFloat('card_press_s', 1.25)
    await this.repo.setFloat('card_press_r', 1.1)
    await this.repo.setBoolean('card_tweaks_migrated_v2', true)
  }

  /* ── 首次运行标记 ─────────────────────────────────────────── */

  hasSeenWelcome(): Promise<boolean> {
    return this.repo.getBoolean('has_seen_welcome', false)
  }
  setHasSeenWelcome(v: boolean): Promise<void> {
    return this.repo.setBoolean('has_seen_welcome', v)
  }

  hasConfiguredSource(): Promise<boolean> {
    return this.repo.getBoolean('has_configured_source', false)
  }
  setHasConfiguredSource(v: boolean): Promise<void> {
    return this.repo.setBoolean('has_configured_source', v)
  }

  hasImportedLocalBook(): Promise<boolean> {
    return this.repo.getBoolean('has_imported_local_book', false)
  }
  setHasImportedLocalBook(v: boolean): Promise<void> {
    return this.repo.setBoolean('has_imported_local_book', v)
  }

  hasImportedCommunityComics(): Promise<boolean> {
    return this.repo.getBoolean('has_imported_community_comics_v1', false)
  }
  setHasImportedCommunityComics(v: boolean): Promise<void> {
    return this.repo.setBoolean('has_imported_community_comics_v1', v)
  }

  /**
   * Kotlin L328-332：
   * ```kotlin
   * var showAdultSources: Boolean
   *     get() = true                                  // 旧隐藏门已退役
   *     @Suppress("UNUSED_PARAMETER")
   *     set(value) = prefs.edit().putBoolean("show_adult_sources", true).apply()
   * ```
   * 注意 setter 写的是**常量 true**，不是入参 —— 照抄。
   */
  showAdultSources(): Promise<boolean> {
    return Promise.resolve(true)
  }
  /** Kotlin 的 setter 收 `value` 但**写常量 true**（`@Suppress("UNUSED_PARAMETER")`）—— 照抄。 */
  setShowAdultSources(_value: boolean): Promise<void> {
    return this.repo.setBoolean('show_adult_sources', true)
  }

  /* ── 书源与搜索历史 ───────────────────────────────────────── */

  jsSourceRepoUrl(): Promise<string> {
    return this.repo.getString(
      'js_source_repo_url',
      'https://cdn.jsdelivr.net/gh/venera-app/venera-configs@main/index.json',
    )
  }
  setJsSourceRepoUrl(v: string): Promise<void> {
    return this.repo.setString('js_source_repo_url', v)
  }

  jsSourceHealthChecked(): Promise<boolean> {
    return this.repo.getBoolean('js_source_health_checked_v3', false)
  }
  setJsSourceHealthChecked(v: boolean): Promise<void> {
    return this.repo.setBoolean('js_source_health_checked_v3', v)
  }

  async searchHistory(): Promise<string[]> {
    const raw = await this.repo.getString('search_history_v1', '[]')
    try {
      const arr = JSON.parse(raw) as unknown
      if (!Array.isArray(arr)) return []
      return arr.filter((x): x is string => typeof x === 'string')
    } catch {
      return []
    }
  }

  /** Kotlin L349-352 `value.take(20)`。 */
  async setSearchHistory(value: string[]): Promise<void> {
    await this.repo.setString('search_history_v1', JSON.stringify(value.slice(0, 20)))
  }

  /**
   * Kotlin L281-283 `hasSeenOnboarding` — `prefs.getBoolean("has_seen_onboarding", false)`.
   *
   * `PreferencesManager` carries this too, but `App.tsx`'s bootstrap path only ever holds a
   * raw `SettingsRepository`, so the same accessor lives here as well (the two classes are
   * two faces of the same `novel_reader_prefs` store).
   */
  hasSeenOnboarding(): Promise<boolean> {
    return this.repo.getBoolean('has_seen_onboarding', false)
  }

  async setHasSeenOnboarding(seen: boolean): Promise<void> {
    await this.repo.setBoolean('has_seen_onboarding', seen)
  }

  /* ── 派生统计 ─────────────────────────────────────────────── */

  /** legacyDailyTotals — keys of form daily_read_time_YYYY-MM-DD. */
  // Kotlin L139–142: `value is Long && value > 0` — the stored value must be a Long and
  // strictly positive. A stored string / boolean under a matching key is skipped rather
  // than coerced, so the predicate mirrors `value is Long` exactly (no `Number(...)`).
  async legacyDailyTotals(): Promise<Map<string, number>> {
    const all = await this.repo.getAll()
    const out = new Map<string, number>()
    for (const item of all) {
      if (!item.key.startsWith('daily_read_time_')) continue
      const date = item.key.slice('daily_read_time_'.length)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
      const value = item.value
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
      out.set(date, value)
    }
    return out
  }

  /** calculateStreak — consecutive days ending today with dailyReadTime > 0. */
  async calculateStreak(): Promise<number> {
    let count = 0
    const d = new Date()
    for (;;) {
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      const dateStr = `${y}-${m}-${day}`
      const duration = await this.getDailyReadTime(dateStr)
      if (duration > 0) {
        count += 1
        d.setDate(d.getDate() - 1)
      } else {
        break
      }
    }
    return count
  }
}

/** Kotlin `Int.coerceIn(min, max)`。 */
function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** Kotlin `Float.coerceIn(min, max)`。 */
function clampFloat(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function createPreferencesManager(db: SQLiteDatabase): PreferencesManager {
  return new PreferencesManager(createSettingsRepository(db))
}
