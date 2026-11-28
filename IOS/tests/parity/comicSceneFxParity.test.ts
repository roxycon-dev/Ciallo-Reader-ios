/**
 * comicSceneFxParity.test.ts —— `ui/comic/ComicSceneFx.kt` 的 14 个顶层声明逐条对齐。
 *
 * 声明（Kotlin 行号）与断言对象：
 *   L57-70  `class FxParticle`              10 个字段默认值 + `alphaFrac` getter
 *   L73     `class FxRipple`                6 个字段默认值
 *   L76-83  `WAVE_LAYERS` … `WAVE_SECONDARY_AMP`  8 个 Wave Field 常量
 *   L84     `WaveFront  = Color(0xFF7EC9EB)`
 *   L85     `WaveBack   = Color(0xFF1A237E)`
 *   L101-110 `sakuraPetalShapes`            24 片花瓣路径
 *   L113-142 `ComicSceneEffectOverlay`      帧驱动 + 换场景重建引擎
 *
 * 关于改名：`sakuraPetalShapes` 与 `ComicSceneEffectOverlay` 在 iOS 侧分别是
 * `SAKURA_PETAL_SHAPES` 与 `ComicSceneFxDriver`（Kotlin 原名只留在注释里）。
 * 这里把两者显式绑成别名，断言的是**同一份对象**，不是照着文档再抄一遍数。
 *
 * 关于 `WAVE_*`：这 8 个常量在 TS 里是模块私有的（不导出），所以不能靠 import 断言。
 * 手法是「双源互证」：Kotlin 原文里解析出的数值 == TS 原文里解析出的数值；
 * 再用 `drawOcean()` 的**真实发射指令**反算，证明这 8 个常量确实驱动了水面几何。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ComicSceneFxDriver,
  ComicSceneFxEngine,
  type FxRipple,
  type FxParticle,
  SAKURA_PETAL_SHAPES,
  SCENE_ORDINAL,
  SCENE_PARTICLE_COUNT,
  WaveBack,
  WaveFront,
  alphaFrac,
  clampFrameDt,
  makeParticle,
  makeRipple,
  waveY,
  type PathCommand,
  type SceneCanvas,
  type SceneCommand,
} from '@core/comic/comicSceneFx';
import type { ComicScene } from '@core/audio/sceneTypes';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicSceneFx.kt'),
  'utf8',
);
const TS = readFileSync(path.resolve(import.meta.dirname, '../../src/core/comic/comicSceneFx.ts'), 'utf8');

/** Kotlin `private const val NAME = 4` / `= 0.010f` 的数值。 */
function ktConst(name: string): number | null {
  const m = new RegExp(`const\\s+val\\s+${name}\\s*=\\s*(-?[0-9.]+)f?\\b`).exec(KT);
  return m === null ? null : Number(m[1]);
}

/** TS `const NAME = 4` / `= 0.010` 的数值（模块私有常量只能读原文）。 */
function tsConst(name: string): number | null {
  const m = new RegExp(`^const\\s+${name}(?::\\s*\\w+)?\\s*=\\s*(-?[0-9.]+)\\s*$`, 'm').exec(TS);
  return m === null ? null : Number(m[1]);
}

/** 收集一次 draw 的全部发射指令。 */
function emitFor(scene: ComicScene, w: number, h: number): SceneCommand[] {
  const out: SceneCommand[] = [];
  const canvas: SceneCanvas = { size: () => ({ width: w, height: h }), emit: (c) => out.push(c) };
  const engine = new ComicSceneFxEngine(scene);
  engine.ensureSpawn(w, h);
  engine.draw(canvas, scene);
  return out;
}

/** 不透明化后的 RGB（丢掉 alpha 字节）。 */
function rgbOf(argb: number): number {
  return argb & 0x00ffffff;
}

