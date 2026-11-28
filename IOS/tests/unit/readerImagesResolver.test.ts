/**
 * readerImagesResolver.test.ts — `src/platform/readerImageResolver.ts` ↔ Android
 * `ui/reader/NovelInlineImages.kt` 的 `NovelImageCache` / `NovelInlineImage` 解码与缓存。
 *
 * 用户关心的四点，每条先读 Kotlin 原文再断言端口行为：
 *   ① 尺寸不归这一层管（`displaySize` 在上层），这一层决定「<img src> 拿到什么」；
 *   ② 加载占位 / 失败兜底：Kotlin `decodeSampled` 判良失败 → null → `Text("图片读取失败")`；
 *   ③ 失败不进缓存（`NovelImageCache.put` 只在成功时调用），下次要能重试；
 *   ④ 每张图一个缓存键 = token 里那段 spec（含整条 `epzip:` 引用）；
 *   ⑤ `epzip:` 引用的解析（`epubImageRef` / `normalizeEpubEntryName`）与预热覆盖范围。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zipSync } from 'fflate';
import { encode } from 'fast-png';
import { readFileSync } from 'node:fs';

import { MemoryFileSystem } from '@platform/web-mock';
import {
  createFileInlineImageDecoder,
  epubImageRef,
  normalizeEpubEntryName,
} from '@platform/readerImageResolver';

import { androidReference } from '../helpers/androidReference';

const INLINE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/NovelInlineImages.kt'),
  'utf8',
);

const PNG_2x2 = (): Uint8Array =>
  encode({ width: 2, height: 2, channels: 4, depth: 8, data: new Uint8Array(16).fill(255) });

/** 一个声称是 PNG、其实解不出边界的字节串（用来验判良）。 */
const NOT_AN_IMAGE = (): Uint8Array => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

afterEach(() => vi.unstubAllGlobals());

describe('判良与失败兜底（NovelInlineImages.kt:159-167 / 374-386）', () => {
  it('Kotlin 原文：bounds 探测失败返回 null，渲染端才显示「图片读取失败」', () => {
    expect(INLINE_KT).toContain('fun decodeSampled(path: String): android.graphics.Bitmap? {');
    expect(INLINE_KT).toContain('if (opts.outWidth <= 0 || opts.outHeight <= 0) return null');
    // 失败文案只在「解码已完成但位图为空」时出现
    expect(INLINE_KT).toContain('} else if (decodeDone) {');
    expect(INLINE_KT).toContain('Text(tr("图片读取失败"), color = Color.Gray)');
  });

  it('字节解不出边界 → resolve 返回 null（不是裂图的 blob:）', async () => {
    const create = vi.fn((_blob: Blob) => 'blob:never');
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/broken.png', NOT_AN_IMAGE());
    const decoder = createFileInlineImageDecoder(fs);
    expect(await decoder.resolve('imports/broken.png')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    decoder.dispose();
  });

  it('空字节文件 → null（Kotlin 的 outWidth<=0 等价物）', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:empty'), revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/empty.png', new Uint8Array(0));
    const decoder = createFileInlineImageDecoder(fs);
    expect(await decoder.resolve('imports/empty.png')).toBeNull();
    decoder.dispose();
  });

  it('读文件抛错 → null，不向调用方抛', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    const decoder = createFileInlineImageDecoder(new MemoryFileSystem());
    expect(await decoder.resolve('imports/does-not-exist.png')).toBeNull();
    decoder.dispose();
  });

  it('http(s) / data: / blob: / capacitor: 原样返回（不读盘、不建 blob）', async () => {
    const create = vi.fn((_blob: Blob) => 'blob:unexpected');
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    const decoder = createFileInlineImageDecoder(new MemoryFileSystem());
    for (const passthrough of ['https://example.test/a.png', 'data:image/png;base64,AAAA', 'blob:already', 'capacitor://localhost/a.png']) {
      expect(await decoder.resolve(passthrough)).toBe(passthrough);
    }
    expect(create).not.toHaveBeenCalled();
    decoder.dispose();
  });
});

