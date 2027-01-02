// 导出为 HTML（作者反馈）：把当前文档渲染为自包含的单文件 HTML。
// 正文取自编辑器的 ProseMirror 文档，附件字节以 data URI 内嵌，公式用 KaTeX 排版，
// KaTeX 样式与 woff2 字体一并内联，导出的文件离线双击即可完整阅读。
// 导出不修改文档、附件与清单：只在 Go 侧把生成的文本写到作者选择的路径。
import { bytesToBase64 } from "/assets/js/ipc.js";
import { formatSize } from "/assets/js/editor/attachment.js";

const CHUNK_BYTES = 1024 * 1024;
const KATEX_CSS_PATH = "/vendor/katex/katex@0.16.11/dist/katex.min.css";
const KATEX_BASE_PATH = "/vendor/katex/katex@0.16.11/dist/";
const WIDTH_RE = /^(?:[1-9]\d?)%$|^100%$/;
const ALIGNS = new Set(["left", "center", "right"]);

// 导出页面样式：独立文档产物，不跟随应用皮肤，用浏览器默认色与少量命名色；
// 不写十六进制或函数式颜色字面量（颜色门禁同样扫描 JS 源码里的字符串）。
const PAGE_CSS = `
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 32px 24px 64px;
  color: darkslategray;
  background: white;
  font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
  line-height: 1.75;
}
.doci-export { max-width: 860px; margin: 0 auto; overflow-wrap: break-word; }
.doci-export h1, .doci-export h2, .doci-export h3,
.doci-export h4, .doci-export h5, .doci-export h6 {
  margin: 1.4em 0 0.6em;
  line-height: 1.35;
}
.doci-export h1 { font-size: 1.9em; padding-bottom: 0.25em; border-bottom: 1px solid lightgray; }
.doci-export h2 { font-size: 1.55em; }
.doci-export h3 { font-size: 1.3em; }
.doci-export p { margin: 0.75em 0; }
.doci-export a { color: royalblue; }
.doci-export code {
  padding: 0.15em 0.35em;
  border-radius: 4px;
  background: whitesmoke;
  font-family: Consolas, "Courier New", monospace;
  font-size: 0.9em;
}
.doci-export pre {
  margin: 1em 0;
  padding: 12px 14px;
  border-radius: 6px;
  background: whitesmoke;
  overflow-x: auto;
}
.doci-export pre code { padding: 0; background: transparent; }
.doci-export blockquote {
  margin: 1em 0;
  padding: 0.2em 1em;
  border-left: 4px solid lightgray;
  color: dimgray;
}
.doci-export table { margin: 1em 0; border-collapse: collapse; width: 100%; }
.doci-export th, .doci-export td {
  padding: 6px 10px;
  border: 1px solid lightgray;
  text-align: left;
}
.doci-export th { background: whitesmoke; }
.doci-export img { max-width: 100%; height: auto; }
.doci-export hr { margin: 1.5em 0; border: 0; border-top: 1px solid lightgray; }
.doci-export ul.task-list { padding-left: 1.2em; list-style: none; }
.doci-export li.task-item {
  display: flex;
  align-items: flex-start;
  gap: 0.4em;
}
.doci-export li.task-item > input { flex: 0 0 auto; margin: 0.4em 0 0; }
.doci-export li.task-item > .task-item-body { flex: 1 1 auto; min-width: 0; }
.doci-export .task-item-body > p { margin: 0; }
.doci-export .task-item-body > p + p { margin-top: 0.5em; }
.doci-export .task-item-body > ul.task-list { margin: 0.3em 0 0; padding-left: 1.2em; }
.doci-export .doci-export-file {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border: 1px solid lightgray;
  border-radius: 6px;
  text-decoration: none;
}
.doci-export .doci-export-missing { color: firebrick; }
.doci-export .doci-export-math-block { margin: 1em 0; overflow-x: auto; }
.doci-export .doci-export-raw {
  border-left: 3px solid lightgray;
  color: dimgray;
}
`;

/**
 * HTML 文本/属性转义。
 * @param {unknown} text 原始文本
 * @returns {string}
 */
function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(text) {
  return escapeHtml(text);
}

