/**
 * wenkuGlassSheetChrome.test.tsx —— `WenkuActionSheet` / `WenkuContentPanel` 的「非数字表」门禁。
 *
 * `wenkuGlassSheetTables` 已经把几何表（宽度 / 高度 / 内边距 / 间距 / 抓取条 / 描边 / 阈值）
 * 逐值钉住了；本文件补的是表格抓不到、但在真机上能看出来的五件事：
 *
 *   ① 关闭键**没有**盒级按压缩放：`WenkuActionSheet.kt` L44 用的是
 *      `AppIconButton(icon, contentDescription, onClick, …)`（`CustomButtons.kt` L59-100），
 *      那里只有 `.size(48.dp).clip(CircleShape)` + `pullOutClickable`，反馈是
 *      `LocalWenkuIconContact provides WenkuIconContact(pressed && enabled, activation)`（L96）
 *      的**图标级** contact 手势。`.97f / 120ms / 420ms` 是 `PullOutButtons.kt` L28-40
 *      的 `rememberPressScale`，只给 `PullOut*Button` 用。
 *   ② 减少动效时房间钟是 `snapTo`（`WenkuMenuHost.kt` L394 / L432-434 / L439）⇒ 转场时长 0。
 *   ③ 标题 `Text(title, Modifier.weight(1f), style = titleLarge)`（`WenkuActionSheet.kt` L43）
 *      没有 `maxLines` / `overflow` ⇒ 换行；标题行 `Row` 没有 `spacedBy` ⇒ 没有 8px 间隙。
 *   ④ 收尾速度取自 `VelocityTracker.calculateVelocity().y`（`WenkuMenuHost.kt` L948，逐事件
 *      `addPosition`，约 100ms 视界），不是「整段首尾位移 / 总时长」的均值。
 *   ⑤ `MoreActionSheet`（`ShelfSelectionHost.kt` L546-561）的行**就是 `WenkuTextButton`**，
 *      不是另一套 `.wenku-sheet__row` 样式；行本身也没有 `wenkuPagePart` 错峰。
 */

import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  WENKU_ACTION_SHEET_DESTRUCTIVE_COLOR,
  WENKU_SHEET_CLOSE_DISABLED_ALPHA,
  WENKU_SHEET_CLOSE_GLYPH_PX,
  WENKU_SHEET_CLOSE_PRESS_SCALE,
  WENKU_SHEET_CLOSE_SIZE_PX,
  WENKU_SHEET_DISMISS_FRACTION,
  WENKU_SHEET_DISMISS_VELOCITY,
  WENKU_SHEET_ENTER_TRANSITION,
  WENKU_SHEET_VELOCITY_HORIZON_MS,
  WenkuActionSheet,
  WenkuActionSheetList,
  wenkuSheetDragVelocity,
  wenkuSheetTransition,
} from '@ui/components/wenku/WenkuActionSheet';
import { WenkuContentPanel } from '@ui/components/wenku/WenkuContentPanel';
import { WENKU_TEXT_BUTTON_RADIUS_PX, WENKU_TEXT_BUTTON_MIN_HEIGHT_PX } from '@ui/components/wenku/WenkuGlass';

import { androidReference } from '../helpers/androidReference';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KOTLIN_ROOT = 'app/src/main/java/com/example';
const ACTION_SHEET_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuActionSheet.kt`),
  'utf8',
);
const MENU_HOST_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuMenuHost.kt`),
  'utf8',
);
const GLASS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuGlass.kt`), 'utf8');
const CUSTOM_BUTTONS_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/components/CustomButtons.kt`),
  'utf8',
);
const PULL_OUT_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/components/PullOutButtons.kt`),
  'utf8',
);
const SELECTION_HOST_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/shelf/ShelfSelectionHost.kt`),
  'utf8',
);

function squeeze(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function kotlinFun(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `Kotlin 里找不到 ${signature}`).toBeGreaterThan(-1);
  const rest = source.slice(start);
  const end = rest.indexOf('\n}');
  return squeeze(end === -1 ? rest : rest.slice(0, end + 2));
}

