// Markdown 工具栏（M4-T11，design §2.4.9）：恰 15 个控件（1 个下拉 + 14 个按钮），
// 顺序固定；按下态与禁用态只从 actions.stateOf 取数，不在这里另存一份判定。
// 15 项里没有字体/字号/颜色/下划线/打印/导出 PDF（R-5.2.19）。

import { shortcutText } from "/assets/js/actions.js";

/** 控件清单（顺序即视觉顺序，也是 Tab 顺序）。 */
export const CONTROLS = [
  { id: "format.heading", kind: "dropdown", icon: "H" },
  { id: "format.bold", icon: "B" },
  { id: "format.italic", icon: "I" },
  { id: "format.strike", icon: "S" },
  { id: "format.code", icon: "‹›" },
  { id: "insert.link", icon: "⛓" },
  { id: "format.quote", icon: "❝" },
  { id: "format.bulletList", icon: "•" },
  { id: "format.orderedList", icon: "1." },
  { id: "format.taskList", icon: "☑" },
  { id: "format.codeBlock", icon: "{ }" },
  { id: "insert.table", icon: "▦" },
  { id: "insert.mathInline", icon: "x²" },
  { id: "insert.mathBlock", icon: "∑" },
  { id: "insert.attach", icon: "📎" },
];

/** 标题下拉的 7 项（与菜单「格式 → 标题」同一份动作）。 */
export const HEADING_ITEMS = [
  { actionId: "heading.paragraph" },
  { actionId: "heading.h1" },
  { actionId: "heading.h2" },
  { actionId: "heading.h3" },
  { actionId: "heading.h4" },
  { actionId: "heading.h5" },
  { actionId: "heading.h6" },
];

/**
 * 建工具栏。
 * @param {{
 *   root: HTMLElement,
 *   actions: object,
 *   menu: object,
 *   blocked: () => string,
 *   refreshMs?: number,
 * }} options 依赖
 */
export function createToolbar({ root, actions, menu, blocked, refreshMs = 200 }) {
  const buttons = [];
  for (const spec of CONTROLS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tool-btn";
    button.dataset.actionId = spec.id;
    button.textContent = spec.icon;
    const label = actions.get(spec.id)?.label ?? spec.id;
    button.setAttribute("aria-label", label);
    if (spec.kind === "dropdown") {
      button.dataset.dropdown = "true";
      button.classList.add("tool-dropdown");
    }
    root.append(button);
    buttons.push(button);
  }
  const headingButton = buttons.find((button) => button.dataset.actionId === "format.heading");
  if (headingButton) {
    menu.bindDropdown(headingButton, "toolbar.heading", HEADING_ITEMS);
  }

  /** 刷新只改属性与类，不改正文、不重建 DOM（R-5.2.21 b）。 */
  const refresh = () => {
    const cause = blocked();
    for (const button of buttons) {
      const id = button.dataset.actionId;
      const action = actions.get(id);
      const snapshot = actions.stateOf(id);
      const disabled = cause !== "" || snapshot.enabled !== true;
      button.disabled = disabled;
      button.setAttribute("aria-disabled", String(disabled));
      const pressed = snapshot.pressed === true;
      if (action?.checkable) {
        button.setAttribute("aria-pressed", String(pressed));
      }
      button.classList.toggle("is-pressed", pressed);
      const sc = action?.shortcut ? shortcutText(action.shortcut) : "";
      button.title = disabled
        ? `${action?.label ?? id}：${cause || snapshot.reason || "当前不可用"}`
        : `${action?.label ?? id}${sc ? ` · ${sc}` : ""}`;
    }
  };

  let timer = 0;
  /** 编辑器事务/选区变化后节流刷新（≤200ms，满足 R-5.2.21 的 500ms 上限）。 */
  const schedule = () => {
    if (timer) {
      return;
    }
    timer = window.setTimeout(() => {
      timer = 0;
      refresh();
    }, refreshMs);
  };

  root.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-action-id]");
    if (!button || button.disabled) {
      return;
    }
    // 标题下拉的点击由 menu.bindDropdown 接管（同一套展开/关闭状态机）。
    if (button.dataset.dropdown === "true") {
      return;
    }
    void actions.run(button.dataset.actionId);
  });

  // 两级密度（R-5.2.18 b）：一行放不下时压缩图标尺寸、间距与内边距，禁止换行与横向滚动。
  const fit = () => {
    root.dataset.density = root.scrollWidth > root.clientWidth ? "compact" : "comfortable";
  };
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(fit).observe(root);
  }
  window.addEventListener("resize", fit);
  fit();
  refresh();

  return { buttons, refresh, schedule, fit };
}