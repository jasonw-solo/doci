// M1/M2 文档自检（仅 -smoke 使用）：验证带参调用、保存与重开逐字一致，
// M2-T9 的标题同步与最近列表，以及 M2-T10 的草稿写入/提示/清除
// （R-5.1.11、R-5.2.12、spec 6.6.3）。
// 结论拼进窗口标题，供无 DevTools 环境下的外部读取（PowerShell MainWindowTitle）。
import { actionForKey } from "/assets/js/actions.js";

const SAVED = "smoke-doccheck.doci";
const RENAMED = "smoke-doccheck-b.doci";
const RENAMED_TITLE = "smoke-doccheck-b";

/**
 * 跑一步并把结果压成 "名字=ok" / "名字=错误码" / "名字=throw:原因"。
 * @param {string} name 步骤名
 * @param {() => Promise<{ok: boolean, code?: string}>} fn 步骤
 */
async function step(name, fn) {
  try {
    const reply = await fn();
    return `${name}=${reply.ok ? "ok" : reply.code || "denied"}`;
  } catch (err) {
    return `${name}=throw:${String(err?.message ?? err).slice(0, 40)}`;
  }
}

/**
 * 新建 → 提交正文 → 另存为 → 重开 → 改名，并比对正文与三处标题。
 * @param {object} api `ipc.js` 导出的 api（要 doc 与 recents）
 * @param {string} text 两行正文
 * @param {{refreshRecents?: Function, applyState?: Function}} hooks 视图写入点
 * @returns {Promise<string>} 一行结论
 */
