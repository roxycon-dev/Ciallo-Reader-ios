/**
 * `ui/reader/VerticalNovelBody.kt` L37-242 → 本文件。
 *
 * Kotlin 是 `AndroidView { VerticalTextView(context) }`（`WebView` + `JavascriptInterface`
 * + `ActionMode`）。Web 侧的等价物是**同源沙箱 iframe**：`srcdoc` 塞入
 * `@ui/reader/verticalNovelBody` 生成的 HTML，用 `postMessage` 的双向桥替代
 * `ReaderPosition.report()` 与 `evaluateJavascript(...)`，图片走 `blob:` URL
 * （对应 `shouldInterceptRequest` 的 `/image/<n>`）。
 *
 * 一一对应
 * ────────
 *   L56-58   `remember(title, text, spans, marks, mode, fontSize, lineHeight, fg, bg) { verticalDocument(...) }`
 *            → `useMemo`
 *   L63      `view.setBackgroundColor(background.toArgb())`          → `style.background`
 *   L64-68   `view.onOffset / onToggleChrome / onSelect / onImage`   → `postMessage` 的四类消息
 *   L89-93   `onSingleTapConfirmed` + `getSelection().isCollapsed`    → iframe 内脚本上报 `tap`
 *   L108-119 `addJavascriptInterface(..., "ReaderPosition")`          → `window.addEventListener('message')`
 *   L120-146 `WebViewClient.shouldInterceptRequest` 的 `/image/<n>`    → `blob:` URL 预生成
 *   L140-145 `onPageFinished → jump(offset) + highlightParagraph(h)`  → iframe `load` 后发第一条指令
 *   L154-172 `updateDocument(document, offset, spoken)`              → `useEffect` 比对后发指令
 *   L174-180 `jump` / `highlightParagraph`                            → `jumpScript` / `highlightScript`
 *   L197-206 `readSelection()` → JSON                                → `readSelection` 消息
 *   L236-241 `dispose()`（`removeJavascriptInterface` / `stopLoading` / `destroy`）
 *            → `iframe.remove()` + 撤销 blob URL
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { TouchAction, TouchZoneConfig } from '@core/reader/touchZones';
import { tr } from '@core/i18n';
import {
  bindVerticalNovelTouch,
  selectionFromVertical,
  verticalDocument,
  VERTICAL_TOUCH_OWNED_FLAG,
} from '@ui/reader/verticalNovelBody';
import type {
  VerticalDocument,
  VerticalNovelBodyProps,
  VerticalNovelTouchBinding,
  VerticalNovelTouchOptions,
} from '@ui/reader/verticalNovelBody';

export interface VerticalNovelBodyViewProps extends Omit<VerticalNovelBodyProps, 'foreground' | 'background'> {
  readonly foreground: number;
  readonly background: number;
  /** 图片路径 → 可直接放进 `<img src>` 的 URL（`epzip:` / `file://` 由平台层转换）。 */
  readonly resolveImage: (path: string) => Promise<string | null>;
  readonly className?: string;

  /* ── 1.6.9 手势（`VerticalNovelBody.kt` L60-63 / L77-92 / L184-222）──────────
   * 四个都是可选：省略时保持原行为（点击只由 `BRIDGE_SCRIPT` 切工具条）。 */
  /** Kotlin `touchBinding.zones`。 */
  readonly touchZones?: TouchZoneConfig;
  /** Kotlin `menuVisible` —— 菜单开着时点击只收起菜单。 */
  readonly menuVisible?: boolean;
  readonly onSelectionStart?: () => void;
  /** Kotlin `touchBinding.onAction` —— `NEXT` / `PREVIOUS` 已在正文内消化。 */
  readonly onTouchAction?: (action: TouchAction) => void;
  /** Kotlin `onTurnAtEdge` —— 已到文档边缘时的翻章回调。 */
  readonly onTurnAtEdge?: (next: boolean) => void;
}

