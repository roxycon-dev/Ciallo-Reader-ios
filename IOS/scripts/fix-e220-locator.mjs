/**
 * 给 `docs/PARITY_EXCEPTIONS.md` 的 E220 补上「Kotlin 行号定位」。
 *
 * `tests/parity/exceptionsAudit.test.ts` 要求每条记录的「Android 行为」列
 * 必须出现 `Kotlin: 文件:行` 或 `文件.kt:行` 形态的定位。E220 的行号写在
 * 「iOS 行为」列里，审计抓不到 —— 这不是审计规则的问题，是记录格式不统一。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'docs', 'PARITY_EXCEPTIONS.md');
const WRITE = process.argv.includes('--write');

const text = fs.readFileSync(file, 'utf8');
const needle = '| E220 | 四个新面板与竖排正文**已全部挂载进 `ReaderPage`**（2026-11-24 闭环） | `ui/ReaderScreen.kt` 的四个调用点';
const replacement =
  '| E220 | 四个新面板与竖排正文**已全部挂载进 `ReaderPage`**（2026-11-24 闭环） | Kotlin: `ui/ReaderScreen.kt:1918-1929`（听书面板）、`:1932-1933`（词典）、`:1936-1948`（选段）、`:2678-2692`（竖排正文）；另 `:462-466`、`:1321-1335`、`:1494-1593`';

if (!text.includes(needle)) {
  console.error('MISS 未找到 E220 行首');
  process.exit(1);
}

const next = text.replace(needle, replacement);
if (WRITE) {
  fs.writeFileSync(file, next, 'utf8');
  console.log('OK   E220 已补 Kotlin 行号定位');
} else {
  console.log('（未加 --write，未落盘）');
}
