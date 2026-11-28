#!/usr/bin/env node
/**
 * panel-serve.mjs —— 移植进度 / 子代理 实时看板服务。
 *
 * 与旧版的三点不同（对应 YG 的要求）：
 *
 *   ① **实时**：旧版每 3 秒重跑 `parityLedger.mjs`（1.7s/次、且会重写仓库里 5 个文件），
 *      页面靠轮询 `panel-data.json`。新版改成 **SSE 长连接**（`/api/events`），
 *      每 2 秒把内存里的快照推给浏览器；账本与矩阵只**读**它们写出的产物，
 *      重跑变成显式动作（`POST /api/refresh`）。
 *
 *   ② **每个子代理是否真的在工作**：见 `collect.mjs` 的三层判定
 *      （dsh 进程表 + CPU 增量 + 日志新鲜度），不再是"日志 4 分钟内有写"这种猜测。
 *
 *   ③ **可以查看每个子代理的会话**：`GET /api/agent/<label>` 把那份
 *      `dsh --json` 的 NDJSON 台账还原成 DSH 那样的会话流
 *      （thinking / 正文 / 工具调用 / 工具结果 / 最终答复），支持分页。
 *
 * 用法：
 *   node scripts/panel-serve.mjs                 # http://127.0.0.1:5661
 *   node scripts/panel-serve.mjs --port 5700
 *   node scripts/panel-serve.mjs --interval 1500
 *   node scripts/panel-serve.mjs --once          # 只打印一份快照，不起服务
 *   node scripts/panel-serve.mjs --task-dir <dir>
 *
 * 只读：不写 src/、tests/，不改 docs/ —— 唯一会写的动作是用户点「重跑账本」
 * （`POST /api/refresh`），它会调用 `parityLedger.mjs` 与 `parityMatrix.mjs`，
 * 与手工在终端里跑那两条命令等价。
 */
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROOT,
  anchorSelfCheck,
  collectAll,
  readHistory,
  readLedger,
  readMatrix,
  readProcessTable,
  setTaskDir,
  taskDir,
  transcriptFor,
} from './panel/collect.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PANEL_DIR = join(HERE, 'panel');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : null;
};

const PORT = Number(valueOf('--port') ?? '5661');
const ONCE = flag('--once');
const INTERVAL_MS = Number(valueOf('--interval') ?? '2000');

/* ───────────────────────── 快照缓存 ───────────────────────── */

/**
 * 单飞：多个浏览器标签 + SSE 推送会同时要快照。
 * 用一份"进行中"的 promise 合并，避免 8 个流各跑一次 PowerShell 进程表。
 */
let inflight = null;
let cached = null;

function snapshotAsync() {
  if (inflight !== null) return inflight;
  inflight = new Promise((resolvePromise) => {
    // 进程表用异步 execFile，别用 execFileSync 卡住整个事件循环（SSE 会掉线）。
    const ps = [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        "$ErrorActionPreference='SilentlyContinue';",
        'Get-CimInstance Win32_Process |',
        "Where-Object { $_.Name -eq 'DeepSeek Harness.exe' -or $_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe' } |",
        'ForEach-Object {',
        '  $cpu = 0; $ws = 0;',
        '  try { $p = Get-Process -Id $_.ProcessId -ErrorAction Stop; $cpu = [int64]$p.TotalProcessorTime.TotalMilliseconds; $ws = [int64]$p.WorkingSet64 } catch {}',
        '  [pscustomobject]@{ pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; cpuMs = $cpu; ws = $ws; cmd = $_.CommandLine } | ConvertTo-Json -Compress',
        '}',
      ].join(' '),
    ];
    execFile('powershell.exe', ps, { encoding: 'utf8', timeout: 20_000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
      const text = typeof stdout === 'string' && stdout !== '' ? stdout : String(error?.stdout ?? '');
      const table = [];
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          table.push(JSON.parse(trimmed));
        } catch {
          /* 半行 JSON */
        }
      }
      let snapshot;
      try {
        snapshot = collectAll(table.length > 0 ? table : readProcessTable());
      } catch (err) {
        snapshot = cached ?? { at: new Date().toISOString(), error: String(err?.message ?? err) };
      }
      cached = snapshot;
      inflight = null;
      resolvePromise(snapshot);
    });
  });
  return inflight;
}

function snapshotSync() {
  if (cached !== null) return cached;
  return collectAll();
}

