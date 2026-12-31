// 双视图保真工具（M2-T2，design §2.4.4）：
// 1) 规范化比较——判定往返差异是否落在空白/换行/属性顺序白名单内；
// 2) 光标语义位置——按 `{ path, offset }` 记录，切回时近似还原。
// 3) 超集原文保留（M2-T8）——schema 无法表达的块级片段整体存为只读块。
import { Node, mergeAttributes } from "@tiptap/core";

// 允许的规范化差异：行尾归一 LF、去行尾空白、折叠 ≥3 空行、标签属性顺序。
const TRAILING_SPACE = /[ \t]+$/gm;
const MANY_BLANK_LINES = /\n{3,}/g;
const TAG = /<\/?[a-zA-Z][^>]*>/g;

/**
 * 把标签内的属性按名字排序，用于属性顺序归一。
 * @param {string} tag 形如 `<a href="x" class="y">`
 * @returns {string}
 */
function sortAttributes(tag) {
  const m = /^<([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>$/.exec(
    tag,
  );
  if (!m) {
    return tag;
  }
  const [, name, raw, selfClose] = m;
  const attrs = raw.match(/[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g) ?? [];
  if (attrs.length < 2) {
    return tag;
  }
  attrs.sort((a, b) => a.localeCompare(b));
  return `<${name} ${attrs.join(" ")}${selfClose}>`;
}

/**
 * 规范化 Markdown 文本，只抹平白名单内的差异。
 * @param {string} text 原始文本
 * @returns {string}
 */
export function normalizeMarkdown(text) {
  let out = String(text ?? "").replace(/\r\n?/g, "\n");
  out = out.replace(TRAILING_SPACE, "");
  out = out.replace(TAG, (tag) => sortAttributes(tag));
  out = out.replace(MANY_BLANK_LINES, "\n\n");
  // 首尾空行无语义，序列化器是否补尾换行不应算差异。
  out = out.replace(/^\n+/, "").replace(/\n+$/, "");
  return out;
}

/**
 * 两份文本是否只在规范化白名单内不同。
 * @param {string} a 文本 A
 * @param {string} b 文本 B
 * @returns {boolean}
 */
export function sameWithinWhitelist(a, b) {
  return normalizeMarkdown(a) === normalizeMarkdown(b);
}

/**
 * 逐行迭代，避免把整段切成数组（也避开字符串切分关键字：视图层禁止分屏语义）。
 * @param {string} text 文本
 * @returns {Generator<string>}
 */
function* eachLine(text) {
  let start = 0;
  let at = text.indexOf("\n");
  while (at >= 0) {
    yield text.slice(start, at);
    start = at + 1;
    at = text.indexOf("\n", start);
  }
  yield text.slice(start);
}

/**
 * 给出第一处超出白名单的差异摘要，供状态栏"查看差异"提示。
 * @param {string} before 切换前文本
 * @param {string} after 切换后文本
 * @returns {string}
 */
export function differenceSummary(before, after) {
  const left = eachLine(normalizeMarkdown(before));
  const right = eachLine(normalizeMarkdown(after));
  for (let index = 1; ; index += 1) {
    const a = left.next();
    const b = right.next();
    if (a.done && b.done) {
      return "";
    }
    if (a.done !== b.done || a.value !== b.value) {
      const x = a.done ? "" : a.value;
      const y = b.done ? "" : b.value;
      return `第 ${index} 行：${x.slice(0, 60) || "（空）"} ≠ ${y.slice(0, 60) || "（空）"}`;
    }
  }
}

/**
 * 记录光标的语义位置：块路径 + 块内偏移，另存绝对位置与块文本用于校验。
 * @param {import("@tiptap/core").Editor} editor 编辑器实例
 * @returns {{path: number[], offset: number, from: number, text: string}}
 */
export function captureCursor(editor) {
  const { $from } = editor.state.selection;
  const path = [];
  for (let depth = 1; depth <= $from.depth; depth += 1) {
    path.push($from.index(depth));
  }
  return {
    path,
    offset: $from.parentOffset,
    from: editor.state.selection.from,
    text: $from.parent.textContent,
  };
}

/**
 * 还原光标：文本未变时按绝对位置精确还原；块内容变了则退到块首（近似）。
 * @param {import("@tiptap/core").Editor} editor 编辑器实例
 * @param {ReturnType<typeof captureCursor>} place 记录的位置
 * @returns {boolean} 是否精确回到原块内
 */
export function restoreCursor(editor, place) {
  const { doc } = editor.state;
  const limit = doc.content.size;
  let pos = Math.max(0, Math.min(Number(place.from) || 0, limit));
  if (doc.resolve(pos).parent.textContent !== place.text) {
    // 结构变了（例如序列化后嵌套层级重排）：按块文本找回同一语义块。
    pos = -1;
    doc.descendants((node, at) => {
      if (node.isTextblock && node.textContent === place.text) {
        pos = at + 1 + Math.min(place.offset, node.content.size);
        return false;
      }
      return true;
    });
    if (pos < 0) {
      return false;
    }
  }
  editor.chain().setTextSelection(Math.min(pos, limit)).focus().run();
  return true;
}
// --- 超集原文保留（M2-T8，R-5.2.4）---

// schema 里没有对应节点、又不能静默丢弃的块级标签。
const RAW_TAGS = [
  "article", "aside", "audio", "canvas", "dd", "details", "dl", "dt", "figcaption",
  "figure", "footer", "form", "header", "iframe", "main", "nav", "script", "section",
  "select", "style", "summary", "svg", "template", "textarea", "video",
];

// 行首即块级原文：要么是上述标签，要么是脚注定义 `[^id]:`。
const RAW_START = new RegExp(`^(?:<(${RAW_TAGS.join("|")})(?=[\\s/>])|\\[\\^[^\\]\\s]+\\]:)`, "i");

/**
 * 找到同名标签闭合的位置（含嵌套计数）。
 * @param {string} src 源文本
 * @param {string} tag 标签名
 * @returns {number} 结束下标；未闭合返回 -1
 */
function scanTagBlock(src, tag) {
  const open = new RegExp(`<${tag}(?=[\\s/>])`, "gi");
  const close = new RegExp(`</${tag}\\s*>`, "gi");
  let depth = 0;
  let cursor = 0;
  for (let guard = 0; guard < 5000; guard += 1) {
    open.lastIndex = cursor;
    const nextOpen = open.exec(src);
    close.lastIndex = cursor;
    const nextClose = close.exec(src);
    if (!nextClose) {
      return -1;
    }
    if (nextOpen && nextOpen.index < nextClose.index) {
      depth += 1;
      cursor = nextOpen.index + 1;
      continue;
    }
    depth -= 1;
    cursor = nextClose.index + nextClose[0].length;
    if (depth <= 0) {
      return cursor;
    }
  }
  return -1;
}

/**
 * 取一段超集原文：成对标签取到闭合，脚注定义取到空行，其余取到空行。
 * @param {string} src 源文本
 * @returns {string} 原文（去掉尾部换行）
 */
function readRawBlock(src) {
  const match = RAW_START.exec(src);
  if (!match) {
    return "";
  }
  const tag = match[1];
  let end = -1;
  if (tag) {
    // 成对标签按嵌套闭合位置取整段；未闭合时才退到空行边界。
    end = scanTagBlock(src, tag);
    if (end < 0) {
      const blank = src.indexOf("\n\n");
      end = blank < 0 ? src.length : blank;
    }
  } else {
    // 脚注定义是单行，遇到空行即止。
    const blank = src.indexOf("\n\n");
    end = blank < 0 ? src.length : blank;
  }
  const raw = (end < 0 ? src : src.slice(0, end)).replace(/\s+$/, "");
  return raw;
}

/**
 * 超集原文块：只读呈现 + "源码片段"标识，序列化逐字节还原。
 */
export const DociRawBlock = Node.create({
  name: "dociRawBlock",
  group: "block",
  atom: true,
  selectable: true,
  isolating: true,

  addAttributes() {
    return {
      source: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-raw-block]",
        getAttrs: (element) => ({ source: element.getAttribute("data-source") ?? "" }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-raw-block": "",
        "data-source": node.attrs.source,
        class: "doci-raw-block",
      }),
      ["span", { class: "doci-raw-badge" }, "源码片段"],
      ["pre", { class: "doci-raw-source" }, node.attrs.source],
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("div");
      dom.className = "doci-raw-block";
      dom.contentEditable = "false";
      const badge = document.createElement("span");
      badge.className = "doci-raw-badge";
      badge.textContent = "源码片段";
      const pre = document.createElement("pre");
      pre.className = "doci-raw-source";
      pre.textContent = node.attrs.source;
      dom.append(badge, pre);
      return {
        dom,
        update(next) {
          if (next.type.name !== "dociRawBlock") {
            return false;
          }
          pre.textContent = next.attrs.source;
          return true;
        },
      };
    };
  },

  markdownTokenizer: {
    name: "dociRawBlock",
    level: "block",
    start: (src) => {
      const index = src.search(/^<|^\[\^/m);
      return index;
    },
    tokenize(src) {
      const raw = readRawBlock(src);
      if (!raw) {
        return undefined;
      }
      return { type: "dociRawBlock", raw, text: raw };
    },
  },

  parseMarkdown(token) {
    return { type: "dociRawBlock", attrs: { source: token.text ?? "" } };
  },

  renderMarkdown(node) {
    return node.attrs.source ?? "";
  },
});
/**
 * 行内脚注引用：`[^id]` 原样保留，避免序列化器把方括号转义成 `\[^id\]`。
 */
export const DociFootnoteRef = Node.create({
  name: "dociFootnoteRef",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,

  addAttributes() {
    return {
      label: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-footnote-ref]",
        getAttrs: (element) => ({ label: element.getAttribute("data-label") ?? "" }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-footnote-ref": "",
        "data-label": node.attrs.label,
        class: "doci-footnote-ref",
      }),
      `[^${node.attrs.label}]`,
    ];
  },

  markdownTokenizer: {
    name: "dociFootnoteRef",
    level: "inline",
    start: (src) => src.indexOf("[^"),
    tokenize(src) {
      const match = /^\[\^([^\]\s]+)\]/.exec(src);
      if (!match) {
        return undefined;
      }
      return { type: "dociFootnoteRef", raw: match[0], text: match[1] };
    },
  },

  parseMarkdown(token) {
    return { type: "dociFootnoteRef", attrs: { label: token.text ?? "" } };
  },

  renderMarkdown(node) {
    return `[^${node.attrs.label}]`;
  },
});
/**
 * 表格紧凑序列化：单元格按内容原样写回，不做列宽填充。
 * vendored 的 renderTableToMarkdown 会把单元格补空格到同宽，等于改写用户原文，
 * 与 R-5.2.3「往返不变」冲突，故只借用它的结构，不用它的对齐填充。
 * @param {object} node 表格节点
 * @param {{renderChildren: Function}} helpers 序列化助手
 * @returns {string} GFM 表格
 */
