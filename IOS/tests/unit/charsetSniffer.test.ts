import { describe, expect, it } from 'vitest';
import { detect } from '../../src/core/parser/charsetSniffer';

describe('charsetSniffer', () => {
  it('detects utf-8 BOM', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x48, 0x65, 0x6c, 0x6c, 0x6f]);
    expect(detect(bytes)).toBe('utf-8');
  });

  it('detects utf-8 text without BOM', () => {
    const bytes = new TextEncoder().encode('Hello 世界 你好');
    expect(detect(bytes)).toBe('utf-8');
  });

  it('detects utf-16le BOM', () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x65, 0x00, 0x6c, 0x00, 0x6c, 0x00, 0x6f, 0x00]);
    expect(detect(bytes)).toBe('utf-16le');
  });

  it('detects utf-16be BOM', () => {
    const bytes = new Uint8Array([0xfe, 0xff, 0x00, 0x48, 0x00, 0x65, 0x00, 0x6c, 0x00, 0x6c, 0x00, 0x6f]);
    expect(detect(bytes)).toBe('utf-16be');
  });

  it('detects utf-16le via zero-byte heuristic', () => {
    const bytes = new Uint8Array([
      0x48, 0x00, 0x65, 0x00, 0x6c, 0x00, 0x6c, 0x00, 0x6f, 0x00,
      0x57, 0x00, 0x6f, 0x00, 0x72, 0x00, 0x6c, 0x00, 0x64, 0x00,
    ]);
    expect(detect(bytes)).toBe('utf-16le');
  });

  /**
   * 1.6.11 **行为变更**：`0xFF × 16` 不再抛错，而是判 `windows-1252`。
   *
   * 原因：1.6.11 把 `windows-1252` 加进了候选集（Kotlin `listOf("GB18030", "Big5",
   * "Shift_JIS", "EUC-KR", "windows-1252")`）。windows-1252 是**单字节全映射**字符集，
   * 任意字节序列都能解开，`0xFF` 解成 `ÿ`（U+00FF，落在 latin 区间 0x00c0..0x024f），
   * 于是 `latin >= 0.5` 的硬优先级直接命中。
   *
   * 也就是说「无法可靠识别文字编码」这条错误分支在 1.6.11 里几乎无法触发了 ——
   * 这是上游的取舍（宁可当西欧文本也不报错），这里如实跟随，不自行恢复旧行为。
   */
  it('0xFF × 16 在 1.6.11 判 windows-1252（不再抛错）', () => {
    const bytes = new Uint8Array(16).fill(0xff);
    expect(detect(bytes)).toBe('windows-1252');
  });
});
