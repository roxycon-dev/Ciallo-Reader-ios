/**
 * `make-side-by-side.mjs` —— 生成每屏的并排对比图与 `diff.md`。
 *
 * 产物（`docs/UI_PARITY/<nn>-<screen>/`）：
 *   · `android-<screen>.png`   —— 1.6.7 模拟器截图，未缩放
 *   · `ios-<screen>.png`       —— WebKit 截图，未缩放
 *   · `side-by-side.png`       —— 等比缩放后并排，左 Android / 右 iOS
 *   · `diff.md`                —— 逐项差异表（取样点 + 实测色值 + Δ + Kotlin 出处）
 *
 * 取样点与 Δ 计算复用 `pixel-diff.mjs` 的 PROBES 思路，但这里把数据直接写进
 * 每屏的 diff.md，便于逐屏验收与留档。
 *
 * 用法：node scripts/make-side-by-side.mjs [screen ...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode } from 'fast-png';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parityDir = path.join(root, 'docs', 'UI_PARITY');

/** 屏 → 目录名（与 §三 的清单对应）。 */
const SCREEN_DIRS = {
  'theme-onboarding': '01-theme',
  home: '03-home',
  library: '04-library',
  discover: '05-discover',
  statistics: '06-statistics',
  settings: '07-settings',
  shelf: '03s-shelf',
  // §三 第 8–13 屏（2026-11-25 接入）：截图由 `capture-screens-8-13.mjs` 产出
  'reader-text': '08-reader',
  'reader-chrome': '08-reader',
  'reader-listening': '09-listening',
  'reader-dictionary': '10-dictionary',
  'reader-selection': '11-selection',
  'comic-reader': '12-comic',
  god: '13-god',
};

/**
 * 每屏的取样点。
 *
 * 主界面那六个点（页底 / 页头玻璃卡 / Dock）**只对 Tab 页成立**；第 8–13 屏是
 * 全屏页面，没有 Dock、没有页头玻璃卡，用那六个点等于拿「正文字符 vs 空白」去比，
 * 实测出来的 Δ200+ 全是「这一像素落在字上」的噪声，不是渲染差异（`09-listening` 的
 * 首轮 Δ227 就是这么来的 —— 那一点正好压在「听书模式」按钮的胶囊底上）。
 *
 * 因此第 8–13 屏各给一组**该屏结构位置**的取样点：每一屏都取
 * ① 页面底、② 正文墨色、③ 该屏特有的一个区块（顶栏 / 面板 / 分页器 / 排行卡）。
 * 每一点仍带 Kotlin 出处。
 */
