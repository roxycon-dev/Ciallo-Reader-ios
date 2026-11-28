/**
 * importedComicSourceRuntime.test.ts —— Android 1.6.9「本地导入漫画源」的**平台接线**。
 *
 * 覆盖三块新代码：
 *   · `@core/source/js/importedComicSourceAst`      —— 真 acorn 的 AST 元数据读取
 *   · `@core/source/js/importedComicSourceStore`    —— 安装/覆盖/上限/删除/损坏跳过
 *   · `@platform/importedComicSourceRuntime`        —— 预览（批量+体积双截断）、安装、卸载、冷启动
 *   · `@core/source/js/importedComicSourceNetwork`  —— 逐跳重定向策略（iOS 真能装的那三闸）
 *
 * 为什么要这些断言（每一条都对应一个真实会出事的地方）：
 *   ① **预览绝不能执行脚本** —— 用户还没点「导入」。含副作用的脚本必须解析成功、
 *      且副作用一次都不能发生；
 *   ② **批量上限与体积上限都在读之前生效** —— 第 21 个文件连读都不读；
 *      超 512 KB 的文件不整个进内存；
 *   ③ **身份是 key 的哈希** —— 改名重装必须落回同一槽位，不能装出两份；
 *   ④ **每源原子替换、失败逐条累计** —— 一个坏源不能带崩整批；
 *   ⑤ **重定向必须先查后跟** —— iOS 没有「跟随后网络拦截器」，只能在跟之前拒绝。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_BATCH,
  MAX_SCRIPT_BYTES,
  MAX_SOURCES,
  importedRuntimeKey,
  importedSourceId,
} from '@core/source/js/importedComicSources';
import {
  ImportedSourceParseError,
  importedScriptFieldsFromProgram,
  inspectImportedScriptAst,
} from '@core/source/js/importedComicSourceAst';
import {
  ImportedComicSourceStore,
  importedSourceRecord,
  type ImportedSourceStorePort,
} from '@core/source/js/importedComicSourceStore';
import {
  IMPORTED_MAX_REDIRECTS,
  IMPORTED_SOURCE_DNS_HOOK,
  IMPORTED_SOURCE_NETWORK_POLICY,
  IMPORTED_SOURCE_PROXY_HOOK,
  importedComicNetworkPlan,
  importedRedirectLocation,
  importedRequestHost,
  isImportedRedirectStatus,
  nextImportedRedirect,
  planImportedRequest,
} from '@core/source/js/importedComicSourceNetwork';
import {
  inspectImportedComicScripts,
  inspectImportedScript,
  installImportedComicScripts,
  listImportedComicSources,
  reloadImportedComicSources,
  setImportedComicSourceHost,
  setImportedComicSourceStore,
  uninstallImportedComicScript,
} from '@platform/importedComicSourceRuntime';
import { SourceManager } from '@core/source/sourceManager';
import { JsComicSource, type JsComicSourceDeps } from '@core/source/js/jsComicSource';

/* ══════════════════════════════════════════════════════════════════════════
   夹具
   ══════════════════════════════════════════════════════════════════════════ */

/** 一个合法的 Venera 源脚本（`class X extends ComicSource` 恰好一个）。 */
function scriptOf(key: string, name = '我的漫画源', version = '1.2.3', extra = ''): string {
  return [
    `/******** padding to look like a real source ${'x'.repeat(400)} ********/`,
    "class DemoSource extends ComicSource {",
    `  name = ${JSON.stringify(name)};`,
    `  key = ${JSON.stringify(key)};`,
    `  version = ${JSON.stringify(version)};`,
    '  search = { load: async () => ({ comics: [] }) };',
    extra,
    '}',
  ].join('\n');
}

