// 纯 JavaScript 的 mygo IPC 封装。
// mygo 在 document start 注入 window.mygo（即运行时对象本身，直接提供 call/on/channel），
// 方法名格式为 "服务.方法"，例如 "AppService.Info"。

/**
 * 调用 Go 侧绑定的服务方法。
 * @param {string} method 形如 "AppService.Info"
 * @param {...unknown} args 参数，按 Go 方法签名顺序
 * @returns {Promise<unknown>}
 */
export function call(method, ...args) {
  const runtime = globalThis.mygo;
  if (!runtime || typeof runtime.call !== "function") {
    return Promise.reject(new Error("mygo 运行时未注入（window.mygo.call 不存在）"));
  }
  return runtime.call(method, ...args);
}

/**
 * 把 Go 的回复归一成统一形状：`{ok, code, message, hint, detail}` 加文档状态。
 * `DocState` 内嵌了 `Result`，而 `SetSource`/`Close` 只返回纯 `Result`，
 * 页面因此只认一种形状：先判 `ok`，其余字段缺失时为空（design 2.6.1/2.7）。
 * @param {unknown} reply Go 侧返回值
 */
export function normalize(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ok: r.ok === true,
    code: typeof r.code === "string" ? r.code : "",
    message: typeof r.message === "string" ? r.message : "",
    hint: typeof r.hint === "string" ? r.hint : "",
    detail: typeof r.detail === "string" ? r.detail : "",
    path: typeof r.path === "string" ? r.path : "",
    title: typeof r.title === "string" ? r.title : "",
    source: typeof r.source === "string" ? r.source : "",
    dirty: r.dirty === true,
    readOnly: r.readOnly === true,
    savedAt: typeof r.savedAt === "string" ? r.savedAt : "",
    attachments: Number.isInteger(r.attachments) ? r.attachments : 0,
    warnings: Array.isArray(r.warnings) ? r.warnings : [],
    skipped: Array.isArray(r.skipped) ? r.skipped : [],
  };
}

/**
 * PickInsertFiles 回包归一：多选路径数组（design 2.2.4）。
 * @param {unknown} reply Go 侧返回值
 */
function normalizePaths(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ...normalize(reply),
    paths: Array.isArray(r.paths) ? r.paths.map((path) => String(path)) : [],
  };
}

/**
 * 把最近文档回包归一：`items[]` 只保留渲染需要的字段，缺失标记按布尔处理。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeRecents(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    ...normalize(reply),
    items: items.map((item) => ({
      path: String(item?.path ?? ""),
      title: String(item?.title ?? ""),
      openedAt: Number.isInteger(item?.openedAt) ? item.openedAt : 0,
      missing: item?.missing === true,
    })),
  };
}

/**
 * 把草稿回包归一：`at` 是毫秒时间戳，`found=false` 表示没有草稿可恢复。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeDraft(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ...normalize(reply),
    key: String(r.key ?? ""),
    at: Number.isInteger(r.at) ? r.at : 0,
    ageMs: Number.isInteger(r.ageMs) ? r.ageMs : 0,
    found: r.found === true,
  };
}

/**
 * 把数据目录回包归一：路径、模式、可写性与尝试过的候选位置（design 2.2.2）。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeDataDir(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ...normalize(reply),
    path: String(r.path ?? ""),
    mode: String(r.mode ?? ""),
    writable: r.writable === true,
    attempts: Array.isArray(r.attempts) ? r.attempts.map((item) => String(item)) : [],
    prevMode: String(r.prevMode ?? ""),
  };
}

/**
 * 把轮询事件回包归一：`events[]` 只有事件名与载荷（design 2.2.2、2.6.2）。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeEvents(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ...normalize(reply),
    events: (Array.isArray(r.events) ? r.events : []).map((event) => ({
      name: String(event?.name ?? ""),
      payload: event?.payload && typeof event.payload === "object" ? event.payload : {},
    })),
  };
}

/**
 * 把皮肤偏好回包归一：首次没有记录时 `followSystem` 为 true（R-5.6.2）。
 * @param {unknown} reply Go 侧返回值
 */
function normalizePrefs(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ...normalize(reply),
    skin: String(r.skin ?? ""),
    followSystem: r.followSystem !== false,
  };
}

