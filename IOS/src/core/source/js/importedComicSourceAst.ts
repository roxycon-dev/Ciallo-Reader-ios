/**
 * `source/js/ImportedComicSources.kt:183-202` 的 `INSPECT` 脚本 —— **只解析 AST**。
 *
 * Android 把这段脚本丢进 QuickJS（里面先 `evaluate` 了 `js_safety/acorn.js`），
 * 对用户文件只做 `acorn.parse(text, { ecmaVersion: "latest" })`，然后**只读字面量成员**：
 *
 * ```kotlin
 * // Parse the AST without evaluating source code or attaching the app's JS bridge.
 * const classes = tree.body.filter(node => node.type === "ClassDeclaration" &&
 *     node.superClass?.type === "Identifier" && node.superClass.name === "ComicSource");
 * ...
 * if (["name", "key", "version"].includes(key) &&
 *     member.value?.type === "Literal" && typeof member.value.value === "string")
 *     fields[key] = member.value.value;
 * if (key === "account" && member.value?.value !== null) fields.hasAccount = true;
 * if (key === "search" && member.value?.value !== null) fields.hasSearch = true;
 * ```
 *
 * 本文件用**真正的 acorn 解析器**（`acorn` npm 包，与 QuickJS 里那份 8.x 同源）在
 * 宿主侧复刻同一段只读逻辑。**绝不 `eval` / `new Function` / 执行脚本体** ——
 * 预览阶段脚本一行都不跑，用户还没点「导入」。
 *
 * 与 Android 的一处结构性差异（不影响结果）：Android 的 `evaluate` 形式让
 * `acorn.parse` 的异常统一落到 `catch { tr("JS 文件语法无效或内容过于复杂") }`；
 * 这里用同一个 `ImportedSourceParseError` 抛出逐字相同的文案。
 *
 * 三条必须保真的语义（都来自上面那段 `INSPECT`）：
 * 1. `count` 是「`extends ComicSource` 的 ClassDeclaration 个数」，**不是**「源类个数」；
 *    0 个 / 2 个都由后续 `inspectImportedMetadata()` 拒绝。
 * 2. 只有 **非 static、非 computed** 的成员参与；`key` 取 `member.key.name ??
 *    member.key.value`（所以 `{ "name": "x" }` 与 `name = "x"` 等价）。
 * 3. `account` / `search` 的判据是 `member.value?.value !== null` —— 注意
 *    **`undefined !== null` 为真**：方法形态（`account() {}`）也算「声明了」。
 *    这是 Android 的既有语义，照抄，不「修正」。
 */

import { parse } from 'acorn';
import { ImportedSourceError } from './importedComicSources';

/** `ImportedScriptFields` —— `INSPECT` 返回的 JSON 对象（`count` 恒有）。 */
export interface ImportedScriptFields {
  readonly count: number;
  readonly key?: string;
  readonly name?: string;
  readonly version?: string;
  readonly className?: string;
  readonly hasAccount?: boolean;
  readonly hasSearch?: boolean;
}

/** Android `catch (_: Exception) { error(tr("JS 文件语法无效或内容过于复杂")) }`。 */
export class ImportedSourceParseError extends ImportedSourceError {
  constructor() {
    super('JS 文件语法无效或内容过于复杂');
    this.name = 'ImportedSourceParseError';
  }
}

/** The AST surface this module reads — deliberately narrower than `acorn`'s types. */
interface AstNode {
  readonly type?: string;
  readonly id?: { readonly name?: unknown } | null;
  readonly superClass?: { readonly type?: unknown; readonly name?: unknown } | null;
  readonly body?: { readonly body?: readonly AstNode[] };
  readonly static?: unknown;
  readonly computed?: unknown;
  readonly key?: { readonly name?: unknown; readonly value?: unknown } | null;
  readonly value?: { readonly type?: unknown; readonly value?: unknown } | null;
}

/** Kotlin `member.key?.name ?? member.key?.value`（字符串形态才可用）。 */
function memberKey(member: AstNode): string | null {
  const name = member.key?.name;
  if (typeof name === 'string') return name;
  const value = member.key?.value;
  return typeof value === 'string' ? value : null;
}

/**
 * `INSPECT` 的第二段：从已解析的 Program 里读出 `fields`。
 *
 * 拆成独立函数是为了让「解析」与「读取」两件事各有一个落点 —— 测试可以直接喂
 * Program，也可以走 `inspectImportedScriptAst()` 的完整链路。
 */
export function importedScriptFieldsFromProgram(program: unknown): ImportedScriptFields {
  const body = (program as AstNode | null)?.body;
  if (!Array.isArray(body)) throw new ImportedSourceParseError();
  const classes = body.filter(
    (node): node is AstNode =>
      node?.type === 'ClassDeclaration' &&
      node.superClass?.type === 'Identifier' &&
      node.superClass.name === 'ComicSource',
  );
  if (classes.length !== 1) return { count: classes.length };
  const source = classes[0] as AstNode;
  const className = source.id?.name;
  if (typeof className !== 'string') {
    // Kotlin `source.id.name` 在匿名类上会抛 TypeError → 统一落到语法/复杂度错误。
    throw new ImportedSourceParseError();
  }
  const fields: {
    count: number;
    className: string;
    key?: string;
    name?: string;
    version?: string;
    hasAccount?: boolean;
    hasSearch?: boolean;
  } = { count: 1, className };
  const members = source.body?.body ?? [];
  for (const member of members) {
    if (member.static === true || member.computed === true) continue;
    const key = memberKey(member);
    if (key === null) continue;
    const value = member.value;
    if (
      (key === 'name' || key === 'key' || key === 'version') &&
      value?.type === 'Literal' &&
      typeof value.value === 'string'
    ) {
      fields[key] = value.value;
    }
    // `member.value?.value !== null` —— `undefined !== null` 为真（方法形态算声明）。
    if (key === 'account' && value?.value !== null) fields.hasAccount = true;
    if (key === 'search' && value?.value !== null) fields.hasSearch = true;
  }
  // `fields.hasSearch = !!fields.hasSearch`
  fields.hasSearch = fields.hasSearch === true;
  return fields;
}

/**
 * `INSPECT(script)` 的完整等价物：`acorn.parse` → `importedScriptFieldsFromProgram`。
 *
 * 解析选项逐字对齐 `acorn.parse(text, {ecmaVersion: "latest"})`。
 * **不执行任何脚本**：`parse` 只产生 AST。
 */
export function inspectImportedScriptAst(script: string): ImportedScriptFields {
  let program: unknown;
  try {
    program = parse(script, { ecmaVersion: 'latest' });
  } catch {
    throw new ImportedSourceParseError();
  }
  return importedScriptFieldsFromProgram(program);
}

export const ImportedComicSourceAst = {
  inspect: inspectImportedScriptAst,
  fieldsFromProgram: importedScriptFieldsFromProgram,
  ParseError: ImportedSourceParseError,
};
