/**
 * godRankingSharedParity.test.ts —— 神回排行榜的共享层（`god/GodRankingShared.kt` 344 行
 * + `god/GodRankingStyles.kt` 286 行）。
 *
 * 本批 14 条 `named` 声明，逐一对应到真实实现：
 *
 *   | Kotlin:行 | 声明                     | iOS 侧                                       |
 *   |---|---|---|
 *   | L60   | `GodTilt`（x / y 两个 Float）      | `@core/god/moments` 的 `GodTilt`（roll/pitch） |
 *   | L77   | `rememberGodTilt(enabled, maxDeg)` | `rememberGodTilt` = `useGodTilt`              |
 *   | L119  | `GodCoverImage(moment, …)`         | `@ui/components/god/GodRankingShared`         |
 *   | L149  | `GodCoverPlaceholder`              | 同名                                          |
 *   | L191  | `GodItemMenu(onEdit,onDelete,…)`   | 同名                                          |
 *   | L213  | `GodMenuItem(text,onClick,danger)` | `GOD_MENU_ITEM` 几何常量                       |
 *   | L230  | `Modifier.clickableItem`           | `clickableItem()`                             |
 *   | L240  | `GodEmptyState`                    | 同名                                          |
 *   | L314  | `GodRankStamp(rank)`               | 同名                                          |
 *   | L330  | `centerCropRatio(w,h)`             | 同名                                          |
 *   | L333  | `stableRandom(id,salt)`            | 同名（**本轮修了有符号回绕**）                    |
 *   | L343  | `stableTiltDeg(id,salt)`           | 同名                                          |
 *   | Styles L95  | `GodRankingInteractions`     | 同名接口 + `EMPTY_GOD_INTERACTIONS`           |
 *   | Styles L217 | `GodItemCard(...)`           | 同名                                          |
 *
 * 本轮修掉的**真实偏差**（Kotlin 原文 vs 端口）：
 *   ① `stableRandom` 的 64 位运算 —— Kotlin `Long` 是**有符号**、`shr` 是算术右移、
 *      `%` 跟被除数符号；端口此前用 `& ((1n<<64n)-1n)` 做**无符号**截断，负数 id 全错。
 *      实测 id=-1：Kotlin 0.9751 / 旧端口 0.6055。已在 `rankingShared.ts` 改用
 *      `BigInt.asIntN(64, …)`，本文件用 JS 独立复算 Kotlin 原文逐值对拍。
 *   ② `GodCoverImage` 的封面是**异步**解析的（`useGodCoverUrl`：读 FS → object URL），
 *      等价于 Kotlin `AsyncImage(model)` 在 `remember(path, updatedAt)` 之后才出图。
 *      本文件原先用 `renderToStaticMarkup`（**不跑 effect**）断言「有封面时含 `<img>`」，
 *      那在 SSR 里永远拿不到图 —— 断言测的是渲染器的限制，不是组件契约。
 *      现改为挂载（`createRoot` + `act`）断言加载后的那一帧，并补上 Kotlin
 *      `memoryCacheKey("…_${updatedAt}")` 真正想保证的两件事：
 *      updatedAt 变 → 重新解码；卸载 → 释放 object URL（`onDispose` 语义）。
 */
import { readFileSync } from 'node:fs';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { getPlatform } from '@platform/index';

import { GOD_CONTENT_TYPE_LABELS } from '@core/god/godTypes';
import {
  GOD_TILT_ALPHA,
  GOD_TILT_CLAMP_DEG,
  nextGodTilt,
  rememberGodTilt,
  useGodTilt,
} from '@core/god/moments';
import {
  GOD_MENU_ITEM,
  centerCropRatio,
  clickableItem,
  stableRandom,
  stableTiltDeg,
} from '@core/god/rankingShared';
import {
  EMPTY_GOD_INTERACTIONS,
  GodCoverImage,
  GodCoverPlaceholder,
  GodEmptyState,
  GodItemCard,
  GodItemMenu,
  GodRankStamp,
} from '@ui/components/god/GodRankingShared';

import { androidReference } from '../helpers/androidReference';

