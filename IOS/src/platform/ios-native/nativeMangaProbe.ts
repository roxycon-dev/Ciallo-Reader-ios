import { DEFAULT_COMIC_READER_CONFIG } from '@core/comic/comicReaderCore';
import type { PlatformBundle } from '@platform/index';
import type { HttpClient } from '@platform/interfaces';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import { MangaTranslationRuntime } from './mangaTranslationRuntime';
import { NativeMangaModels } from './nativeMangaModels';

const API = 'https://ci-probe.invalid/v1';
const WIDTH = 640;
const HEIGHT = 460;

export async function probeNativeManga(platform: PlatformBundle): Promise<void> {
  let requests = 0;
  const http: HttpClient = {
    async request(request) {
      if (request.url !== API + '/chat/completions' || request.method !== 'POST' || typeof request.body !== 'string') {
        throw new Error('Native manga probe received an unexpected request');
      }
      const { messages } = JSON.parse(request.body) as { messages: { content: string }[] };
      const { items } = JSON.parse(messages[1]?.content ?? '{}') as { items: { id: number; text: string }[] };
      if (!items?.some(({ text }) => /hello/i.test(text))) {
        throw new Error('Native manga OCR did not recognize the synthetic dialogue');
      }
      requests += 1;
      const content = JSON.stringify({ items: items.map(({ id }) => ({ id, translation: '你好，世界' })) });
      const body = new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content } }] }));
      return { status: 200, headers: {}, body, url: request.url };
    },
  };

  const models = new NativeMangaModels(platform.fs, http);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Missing simulator Canvas 2D');
  const controller = new AbortController();
  let sourceUrl: string | undefined;
  let outputUrl: string | undefined;
  try {
    if (!await models.refresh()) throw new Error('Original Android ONNX fixtures are missing or failed verification');
    ctx.fillStyle = '#b9b9b9';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.beginPath();
    ctx.ellipse(320, 224, 250, 146, 0, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#151515';
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#171717';
    ctx.font = 'bold 51px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('HELLO WORLD', 320, 238);
    const source = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Native manga source could not be encoded'));
      }, 'image/png');
    });
    sourceUrl = URL.createObjectURL(source);

    const values = new Map<string, string>();
    const runtime = new MangaTranslationRuntime({
      ...platform,
      http,
      fs: new MemoryFileSystem(),
      secure: new MemorySecureStore(),
      keyValue: {
        get: (key) => values.get(key) ?? null,
        set: (key, value) => { values.set(key, value); },
        remove: (key) => { values.delete(key); },
      },
    }, { models, privacyAllowed: async () => true });
    await runtime.saveConfig({ apiUrl: API, apiKey: '', modelName: 'ci-probe-model', geminiFormat: false });

    const bitmap = { src: sourceUrl, width: WIDTH, height: HEIGHT };
    const config = {
      ...DEFAULT_COMIC_READER_CONFIG,
      translationEnabled: true,
      translationEngine: 'ai',
      translationLang: 'en',
    };
    const run = () => runtime.translateWithStatus(bitmap, config, controller.signal, () => {}, 'native-ci');
    const first = await run();
    if (!first.bitmap || first.bitmap.type !== 'image/png' || first.failure || first.notice) {
      throw new Error('Manga compositing did not produce a complete PNG');
    }
    const before = ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
    outputUrl = URL.createObjectURL(first.bitmap);
    const image = new Image();
    image.src = outputUrl;
    await image.decode();
    if (image.naturalWidth !== WIDTH || image.naturalHeight !== HEIGHT) {
      throw new Error('Manga compositing changed the page dimensions');
    }
    ctx.drawImage(image, 0, 0);
    const after = ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
    const changed = before.reduce((count, channel, index) => count + Number(channel !== after[index]), 0);
    if (changed < 150) throw new Error('Manga compositing did not repaint the synthetic dialogue');

    const second = await run();
    if (!second.bitmap || second.failure || second.notice || requests !== 1) {
      throw new Error('Manga translation did not reuse the completed page cache');
    }
  } finally {
    controller.abort();
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    canvas.width = 0;
    canvas.height = 0;
    await models.closeSessions();
  }
}
