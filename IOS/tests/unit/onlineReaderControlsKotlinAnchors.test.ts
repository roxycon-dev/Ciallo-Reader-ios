/**
 * onlineReaderControlsKotlinAnchors.test.ts —— 底部控件（`OnlineNovelControls`）的
 * **Kotlin 原文锚点**。
 *
 * 与 `onlineReaderControls.test.tsx`（真实页面行为）成对：那个文件断言 iOS 页面
 * 做了什么，这个文件把 Android 侧那几十行里每一个参数按原文钉住，证明断言的出处，
 * 并核对移植侧常量没有漂移。Kotlin 一律经 `tests/helpers/androidReference()` 读取
 * （优先 `tests/reference/android` 快照，回落 `../novel-reader`），不写死绝对路径。
 *
 * 权威原文：
 *   `ui/NovelReaderScreen.kt:293-305`     调用点（`if (page != null)`）
 *   `ui/NovelReaderScreen.kt:466-527`     `OnlineNovelControls`
 *   `ui/wenku/WenkuMotion.kt:431-440`     `WenkuReaderChromePart`（相位表）
 *   `ui/wenku/WenkuMotion.kt:488-525`     `wenkuReaderCapsule` + `WenkuReaderProgressSlider`
 *   `ui/components/CustomButtons.kt:59-99` `AppIconButton`（两个翻章键）
 *   `ui/wenku/WenkuTokens.kt:73-77`       图标键 46/48、pill 54/22
 *
 * 比对方式是**去掉全部空白后逐字包含**：Kotlin 的实参列表被 ktlint 折成多行，
 * 空白在这个文件里没有语义，而字面量（`tr("上一章")`、`.97f`、`13.sp`）必须逐字相同。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8');
}

function port(relative: string): string {
  return readFileSync(path.resolve(import.meta.dirname, '../..', relative), 'utf8');
}

/** 去掉所有空白 —— 换行 / 缩进 / 实参换行都不参与比对。 */
function compact(text: string): string {
  return text.replace(/\s+/g, '');
}

/** 取 `fun <name>(…) { … }` 的顶层函数体（Kotlin 顶层 `}` 在行首），已去空白。 */
function kotlinFun(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `missing ${signature}`).toBeGreaterThan(-1);
  const rest = source.slice(start);
  const end = rest.indexOf('\n}');
  const body = end === -1 ? rest : rest.slice(0, end + 2);
  return compact(body);
}

const READER_SCREEN = 'app/src/main/java/com/example/ui/NovelReaderScreen.kt';
const MOTION = 'app/src/main/java/com/example/ui/wenku/WenkuMotion.kt';
const CUSTOM_BUTTONS = 'app/src/main/java/com/example/ui/components/CustomButtons.kt';
const TOKENS = 'app/src/main/java/com/example/ui/wenku/WenkuTokens.kt';
const PORT = 'src/ui/pages/NovelReaderOnlinePage.tsx';

describe('① 调用点：整块由 `page != null` 门控（L293-305）', () => {
  const source = compact(kotlin(READER_SCREEN));

  it('`if (page != null) { OnlineNovelControls(…) }`，十个实参逐个对得上', () => {
    expect(source).toContain('if(page!=null){OnlineNovelControls(');
    expect(source).toContain(
      compact(`OnlineNovelControls(
                chrome = chrome,
                visible = showBars,
                title = title,
                scroll = listState,
                canPrevious = canPrevious,
                canNext = canNext,
                onPrevious = onLoadPrev,
                onNext = onLoadNext,
                onSeek = { index -> scope.launch { listState.scrollToItem(index) } },
                modifier = Modifier.align(Alignment.BottomCenter)
            )`),
    );
  });

  it('标题取「正文身份优先」的那一个 `title`（L112），移植侧抽成 `headerTitle` 用在两处', () => {
    expect(source).toContain('valtitle=page?.chapter?.title?:state.requested?.title.orEmpty()');
    const page = port(PORT);
    expect(page).toContain(
      "const headerTitle = chapter?.title ?? props.requestedChapter?.title ?? '';",
    );
    expect(page).toContain('title={headerTitle}');
    expect(page).toContain('{headerTitle}');
  });

  it('翻章键的两个入参就是正文里那两条 `can… = has… && !state.loading`', () => {
    expect(source).toContain('valcanPrevious=hasPrevChapter&&!state.loading');
    expect(source).toContain('valcanNext=hasNextChapter&&!state.loading');
    const page = port(PORT);
    expect(page).toContain('const canPrevious = hasPrevChapter && !loading;');
    expect(page).toContain('const canNext = hasNextChapter && !loading;');
  });

  it('控件与「500ms 胶囊提示」共用同一个 `if (page != null)` 块（L293 / L306）', () => {
    expect(source).toContain(
      compact(`if (page != null) {
                OnlineNovelControls(`),
    );
    expect(source).toContain('valshowNotice=(state.loading&&delayedLoading)||state.error!=null');
  });
});

