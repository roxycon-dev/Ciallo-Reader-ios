/**
 * 互传通知 —— iOS 原生宿主实现（`TransferNotificationPort`）。
 *
 * Kotlin 的 `TransferService` 是 Android 前台服务：进程被杀也继续跑、通知常驻且可改进度。
 * iOS 的对应能力是 `UNUserNotificationCenter`（本地通知），但它**不能常驻**、
 * 也不能无限改进度 —— 系统会在一定时间后收走。
 *
 * ⚠️ 本轮修掉的一个真问题：这里曾经调用两个**原生不存在**的方法
 * `ReaderDevice.publishTransferNotification(payload)` / `clearTransferNotification({ id })`。
 * `ios/App/App/Plugins/ReaderDevicePlugin.swift` 的 `pluginMethods`（第 8-16 行）里没有它们，
 * 而「用 `typeof device.x !== 'function'` 判断能力」在 Capacitor 8 下恒为假：`registerPlugin`
 * 返回的 `Proxy` 对任意属性名都造函数（`@capacitor/core/dist/index.js:157-171`）。
 * 于是所谓「可选方法缺失 → 返回 false」实际上是**每次都发一次注定 reject 的桥调用**，
 * 再靠 catch 兜成 false —— 降级结论对，理由是假的。
 *
 * 现在的做法：只按原生注入的 `Capacitor.PluginHeaders` 判能力（`pluginContract.ts`）。
 * 没登记 → 不调用，`publish` 直接 `false`（调用方据此退到应用内横幅），并只 warn 一次；
 * 哪天 Swift 补上这两个方法并用 `pluginMethods` 登记，这段代码**不用改**就会接上，
 * 那时 `publish` 的返回值才真的等于「有没有挂上」。
 *
 * ⚠️ 这里**不假装成功**：`publish` 的返回值就是「有没有真的挂上」，调用方据此决策。
 */

import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  TransferNotificationPayload,
  TransferNotificationPort,
} from '@platform/interfaces';
import { hasRegisteredMethod } from './pluginContract';

/**
 * `ReaderDevice` 上互传通知这一组方法的形状（原生补齐后即可直接使用）。
 *
 * 判定来源是 `hasRegisteredMethod('ReaderDevice', …)` —— 原生方法清单，
 * 不是对 proxy 的 `typeof` 猜测。
 */
export interface TransferNotificationDevice {
  publishTransferNotification?(payload: TransferNotificationPayload): Promise<{ shown?: boolean } | null>;
  clearTransferNotification?(options: { id: number }): Promise<void>;
}

let device: TransferNotificationDevice | null = null;
let warnedPublish = false;
const cancelListeners = new Set<() => void>();

export function createNativeTransferNotificationPort(): TransferNotificationPort {
  return {
    async publish(payload: TransferNotificationPayload): Promise<boolean> {
      if (!Capacitor.isNativePlatform()) return false;
      if (!hasRegisteredMethod('ReaderDevice', 'publishTransferNotification')) {
        if (!warnedPublish) {
          warnedPublish = true;
          console.warn(
            '[transfer] ReaderDevice 未实现 publishTransferNotification（ReaderDevicePlugin.swift 的 pluginMethods 里没有它），退到应用内横幅',
          );
        }
        return false;
      }
      try {
        device ??= registerPlugin<TransferNotificationDevice>('ReaderDevice');
        const method = device.publishTransferNotification;
        if (typeof method !== 'function') return false;
        const result = await method.call(device, payload);
        return result?.shown !== false;
      } catch (reason) {
        console.warn('[transfer] 挂载原生互传通知失败', reason);
        return false;
      }
    },

    async clear(id: number): Promise<void> {
      if (!Capacitor.isNativePlatform()) return;
      if (!hasRegisteredMethod('ReaderDevice', 'clearTransferNotification')) return;
      try {
        device ??= registerPlugin<TransferNotificationDevice>('ReaderDevice');
        const method = device.clearTransferNotification;
        if (typeof method === 'function') await method.call(device, { id });
      } catch (reason) {
        console.warn('[transfer] 撤回原生互传通知失败', reason);
      }
    },

    onCancel(listener: () => void): () => void {
      cancelListeners.add(listener);
      return () => {
        cancelListeners.delete(listener);
      };
    },
  };
}

/** 原生通知的「取消」动作（宿主在插件回调里调它）。 */
export function triggerNativeTransferCancel(): void {
  for (const listener of [...cancelListeners]) listener();
}
