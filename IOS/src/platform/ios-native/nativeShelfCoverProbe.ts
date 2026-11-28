/**
 * 3D 书架「起飞贴图」快照生命周期的 WKWebView 验收。
 *
 * 验的是**真实链路**，不是替身：
 *   1. `parity/fixtures/volume-flight-parity.epub`（两端共用的原创夹具，180×240 PNG
 *      封面，中心像素 `(232,178,58)`）走既有 `importLocalBook` 落进唯一临时目录
 *      （`imports/<uuid>/`），拿到 `coverUri` —— 一个**应用私有**路径；
 *   2. 该私有路径只能由既有 `createFileInlineImageDecoder`（阅读器/书架共用解析器）
 *      变成 `blob:` URL —— 正是书架槽位里那张 `<img>` 的 `src`；
 *   3. `<img>` 解码完成后交给 `captureShelfCoverImage` 抓成自包含 `data:image/png`；
 *   4. **吊销原始 blob**（`decoder.dispose()`，等价于阅读器挂载 / 书架卸载时
 *      `usePrivateImageSrc` 的清理），再让快照重新解码并采样中心像素。
 *
 * 为什么第 4 步不「用旧 blob 再解码一次看它失败」：blob URL 被 revoke 之后
 * WebKit 何时报错不是确定时序，断言它会引入不可靠的等待。这里改为断言
 * **快照本身**（`data:` 前缀、与解码器生命周期无关）在吊销之后仍然解出
 * 真实尺寸与真实像素 —— 这才是飞行/归位真正依赖的性质。
 *
 * 只读与临时资源：隔离 SQLite 文件 + `imports/<uuid>/`，`finally` 全部删除；
 * 不碰书架数据库、不发外部网络请求、不读用户数据。
 */
import { CapacitorSQLite } from '@capacitor-community/sqlite';
import { openAppDatabase } from '@core/db/openDatabase';
import { BookRepository } from '@core/library/bookRepository';
import type { FileSystemApi, HttpClient, SQLiteDatabase } from '@platform/interfaces';
import { withExclusiveDatabase } from '@platform/exclusiveDatabase';
import { importLocalBook } from '@platform/localBookImport';
import { createFileInlineImageDecoder } from '@platform/readerImageResolver';
import fixtureUrl from '../../../parity/fixtures/volume-flight-parity.epub?url';
import { base64ToBytes } from './capacitorHttpClient';
import { CapacitorSqliteDatabase } from './capacitorDb';

/** 夹具封面的真实像素与中心采样（与 `make-volume-flight-fixture.py` 逐值一致）。 */
const COVER_WIDTH = 180;
const COVER_HEIGHT = 240;
const COVER_CENTER = [232, 178, 58, 255];

function probeDatabase(name: string): SQLiteDatabase {
  const db = withExclusiveDatabase(new CapacitorSqliteDatabase(false));
  return {
    open: () => db.open({ name }),
    close: db.close,
    execute: db.execute,
    query: db.query,
    transaction: db.transaction,
  };
}

/**
 * 夹具字节。
 *
 * `?url` 对 3.5 KB 的夹具在构建期会内联成 `data:`（默认 4096 字节阈值），
 * 于是真机验收完全不碰网络；阈值若被调低，退回同源相对 URL 走 `fetch` 分支
 * （`CapacitorHttpClient` 对 `/` 开头的 URL 走 fetch，与 public 资源一致）。
 */
async function fixtureBytes(http: HttpClient): Promise<Uint8Array> {
  const comma = fixtureUrl.indexOf(',');
  if (fixtureUrl.startsWith('data:') && fixtureUrl.slice(0, comma).endsWith(';base64')) {
    return base64ToBytes(fixtureUrl.slice(comma + 1));
  }
  const response = await http.request({ url: fixtureUrl, timeoutMs: 10_000 });
  if (response.status !== 200) throw new Error(`共享 EPUB 夹具不可读（HTTP ${String(response.status)}）`);
  return response.body;
}

/**
 * 删掉导入器建出来的 `imports/<uuid>/`。
 *
 * `FileSystemApi.delete` 只删文件（`Filesystem.deleteFile`）；原生适配器另有
 * `removeDirectory`（`rmdir`），但它不在端口类型上。这里按能力取用，取不到就
 * 逐个删已知文件，不为了清理去扩大端口接口。
 */
async function removeImportDirectory(files: FileSystemApi, directory: string): Promise<void> {
  const remove = (files as FileSystemApi & { removeDirectory?(path: string): Promise<void> }).removeDirectory;
  if (remove !== undefined) {
    await remove.call(files, directory).catch(() => {});
    return;
  }
  for (const entry of await files.list(directory)) await files.delete(`${directory}/${entry}`);
}