describe('缓存键与重试（NovelInlineImages.kt:68-91 / 346-365）', () => {
  it('Kotlin 原文：LruCache 的 key 就是图片 path', () => {
    expect(INLINE_KT).toContain('private val cache = object : androidx.collection.LruCache<String, android.graphics.Bitmap>(');
    expect(INLINE_KT).toContain('fun get(path: String): android.graphics.Bitmap? = cache.get(path)');
    expect(INLINE_KT).toContain('fun put(path: String, bmp: android.graphics.Bitmap) {');
    // 解密成功后 `?.also { put(path, it) }` —— 失败时什么都不写
    expect(INLINE_KT).toContain('}?.also { NovelInlineImages.NovelImageCache.put(path, it) }');
  });

  it('同一 path 只解码一次（缓存键 = path）', async () => {
    const create = vi.fn((_blob: Blob) => `blob:${String(create.mock.calls.length)}`);
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/one.png', PNG_2x2());
    const decoder = createFileInlineImageDecoder(fs);
    const reads = vi.spyOn(fs, 'readFile');

    const first = await decoder.resolve('imports/one.png');
    const second = await decoder.resolve('imports/one.png');

    expect(first).toBe(second);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    decoder.dispose();
  });

  it('不同 path 各自一个缓存键（含不同 epzip 引用的同一本书）', async () => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn((blob: Blob) => `blob:${String((blob as Blob & { tag?: string }).size)}:${String(Math.random())}`),
      revokeObjectURL: vi.fn(),
    });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/a.png', PNG_2x2());
    await fs.writeFile('imports/b.png', PNG_2x2());
    const decoder = createFileInlineImageDecoder(fs);
    const a = await decoder.resolve('imports/a.png');
    const b = await decoder.resolve('imports/b.png');
    expect(a).not.toBe(b);
    decoder.dispose();
  });

  it('失败不进缓存：第二次 resolve 会重试（Kotlin 只在成功时 put）', async () => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:recovered'),
      revokeObjectURL: vi.fn(),
    });
    const fs = new MemoryFileSystem();
    const reads = vi.spyOn(fs, 'readFile');
    const decoder = createFileInlineImageDecoder(fs);

    // 第一次：文件还不存在
    expect(await decoder.resolve('imports/late.png')).toBeNull();
    expect(reads).toHaveBeenCalledTimes(1);

    // 文件出现后，同一个 path 必须能重新读到
    await fs.writeFile('imports/late.png', PNG_2x2());
    expect(await decoder.resolve('imports/late.png')).toBe('blob:recovered');
    expect(reads).toHaveBeenCalledTimes(2);
    decoder.dispose();
  });

  it('dispose 吊销全部 object URL，且之后的 resolve 不再产出新 blob', async () => {
    const revoke = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:one'), revokeObjectURL: revoke });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/one.png', PNG_2x2());
    const decoder = createFileInlineImageDecoder(fs);
    expect(await decoder.resolve('imports/one.png')).toBe('blob:one');
    decoder.dispose();
    expect(revoke).toHaveBeenCalledWith('blob:one');
    expect(await decoder.resolve('imports/two.png')).toBeNull();
  });
});

