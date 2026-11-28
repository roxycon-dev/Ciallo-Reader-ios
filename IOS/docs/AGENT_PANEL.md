# 子代理看板

两条 mistral 通道上跑的 CLI 子代理（`dsh --profile headless`）原本是不可见的：它们不是 DSH 自带
agent，不占会话面板，日志落在 `%TEMP%/ciallo-dsh-<hash>/<label>.log`。这个脚本把它们列成一张表，
口径尽量对齐 DSH 的 agent 列表：**通道 / 标签 / 状态 / 步数 / tokens / 耗时 / 闲置 / 最后动作**。

## 跑

在 `IOS/` 下：

```bash
node scripts/agent-panel.mjs            # 单次快照
node scripts/agent-panel.mjs --watch    # 每秒刷新（Ctrl-C 退出）
node scripts/agent-panel.mjs --json     # 机器可读（给别的脚本/UI 用）
node scripts/agent-panel.mjs --dir <path>   # 换任务目录（默认 %TEMP%/ciallo-dsh-<hash>）
```

`--watch` 用 `\u001b[2J\u001b[H` 清屏重绘，Windows Terminal / Windows 11 终端都正常；
在 VS Code 集成终端里也可以直接看。

## 状态怎么判

| 状态 | 判据 | 含义 |
|---|---|---|
| `running` | 没有 `EXIT=` 标记 **且** 日志 4 分钟内写过 | 进程在跑 |
| `interrupted` | 没有 `EXIT=` 标记，且超过 4 分钟没写 | 进程已消失（调度器被杀/重启），日志留下半截 |
| `failed` | 有 `EXIT=` 但非 0，或 `turn_end.reason.kind` 不是 `completed` | 这一轮真失败 |
| `done` | `EXIT=0` 且有 `final` 文本 | 正常收工 |

`interrupted` 是独立状态而不是 `stalled`：历史批次遗留的日志会一直是这种状态，混进「在跑」或
「失败」都会误导。

## 通道口径有两套，两个都给

表头 `通道占用` 同时显示 `任务 N / 进程 M`：

- **任务**：`tasks-*.json` 里登记为该通道、且日志判定为 running 的条数。
- **进程**：真实在跑的 `dsh` 进程按 `--patch <lane>.yml` 统计的条数。

两套会不一致，这不是 bug：同一标签被重跑（`-r1`、手工重启）会写同一份日志，通道归属以进程为准更诚实；
反过来，`mistral2` 可能有进程在跑但任务表里那一批已经判结束。

## 已知的坑（都已修，别再踩）

1. **日志是 UTF-16LE。** 调度器用 PowerShell `*>` 重定向，PS 5.1 默认 UTF-16LE，而补写的 `EXIT=` 行是
   ASCII。直接 `readFileSync(..., 'utf8')` 会得到每个字符前带 `\u0000` 的乱码，一行 JSON 都解析不出来
   —— 最早版本 `步` 恒为 0 就是这个原因。现在 `readLogText()` 按 BOM + 无 BOM 的启发式解码。
2. **`step` 事件形状**是 `{type:'status', phase:'step_start', turn, step}`，`usage.totalTokens` 在
   `step_end` 与 `turn_end` 上。取 `Math.max` 累加，不会因为并发写入回退。
3. **`EXIT=` 是文件末尾的唯一结束信号**，由调度器追加；它同时也是 `ELAPSED_SEC` 的来源。

## 它不做什么

- 不写任何文件（只读日志、只读进程表）。
- 不替代 DSH 自带 agent 面板：DSH 的 agent 有自己的会话句柄；这里观测的是 CLI 子代理。
- 非 Windows 上 `runningByLane()` 拿不到进程表会静默退回「只看任务表」，面板仍可用。
