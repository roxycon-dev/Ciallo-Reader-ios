import { isSafeSettingKey } from '@core/backup/safeSetting';
import { settingType, isAcceptableFloat } from '@core/backup/settingTypes';
import { JsSourceRepo, type PortableJsSource } from '@core/source/js/jsSourceRepo';
import { portableObject, PORTABLE_METADATA_MAX_BYTES } from './portableFormat';
import { requireTransfer } from './transferWire';
import type { TransferImportMode } from './transferSession';

export interface PortableSetting { type: 'boolean' | 'int' | 'long' | 'float' | 'string'; value: boolean | number | string; }
export type PortableSettingEntries = Record<string, PortableSetting>;
export interface PortableSettings {
  novel_reader_prefs?: PortableSettingEntries;
  comic_reader_store?: PortableSettingEntries;
  god?: { ranking_style: string; last_page_hint: boolean; gyro_parallax: boolean };
  sources?: Record<string, Record<string, unknown>>;
  scripts?: PortableJsSource[];
  source_states?: Record<string, boolean>;
  active_source?: string;
}
const TOP_LEVEL = new Set(['novel_reader_prefs', 'comic_reader_store', 'god', 'sources', 'scripts', 'source_states', 'active_source']);
const COMIC_KEYS = new Set(['global_config', 'presets', 'default_preset', 'custom_fit_presets']);
const RESOURCE_KEYS = new Set(['custom_splash_poster_uri', 'custom_app_background_uri', 'custom_font_path']);
const TOTAL_KEYS = new Set(['total_read_time_seconds', 'legacy_unattributed_read_seconds', 'reading_totals_reconciled_v1']);
const SENSITIVE = /(cookie|authorization|credential|password|secret|api.?key|access.?token|refresh.?token)/i;
const URL_CREDENTIALS = /https?:\/\/[^/\s]+:[^/@\s]+@/i;
const stringBytes = (value: string): number => new TextEncoder().encode(value).length;
export function portableNovelKey(key: string): boolean { return isSafeSettingKey(key) && settingType(key) !== null && key !== 'favorites_protected'; }
export function portableCounterKey(key: string): boolean { return TOTAL_KEYS.has(key) || key.startsWith('daily_read_time_'); }
export function portableComicKey(key: string): boolean { return COMIC_KEYS.has(key) || /^(?:book_cfg_|book_state_|resume_).+/.test(key) && key.length <= 1024 && !key.includes('\0'); }
export function portableResourceKey(key: string): boolean { return RESOURCE_KEYS.has(key); }

/**
 * `PortableSettings.kt` L74-80 (`validate`) only range-checks **five** keys:
 * the two floats `font_size` / `line_height` and the three ints below. Every other
 * int is accepted as long as it is a 32-bit integer.
 *
 * `BackupArchive.kt:139` (`restore`) has a *wider* table — `font_family_index 0..20`,
 * `app_background_mode 0..1`, `app_background_dim 0..50`,
 * `daily_goal_minutes`/`rest_reminder_minutes 0..1440` — but that one belongs to the
 * ZIP-restore path, not to the portable envelope. Applying it here (as this module
 * did via `intRangeFor`) rejected `font_family_index: 25` and friends with
 * 「整数设置超出范围」, a message Kotlin never emits for a portable archive: Android
 * accepts and writes those values, iOS refused the whole package.
 */
export const PORTABLE_INT_RANGES: Readonly<Record<string, { readonly min: number; readonly max: number }>> = {
  reader_theme: { min: 0, max: 5 },
  page_turn_mode: { min: 0, max: 4 },
  screen_orientation_lock: { min: 0, max: 2 },
};

function setting(value: unknown, expected: string): PortableSetting {
  const item = portableObject(value, '设置项格式错误');
  requireTransfer(item.type === expected, '设置类型不符');
  switch (expected) {
    case 'boolean': requireTransfer(typeof item.value === 'boolean', '布尔设置值无效'); break;
    case 'string': requireTransfer(typeof item.value === 'string', '字符串设置值无效'); break;
    case 'int': requireTransfer(typeof item.value === 'number' && Number.isInteger(item.value) && item.value >= -2147483648 && item.value <= 2147483647, '整数设置值无效'); break;
    case 'long': requireTransfer(typeof item.value === 'number' && Number.isSafeInteger(item.value), '长整数设置值无效'); break;
    case 'float': requireTransfer(typeof item.value === 'number' && Number.isFinite(item.value), '浮点设置值无效'); break;
    default: requireTransfer(false, '不支持的设置类型');
  }
  return { type: expected as PortableSetting['type'], value: item.value as PortableSetting['value'] };
}
/** Whole-package validation precedes every write. Account stores, cookies,
 * translation keys, private Worker storage and local PIN material have no
 * representation in this format. */
