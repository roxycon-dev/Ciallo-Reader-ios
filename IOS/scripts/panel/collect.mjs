#!/usr/bin/env node
/**
 * collect.mjs —— 看板的唯一数据采集器（被 panel-serve.mjs 与 agent-panel.mjs 共用）。
 *
 * 设计目标（对应 YG 的三条要求）：
 *   ① 实时检测每个子代理**是否真的在工作**
 *      —— 不靠"日志 4 分钟内有写"猜，而是把 Windows 进程表里的 dsh 任务进程
 *         按「patch yml 路径 + 最近写入的 task.txt」反查回 label，再用 CPU 时间增量
 *         与日志事件流双重判定 live / thinking / stalled / idle。
 *   ② 可以查看每个子代理的会话（像 DSH 一样）
 *      —— 台账日志本身就是 dsh --json 的 NDJSON 事件流（session / status /
 *         thinking / text / tool_call / tool_result / final），这里把它还原成
 *         可按页拉的 transcript 行。
 *   ③ 实时检测移植总进度
 *      —— ledger / matrix 由 parityLedger.mjs + parityMatrix.mjs 产出；两者都是
 *         "写了才准"的脚本，所以这里只读它们写出的 tests/fixtures/parityLedger.json
 *         与 docs/PARITY_MATRIX.md（不重跑，避免每 3 秒重写仓库），并附一个
 *         轻量自检（锚点漂移、DECL_ANCHORS 与最新源码是否仍成立）。
 *
 * 只读：不写 src/、tests/、docs/。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ───────────────────────────── 路径 ───────────────────────────── */

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const ROOT = resolve(HERE, '..', '..');                 // IOS/

/**
 * 任务目录（`dsh --json` 台账所在处）。默认是调度器的固定哈希目录；
 * 允许 `--task-dir` / `CIALLO_TASK_DIR` 覆盖，便于换一台机器或换调度器实例时复用看板。
 */
let TASK_DIR =
  process.env.CIALLO_TASK_DIR ??
  join(process.env.TEMP ?? process.env.TMP ?? '.', 'ciallo-dsh-a2fb47806961458b98b867b975d0116e');

export function setTaskDir(dir) {
  if (typeof dir === 'string' && dir !== '') {
    TASK_DIR = resolve(dir);
    transcriptCache.clear();
  }
  return TASK_DIR;
}
export function taskDir() {
  return TASK_DIR;
}

const LEDGER_JSON = join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
const MATRIX_MD = join(ROOT, 'docs', 'PARITY_MATRIX.md');
const HISTORY_JSON = join(HERE, 'history.json');

/* ─────────────────────────── 小工具 ─────────────────────────── */

const now = () => Date.now();