/** 内存版 `ImportedSourceStorePort`（模拟目录 + 原子写）。 */
class MemoryStorePort implements ImportedSourceStorePort {
  readonly files = new Map<string, Uint8Array>();
  writes = 0;
  failWrites = 0;
  private path(directory: string, name: string): string {
    return `${directory}/${name}`;
  }
  async list(directory: string): Promise<readonly string[]> {
    const prefix = `${directory}/`;
    return [...this.files.keys()]
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length));
  }
  async read(directory: string, name: string): Promise<Uint8Array> {
    const value = this.files.get(this.path(directory, name));
    if (value === undefined) throw new Error('missing');
    return value.slice();
  }
  async writeAtomic(directory: string, name: string, bytes: Uint8Array): Promise<void> {
    if (this.failWrites > 0) {
      this.failWrites -= 1;
      throw new Error('disk full');
    }
    this.writes += 1;
    this.files.set(this.path(directory, name), bytes.slice());
  }
  async delete(directory: string, name: string): Promise<void> {
    this.files.delete(this.path(directory, name));
  }
  async exists(directory: string, name: string): Promise<boolean> {
    return this.files.has(this.path(directory, name));
  }
  /** 直接摆一个文件（模拟「手工拷进目录」）。 */
  put(directory: string, name: string, text: string): void {
    this.files.set(`${directory}/${name}`, new TextEncoder().encode(text));
  }
}

function memoryStore(): { port: MemoryStorePort; store: ImportedComicSourceStore } {
  const port = new MemoryStorePort();
  return { port, store: new ImportedComicSourceStore(port) };
}

/** 只实现 `name/size/lastModified/slice/arrayBuffer` 的假文件。 */
function fakeFile(name: string, text: string, over: { size?: number; lastModified?: number } = {}): File {
  const bytes = new TextEncoder().encode(text);
  return {
    name,
    size: over.size ?? bytes.length,
    lastModified: over.lastModified ?? 1_700_000_000_000,
    slice(start?: number, end?: number) {
      const sliceStart = start ?? 0;
      const sliceEnd = end === undefined ? bytes.length : Math.min(end, bytes.length);
      const part = bytes.subarray(sliceStart, Math.max(sliceStart, sliceEnd));
      return {
        arrayBuffer: async () => part.slice().buffer,
      };
    },
    arrayBuffer: async () => bytes.slice().buffer,
  } as unknown as File;
}

/** 装一个假宿主（manager + 记录每次 create。 */
function fakeHost(): {
  manager: SourceManager;
  created: string[];
  restore: () => void;
} {
  const manager = new SourceManager();
  const created: string[] = [];
  setImportedComicSourceHost({
    manager,
    create(definition) {
      created.push(importedSourceId(definition.key));
      return new JsComicSource(
        {} as JsComicSourceDeps, importedRuntimeKey(definition.key), definition.name,
        definition.version, definition.script, false, definition.hasAccount,
        definition.className, definition.hasAccount, definition.hasSearch,
      );
    },
  });
  return { manager, created, restore: () => setImportedComicSourceHost(null) };
}

/* ══════════════════════════════════════════════════════════════════════════
   AST：只解析，不执行
   ══════════════════════════════════════════════════════════════════════════ */

