/**
 * `source/impl/AliceSwDiscovery.kt`（1.6.11，38 行）的移植 —— 爱丽丝书屋线路发现。
 *
 * 站点把真实域名藏在发布页里。2026-11 起发布页（alicesw.net / alicesw.click /
 * alicesw.quest / 爱丽丝.als1007.space）改用 **`jump('base64')`** 携带真实线路；
 * 旧线路页仍是 **`r('倒写字符串')`**；另外页面正文里还有**明文 https 地址**和
 * `爱丽丝书屋发布地址.txt`。
 *
 * 这里只做**纯文本抽取**（base64 解码 + 倒写还原 + 正则），**不执行页面脚本**。
 * 这条约束是 Kotlin 原注释写明的，也是安全的：发布页内容由第三方控制，
 * 执行其脚本等于把源站权限交出去。
 *
 * 三个抽取源按 Kotlin 的顺序处理，顺序影响结果：base64 跳转 → 倒写字符串 → 明文 https。
 * 最终统一 `lowercase` → 去 `www.` → 只留 `alicesw` 开头 → 去重（保序）。
 */

/**
 * Kotlin L11 `BASE64_JUMP = Regex("""jump\('([A-Za-z0-9+/=]{8,200})'""")`。
 * 1.6.11 新增 —— 这是「发布页改版后旧正则抓不到」的修复。
 */
const BASE64_JUMP = /jump\('([A-Za-z0-9+/=]{8,200})'/g;

/** Kotlin L12 `REVERSED_LITERAL = Regex("""r\('([^']{8,120})'\)""")`。 */
const REVERSED_LITERAL = /r\('([^']{8,120})'\)/g;

/**
 * Kotlin L13 `HTTPS_HOST` —— 主机名逐段：`[a-z0-9](?:[a-z0-9-]*[a-z0-9])?`，
 * 至少两段。**故意不匹配大写**（Kotlin 原文就是小写字符类），所以明文
 * `https://ALICESW2.HOMES` 抓不到 —— 逐字照搬，不"顺手"加 `i` 标志。
 */
const HTTPS_HOST = /https:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)/;

/** 每次调用必须重置 `g` 标志的 `lastIndex`，否则跨调用会漏匹配。 */
function findAll(pattern: RegExp, text: string): string[] {
  const out: string[] = [];
  const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  global.lastIndex = 0;
  let match = global.exec(text);
  while (match !== null) {
    out.push(match[1] ?? '');
    match = global.exec(text);
  }
  return out;
}

/** 纯 base64 解码（Kotlin `java.util.Base64.getDecoder().decode`）—— 非法输入返回 null。 */
function decodeBase64(value: string): string | null {
  try {
    // Kotlin 的 `getDecoder()` 是**严格**解码器：非 base64 字符或长度不合法会抛。
    // `atob` 同样抛，但会容忍缺少填充；这里按 Kotlin 的严格度先校验长度。
    if (value.length % 4 === 1) return null;
    if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(value)) return null;
    // atob 输出 latin1 字节串；UTF-8 域名是 ASCII，latin1 足够。
    const binary = atob(value.padEnd(Math.ceil(value.length / 4) * 4, '='));
    return binary;
  } catch {
    return null;
  }
}

/**
 * Kotlin L16-37 `fun hosts(html): List<String>`。
 *
 * 三步抽取 + 一步归一化。归一化里的 `host.contains('.')` 是 1.6.11 新增的判据
 * （旧版只判 `startsWith("alicesw")`），少了它 `alicesw` 这种裸词也会被当成域名收进来。
 */
export const AliceSwDiscovery = {
  hosts(html: string): string[] {
    const found: string[] = [];

    // ① `jump('base64')` —— 解码后在里面找 https 主机。
    for (const encoded of findAll(BASE64_JUMP, html)) {
      const decoded = decodeBase64(encoded);
      if (decoded === null) continue;
      const match = HTTPS_HOST.exec(decoded);
      if (match !== null) found.push(match[1] as string);
    }

    // ② `r('倒写字符串')` —— 先反转再找 https 主机。
    for (const literal of findAll(REVERSED_LITERAL, html)) {
      const reversed = [...literal].reverse().join('');
      const match = HTTPS_HOST.exec(reversed);
      if (match !== null) found.push(match[1] as string);
    }

    // ③ 页面正文里的明文 https 地址。
    for (const host of findAll(HTTPS_HOST, html)) found.push(host);

    // 归一化：小写 → 去 www. → 只留 alicesw 开头且含点 → 保序去重。
    const result: string[] = [];
    for (const raw of found) {
      const host = raw.toLowerCase().replace(/^www\./u, '');
      if (host.startsWith('alicesw') && host.includes('.') && !result.includes(host)) result.push(host);
    }
    return result;
  },
};