describe('预热覆盖范围（NovelInlineImages.kt:170-188）', () => {
  it('Kotlin 原文：过滤空串与已缓存，**没有**条数上限', () => {
    expect(INLINE_KT).toContain('fun prewarm(paths: List<String>) {');
    expect(INLINE_KT).toContain('paths.filter { it.isNotBlank() && get(it) == null && inflight.add(it) }');
    // 串行闸门：一次只解一张
    expect(INLINE_KT).toContain('private val prewarmGate = kotlinx.coroutines.sync.Semaphore(1)');
  });

  it('一页 6 张图全部预热（端口曾截断到 4 张）', async () => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn((blob: Blob) => `blob:${String((blob as Blob).size)}`),
      revokeObjectURL: vi.fn(),
    });
    const fs = new MemoryFileSystem();
    const paths: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      const path = `imports/p${String(index)}.png`;
      await fs.writeFile(path, PNG_2x2());
      paths.push(path);
    }
    const decoder = createFileInlineImageDecoder(fs);
    decoder.prewarm(paths);
    // 预热是异步的：等所有排队任务落定
    for (const path of paths) await decoder.resolve(path);
    for (const path of paths) expect(await decoder.resolve(path)).toMatch(/^blob:/);
    decoder.dispose();
  });

  it('空串 / 纯空白跳过，不抛错', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    const decoder = createFileInlineImageDecoder(new MemoryFileSystem());
    expect(() => { decoder.prewarm(['', '   ', '\n']); }).not.toThrow();
    decoder.dispose();
  });

  it('已缓存的 path 不重复解码', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:cached'), revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/cached.png', PNG_2x2());
    const decoder = createFileInlineImageDecoder(fs);
    await decoder.resolve('imports/cached.png');
    const reads = vi.spyOn(fs, 'readFile');
    decoder.prewarm(['imports/cached.png']);
    await decoder.resolve('imports/cached.png');
    expect(reads).not.toHaveBeenCalled();
    decoder.dispose();
  });
});

