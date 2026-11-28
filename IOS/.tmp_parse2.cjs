const ts = require('typescript');
const fs = require('fs');
const f = 'tests/parity/wenkuParityNameGapsParity.test.ts';
const text = fs.readFileSync(f, 'utf8');
const sf = ts.createSourceFile(f, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
console.log('diag count', sf.parseDiagnostics.length);
for (const d of sf.parseDiagnostics.slice(0, 8)) {
  const pos = sf.getLineAndCharacterOfPosition(d.start);
  console.log(`line ${pos.line + 1} col ${pos.character + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
}
