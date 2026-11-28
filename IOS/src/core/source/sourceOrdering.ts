/**
 * `source/SourceOrdering.kt`（Android 1.6.8，13 行）—— 书源排序的纯数据模型。
 *
 * ```kotlin
 * enum class SourceSortMode { DEFAULT, CUSTOM, SPEED }
 *
 * data class SourceOrdering(
 *     val mode: SourceSortMode = SourceSortMode.DEFAULT,
 *     val customIds: List<String> = emptyList(),
 *     val speedMillis: Map<String, Long> = emptyMap(),
 * ) {
 *     fun applyTo(sources: List<BookSource>, mode: SourceSortMode = this.mode): List<BookSource> {
 *         return when (mode) {
 *             SourceSortMode.DEFAULT -> sources
 *             SourceSortMode.SPEED -> sources.sortedBy { speedMillis[it.id] ?: Long.MAX_VALUE }
 *             SourceSortMode.CUSTOM -> {
 *                 val positions = customIds.withIndex().associate { (index, id) -> id to index }
 *                 sources.sortedBy { positions[it.id] ?: Int.MAX_VALUE }
 *             }
 *         }
 *     }
 * }
 * ```
 *
 * 关键语义（三条都容易写错）：
 *   · `DEFAULT` 是**原样返回**同一批元素，不做任何重排（`sortedBy` 都不调）；
 *   · `SPEED` 的缺省值是 `Long.MAX_VALUE` —— 没测过耗时的源排在最后，且彼此之间保持
 *     输入顺序（`sortedBy` 是稳定排序）；
 *   · `CUSTOM` 的缺省值是 `Int.MAX_VALUE`，同样稳定 —— 不在 `customIds` 里的源按原序接在末尾。
 *
 * `SourceOrdering` 由 `SharedPreferencesSourceStorage`（1.6.8 新增的
 * `getSourceOrdering` / `saveSourceOrdering`）以三个键落盘：`sort_mode`（枚举名）、
 * `sort_custom`（JSON 数组）、`sort_speed`（JSON 对象，值为毫秒）。
 */

/** `SourceOrdering.kt:3` `enum class SourceSortMode { DEFAULT, CUSTOM, SPEED }` —— 声明顺序即枚举序。 */
export const SOURCE_SORT_MODES = ['DEFAULT', 'CUSTOM', 'SPEED'] as const;
export type SourceSortMode = (typeof SOURCE_SORT_MODES)[number];

/** `Long.MAX_VALUE` / `Int.MAX_VALUE` 的 JS 对应值（Kotlin 的缺省排序键）。 */
export const LONG_MAX_VALUE = Number.MAX_SAFE_INTEGER;
export const INT_MAX_VALUE = 2147483647;

/** `SourceOrdering.kt:5-9` `data class SourceOrdering` —— 三个字段与默认值。 */
export interface SourceOrdering {
  readonly mode: SourceSortMode;
  readonly customIds: readonly string[];
  readonly speedMillis: Readonly<Record<string, number>>;
}

/** Kotlin 的默认构造（三个具名默认参数）。 */
export function createSourceOrdering(overrides: Partial<SourceOrdering> = {}): SourceOrdering {
  return {
    mode: 'DEFAULT',
    customIds: [],
    speedMillis: {},
    ...overrides,
  };
}

/** 排序只需要 id —— 不把 `BookSource` 整个搬进 core。 */
type SortableSource = { readonly id: string };

/**
 * `SourceOrdering.kt:10-20` `applyTo(sources, mode)`。
 *
 * `mode` 缺省取 `this.mode`（与 Kotlin 的默认参数一致）；显式传 `mode` 时可以临时按别的
 * 模式排（`SourceOrderSheet` 的「调整顺序」按钮就是这么取初始草稿的：
 * `ordering.applyTo(sources, SourceSortMode.CUSTOM).map { it.id }`）。
 */
