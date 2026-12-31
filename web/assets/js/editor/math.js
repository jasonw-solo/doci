// 行内/块级公式（M2-T3，design §2.4.4）：`$...$` 与 `$$...$$` 两个 atom 节点。
// 序列化固定输出原文，渲染用本地 KaTeX；语法失败只降级为原文 + 徽标，不改权威源。
import { Node, mergeAttributes } from "@tiptap/core";

// KaTeX 由 index.html 的 classic script 挂到全局（dist 里只有 UMD 构建）。
const katex = () => globalThis.katex;

// 同一段公式在一次排版里只渲染一次（500 个行内公式的重排预算只有 100ms）。
const cache = new Map();

/**
 * 渲染公式 HTML；语法失败返回 null（KaTeX 在 throwOnError:false 下输出 katex-error）。
 * @param {string} latex 公式原文
 * @param {boolean} displayMode 是否块级
 * @returns {string|null}
 */
function renderHtml(latex, displayMode) {
  const key = `${displayMode ? "b" : "i"}${latex}`;
  if (cache.has(key)) {
    return cache.get(key);
  }
  const k = katex();
  let html = null;
  if (k) {
    try {
      const out = k.renderToString(latex, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
      html = out.includes("katex-error") ? null : out;
    } catch {
      html = null;
    }
  }
  cache.set(key, html);
  return html;
}

/**
 * 把节点内容画进 DOM；失败时显示原文与徽标。
 * @param {HTMLElement} dom 节点容器
 * @param {string} latex 公式原文
 * @param {boolean} displayMode 是否块级
 */
function paint(dom, latex, displayMode) {
  const html = renderHtml(latex, displayMode);
  dom.textContent = "";
  dom.classList.toggle("doci-math-failed", html === null);
  if (html === null) {
    dom.append(latex);
    const badge = document.createElement("span");
    badge.className = "doci-math-badge";
    badge.textContent = "公式渲染失败";
    dom.append(badge);
    return;
  }
  dom.innerHTML = html;
}

/**
 * 生成 KaTeX NodeView：先显示原文占位，再把排版放到下一帧，
 * 避免长文档重排被公式渲染拖到 100ms 预算之外。
 * @param {boolean} displayMode 是否块级
 * @param {string} tagName 容器标签
 */
function nodeView(displayMode, tagName) {
  return ({ node }) => {
    const dom = document.createElement(tagName);
    dom.className = displayMode ? "doci-math-block" : "doci-math-inline";
    dom.setAttribute("contenteditable", "false");

    const schedule = () => {
      const latex = node.attrs.latex;
      dom.setAttribute("data-latex", latex);
      dom.textContent = latex;
      dom.classList.add("doci-math-pending");
      window.setTimeout(() => {
        dom.classList.remove("doci-math-pending");
        if (dom.isConnected) {
          paint(dom, latex, displayMode);
        }
      }, 0);
    };
    schedule();

    return {
      dom,
      update(next) {
        if (next.type.name !== node.type.name) {
          return false;
        }
        node = next;
        if (next.attrs.latex !== dom.getAttribute("data-latex")) {
          schedule();
        }
        return true;
      },
      ignoreMutation: () => true,
    };
  };
}

export const InlineMath = Node.create({
  name: "inlineMath",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-math-inline]",
        getAttrs: (element) => ({ latex: element.getAttribute("data-latex") ?? "" }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { "data-math-inline": "", "data-latex": node.attrs.latex }),
    ];
  },

  addNodeView() {
    return nodeView(false, "span");
  },

  markdownTokenizer: {
    name: "inlineMath",
    level: "inline",
    start: (src) => src.indexOf("$"),
    tokenize(src) {
      const match = /^\$([^$\n]+?)\$(?!\d)/.exec(src);
      if (!match) {
        return undefined;
      }
      const latex = match[1];
      // 金额 `$5`、`$ 空格 $` 这类不建节点：公式两端紧贴内容。
      if (latex !== latex.trim() || latex.trim() === "") {
        return undefined;
      }
      return { type: "inlineMath", raw: match[0], text: latex };
    },
  },

  parseMarkdown(token) {
    return { type: "inlineMath", attrs: { latex: token.text ?? "" } };
  },

  renderMarkdown(node) {
    return `$${node.attrs.latex}$`;
  },
});

export const BlockMath = Node.create({
  name: "blockMath",
  group: "block",
  atom: true,
  selectable: true,
  isolating: true,

  addAttributes() {
    return {
      latex: { default: "" },
      // 源里写成多行 `$$`+换行+…+换行+`$$` 时按多行写回，保住原文形态（R-5.2.4）。
      multiline: { default: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-math-block]",
        getAttrs: (element) => ({ latex: element.getAttribute("data-latex") ?? "" }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-math-block": "", "data-latex": node.attrs.latex }),
    ];
  },

  addNodeView() {
    return nodeView(true, "div");
  },

  markdownTokenizer: {
    name: "blockMath",
    level: "block",
    start: (src) => src.indexOf("$$"),
    tokenize(src) {
      const match = /^\$\$\s*\n?([\s\S]+?)\n?\s*\$\$(?:\n|$)/.exec(src);
      if (!match) {
        return undefined;
      }
      const latex = match[1].trim();
      if (latex === "") {
        return undefined;
      }
      return { type: "blockMath", raw: match[0], text: latex, multiline: match[0].includes("\n") };
    },
  },

  parseMarkdown(token) {
    return { type: "blockMath", attrs: { latex: token.text ?? "", multiline: token.multiline === true } };
  },

  renderMarkdown(node) {
    const latex = node.attrs.latex ?? "";
    return node.attrs.multiline ? `$$\n${latex}\n$$` : `$$${latex}$$`;
  },
});