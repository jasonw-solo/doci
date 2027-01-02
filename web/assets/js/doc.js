// 文档视图层（M2-T9）：窗口标题与最近文档列表的唯一写入点。
// 真相在 Go 侧 Session；这里只回显，不会各写一套（R-5.1.11）。
import { extensionOf, formatSize } from "/assets/js/editor/attachment.js";

const FALLBACK_TITLE = "未命名文档";
const RECENT_LIMIT = 12;
// 侧栏宽度范围与 Go 侧 app/window_state.go 的常量一致（spec 6.6.4）。
export const SIDEBAR_DEFAULT = 180;
export const SIDEBAR_MIN = 120;
export const SIDEBAR_MAX = 420;

/**
 * 标题的兜底：空标题一律显示"未命名文档"（spec 6.2.1）。
 * @param {string} title 文档标题
 * @returns {string} 显示用标题
 */
function normalizeTitle(title) {
  return String(title ?? "").trim() || FALLBACK_TITLE;
}

/**
 * 把标题写进窗口标题。页面内不再有顶栏标题（标题栏由系统窗口提供）。
 * 已保存状态下是文件名去扩展名；空标题兜底为"未命名文档"。
 * @param {string} title Go 侧给出的标题
 */
export function showWindowTitle(title) {
  document.title = normalizeTitle(title);
}

/**
 * 渲染最近文档列表；Go 侧已排序去重，这里只取前 12 条（spec 6.6.3）。
 * @param {HTMLElement} listEl 列表容器
 * @param {Array<{path: string, title: string, missing: boolean}>} items 最近文档
 * @param {(item: object) => void} onOpen 点击条目的回调
 */
export function renderRecents(listEl, items, onOpen) {
  listEl.textContent = "";
  const shown = Array.isArray(items) ? items.slice(0, RECENT_LIMIT) : [];
  if (shown.length === 0) {
    const empty = document.createElement("div");
    empty.className = "recent-empty";
    empty.textContent = "暂无最近文档";
    listEl.append(empty);
    return;
  }
  for (const item of shown) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "recent-item";
    button.dataset.path = item.path;
    button.title = item.path;
    button.textContent = item.title || item.path;
    if (item.missing) {
      button.dataset.missing = "true";
      const flag = document.createElement("span");
      flag.className = "recent-missing";
      flag.textContent = "缺失";
      button.append(flag);
    }
    button.addEventListener("click", () => onOpen?.(item));
    listEl.append(button);
  }
}

// --- 侧栏宽度（M5-T4，spec 6.6.4）---

/**
 * 侧栏宽度的夹取：缺失或非正数回落默认值，其余夹在 [SIDEBAR_MIN, SIDEBAR_MAX]。
 * @param {unknown} value 像素值
 * @returns {number} 合法宽度
 */
export function clampSidebarWidth(value) {
  const width = Number(value);
  if (!Number.isFinite(width) || width <= 0) {
    return SIDEBAR_DEFAULT;
  }
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width)));
}

/**
 * 把宽度写到侧栏元素上；Go 侧保存的 sidebarW 与拖拽都经这里，样式只有一处真相。
 * @param {HTMLElement | null} aside 侧栏元素
 * @param {unknown} width 像素值
 * @returns {number} 实际应用的宽度
 */
export function applySidebarWidth(aside, width) {
  const px = clampSidebarWidth(width);
  if (aside) {
    aside.style.flexBasis = `${px}px`;
    aside.style.width = `${px}px`;
  }
  return px;
}

/**
 * 侧栏拖拽条：指针按下后按水平位移改宽度，松开时回调一次保存（不在移动中写盘）。
 * @param {HTMLElement | null} aside 侧栏元素
 * @param {HTMLElement | null} grip 拖拽条元素
 * @param {{onCommit?: (width: number) => void}} handlers 松开回调
 */
