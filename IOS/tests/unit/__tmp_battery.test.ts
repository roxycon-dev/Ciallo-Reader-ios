import { describe, it } from 'vitest';
import { failureMessage, failureMessageForText, isIoFailure, kotlinIsBlank } from '@core/download/downloadWorker';
const mk = (name: string, message: string) => Object.assign(new Error(message), { name });
const cases: Array<[string, unknown]> = [
  ["io named", mk('IOException', 'connection reset by peer')],
  ["timeout named", mk('TimeoutError', 'The request timed out.')],
  ["timeout zh", new Error('HTTP 请求超时（1200000ms）')],
  ["offline", new Error('The Internet connection appears to be offline.')],
  ["corrupt", new Error('下载文件损坏，请重新下载')],
  ["format", new Error('下载文件格式校验失败')],
  ["enospc", new Error('write failed: ENOSPC')],
  ["zh storage", new Error('存储空间不足，请清理后重试')],
  ["foreground", mk('ForegroundServiceStartNotAllowedException', 'boom')],
  ["nbspan", new Error('\u00A0')],
  ["zwsp-ish U+2007", new Error('\u2007')],
  ["U+202F", new Error('\u202F')],
  ["BOM", new Error('\uFEFF')],
  ["empty", new Error('')],
  ["404", new Error('下载失败（HTTP 404）')],
  ["blocked html", new Error('服务器返回了验证或错误页，下载链接可能已过期，请重新获取链接')],
  ["net temp", new Error('网络暂时不可用（HTTP 502）')],
  ["eof", mk('EOFException', '文件下载不完整，将尝试续传')],
  ["file not found", mk('FileNotFoundException', 'open failed: ENOENT')],
  ["abort", mk('AbortError', 'download cancelled')],
];
describe('battery', () => {
  it('dump', () => {
    for (const [label, err] of cases) {
      const out = failureMessage(err);
      console.log(`${label.padEnd(18)} io=${String(isIoFailure(err)).padEnd(5)} -> ${JSON.stringify(out)}`);
    }
    console.log('--- text overload');
    for (const [label, err] of cases) {
      const m = (err as Error).message;
      console.log(`${label.padEnd(18)} -> ${JSON.stringify(failureMessageForText(m))}`);
    }
    console.log('blank U+00A0:', kotlinIsBlank('\u00A0'), 'U+2007:', kotlinIsBlank('\u2007'), 'U+202F:', kotlinIsBlank('\u202F'));
  });
});