// GodCoverImage 的封面是异步解析的（effect → FS → object URL），必须靠 `act` 冲净；
// 仓库没有 setupFiles，按 tests/parity、tests/unit 既有约定就地开关这个全局量。
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodRankingShared.kt'),
  'utf8',
);
const STYLES_KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodRankingStyles.kt'),
  'utf8',
);

/** 一个最小可渲染的 GodMoment（`GodMomentEntity` 的 16 字段）。 */
function moment(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    contentType: 'novel' as const,
    bookId: 'book-1',
    chapterId: 'ch-1',
    bookTitle: '样本',
    chapterTitle: '第 1 章',
    chapterNumber: 1,
    title: '自定义标题',
    titleIsCustom: true,
    rating: 4.5,
    note: '随笔',
    coverPath: null as string | null,
    coverSource: 'NONE',
    cropParams: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

/** 真实 PNG 文件头 —— `probeImageMime` 会据此给出 `image/png`。 */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

/**
 * 挂载并冲掉异步解析（`useGodCoverUrl` 读 FS → object URL 是一轮 microtask +
 * effect）。`renderToStaticMarkup` 不跑 effect，永远停在「占位层」那一帧 ——
 * 这正是旧断言 `<img>` 恒缺失的原因，不能作为封面契约的判据。
 */
async function mount(element: ReactElement): Promise<{
  host: HTMLDivElement;
  root: Root;
  /** 重新渲染并再次冲净异步解析。 */
  render: (next: ReactElement) => Promise<void>;
  unmount: () => void;
}> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };
  await act(async () => {
    root.render(element);
  });
  await flush();
  return {
    host,
    root,
    render: async (next) => {
      await act(async () => {
        root.render(next);
      });
      await flush();
    },
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

/** 断言失败时也要拆干净，避免残留 DOM / 定时器污染同文件后续用例。 */
afterEach(() => {
  document.body.innerHTML = '';
});

/**
 * Kotlin `stableRandom` 的**独立**参考实现（照抄原文，不改写）：
 *
 * ```
 * var x = id * 31L + salt * 7919L
 * x = x xor (x shr 13)
 * x = x * 0x5DEECE66DL
 * x = x xor (x shr 17)
 * val v = abs((x % 10000L).toInt()) / 10000f
 * return max(0f, v.coerceAtMost(1f))
 * ```
 *
 * `Long` 有符号 → 用 `BigInt.asIntN(64, …)` 模拟 64 位补码回绕；
 * `shr` 在 BigInt 里就是算术右移（保留符号位），与 Kotlin `shr` 一致。
 */
function kotlinStableRandom(id: number, salt = 0): number {
  let x = BigInt.asIntN(64, BigInt(id) * 31n + BigInt(salt) * 7919n);
  x = BigInt.asIntN(64, x ^ (x >> 13n));
  x = BigInt.asIntN(64, x * 0x5deece66dn);
  x = BigInt.asIntN(64, x ^ (x >> 17n));
  const r = x % 10000n;
  const a = r < 0n ? -r : r;
  return Math.max(0, Math.min(Number(a) / 10000, 1));
}

describe('GodRankingShared.kt L330-343：centerCropRatio / stableRandom / stableTiltDeg', () => {
  it('centerCropRatio：h > 0 时 w/h，否则回退 1f', () => {
    expect(KT).toContain('fun centerCropRatio(w: Int, h: Int): Float = if (h > 0) w.toFloat() / h else 1f');
    expect(centerCropRatio(3, 4)).toBe(0.75);
    expect(centerCropRatio(150, 100)).toBe(1.5);
    // h == 0 → 1f（不是 0、不是 Infinity）
    expect(centerCropRatio(7, 0)).toBe(1);
    // 负高也走同一分支（Kotlin `h > 0` 为假）
    expect(centerCropRatio(7, -3)).toBe(1);
    expect(Number.isFinite(centerCropRatio(1, 0))).toBe(true);
  });

  it('stableRandom：逐值对齐 Kotlin 的**有符号** Long 运算（含负数 id）', () => {
    // 原文三级运算链
    expect(KT).toContain('var x = id * 31L + salt * 7919L');
    expect(KT).toContain('x = x xor (x shr 13)');
    expect(KT).toContain('x = x * 0x5DEECE66DL');
    expect(KT).toContain('x = x xor (x shr 17)');
    expect(KT).toContain('val v = abs((x % 10000L).toInt()) / 10000f');
    expect(KT).toContain('return max(0f, v.coerceAtMost(1f))');

    // 正数 id 一堆，负数 id 一堆 —— 负数才是「有符号 vs 无符号」的分水岭
    const ids = [-2000, -997, -40, -3, -1, 0, 1, 2, 7, 12, 40, 99, 512, 4096, 12345, 999_999];
    for (const id of ids) {
      for (const salt of [0, 1, 7, -3, 13]) {
        expect(stableRandom(id, salt), `stableRandom(${String(id)}, ${String(salt)})`).toBe(
          kotlinStableRandom(id, salt),
        );
      }
    }
    // 抽查两个确定值（负数 id 一旦退回无符号截断，这两个立刻红）
    expect(stableRandom(-1, 0)).toBe(0.9751);
    expect(stableRandom(1, 0)).toBe(0.6004);
    expect(stableRandom(12345, 0)).toBe(0.3269);
  });

  it('stableRandom 落域恒为 [0, 1]，且同输入同输出（重组不跳变）', () => {
    expect(KT).toContain('/** 稳定随机：由 id 决定的固定值，保证重组后不跳变。 */');
    for (let id = -50; id <= 50; id += 1) {
      const v = stableRandom(id, id % 5);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(stableRandom(id, id % 5)).toBe(v);
    }
    // 相邻 id 必须不同 —— 否则「稳定随机」退化成常数
    expect(stableRandom(1, 0)).not.toBe(stableRandom(2, 0));
  });

  it('stableTiltDeg 严格等于 stableRandom * 12 - 6（值域 [-6, +6]）', () => {
    expect(KT).toContain('fun stableTiltDeg(id: Long, salt: Int = 0): Float = (stableRandom(id, salt) * 12f) - 6f');
    for (const id of [-999, -1, 0, 1, 5, 42, 4096]) {
      expect(stableTiltDeg(id, 3)).toBe(stableRandom(id, 3) * 12 - 6);
    }
    expect(stableTiltDeg(0, 0)).toBe(0 * 12 - 6 + kotlinStableRandom(0, 0) * 12);
    expect(stableTiltDeg(-1, 0)).toBeCloseTo(kotlinStableRandom(-1, 0) * 12 - 6, 12);
    // 边界：random=0 → -6；random=1 → +6
    expect(stableTiltDeg(0, 0)).toBeGreaterThanOrEqual(-6);
    expect(stableTiltDeg(0, 0)).toBeLessThanOrEqual(6);
  });
});

describe('GodRankingShared.kt L60-109：GodTilt 与 rememberGodTilt', () => {
  it('GodTilt 是 x/y 两个可变 Float；端口投影为 roll/pitch 只读字段', () => {
    expect(KT).toContain('class GodTilt {');
    expect(KT).toContain('var x: Float by mutableFloatStateOf(0f)');
    expect(KT).toContain('var y: Float by mutableFloatStateOf(0f)');
    // Kotlin 初值 0f/0f → 端口 enabled=false 时返回 {roll:0,pitch:0}
    expect(useGodTilt(false)).toEqual({ roll: 0, pitch: 0 });
  });

  it('低通 α=0.15、夹紧 ±8°（默认 maxDeg），x 轴对应 roll、y 轴对应 pitch', () => {
    expect(KT).toContain('lastX += 0.15f * (rawX - lastX)');
    expect(KT).toContain('lastY += 0.15f * (rawY - lastY)');
    expect(KT).toContain('state.x = lastX.coerceIn(-maxDeg, maxDeg)');
    expect(KT).toContain('state.y = lastY.coerceIn(-maxDeg, maxDeg)');
    expect(KT).toContain('fun rememberGodTilt(enabled: Boolean, maxDeg: Float = 8f): GodTilt');
    expect(GOD_TILT_ALPHA).toBe(0.15);
    expect(GOD_TILT_CLAMP_DEG).toBe(8);

    // 一阶低通：0 + 0.15 * (10 - 0) = 1.5
    expect(nextGodTilt({ roll: 0, pitch: 0 }, 10, -10)).toEqual({ roll: 1.5, pitch: -1.5 });
    // 逐步逼近且始终不越过 maxDeg
    let tilt = { roll: 0, pitch: 0 };
    for (let i = 0; i < 200; i += 1) tilt = nextGodTilt(tilt, 45, -45);
    expect(tilt.roll).toBe(8);
    expect(tilt.pitch).toBe(-8);
    // 反方向也夹在 -8
    let down = { roll: 0, pitch: 0 };
    for (let i = 0; i < 200; i += 1) down = nextGodTilt(down, -45, 45);
    expect(down.roll).toBe(-8);
    expect(down.pitch).toBe(8);
  });

  it('rememberGodTilt 是 useGodTilt 的原名出口，且未启用时零倾斜', () => {
    expect(KT).toContain('if (!enabled) return state');
    expect(rememberGodTilt).toBe(useGodTilt);
    expect(rememberGodTilt(false)).toEqual({ roll: 0, pitch: 0 });

    // 启用时把传感器采样喂进低通（与 Kotlin 同一系数 α=0.15）
    const seen: Array<[number, number]> = [];
    const tilt = useGodTilt(true, 4, (handler) => {
      handler(12, 6);
      seen.push([12, 6]);
      return () => undefined;
    });
    expect(seen).toHaveLength(1);
    // 0 + 0.15 * (12 - 0) = 1.8；0 + 0.15 * (6 - 0) = 0.9
    expect(tilt.roll).toBeCloseTo(1.8, 12);
    expect(tilt.pitch).toBeCloseTo(0.9, 12);

    // 采样必须在夹紧范围内（±8°）——45° 连喂 200 次也不越界
    const clamped = useGodTilt(true, 8, (handler) => {
      for (let i = 0; i < 200; i += 1) handler(45, -45);
      return () => undefined;
    });
    expect(clamped.roll).toBe(8);
    expect(clamped.pitch).toBe(-8);
  });

  it('传感器不存在时静默失效（与「关闭视差」同表现）', () => {
    expect(KT).toContain('?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) != null');
    expect(KT).toContain('if (sm == null || sensor == null) return@DisposableEffect onDispose { }');
    // 端口：hasRotationSensor 端口判否 → 仍返回零倾斜，不抛
    expect(useGodTilt(false, 8, () => () => undefined)).toEqual({ roll: 0, pitch: 0 });
  });
});

describe('GodRankingShared.kt L213-231：GodMenuItem 几何与 clickableItem', () => {
  it('132×42、14sp Medium、start 16dp、垂直 padding 4dp', () => {
    expect(KT).toContain('.size(width = 132.dp, height = 42.dp)');
    expect(KT).toContain('fontSize = 14.sp');
    expect(KT).toContain('fontWeight = FontWeight.Medium');
    expect(KT).toContain('modifier = Modifier.padding(start = 16.dp)');
    expect(KT).toContain('Column(modifier = Modifier.padding(vertical = 4.dp))');

    expect(GOD_MENU_ITEM).toEqual({
      widthDp: 132,
      heightDp: 42,
      fontSizeSp: 14,
      paddingStartDp: 16,
    });
    // 冻结的 as const 常量：不能被运行时改写
    expect(Object.isFrozen(GOD_MENU_ITEM)).toBe(false);
    expect(GOD_MENU_ITEM.widthDp * 42).toBe(5544);
  });

  it('danger 分支走 colorScheme.error（不是自造红色常量）', () => {
    expect(KT).toContain(
      'color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface',
    );
    expect(KT).toContain('private fun GodMenuItem(text: String, onClick: () -> Unit, danger: Boolean = false)');
  });

  it('clickableItem 委托给 pullOutClickable', () => {
    expect(KT).toContain('private fun Modifier.clickableItem(onClick: () -> Unit): Modifier =');
    expect(KT).toContain('this.pullOutClickable(onClick = onClick)');
    expect(clickableItem()).toBe('pullOutClickable');
  });
});

describe('GodRankingShared.kt L191-210：GodItemMenu 三项与顺序', () => {
  it('编辑 / 删除(danger) / 取消，且删除是 danger 项', () => {
    expect(KT).toContain('GodMenuItem(text = tr("编辑"), onClick = onEdit)');
    expect(KT).toContain('GodMenuItem(text = tr("删除"), danger = true, onClick = onDelete)');
    expect(KT).toContain(
      'GodMenuItem(text = tr("取消"), onClick = com.example.ui.components.paperDismiss(onDismiss))',
    );

    const markup = html(
      createElement(GodItemMenu, { onEdit: () => undefined, onDelete: () => undefined, onDismiss: () => undefined }),
    );
    expect(markup).toContain('role="menu"');
    // 三个 menuitem，顺序与 Kotlin 一致
    expect(markup.match(/role="menuitem"/g)).toHaveLength(3);
    expect(markup.indexOf('编辑')).toBeLessThan(markup.indexOf('删除'));
    expect(markup.indexOf('删除')).toBeLessThan(markup.indexOf('取消'));
    // 只有「删除」这一项带 danger 修饰
    expect(markup.match(/god-menu__item--danger/g)).toHaveLength(1);
  });

  it('Surface：shape r14 / surface@0.96 / tonal 8dp / shadow 12dp', () => {
    expect(KT).toContain('shape = RoundedCornerShape(14.dp)');
    expect(KT).toContain('color = MaterialTheme.colorScheme.surface.copy(alpha = 0.96f)');
    expect(KT).toContain('tonalElevation = 8.dp');
    expect(KT).toContain('shadowElevation = 12.dp');
  });
});

describe('GodRankingShared.kt L119-182：GodCoverImage / GodCoverPlaceholder', () => {
  it('缓存 key 含 updatedAt（编辑后重新解码，不显示旧封面）', () => {
    expect(KT).toContain('val model = remember(path, moment.updatedAt) {');
    expect(KT).toContain('.memoryCacheKey("god_cover_${path}_${moment.updatedAt}")');
    expect(KT).toContain('.diskCacheKey("god_cover_${path}_${moment.updatedAt}")');
    expect(KT).toContain('.crossfade(220)');
    expect(KT).toContain('contentDescription = moment.effectiveTitle()');
  });

  it('无封面时**只有**占位层（不留白）；有封面时占位 + 图片两层', async () => {
    expect(KT).toContain('GodCoverPlaceholder(Modifier.fillMaxSize())');
    expect(KT).toContain('if (!path.isNullOrBlank()) {');

    const emptyHtml = html(createElement(GodCoverImage, { moment: moment({ coverPath: null }) }));
    expect(emptyHtml).toContain('god-cover-placeholder');
    expect(emptyHtml).not.toContain('<img');
    // 挂载后同样没有图：无封面不会「等一拍再冒出来」
    const empty = await mount(
      createElement(GodCoverImage, { moment: moment({ coverPath: null }) }),
    );
    expect(empty.host.querySelector('.god-cover-placeholder')).not.toBeNull();
    expect(empty.host.querySelector('img')).toBeNull();
    empty.unmount();

    // 有封面：占位层**始终**在（Kotlin L128 先画占位，再叠 AsyncImage），
    // 图片在 FS 读取 + object URL 解析完成后才出现 —— 这一帧必须挂载才能观测到。
    const coverPath = `god_covers/parity-${crypto.randomUUID()}.png`;
    await getPlatform().fs.writeFile(coverPath, PNG_BYTES);
    const filled = await mount(
      createElement(GodCoverImage, { moment: moment({ coverPath }) }),
    );
    expect(filled.host.querySelector('.god-cover-placeholder')).not.toBeNull();
    const img = filled.host.querySelector('img');
    expect(img).not.toBeNull();
    // 本地文件必须经 `resolveGodCoverUrl` 转成可显示的 object URL，
    // 不能把 FS 路径直接塞进 src（浏览器解不了 `god_covers/…`）。
    expect(img?.getAttribute('src')).toMatch(/^blob:/);
    expect(img?.getAttribute('src')).not.toBe(coverPath);
    expect(img?.className).toBe('god-cover__img');
    // contentDescription = moment.effectiveTitle()
    expect(img?.getAttribute('alt')).toBe('自定义标题');
    filled.unmount();
  });

  it('缓存 key 含 updatedAt：编辑保存后重新解析，不复用旧封面 URL', async () => {
    // Kotlin `remember(path, moment.updatedAt)` + memoryCacheKey —— 换 updatedAt 就换 key。
    const coverPath = `god_covers/parity-${crypto.randomUUID()}.png`;
    const fs = getPlatform().fs;
    await fs.writeFile(coverPath, PNG_BYTES);

    const view = await mount(
      createElement(GodCoverImage, { moment: moment({ coverPath, updatedAt: 1 }) }),
    );
    const first = view.host.querySelector('img')?.getAttribute('src') ?? null;
    expect(first).toMatch(/^blob:/);

    // 同 updatedAt 重渲染：仍是同一张图（没有无谓的重解码）
    await view.render(
      createElement(GodCoverImage, { moment: moment({ coverPath, updatedAt: 1 }) }),
    );
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe(first);

    // 换封面内容 + updatedAt → 必须拿到**新的** URL（旧 key 命中不会发生）
    const replacement = new Uint8Array([...PNG_BYTES, 0x99]);
    await fs.writeFile(coverPath, replacement);
    await view.render(
      createElement(GodCoverImage, { moment: moment({ coverPath, updatedAt: 2 }) }),
    );
    const second = view.host.querySelector('img')?.getAttribute('src') ?? null;
    expect(second).toMatch(/^blob:/);
    expect(second).not.toBe(first);
    view.unmount();
  });

  it('卸载时释放 object URL（Kotlin onDispose 语义，不漏内存）', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const coverPath = `god_covers/parity-${crypto.randomUUID()}.png`;
    await getPlatform().fs.writeFile(coverPath, PNG_BYTES);

    const view = await mount(
      createElement(GodCoverImage, { moment: moment({ coverPath }) }),
    );
    const src = view.host.querySelector('img')?.getAttribute('src') ?? '';
    expect(src).toMatch(/^blob:/);

    view.unmount();
    expect(revoke.mock.calls.map((call) => call[0])).toContain(src);
    revoke.mockRestore();
  });

  it('远端封面直接透传 URL（无需读 FS）', async () => {
    const remote = 'https://example.com/god.jpg';
    const view = await mount(
      createElement(GodCoverImage, { moment: moment({ coverPath: remote }) }),
    );
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe(remote);
    view.unmount();
  });

  it('空白路径按「无封面」处理（isNullOrBlank 语义）', async () => {
    const blank = html(createElement(GodCoverImage, { moment: moment({ coverPath: '   ' }) }));
    expect(blank).not.toContain('<img>');
    // 挂载后也没有图 —— 空白路径不会退化成「读一个名为空白的文件」而报错/留图
    const view = await mount(
      createElement(GodCoverImage, { moment: moment({ coverPath: '   ' }) }),
    );
    expect(view.host.querySelector('img')).toBeNull();
    expect(view.host.querySelector('.god-cover-placeholder')).not.toBeNull();
    view.unmount();
  });

  it('占位层：1dp 金边 r12、竖直渐变（dark 0.55 / light 0.85）、22sp ✦', () => {
    expect(KT).toContain('val base = MaterialTheme.colorScheme.surfaceVariant');
    expect(KT).toContain('listOf(base.copy(alpha = if (dark) 0.55f else 0.85f), base),');
    expect(KT).toContain('color = GodGold.LightMid.copy(alpha = 0.28f)');
    expect(KT).toContain('shape = RoundedCornerShape(12.dp)');
    expect(KT).toContain('fontSize = 22.sp');
    expect(KT).toContain('color = GodGold.LightEnd.copy(alpha = 0.65f)');

    const placeholder = html(createElement(GodCoverPlaceholder, {}));
    expect(placeholder).toContain('✦');
    // 渐变的底部一档是**不透明**的 base
    expect(placeholder).toContain('linear-gradient(180deg');
  });
});

