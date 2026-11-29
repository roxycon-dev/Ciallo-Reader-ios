import fs from 'node:fs';
import path from 'node:path';

const KT_ROOT = 'tests/reference/android/app/src/main/java/com/example';
const SRC = 'src';

function walk(dir, filter, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, filter, out);
    else if (filter(name)) out.push(full);
  }
  return out;
}

const ktFiles = walk(KT_ROOT, (n) => n.endsWith('.kt'));
const srcFiles = walk(SRC, (n) => n.endsWith('.ts') || n.endsWith('.tsx'));
const srcText = srcFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

// 抽取 @Composable fun 名字（= 界面单元）
const out = [];
for (const file of ktFiles) {
  const rel = path.relative(KT_ROOT, file).replace(/\\/g, '/');
  const t = fs.readFileSync(file, 'utf8');
  const lines = t.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*@Composable\s*$/.test(lines[i])) continue;
    // 找紧随其后的 fun 名（可能隔 @SuppressLint 之类）
    for (let j = i + 1; j < Math.min(i + 8, lines.length); j += 1) {
      const m = /^\s*(?:internal\s+|private\s+|public\s+)?fun\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(lines[j]);
      if (m) { out.push({ file: rel, name: m[1], line: j + 1 }); break; }
      if (/^\s*(?:internal\s+|private\s+)?(?:val|class|object|interface)\s/.test(lines[j])) break;
    }
  }
}

// 只保留「看起来是界面」的：大驼峰且首字母大写
const screens = out.filter((d) => /^[A-Z]/.test(d.name));
const missing = screens.filter((d) => !new RegExp(`\\b${d.name}\\b`).test(srcText));

const byFile = new Map();
for (const m of missing) {
  if (!byFile.has(m.file)) byFile.set(m.file, []);
  byFile.get(m.file).push(`${m.name}@${m.line}`);
}

console.log(JSON.stringify({
  totalComposables: screens.length,
  missingCount: missing.length,
  filesWithMissing: byFile.size,
  detail: [...byFile.entries()].sort((a, b) => b[1].length - a[1].length).map(([f, names]) => ({ file: f, names })),
}, null, 1));