describe('importedComicSourceAst：复刻 Kotlin `INSPECT`（只读 AST）', () => {
  it('读字面量 name/key/version 与非 null 的 account/search', () => {
    const script = [
      'class Demo extends ComicSource {',
      "  name = '我的源';",
      "  key = 'demo.key-1';",
      "  version = '9.9.9';",
      "  account = { login: async () => 'ok' };",
      '  search = { load: async () => ({}) };',
      '}',
    ].join('\n');
    const fields = inspectImportedScriptAst(script);
    expect(fields).toEqual({
      count: 1,
      className: 'Demo',
      name: '我的源',
      key: 'demo.key-1',
      version: '9.9.9',
      hasAccount: true,
      hasSearch: true,
    });
  });

  it('`extends ComicSource` 的类必须**恰好**一个：0 个 / 2 个都只回 count', () => {
    expect(inspectImportedScriptAst('const x = 1;').count).toBe(0);
    expect(
      inspectImportedScriptAst(
        'class A extends ComicSource {}\nclass B extends ComicSource {}',
      ).count,
    ).toBe(2);
    // 继承别的类的类不算
    expect(inspectImportedScriptAst('class A extends SomethingElse {}').count).toBe(0);
  });

  it('**绝不执行脚本**：含副作用的脚本解析成功但副作用一次都不发生', () => {
    const marker = { touched: 0 };
    const script = [
      'class Demo extends ComicSource {',
      "  name = 'x';",
      "  key = 'x';",
      '}',
      `globalThis.__importedAstTouch = () => { ${'/* noop */'} };`,
      'throw new Error("这条语句如果被执行，测试就会看到它");',
    ].join('\n');
    // 上面有顶层 `throw`：能解析（语法合法），但执行必抛。
    const fields = inspectImportedScriptAst(script);
    expect(fields.count).toBe(1);
    expect(fields.key).toBe('x');
    expect(marker.touched).toBe(0);
    expect((globalThis as Record<string, unknown>)['__importedAstTouch']).toBeUndefined();
  });

  it('static / computed 成员被跳过；字面量键名的字符串属性等价于赋值', () => {
    const staticAndComputed = inspectImportedScriptAst(
      [
        'class Demo extends ComicSource {',
        "  static key = 'static-key';",
        "  ['name'] = 'computed-name';",
        '}',
      ].join('\n'),
    );
    // computed 被跳过 → 没有 name
    expect(staticAndComputed.name).toBeUndefined();

    const quoted = inspectImportedScriptAst(
      ['class Demo extends ComicSource {', '  "key" = "quoted-key";', '}'].join('\n'),
    );
    expect(quoted.key).toBe('quoted-key');
  });

  it('`account(){}` 这种方法形态也算「声明了」（`undefined !== null`）', () => {
    const fields = inspectImportedScriptAst(
      [
        'class Demo extends ComicSource {',
        "  key = 'k';",
        '  account() { return null; }',
        '}',
      ].join('\n'),
    );
    expect(fields.hasAccount).toBe(true);
  });

  it('语法错误统一报「JS 文件语法无效或内容过于复杂」', () => {
    expect(() => inspectImportedScriptAst('class {')).toThrow(ImportedSourceParseError);
    expect(() => inspectImportedScriptAst('class {')).toThrow('JS 文件语法无效或内容过于复杂');
  });

  it('Prgram 级入口对非对象输入也 fail closed', () => {
    expect(() => importedScriptFieldsFromProgram(null)).toThrow(ImportedSourceParseError);
    expect(() => importedScriptFieldsFromProgram({ body: 'nope' })).toThrow(
      ImportedSourceParseError,
    );
  });
});

