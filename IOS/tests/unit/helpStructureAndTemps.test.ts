/**
 * Kotlin → TS map
 * ──────────────
 * `ui/help/*.kt` → `@ui/components/help/*` + `@core/help/*`。
 *
 * 与 `tests/unit/helpContent.test.ts` 的分工：那份逐字校对**文案**，这份校对
 * **结构**（小节的数量 / 编号顺序 / 每小节里元素的数量与类型）和**行为**
 * （快捷卡片的动作、`.tmp` 清扫的真实语义）。结构同样从 Kotlin 原文解析，
 * 不抄 JS 副本。
 *
 * 覆盖（题目点名的「help section structure and copy」）：
 *  1. 六个编号小节，标题文案与顺序 = Kotlin `HelpSectionHeader(title = tr("N. …"))`
 *  2. 「1. 快速上手」= 4 个 FlowStepItem，stepNumber 1..4，title/desc 成对
 *  3. 「2…5」= 各 1 个 TextDetailCard
 *  4. 「6. 常见问题」= 4 个 FaqExpandableItem
 *  5. 「快捷操作」= 打开书源管理 / 查看JSON模板 两张卡 + 清除下载临时文件（无条件渲染）
 *  6. 版本页脚两行
 *  7. `.tmp` 清扫：30 分钟窗口、`*.tmp` 过滤、逐条吞异常、计数 = 列出的条数
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { JSON_TEMPLATE } from '../../src/ui/components/help/JsonSourceGuideCard';
import {
  DOWNLOAD_DIR_NAME,
  STALE_TEMP_AGE_MS,
  clearStaleDownloadTemps,
  isStaleDownloadTemp,
  joinDownloadsDir,
  noStaleTempsMessage,
  staleTempsClearedMessage,
  type StaleTempFileSystem,
} from '../../src/core/help/staleDownloadTemps';

const SHEET_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/help/LibraryHelpBottomSheet.kt'),
  'utf8',
);
const HELP_SECTION_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/help/HelpSection.kt'),
  'utf8',
);
const FAQ_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/help/FaqExpandableItem.kt'),
  'utf8',
);
const JSON_CARD_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/help/JsonSourceGuideCard.kt'),
  'utf8',
);

const SHEET_TSX = readFileSync(
  path.resolve(import.meta.dirname, '../../src/ui/components/help/LibraryHelpBottomSheet.tsx'),
  'utf8',
);

/** Kotlin 里 `tr("…")` / `"…"` 包裹的小节标题，按出现顺序。 */
function kotlinSectionTitles(): string[] {
  return [...SHEET_KT.matchAll(/HelpSectionHeader\(title = tr\("((?:[^"\\]|\\.)*)"\)\)/g)].map(
    (m) => m[1] as string,
  );
}

