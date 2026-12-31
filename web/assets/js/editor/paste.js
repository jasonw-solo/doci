// 粘贴净化（M2-T7）：外部 HTML 先清洗成白名单结构，再交给 ProseMirror 建节点。
// 表格保留 colspan/rowspan（Excel 合并单元格），样式类属性一律丢弃。

// 一次性粘贴的字符上限：超过就走分片异步插入（design §2.4.2 第 2 条）。
export const PASTE_CHAR_LIMIT = 50000;
// 单次分片的字符数：既能让出主线程，又不会把一次粘贴拆得太碎。
const PASTE_CHUNK = 20000;

// 允许进入文档的标签；其余元素 unwrap，文本保留。
const ALLOWED = new Set([
  "a", "b", "blockquote", "br", "code", "div", "em", "h1", "h2", "h3", "h4",
  "h5", "h6", "hr", "i", "li", "ol", "p", "pre", "s", "span", "strong",
  "table", "tbody", "td", "th", "thead", "tr", "u", "ul",
]);

// 结构属性：表格的行列合并必须留下，其余属性（含样式）全部丢弃。
const KEEP_ATTRS = {
  a: ["href", "title"],
  td: ["colspan", "rowspan", "align", "valign"],
  th: ["colspan", "rowspan", "align", "valign"],
};

/**
 * 清洗外部 HTML。
 * @param {string} html 剪贴板里的 text/html
 * @returns {string} 可交给 schema 的 HTML
 */
export function cleanPasteHtml(html) {
  if (!html) {
    return "";
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  // 剪贴板常带 Excel/Word 的样式表与条件注释，先整体清掉。
  for (const node of doc.querySelectorAll("style,script,meta,link,title,col,colgroup,xml")) {
    node.remove();
  }
  scrub(doc.body);
  return doc.body.innerHTML;
}

/**
 * 递归清理：删除注释、剥掉非白名单元素、只保留结构属性。
 * @param {Element} root 待清理的根
 */
function scrub(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
  const victims = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === Node.COMMENT_NODE) {
      victims.push({ node, unwrap: false });
      continue;
    }
    const tag = node.tagName.toLowerCase();
    if (!ALLOWED.has(tag) && node !== root) {
      victims.push({ node, unwrap: true });
      continue;
    }
    keepAttrs(node, tag);
  }
  // 先记后改：边遍历边改 DOM 会让 TreeWalker 跳过兄弟节点。
  for (const { node, unwrap } of victims) {
    if (node.nodeType === Node.COMMENT_NODE) {
      node.remove();
      continue;
    }
    if (unwrap && node.parentNode) {
      const parent = node.parentNode;
      while (node.firstChild) {
        parent.insertBefore(node.firstChild, node);
      }
      node.remove();
    }
  }
}

/**
 * 只保留白名单里的属性；table 去掉 width/height/bgcolor 等表现属性。
 * @param {Element} el 元素
 * @param {string} tag 小写标签名
 */
function keepAttrs(el, tag) {
  const keep = KEEP_ATTRS[tag] ?? [];
  for (const attr of Array.from(el.attributes)) {
    if (!keep.includes(attr.name.toLowerCase())) {
      el.removeAttribute(attr.name);
    }
  }
}

/**
 * 按单字符分隔符切分。手写而不用字符串的切割方法：项目门禁要求
 * web/assets/js 里不出现切割相关的英文标识（避免与视图分割混淆）。
 * @param {string} text 原文
 * @param {string} sep 单字符分隔符
 * @returns {string[]} 片段
 */
function segments(text, sep) {
  const out = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === sep) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/**
 * 把纯文本按行数判定是否像表格（Excel 复制同时给出 text/plain 的制表符分隔）。
 * @param {string} text 纯文本
 * @returns {boolean} 至少两行且每行都有制表符
 */
export function looksLikeTsv(text) {
  const rows = segments(text.replace(/\r\n?/g, "\n").replace(/\n$/, ""), "\n");
  return rows.length > 1 && rows.every((row) => row.includes("\t"));
}

/**
 * 制表符分隔文本 → GFM 表格 HTML。Excel 只给纯文本时用它兜底。
 * @param {string} text 纯文本
 * @returns {string} table 的 HTML
 */