interface BridgeMessage {
  readonly type: 'offset' | 'chrome' | 'image';
  readonly offset?: number;
  readonly index?: number;
}

interface ReaderFrameWindow extends Window {
  locate?(offset: number): void;
  speakAt?(offset: number): void;
  readSelection?(): { start?: number; end?: number };
}

/** iframe 内的桥接脚本：把 `ReaderPosition.report` 的四类调用转成 `postMessage`。 */
const BRIDGE_SCRIPT = `
(function () {
  const send = (payload) => { try { parent.postMessage(payload, '*'); } catch (e) {} };
  window.ReaderPosition = { report: function (_url, position) { send({ type: 'offset', offset: position }); } };
  document.addEventListener('click', function (event) {
    const anchor = event.target && event.target.closest ? event.target.closest('a[href^="/open/"]') : null;
    if (anchor) {
      event.preventDefault();
      const index = Number(String(anchor.getAttribute('href')).replace('/open/', ''));
      if (Number.isFinite(index)) send({ type: 'image', index: index });
      return;
    }
    if (window.${VERTICAL_TOUCH_OWNED_FLAG}) return;
    const collapsed = window.getSelection ? window.getSelection().isCollapsed : true;
    if (collapsed) send({ type: 'chrome' });
  }, true);
})();
`;

