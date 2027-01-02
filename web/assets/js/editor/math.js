// 行内/块级公式（M2-T3，design §2.4.4）：`$...$` 与 `$$...$$` 两个 atom 节点。
// 序列化固定输出原文，渲染用本地 KaTeX；语法失败只降级为原文 + 徽标，不改权威源。
// MathInput 把编辑区里键入/粘贴出来的公式文本即时转成节点，否则要等重新解析才渲染。
import { Extension, Node, mergeAttributes } from "@tiptap/core";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
} from "@tiptap/pm/state";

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
  dom.textContent = "";
  dom.classList.remove("doci-math-failed");
  if (latex === "") {
    // 空模板（R-5.2.20 b）：显示 `$…$` / `$$…$$` 占位，作者选中后直接键入公式体。
    dom.classList.add("doci-math-empty");
    dom.textContent = displayMode ? "$$…$$" : "$…$";
    return;
  }
  dom.classList.remove("doci-math-empty");
  const html = renderHtml(latex, displayMode);
  if (html === null) {
    dom.classList.add("doci-math-failed");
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
  return ({ node, view, getPos }) => {
    const dom = document.createElement(tagName);
    dom.className = displayMode ? "doci-math-block" : "doci-math-inline";
    dom.setAttribute("contenteditable", "false");
    let timer = 0;

    // 双击已有公式重新进入编辑态：焦点交给 MathInput 的浮动输入框，
    // 这样中文输入法、粘贴、光标移动与全选都能像普通文本框一样工作。
    dom.addEventListener("dblclick", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const pos = typeof getPos === "function" ? getPos() : null;
      if (typeof pos === "number") {
        requestMathEdit(view, pos);
      }
    });

    const schedule = () => {
      const latex = node.attrs.latex;
      dom.setAttribute("data-latex", latex);
      dom.textContent = latex;
      dom.classList.add("doci-math-pending");
      // 连续键入时只保留最后一次排版，别让旧定时器把上一版公式画回来。
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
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
      destroy() {
        window.clearTimeout(timer);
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
    const latex = node.attrs.latex ?? "";
    // 空模板是编辑态瞬态，别把 `$$` 写进权威源（R-5.2.16）。
    return latex.trim() === "" ? "" : `$${latex}$`;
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
    if (latex.trim() === "") {
      return "";
    }
    return node.attrs.multiline ? `$$\n${latex}\n$$` : `$$${latex}$$`;
  },
});
/**
 * 正文里留下未解析的公式文本时即时转成公式节点（作者反馈：输入/粘贴后不渲染）。
 * 取值规则与上面的 markdownTokenizer 一致，保存重开往返不丢原文（R-5.2.16）。
 * 工具栏/菜单插入的空模板节点也由这里接管键入（R-5.2.20 b）：atom 节点不能直接输入，
 * 选中后逐字符写进 latex，回车/失焦/点别处结束。
 */
const mathInputKey = new PluginKey("dociMathInput");
// 设置/清除「正在输入的模板节点位置」的事务 meta 键（值：节点位置或 null）。
const MATH_EDIT_META = "dociMathEdit";
// prosemirror-history 的 PluginKey("history") 生成的 meta 键；撤销/重做回放不再自动识别。
const HISTORY_META = "history$";
// 原子节点与行内代码用占位符参与匹配，公式不能跨过它们。
const ATOM = "\uFFFC";
const FENCE = "$$";
const INLINE_TEXT = /\$([^$\n]+?)\$(?!\d)/g;
// 整段只有一个公式块（粘贴后多为这种形态）。
const SINGLE_BLOCK = /^\s*\$\$\s*([\s\S]+?)\s*\$\$\s*$/;
// 不参与公式识别的文本块：代码块与超集原样块。
const SKIP_BLOCKS = new Set(["codeBlock", "dociRawBlock"]);
// 公式节点名称：模板编辑态与清理逻辑共用。
const MATH_NODES = new Set(["inlineMath", "blockMath"]);

/**
 * 是否公式节点（行内或块级）。
 * @param {object} node 节点
 * @returns {boolean}
 */