export function bindSidebarResizer(aside, grip, handlers = {}) {
  if (!aside || !grip) {
    return;
  }
  let startX = 0;
  let startWidth = 0;
  let width = 0;
  const onMove = (event) => {
    width = applySidebarWidth(aside, startWidth + event.clientX - startX);
  };
  const onUp = (event) => {
    grip.removeEventListener("pointermove", onMove);
    grip.removeEventListener("pointerup", onUp);
    grip.removeEventListener("pointercancel", onUp);
    if (grip.hasPointerCapture?.(event.pointerId)) {
      grip.releasePointerCapture(event.pointerId);
    }
    if (width && width !== startWidth) {
      handlers.onCommit?.(width);
    }
  };
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    startX = event.clientX;
    startWidth = aside.getBoundingClientRect().width;
    width = clampSidebarWidth(startWidth);
    grip.setPointerCapture?.(event.pointerId);
    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", onUp);
    grip.addEventListener("pointercancel", onUp);
  });
}
/**
 * 附件列表（M3-T8）：条数与 `document.json.attachments` 一致；点击定位正文附件块，
 * 右键给出导出/删除（页面内自绘菜单，D12）。损坏条目带徽标（R-5.3.3 第 4 条）。
 * @param {HTMLElement} listEl 列表容器
 * @param {Array<{id: string, name: string, size: number, status: string}>} items 附件条目
 * @param {{onLocate?: (item: object) => void, onMenu?: (item: object, event: MouseEvent) => void}} handlers
 */
export function renderAttachments(listEl, items, handlers = {}) {
  listEl.textContent = "";
  const shown = Array.isArray(items) ? items : [];
  if (shown.length === 0) {
    const empty = document.createElement("div");
    empty.className = "attach-empty";
    empty.textContent = "暂无附件";
    listEl.append(empty);
    return;
  }
  for (const item of shown) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "attach-item";
    button.dataset.id = item.id;
    button.dataset.status = item.status === "damaged" ? "damaged" : "ok";
    button.title = item.name || item.id;
    const name = document.createElement("span");
    name.className = "attach-name";
    name.textContent = item.name || item.id;
    const meta = document.createElement("span");
    meta.className = "attach-meta";
    const type = extensionOf(item.name ?? "").toUpperCase() || "文件";
    meta.textContent = `${type} · ${formatSize(item.size ?? 0)}`;
    button.append(name, meta);
    if (item.status === "damaged") {
      const badge = document.createElement("span");
      badge.className = "attach-badge";
      badge.dataset.kind = "error";
      badge.textContent = "内容损坏";
      button.append(badge);
    }
    button.addEventListener("click", () => handlers.onLocate?.(item));
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      handlers.onMenu?.(item, event);
    });
    listEl.append(button);
  }
}

// --- 自动草稿（M2-T10，R-5.2.12）---

// 距上次输入这么久才落一份：打字过程中不反复写库。
const DRAFT_IDLE_MS = 5000;
// 连续输入时也必须按这个间隔落一份（"间隔 ≤30 秒"）。
const DRAFT_INTERVAL_MS = 30000;
// 检查节拍；只读内存里的几个数字，不碰正文。
const DRAFT_TICK_MS = 5000;

/** 恢复的草稿未保存，标题要标注来源（design 2.6.8）。 */
export const DRAFT_SUFFIX = "（恢复的草稿）";

/**
 * 把草稿时间说成人话，横幅只给"几分钟前"级别的精度。
 * @param {number} at 草稿写入时间（毫秒）
 * @returns {string} 例如"刚刚""12 分钟前"
 */
export function draftAge(at) {
  const ms = Math.max(0, Date.now() - Number(at || 0));
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) {
    return "刚刚";
  }
  if (minutes < 60) {
    return `${minutes} 分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} 小时前`;
  }
  return `${Math.floor(hours / 24)} 天前`;
}

/**
 * 草稿排程：文档脏且距上次输入 ≥5 秒写一份，持续输入时最多每 30 秒写一份。
 * 写入失败即停用并回调，编辑与手动保存不受影响（spec 5.5.3 第 4 条）。
 * @param {{
 *   api: object,
 *   snapshot: () => {path: string, title: string, source: string, dirty: boolean},
 *   onUnavailable?: (reply: object) => void,
 * }} options 依赖与取数回调
 */