/**
 * 把窗口状态回包归一：`found=false` 表示还没有保存过，侧栏宽度用默认值。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeWindowState(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ...normalize(reply),
    x: Number.isInteger(r.x) ? r.x : 0,
    y: Number.isInteger(r.y) ? r.y : 0,
    w: Number.isInteger(r.w) ? r.w : 0,
    h: Number.isInteger(r.h) ? r.h : 0,
    zoomed: r.zoomed === true,
    sidebarW: Number.isInteger(r.sidebarW) ? r.sidebarW : 0,
    found: r.found === true,
  };
}

/**
 * 把 Go 侧的附件清单归一：`items[]` 只保留渲染需要的字段，未知状态按损坏处理。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeItems(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    ...normalize(reply),
    items: items.map((item) => ({
      id: String(item?.id ?? ""),
      name: String(item?.name ?? ""),
      size: Number.isInteger(item?.size) ? item.size : 0,
      mime: String(item?.mime ?? ""),
      entry: String(item?.entry ?? ""),
      status: item?.status === "damaged" ? "damaged" : "ok",
    })),
  };
}

/**
 * 把附件插入回包归一：`duplicated=true` 表示复用了同摘要的既有附件（R-5.3.4）。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeInsert(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    ...normalize(reply),
    items: items.map((item) => ({
      id: String(item?.id ?? ""),
      name: String(item?.name ?? ""),
      size: Number.isInteger(item?.size) ? item.size : 0,
      mime: String(item?.mime ?? ""),
      entry: String(item?.entry ?? ""),
      duplicated: item?.duplicated === true,
    })),
  };
}

/**
 * base64 文本转字节。分片只有 256KB-1MB，解码结果立即交给 Blob。
 * @param {string} text base64 文本
 */
