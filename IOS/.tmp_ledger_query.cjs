const fs = require('node:fs');
const names = ["LocalGlassBackdrop","frostedGlassFallback","LocalPreBlurredGlass","rememberThemedGlassBackdrop","rememberGlassPanelBackdrop","liquidGlass","rememberGlassFxChain","liquidGlassStatic","createGrainBitmap","filmGrain","iridescentBorder","crystalInnerBevel","radialGlassScrim","rememberIridescentColors","rememberCrystalPrismColors","HomeScreen","favKeyOf","ShelfViewControl","HomeActionChip","HomeCategoryChip","PanelCardBg","PanelCardStroke","selectedBg","selectedStroke","ComicCurlView","ComicHarismCurlReader","ComicCurlZoomOverlay","ScaledCornerSize","DENT_LIGHT_AGLS","rescaleCorners","summary","permissionRequests","comicZoomable","comicEdgeSwipe","LocalLiquidGlassState","LocalGlassWindowOwner","rememberHeaderCollapsed","rememberHeaderCollapsedSource","ImportJournal","rememberComicGlassBackdrop","ComicPageLayout","acrylicPanel","rememberTodayCalendar","NovelImageFullscreenViewer","rememberGyroParallaxState","MouseWheelZoom"];
const j = JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
const rows = [];
for (const f of j.scan) for (const d of f.decls) rows.push({rel:f.rel, ...d});
console.log('total decls', rows.length);
for (const n of names) {
  const m = rows.filter(r => r.name === n);
  if (!m.length) { console.log(n.padEnd(32), 'NOT-IN-LEDGER'); continue; }
  for (const x of m) console.log(x.name.padEnd(32), String(x.status).padEnd(6), x.rel.padEnd(52), x.kind, x.ios ? `${x.ios.file}:${x.ios.line} (${x.ios.symbol})` : '-');
}