function safeStat(p) {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

/** PowerShell 的 `*>` 会把日志写成 UTF-16LE；BOM 与"ASCII 后跟 0x00"两种都要认。 */
export function readLogText(path) {
  const bytes = readFileSync(path);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return bytes.subarray(2).toString('utf16le');
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  const probe = bytes.subarray(0, Math.min(64, bytes.length));
  let zeroAfterAscii = 0;
  for (let i = 0; i + 1 < probe.length; i += 2) {
    if (probe[i] !== 0 && probe[i + 1] === 0) zeroAfterAscii += 1;
  }
  if (zeroAfterAscii >= Math.max(4, Math.floor(probe.length / 4))) return bytes.toString('utf16le');
  return bytes.toString('utf8');
}

/* ───────────────────── 进程表：谁真的在跑 ───────────────────── */

/**
 * 进程 → label 的**确定性**配对。
 *
 * 调度器的派发序列是固定的：先写 `<label>.task.txt`，紧接着 spawn
 * `dsh --patch <lane>.yml`。于是每个 (进程, label) 候选对都有一个可计算的
 * `delta = 进程创建时间 - task.txt mtime`；正确配对必然是「delta ≥ 0 且最小」。
 *
 * 这里做**全局贪心**（按 delta 升序分配），而不是按进程顺序各自挑最近的一条 ——
 * 后者会让先处理的进程抢走本该属于别人的 label。窗口取 10 分钟：
 * 一台慢机器上 `dsh` 从 spawn 到真正建日志可以差好几分钟。
 */
const JOIN_WINDOW_MS = 10 * 60 * 1000;

function joinProcessesToLabels(liveTasks, taskFiles) {
  const pairs = [];
  for (const proc of liveTasks) {
    for (const file of taskFiles) {
      if (file.lane !== proc.lane) continue;
      const delta = (proc.startedAtMs || 0) - file.mtimeMs;
      if (proc.startedAtMs > 0 && (delta < -2000 || delta > JOIN_WINDOW_MS)) continue;
      pairs.push({ proc, label: file.label, delta: proc.startedAtMs > 0 ? delta : JOIN_WINDOW_MS });
    }
  }
  pairs.sort((a, b) => a.delta - b.delta);
  const usedProc = new Set();
  const usedLabel = new Set();
  const byLabel = new Map();
  for (const pair of pairs) {
    if (usedProc.has(pair.proc.pid) || usedLabel.has(pair.label)) continue;
    usedProc.add(pair.proc.pid);
    usedLabel.add(pair.label);
    byLabel.set(pair.label, pair.proc);
  }
  return { byLabel, usedProc };
}

/**
 * 进程 → label 的配对表所需的两份输入：
 *   · `<label>.task.txt` 的 mtime（派发时间）；
 *   · label → lane（`tasks-*.json`，按 mtime 从旧到新合并）。
 */
function buildProcessJoin() {
  const profiles = taskDirProfiles();
  const taskFiles = [];
  if (existsSync(taskDir())) {
    for (const name of readdirSync(taskDir())) {
      if (!name.endsWith('.task.txt')) continue;
      const label = basename(name, '.task.txt');
      const st = safeStat(join(taskDir(), name));
      if (st === null) continue;
      taskFiles.push({ label, mtimeMs: st.mtimeMs, lane: profiles.get(label) ?? 'unknown' });
    }
  }
  taskFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return taskFiles;
}

let cachedProfiles = null;
let cachedProfilesKey = null;
function taskDirProfiles() {
  // 任务表在调度过程中会被重写，但 readdir 的 mtime 指纹足够判断要不要重读。
  const st = safeStat(taskDir());
  const key = st === null ? 'none' : `${String(st.mtimeMs)}`;
  if (cachedProfiles !== null && cachedProfilesKey === key) return cachedProfiles;
  cachedProfiles = loadTaskProfiles();
  cachedProfilesKey = key;
  return cachedProfiles;
}

/**
 * 一次 PowerShell 往返拿全表。
 *
 * 我们关心两种进程：
 *   · `DeepSeek Harness.exe ... dsh-desktop-host/lib/cli.js --profile headless --patch <yml>`
 *     —— 一个子代理的 dsh 任务本体；
 *   · `node mistral-relay.mjs` / `node vibe-relay.mjs` —— 通道转发器（在线判定）。
 *
 * `cpuMs` 是 TotalProcessorTime，用两次采样的差值算"这一拍真的在烧 CPU 吗"；
 * `startedAtMs` 用于和 `<label>.task.txt` 的 mtime 做**确定性 join**。
 */
const PS_PROCESS_TABLE = [
  "$ErrorActionPreference='SilentlyContinue';",
  'Get-CimInstance Win32_Process |',
  "Where-Object { $_.Name -eq 'DeepSeek Harness.exe' -or $_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe' } |",
  'ForEach-Object {',
  '  $cpu = 0; $ws = 0;',
  '  try { $p = Get-Process -Id $_.ProcessId -ErrorAction Stop; $cpu = [int64]$p.TotalProcessorTime.TotalMilliseconds; $ws = [int64]$p.WorkingSet64 } catch {}',
  '  $started = 0;',
  '  try { $started = [int64](([datetime]$_.CreationDate).ToUniversalTime() - [datetime]"1970-01-01").TotalMilliseconds } catch {}',
  '  [pscustomobject]@{ pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; cpuMs = $cpu; ws = $ws; startedAtMs = $started; cmd = $_.CommandLine } | ConvertTo-Json -Compress',
  '}',
].join(' ');

export function parseProcessTable(text) {
  const rows = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      /* 半行 JSON：忽略 */
    }
  }
  return rows;
}

export function readProcessTable() {
  let out = '';
  try {
    out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_PROCESS_TABLE], {
      encoding: 'utf8',
      timeout: 20_000,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    out = String(error?.stdout ?? '');
  }
  return parseProcessTable(out);
}

export { PS_PROCESS_TABLE };

const PATCH_RE = /--patch\s+"?([^"]+?)\.yml"?/;

/**
 * 从进程表里抽出「正在跑的 dsh 任务」，按 patch 文件名给出通道名。
 * 同一条通道可能有多个进程（并发池），逐个保留。
 */
export function liveDshTasks(processTable) {
  const tasks = [];
  const relays = { mistralvibe: 0, vibe: 0 };
  for (const row of processTable) {
    const cmd = String(row.cmd ?? '');
    if (cmd === '') continue;
    if (/mistral-relay\.mjs/.test(cmd)) relays.mistralvibe += 1;
    else if (/vibe-relay\.mjs/.test(cmd)) relays.vibe += 1;
    if (!/dsh-desktop-host[\\/]lib[\\/]cli\.js/.test(cmd)) continue;
    if (!/--profile\s+headless/.test(cmd)) continue;
    const patch = PATCH_RE.exec(cmd);
    tasks.push({
      pid: row.pid,
      ppid: row.ppid,
      lane: patch === null ? 'unknown' : basename(patch[1]).replace(/\.yml$/, ''),
      cpuMs: Number(row.cpuMs ?? 0),
      startedAt: null,
    });
  }
  return { tasks, relays };
}

/* ───────────────────── 任务表：label ↔ 通道 ───────────────────── */

export function loadTaskProfiles(dir = taskDir()) {
  const map = new Map();
  if (!existsSync(dir)) return map;
  // 按修改时间从旧到新合并：同一标签被多轮登记时，最后写入的那份才算数。
  const names = readdirSync(dir)
    .filter((name) => /^tasks-.*\.json$/.test(name))
    .map((name) => ({ name, mtime: safeStat(join(dir, name))?.mtimeMs ?? 0 }))
    .sort((a, b) => a.mtime - b.mtime)
    .map((entry) => entry.name);
  for (const name of names) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch {
      continue;
    }
    for (const task of Array.isArray(parsed) ? parsed : []) {
      if (typeof task?.label !== 'string') continue;
      map.set(task.label, typeof task?.profile === 'string' ? task.profile : 'unknown');
    }
  }
  return map;
}

