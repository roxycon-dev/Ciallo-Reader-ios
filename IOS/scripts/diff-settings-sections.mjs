/** 对比 iOS 与 Android 设置页的分节清单。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ios = fs.readFileSync(path.join(root, 'src', 'ui', 'pages', 'SettingsPage.tsx'), 'utf8');
const iosSections = [];
for (const m of ios.matchAll(/SettingsSectionHeader\s+text=\{?tr?\(?'([^']+)'\)?\}?/g)) iosSections.push(m[1]);
for (const m of ios.matchAll(/<WenkuSectionHeader[\s\S]{0,400}?title=\{tr\('([^']+)'\)\}/g)) iosSections.push(m[1]);

const kt = fs.readFileSync(
  path.join(root, '..', 'novel-reader', 'app', 'src', 'main', 'java', 'com', 'example', 'ui', 'SettingsTabScreen.kt'),
  'utf8',
);
const ktSections = [];
for (const m of kt.matchAll(/SettingsSectionHeader\(str\.t\("([^"]+)"\)\)/g)) ktSections.push(m[1]);
for (const m of kt.matchAll(/SettingsSection\(str\.t\("([^"]+)"\)\)/g)) ktSections.push(m[1]);
for (const m of kt.matchAll(/WenkuSectionHeader\("[^"]+",\s*"[^"]+",\s*str\.t\("([^"]+)"\)\)/g)) ktSections.push(m[1]);

console.log(`iOS 分节（${String(iosSections.length)}）：`);
for (const s of iosSections) console.log(`  · ${s}`);
console.log(`\nAndroid 分节（${String(ktSections.length)}）：`);
for (const s of ktSections) console.log(`  · ${s}`);

const missing = ktSections.filter((s) => !iosSections.includes(s));
const extra = iosSections.filter((s) => !ktSections.includes(s));
console.log(`\nAndroid 有、iOS 缺：${missing.length === 0 ? '（无）' : ''}`);
for (const s of missing) console.log(`  ✗ ${s}`);
console.log(`\niOS 有、Android 无：${extra.length === 0 ? '（无）' : ''}`);
for (const s of extra) console.log(`  + ${s}`);