/** `AppIconButton(icon, …)` 这个重载的全文（8 参数版从 L59 起，到 AppButton 之前）。 */
function appIconButtonOverload(): string {
  const start = CUSTOM_BUTTONS_KT.lastIndexOf('fun AppIconButton(');
  expect(start).toBeGreaterThan(-1);
  return squeeze(CUSTOM_BUTTONS_KT.slice(start, CUSTOM_BUTTONS_KT.indexOf('fun AppButton(')));
}

/* jsdom 缺件：`useWenkuReducedMotion` 读的是实时媒体查询。 */
let reduceMotionMatches = false;

const mediaQueryStub = (query: string): MediaQueryList =>
  ({
    matches: query.includes('prefers-reduced-motion') ? reduceMotionMatches : false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

beforeEach(() => {
  vi.stubGlobal('matchMedia', mediaQueryStub);
  reduceMotionMatches = false;
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  vi.unstubAllGlobals();
  reduceMotionMatches = false;
  document.documentElement.removeAttribute('data-theme');
});

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

let mounted: Mounted[] = [];

function mount(node: Parameters<Root['render']>[0]): Mounted {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const entry = { host, root };
  mounted.push(entry);
  act(() => {
    root.render(node);
  });
  return entry;
}

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (entry === undefined) break;
    act(() => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  mounted = [];
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ① 关闭键：没有盒级缩放，只有图标级 contact
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('关闭键（CustomButtons.kt L59-100 的 AppIconButton(icon, …) 重载）', () => {
  it('Kotlin 这个重载没有 scale，也没有 rememberPressScale', () => {
    const body = appIconButtonOverload();
    expect(body).toContain('.size(48.dp)');
    expect(body).toContain('.clip(CircleShape)');
    expect(body).toContain('pullOutClickable(');
    // 反馈在图标级：LocalWenkuIconContact provides WenkuIconContact(pressed && enabled, activation)
    expect(body).toContain('LocalWenkuIconContact provides WenkuIconContact(pressed && enabled, activation)');
    // 盒级不动
    expect(body).not.toContain('graphicsLayer');
    expect(body).not.toContain('rememberPressScale');
    expect(body).not.toContain('animateFloatAsState');
    // 禁用档与 haptic
    expect(body).toContain('val glyphTint = if (enabled) tint else tint.copy(alpha = .35f)');
    expect(body).toContain('performHapticFeedback(HapticFeedbackType.TextHandleMove)');

    // `.97 / 120 / 420` 属于 PullOut*Button 的那把尺子，不属于这个重载
    expect(squeeze(PULL_OUT_KT)).toContain('private fun rememberPressScale');
    expect(squeeze(PULL_OUT_KT)).toContain('targetValue = if (pressed && !reduce) .97f else 1f');
    expect(squeeze(PULL_OUT_KT)).toContain('tween(120, easing = CubicBezierEasing(.215f, .61f, .355f, 1f))');

    // TS 侧的常量必须表达「没有缩放」
    expect(WENKU_SHEET_CLOSE_PRESS_SCALE).toBe(1);
  });

  it('渲染：48 盒 / 22 glyph / 按下也不缩（transform 恒 none），禁用 .35', () => {
    const sheet = kotlinFun(ACTION_SHEET_KT, 'internal fun WenkuActionSheet(');
    expect(sheet).toContain('AppIconButton(Icons.Filled.Close, tr("关闭面板")');

    const first = mount(<WenkuActionSheet title="面板" onDismiss={() => {}} />);
    const close = first.host.querySelector('[data-testid="wenku-action-sheet-close"]') as HTMLButtonElement;
    expect(close.style.width).toBe(`${String(WENKU_SHEET_CLOSE_SIZE_PX)}px`);
    expect(close.style.height).toBe(`${String(WENKU_SHEET_CLOSE_SIZE_PX)}px`);
    expect(close.style.borderRadius).toBe('50%');
    expect(close.style.transform).toBe('none');
    const glyph = close.querySelector('svg.wenku-icon') as SVGElement;
    expect(glyph.style.width).toBe(`${String(WENKU_SHEET_CLOSE_GLYPH_PX)}px`);

    act(() => {
      close.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(close.style.transform).toBe('none');
    expect(close.style.transition).toBe('none');

    const locked = mount(<WenkuActionSheet title="面板" onDismiss={() => {}} dismissEnabled={false} />);
    const disabledClose = locked.host.querySelector('[data-testid="wenku-action-sheet-close"]') as HTMLElement;
    expect(disabledClose.style.color).toContain(String(WENKU_SHEET_CLOSE_DISABLED_ALPHA));
    expect((disabledClose as HTMLButtonElement).disabled).toBe(true);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ② 减少动效：时钟 snapTo，不是照播 420/320ms
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('减少动效（WenkuMenuHost.kt L394 / L426-441）', () => {
  it('animated = !reduceMotion && decorative；关掉时 clock.snapTo(1f / 0f)', () => {
    const host = squeeze(MENU_HOST_KT.slice(MENU_HOST_KT.indexOf('fun WenkuSheetHost(')));
    expect(host).toContain('val animated = !a11y.reduceMotion && decorative');
    expect(host).toContain('clock.animateTo(1f, tween(durationMillis = WenkuMotion.ENTER_MS, easing = LinearEasing))');
    expect(host).toContain('clock.snapTo(1f)');
    expect(host).toContain('clock.snapTo(0f)');
    expect(host).toContain('tween(durationMillis = WenkuMotion.EXIT_MS, easing = LinearEasing)');
  });

  it('渲染：reduceMotion 下面板 transition = none，常态是 420ms 平面转场', () => {
    const normal = mount(<WenkuActionSheet title="面板" onDismiss={() => {}} />);
    const panel = normal.host.querySelector('.wenku-sheet') as HTMLElement;
    expect(panel.style.transition).toBe(WENKU_SHEET_ENTER_TRANSITION);
    // 纯函数与相位表保持一致
    expect(wenkuSheetTransition('enter')).toBe(WENKU_SHEET_ENTER_TRANSITION);

    reduceMotionMatches = true;
    const reduced = mount(<WenkuActionSheet title="面板" onDismiss={() => {}} />);
    const reducedPanel = reduced.host.querySelector('.wenku-sheet') as HTMLElement;
    expect(reducedPanel.style.transition).toBe('none');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ③ 标题：不省略（换行）+ 标题行没有额外间距
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('标题行版式（WenkuActionSheet.kt L42-45）', () => {
  it('Text 没有 maxLines / overflow ⇒ 允许换行；Row 没有 spacedBy ⇒ gap 0', () => {
    const sheet = kotlinFun(ACTION_SHEET_KT, 'internal fun WenkuActionSheet(');
    expect(sheet).toContain('Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)');
    expect(sheet).not.toContain('maxLines');
    expect(sheet).not.toContain('overflow =');
    // 标题行的 Row(...) 只写了 fillMaxWidth + wenkuPagePart + verticalAlignment
    expect(sheet).toContain('Row(Modifier.fillMaxWidth().wenkuPagePart(0), verticalAlignment = Alignment.CenterVertically)');

    const { host } = mount(<WenkuActionSheet title="一个足够长、长到必须在窄屏上换行的面板标题" onDismiss={() => {}} />);
    const title = host.querySelector('.wenku-sheet__title') as HTMLElement;
    expect(title.style.whiteSpace).toBe('normal');
    expect(title.style.textOverflow).toBe('clip');
    const head = host.querySelector('.wenku-sheet__head') as HTMLElement;
    expect(head.style.gap).toBe('0px');
  });

  it('内容列与标题行都带揭示（wenkuPagePart 0 / 1），行本身不带', () => {
    const sheet = kotlinFun(ACTION_SHEET_KT, 'internal fun WenkuActionSheet(');
    expect(sheet).toContain('.wenkuPagePart(0)');
    expect(sheet).toContain('wenkuPagePart(1)');

    const { host } = mount(
      <WenkuActionSheetList
        title="更多操作"
        onDismiss={() => {}}
        rows={[
          { label: '标记为已读完' },
          { label: '删除', destructive: true },
        ]}
      />,
    );
    // WenkuLoadedContentSequence 的作用面只有这两块
    expect(host.querySelectorAll('.wenku-sheet__head.wenku-sheet__part')).toHaveLength(1);
    expect(host.querySelectorAll('.wenku-sheet__content')).toHaveLength(1);
    for (const row of host.querySelectorAll('[data-testid="wenku-action-sheet-row"]')) {
      expect(row.className).not.toContain('wenku-sheet__part');
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ④ 收尾速度：VelocityTracker（逐事件采样 + 约 100ms 视界）
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('拖拽收尾速度（WenkuMenuHost.kt L924-951）', () => {
  it('Kotlin 逐事件 addPosition，并用 calculateVelocity().y', () => {
    const drag = squeeze(MENU_HOST_KT.slice(MENU_HOST_KT.indexOf('private fun sheetDragModifier(')));
    expect(drag).toContain('tracker.resetTracking()');
    expect(drag).toContain('tracker.addPosition(down.uptimeMillis, down.position)');
    expect(drag).toContain('tracker.addPosition(change.uptimeMillis, change.position)');
    expect(drag).toContain('val primaryVelocity = tracker.calculateVelocity().y');
    expect(drag).toContain('primaryVelocity > velocityThresholdPx ||');
    expect(drag).toContain('dragged > height * WenkuTokens.SheetDismissFraction');
  });

  it('「甩出去再按住」不算快（Kotlin 只看最近窗口，不算整段均值）', () => {
    // 0→200ms 拖了 120px（600px/s），之后按住 200ms 不动：整段均值 300px/s，
    // 但最近 100ms 静止 ⇒ VelocityTracker ≈ 0 ⇒ 回弹。
    const flickThenHold = [
      { t: 0, y: 100 },
      { t: 100, y: 160 },
      { t: 200, y: 220 },
      { t: 300, y: 220 },
      { t: 400, y: 220 },
    ];
    const velocity = wenkuSheetDragVelocity(flickThenHold);
    expect(velocity).toBeLessThan(WENKU_SHEET_DISMISS_VELOCITY);
    // 整段均值（旧实现）会误判成 300px/s —— 这里确认两者确实不同
    expect(((220 - 100) / 400) * 1000).toBe(300);
  });

  it('「慢慢拖、临门一甩」算快（最近窗口内的位移速率）', () => {
    const slowThenFlick = [
      { t: 0, y: 100 },
      { t: 300, y: 160 },
      { t: 320, y: 220 },
      { t: 340, y: 280 },
    ];
    // 最近 100ms：340-240… 窗口内首尾 = (320,220) → (340,280) ⇒ 3px/ms = 3000px/s
    expect(wenkuSheetDragVelocity(slowThenFlick)).toBeGreaterThan(WENKU_SHEET_DISMISS_VELOCITY);
  });

  it('窗口常量 = 100ms；阈值 / 比例仍来自 WenkuTokens（L84-85）', () => {
    const tokensKt = readFileSync(
      androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuTokens.kt`),
      'utf8',
    );
    expect(Number(/const val SheetDismissVelocity = ([\d.]+)f/.exec(tokensKt)?.at(1))).toBe(
      WENKU_SHEET_DISMISS_VELOCITY,
    );
    expect(Number(/const val SheetDismissFraction = ([\d.]+)f/.exec(tokensKt)?.at(1))).toBe(
      WENKU_SHEET_DISMISS_FRACTION,
    );
    expect(WENKU_SHEET_VELOCITY_HORIZON_MS).toBe(100);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ⑤ MoreActionSheet 的行 = WenkuTextButton
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('MoreActionSheet 的行（ShelfSelectionHost.kt L546-561）', () => {
  it('Kotlin 用 WenkuTextButton(fillMaxWidth, wenkuSymbol, color = error)', () => {
    const more = kotlinFun(SELECTION_HOST_KT, 'fun MoreActionSheet(');
    expect(more).toContain('WenkuActionSheet(tr("更多操作"), onDismiss)');
    expect(more).toContain('WenkuTextButton(title, onClick = paperDismiss { onPick(title) }, modifier = Modifier.fillMaxWidth(), wenkuSymbol = symbol');
    expect(more).toContain('color = if (symbol == WenkuSymbol.Delete) MaterialTheme.colorScheme.error else Color.Unspecified');

    // 行用的就是那个原语的几何
    const textButton = kotlinFun(GLASS_KT, 'fun WenkuTextButton(');
    expect(textButton).toContain('shape = RoundedCornerShape(22.dp)');
    expect(textButton).toContain('heightIn(min = 48.dp)');
  });

  it('渲染：每行都是 .wenku-text-button（22 圆角 / 48 最小高 / 18 glyph / 14px 文案）', () => {
    const { host } = mount(
      <WenkuActionSheetList
        onDismiss={() => {}}
        rows={[
          { label: '标记为已读完', icon: 'Check' },
          { label: '删除', icon: 'Delete', destructive: true },
          { label: '不可用', disabled: true },
        ]}
      />,
    );
    const rows = [...host.querySelectorAll('[data-testid="wenku-action-sheet-row"]')];
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.tagName).toBe('BUTTON');
      expect(row.className).toContain('wenku-text-button');
      const style = (row as HTMLElement).style;
      expect(style.borderRadius).toBe(`${String(WENKU_TEXT_BUTTON_RADIUS_PX)}px`);
      expect(style.minHeight).toBe(`${String(WENKU_TEXT_BUTTON_MIN_HEIGHT_PX)}px`);
      expect(style.width).toBe('100%');
    }
    const firstLabel = rows[0]?.querySelector('.wenku-text-button__label') as HTMLElement;
    expect(firstLabel.style.fontSize).toBe('14px');
    const firstGlyph = rows[0]?.querySelector('svg.wenku-icon') as SVGElement;
    expect(firstGlyph.style.width).toBe('18px');
    // 删除项用 colorScheme.error 的对位色（CSS 侧的 `--wenku-danger`），
    // 且吃 .97 的按下缩放（WenkuGlassSurface，不是自造的 .98 行样式）
    const css = readFileSync('src/styles/wenku.css', 'utf8');
    expect(squeeze(css)).toContain('--wenku-danger: var(--color-danger);');
    expect(WENKU_ACTION_SHEET_DESTRUCTIVE_COLOR).toBe('var(--wenku-danger)');
    const destructiveLabel = rows[1]?.querySelector('.wenku-text-button__label') as HTMLElement;
    expect(destructiveLabel.style.color).toBe('var(--wenku-danger)');
    // disabled 行走 Kotlin 的语义档
    expect((rows[2] as HTMLButtonElement).disabled).toBe(true);
    const disabledLabel = rows[2]?.querySelector('.wenku-text-button__label') as HTMLElement;
    expect(disabledLabel.style.color).toContain('0.35');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ⑥ WenkuContentPanel：clip + highContrast
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('WenkuContentPanel 的裁剪与高对比（WenkuGlass.kt L679-712）', () => {
  it('L699 clip(Panel) ⇒ overflow hidden；highContrast ⇒ 不透明 panel', () => {
    const panel = kotlinFun(GLASS_KT, 'fun WenkuContentPanel(');
    expect(panel).toContain('.clip(WenkuTokens.shapes.Panel)');
    expect(panel).toContain('background(if (a11y.highContrast) colors.panel else colors.panel.copy(alpha = 0.82f))');

    const normal = mount(
      <WenkuContentPanel>
        <span>body</span>
      </WenkuContentPanel>,
    );
    const node = normal.host.querySelector('[data-wenku-content-panel]') as HTMLElement;
    expect(node.style.overflow).toBe('hidden');
    expect(node.style.background).toContain('0.82');

    const high = mount(
      <WenkuContentPanel highContrast>
        <span>body</span>
      </WenkuContentPanel>,
    );
    const highNode = high.host.querySelector('[data-wenku-content-panel]') as HTMLElement;
    expect(highNode.style.background).not.toContain('0.82');
    expect(highNode.style.background).toContain('253, 252, 250');
  });
});
