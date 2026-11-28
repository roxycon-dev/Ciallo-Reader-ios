/**
 * `WenkuVolumeFlightBridge.tsx` —— 整卷飞行桥的**回归测试**（只测桥，不测绘制）。
 *
 * 覆盖的契约（每条都对应一个真会出问题的场景）
 * ──────────────────────────────────────────────
 *   1. `request` getter 在整段动画里**保持同一个引用**（`referentialEqualityPolicy`）：
 *      覆盖层的 `useEffect([request])` 不能因为每帧 `publish()` 就重启一次时钟。
 *   2. `finished(current)` 用**引用身份**收尾：同一个 `bookKey` 关掉再重开之后，
 *      旧请求的迟到收尾不能把新动画收掉（书架会卡在 hidden / 连点锁不复位）。
 *   3. `isOpening(key)` 描述的是**当前这一趟去程**：归位中、已收尾、别的书都必须为 false。
 *   4. `coverImage` 跨 `reverse()` 保留：去程用的是数据 URL 快照 / 可复用 URL，
 *      归位必须还是同一份，不能回落到书架的 blob URL（那个已经 revoke 了）。
 *   5. 飞行中重复 `begin()` 直接拒绝，不替换当前请求、不动进度。
 *   6. 缺少 core 封面（`art.cover == null`）时 `begin()` 返回 false —— 这就是
 *      「减少动效 / 素材没准备好」的回落路径：调用方直接进阅读器，绝不出现点了没反应。
 *
 * 进度语义：`progress` 只从 `progress` getter / `peek()` 的纯状态读；
 * `request` 是**身份**而不是进度载体 —— `publish()` 只改 `state`，不改 `request` 引用，
 * 所以「每帧换对象」和「整段动画一个身份」同时成立。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { shelfPalette, wenkuColors } from '@core/wenku';
import type { ShelfVolumeArt } from '@core/wenku/types';
import {
  VOLUME_HANDOFF_P,
  wenkuVolumeFlightBridge,
  type VolumeFlightBeginArgs,
  type VolumeFlightCoverImage,
  type WenkuVolumeFlightRequest,
} from '@ui/components/wenku/WenkuVolumeFlightBridge';

const bridge = wenkuVolumeFlightBridge;

/** 1×1 PNG：与真实快照同形（`data:` 自包含，不依赖任何书架持有的对象）。 */
const SNAPSHOT_SRC =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** 可复用的持久 URL：iOS 侧另一种合法来源（不是 blob:）。 */
const DURABLE_SRC = 'https://cdn.example.test/covers/7.png';

function makeArt(overrides: Partial<ShelfVolumeArt> = {}): ShelfVolumeArt {
  return {
    id: 7,
    coverWidth: 128,
    body: 205.9322033898305,
    thickness: 12.337,
    topInset: 0,
    tint: 0xffd9c9ae,
    material: 1,
    cover: 7,
    number: '01',
    fileCode: 'WK-00007',
    runs: [],
    truncated: false,
    palette: shelfPalette(wenkuColors(false), 1),
    unit: 1,
    ...overrides,
  };
}

const SNAPSHOT: VolumeFlightCoverImage = { src: SNAPSHOT_SRC, width: 128, height: 180 };

function args(overrides: Partial<VolumeFlightBeginArgs> = {}): VolumeFlightBeginArgs {
  return {
    bookKey: 'k',
    bookId: 7,
    art: makeArt(),
    restOx: 100,
    restOy: 50,
    coverImage: SNAPSHOT,
    ...overrides,
  };
}

function active(): WenkuVolumeFlightRequest {
  const request = bridge.request;
  if (request === null) throw new Error('expected an active volume flight request');
  return request;
}

beforeEach(() => {
  bridge.cancel();
});

