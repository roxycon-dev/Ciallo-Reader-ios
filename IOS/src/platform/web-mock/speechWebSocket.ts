/**
 * Edge Read Aloud 的 WebSocket —— 测试用假 socket。
 *
 * 与 `platform/web/speechWebSocket.ts` 的区别：这里**不连网**，把 `send` 的每一帧记到
 * `sent` 数组，由测试手动驱动 `open` / `text` / `binary` / `closed` / `failure`，
 * 从而断言 `NetworkSpeech.edgeRequest` 的帧序列（speech.config → ssml → audio → turn.end）
 * 与「403 + Date 头校正时钟后重试一次」的分支。
 */
import type {
  SpeechWebSocket,
  SpeechWebSocketHandlers,
  SpeechWebSocketPort,
} from '@platform/interfaces';

export interface MockSpeechSocket extends SpeechWebSocket {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly sent: readonly string[];
  readonly closed: readonly { readonly code: number; readonly reason: string }[];
  readonly cancelled: readonly true[];
  open(): void;
  text(message: string): void;
  binary(bytes: Uint8Array): void;
  end(code: number, reason: string): void;
  fail(error: Error, response: { readonly status: number; readonly headers: Readonly<Record<string, string>> } | null): void;
}

export function createMockSpeechSocketPort(): SpeechWebSocketPort & { readonly sockets: readonly MockSpeechSocket[] } {
  const sockets: MockSpeechSocket[] = [];
  return {
    sockets,
    open(url: string, headers: Readonly<Record<string, string>>, handlers: SpeechWebSocketHandlers): SpeechWebSocket {
      const sent: string[] = [];
      const closed: { code: number; reason: string }[] = [];
      const cancelled: true[] = [];
      const socket: MockSpeechSocket = {
        url,
        headers,
        sent,
        closed,
        cancelled,
        send(text: string): void {
          sent.push(text);
        },
        close(code: number, reason: string): void {
          closed.push({ code, reason });
        },
        cancel(): void {
          cancelled.push(true);
        },
        open(): void {
          handlers.onOpen();
        },
        text(message: string): void {
          handlers.onTextMessage(message);
        },
        binary(bytes: Uint8Array): void {
          handlers.onBinaryMessage(bytes);
        },
        end(code: number, reason: string): void {
          handlers.onClosed(code, reason);
        },
        fail(error, response): void {
          handlers.onFailure(error, response);
        },
      };
      sockets.push(socket);
      return socket;
    },
  };
}
