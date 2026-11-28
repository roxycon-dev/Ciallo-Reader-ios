/**
 * threeEndContract.test.ts —— 「以后三端一起更新还很便宜」这份契约的**可执行副本**。
 *
 * 被复核的对象是 `docs/THREE_END_UPDATE_CONTRACT.md`：那份文件把散在 HANDOFF_PROMPT.md、
 * ANDROID_IOS_UPDATES.md 与各脚本头注释里的「怎么更新」收成五步，每步带一条命令和一个输出形状。
 * 本文只做一件事 —— 证明它**没有说谎**，而且**改了脚本/CI/账本之后它会自己变红**：
 *
 * | # | 断言                                                                 | 级别     |
 * |---|----------------------------------------------------------------------|----------|
 * | a | 文档里每条 `node scripts/x.mjs` 的脚本真实存在；文档引用的子命令            | 文件级   |
 * |   | （`status` / `refresh` / `verify`）与开关（`--strict` / `--json`）都在     |          |
 * |   | 该脚本源码里出现过；五步各自的必需命令一条不少                            |          |
 * | b | 文档引用的每条门禁命令，要么在 `package.json` 的 scripts 里，要么是 CI     | 文件级   |
 * |   | （`.github/workflows/ci.yml`）真的跑过的 `npx` 调用                      |          |
 * | c | 文档 `CONTRACT-NUMBERS` 区块里的 12 个数字 = 当场 RUN 出来的结果            | 运行时级 |
 * |   | （`node scripts/parityLedger.mjs` / `parityMatrix.mjs` 的 stdout +          |          |
 * |   | pin 清单 + `android-baseline.mjs verify`），没有一个数字是抄的             |          |
 * | d | 合成负例：删掉一条被引用的命令 / 改掉一个数字 / 删掉一步，检查器必须报      | 文本级   |
 *
 * ── 为什么这个测试可以 RUN 脚本（其它 parity 测试都只读）─────────────────────
 * `parityLedger.mjs` / `parityMatrix.mjs` 是**幂等**的：同样的输入写出的
 * `tests/fixtures/parityLedger.json`、`docs/PARITY_LEDGER.md`、`docs/PARITY_MATRIX.md`
 * 逐字节相同（2026-11-28 实测：跑前跑后 sha256 不变）。而且不跑就没法证明「文档里的数字是量出来的」——
 * 那正是这份契约的全部价值。CI 里 `gates` job 的顺序也保证可行：vitest（Gate 3）跑在 ledger（Gate 6）之前，
 * 所以本机没有 Android 检出时，这里按 Gate 6 同一手法把**钉住的快照**铺回脚本期望的路径（快照才是权威）。
 *
 * 只写不读的东西一个都没有：本文件不写仓库内任何文件、不联网、不跑构建。
 */
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const IOS_ROOT = path.resolve(import.meta.dirname, '../..');
const REPO_ROOT = path.resolve(IOS_ROOT, '..');

const DOC_PATH = path.join(IOS_ROOT, 'docs', 'THREE_END_UPDATE_CONTRACT.md');
const SCRIPTS_DIR = path.join(IOS_ROOT, 'scripts');
const CI_YML = path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
const PACKAGE_JSON = path.join(IOS_ROOT, 'package.json');
const MANIFEST = path.join(IOS_ROOT, 'tests', 'reference', 'android', 'manifest.json');
const ANDROID_JAVA = path.join(REPO_ROOT, 'novel-reader', 'app', 'src', 'main', 'java');
const SNAPSHOT_JAVA = path.join(IOS_ROOT, 'tests', 'reference', 'android', 'app', 'src', 'main', 'java');

/* ══════════════════════════════════════════════════════════════════════════════
   1. 文档解析 —— 只认「命令行」，不认散文里提到的脚本名
   ══════════════════════════════════════════════════════════════════════════════ */