export function validatePortableSettings(input: unknown): PortableSettings {
  const value = portableObject(input), encoded = JSON.stringify(value);
  requireTransfer(stringBytes(encoded) <= PORTABLE_METADATA_MAX_BYTES && Object.keys(value).every((key) => TOP_LEVEL.has(key)), '设置过大或包含不可迁移存储');
  const output: PortableSettings = {};
  if (value.novel_reader_prefs !== undefined) {
    const entries = portableObject(value.novel_reader_prefs), settings: PortableSettingEntries = Object.create(null) as PortableSettingEntries;
    for (const [key, raw] of Object.entries(entries)) {
      requireTransfer(portableNovelKey(key), '包含不可迁移设置');
      const item = setting(raw, settingType(key)!);
      if (key === 'js_source_repo_url') {
        const url = new URL(item.value as string);
        requireTransfer(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && ![...url.searchParams.keys()].some((key) => SENSITIVE.test(key)), '源仓库地址含认证信息或协议无效');
      }
      if (item.type === 'float') requireTransfer(isAcceptableFloat(key, item.value as number), '浮点设置超出范围');
      if (item.type === 'int') {
        const range = PORTABLE_INT_RANGES[key];
        if (range) requireTransfer((item.value as number) >= range.min && (item.value as number) <= range.max, '整数设置超出范围');
      }
      settings[key] = item;
    }
    output.novel_reader_prefs = settings;
  }
  if (value.comic_reader_store !== undefined) {
    const entries = portableObject(value.comic_reader_store), settings: PortableSettingEntries = Object.create(null) as PortableSettingEntries;
    for (const [key, raw] of Object.entries(entries)) {
      requireTransfer(portableComicKey(key), '包含不可迁移漫画设置');
      const item = setting(raw, 'string'), text = item.value as string;
      requireTransfer(text.length <= 1024 * 1024, '漫画设置过大');
      if (key !== 'default_preset') {
        const parsed: unknown = JSON.parse(text);
        if (key === 'presets' || key === 'custom_fit_presets') requireTransfer(Array.isArray(parsed) && parsed.every((preset) => typeof portableObject(preset).id === 'string'), '预设列表无效');
        else portableObject(parsed, '漫画设置内容无效');
      }
      settings[key] = item;
    }
    output.comic_reader_store = settings;
  }
  if (value.sources !== undefined) {
    const sources = portableObject(value.sources), definitions: Record<string, Record<string, unknown>> = Object.create(null) as Record<string, Record<string, unknown>>;
    for (const [id, definition] of Object.entries(sources)) {
      const object = portableObject(definition), text = JSON.stringify(object);
      /*
       * Kotlin PortableSettings.kt L90 是**无 message** 的 `require`（抛 "Failed requirement."），
       * 而且上限是 `sources.getJSONObject(id).toString().length <= 2 * 1024 * 1024` ——
       * `.length` 是**字符数**，不是 UTF-8 字节数。端口此前用 `stringBytes`，一个含大量中文的
       * 书源定义（字符数 1.9 M、字节数 5.7 M）在 Android 侧能进、在端口里会被拒。
       */
      requireTransfer(id.length >= 1 && id.length <= 512 && text.length <= 2 * 1024 * 1024, 'Failed requirement.');
      // Kotlin L91 只查 `sensitive`（文案「书源含认证字段」）；端口多查一条 URL 内嵌凭据（E215）。
      requireTransfer(!SENSITIVE.test(text) && !URL_CREDENTIALS.test(text), '书源含认证字段'); definitions[id] = object;
    }
    output.sources = definitions;
  }
  if (value.scripts !== undefined) output.scripts = JsSourceRepo.validatePortable(value.scripts);
  if (value.source_states !== undefined) {
    const states = portableObject(value.source_states), accepted: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
    for (const [id, state] of Object.entries(states)) { requireTransfer(id.length > 0 && id.length <= 512 && typeof state === 'boolean', '书源状态无效'); accepted[id] = state; }
    output.source_states = accepted;
  }
  if (value.active_source !== undefined) { requireTransfer(typeof value.active_source === 'string' && value.active_source.length > 0 && value.active_source.length <= 512, '活动书源无效'); output.active_source = value.active_source; }
  if (value.god !== undefined) {
    const god = portableObject(value.god);
    requireTransfer(typeof god.ranking_style === 'string' && god.ranking_style.length <= 64 && typeof god.last_page_hint === 'boolean' && typeof god.gyro_parallax === 'boolean', '神回展示设置无效');
    output.god = { ranking_style: god.ranking_style, last_page_hint: god.last_page_hint, gyro_parallax: god.gyro_parallax };
  }
  return output;
}
/**
 * LocalComicReaderRoute uses local_<book> and b<book>_c<chapter> (both are
 * SQLite primary keys). They cannot be copied literally to a second library.
 * Perform this step while both import maps exist. The Android numeric-key
 * rules below still handle legacy keys; online source::comic keys stay opaque.
 */
