import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CapacitorHttpClient,
  RESTRICTED_SOURCE_INSECURE_TLS,
  RESTRICTED_SOURCE_MARKER_INVALID,
  RESTRICTED_SOURCE_UNAVAILABLE,
  RESTRICTED_SOURCE_URL_INVALID,
  bytesToBase64,
  resetNativeHttpTransportCache,
  restrictedSourceRequest,
  supportsRestrictedSourceHttp,
  type NativeHttpTransport,
} from '@platform/ios-native/capacitorHttpClient';
import { NativeByteHttpTransport, type ByteHttpNative } from '@platform/ios-native/nativeByteHttpTransport';

const nativeState = { native: false, available: true, hasCapability: true };

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => nativeState.native, isPluginAvailable: () => true },
  registerPlugin: () => {
    const plugin: Record<string, unknown> = {
      begin: async () => ({ status: 200, headers: {}, url: 'https://a.test/', size: 0 }),
      read: async () => ({ data: '' }),
      cancel: async () => undefined,
      release: async () => undefined,
    };
    if (nativeState.hasCapability) {
      plugin.restrictedSourceCapability = async () => ({ available: nativeState.available });
    }
    return plugin;
  },
}));

const MARKER = 'X-Ciallo-Imported-Source';
const SCOPE = 'import_0123456789abcdef0123456789abcdef';

function fixture(bytes = new Uint8Array([1, 2, 3])) {
  const native: ByteHttpNative = {
    begin: vi.fn(async () => ({
      status: 200,
      headers: { 'content-type': 'image/webp' },
      url: 'https://source.test/r',
      size: bytes.length,
    })),
    read: vi.fn(async ({ offset, length }) => ({
      data: bytesToBase64(bytes.slice(offset, offset + length)),
    })),
    cancel: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    restrictedSourceCapability: vi.fn(async () => ({ available: true })),
  };
  return { native, transport: new NativeByteHttpTransport(native) };
}

/** 记录选项的注入适配器；`capability` 缺省即「旧适配器，没有新方法」。 */
function recordingTransport(capability?: { available: boolean }) {
  const seen: Parameters<NativeHttpTransport['request']>[0][] = [];
  const transport: NativeHttpTransport = {
    request: async (options) => {
      seen.push(options);
      return { data: null, body: new Uint8Array([9]), status: 200, headers: {}, url: options.url };
    },
    ...(capability === undefined ? {} : { restrictedSourceCapability: async () => capability }),
  };
  return { seen, transport };
}

describe('restrictedSourceRequest — 标记头 → 受限标志', () => {
  it('大小写不敏感地识别标记、校验 scope 并在外发前剥掉', () => {
    const { request, restricted } = restrictedSourceRequest({
      url: 'https://a.test/1.jpg',
      headers: { Accept: 'image/*', 'x-ciallo-imported-source': SCOPE },
    });
    expect(restricted).toBe(true);
    expect(request.restrictedSource).toBe(true);
    expect(request.headers).toEqual({ Accept: 'image/*' });
    for (const name of Object.keys(request.headers ?? {})) {
      expect(name.toLowerCase()).not.toBe(MARKER.toLowerCase());
    }
  });

  it('scope 取值非法 / 重复标记 / 受限 + insecureTls 一律抛错', () => {
    expect(() =>
      restrictedSourceRequest({ url: 'https://a.test/', headers: { [MARKER]: 'not-a-scope' } }),
    ).toThrow(RESTRICTED_SOURCE_MARKER_INVALID);
    expect(() =>
      restrictedSourceRequest({ url: 'https://a.test/', headers: { [MARKER]: '' } }),
    ).toThrow(RESTRICTED_SOURCE_MARKER_INVALID);
    expect(() =>
      restrictedSourceRequest({
        url: 'https://a.test/',
        headers: { [MARKER]: SCOPE, [MARKER.toLowerCase()]: SCOPE },
      }),
    ).toThrow(RESTRICTED_SOURCE_MARKER_INVALID);
    expect(() =>
      restrictedSourceRequest({
        url: 'https://a.test/',
        headers: { [MARKER]: SCOPE },
        insecureTls: true,
      }),
    ).toThrow(RESTRICTED_SOURCE_INSECURE_TLS);
    expect(() =>
      restrictedSourceRequest({ url: 'https://a.test/', restrictedSource: true, insecureTls: true }),
    ).toThrow(RESTRICTED_SOURCE_INSECURE_TLS);
  });

  it('普通请求原样返回，既有适配器行为不变', () => {
    const req = { url: 'https://a.test/', headers: { Accept: '*/*' } };
    const { request, restricted } = restrictedSourceRequest(req);
    expect(restricted).toBe(false);
    expect(request).toBe(req);
  });
});

