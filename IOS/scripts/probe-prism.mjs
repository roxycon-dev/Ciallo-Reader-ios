/** 直接调用 prismBorderCss / bevelCss，看返回的 CSS 文本到底是什么。 */
import { prismBorderCss, bevelCss } from '../src/ui/components/GlassCardLayers.ts';
import { crystalPrismColors, strokeTintOf } from '../src/core/glass/color.ts';

const primary = '#059669';
const secondary = '#10b981';
const prismColors = crystalPrismColors(primary, secondary);
const strokeTint = strokeTintOf(primary);

console.log('prismColors:', prismColors);
console.log('strokeTint :', strokeTint);

const prism = prismBorderCss({
  radius: 24,
  isPressed: false,
  qualityId: 2,
  strokeTint,
  prismColors,
});
const bevel = bevelCss({ radius: 24, strokeTint });

console.log('\n--- prismBorderCss ---\n' + prism);
console.log('\n--- bevelCss ---\n' + bevel);
console.log('\nidentical?', prism === bevel);