export async function runDocCheck(api, text, hooks = {}) {
  const docApi = api.doc;
  const facts = [];
  facts.push(await step("new", () => docApi.new()));
  facts.push(await step("src", () => docApi.setSource(text)));
  let saved = null;
  facts.push(
    await step("save", async () => {
      saved = await docApi.saveAs(SAVED);
      return saved;
    }),
  );
  let reopened = null;
  facts.push(
    await step("open", async () => {
      reopened = await docApi.open(SAVED);
      return reopened;
    }),
  );
  const same = Boolean(reopened?.ok) && reopened.source === text;
  facts.push(`roundtrip=${same ? "same" : "diff"}`);
  facts.push(`title=${saved?.ok ? saved.title : "-"}`);
  facts.push(`dirty=${reopened?.dirty === false ? "clean" : "dirty"}`);

  // R-5.1.11：改名后界面标题、窗口标题与最近列表必须同时变。
  let renamed = null;
  facts.push(
    await step("rename", async () => {
      renamed = await docApi.saveAs(RENAMED);
      if (renamed.ok) {
        hooks.applyState?.(renamed);
      }
      return renamed;
    }),
  );
  await hooks.refreshRecents?.();
  const list = await api.recents();
  const head = list.items?.[0] ?? {};
  const rowTitle = document.querySelector("#recent-list .recent-item")?.textContent ?? "";
  const linked =
    document.title === RENAMED_TITLE &&
    head.title === RENAMED_TITLE &&
    String(head.path).endsWith(RENAMED) &&
    rowTitle === RENAMED_TITLE;
  facts.push(
    `rename=${linked ? "ok" : `win:${document.title}|db:${head.title}|row:${rowTitle}`}`,
  );
  facts.push(`recents=${Array.isArray(list.items) ? list.items.length : 0}`);

  // R-5.2.12：草稿按路径存、读回一致、横幅能提示、删除后消失。
  const draftText = `${text}草稿`;
  facts.push(await step("draftput", () => api.draft.put(SAVED, draftText, RENAMED_TITLE)));
  let shown = false;
  try {
    shown = (await hooks.offerDraft?.(SAVED)) === true;
  } catch (err) {
    shown = false;
  }
  const draftView = await api.draft.take(SAVED);
  const draftOk = shown && draftView.found === true && draftView.source === draftText;
  facts.push(`draft=${draftOk ? "ok" : `banner:${shown}|found:${draftView.found}`}`);
  facts.push(await step("draftdrop", () => api.draft.drop(SAVED)));
  const afterDrop = await api.draft.take(SAVED);
  facts.push(`draftclear=${afterDrop.found === false ? "ok" : "left"}`);

  // 收尾：把会话放回 smoke-doccheck.doci，后面的自检仍按原路径取证。
  facts.push(await step("restore", () => docApi.open(SAVED)));
  return facts.join(" ");
}
/**
 * 自动草稿的定时验收（M2-T10）：先另存为给出路径，再真实输入，等 11 秒后
 * 数据目录必须出现草稿；最后走页面保存，草稿必须消失。等待只发生在 -smoke 里。
 * @param {{
 *   api: object,
 *   docEditor: object,
 *   pathOf: () => string,
 *   save: () => Promise<void>,
 *   applyState: (state: object) => void,
 * }} options 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runDraftTimingCheck({ api, docEditor, pathOf, save, applyState }) {
  const target = "smoke-draft.doci";
  const made = await api.doc.saveAs(target);
  if (!made.ok) {
    return `drafttimer=${made.code || "denied"} draftsave=-`;
  }
  applyState?.(made);
  const path = pathOf();
  await api.draft.drop(path);
  // 真实输入：编辑器 update → commitSource → noteInput，这是 R-5.2.12 的触发链。
  docEditor.instance.commands.insertContent("定时草稿 ");
  await new Promise((resolve) => window.setTimeout(resolve, 11000));
  const view = await api.draft.take(path);
  const appeared = view.found === true && String(view.source).includes("定时草稿");
  await save?.();
  const afterSave = await api.draft.take(path);
  return (
    `drafttimer=${appeared ? "ok" : "missing"} ` +
    `draftsave=${afterSave.found === false ? "ok" : "left"}`
  );
}

/**
 * 显式删除的验收（M3-T6）：插入后正文含引用 → 未确认删除回 `E_CONFIRM_REQUIRED`
 * 且清单不变 → 取消不改动 → 确认删除成功、正文引用仍在（成为失效引用）→
 * 再删一次回 `E_ATTACH_MISSING`（R-5.3.6、R-5.3.7）。
 * @param {{
 *   api: object,
 *   insertFilesAsBytes: (files: File[]) => Promise<object>,
 *   deleteAttachment: Function,
 * }} options 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runDeleteCheck({ api, insertFilesAsBytes, deleteAttachment }) {
  const file = new File([new TextEncoder().encode("删除样本")], "smoke-del.txt", {
    type: "text/plain",
  });
  const made = await insertFilesAsBytes([file]);
  if (!made.ok || !made.items?.length) {
    return `del=insert:${made.code || "bad"}`;
  }
  const id = made.items[0].id;
  // 正文提交有 400ms 防抖，引用进权威源后删除才需要确认。
  let referenced = false;
  for (let i = 0; i < 12 && !referenced; i += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    referenced = String((await api.doc.state()).source).includes(`attachment:${id}`);
  }
  const refused = await api.doc.deleteAttachment(id, false);
  const needConfirm = refused.ok === false && refused.code === "E_CONFIRM_REQUIRED";
  const keptList = (await api.doc.attachments()).items?.length ?? 0;

  // 取消分支用桩：确认框答"否"时不得动清单（R-5.3.7）。
  const stub = {
    doc: {
      deleteAttachment: async () => ({
        ok: false,
        code: "E_CONFIRM_REQUIRED",
        message: "正文仍引用该附件",
        hint: "确认后重试",
      }),
    },
  };
  const cancelled = await deleteAttachment(stub, id, async () => false);
  const cancelOk = cancelled.ok === false && cancelled.code === "CANCEL";

  const done = await api.doc.deleteAttachment(id, true);
  const afterList = (await api.doc.attachments()).items?.length ?? 0;
  const stale = String((await api.doc.state()).source).includes(`attachment:${id}`);
  const missing = await api.doc.deleteAttachment(id, true);
  const missingOk = missing.ok === false && missing.code === "E_ATTACH_MISSING";
  return (
    `del=ref:${referenced ? "ok" : "none"}` +
    `/confirm:${needConfirm ? "ok" : refused.code || "bad"}` +
    `/kept:${keptList > 0 ? "ok" : "bad"}` +
    `/cancel:${cancelOk ? "ok" : "bad"}` +
    `/done:${done.ok && afterList === keptList - 1 ? "ok" : "bad"}` +
    `/stale:${stale ? "ok" : "bad"}` +
    `/gone:${missingOk ? "ok" : "bad"}`
  );
}

/**
 * 拖放判定与字节插入的验收（M3-T5）：三种判定各给一条 `.doci`/普通文件/混合路径，
 * 再用真实 api 按字节插入一个文本附件，清单必须 +1。真实 OS 拖放由人工验收。
 * @param {{
 *   api: object,
 *   decideDrop: Function,
 *   insertFilesAsBytes: (files: File[]) => Promise<object>,
 * }} options 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runDropCheck({ api, decideDrop, insertFilesAsBytes }) {
  // 拖放靠 mygo 运行时的 mygo:file-drop：订阅入口不存在就等于整条链路失效。
  const hooked = typeof globalThis.mygo?.on === "function";
  const open = decideDrop(["C:\\tmp\\a.doci"]);
  const insert = decideDrop(["C:\\tmp\\b.pdf", "C:\\tmp\\c.xlsx"]);
  const mixed = decideDrop(["C:\\tmp\\a.doci", "C:\\tmp\\b.pdf"]);
  const planOk =
    open.kind === "open" &&
    open.path.endsWith("a.doci") &&
    insert.kind === "insert" &&
    insert.inserts.length === 2 &&
    mixed.kind === "ask" &&
    mixed.path.endsWith("a.doci") &&
    mixed.inserts.length === 1;
  const before = (await api.doc.attachments()).items?.length ?? 0;
  const domBefore = document.querySelectorAll(".doci-attachment").length;
  const file = new File([new TextEncoder().encode("拖放样本")], "smoke-drop.txt", {
    type: "text/plain",
  });
  const made = await insertFilesAsBytes([file]);
  const after = (await api.doc.attachments()).items?.length ?? 0;
  const domAfter = document.querySelectorAll(".doci-attachment").length;
  const inserted = made.ok === true && after === before + 1 && domAfter === domBefore + 1;
  return (
    `drop=open:${open.kind === "open" ? "ok" : "bad"}` +
    `/insert:${insert.kind === "insert" ? "ok" : "bad"}` +
    `/ask:${mixed.kind === "ask" ? "ok" : "bad"}` +
    `/plan:${planOk ? "ok" : "bad"}` +
    `/hook:${hooked ? "ok" : "off"}` +
    ` ins=${inserted ? "+1/dom+1" : `bad:${made.code || after - before}/${domAfter - domBefore}`}`
  );
}
/**
 * 附件导出的验收（M3-T7，R-5.3.8）：导出回 OK 且清单与保存时间都不变；
 * 无扩展名的目标由 Go 侧补回原扩展名；取消对话框时不得调用导出。
 * @param {{
 *   api: object,
 *   insertFilesAsBytes: (files: File[]) => Promise<object>,
 *   exportAttachment: Function,
 * }} options 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runExportCheck({ api, insertFilesAsBytes, exportAttachment }) {
  const dir = (await api.info())?.dataDir ?? "";
  if (!dir) {
    return "export=nodir";
  }
  const file = new File([new TextEncoder().encode("导出样本")], "smoke-export.txt", {
    type: "text/plain",
  });
  const made = await insertFilesAsBytes([file]);
  if (!made.ok || !made.items?.length) {
    return `export=insert:${made.code || "bad"}`;
  }
  const id = made.items[0].id;
  const before = await api.doc.state();
  const beforeList = (await api.doc.attachments()).items ?? [];
  // 目标不带扩展名：落盘必须回到 smoke-export-out.txt（R-5.3.8）。
  const done = await api.doc.exportAttachment(id, `${dir}/smoke-export-out`);
  const after = await api.doc.state();
  const afterList = (await api.doc.attachments()).items ?? [];
  // 导出只读：清单条数不变，被导出的条目仍在（未落盘的附件也不许被顺带保存）。
  const kept =
    afterList.length === beforeList.length &&
    afterList.some((item) => item.id === id && item.name === "smoke-export.txt");
  const untouched = before.savedAt === after.savedAt && before.attachments === after.attachments;

  // 取消分支用桩：对话框被取消时一律不调导出。
  let called = 0;
  const stub = {
    pickExportPath: async () => ({ ok: false, code: "CANCEL" }),
    doc: {
      exportAttachment: async () => {
        called += 1;
        return { ok: true };
      },
    },
  };
  const cancelled = await exportAttachment(stub, { id, name: "smoke-export.txt" });
  const cancelOk = cancelled.ok === false && cancelled.code === "CANCEL" && called === 0;
  return (
    `export=saved:${done.ok ? "ok" : done.code || "bad"}` +
    `/list:${kept ? "ok" : "bad"}` +
    `/manifest:${untouched ? "ok" : "bad"}` +
    `/cancel:${cancelOk ? "ok" : "bad"}`
  );
}
/**
 * 导出为 HTML（作者反馈）：正文与附件打包成单文件——图片与文件附件转 data URI、
 * 公式走 KaTeX、KaTeX 字体内联、图片布局写成内联样式；取消对话框不生成也不写盘。
 * @param {{
 *   api: object,
 *   openPath: (path: string) => Promise<{ok: boolean, code?: string}>,
 *   loadIntoView: (source: string) => void,
 *   docEditor: object,
 *   exportHtml: Function,
 *   buildExportHtml: Function,
 * }} options 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runHtmlExportCheck({
  api,
  openPath,
  loadIntoView,
  docEditor,
  exportHtml,
  buildExportHtml,
}) {
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const opened = await openPath("smoke-attach.doci");
  if (!opened.ok) {
    return `html=open:${opened.code || "bad"}`;
  }
  const sample = [
    "# 导出样本",
    "",
    "正文 **粗体** 与 `代码`。",
    "",
    '![图](attachment:k3m9f2a1 "w=50% align=center")',
    "",
    "[资料](attachment:t5n8b1c3)",
    "",
    "行内公式 $x^2$：",
    "",
    "$$",
    "\\frac{a}{b}",
    "$$",
    "",
    "- [ ] 未勾选任务",
    "- [x] 已完成任务",
    "  - [ ] 子任务",
    "",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
  ].join("\n");
  loadIntoView(sample);
  await sleep(400);
  const built = await buildExportHtml({
    api,
    doc: docEditor.instance.state.doc,
    title: "导出样本",
  });
  const html = built.html ?? "";
  const parts = {
    head: html.startsWith("<!doctype html>") && html.includes("<title>导出样本</title>"),
    img:
      html.includes('src="data:image/png;base64,') &&
      html.includes("width:50%") &&
      html.includes("margin-left:auto") &&
      html.includes("margin-right:auto"),
    file: html.includes('class="doci-export-file"') && html.includes("download="),
    math: html.includes('class="katex"'),
    font: html.includes("data:font/woff2;base64,"),
    task:
      html.includes('class="task-item"') &&
      html.includes('class="task-item-body"') &&
      html.includes('<input type="checkbox" disabled>') &&
      html.includes('<input type="checkbox" disabled checked>') &&
      html.includes(".doci-export li.task-item {") &&
      html.includes("display: flex;"),
    loose:
      !html.includes("attachment:") &&
      !html.includes("url(fonts/") &&
      !html.includes("/vendor/"),
    warn: Array.isArray(built.warnings) && built.warnings.length === 0,
  };
  // 取消分支用桩：对话框取消时不生成、不写盘。
  let builds = 0;
  let exports = 0;
  const stub = {
    pickExportHtmlPath: async () => ({ ok: false, code: "CANCEL", message: "已取消导出" }),
    exportHtml: async () => {
      exports += 1;
      return { ok: true };
    },
  };
  const cancelled = await exportHtml(stub, "导出样本", async () => {
    builds += 1;
    return { html: "<p>x</p>", warnings: [] };
  });
  parts.cancel =
    cancelled.ok === false &&
    cancelled.code === "CANCEL" &&
    builds === 0 &&
    exports === 0;
  // 真实链路：-smoke 注入的对话框第一次给出 data 目录下的 smoke-export.html，
  // 第二次取消；取消那次同样不生成、不写盘。
  const done = await exportHtml(api, "导出样本", () =>
    buildExportHtml({ api, doc: docEditor.instance.state.doc, title: "导出样本" }),
  );
  parts.save =
    done.ok === true &&
    String(done.path).endsWith("smoke-export.html") &&
    Array.isArray(done.warnings) &&
    done.warnings.length === 0;
  let againBuilt = 0;
  const again = await exportHtml(api, "导出样本", async () => {
    againBuilt += 1;
    return { html: "<p>x</p>", warnings: [] };
  });
  parts.again = again.ok === false && again.code === "CANCEL" && againBuilt === 0;
  const bad = Object.entries(parts)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  return bad.length === 0 ? "html=ok" : `html=bad:${bad.join("/")}`;
}
/**
 * 附件列表的验收（M3-T8）：列表条数等于清单条数；点击列表项能定位正文块；
 * 右键弹出页面内菜单（导出/删除），Esc 关闭；损坏条目的导出按钮禁用。
 * @param {{
 *   api: object,
 *   insertFilesAsBytes: (files: File[]) => Promise<object>,
 *   locateAttachment: (item: object) => boolean,
 *   refreshAttachments: () => Promise<unknown[]>,
 * }} options 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runAttachmentListCheck({ api, insertFilesAsBytes, locateAttachment, refreshAttachments }) {
  const file = new File([new TextEncoder().encode("列表样本")], "smoke-list.txt", {
    type: "text/plain",
  });
  const made = await insertFilesAsBytes([file]);
  if (!made.ok || !made.items?.length) {
    return `alist=insert:${made.code || "bad"}`;
  }
  const id = made.items[0].id;
  await refreshAttachments();
  const items = (await api.doc.attachments()).items ?? [];
  const rows = Array.from(document.querySelectorAll("#attach-list .attach-item"));
  const countOk = rows.length === items.length && rows.some((row) => row.dataset.id === id);
  const located = locateAttachment({ id, name: "smoke-list.txt", status: "ok" }) === true;

  const row = rows.find((item) => item.dataset.id === id);
  row?.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }),
  );
  const menuEl = document.getElementById("attach-menu");
  const menuOk = Boolean(menuEl) && !menuEl.hidden && menuEl.querySelectorAll("button").length === 2;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  const closed = Boolean(menuEl) && menuEl.hidden;

  // 损坏条目：导出按钮必须禁用（design §2.4.3）；本次会话没有损坏条目就记 skip。
  const broken = items.find((item) => item.status === "damaged");
  const brokenRow = rows.find((item) => item.dataset.id === broken?.id);
  let guardOk = "skip";
  if (brokenRow) {
    brokenRow.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }),
    );
    const exportButton = menuEl?.querySelector('button[data-action="export"]');
    guardOk = exportButton?.disabled === true ? "ok" : "bad";
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  }
  return (
    `alist=count:${countOk ? "ok" : "bad"}` +
    `/locate:${located ? "ok" : "bad"}` +
    `/menu:${menuOk ? "ok" : "bad"}` +
    `/close:${closed ? "ok" : "bad"}` +
    `/guard:${guardOk}`
  );
}
export async function runAttachLimitCheck({ api, insertPaths }) {
  const calls = [];
  const stub = {
    attach: {
      insertFiles: async (paths, allowLarge) => {
        calls.push(allowLarge === true);
        if (!allowLarge) {
          return {
            ok: false,
            code: "E_CONFIRM_REQUIRED",
            message: "需要确认",
            hint: "确认后重试",
            items: [],
          };
        }
        return {
          ok: true,
          code: "",
          items: [{ id: "01234567", name: "a.pdf", size: 1, mime: "", entry: "", duplicated: false }],
        };
      },
    },
  };
  const cancelled = await insertPaths(stub, ["a.pdf"], async () => false);
  const cancelOk = cancelled.ok === false && cancelled.code === "CANCEL" && calls.length === 1;
  // 重置计数：确认重试这一步必须只看自己这一次调用的 allowLarge 序列。
  calls.length = 0;
  const retried = await insertPaths(stub, ["a.pdf"], async () => true);
  const retryOk = retried.ok === true && calls.length === 2 && calls[0] === false && calls[1] === true;
  const missing = await api.attach.insertFiles(["smoke-missing-attach.bin"], false);
  const missingOk = missing.ok === false && missing.code === "E_FILE_MISSING";
  return (
    `limit=confirm:${cancelOk ? "ok" : "bad"}` +
    `/retry:${retryOk ? "ok" : "bad"}` +
    `/missing:${missingOk ? "ok" : "bad"}`
  );
}

/**
 * M4-T9：动作注册表与快捷键同源。条目 ≥32、10 字段齐全、每条快捷键能反查回自己，
 * 并真实派发一次 Ctrl+F / Esc，证明键盘入口确实经统一入口执行动作。
 * @param {object} registry `createActions` 的返回值
 * @param {HTMLElement} findBar 查找栏
 * @param {HTMLElement} findInput 查找词输入框
 * @returns {Promise<string>} 一行结论
 */
