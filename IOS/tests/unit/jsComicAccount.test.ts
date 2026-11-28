import { describe, expect, it, vi } from 'vitest';
import { JsComicSource, type JsComicSourceDeps } from '@core/source/js/jsComicSource';
import { importedRuntimeKey } from '@core/source/js/importedComicSources';
import { createMemoryKeyValueStorage } from '@core/source/js/jsPlatform';
import { createLoginCredential } from '@core/source/loginCredential';

function sourceFixture(key: string, options: { imported?: boolean; script?: string; verified?: boolean } = {}) {
  const readLoggedIn = vi.fn(async () => false);
  const verifyWebsite = vi.fn(async (_url: string, _ua: string) => options.verified ?? true);
  const verifyPrefs = createMemoryKeyValueStorage();
  const ua = 'Fixture iOS WebKit UA';
  let authenticated = false;
  const engine = {
    call: vi.fn(async (code: string) => {
      if (code.includes('loginWithCookies.validate')) return JSON.stringify({ ok: true, data: true });
      if (code.includes('src.account.registerWebsite')) return JSON.stringify({ ok: true, data: 'https://example.com/register' });
      return null;
    }),
    async setLoggedIn(value: boolean) { authenticated = value; },
    isLoggedIn: () => authenticated,
    setInitializationCode: vi.fn(),
  };
  const createEngine = vi.fn(() => engine);
  const deps = {
    createEngine, readLoggedIn, verifyWebsite, verificationPrefs: verifyPrefs,
    veneraRuntime: () => '', dialogs: { defaultUserAgent: () => ua },
  } as unknown as JsComicSourceDeps;
  const source = new JsComicSource(deps, key, '验收书源', '1.0', options.script ?? '', false, options.imported === true,
    options.imported ? 'Fixture' : null, options.imported === true);
  return { source, engine, readLoggedIn, verifyWebsite, verifyPrefs, createEngine, ua };
}

describe('JS comic source accounts', () => {
  it.each([
    ['mycomic', 'https://mycomic.com/cn/comics?sort=-id'],
    ['bilimanga', 'https://www.bilimanga.net/search/%E6%BC%AB%E7%95%AB_1.html'],
  ])('verifies the current %s page with the same user agent used by the script', async (key, url) => {
    const { source, engine, verifyWebsite, verifyPrefs, ua } = sourceFixture(key);
    await expect(source.login(createLoginCredential())).resolves.toEqual({ kind: 'success', data: true });
    expect(verifyWebsite).toHaveBeenCalledWith(url, ua);
    expect(verifyPrefs.getString(`${key}_user_agent`)).toBe(ua);
    expect(engine.setInitializationCode).toHaveBeenCalledWith(expect.stringContaining(ua));
    expect(await source.isLoggedIn()).toBe(true);
  });

  it('validates an explicit MyComic cookie without opening the verification page', async () => {
    const { source, engine, verifyWebsite } = sourceFixture('mycomic');
    await expect(source.login(createLoginCredential({ cookie: 'cf_clearance=fixture; other=omitted' })))
      .resolves.toEqual({ kind: 'success', data: true });
    expect(verifyWebsite).not.toHaveBeenCalled();
    expect(engine.call).toHaveBeenCalledWith(expect.stringContaining('["fixture"]'), null);
  });

  it('reads stored login state without evaluating the source script', async () => {
    const { source, readLoggedIn, createEngine } = sourceFixture(importedRuntimeKey('account'), { imported: true });
    readLoggedIn.mockResolvedValueOnce(true);
    expect(await source.isLoggedIn()).toBe(true);
    expect(createEngine).not.toHaveBeenCalled();
  });

  it('uses an imported account registration link through the same URL gate as its media', async () => {
    const { source, createEngine } = sourceFixture(importedRuntimeKey('account'), {
      imported: true, script: 'registerWebsite: "https://example.com/register"',
    });
    expect(await source.getRegistrationUrl()).toBe('https://example.com/register');
    expect(createEngine).not.toHaveBeenCalled();
    const invalid = sourceFixture(importedRuntimeKey('account'), {
      imported: true, script: 'registerWebsite: "http://127.0.0.1/register"',
    });
    invalid.engine.call.mockResolvedValue(JSON.stringify({ ok: true, data: 'http://127.0.0.1/register' }));
    expect(await invalid.source.getRegistrationUrl()).toBeNull();
  });
});