describe('② 容器与两个胶囊：尺寸 / 内边距 / 行距 / 圆角（L481-527）', () => {
  const body = kotlinFun(kotlin(READER_SCREEN), 'private fun OnlineNovelControls(');

  it('函数签名：六个状态实参 + 三个回调 + modifier', () => {
    expect(body).toContain(
      compact(`private fun OnlineNovelControls(
        chrome: State<Float>,
        visible: Boolean,
        title: String,
        scroll: LazyListState,
        canPrevious: Boolean,
        canNext: Boolean,
        onPrevious: () -> Unit,
        onNext: () -> Unit,
        onSeek: (Int) -> Unit,
        modifier: Modifier = Modifier
    )`),
    );
  });

  it('Column：宽度上限 480 / fillMaxWidth / navigationBarsPadding / padding 16·8 / 行距 10', () => {
    expect(body).toContain(
      compact(`Column(
        modifier.widthIn(max = 480.dp).fillMaxWidth().navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    )`),
    );
  });

  it('进度条那一行：Progress 相位 + 胶囊 + 左右各 4dp 内边距 + CenterVertically', () => {
    expect(body).toContain('WenkuReaderChromeLayer(chrome,visible,part=WenkuReaderChromePart.Progress)');
    expect(body).toContain(
      compact(`Row(
                Modifier.fillMaxWidth().wenkuReaderCapsule(colors.background.copy(alpha = .97f), colors.outlineVariant)
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            )`),
    );
  });

  it('标题浮层：Dock 相位 + 同一套胶囊 + 16·14 内边距 + 13sp / 单行 / 省略', () => {
    expect(body).toContain('WenkuReaderChromeLayer(chrome,visible,part=WenkuReaderChromePart.Dock)');
    expect(body).toContain(
      compact(`Modifier.fillMaxWidth().wenkuReaderCapsule(colors.background.copy(alpha = .97f), colors.outlineVariant)
                    .padding(horizontal = 16.dp, vertical = 14.dp)`),
    );
    expect(body).toContain('maxLines=1,');
    expect(body).toContain('overflow=TextOverflow.Ellipsis,');
    expect(body).toContain('fontSize=13.sp');
    expect(body).toContain('color=colors.onSurface');
  });

  it('胶囊 = `RoundedCornerShape(24.dp)` + 0.5dp 描边（`wenkuReaderCapsule`）', () => {
    const motion = compact(kotlin(MOTION));
    expect(motion).toContain('valshape=RoundedCornerShape(24.dp)');
    expect(motion).toContain('returnclip(shape).background(tint).border(.5.dp,outline,shape)');
  });

  it('移植侧常量逐值对齐（480 / 16 / 8 / 10 / 4 / 24 / 14 / 13）', () => {
    const page = port(PORT);
    expect(page).toContain('ONLINE_NOVEL_CONTROLS_MAX_WIDTH_PX = 480');
    expect(page).toContain('ONLINE_NOVEL_CONTROLS_PADDING_X_PX = 16');
    expect(page).toContain('ONLINE_NOVEL_CONTROLS_PADDING_Y_PX = 8');
    expect(page).toContain('ONLINE_NOVEL_CONTROLS_GAP_PX = 10');
    expect(page).toContain('ONLINE_NOVEL_PROGRESS_PADDING_X_PX = 4');
    expect(page).toContain('ONLINE_NOVEL_CAPSULE_RADIUS_PX = 24');
    expect(page).toContain('ONLINE_NOVEL_DOCK_PADDING_PX = 16');
    expect(page).toContain('ONLINE_NOVEL_DOCK_FONT_SP = 13');
    expect(page).toContain("paddingTop: '14px'");
    expect(page).toContain("paddingBottom: '14px'");
    // 胶囊本身走同一个移植原语（`wenkuReaderCapsule` → 24px / 0.5px 描边）。
    expect(page).toContain('wenkuReaderCapsule(');
  });
});

