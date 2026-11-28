import { readFileSync } from 'node:fs';
const j = JSON.parse(readFileSync('tests/fixtures/parityLedger.json', 'utf8'));
const names = ['ArchiveShelfCaption','ShelfStepButton','SHELF_CENTRE_CURVE','SHELF_DRAG_RATE','SHELF_OMEGA','ShelfScenePainter','shelfSemanticBox','ReaderScreen','BookmarkHangingRibbon','RenderSinglePage','ReaderThemePreviewCard','ReaderPageModeChip','ReaderFontOptionRow','PaperFlipPlayer','blend','shade','rasterizeShelfCover','generateShelfCover','buildShelfLayout','dominantEdgeColor'];
for (const f of j.scan) {
  for (const d of f.decls ?? []) {
    if (names.includes(d.name)) {
      console.log(f.rel + ' | ' + d.name + ' L' + d.line + ' ' + d.kind + ' ' + d.status + ' ' + JSON.stringify(d.ios));
    }
  }
}