describe('ComicSceneFx.kt L57-73：FxParticle / FxRipple 的默认值与 alphaFrac', () => {
  it('FxParticle 的 10 个默认值与 Kotlin 构造参数逐字段一致', () => {
    // L57-70：x/y/vx/vy = 0f、size = 4f、alphaBase = 0.6f、life = 0f、
    //         maxLife = 10f、seed = 0f、depth = 1f（景深 0 远 … 1 近）
    expect(KT).toContain('var size: Float = 4f,');
    expect(KT).toContain('var alphaBase: Float = 0.6f,');
    expect(KT).toContain('var maxLife: Float = 10f,');
    expect(KT).toContain('var depth: Float = 1f,      // 景深 0(远)..1(近)');

    const particle: FxParticle = makeParticle();
    expect(particle).toEqual({
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 4,
      alphaBase: 0.6,
      life: 0,
      maxLife: 10,
      seed: 0,
      depth: 1,
    });
    // 字段顺序 = Kotlin 声明顺序（零分配引擎按位置读写，顺序错了就串字段）
    expect(Object.keys(particle)).toEqual([
      'x',
      'y',
      'vx',
      'vy',
      'size',
      'alphaBase',
      'life',
      'maxLife',
      'seed',
      'depth',
    ]);
  });

  it('FxRipple 的 6 个默认值：dur 0.7 / r 10，其余 0', () => {
    // L73 `class FxRipple(var x = 0f, var y = 0f, var t = 0f, var dur = 0.7f, var r = 10f, var seed = 0f)`
    expect(KT).toContain('var dur: Float = 0.7f');
    expect(KT).toContain('var r: Float = 10f');

    const ripple: FxRipple = makeRipple();
    expect(ripple).toEqual({ x: 0, y: 0, t: 0, dur: 0.7, r: 10, seed: 0 });
    expect(Object.keys(ripple)).toEqual(['x', 'y', 't', 'dur', 'r', 'seed']);
  });

  it('alphaFrac = (life/maxLife).coerceIn(0,1)：寿命中段线性、越界夹紧', () => {
    expect(KT).toContain('val alphaFrac: Float get() = (life / maxLife).coerceIn(0f, 1f)');

    const p = makeParticle();
    p.maxLife = 10;
    const at = (life: number): number => {
      p.life = life;
      return alphaFrac(p);
    };
    // 端点与中点
    expect(at(0)).toBe(0);
    expect(at(5)).toBe(0.5);
    expect(at(10)).toBe(1);
    // 越界夹紧：负寿命 → 0，超寿命 → 1（campfire 的 (1-frac)² 淡出依赖这一点）
    expect(at(-3)).toBe(0);
    expect(at(40)).toBe(1);
    // 单调不减
    expect(at(2)).toBeLessThan(at(7));
    // maxLife = 0 时不是 NaN 而是 Infinity → 夹到 1（Kotlin Float 除法同语义）
    p.maxLife = 0;
    expect(alphaFrac(p)).toBe(1);
  });
});