/**
 * 只接受 `type/subtype` 形状的 MIME，其余按二进制流处理，避免污染 data URI。
 * @param {unknown} mime 清单里的 MIME
 * @returns {string}
 */
function safeMime(mime) {
  const text = String(mime ?? "").trim();
  return /^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/.test(text) ? text : "application/octet-stream";
}

/**
 * 公式渲染：KaTeX 输出 HTML；库缺失或语法失败时退回转义后的原文。
 * @param {string} latex 公式原文
 * @param {boolean} displayMode 是否块级
 * @returns {string}
 */
function renderMath(latex, displayMode) {
  const k = globalThis.katex;
  const source = String(latex ?? "");
  if (!k || typeof k.renderToString !== "function") {
    return displayMode ? `<pre class="math-block">${escapeHtml(source)}</pre>` : `<code>${escapeHtml(source)}</code>`;
  }
  try {
    return k.renderToString(source, { displayMode, throwOnError: false, strict: "ignore" });
  } catch {
    return displayMode ? `<pre class="math-block">${escapeHtml(source)}</pre>` : `<code>${escapeHtml(source)}</code>`;
  }
}

/**
 * 文本节点：转义后按 marks 依次包裹（粗体/斜体/删除线/下划线/行内代码/链接）。
 * @param {object} node 文本节点
 * @returns {string}
 */
function renderText(node) {
  let html = escapeHtml(node.text ?? "");
  for (const mark of node.marks ?? []) {
    const name = mark.type.name;
    if (name === "bold") {
      html = `<strong>${html}</strong>`;
    } else if (name === "italic") {
      html = `<em>${html}</em>`;
    } else if (name === "strike") {
      html = `<s>${html}</s>`;
    } else if (name === "underline") {
      html = `<u>${html}</u>`;
    } else if (name === "code") {
      html = `<code>${html}</code>`;
    } else if (name === "link") {
      const href = escapeAttr(mark.attrs?.href ?? "");
      const title = mark.attrs?.title ? ` title="${escapeAttr(mark.attrs.title)}"` : "";
      html = `<a href="${href}"${title}>${html}</a>`;
    }
  }
  return html;
}

/**
 * 递归渲染子节点。
 * @param {object} node 父节点
 * @param {{uris: Map<string, object>}} ctx 导出上下文
 * @returns {string}
 */
function renderChildren(node, ctx) {
  let out = "";
  node.forEach((child) => {
    out += renderNode(child, ctx);
  });
  return out;
}

/**
 * 图片附件：宽度与对齐写成内联样式；文件附件输出为内嵌数据的下载链接。
 * @param {object} node `dociAttachment` 节点
 * @param {{uris: Map<string, object>}} ctx 导出上下文
 * @returns {string}
 */
function renderAttachment(node, ctx) {
  const attrs = node.attrs ?? {};
  const name = attrs.name || attrs.id;
  const data = ctx.uris.get(attrs.id);
  if (!data) {
    return `<span class="doci-export-missing">［附件不可用：${escapeHtml(name)}］</span>`;
  }
  if (attrs.image) {
    const styles = [];
    if (WIDTH_RE.test(attrs.width ?? "")) {
      styles.push(`width:${attrs.width}`);
    }
    if (ALIGNS.has(attrs.align ?? "")) {
      styles.push("display:block");
      if (attrs.align === "left") {
        styles.push("margin-right:auto");
      } else if (attrs.align === "center") {
        styles.push("margin-left:auto", "margin-right:auto");
      } else {
        styles.push("margin-left:auto");
      }
    }
    const style = styles.length ? ` style="${styles.join(";")}"` : "";
    return `<img class="doci-export-image" src="${data.uri}" alt="${escapeAttr(name)}"${style}>`;
  }
  return (
    `<a class="doci-export-file" href="${data.uri}" download="${escapeAttr(name)}">` +
    `📎 ${escapeHtml(name)}（${escapeHtml(formatSize(data.size ?? 0))}）</a>`
  );
}

/**
 * 表格单元格：保留 colspan/rowspan 与列对齐。
 * @param {object} node 单元格节点
 * @param {{uris: Map<string, object>}} ctx 导出上下文
 * @param {string} tag `th` 或 `td`
 * @returns {string}
 */
