/**
 * Port of Android `god/GodMomentSettingsStore.kt` (line by line).
 *
 * Android keeps these in a dedicated DataStore file `god_moment_prefs`
 * (Preferences DataStore, keys below) — "与既有 SharedPreferences 体系并存，互不干扰".
 * Web counterpart: one localStorage entry with the same name and key names.
 *
 * Every read is guarded ("DataStore 读文件失败（磁盘满 / 文件损坏）时返回默认值，
 * 不允许把 App 崩 —— 神回只是附加功能") — here a corrupt JSON / quota error falls
 * back to the default instead of throwing.
 *
 * E61：原先直接 `window.localStorage`，让 `src/core/**` 依赖 DOM 全局。现走
 * `keyValueStore` 注入（与 `src/platform/interfaces.ts` 的 `KeyValueStore`
 * 结构兼容 —— 对应 Android `SharedPreferences` 的同步语义）。
 *
 * Keys (GodMomentSettingsStore.kt L27-31 / L40-44):
 *   ranking_style : String  (GodRankingStyle.code)  default "podium"   — L56-59 `.guarded(PODIUM, …)`
 *   last_page_hint: Boolean default true                               — L61-64 `.map { it[KEY] ?: true }`
 *   gyro_parallax : Boolean default true                               — L66-69 同上
 * `importPortable` 是**严读**（L32-38）：三个键缺一即整份拒绝导入 ⇒ 这里先全量校验再落盘。
 */

import { tr } from '@core/i18n'
import { getKeyValueStore } from './keyValueStore'

/** 神回排行榜展示风格（设置项三选一）— GodMomentModels.kt L33-43. */
export type GodRankingStyleCode = 'podium' | 'vinyl' | 'polaroid';

export interface GodRankingStyleDef {
  code: GodRankingStyleCode;
  label: string;
  desc: string;
}

/**
 * 一个风格档的 label / desc 访问器。
 *
 * ⚠️ Kotlin 的 `label` / `desc` 是**计算属性**（GodMomentModels.kt L40-41）：
 *
 * ```
 * val label: String get() = com.example.i18n.tr(rawLabel)
 * val desc: String get() = com.example.i18n.tr(rawDesc)
 * ```
 *
 * 即每次读都过当前语言词表（`"领奖台" → "Podium"`，Strings.kt:2658-2663 有译文）。
 * 端口此前把中文写在常量表里直接渲染 —— 英文界面下排行榜「陈列方式」的值与设置页
 * 三张风格卡的标题会**留在中文**，而安卓会翻。这里改成 getter 逐次 `tr()`，
 * 语义与 Kotlin 的计算属性一致（同值、同兜底：词表缺失时返回中文 key 本身）。
 */
function rankingStyleDef(
  code: GodRankingStyleCode,
  rawLabel: string,
  rawDesc: string,
): GodRankingStyleDef {
  return {
    code,
    get label(): string {
      return tr(rawLabel);
    },
    get desc(): string {
      return tr(rawDesc);
    },
  };
}

/** GodRankingStyle.entries — 领奖台 / 唱片架 / 照片墙（L34-38）。 */
export const GOD_RANKING_STYLES: readonly GodRankingStyleDef[] = [
  rankingStyleDef('podium', '领奖台', '前三名登台，其余卡牌流'),
  rankingStyleDef('vinyl', '唱片架', '黑胶 Cover Flow 翻阅'),
  rankingStyleDef('polaroid', '照片墙', '拍立得挂在麻绳上'),
];

/** GodRankingStyle.of(code) — 未知值兜底 PODIUM. */
export function godRankingStyleOf(code: string | null | undefined): GodRankingStyleCode {
  const found = GOD_RANKING_STYLES.find((entry) => entry.code === code);
  return found !== undefined ? found.code : 'podium';
}

export function godRankingStyleDef(code: GodRankingStyleCode): GodRankingStyleDef {
  return GOD_RANKING_STYLES.find((entry) => entry.code === code) ?? (GOD_RANKING_STYLES[0] as GodRankingStyleDef);
}

const STORAGE_KEY = 'god_moment_prefs';

interface GodPrefsFile {
  ranking_style?: string;
  last_page_hint?: boolean;
  gyro_parallax?: boolean;
}