describe('ComicSceneFx.kt L76-85：Wave Field 的 8 个常量与两个波形色', () => {
  it('8 个常量的 Kotlin 原文值与 TS 原文值逐一相等', () => {
    const names = [
      'WAVE_LAYERS',
      'WAVE_BASE_FREQ',
      'WAVE_FREQ_RAMP',
      'WAVE_AMPL_FALL_OFF',
      'WAVE_PHASE_RAMP',
      'WAVE_PHASE_SPEED',
      'WAVE_SECONDARY_RATIO',
      'WAVE_SECONDARY_AMP',
    ] as const;
    const drift: string[] = [];
    for (const name of names) {
      const kt = ktConst(name);
      const ts = tsConst(name);
      if (kt === null) drift.push(`Kotlin 里没解析到 ${name}`);
      else if (ts === null) drift.push(`TS 里没解析到 ${name}`);
      else if (kt !== ts) drift.push(`${name}: Kotlin=${String(kt)} TS=${String(ts)}`);
    }
    expect(drift).toEqual([]);
    // 原值本身也是契约的一部分（从 Kotlin 原文取，不是照抄文档）
    expect(ktConst('WAVE_LAYERS')).toBe(4);
    expect(ktConst('WAVE_BASE_FREQ')).toBe(0.01);
    expect(ktConst('WAVE_SECONDARY_RATIO')).toBe(2.7);
    expect(ktConst('WAVE_SECONDARY_AMP')).toBe(0.35);
    // 层数 > 1：`layer / (WAVE_LAYERS - 1)` 不能除零
    expect(ktConst('WAVE_LAYERS') ?? 0).toBeGreaterThan(1);
  });

  it('WaveFront = 0xFF7EC9EB、WaveBack = 0xFF1A237E（都满 alpha，且前景更亮）', () => {
    expect(KT).toContain('private val WaveFront = Color(0xFF7EC9EB)');
    expect(KT).toContain('private val WaveBack = Color(0xFF1A237E)');
    expect(WaveFront).toBe(0xff7ec9eb);
    expect(WaveBack).toBe(0xff1a237e);
    expect(WaveFront).not.toBe(WaveBack);
    // 两个都是不透明色：水面不能透出漫画
    expect(WaveFront >>> 24).toBe(0xff);
    expect(WaveBack >>> 24).toBe(0xff);
    // 亮暗关系不能反（WaveField 的近层用 WaveFront）
    const luma = (argb: number): number =>
      0.2126 * ((argb >>> 16) & 0xff) + 0.7152 * ((argb >>> 8) & 0xff) + 0.0722 * (argb & 0xff);
    expect(luma(WaveFront)).toBeGreaterThan(luma(WaveBack));
  });

  it('这 8 个常量真的驱动 drawOcean：4 层水面的顶点与 alpha 可逐层反算', () => {
    // `waveY(0, …)` 在 phase 之后仍可独立验证；先证明 waveY 本身与 Kotlin 一致
    // L87-91：`baseline + sin(x*f+ph)*amp + sin(x*f*RATIO + ph*1.7)*amp*AMP`
    const RATIO = ktConst('WAVE_SECONDARY_RATIO') ?? 0;
    const SAMP = ktConst('WAVE_SECONDARY_AMP') ?? 0;
    const manual = (x: number, baseline: number, f: number, amp: number, ph: number): number =>
      baseline + Math.sin(x * f + ph) * amp + Math.sin(x * f * RATIO + ph * 1.7) * amp * SAMP;
    for (const x of [0, 3, 17, 60]) {
      expect(waveY(x, 100, 0.013, 12, 0.7)).toBeCloseTo(manual(x, 100, 0.013, 12, 0.7), 12);
    }

    // 用 60×100 / time=0 的视口跑真实 drawOcean（粒子清空，只留水面与天空）
    const out: SceneCommand[] = [];
    const canvas: SceneCanvas = { size: () => ({ width: 60, height: 100 }), emit: (c) => out.push(c) };
    const engine = new ComicSceneFxEngine('OCEAN');
    engine.ensureSpawn(60, 100);
    engine.particles.length = 0;
    engine.draw(canvas, 'OCEAN');

    const paths = out.filter((c): c is Extract<SceneCommand, { kind: 'path' }> => c.kind === 'path');
    // 4 层，从远(第 4 层, WaveBack) 到近(第 1 层, WaveFront)
    expect(paths).toHaveLength(4);

    const layers = ktConst('WAVE_LAYERS') ?? 0;
    const FREQ_RAMP = ktConst('WAVE_FREQ_RAMP') ?? 0;
    const AMPL_FALL_OFF = ktConst('WAVE_AMPL_FALL_OFF') ?? 0;
    const PHASE_RAMP = ktConst('WAVE_PHASE_RAMP') ?? 0;
    const PHASE_SPEED = ktConst('WAVE_PHASE_SPEED') ?? 0;
    const BASE_FREQ = ktConst('WAVE_BASE_FREQ') ?? 0;
    const h = 100;
    const baseline0 = h * 0.97;
    const time = 0;

    const drift: string[] = [];
    // drawOcean 的循环是 `for (layer in (WAVE_LAYERS - 1) downTo 0)`
    for (let index = 0; index < layers; index += 1) {
      const layer = layers - 1 - index;
      const layerT = layer / (layers - 1);
      const freq = BASE_FREQ * (1 + layer * FREQ_RAMP);
      const ampl = h * 0.018 * Math.max(1 - layer * AMPL_FALL_OFF, 0.05);
      const phase = time * PHASE_SPEED * (1 + layer * PHASE_RAMP) + layer * (Math.PI / layers);
      const baseY = baseline0 - layer * h * 0.012;
      const wantY = waveY(0, baseY, freq, ampl, phase);
      const wantAlpha = Math.round((0.12 + 0.22 * (1 - layerT)) * 255) & 0xff;

      const got = paths[index];
      const gotY = got?.commands[0]?.args[1] ?? Number.NaN;
      const gotAlpha = (got?.color ?? 0) >>> 24;
      if (Math.abs(gotY - wantY) > 1e-9) drift.push(`layer ${String(layer)}: y Kotlin=${String(wantY)} TS=${String(gotY)}`);
      if (gotAlpha !== wantAlpha) drift.push(`layer ${String(layer)}: alpha Kotlin=${String(wantAlpha)} TS=${String(gotAlpha)}`);
    }
    expect(drift).toEqual([]);

    // 首层（最远）就是 WaveBack，末层（最近）就是 WaveFront —— 证明 lerp 的两端没接反
    expect(rgbOf(paths[0]?.color ?? 0)).toBe(rgbOf(WaveBack));
    expect(rgbOf(paths[paths.length - 1]?.color ?? 0)).toBe(rgbOf(WaveFront));
    // 每层都闭合到画面底部：lineTo(w,h) → lineTo(0,h) → close
    const tail = paths[0]?.commands.slice(-3).map((c) => c.op) ?? [];
    expect(tail).toEqual(['lineTo', 'lineTo', 'close']);
  });

  it('alpha 单调：越近的水面越浓（0.12 → 0.34）', () => {
    const out: SceneCommand[] = [];
    const engine = new ComicSceneFxEngine('OCEAN');
    engine.ensureSpawn(60, 100);
    engine.particles.length = 0;
    engine.draw({ size: () => ({ width: 60, height: 100 }), emit: (c) => out.push(c) }, 'OCEAN');
    const alphas = out
      .filter((c): c is Extract<SceneCommand, { kind: 'path' }> => c.kind === 'path')
      .map((c) => c.color >>> 24);
    for (let i = 1; i < alphas.length; i += 1) {
      expect(alphas[i] ?? 0).toBeGreaterThan(alphas[i - 1] ?? 0);
    }
    // 端点：最远 0.12*255≈31、最近 0.34*255≈87
    expect(alphas[0]).toBe(31);
    expect(alphas[alphas.length - 1]).toBe(87);
  });
});