/* ─────────────────── 日志 → 会话（transcript） ─────────────────── */

const THINK_LIMIT = 4000;
const RESULT_LIMIT = 4000;

/**
 * 把 NDJSON 事件流解析成结构化会话。
 *
 * 事实来源是 dsh --json 的真实事件形状（逐条核过 v5-wenku-glass.log 449 行）：
 *   {"type":"session","sessionId":...,"cwd":...}
 *   {"type":"status","phase":"turn_start|step_start|step_end|turn_end","turn":n,"step":m,"usage":{...},"reason":{...}}
 *   {"type":"thinking","text":"..."}
 *   {"type":"text","text":"..."}
 *   {"type":"tool_call","callId":"...","tool":"edit","input":{...}}
 *   {"type":"tool_result","callId":"...","status":"completed","result":"..."}
 *   {"type":"final","text":"..."}
 */
export function parseTranscript(text, opts = {}) {
  const lines = text.split(/\r?\n/);
  const events = [];
  let sessionId = null;
  let cwd = null;
  let turn = 0;
  let step = 0;
  let steps = 0;
  let tokens = 0;
  let startedAtMs = null;
  let lastEventAtMs = null;
  let phase = '';
  let lastTurnReason = null;
  let finalText = '';
  let lastTool = '';
  const toolNames = new Map();
  const touchedFiles = new Map();

  for (const line of lines) {
    if (line === '' || line[0] !== '{') continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    lastEventAtMs = now();
    if (event.type === 'session') {
      sessionId = String(event.sessionId ?? '') || null;
      cwd = String(event.cwd ?? '') || null;
      continue;
    }
    if (event.type === 'status') {
      phase = String(event.phase ?? '');
      if (phase === 'turn_start') {
        startedAtMs ??= now();
        turn = Number(event.turn) || turn;
      }
      if (phase === 'step_start' || phase === 'step_end') {
        step = Math.max(step, Number(event.step) || 0);
        steps = Math.max(steps, step);
        if (event.usage !== undefined) tokens = Math.max(tokens, Number(event.usage?.totalTokens) || 0);
        if (event.turn !== undefined) turn = Number(event.turn) || turn;
      }
      if (phase === 'turn_end') {
        lastTurnReason = event.reason ?? null;
        tokens = Math.max(tokens, Number(event.usage?.totalTokens) || 0);
      }
      continue;
    }
    if (event.type === 'thinking') {
      const t = String(event.text ?? '');
      if (t.trim() !== '') events.push({ kind: 'thinking', turn, step, text: t.slice(0, THINK_LIMIT) });
      continue;
    }
    if (event.type === 'text') {
      const t = String(event.text ?? '');
      if (t.trim() !== '') events.push({ kind: 'text', turn, step, text: t });
      continue;
    }
    if (event.type === 'tool_call') {
      const tool = String(event.tool ?? '?');
      const input = event.input ?? {};
      toolNames.set(tool, (toolNames.get(tool) ?? 0) + 1);
      lastTool = tool;
      // 被改过的文件：edit/write 的 file_path 是最可靠的工作证据。
      const fp = typeof input.file_path === 'string' ? input.file_path : typeof input.path === 'string' ? input.path : null;
      if (fp !== null && (tool === 'edit' || tool === 'write' || tool === 'str-replace-editor')) {
        touchedFiles.set(fp, (touchedFiles.get(fp) ?? 0) + 1);
      }
      events.push({
        kind: 'tool_call',
        turn,
        step,
        callId: String(event.callId ?? ''),
        tool,
        summary: toolSummary(tool, input),
      });
      continue;
    }
    if (event.type === 'tool_result') {
      events.push({
        kind: 'tool_result',
        turn,
        step,
        callId: String(event.callId ?? ''),
        status: String(event.status ?? ''),
        text: String(event.result ?? '').slice(0, RESULT_LIMIT),
      });
      continue;
    }
    if (event.type === 'final') {
      finalText = String(event.text ?? '');
      events.push({ kind: 'final', turn, step, text: finalText });
    }
  }

  const tail = text.slice(-600);
  const exitMatch = /EXIT=(-?\d+)(?:\s+ELAPSED_SEC=(\d+))?/.exec(tail);
  const exited = exitMatch !== null;
  const exitCode = exitMatch === null ? null : Number(exitMatch[1]);
  const declaredElapsedSec = exitMatch === null ? null : Number(exitMatch[2] ?? 0);

  return {
    sessionId,
    cwd,
    events: opts.includeEvents === false ? undefined : events,
    steps,
    step,
    turn,
    tokens,
    phase,
    lastTurnReason,
    finalText,
    lastTool,
    toolNames: Object.fromEntries(toolNames),
    touchedFiles: [...touchedFiles.entries()].map(([file, count]) => ({ file, count })),
    exited,
    exitCode,
    declaredElapsedSec,
    lastRetry: null,
  };
}

/** 一句话概括一次工具调用（看板"最后动作"列用）。 */
export function toolSummary(tool, input) {
  const pick = input.description ?? input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query;
  if (pick === undefined || pick === null) {
    const keys = Object.keys(input ?? {});
    return keys.length === 0 ? '' : `{${keys.slice(0, 4).join(',')}}`;
  }
  return String(pick).split(/\r?\n/)[0].slice(0, 140);
}