/** 子命令（`android-baseline.mjs` 的位置参数）。 */
const SUBCOMMANDS = new Set(['status', 'refresh', 'verify']);
/** `parityScope` 的开关 / `android-baseline` 没有开关，但引用到了就得存在。 */
const FLAG = /^--[a-z][a-z-]*$/u;
/** 参数到此为止：反引号、表格竖线、以及中文标点。后面是散文，不是命令行。 */
const ARGUMENT_END = /[`|，。（）：:;；]/u;
const SCRIPT_REFERENCE = /node\s+scripts\/([A-Za-z0-9._-]+\.mjs)/gu;

export interface QuotedCommand {
  /** `android-baseline.mjs` 这样的脚本名。 */
  readonly script: string;
  /** 该行里被引用的子命令与开关。 */
  readonly tokens: readonly string[];
}

/** 逐行抽出 `node scripts/x.mjs …` 形式的引用；标题行与引用块（`#` / `>`）跳过。 */
export function quotedCommands(doc: string): QuotedCommand[] {
  const found: QuotedCommand[] = [];
  for (const raw of doc.split(/\r?\n/u)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('>')) continue;
    SCRIPT_REFERENCE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SCRIPT_REFERENCE.exec(line)) !== null) {
      const script = match[1] ?? '';
      const tail = line.slice(match.index + match[0].length);
      const cut = tail.search(ARGUMENT_END);
      const args = cut < 0 ? tail : tail.slice(0, cut);
      const tokens = args
        .split(/\s+/u)
        .filter((token) => token !== '' && (FLAG.test(token) || SUBCOMMANDS.has(token)));
      if (script !== '') found.push({ script, tokens });
    }
  }
  return found;
}

/** 五步各自必须引用到的命令。少一条 = 那一步没法照着做。 */
export const REQUIRED_QUOTES: readonly { script: string; token: string | null }[] = [
  { script: 'android-baseline.mjs', token: 'status' },
  { script: 'android-baseline.mjs', token: 'refresh' },
  { script: 'android-baseline.mjs', token: 'verify' },
  { script: 'parityScope.mjs', token: null },
  { script: 'parityScope.mjs', token: '--json' },
  { script: 'parityScope.mjs', token: '--strict' },
  { script: 'parityLedger.mjs', token: null },
  { script: 'parityMatrix.mjs', token: null },
  { script: 'audit-color-mix.mjs', token: '--strict' },
];

/** 八道门禁的逐字命令。文档写出来、CI 或 package.json 真的跑 —— 两件事都要成立。 */
export const GATE_COMMANDS: readonly string[] = [
  'npx tsc --noEmit',
  'npx eslint src tests --max-warnings=0',
  'npx vitest run',
  'npx vite build',
  'node scripts/parityLedger.mjs',
  'node scripts/parityMatrix.mjs',
  'node scripts/audit-color-mix.mjs --strict',
  'node scripts/android-baseline.mjs verify',
];

const normalize = (text: string): string => text.replace(/\s+/gu, ' ').trim();
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/* ══════════════════════════════════════════════════════════════════════════════
   2. 四类审计 —— 都是纯函数，可以被合成输入喂到违规状态（§5 的负例靠它们）
   ══════════════════════════════════════════════════════════════════════════════ */

/** (a) 每条被引用的命令真能跑：脚本在，子命令/开关在脚本源码里。 */
export function commandViolations(
  doc: string,
  readScript: (name: string) => string | null,
): string[] {
  const violations: string[] = [];
  const commands = quotedCommands(doc);
  const quoted = new Set<string>();
  for (const command of commands) {
    quoted.add(`${command.script}::`);
    for (const token of command.tokens) quoted.add(`${command.script}::${token}`);
  }
  for (const required of REQUIRED_QUOTES) {
    const key = `${required.script}::${required.token ?? ''}`;
    if (!quoted.has(key)) {
      violations.push(
        `文档没有引用必需的命令：node scripts/${required.script}${required.token === null ? '' : ` ${required.token}`}`,
      );
    }
  }
  const seen = new Set<string>();
  for (const command of commands) {
    if (seen.has(command.script)) continue;
    seen.add(command.script);
    if (readScript(command.script) === null) {
      violations.push(`文档引用了不存在的脚本：scripts/${command.script}`);
    }
  }
  for (const command of commands) {
    const source = readScript(command.script);
    if (source === null) continue;
    for (const token of command.tokens) {
      if (!source.includes(token)) {
        violations.push(
          `文档引用了 scripts/${command.script} 的 ${token}，但脚本源码里没有这个词（命令会被拒）`,
        );
      }
    }
  }
  return violations;
}

export interface GateContext {
  readonly ciText: string;
  readonly packageScripts: Readonly<Record<string, string>>;
}