function renderCell(node, ctx, tag) {
  const attrs = node.attrs ?? {};
  let extra = "";
  const colspan = Number(attrs.colspan ?? 1);
  if (colspan > 1) {
    extra += ` colspan="${colspan}"`;
  }
  const rowspan = Number(attrs.rowspan ?? 1);
  if (rowspan > 1) {
    extra += ` rowspan="${rowspan}"`;
  }
  if (ALIGNS.has(attrs.align ?? "")) {
    extra += ` style="text-align:${attrs.align}"`;
  }
  return `<${tag}${extra}>${renderChildren(node, ctx)}</${tag}>`;
}

/**
 * 按 ProseMirror 节点类型渲染一个节点。
 * @param {object} node 文档节点
 * @param {{uris: Map<string, object>}} ctx 导出上下文
 * @returns {string}
 */
function renderNode(node, ctx) {
  const name = node.type?.name ?? "";
  switch (name) {
    case "doc":
      return renderChildren(node, ctx);
    case "text":
      return renderText(node);
    case "paragraph":
      return `<p>${renderChildren(node, ctx)}</p>`;
    case "heading": {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
      return `<h${level}>${renderChildren(node, ctx)}</h${level}>`;
    }
    case "blockquote":
      return `<blockquote>${renderChildren(node, ctx)}</blockquote>`;
    case "bulletList":
      return `<ul>${renderChildren(node, ctx)}</ul>`;
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      const extra = start !== 1 ? ` start="${start}"` : "";
      return `<ol${extra}>${renderChildren(node, ctx)}</ol>`;
    }
    case "listItem":
      return `<li>${renderChildren(node, ctx)}</li>`;
    case "taskList":
      return `<ul class="task-list">${renderChildren(node, ctx)}</ul>`;
    case "taskItem": {
      const checked = node.attrs?.checked === true ? " checked" : "";
      const body = `<div class="task-item-body">${renderChildren(node, ctx)}</div>`;
      return `<li class="task-item"><input type="checkbox" disabled${checked}>${body}</li>`;
    }
    case "codeBlock": {
      const language = node.attrs?.language ? ` class="language-${escapeAttr(node.attrs.language)}"` : "";
      return `<pre><code${language}>${escapeHtml(node.textContent ?? "")}</code></pre>`;
    }
    case "horizontalRule":
      return "<hr>";
    case "hardBreak":
      return "<br>";
    case "image": {
      const src = escapeAttr(node.attrs?.src ?? "");
      const alt = escapeAttr(node.attrs?.alt ?? "");
      const title = node.attrs?.title ? ` title="${escapeAttr(node.attrs.title)}"` : "";
      return `<img src="${src}" alt="${alt}"${title}>`;
    }
    case "inlineMath":
      return `<span class="doci-export-math-inline">${renderMath(node.attrs?.latex ?? "", false)}</span>`;
    case "blockMath":
      return `<div class="doci-export-math-block">${renderMath(node.attrs?.latex ?? "", true)}</div>`;
    case "dociAttachment":
      return renderAttachment(node, ctx);
    case "dociRawBlock":
      return `<pre class="doci-export-raw">${escapeHtml(node.attrs?.source ?? "")}</pre>`;
    case "dociFootnoteRef":
      return `<sup class="doci-export-footnote">${escapeHtml(`[^${node.attrs?.label ?? ""}]`)}</sup>`;
    case "table":
      return `<table>${renderChildren(node, ctx)}</table>`;
    case "tableRow":
      return `<tr>${renderChildren(node, ctx)}</tr>`;
    case "tableHeader":
      return renderCell(node, ctx, "th");
    case "tableCell":
      return renderCell(node, ctx, "td");
    default:
      return renderChildren(node, ctx);
  }
}

/**
 * 读一个附件的全部分片并转成 data URI。分片大小与编辑器一致（1MB）。
 * @param {object} api ipc 封装
 * @param {{id: string, mime: string}} item 附件清单条目
 * @returns {Promise<{mime: string, uri: string}>}
 */