export function createDraftKeeper({ api, snapshot, onUnavailable }) {
  let lastInput = 0;
  let firstDirty = 0;
  let lastPut = 0;
  let lastSource = null;
  let stopped = false;

  async function put() {
    const doc = snapshot();
    if (stopped || !doc.dirty || doc.source === lastSource) {
      return;
    }
    const reply = await api.draft.put(doc.path, doc.source, doc.title);
    if (stopped) {
      return;
    }
    if (!reply.ok) {
      stopped = true;
      onUnavailable?.(reply);
      return;
    }
    lastPut = Date.now();
    lastSource = doc.source;
  }

  function tick() {
    if (stopped) {
      return;
    }
    const doc = snapshot();
    if (!doc.dirty) {
      lastInput = 0;
      firstDirty = 0;
      lastSource = doc.source;
      return;
    }
    const now = Date.now();
    if (!firstDirty) {
      firstDirty = now;
    }
    const idle = lastInput > 0 && now - lastInput >= DRAFT_IDLE_MS;
    const overdue = now - (lastPut || firstDirty) >= DRAFT_INTERVAL_MS;
    if (idle || overdue) {
      void put();
    }
  }

  const timer = window.setInterval(tick, DRAFT_TICK_MS);

  return {
    /** 每次把正文提交给 Go 后调用，作为"距上次输入"的起点。 */
    noteInput() {
      if (stopped) {
        return;
      }
      const now = Date.now();
      lastInput = now;
      if (!firstDirty) {
        firstDirty = now;
      }
    },
    /** 保存成功后归零：草稿已清，下一次脏从头计时（R-5.2.12）。 */
    reset() {
      lastInput = 0;
      firstDirty = 0;
      lastPut = 0;
      lastSource = snapshot().source;
    },
    /** 恢复草稿后等同于刚输入，5 秒内会写回同一份草稿。 */
    get stopped() {
      return stopped;
    },
    stop() {
      stopped = true;
      window.clearInterval(timer);
    },
  };
}

/**
 * 插入附件的第一步（M3-T4）：先按未确认插入，Go 侧对 >20MB 返回
 * `E_CONFIRM_REQUIRED`，此时页面内确认并带 `allowLarge=true` 重试；
 * 取消则返回 `CANCEL`，调用方不得改动正文与附件列表（R-5.3.9）。
 * @param {{attach: {insertFiles: Function}}} api ipc 封装
 * @param {string[]} paths 待插入的本地路径
 * @param {(text: string) => Promise<boolean>} ask 页面内确认框
 * @returns {Promise<object>} 归一后的插入回包，`items` 为已登记记录
 */
export async function insertPaths(api, paths, ask) {
  const list = Array.isArray(paths) ? paths.filter((path) => typeof path === "string" && path) : [];
  if (list.length === 0) {
    return { ok: false, code: "E_BAD_ARG", message: "没有可插入的文件", hint: "", items: [] };
  }
  return withConfirm(
    await api.attach.insertFiles(list, false),
    () => api.attach.insertFiles(list, true),
    ask,
  );
}

/**
 * 插入字节来源（M3-T5）：剪贴板与拖放拿不到路径时按字节交给 Go。
 * @param {{attach: {insertBytes: Function}}} api ipc 封装
 * @param {string} name 原始文件名
 * @param {Uint8Array} bytes 文件内容
 * @param {(text: string) => Promise<boolean>} ask 页面内确认框
 * @returns {Promise<object>} 归一后的插入回包
 */
export async function insertBlob(api, name, bytes, ask) {
  if (!bytes || bytes.length === 0) {
    return { ok: false, code: "E_ATTACH_EMPTY", message: "文件内容为空", hint: "", items: [] };
  }
  return withConfirm(
    await api.attach.insertBytes(name, bytes, false),
    () => api.attach.insertBytes(name, bytes, true),
    ask,
  );
}

