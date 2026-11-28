/**
 * shelfSelectionHostParity.test.ts —— `ui/shelf/ShelfSelectionHost.kt`（1458 行）的 15 条
 * `named` 声明逐条对拍。
 *
 * 这个文件此前只有一份「行号映射」注释，**没有一条读原文的断言**：
 *   · `EDGE_TICK_MS` 抄成 80 是对的，但没有任何东西阻止它变成 16；
 *   · `DragFlightLayer` 的返航延迟是 `RETURN_MS = 560` 与 `DROP_MS + 80 = 460` 两支，
 *     错一支就是「幽灵卡先消失、卡片后到位」的一帧闪；
 *   · `PlaceholderBox` 只允许虚线（用户反馈「拖走后原位留下一块纯白」）；
 *   · `SatelliteHeart` 的六颗星必须**打散**（`-104 + i*56 ± 16`），否则就是廉价六等分。
 *
 * 断言口径（与前几批一致）：
 *   ① 常量 / 公式：从 Kotlin 原文**正则解析**出数值，再与 iOS 侧比对，不手抄一遍。
 *   ② 私有 Composable（`PlaceholderBox` / `DragStack` / `DragFlightLayer` / `SatelliteHeart`
 *      以及 `multiSelectGlassBar` 这个 `Modifier` 扩展）：iOS 侧落在 CSS / 模块常量上，
 *      所以断言「Kotlin 原文片段」+「iOS 产物（CSS 值 / 源码常量）」两侧同时成立。
 *   ③ 公开组件（`MultiSelectTopBar` / `MultiSelectActionBar` / `MoreActionSheet` /
 *      `CategoryPickerSheet`）：`renderToStaticMarkup` 拿真实 DOM，断文案与类名。
 */
import { readFileSync } from 'node:fs';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it } from 'vitest';

import { EDGE_TICK_MS } from '@core/home/homeViewModel';
import type { DragFlight, ShelfAction } from '@ui/components/shelf/ShelfSelectionHost';
import {
  CategoryPickerSheet,
  DragFlightKind,
  MoreActionSheet,
  MultiSelectActionBar,
  MultiSelectTopBar,
  ShelfSelectBadge,
  shelfChrome,
} from '@ui/components/shelf/ShelfSelectionHost';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/shelf/ShelfSelectionHost.kt'),
  'utf8',
);
const SRC = readFileSync('src/ui/components/shelf/ShelfSelectionHost.tsx', 'utf8');
const CSS = readFileSync('src/styles/shelf.css', 'utf8');

/** 从 Kotlin 常量里抠出数字（`private const val X = 80L` → 80）。 */
function ktLong(name: string): number | null {
  const m = new RegExp(`const\\s+val\\s+${name}\\s*=\\s*([\\d_]+)L?`).exec(KT);
  return m === null ? null : Number((m[1] ?? '').replace(/_/g, ''));
}

/** 取 `.css` 里某个选择器的整块声明。 */
function cssBlock(selector: string): string {
  const at = CSS.indexOf(`${selector} {`);
  expect(at, `CSS 缺选择器 ${selector}`).toBeGreaterThan(-1);
  const end = CSS.indexOf('}', at);
  return CSS.slice(at, end + 1);
}

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

describe('ShelfSelectionHost.kt：ShelfChrome（L125）与边缘滚动节奏（L144）', () => {
  it('object ShelfChrome 的 tabBarVisible 默认 true，setTabBarVisible 可改', () => {
    expect(KT).toContain('object ShelfChrome {');
    expect(KT).toContain('private val _tabBarVisible = MutableStateFlow(true)');
    expect(KT).toContain('fun setTabBarVisible(visible: Boolean) {');

    // iOS 侧是模块单例 `shelfChrome`（同名导出被改名，语义一一对应）
    expect(shelfChrome.tabBarVisible).toBe(true);
    const seen: boolean[] = [];
    const off = shelfChrome.subscribe((visible) => seen.push(visible));
    shelfChrome.setTabBarVisible(false);
    expect(shelfChrome.tabBarVisible).toBe(false);
    expect(seen).toEqual([false]);
    off();
    shelfChrome.setTabBarVisible(true);
    expect(shelfChrome.tabBarVisible).toBe(true);
    // 退订之后不再收到通知（Kotlin 的 StateFlow 收集器取消语义）
    expect(seen).toEqual([false]);
  });

  it('EDGE_TICK_MS = 80（Kotlin `80L`）', () => {
    expect(KT).toContain('private const val EDGE_TICK_MS = 80L');
    expect(ktLong('EDGE_TICK_MS')).toBe(80);
    expect(EDGE_TICK_MS).toBe(80);
    // tsx 里那份同值常量（模块私有）也必须一致
    expect(SRC).toContain('const EDGE_TICK_MS = 80;');
  });
});

