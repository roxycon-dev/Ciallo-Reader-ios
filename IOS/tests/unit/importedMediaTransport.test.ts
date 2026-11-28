import { afterEach, describe, expect, it, vi } from 'vitest';
import { importedRuntimeKey, MEDIA_SCOPE_HEADER } from '@core/source/js/importedComicSources';
import {
  createImportedMediaReference,
  parseImportedMediaReference,
} from '@core/source/js/importedComicSourceNetwork';
import { JsImageProcessor } from '@core/source/js/jsImageProcessor';
import { FetchHttpClient } from '@platform/web-mock/fetchHttpClient';
import { requestSourceMedia } from '@platform/sourceMediaHttp';

const url = 'https://example.com/pages/1.jpg?token=1%2B2';
const scope = importedRuntimeKey('reader-a');

afterEach(() => {
  JsImageProcessor.clear();
  vi.restoreAllMocks();
});

describe('imported media keeps its transport and transform scope', () => {
  it('creates a reference that a plain image element cannot fetch as an HTTP URL', () => {
    const reference = createImportedMediaReference(scope, url)!;
    expect(new URL(reference).protocol).toBe('ciallo-imported-media:');
    expect(parseImportedMediaReference(reference)).toEqual({ scope, url });
    expect(createImportedMediaReference(scope, 'http://127.0.0.1/page.jpg')).toBeNull();
    expect(() => parseImportedMediaReference(`ciallo-imported-media:${scope}:%ff`)).toThrow();
  });

  it('requires the restricted native transport before passing out image bytes', async () => {
    const request = vi.fn(async () => ({ status: 200, body: new Uint8Array([1]), headers: {}, url }));
    const reference = createImportedMediaReference(scope, url)!;
    await requestSourceMedia({ request }, { url: reference, maxResponseBytes: 4096 });
    expect(request).toHaveBeenCalledWith({ url, restrictedSource: true, maxResponseBytes: 4096 });
    const fetch = vi.spyOn(globalThis, 'fetch');
    await expect(requestSourceMedia(new FetchHttpClient(), { url: reference })).rejects.toThrow('离线执行');
    await expect(new FetchHttpClient().request({ url, headers: { [MEDIA_SCOPE_HEADER]: scope } })).rejects.toThrow('离线执行');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('selects only the image transform registered for the reference owner', async () => {
    const transformImageBlocking = vi.fn(async () => new Uint8Array([2]));
    JsImageProcessor.register(url, { transformImageBlocking }, 'fixture', scope);
    const original = new Uint8Array([1]);
    const reference = createImportedMediaReference(scope, url)!;
    const differentSource = createImportedMediaReference(importedRuntimeKey('reader-b'), url)!;
    expect(JsImageProcessor.hasTransform(reference)).toBe(true);
    expect(JsImageProcessor.hasTransform(url)).toBe(false);
    await expect(JsImageProcessor.transform(differentSource, original)).resolves.toBeNull();
    await expect(JsImageProcessor.transform(reference, original)).resolves.toEqual(new Uint8Array([2]));
    expect(transformImageBlocking).toHaveBeenCalledOnce();
  });
});