/* ───────────────── 单任务聚合：状态机 + 缓存 ───────────────── */

/**
 * 日志很大（1 MB+ / 450 行 JSON），每 2 秒全量解析 36 份会拖死页面。
 * 这里按 `size + mtimeMs` 做内容指纹：没变就直接复用上次的解析结果。
 */
const transcriptCache = new Map();

function transcriptOf(path) {
  const st = safeStat(path);
  if (st === null) return null;
  const key = `${String(st.size)}:${String(Math.round(st.mtimeMs))}`;
  const cached = transcriptCache.get(path);
  if (cached !== undefined && cached.key === key) return cached.value;
  let text;
  try {
    text = readLogText(path);
  } catch {
    return null;
  }
  const value = parseTranscript(text);
  transcriptCache.set(path, { key, value, text });
  return value;
}

/** 会话全文（点开抽屉时才取，避免每轮都塞进 SSE）。 */
export function transcriptFor(label) {
  const path = join(taskDir(), `${label}.log`);
  if (!existsSync(path)) return null;
  const cached = transcriptCache.get(path);
  const st = safeStat(path);
  if (cached !== undefined && st !== null && cached.key === `${String(st.size)}:${String(Math.round(st.mtimeMs))}`) {
    return { label, path, text: cached.text, parsed: cached.value, mtimeMs: st.mtimeMs, size: st.size };
  }
  const text = readLogText(path);
  const parsed = parseTranscript(text);
  if (st !== null) transcriptCache.set(path, { key: `${String(st.size)}:${String(Math.round(st.mtimeMs))}`, value: parsed, text });
  return { label, path, text, parsed, mtimeMs: st?.mtimeMs ?? 0, size: st?.size ?? 0 };
}

/** 上一次采样里每个 pid 的 CPU 毫秒数，用于算增量（真正的"在干活"证据）。 */
const prevCpu = new Map();

/**
 * 汇总所有子代理。
 *
 * 存活判定（三层，全部要满足才算 working）：
 *   ① 进程层：存在一个 `--patch <lane>.yml` 的 dsh 进程，且它的 lane 与该 label 最近一次
 *      派发用的 lane 一致（tasks-*.json + task.txt 落盘顺序反查）；
 *   ② CPU 层：该进程的 CPU 时间在最近一次采样里增长过（>80ms）；
 *   ③ 日志层：日志在最近 90 秒内被写过。
 * 只满足 ③ 而 ① 不成立 → `stalled`（进程没了，日志残留）；
 * 只满足 ① 而 ②③ 不成立 → `thinking`（等模型首 token，DSH 的 LLM 延迟可以很长）。
 */