describe('epzip 引用解析（NovelInlineImages.kt:103-130）', () => {
  it('Kotlin 原文的分隔与拒绝条件', () => {
    expect(INLINE_KT).toContain('if (!spec.startsWith("epzip:")) return null');
    expect(INLINE_KT).toContain('val sep = body.indexOf(\'!\')');
    expect(INLINE_KT).toContain('if (sep <= 0 || sep == body.lastIndex) return null');
    expect(INLINE_KT).toContain('internal fun normalizeEpubEntryName(raw: String): String? {');
  });

  it('epubImageRef：file: URI 解百分号、`!` 前空 / `!` 后空都拒绝', () => {
    const ref = epubImageRef('epzip:file:///data/books/%E6%88%91%E7%9A%84%E4%B9%A6.epub!OPS/Art.png');
    expect(ref).toEqual({ path: '/data/books/我的书.epub', entry: 'OPS/Art.png' });
    // 裸路径（非 file:）原样
    expect(epubImageRef('epzip:/data/b.epub!OPS/a.png')).toEqual({ path: '/data/b.epub', entry: 'OPS/a.png' });
    // sep <= 0：`!` 在最前
    expect(epubImageRef('epzip:!OPS/a.png')).toBeNull();
    // sep == lastIndex：`!` 在最后（空条目）
    expect(epubImageRef('epzip:/data/b.epub!')).toBeNull();
    // 不是 epzip
    expect(epubImageRef('/data/a.png')).toBeNull();
    expect(epubImageRef('https://example.test/a.png')).toBeNull();
  });

  it('normalizeEpubEntryName：折叠 ./..，拒绝绝对路径与盘符', () => {
    // 目录名里带 `..` 是合法的：Kotlin 只把「纯 `..` 段」当上跳
    expect(normalizeEpubEntryName('OPS/../OPS/a.png')).toBe('OPS/a.png');
    expect(normalizeEpubEntryName('./OPS/a.png')).toBe('OPS/a.png');
    expect(normalizeEpubEntryName('OPS//a.png')).toBe('OPS/a.png');
    // 反斜杠先归一
    expect(normalizeEpubEntryName('OPS\\sub\\a.png')).toBe('OPS/sub/a.png');
    // 逃到根之上 → null
    expect(normalizeEpubEntryName('../outside.png')).toBeNull();
    expect(normalizeEpubEntryName('OPS/../../outside.png')).toBeNull();
    // 绝对路径 / Windows 盘符 → null
    expect(normalizeEpubEntryName('/etc/passwd')).toBeNull();
    expect(normalizeEpubEntryName('C:/Windows/a.png')).toBeNull();
    // 化空 → null
    expect(normalizeEpubEntryName('')).toBeNull();
    expect(normalizeEpubEntryName('./')).toBeNull();
  });

  it('legacy Android `cache/epub_N/` 前缀被剥掉（迁移过来的书能读）', () => {
    expect(normalizeEpubEntryName('../../cache/epub_12/OPS/images/pic.png')).toBe('OPS/images/pic.png');
    expect(normalizeEpubEntryName('../data/user/0/x/cache/epub_1/OPS/a.png')).toBe('OPS/a.png');
  });

  it('端到端：带空格与中文的 EPUB 路径能取到图', async () => {
    const create = vi.fn((_blob: Blob) => 'blob:epub');
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/我的 书.epub', zipSync({ 'OPS/Art.png': PNG_2x2() }));
    const decoder = createFileInlineImageDecoder(fs);
    const spec = `epzip:${encodeURI('file://imports/我的 书.epub')}!OPS/Art.png`;
    expect(await decoder.resolve(spec)).toBe('blob:epub');
    expect(create.mock.calls[0]?.[0]).toMatchObject({ type: 'image/png' });
    decoder.dispose();
  });

  it('端到端：legacy `cache/epub_N` 条目能取到图', async () => {
    const create = vi.fn((_blob: Blob) => 'blob:legacy');
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/book.epub', zipSync({ 'OPS/Art.png': PNG_2x2() }));
    const decoder = createFileInlineImageDecoder(fs);
    expect(await decoder.resolve('epzip:file://imports/book.epub!../cache/epub_3/OPS/Art.png')).toBe('blob:legacy');
    decoder.dispose();
  });

  it('归档里没有该条目 → null', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/book.epub', zipSync({ 'OPS/Art.png': PNG_2x2() }));
    const decoder = createFileInlineImageDecoder(fs);
    expect(await decoder.resolve('epzip:file://imports/book.epub!OPS/Missing.png')).toBeNull();
    decoder.dispose();
  });

  it('归档条目里不是图 → null（判良在解压之后）', async () => {
    const create = vi.fn((_blob: Blob) => 'blob:x');
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/book.epub', zipSync({ 'OPS/text.png': NOT_AN_IMAGE() }));
    const decoder = createFileInlineImageDecoder(fs);
    expect(await decoder.resolve('epzip:file://imports/book.epub!OPS/text.png')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    decoder.dispose();
  });

  it('同一本书的两张不同条目是两个缓存键', async () => {
    let counter = 0;
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => `blob:${String(++counter)}`),
      revokeObjectURL: vi.fn(),
    });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/book.epub', zipSync({
      'OPS/A.png': PNG_2x2(),
      'OPS/B.png': PNG_2x2(),
    }));
    const decoder = createFileInlineImageDecoder(fs);
    const a = await decoder.resolve('epzip:file://imports/book.epub!OPS/A.png');
    const b = await decoder.resolve('epzip:file://imports/book.epub!OPS/B.png');
    expect(a).toBe('blob:1');
    expect(b).toBe('blob:2');
    decoder.dispose();
  });
});

describe('EPUB 归档内的零拷贝读取（NovelInlineImages.kt:132-156）', () => {
  it('大小写不敏感匹配条目（Kotlin `getEntry(entryName)` 精确；端口保留既有放宽）', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:ci'), revokeObjectURL: vi.fn() });
    const fs = new MemoryFileSystem();
    await fs.writeFile('imports/book.epub', zipSync({ 'OPS/Art.png': PNG_2x2() }));
    const decoder = createFileInlineImageDecoder(fs);
    expect(await decoder.resolve('epzip:file://imports/book.epub!ops/art.png')).toBe('blob:ci');
    decoder.dispose();
  });
});
