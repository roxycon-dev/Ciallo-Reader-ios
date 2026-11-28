// 393 × 660 viewport（iPhone 14 Pro 逻辑尺寸）
const w = 393, h = 660;
const cx = w * 0.5, cy = h * 0.3, r = w;
for (const uy of [0.42, 0.60, 0.92, 0.95]) {
  const y = h * uy, x = w * 0.5;
  const d = Math.hypot(x - cx, y - cy);
  const t = Math.min(1, d / r);
  // CSS radial-gradient(circle 100vw ...) 从 0% 的 .05 alpha 线性到 100% 的 0
  const cssAlpha = 0.05 * (1 - t);
  console.log(`uy=${uy}  d=${d.toFixed(1)}px  d/r=${t.toFixed(3)}  halo alpha=${cssAlpha.toFixed(4)}`);
}