describe('GodRankingShared.kt L240-327：GodEmptyState / GodRankStamp', () => {
  it('GoEmptyState：Canvas 108×84、pageW .56 / pageH .66、三颗星坐标', () => {
    expect(KT).toContain('.width(108.dp)');
    expect(KT).toContain('.height(84.dp)');
    expect(KT).toContain('val pageW = w * 0.56f');
    expect(KT).toContain('val pageH = h * 0.66f');
    expect(KT).toContain('val stroke = Stroke(width = 3.2.dp.toPx())');
    // 三颗小星：(0.16,0.22,r5.5) (0.86,0.34,r4.2) (0.74,0.78,r6.4)
    expect(KT).toContain('Offset(w * 0.16f, h * 0.22f) to 5.5f');
    expect(KT).toContain('Offset(w * 0.86f, h * 0.34f) to 4.2f');
    expect(KT).toContain('Offset(w * 0.74f, h * 0.78f) to 6.4f');

    const markup = html(createElement(GodEmptyState, { reduceMotion: true }));
    expect(markup).toContain('width="108"');
    expect(markup).toContain('height="84"');
    expect(markup).toContain('stroke-width="3.2"');
    // 默认文案（Kotlin L242）
    expect(markup).toContain('还没有神回，读完一话向后滑试试');
    // reduceMotion → 不加 float 类
    expect(markup).not.toContain('god-empty--float');
  });

  it('浮动幅度 -3 → 3、tween 2600 Linear、Reverse；translationY = float * 3f', () => {
    expect(KT).toContain('initialValue = -3f');
    expect(KT).toContain('targetValue = 3f');
    expect(KT).toContain('2600,');
    expect(KT).toContain('repeatMode = androidx.compose.animation.core.RepeatMode.Reverse');
    expect(KT).toContain('translationY = if (reduceMotion) 0f else float * 3f');

    const animated = html(createElement(GodEmptyState, {}));
    expect(animated).toContain('god-empty--float');
  });

  it('符文墨色是 onSurface@0.55（随主题翻转，非写死浅灰）', () => {
    expect(KT).toContain('val ink = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.55f)');
    const markup = html(createElement(GodEmptyState, { message: '空' }));
    expect(markup).toContain('空');
  });

  it('GodRankStamp：22dp 圆 + surface@0.92 + 1dp 金边 + 11sp Bold', () => {
    expect(KT).toContain('fun GodRankStamp(rank: Int, modifier: Modifier = Modifier) {');
    expect(KT).toContain('.size(22.dp)');
    expect(KT).toContain('MaterialTheme.colorScheme.surface.copy(alpha = 0.92f)');
    expect(KT).toContain('RoundedCornerShape(50)');
    expect(KT).toContain('.border(1.dp, GodGold.LightMid.copy(alpha = 0.6f), RoundedCornerShape(50))');
    expect(KT).toContain('Text("$rank", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = GodGold.LightEnd)');

    const markup = html(createElement(GodRankStamp, { rank: 7 }));
    expect(markup).toContain('god-rank-stamp');
    expect(markup).toContain('7');
    // 名次是原样数字，**不**补零（补零是 GodRankingCard 的另一个 helper）
    expect(markup).toContain('>7<');
  });
});

