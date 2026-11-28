import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { getPrivacyService } from '@platform/privacyRuntime';
import { useAppStore } from '@ui/state/appStore';
import { PrivacyPinOverlay } from './PrivacyWindows';
import { readerGateDecision, type GateCategory } from './privacyGate';

/**
 * Reader / comic-reader 的隐私闸门。
 *
 * Android 侧没有「阅读器闸门」这个组件 —— 同一件事分散在
 * `HomeScreen.kt:334-343`（`inaccessibleCategories`：受保护分类 − 已解锁分类）
 * 与 `HomeScreen.kt:2169-2177`（进受保护分类前的 `PrivacyPinOverlay`）。
 * iOS 把它抬到**路由层**（`App.tsx:792-793`），因为它必须覆盖所有进入阅读器的
 * 路径：书架点击、3D 书架、统计页记录、分类搜索、深链、冷启动恢复的
 * `currentBookId`。判定本身在 `privacyGate.ts`（纯函数，可单测）。
 *
 * 本文件修掉的三个真实漏洞：
 *   1. 书解析口径与阅读器不一致（`books.find(id) ?? books[0]`）——
 *      `currentBookId` 为 null / 指向已删除的书时旧闸门拿到 null 就放行，
 *      而阅读器会渲染 `books[0]`，第一本恰在受保护分类里即泄漏正文。
 *   2. `privacy.loaded === false` 时只显示「正在检查…」但**自己从不触发**
 *      `ready()`——冷启动那条链路（`appStore.ts:874-877`）失败就永久白屏。
 *      现在补一次幂等 `ready()`（内部串行 + 备忘录化，重复调用无副作用）。
 *   3. 解锁后的关窗时机：用 Kotlin L195 的 `onAccepted`（`paperDismiss(onAccepted)`）
 *      语义 —— 验证通过才关窗；取消关闭时若仍未解锁则退出阅读器。
 */
export function ReaderPrivacyGate({ children }: { children: ReactNode }) {
  const service = getPrivacyService();
  const privacy = useSyncExternalStore(service.subscribe, service.getSnapshot, service.getSnapshot);
  const bookId = useAppStore((state) => state.currentBookId);
  const books = useAppStore((state) => state.books);
  const categories = useAppStore((state) => state.categories);
  const libraryReady = useAppStore((state) => state.libraryReady);

  // 闸门自己拉一次隐私状态；失败不抛（`ready()` 拒绝时保持 fail closed 的 checking 态）。
  useEffect(() => {
    void service.ready().catch(() => undefined);
  }, [service]);

  /**
   * 判定在 render 期算（与 `ReaderPage.tsx:3214-3217` 同形：一次 `find`）。
   *
   * ⚠️ 别把它包进只依赖 `privacy.loaded` 的 `useMemo` —— `PrivacyService.publish()`
   * 每次都会产出**新** state 对象，但 `loaded` / `books` / `categoryId` 的引用都不变，
   * 于是 `unlockCategory()` 之后 memo 会返回缓存下来的 `locked`，面板永远关不掉
   * （实测：解锁成功、`unlockedCategoryIds` 已含该分类，界面仍停在 PIN 层）。
   * 依赖整份 `privacy` 快照才与订阅语义一致。
   */
  const decision = useMemo(
    () =>
      readerGateDecision({
        privacyLoaded: privacy.loaded,
        libraryReady,
        bookId,
        books,
        categories: categories as readonly GateCategory[],
        // 唯一判据来源：`PrivacyService.canAccessCategory`（不要在闸门里重算三元组）。
        canAccess: (category) => service.canAccessCategory(category),
      }),
    // `privacy` 是发布即换新的快照对象；`canAccess` 读的是同一份 state。
    [privacy, libraryReady, bookId, books, categories, service],
  );

  if (decision.kind === 'checking') {
    return (
      <main className="startup-status" role="status">
        正在检查隐私保护…
      </main>
    );
  }
  if (decision.kind === 'pending') {
    return (
      <main className="startup-status" role="status">
        正在打开…
      </main>
    );
  }
  if (decision.kind === 'open') return <>{children}</>;

  const categoryId = decision.categoryId;
  return (
    <PrivacyPinOverlay
      mode="VERIFY"
      onPinSet={() => {}}
      onPinVerified={(pin) => service.unlockCategory(categoryId, pin)}
      onAccepted={() => undefined}
      onDismiss={() => {
        if (!service.getSnapshot().unlockedCategoryIds.includes(categoryId)) {
          useAppStore.getState().goBack();
        }
      }}
    />
  );
}
