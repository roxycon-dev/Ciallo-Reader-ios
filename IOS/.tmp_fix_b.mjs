import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/parity/genericCoverLoaderParity.test.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
const startMarker = "  it('failover 开关（Kotlin `JsSourceProxy.failoverClient`）保留在描述符上', () => {";
const endMarker = '    const loader = buildGenericCoverLoader({ cookies: { getCookie: () => null } });';
const from = s.indexOf(startMarker);
const to = s.indexOf(endMarker);
if (from === -1 || to === -1) throw new Error('block not found');
const block = [
  '  /**',
  '   * 1.6.7 把 failover 收进了 `client(context)`（`GenericCoverLoader.kt:27-33` 的缓存工厂），',
  '   * `buildLoader` 只写 `.okHttpClient(client(context))`（L56）。',
  '   * failover 本身仍在 `client()` 内部：L51 `JsSourceProxy.failoverClient(context, clientBuilder.build())`。',
  '   * 1.6.6 的写法是内联在 `buildLoader` 里的 `.okHttpClient(JsSourceProxy.failoverClient(...))`。',
  '   */',
  startMarker,
  "    expect(KT).toContain('.okHttpClient(client(context))');",
  '    // failover 仍在 client() 里 —— 两个断言一起才证明「没丢掉 failover，只是挪了位置」',
  "    expect(KT).toContain('JsSourceProxy.failoverClient(context, clientBuilder.build())');",
  '',
].join(eol);
s = s.slice(0, from) + block + s.slice(to);
writeFileSync(f, s, 'utf8');
console.log('① fixed properly');