export function collectAgents(processTable = readProcessTable()) {
  const profiles = loadTaskProfiles();
  const { tasks: liveTasks, relays } = liveDshTasks(processTable);

  // ── ① 进程 → label 的确定性配对（全局贪心 join，不是猜） ──
  // 调度器的派发序列固定：写 `<label>.task.txt` → spawn `dsh --patch <lane>.yml`。
  // 所有 (进程, label) 候选取「delta = 进程创建时间 - task.txt mtime ≥ 0 且最小」，
  // 按 delta 升序全局分配，一个进程与一个 label 各占一次。
  const taskFiles = buildProcessJoin();
  const { byLabel: procByLabel, usedProc } = joinProcessesToLabels(liveTasks, taskFiles);

  const names = existsSync(taskDir()) ? readdirSync(taskDir()) : [];
  const logNames = names.filter((n) => n.endsWith('.log') && !/^(watchdog|supervisor|lane-watch)/.test(n));

  const rows = [];
  for (const name of logNames) {
    const label = basename(name, '.log');
    const path = join(taskDir(), name);
    const st = safeStat(path);
    const parsed = transcriptOf(path);
    if (parsed === null || st === null) continue;

    const lane = profiles.get(label) ?? 'unknown';
    const idleSec = Math.round((now() - st.mtimeMs) / 1000);
    const proc = procByLabel.get(label) ?? null;

    let cpuPct = null; // null = 本进程还没有上一个采样点，CPU 增量未知（≠ 0）
    let cpuDeltaMs = 0;
    if (proc !== null) {
      const before = prevCpu.get(proc.pid);
      if (before !== undefined) {
        cpuDeltaMs = Math.max(0, proc.cpuMs - before);
        cpuPct = cpuDeltaMs;
      }
      prevCpu.set(proc.pid, proc.cpuMs);
    }

    const hasResult = parsed.finalText.trim() !== '';
    // 耗时：跑着的任务用**进程创建时间**（日志文件可能是被追加的旧文件，birthtime 会骗人）；
    // 已结束的用调度器写的 ELAPSED_SEC；其余退回日志时间跨度。
    const elapsedSec =
      proc !== null && proc.startedAtMs > 0
        ? Math.round((now() - proc.startedAtMs) / 1000)
        : parsed.declaredElapsedSec !== null
          ? parsed.declaredElapsedSec
          : Math.round((now() - (st.birthtimeMs || st.mtimeMs)) / 1000);

    let status;
    if (parsed.exited) {
      const completed = parsed.lastTurnReason?.kind === 'completed';
      status = parsed.exitCode === 0 && hasResult ? 'done' : completed ? 'done' : 'failed';
    } else if (proc !== null) {
      // 进程还在。CPU 增长很少（等 LLM 回复基本 0）、但日志在写，仍然是"在跑"。
      // 阈值取 5ms 是因为一个空闲的 node 进程一个采样周期也会涨几毫秒。
      status = cpuDeltaMs > 5 || idleSec <= 30 ? 'running' : 'thinking';
    } else if (idleSec <= 90) {
      // 日志正在写、但没有配到进程：多为重跑副本（task.txt 比当前进程老很多），
      // 判定为在跑；90 秒后仍未配到进程就降到 thinking，再久一点才算失速。
      status = 'running';
    } else if (idleSec <= 240) {
      status = 'thinking';
    } else {
      status = 'stalled';
    }

    // 失败原因要**永远**带上，不能只在 failed/stalled 时才有：
    // 实测 `aborted` / `400 Function results...` 这两种会让 dsh 立刻结束，
    // 而调度器要 10 秒后才发现 —— 那 10 秒里看板显示"在跑"，运维会误判成正常。
    const lastReasonError = parsed.lastTurnReason?.error?.message ?? null;
    const errorMessage =
      lastReasonError !== null
        ? String(lastReasonError).split(/\r?\n/)[0].slice(0, 160)
        : status === 'stalled'
          ? `进程消失，${String(idleSec)}s 未写日志`
          : status === 'failed'
            ? parsed.exitCode === null
              ? 'turn 未完成且无退出码'
              : `exit ${String(parsed.exitCode)}`
            : '';

    rows.push({
      label,
      lane,
      profile: lane,
      status,
      phase: parsed.phase,
      turn: parsed.turn,
      step: parsed.step,
      steps: parsed.steps,
      tokens: parsed.tokens,
      elapsedSec,
      idleSec,
      exitCode: parsed.exitCode,
      cpuPct,
      pid: proc?.pid ?? null,
      lastTool: parsed.lastTool,
      lastAction: lastToolLine(parsed),
      errorMessage,
      finalSnippet: parsed.finalText.replace(/\s+/g, ' ').trim().slice(0, 220),
      touched: parsed.touchedFiles.slice(0, 6),
      toolNames: parsed.toolNames,
      mtimeMs: st.mtimeMs,
      birthMs: proc !== null && proc.startedAtMs > 0 ? proc.startedAtMs : st.birthtimeMs || st.mtimeMs,
      logPath: path,
      hasTranscript: true,
    });
  }

  // 运行中/思考中优先，其次失速、失败、完成，最后按最近活动。
  const rank = { running: 0, thinking: 1, stalled: 2, failed: 3, done: 4 };

  // 归档：日志停在几小时前、且通道名都没登记过（`unknown`）= 历史批次残留。
  // 面板不该把 400 份旧日志混进"当前子代理"，否则"是否在工作"永远被噪声淹没。
  const ARCHIVE_AFTER_SEC = 2 * 60 * 60;
  let archived = 0;
  const current = rows.filter((row) => {
    const stale = row.idleSec > ARCHIVE_AFTER_SEC && row.status !== 'running' && row.status !== 'thinking';
    if (!stale) return true;
    if (row.lane === 'unknown' || row.status === 'stalled') {
      archived += 1;
      return false;
    }
    return true;
  });
  current.sort((a, b) => rank[a.status] - rank[b.status] || b.mtimeMs - a.mtimeMs);

  const counts = { running: 0, thinking: 0, stalled: 0, failed: 0, done: 0 };
  const lanes = {};
  for (const row of current) {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    const lane = row.lane;
    lanes[lane] = lanes[lane] ?? { running: 0, thinking: 0, stalled: 0, failed: 0, done: 0, total: 0 };
    lanes[lane][row.status] = (lanes[lane][row.status] ?? 0) + 1;
    lanes[lane].total += 1;
  }

  // 未被任何 label 认领的进程 = 有一个活进程但日志还没建出来（刚 spawn）。
  const orphanPids = new Set(liveTasks.map((p) => p.pid).filter((pid) => !usedProc.has(pid)));
  const orphans = [];
  for (const proc of liveTasks) {
    if (!orphanPids.has(proc.pid)) continue;
    orphans.push({ lane: proc.lane, pid: proc.pid, cpuMs: proc.cpuMs, startedAtMs: proc.startedAtMs });
  }
  const liveByLane = {};
  for (const proc of liveTasks) liveByLane[proc.lane] = (liveByLane[proc.lane] ?? 0) + 1;

  return {
    at: new Date().toISOString(),
    taskDir: taskDir(),
    counts,
    lanes,
    liveByLane,
    relays,
    processCount: liveTasks.length,
    archived,
    orphans,
    tasks: current,
  };
}

/**
 * 「最后动作」：优先**工具调用**（它在做什么），其次最后一段正文/思考。
 *
 * 只回退到 `tool_result` 当整份日志一次工具调用都没有 —— 否则满屏都是
 * `← completed: <path>…` 这种无信息量的回声（旧看板最刺眼的问题）。
 */
function lastToolLine(parsed) {
  const events = parsed.events ?? [];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.kind === 'tool_call') return `${e.tool}: ${e.summary}`;
  }
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.kind === 'text' || e.kind === 'thinking') {
      const line = e.text.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
      if (line.trim() !== '') return line.trim().slice(0, 140);
    }
  }
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.kind === 'tool_result') return `← ${e.status}: ${e.text.split(/\r?\n/)[0].slice(0, 100)}`;
  }
  return parsed.finalText.split(/\r?\n/)[0]?.slice(0, 120) ?? '';
}