describe('ComicSceneFx.kt L101-110：sakuraPetalShapes 的 24 片花瓣', () => {
  /** Kotlin 原名 → iOS 实现名（改名命中；同一份数组，不复制）。 */
  const sakuraPetalShapes = SAKURA_PETAL_SHAPES;

  it('恰 24 片；每片 4 条命令（moveTo + 2×cubicTo + close）', () => {
    expect(KT).toContain('private val sakuraPetalShapes: List<Path> = (0 until 24).map { i ->');
    expect(sakuraPetalShapes).toHaveLength(24);
    for (const shape of sakuraPetalShapes) {
      expect(shape.map((c) => c.op)).toEqual(['moveTo', 'cubicTo', 'cubicTo', 'close']);
    }
  });

  it('第 i 片 rx = 4.6 + (i/24)*3.2，控制点按 -0.4 / -0.75 / +0.5 / -0.6 比例', () => {
    // L103-109 `val sp = i / 24f; val rx = 4.6f + sp * 3.2f` 后两条 cubicTo
    const rxOf = (i: number): number => 4.6 + (i / 24) * 3.2;
    const drift: string[] = [];
    sakuraPetalShapes.forEach((shape, i) => {
      const rx = rxOf(i);
      const [move, up, down] = shape as readonly [PathCommand, PathCommand, PathCommand];
      const got = JSON.stringify([move.args, up.args, down.args]);
      const want = JSON.stringify([
        [-rx, 0],
        [-rx * 0.4, -rx * 0.75, rx * 0.5, -rx * 0.6, rx, 0],
        [rx * 0.5, rx * 0.6, -rx * 0.4, rx * 0.75, -rx, 0],
      ]);
      if (got !== want) drift.push(`第 ${String(i)} 片：got=${got} want=${want}`);
    });
    expect(drift).toEqual([]);
    // 尺寸变体：首片 4.6、末片 ≈7.667，序列严格递增（尺寸变体的意义就是各不相同）
    expect(rxOf(0)).toBe(4.6);
    expect(rxOf(23)).toBeCloseTo(4.6 + (23 / 24) * 3.2, 12);
    expect(rxOf(23)).toBeGreaterThan(rxOf(0));
    const firstRx = Math.abs((sakuraPetalShapes[0]?.[0]?.args[0] ?? 0) as number);
    const lastRx = Math.abs((sakuraPetalShapes[23]?.[0]?.args[0] ?? 0) as number);
    expect(firstRx).toBeCloseTo(4.6, 12);
    expect(lastRx).toBeCloseTo(rxOf(23), 12);
    // close 无参数
    expect(sakuraPetalShapes[0]?.[3]?.args).toEqual([]);
  });

  it('drawSakura 每粒子一片花瓣，索引 = (seed*24)|0 % 24，粉/淡粉以 seed 0.5 分界', () => {
    expect(KT).toContain('val idx = ((p.seed * shapes.size).toInt()) % shapes.size');
    expect(KT).toContain('val pink = if (p.seed > 0.5f) Color(0xFFF6C6D9) else Color(0xFFFADCE8)');

    const out = emitFor('SAKURA', 120, 200);
    const petals = out.filter((c): c is Extract<SceneCommand, { kind: 'path' }> => c.kind === 'path');
    // 44 个粒子 → 44 片花瓣（Kotlin ensureSpawn 的 SAKURA 数量）
    expect(petals).toHaveLength(44);
    expect(SCENE_PARTICLE_COUNT.SAKURA).toBe(44);

    // 只有两种粉：0xF6C6D9 / 0xFADCE8（RGB 部分），alpha 随寿命衰减
    const pinks = new Set(petals.map((p) => rgbOf(p.color)));
    expect([...pinks].sort()).toEqual([0xf6c6d9, 0xfadce8].sort());
    // 每片都带 translate + rotate（withTransform { translate; rotate }）
    for (const petal of petals) {
      expect(petal.translateX).toBeTypeOf('number');
      expect(petal.translateY).toBeTypeOf('number');
      expect(petal.rotateDeg).toBeTypeOf('number');
      // 旋转角来自 sakuraSwayDeg：8 + 16 sin + 7 sin(2φ+0.9) ∈ [-15, 31]
      expect(petal.rotateDeg).toBeGreaterThanOrEqual(-15.000001);
      expect(petal.rotateDeg).toBeLessThanOrEqual(31.000001);
    }
  });
});

