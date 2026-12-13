import type { HtmlElement } from './jsoup';
import { ParseError } from '../sourceException';

const restriction = '该章未完整公开，不能免登录阅读或下载';
const flags = ['data-vip', 'data-locked', 'data-is-lock', 'data-need-pay', 'data-paywall', 'data-paid'];
const selectors = ['.vip', '.icon-lock', '.icon-lock2', '.vip-limit-wrap', '.paywall', '.lock-mask',
  ...flags.map((key) => '[' + key + ']')].join(', ');

/** HTML has no access field on ordinary public pages. Unknown explicit gates fail closed. */
export function requirePublicChapter(root: HtmlElement): void {
  for (const node of [root, ...root.select(selectors)]) {
    if (node.classNames().some((c) => /^(vip|icon-lock2?|vip-limit-wrap|paywall|lock-mask)$/i.test(c)) ||
        flags.some((key) => node.hasAttr(key) && !/^(0|false)$/i.test(node.attr(key)))) {
      throw new ParseError(restriction);
    }
  }
  if (/请(?:先)?登录后阅读|請(?:先)?登入後閱讀|购买本章|購買本章|本章(?:已锁定|已鎖定)|付费后阅读|订阅后阅读|本章仅供试读|(?:【锁】|\[锁\])/u.test(root.text())) {
    throw new ParseError(restriction);
  }
}
