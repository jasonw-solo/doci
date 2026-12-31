// 查找替换（M2-T6）：在 Markdown 权威源上计数与替换，不调用浏览器查找。
// 大小写不敏感、允许重叠区域外的顺次匹配；替换用函数回调，避免 `$&` 之类的
// 替换模板被意外展开。

/**
 * 统计 needle 在 haystack 中的出现次数。
 * @param {string} haystack 待查文本
 * @param {string} needle 查找词（空串返回 0）
 * @param {boolean} [caseSensitive=false] 是否区分大小写
 * @returns {number} 出现次数
 */
export function countMatches(haystack, needle, caseSensitive = false) {
  if (!needle) {
    return 0;
  }
  const source = caseSensitive ? String(haystack ?? "") : String(haystack ?? "").toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  let count = 0;
  let index = source.indexOf(target);
  while (index >= 0) {
    count += 1;
    index = source.indexOf(target, index + target.length);
  }
  return count;
}

/**
 * 转义正则元字符，保证查找词按字面量匹配。
 * @param {string} text 原文
 * @returns {string} 转义后的文本
 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 全部替换，返回新文本与替换次数。替换词按字面量插入。
 * @param {string} haystack 原文
 * @param {string} needle 查找词（空串原样返回）
 * @param {string} replacement 替换词
 * @param {boolean} [caseSensitive=false] 是否区分大小写
 * @returns {{text: string, count: number}} 新文本与替换次数
 */
export function replaceAll(haystack, needle, replacement, caseSensitive = false) {
  const source = String(haystack ?? "");
  if (!needle) {
    return { text: source, count: 0 };
  }
  const pattern = new RegExp(escapeRegExp(needle), caseSensitive ? "g" : "gi");
  const count = (source.match(pattern) ?? []).length;
  return { text: source.replace(pattern, () => replacement), count };
}