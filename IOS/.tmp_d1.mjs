import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/unit/transferProtocol.test.ts';
const s = readFileSync(f, 'utf8');
// 临时加超时诊断：把该用例的 timeout 降到 3s，并打印哪个 promise 未 settle
const before = "  it('resumes only at the durable checkpoint, truncates unacknowledged bytes, and skips renewed consent only with both pinned identities', async () => {";
if (!s.includes(before)) throw new Error('anchor');
const after = "  it('resumes only at the durable checkpoint, truncates unacknowledged bytes, and skips renewed consent only with both pinned identities', { timeout: 3000 }, async () => {";
writeFileSync(f, s.replace(before, after), 'utf8');
console.log('timeout tightened for diagnosis');
