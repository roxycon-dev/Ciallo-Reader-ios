import { readFileSync, writeFileSync } from 'node:fs';

// ① genericCoverLoaderParity：okHttpClient 调用形态
{
  const f = 'tests/parity/genericCoverLoaderParity.test.ts';
  let s = readFileSync(f, 'utf8');
  const m = s.match(/'\.okHttpClient\(com\.example\.source\.js\.Js[^']*'/);
  console.log('genericCoverLoader assertion found:', m ? m[0] : 'NONE');
}
// ② sourceStorageAndResponseParity：七个方法表
{
  const f = 'tests/parity/sourceStorageAndResponseParity.test.ts';
  let s = readFileSync(f, 'utf8');
  const i = s.indexOf('getSourceOrdering');
  console.log('sourceStorage: getSourceOrdering present?', i !== -1);
}
// ③ liquidGlass commit 计数
{
  const f = 'tests/parity/liquidGlassAndSourceStorageParity.test.ts';
  let s = readFileSync(f, 'utf8');
  const i = s.indexOf('commit()');
  console.log('liquidGlass: commit assertion context:', s.slice(Math.max(0, i - 260), i + 200).replace(/\n/g, ' | '));
}