function isMathNode(node) {
  return Boolean(node) && MATH_NODES.has(node.type.name);
}

/**
 * 进入公式节点的编辑态：选中节点并标记 editing，插件视图随后打开浮动输入框。
 * @param {object} view 编辑器 view
 * @param {number} pos 公式节点位置
 * @returns {boolean} 是否成功进入
 */
function requestMathEdit(view, pos) {
  const state = view.state;
  if (!isMathNode(state.doc.nodeAt(pos))) {
    return false;
  }
  const tr = state.tr
    .setSelection(NodeSelection.create(state.doc, pos))
    .setMeta(MATH_EDIT_META, pos);
  view.dispatch(tr);
  return true;
}

/**
 * 选区是已定型的公式节点时，Enter 进入编辑态，直接键入字符则进入编辑态并把该字符追加到尾部；
 * 其余按键（退格/删除/方向键）交回 ProseMirror 默认处理，避免"点公式后一打字就删掉公式"。
 * @param {object} view 编辑器 view
 * @param {KeyboardEvent} event 键盘事件
 * @returns {boolean} 是否已处理
 */
function beginSelectedMath(view, event) {
  if (event.isComposing || event.keyCode === 229) {
    return false;
  }
  const { selection } = view.state;
  if (!(selection instanceof NodeSelection) || !isMathNode(selection.node)) {
    return false;
  }
  const pos = selection.from;
  if (event.key === "Enter") {
    event.preventDefault();
    return requestMathEdit(view, pos);
  }
  const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
  if (!printable) {
    return false;
  }
  event.preventDefault();
  const node = selection.node;
  const tr = view.state.tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    latex: node.attrs.latex + event.key,
  });
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  tr.setMeta(MATH_EDIT_META, pos);
  view.dispatch(tr);
  return true;
}

/**
 * 文本块是否允许识别公式（排除代码块与只读原样块）。
 * @param {object} node 节点
 * @returns {boolean}
 */
function isMathTextblock(node) {
  return Boolean(node?.isTextblock) && !SKIP_BLOCKS.has(node.type.name);
}

/**
 * 把文本块摊平成纯文本与逐字符文档位置；行内代码与原子节点用占位符阻断匹配。
 * @param {object} node 文本块节点
 * @param {number} pos 节点在文档中的起始位置
 * @returns {{text: string, positions: number[]}}
 */
function flattenTextblock(node, pos) {
  let text = "";
  const positions = [];
  node.forEach((child, offset) => {
    const start = pos + 1 + offset;
    if (child.isText) {
      const blocked = child.marks.some((mark) => mark.type.name === "code");
      for (let i = 0; i < child.text.length; i += 1) {
        text += blocked ? ATOM : child.text[i];
        positions.push(start + i);
      }
      return;
    }
    text += child.type.name === "hardBreak" ? "\n" : ATOM;
    positions.push(start);
  });
  return { text, positions };
}

/**
 * 收集一次应转成公式节点的文本区间。
 * 光标还在公式文本内部时视为正在输入，不转换；失焦（force）时忽略该限制。
 * @param {object} state 编辑器 state
 * @param {boolean} force 是否忽略光标位置
 * @returns {Array<{from: number, to: number, type: string, attrs: object}>}
 */
