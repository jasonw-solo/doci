import { actionForKey, createActions, shortcutText } from "/assets/js/actions.js";
import { api } from "/assets/js/ipc.js";
import { createTheme, SKIN_IDS } from "/assets/js/theme.js";
import { createEditor, parseMarkdownDoc } from "/assets/js/editor/index.js";
import { buildExportHtml } from "/assets/js/export.js";
import { createMenuBar } from "/assets/js/menu.js";
import { createToolbar } from "/assets/js/toolbar.js";
import { createTableTools } from "/assets/js/tabletools.js";
import { createImageTools } from "/assets/js/imagelayout.js";
import { applyHeadingNumbers } from "/assets/js/editor/numbering.js";
import { placePopup } from "/assets/js/popup.js";
import {
  kindOf,
  scrollToAttachment,
  setAttachmentDeleter,
  setAttachmentExporter,
  setAttachmentOpener,
  setAttachments,
} from "/assets/js/editor/attachment.js";
import {
  captureCursor,
  differenceSummary,
  restoreCursor,
  sameWithinWhitelist,
} from "/assets/js/editor/markdown.js";
import {
  collectHeadings,
  countWords,
  REFRESH_DELAY,
  renderOutline,
  scrollToHeading,
} from "/assets/js/editor/outline.js";
import { countMatches, replaceAll } from "/assets/js/editor/find.js";
import {
  applySidebarWidth,
  bindSidebarResizer,
  clampSidebarWidth,
  createDraftKeeper,
  decideDrop,
  deleteAttachment,
  draftAge,
  exportAttachment,
  exportHtml,
  DRAFT_SUFFIX,
  insertBlob,
  insertPaths,
  renderAttachments,
  renderRecents,
  SIDEBAR_DEFAULT,
  showWindowTitle,
} from "/assets/js/doc.js";

const host = document.getElementById("editor-host");
const sourceView = document.getElementById("source-view");
const statusEl = document.getElementById("status");
const linkDialog = document.getElementById("link-dialog");
const linkInput = document.getElementById("link-dialog-input");
const confirmDialog = document.getElementById("confirm-dialog");
const confirmTextEl = document.getElementById("confirm-dialog-text");
const confirmOk = document.getElementById("confirm-dialog-ok");
const confirmThird = document.getElementById("confirm-dialog-third");
const confirmBack = confirmDialog?.querySelector('button[value="cancel"]');
const openProgress = document.getElementById("open-progress");
const openProgressText = document.getElementById("open-progress-text");
const openProgressFill = document.getElementById("open-progress-fill");
const openProgressCancel = document.getElementById("open-progress-cancel");
// 超过 100MB 的容器才显示打开进度条（R-5.5.9）。
const LARGE_OPEN_BYTES = 100 * 1024 * 1024;
const previewDialog = document.getElementById("attach-dialog");
const previewHost = document.getElementById("attach-host");
const previewTitle = document.getElementById("attach-dialog-title");
const previewClose = document.getElementById("attach-dialog-close");
const outlineList = document.getElementById("outline-list");
const recentList = document.getElementById("recent-list");
const attachList = document.getElementById("attach-list");
const outlinePane = document.querySelector(".outline-pane");
const paneGrip = document.getElementById("pane-grip");
const attachMenu = document.getElementById("attach-menu");
const menuBar = document.getElementById("menu-bar");
const menuLayer = document.getElementById("menu-layer");
const toolbarRoot = document.getElementById("toolbar");
const shortcutsDialog = document.getElementById("shortcuts-dialog");
const shortcutList = document.getElementById("shortcut-list");
const aboutDialog = document.getElementById("about-dialog");
const aboutList = document.getElementById("about-list");
const aboutOpenDir = document.getElementById("about-open-dir");
const dataBanner = document.getElementById("data-banner");
const dataBannerText = document.getElementById("data-banner-text");
const DATA_MODE_LABELS = {
  portable: "便携",
  fallback: "回退",
  override: "命令行覆盖（仅本次）",
  readonly: "只读（不可写）",
};
const META_NOTICE_LABELS = {
  schema_too_new: "本地元数据由更高版本的 doci 创建，已保留原文件并以默认值启动",
  settings_too_new: "本地设置由更高版本的 doci 写入，已保留原设置并以默认值启动",
  metadata_unavailable: "本地元数据无法读取，已保留原文件并以默认值启动",
};
const draftBanner = document.getElementById("draft-banner");
const draftText = document.getElementById("draft-banner-text");
const countEl = document.getElementById("doc-count");
const findBar = document.getElementById("find-bar");
const findInput = document.getElementById("find-input");
const replaceInput = document.getElementById("replace-input");
const findCount = document.getElementById("find-count");
const diag = document.documentElement.dataset.diag ?? "";
// ReadChunk 的单次上限（design 2.4.5）是 4MB；这里每次只取 1MB，让每片 base64
// 解码的瞬时分配更小，100MB PDF 预览的进程组私有内存峰值更低（M4-T8 实测）。
const CHUNK_BYTES = 1024 * 1024;

// 当前文档的展示快照。真相在 Go 侧的 Session，这里只用于回显与默认值。
let current = { path: "", title: "未命名文档", dirty: false, readOnly: false };
// 编辑器句柄；正文提交与 setMarkdown 都经它（M2-T1）。
let docEditor = null;
// 双视图状态（M2-T2）：权威源副本、已提交副本、当前视图、切换前光标、失真摘要。
let canonicalSource = "";
let submittedSource = "";
let viewMode = "wysiwyg";
let savedCursor = null;
let lossyDiff = "";
// 侧栏显示状态（视图 → 侧栏，M4-T10）：只切 aside 的 hidden，不碰正文。
let sidebarVisible = true;
// 冒烟结论落盘后锁标题：保存等异步流程收尾时的 setStatus 不得覆盖取证字符串。
let titleLocked = false;
// 自动草稿排程（M2-T10）与横幅当前提示的那份草稿。
let draftKeeper = null;
let pendingDraft = null;
// 正在进行的打开（M5-T6）：取消标记与是否已进入大容器进度显示。
let opening = null;
// 事件轮询（M5-T6、design 2.6.2）：非空队列 150ms 一次，空队列退避 500ms。
let pollTimer = 0;

// 皮肤控制（M4-T6）：只改 html 的 data-skin/data-mode，不重建 DOM、不碰正文。
const theme = createTheme({ api });
// 动作注册表（M4-T9）：菜单项、工具栏按钮与快捷键都只读这一份表，
// 三个入口因此不会出现「菜单能做、快捷键做不到」的漂移。
const actions = createActions({
  editor: () => docEditor,
  state: () => current,
  view: () => viewMode,
  sidebar: () => sidebarVisible,
  prefs: () => theme.prefs(),
  status: (text, detail = "") => setStatus(text, detail),
  commands: {
    newDocument,
    openDocument,
    saveDocument,
    saveAsDocument,
    exportHtml: exportHtmlItem,
    openFind,
    openReplace,
    switchView,
    insertLink,
    insertAttachment,
    refreshAttachments,
    about,
    cycleSkin,
    quitApp,
    showShortcuts,
    setSkinChoice,
    toggleSidebar,
    cutSelection,
    copySelection,
    pasteClipboard,
    headingNumbering,
  },
});

// 菜单栏与工具栏（M4-T10/T11）：都只读上表；下拉层与菜单共用 closeAll 收敛。
const menu = createMenuBar({
  bar: menuBar,
  layer: menuLayer,
  actions,
  onRun: (id) => void actions.run(id),
  onFocusEditor: () => docEditor?.focus(),
  // 打开菜单前先收起附件右键菜单（两者互斥，design §2.4.8）。
  onOpening: () => closeAttachmentMenu(),
});
const toolbar = createToolbar({
  root: toolbarRoot,
  actions,
  menu,
  // 源码视图与只读文档下 15 个控件全部禁用但不隐藏（R-5.2.22）。
  blocked: () => {
    if (!docEditor) {
      return "编辑器尚未就绪";
    }
    if (current.readOnly) {
      return "只读文档不可编辑";
    }
    if (viewMode === "source") {
      return "源码视图下不可用";
    }
    return "";
  },
});
// 表格上下文工具条（作者反馈）：光标进入表格时显示在表格旁，按钮同样走动作注册表。
const tableTools = createTableTools({
  editor: () => docEditor,
  actions,
  visible: () => current.readOnly !== true && viewMode === "wysiwyg",
});
// 图片布局工具条（作者反馈）：选中图片附件时显示在图片旁，调整宽度与对齐。
const imageTools = createImageTools({
  editor: () => docEditor,
  actions,
  visible: () => current.readOnly !== true && viewMode === "wysiwyg",
});
// 冒烟取证：插入附件的可见入口来自工具栏 #15（D-UI1）。
const attachEntry = toolbar.buttons.find(
  (button) => button.dataset.actionId === "insert.attach",
);

function setStatus(text, detail = "") {
  statusEl.textContent = text;
  statusEl.title = detail;
  // 窗口标题只跟文档标题走（R-5.1.11）；冒烟结论落盘后不得再被覆盖。
  if (!titleLocked) {
    showWindowTitle(current.title);
  }
}

function statusOf(state) {
  if (state.readOnly) {
    return state.dirty ? "只读 · 有未保存修改" : "只读";
  }
  if (state.dirty) {
    return "未保存";
  }
  return state.path ? "已保存" : "新建文档";
}

function fail(prefix, reply) {
  setStatus(`${prefix}：${reply.message || reply.code || "未知错误"}`);
  statusEl.title = reply.hint || "";
  if (reply.detail) {
    console.warn(prefix, reply.code, reply.detail);
  }
}