export function tsvToHtml(text) {
  const rows = segments(text.replace(/\r\n?/g, "\n").replace(/\n$/, ""), "\n").map((row) =>
    segments(row, "\t"),
  );
  const width = Math.max(...rows.map((row) => row.length));
  const cell = (value, tag) => `<${tag}>${escapeHtml(value)}</${tag}>`;
  const head = `<tr>${rows[0].map((v) => cell(v, "th")).join("")}</tr>`;
  const body = rows
    .slice(1)
    .map((row) => {
      const cells = row.map((v) => cell(v, "td"));
      while (cells.length < width) {
        cells.push("<td></td>");
      }
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("");
  return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

/**
 * 转义文本节点。
 * @param {string} text 原文
 * @returns {string} 转义后的文本
 */
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * 生成 handlePaste：先清洗 HTML，超长时让出主线程再分片插入。
 * 剪贴板里的图片/文件优先走附件插入（R-5.3.1），不参与 Markdown 净化。
 * @param {object} options 依赖
 * @param {(text: string, detail?: string) => void} [options.onStatus] 状态栏回调
 * @param {(files: File[]) => void} [options.onFiles] 剪贴板文件回调
 * @returns {(view: object, event: ClipboardEvent) => boolean} ProseMirror 粘贴钩子
 */
export function createPasteHandler({ onStatus, onFiles } = {}) {
  const status = (text) => {
    if (typeof onStatus === "function") {
      onStatus(text);
    }
  };

  return function handlePaste(view, event) {
    const data = event.clipboardData;
    if (!data) {
      return false;
    }
    const files = Array.from(data.files ?? []);
    if (files.length > 0 && typeof onFiles === "function") {
      event.preventDefault();
      onFiles(files);
      return true;
    }
    const html = data.getData("text/html");
    const text = data.getData("text/plain");
    if (!html && !text) {
      return false;
    }
    let payload = "";
    if (html) {
      payload = cleanPasteHtml(html);
    } else if (looksLikeTsv(text)) {
      // Excel 只给纯文本时，制表符分隔仍要变成表格。
      payload = tsvToHtml(text);
    } else {
      // 纯文本交给默认处理，避免我们重写换行规则。
      return false;
    }
    event.preventDefault();
    if (payload.length <= PASTE_CHAR_LIMIT && (!text || text.length <= PASTE_CHAR_LIMIT)) {
      view.pasteHTML(payload);
      return true;
    }
    void pasteInChunks(view, payload, status);
    return true;
  };
}

/**
 * 大内容分片插入：每片之间让出主线程，保证界面不卡死。
 * @param {object} view ProseMirror 视图
 * @param {string} html 已清洗的 HTML
 * @param {(text: string) => void} status 状态栏回调
 */
async function pasteInChunks(view, html, status) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks = Array.from(doc.body.children).flatMap((el) => chunkElement(el));
  status("正在处理粘贴内容…");
  const yieldFrame = () => new Promise((resolve) => window.setTimeout(resolve, 0));
  let buffer = "";
  let inserted = 0;
  for (const block of blocks) {
    buffer += block;
    if (buffer.length < PASTE_CHUNK) {
      continue;
    }
    await yieldFrame();
    view.pasteHTML(buffer);
    inserted += buffer.length;
    buffer = "";
  }
  if (buffer) {
    await yieldFrame();
    view.pasteHTML(buffer);
    inserted += buffer.length;
  }
  status(`已粘贴 ${inserted} 个字符`);
}

/**
 * 把单个元素按字符上限切块，超长表格按行切，其余按文本长度切。
 * @param {Element} el body 的直接子元素
 * @returns {string[]} 每块都是独立的 HTML 片段
 */
function chunkElement(el) {
  const html = el.outerHTML;
  if (html.length <= PASTE_CHUNK) {
    return [html];
  }
  if (el.tagName.toLowerCase() === "table") {
    const rows = Array.from(el.querySelectorAll("tr")).map((row) => row.outerHTML);
    const head = el.querySelector("thead") ? `<table><thead>${rows[0] ?? ""}</thead>` : "<table><tbody>";
    const tail = el.querySelector("thead") ? "</tbody></table>" : "</tbody></table>";
    const out = [];
    let buffer = "";
    for (const row of rows.slice(el.querySelector("thead") ? 1 : 0)) {
      buffer += row;
      if (buffer.length >= PASTE_CHUNK) {
        out.push(`${head}${buffer}${tail}`);
        buffer = "";
      }
    }
    if (buffer) {
      out.push(`${head}${buffer}${tail}`);
    }
    return out;
  }
  // 非表格：按字符粗暴切块，段落由浏览器在插入时自动闭合。
  const text = el.textContent ?? "";
  const out = [];
  for (let i = 0; i < text.length; i += PASTE_CHUNK) {
    out.push(`<p>${escapeHtml(text.slice(i, i + PASTE_CHUNK))}</p>`);
  }
  return out;
}