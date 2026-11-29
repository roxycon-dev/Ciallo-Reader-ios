import { describe, expect, it } from 'vitest';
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
  ZLIBRARY_SESSION_COOKIE_ID,
  ZLIBRARY_SESSION_COOKIE_KEY,
  zlibraryLoginUrl,
} from '@ui/library/zLoginScripts';

/**
 * `library/ZLibraryWebLoginDialog.kt`（263 行）的移植门禁。
 *
 * 这个文件真正决定成败的是三段注入脚本与 cookie 判定 —— 它们跑在站点真实 DOM 上，
 * 差一个 selector 就填不进去、判错一个字符就永远建不了会话。所以逐条钉住：
 *   L217-231 `buildInjectJs`  → 选择器 / 事件 / 返回值
 *   L234-244 `INSPECT_JS`     → 两位标记的语义
 *   L247-260 `GATE_CLICK_JS`  → 五种返回
 *   L48-50   cookie 判定      → 两个 cookie 缺一不可
 */

describe('buildInjectJs（Kotlin L217-231）', () => {
  it('选择器与 Kotlin 逐字符一致', () => {
    const js = buildInjectJs('a@b.c', 'pw');
    // 三个 email 变体 + 两个 password 变体，任一命中即可（站点改版时靠这个宽度活下来）
    expect(js).toContain("document.querySelector('input[name=email],input[name=login],input[type=email]')");
    expect(js).toContain("document.querySelector('input[name=password],input[type=password]')");
  });

  it('派发 input 事件（bubbles:true），否则站点的受控组件收不到值', () => {
    const js = buildInjectJs('a@b.c', 'pw');
    expect(js).toContain("e.dispatchEvent(new Event('input',{bubbles:true}))");
    expect(js).toContain("p.dispatchEvent(new Event('input',{bubbles:true}))");
  });

  it('账号密码被 JSON 转义（引号 / 反斜杠不破坏脚本）', () => {
    const js = buildInjectJs('a"b\\c', 'p"w\\d');
    // JSON.stringify 会产出 "a\"b\\c"
    expect(js).toContain('e.value="a\\"b\\\\c"');
    expect(js).toContain('p.value="p\\"w\\\\d"');
  });

  it('四个返回值与 Kotlin 一致：submitted / noform / nofields', () => {
    const js = buildInjectJs('a', 'b');
    expect(js).toContain("'submitted'");
    expect(js).toContain("'noform'");
    expect(js).toContain("'nofields'");
    // 有 submit 按钮就点按钮，没有就 form.submit() —— 这两条分支都在。
    expect(js).toContain("f.querySelector('button[type=submit],input[type=submit]')");
    expect(js).toContain('f.submit()');
  });

  it('脚本可直接被 eval（语法有效）', () => {
    expect(() => new Function(buildInjectJs('a@b.c', 'pw'))).not.toThrow();
  });
});

describe('INSPECT_JS（Kotlin L234-244）两位标记', () => {
  it('脚本语法有效', () => {
    expect(() => new Function(INSPECT_JS)).not.toThrow();
  });

  it('验证页特征词与 Kotlin 完全一致', () => {
    for (const token of ['diamwall', 'Verifying your browser', 'Checking your browser', 'Just a moment', 'cf-chl', 'turnstile']) {
      expect(INSPECT_JS).toContain(token);
    }
  });

  it('只切片前 40000 字符（Kotlin 同样的上限，避免大页面卡顿）', () => {
    expect(INSPECT_JS).toContain('slice(0,40000)');
  });

  it('异常时返回 00（两个标记都为假）', () => {
    expect(INSPECT_JS).toContain("catch(err){return '00'}");
    expect(parseInspectResult('00')).toEqual({ challenge: false, hasForm: false });
  });
});

describe('parseInspectResult', () => {
  it('第 1 位是验证页，第 2 位是表单在场', () => {
    expect(parseInspectResult('10')).toEqual({ challenge: true, hasForm: false });
    expect(parseInspectResult('01')).toEqual({ challenge: false, hasForm: true });
    expect(parseInspectResult('11')).toEqual({ challenge: true, hasForm: true });
    expect(parseInspectResult('00')).toEqual({ challenge: false, hasForm: false });
  });

  it('undefined / 空串 / 单字符一律当 00（iframe 未就绪时的宽容）', () => {
    for (const value of [undefined, null, '', '1']) {
      expect(parseInspectResult(value)).toEqual({ challenge: false, hasForm: false });
    }
  });
});