describe('③ 两个翻章键：AppIconButton（L500 / L511）+ 启用规则', () => {
  const body = kotlinFun(kotlin(READER_SCREEN), 'private fun OnlineNovelControls(');

  it('上一章 / 下一章：SkipPrevious / SkipNext，enabled = canPrevious / canNext', () => {
    expect(body).toContain(
      'AppIconButton(Icons.Filled.SkipPrevious,tr("上一章"),onPrevious,enabled=canPrevious,tint=colors.onSurface)',
    );
    expect(body).toContain(
      'AppIconButton(Icons.Filled.SkipNext,tr("下一章"),onNext,enabled=canNext,tint=colors.onSurface)',
    );
    // 两个键都**没有** if 包裹：到书头 / 书尾只是禁用。
    expect(body).not.toContain('if(canPrevious)');
    expect(body).not.toContain('if(canNext)');
  });

  it('AppIconButton：48dp 圆形、glyph 22dp、禁用 glyph alpha .35', () => {
    const buttons = compact(kotlin(CUSTOM_BUTTONS));
    expect(buttons).toContain('.size(48.dp)');
    expect(buttons).toContain('.clip(CircleShape)');
    expect(buttons).toContain('glyphSize:Dp=22.dp');
    expect(buttons).toContain('valglyphTint=if(enabled)tintelsetint.copy(alpha=.35f)');    // 与正文里那两个 WenkuPillButton 是**两套**尺寸，别混用。
    const tokens = compact(kotlin(TOKENS));
    expect(tokens).toContain('valPillHeight:Dp=54.dp');
    expect(tokens).toContain('valPillRadius:Dp=22.dp');
    expect(tokens).toContain('valIconButtonSize:Dp=46.dp');
  });

  it('移植侧：复用共享 `AppIconButton` + 48/22/.35 + 两个 testid + 可访问名', () => {
    const page = port(PORT);
    // 共享原语就是 `CustomButtons.kt` L21-39 的移植；`components.css` 里它本来就是 48×48。
    expect(page).toContain("import { AppIconButton } from '@ui/components/CustomButtons';");
    expect(page).toContain('ONLINE_NOVEL_KEY_SIZE_PX = 48');
    expect(page).toContain('ONLINE_NOVEL_KEY_GLYPH_PX = 22');
    expect(page).toContain('ONLINE_NOVEL_KEY_DISABLED_ALPHA = 0.35');
    expect(page).toContain('data-testid="reader-online-controls-prev"');
    expect(page).toContain('data-testid="reader-online-controls-next"');
    expect(page).toContain('enabled={canPrevious}');
    expect(page).toContain('enabled={canNext}');
    // `AppIconButton` 的 contentDescription → `WenkuIcon` 的 title。
    expect(page).toContain("title={tr('上一章')}");
    expect(page).toContain("title={tr('下一章')}");
    expect(page).toContain('symbol="Previous"');
    expect(page).toContain('symbol="Next"');
    const css = readFileSync(
      path.resolve(import.meta.dirname, '../../src/styles/components.css'),
      'utf8',
    );
    expect(css).toContain('.app-icon-button {');
    expect(/\.app-icon-button\s*\{[^}]*width: 48px;[^}]*height: 48px;/m.test(css)).toBe(true);
  });
});