export async function runShortcutCheck({ registry, findBar, findInput }) {
  const list = registry.list;
  const required = ["id", "label", "group", "enabled", "reason", "run"];
  const shapeOk = list.every(
    (action) =>
      required.every((name) => name in action) &&
      typeof action.enabled === "function" &&
      typeof action.reason === "function" &&
      typeof action.pressed === "function" &&
      typeof action.checkable === "boolean" &&
      "shortcut" in action &&
      "icon" in action,
  );
  const byKey = list
    .filter((action) => action.shortcut)
    .every((action) => {
      const event = new KeyboardEvent("keydown", {
        key: action.shortcut.key,
        ctrlKey: action.shortcut.ctrl === true,
        shiftKey: action.shortcut.shift === true,
        altKey: action.shortcut.alt === true,
      });
      return actionForKey(list, event)?.id === action.id;
    });
  const closedFirst = findBar.hidden === true;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true }));
  await new Promise((resolve) => window.setTimeout(resolve, 80));
  const opened = findBar.hidden === false && document.activeElement === findInput;
  findInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await new Promise((resolve) => window.setTimeout(resolve, 40));
  const closed = findBar.hidden === true;
  const dispatchOk = closedFirst && opened && closed;
  const ok = list.length >= 32 && shapeOk && byKey && dispatchOk;
  return `shortcut=${ok ? "ok" : `bad:${list.length}/${shapeOk}/${byKey}/${dispatchOk}`}`;
}

