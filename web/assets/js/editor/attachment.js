// 附件（M2-T4，design §2.4.4）：`dociAttachment` atom 节点。
// 图片类序列化为 ![name](attachment:<id>)，其余为 [name](attachment:<id>)；
// 字节经 DocService.ReadChunk 分片取回，首帧 256KB，>20MB 的图片退化为卡片。
// 图片尺寸与对齐写在标准 Markdown 标题位：![name](attachment:<id> "w=50% align=center")，
// 不写标题时与旧格式逐字一致（作者反馈：图片可调整大小与对齐方式）。
import { Node } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { api } from "/assets/js/ipc.js";

const FIRST_FRAME = 256 * 1024; // 首帧上限（design §2.4.4）
const NEXT_FRAME = 1024 * 1024; // 续取分片，保持单次 in-flight 数据量小
const INLINE_LIMIT = 20 * 1024 * 1024; // 超过则只出卡片
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);
// 图片宽度取值：25% / 50% / 75% / 100% 这类百分比（空串表示原始大小）。
const WIDTH_RE = /^(?:[1-9]\d?)%$|^100%$/;
// 图片对齐取值：left / center / right（空串表示默认随文排版）。
const ALIGNS = new Set(["left", "center", "right"]);

/**
 * 标题位解析：`w=50% align=center` → `{width, align}`，非法值按空串丢弃。
 * @param {string} title Markdown 图片标题
 * @returns {{width: string, align: string}}
 */
export function parseImageLayout(title) {
  const out = { width: "", align: "" };
  for (const part of String(title ?? "").trim().split(/\s+/)) {
    const [key, value] = part.split("=");
    if (key === "w" && WIDTH_RE.test(value ?? "")) {
      out.width = value;
    } else if (key === "align" && ALIGNS.has(value)) {
      out.align = value;
    }
  }
  return out;
}

/**
 * 图片布局写回 Markdown 标题位；两者都为空时返回空串（旧文档原样往返）。
 * @param {{width?: string, align?: string}} attrs 节点属性
 * @returns {string}
 */
function layoutTitle(attrs) {
  const parts = [];
  if (WIDTH_RE.test(attrs.width ?? "")) {
    parts.push(`w=${attrs.width}`);
  }
  if (ALIGNS.has(attrs.align ?? "")) {
    parts.push(`align=${attrs.align}`);
  }
  return parts.join(" ");
}

// 附件清单由 shell.js 在每次新建/打开后写入，NodeView 只查表不猜。
const store = new Map();
// 已挂载的 NodeView：清单变化时必须重画，否则复用旧视图会保留过期徽标。
const views = new Set();
let loaded = false;
let opener = null;
// 卡片上的删除动作由 shell.js 注入：确认与保存策略属于会话层（M3-T6）。
let deleter = null;
// 卡片上的导出动作同样由 shell.js 注入：路径选择与落盘属于会话层（M3-T7）。
let exporter = null;

/**
 * 写入当前文档的附件清单（`DocService.Attachments` 的 items）。
 * @param {Array<{id: string, name: string, size: number, mime: string, status: string}>} items
 */
export function setAttachments(items) {
  store.clear();
  for (const item of items ?? []) {
    if (item?.id) {
      store.set(item.id, item);
    }
  }
  loaded = true;
  for (const view of views) {
    view.repaint();
  }
}

/** 清单是否已经载入：未载入时失效徽标不可信。 */
export function attachmentsLoaded() {
  return loaded;
}

/**
 * 注册卡片/图片的点击动作（M2 阶段接到预览面板）。
 * @param {(item: {id: string, name: string, mime: string, size: number}) => void} fn
 */
export function setAttachmentOpener(fn) {
  opener = typeof fn === "function" ? fn : null;
}

/**
 * 附件卡片的删除动作（M3-T6）：显式删除，绝不自动清理（R-5.3.6）。
 * @param {(item: {id: string, name: string}) => void} fn
 */
export function setAttachmentDeleter(fn) {
  deleter = typeof fn === "function" ? fn : null;
}

/**
 * 附件卡片的导出动作（M3-T7，R-5.3.8）：损坏条目不出按钮，正文引用不受影响。
 * @param {(item: {id: string, name: string}) => void} fn
 */
export function setAttachmentExporter(fn) {
  exporter = typeof fn === "function" ? fn : null;
}