function applyState(state) {
  if (!state.ok) {
    return;
  }
  current = {
    path: state.path,
    title: state.title || "未命名文档",
    dirty: state.dirty,
    readOnly: state.readOnly,
  };
  showWindowTitle(current.title);
  setStatus(statusOf(state), state.warnings.join("；"));
  // 只读状态决定"文件→保存"的启用与否（R-5.6.12 禁用项必须置灰）。
  menu.refresh();
  toolbar.refresh();
  tableTools.schedule();
  imageTools.schedule();
}

function logUi(level, event, message) {
  if (typeof api.log !== "function") {
    return;
  }
  void api.log(level, event, String(message ?? "").slice(0, 300)).catch(() => {});
}

function reportCrash(prefix, err) {
  const message = String(err?.message ?? err);
  setStatus(`${prefix}：${message.slice(0, 60)}`);
  console.error(err);
  logUi("ERROR", "ui.crash", `${prefix}: ${message}`);
}

/**
 * 链接地址输入（M4-T12）：页面内文本输入，只收 URL，不采集文件路径。
 * 回车提交由 handleKeydown 统一处理（M4-T9）：全仓只有这一处 keydown 监听。
 * @returns {Promise<string>} 链接地址，取消返回空串
 */
function askLinkHref() {
  return new Promise((resolve) => {
    linkInput.value = "https://";
    linkDialog.returnValue = "";
    linkDialog.addEventListener(
      "close",
      () => {
        resolve(linkDialog.returnValue === "ok" ? linkInput.value.trim() : "");
      },
      { once: true },
    );
    linkDialog.showModal();
    linkInput.focus();
    linkInput.select();
  });
}

/**
 * 页面内选择框（M3-T5、M5-T6）：`window.confirm` 会阻塞 WebView2 的脚本线程，
 * 一律走 `<dialog>`；回车等同主按钮，Esc 返回空串。
 * @param {string} text 需要作者决定的说明
 * @param {string} primary 主按钮文案
 * @param {string} secondary 次按钮文案（确认框里的"取消"）
 * @param {string} [third] 第三按钮文案（如"不保存"）；为空时隐藏
 * @returns {Promise<"primary"|"secondary"|"third"|"">} 选择结果
 */
function askChoice(text, primary, secondary, third = "") {
  return new Promise((resolve) => {
    confirmTextEl.textContent = text;
    confirmDialog.returnValue = "";
    confirmOk.textContent = primary;
    confirmOk.value = "primary";
    confirmBack.textContent = secondary;
    confirmBack.value = "secondary";
    confirmThird.textContent = third;
    confirmThird.value = "third";
    confirmThird.hidden = !third;
    // 复用同一个 dialog：结束后把按钮恢复成"继续/取消"，不影响确认框。
    const restore = () => {
      confirmOk.textContent = "继续";
      confirmOk.value = "ok";
      confirmBack.textContent = "取消";
      confirmBack.value = "cancel";
      confirmThird.hidden = true;
    };
    confirmDialog.addEventListener(
      "close",
      () => {
        const answer = confirmDialog.returnValue;
        restore();
        const known = answer === "primary" || answer === "secondary" ||
          (Boolean(third) && answer === "third");
        resolve(known ? answer : "");
      },
      { once: true },
    );
    confirmDialog.showModal();
    confirmOk.focus();
  });
}

/**
 * 未保存修改三选项（R-5.5.2、R-5.5.4）：主按钮"保存并…"、第三按钮"放弃/不保存"，
 * 中间固定是"取消"。
 * @param {string} text 说明文字
 * @param {string} saveLabel 主按钮（保存并打开/保存并退出/保存并新建）
 * @param {string} discardLabel 第三按钮（放弃修改并打开/不保存/放弃修改并新建）
 * @returns {Promise<"save"|"discard"|"">}
 */
async function askUnsaved(text, saveLabel, discardLabel) {
  const answer = await askChoice(text, saveLabel, "取消", discardLabel);
  if (answer === "primary") {
    return "save";
  }
  return answer === "third" ? "discard" : "";
}

/**
 * 二次确认（M3-T4）：超过 20MB 的附件必须由作者明确同意才插入。
 * @param {string} text 需要用户确认的说明
 * @returns {Promise<boolean>} 是否确认
 */
function askConfirm(text) {
  return askChoice(text, "继续", "取消").then((answer) => answer === "primary");
}

function withExtension(path) {
  if (!path) {
    return "";
  }
  return /\.doci$/i.test(path) ? path : `${path}.doci`;
}

// --- 权威源提交：编辑器 400ms 防抖后调用；返回 false 表示 Go 侧拒绝 ---

async function commitSource(markdown) {
  const reply = await api.doc.setSource(markdown);
  if (!reply.ok) {
    fail("提交正文失败", reply);
    return false;
  }
  submittedSource = markdown;
  // 编辑器已把正文交给 Go，草稿排程据此重新计时（R-5.2.12）。
  current.dirty = true;
  draftKeeper?.noteInput();
  return true;
}

// --- 双视图（M2-T2）：只有 wysiwyg / source，无第三视图 ---

function renderView() {
  const isSource = viewMode === "source";
  host.hidden = isSource;
  sourceView.hidden = !isSource;

  // 源码视图下 15 个控件全部禁用（禁用不隐藏，R-5.2.22）。
  toolbar.refresh();
}

/**
 * 载入权威源并检测序列化保真：原文→文档→Markdown 的差异若超出白名单，
 * 说明该文档无法逐字往返（WARN_VIEW_DIFF 的触发条件）。
 * @param {string} source Markdown 权威源
 * @param {{resetHistory?: boolean}} [options] resetHistory=false 时保留撤销栈（替换等编辑动作）
 */
function loadIntoView(source, { resetHistory = true } = {}) {
  canonicalSource = source ?? "";
  submittedSource = canonicalSource;
  docEditor.setMarkdown(canonicalSource, { resetHistory });
  const back = docEditor.getMarkdown();
  lossyDiff = sameWithinWhitelist(canonicalSource, back)
    ? ""
    : differenceSummary(canonicalSource, back);
  viewMode = "wysiwyg";
  savedCursor = null;
  renderView();
  // 载入后立即刷新大纲，不等输入节流（M2-T5）。
  window.clearTimeout(outlineTimer);
  refreshOutline();
}

/**
 * 把当前视图的文本同步到 Go 侧权威源；只在确有变化时提交。
 * @returns {Promise<boolean>}
 */
async function syncSource() {
  if (viewMode !== "source") {
    return docEditor.flush();
  }
  const text = sourceView.value;
  if (text === submittedSource) {
    return true;
  }
  if (!(await commitSource(text))) {
    return false;
  }
  canonicalSource = text;
  return true;
}

async function switchView(target = "") {
  if (!docEditor) {
    return;
  }
  // 只有两个视图且互斥，目标与当前相同则不动（按钮可重复点击）。
  const to = target || (viewMode === "wysiwyg" ? "source" : "wysiwyg");
  if (to === viewMode) {
    return;
  }
  try {
    if (viewMode === "wysiwyg") {
      // 记录语义位置后再提交：flush 可能重建文档，位置必须在此前取。
      savedCursor = captureCursor(docEditor.instance);
      if (!(await docEditor.flush())) {
        return;
      }
      canonicalSource = docEditor.committedMarkdown();
      sourceView.value = canonicalSource;
      viewMode = "source";
      renderView();
      tableTools.refresh();
      imageTools.refresh();
      sourceView.focus();
      if (lossyDiff) {
        // WARN_VIEW_DIFF（spec 5.2.3 第 5 条）：源码视图显示权威源原文。
        setStatus("视图切换检测到格式化差异，已保留原文本", `WARN_VIEW_DIFF 查看差异：${lossyDiff}`);
        return;
      }
      setStatus(statusOf(current), "");
      return;
    }

    const text = sourceView.value;
    docEditor.setMarkdown(text);
    canonicalSource = text;
    viewMode = "wysiwyg";
    renderView();
    if (savedCursor) {
      restoreCursor(docEditor.instance, savedCursor);
      savedCursor = null;
    }
    docEditor.focus();
    tableTools.schedule();
    imageTools.schedule();
    const back = docEditor.getMarkdown();
    lossyDiff = sameWithinWhitelist(text, back) ? "" : differenceSummary(text, back);
    if (text !== submittedSource && !(await commitSource(text))) {
      return;
    }
    if (lossyDiff) {
      setStatus("视图切换检测到格式化差异，已保留原文本", `WARN_VIEW_DIFF 查看差异：${lossyDiff}`);
      return;
    }
    setStatus(statusOf(current), "");
  } catch (err) {
    reportCrash("切换视图失败", err);
  }
}

// --- 大纲与字数（M2-T5）：文档变化后按 REFRESH_DELAY 节流刷新 ---

let outlineTimer = 0;

/**
 * 重画大纲列表与状态栏字数。口径：中文按字，连续西文/数字串按词。
 */
function refreshOutline() {
  if (!docEditor) {
    return;
  }
  const { view, state } = docEditor.instance;
  renderOutline(outlineList, collectHeadings(state.doc), (pos) => {
    scrollToHeading(view, pos);
  });
  const count = countWords(state.doc.textContent);
  countEl.textContent = `字数 ${count.chars} · 词数 ${count.words}`;
  countEl.title = "字数按中文字符计；词数按连续西文/数字串计";
}

/** 输入后的节流刷新：连续键入只保留最后一次。 */
function scheduleOutline() {
  window.clearTimeout(outlineTimer);
  outlineTimer = window.setTimeout(refreshOutline, REFRESH_DELAY);
}

// --- 附件（M2-T4）：清单刷新与预览面板 ---

/**
 * 用清单覆盖编辑器里的附件表，供卡片与图片查找名称/大小/状态。
 * @returns {Promise<Array<object>>} 清单条目
 */