const SCREEN_PROBES = {
  /**
   * `03-home`：首页四个纵向区段的**结构位置**。
   *
   * 通用六点在首页上量到的是「这一行有没有字」——首页内容随书架本书数变化，
   * Android 10 本 / iOS 3 本时「继续阅读」卡片的位置、书架起始行都不同，
   * 0.42 处一侧落在卡片里、一侧落在书架网格里（实测 Δ229）。
   *
   * 这里改用「页头玻璃卡 / 分区标题行 / 书架区两侧留白 / Tab 栏」四类**一定存在**的
   * 结构件。读不到的那一项会退化成页面底色，Δ 自然就小 —— 不会伪造一致性。
   */
  home: [
    { id: 'header-card', at: [0.5, 0.075], label: '页头玻璃卡内部', kotlin: 'GlassCard.kt:265 tint = surface@.82；WenkuGlass.kt:157 panel@.72' },
    { id: 'section-band', at: [0.5, 0.14], label: '页头卡下方留白', kotlin: 'Theme.kt:82 background = PaperLight' },
    { id: 'shelf-gutter', at: [0.02, 0.72], label: '书架区左缘留白', kotlin: 'Theme.kt:82 background' },
    { id: 'tabbar-panel', at: [0.5, 0.55], anchor: 'tabbar', label: 'Tab 栏面板（栏内 55%）', kotlin: 'AppBottomTabBar.kt:313-315 panel@0.70' },
  ],
  'reader-text': [
    { id: 'paper', at: [0.5, 0.12], label: '纸面（章节标题下方）', kotlin: 'Theme.kt:82 background = WenkuTokens.kt:32 PaperLight' },
    { id: 'body-ink', at: [0.5, 0.33], label: '正文墨色（字符笔画）', kotlin: 'Theme.kt:86-87 onSurface = WenkuTokens.kt:35 InkLight(#161613)' },
    { id: 'footer-bg', at: [0.5, 0.955], label: '页脚进度条底色', kotlin: 'ReaderScreen.kt:4182-4200 页脚（bgColor 透明 + 9sp 灰字）' },
  ],
  'reader-chrome': [
    { id: 'topbar-bg', at: [0.5, 0.035], label: '顶栏底色', kotlin: 'ReaderScreen.kt:3197 bgColor.copy(alpha=.97)（ReaderScreen.kt:3200-3393 顶栏）' },
    { id: 'paper', at: [0.5, 0.14], label: '纸面（顶栏下方）', kotlin: 'Theme.kt:82 background' },
    {
      id: 'bottombar-bg',
      at: [0.5, 0.945],
      label: '底栏底色（进度胶囊下方空白）',
      kotlin: 'ReaderScreen.kt:3965 bgColor.copy(alpha=.97)',
    },
  ],
  'reader-listening': [
    { id: 'scrim', at: [0.5, 0.06], anchor: 'screen', label: '面板遮罩下的纸面', kotlin: 'ReaderScreen.kt:3188-3194 showBars 遮罩**不染色**（只拦点击）' },
    { id: 'panel-bg', at: [0.5, 0.05], anchor: 'panel', label: '听书面板底色（面板内 5%）', kotlin: 'WenkuSheetDialog → WenkuGlass.kt:157 panel@.72' },
    { id: 'panel-card', at: [0.5, 0.30], anchor: 'panel', label: '摘要卡片底色（面板内 30%）', kotlin: 'ReaderListeningPanel.kt:134 colors.surfaceVariant.copy(alpha=.68f)' },
    { id: 'panel-controls', at: [0.5, 0.80], anchor: 'panel', label: '控制区底色（面板内 80%）', kotlin: 'ReaderListeningPanel.kt:167-185 播放控制与节奏行' },
  ],
  'reader-dictionary': [
    { id: 'scrim', at: [0.5, 0.12], anchor: 'screen', label: '面板遮罩下的纸面', kotlin: 'ReaderScreen.kt:3188-3194 遮罩不染色' },
    { id: 'panel-bg', at: [0.5, 0.05], anchor: 'panel', label: '词典面板底色（面板内 5%）', kotlin: 'WenkuSheetDialog → panel@.72' },
    { id: 'panel-body', at: [0.5, 0.70], anchor: 'panel', label: '面板内容区（面板内 70%）', kotlin: 'ReaderDictionarySheet.kt:53-120 面板 body' },
  ],
  'reader-selection': [
    { id: 'scrim', at: [0.5, 0.12], anchor: 'screen', label: '面板遮罩下的纸面', kotlin: 'ReaderScreen.kt:3188-3194 遮罩不染色' },
    { id: 'panel-bg', at: [0.5, 0.05], anchor: 'panel', label: '选段面板底色（面板内 5%）', kotlin: 'WenkuSheetDialog → panel@.72' },
    { id: 'panel-body', at: [0.5, 0.70], anchor: 'panel', label: '面板内容区（面板内 70%）', kotlin: 'ReaderSelection.kt:184-185 Column(padding h20 / bottom 16)' },
  ],
  'comic-reader': [
    { id: 'chrome-bg', at: [0.5, 0.02], label: '漫画顶栏底色', kotlin: 'ComicReaderScreen.kt 顶栏（dark surface）' },
    { id: 'page-area', at: [0.5, 0.20], label: '阅读区背景（页面外留白）', kotlin: 'ComicReaderScreen.kt:292-305 阅读区底' },
    { id: 'bottom-bar', at: [0.5, 0.955], label: '漫画底栏', kotlin: 'ComicReaderChrome.kt 底栏分页器底色' },
  ],
  god: [
    { id: 'topbar', at: [0.5, 0.04], label: '神回顶栏底色', kotlin: 'GodRankingScreen.kt 顶栏（surface）' },
    {
      id: 'hero-card',
      at: [0.12, 0.35],
      label: '精选记录卡（深棕，文字左侧留白）',
      kotlin: 'GodRankingCard.kt:229-264 GodGold 深底 + LightEnd 金',
    },
    {
      id: 'page-bg',
      at: [0.06, 0.60],
      label: '页面底（领奖台左侧空白）',
      kotlin: 'Theme.kt:82 background = PaperLight',
    },
  ],
};