/**
 * 文件扩展名（小写，不含点）。
 * @param {string} name 文件名
 */
export function extensionOf(name) {
  const text = String(name ?? "");
  const dot = text.lastIndexOf(".");
  return dot < 0 ? "" : text.slice(dot + 1).toLowerCase();
}

/**
 * 附件的呈现类别：图片内嵌，其余为卡片。
 * @param {string} name 文件名
 */
export function kindOf(name) {
  return IMAGE_EXTS.has(extensionOf(name)) ? "image" : "file";
}

/**
 * 人类可读的字节数。
 * @param {number} size 字节数
 */
export function formatSize(size) {
  if (!Number.isFinite(size) || size <= 0) {
    return "0 B";
  }
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function appendBadge(dom, text, extra = "") {
  const badge = document.createElement("span");
  badge.className = extra ? `doci-attachment-badge ${extra}` : "doci-attachment-badge";
  badge.textContent = text;
  dom.append(badge);
}

/**
 * 卡片内容：图标 + 文件名 + 类型/大小。
 * @param {HTMLElement} dom 节点容器
 * @param {{name: string, size: number} | null} item 清单条目
 * @param {string} id 附件 id（缺失时作为兜底标题）
 */
function paintCard(dom, item, id) {
  const icon = document.createElement("span");
  icon.className = "doci-attachment-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "▤";
  const body = document.createElement("span");
  body.className = "doci-attachment-body";
  const name = document.createElement("span");
  name.className = "doci-attachment-name";
  name.textContent = item?.name || id;
  const meta = document.createElement("span");
  meta.className = "doci-attachment-meta";
  const type = extensionOf(item?.name ?? "").toUpperCase() || "文件";
  meta.textContent = `${type} · ${formatSize(item?.size ?? 0)}`;
  body.append(name, meta);
  dom.append(icon, body);
  if (exporter && item && item.status !== "damaged") {
    // 导出入口（R-5.3.8）：卡片本身点击是预览，导出按钮必须截断冒泡。
    const save = document.createElement("button");
    save.type = "button";
    save.className = "doci-attachment-export";
    save.title = "导出附件";
    save.setAttribute("aria-label", `导出附件 ${item.name}`);
    save.textContent = "⤓";
    save.addEventListener("click", (event) => {
      event.stopPropagation();
      exporter({ id, name: item.name });
    });
    dom.append(save);
  }
  if (deleter && item) {
    // 显式删除入口（R-5.3.6）：只由作者点，正文不再引用也不自动清理。
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "doci-attachment-del";
    remove.title = "删除附件";
    remove.setAttribute("aria-label", `删除附件 ${item.name}`);
    remove.textContent = "×";
    remove.addEventListener("click", (event) => {
      // 卡片本身点击是预览，删除按钮必须截断冒泡。
      event.stopPropagation();
      deleter({ id, name: item.name, size: item.size, mime: item.mime });
    });
    dom.append(remove);
  }
}

/**
 * 图片渐进加载：首帧 256KB 先出图，随后按 1MB 续取直到 done。
 * @param {HTMLElement} dom 节点容器
 * @param {string} id 附件 id
 * @param {{name: string, mime: string}} item 清单条目
 * @param {{width: string, align: string}} layout 图片尺寸与对齐
 * @returns {() => void} 清理函数，revoke 对象 URL 并停止续取
 */
function paintImage(dom, id, item, layout) {
  const img = document.createElement("img");
  img.className = "doci-attachment-image";
  img.alt = item?.name || id;
  img.draggable = false;
  if (layout.align) {
    // 对齐时容器铺满一行，图片按百分比或原始宽度内联排布。
    dom.classList.add(`doci-attachment-align-${layout.align}`);
  }
  if (layout.width) {
    if (layout.align) {
      img.style.width = layout.width;
    } else {
      dom.style.width = layout.width;
      img.style.width = "100%";
    }
  }
  dom.append(img);

  const parts = [];
  let url = "";
  let stopped = false;
  const show = (mime) => {
    const next = URL.createObjectURL(new Blob(parts, { type: mime || item?.mime || "" }));
    img.src = next;
    if (url) {
      URL.revokeObjectURL(url);
    }
    url = next;
  };
  const step = async (offset, length) => {
    if (stopped) {
      return;
    }
    const reply = await api.doc.readChunk(id, offset, length);
    if (stopped) {
      return;
    }
    if (!reply.ok) {
      dom.classList.add("doci-attachment-broken");
      appendBadge(dom, "内容损坏", "doci-attachment-badge-error");
      return;
    }
    parts.push(reply.data);
    show(reply.mime);
    if (!reply.done) {
      // 续取让出当前帧，保证首次排版不被大图拖慢。
      window.setTimeout(() => void step(reply.offset + reply.data.length, NEXT_FRAME), 0);
    }
  };
  window.setTimeout(() => void step(0, FIRST_FRAME), 0);

  return () => {
    stopped = true;
    if (url) {
      URL.revokeObjectURL(url);
    }
  };
}

/**
 * 按节点属性重画容器，返回清理函数与是否可点击。
 * @param {HTMLElement} dom 节点容器
 * @param {{id: string, name: string, image: boolean}} attrs 节点属性
 */
function paint(dom, attrs) {
  dom.textContent = "";
  dom.className = "doci-attachment";
  // 重画时清掉上一次的宽度与对齐类，避免取消布局后残留旧样式。
  dom.style.width = "";
  dom.setAttribute("data-attachment-id", attrs.id);
  const item = store.get(attrs.id);
  if (!item) {
    dom.classList.add("doci-attachment-file", "doci-attachment-invalid");
    paintCard(dom, null, attrs.id);
    appendBadge(dom, loaded ? "引用失效" : "附件未加载", "doci-attachment-badge-error");
    return { cleanup: null, usable: false, inline: false };
  }
  if (item.status === "damaged") {
    dom.classList.add("doci-attachment-file", "doci-attachment-broken");
    paintCard(dom, item, attrs.id);
    appendBadge(dom, "内容损坏", "doci-attachment-badge-error");
    return { cleanup: null, usable: false, inline: false };
  }
  if (attrs.image && item.size <= INLINE_LIMIT) {
    dom.classList.add("doci-attachment-image-wrap");
    const layout = { width: attrs.width ?? "", align: attrs.align ?? "" };
    return { cleanup: paintImage(dom, attrs.id, item, layout), usable: true, inline: true };
  }
  dom.classList.add("doci-attachment-file");
  paintCard(dom, item, attrs.id);
  if (attrs.image) {
    appendBadge(dom, "图片过大，未内嵌");
  }
  return { cleanup: null, usable: true, inline: false };
}

function nodeViewConfig({ node, getPos, editor }) {
  const dom = document.createElement("span");
  dom.setAttribute("contenteditable", "false");
  let cleanup = null;
  let usable = false;
  // 是否真的内嵌成了图片：是则单击选中节点出布局工具条，否则按卡片打开预览。
  let inline = false;

  const selectNode = () => {
    const pos = typeof getPos === "function" ? getPos() : -1;
    if (!editor || !Number.isInteger(pos) || pos < 0) {
      return;
    }
    const { state, view } = editor;
    const selection = NodeSelection.create(state.doc, pos);
    view.dispatch(state.tr.setSelection(selection));
  };

  const onClick = () => {
    if (inline) {
      // 图片附件：单击选中节点（选中后由图片工具条调整大小与对齐）。
      selectNode();
      return;
    }
    if (!usable || !opener) {
      return;
    }
    const item = store.get(node.attrs.id);
    opener({
      id: node.attrs.id,
      name: item?.name ?? node.attrs.name,
      mime: item?.mime ?? "",
      size: item?.size ?? 0,
    });
  };
  dom.addEventListener("click", onClick);

  const render = (attrs) => {
    if (cleanup) {
      cleanup();
      cleanup = null;
    }
    // 排版放到下一帧：长文档首屏不为附件让路（M2-T3 的同一条教训）。
    window.setTimeout(() => {
      if (!dom.isConnected) {
        return;
      }
      const out = paint(dom, attrs);
      cleanup = out.cleanup;
      usable = out.usable;
      inline = out.inline;
    }, 0);
  };
  render(node.attrs);

  const handle = {
    dom,
    update(next) {
      if (next.type.name !== node.type.name) {
        return false;
      }
      const changed =
        next.attrs.id !== node.attrs.id ||
        next.attrs.name !== node.attrs.name ||
        next.attrs.image !== node.attrs.image ||
        next.attrs.width !== node.attrs.width ||
        next.attrs.align !== node.attrs.align;
      node = next;
      if (changed) {
        render(node.attrs);
      }
      return true;
    },
    destroy() {
      views.delete(handle);
      dom.removeEventListener("click", onClick);
      if (cleanup) {
        cleanup();
        cleanup = null;
      }
    },
    ignoreMutation: () => true,
    // 清单刷新后按最新状态重画（同一文档重开时 ProseMirror 会复用本视图）。
    repaint() {
      render(node.attrs);
    },
  };
  views.add(handle);
  render(node.attrs);
  return handle;
}

/**
 * 定位正文里的附件块（M3-T8）：按 id 扫 atom 节点，滚动到可见处。
 * @param {{state: object, domAtPos: (pos: number) => {node: Node}}} view ProseMirror 视图
 * @param {string} id 附件 id
 * @returns {boolean} 正文是否引用了该附件
 */
export function scrollToAttachment(view, id) {
  let found = -1;
  view.state.doc.descendants((node, pos) => {
    if (found >= 0) {
      return false;
    }
    if (node.type.name === "dociAttachment" && node.attrs.id === id) {
      found = pos;
      return false;
    }
    return undefined;
  });
  if (found < 0) {
    return false;
  }
  const { node } = view.domAtPos(found);
  const el = node.nodeType === 1 ? node : node.parentElement;
  el?.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}

export const DociAttachment = Node.create({
  name: "dociAttachment",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      id: { default: "" },
      name: { default: "" },
      image: { default: false },
      // 图片尺寸与对齐（作者反馈）：空串表示未设置；取值见 WIDTH_RE / ALIGNS。
      width: { default: "" },
      align: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-attachment-id]",
        getAttrs: (element) => ({
          id: element.getAttribute("data-attachment-id") ?? "",
          name: element.getAttribute("data-attachment-name") ?? "",
          image: element.getAttribute("data-attachment-image") === "1",
          width: element.getAttribute("data-attachment-width") ?? "",
          align: element.getAttribute("data-attachment-align") ?? "",
        }),
      },
      {
        tag: "img[src^='attachment:']",
        getAttrs: (element) => ({
          id: (element.getAttribute("src") ?? "").slice("attachment:".length),
          name: element.getAttribute("alt") ?? "",
          image: true,
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const attrs = {
      class: "doci-attachment",
      "data-attachment-id": node.attrs.id,
      "data-attachment-name": node.attrs.name,
      "data-attachment-image": node.attrs.image ? "1" : "0",
      contenteditable: "false",
    };
    if (WIDTH_RE.test(node.attrs.width ?? "")) {
      attrs["data-attachment-width"] = node.attrs.width;
    }
    if (ALIGNS.has(node.attrs.align ?? "")) {
      attrs["data-attachment-align"] = node.attrs.align;
    }
    return ["span", attrs];
  },

  addNodeView() {
    return nodeViewConfig;
  },

  markdownTokenizer: {
    name: "dociAttachment",
    level: "inline",
    // 普通链接与图片都从 `[` 起，`![` 要回退一位才能吃进 `!`。
    start: (src) => {
      const bracket = src.indexOf("[");
      const bang = src.indexOf("![");
      if (bracket < 0) {
        return bang;
      }
      return bang >= 0 && bang < bracket ? bang : bracket;
    },
    tokenize(src) {
      // 标题位承载图片布局（`"w=50% align=center"`），旧文档没有标题时照旧命中。
      const match = /^(!?)\[([^\]\n]*)\]\(attachment:([a-z0-9]{8})(?:\s+"([^"\n]*)")?\)/.exec(src);
      if (!match) {
        return undefined;
      }
      return {
        type: "dociAttachment",
        raw: match[0],
        text: match[2],
        id: match[3],
        image: match[1] === "!",
        title: match[4] ?? "",
      };
    },
  },

  parseMarkdown(token) {
    const layout = parseImageLayout(token.title);
    return {
      type: "dociAttachment",
      attrs: {
        id: token.id ?? "",
        name: token.text ?? "",
        image: token.image === true,
        width: layout.width,
        align: layout.align,
      },
    };
  },

  renderMarkdown(node) {
    const name = node.attrs.name || store.get(node.attrs.id)?.name || node.attrs.id;
    const bang = node.attrs.image ? "!" : "";
    const title = layoutTitle(node.attrs);
    const suffix = title ? ` "${title}"` : "";
    return `${bang}[${name}](attachment:${node.attrs.id}${suffix})`;
  },
});