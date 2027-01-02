// 多级标题编号（作者反馈）：按全文大纲为所有级别标题添加或刷新编号。
// 规则：H1 → 1，H2 → 1.1，H3 → 1.1.1 …；序号与标题名之间恰一个空格；
// 已有编号先剥掉再重排，重复执行不累积（刷新语义）。
// 跳级时缺失的上级按 1 补齐（例如没有 H1 的 H2 记作 1.1），不写 0 前缀。
const LEADING_NUMBER = /^\s*\d+(?:\.\d+)*[ \t]+/;

/**
 * 为全文标题重排多级编号并写回编辑器（一次事务，可撤销）。
 * @param {import("@tiptap/core").Editor} editor 编辑器实例
 * @returns {number} 写回编号的标题数量；0 表示文档里没有标题
 */
export function applyHeadingNumbers(editor) {
  const { state, view } = editor;
  const { doc } = state;
  const counters = [0, 0, 0, 0, 0, 0];
  const plan = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") {
      return true;
    }
    const level = Math.max(1, Math.min(6, Number(node.attrs.level) || 1));
    counters[level - 1] += 1;
    for (let i = level; i < counters.length; i += 1) {
      counters[i] = 0;
    }
    // 跳级时缺失的上级按 1 记入计数，后续同级标题才能继续递增（H1→H3→H2 得 1.2）。
    for (let i = 0; i < level; i += 1) {
      if (counters[i] === 0) {
        counters[i] = 1;
      }
    }
    const prefix = `${counters.slice(0, level).join(".")} `;
    const text = node.textContent;
    const match = LEADING_NUMBER.exec(text);
    plan.push({ pos, prefix, strip: match ? match[0].length : 0 });
    return false;
  });
  if (plan.length === 0) {
    return 0;
  }
  const tr = state.tr;
  // 文本长度会变，倒序写回：靠前位置的改动不影响已算好的靠后位置。
  for (let i = plan.length - 1; i >= 0; i -= 1) {
    const { pos, prefix, strip } = plan[i];
    const start = pos + 1;
    tr.insertText(prefix, start, start + strip);
  }
  view.dispatch(tr);
  return plan.length;
}