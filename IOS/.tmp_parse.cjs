const ts = require('typescript');
const fs = require('fs');
const f = 'src/core/wenku/parityNames.ts';
const text = fs.readFileSync(f, 'utf8');
const sf = ts.createSourceFile(f, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
const diags = sf.parseDiagnostics;
console.log('diag count', diags.length);
for (const d of diags.slice(0, 5)) {
  const pos = sf.getLineAndCharacterOfPosition(d.start);
  console.log(`line ${pos.line + 1} col ${pos.character + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
}