async function refreshAttachments() {
  const reply = await api.doc.attachments();
  if (!reply.ok) {
    fail("读取附件列表失败", reply);
    return [];
  }
  setAttachments(reply.items);
  // 侧栏列表的唯一写入点：条数与 document.json.attachments 一致（M3-T8）。
  renderAttachments(attachList, reply.items, {
    onLocate: locateAttachment,
    onMenu: openAttachmentMenu,
  });
  return reply.items;
}

/**
 * 点击列表项定位正文附件块（M3-T8）：找不到就说明正文没有引用它。
 * @param {{id: string, name: string}} item 附件条目
 */
function locateAttachment(item) {
  const view = docEditor?.instance?.view;
  if (!view) {
    setStatus("正文未就绪");
    return false;
  }
  const found = scrollToAttachment(view, item.id);
  setStatus(found ? `已定位到附件 ${item.name}` : `正文没有引用 ${item.name}`);
  return found;
}

/**
 * 附件右键菜单（M3-T8，D12）：页面内自绘，坐标贴鼠标，越界回收到窗口内。
 * @param {{id: string, name: string}} item 附件条目
 * @param {MouseEvent} event 右键事件
 */
function openAttachmentMenu(item, event) {
  if (!attachMenu) {
    return;
  }
  attachMenu.dataset.id = item.id;
  attachMenu.dataset.name = item.name;
  // 损坏条目的内容不可读，导出按钮禁用（design §2.4.3）。
  const exportButton = attachMenu.querySelector('button[data-action="export"]');
  if (exportButton) {
    exportButton.disabled = item.status === "damaged";
  }
  attachMenu.hidden = false;
  placePopup(
    { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY },
    attachMenu,
    0,
  );
  attachMenu.querySelector("button")?.focus();
}

/** 关闭附件右键菜单。 */
function closeAttachmentMenu() {
  if (attachMenu) {
    attachMenu.hidden = true;
  }
}

/** 右键菜单的收尾：点外部、Esc、窗口失焦都要关掉（M3-T8）。 */
function bindAttachmentMenu() {
  if (!attachMenu) {
    return;
  }
  attachMenu.addEventListener("click", (event) => {
    const button = event.target.closest?.("button[data-action]");
    if (button && !button.disabled) {
      runAttachmentMenu(button.dataset.action);
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!attachMenu.hidden && !attachMenu.contains(event.target)) {
      closeAttachmentMenu();
    }
  });

  window.addEventListener("blur", closeAttachmentMenu);
}

/** 菜单动作（M3-T8）：导出与删除都走卡片上已实现的那两条链路。 */
async function runAttachmentMenu(action) {
  if (!attachMenu || attachMenu.hidden) {
    return;
  }
  const item = { id: attachMenu.dataset.id, name: attachMenu.dataset.name };
  closeAttachmentMenu();
  if (action === "export") {
    await exportAttachmentItem(item);
  } else if (action === "delete") {
    await removeAttachment(item);
  }
}

/**
 * 读完一个附件的字节。每次取 1MB（ReadChunk 上限 4MB），避免一次性传递过大文本（design §2.4.5）。
 * @param {string} id 附件 id
 * @param {number} [limit] 最多读多少字节；大文本只取前 2MB（R-5.4.10）
 */
async function readAttachmentBlob(id, limit = 0) {
  const chunks = [];
  let offset = 0;
  let type = "";
  for (let guard = 0; guard < 260; guard += 1) {
    const want = limit > 0 ? Math.min(CHUNK_BYTES, limit - offset) : CHUNK_BYTES;
    if (want <= 0) {
      break;
    }
    const reply = await api.doc.readChunk(id, offset, want);
    if (!reply.ok) {
      return reply;
    }
    // 每片立刻收进 Blob：不攒 Uint8Array，避免与最终 Blob 并存的 2× 峰值（design 2.8.1）。
    chunks.push(new Blob([reply.data]));
    type = reply.mime || type;
    offset = reply.offset + reply.data.length;
    if (reply.done || reply.data.length === 0) {
      break;
    }
  }
  return { ok: true, blob: new Blob(chunks, { type }) };
}

// 打开预览前的正文状态：关闭后原样恢复，预览不得改变滚动位置与光标（R-5.4.3）。
let previewOrigin = null;

function rememberPreviewOrigin() {
  previewOrigin = {
    scrollTop: host.scrollTop,
    cursor: docEditor ? captureCursor(docEditor.instance) : null,
  };
}

function restorePreviewOrigin() {
  if (!previewOrigin) {
    return;
  }
  host.scrollTop = previewOrigin.scrollTop;
  if (previewOrigin.cursor && docEditor) {
    restoreCursor(docEditor.instance, previewOrigin.cursor);
  }
  previewOrigin = null;
}

/**
 * 在预览面板里打开一个附件（阈值截断与消毒在 M4-T4/T5 补齐）。
 * 类别由 Go 侧 internal/preview 判定，页面只按 kind 分派（design §2.4.5）。
 * @param {{id: string, name: string}} item 附件条目
 */
async function openAttachmentPreview(item) {
  if (!previewDialog || !previewHost) {
    setStatus("附件预览不可用");
    return;
  }
  // 先问怎么预览：损坏条目在这里就拦住，不必读字节。
  const meta = await api.doc.attachmentMeta(item.id);
  if (!meta.ok) {
    setStatus(meta.message || "附件预览失败");
    fail("附件预览失败", meta);
    return;
  }
  const name = meta.name || item.name || item.id;
  previewTitle.textContent = name;
  previewHost.replaceChildren();
  const loading = document.createElement("div");
  loading.className = "doci-attach-loading";
  loading.textContent = "正在读取附件…";
  previewHost.append(loading);
  if (!previewDialog.open) {
    // 记住正文的滚动位置与光标：关闭预览后原样恢复（R-5.4.3）。
    rememberPreviewOrigin();
    previewDialog.showModal();
  }
  if (meta.corrupt) {
    loading.className = "doci-attach-failed";
    loading.textContent = "该附件条目已损坏，无法预览；可另存为后再试。";
    return;
  }
  // 大文本只读前 2MB：阈值判定在 Go 侧，页面按 plan.prefix 截取（R-5.4.10）。
  const limit = meta.plan.limited && meta.plan.prefix > 0 ? meta.plan.prefix : 0;
  const blob = await readAttachmentBlob(item.id, limit);
  if (!blob.ok) {
    loading.className = "doci-attach-failed";
    loading.textContent = blob.message || "附件读取失败";
    fail("附件读取失败", blob);
    return;
  }
  try {
    const { openPreview } = await import("/assets/js/preview/host.js");
    const viewed = {
      kind: meta.kind,
      name,
      blob: blob.blob,

      plan: meta.plan,
      // 降级面板的两个动作：另存为与导出后用系统默认程序打开（4.6.5 b/c）。
      actions: {
        saveAs: () => exportAttachmentItem(item),
        openWith: () => openExportedFile(item),
      },
    };
    const kind = await openPreview(previewHost, viewed);
    setStatus(`预览 ${name}`, kind);
  } catch (err) {
    reportCrash("预览失败", err);
  }
}

function bindPreviewPanel() {
  previewClose?.addEventListener("click", () => {
    if (previewDialog?.open) {
      previewDialog.close();
    }
  });
  // 关闭（按钮或 Escape）时释放预览实例与分片，并恢复正文滚动位置与光标。
  previewDialog?.addEventListener("close", () => {
    previewHost?.replaceChildren();
    void import("/assets/js/preview/host.js").then(({ closePreview }) => closePreview());
    restorePreviewOrigin();
  });
}

// --- 查找替换（M2-T6）：在 Markdown 权威源上计数，定位借源码视图选区 ---

let findTimer = 0;

/** 以当前权威源为准重新计数并回显。 */
function refreshFindCount() {
  const total = countMatches(docEditor?.getMarkdown() ?? "", findInput.value);
  findCount.textContent = String(total);
  return total;
}

/** 打开查找栏（Ctrl+F），焦点落到查找词输入框。 */
function openFind() {
  findBar.hidden = false;
  refreshFindCount();
  findInput.focus();
  findInput.select();
}

/** 关闭查找栏，焦点回正文。 */
function closeFind() {
  findBar.hidden = true;
  if (docEditor) {
    docEditor.focus();
  }
}

/** 打开查找替换栏并聚焦替换框（Ctrl+H）；替换与查找共用同一份计数。 */
function openReplace() {
  openFind();
  replaceInput.focus();
  replaceInput.select();
}

/**
 * 关于（帮助→关于）：状态栏写名称与版本，弹窗列出构建信息、WebView2 版本、
 * 文档格式版本、当前数据目录与模式，并提供"打开数据目录"（spec 4.2 第 2 条、6.6.7e）。
 */
async function about() {
  const info = await api.info();
  setStatus(`${info.name} ${info.version}`, `Go ${info.go} · 单文件 .doci 容器`);
  if (!aboutDialog || !aboutList) {
    return;
  }
  const data = await api.dataDir();
  const mode = data.mode || info.dataMode || "";
  const attempts = data.attempts.length ? data.attempts : info.dataAttempts ?? [];
  const rows = [
    ["版本", `${info.name || "doci"} ${info.version || ""}`],
    ["构建时间", info.buildTime || "开发构建（未注入）"],
    ["Go 版本", info.go || ""],
    ["WebView2 版本", info.webview2 || "未知"],
    ["文档格式版本", info.formatVersion || ""],
    ["当前数据目录", data.path || info.dataDir || "（内存，不落盘）"],
    ["当前模式", DATA_MODE_LABELS[mode] || mode],
  ];
  const notice = META_NOTICE_LABELS[info.metaNotice] || "";
  if (notice) {
    rows.push(["元数据提示", notice]);
  }
  if (Array.isArray(attempts) && attempts.length) {
    rows.push(["本次尝试", attempts.join("\n")]);
  }
  aboutList.replaceChildren();
  for (const [label, value] of rows) {
    const key = document.createElement("dt");
    key.textContent = label;
    const val = document.createElement("dd");
    val.textContent = value;
    aboutList.append(key, val);
  }
  if (aboutOpenDir) {
    aboutOpenDir.disabled = !(data.path || info.dataDir);
  }
  if (!aboutDialog.open) {
    aboutDialog.showModal();
  }
}