function collectMath(state, force) {
  const conversions = [];
  const consumed = new Set();
  const selection = state.selection;
  const overlaps = (from, to) => {
    if (force) {
      return false;
    }
    if (selection.empty) {
      return selection.from > from && selection.from < to;
    }
    return selection.to > from && selection.from < to;
  };

  const inspect = (items) => {
    for (const item of items) {
      if (isMathTextblock(item.node)) {
        item.flat = flattenTextblock(item.node, item.pos);
        item.trimmed = item.flat.text.trim();
      }
    }
    // 整段只有一个公式块。
    for (const item of items) {
      if (!item.flat || item.flat.text.includes(ATOM)) {
        continue;
      }
      const { text } = item.flat;
      const match = SINGLE_BLOCK.exec(text);
      if (!match) {
        continue;
      }
      consumed.add(item.pos);
      const latex = match[1].trim();
      const from = item.pos;
      const to = item.pos + item.node.nodeSize;
      if (latex === "" || latex.includes(FENCE) || overlaps(from, to)) {
        continue;
      }
      conversions.push({
        from,
        to,
        type: "blockMath",
        attrs: { latex, multiline: text.includes("\n") },
      });
    }
    // 跨块公式块：`$$` 段落 + 公式体文本块 + `$$` 段落（键入与粘贴都会形成这种形态）。
    for (let i = 0; i < items.length; i += 1) {
      const open = items[i];
      if (!open.flat || consumed.has(open.pos) || open.trimmed !== FENCE) {
        continue;
      }
      for (let j = i + 1; j < items.length; j += 1) {
        const cur = items[j];
        if (!cur.flat) {
          break;
        }
        if (cur.trimmed !== FENCE) {
          continue;
        }
        const latex = items
          .slice(i + 1, j)
          .map((it) => it.flat.text)
          .join("\n")
          .trim();
        const from = open.pos;
        const to = cur.pos + cur.node.nodeSize;
        for (let k = i; k <= j; k += 1) {
          consumed.add(items[k].pos);
        }
        if (latex !== "" && !latex.includes(ATOM) && !latex.includes(FENCE) && !overlaps(from, to)) {
          conversions.push({ from, to, type: "blockMath", attrs: { latex, multiline: true } });
        }
        i = j;
        break;
      }
    }
    // 行内公式：与 markdownTokenizer 同一套规则（两端紧贴内容、闭 `$` 后不接数字）。
    for (const item of items) {
      if (!item.flat || consumed.has(item.pos)) {
        continue;
      }
      const { text, positions } = item.flat;
      INLINE_TEXT.lastIndex = 0;
      let match = INLINE_TEXT.exec(text);
      while (match) {
        const latex = match[1];
        const valid =
          latex === latex.trim() && !latex.includes(ATOM) && !latex.includes(FENCE);
        if (valid) {
          const from = positions[match.index];
          const to = positions[match.index + match[0].length - 1] + 1;
          if (!overlaps(from, to)) {
            conversions.push({ from, to, type: "inlineMath", attrs: { latex } });
          }
        } else {
          // 含占位符/空格的匹配不算公式，从下一个 `$` 重新找，别吞掉后面的真公式。
          INLINE_TEXT.lastIndex = match.index + 1;
        }
        match = INLINE_TEXT.exec(text);
      }
    }
  };

  const walk = (parent, contentStart) => {
    const items = [];
    parent.forEach((node, offset) => {
      items.push({ node, pos: contentStart + offset, flat: null, trimmed: "" });
    });
    inspect(items);
    for (const item of items) {
      if (!item.node.isTextblock && item.node.childCount > 0) {
        walk(item.node, item.pos + 1);
      }
    }
  };
  walk(state.doc, 0);
  return conversions;
}

/**
 * 把识别出的文本区间替换成公式节点（从后往前替换，互不影响位置）。
 * @param {object} state 替换前的 state
 * @param {object[]} conversions collectMath 的结果
 * @returns {object|null} 事务；无需转换时为 null
 */
function applyMath(state, conversions) {
  if (conversions.length === 0) {
    return null;
  }
  const ordered = [...conversions].sort((a, b) => b.from - a.from);
  const tr = state.tr;
  for (const item of ordered) {
    const node = state.schema.nodes[item.type].create(item.attrs);
    tr.replaceWith(item.from, item.to, node);
  }
  // 光标在闭定界符之后时应留在公式节点之后，而不是被边界映射到节点之前。
  const { selection } = state;
  if (selection instanceof TextSelection) {
    const from = tr.mapping.map(selection.from, 1);
    const to = selection.empty ? from : tr.mapping.map(selection.to, -1);
    tr.setSelection(selection.empty ? Selection.near(tr.doc.resolve(from)) : TextSelection.create(tr.doc, from, to));
  }
  return tr;
}