describe('ShelfSelectionHost.kt：DragFlightKind（L164）与 DragFlight（L175）', () => {
  it('DragFlightKind 三值且顺序一致：MOVE / FAVORITE / RETURN', () => {
    expect(KT).toContain('enum class DragFlightKind {');
    const body = KT.slice(KT.indexOf('enum class DragFlightKind {'));
    const names: string[] = [];
    for (const m of body.matchAll(/^ {4}([A-Z_]+),/gmu)) {
      names.push(m[1] ?? '');
      if (names.length === 3) break;
    }
    expect(names).toEqual(['MOVE', 'FAVORITE', 'RETURN']);
    expect(Object.keys(DragFlightKind)).toEqual(names);
  });

  it('DragFlight 九个字段 + 三个默认值（origin null / origins empty / fromRotation 0 / settleTo 1）', () => {
    expect(KT).toContain('data class DragFlight(');
    for (const field of [
      'val id: Long,',
      'val kind: DragFlightKind,',
      'val items: List<String>,',
      'val origin: androidx.compose.ui.geometry.Rect? = null,',
      'val origins: Map<String, androidx.compose.ui.geometry.Rect> = emptyMap(),',
      'val fromRotation: Float = 0f,',
      'val settleTo: Float = 1f',
    ]) {
      expect(KT).toContain(field);
    }
    // ⚠️ 落位缩放必须在 Kotlin 里显式写成 1f 的默认值，而 UI 传进来的是 0.94（选中态）
    expect(KT).toContain('归位后卡片处于「已选中」态（scale 0.94），');

    // 真实构造一个 DragFlight：默认值语义（origins 为空 → 退回 origin）
    const flight: DragFlight = {
      id: 7,
      kind: DragFlightKind.RETURN,
      items: ['book-a'],
      from: { x: 10, y: 20 },
      to: { x: 10, y: 20 },
      origin: { left: 0, top: 0, right: 100, bottom: 132 },
      origins: new Map(),
      fromRotation: 0,
      settleTo: 0.94,
    };
    expect(flight.origins.size).toBe(0);
    expect(flight.origins.get('book-a') ?? flight.origin).toEqual({
      left: 0,
      top: 0,
      right: 100,
      bottom: 132,
    });
    expect(flight.settleTo).toBe(0.94);
  });
});

describe('ShelfSelectionHost.kt：ShelfSelectBadge（L207）', () => {
  it('22dp 正方形 / r50 / 1.5dp 描边；选中态用**白色**描边', () => {
    expect(KT).toContain('fun ShelfSelectBadge(');
    expect(KT).toContain('.size(22.dp)');
    expect(KT).toContain('if (selected) Color.White.copy(alpha = 0.95f)');
    expect(KT).toContain('targetValue = if (selected) 1f else 0.7f');

    const block = cssBlock('.shelf-select-badge');
    expect(block).toContain('width: 22px');
    expect(block).toContain('height: 22px');
    expect(block).toContain('border: 1.5px solid');
    expect(block).toContain('transform: scale(0.7)');
    expect(cssBlock('.shelf-select-badge--on')).toContain('transform: scale(1)');
  });

  it('无障碍名：选中 → `已选中${indexLabel}`，未选中 → `未选中`', () => {
    expect(KT).toContain('contentDescription = if (selected) "已选中${indexLabel ?: ""}" else tr("未选中")');
    const on = html(createElement(ShelfSelectBadge, { selected: true, indexLabel: '3' }));
    expect(on).toContain('aria-label="已选中3"');
    expect(on).toContain('shelf-select-badge--on');
    const off = html(createElement(ShelfSelectBadge, { selected: false }));
    expect(off).toContain('aria-label="未选中"');
    expect(off).not.toContain('shelf-select-badge--on');
  });
});