export function VerticalNovelBodyView(props: VerticalNovelBodyViewProps): ReactNode {
  const { resolveImage } = props;
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const documentRef = useRef<VerticalDocument | null>(null);
  const [frameDocument, setFrameDocument] = useState<Document | null>(null);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const lastReported = useRef<{ document: Document; offset: number } | null>(null);
  const touchBindingRef = useRef<VerticalNovelTouchBinding | null>(null);

  const document = useMemo(
    () =>
      verticalDocument({
        title: props.title,
        text: props.text,
        spans: props.spans,
        marks: props.marks,
        mode: props.mode,
        fontSize: props.fontSize,
        lineHeight: props.lineHeight,
        foreground: props.foreground,
        background: props.background,
      }),
    [
      props.title,
      props.text,
      props.spans,
      props.marks,
      props.mode,
      props.fontSize,
      props.lineHeight,
      props.foreground,
      props.background,
    ],
  );

  useEffect(() => {
    documentRef.current = document;
  }, [document]);

  // iframe 消息桥（L108-119 / L89-93 / L197-206）
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const frame = frameRef.current;
      const loaded = frame?.contentDocument;
      if (!frame || !loaded || event.source !== frame.contentWindow) return;
      const data = event.data as BridgeMessage | null;
      if (data === null || typeof data !== 'object') return;
      if (data.type === 'offset') {
        const position = data.offset ?? -1;
        const text = documentRef.current?.text ?? '';
        if (Number.isInteger(position) && position >= 0 && position <= text.length) {
          lastReported.current = { document: loaded, offset: position };
          props.onOffset(position);
        }
        return;
      }
      if (data.type === 'chrome') {
        props.onToggleChrome();
        return;
      }
      if (data.type === 'image') {
        const index = data.index ?? -1;
        const path = documentRef.current?.images[index];
        if (path !== undefined) props.onImage(path);
        return;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [props]);

  // Apply reader commands after srcdoc loads. Reported offsets already reflect its viewport.
  useEffect(() => {
    const view = frameDocument?.defaultView as ReaderFrameWindow | null | undefined;
    if (lastReported.current?.document === frameDocument && lastReported.current?.offset === props.offset) return;
    view?.locate?.(Math.max(0, props.offset));
  }, [frameDocument, props.offset]);

  useEffect(() => {
    const view = frameDocument?.defaultView as ReaderFrameWindow | null | undefined;
    view?.speakAt?.(props.highlight ?? -1);
  }, [frameDocument, props.highlight]);

  const { onSelectionStart } = props;
  useEffect(() => {
    if (!frameDocument) return undefined;
    const view = frameDocument.defaultView as ReaderFrameWindow | null;
    const onSelection = (): void => {
      const { start, end } = view?.readSelection?.() ?? {};
      if (typeof start === 'number' && typeof end === 'number' && end > start && start >= 0) {
        setSelection({ start, end });
        onSelectionStart?.();
      } else {
        setSelection(null);
      }
    };
    frameDocument.addEventListener('selectionchange', onSelection);
    return () => frameDocument.removeEventListener('selectionchange', onSelection);
  }, [frameDocument, onSelectionStart]);

  // L77-92 / L184-228 —— 手势层。四个 props 全空时完全不接管，保持既有行为
  // （点击仍由 `BRIDGE_SCRIPT` 上报 `chrome`）。
  const touchEnabled =
    props.touchZones !== undefined ||
    props.menuVisible === true ||
    props.onTouchAction !== undefined ||
    props.onTurnAtEdge !== undefined;
  const touchOptions: VerticalNovelTouchOptions = {
    touchZones: props.touchZones ?? null,
    menuVisible: props.menuVisible === true,
    mode: props.mode,
    onToggleChrome: props.onToggleChrome,
    onTouchAction: props.onTouchAction,
    onTurnAtEdge: props.onTurnAtEdge,
  };
  const touchOptionsRef = useRef<VerticalNovelTouchOptions>(touchOptions);

  // 回调 / 菜单状态每次 render 同步，不重建监听（与 `binding.update()` 同义）。
  useEffect(() => {
    touchOptionsRef.current = touchOptions;
    touchBindingRef.current?.update(touchOptions);
  });

  useEffect(() => {
    if (!touchEnabled) return undefined;
    const frame = frameRef.current;
    if (frame === null) return undefined;
    let binding: VerticalNovelTouchBinding | null = null;
    const attach = (): void => {
      binding?.detach();
      binding = null;
      touchBindingRef.current = null;
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (win === null || doc === null) return;
      binding = bindVerticalNovelTouch(win, doc, touchOptionsRef.current);
      touchBindingRef.current = binding;
    };
    // `srcdoc` 每次重载都会换 document，必须在 `load` 后重挂监听。
    attach();
    frame.addEventListener('load', attach);
    return () => {
      frame.removeEventListener('load', attach);
      binding?.detach();
      binding = null;
      touchBindingRef.current = null;
    };
  }, [touchEnabled]);

  useEffect(() => {
    if (!frameDocument || frameRef.current?.contentDocument !== frameDocument) return undefined;
    let cancelled = false;
    for (const element of frameDocument.querySelectorAll<HTMLImageElement>('img[data-image-index]')) {
      const path = document.images[Number(element.dataset.imageIndex)];
      if (path === undefined) continue;
      void resolveImage(path).then((url) => {
        if (!cancelled && url !== null && frameRef.current?.contentDocument === frameDocument) element.src = url;
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [document.images, frameDocument, resolveImage]);

  const openSelection = (): void => {
    if (selection === null) return;
    const selected = selectionFromVertical({ text: document.text, ...selection });
    if (selected !== null) props.onSelect(selected);
    frameDocument?.getSelection()?.removeAllRanges();
    setSelection(null);
  };

  return (
    <div className="rd-vertical-frame">
      <iframe
        ref={frameRef}
        className={props.className}
        title={props.title}
        data-testid="rd-vertical-body"
        sandbox="allow-same-origin allow-scripts"
        style={{ width: '100%', height: '100%', border: 0, background: `#${(props.background & 0xffffff).toString(16).padStart(6, '0')}` }}
        srcDoc={`${document.html}<script>${BRIDGE_SCRIPT}</script>`}
        onLoad={() => {
          setFrameDocument(frameRef.current?.contentDocument ?? null);
          setSelection(null);
        }}
      />
      {selection === null ? null : (
        <button type="button" className="rd-tonal-btn rd-vertical-selection" onMouseDown={(event) => event.preventDefault()} onClick={openSelection}>
          {tr('查词与批注')}
        </button>
      )}
    </div>
  );
}