export function applySourceOrdering<T extends SortableSource>(
  ordering: SourceOrdering,
  sources: readonly T[],
  mode: SourceSortMode = ordering.mode,
): T[] {
  switch (mode) {
    case 'DEFAULT':
      // Kotlin 直接 `return sources` —— 同一个 list 实例，连拷贝都不做
      return sources as T[];
    case 'SPEED':
      // `sortedBy` 稳定：同 `speedMillis` 的源保持输入顺序
      return [...sources].sort(
        (a, b) => (ordering.speedMillis[a.id] ?? LONG_MAX_VALUE) - (ordering.speedMillis[b.id] ?? LONG_MAX_VALUE),
      );
    case 'CUSTOM': {
      const positions = new Map<string, number>();
      ordering.customIds.forEach((id, index) => {
        if (!positions.has(id)) positions.set(id, index);
      });
      return [...sources].sort(
        (a, b) => (positions.get(a.id) ?? INT_MAX_VALUE) - (positions.get(b.id) ?? INT_MAX_VALUE),
      );
    }
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
   `SourceManager.kt`（1.6.9，212 行）里与排序有关的四条纯逻辑。
   `applyTo` 之外的语义都住在 manager 里，但都是**无 IO 的纯函数**，放在这里
   既好测，也不会让 `sourceManager.ts` 为几百行的锁逻辑再长一节。
   ══════════════════════════════════════════════════════════════════════════════ */

/** `SourceManager.kt:189` `elapsedMillis.coerceIn(1, 120_000)` 的两个端点。 */
export const SOURCE_SPEED_MIN_MILLIS = 1;
export const SOURCE_SPEED_MAX_MILLIS = 120_000;

/**
 * `SourceManager.kt:189` `val sample = elapsedMillis.coerceIn(1, 120_000)`。
 *
 * Kotlin 的入参是 `Long`，不存在 `NaN` / `Infinity`；TS 的 `number` 会，所以先挡一道：
 * 非有限值按**下界**处理（等同于「最快的一次采样」），而不是让 `NaN` 顺着 EWMA
 * 污染整张速度表（`NaN >= 0` 为 false，落盘时会被过滤，但内存里的排序键会变成
 * `NaN`，`sort` 的比较器随即失去全序）。
 */
export function clampSourceSpeedSample(elapsedMillis: number): number {
  if (!Number.isFinite(elapsedMillis)) return SOURCE_SPEED_MIN_MILLIS;
  return Math.min(SOURCE_SPEED_MAX_MILLIS, Math.max(SOURCE_SPEED_MIN_MILLIS, Math.trunc(elapsedMillis)));
}

/**
 * `SourceManager.kt:190`：
 *
 * ```kotlin
 * val estimate = current.speedMillis[source.id]?.let { (it * 3 + sample) / 4 } ?: sample
 * ```
 *
 * 三点滑动平均（新样本占 1/4）。Kotlin 的 `Long / Long` 向零截断，样本恒为正，
 * 所以 `Math.trunc` 与之一致。
 */
export function nextSourceSpeedMillis(previous: number | undefined, sample: number): number {
  if (previous === undefined || !Number.isFinite(previous)) return sample;
  return Math.trunc((Math.trunc(previous) * 3 + sample) / 4);
}

/** `SourceOrdering` 是 Kotlin `data class` —— `updateOrdering` 的 `next == _ordering.value` 判等。 */
export function sourceOrderingEquals(a: SourceOrdering, b: SourceOrdering): boolean {
  if (a.mode !== b.mode) return false;
  if (a.customIds.length !== b.customIds.length) return false;
  for (let i = 0; i < a.customIds.length; i += 1) if (a.customIds[i] !== b.customIds[i]) return false;
  const speedKeys = Object.keys(a.speedMillis);
  if (speedKeys.length !== Object.keys(b.speedMillis).length) return false;
  for (const key of speedKeys) {
    if (a.speedMillis[key] !== b.speedMillis[key]) return false;
  }
  return true;
}

/**
 * `SourceManager.kt:182` `val ordered = ids.distinct().filter(sourcesMap::containsKey)`。
 *
 * `distinct()` 保留**首次出现**的位置，因此重复 id 不会把源往前挤；不在 `sourcesMap`
 * 里的 id（书源已删 / 传错了 id）会被丢掉，避免 `customIds` 里堆积幽灵条目。
 * 非字符串 / 空串同样丢弃 —— Kotlin 的 `List<String>` 由类型系统保证，这里必须自己挡。
 */
export function sanitizeSourceOrderIds(
  ids: readonly unknown[],
  isKnown: (id: string) => boolean,
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const candidate of ids) {
    if (typeof candidate !== 'string' || candidate === '') continue;
    if (seen.has(candidate) || !isKnown(candidate)) continue;
    seen.add(candidate);
    ordered.push(candidate);
  }
  return ordered;
}