/** 打开数据目录：绝对路径先经 Go 侧校验，再交给资源管理器。 */
async function openDataDirectory() {
  const info = await api.info();
  const dir = info.dataDir || "";
  if (!dir) {
    setStatus("当前没有可打开的数据目录");
    return;
  }
  const reply = await api.reveal(dir);
  if (!reply.ok) {
    fail("打开数据目录失败", reply);
  }
}

/**
 * 启动横幅（spec 5.5.3 第 3 条、6.6.7c）：两处目录均不可写时提示不落盘，
 * 或数据目录模式与上次不同（如便携→回退）时提示不自动迁移。
 * @param {object} info AppService.Info 的回包
 */
function showDataNotices(info) {
  if (!dataBanner || !dataBannerText) {
    return;
  }
  const notice = META_NOTICE_LABELS[info.metaNotice] || "";
  if (notice) {
    dataBannerText.textContent = notice;
    dataBanner.hidden = false;
  } else if (info.dataMode === "readonly") {
    dataBannerText.textContent = "数据目录不可写，设置与最近记录不会被保存";
    dataBanner.hidden = false;
  } else if (info.dataModeChanged) {
    const from = DATA_MODE_LABELS[info.dataPrevMode] || info.dataPrevMode || "";
    const to = DATA_MODE_LABELS[info.dataMode] || info.dataMode;
    dataBannerText.textContent = `数据目录模式已从${from}切换为${to}，数据不会自动迁移`;
    dataBanner.hidden = false;
  }
}

function bindDataBanner() {
  document.getElementById("data-banner-detail")?.addEventListener("click", () => void about());
  document.getElementById("data-banner-close")?.addEventListener("click", () => {
    if (dataBanner) {
      dataBanner.hidden = true;
    }
  });
  aboutOpenDir?.addEventListener("click", () => void openDataDirectory());
}

/** 轮换到下一套皮肤（菜单的皮肤项与 view.skin.* 共用 theme 这一条链路）。 */
async function cycleSkin() {
  const current = theme.choice().skin;
  const next = SKIN_IDS[(SKIN_IDS.indexOf(current) + 1) % SKIN_IDS.length];
  const result = await theme.setSkin(next);
  setStatus(`皮肤：${result.skin}`, result.persisted ? "" : "偏好未能写入本地设置");
  menu.refresh();
  toolbar.refresh();
}

/** 退出（文件→退出）：走 Go 侧 App.Quit，未经确认不得丢弃未保存修改（R-5.5.4）。 */
async function quitApp() {
  await handleCloseRequest();
}

/**
 * 关闭窗口/退出的统一确认（R-5.5.4）：有未保存修改时三选项
 * （保存并退出 / 不保存 / 取消），取消则保持打开。
 */
async function confirmCloseRequest() {
  if (!current.dirty) {
    await api.quit();
    return;
  }
  const choice = await askUnsaved("当前文档有未保存修改，退出前是否保存？", "保存并退出", "不保存");
  if (!choice) {
    setStatus(statusOf(current));
    return;
  }
  if (choice === "save" && !(await saveDocument())) {
    return;
  }
  await api.quit();
}

/**
 * 系统关闭请求（close.request）：Go 侧关闭守卫拦下 Alt+F4 与标题栏关闭后入队，
 * 这里以 Go 侧会话为准刷新 dirty 再走三选项。
 */
async function handleCloseRequest() {
  try {
    const state = await api.doc.state();
    if (state.ok) {
      current = { ...current, dirty: state.dirty, readOnly: state.readOnly };
    }
  } catch (err) {
    console.warn("读取会话状态失败", err);
  }
  await confirmCloseRequest();
}

/** 快捷键一览（帮助→快捷键一览）：从注册表现算，不另存第二份文本表。 */
function showShortcuts() {
  if (!shortcutsDialog || !shortcutList) {
    return;
  }
  shortcutList.replaceChildren();
  for (const action of actions.list) {
    if (!action.shortcut) {
      continue;
    }
    const key = document.createElement("dt");
    key.textContent = shortcutText(action.shortcut);
    const label = document.createElement("dd");
    label.textContent = action.label;
    shortcutList.append(key, label);
  }
  if (!shortcutsDialog.open) {
    shortcutsDialog.showModal();
  }
}

/** 选皮肤（视图→皮肤）：system 走跟随系统，其余直接写 data-skin。 */
async function setSkinChoice(skin) {
  const result =
    skin === "system" ? await theme.setFollowSystem(true) : await theme.setSkin(skin);
  setStatus(`皮肤：${result.skin}`, result.persisted ? "" : "偏好未能写入本地设置");
  menu.refresh();
  toolbar.refresh();
}

/** 侧栏开关（视图→侧栏）：只切 aside 的 hidden，不碰正文与光标。 */
function toggleSidebar() {
  sidebarVisible = !sidebarVisible;
  if (outlinePane) {
    outlinePane.hidden = !sidebarVisible;
  }
  if (paneGrip) {
    paneGrip.hidden = !sidebarVisible;
  }
  menu.refresh();
  tableTools.schedule();
  imageTools.schedule();
}

/**
 * 恢复侧栏宽度（M5-T4，spec 6.6.4）：没有保存过或读取失败时用默认宽度。
 * @returns {Promise<number>} 实际应用的宽度
 */
async function restoreSidebarWidth() {
  let width = SIDEBAR_DEFAULT;
  try {
    const reply = await api.windowState.get();
    if (reply.ok && reply.found) {
      width = reply.sidebarW;
    }
  } catch (err) {
    console.warn("窗口状态读取失败", err);
  }
  return applySidebarWidth(outlinePane, width);
}

/**
 * 拖动结束后保存侧栏宽度；写不进去只记日志，界面保持当前宽度。
 * @param {number} width 松开时的宽度
 */
async function saveSidebarWidth(width) {
  try {
    const reply = await api.windowState.set({ sidebarW: width });
    if (!reply.ok) {
      console.warn("侧栏宽度保存失败", reply.code);
    }
  } catch (err) {
    console.warn("侧栏宽度保存失败", err);
  }
}

/** 剪切选区：焦点回正文后走浏览器剪贴板（ProseMirror 的序列化），与 Ctrl+X 一致。 */
function cutSelection() {
  docEditor?.focus();
  document.execCommand("cut");
}

/** 复制选区：与 Ctrl+C 一致，只读文档同样可用。 */
function copySelection() {
  docEditor?.focus();
  document.execCommand("copy");
}

/**
 * 多级标题编号（作者反馈）：按全文大纲为所有级别标题添加或刷新编号。
 * 文档没有标题时只在状态栏说明，不改正文。
 */
function headingNumbering() {
  if (!docEditor) {
    return;
  }
  const changed = applyHeadingNumbers(docEditor.instance);
  if (changed === 0) {
    setStatus("文档中没有标题，未添加编号");
    return;
  }
  setStatus(`已更新 ${changed} 个标题编号`);
}

/** 粘贴（菜单/工具栏入口）：读系统剪贴板文本后插入正文；拒绝授权时提示用 Ctrl+V。 */
async function pasteClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      docEditor?.instance?.chain().focus().insertContent(text).run();
    }
  } catch (err) {
    setStatus("无法读取剪贴板", "可直接按 Ctrl+V 粘贴到正文");
  }
}

/**
 * 定位到上一处/下一处并选中：统一在源码视图里做，避免两套高亮实现。
 * @param {number} direction 1 下一处，-1 上一处
 */
async function locateMatch(direction) {
  const needle = findInput.value;
  if (!needle) {
    return;
  }
  const total = refreshFindCount();
  if (!total) {
    setStatus(`未找到"${needle}"`);
    return;
  }
  if (viewMode !== "source") {
    await switchView("source");
  }
  const text = sourceView.value;
  const haystack = text.toLowerCase();
  const target = needle.toLowerCase();
  const anchor = sourceView.selectionEnd || 0;
  const back = Math.max(0, anchor - needle.length - 1);
  let pos =
    direction > 0 ? haystack.indexOf(target, anchor) : haystack.lastIndexOf(target, back);
  if (pos < 0) {
    // 越过末尾（或开头）后回绕，保证连续点击可以循环。
    pos = direction > 0 ? haystack.indexOf(target) : haystack.lastIndexOf(target);
  }
  if (pos < 0) {
    return;
  }
  sourceView.focus();
  sourceView.setSelectionRange(pos, pos + needle.length);
  // textarea 不会自动把选区滚进视口，按行比例估算位置。
  const newlineCount = (s) => s.length - s.replace(/\n/g, "").length;
  const lines = Math.max(1, newlineCount(text) + 1);
  const lineHeight = sourceView.scrollHeight / lines;
  const line = newlineCount(text.slice(0, pos));
  sourceView.scrollTop = Math.max(0, line * lineHeight - sourceView.clientHeight / 2);
  const ordinal = countMatches(text.slice(0, pos), needle) + 1;
  setStatus(`查找"${needle}"：第 ${ordinal}/${total} 处`);
}

/** 全部替换：改权威源后整体装回视图，并提交 Go 侧。 */
async function replaceEvery() {
  const needle = findInput.value;
  if (!needle || !docEditor) {
    return;
  }
  const { text, count } = replaceAll(docEditor.getMarkdown(), needle, replaceInput.value);
  if (!count) {
    setStatus(`未找到"${needle}"`);
    return;
  }
  loadIntoView(text, { resetHistory: false });
  if (!(await commitSource(text))) {
    return;
  }
  refreshFindCount();
  setStatus(`已替换 ${count} 处`);
}

