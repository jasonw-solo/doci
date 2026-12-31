// 大纲与字数统计（M2-T5）：标题层级遍历、点击定位、状态栏字数口径。
// 中文按字，连续西文/数字按词（R-5.2.11 的界面口径）。
// 刷新在文档变化后按 REFRESH_DELAY 节流；tasks 要求输入到更新 ≤500ms，
// 留 250ms 给重排，避免 500ms 节流叠加渲染后越界。

/** 输入到大纲/字数更新的节流间隔（毫秒）。 */
export const REFRESH_DELAY = 250;

// CJK 统一表意文字 + 扩展 A + 兼容表意文字，覆盖中文与全角符号外的汉字。
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
// 连续字母、数字、下划线算一个词；标点与空白是分隔符。
const WORD_RE = /[A-Za-z0-9_]+/g;

/**
 * 按界面口径统计文本：中文按字，连续西文/数字串按词。
 * @param {string} text 纯文本
 * @returns {{chars: number, words: number, total: number}} 字数、词数、合计
 */
export function countWords(text) {
  const source = String(text ?? "");
  const chars = (source.match(CJK_RE) ?? []).length;
  const words = (source.replace(CJK_RE, " ").match(WORD_RE) ?? []).length;
  return { chars, words, total: chars + words };
}

/**
 * 遍历文档收集标题（层级 + 位置 + 文本）。
 * @param {import("@tiptap/pm/model").Node} doc ProseMirror 文档
 * @returns {Array<{pos: number, level: number, text: string}>} 标题条目
 */
export function collectHeadings(doc) {
  const items = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const text = node.textContent.trim();
      if (text) {
        items.push({ pos, level: Number(node.attrs.level) || 1, text });
      }
    }
    return true;
  });
  return items;
}

/**
 * 渲染大纲列表。层级用 `--depth` 控制缩进，点击条目回调其位置。
 * @param {HTMLElement} list 列表容器
 * @param {Array<{pos: number, level: number, text: string}>} items 标题条目
 * @param {(pos: number) => void} onPick 点击回调
 */
export function renderOutline(list, items, onPick) {
  if (!list) {
    return;
  }
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "outline-empty";
    empty.textContent = "无标题";
    list.replaceChildren(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "outline-item";
    button.dataset.level = String(item.level);
    button.dataset.pos = String(item.pos);
    button.style.setProperty("--depth", String(item.level - 1));
    button.textContent = item.text;
    button.title = item.text;
    button.addEventListener("click", () => onPick(item.pos));
    frag.append(button);
  }
  list.replaceChildren(frag);
}

/**
 * 把某个标题滚进视口。标题不是元素节点时（极端 schema）返回 false。
 * @param {import("@tiptap/pm/view").EditorView} view 编辑器视图
 * @param {number} pos 标题起始位置
 * @returns {boolean} 是否找到并滚动
 */
export function scrollToHeading(view, pos) {
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) {
    return false;
  }
  // 居中而不是贴边：贴边会落在视口最后一行，视觉上仍像"没滚到位"。
  dom.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}