/** 真解码一张图并采样中心像素（尺寸取的是解码后的内在尺寸，不是 header 猜测）。 */
async function decodeWithCenter(src: string): Promise<{ width: number; height: number; center: number[] }> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('WKWebView 缺少 Canvas 2D');
  try {
    context.drawImage(image, 0, 0);
    if (canvas.width === 0 || canvas.height === 0) throw new Error('图片解码为 0 尺寸');
    const pixel = context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1);
    return { width: canvas.width, height: canvas.height, center: Array.from(pixel.data) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** 同一个应用私有 `<img>` 上跑完「导入 → 解析成 blob → 抓快照 → 吊销 → 快照仍可解码」。 */
export async function probeNativeShelfCover(files: FileSystemApi, http: HttpClient, nonce: string): Promise<void> {
  const name = `ciallo_ci_shelf_cover_${nonce}`;
  const database = probeDatabase(name);
  const decoder = createFileInlineImageDecoder(files);
  // 取书架正在用的**同一个**实现：验收对象是它，不是这里另写一份等价逻辑。
  // 运行期载入（而非顶层 import）—— 只由本探针按需拉进 UI 层，平台层不新增静态依赖边。
  const { captureShelfCoverImage } = await import('@ui/components/wenku/shelfCoverImage');
  let bookPath: string | undefined;
  let coverPath: string | undefined;
  try {
    await openAppDatabase({ db: database });
    const book = await importLocalBook(
      { name: '整卷飞行验收.epub', mime: 'application/epub+zip', bytes: await fixtureBytes(http) },
      new BookRepository({ db: database }),
      files,
    );
    bookPath = book.filePath ?? undefined;
    coverPath = book.coverUri ?? undefined;
    if (bookPath === undefined || coverPath === undefined) throw new Error('真实 EPUB 没有落出私有封面文件');
    // 私有路径才需要解析器；`http(s):` / `data:` 会绕过 blob 生命周期，验不到本用例。
    if (!/^imports\/[0-9a-f-]+\/cover\.png$/i.test(coverPath)) {
      throw new Error(`导入器给出的不是应用私有封面路径：${coverPath}`);
    }
    if (!(await files.exists(coverPath))) throw new Error('私有封面文件不存在');

    const url = await decoder.resolve(coverPath);
    if (url === null || !url.startsWith('blob:')) throw new Error('阅读器图片解析器未产出 blob URL');
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth !== COVER_WIDTH || image.naturalHeight !== COVER_HEIGHT) {
      throw new Error(`私有封面解码尺寸异常：${String(image.naturalWidth)}×${String(image.naturalHeight)}`);
    }
    if (image.complete !== true) throw new Error('封面尚未解码完成，快照会抓到空白帧');

    const snapshot = captureShelfCoverImage(image);
    if (snapshot === null) throw new Error('已解码的真实封面没有抓出快照');
    if (!snapshot.src.startsWith('data:image/')) throw new Error(`快照不是自包含 data URL：${snapshot.src.slice(0, 24)}`);
    if (snapshot.width !== COVER_WIDTH || snapshot.height !== COVER_HEIGHT) {
      throw new Error(`快照尺寸与封面不一致：${String(snapshot.width)}×${String(snapshot.height)}`);
    }

    // 吊销原图（阅读器挂载 / 书架卸载时的真实清理点）：快照必须已经独立。
    decoder.dispose();

    const decoded = await decodeWithCenter(snapshot.src);
    if (decoded.width !== COVER_WIDTH || decoded.height !== COVER_HEIGHT) {
      throw new Error(`吊销 blob 后快照尺寸变化：${String(decoded.width)}×${String(decoded.height)}`);
    }
    if (decoded.center.join(',') !== COVER_CENTER.join(',')) {
      throw new Error(`吊销 blob 后快照中心像素不是夹具封面：${decoded.center.join(',')}`);
    }
  } finally {
    decoder.dispose();
    try {
      await database.open({ name });
      await CapacitorSQLite.deleteDatabase({ database: name });
    } finally {
      await database.close();
      if (coverPath !== undefined) await files.delete(coverPath);
      if (bookPath !== undefined) {
        await files.delete(bookPath);
        // 导入器只把文件写进 `imports/<uuid>/`，目录一并清掉，不留空壳。
        await removeImportDirectory(files, bookPath.slice(0, bookPath.lastIndexOf('/')));
      }
    }
  }
}