describe('GATE_CLICK_JS（Kotlin L247-260）', () => {
  it('脚本语法有效，且选择器与 Kotlin 一致', () => {
    expect(() => new Function(GATE_CLICK_JS)).not.toThrow();
    expect(GATE_CLICK_JS).toContain('#pane-gate, .dw-gate, [class*="dw-gate"]');
    expect(GATE_CLICK_JS).toContain('ifr.contentDocument');
  });

  it('五种返回值都能解析', () => {
    expect(parseGateClickResult('clicked')).toBe('clicked');
    expect(parseGateClickResult('no-iframe')).toBe('no-iframe');
    expect(parseGateClickResult('no-doc')).toBe('no-doc');
    expect(parseGateClickResult('no-gate')).toBe('no-gate');
    expect(parseGateClickResult('err')).toBe('err');
  });

  it('非预期返回值按 err 处理 —— 不谎报"点到了"', () => {
    expect(parseGateClickResult('undefined')).toBe('err');
    expect(parseGateClickResult('')).toBe('err');
    expect(parseGateClickResult(null)).toBe('err');
  });
});

describe('会话判定（Kotlin L48-50）', () => {
  it('两个 cookie 缺一不可', () => {
    const id = `${ZLIBRARY_SESSION_COOKIE_ID}=123`;
    const key = `${ZLIBRARY_SESSION_COOKIE_KEY}=abc`;
    expect(extractSessionCookies(`${id}; ${key}`)).toBe(`${id}; ${key}`);
    // 只有 id → 建不了会话
    expect(extractSessionCookies(id)).toBeNull();
    // 只有 key → 同样
    expect(extractSessionCookies(key)).toBeNull();
  });

  it('空 / null / 无关 cookie 都返回 null', () => {
    expect(extractSessionCookies(null)).toBeNull();
    expect(extractSessionCookies(undefined)).toBeNull();
    expect(extractSessionCookies('')).toBeNull();
    expect(extractSessionCookies('   ')).toBeNull();
    expect(extractSessionCookies('other=1')).toBeNull();
  });

  it('前缀相同但名字不同的 cookie 不算命中（`remix_userid_x=` 不能冒充 `remix_userid=`）', () => {
    // 判据带 `=`，所以 `remix_userid_extra=1` 不含 `remix_userid=`
    expect(extractSessionCookies('remix_userid_extra=1; remix_userkey_extra=2')).toBeNull();
  });

  it('有其他 cookie 混在一起也能取到整串（Kotlin 交回的是完整 cookie 串）', () => {
    const header = `a=1; ${ZLIBRARY_SESSION_COOKIE_ID}=9; ${ZLIBRARY_SESSION_COOKIE_KEY}=z; b=2`;
    expect(extractSessionCookies(header)).toBe(header);
  });
});

describe('常量与辅助', () => {
  it('轮询 2 秒（Kotlin L48 的节奏）', () => {
    expect(ZLIBRARY_LOGIN_POLL_MS).toBe(2000);
  });

  it('UA 是 Android 14 移动版（Kotlin L262-263 逐字）', () => {
    expect(MOBILE_UA).toBe(
      'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    );
  });

  it('登录 URL 去掉尾部斜杠再拼 /login（避免 //login）', () => {
    expect(zlibraryLoginUrl('https://z-lib.io')).toBe('https://z-lib.io/login');
    expect(zlibraryLoginUrl('https://z-lib.io/')).toBe('https://z-lib.io/login');
    expect(zlibraryLoginUrl('https://z-lib.io///')).toBe('https://z-lib.io/login');
  });

  it('只在「没注入过 && 表单在场」时自动填充 —— 否则会覆盖用户手动输入', () => {
    expect(shouldAutoFill(false, true)).toBe(true);
    expect(shouldAutoFill(true, true)).toBe(false);
    expect(shouldAutoFill(false, false)).toBe(false);
  });
});