/* ───────────────────────── 移植总进度 ───────────────────────── */

/** 读 `tests/fixtures/parityLedger.json`（不重跑脚本，避免每 2 秒重写仓库）。 */
export function readLedger() {
  const st = safeStat(LEDGER_JSON);
  if (st === null) return { available: false, mtimeMs: 0 };
  let data;
  try {
    data = JSON.parse(readFileSync(LEDGER_JSON, 'utf8'));
  } catch {
    return { available: false, mtimeMs: st.mtimeMs };
  }
  const counts = { port: 0, named: 0, adapt: 0, gap: 0 };
  const byFile = new Map();
  for (const file of data.scan ?? []) {
    for (const decl of file.decls ?? []) {
      counts[decl.status] = (counts[decl.status] ?? 0) + 1;
      if (decl.status === 'gap') byFile.set(file.rel, (byFile.get(file.rel) ?? 0) + 1);
    }
  }
  return {
    available: true,
    mtimeMs: st.mtimeMs,
    files: data.files,
    lines: data.lines,
    nonBlank: data.nonBlank,
    decls: data.decls,
    ...counts,
    gapFiles: [...byFile.entries()]
      .map(([rel, count]) => ({ rel, count }))
      .sort((a, b) => b.count - a.count),
  };
}

/**
 * 四态矩阵。
 *
 * 只解析 `docs/PARITY_MATRIX.md`（`scripts/parityMatrix.mjs` 写的），
 * **不重跑矩阵脚本** —— 它每跑一次都会重写 PARITY_MATRIX.md，
 * 让看板每 2 秒重写一次仓库是不可接受的副作用。
 *
 * 两种格式都要认：
 *   · 文档里的汇总行：`**当前统计**：\`PORTED 189\` / \`EQUIVALENT 161\` / ...`
 *   · 脚本 stdout：`rows=503 PORTED=189 EQUIVALENT=161 ADAPTED=0 MISSING=153`
 */
export function readMatrix() {
  const st = safeStat(MATRIX_MD);
  if (st === null) return { available: false, mtimeMs: 0 };
  let text;
  try {
    text = readFileSync(MATRIX_MD, 'utf8');
  } catch {
    return { available: false, mtimeMs: st.mtimeMs };
  }
  const stat = /当前统计\*\*：`PORTED\s+(\d+)`\s*\/\s*`EQUIVALENT\s+(\d+)`\s*\/\s*`ADAPTED\s+(\d+)`\s*\/\s*`MISSING\s+(\d+)`/.exec(text);
  let ported;
  let equivalent;
  let adapted;
  let missing;
  if (stat !== null) {
    [, ported, equivalent, adapted, missing] = stat.map(Number);
  } else {
    const grab = (key) => {
      const m = new RegExp(String.raw`\b${key}=(\d+)`).exec(text);
      return m === null ? null : Number(m[1]);
    };
    ported = grab('PORTED');
    equivalent = grab('EQUIVALENT');
    adapted = grab('ADAPTED');
    missing = grab('MISSING');
  }
  // rows：文档里写作「（合计 503 = 503 个 Kotlin 文件）」；找不到就退回 ledger。
  const rowsMatch = /合计\s+(\d+)\s*=\s*(\d+)\s*个 Kotlin 文件/.exec(text);
  const rows = rowsMatch === null ? null : Number(rowsMatch[1]);
  if (ported === null || equivalent === null || adapted === null || missing === null) {
    return { available: false, mtimeMs: st.mtimeMs };
  }
  const generatedMatch = /## 实测口径（(\d{4}-\d{2}-\d{2})）/.exec(text);
  return {
    available: true,
    mtimeMs: st.mtimeMs,
    generatedAt: generatedMatch === null ? null : generatedMatch[1],
    rows: rows ?? ported + equivalent + adapted + missing,
    ported,
    equivalent,
    adapted,
    missing,
  };
}

/**
 * 进度自检：账本数字只有在 `parityLedger.mjs` 能跑通时才可信。
 * 这里跑一个**只读**的锚点漂移检查（不重写任何文件），
 * 一旦漂移就把具体条目抛到看板上——这正是"看板显示 0 但其实没人知道为什么"的根因。
 */
