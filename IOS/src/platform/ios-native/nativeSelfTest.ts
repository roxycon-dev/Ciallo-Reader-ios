import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PlatformBundle } from '@platform/index';
import { PrivacyService } from '@core/privacy/privacyService';
import { EnginePreferences, SourceWorkerEngine } from '@platform/sourceWorker/engine';
import { bytesToBase64 } from './capacitorHttpClient';

interface Check { name: string; passed: boolean; detail: string }
interface Diagnostics {
  testConfiguration(): Promise<{ enabled: boolean }>;
  /** `complete` is only sent once every planned probe has produced a record, pass or fail. */
  reportCapabilities(value: { checks: Check[]; complete: boolean; expected: number }): Promise<void>;
}
/**
/**
 * 20 explicit probes below plus 6 original-source worker probes; the CI waiter validates
 * whatever total the final report declares. The optional staged-model probe adds one, so
 * a host without the private weights still reports exactly its original 26. The optional
 * Full golden check adds one more, and only when `mangaJaNaiFullStatus()` already reports
 * the pinned Full weights in place — a host with neither model still reports exactly 26.
 *
 * The count is a **claim about provisioning**, so it may only grow for weights that are
 * really the pinned ones: `janaiStagedState()` compares the file's SHA-256 with the pin
 * (digest equality ⇒ size + content), and a mismatched file is reported as a terminal
 * failure instead of being counted as a probe or silently ignored.
 */
export const NATIVE_SELF_TEST_BASE_CHECKS = 26;
const BASE_CHECKS = NATIVE_SELF_TEST_BASE_CHECKS;

/* ── MangaJaNai span-mobile fixture ────────────────────────────────────────
 * The weights are never in this repo and never fetched: a CI host may stage the
 * exact Android asset (pin a9c3baa4) at the app-private
 * `Documents/mangajanai/janai-span-mobile.onnx`. Only when that file is really
 * there does the optional inference probe join the report, so a run without it
 * keeps the original 26 records and makes no inference claim.
 *
 * The page geometry and the ten blend samples below are copied from
 * `parity/fixtures/mangajanai-span-mobile-image.parity.json` — deterministic
 * numbers, not tensors (180x140 page, splitmix64 seed, 2x2 grid, strength 0.6,
 * blend atol 1). The page digest is recomputed by the native hook before it
 * infers, so a fixture drift fails on the Swift side too.
 */
const JANAI_MODEL_PATH = 'mangajanai/janai-span-mobile.onnx';
const JANAI_MODEL_FILE = 'janai-span-mobile.onnx';
const JANAI_MODEL_BYTES = 1_673_288;
const JANAI_MODEL_SHA256 = '718b8670ab396a5174e5b4b38f9d3947beaac3afbe9647d494d65925180a2a7b';

/**
 * Provisioning verdict for the private span-mobile weights.
 *
 * - `absent` — nothing readable at the one allowed path (missing folder, symlink,
 *   non-regular file, transport error). No probe, count stays at the base.
 * - `pinned` — the digest at that path **is** the pinned Android asset. The probe joins
 *   the plan and the count grows by one.
 * - `mismatched` — a regular file is there but its bytes are not the pin. The count must
 *   **not** grow (that would be a provisioning claim we cannot back), and the run must
 *   not pass either: a caller who staged a model has to learn that it is the wrong one.
 */
export type JanaiStagedState = 'absent' | 'pinned' | 'mismatched';

/** Pure classifier so the count rule is testable without a native host. */
export function janaiStagedState(sha256: string | null | undefined): JanaiStagedState {
  if (typeof sha256 !== 'string') return 'absent';
  if (!/^[0-9a-f]{64}$/.test(sha256)) return 'absent';
  return sha256 === JANAI_MODEL_SHA256 ? 'pinned' : 'mismatched';
}

/**
 * Planned probe count. Only a genuinely provisioned model grows it.
 *
 * `full` comes from `mangaJaNaiFullStatus().available === true`, which is the native
 * plugin's own size + SHA-256 verdict on the installed 67 MB file — not "file exists".
 */
