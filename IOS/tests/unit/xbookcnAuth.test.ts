/**
 * 书阁站点验证（Kotlin `XbookcnSource.kt` L127-186）的聚焦回归。
 *
 * 只覆盖认证面：手动验证、粘贴 Cookie 的格式/有效性/取消、凭据持久化与失效。
 * 解析与下载由 `guestNovelPort.test.ts` 覆盖。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  XBOOKCN_AUTH_CANCELLED,
  XBOOKCN_AUTH_COOKIE_INVALID,
  XBOOKCN_AUTH_COOKIE_MISSING,
  XBOOKCN_USER_AGENT,
  XbookcnSource,
  isXbookcnCookie,
  type XbookcnSession,
  type XbookcnSessionStore,
} from '@core/source/impl/xbookcnSource';
import { createLoginCredential } from '@core/source/loginCredential';
import type { HttpClient, HttpRequest } from '@platform/interfaces';

const HOME = 'https://xbookcn.test';
const CHALLENGE = '<html><head><title>Just a moment...</title></head><body><div id="challenge-platform"></div></body></html>';
const SEARCH = '<html><body><ul id="search-books"></ul></body></html>';
const COOKIE = 'cf_clearance=abc123; __cf_bm=bm1';

interface Reply { body: string; status?: number }
function client(reply: (request: HttpRequest) => Reply) {
  const request = vi.fn(async (req: HttpRequest) => {
    const { body, status = 200 } = reply(req);
    return { status, url: req.url, headers: {}, body: new TextEncoder().encode(body) };
  });
  return { client: { request } as HttpClient, request };
}
const header = (req: HttpRequest, name: string): string => {
  const entry = Object.entries(req.headers ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return entry?.[1] ?? '';
};
function memoryStore(initial: XbookcnSession | null = null) {
  let value = initial;
  const store: XbookcnSessionStore & { value: () => XbookcnSession | null } = {
    value: () => value,
    read: async () => value,
    write: async (session) => { value = session; },
  };
  return store;
}

describe('xbookcn authentication', () => {
  it('opens the injected manual verification and binds the Cookie to the verification UA', async () => {
    const { client: http, request } = client((req) => ({ body: header(req, 'Cookie') ? SEARCH : CHALLENGE }));
    const verify = vi.fn(async () => ({ cookie: COOKIE }));
    const store = memoryStore();
    const source = new XbookcnSource({ client: http, baseUrl: HOME, verify, session: store });

    expect(await source.isLoggedIn()).toBe(false);
    expect(verify).not.toHaveBeenCalled();

    const result = await source.login(createLoginCredential({ cookie: '' }));
    expect(result).toEqual({ kind: 'success', data: true });
    // Kotlin `awaitWebsiteVerification("$baseUrl/search?q=%E7%9A%84", ua)`
    expect(verify).toHaveBeenCalledWith(`${HOME}/search?q=%E7%9A%84`, XBOOKCN_USER_AGENT);
    expect(store.value()).toEqual({ cookie: COOKIE, userAgent: XBOOKCN_USER_AGENT });
    expect(await source.isLoggedIn()).toBe(true);

    const search = await source.search('总裁');
    expect(search.kind).toBe('success');
    const last = request.mock.calls.at(-1)![0];
    expect(last.url).toBe(`${HOME}/search?q=${encodeURIComponent('总裁')}`);
    expect(header(last, 'Cookie')).toBe(COOKIE);
    expect(header(last, 'User-Agent')).toBe(XBOOKCN_USER_AGENT);
  });

  it('reports a cancelled verification without storing or bypassing anything', async () => {
    const { client: http } = client(() => ({ body: CHALLENGE }));
    const store = memoryStore();
    const source = new XbookcnSource({ client: http, baseUrl: HOME, session: store, verify: async () => ({ cookie: '' }) });

    const result = await source.login(createLoginCredential({ cookie: '' }));
    expect(result.kind).toBe('error');
    if (result.kind === 'error') expect(result.exception.message).toBe(XBOOKCN_AUTH_CANCELLED);
    expect(store.value()).toBeNull();
    expect(await source.isLoggedIn()).toBe(false);
  });

  it('rejects a pasted Cookie without cf_clearance before any request or verification', async () => {
    const { client: http, request } = client(() => ({ body: SEARCH }));
    const verify = vi.fn(async () => ({ cookie: COOKIE }));
    const source = new XbookcnSource({ client: http, baseUrl: HOME, verify });

    for (const cookie of ['not-a-cookie', '__cf_bm=only', 'cf_clearance=   ', 'cf_clearance = invalid; __cf_bm=only', 'cf_clearance=one; cf_clearance=two', 'cf_clearance=abc\r\nX-Test: invalid']) {
      const result = await source.login(createLoginCredential({ cookie }));
      expect(result.kind).toBe('error');
      if (result.kind === 'error') expect(result.exception.message).toBe(XBOOKCN_AUTH_COOKIE_MISSING);
    }
    expect(request).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
    expect(isXbookcnCookie(COOKIE)).toBe(true);
  });

  it('validates a pasted Cookie through the standard GET search path, once, without reopening verification', async () => {
    const { client: http, request } = client((req) => ({ body: header(req, 'Cookie') === COOKIE ? SEARCH : CHALLENGE }));
    const verify = vi.fn(async () => ({ cookie: 'cf_clearance=other' }));
    const store = memoryStore();
    const source = new XbookcnSource({ client: http, baseUrl: HOME, verify, session: store });

    const result = await source.login(createLoginCredential({ cookie: COOKIE }));
    expect(result).toEqual({ kind: 'success', data: true });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![0].url).toBe(`${HOME}/search?q=%E7%9A%84`);
    expect(verify).not.toHaveBeenCalled();
    expect(store.value()).toEqual({ cookie: COOKIE, userAgent: XBOOKCN_USER_AGENT });
  });

  it('keeps the previous valid credential when a new pasted Cookie fails', async () => {
    const good = 'cf_clearance=good';
    let rejected = false;
    const { client: http } = client((req) => ({ body: header(req, 'Cookie') === good && !rejected ? SEARCH : CHALLENGE }));
    const verify = vi.fn(async () => ({ cookie: 'cf_clearance=should-not-run' }));
    const store = memoryStore({ cookie: good, userAgent: XBOOKCN_USER_AGENT });
    const source = new XbookcnSource({ client: http, baseUrl: HOME, verify, session: store });
    expect(await source.isLoggedIn()).toBe(true);

    rejected = true;
    const result = await source.login(createLoginCredential({ cookie: 'cf_clearance=stale; __cf_bm=bm1' }));
    expect(result.kind).toBe('error');
    if (result.kind === 'error') expect(result.exception.message).toBe(XBOOKCN_AUTH_COOKIE_INVALID);
    expect(verify).not.toHaveBeenCalled();
    expect(store.value()).toEqual({ cookie: good, userAgent: XBOOKCN_USER_AGENT });
    expect(await source.isLoggedIn()).toBe(true);
  });

  it('confirms the browser credential through the reading client before recording login', async () => {
    const { client: http, request } = client(() => ({ body: CHALLENGE, status: 403 }));
    const verify = vi.fn(async () => ({ cookie: COOKIE }));
    const store = memoryStore();
    const source = new XbookcnSource({ client: http, baseUrl: HOME, verify, session: store });

    const result = await source.login(createLoginCredential({ cookie: '' }));
    expect(result.kind).toBe('error');
    expect(verify).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(store.value()).toBeNull();
    expect(await source.isLoggedIn()).toBe(false);
  });

  it('restores a persisted session, clears it on logout and drops an expired Cookie', async () => {
    const store = memoryStore({ cookie: COOKIE, userAgent: 'VerificationAgent/1.0' });
    const { client: http, request } = client(() => ({ body: SEARCH }));
    const source = new XbookcnSource({ client: http, baseUrl: HOME, session: store });

    expect(await source.isLoggedIn()).toBe(true);
    await source.search('书');
    // The stored UA wins: `cf_clearance` is UA-bound.
    expect(header(request.mock.calls.at(-1)![0], 'User-Agent')).toBe('VerificationAgent/1.0');

    await source.logout();
    expect(store.value()).toBeNull();
    expect(await source.isLoggedIn()).toBe(false);

    // Expiry: the site answers the held Cookie with a challenge page.
    const expiring = memoryStore({ cookie: COOKIE, userAgent: XBOOKCN_USER_AGENT });
    const challenged = new XbookcnSource({
      client: client(() => ({ body: CHALLENGE, status: 403 })).client,
      baseUrl: HOME,
      session: expiring,
      verify: vi.fn(async () => ({ cookie: '' })),
    });
    expect(await challenged.isLoggedIn()).toBe(true);
    expect((await challenged.search('书')).kind).toBe('error');
    expect(expiring.value()).toBeNull();
    expect(await challenged.isLoggedIn()).toBe(false);
  });
});