describe('ComicSceneFx.kt L113-142：ComicSceneEffectOverlay 的驱动语义', () => {
  /** Kotlin 原名 → iOS 实现名（改名命中）。 */
  const ComicSceneEffectOverlay = ComicSceneFxDriver;

  it('dt 夹紧到 [0.001, 0.1] 秒（同 Kotlin `coerceIn(0.001f, 0.1f)`）', () => {
    expect(KT).toContain('val dt = ((now - last) / 1_000_000_000f).coerceIn(0.001f, 0.1f)');
    // 11ms（≈90fps）原样通过
    expect(clampFrameDt(11_000_000)).toBeCloseTo(0.011, 12);
    // 0.1ms 太短 → 抬到 0.001
    expect(clampFrameDt(100_000)).toBe(0.001);
    // 500ms 掉帧 → 压到 0.1（不许一次步进半秒，否则粒子瞬移）
    expect(clampFrameDt(500_000_000)).toBe(0.1);
    // 首帧 delta = 0 也走下限
    expect(clampFrameDt(0)).toBe(0.001);
    // 上限/下限的边界本身
    expect(clampFrameDt(1_000_000)).toBe(0.001);
    expect(clampFrameDt(100_000_000)).toBe(0.1);
  });

  it('第一帧只记时间戳、不 step（Kotlin `if (last != 0L)`）', () => {
    const driver = new ComicSceneEffectOverlay('RAIN', {
      next: () => Promise.resolve(0),
    });
    // 首帧：frameTick 仍是初始 0
    driver.frame(500_000_000);
    expect(driver.tick()).toBe(0);
    // 次帧才写入时间戳
    driver.frame(1_000_000_000);
    expect(driver.tick()).toBe(1_000_000_000);
    // 第三帧继续推进
    driver.frame(1_016_000_000);
    expect(driver.tick()).toBe(1_016_000_000);
  });

  it('换场景重建引擎（Kotlin `LaunchedEffect(currentScene) { engine = ComicSceneFxEngine(currentScene) }`）', () => {
    expect(KT).toContain('LaunchedEffect(currentScene) { engine = ComicSceneFxEngine(currentScene) }');

    const driver = new ComicSceneEffectOverlay('RAIN', { next: () => Promise.resolve(0) });
    expect(driver.currentScene()).toBe('RAIN');
    driver.setScene('SNOW');
    expect(driver.currentScene()).toBe('SNOW');

    // 重建后按新场景布种：雪花 90 个圆，雨滴 130 条线
    const snow: SceneCommand[] = [];
    driver.draw({ size: () => ({ width: 300, height: 400 }), emit: (c) => snow.push(c) });
    expect(snow.filter((c) => c.kind === 'circle' || c.kind === 'line').length).toBeGreaterThan(0);
    expect(SCENE_PARTICLE_COUNT.SNOW).toBe(90);
    expect(SCENE_PARTICLE_COUNT.RAIN).toBe(130);
  });

  it('NONE 场景不布种、不绘制（Kotlin `if (scene == ComicScene.NONE) return`）', () => {
    expect(KT).toContain('if (scene == ComicScene.NONE) return');

    const emitted: SceneCommand[] = [];
    const driver = new ComicSceneEffectOverlay('NONE', { next: () => Promise.resolve(null) });
    driver.draw({ size: () => ({ width: 200, height: 200 }), emit: (c) => emitted.push(c) });
    expect(emitted).toEqual([]);
    expect(SCENE_PARTICLE_COUNT.NONE).toBe(0);
  });

  it('ticker 返回 null 时帧循环结束（Kotlin 的 `while (true)` 由驱动生命周期兜底）', async () => {
    let calls = 0;
    const driver = new ComicSceneEffectOverlay('RAIN', {
      next: () => {
        calls += 1;
        return Promise.resolve(calls <= 2 ? calls * 16_000_000 : null);
      },
    });
    const emitted: SceneCommand[] = [];
    await driver.run({ size: () => ({ width: 100, height: 100 }), emit: (c) => emitted.push(c) });
    // 两次有效帧 → 两次 draw，然后 next() 返回 null 退出
    expect(calls).toBe(3);
    expect(emitted.length).toBeGreaterThan(0);
  });

  it('场景序数就是引擎种子来源（ordinal * 7919 + 13）', () => {
    expect(KT).toContain('private val rnd = Random(initialScene.ordinal * 7919 + 13)');
    expect(SCENE_ORDINAL.RAIN * 7919 + 13).toBe(7932);
    expect(SCENE_ORDINAL.SNOW * 7919 + 13).toBe(15851);
    // 同场景 → 同随机流；不同场景 → 不同流
    const seq = (scene: 'RAIN' | 'SNOW'): number[] => {
      const engine = new ComicSceneFxEngine(scene);
      return Array.from({ length: 8 }, () => engine.rnd.nextFloat());
    };
    expect(seq('RAIN')).toEqual(seq('RAIN'));
    expect(seq('RAIN')).not.toEqual(seq('SNOW'));
  });
});
