const fs=require('fs');
const j=JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
const names=new Set(['WenkuEaseOut','WenkuEaseInOut','WenkuMenuWidthCurve','WenkuMenuHeightCurve','WenkuPlaneCurve','WenkuMenuHitThreshold','WenkuMenuContentThreshold','WenkuMenuBarrier','WenkuSheetBarrier','WenkuStaticPhase','wenkuPointerGate','sheetDragModifier','AccentColor','SettingsTabs','ModeGrid','DirectionGrid','FitOptions','FilterPreview','BgSwatchRow','SceneOptionFlow','PageThumbCell','BoxWithImageLayout','CropCanvas','PageCurlConfig','full','leftHalf','rightHalf','rememberPageCurlState','DefaultNext','DefaultPrev','ExperimentalPageCurlApi','detectCustomDragGestures','dragGesture','dragStartEnd']);
for(const f of j.scan){for(const d of f.decls){ if(names.has(d.name) && /WenkuMenuHost|ComicReaderSheets|pagecurl/.test(f.rel)) console.log(f.rel,d.name,d.line,d.status,JSON.stringify(d.ios)); }}
console.log('--- owners');
for(const f of j.scan){ if(/WenkuMenuHost|ComicReaderSheets|pagecurl/.test(f.rel)) console.log(f.rel, JSON.stringify(f.owners)); }