function base64ToBytes(text) {
  if (!text) {
    return new Uint8Array(0);
  }
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * 把 Go 侧的附件分片归一，`data` 直接给 Uint8Array。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeChunk(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  return {
    ...normalize(reply),
    id: String(r.id ?? ""),
    name: String(r.name ?? ""),
    mime: String(r.mime ?? ""),
    offset: Number.isInteger(r.offset) ? r.offset : 0,
    data: base64ToBytes(typeof r.data === "string" ? r.data : ""),
    total: Number.isInteger(r.total) ? r.total : 0,
    done: r.done === true,
  };
}

/**
 * 把附件预览元信息归一：`kind` 决定渲染器，`corrupt` 标记打开时跳过的条目，
 * `plan` 带阈值判定（design §2.4.5）。
 * @param {unknown} reply Go 侧返回值
 */
function normalizeMeta(reply) {
  const r = reply && typeof reply === "object" ? reply : {};
  const plan = r.plan && typeof r.plan === "object" ? r.plan : {};
  return {
    ...normalize(reply),
    name: String(r.name ?? ""),
    size: Number.isInteger(r.size) ? r.size : 0,
    mime: String(r.mime ?? ""),
    kind: typeof r.kind === "string" ? r.kind : "",
    corrupt: r.corrupt === true,
    plan: {
      size: Number.isInteger(plan.size) ? plan.size : 0,
      max: Number.isInteger(plan.max) ? plan.max : 0,
      limited: plan.limited === true,
      prefix: Number.isInteger(plan.prefix) ? plan.prefix : 0,
      note: typeof plan.note === "string" ? plan.note : "",
    },
  };
}

/**
 * 字节转 base64 文本。Go 侧的 `Data []byte` 按 encoding/json 约定接收 base64 字符串。
 * 分片处理避免一次拼接超大字符串。
 * @param {Uint8Array | ArrayBuffer} bytes 原始字节
 */
export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode(...view.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 调一次方法并把回复归一。
 * @param {string} method 形如 "DocService.Save"
 * @param {...unknown} args 参数
 */
function invoke(method, ...args) {
  return call(method, ...args).then(normalize);
}

export const api = {
  info: () => call("AppService.Info"),
  // 数据目录（M5-T2）：设置页展示当前路径/模式，并可打开该目录。
  dataDir: () => call("AppService.DataDir").then(normalizeDataDir),
  reveal: (path) => invoke("AppService.RevealInExplorer", { path }),
  // 退出（文件→退出）：App 级 Quit，不经 Window.Close 的关闭事件。
  quit: () => invoke("AppService.Quit"),
  // 事件轮询（M5-T6）：主实例把第二实例转发的打开请求、进度与关闭请求入队，
  // 页面按固定节奏取走（design 2.2.2、2.6.2）。
  pollEvents: () => call("AppService.PollEvents").then(normalizeEvents),
  // 前端异常上报（design 2.8.4）：消息由 Go 侧日志脱敏后再落 doci.log。
  log: (level, event, message) => invoke("AppService.Log", { level, event, message }),
  // 系统文件对话框（M4-T12）：三个入口全部经 Go 侧 pickDialog，页面不拼路径。
  pickSaveDocAs: (name) => call("AppService.PickSaveDocAs", { name }).then(normalize),
  pickOpenDoc: () => call("AppService.PickOpenDoc").then(normalize),
  pickInsertFiles: () => call("AppService.PickInsertFiles").then(normalizePaths),
  recents: () => call("AppService.Recents").then(normalizeRecents),
  forgetRecent: (path) => invoke("AppService.ForgetRecent", { path }),
  pickExportPath: (name) => invoke("AppService.PickExportPath", { name }),
  // 导出为 HTML（作者反馈）：路径由系统另存为对话框给出，HTML 文本由 Go 侧写盘。
  pickExportHtmlPath: (name) => invoke("AppService.PickExportHtmlPath", { name }),
  exportHtml: (path, html) => invoke("AppService.ExportHtml", { path, html }),
  // 降级面板的"用系统默认程序打开"：只打开已导出的文件，不产生临时副本（R-5.4.4）。
  openWithSystemDefault: (path) => invoke("AppService.OpenWithSystemDefault", { path }),
  prefs: {
    get: () => call("SettingsService.PrefsGet").then(normalizePrefs),
    set: (skin, followSystem) =>
      invoke("SettingsService.PrefsSet", { skin, followSystem: followSystem === true }),
  },
  // 窗口状态（M5-T4）：启动读回侧栏宽度，拖动结束后写回 doci.db（spec 6.6.4）。
  windowState: {
    get: () => call("SettingsService.WindowState").then(normalizeWindowState),
    set: (arg) => invoke("SettingsService.SaveWindowState", arg ?? {}),
  },
  draft: {
    put: (path, source, title) => invoke("SettingsService.DraftPut", { path, source, title }),
    take: (path) => call("SettingsService.DraftTake", { path }).then(normalizeDraft),
    drop: (path) => invoke("SettingsService.DraftDrop", { path }),
  },
  doc: {
    new: () => invoke("DocService.New"),
    // force 在作者对"未保存修改"选保存或放弃后传 true（R-5.5.2）。
    open: (path, force) => invoke("DocService.Open", { path, force: force === true }),
    // 取消正在进行的打开（R-5.5.9）。
    cancelOpen: () => invoke("DocService.CancelOpen"),
    save: () => invoke("DocService.Save"),
    saveAs: (path) => invoke("DocService.SaveAs", { path }),
    setSource: (source) => invoke("DocService.SetSource", { source }),
    state: () => invoke("DocService.State"),
    close: () => invoke("DocService.Close"),
    attachments: () => call("DocService.Attachments").then(normalizeItems),
    attachmentMeta: (id) =>
      call("DocService.AttachmentMeta", { attachmentId: id }).then(normalizeMeta),
    deleteAttachment: (id, confirmed) =>
      invoke("DocService.DeleteAttachment", { attachmentId: id, confirmed: confirmed === true }),
    exportAttachment: (id, path) =>
      invoke("DocService.ExportAttachment", { attachmentId: id, path }),
    readChunk: (id, offset, length) =>
      call("DocService.ReadChunk", { id, offset, length }).then(normalizeChunk),
  },
  attach: {
    insertFiles: (paths, allowLarge) =>
      call("AttachService.InsertFiles", { paths, allowLarge: allowLarge === true }).then(normalizeInsert),
    insertBytes: (name, data, allowLarge) =>
      call("AttachService.InsertBytes", {
        name,
        data: bytesToBase64(data),
        allowLarge: allowLarge === true,
      }).then(normalizeInsert),
  },
};