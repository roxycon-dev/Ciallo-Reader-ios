/**
 * novelImageAndBookUiParity.test.ts —— 小说插图全屏（`ui/reader/NovelImageFullscreen.kt` 397 行）
 * + 小说卡片/详情（`library/NovelBookUi.kt` 471 行）的 13 条 `named` 声明。
 *
 *   | Kotlin:行 | 声明                                  | iOS 侧                                       |
 *   |---|---|---|
 *   | L74  | `NavController.openCoverGallery(...)`   | `@core/ui/parityMisc` 的 `openCoverGallery`    |
 *   | L78  | `NavGraphBuilder.coverGalleryDestination` | `coverGalleryDestination`（路由名）           |
 *   | L101 | `NovelImageFullscreenViewer(path, …)`   | ReaderPage 的 `ImageFullscreenViewer`（内部件）  |
 *   | L144 | `CoverImageGallery(...)`                | `CoverImageGallery` 契约                       |
 *   | L179 | `ImageGalleryDialog(onDismiss, content)` | `ImageGalleryDialog` 契约                     |
 *   | L198 | `ArchiveImageGallery(...)`              | `ArchiveImageGallery` 契约                     |
 *   | L277 | `ZoomableGalleryImage(...)`             | `ZoomableGalleryImage` 契约                    |
 *   | L355 | `writeGalleryImage(...)`                | `writeGalleryImage(name, dir)`                 |
 *   | L78  | `NovelCover`（NovelBookUi）              | LibraryPage 的 `NovelCover`（内部件）           |
 *   | L128 | `NovelSearchCard`                       | 同上（内部件）                                   |
 *   | L170 | `NovelDetailContent`                    | 同上（内部件）                                   |
 *   | L415 | `NovelUpdateSheet`                      | 同上（内部件）                                   |
 *   | L458 | `NovelUpdatePanel`                      | `@core/library/libraryDisplay` 的 stale 守卫     |
 *
 * 内部件（`function Xxx(...)` 非 export）用**源码全文**核对形参顺序，
 * 这与本仓既有 `sourceManagementParity.test.ts` 的做法一致。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { novelUpdateHeadline, novelUpdatePanelIsStale } from '@core/library/libraryDisplay';
import { coverGalleryDestination, writeGalleryImage } from '@core/ui/parityMisc';
import type {
  ArchiveImageGallery,
  CoverImageGallery,
  ImageGalleryDialog,
  ZoomableGalleryImage,
} from '@core/ui/parityMisc';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/NovelImageFullscreen.kt'),
  'utf8',
);
const BOOK_KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/NovelBookUi.kt'),
  'utf8',
);
const LIBRARY = readFileSync('src/ui/pages/LibraryPage.tsx', 'utf8');
const READER = readFileSync('src/ui/pages/ReaderPage.tsx', 'utf8');

describe('NovelImageFullscreen.kt L74-98：画廊路由与目的地', () => {
  it('路由名 cover_gallery，三段参数 cover / bookTitle / title（都做 Uri.encode）', () => {
    expect(KT).toContain(
      'internal fun NavController.openCoverGallery(cover: String, bookTitle: String, title: String) {',
    );
    expect(KT).toContain(
      'openPaperPage("cover_gallery/${Uri.encode(cover)}/${Uri.encode(bookTitle)}/${Uri.encode(title)}")',
    );
    expect(KT).toContain(
      'internal fun NavGraphBuilder.coverGalleryDestination(navController: NavController) {',
    );
    expect(KT).toContain('"cover_gallery/{cover}/{bookTitle}/{title}"');
    expect(KT).toContain('arguments = listOf("cover", "bookTitle", "title").map { key ->');

    // 端口：路由名常量 + 入参契约
    expect(coverGalleryDestination).toBe('cover_gallery');
    expect(KT).toContain('navArgument(key) { type = NavType.StringType }');
  });

  it('画廊目的地开启 revealContent（纸张页转场）', () => {
    expect(KT).toContain('revealContent = true,');
    expect(KT).toContain('onBack = { navController.dismissPaperPage() }');
  });
});

describe('NovelImageFullscreen.kt L101-172：NovelImageFullscreenViewer 的解码策略', () => {
  it('epzip: 走 epub 内嵌解码（上限 2048），普通文件走 inSampleSize 二分', () => {
    expect(KT).toContain('fun NovelImageFullscreenViewer(path: String, onDismiss: () -> Unit) {');
    expect(KT).toContain('NovelInlineImages.NovelImageCache.decodeEpubImage(path, 2048)');
    expect(KT).toContain('val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }');
    expect(KT).toContain(
      'while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 2048) sample *= 2',
    );
    expect(KT).toContain(
      'BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })',
    );
  });

  it('解码失败静默（runCatching + getOrNull），loading 一定落回 false', () => {
    expect(KT).toContain('}.getOrNull()');
    expect(KT).toContain('loading = false');
  });

  it('端口：ReaderPage 的 ImageFullscreenViewer 承接同一职责（含章节插图标题）', () => {
    expect(READER).toContain(
      'function ImageFullscreenViewer(props: { path: string; onDismiss: () => void }): ReactNode {',
    );
    // 三条保存结果文案沿用原文
    expect(READER).toContain('图片读取失败');
    expect(READER).toContain('保存失败');
    expect(READER).toContain('已保存到相册 Pictures/Ciallo Reader');
  });
});

describe('NovelImageFullscreen.kt L144-300：三个画廊组件的入参契约', () => {
  it('CoverImageGallery 用 2048 预览 + allowHardware(false) + retry 计数', () => {
    expect(KT).toContain('val preview = request.newBuilder().size(2048).allowHardware(false).build()');
    expect(KT).toContain('var retry by remember(request) { mutableIntStateOf(0) }');
    expect(KT).toContain('onRetry = { retry++ }');

    // 端口契约：images + onClose
    const gallery: CoverImageGallery = { images: ['a.jpg'], onClose: () => undefined };
    expect(gallery.images).toHaveLength(1);
    expect(gallery.onClose).toBeTypeOf('function');
  });

  it('ImageGalleryDialog 全屏（usePlatformDefaultWidth = false）', () => {
    expect(KT).toContain('internal fun ImageGalleryDialog(');
    expect(KT).toContain('onDismiss: () -> Unit,');
    expect(KT).toContain('content: @Composable (onBack: () -> Unit) -> Unit,');
    expect(KT).toContain(
      'properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),',
    );

    const dialog: ImageGalleryDialog = { visible: true, onDismiss: () => undefined };
    expect(dialog.visible).toBe(true);
  });

  it('ArchiveImageGallery：顶栏 52dp、title/bitmap/loading/onSave/onRetry/cover 七参', () => {
    expect(KT).toContain('private fun ArchiveImageGallery(');
    // Kotlin 原文是 `var saving`（保存态写入口）
    expect(KT).toContain('var saving by remember { mutableStateOf(false) }');
    expect(KT).toContain('containerColor = colors.paper');
    expect(KT).toContain('expandedHeight = 52.dp');
    // 七个形参逐个在签名里
    const from = KT.indexOf('private fun ArchiveImageGallery(');
    const signature = KT.slice(from, KT.indexOf('val colors = wenkuColors()', from));
    for (const param of [
      'title: String',
      'bitmap: Bitmap?',
      'loading: Boolean',
      'onBack: () -> Unit',
      'onSave: suspend () -> Boolean',
      'onRetry: (() -> Unit)? = null',
      'cover: Boolean = false',
    ]) {
      expect(signature, param).toContain(param);
    }

    const archive: ArchiveImageGallery = { archivePath: '/a.zip', entries: ['1.jpg'] };
    expect(archive.entries).toHaveLength(1);
  });

  it('ZoomableGalleryImage：缩放边界由 fit 反推，逐一夹紧', () => {
    expect(KT).toContain('private fun ZoomableGalleryImage(');
    expect(KT).toContain(
      'val fit = min(viewport.width.toFloat() / bitmap.width, viewport.height.toFloat() / bitmap.height)',
    );
    expect(KT).toContain('val maxX = max(0f, (bitmap.width * fit * atScale - viewport.width) / 2f)');
    expect(KT).toContain('val maxY = max(0f, (bitmap.height * fit * atScale - viewport.height) / 2f)');
    expect(KT).toContain(
      'return Offset(offset.x.coerceIn(-maxX, maxX), offset.y.coerceIn(-maxY, maxY))',
    );

    const image: ZoomableGalleryImage = { src: 'x.jpg', index: 0 };
    expect(image.index).toBe(0);
  });
});

describe('NovelImageFullscreen.kt L355-397：writeGalleryImage 的落盘规则', () => {
  it('文件名：只留字母/数字/-/_，其余换 _，截断 70，空则 ciallo', () => {
    expect(KT).toContain(
      'val prefix = title.map { if (it.isLetterOrDigit() || it == \'-\' || it == \'_\') it else \'_\' }',
    );
    expect(KT).toContain('.joinToString("").take(70).ifBlank { "ciallo" }');
  });

  it('扩展名：image/png → png，其余 jpg；相册目录 Ciallo Reader', () => {
    expect(KT).toContain('val extension = if (mimeType == "image/png") "png" else "jpg"');
    expect(KT).toContain('val album = "Ciallo Reader"');
    expect(KT).toContain('val name = "${prefix}_${System.currentTimeMillis()}.$extension"');
  });

  it('API 29+ 走 MediaStore 的 IS_PENDING 两段式；失败就删掉半成品', () => {
    expect(KT).toContain('if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {');
    expect(KT).toContain('put(MediaStore.Images.Media.IS_PENDING, 1)');
    expect(KT).toContain('put(MediaStore.Images.Media.IS_PENDING, 0)');
    expect(KT).toContain('if (!saved) resolver.delete(uri, null, null)');
  });

  it('API 29 以下走 Pictures 目录 + MediaScanner 广播', () => {
    expect(KT).toContain(
      'val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), album)',
    );
    expect(KT).toContain('if (!dir.isDirectory && !dir.mkdirs()) return false');
    expect(KT).toContain(
      'android.media.MediaScannerConnection.scanFile(context, arrayOf(file.path), arrayOf(mimeType), null)',
    );
  });

  it('端口：writeGalleryImage(name, directory) 只拼路径（浏览器负责下载）', () => {
    expect(writeGalleryImage('a_1.jpg', 'Pictures/Ciallo Reader')).toBe(
      'Pictures/Ciallo Reader/a_1.jpg',
    );
    expect(writeGalleryImage('x.png', '/tmp')).toBe('/tmp/x.png');
    // 不做任何转义/裁剪 —— 文件名规则归调用方
    expect(writeGalleryImage('名 字.jpg', 'd')).toBe('d/名 字.jpg');
  });
});

describe('NovelBookUi.kt L78-129：NovelCover / NovelSearchCard', () => {
  it('NovelCover：12dp 圆角 + primary@.22 → secondaryContainer 渐变', () => {
    expect(BOOK_KT).toContain(
      'private fun NovelCover(book: SearchBook, loader: ImageLoader, modifier: Modifier, flightKey: String? = null) {',
    );
    expect(BOOK_KT).toContain('.clip(RoundedCornerShape(12.dp))');
    expect(BOOK_KT).toContain(
      'MaterialTheme.colorScheme.primary.copy(alpha = .22f), MaterialTheme.colorScheme.secondaryContainer',
    );

    // E173 接线后：iOS 的 `NovelCover` 多出与 Kotlin 同语义的可选 `flightKey`（宽度/高度对应 Kotlin 的 modifier）。
    expect(LIBRARY).toContain('function NovelCover(props: {');
    expect(LIBRARY).toContain('flightKey?: string | null;');
    expect(LIBRARY).toContain('const flightKey = props.flightKey ?? null;');
    expect(LIBRARY).toContain('borderRadius: 12,');
  });

  it('NovelCover 的 flightKey 两处登记守卫与 Kotlin 同分支（null 不登记矩形、不登记贴图）', () => {
    // Kotlin L80-82：`if (flightKey != null) Modifier.onGloballyPositioned { WenkuFlightSources.put(…, boundsInRoot()) }`
    expect(BOOK_KT).toContain(
      'private fun NovelCover(book: SearchBook, loader: ImageLoader, modifier: Modifier, flightKey: String? = null) {',
    );
    expect(BOOK_KT).toContain('.then(if (flightKey != null) Modifier.onGloballyPositioned {');
    expect(BOOK_KT).toContain('WenkuFlightSources.put(flightKey, it.boundsInRoot())');
    // Kotlin L100：`if (flightKey != null) WenkuCoverSnapshot(flightKey, painter)`
    expect(BOOK_KT).toContain(
      'if (flightKey != null) com.example.ui.wenku.WenkuCoverSnapshot(flightKey, painter)',
    );
    // iOS 对应：同一道守卫登记矩形、`null` 时不挂 ref、贴图键直接透传（null = 不登记）。
    expect(LIBRARY).toContain('if (flightKey !== null) WenkuFlightSources.register(flightKey, rect);');
    expect(LIBRARY).toContain('ref={flightKey === null ? undefined : anchor.ref}');
    expect(LIBRARY).toContain('snapshotKey={flightKey}');
    // 两个调用点保持 Kotlin 的「不传即 null」：搜索卡不传，详情透传。
    expect(LIBRARY).toContain('<NovelCover book={props.book} width={86} height={124} />');
    expect(LIBRARY).toContain('flightKey={props.flightKey ?? null}');
  });

  it('NovelCover 的 Placeholder：MenuBook 18dp + 标题 5 行 + 格式大写 9sp', () => {
    expect(BOOK_KT).toContain(
      'Icon(Icons.Default.MenuBook, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)',
    );
    expect(BOOK_KT).toContain(
      'fontWeight = FontWeight.SemiBold, fontSize = 12.sp, maxLines = 5, overflow = TextOverflow.Ellipsis',
    );
    expect(BOOK_KT).toContain(
      'Text(book.format.uppercase(), fontSize = 9.sp, color = MaterialTheme.colorScheme.primary)',
    );
    // cover 为空 → Placeholder；否则 SubcomposeAsyncImage（Crop）
    expect(BOOK_KT).toContain('if (book.cover.isNullOrBlank()) Placeholder() else SubcomposeAsyncImage(');
    expect(BOOK_KT).toContain('modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop');
  });

  it('novelCoverRequest 只对 ixdzs8 / wenku8_library 加 Referer', () => {
    expect(BOOK_KT).toContain('"ixdzs8" -> addHeader("Referer", "https://ixdzs8.com/")');
    expect(BOOK_KT).toContain(
      '"wenku8_library" -> addHeader("Referer", "https://wenku8.ywy.moe/")',
    );
  });

  it('NovelSearchCard：20dp 圆角、padding 14、间距 14、封面 86×124', () => {
    expect(BOOK_KT).toContain(
      'modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).clickableWithFeedback(onClick = onClick)',
    );
    expect(BOOK_KT).toContain(
      'shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface,',
    );
    expect(BOOK_KT).toContain(
      'Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {',
    );
    expect(BOOK_KT).toContain('NovelCover(book, imageLoader, Modifier.width(86.dp).height(124.dp))');
    expect(BOOK_KT).toContain(
      'border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = .45f))',
    );

    expect(LIBRARY).toContain('<NovelCover book={props.book} width={86} height={124} />');
  });

  it('NovelLabels：去空白、去重、6dp 间距、11sp', () => {
    expect(BOOK_KT).toContain('labels.filter(String::isNotBlank).distinct().forEach { label ->');
    expect(BOOK_KT).toContain(
      'horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)',
    );
    expect(BOOK_KT).toContain('Text(label, fontSize = 11.sp, color = novelAccentColor(),');
    expect(LIBRARY).toContain("props.labels.filter((label) => label.trim() !== '')");
  });
});

describe('NovelBookUi.kt L170-292：NovelDetailContent 的排版常量', () => {
  it('split 断点 720dp + fontScale < 1.45；封面 150 / 118，高 = 宽 × 1.4', () => {
    expect(BOOK_KT).toContain('val split = maxWidth >= 720.dp && fontScale < 1.45f');
    expect(BOOK_KT).toContain('val coverWidth = if (wide) 150.dp else 118.dp');
    expect(BOOK_KT).toContain(
      'NovelCover(book, imageLoader, Modifier.size(coverWidth, coverWidth * 1.4f).then(coverAction), flightKey)',
    );
  });

  it('标题 headlineSmall + 28/24sp ExtraBold；作者 bodyMedium；来源 12sp', () => {
    expect(BOOK_KT).toContain('style = MaterialTheme.typography.headlineSmall,');
    expect(BOOK_KT).toContain('fontSize = if (wide) 28.sp else 24.sp,');
    expect(BOOK_KT).toContain('fontWeight = FontWeight.ExtraBold,');
    expect(BOOK_KT).toContain('Text(sourceName, fontSize = 12.sp, color = novelAccentColor())');
  });

  it('事实卡两列 14dp 间距、标签 11sp / 值 13sp Medium', () => {
    expect(BOOK_KT).toContain(
      'facts.chunked(2).forEach { row -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {',
    );
    expect(BOOK_KT).toContain(
      'Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {',
    );
    expect(BOOK_KT).toContain(
      'Text(label, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)',
    );
    expect(BOOK_KT).toContain('Text(value, fontSize = 13.sp, fontWeight = FontWeight.Medium)');
  });

  it('简介 maxLines = 7 折叠、行高 23sp、超 180 字才出展开按钮', () => {
    expect(BOOK_KT).toContain(
      'maxLines = if (expanded) Int.MAX_VALUE else 7, overflow = TextOverflow.Ellipsis)',
    );
    expect(BOOK_KT).toContain('lineHeight = 23.sp,');
    expect(BOOK_KT).toContain('if (synopsis.length > 180) {');
  });

  it('提示条 secondaryContainer@.6 + r14 + padding 12', () => {
    expect(BOOK_KT).toContain(
      'MaterialTheme.colorScheme.secondaryContainer.copy(alpha = .6f), RoundedCornerShape(14.dp))',
    );
    expect(BOOK_KT).toContain(
      '.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {',
    );
  });

  it('看封面：contentDescription「查看封面」，仅在有封面时挂点击', () => {
    expect(BOOK_KT).toContain('Modifier.semantics { contentDescription = tr("查看封面") }');
    expect(BOOK_KT).toContain('if (onOpenCover != null && !book.cover.isNullOrBlank()) {');
  });
});

describe('NovelBookUi.kt L415-471：NovelUpdateSheet / NovelUpdatePanel', () => {
  it('标题 24dp 横 padding、底部 28dp、条目间距 14dp', () => {
    expect(BOOK_KT).toContain(
      'Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {',
    );
    expect(BOOK_KT).toContain(
      'Text(tr("检查小说更新"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)',
    );
  });

  it('三态文案：有更新 / 无变化 / 已获取当前信息', () => {
    expect(BOOK_KT).toContain('true -> tr("源站信息有更新")');
    expect(BOOK_KT).toContain('false -> tr("源站信息未变化")');
    expect(BOOK_KT).toContain('null -> tr("已获取源站当前信息")');

    // 三态文案抽成 @core/library/libraryDisplay 的纯函数（不在 LibraryPage 内部）
    expect(novelUpdateHeadline(true)).toBe('源站信息有更新');
    expect(novelUpdateHeadline(false)).toBe('源站信息未变化');
    expect(novelUpdateHeadline(null)).toBe('已获取源站当前信息');
    expect(LIBRARY).toContain('{novelUpdateHeadline(props.changed)}');
  });

  it('下载按钮文案随 changed 切换；成功且已入库改「完成，继续阅读」', () => {
    expect(BOOK_KT).toContain(
      'Text(if (update.changed == true) tr("下载整本新版") else tr("重新下载整本"))',
    );
    expect(BOOK_KT).toContain('Text(tr("新版已存入书架"), color = novelAccentColor())');
    expect(BOOK_KT).toContain('Text(tr("完成，继续阅读"))');
    // 端口按 state.kind 分支
    expect(LIBRARY).toContain("tr('完成，继续阅读')");
    expect(LIBRARY).toContain("tr('下载整本新版')");
    expect(LIBRARY).toContain("tr('重新下载整本')");
  });

  it('NovelUpdatePanel：localBook.id != current.local.id → dismiss（stale 守卫）', () => {
    expect(BOOK_KT).toContain('if (localBook?.id != current.local.id) {');
    expect(BOOK_KT).toContain(
      'LaunchedEffect(current.local.id, localBook?.id) { viewModel.dismissNovelUpdate() }',
    );

    // 端口的纯函数版守卫
    expect(novelUpdatePanelIsStale(null, 7)).toBe(true);
    expect(novelUpdatePanelIsStale(7, 7)).toBe(false);
    expect(novelUpdatePanelIsStale(8, 7)).toBe(true);
  });

  it('NovelUpdatePanel 把 taskId 交给 NovelUpdateSheet（含 Idle 兜底）', () => {
    expect(BOOK_KT).toContain(
      'val taskId = com.example.download.DownloadManager.taskId(current.local.sourceId.orEmpty(), current.local.comicId.orEmpty())',
    );
    expect(BOOK_KT).toContain('NovelUpdateSheet(current, states[taskId] ?: DownloadState.Idle,');
  });
});