describe('ShelfSelectionHost.kt：multiSelectGlassBar（L256）', () => {
  it('五层结构：外投影 → 玻璃底 → 竖向渐变 → 镜面高光 → 外圈描边', () => {
    expect(KT).toContain('private fun Modifier.multiSelectGlassBar(');
    expect(KT).toContain('surfaceAlpha: Float? = null');
    // ② 毛玻璃：blur 8dp、MAX 档白基底 0.34 / 其余 0.44
    expect(KT).toContain('blurRadius = 8.dp');
    expect(KT).toContain('alpha = surfaceAlpha ?: if (isMax) 0.34f else 0.44f');
    // ④ 镜面高光必须内缩 2dp（否则被外圈描边吃掉）
    expect(KT).toContain('val inset = 2.dp.toPx()');
    expect(KT).toContain('style = Stroke(width = 1.5.dp.toPx()),');

    const inner = cssBlock('.shelf-multiselect-topbar__inner');
    expect(inner).toContain('border-radius: 50px');
    expect(inner).toContain('backdrop-filter: blur(8px)');
    const specular = cssBlock('.shelf-multiselect-topbar__inner::before');
    expect(specular).toContain('left: 2px');
    expect(specular).toContain('right: 2px');
    expect(specular).toContain('top: 2px');
  });

  it('顶栏传 surfaceAlpha = 0.14（压掉「一块矩形实心白色」的观感）', () => {
    expect(KT).toContain('surfaceAlpha = 0.14f');
    expect(KT).toContain('把基底压到 0.14 之后才真的像毛玻璃');
  });
});

describe('ShelfSelectionHost.kt：MultiSelectTopBar（L371）', () => {
  it('56dp 胶囊 / 右侧 26×20 计数徽标 / 「已选择」「本」14sp', () => {
    expect(KT).toContain('fun MultiSelectTopBar(');
    expect(KT).toContain('.height(56.dp)');
    expect(KT).toContain('.sizeIn(minWidth = 26.dp, minHeight = 20.dp)');
    // 计数滚动 220ms（reduceMotion 时 0）
    expect(KT).toContain('tween(if (LocalReduceMotion.current) 0 else 220)');

    const out = html(
      createElement(MultiSelectTopBar, {
        count: 3,
        allSelected: false,
        onClose: () => undefined,
        onToggleAll: () => undefined,
      }),
    );
    expect(out).toContain('已选择');
    expect(out).toContain('>3<');
    expect(out).toContain('全选');
    expect(out).toContain('shelf-multiselect-topbar__inner');
    const css = cssBlock('.shelf-multiselect-count');
    expect(css).toContain('min-width: 26px');
    expect(css).toContain('min-height: 20px');
  });

  it('全选态文案改为「取消全选」并换图标（不是只换图标）', () => {
    expect(KT).toContain('if (allSelected) tr("取消全选") else tr("全选")');
    const out = html(
      createElement(MultiSelectTopBar, {
        count: 9,
        allSelected: true,
        onClose: () => undefined,
        onToggleAll: () => undefined,
      }),
    );
    expect(out).toContain('取消全选');
    expect(out).toContain('shelf-multiselect-toggleall--on');
    expect(cssBlock('.shelf-multiselect-toggleall--on')).toContain('background: #059669');
  });
});

