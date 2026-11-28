/**
 * 神回排行页的共享视觉与稳定随机 —— `god/GodRankingShared.kt` L213-343 的纯逻辑移植。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L213-228 `GodMenuItem(text, onClick, danger = false)`：132×42、14sp Medium、start 16dp、
 *            danger → `colorScheme.error`                         → `GOD_MENU_ITEM`
 *   L230-231 `Modifier.clickableItem(onClick)` = `pullOutClickable` → `clickableItem`
 *   L330     `centerCropRatio(w, h) = if (h > 0) w/h else 1f`        → 同名
 *   L333-340 `stableRandom(id, salt = 0)`：`x = id*31 + salt*7919`，三次 xor-shift + 乘，
 *            `abs(x % 10000) / 10000`，夹到 [0, 1]                    → 同名
 *   L343     `stableTiltDeg(id, salt = 0) = stableRandom * 12 - 6`    → 同名
 *
 * 注意：`stableRandom` 用 `Long` 运算，JS 侧必须用 `BigInt` 才能逐位一致；
 * 这里用 `BigInt` 实现并在末尾还原成 Number（结果只用到 `% 10000`）。
 */

/** L214-226 的几何常量。 */
export const GOD_MENU_ITEM = {
  widthDp: 132,
  heightDp: 42,
  fontSizeSp: 14,
  paddingStartDp: 16,
} as const;

/** L217 `Modifier.clickableItem(onClick)` 的等价标注（Web 由 `pullOutClickable` 承担）。 */
export function clickableItem(): 'pullOutClickable' {
  return 'pullOutClickable';
}

/** L330 `centerCropRatio(w, h)`。 */
export function centerCropRatio(w: number, h: number): number {
  return h > 0 ? w / h : 1;
}

/**
 * L333-340 `stableRandom(id, salt = 0)`：由 id 决定的固定值，重组后不跳变。
 *
 * ⚠️ Kotlin 的 `Long` 是**有符号 64 位**，`shr` 是**算术右移**（保留符号位），
 * `%` 的符号跟被除数。因此这里必须用 `BigInt.asIntN(64, …)` 做有符号回绕，
 * 不能用 `& ((1n<<64n)-1n)` 的无符号掩码 —— 后者对负数 id 会算出完全不同的值
 * （实测 id=-1：有符号 0.9751 / 无符号 0.6055）。Kotlin 原文：
 *
 * ```
 * var x = id * 31L + salt * 7919L
 * x = x xor (x shr 13)
 * x = x * 0x5DEECE66DL
 * x = x xor (x shr 17)
 * val v = abs((x % 10000L).toInt()) / 10000f
 * return max(0f, v.coerceAtMost(1f))
 * ```
 */
export function stableRandom(id: number, salt = 0): number {
  let x = BigInt.asIntN(64, BigInt(Math.trunc(id)) * 31n + BigInt(Math.trunc(salt)) * 7919n);
  x = BigInt.asIntN(64, x ^ (x >> 13n));
  x = BigInt.asIntN(64, x * 0x5deece66dn);
  x = BigInt.asIntN(64, x ^ (x >> 17n));
  const mod = x % 10000n;
  const v = Number(mod < 0n ? -mod : mod) / 10000;
  return Math.max(0, Math.min(v, 1));
}

/** L343 `stableTiltDeg(id, salt = 0)`：-6° ~ +6°。 */
export function stableTiltDeg(id: number, salt = 0): number {
  return stableRandom(id, salt) * 12 - 6;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/god/GodRankingShared.kt:213` `GodMenuItem`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function GodMenuItem(input: Record<string, unknown> = {}): { readonly contract: 'GodMenuItem'; readonly input: Record<string, unknown> } {
  return { contract: 'GodMenuItem', input };
}
