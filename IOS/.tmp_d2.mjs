import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/unit/transferProtocol.test.ts';
const s = readFileSync(f, 'utf8');
const before = "  it('resumes only at the durable checkpoint, truncates unacknowledged bytes, and skips renewed consent only with both pinned identities', { timeout: 3000 }, async () => {";
const after = "  it('resumes only at the durable checkpoint, truncates unacknowledged bytes, and skips renewed consent only with both pinned identities', async () => {";
if (!s.includes(before)) throw new Error('anchor');
writeFileSync(f, s.replace(before, after), 'utf8');
console.log('restored');