describe('④ 进度值映射：item 下标比例，不是像素比例（L487-509）', () => {
  const body = kotlinFun(kotlin(READER_SCREEN), 'private fun OnlineNovelControls(');

  it('onstage = chrome > Progress.start；lastItem = totalItemsCount - 1', () => {
    expect(body).toContain(
      'valonstagebyremember(chrome){derivedStateOf{chrome.value>WenkuReaderChromePart.Progress.start}}',
    );
    expect(body).toContain(
      'vallastItem=if(onstage)(scroll.layoutInfo.totalItemsCount-1).coerceAtLeast(0)else0',
    );
    expect(body).toContain(
      'valscrollable=onstage&&(scroll.canScrollForward||scroll.canScrollBackward)',
    );
  });

  it('三个分支：不可滚动 0f / 到底 1f / 否则 firstVisibleItemIndex / lastItem', () => {
    expect(body).toContain('!scrollable->0f');
    expect(body).toContain('!scroll.canScrollForward->1f');
    expect(body).toContain(
      'else->scroll.firstVisibleItemIndex.toFloat()/lastItem.coerceAtLeast(1)',
    );
    const page = port(PORT);
    expect(page).toContain(
      'const canScrollForward = container.scrollHeight - (scrollTop + viewport) > 0.5;',
    );
    expect(page).toContain('const canScrollBackward = scrollTop > 0.5;');
    expect(page).toContain(
      'const scrollable = onstage && (canScrollForward || canScrollBackward);',
    );
    expect(page).toContain('if (!scrollable) return { value: 0, lastItem, scrollable };');
    expect(page).toContain('if (!canScrollForward) return { value: 1, lastItem, scrollable };');
    expect(page).toContain(
      'return { value: firstVisible / Math.max(lastItem, 1), lastItem, scrollable };',
    );
  });

  it('滑杆实参：label 本章进度、format 百分比、enabled = scrollable、weight(1f)', () => {
    expect(body).toContain(
      compact(`WenkuReaderProgressSlider(
                    value = value, label = tr("本章进度"), format = { "\${(it * 100).roundToInt()}%" },
                    tint = colors.onSurface, enabled = scrollable, modifier = Modifier.weight(1f),
                    onValueChange = { preview = it },`),
    );
    const page = port(PORT);
    expect(page).toContain("ONLINE_NOVEL_PROGRESS_LABEL = '本章进度'");
    expect(page).toContain('label={tr(ONLINE_NOVEL_PROGRESS_LABEL)}');
    expect(page).toContain('enabled={scrollable}');
    expect(page).toContain(
      'const format = (next: number): string => `${String(Math.round(next * 100))}%`;',
    );
  });

  it('提交：preview 清空 + `(target * lastItem).roundToInt()` → scrollToItem', () => {
    expect(body).toContain(
      compact(`onCommit = {
                        val target = preview
                        preview = null
                        if (target != null && lastItem > 0) onSeek((target * lastItem).roundToInt())
                    }`),
    );
    const page = port(PORT);
    expect(page).toContain('const target = previewRef.current;');
    expect(page).toContain('if (lastItem <= 0) return;');
    expect(page).toContain('scrollOnlineNovelToItem(node, Math.round(target * lastItem));');
  });

  it('拖拽期间只改浮层数字：`"$title · ${(it * 100).roundToInt()}%"`', () => {
    expect(body).toContain(
      compact('val label = preview?.let { "$title · ${(it * 100).roundToInt()}%" } ?: title'),
    );
    const page = port(PORT);
    expect(page).toContain(
      'const dockLabel = preview === null ? title : `${title} · ${format(preview)}`;',
    );
  });

  it('列表项 = title / paragraphs / empty / nav（DOM 侧按 class 取项）', () => {
    const source = compact(kotlin(READER_SCREEN));
    expect(source).toContain('item(key="title")');
    expect(source).toContain('items(paragraphs.size){index->');
    expect(source).toContain('item(key="empty")');
    expect(source).toContain('item(key="nav")');
    // 正文 contentPadding bottom = 132.dp —— 控件是覆盖层，不压住末项。
    expect(source).toContain(
      'contentPadding=PaddingValues(start=20.dp,end=20.dp,top=80.dp,bottom=132.dp)',
    );
    const page = port(PORT);
    expect(page).toContain("'reader-novel-title-block',");
    expect(page).toContain("'reader-paragraph',");
    expect(page).toContain("'reader-novel-nav',");
    expect(page).toContain('ONLINE_NOVEL_CONTENT_PADDING_BOTTOM_PX = 132');
  });
});