export function relocateLocalComicSettings(
  settings: PortableSettings,
  books: ReadonlyMap<number, number>,
  chapters: ReadonlyMap<number, number>,
): PortableSettings {
  if (!settings.comic_reader_store) return settings;
  const output: PortableSettingEntries = Object.create(null) as PortableSettingEntries;
  for (const [key, item] of Object.entries(settings.comic_reader_store)) {
    const match = /^(book_cfg|book_state|resume)_local_(\d+)(?:_(.*))?$/.exec(key);
    if (!match || key.includes('::')) { output[key] = item; continue; }
    const [, kind, oldId, suffix] = match;
    const book = books.get(Number(oldId));
    if (book === undefined) continue; // No matching book: never attach to a coincidentally equal local id.
    const pageId = (value: unknown): string | null => {
      if (typeof value !== 'string') return null;
      const page = /^b(\d+)_c(\d+)$/.exec(value);
      if (!page || page[1] !== oldId) return null;
      const chapter = chapters.get(Number(page[2]));
      return chapter === undefined ? null : `b${book}_c${chapter}`;
    };
    const target = `${kind}_local_${book}`;
    if (kind === 'resume') {
      const page = pageId(suffix);
      if (page !== null) output[`${target}_${page}`] = item;
    } else if (suffix === undefined && kind === 'book_cfg') {
      output[target] = item;
    } else if (suffix === undefined && kind === 'book_state') {
      const state = portableObject(JSON.parse(item.value as string));
      if ('lastChapterSig' in state) {
        const page = pageId(state.lastChapterSig);
        if (page === null) { delete state.lastChapterSig; state.lastPage = 0; }
        else state.lastChapterSig = page;
      }
      if (state.pageRotations && typeof state.pageRotations === 'object') {
        const rotations: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
        for (const [old, angle] of Object.entries(state.pageRotations)) {
          const page = pageId(old);
          if (page !== null) rotations[page] = angle;
        }
        state.pageRotations = rotations;
      }
      output[target] = { type: 'string', value: JSON.stringify(state) };
    }
  }
  return { ...settings, comic_reader_store: output };
}

/*
 * `PortableSettings.kt L104-110` 是**两条独立规则**，不是「按前缀拼新键」：
 *   L104-106  `Regex("^(?:book_cfg_|book_state_|resume_)(\\d+)(?:_|$)")` → 数字段是 `toIntOrNull()`，
 *             不在 `bookIds` 里就 `return@forEach`（整条跳过）。超出 Int 范围时 `toIntOrNull()`
 *             返回 null，于是**不触发**这条跳过 —— 键原样保留。
 *   L107-110  **只重命名三种确切形状**：`book_cfg_<id>`、`book_state_<id>`（`substringBeforeLast('_')`）
 *             与 `resume_<id>_…`（`removePrefix`）。`book_cfg_7_`、`resume_7`、`book_cfg_007`
 *             都不匹配这三种形状，Android 原样写回 —— 端口此前会把它们也改成新 id。
 */
export function relocateComicSettingKey(key: string, bookIds: ReadonlyMap<number, number>): string | null {
  const digits = /^(?:book_cfg_|book_state_|resume_)(\d+)(?:_|$)/.exec(key)?.[1];
  const parsed = digits === undefined ? null : Number(digits);
  const id = parsed !== null && Number.isInteger(parsed) && parsed >= -2147483648 && parsed <= 2147483647 ? parsed : null;
  if (id !== null && !bookIds.has(id)) return null;
  for (const [old, next] of bookIds) {
    if (key === `book_cfg_${old}` || key === `book_state_${old}`) return `${key.slice(0, key.lastIndexOf('_'))}_${next}`;
    if (key.startsWith(`resume_${old}_`)) return `resume_${next}_${key.slice(`resume_${old}_`.length)}`;
  }
  return key;
}
export function mergePortableSettings(existing: PortableSettingEntries, incoming: PortableSettingEntries, store: 'novel_reader_prefs' | 'comic_reader_store', mode: TransferImportMode, bookIds: ReadonlyMap<number, number>): PortableSettingEntries {
  const output: PortableSettingEntries = Object.fromEntries(Object.entries(existing).map(([key, item]) => [key, { ...item }]));
  const allowed = store === 'novel_reader_prefs' ? (key: string) => portableNovelKey(key) && !portableCounterKey(key) : portableComicKey;
  if (mode === 'REPLACE') for (const key of Object.keys(output)) if (allowed(key)) delete output[key];
  for (const [original, item] of Object.entries(incoming)) {
    if (!allowed(original)) continue;
    const key = store === 'comic_reader_store' ? relocateComicSettingKey(original, bookIds) : original; if (key === null) continue;
    if (mode === 'REPLACE' || !Object.hasOwn(output, key)) output[key] = { ...item };
    else if (key === 'presets' || key === 'custom_fit_presets') {
      const previous = JSON.parse(output[key]!.value as string) as Record<string, unknown>[], added = JSON.parse(item.value as string) as Record<string, unknown>[];
      const ids = new Set(previous.map((preset) => preset.id));
      output[key] = { type: 'string', value: JSON.stringify([...previous, ...added.filter((preset) => { if (ids.has(preset.id)) return false; ids.add(preset.id); return true; })]) };
    }
  }
  return output;
}