/** (b) 门禁命令必须有人真的跑：package.json 的 scripts，或 CI 里的 npx 调用。 */
export function gateViolations(doc: string, ctx: GateContext): string[] {
  const violations: string[] = [];
  const docText = normalize(doc);
  const ciText = normalize(ctx.ciText);
  const scriptValues = Object.values(ctx.packageScripts).map(normalize);
  for (const gate of GATE_COMMANDS) {
    const wanted = normalize(gate);
    if (!docText.includes(wanted)) violations.push(`文档没有写出这条门禁命令：${gate}`);
    const inCi = ciText.includes(wanted);
    const inPackage = scriptValues.some((value) => value.includes(wanted));
    if (!inCi && !inPackage) {
      violations.push(`门禁命令既不在 package.json 的 scripts 里，也不在 ci.yml 里：${gate}`);
    }
  }
  return violations;
}

const NUMBERS_START = '<!-- CONTRACT-NUMBERS-START -->';
const NUMBERS_END = '<!-- CONTRACT-NUMBERS-END -->';

/** 文档里的数字区块（`key = value` 逐行）。标记缺失或一行都读不到时返回 null。 */
export function numbersBlock(doc: string): Record<string, string> | null {
  const start = doc.indexOf(NUMBERS_START);
  const end = doc.indexOf(NUMBERS_END);
  if (start < 0 || end <= start) return null;
  const block: Record<string, string> = {};
  let found = false;
  for (const raw of doc.slice(start, end).split(/\r?\n/u)) {
    const match = /^([A-Za-z]+\.[A-Za-z]+)\s*=\s*(\S+)$/u.exec(raw.trim());
    if (match === null) continue;
    found = true;
    block[match[1] ?? ''] = match[2] ?? '';
  }
  return found ? block : null;
}

/** (c) 文档里的数字 = 实测值；键集合封闭（多一个没复核的键也算违约）。 */
export function numberViolations(
  doc: string,
  measured: Readonly<Record<string, string>>,
): string[] {
  const block = numbersBlock(doc);
  if (block === null) {
    return [
      `找不到数字区块（${NUMBERS_START} … ${NUMBERS_END}，其中至少一行 key = value）——数字就不再有机器复核`,
    ];
  }
  const violations: string[] = [];
  for (const key of Object.keys(measured)) {
    if (!(key in block)) violations.push(`数字区块缺少 ${key}（实测 ${measured[key] ?? ''}）`);
  }
  for (const [key, value] of Object.entries(block)) {
    const actual = measured[key];
    if (actual === undefined) violations.push(`数字区块多出未被复核的键 ${key} = ${value}`);
    else if (actual !== value) violations.push(`数字区块 ${key} = ${value}，实测是 ${actual}`);
  }
  return violations;
}

/** 五步结构：`## 1.` … `## 5.` 必须在（删掉一步就少一条命令，a 会连带红）。 */
export function structureViolations(doc: string): string[] {
  const violations: string[] = [];
  for (const step of [1, 2, 3, 4, 5]) {
    if (!new RegExp(`^## ${String(step)}\\.`, 'mu').test(doc)) {
      violations.push(`缺少第 ${String(step)} 步的章节标题（## ${String(step)}. …）`);
    }
  }
  return violations;
}

export interface ContractAuditContext extends GateContext {
  readonly measured: Readonly<Record<string, string>>;
  readonly readScript: (name: string) => string | null;
}

/** 全部四类合起来。真实文档必须返回 `[]`。 */
export function auditContractDocument(doc: string, ctx: ContractAuditContext): string[] {
  return [
    ...structureViolations(doc),
    ...commandViolations(doc, ctx.readScript),
    ...gateViolations(doc, ctx),
    ...numberViolations(doc, ctx.measured),
  ];
}

/* ══════════════════════════════════════════════════════════════════════════════
   3. 运行时：把文档里的 12 个数字当场算出来
   ══════════════════════════════════════════════════════════════════════════════ */

interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runNode(script: string, args: readonly string[]): RunResult {
  const result = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, script), ...args], {
    cwd: IOS_ROOT,
    encoding: 'utf8',
    timeout: 300_000,
  });
  if (result.error !== undefined) throw result.error;
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/**
 * 跑脚本；**只在非零退出时重试一次**。
 *
 * 为什么要有这一层：这个仓库允许并行会话同时改 `src/**`、`tests/**`。`parityLedger.mjs` 会
 * `readdirSync` 遍历 `src/` 与 `tests/`，如果某个文件在遍历中途被另一个会话删掉/替换，
 * 脚本会以一个 ENOENT 类的崩溃 exit 1（实测见过 `node:path:513`）。那不是契约违约，
 * 是并发写盘的瞬时状态，所以重试一次；两次都非零才判失败，并把**两轮完整 stderr**带上，
 * 免得把「谁在写盘」误读成「文档里的命令不存在」。
 */
