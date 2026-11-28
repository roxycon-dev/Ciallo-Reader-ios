/**
 * ComicSettingsAutoTab.tsx — 设置面板 Tab 5「自动阅读」。
 *
 * Kotlin 行号映射（`ComicReaderSheets.kt` 1450–1468）：
 *   - 1453–1468 AutoTab
 *   - 1454      `PanelHint(tr("底栏启停；后台自动暂停"))`
 *   - 1455–1460 「自动翻页」`SliderRow("翻页间隔", 1f..120f, steps = 118, "${it.toInt()} 秒")`
 *   - 1462–1467 「自动滚动」`SliderRow("滚动速度", 5f..400f, steps = 394, "${it.toInt()} / 秒")`
 *
 * 适配与跳过：
 *   - `Slider` → `<input type="range">`（Adaptation #3），格式化交 `@core/comic`
 *     的 `formatSeconds` / `formatDpPerSec`。
 *   - Kotlin 的 `steps = N` 表示「区间内插入 N 个刻度」= 实际离散点 `N + 2`；
 *     `<input type="range">` 的 `step=1` 与之等价（118 步 ⇔ 1..120 的整数格）。
 *   - Kotlin 1464 的尾随 lambda `onChange` → props 里的 `onChange`。
 */
import { formatDpPerSec, formatSeconds, type ComicSheetsConfig } from '@core/comic/comicReaderSheets';
import { tr } from '@core/i18n';
import { PanelHint, PanelSectionCard, SliderRow } from './comicSheetParts';

export interface AutoTabProps {
  config: ComicSheetsConfig;
  update: (mutate: (current: ComicSheetsConfig) => ComicSheetsConfig) => void;
}

export function AutoTab(props: AutoTabProps) {
  const { config, update } = props;
  return (
    <>
      {/* Kotlin L1454 `PanelHint(tr("底栏启停；后台自动暂停"))` */}
      <PanelHint text={tr('底栏启停；后台自动暂停')} />

      {/* L1455–1460 自动翻页：`1f..120f, steps = 118` */}
      <PanelSectionCard title={tr('自动翻页')} icon="Schedule">
        <SliderRow
          title={tr('翻页间隔')}
          value={config.autoPageIntervalSec}
          range={[1, 120]}
          step={1}
          format={formatSeconds}
          onChange={(v) => update((c) => ({ ...c, autoPageIntervalSec: v }))}
        />
      </PanelSectionCard>

      {/* L1462–1467 自动滚动：`5f..400f, steps = 394` */}
      <PanelSectionCard title={tr('自动滚动')} icon="SwipeVertical">
        <SliderRow
          title={tr('滚动速度')}
          value={config.autoScrollSpeedDp}
          range={[5, 400]}
          step={1}
          format={formatDpPerSec}
          onChange={(v) => update((c) => ({ ...c, autoScrollSpeedDp: v }))}
        />
      </PanelSectionCard>
    </>
  );
}