/** 取样点（与 pixel-diff.mjs 一致；每个点带 Kotlin 出处）。 */
const PROBES = [
  {
    id: 'page-bg',
    at: [0.5, 0.42],
    label: '页面底（内容区空白处）',
    kotlin:
      'Theme.kt:82 background = WenkuTokens.kt:32 PaperLight(#F4F3EF) / :38 PaperDark(#191919)',
  },
  {
    id: 'page-bg-top',
    at: [0.06, 0.30],
    label: '页面底（左缘）',
    kotlin: 'Theme.kt:82 background（同 page-bg）',
  },
  {
    id: 'header-title',
    at: [0.12, 0.09],
    label: '页头标题墨色',
    kotlin: 'Theme.kt:86-87 onBackground/onSurface = WenkuTokens.kt:35 InkLight(#161613)',
  },
  {
    id: 'card-surface',
    at: [0.5, 0.075],
    label: '页头玻璃卡内部',
    kotlin:
      'GlassCard.kt:265 tint = surface.copy(alpha=.82)；WenkuGlass.kt:157 panel@.72（主界面分支）',
  },
  {
    id: 'tabbar-panel',
    at: [0.5, 0.55],
    anchor: 'tabbar',
    label: 'Tab 栏面板（栏内 55%，未选中区）',
    kotlin: 'AppBottomTabBar.kt:313-315 panel@0.70（WenkuTokens.kt:33 PanelLight）',
  },
  {
    id: 'tabbar-selected',
    at: [0.5, 0.5],
    anchor: 'tabbar',
    label: 'Tab 栏选中指示块（栏内 50%）',
    kotlin: 'AppBottomTabBar.kt:339-352 ink@(.07+.045·pressure) 整高胶囊',
  },
];

function resize(img, targetW, targetH) {
  const { width, height, data, channels } = img;
  const out = new Uint8Array(targetW * targetH * channels);
  for (let y = 0; y < targetH; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y * height) / targetH));
    for (let x = 0; x < targetW; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x * width) / targetW));
      const si = (sy * width + sx) * channels;
      const di = (y * targetW + x) * channels;
      for (let c = 0; c < channels; c += 1) out[di + c] = data[si + c];
    }
  }
  return { width: targetW, height: targetH, data: out, channels };
}

/**
 * 一条横向扫描带的**众数色**（出现次数最多的那个颜色）。
 *
 * 为什么第 8–13 屏必须用这个、而不是单点取样：
 * 那六屏是**全屏内容页**，两侧装载的是不同的书（Android 模拟器里是 Alice，
 * iOS 侧是 `Ciallo Listening Demo`）—— 同一个归一化坐标在两侧可能一侧落在字符笔画上、
 * 一侧落在纸面上。单点取样于是量到的是「这里有没有字」，而不是「底色对不对」：
 * 首轮 `reader-text` 的 Δ213 与 `god` 的 Δ223/Δ210 全是这种噪声。
 *
 * 扫描带取「该 y 上 5%–95% 宽度的众数」，对横向位移、字数、行高都不敏感，
 * 只反映**这一行占绝对多数的那个颜色** —— 即纸色 / 面板色 / 深色 chrome 底色。
 * 众数占比低于 30% 时该带没有稳定底色（半透明叠加或渐变区），按 `share` 标出。
 */
/**
 * 底部面板的顶边（归一化 0..1）。
 *
 * 判据：面板**之上**是遮罩压暗后的页面（`Scrim = black@.16` 叠在阅读器纸面上）；
 * 面板**之内**是纸色 #fdfcfa 或卡片色 #f4f2eb —— 两者都比遮罩亮一截。
 *
 * 单行阈值会被面板**内部**的暗色控件（播放键圆底、输入框描边、分隔线）骗到，
 * 所以要求「连续 `STABLE` 行都暗」才算进入面板上方的遮罩区；自下而上扫，
 * 最后一个满足的位置就是顶边。
 *
 * 这是**相对**判据（与「它下方有多亮」比较），不受夜间模式 / 阅读器主题影响。
 */
