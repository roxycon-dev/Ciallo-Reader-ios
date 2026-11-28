# 对拍 fixtures

这里提交固定的输入和期望输出，保证新检出的仓库也能执行 `tests/parity/`。

`chapterMerger.generated.json`、`naturalOrder.generated.json` 和 `pinKdf.generated.json` 由 `parity/android-export/run-export.mjs` 产生；该导出器按 Android 算法实现，PIN 使用 Node crypto 独立计算。当前这些文件是 Node 导出结果，不能代替实际 JVM 与 iOS 的端到端验收。

重新导出：`npm run parity:fixtures`。更新算法或夹具后，需审阅生成文件的变化并重新运行对应测试。`parity/android-export/` 也保留 JVM 导出项目。

`android169-library.ciallo` 由 Android 1.6.9（构建 270）的实际 `PortableArchive.export` 在模拟器生成。测试数据来自隔离的内存 Room，包括竖排 TXT、一页本地漫画、书签、划线定位、历史和本地整册神回。漫画书号与章节表主键特意不同，用于验证映射依据。

运行 `npm exec -- vitest run tests/unit/portableArchiveAndroidRoundTrip.test.ts` 可用真实 SQLite 检查归档的导入和再导出。设置 `CIALLO_IOS_ROUND_TRIP_PATH` 可以保留回传文件，供 Android 设备验收。

`epub-formatting-parity.epub` 是两端共用的原创测试书。两章包含粗体、斜体、外部 CSS 等宽字体、删除线、上下标、嵌套格式、小标题和一张 12×8 PNG 插图。Android 1.6.9 从文件选择器导入后可用 Room 核对两章的 `formatting`，iOS 的 `epub-formatting.spec.ts` 用同一文件验收横排滚动及覆盖翻页。

`manga-translation-parity.cbz` 包含一张原创 720×1000 漫画图，气泡对白为 `I WILL PROTECT YOU!`。Android 从书架导入后可进入漫画阅读设置，用于检查离线准备失败及返回翻译设置。iOS 的 `comicReaderPage.test.tsx` 用同一图片验证失败后保留原图、就地重试和打开翻译设置。

`volume-flight-parity.epub` 是两端共用的原创两章测试书。EPUB 声明了一张 180×240 PNG 封面，中间像素的 RGBA 值为 `[232, 178, 58, 255]`。WebKit 的 `volume-flight.spec.ts` 核对飞行绘制使用的图片、往返进度和第一章正文。`make-volume-flight-fixture.py` 用 Pillow 生成同一素材。

`volume-flight-parity.epub` 是整卷飞行（3D 书架 → 阅读器 → 归位）两端共用的原创验收书：标准 EPUB 3（`mimetype` 首项且不压缩、`META-INF/container.xml`、`package.opf` 的 `properties="cover-image"` + `<meta name="cover">` 双声明、`nav.xhtml`），两章正文，封面是 180×240 的生成图（靛底、琥珀圆盘、两道米色横线；中心像素 `(232,178,58)` 用于校验取到的是真封面而不是占位图）。由 `parity/fixtures/make-volume-flight-fixture.py` 生成（`python parity/fixtures/make-volume-flight-fixture.py`，字节可复现），无第三方素材、无实网。iOS 的 `volume-flight.spec.ts` 用它验收 `[data-volume-key]` / `data-volume-direction` / `data-volume-cover` 三处互操作契约。
