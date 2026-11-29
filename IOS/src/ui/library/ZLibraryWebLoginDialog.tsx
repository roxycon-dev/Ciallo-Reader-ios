/**
 * `library/ZLibraryWebLoginDialog.kt` L58-215 的 React 形态 —— Z-Library 内置网页登录全屏层。
 *
 * 纯逻辑（注入脚本 / 验证页探测 / 复选框代点 / cookie 判定 / 轮询节奏）在
 * `zLibraryWebLoginDialog.ts`，这里只负责：挂 `iframe`、跑脚本、按 2 秒轮询 cookie。
 *
 * 为什么用 `<iframe>` 而不是 `<webview>`：iOS/Capacitor 侧没有可用 `<webview>` 标签
 * （WKWebView 由原生插件承载），web 预览里 `<iframe>` 是唯一能加载第三方登录页的手段。
 * 两条限制因此**必须如实声明**，不能假装没有：
 *
 *   ① **跨源 iframe 读不到 DOM**。Kotlin 的 `evaluateJavascript` 直接跑在 WebView 里，
 *      所以能填表、能点 DiamWall 复选框；`<iframe>` 只有在**同源**时才能这么做。
 *      Z-Library 登录页是跨源的，因此 Web 端的能力退化为「显示页面 + 用户手动登录」，
 *      自动填充与代点在跨源时会被浏览器拒绝（抛异常 → 这里吞掉并按「未注入」继续轮询）。
 *      这不是移植缺陷，是浏览器安全模型的硬边界；**iOS 原生侧**若用 WKWebView 插件
 *      则可以恢复 Kotlin 的全部能力。
 *   ② **读不到 cookie**。跨源 iframe 的 cookie 无法从父页面读取，`document.cookie`
 *      只含本源。所以 Web 端的会话判定无法可靠工作。
 *      缓解：同源部署（把登录页反代到同源）+ 原生侧改用 WKWebView 插件。
 *
 * 保留完整实现的理由：iOS 原生侧接上 WKWebView 插件后，`buildInjectJs` / `INSPECT_JS` /
 * `GATE_CLICK_JS` 三段脚本可以原样注入，届时这个组件只需把 `postMessage` 换成原生桥
 * （见 `loadFrameScript` 的注入点），逻辑不用重写。
 */
import { useEffect, useRef, useState } from 'react';
import { tr } from '@core/i18n/locale';
import {
  buildInjectJs,
  extractSessionCookies,
  GATE_CLICK_JS,
  INSPECT_JS,
  MOBILE_UA,
  parseGateClickResult,
  parseInspectResult,
  shouldAutoFill,
  ZLIBRARY_LOGIN_POLL_MS,
  zlibraryLoginUrl,
  type InspectResult,
  type ZLibraryWebLoginDialogProps,
} from './zLoginScripts';

/** 在宿主页面里读 cookie —— 唯一允许 `document` 的地方（`core/` 不许碰，UI 层可以）。 */
function readDocumentCookie(): string | null {
  if (typeof document === 'undefined') return null;
  return document.cookie === '' ? null : document.cookie;
}

/**
 * 跑一段脚本并拿返回值。同源 iframe 直接 `eval` 在它的 realm 里；
 * 跨源会抛异常，调用方按「未就绪」继续轮询（见文件头 ①）。
 */
function loadFrameScript(frame: HTMLIFrameElement | null, script: string): string | null {
  if (frame === null) return null;
  try {
    const win = frame.contentWindow as (Window & { eval?: (code: string) => unknown }) | null;
    if (win === null) return null;
    const run = win.eval;
    if (typeof run !== 'function') return null;
    // 显式在 iframe 的 realm 里调用，避免父页面的 eval 作用域串味。
    const value = run.call(win, script);
    return typeof value === 'string' ? value : String(value ?? '');
  } catch {
    return null;
  }
}

export function ZLibraryWebLoginDialog(props: ZLibraryWebLoginDialogProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const injectedRef = useRef(false);
  const [inspect, setInspect] = useState<InspectResult>({ challenge: false, hasForm: false });
  /** 同源 iframe 是否可编程（跨源时为 false，见文件头 ①）。 */
  const [scriptable, setScriptable] = useState(false);

  // Kotlin L64-215 的主循环：每 2 秒看一次验证页 / 表单 / cookie。
  useEffect(() => {
    let active = true;
    const tick = (): void => {
      if (!active) return;
      const frame = frameRef.current;
      const raw = loadFrameScript(frame, INSPECT_JS);
      setScriptable(raw !== null);
      const result = parseInspectResult(raw);
      setInspect(result);

      // L217-231：首次就绪时注入账号密码并提交（`shouldAutoFill` 保证只注入一次，
      // 否则会覆盖用户手动输入的内容）。
      if (shouldAutoFill(injectedRef.current, result.hasForm)) {
        const injected = loadFrameScript(frame, buildInjectJs(props.email, props.password));
        if (injected !== null) injectedRef.current = true;
      }

      // L246-260：验证页特征命中时尝试代点 DiamWall 复选框。
      if (result.challenge) {
        parseGateClickResult(loadFrameScript(frame, GATE_CLICK_JS));
      }

      // L48-50：会话建好就把整串 cookie 交回书源。
      const cookies = extractSessionCookies(readDocumentCookie());
      if (cookies !== null) {
        active = false;
        props.onOutcome(cookies, props.domain, '');
      }
    };
    tick();
    const timer = setInterval(tick, ZLIBRARY_LOGIN_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [props]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr('登录')}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--app-bg)',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      {/* 顶栏：标题 + 关闭（Kotlin L87-105 同一结构）。 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px' }}>
        <div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>{tr('登录')}</div>
        <button
          type="button"
          aria-label={tr('关闭')}
          onClick={() => {
            props.onOutcome(null, null, '');
            props.onDismiss();
          }}
        >
          ✕
        </button>
      </div>

      {/*
        跨源时的能力提示（文件头 ①）。这不是装饰：用户需要知道"为什么没自动填上"，
        否则会以为功能坏了。同源可编程时不显示。
      */}
      {!scriptable ? (
        <div style={{ padding: '0 18px 8px', fontSize: 12, color: 'var(--app-text-secondary)' }}>
          {tr('请在下方页面里手动登录，登录成功后会返回')}
        </div>
      ) : null}

      {/*
        可编程时把探测结果显出来（`INSPECT_JS` 两位标记的可视化）。
        Kotlin 没有这条 UI —— Web 端的自动填充依赖同源，卡住时用户看不到任何线索，
        所以这里如实说明「卡在验证页」还是「正在提交」，否则会被当成功能坏了。
      */}
      {scriptable && (inspect.challenge || inspect.hasForm) ? (
        <div style={{ padding: '0 18px 8px', fontSize: 12, color: 'var(--app-text-secondary)' }}>
          {inspect.challenge ? tr('正在通过站点验证') : tr('已填入账号，正在提交')}
        </div>
      ) : null}

      <iframe
        ref={frameRef}
        title={tr('登录')}
        src={zlibraryLoginUrl(props.domain)}
        // UA 无法由 `<iframe>` 指定（浏览器禁止覆盖）；留此常量供原生侧使用，见 MOBILE_UA。
        data-expected-user-agent={MOBILE_UA}
        style={{ flex: 1, width: '100%', border: 0, background: 'var(--app-bg)' }}
      />
    </div>
  );
}