describe('⑤ WenkuReaderProgressSlider：共享原语 `@ui/components/wenku` + 本页只喂数据', () => {
  it('Kotlin 原语：语义 label / stateDescription + 轨道配色（拇指实色、底 20%）', () => {
    const body = kotlinFun(kotlin(MOTION), 'internal fun WenkuReaderProgressSlider(');
    expect(body).toContain('valueRange:ClosedFloatingPointRange<Float>=0f..1f');
    expect(body).toContain('enabled:Boolean=true');
    expect(body).toContain('reverse:Boolean=false');
    expect(body).toContain('contentDescription=label');
    expect(body).toContain('stateDescription=format(value)');
    expect(body).toContain('onValueChangeFinished=onCommit');
    expect(body).toContain('thumbColor=tint');
    expect(body).toContain('activeTrackColor=tint');
    expect(body).toContain('inactiveTrackColor=tint.copy(alpha=.20f)');
  });

  it('共享原语已就位：值投影之外还能取到真正的组件，两处私有滑杆仍各自保留', () => {
    const parity = readFileSync(
      path.resolve(import.meta.dirname, '../../src/core/wenku/parityNames.ts'),
      'utf8',
    );
    expect(parity).toContain('export function WenkuReaderProgressSlider(input: {');
    const reader = readFileSync(
      path.resolve(import.meta.dirname, '../../src/ui/pages/ReaderPage.tsx'),
      'utf8',
    );
    // 契约不同的两处私有滑杆**没有**被删（见组件文件头的收敛评估）。
    expect(reader).toContain('function ReaderProgressSlider(props: {');
    const listening = readFileSync(
      path.resolve(import.meta.dirname, '../../src/ui/components/reader/ReaderListeningPanel.tsx'),
      'utf8',
    );
    expect(listening).toContain('function ListeningSlider(props: {');
    // 共享组件出口里有它（缺口已闭合）。
    const index = readFileSync(
      path.resolve(import.meta.dirname, '../../src/ui/components/wenku/index.ts'),
      'utf8',
    );
    expect(index).toContain('WenkuReaderProgressSlider,');
    expect(index).toContain("} from './WenkuReaderProgressSlider';");
  });

  it('本页改用共享组件：aria-label / aria-valuetext 由组件承担，轨道仍复用 `.rd-chapter-slider*`', () => {
    const page = port(PORT);
    // 页面不再自带 DOM 版滑杆。
    expect(page).not.toContain('function OnlineNovelProgressSlider(props: {');
    expect(page).toContain(
      "import { WenkuReaderProgressSlider } from '@ui/components/wenku/WenkuReaderProgressSlider';",
    );
    expect(page).toContain('<WenkuReaderProgressSlider');
    expect(page).toContain('label={tr(ONLINE_NOVEL_PROGRESS_LABEL)}');
    expect(page).toContain('enabled={scrollable}');
    expect(page).toContain('data-testid="reader-online-controls-slider"');
    // 语义与轨道实现落在共享组件里。
    const shared = readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../src/ui/components/wenku/WenkuReaderProgressSlider.tsx',
      ),
      'utf8',
    );
    expect(shared).toContain('aria-label={props.label}');
    expect(shared).toContain('aria-valuetext={props.format(clamped)}');
    expect(shared).toContain('className="rd-chapter-slider-input"');
    expect(shared).toContain("'--rd-slider-position'");
    expect(shared).toContain('onPointerUp');
    expect(shared).toContain('onKeyDown');
    // 轨道原语本身来自 `reader.css`（`ReaderPage` 同一个 `.rd-chapter-slider`）。
    const css = readFileSync(
      path.resolve(import.meta.dirname, '../../src/styles/reader.css'),
      'utf8',
    );
    expect(css).toContain('.rd-chapter-slider-input');
    expect(css).toContain('.rd-chapter-slider-active');
    expect(css).toContain('.rd-chapter-slider-inactive');
    expect(css).toContain('.rd-chapter-slider-thumb');
  });
});

describe('⑥ chrome 相位表（WenkuMotion.kt:431-440）', () => {
  it('Progress(.10, 1, 1.28, .90) / Dock(0, .90, 1, .96)', () => {
    const motion = compact(kotlin(MOTION));
    expect(motion).toContain('Progress(.10f,1f,1.28f,.90f),');
    expect(motion).toContain('Dock(0f,.90f,1f,.96f)');
    // 移植侧的相位表和它逐值一致。
    const ported = readFileSync(
      path.resolve(import.meta.dirname, '../../src/core/wenku/motion.ts'),
      'utf8',
    );
    expect(ported).toContain('Progress: { start: 0.1, end: 1, travel: 1.28, scaleFrom: 0.9 }');
    expect(ported).toContain('Dock: { start: 0, end: 0.9, travel: 1, scaleFrom: 0.96 }');
    // 页面把 `showBars` 当作 chrome 在场判据，常量与 Progress.start 同值。
    expect(port(PORT)).toContain('ONLINE_NOVEL_PROGRESS_ONSTAGE = 0.1');
  });
});
