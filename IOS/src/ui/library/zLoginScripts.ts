/**
 * `library/ZLibraryWebLoginDialog.kt`（263 行）的移植 —— Z-Library 内置网页登录。
 *
 * Kotlin 把站点登录页装进 `WebView`，自动填账号密码、代点 DiamWall 复选框，
 * 每 2 秒轮询 `remix_userid / remix_userkey` cookie，建立会话后把整串 cookie 交回书源。
 * 验证码或页面改版时用户可直接在页面里手动完成。
 *
 * 为什么拆成「纯逻辑 + 组件」两层：
 *   Kotlin 的整个文件几乎都是 `WebView` / `AndroidView` / `LaunchedEffect` 这类平台调用，
 *   在 Web 里对应的是 `<iframe>` + 定时器，**无法在单测里跑**。而这份文件真正决定成败的
 *   是三段 JS 与 cookie 判定逻辑 —— 它们完全可以脱离 WebView 被钉住。
 *   所以这里把「注入脚本 / 验证页探测 / 复选框代点 / cookie 判定 / 轮询节奏」
 *   全部搬成纯函数（见下），组件层（`ZLibraryWebLoginDialog.tsx`）只负责挂 iframe 与定时器。
 *
 * 逐条对应：
 *   L58-215  `@Composable ZLibraryWebLoginDialog(...)`      → `ZLibraryWebLoginDialogProps` + 组件
 *   L217-231 `buildInjectJs(email, password)`              → `buildInjectJs`
 *   L234-244 `INSPECT_JS`（两字符标记：验证页 / 登录表单）  → `INSPECT_JS` + `parseInspectResult`
 *   L247-260 `GATE_CLICK_JS`（DiamWall 复选框代点）        → `GATE_CLICK_JS`
 *   L262-263 `MOBILE_UA`                                   → `MOBILE_UA`
 */

/** Kotlin L262-263，逐字（Android 14 移动版 UA；站点按它给移动端布局）。 */
export const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

/** Kotlin L46-55 文档里写明的轮询节奏：每 2 秒看一次 cookie。 */
export const ZLIBRARY_LOGIN_POLL_MS = 2000;

/** 建会话的两个 cookie 名（Kotlin L48-49 `remix_userid / remix_userkey`）。 */
export const ZLIBRARY_SESSION_COOKIE_ID = 'remix_userid';
export const ZLIBRARY_SESSION_COOKIE_KEY = 'remix_userkey';

/**
 * Kotlin L217-231 `buildInjectJs(email, password)`。
 *
 * 语义上必须与 Kotlin **逐字符等价**（同样的选择器、同样的事件、同样的返回值），
 * 因为这段脚本是在站点的真实 DOM 上跑的，差一个 selector 就填不进去。
 *
 * Kotlin 用 `JSONObject.quote()` 转义账号密码；这里用 `JSON.stringify` ——
 * 两者对 ASCII 的行为一致（加双引号、转义内部引号与反斜杠），对本用途足够。
 */
export function buildInjectJs(email: string, password: string): string {
  const jEmail = JSON.stringify(email);
  const jPass = JSON.stringify(password);
  return (
    "var e=document.querySelector('input[name=email],input[name=login],input[type=email]');" +
    "var p=document.querySelector('input[name=password],input[type=password]');" +
    'if(e&&p){' +
    `e.value=${jEmail};p.value=${jPass};` +
    "e.dispatchEvent(new Event('input',{bubbles:true}));" +
    "p.dispatchEvent(new Event('input',{bubbles:true}));" +
    'var f=e.form||p.form;' +
    "if(f){var sb=f.querySelector('button[type=submit],input[type=submit]');" +
    "if(sb){sb.click();'submitted'}else{f.submit();'submitted'}}" +
    "else{'noform'}}" +
    "else{'nofields'}"
  );
}

/**
 * Kotlin L233-244 `INSPECT_JS` —— 返回**两字符**标记：
 *   第 1 位 = 是否为验证页（diamwall / Cloudflare / turnstile 等特征）
 *   第 2 位 = 登录表单是否在位
 * 异常时返回 `'00'`（既不认验证页也不认表单，交给上层继续轮询）。
 */
export const INSPECT_JS = `
    (function(){
        try{
            var h=document.documentElement.innerHTML.slice(0,40000);
            var challenge=/diamwall|Verifying your browser|Checking your browser|Just a moment|cf-chl|turnstile/i.test(h);
            var e=document.querySelector('input[name=email],input[name=login],input[type=email]');
            var p=document.querySelector('input[name=password],input[type=password]');
            return (challenge?'1':'0')+((e&&p)?'1':'0');
        }catch(err){return '00'}
    })()
`;