function bindFindBar() {
  findInput.addEventListener("input", () => {
    window.clearTimeout(findTimer);
    findTimer = window.setTimeout(refreshFindCount, 150);
  });
  // 回车与 Esc 由 handleKeydown 统一处理（M4-T9）。
  document.getElementById("find-prev")?.addEventListener("click", () => void locateMatch(-1));
  document.getElementById("find-next")?.addEventListener("click", () => void locateMatch(1));
  document.getElementById("find-replace-all")?.addEventListener("click", () => void replaceEvery());
  document.getElementById("find-close")?.addEventListener("click", closeFind);
}

// --- 自动草稿与恢复（M2-T10）---

/** 收起恢复横幅，忘掉待恢复的那份草稿。 */
function hideDraftBanner() {
  pendingDraft = null;
  if (draftBanner) {
    draftBanner.hidden = true;
  }
}

/**
 * 查一份草稿并在横幅上提示；没有草稿就收起横幅。
 * @param {string} path 文档路径，空字符串表示尚未保存的会话
 * @returns {Promise<boolean>} 横幅是否显示
 */
async function offerDraft(path) {
  if (!draftBanner) {
    return false;
  }
  try {
    const reply = await api.draft.take(path);
    if (!reply.ok || !reply.found) {
      hideDraftBanner();
      return false;
    }
    pendingDraft = reply;
    draftText.textContent = `发现未保存的草稿（${draftAge(reply.at)}）`;
    draftBanner.hidden = false;
    return true;
  } catch (err) {
    console.warn("草稿读取失败", err);
    return false;
  }
}

/** 把草稿装进当前文档；标题标注"（恢复的草稿）"（design 2.6.8）。 */
async function restoreDraft() {
  const draft = pendingDraft;
  hideDraftBanner();
  if (!draft || !docEditor) {
    return;
  }
  try {
    const reply = await api.doc.setSource(draft.source);
    if (!reply.ok) {
      fail("恢复草稿失败", reply);
      return;
    }
    applyState(await api.doc.state());
    loadIntoView(draft.source);
    draftKeeper?.noteInput();
    setStatus("已恢复草稿", `草稿时间 ${new Date(draft.at).toLocaleString()}`);
    // 恢复的草稿未保存，窗口标题标注来源（design 2.6.8）；setStatus 会重写标题，放在其后。
    showWindowTitle(`${current.title}${DRAFT_SUFFIX}`);
  } catch (err) {
    reportCrash("恢复草稿失败", err);
  }
}

/** 删除横幅提示的那份草稿。 */
async function deleteDraft() {
  const draft = pendingDraft;
  hideDraftBanner();
  if (!draft) {
    return;
  }
  const reply = await api.draft.drop(draft.key);
  if (!reply.ok) {
    fail("删除草稿失败", reply);
    return;
  }
  setStatus("草稿已删除");
}

/**
 * 保存成功后清除草稿（R-5.2.12）；未保存会话的草稿一并清掉。
 * @param {...string} paths 要清理的文档路径
 */
async function clearDraft(...paths) {
  for (const path of new Set(paths)) {
    const reply = await api.draft.drop(path);
    if (!reply.ok) {
      console.warn("草稿清除失败", reply.code);
    }
  }
}

function bindDraftBar() {
  document.getElementById("draft-restore")?.addEventListener("click", () => void restoreDraft());
  document.getElementById("draft-ignore")?.addEventListener("click", hideDraftBanner);
  document.getElementById("draft-delete")?.addEventListener("click", () => void deleteDraft());
}

// --- 文档动作 ---

async function saveDocument() {
  if (!docEditor) {
    return false;
  }
  // 只读文档的 Ctrl+S 转交另存为，不发 Doc.Save（R-5.5.8、design 2.6.9）。
  if (current.readOnly) {
    return await saveAsDocument();
  }
  setStatus("保存中…");
  try {
    if (!(await syncSource())) {
      return false;
    }
    let reply = await api.doc.save();
    if (!reply.ok && reply.code === "E_BAD_ARG") {
      // 尚无路径：走另存为，默认文件名沿用标题（spec R-5.1.3）。
      return await saveAsDocument();
    }
    if (!reply.ok) {
      fail("保存失败", reply);
      return false;
    }
    applyState(reply);
    hideDraftBanner();
    draftKeeper?.reset();
    // 保存成功即清草稿（R-5.2.12）；未保存会话的那份也要清。
    await clearDraft("", reply.path);
    await refreshRecents();
    return true;
  } catch (err) {
    reportCrash("保存失败", err);
    return false;
  }
}

/**
 * 另存为：先 flush 再问路径（Ctrl+Shift+S 与首次保存共用）。
 * @returns {Promise<boolean>} 是否真的写入成功（取消或失败为 false）
 */
async function saveAsDocument() {
  if (!docEditor) {
    return false;
  }
  if (!(await syncSource())) {
    return false;
  }
  // 另存为的路径只来自系统保存对话框（R-5.1.16）：页面不拼路径、不弹路径输入框。
  const picked = await api.pickSaveDocAs(current.title);
  if (!picked.ok || !picked.path) {
    if (!picked.ok && picked.code !== "CANCEL") {
      fail("另存为失败", picked);
      return false;
    }
    // R-5.1.17：取消不得改变任何状态。有未保存修改时回到"未保存"，
    // 已保存文档则不留"已保存"字样。
    setStatus(current.dirty ? statusOf(current) : "已取消另存为");
    return false;
  }
  const previousPath = current.path;
  try {
    const reply = await api.doc.saveAs(picked.path);
    if (!reply.ok) {
      fail("另存为失败", reply);
      return false;
    }
    applyState(reply);
    hideDraftBanner();
    draftKeeper?.reset();
    // 另存为后旧路径那份草稿也该消失。
    await clearDraft(previousPath, "", reply.path);
    await refreshRecents();
    return true;
  } catch (err) {
    reportCrash("另存为失败", err);
    return false;
  }
}


/** 给选区加链接（Ctrl+K）。地址走页面内文本输入 askLinkHref()。 */
async function insertLink() {
  if (!docEditor) {
    return;
  }
  const href = await askLinkHref();
  if (!href) {
    setStatus(statusOf(current));
    return;
  }
  docEditor.instance.chain().focus().extendMarkRange("link").setLink({ href }).run();
  setStatus(`已插入链接 ${href}`);
}

/**
 * 光标处插入附件块（M3-T5）：清单先刷新，NodeView 才不会先画成失效引用。
 * @param {Array<{id: string, name: string, size: number, mime: string, entry: string, duplicated: boolean}>} items
 */
function placeAttachments(items) {
  const nodes = (items ?? []).map((item) => ({
    type: "dociAttachment",
    attrs: { id: item.id, name: item.name, image: kindOf(item.name) === "image" },
  }));
  if (nodes.length > 0) {
    docEditor.instance.chain().focus().insertContent(nodes).run();
  }
}

/**
 * 插入附件（M3-T4/T5）：超过 20MB 时 Go 侧回 `E_CONFIRM_REQUIRED`，这里弹页面内确认后
 * 带 `allowLarge` 重试；取消则什么都不登记（R-5.3.9）。成功后光标处插入附件块。
 * @param {string[]} paths 待插入的本地路径
 * @returns {Promise<object>} 插入结果，调用方可用 `items` 判断是否新增
 */
async function insertAttachments(paths) {
  const reply = await insertPaths(api, paths, askConfirm);
  return finishInsert(reply);
}

/**
 * 按字节插入（M3-T5 剪贴板/拖放无路径的情况）。
 * @param {Array<File>} files 来自剪贴板或拖放的文件
 * @returns {Promise<object>} 最后一次插入结果
 */
async function insertFilesAsBytes(files) {
  let last = { ok: false, code: "E_BAD_ARG", message: "没有可插入的文件", hint: "", items: [] };
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    last = await finishInsert(await insertBlob(api, file.name, bytes, askConfirm));
    if (!last.ok) {
      break;
    }
  }
  return last;
}

/**
 * 插入结果的统一收尾：刷新清单 → 插入节点 → 状态栏说明。
 * @param {object} reply `insertPaths`/`insertBlob` 的回包
 * @returns {Promise<object>} 原样返回，供调用方判断
 */
async function finishInsert(reply) {
  if (!reply.ok) {
    if (reply.code === "CANCEL") {
      setStatus(statusOf(current));
    } else {
      fail("插入附件失败", reply);
    }
    return reply;
  }
  await refreshAttachments();
  placeAttachments(reply.items);
  const duplicated = reply.items.filter((item) => item.duplicated).length;
  setStatus(
    `已插入 ${reply.items.length - duplicated} 个附件`,
    duplicated > 0 ? `${duplicated} 个已存在相同附件` : "",
  );
  return reply;
}

/**
 * 显式删除一个附件（M3-T6）：正文仍引用时先弹页面内确认，取消则什么都不变；
 * 删除后重刷清单，正文里的引用自动变成失效引用（R-5.3.7、6.3.4）。
 * @param {{id: string, name: string}} item 附件条目
 */
async function removeAttachment(item) {
  const reply = await deleteAttachment(api, item.id, askConfirm);
  if (!reply.ok) {
    if (reply.code === "CANCEL") {
      setStatus(statusOf(current));
    } else {
      fail("删除附件失败", reply);
    }
    return reply;
  }
  await refreshAttachments();
  setStatus(`已删除附件 ${item.name}`);
  return reply;
}

/**
 * 附件导出（M3-T7，R-5.3.8）：系统另存为对话框给路径，Go 侧只读容器，
 * 因此导出不改清单、也不触发保存。
 * @param {{id: string, name: string}} item 附件条目
 */