export function nativeSelfTestExpected(plan: { janai: JanaiStagedState; full: boolean }): number {
  return BASE_CHECKS + (plan.janai === 'pinned' ? 1 : 0) + (plan.full ? 1 : 0);
}
const JANAI_PAGE_SHA256 = '215f29d7725a6a506baf9cc6e8d19514ef56c7ef927ef14d6003b402817fa14e';
const JANAI_PAGE_SEED = '1592590497';
const JANAI_BLEND_TOLERANCE = 1;
/** `[x, y, r, g, b]`: the fixture's eight-bit composite at each probed pixel. */
const JANAI_PROBES: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 179, 118, 189], [255, 0, 81, 93, 79], [256, 0, 172, 154, 92], [359, 0, 69, 61, 29],
  [0, 279, 165, 231, 54], [255, 255, 162, 90, 165], [256, 256, 188, 82, 143],
  [359, 279, 203, 52, 87], [179, 139, 185, 107, 183], [180, 140, 65, 55, 199],
];
/** The DEBUG+simulator hook's return; every field is a dimension, count or small fingerprint. */
interface JanaiSelfTestResult {
  model: { file: string; bytes: number; sha256: string };
  page: { width: number; height: number; pixels: number; seed: string; sha256: string };
  input: { shape: number[]; floats: number; bytes: number };
  output: { shape: number[]; floats: number; bytes: number };
  result: { width: number; height: number; workingWidth: number; workingHeight: number;
    neuralWidth: number; neuralHeight: number; tileCount: number; inferenceCount: number;
    cacheHits: number; strength: number };
  probes: number[][];
  digests: { neural: string; combined: string };
  budget: { engineScratchBytes: number; runPeakBytes: number; worstCaseEnginePeakBytes: number;
    elapsedNanoseconds: number };
  provider: string;
}

/**
 * Whether the private span-mobile weights are intentionally staged, and whether the file
 * that is there really is the pinned asset.
 *
 * The only evidence is a real read of the one allowed Documents-relative path through
 * the existing bounded document reader: it hashes inside Documents and rejects anything
 * that is not a regular file there, so a symlink, a partial download or a missing folder
 * all read as `absent`. Nothing is created, copied or fetched here — the weights never
 * enter this repository and no request is made for them.
 *
 * A readable file whose digest is **not** the pin is `mismatched`: the probe does not
 * join the plan (the count may not claim a model we cannot back) and the run fails at the
 * end with the two digests, so a mis-staged file is neither silently ignored nor
 * mistaken for "no model".
 */
async function janaiStaged(): Promise<JanaiStagedState> {
  try {
    const documents = registerPlugin<{ digest(value: { path: string }): Promise<{ sha256: string }> }>('ReaderDocuments');
    return janaiStagedState((await documents.digest({ path: JANAI_MODEL_PATH })).sha256);
  } catch { return 'absent'; }
}

