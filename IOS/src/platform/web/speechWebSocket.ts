/**
 * Edge Read Aloud 的 WebSocket —— 浏览器 / WKWebView 原生 `WebSocket`。
 *
 * Kotlin 权威：`data/NetworkSpeech.kt:83-128`（OkHttp �� `newWebSocket`）。
 *
 * ⚠️ 已知差异（必须记住，否则排查 403 会走弯路）
 * ─────────────────────────────────────────
 * 浏览器的 `WebSocket` 构造函数**不接受自定义请求头**，所以 OkHttp 侧手工设置的
 * `Origin: chrome-extension://…` 与 `Cookie: muid=…;` 在 Web 上无法由 JS 指定：
 *   · `Origin` 由浏览器按页面来源改写（`https://…` 或 `capacitor://localhost`）；
 *   · `Cookie` 只能靠 `document.cookie` 写入同源 cookie（跨域写不了）。
 * 需要与 Kotlin 完全一致的握手头时走 `ios-native/speechWebSocket.ts`
 * （Capacitor 插件 `ReaderSpeechSocket`，由原生 `URLSessionWebSocketTask` 携带任意头）。
 * 这条差异登记在 `docs/PARITY_EXCEPTIONS.md`。
 */
import type {
  SpeechWebSocket,
  SpeechWebSocketHandlers,
  SpeechWebSocketPort,
} from '@platform/interfaces';

/** 浏览器不支持 `WebSocket` 时的固定文案（调用方据此提示，不静默）。 */
export const SPEECH_SOCKET_UNAVAILABLE = 'WebSocket 不可用：当前宿主没有 WebSocket 构造器。';

export function createWebSpeechSocketPort(): SpeechWebSocketPort {
  return {
    open(url: string, headers: Readonly<Record<string, string>>, handlers: SpeechWebSocketHandlers): SpeechWebSocket {
      void headers;
      if (typeof WebSocket === 'undefined') {
        // 没能力也不静默：直接把失败交给回调，调用方会 fail('Edge 语音连接失败')
        const inert: SpeechWebSocket = { send: () => undefined, close: () => undefined, cancel: () => undefined };
        queueMicrotask(() => handlers.onFailure(new Error(SPEECH_SOCKET_UNAVAILABLE), null));
        return inert;
      }
      const socket = new WebSocket(url);
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => handlers.onOpen();
      socket.onmessage = (event: MessageEvent) => {
        const data: unknown = event.data;
        if (typeof data === 'string') {
          handlers.onTextMessage(data);
          return;
        }
        if (data instanceof ArrayBuffer) {
          handlers.onBinaryMessage(new Uint8Array(data));
          return;
        }
        if (data instanceof Blob) {
          void data.arrayBuffer().then((buffer) => handlers.onBinaryMessage(new Uint8Array(buffer)));
        }
      };
      socket.onclose = (event: CloseEvent) => handlers.onClosed(event.code, event.reason);
      socket.onerror = () => {
        // 浏览器的 error 事件不带 HTTP 状态码，所以 `response` 恒为 null
        //（→ Kotlin 的「403 + Date 头校正时钟」分支在 Web 上走不到，见文件头注释）。
        handlers.onFailure(new Error('Edge speech connection failed'), null);
      };
      return {
        send(text: string): void {
          if (socket.readyState === WebSocket.OPEN) socket.send(text);
        },
        close(code: number, reason: string): void {
          if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
            socket.close(code, reason);
          }
        },
        cancel(): void {
          socket.close(1000, '');
        },
      };
    },
  };
}