async function exportAttachmentItem(item) {
  const reply = await exportAttachment(api, item);
  if (!reply.ok) {
    if (reply.code === "CANCEL") {
      setStatus(statusOf(current));
    } else {
      fail("导出附件失败", reply);
    }
    return reply;
  }
  setStatus(`已导出 ${item.name}`);
  return reply;
}

/**
 * 导出为 HTML（作者反馈）：当前视图的最新正文 → 单文件 HTML（附件内嵌、公式排版），
 * 路径由系统另存为对话框给出，Go 侧写盘；不修改文档、附件与清单。
 */
async function exportHtmlItem() {
  if (!docEditor) {
    setStatus("编辑器尚未就绪");
    return;
  }
  const title = current.title || "未命名文档";
  const markdown = viewMode === "source" ? sourceView.value : docEditor.getMarkdown();
  let docNode;
  try {
    docNode = viewMode === "source" ? parseMarkdownDoc(markdown) : docEditor.instance.state.doc;
  } catch (err) {
    reportCrash("导出 HTML 失败", err);
    return;
  }
  let reply;
  try {
    reply = await exportHtml(api, title, () => buildExportHtml({ api, doc: docNode, title }));
  } catch (err) {
    setStatus("导出 HTML 失败", err?.message ?? String(err));
    return;
  }
  if (!reply.ok) {
    if (reply.code === "CANCEL") {
      setStatus(statusOf(current));
    } else {
      fail("导出 HTML 失败", reply);
    }
    return;
  }
  const notes = Array.isArray(reply.warnings) ? reply.warnings : [];
  setStatus(`已导出 HTML ${baseName(reply.path)}`, notes.join("；"));
}

/**
 * 降级面板的"用系统默认程序打开"（4.6.5 b/c）：先导出到作者指定的位置，
 * 再让系统打开那个文件。全程不写临时副本（R-5.4.4）。
 * @param {{id: string, name: string}} item 附件条目
 */
async function openExportedFile(item) {
  const reply = await exportAttachmentItem(item);
  if (!reply.ok || !reply.path) {
    return;
  }
  const opened = await api.openWithSystemDefault(reply.path);
  if (!opened.ok) {
    fail("打开导出文件失败", opened);
    return;
  }
  setStatus(`已用系统默认程序打开 ${item.name}`);
}

/** 附件插入入口（M4-T12）：Ctrl+Shift+A 走系统多选对话框；拖放与剪贴板见 dropFiles/insertFilesAsBytes。 */
async function insertAttachment() {
  const picked = await api.pickInsertFiles();
  if (!picked.ok || !picked.paths.length) {
    if (!picked.ok && picked.code !== "CANCEL") {
      fail("插入附件失败", picked);
    } else {
      setStatus(statusOf(current));
    }
    return;
  }
  await insertAttachments(picked.paths);
}

/**
 * 取路径的最后一段，只用于界面提示。
 * @param {string} path 绝对路径
 * @returns {string} 文件名
 */
function baseName(path) {
  const text = String(path ?? "");
  const at = Math.max(text.lastIndexOf("\\"), text.lastIndexOf("/"));
  return at < 0 ? text : text.slice(at + 1);
}

/**
 * 拖放判定（R-5.3.10）：单个 `.doci` 打开、其他文件插入、混合类型先让作者选。
 * 路径来自 mygo 的 `mygo:file-drop`（浏览器 DOM drop 事件拿不到绝对路径）。
 * @param {string[]} paths 拖入的绝对路径
 */
async function dropFiles(paths) {
  const plan = decideDrop(paths);
  if (plan.kind === "open") {
    await openPath(plan.path);
    return;
  }
  if (plan.kind === "insert") {
    await insertAttachments(plan.inserts);
    return;
  }
  if (plan.kind !== "ask") {
    return;
  }
  const docName = baseName(plan.path);
  const text =
    `打开 ${docName} 或把 ${plan.inserts.map((path) => baseName(path)).join("、")} ` +
    "作为附件插入？";
  const choice = await askChoice(text, `打开 ${docName}`, "作为附件插入");
  if (choice === "primary") {
    await openPath(plan.path);
  } else if (choice === "secondary") {
    await insertAttachments(plan.inserts);
  } else {
    setStatus(statusOf(current));
  }
}

// --- 打开进度、事件轮询与会话隔离（M5-T6） ---

/** 显示大容器打开进度条（R-5.5.9）：阶段文字 + 百分比 + 取消按钮。 */
function showOpenProgress(payload) {
  if (!openProgress) {
    return;
  }
  const percent = Math.max(0, Math.min(100, Number(payload.percent) || 0));
  openProgressText.textContent = `正在打开：${payload.stage || ""} ${percent}%`;
  openProgressFill.style.width = `${percent}%`;
  openProgress.hidden = false;
}

/** 收起打开进度条并清空内容，下一次打开不会残留旧进度。 */
function hideOpenProgress() {
  if (!openProgress) {
    return;
  }
  openProgress.hidden = true;
  openProgressText.textContent = "";
  openProgressFill.style.width = "0%";
}

/** 取消正在进行的打开（R-5.5.9）：Go 侧读循环随即中止并回到空白会话。 */
async function cancelOpening() {
  if (!opening || opening.cancelled) {
    return;
  }
  opening.cancelled = true;
  if (openProgressText) {
    openProgressText.textContent = "正在取消…";
  }
  const reply = await api.doc.cancelOpen();
  if (!reply.ok) {
    fail("取消打开失败", reply);
  }
}

/** 会话隔离（R-5.5.7）：清空查找状态、预览状态与附件菜单，禁止内容串文档。 */
function resetSessionUi() {
  findInput.value = "";
  replaceInput.value = "";
  findCount.textContent = "0";
  closeFind();
  if (previewDialog?.open) {
    previewDialog.close();
  }
  closeAttachmentMenu();
}

/** 取消打开后回到无文档状态，不残留半载入内容（R-5.5.9）。 */
async function resetToBlank() {
  try {
    const state = await api.doc.state();
    resetSessionUi();
    await refreshAttachments();
    loadIntoView(state.source ?? "");
    applyState(state);
    hideDraftBanner();
  } catch (err) {
    reportCrash("恢复空白状态失败", err);
  }
}

/**
 * 处理一条轮询事件（design 2.2.2、2.6.2）。打开/关闭确认可能弹对话框，
 * 这里不阻塞轮询：调用方不 await 返回值，进度事件因此能在打开期间继续到达。
 * @param {{name: string, payload: object}} event 事件
 */
function handleEvent(event) {
  if (event.name === "open.progress") {
    const bytes = Number(event.payload.bytes) || 0;
    if (opening && bytes > LARGE_OPEN_BYTES) {
      opening.large = true;
      showOpenProgress(event.payload);
    }
    return undefined;
  }
  if (event.name === "open.request") {
    const path = typeof event.payload.path === "string" ? event.payload.path : "";
    if (!path) {
      return undefined;
    }
    return openPath(path).catch((err) => reportCrash("打开失败", err));
  }
  if (event.name === "close.request") {
    return handleCloseRequest().catch((err) => reportCrash("退出失败", err));
  }
  return undefined;
}

/** 取一轮事件：有事件下一轮 150ms，空队列退避 500ms（design 2.6.2）。 */
async function pollOnce() {
  let delay = 500;
  try {
    const reply = await api.pollEvents();
    if (reply.ok && reply.events.length > 0) {
      delay = 150;
      for (const event of reply.events) {
        void handleEvent(event);
      }
    }
  } catch (err) {
    console.warn("事件轮询失败", err);
  } finally {
    pollTimer = window.setTimeout(() => void pollOnce(), delay);
  }
}

/** 启动事件轮询（启动完成后调用一次）。 */
function startPolling() {
  window.clearTimeout(pollTimer);
  pollTimer = window.setTimeout(() => void pollOnce(), 150);
}

async function newDocument() {
  try {
    // 先把编辑器里的最新内容提交到 Go，未保存判断才包含刚输入的文字。
    if (docEditor) {
      await syncSource();
    }
    if (current.dirty) {
      const choice = await askUnsaved(
        "当前文档有未保存修改，新建前是否保存？",
        "保存并新建",
        "放弃修改并新建",
      );
      if (!choice) {
        setStatus(statusOf(current));
        return;
      }
      if (choice === "save" && !(await saveDocument())) {
        return;
      }
    }
    const reply = await api.doc.new();
    if (!reply.ok) {
      fail("新建失败", reply);
      return;
    }
    resetSessionUi();
    loadIntoView(reply.source);
    applyState(reply);
    // 新建即放弃恢复提示；输入后草稿会重新写。
    hideDraftBanner();
  } catch (err) {
    reportCrash("新建失败", err);
  }
}

/**
 * 打开一个 .doci 并把附件清单与正文一起装进视图。未保存冲突由 Go 侧以
 * E_UNSAVED_CONFLICT 拒绝，这里弹三选项（保存并打开 / 放弃修改并打开 / 取消），
 * 选保存或放弃后以 force=true 重试（R-5.5.2、design 2.6.2）。
 * @param {string} path 文件路径
 * @param {{force?: boolean}} [options] force 跳过冲突确认（冒烟等内部调用）
 */
