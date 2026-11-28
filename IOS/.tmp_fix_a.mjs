import { readFileSync, writeFileSync } from 'node:fs';
const eolOf = (s) => (s.includes('\r\n') ? '\r\n' : '\n');

// ① genericCoverLoaderParity：okHttpClient 的实参在 1.6.7 是 `client(context)`
{
  const f = 'tests/parity/genericCoverLoaderParity.test.ts';
  let s = readFileSync(f, 'utf8');
  const eol = eolOf(s);
  const old = "'.okHttpClient(com.example.source.js.JsSourceProxy.failoverClient(context, clientBuilder.build()))'";
  if (!s.includes(old)) throw new Error('genericCoverLoader anchor missing');
  const neu = [
    "'/**",
    " * 1.6.7 把 failover 收进了 `client(context)`（`GenericCoverLoader.kt:27-33` 的缓存工厂），",
    " * `buildLoader` 只写 `.okHttpClient(client(context))`（L56）。",
    " * failover 本身仍在 `client()` 内部：L51 `JsSourceProxy.failoverClient(context, clientBuilder.build())`。",
    " */'",
    "'.okHttpClient(client(context))'",
  ].join(eol);
  s = s.replace(old, neu);
  writeFileSync(f, s, 'utf8');
  console.log('① patched');
}

// ② sourceStorageAndResponseParity：1.6.7 新增两个 ordering 方法（共 9 个）
{
  const f = 'tests/parity/sourceStorageAndResponseParity.test.ts';
  let s = readFileSync(f, 'utf8');
  const eol = eolOf(s);
  // 找到方法表断言块
  const anchor = "  it('L4-10 七个 `suspend fun`，名字与参数逐个一致', () => {";
  if (!s.includes(anchor)) {
    console.log('② anchor revised — listing nearby text');
    const i = s.indexOf('L4-10');
    console.log(s.slice(Math.max(0, i - 200), i + 400));
  } else {
    s = s.replace(
      anchor,
      "  /**",
      + eol + "   * `SourceStorage.kt`（1.6.7）共 **9** 个 `suspend fun`：",
      + eol + "   * L6 `getSourceOrdering` / L7 `saveSourceOrdering` 是 1.6.7 新增（1.6.6 只有 7 个）。",
      + eol + "   */",
      + eol + "  it('L6-15 九个 `suspend fun`，名字与参数逐个一致', () => {",
    );
    writeFileSync(f, s, 'utf8');
    console.log('② patched');
  }
}

// ③ liquidGlass commit 计数 5 → 6
{
  const f = 'tests/parity/liquidGlassAndSourceStorageParity.test.ts';
  let s = readFileSync(f, 'utf8');
  const eol = eolOf(s);
  const before = 'toHaveLength(5)';
  const idx = s.indexOf(before);
  if (idx === -1) throw new Error('liquidGlass length anchor missing');
  // 只改 commit 相关那个
  const ctx = s.slice(Math.max(0, idx - 400), idx + 40);
  console.log('③ context:', ctx.replace(/\n/g, ' | ').slice(-200));
}