describe('LibraryHelpBottomSheet.kt L133-213 —— 六个编号小节的结构与顺序', () => {
  const titles = kotlinSectionTitles();

  it('Kotlin 原文里恰好 6 个 HelpSectionHeader（解析器自检）', () => {
    expect(titles).toHaveLength(6);
  });

  it('编号连续 1..6，标题文案逐字（顺序即 Kotlin 顺序）', () => {
    expect(titles).toEqual([
      '1. 快速上手',
      '2. 搜索与搜索历史',
      '3. 下载与进度',
      '4. 书源管理',
      '5. 漫画阅读',
      '6. 常见问题',
    ]);
    titles.forEach((title, i) => {
      expect(title.startsWith(`${String(i + 1)}. `), `section ${String(i + 1)} 编号`).toBe(true);
      // TSX 用同一个字面量（经 tr()）。
      expect(SHEET_TSX).toContain(`tr('${title}')`);
    });
  });

  it('小节按 Kotlin 顺序出现在 TSX 里（不允许重排）', () => {
    const positions = titles.map((t) => SHEET_TSX.indexOf(`tr('${t}')`));
    for (const p of positions) expect(p).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('「1. 快速上手」是 4 个 FlowStepItem，stepNumber 1..4（Kotlin L136-155）', () => {
    expect(SHEET_KT.match(/FlowStepItem\(/g)).toHaveLength(4);
    for (const n of ['1', '2', '3', '4']) {
      expect(SHEET_KT).toContain(`stepNumber = "${n}",`);
      expect(SHEET_TSX).toContain(`stepNumber="${n}"`);
    }
    const stepTitles = [...SHEET_KT.matchAll(/FlowStepItem\(\s*stepNumber\s*=\s*"(\d)",\s*title\s*=\s*tr\("([^"]+)"\)/g)].map(
      (m) => [m[1] as string, m[2] as string],
    );
    expect(stepTitles).toEqual([
      ['1', '选择书源'],
      ['2', '搜索图书'],
      ['3', '下载与阅读'],
      ['4', '打开书架'],
    ]);
  });

  it('「2…5」各 1 个 TextDetailCard（Kotlin L161-187）', () => {
    expect(SHEET_KT.match(/TextDetailCard\(/g)).toHaveLength(4);
    expect(SHEET_TSX.match(/<TextDetailCard\b/g)).toHaveLength(4);
  });

  it('「6. 常见问题」是 4 个 FaqExpandableItem（Kotlin L194-212）', () => {
    expect(SHEET_KT.match(/FaqExpandableItem\(/g)).toHaveLength(4);
    expect(SHEET_TSX.match(/<FaqExpandableItem\b/g)).toHaveLength(4);
    const questions = [...SHEET_KT.matchAll(/question = tr\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(questions).toEqual([
      '为什么搜索没有结果？',
      '下载后书架没有书？',
      '成人漫画源不显示？',
      '自定义 JSON 源搜不到？',
    ]);
  });

  it('每个小节在自己的 spacedBy(8.dp) Column 里，滚动列是 spacedBy(16.dp)（Kotlin L110-117 / L134）', () => {
    expect(SHEET_KT).toContain('verticalScroll(scrollState)');
    expect(SHEET_KT).toContain('verticalArrangement = Arrangement.spacedBy(16.dp)');
    expect(SHEET_KT).toContain('Column(verticalArrangement = Arrangement.spacedBy(8.dp))');
    // TSX：滚动列 gap 16、每组 gap 8，且小节确实成组。
    expect(SHEET_TSX).toContain('gap: 16');
    expect(SHEET_TSX).toContain('gap: 8');
    expect(SHEET_TSX.match(/className="help-section-group"/g)).toHaveLength(6);
  });
});

describe('LibraryHelpBottomSheet.kt L115-131 / L215-352 —— 欢迎卡 / 快捷操作 / 页脚', () => {
  it('欢迎卡在六个小节之前', () => {
    const welcome = SHEET_KT.indexOf('tr("书库使用手册已更新：快速掌握搜索、下载与书源管理。")');
    const firstSection = SHEET_KT.indexOf('HelpSectionHeader(title = tr("1. 快速上手"))');
    expect(welcome).toBeGreaterThan(-1);
    expect(welcome).toBeLessThan(firstSection);
  });

  it('「快捷操作」两张并排卡 + 一张整宽卡（Kotlin L218-331）', () => {
    expect(SHEET_KT).toContain('text = tr("快捷操作")');
    expect(SHEET_KT).toContain('testTag("shortcut_open_source_manager")');
    expect(SHEET_KT).toContain('testTag("shortcut_copy_template")');
    expect(SHEET_KT).toContain('testTag("shortcut_clear_cache")');
    // 前两张在同一个 Row(weight(1f)) 里，第三张是独立的整宽 Card。
    expect(SHEET_KT).toContain('.weight(1f)');
    expect(SHEET_TSX).toContain('className="library-help-sheet__quick-row"');
  });

  it('「打开书源管理」只调 openSourceManager()，不额外 dismiss（Kotlin L233-235）', () => {
    expect(SHEET_KT).toContain('openSourceManager()');
    // 该卡片内不得出现 onDismissRequest()。
    const openCard = SHEET_KT.slice(
      SHEET_KT.indexOf('testTag("shortcut_open_source_manager")'),
      SHEET_KT.indexOf('testTag("shortcut_copy_template")'),
    );
    expect(openCard.length).toBeGreaterThan(100);
    expect(openCard).not.toContain('onDismissRequest');
    const tsxOpen = SHEET_TSX.slice(
      SHEET_TSX.indexOf('data-testid="shortcut_open_source_manager"'),
      SHEET_TSX.indexOf('data-testid="shortcut_copy_template"'),
    );
    expect(tsxOpen).toContain('props.onOpenSourceManager()');
    expect(tsxOpen).not.toContain('onDismissRequest');
  });

  it('「清除下载临时文件」是无条件渲染的（Kotlin 没有「宿主没注入就隐藏」这回事）', () => {
    const clearCard = SHEET_KT.slice(
      SHEET_KT.indexOf('testTag("shortcut_clear_cache")'),
      SHEET_KT.indexOf('Spacer(modifier = Modifier.height(16.dp))'),
    );
    expect(clearCard.length).toBeGreaterThan(100);
    expect(clearCard).toContain('text = tr("清除下载临时文件")');
    // TSX：不得再包在 `props.deleteStaleDownloadTemps !== undefined ?` 条件里。
    expect(SHEET_TSX).not.toContain('props.deleteStaleDownloadTemps !== undefined ?');
    expect(SHEET_TSX).toContain('data-testid="shortcut_clear_cache"');
  });

  it('复制模板的 toast 与剪贴板载荷 = JsonSourceGuideCard 里那段 JSON（Kotlin L253-280）', () => {
    expect(SHEET_KT).toContain('tr("已复制 JSON 示例模板到剪贴板")');
    // Kotlin 在 help sheet 里又内联了一份同样的 JSON；解析后必须与卡片里的一致。
    const inline = SHEET_KT.match(/ClipData\.newPlainText\("JSON_Template", """([\s\S]*?)"""\)/);
    expect(inline).not.toBeNull();
    expect((inline as RegExpMatchArray)[1]?.replace(/\r\n/g, '\n')).toBe(JSON_TEMPLATE);
  });

  it('版本页脚两行逐字（Kotlin L341 / L347）', () => {
    expect(SHEET_KT).toContain('tr("Ciallo Reader · 书库引擎")');
    expect(SHEET_KT).toContain('tr("Legado Rule Compatible · Venera JS 兼容")');
    expect(SHEET_TSX).toContain("tr('Ciallo Reader · 书库引擎')");
    expect(SHEET_TSX).toContain("tr('Legado Rule Compatible · Venera JS 兼容')");
  });

  it('标题栏 64dp / 关闭按钮 / 帮助中心图标（Kotlin L68-104）', () => {
    expect(SHEET_KT).toContain('.height(64.dp)');
    expect(SHEET_KT).toContain('contentDescription = tr("帮助中心")');
    expect(SHEET_KT).toContain('contentDescription = tr("关闭帮助")');
    expect(SHEET_KT).toContain('text = tr("书库使用手册")');
    const css = readFileSync(path.resolve(import.meta.dirname, '../../src/styles/help.css'), 'utf8');
    expect(css).toContain('height: 64px');
  });
});

describe('HelpSection.kt / FaqExpandableItem.kt / JsonSourceGuideCard.kt —— 组件契约', () => {
  it('三个help组件都在 Kotlin 里有对应声明（不是端口编的）', () => {
    expect(HELP_SECTION_KT).toContain('fun HelpSectionHeader(');
    expect(HELP_SECTION_KT).toContain('fun FlowStepItem(');
    expect(HELP_SECTION_KT).toContain('fun TextDetailCard(');
    expect(FAQ_KT).toContain('fun FaqExpandableItem(');
    expect(JSON_CARD_KT).toContain('fun JsonSourceGuideCard(');
  });

  it('FlowStepItem / TextDetailCard 的圆角与底色档位（HelpSection.kt L51-54 / L101-104）', () => {
    expect(HELP_SECTION_KT).toContain('RoundedCornerShape(12.dp)');
    expect(HELP_SECTION_KT).toContain('surfaceVariant.copy(alpha = 0.25f)');
    expect(HELP_SECTION_KT).toContain('surfaceVariant.copy(alpha = 0.2f)');
  });

  it('FaqExpandableItem 默认收起，点击切换（Kotlin L32 / L49）', () => {
    expect(FAQ_KT).toContain('var expanded by remember { mutableStateOf(false) }');
    expect(FAQ_KT).toContain('clickableRowFeedback { expanded = !expanded }');
    const tsx = readFileSync(
      path.resolve(import.meta.dirname, '../../src/ui/components/help/FaqExpandableItem.tsx'),
      'utf8',
    );
    expect(tsx).toContain('useState(false)');
    expect(tsx).toContain('setExpanded((v) => !v)');
  });
});

describe('LibraryHelpBottomSheet.kt L300-331 —— `.tmp` 清扫的真实语义', () => {
  /** 一个可控的内存 FS。 */
  function fakeFs(files: Record<string, number>): {
    fs: StaleTempFileSystem;
    deleted: string[];
  } {
    const deleted: string[] = [];
    const fs: StaleTempFileSystem = {
      list: async () => Object.keys(files),
      lastModified: async (p) => {
        const name = p.split('/').pop() as string;
        const mtime = files[name];
        if (mtime === undefined) throw new Error('not a file');
        return mtime;
      },
      delete: async (p) => {
        deleted.push(p.split('/').pop() as string);
      },
    };
    return { fs, deleted };
  }

  const NOW = 10_000_000_000;

  it('目录是 filesDir/downloads（Kotlin L307），端口侧 filesDir 是空串', () => {
    expect(DOWNLOAD_DIR_NAME).toBe('downloads');
    expect(joinDownloadsDir('')).toBe('downloads');
    expect(joinDownloadsDir('files')).toBe('files/downloads');
    expect(joinDownloadsDir('files/')).toBe('files/downloads');
  });

  it('只删 30 分钟前的 *.tmp，别的一律不动', async () => {
    const { fs, deleted } = fakeFs({
      'old.tmp': NOW - STALE_TEMP_AGE_MS - 1,
      'fresh.tmp': NOW - 1_000,
      'boundary.tmp': NOW - STALE_TEMP_AGE_MS,
      'old.resume': NOW - STALE_TEMP_AGE_MS - 1,
      'book.epub': NOW - STALE_TEMP_AGE_MS - 1,
    });
    const count = await clearStaleDownloadTemps(fs, 'files', NOW);
    expect(count).toBe(1);
    expect(deleted).toEqual(['old.tmp']);
  });

  it('计数是「列出的条数」而不是「删成功的条数」（Kotlin `stale.size`）', async () => {
    const deleted: string[] = [];
    const fs: StaleTempFileSystem = {
      list: async () => ['a.tmp', 'b.tmp'],
      lastModified: async () => NOW - STALE_TEMP_AGE_MS - 1,
      delete: async (p) => {
        if (p.endsWith('a.tmp')) throw new Error('busy');
        deleted.push(p);
      },
    };
    expect(await clearStaleDownloadTemps(fs, 'files', NOW)).toBe(2);
    // 一条失败不影响另一条（Kotlin `runCatching`）。
    expect(deleted).toHaveLength(1);
  });

  it('目录读不到时返回 0（Kotlin `listFiles { … } ?: emptyList()`）', async () => {
    const fs: StaleTempFileSystem = {
      list: async () => {
        throw new Error('ENOENT');
      },
      lastModified: async () => 0,
      delete: async () => undefined,
    };
    expect(await clearStaleDownloadTemps(fs, 'files', NOW)).toBe(0);
  });

  it('取不到 mtime（目录/非普通文件）时跳过，不误删', async () => {
    const deleted: string[] = [];
    const fs: StaleTempFileSystem = {
      list: async () => ['a-dir.tmp', 'b.tmp'],
      lastModified: async (p) => {
        if (p.includes('a-dir')) throw new Error('is a directory');
        return NOW - STALE_TEMP_AGE_MS - 1;
      },
      delete: async (p) => {
        deleted.push(p);
      },
    };
    expect(await clearStaleDownloadTemps(fs, 'files', NOW)).toBe(1);
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toContain('b.tmp');
  });

  it('宿主不提供 lastModified 时不下手（返回 0，绝不清空）', async () => {
    let listed = false;
    const fs = {
      list: async () => {
        listed = true;
        return ['a.tmp'];
      },
      delete: async () => undefined,
    } as StaleTempFileSystem;
    expect(await clearStaleDownloadTemps(fs, 'files', NOW)).toBe(0);
    expect(listed).toBe(false);
  });

  it('两条 toast 文案与 Kotlin 一致（计数版是裸字符串、空结果版走 tr()）', () => {
    expect(SHEET_KT).toContain('"已清除 ${stale.size} 个下载临时文件"');
    expect(SHEET_KT).toContain('tr("没有可清理的下载临时文件")');
    expect(staleTempsClearedMessage(0)).toBe('已清除 0 个下载临时文件');
    expect(staleTempsClearedMessage(7)).toBe('已清除 7 个下载临时文件');
    expect(noStaleTempsMessage()).toBe('没有可清理的下载临时文件');
  });

  it('isStaleDownloadTemp 用严格小于（Kotlin `f.lastModified() < cutoff`）', () => {
    expect(isStaleDownloadTemp('a.tmp', NOW - STALE_TEMP_AGE_MS, NOW)).toBe(false);
    expect(isStaleDownloadTemp('a.tmp', NOW - STALE_TEMP_AGE_MS - 1, NOW)).toBe(true);
    expect(isStaleDownloadTemp('a.tmp.bak', NOW - STALE_TEMP_AGE_MS - 1, NOW)).toBe(false);
  });
});