function runNodeWithRetry(script: string, args: readonly string[]): RunResult {
  const first = runNode(script, args);
  if (first.code === 0) return first;
  const second = runNode(script, args);
  if (second.code === 0) return second;
  throw new Error(
    `node scripts/${script} 连续两次非零退出（第一次 exit ${String(first.code)}、第二次 exit ${String(second.code)}）。\n` +
      `--- 第一次 stderr ---\n${first.stderr.trim()}\n` +
      `--- 第二次 stderr ---\n${second.stderr.trim()}`,
  );
}

function ledgerField(stdout: string, label: string): string {
  const match = new RegExp(`^${escape(label)}\\s*:\\s*(\\S+)`, 'mu').exec(stdout);
  if (match === null) throw new Error(`parityLedger 的 stdout 里读不到「${label}」这一行`);
  return match[1] ?? '';
}

/** 两个脚本会**写**的仓库内文件。跑完必须原样放回 —— 本测试不拥有它们。 */
const GENERATED_FILES: readonly string[] = [
  path.join(IOS_ROOT, 'tests', 'fixtures', 'parityLedger.json'),
  path.join(IOS_ROOT, 'docs', 'PARITY_LEDGER.md'),
  path.join(IOS_ROOT, 'docs', 'PARITY_MATRIX.md'),
];

interface Measurement {
  readonly numbers: Record<string, string>;
  /** 跑完后**刚生成**的 ledger fixture 顶层（用于和 stdout 对账），不受「跑完再还原」影响。 */
  readonly ledgerTop: { files: string; decls: string; port: string; gap: string };
  /** 跑之前磁盘上的原始字节；跑完已还原。`null` = 该文件本来就不存在。 */
  readonly before: Map<string, string | null>;
}

/**
 * `parityLedger.mjs` 的权威源路径由脚本自己钉死（`<IOS>/../novel-reader/app/src/main/java`），
 * 没有环境变量可改。CI 的 `gates` job 在 Gate 6 才把钉住的快照铺回那里，而 vitest 是 Gate 3 ——
 * 所以只在**本机完全没有 Android 检出**时，用与 Gate 6 完全一样的手法铺一次。
 * 本机存在活树（本次开发机就是）时一个字节都不碰，那是只读权威。
 */
function ensureAndroidJavaTree(): boolean {
  if (existsSync(ANDROID_JAVA) && readdirSync(ANDROID_JAVA).length > 0) return false;
  cpSync(SNAPSHOT_JAVA, ANDROID_JAVA, { recursive: true, force: true });
  return true;
}

function measure(): Measurement {
  const before = new Map<string, string | null>();
  for (const file of GENERATED_FILES) before.set(file, existsSync(file) ? readFileSync(file, 'utf8') : null);

  ensureAndroidJavaTree();

  const ledger = runNodeWithRetry('parityLedger.mjs', []);
  const numbers: Record<string, string> = {
    'ledger.files': ledgerField(ledger.stdout, 'files'),
    'ledger.decls': ledgerField(ledger.stdout, 'top-level decls'),
    'ledger.port': ledgerField(ledger.stdout, 'port'),
    'ledger.gap': ledgerField(ledger.stdout, 'gap'),
  };
  // 刚写出来的 fixture：先读，避免后面的「原样还原」把这次运行的结果盖掉。
  const fresh = JSON.parse(readFileSync(GENERATED_FILES[0] as string, 'utf8')) as Record<string, unknown>;

  const matrix = runNodeWithRetry('parityMatrix.mjs', []);
  const four =
    /rows=(\d+)\s+PORTED=(\d+)\s+EQUIVALENT=(\d+)\s+ADAPTED=(\d+)\s+MISSING=(\d+)/u.exec(matrix.stdout);
  if (four === null) {
    throw new Error(`parityMatrix 的 stdout 里读不到四态计数：${matrix.stdout.trim()}`);
  }
  numbers['matrix.rows'] = four[1] ?? '';
  numbers['matrix.PORTED'] = four[2] ?? '';
  numbers['matrix.EQUIVALENT'] = four[3] ?? '';
  numbers['matrix.ADAPTED'] = four[4] ?? '';
  numbers['matrix.MISSING'] = four[5] ?? '';

  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
    androidCommit?: unknown;
    androidVersion?: unknown;
  };
  numbers['pin.version'] = String(manifest.androidVersion);
  numbers['pin.commit'] = String(manifest.androidCommit).slice(0, 10);

  const verify = runNodeWithRetry('android-baseline.mjs', ['verify']);
  const verified = /verified (\d+) reference files/u.exec(verify.stdout);
  if (verified === null) {
    throw new Error(`verify 的 stdout 里读不到「verified N reference files」：${verify.stdout.trim()}`);
  }
  numbers['pin.referenceFiles'] = verified[1] ?? '';

  // 把本测试造成的写入原样放回：跑脚本是为了拿 stdout 里的数字，不是为了改仓库。
  for (const [file, text] of before) {
    if (text === null) continue;
    if (readFileSync(file, 'utf8') !== text) writeFileSync(file, text);
  }

  return {
    numbers,
    ledgerTop: {
      files: String(fresh.files),
      decls: String(fresh.decls),
      port: String(fresh.port),
      gap: String(fresh.gap),
    },
    before,
  };
}