async function readAttachmentData(api, item) {
  const parts = [];
  let mime = item.mime;
  let offset = 0;
  for (;;) {
    const reply = await api.doc.readChunk(item.id, offset, CHUNK_BYTES);
    if (!reply.ok) {
      throw new Error(reply.message || reply.code || "读取附件失败");
    }
    if (reply.mime) {
      mime = reply.mime;
    }
    if (reply.data.length > 0) {
      parts.push(reply.data);
    }
    if (reply.done) {
      break;
    }
    const next = reply.offset + reply.data.length;
    if (next <= offset) {
      break;
    }
    offset = next;
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  const type = safeMime(mime);
  return { mime: type, uri: `data:${type};base64,${bytesToBase64(bytes)}` };
}

/**
 * 收集正文引用到的附件并逐一读取；缺失/损坏/读取失败的附件记入 warnings 并跳过。
 * @param {object} api ipc 封装
 * @param {object} doc ProseMirror 文档
 * @param {string[]} warnings 警告收集数组
 * @returns {Promise<Map<string, object>>} id → 内嵌数据与清单条目
 */
async function collectAttachmentUris(api, doc, warnings) {
  const ids = new Set();
  doc.descendants((node) => {
    if (node.type?.name === "dociAttachment" && node.attrs?.id) {
      ids.add(node.attrs.id);
    }
    return true;
  });
  const uris = new Map();
  if (ids.size === 0) {
    return uris;
  }
  const listReply = await api.doc.attachments();
  if (!listReply.ok) {
    throw new Error(listReply.message || listReply.code || "读取附件清单失败");
  }
  const byId = new Map((listReply.items ?? []).map((item) => [item.id, item]));
  for (const id of ids) {
    const item = byId.get(id);
    if (!item) {
      warnings.push(`附件 ${id} 不在清单中，已按缺失处理`);
      continue;
    }
    if (item.status === "damaged") {
      warnings.push(`附件 ${item.name} 已损坏，未内嵌`);
      continue;
    }
    try {
      const data = await readAttachmentData(api, item);
      uris.set(id, { ...item, mime: data.mime, uri: data.uri });
    } catch (error) {
      warnings.push(`附件 ${item.name} 读取失败：${error?.message ?? error}`);
    }
  }
  return uris;
}

/**
 * 读取 KaTeX 样式并把 woff2 字体改写成 data URI；取不到时返回已读到的部分，
 * 公式仍有 KaTeX 排版，只是字体回退到浏览器默认字体。
 * @returns {Promise<string>}
 */
async function loadKatexCss() {
  try {
    const reply = await fetch(KATEX_CSS_PATH);
    if (!reply.ok) {
      return "";
    }
    let css = await reply.text();
    const names = [...new Set(css.match(/fonts\/[A-Za-z0-9_.-]+\.woff2/g) ?? [])];
    for (const name of names) {
      try {
        const fontReply = await fetch(`${KATEX_BASE_PATH}${name}`);
        if (!fontReply.ok) {
          continue;
        }
        const bytes = new Uint8Array(await fontReply.arrayBuffer());
        const uri = `data:font/woff2;base64,${bytesToBase64(bytes)}`;
        css = css.split(`url(${name})`).join(`url(${uri})`);
      } catch {
        // 单个字体取不到时保留相对路径。
      }
    }
    // 去掉 woff/ttf 回退：woff2 已内联，单文件里不再留相对路径。
    css = css.replace(/,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("[^"]+"\)/g, "");
    return css.replace(/<\/style/gi, "<\\/style");
  } catch {
    return "";
  }
}

/**
 * 生成单文件 HTML 导出文本。
 * @param {{
 *   api: object,
 *   doc: object,
 *   title?: string,
 * }} options 导出参数
 * @returns {Promise<{html: string, warnings: string[]}>}
 */
export async function buildExportHtml({ api, doc, title = "" }) {
  const warnings = [];
  const uris = await collectAttachmentUris(api, doc, warnings);
  const ctx = { uris };
  const body = renderChildren(doc, ctx);
  const katexCss = await loadKatexCss();
  const safeTitle = escapeHtml(title || "未命名文档");
  const html = [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${safeTitle}</title>`,
    `<style>${katexCss}</style>`,
    `<style>${PAGE_CSS}</style>`,
    "</head>",
    "<body>",
    '<article class="doci-export">',
    body,
    "</article>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
  return { html, warnings };
}