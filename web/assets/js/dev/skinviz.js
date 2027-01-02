// M5-T5 皮肤全覆盖取证（一次性留档工具，dev 目录不计入颜色门禁）。
// 由 shell.js 的 -smoke + smoke-skin.doci 分支调用：逐套皮肤经真实动作切换，
// 采集 14 类元素计算样式写入 ui.skinviz 日志，并发出 3 个截图信标。
const SKINS = ["win11-light", "win11-dark", "fluent2", "carbon"];
const BAD_COLORS = [
  "rgb(13,110,253)", // bootstrap 默认主色（链接）
  "rgb(10,88,202)", // bootstrap 默认链接悬停
  "rgb(214,51,132)", // bootstrap 默认行内代码
  "rgb(255,243,205)", // bootstrap 默认高亮底
];
const SAMPLE = [
  "# 皮肤取证标题",
  "",
  "正文含 [示例链接](https://example.com)、**粗体**、`行内代码` 与引用。",
  "",
  "> 引用块文字",
  "",
  "```js",
  "const skin = 1;",
  "```",
  "",
  "| 列一 | 列二 |",
  "| --- | --- |",
  "| 甲 | 乙 |",
  "",
  "- [说明](attachment:t5n8b1c3)",
  "- [文档](attachment:d0c1m2d3)",
  "- [报表](attachment:x7q2w9e4)",
  "- [图纸](attachment:p0d4f5a6)",
].join("\n");

const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
const norm = (v) => String(v ?? "").toLowerCase().replace(/\s+/g, "");

function pick(out, key, el, props) {
  if (!el) {
    out[key] = "missing";
    return;
  }
  const cs = getComputedStyle(el);
  out[key] = props.map((p) => `${p}=${cs.getPropertyValue(p).trim()}`).join(" ");
}

function probe(out, key, parent, tag, cls, props) {
  if (!parent) {
    out[key] = "missing";
    return;
  }
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (tag === "a") el.setAttribute("href", "#");
  el.textContent = "探针";
  parent.append(el);
  pick(out, key, el, props);
  el.remove();
}

function viewportFacts({ bar, toolbar, pane }) {
  const de = document.documentElement;
  const hidden = !pane || pane.hidden || getComputedStyle(pane).display === "none";
  return [
    `w=${window.innerWidth}`,
    `dpr=${window.devicePixelRatio}`,
    `scroll=${de.scrollWidth}`,
    `client=${de.clientWidth}`,
    `overflowX=${de.scrollWidth > de.clientWidth + 1 ? 1 : 0}`,
    `barOver=${bar.scrollWidth > bar.clientWidth + 1 ? 1 : 0}`,
    `toolOver=${toolbar.scrollWidth > toolbar.clientWidth + 1 ? 1 : 0}`,
    `density=${toolbar.dataset.density || "?"}`,
    `sidebar=${hidden ? "hidden" : "shown"}`,
  ].join(" ");
}

async function emitLog(api, skin, text) {
  const size = 1500;
  for (let i = 0; i < text.length; i += size) {
    try {
      await api.log("INFO", "ui.skinviz", `${skin} ${i / size + 1} ${text.slice(i, i + size)}`);
    } catch {
      // 日志失败不阻断取证，结论里仍保留 FAIL 项。
    }
  }
}

/**
 * 逐套皮肤采集 14 类元素的计算样式并发出截图信标。
 * @param {{api: object, actions: object, docEditor: object}} ctx shell 上下文
 * @returns {Promise<string>} 一行 ASCII 结论
 */
