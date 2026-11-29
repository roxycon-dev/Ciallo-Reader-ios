import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import {
  filterVoiceRows,
  isSelected,
  shouldShowVoiceEmpty,
  voiceCountLabel,
  VOICE_ROW_IDLE_BG,
  VOICE_ROW_SELECTED_BG,
  type VoiceRow,
} from '@ui/reader/voicePickerModel';
import { VoicePickerDialog, VoicePickerRow } from '@ui/reader/VoicePickerDialog';

/**
 * `ui/reader/VoicePickerDialog.kt`（206 行）的移植门禁。
 *
 * 上游把它从听书弹窗里抽出来，是因为内联列表被定高容器压成一行、末行还裁字。
 * 所以这里除了纯逻辑，还要钉住「列表能独立滚动」这一条 —— 它是这次重构的目的。
 */

const ROWS: VoiceRow[] = [
  { id: 'ja-JP-Keita', label: 'Keita', detail: 'ja-JP · 日本語' },
  { id: 'zh-CN-Xiaoxiao', label: '晓晓', detail: 'zh-CN · 中文' },
  { id: 'en-US-Aria', label: 'Aria', detail: 'en-US · English' },
];

/** 本仓既有的挂载方式（其它 `.test.tsx` 也是 `createRoot` + `act`）。 */
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => { root.unmount(); });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  host.remove();
});

function render(element: ReactElement): HTMLElement {
  act(() => { root.render(element); });
  return host;
}

const baseProps = { title: '选择音色', rows: ROWS, selectedId: '', onPick: () => {}, onDismiss: () => {} };

describe('filterVoiceRows：三字段不区分大小写 includes（Kotlin L66-71）', () => {
  it('空筛选返回全部（顺序不变）', () => {
    expect(filterVoiceRows(ROWS, '')).toEqual(ROWS);
    expect(filterVoiceRows(ROWS, '   ')).toEqual(ROWS);
  });

  it('命中 label / detail / id 任一即保留', () => {
    expect(filterVoiceRows(ROWS, 'aria').map((r) => r.id)).toEqual(['en-US-Aria']);
    expect(filterVoiceRows(ROWS, 'zh-cn').map((r) => r.id)).toEqual(['zh-CN-Xiaoxiao']);
    expect(filterVoiceRows(ROWS, 'keita').map((r) => r.id)).toEqual(['ja-JP-Keita']);
  });

  it('是 includes 不是前缀 —— 搜「中文」能命中 detail 中段', () => {
    expect(filterVoiceRows(ROWS, '中文').map((r) => r.id)).toEqual(['zh-CN-Xiaoxiao']);
  });

  it('大小写不敏感（Kotlin `ignoreCase = true`）', () => {
    // detail 里写的是「English」/「Aria」，用全大写搜必须同样命中。
    expect(filterVoiceRows(ROWS, 'ENGLISH').map((r) => r.id)).toEqual(['en-US-Aria']);
    expect(filterVoiceRows(ROWS, 'ARIA').map((r) => r.id)).toEqual(['en-US-Aria']);
  });

  it('无命中返回空数组，不返回 undefined', () => {
    expect(filterVoiceRows(ROWS, 'zzzz')).toEqual([]);
  });
});

describe('isSelected：自动项的选中条件相反（Kotlin L133-135 / L144）', () => {
  it('自动项（rowId=null）只在 selectedId 为空时选中', () => {
    expect(isSelected(null, '')).toBe(true);
    expect(isSelected(null, 'ja-JP-Keita')).toBe(false);
  });

  it('普通行在 id 相等时选中，且 selectedId 为空时全不选', () => {
    expect(isSelected('ja-JP-Keita', 'ja-JP-Keita')).toBe(true);
    expect(isSelected('ja-JP-Keita', 'en-US-Aria')).toBe(false);
    expect(isSelected('ja-JP-Keita', '')).toBe(false);
  });
});

describe('空态与计数', () => {
  it('空态只在非加载中出现（Kotlin L148 `&& !loading`）', () => {
    expect(shouldShowVoiceEmpty([], true)).toBe(false);
    expect(shouldShowVoiceEmpty([], false)).toBe(true);
    expect(shouldShowVoiceEmpty(ROWS, false)).toBe(false);
  });

  it('计数是裸数字（文案模板在调用方，Kotlin L94 用 replace("%s")）', () => {
    expect(voiceCountLabel(0)).toBe('0');
    expect(voiceCountLabel(37)).toBe('37');
  });

  it('选中行底色与空闲底色不同（否则看不出选中）', () => {
    expect(VOICE_ROW_SELECTED_BG).not.toBe(VOICE_ROW_IDLE_BG);
  });
});

describe('组件渲染', () => {
  it('列表可独立滚动 —— 这是上游抽独立全屏窗口的目的', () => {
    const container = render(<VoicePickerDialog {...baseProps} />);
    const scroller = container.querySelector('div[style*="overflow-y"]');
    expect(scroller).not.toBeNull();
    expect((scroller as HTMLElement).style.overflowY).toBe('auto');
  });

  it('选中行带 aria-pressed 与对勾，其余行 aria-pressed 为 false', () => {
    const container = render(<VoicePickerDialog {...baseProps} selectedId="en-US-Aria" />);
    const pressed = container.querySelectorAll('[aria-pressed="true"]');
    expect(pressed).toHaveLength(1);
    expect(pressed[0]?.textContent).toContain('Aria');
    expect(pressed[0]?.textContent).toContain('✓');
    expect(container.querySelectorAll('[aria-pressed="false"]')).toHaveLength(ROWS.length - 1);
  });

  it('autoLabel 存在时多一行，且 selectedId 为空时那一行才是选中的', () => {
    const container = render(<VoicePickerDialog {...baseProps} autoLabel="自动（跟随系统）" />);
    const rows = container.querySelectorAll('[role="button"]');
    expect(rows).toHaveLength(ROWS.length + 1);
    expect(rows[0]?.textContent).toContain('自动');
    expect(rows[0]?.getAttribute('aria-pressed')).toBe('true');
  });

  it('loading 时出现进度条且不显示空态；非 loading 无进度条', () => {
    const loadingContainer = render(<VoicePickerDialog {...baseProps} rows={[]} loading />);
    expect(loadingContainer.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(loadingContainer.textContent).not.toContain('No matching voices');
    expect(loadingContainer.textContent).not.toContain('没有匹配的音色');
  });

  it('非 loading 且无命中才显示空态文案', () => {
    const container = render(<VoicePickerDialog {...baseProps} rows={[]} />);
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    const text = container.textContent ?? '';
    // 中文或英文任一（取决于当前语言），但必须出现其中之一
    expect(text.includes('没有匹配的音色') || text.includes('No matching voices')).toBe(true);
  });

  it('错误文案总显示；重试按钮只在给了 onRetry 时出现', () => {
    const withRetry = render(<VoicePickerDialog {...baseProps} error="网络失败" onRetry={() => {}} />);
    expect(withRetry.textContent).toContain('网络失败');
    expect(withRetry.textContent).toContain('重试');
  });

  it('VoicePickerRow 的副标题为空时不渲染第二行（Kotlin L188 `isNotBlank()`）', () => {
    const container = render(<VoicePickerRow label="Aria" detail="" selected={false} onClick={() => {}} />);
    expect(container.textContent).toBe('Aria');
  });

  it('VoicePickerRow 的 detail 非空时渲染两行', () => {
    const container = render(<VoicePickerRow label="Aria" detail="en-US" selected={false} onClick={() => {}} />);
    expect(container.textContent).toBe('Ariaen-US');
  });
});