/** guarded() — DataStore read failure → default, never throws. */
function readPrefs(): GodPrefsFile {
  try {
    const raw = getKeyValueStore().get(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as GodPrefsFile;
  } catch {
    return {};
  }
}

/** edit() — write whole map; quota/serialization errors are swallowed (guarded default). */
function writePrefs(next: GodPrefsFile): void {
  try {
    getKeyValueStore().set(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // guarded: 神回只是附加功能，写失败不崩
  }
}

/** rankingStyle Flow — default GodRankingStyle.PODIUM. */
export function getGodRankingStyle(): GodRankingStyleCode {
  return godRankingStyleOf(readPrefs().ranking_style ?? null);
}

/** setRankingStyle(style) — stores style.code. */
export function setGodRankingStyle(style: GodRankingStyleCode): void {
  writePrefs({ ...readPrefs(), ranking_style: style });
}

/** hintCapsuleEnabled Flow — default true (末页「标记神回」提示胶囊). */
export function getGodHintCapsuleEnabled(): boolean {
  const value = readPrefs().last_page_hint;
  return typeof value === 'boolean' ? value : true;
}

/** setHintCapsuleEnabled(enabled). */
export function setGodHintCapsuleEnabled(enabled: boolean): void {
  writePrefs({ ...readPrefs(), last_page_hint: enabled });
}

/** gyroParallaxEnabled Flow — default true (排行榜陀螺仪视差). */
export function getGodGyroParallaxEnabled(): boolean {
  const value = readPrefs().gyro_parallax;
  return typeof value === 'boolean' ? value : true;
}

/** setGyroParallaxEnabled(enabled). */
export function setGodGyroParallaxEnabled(enabled: boolean): void {
  writePrefs({ ...readPrefs(), gyro_parallax: enabled });
}

/* ══════════ 进程内一次性信标（GodMomentModels.kt L307-324） ══════════ */

/**
 * GodMomentJumpState — 排行榜 → 漫画主页的跳转信标：
 * 点条目时写入书籍与章节标识，详情页进入后滚动定位并高亮。
 * 读完即清空（避免二次进入误触发）。
 */
let godRankingJump: { bookId: string; chapterId: string } | null = null;

export function setGodRankingJump(bookId: string, chapterId: string): void {
  godRankingJump = { bookId, chapterId };
}

/** 读一次即清空（remember { v = pending; pending = null; v }）。 */
export function takeGodRankingJump(): typeof godRankingJump {
  const value = godRankingJump;
  godRankingJump = null;
  return value;
}

/**
 * GodStyleSettingsJump — 排行榜「陈列方式」按钮 → 设置页神回分区的跳转信标；
 * 设置页进入后读取并动画滚动到神回分区，读完即清空。
 */
let godStyleSettingsPending = false;

export function setGodStyleSettingsJumpPending(pending: boolean): void {
  godStyleSettingsPending = pending;
}

export function takeGodStyleSettingsJumpPending(): boolean {
  const value = godStyleSettingsPending;
  godStyleSettingsPending = false;
  return value;
}

/* ── GodMomentSettingsStore.kt L27-38 `exportPortable` / `importPortable` ────
 *
 * `exportPortable()` 组出一个**只含三项**的 JSON：
 *   `ranking_style`  读 `rankingStyle.first().code`（不是原始字符串 —— 未知值已经被 `of()` 归一到 podium）
 *   `last_page_hint` / `gyro_parallax` 读两个布尔流
 *
 * `importPortable(value)` 用 `getString` / `getBoolean` **严读**：任何一个键缺失都会抛
 * （`JSONException`），也就是整份设置拒绝导入 —— 这比「缺了就取默认」安全：
 * 备份文件损坏时不该静默把用户的神回设置改成默认值。
 */

/** `exportPortable()` 的三个键（顺序即 Kotlin 的 put 顺序）。 */
export const GOD_PORTABLE_KEYS = ['ranking_style', 'last_page_hint', 'gyro_parallax'] as const;

export interface GodPortableSettings {
  readonly ranking_style: GodRankingStyleCode;
  readonly last_page_hint: boolean;
  readonly gyro_parallax: boolean;
}

/** L27-30 `suspend fun exportPortable(): JSONObject`。 */
export function exportGodPortableSettings(): GodPortableSettings {
  return {
    ranking_style: getGodRankingStyle(),
    last_page_hint: getGodHintCapsuleEnabled(),
    gyro_parallax: getGodGyroParallaxEnabled(),
  };
}

/**
 * L32-38 `suspend fun importPortable(value: JSONObject)`：三个键**必须都在**且类型正确，
 * `ranking_style` 过 `GodRankingStyle.of(...)`（未知值归一到 podium，与读取时同一条路径）。
 *
 * ⚠️ Kotlin 的三次写入在**同一个 `context.godDataStore.edit { … }` 块里**（L33-37）：
 * DataStore 的 `edit` 是一个原子事务，三个键要么一起落盘、要么一个都不落。端口此前
 * 依次调三个 setter（各自 read-modify-write 一次），中途写失败会留下「风格已改、两个
 * 开关还是旧值」的半截状态 —— 备份恢复最忌讳这种。现在合成**一次**写。
 */
export function importGodPortableSettings(value: Record<string, unknown>): void {
  const style = value['ranking_style'];
  const hint = value['last_page_hint'];
  const gyro = value['gyro_parallax'];
  if (typeof style !== 'string') throw new Error('No value for ranking_style');
  if (typeof hint !== 'boolean') throw new Error('No value for last_page_hint');
  if (typeof gyro !== 'boolean') throw new Error('No value for gyro_parallax');
  writePrefs({
    ...readPrefs(),
    ranking_style: godRankingStyleOf(style),
    last_page_hint: hint,
    gyro_parallax: gyro,
  });
}