async function openPath(path, { force = false } = {}) {
  const target = withExtension(path);
  if (docEditor) {
    await syncSource();
  }
  try {
    let reply = await callOpen(target, force);
    if (!reply.ok && reply.code === "E_UNSAVED_CONFLICT") {
      const choice = await askUnsaved(
        `当前文档有未保存修改，打开 ${baseName(target)} 前是否保存？`,
        "保存并打开",
        "放弃修改并打开",
      );
      if (!choice) {
        setStatus(statusOf(current));
        return { ok: false, code: "CANCEL" };
      }
      if (choice === "save" && !(await saveDocument())) {
        return { ok: false, code: reply.code };
      }
      reply = await callOpen(target, true);
    }
    if (!reply.ok) {
      if (reply.code === "CANCEL") {
        // 取消后回到空白会话，不残留半载入内容（R-5.5.9）。
        await resetToBlank();
        setStatus("已取消打开");
      } else {
        fail("打开失败", reply);
      }
      return reply;
    }
    resetSessionUi();
    await refreshAttachments();
    loadIntoView(reply.source);
    applyState(reply);
    await refreshRecents();
    // 该文档上次崩溃可能留下草稿（M2-T10）。
    await offerDraft(reply.path);
    return reply;
  } catch (err) {
    reportCrash("打开失败", err);
    return { ok: false };
  } finally {
    opening = null;
    hideOpenProgress();
  }
}

/** 发起一次打开并登记进度状态，供 open.progress 事件判断是否显示进度条。 */
function callOpen(target, force) {
  opening = { cancelled: false, large: false };
  return api.doc.open(target, force);
}

async function openDocument() {
  const picked = await api.pickOpenDoc();
  if (!picked.ok || !picked.path) {
    if (!picked.ok && picked.code !== "CANCEL") {
      fail("打开失败", picked);
    }
    return;
  }
  await openPath(picked.path);
}

/**
 * 刷新侧栏最近文档列表（M2-T9，spec 6.6.3）。
 */
async function refreshRecents() {
  if (!recentList) {
    return;
  }
  try {
    const reply = await api.recents();
    renderRecents(recentList, reply.ok ? reply.items : [], (item) => void openRecent(item));
  } catch (err) {
    console.warn("最近文档读取失败", err);
  }
}

/**
 * 打开最近文档；缺失项直接忘掉，不再尝试打开（验收：失效路径移除）。
 * @param {{path: string, missing: boolean}} item 最近文档条目
 */
async function openRecent(item) {
  if (item.missing) {
    setStatus(`最近文档已不存在：${item.path}`);
    await api.forgetRecent(item.path);
    await refreshRecents();
    return;
  }
  const reply = await openPath(item.path);
  if (reply?.ok) {
    await refreshRecents();
  }
}

/** 焦点是否在普通输入控件里；编辑器是 contenteditable，不在此列。 */
function isTypingTarget(target) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

/**
 * 键盘总入口（M4-T9）：全仓只在这一处挂 keydown。先按 event.target 处理页面内控件
 * 的局部按键（dialog 回车、查找栏回车/Esc、附件菜单 Esc），剩下的才交给动作注册表。
 * @param {KeyboardEvent} event 按键事件
 */
function handleKeydown(event) {
  const { target, key } = event;
  // 菜单栏优先消费（F10/Alt/方向键/Enter/Esc），消费后不再往下走。
  if (menu.handleKeydown(event)) {
    return;
  }
  // ProseMirror 的 keymap 先处理了组合键（Ctrl+B/Z 等）并 preventDefault，这里不能再切一次。
  if (event.defaultPrevented) {
    return;
  }
  // 页面内 dialog 的回车提交：WebView2 里表单隐式提交不一定把 returnValue 带出来。
  if (linkDialog?.open && target === linkInput && key === "Enter") {
    event.preventDefault();
    linkDialog.close("ok");
    return;
  }
  if (confirmDialog?.open && target === confirmOk && key === "Enter") {
    event.preventDefault();
    confirmDialog.close("primary");
    return;
  }
  if (target === findInput) {
    if (key === "Enter") {
      event.preventDefault();
      void locateMatch(event.shiftKey ? -1 : 1);
      return;
    }
    if (key === "Escape") {
      event.preventDefault();
      closeFind();
      return;
    }
  }
  if (target === replaceInput && key === "Enter") {
    event.preventDefault();
    void replaceEvery();
    return;
  }
  // Esc 关附件右键菜单（M3-T8）。
  if (key === "Escape") {
    closeAttachmentMenu();
    return;
  }
  const action = actionForKey(actions.list, event);
  if (!action) {
    return;
  }
  // 只读文档的 Ctrl+S 转交另存为（R-5.5.8、design 2.6.9）：菜单项仍置灰，
  // 快捷键直接引导另存为，不落到"保存不可用"。
  if (action.id === "file.save" && current.readOnly) {
    event.preventDefault();
    window.setTimeout(() => void saveAsDocument(), 0);
    return;
  }
  // 剪贴板类交给浏览器原生处理（ProseMirror 的 clipboard 序列化与 paste 净化已在链路里）；
  // 菜单/工具栏点「剪切/复制/粘贴」走同一份序列化，两条入口结果一致。
  if (action.id === "edit.cut" || action.id === "edit.copy" || action.id === "edit.paste") {
    return;
  }
  // 输入框里的撤销/全选与格式键归控件自己，抢过来会把查找词弄乱。
  const nativeEdit =
    action.group === "format" ||
    action.id === "edit.undo" ||
    action.id === "edit.redo" ||
    action.id === "edit.selectAll";
  if (isTypingTarget(target) && nativeEdit) {
    return;
  }
  event.preventDefault();
  // 让出当前按键栈再执行：在键盘事件的同步栈里直接调 mygo 会挂起。
  window.setTimeout(() => void actions.run(action.id), 0);
}

function bindShortcuts() {
  window.addEventListener("keydown", handleKeydown);

}