/**
 * M4-T6：逐套切换 4 套皮肤，核对 dataset 写入、切换耗时 ≤200ms、正文/滚动/光标
 * 不变，最后恢复跟随系统（R-5.6.4）。读数取 `.app-body` 这个真实滚动容器。
 * @param {{theme: object, docEditor: object, scroller: HTMLElement|null}} input 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runSkinCheck({ theme, docEditor, scroller }) {
  const root = document.documentElement;
  const before = {
    md: docEditor.getMarkdown(),
    top: scroller?.scrollTop ?? 0,
    at: docEditor.instance.state.selection.from,
  };
  const darkIds = new Set(["win11-dark", "carbon"]);
  let ok = true;
  let worst = 0;
  for (const id of ["win11-light", "win11-dark", "fluent2", "carbon"]) {
    const result = await theme.setSkin(id);
    worst = Math.max(worst, result.ms);
    ok =
      ok &&
      result.skin === id &&
      result.mode === (darkIds.has(id) ? "dark" : "light") &&
      root.dataset.skin === id &&
      root.dataset.mode === result.mode &&
      result.ms <= 200;
  }
  const follow = await theme.setFollowSystem(true);
  const expect = theme.systemDark() ? "win11-dark" : "win11-light";
  ok = ok && follow.skin === expect && root.dataset.skin === expect;
  const after = {
    md: docEditor.getMarkdown(),
    top: scroller?.scrollTop ?? 0,
    at: docEditor.instance.state.selection.from,
  };
  ok = ok && before.md === after.md && before.top === after.top && before.at === after.at;
  return `skin=${ok ? "ok" : "bad"}/worst=${Math.ceil(worst)}ms`;
}
/**
 * M4-T10：菜单栏验收。顶层恰 6 个、菜单项 34（含 2 个子菜单父项）、子菜单二级 12；
 * 四种关闭触发（再次点击同一标题 / Esc / 点外部 / 窗口失焦）都收敛到 closeAll；
 * F10 把焦点移入菜单栏、↓ 展开并聚焦首个可用项；只读文档下"保存"置灰而"另存为"可用；
 * 全程正文与滚动位置不变。
 * @param {{menu: object, bar: HTMLElement, docEditor: object, api: object, applyState: Function}} input 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runMenuCheck({ menu, bar, docEditor, api, applyState }) {
  const titles = Array.from(bar.querySelectorAll('[role="menuitem"][aria-haspopup]'));
  const topOk = titles.length === 6;
  let items = 0;
  let subs = 0;
  for (const def of menu.defs) {
    for (const item of def.items) {
      if (item.sep) {
        continue;
      }
      items += 1;
      if (item.submenu) {
        subs += item.items.filter((sub) => !sub.sep).length;
      }
    }
  }
  const itemsOk = items === 34 && subs === 12;

  // 子菜单：入口项点击后二级面板必须真的展开，且入口项本身不能消失。
  const subMenuOk = (menuId, subId) => {
    titles.find((title) => title.dataset.menu === menuId)?.click();
    const entry = document.querySelector(
      `.menu-dropdown[data-menu="${menuId}"] .menu-item-sub[data-submenu="${subId}"]`,
    );
    entry?.click();
    const panel = document.querySelector(`.menu-dropdown-sub[data-submenu="${subId}"]`);
    const ok =
      Boolean(entry && panel) &&
      panel.hidden === false &&
      entry.hidden === false &&
      getComputedStyle(entry).display !== "none" &&
      panel.querySelectorAll("[data-action-id]").length > 0;
    menu.closeAll();
    return ok;
  };
  const subOpenOk = subMenuOk("format", "heading") && subMenuOk("view", "skin");

  // 勾选标记只给按下项：aria-checked=true 才有 ✓，未按下的可勾选项不能带 ✓。
  const marksOk = (() => {
    titles.find((title) => title.dataset.menu === "view")?.click();
    const items = Array.from(
      document.querySelectorAll('.menu-dropdown[data-menu="view"] [data-action-id]'),
    );
    let ok =
      items.length > 0 && items.some((item) => item.getAttribute("aria-checked") === "false");
    for (const item of items) {
      const mark = item.querySelector(".menu-check")?.textContent ?? "";
      const want = item.getAttribute("aria-checked") === "true" ? "✓" : "";
      if (mark !== want) {
        ok = false;
      }
    }
    menu.closeAll();
    return ok;
  })();

  const scroller = document.querySelector(".app-body");
  const scroll0 = scroller?.scrollTop ?? 0;
  const md0 = docEditor.getMarkdown();
  const fileTitle = titles.find((title) => title.dataset.menu === "file");
  const filePopup = document.querySelector('.menu-dropdown[data-menu="file"]');
  const shown = () => Boolean(filePopup) && filePopup.hidden === false;

  fileTitle?.click();
  const opened = shown();
  fileTitle?.click();
  const reclick = !shown();

  fileTitle?.click();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  const escOk = !shown();

  fileTitle?.click();
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  const outsideOk = !shown();

  fileTitle?.click();
  window.dispatchEvent(new Event("blur"));
  const blurOk = !shown();

  menu.closeAll();
  const scrollMenu = scroller?.scrollTop ?? 0;
  docEditor.focus();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "F10" }));
  const f10Ok = bar.contains(document.activeElement);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
  const focused = document.activeElement;
  const downOk =
    focused?.getAttribute("role") === "menuitem" &&
    focused.getAttribute("aria-disabled") !== "true" &&
    focused.closest(".menu-dropdown") !== null;
  menu.closeAll();

  // 只读文档：文件→保存 置灰且 title 说明原因、文件→另存为 仍可用、点击不产生写操作。
  const before = await api.doc.state();
  applyState({ ...before, ok: true, readOnly: true, warnings: [] });
  const saveItem = document.querySelector(
    '.menu-dropdown[data-menu="file"] [data-action-id="file.save"]',
  );
  const saveAsItem = document.querySelector(
    '.menu-dropdown[data-menu="file"] [data-action-id="file.saveAs"]',
  );
  const roSave =
    saveItem?.getAttribute("aria-disabled") === "true" && (saveItem.title ?? "").includes("只读");
  const roSaveAs = saveAsItem?.getAttribute("aria-disabled") === "false";
  saveItem?.click();
  const roQuiet = (await api.doc.state()).dirty === before.dirty;
  applyState({ ...before, ok: true, warnings: [] });
  const roOk = roSave && roSaveAs && roQuiet;

  const scrollEnd = scroller?.scrollTop ?? 0;
  const mdEnd = docEditor.getMarkdown() === md0;
  // 菜单开关/F10 导航不改滚动位置；只读状态切换后的重排不算菜单跳动。
  const intact = scrollMenu === scroll0 && mdEnd;
  const closeOk = opened && reclick && escOk && outsideOk && blurOk;
  return (
    `menu=${topOk ? "6" : `bad:${titles.length}`} · ` +
    `items=${itemsOk ? "34" : `${items}`} · sub=${subs} · subopen=${subOpenOk ? "ok" : "bad"} · ` +
    `mark=${marksOk ? "ok" : "bad"} · ` +
    `close=${closeOk ? "ok" : `${opened}/${reclick}/${escOk}/${outsideOk}/${blurOk}`} · ` +
    `f10=${f10Ok ? "ok" : "bad"} · down=${downOk ? "ok" : "bad"} · ` +
    `ro=${roOk ? "ok" : `${roSave}/${roSaveAs}/${roQuiet}`} · ` +
    `intact=${intact ? "ok" : `bad:${scroll0}->${scrollMenu}->${scrollEnd}/${mdEnd ? "md" : "mdx"}`}`
  );
}

/**
 * M4-T11：工具栏验收。恰 15 个控件；粗体段内 `aria-pressed=true`、普通段回落 `false`
 * 且两次读取间隔 ≤500ms；源码视图下 15 个控件全部禁用不隐藏、`title` 说明原因，切回恢复。
 * @param {{
 *   toolbar: object,
 *   docEditor: object,
 *   loadIntoView: (source: string) => void,
 *   switchView: (mode: string) => Promise<boolean>,
 * }} input 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runToolbarCheck({ toolbar, docEditor, loadIntoView, switchView }) {
  const controls = Array.from(document.querySelectorAll("#toolbar [data-action-id]"));
  const countOk = controls.length === 15 && toolbar.buttons.length === 15;
  const boldButton = controls.find((button) => button.dataset.actionId === "format.bold");
  const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

  loadIntoView("普通段落\n\n**粗体文字**\n");
  await wait(30);
  const instance = docEditor.instance;
  let boldPos = -1;
  instance.state.doc.descendants((node, pos) => {
    if (boldPos < 0 && node.isText && node.marks.some((mark) => mark.type.name === "bold")) {
      boldPos = pos + 1;
    }
  });
  if (boldPos < 0) {
    return "tools=bad · press=bad:sample · dis=bad";
  }
  instance.commands.setTextSelection(boldPos);
  const startOn = performance.now();
  await wait(260);
  const pressedOn = boldButton?.getAttribute("aria-pressed") === "true";
  const onMs = performance.now() - startOn;

  instance.commands.setTextSelection(1);
  const startOff = performance.now();
  await wait(260);
  const pressedOff = boldButton?.getAttribute("aria-pressed") === "false";
  const offMs = performance.now() - startOff;
  const pressOk = pressedOn && pressedOff && onMs <= 500 && offMs <= 500;

  // 三个模板按钮都经 actions.run 同一入口：表格 3×3（焦点在表头）、行内公式、公式块。
  const press = async (id) => {
    controls.find((button) => button.dataset.actionId === id)?.click();
    await wait(10);
  };
  loadIntoView("");
  await wait(10);
  await press("insert.table");
  let hasTable = false;
  instance.state.doc.descendants((node) => {
    if (node.type.name === "table") {
      hasTable = true;
    }
  });
  const $from = instance.state.selection.$from;
  let headerFocus = false;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    if ($from.node(depth).type.name === "tableHeader") {
      headerFocus = true;
      break;
    }
  }
  // 公式按钮插的是公式节点空模板（R-5.2.20 b），不是要等重新解析的纯文本。
  loadIntoView("");
  await wait(10);
  await press("insert.mathInline");
  const inlineNode = instance.state.doc.nodeAt(instance.state.selection.from);
  const inlineOk =
    inlineNode?.type.name === "inlineMath" &&
    inlineNode.attrs.latex === "" &&
    instance.view.dom.querySelectorAll(".doci-math-inline.doci-math-empty").length === 1;
  loadIntoView("");
  await wait(10);
  await press("insert.mathBlock");
  const blockDoc = instance.state.doc;
  const blockOk =
    blockDoc.firstChild?.type.name === "blockMath" &&
    blockDoc.firstChild.attrs.latex === "" &&
    instance.state.selection.from === 0 &&
    instance.view.dom.querySelectorAll(".doci-math-block.doci-math-empty").length === 1;
  const cmdOk = hasTable && headerFocus && inlineOk && blockOk;

  await switchView("source");
  const disabledSource = controls.every(
    (button) =>
      button.disabled === true &&
      button.getAttribute("aria-disabled") === "true" &&
      (button.title ?? "").includes("源码视图下不可用"),
  );
  await switchView("wysiwyg");
  const restored = controls.some((button) => button.disabled === false);

  return (
    `tools=${countOk ? "15" : `bad:${controls.length}`} · ` +
    `press=${pressOk ? "ok" : `bad:${Math.ceil(onMs)}/${Math.ceil(offMs)}`} · ` +
    `cmd=${cmdOk ? "ok" : `${hasTable}/${headerFocus}/${inlineOk}/${blockOk}`} · ` +
    `dis=${disabledSource && restored ? "ok" : `${disabledSource}/${restored}`}`
  );
}
/**
 * M4-T12：系统文件对话框的另存为两条分支（-smoke 下 PickDialog 由 main.go 注入）。
 * 第一次返回 `<数据目录>\smoke-saveas.doci` → 落盘、path 指向它、title = 文件名去扩展名、
 * 状态栏"已保存"；第二次返回 "" → path/dirty/title/正文/savedAt 不变、状态栏不含"已保存"。
 * @param {{api: object, saveAsDocument: Function}} input 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runDialogCheck({ api, saveAsDocument }) {
  const statusEl = document.getElementById("status");
  await saveAsDocument();
  const saved = await api.doc.state();
  const savedPath = String(saved.path ?? "");
  const saveasOk =
    saved.ok &&
    savedPath.toLowerCase().endsWith("smoke-saveas.doci") &&
    saved.title === "smoke-saveas" &&
    saved.dirty === false &&
    (statusEl?.textContent ?? "").includes("已保存");

  await saveAsDocument();
  const after = await api.doc.state();
  const cancelOk =
    after.path === saved.path &&
    after.dirty === saved.dirty &&
    after.title === saved.title &&
    after.savedAt === saved.savedAt &&
    after.source === saved.source &&
    !(statusEl?.textContent ?? "").includes("已保存");
  return (
    `saveas=${saveasOk ? "ok" : `bad:${saved.code || "state"}`}` +
    ` · cancel=${cancelOk ? "ok" : "bad"}`
  );
}
/**
 * M5-T2：数据目录展示与模式提示。`DataDir` 返回路径/模式/可写性与尝试记录；
 * 关于弹窗列出当前数据目录、模式、构建时间与 WebView2 版本；只读与模式切换
 * 时启动横幅给出提示且可收起（spec 6.6.7、5.5.3 第 3 条）。
 * @param {{api: object, about: Function, showDataNotices: Function}} input 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runDataDirCheck({ api, about, showDataNotices }) {
  const info = await api.info();
  const data = await api.dataDir();
  const modes = ["portable", "fallback", "override", "readonly"];
  const dirOk =
    data.ok &&
    (data.mode === "readonly" ? data.path === "" : data.path !== "") &&
    modes.includes(data.mode) &&
    data.writable === (data.mode !== "readonly") &&
    Array.isArray(data.attempts) &&
    data.attempts.length > 0 &&
    typeof data.prevMode === "string";

  const dialog = document.getElementById("about-dialog");
  const list = document.getElementById("about-list");
  await about();
  const labels = Array.from(list?.querySelectorAll("dt") ?? []).map((el) => el.textContent);
  const values = Array.from(list?.querySelectorAll("dd") ?? []).map((el) => el.textContent);
  const pathIndex = labels.indexOf("当前数据目录");
  const aboutOk =
    dialog?.open === true &&
    pathIndex >= 0 &&
    values[pathIndex] === (data.path || "（内存，不落盘）") &&
    labels.includes("当前模式") &&
    labels.includes("WebView2 版本") &&
    labels.includes("构建时间");
  if (dialog?.open) {
    dialog.close();
  }

  const banner = document.getElementById("data-banner");
  const text = document.getElementById("data-banner-text");
  showDataNotices({ dataMode: "readonly" });
  const readonlyOk = banner?.hidden === false && (text?.textContent ?? "").includes("不可写");
  if (banner) {
    banner.hidden = true;
  }
  showDataNotices({ dataMode: "portable", dataModeChanged: true, dataPrevMode: "fallback" });
  const switchOk =
    banner?.hidden === false && (text?.textContent ?? "").includes("不会自动迁移");
  if (banner) {
    banner.hidden = true;
  }
  if (text) {
    text.textContent = "";
  }

  // M5-T3：更高 schema_version / settings_version 时保留原库并以默认值启动的提示。
  showDataNotices({ dataMode: "portable", metaNotice: "schema_too_new" });
  const schemaNoticeOk =
    banner?.hidden === false &&
    (text?.textContent ?? "").includes("更高版本") &&
    (text?.textContent ?? "").includes("保留");
  if (banner) {
    banner.hidden = true;
  }
  showDataNotices({ dataMode: "portable", metaNotice: "settings_too_new" });
  const settingsNoticeOk =
    banner?.hidden === false &&
    (text?.textContent ?? "").includes("默认值") &&
    (text?.textContent ?? "").includes("保留");
  if (banner) {
    banner.hidden = true;
  }
  if (text) {
    text.textContent = "";
  }

  return (
    `dd=${dirOk ? "ok" : `bad:${data.code || "state"}`}` +
    ` · about=${aboutOk ? "ok" : "bad"}` +
    ` · ro=${readonlyOk ? "ok" : "bad"}` +
    ` · switch=${switchOk ? "ok" : "bad"}` +
    ` · notice=${schemaNoticeOk && settingsNoticeOk ? "ok" : "bad"}` +
    ` · meta=${info.metaNotice || "none"}`
  );
}
/**
 * M5-T4：窗口状态（spec 6.6.4）。启动时侧栏宽度已从 doci.db 恢复；此处验证
 * 读回、保存 260 → 读回 260 并应用到侧栏、夹取边界，最后恢复原值并应用回去。
 * 只读数据目录下写入被拒（E_READONLY）也算预期结论，不报坏。
 * @param {{api: object, aside: HTMLElement | null, applySidebarWidth: Function,
 *   clampSidebarWidth: Function}} input 依赖
 * @returns {Promise<string>} 一行结论
 */