describe('request getter：整段动画同一个引用', () => {
  it('begin → publish… 期间 request 引用不变，进度只走 progress / 纯状态', () => {
    expect(bridge.request).toBeNull();
    expect(VOLUME_HANDOFF_P).toBe(0);

    expect(bridge.begin(args())).toBe(true);
    const first = active();
    expect(bridge.request).toBe(first);
    expect(first.bookKey).toBe('k');
    expect(first.bookId).toBe(7);
    expect(first.restOx).toBe(100);
    expect(first.restOy).toBe(50);
    expect(first.returning).toBe(false);
    expect(first.coverImage).toBe(SNAPSHOT);

    bridge.publish(0.06);
    bridge.publish(0.42);
    bridge.publish(0.78);

    // 引用稳定：覆盖层的 `useEffect([request])` 不会因为每帧 publish 重启时钟
    expect(bridge.request).toBe(first);
    // 进度在独立字段里，`peek()` 的纯状态也是同一个值
    expect(bridge.progress).toBe(0.78);
    expect(bridge.peek().progress).toBe(0.78);
    expect(bridge.peek().request?.progress).toBe(0.78);
    expect(bridge.suppressRouteMotion).toBe(true);
  });

  it('publish 每次都产出新的纯状态 request，但 getter 仍指向同一个飞行请求', () => {
    bridge.begin(args());
    const identity = active();
    bridge.publish(0.2);
    const stateA = bridge.peek();
    bridge.publish(0.4);
    const stateB = bridge.peek();

    expect(stateA).not.toBe(stateB);
    expect(stateA.request).not.toBe(identity);
    expect(stateB.request).not.toBe(stateA.request);
    expect(bridge.request).toBe(identity);
  });

  it('归位也只有一个身份：reverse 换了新引用，之后每帧 publish 都不再换', () => {
    bridge.begin(args());
    const forward = active();
    bridge.finished(forward);
    bridge.reverse('k');
    const back = active();
    expect(back).not.toBe(forward);

    for (const value of [0.9, 0.6, 0.3, 0]) bridge.publish(value);
    expect(bridge.request).toBe(back);
    expect(bridge.progress).toBe(0);
  });

  it('收尾之后迟到的 publish 不会把请求「复活」', () => {
    bridge.begin(args());
    bridge.finished(active());
    const last = bridge.peek().last;
    let hits = 0;
    const unsubscribe = bridge.subscribe(() => {
      hits += 1;
    });

    bridge.publish(0.5);

    expect(bridge.request).toBeNull();
    expect(bridge.peek().request).toBeNull();
    expect(bridge.peek().last).toBe(last);
    /* 没有飞行时 `publish()` 整帧丢弃：进度不写、订阅者不通知 ——
     * 否则覆盖层会收到一次「有进度但没有 request」的通知，在空盒子上白跑一轮。 */
    expect(hits).toBe(0);
    expect(bridge.progress).toBe(0);
    expect(bridge.isOpening('k')).toBe(false);

    // `last` 没被这一帧弄脏：归位照常
    expect(bridge.reverse('k')).toBe(true);

    unsubscribe();
  });
});

describe('begin()：拒绝重复与回落', () => {
  it('缺 core 封面（art.cover == null）时拒飞，状态一点不动', () => {
    const listener = vi.fn();
    const unsubscribe = bridge.subscribe(listener);

    expect(bridge.begin(args({ art: makeArt({ cover: null }) }))).toBe(false);

    expect(bridge.request).toBeNull();
    expect(bridge.progress).toBe(0);
    expect(bridge.suppressRouteMotion).toBe(false);
    expect(bridge.isOpening('k')).toBe(false);
    expect(bridge.peek().request).toBeNull();
    expect(bridge.peek().last).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    // 没有可归位的素材：连归位都起不来（调用方走「直接进阅读器」的回落）
    expect(bridge.reverse('k')).toBe(false);
    // 带上快照也救不了：起飞条件的权威是 core 的封面贴图
    expect(bridge.begin(args({ art: makeArt({ cover: null }), coverImage: SNAPSHOT }))).toBe(false);

    unsubscribe();
  });

  it('飞行中重复 begin 被拒绝，且不替换请求 / 不动进度', () => {
    expect(bridge.begin(args())).toBe(true);
    const first = active();
    bridge.publish(0.3);

    expect(bridge.begin(args({ art: makeArt({ cover: 9 }) }))).toBe(false);
    expect(bridge.request).toBe(first);
    expect(first.art.cover).toBe(7);
    expect(bridge.progress).toBe(0.3);
    expect(bridge.suppressRouteMotion).toBe(true);

    // 归位（returning=true）期间同样算「飞行中」
    expect(bridge.reverse('k')).toBe(true);
    const returning = active();
    expect(bridge.begin(args())).toBe(false);
    expect(bridge.request).toBe(returning);
  });

  it('onArrive 每次飞行最多触发一次，未提供时属性不出现', () => {
    const arrive = vi.fn();
    bridge.begin(args({ onArrive: arrive }));
    const request = active();
    request.onArrive?.();
    request.onArrive?.();
    request.onArrive?.();
    expect(arrive).toHaveBeenCalledTimes(1);

    bridge.cancel();
    bridge.begin(args());
    const bare = active();
    expect('onArrive' in bare).toBe(false);
    expect(bare.onArrive).toBeUndefined();
  });

  it('subscribe：begin / publish / finished / cancel 各通知一次，退订后静默', () => {
    let hits = 0;
    const unsubscribe = bridge.subscribe(() => {
      hits += 1;
    });

    bridge.begin(args());
    expect(hits).toBe(1);
    bridge.publish(0.5);
    expect(hits).toBe(2);
    bridge.finished(active());
    expect(hits).toBe(3);
    bridge.cancel();
    expect(hits).toBe(4);

    unsubscribe();
    bridge.begin(args());
    expect(hits).toBe(4);
  });
});