describe('CapacitorHttpClient — 受限来源请求', () => {
  beforeEach(() => {
    nativeState.native = true;
    nativeState.available = true;
    nativeState.hasCapability = true;
    resetNativeHttpTransportCache();
  });

  it('显式 restrictedSource 直达原生，普通请求不带该字段', async () => {
    const { seen, transport } = recordingTransport({ available: true });
    const client = new CapacitorHttpClient({ transport });
    await client.request({ url: 'https://a.test/1.jpg', restrictedSource: true });
    await client.request({ url: 'https://a.test/2.jpg' });
    expect(seen[0]?.restrictedSource).toBe(true);
    expect(seen[1]).not.toHaveProperty('restrictedSource');
  });

  it('标记头在适配器里被翻译并剥掉，原生永远看不到它', async () => {
    const { seen, transport } = recordingTransport({ available: true });
    const client = new CapacitorHttpClient({ transport });
    await client.request({
      url: 'https://a.test/1.jpg',
      headers: { Accept: 'image/*', [MARKER]: SCOPE },
    });
    expect(seen[0]?.restrictedSource).toBe(true);
    expect(Object.keys(seen[0]?.headers ?? {}).map((name) => name.toLowerCase())).not.toContain(
      MARKER.toLowerCase(),
    );
    expect(seen[0]?.headers).toEqual({ Accept: 'image/*' });
  });

  it('受限来源绝不允许打包资源 / 相对路径，也不允许回落 fetch', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { seen, transport } = recordingTransport({ available: true });
    const client = new CapacitorHttpClient({ transport });
    await expect(
      client.request({ url: '/assets/cover.png', restrictedSource: true }),
    ).rejects.toThrow(RESTRICTED_SOURCE_URL_INVALID);
    await expect(
      client.request({ url: 'capacitor://localhost/x', headers: { [MARKER]: SCOPE } }),
    ).rejects.toThrow(RESTRICTED_SOURCE_URL_INVALID);
    expect(seen).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('受限来源不做 JS 手动重定向（原生受限 socket 自己处理每一跳）', async () => {
    const { seen, transport } = recordingTransport({ available: true });
    const client = new CapacitorHttpClient({ transport });
    await client.request({ url: 'https://a.test/1.jpg', restrictedSource: true, redirect: 'manual' });
    await client.request({ url: 'https://a.test/2.jpg', redirect: 'manual' });
    expect(seen[0]).toMatchObject({ restrictedSource: true, redirect: 'follow' });
    expect(seen[0]).not.toHaveProperty('disableRedirects');
    expect(seen[1]).toMatchObject({ redirect: 'manual', disableRedirects: true });
  });

  it('旧适配器 / 能力不可用 / 无传输层都是 fail-closed', async () => {
    const legacy = recordingTransport();
    await expect(
      new CapacitorHttpClient({ transport: legacy.transport }).request({
        url: 'https://a.test/',
        restrictedSource: true,
      }),
    ).rejects.toThrow(RESTRICTED_SOURCE_UNAVAILABLE);
    expect(legacy.seen).toHaveLength(0);

    const unsupported = recordingTransport({ available: false });
    await expect(
      new CapacitorHttpClient({ transport: unsupported.transport }).request({
        url: 'https://a.test/',
        restrictedSource: true,
      }),
    ).rejects.toThrow(RESTRICTED_SOURCE_UNAVAILABLE);
    expect(unsupported.seen).toHaveLength(0);

    nativeState.hasCapability = false;
    resetNativeHttpTransportCache();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      new CapacitorHttpClient().request({ url: 'https://a.test/', headers: { [MARKER]: SCOPE } }),
    ).rejects.toThrow(RESTRICTED_SOURCE_UNAVAILABLE);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('NativeByteHttpTransport — 受限标志序列化', () => {
  it('request 与 consume 都把 restrictedSource 送进 begin，并保持有界分块', async () => {
    const bytes = Uint8Array.from({ length: 5 }, (_, index) => index + 1);
    const { native, transport } = fixture(bytes);
    const client = new CapacitorHttpClient({ transport });

    expect((await client.request({ url: 'https://source.test/a', restrictedSource: true })).body).toEqual(bytes);
    expect(vi.mocked(native.begin).mock.calls[0]![0]).toMatchObject({ restrictedSource: true });

    const seen: number[] = [];
    await client.consume({ url: 'https://source.test/b', restrictedSource: true }, async (response) => {
      for await (const chunk of response.chunks) seen.push(...chunk);
      return null;
    });
    expect(seen).toEqual([...bytes]);
    expect(vi.mocked(native.begin).mock.calls[1]![0]).toMatchObject({
      restrictedSource: true,
      progressive: true,
    });
  });

  it('没有受限标志时不向原生多传字段；能力探测在缺失方法是 false', async () => {
    const { native, transport } = fixture();
    await transport.request({ url: 'https://source.test/a', method: 'GET' });
    expect(vi.mocked(native.begin).mock.calls[0]![0]).not.toHaveProperty('restrictedSource');

    const legacy: ByteHttpNative = {
      begin: vi.fn(async () => ({ status: 200, headers: {}, url: 'https://source.test/', size: 0 })),
      read: vi.fn(async () => ({ data: '' })),
      cancel: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    };
    expect(await new NativeByteHttpTransport(legacy).restrictedSourceCapability()).toEqual({
      available: false,
    });
  });
});

describe('supportsRestrictedSourceHttp — 可用性探测', () => {
  beforeEach(() => {
    nativeState.native = true;
    nativeState.available = true;
    nativeState.hasCapability = true;
    resetNativeHttpTransportCache();
  });

  it('原生 + 插件 + 新方法返回 available 才算支持', async () => {
    expect(await supportsRestrictedSourceHttp()).toBe(true);
    nativeState.available = false;
    resetNativeHttpTransportCache();
    expect(await supportsRestrictedSourceHttp()).toBe(false);
  });

  it('旧原生端缺方法、未注册插件、非原生运行时都返回 false（不抛错）', async () => {
    nativeState.hasCapability = false;
    resetNativeHttpTransportCache();
    expect(await supportsRestrictedSourceHttp()).toBe(false);

    nativeState.native = false;
    resetNativeHttpTransportCache();
    expect(await supportsRestrictedSourceHttp()).toBe(false);
  });
});
