/**
 * Edge Read Aloud 的 WebSocket —— Capacitor 原生插件 `ReaderSpeechSocket`。
 *
 * 为什么需要原生：`data/NetworkSpeech.kt:80-81` 手工设置了
 *   `Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold`
 *   `Cookie: muid=<uuid>;`
 * 浏览器的 `WebSocket` 构造器不允许指定这两个头（见 `platform/web/speechWebSocket.ts`
 * 的文件头差异说明），而服务端会按 `Origin` 校验来源、按 `Cookie` 关联同一连接 ——
 * 因此要**与 Kotlin 完全一致**就必须走原生 `URLSessionWebSocketTask`。
 *
 * 插件契约（`ios/App/App/ReaderSpeechSocket.swift` 由宿主实现）
 * ─────────────────────────────────────────────────────────
 *   open({ url, headers })         → 开始握手
 *   send({ text })                 → 发送文本帧
 *   close({ code, reason })        → 正常关闭
 *   cancel()                       → 立即取消
 * 事件
 *   opened                         → onOpen
 *   text  { text }                 → onTextMessage
 *   binary{ data: base64 }         → onBinaryMessage
 *   closed{ code, reason }         → onClosed
 *   failed{ message, status?, headers? } → onFailure（带 HTTP 状态与响应头，供时钟校正）
 */
import type {
  SpeechWebSocket,
  SpeechWebSocketHandlers,
  SpeechWebSocketPort,
} from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';

/** 插件缺失时的固定文案（不静默降级到 web 实现 —— 那会丢掉 Origin/Cookie）。 */
export const SPEECH_SOCKET_PLUGIN_MISSING = 'ReaderSpeechSocket plugin not bound';

interface SpeechSocketPlugin {
  open(options: { url: string; headers: Record<string, string> }): Promise<void>;
  send(options: { text: string }): Promise<void>;
  close(options: { code: number; reason: string }): Promise<void>;
  cancel(): Promise<void>;
  addListener(
    eventName: 'opened' | 'text' | 'binary' | 'closed' | 'failed',
    listener: (payload: never) => void,
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

interface TextPayload {
  readonly text: string;
}
interface BinaryPayload {
  readonly data: string;
}
interface ClosedPayload {
  readonly code: number;
  readonly reason: string;
}
interface FailedPayload {
  readonly message: string;
  readonly status?: number;
  readonly headers?: Record<string, string>;
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
}

async function loadPlugin(): Promise<SpeechSocketPlugin> {
  const mod = (await import('@capacitor/core')) as unknown as {
    registerPlugin?: <T>(name: string) => T;
  };
  const register = mod.registerPlugin;
  if (!register) throw new Error(SPEECH_SOCKET_PLUGIN_MISSING);
  return nonThenablePlugin(register<SpeechSocketPlugin>('ReaderSpeechSocket'));
}

export function createNativeSpeechSocketPort(): SpeechWebSocketPort {
  return {
    open(url: string, headers: Readonly<Record<string, string>>, handlers: SpeechWebSocketHandlers): SpeechWebSocket {
      const created: { plugin: SpeechSocketPlugin | null; disposed: boolean } = { plugin: null, disposed: false };
      const removers: Array<() => void> = [];

      const teardown = (): void => {
        created.disposed = true;
        for (const remove of removers.splice(0)) remove();
      };

      void (async () => {
        let plugin: SpeechSocketPlugin;
        try {
          plugin = await loadPlugin();
        } catch {
          handlers.onFailure(new Error(SPEECH_SOCKET_PLUGIN_MISSING), null);
          return;
        }
        created.plugin = plugin;
        if (created.disposed) {
          await plugin.cancel().catch(() => undefined);
          return;
        }
        const listen = async (event: 'opened' | 'text' | 'binary' | 'closed' | 'failed', action: (payload: unknown) => void): Promise<void> => {
          const handle = await Promise.resolve(
            plugin.addListener(event, action as (payload: never) => void),
          );
          removers.push(() => {
            void handle.remove().catch(() => undefined);
          });
        };
        await listen('opened', () => handlers.onOpen());
        await listen('text', (payload) => handlers.onTextMessage((payload as TextPayload).text));
        await listen('binary', (payload) => handlers.onBinaryMessage(base64ToBytes((payload as BinaryPayload).data)));
        await listen('closed', (payload) => {
          const closed = payload as ClosedPayload;
          teardown();
          handlers.onClosed(closed.code, closed.reason);
        });
        await listen('failed', (payload) => {
          const failed = payload as FailedPayload;
          teardown();
          const response =
            failed.status === undefined
              ? null
              : { status: failed.status, headers: failed.headers ?? {} };
          handlers.onFailure(new Error(failed.message), response);
        });
        try {
          await plugin.open({ url, headers: { ...headers } });
        } catch (error) {
          teardown();
          handlers.onFailure(error instanceof Error ? error : new Error(String(error)), null);
        }
      })();

      return {
        send(text: string): void {
          void created.plugin?.send({ text }).catch(() => undefined);
        },
        close(code: number, reason: string): void {
          void created.plugin?.close({ code, reason }).catch(() => undefined);
        },
        cancel(): void {
          teardown();
          void created.plugin?.cancel().catch(() => undefined);
        },
      };
    },
  };
}
