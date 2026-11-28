const fs=require('fs');
const j=JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
const want={'com/example/i18n/Strings.kt':['AppLocale','LocalStrings'],'com/example/ui/CacheManagementScreen.kt':['segmentedBar','FileSweepIndicator'],'com/example/ui/ReaderPagination.kt':['rememberChapterPages','buildParagraph']};
for(const f of j.scan){
  if(!want[f.rel]) continue;
  console.log('==',f.rel,'owners:',JSON.stringify(f.owners));
  for(const d of f.decls){
    if(want[f.rel].includes(d.name)) console.log(JSON.stringify(d));
  }
}