function assert(value: unknown, detail: string): asserts value { if (!value) throw new Error(detail); }
function onePagePdf(): Uint8Array {
  const text = 'BT /F1 18 Tf 20 100 Td (Native PDF acceptance) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((body, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** Debug simulator only, activated by the native CI process environment, with isolated keys/files. */
export async function runNativeSelfTests(platform: PlatformBundle): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const diagnostics = registerPlugin<Diagnostics>('ReaderDevice');
  if (!(await diagnostics.testConfiguration()).enabled) return;
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const checks: Check[] = [], prefix = `ci-selftest-${nonce}`;
  // 私有权重是否就位，在任何快照之前定下来：总数从此固定，中间快照与终态永远一致。
  // `'pinned'` 才计数；`'mismatched'`（文件在、摘要不对）不计数，收尾时报错。
  const stagedModel = await janaiStaged();
  // Full 私有权重同理，且只认原生 `mangaJaNaiFullStatus()` 的 `available === true`：
  // 那是 67,191,396 B + SHA-256 的完整校验，不是「文件存在」。模块本身也按需加载，
  // 加载失败（例如 JS 与原生版本不匹配）一律算「没有」，于是仍然只有基线 26 条。
  const fullModel = await (async (): Promise<boolean> => {
    try {
      const { mangaJaNaiFullProvisioned } = await import('./nativeMangaJaNaiFullProbe');
      return await mangaJaNaiFullProvisioned();
    } catch { return false; }
  })();
  // 计划总数：基础 26 条；只有**摘要与 pin 一致**的私有权重各自 +1（span-mobile、Full 互不影响）。
  const expected = nativeSelfTestExpected({ janai: stagedModel, full: fullModel });
  // 每次检查结束后都落一份 `complete: false` 的中间快照，CI 只把最后一份 `complete: true` 当结论。
  const publish = (complete: boolean) => diagnostics.reportCapabilities({ checks, complete, expected });
  const check = async (name: string, operation: () => Promise<string | void>, timeoutMs = 20_000): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const detail = await Promise.race([operation(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${timeoutMs / 1000} second timeout`)), timeoutMs); })]);
      // 少数检查如实报告「证到了哪一步」（例如媒体激活性自证成功与否），其余留空。
      checks.push({ name, passed: true, detail: typeof detail === 'string' ? detail.slice(0, 1000) : '' });
    }
    catch (error) { checks.push({ name, passed: false, detail: error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000) }); }
    finally { clearTimeout(timer); await publish(false); }
  };
  await check('Keychain and persisted PIN verification', async () => {
    const secure = { get: (key: string) => platform.secure.get(`${prefix}.${key}`), set: (key: string, value: string) => platform.secure.set(`${prefix}.${key}`, value), remove: (key: string) => platform.secure.remove(`${prefix}.${key}`) };
    try {
      const service = new PrivacyService(secure); assert(await service.enable('123456'), 'PIN setup failed');
      const restored = new PrivacyService(secure); assert((await restored.ready()).enabled, 'PIN did not persist');
      assert(!(await restored.verify('654321')), 'Wrong PIN was accepted'); assert(await restored.verify('123456'), 'Correct PIN rejected');
      assert(await restored.change('123456', '654321'), 'PIN change failed'); assert(await restored.disable('654321'), 'PIN disable failed');
    } finally { await secure.remove('privacy.pin.v1'); }
  });
  await check('Binary filesystem append and cleanup', async () => {
    const path = `${prefix}/bytes.bin`;
    try { await platform.fs.writeFile(path, new Uint8Array([0, 1, 127, 128, 255])); assert(platform.fs.appendFile, 'Native append not bound'); await platform.fs.appendFile(path, new Uint8Array([255, 0, 42])); assert(Array.from(await platform.fs.readFile(path)).join(',') === '0,1,127,128,255,255,0,42', 'Binary append changed data'); }
    finally { await platform.fs.delete(path); }
    assert(!(await platform.fs.exists(path)), 'Deleted binary still exists');
    assert(platform.fs.writeFileAtomic, 'Native atomic configuration writer not installed');
    try { await platform.fs.writeFileAtomic(path, new Uint8Array([0, 255, 128])); await platform.fs.writeFileAtomic(path, new Uint8Array([128, 0, 1, 255])); assert(Array.from(await platform.fs.readFile(path)).join(',') === '128,0,1,255', 'Native atomic replacement changed bytes'); }
    finally { await platform.fs.delete(path); }
    const { NativePortableArchivePort } = await import('./portableArchivePort');
    const resources = new NativePortableArchivePort();
    try {
      await platform.fs.writeFile(path, new Uint8Array([128, 0, 1, 255]));
      assert(platform.fs.readRange && platform.fs.sha256, 'Native bounded file reads not installed');
      const slice = await platform.fs.readRange!(path, 1, 2);
      assert(Array.from(slice).join(',') === '0,1', 'Native byte range changed data');
      const descriptor = await resources.resource(prefix);
      assert(descriptor.kind === 'directory' && descriptor.files.length === 1 && descriptor.files[0]!.path === path && descriptor.files[0]!.size === 4, 'Native resource directory enumeration failed');
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      const file = await resources.resource((await Filesystem.getUri({ path, directory: Directory.Documents })).uri);
      assert(file.kind === 'file' && file.files[0]!.sha256 === descriptor.files[0]!.sha256, 'Native absolute resource hashing differs');
      const digest = await platform.fs.sha256!(path);
      assert(Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') === file.files[0]!.sha256, 'Bounded SHA-256 changed data');
      assert((await resources.resource('/etc/hosts')).kind === 'missing', 'Native resource escaped Documents');
    } finally { await platform.fs.delete(path); }
  });
  await check('Original Android ONNX models detect and recognize a comic panel, then render translated text', async () => {
    const { probeNativeManga } = await import('./nativeMangaProbe'); await probeNativeManga(platform);
  }, 90_000);
  // 私有权重只在 CI 主机主动放置时才参与：缺文件时连记录都不发，26 条基线原样成立。
  // 摘要不符的文件同样不计数（不能声称一个对不上的模型），但在收尾时如实失败。
  if (stagedModel === 'pinned') {
    await check('MangaJaNai span-mobile enhances the portable fixture page and holds the blend samples', async () => {
      const models = registerPlugin<{ mangaJaNaiSelfTest(): Promise<JanaiSelfTestResult> }>('ReaderMangaModels');
      const janai = await models.mangaJaNaiSelfTest();
      const { model, page, input, output, result } = janai;
      // 模型身份：插件自己报的字节与摘要，必须就是 Android 固定提交里的那一个。
      assert(model.file === JANAI_MODEL_FILE && model.bytes === JANAI_MODEL_BYTES && model.sha256 === JANAI_MODEL_SHA256, `Unexpected model identity: ${JSON.stringify(model)}`);
      // 页面是 splitmix64 现场重算的，摘要不符说明夹具与 parity fixture 已经分叉。
      assert(page.width === 180 && page.height === 140 && page.pixels === 180 * 140 &&
        page.seed === JANAI_PAGE_SEED && page.sha256 === JANAI_PAGE_SHA256, `Unexpected fixture page: ${JSON.stringify(page)}`);
      // 平移模型固定的 1x3x176x176 → 1x3x352x352，2x 页面与 2x2 分块。
      assert(input.shape.join('x') === '1x3x176x176' && input.floats === 3 * 176 * 176 && output.shape.join('x') === '1x3x352x352' &&
        output.floats === 3 * 352 * 352, `Unexpected tensor contract: ${JSON.stringify({ input, output })}`);
      // 4 块瓦片、4 次推理：容量 1 的缓存没有短路，静态图确实走了四遍。
      assert(result.width === 360 && result.height === 280 && result.workingWidth === 180 && result.workingHeight === 140 &&
        result.neuralWidth === 360 && result.neuralHeight === 280 && result.tileCount === 4 && result.inferenceCount === 4,
        `Unexpected run geometry: ${JSON.stringify(result)}`);
      // 混合样本用 atol 1 比较（fixture 的约定）；先对坐标，再对三个通道，坐标偏了就单独报。
      assert(janai.probes.length === JANAI_PROBES.length, `Expected ${JANAI_PROBES.length} blend probes, got ${janai.probes.length}`);
      for (const [index, actual] of janai.probes.entries()) assert(actual?.length === 5, `Blend probe ${index} is malformed: ${JSON.stringify(actual)}`);
      // 每个探针必须是不同像素，否则同一块像素重复十次也能「全部通过」。
      const coordinates = new Set(janai.probes.map(([x, y]) => `${x},${y}`));
      assert(coordinates.size === JANAI_PROBES.length, `Blend probes repeat a pixel coordinate: ${[...coordinates].join(' ')}`);
      const deviations: string[] = [];
      for (const [index, [x, y, r, g, b]] of JANAI_PROBES.entries()) {
        const actual = janai.probes[index]!;
        if (actual[0] !== x || actual[1] !== y) { deviations.push(`probe ${index} is (${actual[0]},${actual[1]}), expected (${x},${y})`); continue; }
        const delta = Math.max(Math.abs(actual[2]! - r), Math.abs(actual[3]! - g), Math.abs(actual[4]! - b));
        if (delta > JANAI_BLEND_TOLERANCE) deviations.push(`(${x},${y}) is ${actual.slice(2).join(',')}, expected ${[r, g, b].join(',')}`);
      }
      assert(deviations.length === 0, `Blend samples outside atol ${JANAI_BLEND_TOLERANCE}: ${deviations.join('; ')}`);
      // 只报结论：身份、几何、计数与样本通过；摘要与耗时是证据，不是门。
      return `${model.file} ${model.bytes}B ${JANAI_MODEL_SHA256.slice(0, 12)}… 3x176x176→3x352x352, ` +
        `${result.tileCount} tiles / ${result.inferenceCount} inferences (cache hits ${result.cacheHits}), ` +
        `page ${page.sha256.slice(0, 12)}…, ${JANAI_PROBES.length} blend samples within ±${JANAI_BLEND_TOLERANCE}, ` +
        `provider ${janai.provider}, ${Math.round(janai.budget.elapsedNanoseconds / 1e6)} ms`;
    }, 60_000);
  }
  // Full 走的是生产桥（status + enhanceMangaJaNaiFull），不是模拟器钩子：权重没放好就
  // 连记录都不发，基线原样成立；放好了就多一条，失败时如实报错，绝不算通过。
  if (fullModel) {
    await check('MangaJaNai Full enhances the 48×48 fixture page through the production bridge and holds the blend samples', async () => {
      const { probeNativeMangaJaNaiFull } = await import('./nativeMangaJaNaiFullProbe');
      // 作业目录由本次 nonce 派生（两次 16 位十六进制 → 32 位 UUID 形状），泄漏也能追溯；
      // 探针只写自己的 input.argb / output.argb，并在 finally 里删掉。
      const hex = nonce + nonce;
      const jobId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
      return await probeNativeMangaJaNaiFull(platform.fs, { jobId });
    }, 180_000); // 67 MB of FP32 weights: session creation alone is slow on a first simulator run.
  }
  await check('Background URLSession publishes and releases the original binary download', async () => {
    const { NativeBackgroundDownloads } = await import('./nativeBackgroundDownloads');
    const { BUBBLE_MODEL } = await import('@core/mangatranslate/modelManager');
    const background = new NativeBackgroundDownloads(), key = prefix + '-background';
    try {
      const result = await background.consume(key, 'fixture', {
        url: BUBBLE_MODEL.urls.find((url) => url.startsWith('https://raw.githubusercontent.com/'))!,
        method: 'GET', timeoutMs: 45_000, headers: { 'Accept-Encoding': 'identity' },
      }, () => {}, async (response) => {
        assert(response.status === 200 && response.size >= BUBBLE_MODEL.minBytes, 'Unexpected background response');
        assert(await background.restorable(key), 'Completed background response was not durable');
        const data = new Uint8Array(response.size); let offset = 0;
        for await (const chunk of response.chunks) { data.set(chunk, offset); offset += chunk.length; }
        assert(offset === data.length, 'Background binary response is incomplete');
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (byte) => byte.toString(16).padStart(2, '0')).join('');
        assert(hash === BUBBLE_MODEL.sha256, 'Background binary changed bytes');
        return true;
      });
      assert(result?.value, 'Native background session failed to complete');
      assert(!await background.restorable(key), 'Background result was not released');
    } finally { await background.discard(key); }
  }, 60_000);
  await check('Native HTTP preserves bytes, bounds chunks and cancels real sockets', async () => {
    const { probeNativeHttp } = await import('./nativeHttpProbe'); await probeNativeHttp(platform);
  }, 40_000);
  await check('PDFKit renders actual PDF bytes to a readable JPEG', async () => {
    const path = `${prefix}/input.pdf`; let pages: string[] = [];
    try {
      await platform.fs.writeFile(path, onePagePdf());
      const documents = registerPlugin<{ renderPdf(value: { path: string }): Promise<{ pages: string[] }> }>('ReaderDocuments');
      pages = (await documents.renderPdf({ path })).pages; assert(pages.length === 1, 'Expected one PDF page');
      const jpeg = await platform.fs.readFile(pages[0]!); assert(jpeg.length > 100 && jpeg[0] === 255 && jpeg[1] === 216, 'PDF page is not JPEG data');
    } finally { for (const page of pages) await platform.fs.delete(page); await platform.fs.delete(path); }
  });
  await check('Native God Moment keeps an editable cover in Documents and SQLite', async () => {
    const { GodMomentRepository } = await import('@core/god/godMomentRepository');
    const { DEFAULT_CROP_PARAMS, cropParamsToTag } = await import('@core/god/godTypes');
    const { applyCropWeb, composeGodCoverWeb } = await import('@platform/web/webGodCoverComposer');
    const { writeGodCover, resolveGodCoverUrl, releaseGodCoverUrl, removeOwnedGodCover } = await import('@platform/godCoverStorage');
    const canvas = document.createElement('canvas');
    canvas.width = 48; canvas.height = 72;
    const context = canvas.getContext('2d'); assert(context, 'Missing WKWebView Canvas 2D');
    context.fillStyle = '#D33A35'; context.fillRect(0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    assert(image, 'Native God cover source failed');
    const crop = await applyCropWeb(image, DEFAULT_CROP_PARAMS); assert(crop, 'Native cover crop failed');
    const poster = await composeGodCoverWeb(crop); assert(poster, 'Native cover composition failed');
    const path = await writeGodCover(poster), bookId = `${prefix}::comic`, chapterId = '1';
    const repo = new GodMomentRepository(platform.db);
    let url: string | null = null;
    try {
      const now = Date.now();
      await repo.upsert({ id: 0, bookId, chapterId, bookTitle: 'God Moment acceptance', chapterTitle: 'One',
        chapterNumber: 1, title: '', titleIsCustom: false, rating: 5, note: 'native persistence', contentType: 'comic',
        coverPath: path, coverSource: 'page|0|', cropParams: cropParamsToTag(DEFAULT_CROP_PARAMS), createdAt: now, updatedAt: now });
      const saved = await new GodMomentRepository(platform.db).readChapter(bookId, chapterId);
      assert(saved?.coverPath === path && saved.note === 'native persistence', 'Native SQLite lost the God Moment');
      url = await resolveGodCoverUrl(saved.coverPath); assert(url, 'Native saved cover failed to resolve');
      const posterImage = new Image(); posterImage.src = url; await posterImage.decode();
      assert(posterImage.naturalWidth === 900 && posterImage.naturalHeight === 1200, 'Native God cover dimensions changed');
    } finally {
      releaseGodCoverUrl(url);
      await repo.deleteForChapter(bookId, chapterId);
      await removeOwnedGodCover(path);
    }
  });
  await check('Native reading decodes privately synthesized audio clips from app-private bytes', async () => {
    const { probeNativeSpeechClip } = await import('./nativeSpeechClipProbe');
    // 私有路径 → 同一份 FS 的字节 → blob → WKWebView 解码；起播只在宿主放行时才算「已证」。
    const result = await probeNativeSpeechClip(platform.fs, nonce);
    assert(result.playback === 'playback verified' || result.playback === 'decode-only', `无法识别的验收结论：${result.playback}`);
    assert(result.detail.includes('解自私有字节') && result.detail.includes('租约全部回收'), result.detail);
    return result.detail;
  }, 40_000);
  await check('Native speech voices, speak, pause, resume and stop settle', async () => {
    const voices = await platform.tts.getVoices(); assert(voices.length > 0 && voices.every((voice) => voice.identifier && voice.language), 'No valid native speech voices');
    const speaking = platform.tts.speak('Ciallo native speech acceptance test.', { lang: 'en-US' });
    try { await new Promise((resolve) => setTimeout(resolve, 300)); await platform.tts.pause(); await platform.tts.resume(); } finally { await platform.tts.stop(); }
    await speaking;
    const { probeSystemSpeechClip } = await import('./nativeSpeechClipProbe');
    return probeSystemSpeechClip(platform.fs, platform.tts);
  }, 120_000); // A fresh simulator may need to initialize the system voice database.
  await check('Native storage and screen-awake bridge', async () => {
    const stats = await platform.storageStats.volumeStats(); assert(stats.totalBytes > 0 && stats.freeBytes >= 0, 'Invalid native volume capacity');
    try { await platform.screenAwake.setEnabled(true); } finally { await platform.screenAwake.setEnabled(false); }
    assert((await platform.appInfo.versionName()).length > 0, 'Missing app version');
  });
  await check('Native reader imports TXT and reopens its chapter and reading position', async () => {
    const { probeNativeReading } = await import('./nativeReadingProbe');
    await probeNativeReading(platform.fs, nonce);
  });
  await check('Native 3D shelf cover snapshot survives the private blob being revoked', async () => {
    const { probeNativeShelfCover } = await import('./nativeShelfCoverProbe');
    await probeNativeShelfCover(platform.fs, platform.http, nonce);
  }, 30_000);
  await check('Native comic source persists, reloads, and runs in the restricted worker', async () => {
    const [{ probeNativeComicSource }, { getLibraryRuntime }] = await Promise.all([
      import('./nativeComicSourceProbe'), import('@core/library/libraryRuntime'),
    ]);
    const manager = getLibraryRuntime()?.sourceManager;
    assert(manager, 'No running source manager');
    await probeNativeComicSource(manager, platform.http, nonce);
  }, 45_000);
  await check('Native mutual TLS device-transfer identities and streamed loopback', async () => {
    const transfer = registerPlugin<{ selfTest(): Promise<{ detail: string }> }>('ReaderTransfer');
    const result = await transfer.selfTest(); assert(result.detail.includes('streamed bytes verified'), result.detail);
  }, 40_000);
  await check('Native file-provider archive copy is bounded, cancellable and isolated', async () => {
    const documents = registerPlugin<{ transferFileSelfTest(): Promise<{ detail: string }> }>('ReaderDocuments');
    const result = await documents.transferFileSelfTest(); assert(result.detail.includes('symlink rejection verified'), result.detail);
  }, 40_000);
  await check('Native streamed ZIP imports Android and preserves archive bytes', async () => {
    const fixture = await platform.http.request({ url: '/native-fixtures/transfer-deflated.zip', method: 'GET', timeoutMs: 10_000 });
    assert(fixture.status === 200, 'Missing actual JDK ZIP fixture');
    const archive = registerPlugin<{ selfTest(options: { data: string }): Promise<{ detail: string }> }>('ReaderTransferArchive');
    const result = await archive.selfTest({ data: bytesToBase64(fixture.body) }); assert(result.detail.includes('roundtrip verified'), result.detail);
  }, 40_000);
  await check('Native import journal snapshots and isolated SQLite rollback', async () => {
    const archive = registerPlugin<{ journalSelfTest(): Promise<{ detail: string }> }>('ReaderTransferArchive');
    const result = await archive.journalSelfTest(); assert(result.detail.includes('symlink rejection verified'), result.detail);
    const transaction = platform.db.transaction; assert(transaction, 'Managed SQLite transaction not installed');
    const table = `ci_tx_${nonce}`;
    try {
      await transaction(async (tx) => { await tx.execute(`CREATE TEMP TABLE "${table}" (id INTEGER PRIMARY KEY,value TEXT NOT NULL)`); await tx.execute(`INSERT INTO "${table}" VALUES (1,?)`, ['committed']); });
      let rolledBack = false;
      try { await transaction(async (tx) => { await tx.execute(`INSERT INTO "${table}" VALUES (2,?)`, ['must roll back']); throw new Error('intentional rollback'); }); }
      catch (error) { assert(error instanceof Error && error.message === 'intentional rollback', String(error)); rolledBack = true; }
      const rows = await platform.db.query<{ id: number; value: string }>(`SELECT id,value FROM "${table}" ORDER BY id`);
      assert(rolledBack && rows.length === 1 && rows[0]!.value === 'committed', 'Native SQLite rollback exposed uncommitted data');
    } finally { await platform.db.execute(`DROP TABLE IF EXISTS "${table}"`); }
  }, 40_000);
  await check('Native keyword dictionary loads bundled aliases independently of the bookshelf', async () => {
    const [{ KeywordDictionary }, { CapacitorSqliteDatabase }] = await Promise.all([
      import('@core/source/keyword/keywordDictionary'), import('./capacitorDb'),
    ]);
    const db = new CapacitorSqliteDatabase(false);
    const dictionary = new KeywordDictionary(db, {
      async readAsset(name) {
        const response = await platform.http.request({ url: `/keyword/${name}`, timeoutMs: 10_000 });
        assert(response.status === 200, `Missing bundled keyword asset ${name}`);
        return response.body;
      },
      settings: { get: async () => null, set: async () => {} },
    });
    try {
      const concepts = await dictionary.find('macross');
      assert(concepts.some((concept) => concept.names.some(({ text }) => text === '超时空要塞')), 'Bundled dictionary lookup failed');
      const tables = await platform.db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE name IN ('books','aliases')");
      assert(tables.length === 1 && tables[0]?.name === 'books', 'Dictionary schema leaked into the bookshelf database');
    } finally { await db.close(); }
  }, 40_000);
  await check('Native custom poster and wallpaper persist as private files and settings', async () => {
    const [{ replaceVisualAsset, clearVisualAsset }, { SettingsRepository }] = await Promise.all([
      import('@ui/lib/appVisualAssets'), import('@core/settings/settingsRepository'),
    ]);
    const settings = new SettingsRepository(platform.db);
    const fixture = await platform.http.request({ url: '/splash/splash_ciallo_logo.png', timeoutMs: 10_000 });
    assert(fixture.status === 200, 'Bundled poster fixture is missing');
    const file = new File([fixture.body as Uint8Array<ArrayBuffer>], 'portrait.png', { type: 'image/png' });
    const posterKey = 'custom_splash_poster_uri', wallpaperKey = 'custom_app_background_uri';
    assert(!await settings.getString(posterKey, '') && !await settings.getString(wallpaperKey, ''), 'Native visual fixture expects an empty initial profile');
    let poster = '', wallpaper = '';
    try {
      await replaceVisualAsset('poster', file);
      await replaceVisualAsset('wallpaper', file);
      [poster, wallpaper] = await Promise.all([settings.getString(posterKey, ''), settings.getString(wallpaperKey, '')]);
      assert(poster.startsWith('custom_poster_') && wallpaper.startsWith('custom_app_bg_') && poster !== wallpaper &&
        await settings.getInt('app_background_mode', 0) === 1, 'Image settings did not point to private durable files');
      const [posterBytes, wallpaperBytes] = await Promise.all([platform.fs.readFile(poster), platform.fs.readFile(wallpaper)]);
      assert([posterBytes, wallpaperBytes].every((bytes) => bytes.length === fixture.body.length &&
        bytes.every((value, i) => value === fixture.body[i])), 'Image bytes did not round-trip from private storage');
    } finally {
      await clearVisualAsset('poster');
      await clearVisualAsset('wallpaper');
    }
    assert(poster && wallpaper && !await platform.fs.exists(poster) && !await platform.fs.exists(wallpaper), 'Old private images were retained after clearing');
  }, 30_000);
  await check('Native whole archive import remaps ids and rolls back SQLite and reader preferences', async () => {
    const { probeNativeArchiveImport } = await import('./archiveImportProbe'); await probeNativeArchiveImport(nonce);
  }, 60_000);
  const keys = ['bilimanga', 'vomic', 'pufei', 'aimanhua', 'nineteen', 'xipi'];
  const paths = ['js_safety/acorn.js', 'js_safety/instrument.js', 'venera/_venera_.js', 'venera/comic_metadata.js', 'venera/discover_bridge.js', ...keys.map((key) => `js_extra/${key}.js`)];
  const assets = Object.fromEntries(await Promise.all(paths.map(async (path) => { const response = await platform.http.request({ url: `/${path}`, method: 'GET' }); assert(response.status === 200, `Missing asset ${path}`); return [path, new TextDecoder().decode(response.body)]; })));
  for (const key of keys) await check(`Native Worker original source: ${key}`, async () => {
    const prefsKey = `${prefix}.worker.${key}`, prefs = new EnginePreferences(platform.secure, prefsKey);
    const engine = new SourceWorkerEngine(platform, { sourceKey: key, script: assets[`js_extra/${key}.js`]!, runtimeJs: assets['venera/_venera_.js']!, assets, insecureTls: false }, prefs, async () => { throw new Error('Unexpected interactive prompt'); });
    engine.setInitializationCode('globalThis.cialloInitializationProbe = 41');
    try {
      const raw = await engine.call(`({html:new HtmlDocument('<p>漫画 &amp; 小说</p>').querySelector('p').text, hash:Convert.hexEncode(Convert.md5(Convert.encodeUtf8('abc'))), charset:Convert.decodeGbk(Convert.encodeGbk('中文')), storage:(src.saveData('acceptance','持久化'),src.loadData('acceptance')), isolated:typeof document==='undefined' && typeof postMessage==='undefined' && typeof fetch==='undefined', search:typeof src.search?.load})`);
      const result = JSON.parse(raw ?? '{}') as { ok?: boolean; error?: string; data?: Record<string, unknown> };
      assert(result.ok && result.data, result.error ?? 'Worker failed'); assert(result.data.html === '漫画 & 小说' && result.data.charset === '中文' && result.data.hash === '900150983cd24fb0d6963f7d28e17f72' && result.data.storage === '持久化' && result.data.isolated === true && result.data.search === 'function', `Worker capabilities failed: ${raw}`);
      const stored = await platform.secure.get(prefsKey); assert(stored?.includes('持久化'), 'Worker storage was not committed');
      const catalog = JSON.parse(await engine.call(`(() => { ${assets['venera/discover_bridge.js']}; return __cialloDiscover(src,{catalogOnly:true,resolveDynamic:false}); })()`) ?? '{}') as { ok?: boolean; data?: { feeds?: unknown; categories?: unknown } };
      assert(catalog.ok && Array.isArray(catalog.data?.feeds) && Array.isArray(catalog.data?.categories), 'Native discovery bridge failed');
      if (key === 'bilimanga') {
        engine.dispose(); const restored = JSON.parse(await engine.call('globalThis.cialloInitializationProbe') ?? '{}') as { ok?: boolean; data?: number };
        assert(restored.ok && restored.data === 41, 'Native Worker initialization was not replayed after disposal');
      }
    } finally { engine.dispose(); await prefs.flush(); await platform.secure.remove(prefsKey); }
  });
  // 只有全部探针都产出了记录（通过或失败）才发布终态；中途抛错就永远不发布 complete。
  const names = checks.map((item) => item.name), duplicates = names.filter((name, index) => names.indexOf(name) !== index);
  assert(checks.length === expected, `Produced ${checks.length} native capability records, expected ${expected}`);
  assert(duplicates.length === 0, `Duplicate native capability records: ${duplicates.join(', ')}`);
  await publish(true);
  // 误放的权重是一个终态事实：文件在、摘要不是 pin。它既没有让 expected 增长（不能声称
  // 有这个模型），也不能让整轮算通过 —— 否则「staged 了但放错文件」会表现成一切正常。
  if (stagedModel === 'mismatched') {
    throw new Error(`Native capabilities: MangaJaNai weights at ${JANAI_MODEL_PATH} are not the pinned asset `
      + `(expected sha256 ${JANAI_MODEL_SHA256}); the span-mobile probe was not run`);
  }
  const failed = checks.filter((item) => !item.passed);
  if (failed.length) throw new Error(`Native capabilities: ${failed.map((item) => `${item.name}: ${item.detail}`).join(' / ')}`);
}