describe('isOpening()：当前这一趟去程', () => {
  it('去程为 true；归位、收尾、别的书都为 false', () => {
    bridge.begin(args());
    expect(bridge.isOpening('k')).toBe(true);
    expect(bridge.isOpening('other')).toBe(false);
    bridge.publish(0.5);
    expect(bridge.isOpening('k')).toBe(true);

    // 归位：几何是反的，不能再当作「正在打开」
    expect(bridge.reverse('k')).toBe(true);
    expect(bridge.isOpening('k')).toBe(false);
    expect(bridge.isOpening('other')).toBe(false);

    // 归位收尾之后也不能再被当成去程
    bridge.finished(active());
    expect(bridge.isOpening('k')).toBe(false);
  });

  it('去程收尾后标记立刻消失；同一 key 重开后再出现', () => {
    bridge.begin(args());
    const first = active();
    bridge.finished(first);
    expect(bridge.isOpening('k')).toBe(false);
    expect(bridge.request).toBeNull();

    expect(bridge.begin(args())).toBe(true);
    expect(bridge.isOpening('k')).toBe(true);
  });
});

describe('finished()：引用身份收尾', () => {
  it('publish 之后用 getter 拿到的请求仍然能收尾', () => {
    bridge.begin(args());
    const request = active();
    bridge.publish(1);

    bridge.finished(request);

    expect(bridge.request).toBeNull();
    expect(bridge.isOpening('k')).toBe(false);
    expect(bridge.progress).toBe(0);
    expect(bridge.suppressRouteMotion).toBe(false);
    expect(bridge.peek().request).toBeNull();
    // 去程留下「归位」素材（Kotlin `if (!current.returning) last = current`）
    expect(bridge.peek().last?.bookKey).toBe('k');
    expect(bridge.peek().last?.returning).toBe(false);
  });

  it('stale finish（同 key 关掉再重开）不能收掉新的动画', () => {
    bridge.begin(args());
    const stale = active();
    bridge.finished(stale);
    expect(bridge.request).toBeNull();

    bridge.begin(args({ restOx: 222, restOy: 111 }));
    const current = active();
    bridge.publish(0.55);
    expect(current).not.toBe(stale);

    // 旧请求的迟到收尾：身份不同，必须整个忽略
    bridge.finished(stale);
    expect(bridge.request).toBe(current);
    expect(bridge.isOpening('k')).toBe(true);
    expect(bridge.progress).toBe(0.55);
    expect(bridge.suppressRouteMotion).toBe(true);

    // 结构相同的克隆也不算同一个请求（身份而不是值）
    bridge.finished({ ...current });
    expect(bridge.request).toBe(current);
    expect(bridge.progress).toBe(0.55);

    // 真身才能收尾
    bridge.finished(current);
    expect(bridge.request).toBeNull();
  });

  it('已经 cancel 之后再来的 finish 是空操作', () => {
    bridge.begin(args());
    const request = active();
    bridge.cancel();
    bridge.finished(request);
    expect(bridge.request).toBeNull();
    expect(bridge.progress).toBe(0);
    expect(bridge.peek().last).toBeNull();
  });
});