export async function runWindowStateCheck({ api, aside, applySidebarWidth, clampSidebarWidth }) {
  const before = await api.windowState.get();
  const readOk =
    before.ok &&
    Number.isInteger(before.sidebarW) &&
    before.sidebarW >= 120 &&
    before.sidebarW <= 420;
  // 启动恢复的宽度必须已经写在侧栏上（loadSidebarWidth 已应用）。
  const restoredOk = readOk && aside?.style.flexBasis === `${before.sidebarW}px`;
  const original = readOk ? before.sidebarW : 180;

  const saved = await api.windowState.set({ sidebarW: 260 });
  if (!saved.ok && saved.code === "E_READONLY") {
    return (
      `wstate=ro` +
      ` · restore=${restoredOk ? "ok" : "bad"}` +
      ` · clamp=${clampSidebarWidth(5) === 120 && clampSidebarWidth(999) === 420 ? "ok" : "bad"}`
    );
  }
  const mid = await api.windowState.get();
  const roundOk = saved.ok && mid.ok && mid.found && mid.sidebarW === 260;
  const applied = applySidebarWidth(aside, mid.sidebarW);
  const appliedOk = applied === 260 && aside?.style.flexBasis === "260px";
  const clampOk =
    clampSidebarWidth(5) === 120 &&
    clampSidebarWidth(999) === 420 &&
    clampSidebarWidth(0) === 180;

  // 恢复原值，免得冒烟改动后续启动的侧栏宽度。
  await api.windowState.set({ sidebarW: original });
  applySidebarWidth(aside, original);
  const after = await api.windowState.get();
  const rollbackOk = after.ok && after.sidebarW === original && after.found;

  const ok = readOk && restoredOk && roundOk && appliedOk && clampOk && rollbackOk;
  return (
    `wstate=${ok ? "ok" : `bad:${saved.code || before.code || "state"}`}` +
    ` · restore=${restoredOk ? "ok" : "bad"}` +
    ` · clamp=${clampOk ? "ok" : "bad"}`
  );
}
/**
 * M5-T6：打开、单实例事件与文档生命周期（spec §5.5，R-5.5.2/4/6/7/8/9）。
 * 覆盖未保存三选项（放弃/取消/保存的按钮文案与返回映射）、打开冲突的放弃与取消、
 * close.request 取消保持打开、open.request 转发打开、只读 Ctrl+S 转交另存为、
 * resetSessionUi 清空查找栏与预览弹窗，以及 PollEvents 回包形状。
 * 全程不点"保存并退出"等会结束进程的分支；结尾把会话留在 smoke-draft.doci 干净态。
 * @param {{
 *   api: object,
 *   docEditor: object,
 *   applyState: Function,
 *   askUnsaved: Function,
 *   openPath: Function,
 *   handleEvent: Function,
 *   openFind: Function,
 *   closeFind: Function,
 * }} ctx shell 上下文
 * @returns {Promise<string>} 一行结论
 */