export function anchorSelfCheck() {
  const scriptPath = join(ROOT, 'scripts', 'parityLedger.mjs');
  if (!existsSync(scriptPath)) return { available: false, anchors: 0, bad: [] };
  let source;
  try {
    source = readFileSync(scriptPath, 'utf8');
  } catch {
    return { available: false, anchors: 0, bad: [] };
  }
  const head = 'const DECL_ANCHORS = {';
  const start = source.indexOf(head);
  if (start < 0) return { available: false, anchors: 0, bad: [] };
  const close = source.indexOf('\n};', start + head.length);
  const block = source.slice(start + head.length, close);
  const RE = /'([^']+)':\s*\{\s*target:\s*'([^']+)',\s*line:\s*(\d+),\s*symbol:\s*'([^']+)',\s*\},/g;

  const codeCache = new Map();
  const codeOf = (rel) => {
    if (codeCache.has(rel)) return codeCache.get(rel);
    const abs = join(ROOT, rel);
    if (!existsSync(abs)) {
      codeCache.set(rel, null);
      return null;
    }
    const lines = codeOnlyLines(readFileSync(abs, 'utf8'));
    codeCache.set(rel, lines);
    return lines;
  };

  /**
   * 判定与 `parityLedger.mjs` 的 `resolveAnchor` **必须逐条对齐**，否则会出现
   * 「账本自愈通过、看板报 3 条漂移」这种自相矛盾 —— 实测就发生过。
   *
   * 判定顺序（与账本一致）：
   *   ① 表里行号在界内、该行是代码行、且 symbol 落在 ±3 行内  → ok（healed=false）
   *   ② 否则在整份文件的代码行里找 symbol 的唯一出现点（跳过 import 行）→ ok（healed=true, foundAt）
   *   ③ 全文件都找不到 → bad（实现被删/改名，必须人来改表）
   */
  const bad = [];
  const healed = [];
  let anchors = 0;
  for (const m of block.matchAll(RE)) {
    const [, key, target, lineRaw, symbol] = m;
    anchors += 1;
    const line = Number(lineRaw);
    const code = codeOf(target);
    if (code === null) {
      bad.push({ key, target, line, symbol, reason: 'missing-file' });
      continue;
    }
    const re = new RegExp(`\\b${symbol.replace(/\$/g, '\\$')}\\b`);
    const inWindow = (at) => {
      for (let i = Math.max(1, at - 3); i <= Math.min(code.length, at + 3); i += 1) {
        if (re.test(code[i - 1] ?? '')) return true;
      }
      return false;
    };

    if (line >= 1 && line <= code.length) {
      const atLine = code[line - 1] ?? '';
      if (atLine.trim() !== '' && inWindow(line)) continue; // ① 原样成立
    }

    // ② 自愈：整份文件找唯一出现点（跳过 import / 再导出语句）
    let foundAt = null;
    for (let i = 1; i <= code.length; i += 1) {
      const text = code[i - 1] ?? '';
      if (!re.test(text)) continue;
      if (/^\s*(import|export\s+\{[^}]*\}\s+from)\b/.test(text)) continue;
      foundAt = i;
      break;
    }
    if (foundAt !== null) {
      healed.push({ key, target, line, symbol, foundAt });
      continue;
    }
    bad.push({ key, target, line, symbol, reason: 'missing-symbol' });
  }
  return { available: true, anchors, ok: anchors - bad.length, bad, healed };
}

/**
 * 注释、字符串字面量与**正则字面量**替换成等长空白（与 `parityLedger.mjs` 同一套语义）。
 *
 * 正则必须单独处理：`/["']?/` 里的 `'` 若被当成字符串开头，整份文件从那一刻起
 * 会被当作字符串吞掉，落点就会全部误报成"注释行"。这是账本与看板都踩过的真 bug。
 */
function codeOnlyLines(source) {
  const out = [];
  let cur = '';
  let i = 0;
  const n = source.length;
  let mode = 'code';
  let prevSignificant = '';
  let inClass = false;

  const isRegexStart = () => prevSignificant === '' || '([{,;:!&|?=+-*%<>~^'.includes(prevSignificant);

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '\n') {
      out.push(cur);
      cur = '';
      if (mode === 'line') mode = 'code';
      if (mode === 'regex') {
        mode = 'code';
        inClass = false;
      }
      prevSignificant = '';
      i += 1;
      continue;
    }
    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        cur += '  ';
        i += 2;
      } else if (ch === '/' && next === '*') {
        mode = 'block';
        cur += '  ';
        i += 2;
      } else if (ch === '/' && isRegexStart()) {
        mode = 'regex';
        inClass = false;
        cur += ' ';
        i += 1;
      } else if (ch === '"' && source.startsWith('"""', i)) {
        mode = 'raw';
        cur += '   ';
        i += 3;
      } else if (ch === '"') {
        mode = 'str';
        cur += ' ';
        i += 1;
      } else if (ch === "'") {
        mode = 'char';
        cur += ' ';
        i += 1;
      } else {
        if (ch !== ' ' && ch !== '\t' && ch !== '\r') prevSignificant = ch;
        cur += ch;
        i += 1;
      }
      continue;
    }
    if (mode === 'line') {
      cur += ' ';
      i += 1;
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        cur += '  ';
        i += 2;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'regex') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if (inClass) {
        if (ch === ']') inClass = false;
        cur += ' ';
        i += 1;
      } else if (ch === '[') {
        inClass = true;
        cur += ' ';
        i += 1;
      } else if (ch === '/') {
        mode = 'code';
        prevSignificant = '/';
        cur += ' ';
        i += 1;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'str' || mode === 'char') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if ((mode === 'str' && ch === '"') || (mode === 'char' && ch === "'")) {
        mode = 'code';
        prevSignificant = 'x';
        cur += ' ';
        i += 1;
      } else {
        cur += ' ';
        i += 1;
      }
    } else {
      if (source.startsWith('"""', i)) {
        mode = 'code';
        prevSignificant = 'x';
        cur += '   ';
        i += 3;
      } else {
        cur += ' ';
        i += 1;
      }
    }
  }
  out.push(cur);
  return out;
}

/* ───────────────────── 历史采样（进度随时间） ───────────────────── */