/**
 * Tab 栏的上下边界（归一化 0..1）。
 *
 * 判据（2026-11-25 实测校准）：Tab 栏是**半透明面板** `panel@.70` 压在纸色上 ——
 * 亮度与页面底的差落在 **[2, 12]** 这个窄带里：
 *   · 差 < 2：还是纸色本身（`#f4f3ef` vs `#f0f1ec` 这类主题抖动）
 *   · 差 > 12：是列表内容（深色封面、文字行、卡片边框）
 * 上一版用 `> 4`（无上界），于是 `04-library` 的 iOS 侧测到了列表里的 `#d9d8d5`、
 * `05-discover` 的 Android 侧测到了深色卡 `#343332` —— 都不是 Tab 栏。
 *
 * 扫描方向：自下而上。Android 的 Tab 栏下方还有 safe-area 的纯纸色底边（96–100%），
 * iOS 的 Tab 栏一直贴到屏幕底；自下而上找**第一段满足窄带**的连续带即可。
 *
 * 返回 `{ top, bottom }`（归一化）；找不到时返回 null（调用方回退到屏幕比例）。
 */
function tabBarBounds(img) {
  const lumAt = (uy) => {
    const { color } = bandMode(img, uy);
    return (color[0] + color[1] + color[2]) / 3;
  };
  const PAGE_ANCHOR = 0.60;
  const page = lumAt(PAGE_ANCHOR);
  /** 与页面底的亮度差落在窄带内才算 Tab 栏。 */
  const MIN_DELTA = 2;
  const MAX_DELTA = 12;
  const isBar = (uy) => {
    const delta = Math.abs(lumAt(uy) - page);
    return delta >= MIN_DELTA && delta <= MAX_DELTA;
  };
  /** 需要连续多少行都在带内才算（≈0.4% 屏高，滤掉发丝线与抗锯齿）。 */
  const STABLE = 8;
  let bottom = null;
  let run = 0;
  for (let y = 0.995; y >= 0.75; y -= 0.002) {
    if (isBar(y)) {
      run += 1;
      if (run === STABLE) bottom = y + 0.002 * (STABLE - 1);
    } else {
      run = 0;
    }
  }
  if (bottom === null) return null;
  let top = bottom;
  run = 0;
  for (let y = bottom; y >= 0.75; y -= 0.002) {
    if (isBar(y)) {
      run += 1;
      top = y;
    } else if (run > 0) {
      break;
    }
  }
  return top < bottom ? { top, bottom } : null;
}

function panelTop(img) {
  const STEP = 0.002;
  /** 面板本体相对遮罩的亮度阈值（实测 scrim #d6d6d6=214 vs panel #fdfcfa=250，差 36）。 */
  const DARK_DROP = 20;
  /** 需要连续多少行都暗，才认定为「面板上方的遮罩区」（≈0.4% 屏高）。 */
  const STABLE = 20;
  const lumAt = (uy) => {
    const { color } = bandMode(img, uy);
    return (color[0] + color[1] + color[2]) / 3;
  };
  const baseline = lumAt(0.70);
  let run = 0;
  let top = null;
  for (let y = 0.99; y >= 0.02; y -= STEP) {
    const lum = lumAt(y);
    if (baseline - lum > DARK_DROP) {
      run += 1;
      if (run === STABLE) top = y + STEP * (STABLE - 1);
    } else {
      run = 0;
    }
  }
  return top;
}

