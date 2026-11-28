/**
 * downloadedCoverParity.test.ts —— `library/DownloadedCover.kt`（Android 1.6.8，74 行）。
 *
 * 三条语义，每条都只在特定数据上才出问题：
 *   ① `originalUrl` 只去 MangaDex 的 `.256.jpg` / `.512.jpg` 后缀，别站原样返回；
 *   ② `width()` = `min(outWidth, outHeight * 7 / 10)`（竖版裁切里真正可用的宽度）；
 *   ③ 只有**严格更宽**才采纳（`if (width(bounds) > existing) return bytes`），
 *      并且 `ixdzs8` / `wenku8_library` 两站必须带 `Referer`（否则图床 403）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  COVER_CROP_DENOMINATOR,
  COVER_CROP_NUMERATOR,
  DOWNLOADED_COVER_MAX_BYTES,
  DOWNLOADED_COVER_REFERERS,
  DOWNLOADED_COVER_REQUEST_TIMEOUT_MS,
  DOWNLOADED_COVER_TIMEOUT_MS,
  MANGADEX_COVER_HOST,
  MANGADEX_COVER_PATH_PREFIX,
  MANGADEX_COVER_SUFFIXES,
  downloadedCoverCandidates,
  downloadedCoverHeaders,
  downloadedCoverIsBetter,
  downloadedCoverWidth,
  originalUrl,
} from '@core/library/downloadedCover';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/DownloadedCover.kt'),
  'utf8',
);

describe('DownloadedCover.kt：originalUrl 只认 MangaDex 缩放后缀', () => {
  it('L23-30 的三道判定逐字', () => {
    expect(KT).toContain('internal object DownloadedCover {');
    expect(KT).toContain('if (url.host != "uploads.mangadex.org" || !path.startsWith("/covers/")) return cover');
    expect(KT).toContain('val suffix = listOf(".256.jpg", ".512.jpg").firstOrNull(path::endsWith) ?: return cover');
    expect(KT).toContain('return url.newBuilder().encodedPath(path.removeSuffix(suffix)).build().toString()');
  });

  it('MangaDex 的 .256 / .512 去掉后缀，其余原样', () => {
    expect(MANGADEX_COVER_HOST).toBe('uploads.mangadex.org');
    expect(MANGADEX_COVER_PATH_PREFIX).toBe('/covers/');
    expect([...MANGADEX_COVER_SUFFIXES]).toEqual(['.256.jpg', '.512.jpg']);

    expect(originalUrl('https://uploads.mangadex.org/covers/abc/def.256.jpg')).toBe(
      'https://uploads.mangadex.org/covers/abc/def',
    );
    expect(originalUrl('https://uploads.mangadex.org/covers/abc/def.512.jpg')).toBe(
      'https://uploads.mangadex.org/covers/abc/def',
    );
    // 不是这两个后缀 → 原样（`.1024.jpg` 不在名单里）
    expect(originalUrl('https://uploads.mangadex.org/covers/abc/def.1024.jpg')).toBe(
      'https://uploads.mangadex.org/covers/abc/def.1024.jpg',
    );
    // 别的 host → 原样
    expect(originalUrl('https://cdn.example.org/covers/abc/def.256.jpg')).toBe(
      'https://cdn.example.org/covers/abc/def.256.jpg',
    );
    // 同 host 但路径不在 /covers/ 下 → 原样
    expect(originalUrl('https://uploads.mangadex.org/x/def.256.jpg')).toBe(
      'https://uploads.mangadex.org/x/def.256.jpg',
    );
    // 非法 URL → 原样（Kotlin 的 toHttpUrlOrNull 返回 null）
    expect(originalUrl('not a url')).toBe('not a url');
  });

  it('候选顺序是 `listOf(original, url).distinct()`（L39）', () => {
    expect(KT).toContain('for (candidate in listOf(original, url.toString()).distinct()) {');
    expect(downloadedCoverCandidates('https://uploads.mangadex.org/covers/a/b.512.jpg')).toEqual([
      'https://uploads.mangadex.org/covers/a/b',
      'https://uploads.mangadex.org/covers/a/b.512.jpg',
    ]);
    // 去后缀后与原样相同 → 只留一个候选
    expect(downloadedCoverCandidates('https://cdn.example.org/a.jpg')).toEqual(['https://cdn.example.org/a.jpg']);
  });
});

describe('DownloadedCover.kt：width() 是竖版裁切里可用的宽度', () => {
  it('L17-18 `minOf(outWidth, outHeight * 7 / 10).coerceAtLeast(0)`', () => {
    expect(KT).toContain('minOf(options.outWidth, options.outHeight * 7 / 10).coerceAtLeast(0)');
    expect(COVER_CROP_NUMERATOR).toBe(7);
    expect(COVER_CROP_DENOMINATOR).toBe(10);

    // 高瘦图：高度决定可用宽度（800 * 0.7 = 560 < 1200）
    expect(downloadedCoverWidth(1200, 800)).toBe(560);
    // 宽扁图：宽度更小
    expect(downloadedCoverWidth(300, 900)).toBe(300);
    // 方图：0.7 * 边
    expect(downloadedCoverWidth(1000, 1000)).toBe(700);
    // 未解码 / 非法尺寸 → 0（coerceAtLeast(0)）
    expect(downloadedCoverWidth(0, 0)).toBe(0);
    expect(downloadedCoverWidth(-5, -5)).toBe(0);
  });
});

describe('DownloadedCover.kt：请求预算与站点 Referer', () => {
  it('L40 5 秒总超时 / L57 4 秒单请求 / L63 12 MiB 上限', () => {
    expect(KT).toContain('return withTimeoutOrNull(5_000) {');
    expect(KT).toContain('timeout().timeout(4, java.util.concurrent.TimeUnit.SECONDS)');
    expect(KT).toContain('readImportBytes(12 * 1024 * 1024)');
    expect(DOWNLOADED_COVER_TIMEOUT_MS).toBe(5000);
    expect(DOWNLOADED_COVER_REQUEST_TIMEOUT_MS).toBe(4000);
    expect(DOWNLOADED_COVER_MAX_BYTES).toBe(12 * 1024 * 1024);
  });

  it('L45-49 只有 ixdzs8 / wenku8_library 需要 Referer', () => {
    expect(KT).toContain('"ixdzs8" -> mapOf("Referer" to "https://ixdzs8.com/")');
    expect(KT).toContain('"wenku8_library" -> mapOf("Referer" to "https://wenku8.ywy.moe/")');
    expect(DOWNLOADED_COVER_REFERERS['ixdzs8']).toBe('https://ixdzs8.com/');
    expect(DOWNLOADED_COVER_REFERERS['wenku8_library']).toBe('https://wenku8.ywy.moe/');
    // 调用方给了头就用调用方的（`ifEmpty` 只在空表时才回落到站点默认）
    expect(downloadedCoverHeaders('ixdzs8', { Cookie: 'a=1' })).toEqual({ Cookie: 'a=1' });
    expect(downloadedCoverHeaders('ixdzs8', null)).toEqual({ Referer: 'https://ixdzs8.com/' });
    expect(downloadedCoverHeaders('ixdzs8', {})).toEqual({ Referer: 'https://ixdzs8.com/' });
    expect(downloadedCoverHeaders('mangadex', null)).toEqual({});
  });

  it('L68 只有严格更宽才采纳（`>` 不是 `>=`）', () => {
    expect(KT).toContain('if (width(bounds) > existing) return@withTimeoutOrNull bytes');
    expect(downloadedCoverIsBetter(0, 1)).toBe(true);
    expect(downloadedCoverIsBetter(320, 560)).toBe(true);
    // 同宽不换（否则每次下载都会白白多一次网络请求且结果不变）
    expect(downloadedCoverIsBetter(560, 560)).toBe(false);
    expect(downloadedCoverIsBetter(560, 320)).toBe(false);
  });

  it('L70-73 异常被吞掉 —— 取不到更好的封面不打断下载', () => {
    expect(KT).toContain('} catch (e: CancellationException) {');
    expect(KT).toContain('// A missing or unreadable remote cover does not interrupt the download.');
    expect(KT).toContain('null');
  });
});