export function pushHistory(sample) {
  let hist = [];
  if (existsSync(HISTORY_JSON)) {
    try {
      hist = JSON.parse(readFileSync(HISTORY_JSON, 'utf8'));
    } catch {
      hist = [];
    }
  }
  const last = hist[hist.length - 1];
  // 只有数字变了才记一条，避免把 3 秒采样刷成上万个点。
  if (
    last === undefined ||
    last.gap !== sample.gap ||
    last.port !== sample.port ||
    last.agentsRunning !== sample.agentsRunning ||
    Date.parse(sample.at) - Date.parse(last.at) > 15 * 60 * 1000
  ) {
    hist.push(sample);
    if (hist.length > 2000) hist = hist.slice(-2000);
    try {
      writeFileSync(HISTORY_JSON, JSON.stringify(hist), 'utf8');
    } catch {
      /* 写不进去不影响看板 */
    }
  }
  return hist;
}

export function readHistory() {
  if (!existsSync(HISTORY_JSON)) return [];
  try {
    return JSON.parse(readFileSync(HISTORY_JSON, 'utf8'));
  } catch {
    return [];
  }
}

/* ───────────────────── 派发队列（调度器状态） ───────────────────── */

/**
 * 读调度器的状态快照（`supervisorN-state.json`），给看板补上"队列里还剩什么"。
 *
 * 为什么需要它：看板只能看见**已经在跑**的任务（它们才有日志），
 * 而"这一轮还剩多少没派、哪条通道被饿着"是主控判断要不要加派/改表的唯一依据。
 * 调度器把 `pending` 写进状态文件后，这里只读不写。
 *
 * 按文件名里的数字取最新一版（supervisor3 > supervisor2 > supervisor），
 * 这样换调度器时不用改代码。
 */
export function readSupervisor() {
  if (!existsSync(taskDir())) return { available: false };
  const candidates = readdirSync(taskDir())
    .filter((n) => /^supervisor\d+-state\.json$/.test(n))
    .map((n) => ({
      name: n,
      version: Number(/^supervisor(\d+)-state\.json$/.exec(n)[1]),
      mtimeMs: safeStat(join(taskDir(), n))?.mtimeMs ?? 0,
    }))
    .sort((a, b) => b.version - a.version || b.mtimeMs - a.mtimeMs);
  const latest = candidates[0];
  if (latest === undefined) return { available: false };
  let data;
  try {
    data = JSON.parse(readFileSync(join(taskDir(), latest.name), 'utf8'));
  } catch {
    return { available: false };
  }
  const pending = Array.isArray(data.pending) ? data.pending : [];
  const runningByLane = {};
  for (const row of Array.isArray(data.running) ? data.running : []) {
    if (typeof row?.profile === 'string' && row.profile !== '') runningByLane[row.profile] = row.count;
  }
  return {
    available: true,
    file: latest.name,
    at: data.at ?? null,
    queue: Number(data.queue ?? pending.length),
    finished: Number(data.finished ?? 0),
    failed: Number(data.failed ?? 0),
    pool: data.pool ?? {},
    lanes: data.lanes ?? {},
    runningByLane,
    pending: pending.map((p) => ({ label: p.label, profile: p.profile, attempt: p.attempt ?? 0 })),
  };
}

/* ───────────────────────── 一次完整快照 ───────────────────────── */

export function collectAll(processTable = readProcessTable()) {
  const ledger = readLedger();
  const matrix = readMatrix();
  const agents = collectAgents(processTable);
  const anchors = anchorSelfCheck();
  const supervisor = readSupervisor();
  const total = (ledger.port ?? 0) + (ledger.adapt ?? 0) + (ledger.gap ?? 0) + (ledger.named ?? 0);
  const donePct = total === 0 ? 0 : ((ledger.port + ledger.adapt) / total) * 100;
  const snapshot = {
    at: new Date().toISOString(),
    ledger,
    matrix,
    anchors,
    agents,
    supervisor,
    progress: {
      total,
      donePct,
      gapPct: total === 0 ? 0 : (ledger.gap / total) * 100,
      rowsDonePct: matrix.available && matrix.rows > 0 ? ((matrix.ported + matrix.equivalent) / matrix.rows) * 100 : 0,
      // 这一轮派发的完成度：已完成 /（已完成 + 失败 + 在跑 + 待派）
      roundTotal:
        (supervisor.finished ?? 0) + (supervisor.failed ?? 0) + (agents.counts.running ?? 0) + (supervisor.queue ?? 0),
      roundDonePct: 0,
    },
    health: {
      ledgerRunnable: anchors.bad.length === 0,
      ledgerStaleSec: ledger.available ? Math.round((Date.now() - ledger.mtimeMs) / 1000) : null,
      matrixStaleSec: matrix.available ? Math.round((Date.now() - matrix.mtimeMs) / 1000) : null,
    },
  };
  const roundTotal = snapshot.progress.roundTotal;
  snapshot.progress.roundDonePct = roundTotal === 0 ? 0 : ((supervisor.finished ?? 0) / roundTotal) * 100;
  snapshot.history = pushHistory({
    at: snapshot.at,
    port: ledger.port ?? 0,
    gap: ledger.gap ?? 0,
    adapt: ledger.adapt ?? 0,
    named: ledger.named ?? 0,
    pct: Number(donePct.toFixed(3)),
    missing: matrix.available ? matrix.missing : null,
    agentsRunning: agents.counts.running ?? 0,
  });
  return snapshot;
}