try {
  const info = await api.info();
  // 皮肤偏好先于正文应用：读失败也不阻塞启动，首帧仍由媒体查询兜底（M4-T6）。
  await theme.load();
  const state = await api.doc.state();
  docEditor = createEditor({
    element: host,
    markdown: state.source,
    onChange: commitSource,
    // 大块粘贴会分片处理，进度放状态栏（M2-T7）；剪贴板文件走附件插入（M3-T5）。
    onStatus: (text) => setStatus(text),
    onPasteFiles: (files) => void insertFilesAsBytes(files),
  });
  globalThis.__doci = { info, editor: docEditor.instance, docEditor, state };
  // 每次文档变化都排队刷新大纲与字数（含源码视图切回时的重建）。
  docEditor.instance.on("update", scheduleOutline);
  // 工具栏按下态：事务与选区变化合并节流刷新（≤200ms，R-5.2.21）。
  docEditor.instance.on("transaction", () => toolbar.schedule());
  docEditor.instance.on("selectionUpdate", () => toolbar.schedule());
  // 表格与图片工具条跟随节点位置与按钮可用性刷新。
  docEditor.instance.on("transaction", () => tableTools.schedule());
  docEditor.instance.on("selectionUpdate", () => tableTools.schedule());
  docEditor.instance.on("update", () => tableTools.schedule());
  docEditor.instance.on("transaction", () => imageTools.schedule());
  docEditor.instance.on("selectionUpdate", () => imageTools.schedule());
  docEditor.instance.on("update", () => imageTools.schedule());
  // 侧栏拖拽/滚动会改变工具条锚点位置。
  document.querySelector(".app-body")?.addEventListener("scroll", () => tableTools.schedule());
  paneGrip?.addEventListener("pointermove", () => tableTools.schedule());
  document.querySelector(".app-body")?.addEventListener("scroll", () => imageTools.schedule());
  paneGrip?.addEventListener("pointermove", () => imageTools.schedule());

  bindShortcuts();
  // 拖放（M3-T5）：DOM drop 事件拿不到绝对路径，改由 mygo 的 mygo:file-drop 提供；
  // 事件栈里直接调 mygo 会挂起，让出一帧再处理。
  globalThis.mygo?.on?.("mygo:file-drop", (drop) => {
    const paths = Array.isArray(drop?.paths) ? drop.paths : [];
    window.setTimeout(() => void dropFiles(paths), 0);
  });
  bindPreviewPanel();
  bindFindBar();
  setAttachmentOpener(openAttachmentPreview);
  setAttachmentDeleter(removeAttachment);
  setAttachmentExporter(exportAttachmentItem);
  // 插入附件的入口在工具栏 #15 与「插入→附件」（D-UI1）。
  bindAttachmentMenu();
  applyState(state);
  draftKeeper = createDraftKeeper({
    api,
    // 正文取编辑器已提交的那份，与 Go 侧权威源一致。
    snapshot: () => ({
      path: current.path,
      title: current.title,
      source: docEditor.committedMarkdown(),
      dirty: current.dirty,
    }),
    // 写不进去就停用并告知，编辑与手动保存照旧（spec 5.5.3 第 4 条）。
    onUnavailable: (reply) => {
      // spec 5.5.3：状态栏给出明确降级提示，编辑与手动保存照旧。
      setStatus("自动草稿不可用", reply.code || "");

    },
  });
  bindDraftBar();
  bindDataBanner();
  openProgressCancel?.addEventListener("click", () => void cancelOpening());
  showDataNotices(info);
  await restoreSidebarWidth();
  bindSidebarResizer(outlinePane, paneGrip, { onCommit: (width) => void saveSidebarWidth(width) });
  await refreshRecents();
  // 附件清单先于正文载入：NodeView 才不会把真实附件当成失效引用。
  await refreshAttachments();
  // 初始视图与按钮高亮（载入的文档可能无法逐字往返，先记下差异）。
  loadIntoView(state.source);
  // 上次异常退出可能留下未保存的草稿（M2-T10）。
  await offerDraft(state.path);
  // 事件轮询（M5-T6）：open.request / open.progress / close.request 都从这里进来。
  startPolling();

  // 冒烟内部打开直接跳过未保存冲突确认，避免弹窗卡住自检。
  const smokeOpen = (path) => openPath(path, { force: true });

  // M4-T8 内存专项：dist/smoke-big.doci 存在时只做 100MB PDF 预览，
  // 让进程组峰值对应"打开文档 + 预览一次"的最小场景（留档常规冒烟前移走该文件）。
  let bigOnly = false;
  let shotsOnly = false;
  let skinOnly = false;
  if (info.smoke) {
    bigOnly = (await api.doc.open("smoke-big.doci")).ok;
    if (bigOnly) {
      const { runBigCheck } = await import("/assets/js/dev/editorcheck.js");
      const bigLine = await runBigCheck({ openPath: smokeOpen, docEditor });
      document.title = `doci · smoke-preview · ${bigLine}`;
      titleLocked = true;
    } else {
      // M4-T13 皮肤截图取证：dist/smoke-shots.doci 存在时只跑截图序列。
      shotsOnly = (await api.doc.open("smoke-shots.doci")).ok;
      if (shotsOnly) {
        const { runShots } = await import("/assets/js/dev/shots.js");
        const shotsLine = await runShots({ openPath: smokeOpen, docEditor, actions });
        document.title = `doci · smoke-shots · ${shotsLine}`;
        titleLocked = true;
      } else {
        // M5-T5 皮肤取证：dist/smoke-skin.doci 存在时只跑皮肤计算样式/截图/布局序列。
        skinOnly = (await api.doc.open("smoke-skin.doci")).ok;
        if (skinOnly) {
          const { runSkinViz } = await import("/assets/js/dev/skinviz.js");
          const skinVizLine = await runSkinViz({ api, openPath: smokeOpen, docEditor, actions });
          document.title = `doci · smoke-skin · ${skinVizLine}`;
          titleLocked = true;
        }
      }
    }
  }
  if (info.smoke && !bigOnly && !shotsOnly && !skinOnly) {
    // -smoke：编辑器链路、M1 文档往返、M0 预览自检，结论写进标题。
    setStatus(`${info.name} ${info.version} · ${info.go}`);
    const box = document.createElement("div");
    box.id = "smoke-host";
    host.after(box);
    const {
      runEditorCheck,
      runMarkdownCheck,
      runViewCheck,
      runMathCheck,
      runAttachCheck,
      runOutlineCheck,
      runFindCheck,
      runPasteCheck,
      runRoundtripCheck,
      runFeatureCheck,
      runPreview4Check,
      runImageLayoutCheck,
    } = await import("/assets/js/dev/editorcheck.js");
    const editorLine = runEditorCheck();
    const mdLine = await runMarkdownCheck(api.doc, docEditor);
    const viewLine = await runViewCheck({
      docEditor,
      loadIntoView,
      switchView,
      source: () => sourceView.value,
      setSource: (text) => {
        sourceView.value = text;
      },
      lossy: () => lossyDiff,
    });
    const mathLine = await runMathCheck(api.doc, docEditor);
    const {
      runDocCheck,
      runDraftTimingCheck,
      runAttachLimitCheck,
      runDropCheck,
      runDeleteCheck,
      runExportCheck,
      runHtmlExportCheck,
      runAttachmentListCheck,
      runShortcutCheck,
      runSkinCheck,
      runMenuCheck,
      runToolbarCheck,
      runDialogCheck,
      runDataDirCheck,
      runWindowStateCheck,
      runLifecycleCheck,
    } = await import("/assets/js/dev/doccheck.js");
    const docLine = await runDocCheck(api, "第一行文字\n第二行文字\n", {
      refreshRecents,
      applyState,
      offerDraft,
    });
    const { runSmoke } = await import("/assets/js/dev/smoke.js");
    const line = await runSmoke(box);
    const attachLine = await runAttachCheck({
      openPath: smokeOpen,
      attachments: refreshAttachments,
      docEditor,
    });
    // 作者反馈：图片布局工具条（宽度/对齐写回 Markdown 标题位，往返不丢）。
    const imgLayoutLine = await runImageLayoutCheck({
      openPath: smokeOpen,
      loadIntoView,
      docEditor,
      actions,
    });
    // 作者反馈：导出为 HTML 走系统对话框与 Go 写盘，取消不生成也不写盘。
    const htmlLine = await runHtmlExportCheck({
      api,
      openPath: smokeOpen,
      loadIntoView,
      docEditor,
      exportHtml,
      buildExportHtml,
    });
    // M3-T4：二次确认的取消/重试两条分支，以及失败路径的错误码。
    const limitLine = await runAttachLimitCheck({ api, insertPaths });
    // M3-T5：拖放判定三分支 + 按字节插入后清单 +1。
    const dropLine = await runDropCheck({ api, decideDrop, insertFilesAsBytes });
    // M3-T6：删除需确认、取消不动、确认后引用变失效。超时也要留痕，否则整条冒烟没有结论。
    const deleteLine = await Promise.race([
      runDeleteCheck({ api, insertFilesAsBytes, deleteAttachment }),
      new Promise((resolve) => window.setTimeout(() => resolve("del=timeout"), 10000)),
    ]);
    // M3-T7：导出后清单与保存时间不变，取消对话框不调导出。同样给超时兜底。
    const exportLine = await Promise.race([
      runExportCheck({ api, insertFilesAsBytes, exportAttachment }),
      new Promise((resolve) => window.setTimeout(() => resolve("export=timeout"), 10000)),
    ]);
    // M3-T8：列表条数、点击定位、右键菜单与禁用态。
    const listLine = await Promise.race([
      runAttachmentListCheck({ api, insertFilesAsBytes, locateAttachment, refreshAttachments }),
      new Promise((resolve) => window.setTimeout(() => resolve("alist=timeout"), 10000)),
    ]);
    const outlineLine = await runOutlineCheck({ loadIntoView, docEditor });
    const findLine = await runFindCheck({
      loadIntoView,
      openFind,
      closeFind,
      openPath: smokeOpen,
      docEditor,
      api,
    });
    const shortcutLine = await runShortcutCheck({ registry: actions, findBar, findInput });
    const skinLine = await runSkinCheck({
      theme,
      docEditor,
      scroller: document.querySelector(".app-body"),
    });
    const pasteLine = await runPasteCheck({ loadIntoView, docEditor });
    const roundLine = await runRoundtripCheck({ loadIntoView, docEditor });
    // 作者反馈批次：标题编号、代码块增强、表格工具条、任务列表、Excel 标题、两列布局。
    const featureLine = await runFeatureCheck({ docEditor, loadIntoView, actions });
    // M4-T10：顶层 6 个菜单、34 个菜单项、子菜单二级 12 项，且关闭收敛有效。
    const menuLine = await runMenuCheck({
      menu,
      bar: menuBar,
      docEditor,
      api,
      applyState,
    });
    // M4-T11：工具栏恰 15 个控件，按下态 ≤500ms 跟随，源码视图全部禁用不隐藏。
    const toolsLine = await runToolbarCheck({
      toolbar,
      docEditor,
      loadIntoView,
      switchView,
    });
    // M4-T12：另存为走系统对话框（-smoke 下由 main.go 注入），保存成功与取消各一条。
    const dialogLine = await runDialogCheck({ api, saveAsDocument });
    // M5-T2：数据目录（路径/模式/可写性/尝试记录）在关于弹窗与启动横幅上的展示。
    const dataLine = await runDataDirCheck({ api, about, showDataNotices });
    // M5-T4：窗口状态（侧栏宽度）读写往返、启动恢复与越界夹取（spec 6.6.4）。
    const windowLine = await runWindowStateCheck({
      api,
      aside: outlinePane,
      applySidebarWidth,
      clampSidebarWidth,
    });
    // M2-T10：真实输入 → 定时落草稿 → 页面保存 → 草稿消失。
    const draftTimerLine = await runDraftTimingCheck({
      api,
      docEditor,

      pathOf: () => current.path,
      save: () => saveDocument(),
      applyState,
    });
    // M4-T8：四类附件各预览 1 次并重存，供外部核对零落盘与 manifest 摘要。
    const preview4Line = await runPreview4Check({ openPath: smokeOpen, api, docEditor });
    // M5-T6：未保存三选项、打开冲突、关闭请求、事件轮询、只读 Ctrl+S 与会话隔离。
    const lifecycleLine = await Promise.race([
      runLifecycleCheck({
        api,
        docEditor,
        applyState,
        askUnsaved,
        openPath,
        handleEvent,
        openFind,
        closeFind,
      }),
      new Promise((resolve) => window.setTimeout(() => resolve("life=timeout"), 15000)),
    ]);
    const ready = docEditor.ready ? "editor-ready" : "editor-failed";
    // D-UI1：插入附件的可见入口改为工具栏 #15，字段名仍按 §2.8.6 记 `entry=ok`。
    const entryLine = attachEntry ? "entry=ok" : "entry=missing";
    document.title =
      `doci · smoke · ${ready} · ${entryLine} · ${editorLine} · ${mdLine} · ${viewLine} · ` +
      `${mathLine} · ${docLine} · ${line} · ${outlineLine} · ${findLine} · ${shortcutLine} · ` +
      `${skinLine} · ${menuLine} · ${toolsLine} · ${dialogLine} · ${dataLine} · ${windowLine} · ` +
      `${pasteLine} · ` +
      `${roundLine} · ${featureLine} · ${attachLine} · ${imgLayoutLine} · ${htmlLine} · ` +
      `${limitLine} · ${dropLine} · ${deleteLine} · ` +
      `${exportLine} · ${listLine} · ${draftTimerLine} · ${preview4Line} · ${lifecycleLine}`;
    titleLocked = true;
  }
} catch (err) {
  const msg = String(err?.message ?? err);
  // 启动失败同样是结论：锁住标题，别让收尾的 setStatus 把它冲掉。
  titleLocked = true;
  setStatus(`启动失败：${msg}`);
  document.title = `doci · error · ${msg} · ${diag}`.slice(0, 200);
  console.error(err);
  logUi("ERROR", "ui.startup", msg);
}