/* ─────────────────────────── HTTP ─────────────────────────── */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const json = (res, body, status = 200) => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
};

/** 会话分页：默认最后 200 条（新的一屏就够），`?offset=` 往前翻。 */
function transcriptPage(label, offset, limit) {
  const raw = transcriptFor(label);
  if (raw === null) return null;
  const events = raw.parsed.events ?? [];
  const total = events.length;
  const start = Math.max(0, Math.min(total, offset < 0 ? total + offset : total - offset - limit));
  const end = Math.min(total, start + limit);
  return {
    label,
    sessionId: raw.parsed.sessionId,
    cwd: raw.parsed.cwd,
    size: raw.size,
    mtimeMs: raw.mtimeMs,
    total,
    start,
    end,
    events: events.slice(start, end),
    stats: {
      steps: raw.parsed.steps,
      turn: raw.parsed.turn,
      tokens: raw.parsed.tokens,
      toolNames: raw.parsed.toolNames,
      touchedFiles: raw.parsed.touchedFiles,
      exited: raw.parsed.exited,
      exitCode: raw.parsed.exitCode,
      lastTurnReason: raw.parsed.lastTurnReason,
      finalText: raw.parsed.finalText.slice(0, 4000),
    },
  };
}

/** 缺口明细：某个 Kotlin 文件下还没对位的声明（读 ledger fixture，只读）。 */
function gapDetail(rel) {
  const path = join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
  if (!existsSync(path)) return null;
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const file = (data.scan ?? []).find((f) => f.rel === rel);
  if (file === undefined) return null;
  return {
    rel: file.rel,
    lines: file.lines,
    owners: file.owners ?? [],
    decls: (file.decls ?? []).map((d) => ({ name: d.name, line: d.line, kind: d.kind, status: d.status })),
  };
}

/** 缺口清单（按文件聚合），给看板的"下一步派发"用。 */
function gapList() {
  const path = join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const rows = [];
  for (const file of data.scan ?? []) {
    const gaps = (file.decls ?? []).filter((d) => d.status === 'gap');
    if (gaps.length === 0) continue;
    rows.push({
      rel: file.rel,
      count: gaps.length,
      decls: gaps.map((d) => ({ name: d.name, line: d.line, kind: d.kind })),
      owners: file.owners ?? [],
    });
  }
  return rows.sort((a, b) => b.count - a.count);
}

/**
 * 重跑账本（会重写 docs/PARITY_LEDGER.md、docs/PARITY_MATRIX.md 与 fixture）。
 * 这是**显式动作**，页面上的按钮才触发；SSE 的常规采样从不调用它。
 */