function bandMode(img, uy, from = 0.05, to = 0.95) {
  const y = Math.min(img.height - 1, Math.max(0, Math.round(uy * (img.height - 1))));
  const x0 = Math.round(from * img.width);
  const x1 = Math.round(to * img.width);
  const counts = new Map();
  let total = 0;
  for (let x = x0; x < x1; x += 2) {
    const i = (y * img.width + x) * img.channels;
    const key = `${String(img.data[i])},${String(img.data[i + 1])},${String(img.data[i + 2])}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    total += 1;
  }
  let best = '255,255,255';
  let n = -1;
  for (const [key, count] of counts) {
    if (count > n) {
      n = count;
      best = key;
    }
  }
  return {
    color: best.split(',').map(Number),
    share: total === 0 ? 0 : n / total,
  };
}

/**
 * 把两张图横向拼接，中间留 12px 纸色分隔条。
 *
 * ⚠️ 两份 src 的通道数可能不同（Android PNG 常用 RGB=3，Playwright 出 RGBA=4）。
 * 上一版直接把 `channels = max(left, right)` 用在 `blit` 里，遇到 3 通道源按 4 通道
 * 步进读取 ⇒ 列错位、第二张图整体消失。这里统一**先归一化到 RGBA**再拼。
 */
function toRgba(img) {
  if (img.channels === 4) return img;
  const data = new Uint8Array(img.width * img.height * 4);
  for (let i = 0, j = 0; i < img.data.length; i += img.channels, j += 4) {
    data[j] = img.data[i];
    data[j + 1] = img.data[i + 1];
    data[j + 2] = img.data[i + 2];
    data[j + 3] = 0xff;
  }
  return { width: img.width, height: img.height, data, channels: 4 };
}

function sideBySide(leftRaw, rightRaw, gap = 12) {
  const left = toRgba(leftRaw);
  const right = toRgba(rightRaw);
  const channels = 4;
  const width = left.width + gap + right.width;
  const height = Math.max(left.height, right.height);
  const data = new Uint8Array(width * height * channels);
  // 分隔条与空白填充用纸色 #F4F3EF
  for (let i = 0; i < data.length; i += channels) {
    data[i] = 0xf4;
    data[i + 1] = 0xf3;
    data[i + 2] = 0xef;
    data[i + 3] = 0xff;
  }
  const blit = (img, xOff) => {
    for (let y = 0; y < img.height; y += 1) {
      for (let x = 0; x < img.width; x += 1) {
        const si = (y * img.width + x) * 4;
        const di = (y * width + (x + xOff)) * channels;
        data[di] = img.data[si];
        data[di + 1] = img.data[si + 1];
        data[di + 2] = img.data[si + 2];
        data[di + 3] = img.data[si + 3];
      }
    }
  };
  blit(left, 0);
  blit(right, left.width + gap);
  return { width, height, data, channels };
}

function pixelAt(img, x, y) {
  const px = Math.min(img.width - 1, Math.max(0, Math.round(x)));
  const py = Math.min(img.height - 1, Math.max(0, Math.round(y)));
  const i = (py * img.width + px) * img.channels;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

const hex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const delta = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

const wanted = process.argv.slice(2);
const screens = wanted.length > 0
  ? wanted
  : Object.keys(SCREEN_DIRS).filter(
      (s) =>
        fs.existsSync(path.join(parityDir, `android-${s}.png`)) &&
        fs.existsSync(path.join(parityDir, `ios-${s}.png`)),
    );

const summary = [];

for (const screen of screens) {
  const aFile = path.join(parityDir, `android-${screen}.png`);
  const iFile = path.join(parityDir, `ios-${screen}.png`);
  if (!fs.existsSync(aFile) || !fs.existsSync(iFile)) {
    summary.push({ screen, status: 'missing' });
    continue;
  }
  const dirName = SCREEN_DIRS[screen] ?? screen;
  const outDir = path.join(parityDir, dirName);
  fs.mkdirSync(outDir, { recursive: true });

  // 保留原始尺寸副本
  fs.copyFileSync(aFile, path.join(outDir, `android-${screen}.png`));
  fs.copyFileSync(iFile, path.join(outDir, `ios-${screen}.png`));

  const aRaw = decode(fs.readFileSync(aFile));
  const iRaw = decode(fs.readFileSync(iFile));

  /**
   * 并排图按**逻辑宽度**归一化，不按像素高度。
   *
   * 两份截图的物理尺寸与密度都不同：
   *   · Android 1080×1920 @2.625 ⇒ 逻辑 411.4dp 宽
   *   · iOS     1179×1980 @3.0   ⇒ 逻辑 393pt 宽
   * 若按「像素高度缩到同一值」，两者密度差会让并排图看起来像「iOS 全都更大」。
   *
   * 正确做法：两图各按「逻辑宽度 → 目标像素宽」缩放。
   *
   * ⚠️ 缩放公式必须是 `宽 × PX_PER_LOGICAL / 逻辑宽`，不能写成
   * `宽 / (物理宽 / 密度)` —— 上一版就是这个笔误：`1080 / (1080/2.625) = 2.625`，
   * 再 `Math.round((1080 / 2.625) * 2)` 实际得到的是 `1.0dp` 宽，于是 Android 那一侧
   * 被缩成 5×9 像素，并排图里只剩 iOS 半幅。
   */
  const PX_PER_LOGICAL = 2;
  const ANDROID_LOGICAL_WIDTH = 1080 / 2.625; // 411.43dp
  const IOS_LOGICAL_WIDTH = 1179 / 3; // 393pt

  const aWidth = Math.round(ANDROID_LOGICAL_WIDTH * PX_PER_LOGICAL);
  const aHeight = Math.round((aRaw.height / 2.625) * PX_PER_LOGICAL);
  const iWidth = Math.round(IOS_LOGICAL_WIDTH * PX_PER_LOGICAL);
  const iHeight = Math.round((iRaw.height / 3) * PX_PER_LOGICAL);

  const aScaled = resize(aRaw, aWidth, aHeight);
  const iScaled = resize(iRaw, iWidth, iHeight);
  const combo = sideBySide(aScaled, iScaled);
  fs.writeFileSync(path.join(outDir, 'side-by-side.png'), encode(combo));

  // 差异表（用同一归一化尺寸取样，比例坐标才对得上）
  const probeSet = SCREEN_PROBES[screen] ?? PROBES;
  /**
   * 第 8–13 屏用**扫描带众数**，其余屏仍用单点（单点对 Tab 页是精确的，
   * 那些屏两侧内容一致、坐标就是结构位置）。判据是「该屏有没有专属取样点」——
   * 有专属点的一定是内容页。
   */
  /** 有 `anchor` 的屏（`tabbar` / `panel`）也必须走扫描带 —— 单点会被字/图标骗到。 */
  const useBand = Object.hasOwn(SCREEN_PROBES, screen) || probeSet.some((probe) => probe.anchor !== undefined);
  const probeImgA = resize(aRaw, 400, 866);
  const probeImgI = resize(iRaw, 400, 866);
  /**
   * 面板顶边（归一化）—— `anchor: 'panel'` 的取样点以它为原点。
   *
   * 两侧各测各的：面板高度由内容撑开（Kotlin `Column(fillMaxWidth)` 不设固定高），
   * 所以「同一本测试书」也不是硬前提 —— 真正的可比量是**面板内第 N 分位**。
   */
  const panelTopA = panelTop(probeImgA);
  const panelTopI = panelTop(probeImgI);
  /** Tab 栏边界（`anchor: 'tabbar'` 的取样点以它为原点半区）。 */
  const tabBarA = tabBarBounds(probeImgA);
  const tabBarI = tabBarBounds(probeImgI);
  /**
   * 面板内分位 → 屏幕归一化 y。
   *
   * ⚠️ 面板**底边**两侧不同：Android 有系统导航栏（截图最底 ~2% 是 #d6d6d6），
   * iOS 没有。若把 `uy = 1` 映到「屏幕底」，Android 会取到导航栏、iOS 取到面板，
   * 又是假差异。所以面板可视区间取到 `PANEL_BOTTOM`（= 0.96）为止：
   * 实测两侧在 96% 都还是 `#fdfcfa` 面板本体。
   */
  const PANEL_BOTTOM = 0.96;
  const anchorY = (probe, panelTop, tabBar) => {
    const [ux, uy] = probe.at;
    if (probe.anchor === 'panel' && panelTop !== null) {
      // 面板内相对位置：顶边 + （面板可视高度）× uy
      return [ux, panelTop + (PANEL_BOTTOM - panelTop) * uy];
    }
    if (probe.anchor === 'tabbar' && tabBar !== null) {
      // Tab 栏内相对位置：栏顶 + 栏高 × uy（避开 safe-area 造成的纵向位置差）
      return [ux, tabBar.top + (tabBar.bottom - tabBar.top) * uy];
    }
    return [ux, uy];
  };
  const rows = probeSet.map((probe) => {
    if (useBand) {
      const [ax, ay] = anchorY(probe, panelTopA, tabBarA);
      const [ix, iy] = anchorY(probe, panelTopI, tabBarI);
      const bandA = bandMode(probeImgA, ay);
      const bandI = bandMode(probeImgI, iy);
      const anchored = probe.anchor === 'panel';
      return {
        ...probe,
        android: hex(bandA.color),
        ios: hex(bandI.color),
        delta: delta(bandA.color, bandI.color),
        note:
          `众数占比 ${(bandA.share * 100).toFixed(0)}% / ${(bandI.share * 100).toFixed(0)}%` +
          (anchored
            ? `；面板内锚点 y=${(ay * 100).toFixed(1)}% / ${(iy * 100).toFixed(1)}%`
            : ''),
      };
    }
    const [ax, ay] = anchorY(probe, panelTopA, tabBarA);
    const [ix, iy] = anchorY(probe, panelTopI, tabBarI);
    const a = pixelAt(probeImgA, ax * probeImgA.width, ay * probeImgA.height);
    const b = pixelAt(probeImgI, ix * probeImgI.width, iy * probeImgI.height);
    return { ...probe, android: hex(a), ios: hex(b), delta: delta(a, b), note: '' };
  });
  const worst = rows.reduce((m, r) => (r.delta > m.delta ? r : m), rows[0]);

  const md = [
    `# ${dirName} —— 逐项差异表`,
    '',
    `> 数据由 \`scripts/make-side-by-side.mjs\` 从**实测像素**生成，不是手写。`,
    `> 左：\`android-${screen}.png\`（Android 1.6.7 模拟器，1080×1920）`,
    `> 右：\`ios-${screen}.png\`（WebKit / iPhone 14 Pro，1179×1980）`,
    `> 并排：\`side-by-side.png\``,
    '',
    `**最大差异**：${worst.label}，Δ${String(worst.delta)}（Android ${worst.android} / iOS ${worst.ios}）`,
    '',
    ...(panelTopA === null && panelTopI === null
      ? []
      : [
          `**面板顶边实测**：Android ${panelTopA === null ? '未检出' : `${(panelTopA * 100).toFixed(1)}%`} / iOS ${panelTopI === null ? '未检出' : `${(panelTopI * 100).toFixed(1)}%`}` +
            '',
          '标 `anchor: panel` 的取样点按「面板内第 N 分位」取值（`top + (1-top)×N`），' +
          '因此不受两侧面板高度差影响 —— 高度差本身记在上一行，不污染色值对拍。',
          '',
        ]),
    '| 取样点 | Android | iOS | Δ | Kotlin 权威 |',
    '|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.label} | \`${r.android}\` | \`${r.ios}\` | ${String(r.delta)} | \`${r.kotlin}\` |`,
    ),
    '',
    '## 说明',
    '',
    '- Δ 是 **max(|ΔR|,|ΔG|,|ΔB|)**（8bit）。',
    '- Δ ≤ 4 视为一致（抗锯齿 / 编码差异量级）；5–10 为可接受（半透明层合成差异）；>10 需要解释。',
    '- 取样点是**结构位置**（页面底 / 标题 / 卡内 / Dock），不是随手挑的像素，',
    '  每一点都能回指一行 Kotlin —— 见上表的「Kotlin 权威」列。',
    '',
  ]
    .concat(
      worst.delta > 10
        ? [
            '## 待处理',
            '',
            `\`${worst.label}\` 的 Δ${String(worst.delta)} 超过 10，需在本轮修掉或登记为平台差异。`,
            '',
          ]
        : ['## 结论', '', `全部取样点 Δ ≤ 10，本屏视觉一致。`, ''],
    )
    .join('\n');

  /**
   * 文件名按屏区分：`08-reader/` 一个目录里放两屏（正文 + chrome），
   * 都写 `diff.md` 会互相覆盖 —— 上一轮 `08-reader/diff.md` 只剩 chrome 那张的表。
   */
  fs.writeFileSync(path.join(outDir, `diff-${screen}.md`), md, 'utf8');
  summary.push({ screen, dir: dirName, worst: `${worst.label} Δ${String(worst.delta)}`, rows });
  console.log(`OK ${screen} → ${dirName}（最大差异 ${worst.label} Δ${String(worst.delta)}）`);
}

console.log(`\n生成 ${String(summary.length)} 屏`);