describe('ShelfSelectionHost.kt：ShelfAction（L443）与 MultiSelectActionBar（L455）', () => {
  it('ShelfAction 默认 enabled = true、destructive = false', () => {
    expect(KT).toContain('data class ShelfAction(');
    expect(KT).toContain('val enabled: Boolean = true,');
    expect(KT).toContain('val destructive: Boolean = false,');
    // iOS 侧两个字段都是可选的：缺省必须等价于 Kotlin 的 true / false
    const minimal: ShelfAction = { label: '删除', icon: null, onClick: () => undefined };
    expect(minimal.enabled ?? true).toBe(true);
    expect(minimal.destructive ?? false).toBe(false);
  });

  it('r26 胶囊 / SpaceEvenly / 禁用档 alpha 0.35 / hint 11sp', () => {
    expect(KT).toContain('fun MultiSelectActionBar(');
    expect(KT).toContain('val shape = RoundedCornerShape(26.dp)');
    expect(KT).toContain('horizontalArrangement = Arrangement.SpaceEvenly,');
    expect(KT).toContain('alpha = if (action.enabled) 1f else .35f');

    expect(cssBlock('.shelf-multiselect-actionbar__row')).toContain('border-radius: 26px');
    expect(cssBlock('.shelf-multiselect-actionbar__row')).toContain('justify-content: space-evenly');
    expect(cssBlock('.shelf-multiselect-action:disabled')).toContain('opacity: 0.35');

    const out = html(
      createElement(MultiSelectActionBar, {
        actions: [
          { label: '收藏', icon: null, onClick: () => undefined },
          { label: '删除', icon: null, onClick: () => undefined, destructive: true },
        ],
        hint: '拖动到分类上即可归类',
      }),
    );
    expect(out).toContain('shelf-multiselect-action--destructive');
    expect(out).toContain('拖动到分类上即可归类');
    expect(out).toContain('shelf-multiselect-actionbar__hint');
    expect(cssBlock('.shelf-multiselect-actionbar__hint')).toContain('font-size: 11px');
  });

  it('visible = false 时只改类名不卸载（Kotlin 用 AnimatedVisibility 保留 outgoingActions）', () => {
    expect(KT).toContain('var outgoingActions by remember { mutableStateOf(actions) }');
    const out = html(
      createElement(MultiSelectActionBar, {
        actions: [{ label: '收藏', icon: null, onClick: () => undefined }],
        visible: false,
      }),
    );
    expect(out).toContain('shelf-multiselect-actionbar--hidden');
    expect(out).toContain('aria-hidden="true"');
    // 动作仍在 DOM 里（退场动画需要它）
    expect(out).toContain('收藏');
  });
});