export async function runLifecycleCheck(ctx) {
  const { api, docEditor, applyState, askUnsaved, openPath, handleEvent, openFind, closeFind } = ctx;
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const waitFor = async (check, ms = 3000) => {
    const start = performance.now();
    while (performance.now() - start <= ms) {
      if (check()) {
        return true;
      }
      await sleep(20);
    }
    return false;
  };
  const dialog = document.getElementById("confirm-dialog");
  const okBtn = document.getElementById("confirm-dialog-ok");
  const thirdBtn = document.getElementById("confirm-dialog-third");
  const cancelBtn = dialog?.querySelector("button.btn-secondary");
  const statusEl = document.getElementById("status");
  const facts = [];

  // 三选项：按钮文案与返回映射（放弃 → discard，取消 → 空串，保存 → save），关闭后恢复默认。
  const first = askUnsaved("冒烟冲突 1", "保存并打开", "放弃修改并打开");
  const shapeOk =
    dialog?.open === true &&
    okBtn?.textContent === "保存并打开" &&
    cancelBtn?.textContent === "取消" &&
    thirdBtn?.hidden === false &&
    thirdBtn?.textContent === "放弃修改并打开";
  thirdBtn?.click();
  const discardAns = await first;
  const restoreOk =
    dialog?.open === false &&
    thirdBtn?.hidden === true &&
    okBtn?.textContent === "继续" &&
    cancelBtn?.textContent === "取消";
  const second = askUnsaved("冒烟冲突 2", "保存并打开", "放弃修改并打开");
  cancelBtn?.click();
  const cancelAns = await second;
  const third = askUnsaved("冒烟冲突 3", "保存并打开", "放弃修改并打开");
  okBtn?.click();
  const saveAns = await third;
  const threeOk = shapeOk && discardAns === "discard" && cancelAns === "" && saveAns === "save";
  facts.push(`three=${threeOk ? "ok" : `bad:${shapeOk}/${discardAns}/${cancelAns}/${saveAns}`}`);
  facts.push(`restore=${restoreOk ? "ok" : "bad"}`);

  // 会话隔离（R-5.5.7）：打开新文档清空查找栏、计数与预览弹窗。
  const isoOpen = await openPath("smoke-doccheck.doci");
  openFind();
  const findBar = document.getElementById("find-bar");
  const findInput = document.getElementById("find-input");
  findInput.value = "隔离测试";
  findInput.dispatchEvent(new Event("input", { bubbles: true }));
  const preview = document.getElementById("attach-dialog");
  try {
    preview?.showModal();
  } catch (err) {
    console.warn("预览弹窗已打开", err);
  }
  const openedNext = await openPath("smoke-mdcheck.doci");
  const isoOk =
    isoOpen.ok &&
    openedNext.ok &&
    findBar?.hidden === true &&
    findInput.value === "" &&
    document.getElementById("find-count")?.textContent === "0" &&
    preview?.open === false;
  closeFind();
  facts.push(`iso=${isoOk ? "ok" : "bad"}`);

  // 未保存冲突（R-5.5.2）：放弃修改并打开 → 目标打开；原文档改动不落盘。
  const mdBefore = (await api.doc.state()).source;
  docEditor.instance.commands.insertContent("冲突放弃标记 ");
  await docEditor.flush();
  await sleep(80);
  const pendingDiscard = openPath("smoke-doccheck-b.doci");
  const discardShown = await waitFor(() => dialog?.open === true, 3000);
  const discardLabels =
    (document.getElementById("confirm-dialog-text")?.textContent ?? "").includes(
      "smoke-doccheck-b.doci",
    ) &&
    okBtn?.textContent === "保存并打开" &&
    thirdBtn?.textContent === "放弃修改并打开";
  thirdBtn?.click();
  const discardReply = await pendingDiscard;
  const discardState = await api.doc.state();
  const discardOpened =
    discardShown &&
    discardLabels &&
    discardReply?.ok === true &&
    String(discardState.path).endsWith("smoke-doccheck-b.doci") &&
    discardState.dirty === false;
  const reopenMd = await openPath("smoke-mdcheck.doci");
  const discardKept = reopenMd.ok === true && reopenMd.source === mdBefore;
  facts.push(
    `conflict=${discardOpened && discardKept ? "ok" : `bad:${discardShown}/${discardLabels}/${discardReply?.ok}/${discardState.path}/${discardKept}`}`,
  );

  // 未保存冲突 → 取消：回 CANCEL，当前文档、dirty 与正文改动都保持。
  docEditor.instance.commands.insertContent("冲突取消标记 ");
  await docEditor.flush();
  await sleep(80);
  const beforeCancel = await api.doc.state();
  const pendingCancel = openPath("smoke-doccheck.doci");
  const cancelShown = await waitFor(() => dialog?.open === true, 3000);
  cancelBtn?.click();
  const cancelReply = await pendingCancel;
  const afterCancel = await api.doc.state();
  const cancelOk =
    cancelShown &&
    dialog?.open === false &&
    cancelReply?.ok === false &&
    cancelReply?.code === "CANCEL" &&
    afterCancel.path === beforeCancel.path &&
    afterCancel.dirty === true &&
    docEditor.getMarkdown().includes("冲突取消标记") &&
    statusEl?.textContent === "未保存";
  facts.push(`cancelopen=${cancelOk ? "ok" : `bad:${cancelShown}/${cancelReply?.code}/${afterCancel.path}/${afterCancel.dirty}`}`);
  await openPath("smoke-doccheck.doci", { force: true });

  // close.request（R-5.5.4）：三选项（保存并退出 / 不保存 / 取消），取消后保持打开且仍 dirty。
  docEditor.instance.commands.insertContent("关闭取消标记 ");
  await docEditor.flush();
  await sleep(80);
  const beforeClose = await api.doc.state();
  const closePending = handleEvent({ name: "close.request", payload: null });
  const closeShown = await waitFor(() => dialog?.open === true, 3000);
  const closeLabels =
    okBtn?.textContent === "保存并退出" &&
    thirdBtn?.textContent === "不保存" &&
    cancelBtn?.textContent === "取消";
  cancelBtn?.click();
  await closePending;
  const afterClose = await api.doc.state();
  const closeOk =
    closeShown &&
    closeLabels &&
    afterClose.path === beforeClose.path &&
    afterClose.dirty === true &&
    statusEl?.textContent === "未保存";
  facts.push(`closeask=${closeOk ? "ok" : `bad:${closeShown}/${closeLabels}/${afterClose.path}/${afterClose.dirty}`}`);
  await openPath("smoke-doccheck.doci", { force: true });

  // open.request（第二实例转发的打开请求）经 handleEvent 打开目标文档。
  const reqReply = await handleEvent({
    name: "open.request",
    payload: { path: "smoke-draft.doci" },
  });
  const reqState = await api.doc.state();
  const reqOk =
    reqReply?.ok === true &&
    String(reqState.path).endsWith("smoke-draft.doci") &&
    document.title === "smoke-draft";
  facts.push(`openreq=${reqOk ? "ok" : "bad"}`);

  // 事件轮询回包形状：ok 且 events 恒为数组（空队列也是 []）。
  const polled = await api.pollEvents();
  facts.push(`poll=${polled.ok && Array.isArray(polled.events) ? "ok" : "bad"}`);

  // 只读 Ctrl+S 转交另存为（R-5.5.8、design 2.6.9）：冒烟注入的保存对话框已取消，
  // 状态栏落"已取消另存为"，期间 Go 侧未收到 Doc.Save（非"文件为只读"保存失败）。
  const realState = await api.doc.state();
  const roPath = realState.path;
  applyState({ ...realState, ok: true, readOnly: true, warnings: [] });
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
  const roStatusOk = await waitFor(() => statusEl?.textContent === "已取消另存为", 3000);
  const afterRo = await api.doc.state();
  const roOk =
    roStatusOk &&
    afterRo.path === roPath &&
    afterRo.dirty === false &&
    realState.readOnly === false;
  applyState({ ...realState, ok: true, warnings: [] });
  facts.push(`rosave=${roOk ? "ok" : "bad"}`);
  return facts.join(" ");
}