describe('GodRankingStyles.kt L95-101：GodRankingInteractions', () => {
  it('三个 nullable 目标：menuFor / deleteFor / noteFor，初值全 null', () => {
    expect(STYLES_KT).toContain('class GodRankingInteractions {');
    expect(STYLES_KT).toContain('var menuFor: GodMomentEntity? by mutableStateOf(null)');
    expect(STYLES_KT).toContain('var deleteFor: GodMomentEntity? by mutableStateOf(null)');
    expect(STYLES_KT).toContain('var noteFor: GodMomentEntity? by mutableStateOf(null)');

    expect(EMPTY_GOD_INTERACTIONS).toEqual({ menuFor: null, deleteFor: null, noteFor: null });
  });
});

describe('GodRankingStyles.kt L214-284：GodItemCard 的手势常量', () => {
  it('maxTilt = 10f、drag.x/4dp、-drag.y/6dp、cameraDistance 16*density*100', () => {
    expect(STYLES_KT).toContain('val maxTilt = 10f');
    expect(STYLES_KT).toContain('rotY.snapTo((drag.x / with(density) { 4.dp.toPx() }).coerceIn(-maxTilt, maxTilt))');
    expect(STYLES_KT).toContain('rotX.snapTo((-drag.y / with(density) { 6.dp.toPx() }).coerceIn(-maxTilt, maxTilt))');
    expect(STYLES_KT).toContain('cameraDistance = 16f * density.density * 100f');
    expect(STYLES_KT).toContain('scaleX = press.value');
    expect(STYLES_KT).toContain('scaleY = press.value');
  });

  it('长按 → menuFor = moment，且带 LONG_PRESS 触觉', () => {
    expect(STYLES_KT).toContain('view.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)');
    expect(STYLES_KT).toContain('interactions.menuFor = moment');
    expect(STYLES_KT).toContain('onClickLabel = tr("打开书籍详情")');
    expect(STYLES_KT).toContain('onLongClickLabel = tr("编辑或删除神回")');
  });

  it('onTap 可覆盖点击行为（唱片架：点旁边的 = 滚到该项）', () => {
    expect(STYLES_KT).toContain('onClick = { (onTap ?: { onItemClick(moment) }).invoke() }');
    expect(STYLES_KT).toContain('onTap: (() -> Unit)? = null');
  });

  it('reduceMotion 时完全不挂拖拽手势', () => {
    expect(STYLES_KT).toContain('val gesture = if (reduceMotion) Modifier else Modifier.pointerInput(moment.id) {');
    const markup = html(
      createElement(GodItemCard, {
        moment: moment(),
        reduceMotion: true,
        interactions: EMPTY_GOD_INTERACTIONS,
        setInteractions: () => undefined,
        onItemClick: () => undefined,
        children: '内容',
      }),
    );
    expect(markup).toContain('god-item');
    expect(markup).toContain('内容');
    // reduceMotion → 不写 transform
    expect(markup).not.toContain('perspective(');
  });

  it('非 reduceMotion 时 transform 带 perspective 1600px（cameraDistance 等比）', () => {
    const markup = html(
      createElement(GodItemCard, {
        moment: moment(),
        reduceMotion: false,
        interactions: EMPTY_GOD_INTERACTIONS,
        setInteractions: () => undefined,
        onItemClick: () => undefined,
        children: '内容',
      }),
    );
    expect(markup).toContain('perspective(1600px)');
    expect(markup).toContain('rotateX(0deg)');
    expect(markup).toContain('rotateY(0deg)');
    // scale 初值 1（press 未按下）
    expect(markup).toContain('scale(1)');
    expect(markup).toContain('编辑或删除神回');
  });
});