function refreshLedger(callback) {
  const run = (script, next) => {
    execFile('node', [join(ROOT, script)], { cwd: ROOT, timeout: 180_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      next({
        script,
        ok: error === null,
        stdout: String(stdout ?? '').slice(-4000),
        stderr: String(stderr ?? '').slice(-4000),
      });
    });
  };
  run('scripts/parityLedger.mjs', (ledgerRun) => {
    if (!ledgerRun.ok) {
      callback({ ledger: ledgerRun, matrix: null, ledgerData: readLedger(), matrixData: readMatrix(), anchors: anchorSelfCheck() });
      return;
    }
    run('scripts/parityMatrix.mjs', (matrixRun) => {
      callback({
        ledger: ledgerRun,
        matrix: matrixRun,
        ledgerData: readLedger(),
        matrixData: readMatrix(),
        anchors: anchorSelfCheck(),
      });
    });
  });
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${String(PORT)}`);
  const pathname = url.pathname;

  /* ── SSE：主推送通道 ── */
  if (pathname === '/api/events') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    let closed = false;
    const send = (snapshot) => {
      if (closed) return;
      res.write(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
    };
    send(snapshotSync());
    const timer = setInterval(() => {
      snapshotAsync().then(send, () => {
        /* 单次采集失败：保持连接，下一拍再试 */
      });
    }, INTERVAL_MS);
    const beat = setInterval(() => {
      if (!closed) res.write(': ping\n\n');
    }, 15_000);
    req.on('close', () => {
      closed = true;
      clearInterval(timer);
      clearInterval(beat);
    });
    return;
  }

  /* ── 快照 ── */
  if (pathname === '/api/state') {
    json(res, snapshotSync());
    return;
  }
  if (pathname === '/api/history') {
    json(res, readHistory());
    return;
  }
  if (pathname === '/api/gaps') {
    json(res, gapList());
    return;
  }
  if (pathname === '/api/gap') {
    const rel = url.searchParams.get('rel') ?? '';
    const detail = rel === '' ? null : gapDetail(rel);
    json(res, detail ?? { error: 'not found' }, detail === null ? 404 : 200);
    return;
  }

  /* ── 单个子代理的会话 ── */
  const agentMatch = /^\/api\/agent\/([^/]+)(\/raw)?$/.exec(pathname);
  if (agentMatch !== null) {
    const label = decodeURIComponent(agentMatch[1]);
    if (label.includes('..') || label.includes('/') || label.includes('\\')) {
      json(res, { error: 'bad label' }, 400);
      return;
    }
    if (agentMatch[2] === '/raw') {
      const raw = transcriptFor(label);
      if (raw === null) {
        json(res, { error: 'no such log' }, 404);
        return;
      }
      const tail = url.searchParams.get('tail');
      const lines = raw.text.split(/\r?\n/);
      const body = tail === null ? raw.text : lines.slice(-Number(tail)).join('\n');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(body);
      return;
    }
    const limit = Math.max(20, Math.min(2000, Number(url.searchParams.get('limit') ?? '200')));
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const page = transcriptPage(label, offset, limit);
    if (page === null) {
      json(res, { error: 'no such log' }, 404);
      return;
    }
    json(res, page);
    return;
  }

  /* ── 显式重跑账本 ── */
  if (pathname === '/api/refresh') {
    refreshLedger((result) => json(res, result));
    return;
  }

  /* ── 任务清单（供看板显示"这一轮的派发队列"） ── */
  if (pathname === '/api/tasks') {
    const names = existsSync(taskDir())
      ? readdirSync(taskDir())
          .filter((n) => /^tasks-.*\.json$/.test(n))
          .map((n) => ({ name: n, mtimeMs: statSync(join(taskDir(), n)).mtimeMs }))
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
      : [];
    const latest = names[0];
    let tasks = [];
    if (latest !== undefined) {
      try {
        const parsed = JSON.parse(readFileSync(join(taskDir(), latest.name), 'utf8'));
        tasks = (Array.isArray(parsed) ? parsed : []).map((t) => ({ label: t.label, profile: t.profile, prompt: String(t.prompt ?? '').slice(0, 400) }));
      } catch {
        tasks = [];
      }
    }
    json(res, { dir: taskDir(), files: names.slice(0, 20), latest: latest?.name ?? null, tasks });
    return;
  }

  /* ── 静态文件 ── */
  // 浏览器会自动请求 favicon；回 204 而不是 404，console 就不会留红点。
  if (pathname === '/favicon.ico') {
    res.writeHead(204, { 'cache-control': 'public, max-age=86400' });
    res.end();
    return;
  }
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = resolve(PANEL_DIR, rel);
  if (!target.startsWith(PANEL_DIR) || !existsSync(target)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[extname(target)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  res.end(readFileSync(target));
});

if (ONCE) {
  const data = collectAll();
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  process.stderr.write(
    `port ${String(data.ledger.port)} / gap ${String(data.ledger.gap)} → 声明级等价 ${data.progress.donePct.toFixed(2)}%` +
      ` · 子代理 running ${String(data.agents.counts.running)} thinking ${String(data.agents.counts.thinking)}\n`,
  );
} else {
  // 启动前预热一次缓存，页面第一帧就有数字。
  collectAll();
  server.listen(PORT, '127.0.0.1', () => {
    const panelFiles = existsSync(PANEL_DIR) ? readdirSync(PANEL_DIR).join(', ') : '(missing)';
    console.log(`移植进度看板: http://127.0.0.1:${String(PORT)}/`);
    console.log(`  任务目录 ${taskDir()}`);
    console.log(`  会话来源 ${existsSync(taskDir()) ? readdirSync(taskDir()).filter((n) => n.endsWith('.log')).length : 0} 份 dsh --json 台账`);
    console.log(`  SSE 推送间隔 ${String(INTERVAL_MS)}ms；静态资源 ${panelFiles}`);
  });
}

// 兜底：任何单次采集异常都不许把服务带走（旧版就栽在这上面，页面直接白屏）。
process.on('uncaughtException', (err) => {
  console.error(`[panel-serve] UNCAUGHT ${err?.stack ?? err}`);
});
process.on('unhandledRejection', (err) => {
  console.error(`[panel-serve] UNHANDLED ${err?.stack ?? err}`);
});