describe('reverse()：快照随归位保留', () => {
  it('去程收尾后 reverse：coverImage / art / 静止姿态都沿用同一份', () => {
    const art = makeArt();
    bridge.begin(args({ art }));
    const forward = active();
    bridge.publish(1);
    bridge.finished(forward);

    expect(bridge.request).toBeNull();

    expect(bridge.reverse('k')).toBe(true);
    const back = active();
    expect(back.returning).toBe(true);
    expect(bridge.progress).toBe(1);
    expect(bridge.suppressRouteMotion).toBe(true);
    // 同一份快照（引用相等），不是重新解析、更不是书架持有的 blob URL
    expect(back.coverImage).toBe(SNAPSHOT);
    expect(back.coverImage?.src).toBe(SNAPSHOT_SRC);
    expect(back.art).toBe(art);
    expect(back.restOx).toBe(100);
    expect(back.restOy).toBe(50);
    expect(back.bookKey).toBe('k');
    expect(back.bookId).toBe(7);
  });

  it('去程还在飞时直接 reverse：同样保留快照', () => {
    bridge.begin(args());
    bridge.publish(0.4);
    expect(bridge.reverse('k')).toBe(true);
    const back = active();
    expect(back.returning).toBe(true);
    expect(back.coverImage).toBe(SNAPSHOT);
  });

  it('连续 reverse：归位中再 reverse 被拒绝，请求与快照都不变', () => {
    bridge.begin(args());
    expect(bridge.reverse('k')).toBe(true);
    const back = active();

    expect(bridge.reverse('k')).toBe(false);
    expect(bridge.request).toBe(back);
    expect(back.returning).toBe(true);
    expect(back.coverImage).toBe(SNAPSHOT);
    expect(bridge.progress).toBe(1);
  });

  it('归位收尾后 reverse 失败：不会靠一份旧 last 在去程/归位之间 ping-pong', () => {
    bridge.begin(args());
    bridge.finished(active());
    expect(bridge.peek().last?.bookKey).toBe('k');

    expect(bridge.reverse('k')).toBe(true);
    // 归位一起飞 `last` 就被用掉（core `last: null`），归位收尾后没有可再回放的素材
    expect(bridge.peek().last).toBeNull();
    bridge.finished(active());

    expect(bridge.request).toBeNull();
    expect(bridge.reverse('k')).toBe(false);
    expect(bridge.request).toBeNull();
    expect(bridge.progress).toBe(0);
  });

  it('跨书：另一本书在飞时，旧 key 的 reverse 被拒绝、不会借走它的快照', () => {
    bridge.begin(args());
    bridge.finished(active());

    const other: VolumeFlightCoverImage = { src: DURABLE_SRC, width: 300, height: 420 };
    expect(bridge.begin(args({ bookKey: 'k2', bookId: 8, coverImage: other }))).toBe(true);
    const current = active();

    expect(bridge.reverse('k')).toBe(false);
    expect(bridge.request).toBe(current);
    expect(bridge.progress).toBe(0);

    // 自己的归位拿到自己的快照，不是上一本遗留的那张
    expect(bridge.reverse('k2')).toBe(true);
    expect(active().coverImage).toBe(other);
    expect(active().bookKey).toBe('k2');
    expect(active().bookId).toBe(8);
  });

  it('未知 key / 没有历史时 reverse 返回 false 且状态不变', () => {
    expect(bridge.reverse('k')).toBe(false);

    bridge.begin(args());
    const forward = active();
    bridge.publish(0.4);
    expect(bridge.reverse('other')).toBe(false);
    expect(bridge.request).toBe(forward);
    expect(bridge.progress).toBe(0.4);
    expect(bridge.suppressRouteMotion).toBe(true);
  });
});

describe('cancel()：连 last 与封面快照一起清', () => {
  it('收尾之后 cancel，归位素材与快照都不再可用', () => {
    bridge.begin(args());
    bridge.finished(active());
    expect(bridge.peek().last).not.toBeNull();

    bridge.cancel();

    expect(bridge.request).toBeNull();
    expect(bridge.progress).toBe(0);
    expect(bridge.suppressRouteMotion).toBe(false);
    expect(bridge.peek().request).toBeNull();
    expect(bridge.peek().last).toBeNull();
    expect(bridge.reverse('k')).toBe(false);
  });
});

describe('coverImage：只做透传，不改写', () => {
  it('data URL 快照与持久 URL 原样出现在请求里', () => {
    expect(SNAPSHOT_SRC.startsWith('data:image/')).toBe(true);
    expect(SNAPSHOT_SRC.startsWith('blob:')).toBe(false);
    expect(DURABLE_SRC.startsWith('https://')).toBe(true);

    bridge.begin(args());
    expect(active().coverImage).toEqual(SNAPSHOT);

    bridge.cancel();
    const durable: VolumeFlightCoverImage = { src: DURABLE_SRC, width: 300, height: 420 };
    bridge.begin(args({ coverImage: durable }));
    expect(active().coverImage).toBe(durable);
    expect(active().coverImage?.src).toBe(DURABLE_SRC);
    // 尺寸原样透传（不按 art.coverWidth 重算）
    expect(active().coverImage?.width).toBe(300);
    expect(active().coverImage?.height).toBe(420);
  });

  it('不传 coverImage 时不合成属性（不伪造空快照）', () => {
    const withoutCoverImage: VolumeFlightBeginArgs = {
      bookKey: 'k',
      bookId: 7,
      art: makeArt(),
      restOx: 0,
      restOy: 0,
    };
    expect(bridge.begin(withoutCoverImage)).toBe(true);
    expect('coverImage' in active()).toBe(false);

    // 归位仍可起飞，但依旧没有快照可透传
    bridge.finished(active());
    expect(bridge.reverse('k')).toBe(true);
    expect('coverImage' in active()).toBe(false);
  });
});
