import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/parity/sourceStorageAndResponseParity.test.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  "describe('SourceStorage.kt L3-11 七个方法', () => {",
  '  const src = kt(STORAGE_KT);',
  '',
  '  /**',
  '    const methods = [...src.matchAll(/suspend fun (\\w+)\\(([^)]*)\\)/g)].map((m) => [m[1], m[2]]);',
  '    expect(methods).toEqual([',
  "      ['saveSourceState', 'sourceId: String, enabled: Boolean'],",
  "      ['getSourceStates', ''],",
  "      ['saveActiveSourceId', 'sourceId: String'],",
  "      ['getActiveSourceId', ''],",
  "      ['saveCustomSourceJson', 'sourceId: String, jsonContent: String'],",
  "      ['getCustomSourceJsons', ''],",
  "      ['removeCustomSourceJson', 'sourceId: String'],",
  '    ]);',
  '  });',
].join(eol);
if (!s.includes(before)) throw new Error('broken block anchor missing');

const after = [
  "describe('SourceStorage.kt L6-15 九个方法', () => {",
  '  const src = kt(STORAGE_KT);',
  '',
  '  /**',
  '   * `SourceStorage.kt`（**1.6.7**，`novel-reader/` 里的 live 权威源）共 9 个 `suspend fun`：',
  '   *',
  '   * ```kotlin',
  '   * L6  suspend fun getSourceOrdering(): SourceOrdering = SourceOrdering()',
  '   * L7  suspend fun saveSourceOrdering(ordering: SourceOrdering) {}',
  '   * L9  suspend fun saveSourceState(sourceId: String, enabled: Boolean)',
  '   * L10 suspend fun getSourceStates(): Map<String, Boolean>',
  '   * L11 suspend fun saveActiveSourceId(sourceId: String)',
  '   * L12 suspend fun getActiveSourceId(): String?',
  '   * L13 suspend fun saveCustomSourceJson(sourceId: String, jsonContent: String)',
  '   * L14 suspend fun getCustomSourceJsons(): Map<String, String>',
  '   * L15 suspend fun removeCustomSourceJson(sourceId: String)',
  '   * ```',
  '   *',
  '   * 前两条是 **1.6.7 新增**（1.6.6 的 `SourceStorage.kt` 只有 7 个方法，没有 ordering 这一对）。',
  '   * `IOS/tests/reference/android/` 里的旧快照仍是 7 条 —— 那是 2026-11-13 的快照，不是权威。',
  '   */',
  "  it('九个 `suspend fun`，名字与参数逐个一致', () => {",
  '    const methods = [...src.matchAll(/suspend fun (\\w+)\\(([^)]*)\\)/g)].map((m) => [m[1], m[2]]);',
  '    expect(methods).toEqual([',
  "      ['getSourceOrdering', ''],",
  "      ['saveSourceOrdering', 'ordering: SourceOrdering'],",
  "      ['saveSourceState', 'sourceId: String, enabled: Boolean'],",
  "      ['getSourceStates', ''],",
  "      ['saveActiveSourceId', 'sourceId: String'],",
  "      ['getActiveSourceId', ''],",
  "      ['saveCustomSourceJson', 'sourceId: String, jsonContent: String'],",
  "      ['getCustomSourceJsons', ''],",
  "      ['removeCustomSourceJson', 'sourceId: String'],",
  '    ]);',
  '  });',
].join(eol);

s = s.replace(before, after);
// 顺带修掉章节标题里的「七个方法」
s = s.replace('   ① SourceStorage.kt —— 七个方法，一个不多一个不少', '   ① SourceStorage.kt —— 九个方法，一个不多一个不少');
// 只改 STORAGE_KT 指向的旧描述（若有 seven 字样）
s = s.replace('// Kotlin 原文只有 interface 与七个签名', '// Kotlin 原文只有 interface 与九个签名');
writeFileSync(f, s, 'utf8');
console.log('② fixed');
