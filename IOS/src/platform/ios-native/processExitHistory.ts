/**
 * 进程退出历史 —— iOS 原生宿主实现（`ProcessExitHistoryPort`）。
 *
 * Android 侧 `ActivityManager.getHistoricalProcessExitReasons(packageName, 0, 8)`
 * 是系统 API（API 30+），返回**系统自己记的**退出原因。iOS 没有同名 API，
 * 宿主**本可以**攒出一份等价数据（`MXMetricPayload` 的 hang 段、落盘的 `NSException` 日志、
 * 或「上次 `didFinishLaunching` 没清掉的启动标记」），但那需要**原生实现**，
 * 而 `ios/App/App/Plugins/ReaderDevicePlugin.swift` 目前注册的 7 个方法里没有它
 * （见该文件 `pluginMethods` 第 8-16 行：`setScreenAwake / writeClipboard / shareText /
 * volumeStats / reportStartup / testConfiguration / reportCapabilities`）。
 *
 * ⚠️ 本轮修掉的一个真问题：这里曾经**调用** `ReaderDevice.processExitReasons({ maxRecords })`，
 * 并用 `typeof device.processExitReasons !== 'function'` 判它是否可用。那个判断在 Capacitor 8 下
 * 恒为假——`registerPlugin` 返回的 `Proxy` 对**任意**属性名都给一个函数
 * （`node_modules/@capacitor/core/dist/index.js` 的 proxy handler），于是「方法不存在」根本
 * 探测不出来，每次都会真的发一次注定 reject 的桥调用（真机上是
 * `"ReaderDevice.processExitReasons()" is not implemented on ios`），再被下面的 catch 静默吞掉。
 * 「一个永远 reject 的可选调用」不是可选能力，是虚构能力。
 *
 * 因此现在的做法是：**不调用**任何原生侧没登记的方法；原生确实没有这份数据时，
 * 一次性 warn + 空数组，由 core 走 Kotlin 自己的 `"No process exit records available."`。
 * 下面的 `ProcessExitDevice` 接口保留为**类型级契约文档**（Swift 哪天真的实现了，
 * 就在这里接回来），但它不产生任何桥调用 —— 静态门禁
 * `tests/unit/nativePluginRegistry.reachability.test.ts` 的 `KNOWN_ABSENT_METHODS`
 * 就是按「声明存在、调用不依赖」记的账。
 *
 * ⚠️ 这里**不伪造**记录：没有证据时宁可返回空，也不编一条假的 `REASON_CRASH`。
 * 「看起来有数据」比「明确没有数据」危险得多 —— 前者会让人以为崩溃已经定位到了。
 */

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ProcessExitHistoryPort, ProcessExitRecord } from '@platform/interfaces';
import { hasRegisteredMethod } from './pluginContract';

/**
 * 原生插件里这一组方法的形状（**仅供类型参考：当前没有任何调用点使用它**）。
 *
 * 返回的记录字段与 Android `ApplicationExitInfo` 一一对应（`pss` / `rss` 用 KiB），
 * 原生侧负责把平台单位换算好再交出来。
 */
export interface ProcessExitDevice {
  processExitReasons?(options: {
    maxRecords: number;
  }): Promise<{ records?: readonly ProcessExitRecord[] } | null>;
}

/** 原生侧没有实现这件事时只喊一次，避免每次读都刷屏。 */
let warnedUnavailable = false;

/**
 * 把原生返回的原始对象收敛成 `ProcessExitRecord`：缺字段补 0 / null，
 * 单位不做转换（原生已按 KiB 给出），未知结构一律当 0 —— 与 Kotlin 读
 * `ApplicationExitInfo` 的 getter 一样，取值本身不会失败。
 */
function normalize(raw: unknown): ProcessExitRecord | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const num = (key: string): number => {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  const text = (key: string): string | null => {
    const value = record[key];
    return typeof value === 'string' ? value : null;
  };
  return {
    timestamp: num('timestamp'),
    pid: num('pid'),
    processName: text('processName') ?? '',
    reason: num('reason'),
    status: num('status'),
    importance: num('importance'),
    pssKiB: num('pssKiB'),
    rssKiB: num('rssKiB'),
    description: text('description'),
    trace: text('trace'),
  };
}

/**
 * `records` → `ProcessExitRecord[]`（有界、逐条校验）。导出供单测直接喂形状，
 * 这样「原生哪天接了实现」时，解析逻辑本身已经有测试。
 */
export function parseProcessExitRecords(raw: unknown, maxRecords: number): ProcessExitRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: ProcessExitRecord[] = [];
  for (const entry of raw) {
    if (out.length >= maxRecords) break;
    const record = normalize(entry);
    if (record !== null) out.push(record);
  }
  return out;
}

/** 延迟注册，只有在**确证**原生登记了该方法之后才会被取到一次。 */
let device: ProcessExitDevice | null = null;

function resolveDevice(): ProcessExitDevice {
  device ??= registerPlugin<ProcessExitDevice>('ReaderDevice');
  return device;
}

export function createNativeProcessExitHistoryPort(): ProcessExitHistoryPort {
  return {
    async read(maxRecords: number): Promise<readonly ProcessExitRecord[]> {
      if (maxRecords <= 0) return [];
      if (!Capacitor.isNativePlatform()) return [];
      // `typeof plugin.x === 'function'` 在 Capacitor 8 的 proxy 下恒为真，不能当能力判据；
      // 只有原生注入的 `Capacitor.PluginHeaders` 说了算。没登记就是「没有」，不调。
      if (!hasRegisteredMethod('ReaderDevice', 'processExitReasons')) {
        if (!warnedUnavailable) {
          warnedUnavailable = true;
          console.warn(
            '[processExit] ReaderDevice 未实现 processExitReasons（ReaderDevicePlugin.swift 的 pluginMethods 里没有它），退出历史按空处理',
          );
        }
        return [];
      }
      try {
        const result = await resolveDevice().processExitReasons?.({ maxRecords });
        return parseProcessExitRecords(result?.records, maxRecords);
      } catch (reason) {
        // 诊断路径绝不把上层打断：与 Kotlin `.getOrElse { … }` 同一取舍。
        console.warn('[processExit] 读取原生退出历史失败', reason);
        return [];
      }
    },
  };
}