/**
 * 超过 20MB 才需要确认：`E_CONFIRM_REQUIRED` → 页面内确认 → 带 `allowLarge` 重试。
 * @param {object} first 首次回包
 * @param {() => Promise<object>} retry 确认后的重试
 * @param {(text: string) => Promise<boolean>} ask 页面内确认框
 * @returns {Promise<object>} 最终回包
 */
async function withConfirm(first, retry, ask) {
  if (first.ok || first.code !== "E_CONFIRM_REQUIRED") {
    return first;
  }
  const agreed = typeof ask === "function" ? await ask(`${first.message}：${first.hint}`) : false;
  if (!agreed) {
    return { ...first, ok: false, code: "CANCEL", message: "已取消插入", hint: "" };
  }
  return retry();
}

/**
 * 显式删除附件（M3-T6，R-5.3.7）：正文仍引用时 Go 侧回 `E_CONFIRM_REQUIRED`，
 * 页面内确认后才带 `confirmed=true` 重试；取消则附件与引用都保留。
 * @param {object} api ipc 封装
 * @param {string} id 附件 id
 * @param {(text: string) => Promise<boolean>} ask 页面内确认框
 * @returns {Promise<object>} 归一后的回包
 */
export async function deleteAttachment(api, id, ask) {
  return withConfirm(
    await api.doc.deleteAttachment(id, false),
    () => api.doc.deleteAttachment(id, true),
    ask,
  );
}

/**
 * 导出附件（M3-T7，R-5.3.8）：路径由系统另存为对话框给出，取消时直接返回取消回包。
 * @param {object} api ipc 封装
 * @param {{id: string, name: string}} item 附件条目
 * @returns {Promise<object>} 归一后的回包；取消时 `code` 为 `CANCEL`
 */
export async function exportAttachment(api, item) {
  const picked = await api.pickExportPath(item?.name ?? "");
  if (!picked.ok) {
    return picked;
  }
  const done = await api.doc.exportAttachment(item.id, picked.path);
  // path 随结果返回：降级面板导出后要接着用系统默认程序打开同一个文件（design 2.4.5）。
  return { ...done, path: picked.path };
}

/**
 * 导出为 HTML（作者反馈）：另存为对话框给路径，页面生成单文件 HTML 后由 Go 侧写盘。
 * 取消时不生成、不写盘；导出只新增目标文件，不修改文档、附件与清单。
 * @param {object} api ipc 封装
 * @param {string} title 文档标题（默认文件名）
 * @param {() => Promise<{html: string, warnings: string[]}>} build 生成 HTML 文本的回调
 * @returns {Promise<object>} 归一后的回包；取消时 `code` 为 `CANCEL`
 */
export async function exportHtml(api, title, build) {
  const picked = await api.pickExportHtmlPath(title);
  if (!picked.ok) {
    return picked;
  }
  const built = await build();
  const done = await api.exportHtml(picked.path, built.html);
  return { ...done, path: picked.path, warnings: built.warnings ?? [] };
}

/**
 * 拖放判定（M3-T5，R-5.3.10）：单个 `.doci` → 打开；不含 `.doci` → 全部插入；
 * 其余（混合类型或多个 `.doci`）→ 先让作者选择。
 * @param {string[]} paths 拖入的绝对路径
 * @returns {{kind: "none"|"open"|"insert"|"ask", path: string, inserts: string[]}} 判定结果
 */
export function decideDrop(paths) {
  const list = Array.isArray(paths) ? paths.filter((path) => typeof path === "string" && path) : [];
  const docs = list.filter((path) => /\.doci$/i.test(path));
  const others = list.filter((path) => !/\.doci$/i.test(path));
  if (list.length === 0) {
    return { kind: "none", path: "", inserts: [] };
  }
  if (docs.length === 1 && others.length === 0) {
    return { kind: "open", path: docs[0], inserts: [] };
  }
  if (docs.length === 0) {
    return { kind: "insert", path: "", inserts: others };
  }
  return { kind: "ask", path: docs[0], inserts: others };
}
