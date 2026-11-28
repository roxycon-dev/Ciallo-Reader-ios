const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>');
const w = dom.window;
console.log('PointerEvent:', typeof w.PointerEvent);
console.log('setPointerCapture:', typeof w.Element.prototype.setPointerCapture);
console.log('hasPointerCapture:', typeof w.Element.prototype.hasPointerCapture);
console.log('visualViewport:', typeof w.visualViewport);
console.log('matchMedia:', typeof w.matchMedia);