export async function runSkinViz(ctx) {
  const api = ctx.api;
  const root = document.documentElement;
  const dom = ctx.docEditor.instance.view.dom;
  const bar = document.getElementById("menu-bar");
  const layer = document.getElementById("menu-layer");
  const toolbar = document.getElementById("toolbar");
  const statusEl = document.getElementById("status");
  const statusBar = document.querySelector(".status-bar");
  const pane = document.querySelector(".outline-pane");
  const attachDialog = document.getElementById("attach-dialog");
  const attachHost = document.getElementById("attach-host");
  const shortcuts = document.getElementById("shortcuts-dialog");
  const attachMenu = document.getElementById("attach-menu");
  const draftBanner = document.getElementById("draft-banner");
  const title = bar.querySelector('.menu-title[data-menu="file"]');
  const click = (el) => el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

  const initialSkin = root.dataset.skin || "win11-light";
  let initialFollow = true;
  try {
    const reply = await api.prefs.get();
    initialFollow = reply.ok !== true || reply.followSystem !== false;
  } catch {
    // 读不到偏好时按跟随系统恢复。
  }

  // skinOnly 分支只做了后端 open，这里像 shots.js 一样经 openPath 补齐
  // 前端状态与附件表刷新，附件卡片才可点击预览。
  const opened = await ctx.openPath("smoke-skin.doci");
  if (!opened.ok) {
    return `skin=openfail:${opened.code || "denied"}`;
  }
  await sleep(300);
  ctx.docEditor.setMarkdown(SAMPLE);
  await sleep(400);

  const over = (el) => (el && el.scrollWidth > el.clientWidth + 1 ? 1 : 0);
  await emitLog(api, "vp", viewportFacts({ bar, toolbar, pane }));
  // 窄窗口等价于缩放后 CSS 视口变小：只测布局溢出并快速返回（不再跑皮肤/信标）。
  if (window.innerWidth < 1200) {
    return `skin=vp w=${window.innerWidth} over=${over(document.documentElement)}` +
      ` bar=${over(bar)} tool=${over(toolbar)} density=${toolbar.dataset.density || "?"}`;
  }

  const visibleMenu = () => layer.querySelector(".menu-dropdown:not([hidden])");
  const openMenu = async () => {
    if (!visibleMenu()) {
      click(title);
      await sleep(180);
    }
  };
  const closeMenu = async () => {
    if (visibleMenu()) {
      click(title);
      await sleep(140);
    }
  };
  const step = async (name) => {
    const end = performance.now() + 1500;
    do {
      document.title = name;
      await sleep(110);
    } while (performance.now() < end);
  };

  const failures = [];
  const sigs = new Set();
  let maxMs = 0;
  let shots = 0;

  for (const skin of SKINS) {
    const problems = [];
    const started = performance.now();
    const run = ctx.actions.run(`view.skin.${skin}`);
    const applyMs = Math.round(performance.now() - started);
    await Promise.resolve(run);
    const totalMs = Math.round(performance.now() - started);
    maxMs = Math.max(maxMs, totalMs, applyMs);
    await sleep(180);
    if (root.dataset.skin !== skin) problems.push(`switch=${root.dataset.skin}`);
    if (totalMs > 200) problems.push(`slow=${totalMs}ms`);
    let persisted = false;
    try {
      const prefs = await api.prefs.get();
      persisted = prefs.ok === true && prefs.skin === skin && prefs.followSystem === false;
    } catch {
      // 保持 false。
    }
    if (!persisted) problems.push("persist");

    const v = {};
    pick(v, "menubar", bar, ["background-color", "color", "border-bottom-color"]);
    pick(v, "statusbar", statusBar, ["background-color", "color", "border-top-color"]);
    pick(v, "toolbar", toolbar, ["background-color", "border-bottom-color"]);
    pick(v, "sidebar", pane, ["background-color", "color", "border-right-color"]);
    pick(v, "body", dom, ["background-color", "color", "caret-color"]);
    pick(v, "status", statusEl, ["color"]);
    pick(v, "attachcard", dom.querySelector(".doci-attachment"), ["background-color", "color", "border-color"]);
    pick(v, "outline", document.querySelector(".outline-item"), ["color"]);
    pick(v, "code", dom.querySelector("pre"), ["background-color", "color"]);
    pick(v, "inlineCode", dom.querySelector("p code"), ["background-color", "color"]);
    pick(v, "table", dom.querySelector("th") ?? dom.querySelector("td"), [
      "background-color",
      "color",
      "border-color",
    ]);
    const rcs = getComputedStyle(root);
    v.scrollbar = ["--ui-scrollbar-track", "--ui-scrollbar-thumb", "--ui-scrollbar-thumb-hover"]
      .map((p) => `${p}=${rcs.getPropertyValue(p).trim()}`)
      .join(" ");

    const pressed = toolbar.querySelector(".tool-btn.is-pressed");
    const tb = pressed ?? toolbar.querySelector(".tool-btn");
    if (tb && !pressed) tb.classList.add("is-pressed");
    pick(v, "toolPressed", tb, ["background-color", "color"]);
    if (tb && !pressed) tb.classList.remove("is-pressed");
    const disabledBtn = toolbar.querySelector(".tool-btn:disabled");
    if (disabledBtn) {
      pick(v, "toolDisabled", disabledBtn, ["color"]);
    } else {
      const alt = toolbar.querySelectorAll(".tool-btn")[1];
      if (alt) alt.disabled = true;
      pick(v, "toolDisabled", alt, ["color"]);
      if (alt) alt.disabled = false;
    }

    await openMenu();
    const dd = visibleMenu();
    pick(v, "menubarOpen", dd, ["background-color", "color", "border-color"]);
    pick(v, "menuItem", dd?.querySelector(".menu-item"), ["color"]);
    pick(v, "menuKey", dd?.querySelector(".menu-item-key"), ["color"]);
    await closeMenu();

    try {
      ctx.actions.run("help.shortcuts");
    } catch {
      // 下面按未打开记失败。
    }
    await sleep(180);
    if (!shortcuts?.open) problems.push("dialog:closed");
    pick(v, "dialog", shortcuts, ["background-color", "color", "border-color"]);
    shortcuts?.close();
    await sleep(100);

    attachMenu.hidden = false;
    pick(v, "attachMenu", attachMenu, ["background-color", "color", "border-color"]);
    pick(v, "attachMenuItem", attachMenu.querySelector(".attach-menu-item"), ["color"]);
    attachMenu.hidden = true;

    draftBanner.hidden = false;
    pick(v, "banner", draftBanner, ["background-color", "color", "border-color"]);
    draftBanner.hidden = true;

    probe(v, "loading", document.body, "div", "doci-preview-loading", ["color", "background-color"]);
    probe(v, "empty", document.body, "div", "outline-empty", ["color", "background-color"]);

    click(dom.querySelector('[data-attachment-id="d0c1m2d3"]'));
    const wait = performance.now();
    while (
      performance.now() - wait < 6000 &&
      !(attachDialog?.open && attachHost?.querySelector(".doci-preview-markdown"))
    ) {
      await sleep(100);
    }
    const md = attachHost?.querySelector(".doci-preview-markdown");
    if (!(attachDialog?.open && md)) problems.push("preview:missing");
    pick(v, "preview", attachHost?.querySelector(".doci-preview-mdview") ?? md, [
      "background-color",
      "color",
    ]);
    pick(v, "attachDialog", attachDialog, ["background-color", "color"]);
    probe(v, "previewLink", md, "a", "", ["color"]);
    probe(v, "previewCode", md, "code", "", ["color", "background-color"]);
    probe(v, "previewMark", md, "mark", "", ["color", "background-color"]);
    attachDialog?.close();
    await sleep(180);

    for (const [k, t] of Object.entries(v)) {
      const text = norm(t);
      if (text.includes("missing")) problems.push(`miss:${k}`);
      for (const bad of BAD_COLORS) {
        if (text.includes(bad)) problems.push(`old:${k}`);
      }
    }
    const sig = Object.values(v).join("|");
    if (sigs.has(sig)) problems.push("same-sig");
    sigs.add(sig);

    const line = `apply=${applyMs}ms total=${totalMs}ms mode=${root.dataset.mode} persist=${persisted}`;
    await emitLog(api, skin, `${line} problems=${problems.join(",") || "none"}`);
    await emitLog(api, skin, JSON.stringify(v));
    failures.push(...problems.map((p) => `${skin}:${p}`));

    await closeMenu();
    await step(`SHOT-${skin}-menubar-closed`);
    shots += 1;
    await openMenu();
    await step(`SHOT-${skin}-menubar-open`);
    shots += 1;
    await closeMenu();
    await step(`SHOT-${skin}-toolbar`);
    shots += 1;
  }

  const back = initialFollow ? "system" : initialSkin;
  try {
    await Promise.resolve(ctx.actions.run(`view.skin.${back}`));
  } catch {
    // 恢复失败不影响取证结论。
  }
  if (failures.length > 0) {
    return `skin=FAIL(${failures.slice(0, 4).join(",")}) types=14 skins=4 shots=${shots}`;
  }
  return `skin=ok types=14 skins=4 shots=${shots} max=${maxMs}ms persist=ok`;
}