/**
 * 事务是否写入了 `$` 文本（键入/粘贴公式文本），用于决定是否识别。
 * @param {object} tr 事务
 * @returns {boolean}
 */
function insertedDollar(tr) {
  return tr.steps.some((step) => {
    const content = step.slice?.content;
    return Boolean(content && content.textBetween(0, content.size, "\n", "\n").includes("$"));
  });
}

/**
 * 找光标所在的当前块（文本块，或选中的公式块），供公式块模板按 D-TB2 落位。
 * @param {object} state 编辑器 state
 * @returns {{node: object, pos: number}|null}
 */
function currentBlock(state) {
  const { selection } = state;
  if (selection instanceof NodeSelection && isMathNode(selection.node)) {
    return { node: selection.node, pos: selection.from };
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.isTextblock) {
      return { node, pos: $from.before(depth) };
    }
  }
  return null;
}

/**
 * 把光标放到节点之后；块级节点在文档末尾时补一个空段落，作者能接着输入。
 * @param {object} tr 事务
 * @param {number} pos 节点起始位置
 * @param {object} node 节点
 */
function caretAfter(tr, pos, node) {
  const after = pos + node.nodeSize;
  if (node.type.name === "inlineMath") {
    tr.setSelection(TextSelection.create(tr.doc, after));
    return;
  }
  const $after = tr.doc.resolve(after);
  if ($after.nodeAfter?.isTextblock) {
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
    return;
  }
  if ($after.nodeAfter) {
    tr.setSelection(NodeSelection.create(tr.doc, after));
    return;
  }
  if ($after.depth === 0) {
    tr.insert(after, tr.doc.type.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
    return;
  }
  tr.setSelection(Selection.near($after, 1));
}

/**
 * 行内公式模板（R-5.2.20 b）：单块文本选区就地变公式节点；
 * 无选区时插空模板并选中它，键入由 MathInput 接管。
 * @param {object} state 编辑器 state
 * @param {object} tr 事务
 * @returns {boolean}
 */
function insertInlineTemplate(state, tr) {
  const type = state.schema.nodes.inlineMath;
  if (!type) {
    return false;
  }
  const { selection } = state;
  if (
    selection instanceof TextSelection &&
    !selection.empty &&
    selection.$from.sameParent(selection.$to)
  ) {
    const latex = state.doc.textBetween(selection.from, selection.to, "\n").trim();
    if (latex !== "" && !latex.includes("$") && !latex.includes("\n")) {
      const node = type.create({ latex });
      tr.replaceWith(selection.from, selection.to, node);
      tr.setSelection(TextSelection.create(tr.doc, selection.from + node.nodeSize));
      return true;
    }
  }
  const parent = selection.$from.parent;
  if (SKIP_BLOCKS.has(parent.type.name) || !parent.inlineContent) {
    return false;
  }
  const pos = selection.to;
  tr.insert(pos, type.create({ latex: "" }));
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  tr.setMeta(MATH_EDIT_META, pos);
  return true;
}

/**
 * 公式块模板（D-TB2）：当前块为空就地替换，否则插到当前块之后，不删作者文本。
 * @param {object} state 编辑器 state
 * @param {object} tr 事务
 * @returns {boolean}
 */
function insertBlockTemplate(state, tr) {
  const type = state.schema.nodes.blockMath;
  if (!type) {
    return false;
  }
  const node = type.create({ latex: "", multiline: true });
  const block = currentBlock(state);
  let pos;
  if (block && block.node.isTextblock && block.node.content.size === 0) {
    pos = block.pos;
    tr.replaceWith(block.pos, block.pos + block.node.nodeSize, node);
  } else {
    pos = block ? block.pos + block.node.nodeSize : state.doc.content.size;
    tr.insert(pos, node);
  }
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  tr.setMeta(MATH_EDIT_META, pos);
  return true;
}

/**
 * 把一段文本追加进模板节点的 latex，并把选区留在节点上继续接管下一次键入。
 * @param {object} view 编辑器 view
 * @param {number} editing 模板节点位置
 * @param {string} text 追加文本
 * @returns {boolean} 是否写入
 */
function appendLatex(view, editing, text) {
  const state = view.state;
  const node = state.doc.nodeAt(editing);
  if (!isMathNode(node)) {
    return false;
  }
  const tr = state.tr.setNodeMarkup(editing, undefined, {
    ...node.attrs,
    latex: node.attrs.latex + text,
  });
  tr.setSelection(NodeSelection.create(tr.doc, editing));
  // setNodeMarkup 对 atom 是原位替换，mapping 会把编辑中标记判为删除，这里重新钉住位置。
  tr.setMeta(MATH_EDIT_META, editing);
  view.dispatch(tr);
  return true;
}

/**
 * 结束模板编辑态：只清编辑标记，空模板由 cleanupTemplate 删掉。
 * @param {object} view 编辑器 view
 * @param {boolean} placeCaret 是否把光标放到节点之后
 * @returns {boolean} 是否处于编辑态
 */
function endTemplate(view, placeCaret) {
  const state = view.state;
  const pos = mathInputKey.getState(state).editing;
  if (pos === null) {
    return false;
  }
  const tr = state.tr.setMeta(MATH_EDIT_META, null);
  const node = state.doc.nodeAt(pos);
  if (placeCaret && isMathNode(node) && node.attrs.latex.trim() !== "") {
    caretAfter(tr, pos, node);
  }
  view.dispatch(tr);
  return true;
}

/**
 * 清理模板编辑态：选区离开模板就结束编辑，并删掉不在编辑中的空模板（不脏权威源）。
 * @param {object} state 当前 state
 * @returns {object|null} 清理事务；无需清理时为 null
 */
function cleanupTemplate(state) {
  const st = mathInputKey.getState(state);
  let editing = st.editing;
  if (editing !== null) {
    const node = state.doc.nodeAt(editing);
    const active =
      isMathNode(node) &&
      state.selection instanceof NodeSelection &&
      state.selection.from === editing;
    if (!active) {
      editing = null;
    }
  }
  const empties = [];
  state.doc.descendants((node, pos) => {
    if (isMathNode(node)) {
      if (pos !== editing && node.attrs.latex.trim() === "") {
        empties.push({ pos, size: node.nodeSize });
      }
      return false;
    }
    return true;
  });
  if (empties.length === 0 && editing === st.editing) {
    return null;
  }
  const tr = state.tr;
  for (const item of empties.reverse()) {
    tr.delete(item.pos, item.pos + item.size);
  }
  if (tr.doc.content.size === 0) {
    // 删掉的是文档里唯一的块：补个空段落，别让文档变成非法空文档。
    tr.insert(0, state.schema.nodes.paragraph.create());
  }
  if (editing === null) {
    tr.setMeta(MATH_EDIT_META, null);
  }
  return tr;
}

export const MathInput = Extension.create({
  name: "mathInput",

  addCommands() {
    return {
      // 工具栏/菜单公式动作（R-5.2.20 b）：直接插公式节点模板，键入由本扩展接管。
      insertMathTemplate:
        (display) =>
        ({ state, tr }) =>
          display ? insertBlockTemplate(state, tr) : insertInlineTemplate(state, tr),
    };
  },

  addProseMirrorPlugins() {
    // 模板/公式的浮动源码输入框：真实 textarea 承载键盘、中文输入法与粘贴，
    // input 时把文本同步进节点 latex（KaTeX 实时渲染），Enter/Esc/失焦结束编辑。
    let proxy = null;
    let editingPos = null;
    let finishing = false;
    let currentView = null;

    const positionProxy = (view, pos) => {
      if (!proxy || proxy.hidden) {
        return;
      }
      let dom = view.nodeDOM(pos);
      if (!(dom instanceof HTMLElement) || !dom.matches?.(".doci-math-inline, .doci-math-block")) {
        const at = view.domAtPos(pos + 1);
        const el = at.node instanceof HTMLElement ? at.node : at.node.parentElement;
        dom = el?.closest?.(".doci-math-inline, .doci-math-block") ?? dom;
      }
      if (!(dom instanceof HTMLElement)) {
        return;
      }
      const rect = dom.getBoundingClientRect();
      const width = Math.max(280, Math.min(Math.round(rect.width), 560));
      let left = Math.round(rect.left);
      const maxLeft = Math.max(12, window.innerWidth - width - 12);
      left = Math.max(12, Math.min(left, maxLeft));
      let top = Math.round(rect.bottom + 6);
      if (top + 96 > window.innerHeight) {
        top = Math.max(12, Math.round(rect.top - 96));
      }
      proxy.style.left = `${left}px`;
      proxy.style.top = `${top}px`;
      proxy.style.width = `${width}px`;
    };

    const onViewportChange = () => {
      if (currentView && editingPos !== null) {
        positionProxy(currentView, editingPos);
      }
    };

    const closeProxy = () => {
      editingPos = null;
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
      if (proxy) {
        proxy.hidden = true;
        proxy.value = "";
      }
    };

    const finishProxy = (view, placeCaret, refocus) => {
      if (!view || editingPos === null) {
        return;
      }
      finishing = true;
      if (mathInputKey.getState(view.state).editing !== null) {
        endTemplate(view, placeCaret);
      }
      if (mathInputKey.getState(view.state).editing === null) {
        closeProxy();
      }
      if (refocus) {
        view.focus();
      }
      finishing = false;
    };

    const ensureProxy = () => {
      if (proxy) {
        return proxy;
      }
      proxy = document.createElement("textarea");
      proxy.className = "doci-math-input";
      proxy.rows = 1;
      proxy.spellcheck = false;
      proxy.autocomplete = "off";
      proxy.setAttribute("aria-label", "公式源码");
      proxy.hidden = true;
      document.body.append(proxy);
      proxy.addEventListener("input", () => {
        if (editingPos === null || !currentView) {
          return;
        }
        const state = currentView.state;
        const node = state.doc.nodeAt(editingPos);
        if (!isMathNode(node)) {
          return;
        }
        let latex = proxy.value;
        if (node.type.name === "inlineMath") {
          latex = latex.replace(/\s*\n\s*/g, " ");
        }
        if (latex === node.attrs.latex) {
          return;
        }
        const tr = state.tr.setNodeMarkup(editingPos, undefined, { ...node.attrs, latex });
        tr.setSelection(NodeSelection.create(tr.doc, editingPos));
        tr.setMeta(MATH_EDIT_META, editingPos);
        currentView.dispatch(tr);
        positionProxy(currentView, editingPos);
      });
      proxy.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) {
          return;
        }
        if ((event.key === "Enter" && !event.shiftKey) || event.key === "Escape") {
          event.preventDefault();
          finishProxy(currentView, true, true);
        }
      });
      proxy.addEventListener("blur", () => {
        if (finishing || editingPos === null || !currentView) {
          return;
        }
        finishProxy(currentView, false, false);
      });
      return proxy;
    };

    const openProxy = (view, pos) => {
      const node = view.state.doc.nodeAt(pos);
      if (!isMathNode(node)) {
        return;
      }
      ensureProxy();
      editingPos = pos;
      proxy.value = node.attrs.latex ?? "";
      proxy.hidden = false;
      positionProxy(view, pos);
      window.addEventListener("scroll", onViewportChange, true);
      window.addEventListener("resize", onViewportChange);
      // 等本帧选区同步完再聚焦，避免和 ProseMirror 的 DOM 选区更新互相打断。
      window.setTimeout(() => {
        if (editingPos !== pos || !proxy || proxy.hidden) {
          return;
        }
        proxy.focus({ preventScroll: true });
        const end = proxy.value.length;
        proxy.setSelectionRange(end, end);
      }, 0);
    };

    const plugin = new Plugin({
      key: mathInputKey,
      view(editorView) {
        currentView = editorView;
        return {
          update(view, prevState) {
            const prev = mathInputKey.getState(prevState);
            const cur = mathInputKey.getState(view.state);
            if (cur.editing !== null && prev.editing === null) {
              openProxy(view, cur.editing);
            } else if (cur.editing === null && prev.editing !== null) {
              closeProxy();
            } else if (cur.editing !== null) {
              const node = view.state.doc.nodeAt(cur.editing);
              if (!isMathNode(node)) {
                return;
              }
              if (proxy && editingPos === cur.editing && document.activeElement !== proxy) {
                const latex = node.attrs.latex ?? "";
                if (proxy.value !== latex) {
                  proxy.value = latex;
                }
              }
              positionProxy(view, cur.editing);
            }
          },
          destroy() {
            closeProxy();
            if (proxy) {
              proxy.remove();
              proxy = null;
            }
            currentView = null;
          },
        };
      },
      state: {
        // armed：撤销/重做后暂停自动识别，避免刚撤销的公式又被立刻转回节点；
        // 再次写入 `$`（新的公式输入）时恢复。editing：正在键入的模板节点位置。
        init: () => ({ armed: true, editing: null }),
        apply(tr, prev) {
          let { armed, editing } = prev;
          if (editing !== null && tr.docChanged) {
            const mapped = tr.mapping.mapResult(editing, 1);
            editing = mapped.deleted ? null : mapped.pos;
          }
          if (tr.getMeta(HISTORY_META) != null) {
            armed = false;
            editing = null;
          }
          if (tr.docChanged && insertedDollar(tr)) {
            armed = true;
          }
          const meta = tr.getMeta(MATH_EDIT_META);
          if (meta !== undefined) {
            editing = meta;
          }
          return { armed, editing };
        },
      },
      appendTransaction(transactions, oldState, newState) {
        const cleanup = cleanupTemplate(newState);
        if (cleanup) {
          return cleanup;
        }
        if (transactions.some((tr) => tr.getMeta(HISTORY_META) != null)) {
          return null;
        }
        const { armed } = this.getState(oldState);
        const docChanged = transactions.some((tr) => tr.docChanged);
        if (!docChanged) {
          const moved = transactions.some((tr) => tr.selectionSet);
          return armed && moved ? applyMath(newState, collectMath(newState, false)) : null;
        }
        if (!armed && !transactions.some(insertedDollar)) {
          return null;
        }
        return applyMath(newState, collectMath(newState, false));
      },
      props: {
        // 键盘键入在 keydown 就写进 latex：atom 节点没有可编辑 DOM，等 input 事件会丢字。
        handleTextInput(view, from, to, text) {
          const { editing } = mathInputKey.getState(view.state);
          return editing !== null && appendLatex(view, editing, text);
        },
        handleKeyDown(view, event) {
          const { editing } = mathInputKey.getState(view.state);
          if (editing === null) {
            return beginSelectedMath(view, event);
          }
          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            endTemplate(view, true);
            return true;
          }
          if (event.key === "Backspace" || event.key === "Delete") {
            const state = view.state;
            const node = state.doc.nodeAt(editing);
            if (!isMathNode(node)) {
              return false;
            }
            event.preventDefault();
            if (node.attrs.latex !== "") {
              const tr = state.tr.setNodeMarkup(editing, undefined, {
                ...node.attrs,
                latex: node.attrs.latex.slice(0, -1),
              });
              tr.setSelection(NodeSelection.create(tr.doc, editing));
              tr.setMeta(MATH_EDIT_META, editing);
              view.dispatch(tr);
            } else {
              endTemplate(view, false);
            }
            return true;
          }
          if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            return appendLatex(view, editing, event.key);
          }
          return false;
        },
        handleDOMEvents: {
          // 失焦即定型：先结束模板编辑，再把停在公式文本里的完整公式转成节点。
          // 焦点移进浮动输入框不算失焦，编辑态继续。
          blur: (view, event) => {
            const toProxy =
              proxy && !proxy.hidden && (event?.relatedTarget === proxy || document.activeElement === proxy);
            if (toProxy) {
              return false;
            }
            endTemplate(view, false);
            if (mathInputKey.getState(view.state).armed) {
              const tr = applyMath(view.state, collectMath(view.state, true));
              if (tr) {
                view.dispatch(tr);
              }
            }
            return false;
          },
        },
      },
    });
    return [plugin];
  },
});