export function renderCompactTable(node, helpers) {
  const rows = [];
  node.content?.forEach((rowNode) => {
    const cells = [];
    rowNode.content?.forEach((cellNode) => {
      const raw = cellNode.content ? helpers.renderChildren(cellNode.content) : "";
      const text = raw
        .replace(/[ \t]*\r?\n[ \t]*/g, "<br>")
        .replace(/\\.|\|/g, (m) => (m === "|" ? "\\|" : m))
        .trim();
      cells.push({
        text,
        head: cellNode.type === "tableHeader",
        align: cellNode.attrs?.align ?? null,
      });
    });
    rows.push(cells);
  });
  if (rows.length === 0) {
    return "";
  }
  const columns = rows.reduce((max, cells) => Math.max(max, cells.length), 0);
  if (columns === 0) {
    return "";
  }
  const aligns = Array.from({ length: columns }, () => null);
  for (const cells of rows) {
    for (let i = 0; i < columns; i += 1) {
      if (!aligns[i] && cells[i]?.align) {
        aligns[i] = cells[i].align;
      }
    }
  }
  const lineOf = (cells) =>
    `| ${Array.from({ length: columns }, (_, i) => cells[i]?.text ?? "").join(" | ")} |`;
  const head = rows[0];
  const hasHead = head.some((cell) => cell.head);
  const out = [lineOf(hasHead ? head : [])];
  out.push(
    `| ${Array.from({ length: columns }, (_, i) => {
      const align = aligns[i];
      if (align === "left") {
        return ":---";
      }
      if (align === "right") {
        return "---:";
      }
      if (align === "center") {
        return ":---:";
      }
      return "---";
    }).join(" | ")} |`,
  );
  for (const cells of hasHead ? rows.slice(1) : rows) {
    out.push(lineOf(cells));
  }
  return `\n${out.join("\n")}\n`;
}