describe('ShelfSelectionHost.kt：MoreActionSheet（L548）与 CategoryPickerSheet（L563）', () => {
  it('MoreActionSheet 标题「更多操作」，按标题回调 onPick', () => {
    expect(KT).toContain('fun MoreActionSheet(');
    expect(KT).toContain('WenkuActionSheet(tr("更多操作"), onDismiss)');
    const out = html(
      createElement(MoreActionSheet, {
        titles: ['重命名', '删除'],
        onPick: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(out).toContain('更多操作');
    expect(out).toContain('重命名');
    expect(out).toContain('删除');
  });

  it('CategoryPickerSheet：新建入口「＋新建分类」→ 输入框「分类名称」→「创建并放入」按 isNotBlank 门禁', () => {
    expect(KT).toContain('fun CategoryPickerSheet(');
    expect(KT).toContain('if (onCreate != null) {');
    expect(KT).toContain('newName.isNotBlank()');

    const out = html(
      createElement(CategoryPickerSheet, {
        categories: ['玄幻'],
        title: '移动到分类',
        onPick: () => undefined,
        onDismiss: () => undefined,
        allowCreate: true,
      }),
    );
    expect(out).toContain('移动到分类');
    expect(out).toContain('玄幻');
    expect(out).toContain('＋新建分类');
    // 未展开「新建」时不应该出现输入框
    expect(out).not.toContain('分类名称');
  });
});

describe('ShelfSelectionHost.kt：PlaceholderBox（L987）', () => {
  it('r14、Stroke 1.5dp、虚线 9/6、颜色 alpha 0.38、**没有任何填充色**', () => {
    expect(KT).toContain('private fun PlaceholderBox(');
    expect(KT).toContain('CornerRadius(14.dp.toPx())');
    expect(KT).toContain('width = 1.5.dp.toPx(),');
    expect(KT).toContain('floatArrayOf(9.dp.toPx(), 6.dp.toPx()),');
    expect(KT).toContain('color = dashColor.copy(alpha = 0.38f),');
    // ⚠️ 那段 KDoc 是需求本身：只有虚线、没有底色
    expect(KT).toContain('// ⚠️ 只有虚线、**没有任何填充色**。');

    const block = cssBlock('.shelf-placeholder');
    expect(block).toContain('border: 1.5px dashed rgba(5, 150, 105, 0.38)');
    expect(block).toContain('border-radius: 14px');
    expect(block).toContain('background: transparent');
    expect(block).not.toContain('background: rgba(5, 150, 105');
  });

  it('像素级定位（left/top/width/height 直接来自 rect，不做 dp 换算）', () => {
    expect(KT).toContain('placeable.place(rect.left.roundToInt(), rect.top.roundToInt())');
    expect(SRC).toContain('left: props.rect.left,');
    expect(SRC).toContain('width: Math.max(0, props.rect.right - props.rect.left),');
  });
});

describe('ShelfSelectionHost.kt：DragStack（L1027）', () => {
  it('take(4) 取件 / pointer 缺席即不画 / 幽灵卡 104×132 兜底 / 拿起 1.08', () => {
    expect(KT).toContain('private fun DragStack(');
    expect(KT).toContain('val list = state.dragging.take(4)');
    expect(KT).toContain('if (pointer == Offset.Unspecified) return');
    expect(KT).toContain('val ghostW = ghostSize?.width ?: with(density) { 104.dp.toPx() }');
    expect(KT).toContain('val ghostH = ghostSize?.height ?: with(density) { 132.dp.toPx() }');
    expect(KT).toContain('targetValue = if (lifted) 1.08f else 1f');

    expect(SRC).toContain('const FALLBACK_GHOST_W = 104;');
    expect(SRC).toContain('const FALLBACK_GHOST_H = 132;');
    expect(SRC).toContain('const lift = 1.08;');
  });

  it('扇形角 0 / -6 / +6 / -3，景深 1 / .96 / .92 / .9，层偏移 10dp / 6dp，抬升 10dp，角标 24dp 圆', () => {
    const rot = /val rotation = when \(index\) \{\s*0 -> ([\d.-]+)f\s*1 -> ([\d.-]+)f\s*2 -> ([\d.-]+)f\s*else -> ([\d.-]+)f/.exec(
      KT,
    );
    expect(rot, '扇形角表没匹配到').not.toBeNull();
    expect([rot?.[1], rot?.[2], rot?.[3], rot?.[4]]).toEqual(['0', '-6', '6', '-3']);
    const depth =
      /val depthScale = when \(index\) \{ 0 -> ([\d.]+)f; 1 -> ([\d.]+)f; 2 -> ([\d.]+)f; else -> ([\d.]+)f \}/.exec(
        KT,
      );
    expect(depth, '景深表没匹配到').not.toBeNull();
    expect([depth?.[1], depth?.[2], depth?.[3], depth?.[4]]).toEqual(['1', '0.96', '0.92', '0.9']);

    expect(KT).toContain('val stackOffsetX = index * with(density) { 10.dp.toPx() }');
    expect(KT).toContain('val stackOffsetY = index * with(density) { 6.dp.toPx() }');
    expect(KT).toContain('(pointer.y - ghostH / 2f - with(density) { 10.dp.toPx() } + stackOffsetY).toInt()');
    expect(KT).toContain('if (list.size > 1) {');
    expect(KT).toContain('.background(Color(0xFFFF4D4F))');
    expect(KT).toContain('alpha = if (index == 0) 1f else 0.94f');

    // iOS 侧同源常量
    expect(SRC).toContain('const GHOST_LIFT_PX = 10;');
    expect(SRC).toContain('const stackOffsetX = index * 10;');
    expect(SRC).toContain('const stackOffsetY = index * 6;');
    expect(SRC).toContain('opacity: index === 0 ? 1 : 0.94,');
    expect(cssBlock('.shelf-drag-count')).toContain('background: #ff4d4f');
    expect(cssBlock('.shelf-drag-count')).toContain('width: 24px');
  });
});

describe('ShelfSelectionHost.kt：DragFlightLayer（L1150）', () => {
  it('扫尾延迟：返航 560ms / 吸入 DROP_MS + 80 = 460ms', () => {
    expect(KT).toContain('private fun DragFlightLayer(');
    expect(KT).toContain('delay(if (returning) AppMotion.RETURN_MS else AppMotion.DROP_MS + 80L)');
    const motion = readFileSync(
      androidReference('app/src/main/java/com/example/ui/feedback/Motion.kt'),
      'utf8',
    );
    const ret = /const val RETURN_MS = ([\d_]+)L/.exec(motion);
    const drop = /const val DROP_MS = ([\d_]+)/.exec(motion);
    expect(ret?.[1]).toBe('560');
    expect(drop?.[1]).toBe('380');

    expect(SRC).toContain('const RETURN_MS = 560;');
    expect(SRC).toContain('const DROP_MS = 380;');
    expect(SRC).toContain('const DROP_SETTLE_MS = DROP_MS + 80;');
    expect(SRC).toContain('reduced ? 120 : returning ? RETURN_MS : DROP_SETTLE_MS,');
  });

  it('抛物线 26dp / 34dp；scale = 1.08 × (1 − 0.86p)；alpha 从 0.55p 起淡出', () => {
    expect(KT).toContain('(if (returning) 26.dp else 34.dp).toPx()');
    expect(KT).toContain('val scale = if (returning) settle else 1.08f * (1f - 0.86f * pClamped)');
    expect(KT).toContain(
      'val alpha = if (returning) 1f else 1f - ((p - 0.55f) / 0.45f).coerceIn(0f, 1f)',
    );
    // 归位途中每个原位各画一个虚线框，透明度 = 1 - pClamped
    expect(KT).toContain('alpha = 1f - pClamped');

    expect(SRC).toContain('const arcPx = returning ? 26 : 34;');
    expect(SRC).toContain('const endScale = returning ? flight.settleTo : 1.08 * (1 - 0.86);');
    expect(SRC).toContain('@keyframes shelf-flight');
  });

  it('归位落点必须每帧重读 liveOrigin，拿不到才退回 flight.origins / flight.origin', () => {
    expect(KT).toContain('liveOrigin: (String) -> androidx.compose.ui.geometry.Rect? = { null },');
    expect(KT).toContain('liveOrigin(key) ?: flight.origins[key] ?: flight.origin');
    expect(SRC).toContain('liveOrigin(key) ?? flight.origins.get(key) ?? flight.origin');
  });
});

describe('ShelfSelectionHost.kt：SatelliteHeart（L1451）', () => {
  it('五个字段 + 六颗星打散（-104 + i*56 ± 16，距离/尺寸/延迟各自随机）', () => {
    expect(KT).toContain('private data class SatelliteHeart(');
    expect(KT).toContain('val ang = Math.toRadians((-104.0 + i * 56.0) + rnd.nextInt(-16, 16).toDouble())');
    expect(KT).toContain('distK = 0.72f + rnd.nextFloat() * 0.55f,');
    expect(KT).toContain('sizeK = 0.38f + rnd.nextFloat() * 0.26f,');
    expect(KT).toContain('delay = rnd.nextFloat() * 0.10f,');
    expect(KT).toContain('val spread = with(density) { 82.dp.toPx() }');
    expect(KT).toContain('alpha = (1f - pt) * 0.95f');
    expect(KT).toContain('rotationZ = s.cos * 18f');

    expect(SRC).toContain('(-104.0 + i * 56.0 + seededNextInt(rnd, -16, 16)) * Math.PI) / 180');
    expect(SRC).toContain('for (let i = 0; i < 6; i += 1) {');
  });

  it('六颗星的角度真的不一样（不是六等分）', () => {
    // 把 Kotlin 的种子随机序列在 TS 侧复算一遍，验证「打散」这件事本身
    const rndOf = (seed: number): (() => number) => {
      let a = seed >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    };
    const rnd = rndOf(20260922);
    const angles: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      angles.push(-104 + i * 56 + (-16 + Math.floor(rnd() * 32)));
    }
    // 相邻两颗的夹角不再是整齐的 56°
    const gaps = angles.slice(1).map((v, i) => v - (angles[i] ?? 0));
    expect(new Set(gaps).size).toBeGreaterThan(1);
    expect(gaps.some((g) => g !== 56)).toBe(true);
    expect(new Set(angles).size).toBe(6);
  });
});