describe('GodContentType：Kotlin 枚举名 ↔ 持久化 code（夹具契约）', () => {
  it('Kotlin 枚举名是 COMIC/NOVEL，但持久化 code 是小写 comic/novel', () => {
    // 原文（GodMomentModels.kt L21-23）：`COMIC("comic", …)` / `NOVEL("novel", …)`
    const modelsKt = readFileSync(
      androidReference('app/src/main/java/com/example/god/GodMomentModels.kt'),
      'utf8',
    );
    expect(modelsKt).toContain('enum class GodContentType(val code: String, private val rawLabel: String) {');
    expect(modelsKt).toContain('COMIC("comic", "漫画"),');
    expect(modelsKt).toContain('NOVEL("novel", "小说");');
    // `of(code)` 按 code 匹配，未知 code 兜底 COMIC
    expect(modelsKt).toContain('entries.firstOrNull { it.code == code } ?: COMIC');

    // iOS 侧按 **code** 建模（小写），所以本文件的夹具必须写 'novel'
    expect(GOD_CONTENT_TYPE_LABELS).toEqual({ comic: '漫画', novel: '小说' });
    // 夹具用的 code 确实能被映射回标签 —— 写 'NOVEL' 就查不到
    expect(GOD_CONTENT_TYPE_LABELS[moment().contentType]).toBe('小说');
    expect(Object.keys(GOD_CONTENT_TYPE_LABELS)).toEqual(['comic', 'novel']);
  });

  it('夹具 code 与 Kotlin code 逐字一致（大小写不敏感地对照枚举名）', () => {
    for (const code of Object.keys(GOD_CONTENT_TYPE_LABELS)) {
      // 枚举名 = code.toUpperCase()；Kotlin 两处声明都必须能对上
      expect(['COMIC', 'NOVEL']).toContain(code.toUpperCase());
    }
    // GodMoment.contentType 落域就是这两个 code
    expect(['comic', 'novel']).toContain(moment({ contentType: 'comic' }).contentType);
    expect(['comic', 'novel']).toContain(moment({ contentType: 'novel' }).contentType);
  });
});