/** Kotlin L246-260 `GATE_CLICK_JS` —— DiamWall 复选框代点（挑战 iframe 与主文档同源）。 */
export const GATE_CLICK_JS = `
    (function(){
        try{
            var ifr=document.querySelector('iframe');
            if(!ifr) return 'no-iframe';
            var doc=ifr.contentDocument;
            if(!doc||!doc.body) return 'no-doc';
            var gate=doc.querySelector('#pane-gate, .dw-gate, [class*="dw-gate"]');
            if(!gate) return 'no-gate';
            gate.click();
            return 'clicked';
        }catch(e){return 'err'}
    })()
`;

/** `INSPECT_JS` 的两字符标记（Kotlin L233 的注释）。 */
export interface InspectResult {
  /** 第 1 位：是否停在验证页。 */
  readonly challenge: boolean;
  /** 第 2 位：登录表单是否在位。 */
  readonly hasForm: boolean;
}

/**
 * 解析 `INSPECT_JS` 的返回值。
 *
 * 必须宽容：脚本异常时返回 `'00'`，iframe 还没加载完时可能返回 `undefined` / 空串。
 * Kotlin 侧 `evaluateJavascript` 的 callback 拿到的是字符串，长度不足时按 `'00'` 处理
 * （L242 的 `catch(err){return '00'}` 就是这个兜底）。这里保持同一判据。
 */
export function parseInspectResult(raw: string | null | undefined): InspectResult {
  if (typeof raw !== 'string' || raw.length < 2) return { challenge: false, hasForm: false };
  return { challenge: raw[0] === '1', hasForm: raw[1] === '1' };
}

/** `GATE_CLICK_JS` 的四种返回（Kotlin L251-258）。 */
export type GateClickOutcome = 'clicked' | 'no-iframe' | 'no-doc' | 'no-gate' | 'err';

export function parseGateClickResult(raw: string | null | undefined): GateClickOutcome {
  switch (raw) {
    case 'clicked':
    case 'no-iframe':
    case 'no-doc':
    case 'no-gate':
    case 'err':
      return raw;
    default:
      // 非预期返回值按 `err` 处理：不谎报"点到了"，让上层继续轮询。
      return 'err';
  }
}

/**
 * 从 `document.cookie` 字符串里取一次会话（Kotlin L48-49 的轮询目标）。
 *
 * 返回 `null` = 还没建好会话，继续轮询；非 null = 把整串 cookie 交回书源。
 * 判定要求**两个** cookie 都存在：Kotlin 是 `getCookie(url)?.contains("remix_userid") &&
 * contains("remix_userkey")` 这类双条件（缺一个都建不了会话）。
 */
export function extractSessionCookies(cookieHeader: string | null | undefined): string | null {
  if (typeof cookieHeader !== 'string' || cookieHeader.trim() === '') return null;
  const hasId = cookieHeader.includes(`${ZLIBRARY_SESSION_COOKIE_ID}=`);
  const hasKey = cookieHeader.includes(`${ZLIBRARY_SESSION_COOKIE_KEY}=`);
  return hasId && hasKey ? cookieHeader : null;
}

/** 登录页 URL（Kotlin 把 `domain` 拼成 `/login`；这里保留同一拼法）。 */
export function zlibraryLoginUrl(domain: string): string {
  const base = domain.trim().replace(/\/+$/u, '');
  return `${base}/login`;
}

/**
 * 是否该继续自动填充。
 *
 * Kotlin 的语义是「第一次 DOM 就绪时注入一次，之后不再重复」——重复注入会把用户
 * 手动输入的内容覆盖掉。所以这判据的输入只有「是否已注入过」一个。
 */
export function shouldAutoFill(alreadyInjected: boolean, hasForm: boolean): boolean {
  return !alreadyInjected && hasForm;
}

/** 组件的对外约定（Kotlin L58-63 的四个参数 + 收起回调）。 */
export interface ZLibraryWebLoginDialogProps {
  readonly domain: string;
  readonly email: string;
  readonly password: string;
  /** Kotlin L62 `onOutcome(cookies, host, message)`；`cookies` 为 null 表示失败/取消。 */
  readonly onOutcome: (cookies: string | null, host: string | null, message: string) => void;
  readonly onDismiss: () => void;
}
