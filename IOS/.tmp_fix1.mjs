import { readFileSync, writeFileSync } from 'node:fs';

// 1) bridge: VolumeFlightState 来自 @core/wenku/types
let b = readFileSync('src/ui/components/wenku/WenkuVolumeFlightBridge.tsx', 'utf8');
b = b.replace(
  "  volumeFlightReverse,\r\n  type VolumeFlightState,\r\n} from '@core/wenku/flight';",
  "  volumeFlightReverse,\r\n} from '@core/wenku/flight';",
);
b = b.replace(
  "  volumeFlightReverse,\n  type VolumeFlightState,\n} from '@core/wenku/flight';",
  "  volumeFlightReverse,\n} from '@core/wenku/flight';",
);
b = b.replace(
  "import type { ShelfVolumeArt, VolumeFlightRequest } from '@core/wenku/types';",
  "import type { ShelfVolumeArt, VolumeFlightRequest, VolumeFlightState } from '@core/wenku/types';",
);

// 2) overlay: Matrix3 取 .values；spine.details 三个具名字段
let o = readFileSync('src/ui/components/wenku/WenkuVolumeFlightOverlay.tsx', 'utf8');
o = o.replace(
  "/** `Matrix3` 是 3×3 行主序；取前两行作 SVG `matrix(a b c d e f)`。 */\nexport function matrixCss(matrix: readonly number[]): string {\n  const [a = 1, c = 0, e = 0, b = 0, d = 1, f = 0] = matrix;",
  "/** `Matrix3`（`{ values: 9 元 }`）是 3×3 行主序；取前两行作 SVG `matrix(a b c d e f)`。 */\nexport function matrixCss(matrix: { readonly values: readonly number[] }): string {\n  const [a = 1, c = 0, e = 0, b = 0, d = 1, f = 0] = matrix.values;",
);
o = o.replace(
  "          {plan.spine.details.lines.map((line, index) => strokeLine(line, `sd-${String(index)}`))}",
  [
    "          {plan.spine.details.headBands.map((band, index) => fillRect(band, `sb-${String(index)}`))}",
    "          {plan.spine.details.separators.map((separator, index) =>",
    "            strokeLine(separator, `ss-${String(index)}`),",
    "          )}",
    "          {plan.spine.details.numberText === null",
    "            ? null",
    "            : textRun(plan.spine.details.numberText, 'spine-number')}",
  ].join('\n'),
);
writeFileSync('src/ui/components/wenku/WenkuVolumeFlightBridge.tsx', b, 'utf8');
writeFileSync('src/ui/components/wenku/WenkuVolumeFlightOverlay.tsx', o, 'utf8');
console.log('patched');