describe('inspectImportedScript：Kotlin `inspectScript` 的体积/元数据五道校验', () => {
  beforeEach(() => setImportedComicSourceStore(null));

  it('空脚本 / 超 512 KB（按 UTF-8 字节）都拒绝', () => {
    expect(() => inspectImportedScript('   ')).toThrow('JS 文件为空或超过 512 KB');
    // 中文：字符数远不足 512K，但字节数超了必须拒绝
    const chinese = `class Demo extends ComicSource { key = 'k'; name = '${'中'.repeat(Math.ceil(MAX_SCRIPT_BYTES / 3))}'; }`;
    expect(chinese.length).toBeLessThan(MAX_SCRIPT_BYTES);
    expect(() => inspectImportedScript(chinese)).toThrow('JS 文件为空或超过 512 KB');
  });

  it('version 缺省补 1.0.0；key/name/className 不合法时按 Kotlin 顺序报错', () => {
    const noVersion = inspectImportedScript(
      ['class Demo extends ComicSource {', "  key = 'k';", "  name = 'n';", '}'].join('\n'),
    );
    expect(noVersion.version).toBe('1.0.0');
    expect(noVersion.className).toBe('Demo');

    expect(() =>
      inspectImportedScript('class Demo extends ComicSource { name = "n"; }'),
    ).toThrow('漫画源须声明有效的 name 和 key');
    expect(() =>
      inspectImportedScript('class Demo extends ComicSource { key = "bad key"; name = "n"; }'),
    ).toThrow('漫画源须声明有效的 name 和 key');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   预览
   ══════════════════════════════════════════════════════════════════════════ */

describe('inspectImportedComicScripts：批量上限 / 体积上限 / 重复文件', () => {
  beforeEach(() => setImportedComicSourceStore(null));
  afterEach(() => setImportedComicSourceStore(null));

  it(`只读前 ${String(MAX_BATCH)} 个，overflow = 去重后总数 − ${String(MAX_BATCH)}`, async () => {
    const { store } = memoryStore();
    setImportedComicSourceStore(store);
    const reads: string[] = [];
    const files: File[] = [];
    for (let index = 0; index < MAX_BATCH + 3; index += 1) {
      const file = fakeFile(`s${String(index)}.js`, scriptOf(`k${String(index)}`));
      // 记录哪些文件真的被读：包一层 slice
      const original = file.slice.bind(file);
      file.slice = (start?: number, end?: number) => {
        reads.push(file.name);
        return original(start, end);
      };
      files.push(file);
    }
    const preview = await inspectImportedComicScripts(files);
    expect(preview.candidates).toHaveLength(MAX_BATCH);
    expect(preview.overflow).toBe(3);
    // 溢出的三个文件连 slice 都没调
    expect(reads).toHaveLength(MAX_BATCH);
    expect(reads).not.toContain(`s${String(MAX_BATCH)}.js`);
  });

  it('同一个文件被选两次只算一次（去重键 = 名字+大小+修改时间）', async () => {
    setImportedComicSourceStore(memoryStore().store);
    const file = fakeFile('dup.js', scriptOf('dup'));
    const preview = await inspectImportedComicScripts([file, file]);
    expect(preview.candidates).toHaveLength(1);
    expect(preview.overflow).toBe(0);
  });

  it('超 512 KB 的文件**在读取前**就被截断，只读 512K+1', async () => {
    setImportedComicSourceStore(memoryStore().store);
    const big = `/*${'x'.repeat(MAX_SCRIPT_BYTES)}*/\n${scriptOf('big')}`;
    let requestedEnd: number | undefined;
    const file = fakeFile('big.js', big);
    const original = file.slice.bind(file);
    file.slice = (start?: number, end?: number) => {
      requestedEnd = end;
      return original(start, end);
    };
    const preview = await inspectImportedComicScripts([file]);
    expect(requestedEnd).toBe(MAX_SCRIPT_BYTES + 1);
    expect(preview.candidates[0]?.definition).toBeNull();
    expect(preview.candidates[0]?.error).toBe('JS 文件为空或超过 512 KB');
  });

  it('坏 UTF-8 报「请选择 UTF-8 编码的 JS 文件」；解析失败不中断其余候选', async () => {
    setImportedComicSourceStore(memoryStore().store);
    const badUtf8 = {
      name: 'bad.js',
      size: 3,
      lastModified: 1,
      slice: () => ({ arrayBuffer: async () => new Uint8Array([0xff, 0xfe, 0xfd]).buffer }),
    } as unknown as File;
    const preview = await inspectImportedComicScripts([
      badUtf8,
      fakeFile('good.js', scriptOf('good')),
    ]);
    expect(preview.candidates[0]?.error).toBe('请选择 UTF-8 编码的 JS 文件');
    expect(preview.candidates[1]?.definition?.key).toBe('good');
  });

  it('BOM 被剥掉后再解析（Kotlin removePrefix("\\uFEFF")）', async () => {
    setImportedComicSourceStore(memoryStore().store);
    const preview = await inspectImportedComicScripts([
      fakeFile('bom.js', `\uFEFF${scriptOf('bommed')}`),
    ]);
    expect(preview.candidates[0]?.definition?.key).toBe('bommed');
  });

  it('同批次出现同 key：第一条保留、第二条标「同一批次已包含这个源」', async () => {
    setImportedComicSourceStore(memoryStore().store);
    const preview = await inspectImportedComicScripts([
      fakeFile('a.js', scriptOf('same-key'), { lastModified: 1 }),
      fakeFile('b.js', scriptOf('same-key'), { lastModified: 2 }),
    ]);
    expect(preview.candidates[0]?.definition?.key).toBe('same-key');
    expect(preview.candidates[1]?.definition).toBeNull();
    expect(preview.candidates[1]?.error).toBe('同一批次已包含这个源');
  });

  it('已装同 key 时回填 installedVersion（预览面板据此走「替换」分支）', async () => {
    const { store } = memoryStore();
    setImportedComicSourceStore(store);
    const definition = inspectImportedScript(scriptOf('installed', 'n', '1.0.0'));
    await store.install(definition, false);
    const preview = await inspectImportedComicScripts([fakeFile('i.js', scriptOf('installed', 'n', '2.0.0'))]);
    expect(preview.candidates[0]?.installedVersion).toBe('1.0.0');
    expect(preview.candidates[0]?.definition?.version).toBe('2.0.0');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   持久化
   ══════════════════════════════════════════════════════════════════════════ */

describe('ImportedComicSourceStore：身份 / 覆盖 / 上限 / 损坏跳过 / 删除', () => {
  it('文件名是 `<id>.json`，身份是 key 的哈希（改名重装落回同一槽位）', async () => {
    const { port, store } = memoryStore();
    const definition = inspectImportedScript(scriptOf('stable.key'));
    expect(await store.install(definition, false)).toBe('installed');
    const id = importedSourceId('stable.key');
    expect([...port.files.keys()]).toEqual([`imported_comic_sources/${id}.json`]);
    // 同 key 换个展示名重装 → 同一个文件被替换（不是新增）
    const renamed = { ...definition, name: '换了名字' };
    expect(await store.install(renamed, true)).toBe('installed');
    expect(port.files.size).toBe(1);
    expect((await store.find(id))?.name).toBe('换了名字');
    expect(id).toBe(`js_${importedRuntimeKey('stable.key')}`);
  });

  it('已装且 replace=false → skipped；replace=true → 覆盖', async () => {
    const { store } = memoryStore();
    const v1 = inspectImportedScript(scriptOf('k', 'n', '1.0.0'));
    const v2 = inspectImportedScript(scriptOf('k', 'n', '2.0.0'));
    expect(await store.install(v1, false)).toBe('installed');
    expect(await store.install(v2, false)).toBe('skipped');
    expect((await store.records())[0]?.version).toBe('1.0.0');
    expect(await store.install(v2, true)).toBe('installed');
    expect((await store.records())[0]?.version).toBe('2.0.0');
  });

  it(`未装且已到 ${String(MAX_SOURCES)} 个 → 抛「已达到本地漫画源数量上限」`, async () => {
    const { port, store } = memoryStore();
    for (let index = 0; index < MAX_SOURCES; index += 1) {
      const definition = inspectImportedScript(scriptOf(`k${String(index)}`));
      const id = importedSourceId(definition.key);
      port.put(
        'imported_comic_sources',
        `${id}.json`,
        JSON.stringify(importedSourceRecord(definition)),
      );
    }
    const extra = inspectImportedScript(scriptOf('one-too-many'));
    await expect(store.install(extra, false)).rejects.toThrow('已达到本地漫画源数量上限');
    // 已装的那条即便满了也能替换
    const existing = await store.records();
    expect(existing).toHaveLength(MAX_SOURCES);
    expect(await store.install(existing[0]!, true)).toBe('installed');
  });

  it('损坏 / 文件名对不上内容的记录被静默跳过，其余照常加载', async () => {
    const { port, store } = memoryStore();
    const good = inspectImportedScript(scriptOf('good'));
    await store.install(good, false);
    port.put('imported_comic_sources', 'broken.json', '{ not json');
    port.put(
      'imported_comic_sources',
      'js_import_ffffffffffffffffffffffffffffffff.json',
      JSON.stringify({ ...importedSourceRecord(good), key: 'other' }),
    );
    port.put('imported_comic_sources', 'notes.txt', 'ignored');
    const records = await store.records();
    expect(records.map((item) => item.key)).toEqual(['good']);
  });

  it('find() 只认 `js_import_<32hex>`；写入后回读校验失败会撤销文件', async () => {
    const { port, store } = memoryStore();
    expect(await store.find('js_some_repo_key')).toBeNull();
    expect(await store.find('js_import_zzzz')).toBeNull();

    const definition = inspectImportedScript(scriptOf('fragile'));
    const id = importedSourceId('fragile');
    const originalWrite = port.writeAtomic.bind(port);
    port.writeAtomic = async (directory, name) => {
      // 模拟「写成功了，但磁盘上落的是别的东西」
      await originalWrite(directory, name, new TextEncoder().encode('{"key":"wrong"}'));
    };
    await expect(store.install(definition, false)).rejects.toThrow('书源安装校验失败');
    expect(await port.exists('imported_comic_sources', `${id}.json`)).toBe(false);
  });

  it('remove() 先校验 id 形状；删不干净抛「删除漫画源失败」', async () => {
    const { port, store } = memoryStore();
    await expect(store.remove('not-an-imported-id')).rejects.toThrow('书源不存在');
    const definition = inspectImportedScript(scriptOf('gone'));
    const id = importedSourceId('gone');
    await store.install(definition, false);
    port.delete = async () => {
      /* 平台假装删了，其实没删 */
    };
    await expect(store.remove(id)).rejects.toThrow('删除漫画源失败');
  });

  it('installedVersions() 给出 `<id> → version`', async () => {
    const { store } = memoryStore();
    await store.install(inspectImportedScript(scriptOf('a', 'n', '1.1.1')), false);
    await store.install(inspectImportedScript(scriptOf('b', 'n', '2.2.2')), false);
    expect(await store.installedVersions()).toEqual(new Map([
      [importedSourceId('a'), '1.1.1'],
      [importedSourceId('b'), '2.2.2'],
    ]));
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   安装 / 卸载 / 冷启动
   ══════════════════════════════════════════════════════════════════════════ */

describe('installImportedComicScripts / uninstall / 冷启动', () => {
  it('replaces the active source and retires the old definition on update and removal', async () => {
    setImportedComicSourceStore(memoryStore().store);
    const host = fakeHost();
    const id = importedSourceId('live-update');
    const install = async (version: string) => {
      const preview = await inspectImportedComicScripts([fakeFile('update.js', scriptOf('live-update', 'Active Fixture', version))]);
      return installImportedComicScripts(preview.candidates, new Set([id]));
    };
    try {
      expect(await install('1.0')).toEqual({ installed: 1, failed: 0 });
      const first = host.manager.getSource(id) as JsComicSource;
      const retired = vi.spyOn(first, 'retireImportedSource');
      expect(host.manager.activeSource.value).toBe(first);

      expect(await install('2.0')).toEqual({ installed: 1, failed: 0 });
      const next = host.manager.getSource(id) as JsComicSource;
      expect(next.version).toBe('2.0');
      expect(host.manager.activeSource.value).toBe(next);
      expect(retired).toHaveBeenCalledOnce();

      const removed = vi.spyOn(next, 'retireImportedSource');
      await uninstallImportedComicScript(id);
      expect(host.manager.activeSource.value).toBeNull();
      expect(removed).toHaveBeenCalledOnce();
    } finally {
      host.restore();
      setImportedComicSourceStore(null);
    }
  });

  it('只装勾选的候选；装完注册进活的 SourceManager', async () => {
    const { store } = memoryStore();
    setImportedComicSourceStore(store);
    const host = fakeHost();
    try {
      const preview = await inspectImportedComicScripts([
        fakeFile('a.js', scriptOf('a'), { lastModified: 1 }),
        fakeFile('b.js', scriptOf('b'), { lastModified: 2 }),
      ]);
      const selected = new Set([importedSourceId('a')]);
      const result = await installImportedComicScripts(preview.candidates, selected);
      expect(result).toEqual({ installed: 1, failed: 0 });
      expect(host.created).toEqual([importedSourceId('a')]);
      expect(host.manager.getSource(importedSourceId('a'))).not.toBeNull();
      expect(host.manager.getSource(importedSourceId('b'))).toBeNull();
      expect((await listImportedComicSources()).map((item) => item.key)).toEqual(['a']);
    } finally {
      host.restore();
      setImportedComicSourceStore(null);
    }
  });

  it('单条失败逐条累计，不中断整批；已装但未勾选 replace 计入 failed', async () => {
    const { port, store } = memoryStore();
    setImportedComicSourceStore(store);
    const host = fakeHost();
    try {
      const preview = await inspectImportedComicScripts([
        fakeFile('a.js', scriptOf('a'), { lastModified: 1 }),
        fakeFile('b.js', scriptOf('b'), { lastModified: 2 }),
      ]);
      // A different import installed a after this preview. It must not be overwritten.
      await store.install(inspectImportedScript(scriptOf('a')), false);
      port.failWrites = 1; // b 的写失败
      const result = await installImportedComicScripts(
        preview.candidates,
        new Set([importedSourceId('a'), importedSourceId('b')]),
      );
      expect(result).toEqual({ installed: 0, failed: 2 });
    } finally {
      host.restore();
      setImportedComicSourceStore(null);
    }
  });

  it('卸载 = 先删文件再注销；删文件失败时不注销（不然重启会复活）', async () => {
    const { port, store } = memoryStore();
    setImportedComicSourceStore(store);
    const host = fakeHost();
    try {
      const definition = inspectImportedScript(scriptOf('victim'));
      const id = importedSourceId('victim');
      await store.install(definition, false);
      await host.manager.registerSource({
        id,
        name: definition.name,
      } as never);
      port.delete = async () => {
        throw new Error('read-only');
      };
      await expect(uninstallImportedComicScript(id)).rejects.toThrow('删除漫画源失败');
      expect(host.manager.getSource(id)).not.toBeNull();
    } finally {
      host.restore();
      setImportedComicSourceStore(null);
    }
  });

  it('冷启动重载：已注册同版本不重复构造，磁盘新增的会被注册', async () => {
    const { port, store } = memoryStore();
    setImportedComicSourceStore(store);
    const host = fakeHost();
    try {
      await store.install(inspectImportedScript(scriptOf('one', 'n', '1.0.0')), false);
      const [one] = await store.records();
      await host.manager.registerSource(new JsComicSource(
        {} as JsComicSourceDeps, importedRuntimeKey(one!.key), one!.name,
        one!.version, one!.script, false, false, one!.className,
      ));
      expect(await reloadImportedComicSources()).toBe(0);
      expect(host.created).toHaveLength(0);

      port.put(
        'imported_comic_sources',
        `${importedSourceId('two')}.json`,
        JSON.stringify(importedSourceRecord(inspectImportedScript(scriptOf('two')))),
      );
      expect(await reloadImportedComicSources()).toBe(1);
      expect(host.created).toEqual([importedSourceId('two')]);
    } finally {
      host.restore();
      setImportedComicSourceStore(null);
    }
  });

  it('宿主未装配时显式抛错（不静默降级）', async () => {
    setImportedComicSourceHost(null);
    setImportedComicSourceStore(memoryStore().store);
    await expect(installImportedComicScripts([], new Set())).rejects.toThrow(
      '本地漫画源运行期尚未装配',
    );
    await expect(uninstallImportedComicScript(importedSourceId('x'))).rejects.toThrow(
      '本地漫画源运行期尚未装配',
    );
    await expect(reloadImportedComicSources()).rejects.toThrow('本地漫画源运行期尚未装配');
    setImportedComicSourceStore(null);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   网络：逐跳策略（iOS 真能装上的三闸）
   ══════════════════════════════════════════════════════════════════════════ */

describe('importedComicSourceNetwork：先查后跟 + 跨域剥凭据', () => {
  const policy = IMPORTED_SOURCE_NETWORK_POLICY;

  it('第一个请求过 mediaUrl；内部标记头无条件剥', () => {
    const planned = planImportedRequest(
      'https://a.example/1.jpg',
      { Accept: 'image/*', 'X-Ciallo-Imported-Source': 'import_x' },
      policy,
    );
    expect(planned).toEqual({ url: 'https://a.example/1.jpg', headers: { Accept: 'image/*' } });
  });

  it('非 http(s) / 带 userinfo / 内网地址一律拒绝', () => {
    expect(() => planImportedRequest('file:///etc/passwd', {}, policy)).toThrow(
      '导入源不允许访问该地址',
    );
    expect(() => planImportedRequest('https://u:p@a.example/x', {}, policy)).toThrow(
      '导入源不允许访问该地址',
    );
    expect(() => planImportedRequest('http://127.0.0.1/x', {}, policy)).toThrow(
      '导入源不允许访问该地址',
    );
    expect(() => planImportedRequest('http://localhost:8080/x', {}, policy)).toThrow(
      '导入源不允许访问该地址',
    );
  });

  it('同域重定向保留凭据，跨域剥 Cookie/Authorization/Proxy-Authorization', () => {
    const headers = {
      Cookie: 'sid=1',
      Authorization: 'Bearer t',
      'Proxy-Authorization': 'Basic x',
      Accept: 'image/*',
      'X-Ciallo-Imported-Source': 'import_x',
    };
    const same = nextImportedRedirect('a.example', 'https://a.example/1', '/2', headers, policy);
    expect(same.url).toBe('https://a.example/2');
    expect(same.headers).toEqual({
      Cookie: 'sid=1',
      Authorization: 'Bearer t',
      'Proxy-Authorization': 'Basic x',
      Accept: 'image/*',
    });

    const cross = nextImportedRedirect(
      'a.example',
      'https://a.example/1',
      'https://evil.example/2',
      headers,
      policy,
    );
    expect(cross.headers).toEqual({ Accept: 'image/*' });
  });

  it('跳向内网/非 http(s)/空 Location 都被拒绝（坏跳不会发出去）', () => {
    expect(() =>
      nextImportedRedirect('a.example', 'https://a.example/1', 'http://169.254.169.254/', {}, policy),
    ).toThrow('导入源不允许访问该地址');
    expect(() =>
      nextImportedRedirect('a.example', 'https://a.example/1', 'file:///etc/passwd', {}, policy),
    ).toThrow('导入源不允许访问该地址');
    expect(() =>
      nextImportedRedirect('a.example', 'https://a.example/1', '   ', {}, policy),
    ).toThrow('导入源不允许访问该地址');
  });

  it('3xx 判定只认 301/302/303/307/308；Location 读取大小写不敏感且缺失回 null', () => {
    expect([301, 302, 303, 307, 308].every(isImportedRedirectStatus)).toBe(true);
    expect([300, 304, 200, 404].some(isImportedRedirectStatus)).toBe(false);
    expect(importedRedirectLocation({ LOCATION: '/next' })).toBe('/next');
    expect(importedRedirectLocation({ Location: '   ' })).toBeNull();
    expect(importedRedirectLocation({})).toBeNull();
    expect(importedRequestHost('https://A.Example:8443/x')).toBe('a.example:8443');
  });

  it('描述符把「无钩子」如实标成 unavailable，不伪造 DNS/代理保证', () => {
    const plan = importedComicNetworkPlan();
    expect(plan.redirectMode).toBe('manual');
    expect(plan.maxRedirects).toBe(IMPORTED_MAX_REDIRECTS);
    expect(plan.dnsHook).toBe('unavailable');
    expect(plan.proxyHook).toBe('unavailable');
    expect(IMPORTED_SOURCE_DNS_HOOK).toBe('unavailable');
    expect(IMPORTED_SOURCE_PROXY_HOOK).toBe('unavailable');
  });
});
