#!/usr/bin/env node
/**
 * agent-panel.mjs —— 两条 mistral 通道子代理的命令行看板（网页看板的 CLI 孪生）。
 *
 * 数据采集全部委托给 `scripts/panel/collect.mjs`：网页看板与这里读同一份判定逻辑
 * （dsh 进程表 + `<label>.task.txt` 的时间戳 join + CPU 增量 + 日志新鲜度），
 * 因此两处显示的"在跑/等待/失速"不会互相打架。
 *
 * 用法：
 *   node scripts/agent-panel.mjs                 # 单次快照
 *   node scripts/agent-panel.mjs --watch         # 每秒重绘
 *   node scripts/agent-panel.mjs --json          # 机器可读
 *   node scripts/agent-panel.mjs --dir <path>    # 指定任务目录
 *   node scripts/agent-panel.mjs --all           # 连历史归档一起列（默认只列当前批次）
 *
 * 退出码：0 正常；2 任务目录不存在。
 */
import { existsSync } from 'node:fs';
import { collectAll, setTaskDir, taskDir } from './panel/collect.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : null;
};

const WATCH = flag('--watch');
const AS_JSON = flag('--json');
const dir = valueOf('--dir');
if (dir !== null) setTaskDir(dir);

if (!existsSync(taskDir())) {
  console.error(`agent-panel: 任务目录不存在：${taskDir()}`);
  process.exit(2);
}

/* ─────────────────────────── 渲染 ─────────────────────────── */

const STATUS_ICON = { running: '●', thinking: '◐', stalled: '◌', failed: '✗', done: '✓' };
const RESET = '\u001b[0m';
const DIM = '\u001b[2m';
const BOLD = '\u001b[1m';
const COLORS = {
  running: '\u001b[36m',
  thinking: '\u001b[34m',
  stalled: '\u001b[33m',
  failed: '\u001b[31m',
  done: '\u001b[32m',
};

function pad(value, width) {
  const text = String(value);
  return text.length >= width ? text.slice(0, width) : text + ' '.repeat(width - text.length);
}

function render(snapshot) {
  const a = snapshot.agents;
  const c = a.counts;
  const relays = a.relays;
  const laneNames = [...new Set(['mistral2', 'mistral3', 'mistralvibe', ...Object.keys(a.lanes)])];
  const laneText = laneNames
    .map((lane) => {
      const d = a.lanes[lane] ?? { running: 0, thinking: 0 };
      const relay = lane === 'mistralvibe' ? relays.mistralvibe : relays.vibe;
      const live = a.liveByLane[lane] ?? 0;
      return `${lane}: 在跑 ${String(d.running ?? 0)}/等 ${String(d.thinking ?? 0)} · 进程 ${String(live)} · relay ${String(relay)}`;
    })
    .join('   ');

  const head =
    `${BOLD}子代理看板${RESET}  ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}  ` +
    `${COLORS.running}● ${String(c.running)} 在跑${RESET}  ` +
    `${COLORS.thinking}◐ ${String(c.thinking)} 等模型${RESET}  ` +
    `${COLORS.stalled}◌ ${String(c.stalled)} 失速${RESET}  ` +
    `${COLORS.failed}✗ ${String(c.failed)} 失败${RESET}  ` +
    `${COLORS.done}✓ ${String(c.done)} 完成${RESET}  ` +
    `${DIM}（归档 ${String(a.archived)}）${RESET}`;
  const lanesLine = `${DIM}通道：${laneText}${RESET}`;
  const progress = `${DIM}进度：port ${String(snapshot.ledger.port)} / gap ${String(snapshot.ledger.gap)} / 声明 ${String(snapshot.ledger.decls)}` +
    ` → 声明级等价 ${snapshot.progress.donePct.toFixed(2)}%　矩阵 MISSING ${String(snapshot.matrix.missing)}` +
    `　锚点 ${snapshot.anchors.ok}/${snapshot.anchors.anchors}${RESET}`;

  const columns = `  ${pad('通道', 11)}${pad('标签', 30)}${pad('状态', 10)}${pad('步', 5)}${pad('tokens', 9)}${pad('CPU', 7)}${pad('闲置', 7)}${pad('耗时', 7)}最后动作`;
  const divider = '─'.repeat(Math.min(170, 16 + columns.length));
  const body = a.tasks
    .slice(0, 40)
    .map((row) => {
      const color = COLORS[row.status] ?? '';
      const tokens = row.tokens > 0 ? `${String(Math.round(row.tokens / 1000))}k` : '—';
      const elapsed = row.elapsedSec != null ? `${String(Math.round(row.elapsedSec / 60))}m` : '—';
      const detail =
        row.status === 'failed' || row.status === 'stalled'
          ? `${DIM}${row.errorMessage}${RESET}`
          : row.status === 'done'
            ? `${DIM}${row.finalSnippet || '(no final text)'}${RESET}`
            : row.lastAction;
      return (
        `  ${pad(row.lane, 11)}${pad(row.label, 30)}` +
        `${color}${pad(`${STATUS_ICON[row.status] ?? '?'} ${row.status}`, 10)}${RESET}` +
        `${pad(row.steps, 5)}${pad(tokens, 9)}${pad(row.cpuPct === null ? '—' : `${String(row.cpuPct)}ms`, 7)}` +
        `${pad(`${String(row.idleSec)}s`, 7)}${pad(elapsed, 7)}${detail}`
      );
    })
    .join('\n');
  const more = a.tasks.length > 40 ? `\n  ${DIM}…还有 ${String(a.tasks.length - 40)} 条${RESET}` : '';
  return `${head}\n${lanesLine}\n${progress}\n${divider}\n${columns}\n${divider}\n${body}${more}`;
}

function emit() {
  const snapshot = collectAll();
  if (AS_JSON) {
    process.stdout.write(
      `${JSON.stringify(
        {
          at: snapshot.at,
          dir: snapshot.agents.taskDir,
          counts: snapshot.agents.counts,
          lanes: snapshot.agents.lanes,
          liveByLane: snapshot.agents.liveByLane,
          relays: snapshot.agents.relays,
          processCount: snapshot.agents.processCount,
          archived: snapshot.agents.archived,
          tasks: snapshot.agents.tasks,
          ledger: snapshot.ledger,
          matrix: snapshot.matrix,
          anchors: snapshot.anchors,
          progress: snapshot.progress,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }
  process.stdout.write(`${render(snapshot)}\n`);
}

if (!WATCH) {
  emit();
} else {
  const tick = () => {
    process.stdout.write('\u001b[2J\u001b[H');
    emit();
  };
  tick();
  setInterval(tick, 2000);
}