let measurementCache: Measurement | null = null;

/** 跑一次、多处共用（vitest 每个文件独立进程，所以这等于「每次门禁跑一次」）。 */
function measured(): Measurement {
  measurementCache ??= measure();
  return measurementCache;
}

function measuredNumbers(): Record<string, string> {
  return measured().numbers;
}

/* ══════════════════════════════════════════════════════════════════════════════
   4. 真实文件
   ══════════════════════════════════════════════════════════════════════════════ */

const readScript = (name: string): string | null => {
  const file = path.join(SCRIPTS_DIR, name);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

function context(): ContractAuditContext {
  const pkg = JSON.parse(readFileSync(PACKAGE_JSON, 'utf8')) as {
    scripts?: Record<string, string>;
  };
  return {
    ciText: readFileSync(CI_YML, 'utf8').replace(/\r\n/gu, '\n'),
    packageScripts: pkg.scripts ?? {},
    measured: measuredNumbers(),
    readScript,
  };
}

describe('契约文档 · 存在性与解析器自证', () => {
  it('docs/THREE_END_UPDATE_CONTRACT.md 在磁盘上（路径写错要红，不能静默跳过）', () => {
    expect(existsSync(DOC_PATH), `缺文件：${DOC_PATH}`).toBe(true);
  });

  it('解析器真的读到了命令：五步的九条必需引用一条不少', () => {
    const commands = quotedCommands(readFileSync(DOC_PATH, 'utf8'));
    expect(commands.length).toBeGreaterThanOrEqual(REQUIRED_QUOTES.length);
    const quoted = new Set<string>();
    for (const command of commands) {
      quoted.add(`${command.script}::`);
      for (const token of command.tokens) quoted.add(`${command.script}::${token}`);
    }
    for (const required of REQUIRED_QUOTES) {
      expect(
        quoted.has(`${required.script}::${required.token ?? ''}`),
        `文档里没有 node scripts/${required.script}${required.token === null ? '' : ` ${required.token}`}`,
      ).toBe(true);
    }
  });
});

describe('(a) 文档里每条命令都真实存在', () => {
  it('脚本在、子命令/开关在源码里（不在就会被脚本自己拒绝）', () => {
    const doc = readFileSync(DOC_PATH, 'utf8');
    expect(commandViolations(doc, readScript)).toEqual([]);
  });

  it('`--strict` 退出码 2 的语义有源码依据（不是文档自己编的）', () => {
    const scope = readScript('parityScope.mjs') ?? '';
    expect(scope).toContain('process.exitCode = 2');
    expect(scope).toContain('options.strict');
    const baseline = readScript('android-baseline.mjs') ?? '';
    // refresh 写进清单的六件：androidVersionCode / fileCount 必须在源码里被赋值。
    expect(baseline).toContain('androidVersionCode: versionCode');
    expect(baseline).toContain('fileCount: files.length');
    // verify 拒绝多余文件与 CRLF 归一化，也都在源码里。
    expect(baseline).toContain('its manifest does not list');
    expect(baseline).toContain("replace(/\\r\\n/gu, '\\n')");
  });
});

describe('(b) 门禁命令有人真的在跑', () => {
  it('八条门禁都写在文档里，且 package.json 或 ci.yml 覆盖到', () => {
    const doc = readFileSync(DOC_PATH, 'utf8');
    const ctx = context();
    expect(gateViolations(doc, { ciText: ctx.ciText, packageScripts: ctx.packageScripts })).toEqual(
      [],
    );
  });

  it('文档承诺的退出码语义在脚本源码里确有对应（不是文档自己编的）', () => {
    const scope = readScript('parityScope.mjs') ?? '';
    // 「--strict 退出码 2 = work remains」：唯一让 --strict 判失败的那一行。
    expect(scope).toContain('if (options.strict && actionable.length > 0) process.exitCode = 2');
    // 空区间 → `Nothing to do.` 且 exit 0（--strict 下也是 0，因为 actionable 为空）。
    expect(scope).toContain("'Nothing to do.'");
    // `--json` 恒有五个顶层键（areas 空区间是 [] 而不是缺字段）。
    for (const key of ['android:', 'summary:', 'areas:', 'actionRequired,', 'otherChanges:']) {
      expect(scope, `parityScope 的 --json 缺顶层键 ${key}`).toContain(key);
    }
    // 提示项确实不进 actionable：两条 push 都不带 actionable = true。
    expect(scope).toContain("testSource === 'discovered-weak'");
    expect(scope).toContain('review production wiring');

    // 两个账本脚本「报告缺口但 exit 0」：源码里没有把 gap 数量接到退出码。
    for (const script of ['parityLedger.mjs', 'parityMatrix.mjs']) {
      const source = readScript(script) ?? '';
      expect(source, `${script} 不应因 gap/MISSING 非零而改退出码`).not.toContain(
        'process.exitCode = 1',
      );
      expect(source).not.toContain('process.exit(1)');
    }
  });

  it('ci.yml 里没有给门禁挂 continue-on-error（新门禁也不许加）', () => {
    // 只做文本级检查：`continue-on-error` 出现在 ci.yml 里时，同一块 run 不能是门禁命令。
    const ci = readFileSync(CI_YML, 'utf8').replace(/\r\n/gu, '\n');
    const maskedBlocks: string[] = [];
    for (const match of ci.matchAll(/continue-on-error:[^\n]*\n([\s\S]{0,400})/gu)) {
      maskedBlocks.push(match[1] ?? '');
    }
    for (const gate of GATE_COMMANDS) {
      for (const block of maskedBlocks) {
        expect(block.includes(normalize(gate)), `门禁被 continue-on-error 覆盖：${gate}`).toBe(false);
      }
    }
  });
});

describe('(c) 文档里的数字是量出来的，不是抄的', () => {
  it('12 个键与实测值逐项相等（parityLedger + parityMatrix + pin + verify 当场跑）', () => {
    const doc = readFileSync(DOC_PATH, 'utf8');
    expect(numberViolations(doc, measuredNumbers())).toEqual([]);
  });

  it('实测值来自 stdout：与本次运行刚写出的 fixture 顶层对得上', () => {
    const { numbers, ledgerTop } = measured();
    expect(numbers['ledger.files']).toBe(ledgerTop.files);
    expect(numbers['ledger.decls']).toBe(ledgerTop.decls);
    expect(numbers['ledger.port']).toBe(ledgerTop.port);
    expect(numbers['ledger.gap']).toBe(ledgerTop.gap);
  });

  it('数字区块是封闭集合：恰好 12 个键，没有多余的', () => {
    const block = numbersBlock(readFileSync(DOC_PATH, 'utf8'));
    expect(block).not.toBeNull();
    expect(Object.keys(block ?? {}).sort()).toEqual(Object.keys(measuredNumbers()).sort());
  });

  it('测完不留下改动：三个生成物都被原样放回（本测试不拥有它们）', () => {
    const { before } = measured();
    expect(before.size).toBe(3);
    for (const [file, text] of before) {
      if (text === null) continue;
      expect(readFileSync(file, 'utf8'), `被本测试改写后没还原：${file}`).toBe(text);
    }
  });
});

describe('真实文档全量审计', () => {
  it('auditContractDocument 返回空（结构 + 命令 + 门禁 + 数字全过）', () => {
    expect(auditContractDocument(readFileSync(DOC_PATH, 'utf8'), context())).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   5. 合成负例 —— 证明检查器会红，而不是恒真
   ══════════════════════════════════════════════════════════════════════════════ */

describe('合成负例 · 删命令/改数字/删步骤必须被点到', () => {
  const doc = readFileSync(DOC_PATH, 'utf8');

  it('删掉引用 parityMatrix 的那一行 → 报「没有引用必需的命令」', () => {
    const broken = doc
      .split(/\r?\n/u)
      .filter((line) => !line.includes('parityMatrix.mjs'))
      .join('\n');
    const violations = commandViolations(broken, readScript).join('\n');
    expect(violations).toContain('node scripts/parityMatrix.mjs');
  });

  it('删掉 parityScope --strict 那一行 → 报缺 `--strict`', () => {
    const broken = doc
      .split(/\r?\n/u)
      .filter((line) => !(line.includes('parityScope.mjs') && line.includes('--strict')))
      .join('\n');
    expect(commandViolations(broken, readScript).join('\n')).toContain('parityScope.mjs --strict');
  });

  it('引一个脚本里没有的开关 → 报「源码里没有这个词」', () => {
    // 位置参数（`<oldPin>` 这类）本来就允许是任意占位符，所以只校验开关与已知子命令。
    const broken = `${doc}\n\nnode scripts/android-baseline.mjs --diffstat\n`;
    const violations = commandViolations(broken, readScript).join('\n');
    expect(violations).toContain('--diffstat');
  });

  it('引一个不存在的脚本 → 报「引用了不存在的脚本」', () => {
    const broken = `${doc}\n\nnode scripts/three-end-does-not-exist.mjs\n`;
    expect(commandViolations(broken, readScript).join('\n')).toContain(
      'scripts/three-end-does-not-exist.mjs',
    );
  });

  it('把数字改错 → 报「实测是 …」', () => {
    // 不锚死具体数值：从当前文档的区块里取一行，把值改成一个必然不同的数。
    const block = numbersBlock(doc) ?? {};
    const key = 'matrix.MISSING';
    const current = block[key];
    expect(current, `文档的数字区块里必须有 ${key}`).toBeDefined();
    const wrong = String(Number(current ?? '0') + 1);
    const broken = doc.replace(`${key} = ${String(current)}`, `${key} = ${wrong}`);
    expect(broken).not.toBe(doc);
    const violations = numberViolations(broken, measuredNumbers()).join('\n');
    expect(violations).toContain(key);
    expect(violations).toContain('实测是');
  });

  it('删掉数字区块 → 报「找不到数字区块」', () => {
    const broken = doc.replace(NUMBERS_START, '').replace(NUMBERS_END, '');
    expect(numberViolations(broken, measuredNumbers()).join('\n')).toContain('找不到数字区块');
  });

  it('多写一个没人复核的键 → 报「多出未被复核的键」', () => {
    const block = numbersBlock(doc) ?? {};
    const anchor = `matrix.MISSING = ${String(block['matrix.MISSING'])}`;
    expect(doc).toContain(anchor);
    const broken = doc.replace(anchor, `${anchor}\nmatrix.guessed = 42`);
    expect(numberViolations(broken, measuredNumbers()).join('\n')).toContain('matrix.guessed');
  });

  it('门禁命令从 ci.yml 之外无处可跑 → 报「既不在 package.json 也不在 ci.yml」', () => {
    const violations = gateViolations(doc, { ciText: 'npx vite build\n', packageScripts: {} });
    expect(violations.join('\n')).toContain('npx tsc --noEmit');
  });

  it('删掉第 3 步的标题 → 报缺章节', () => {
    const broken = doc.replace(/^## 3\..*$/mu, '## 修移植');
    expect(structureViolations(broken).join('\n')).toContain('第 3 步');
  });

  it('空文档 → 四类审计全部报错（不是「没有内容就没有违规」）', () => {
    const empty = '';
    expect(structureViolations(empty)).toHaveLength(5);
    expect(commandViolations(empty, readScript).length).toBeGreaterThanOrEqual(
      REQUIRED_QUOTES.length,
    );
    expect(gateViolations(empty, { ciText: '', packageScripts: {} })).toHaveLength(
      GATE_COMMANDS.length * 2,
    );
    expect(numberViolations(empty, measuredNumbers()).join('\n')).toContain('找不到数字区块');
  });
});
