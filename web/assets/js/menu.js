// 应用菜单栏（M4-T10，design §2.4.8）：6 个菜单 34 项，页面内自绘（D12），
// 只持有动作 id，启用/勾选/执行全部经 actions 注册表；四类关闭触发走同一个 closeAll()。
// 下拉层挂在 #menu-layer（不在 #menu-bar 内），所以顶层 6 个 aria-haspopup 项始终只有 6 个。

import { shortcutText } from "/assets/js/actions.js";
import { placePopup } from "/assets/js/popup.js";

const HEADING_ITEMS = [
  { actionId: "heading.paragraph" },
  { actionId: "heading.h1" },
  { actionId: "heading.h2" },
  { actionId: "heading.h3" },
  { actionId: "heading.h4" },
  { actionId: "heading.h5" },
  { actionId: "heading.h6" },
];

const SKIN_ITEMS = [
  { actionId: "view.skin.win11-light" },
  { actionId: "view.skin.win11-dark" },
  { actionId: "view.skin.fluent2" },
  { actionId: "view.skin.carbon" },
  { sep: true },
  { actionId: "view.skin.system" },
];

/** 6 个顶层菜单与 34 个菜单项（子菜单入口 2 个，二级项 12 个）。 */
export const MENU_DEFS = [
  {
    id: "file",
    label: "文件",
    items: [
      { actionId: "file.new" },
      { actionId: "file.open" },
      { actionId: "file.save" },
      { actionId: "file.saveAs" },
      { actionId: "file.exportHtml" },
      { sep: true },
      { actionId: "file.exit" },
    ],
  },
  {
    id: "edit",
    label: "编辑",
    items: [
      { actionId: "edit.undo" },
      { actionId: "edit.redo" },
      { sep: true },
      { actionId: "edit.cut" },
      { actionId: "edit.copy" },
      { actionId: "edit.paste" },
      { sep: true },
      { actionId: "edit.find" },
    ],
  },
  {
    id: "insert",
    label: "插入",
    items: [
      { actionId: "insert.attach" },
      { sep: true },
      { actionId: "insert.table" },
      { actionId: "insert.mathInline" },
      { actionId: "insert.mathBlock" },
      { actionId: "insert.link" },
    ],
  },
  {
    id: "format",
    label: "格式",
    items: [
      { submenu: "heading", label: "标题", items: HEADING_ITEMS },
      { sep: true },
      { actionId: "format.bold" },
      { actionId: "format.italic" },
      { actionId: "format.strike" },
      { actionId: "format.code" },
      { sep: true },
      { actionId: "format.quote" },
      { actionId: "format.bulletList" },
      { actionId: "format.orderedList" },
      { actionId: "format.taskList" },
      { actionId: "format.codeBlock" },
      { sep: true },
      { actionId: "format.numbering" },
    ],
  },
  {
    id: "view",
    label: "视图",
    items: [
      { actionId: "view.wysiwyg" },
      { actionId: "view.source" },
      { sep: true },
      { actionId: "view.sidebar" },
      { sep: true },
      { submenu: "skin", label: "皮肤", items: SKIN_ITEMS },
    ],
  },
  {
    id: "help",
    label: "帮助",
    items: [{ actionId: "help.about" }, { actionId: "help.shortcuts" }],
  },
];

/**
 * 建菜单栏与下拉层。
 * @param {{
 *   bar: HTMLElement,
 *   layer: HTMLElement,
 *   actions: object,
 *   onRun: (id: string) => void,
 *   onFocusEditor: () => void,
 *   onOpening?: () => void,
 * }} options 依赖
 */
export function createMenuBar({ bar, layer, actions, onRun, onFocusEditor, onOpening }) {
  const anchors = new Map();
  const popups = new Map();
  let openId = null;
  let openSubId = null;

  const renderItem = (item) => {
    if (item.sep) {
      const sep = document.createElement("div");
      sep.className = "menu-sep";
      sep.setAttribute("role", "separator");
      return sep;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "menu-item";
    button.tabIndex = -1;
    button.setAttribute("role", "menuitem");
    if (item.submenu) {
      button.classList.add("menu-item-sub");
      button.dataset.submenu = item.submenu;
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      const check = document.createElement("span");
      check.className = "menu-check";
      const label = document.createElement("span");
      label.className = "menu-item-label";
      label.textContent = item.label;
      const arrow = document.createElement("span");
      arrow.className = "menu-arrow";
      arrow.textContent = "▸";
      button.append(check, label, arrow);
    } else {
      const action = actions.get(item.actionId);
      button.dataset.actionId = item.actionId;
      // 勾选标记留给 refresh() 按 pressed 写，初始为空（不能给可勾选项恒打 ✓）。
      const check = document.createElement("span");
      check.className = "menu-check";
      const label = document.createElement("span");
      label.className = "menu-item-label";
      label.textContent = action?.label ?? item.actionId;
      const key = document.createElement("span");
      key.className = "menu-item-key";
      key.textContent = shortcutText(action?.shortcut ?? null);
      button.append(check, label, key);
    }
    return button;
  };

  const renderItems = (containers, items) => {
    for (const item of items) {
      containers.append(renderItem(item));
    }
  };

  for (const def of MENU_DEFS) {
    const title = document.createElement("button");
    title.type = "button";
    title.className = "menu-title";
    title.dataset.menu = def.id;
    title.textContent = def.label;
    title.setAttribute("role", "menuitem");
    title.setAttribute("aria-haspopup", "menu");
    title.setAttribute("aria-expanded", "false");
    bar.append(title);
    anchors.set(def.id, title);

    const popup = document.createElement("div");
    popup.className = "menu-dropdown";
    popup.dataset.menu = def.id;
    popup.setAttribute("role", "menu");
    popup.setAttribute("aria-label", def.label);
    popup.hidden = true;
    renderItems(popup, def.items);
    for (const item of def.items) {
      if (!item.submenu) {
        continue;
      }
      const sub = document.createElement("div");
      sub.className = "menu-dropdown menu-dropdown-sub";
      sub.dataset.submenu = item.submenu;
      sub.setAttribute("role", "menu");
      sub.hidden = true;
      renderItems(sub, item.items);
      popup.append(sub);
    }
    layer.append(popup);
    popups.set(def.id, popup);
  }

  const popupOf = (id) => popups.get(id) ?? null;
  // 入口按钮也带 data-submenu，必须限定到真正的二级面板，否则会选到入口项本身。
  const subPopupOf = (subId) =>
    layer.querySelector(`.menu-dropdown-sub[data-submenu="${subId}"]`) ?? null;

  const itemsOf = (popup) =>
    popup
      ? Array.from(popup.querySelectorAll('[role="menuitem"]')).filter((item) => {
          // 只取本层的项，不把嵌套子菜单里的项算进来。
          return item.parentElement?.closest('[role="menu"]') === popup;
        })
      : [];
  const enabledItemsOf = (popup) =>
    itemsOf(popup).filter((item) => item.getAttribute("aria-disabled") !== "true");

  const closeSub = () => {
    if (!openSubId) {
      return;
    }
    const sub = subPopupOf(openSubId);
    if (sub) {
      sub.hidden = true;
    }
    const parent =
      sub?.parentElement?.querySelector(`[data-submenu="${openSubId}"]`) ?? null;
    parent?.setAttribute("aria-expanded", "false");
    openSubId = null;
  };

  /** 四类关闭触发（再点同一标题 / 点外部 / Esc / 窗口失焦）统一走这里。 */
  const closeAll = ({ focusEditor = false } = {}) => {
    if (openSubId) {
      closeSub();
    }
    if (openId) {
      const popup = popupOf(openId);
      if (popup) {
        popup.hidden = true;
      }
      const anchor = anchors.get(openId);
      anchor?.setAttribute("aria-expanded", "false");
      anchor?.classList.remove("open");
      openId = null;
    }
    for (const sub of layer.querySelectorAll("[data-submenu]")) {
      if (sub.classList.contains("menu-dropdown")) {
        sub.hidden = true;
      }
    }
    if (focusEditor) {
      onFocusEditor();
    }
  };

  /** 只改属性，不改 DOM 结构与正文（R-5.6.11）。 */
  const refresh = () => {
    for (const item of layer.querySelectorAll("[data-action-id]")) {
      const id = item.dataset.actionId;
      const action = actions.get(id);
      const snapshot = actions.stateOf(id);
      item.setAttribute("aria-disabled", String(snapshot.enabled !== true));
      if (action?.checkable) {
        item.setAttribute("aria-checked", String(snapshot.pressed === true));
        const check = item.querySelector(".menu-check");
        if (check) {
          check.textContent = snapshot.pressed === true ? "✓" : "";
        }
      }
      const baseTitle = action
        ? `${action.label}${action.shortcut ? ` · ${shortcutText(action.shortcut)}` : ""}`
        : "";
      if (snapshot.enabled === true) {
        if (baseTitle) {
          item.title = baseTitle;
        } else {
          item.removeAttribute("title");
        }
      } else {
        item.title = snapshot.reason ? `${action?.label ?? id}：${snapshot.reason}` : baseTitle;
      }
    }
  };

  const openSubmenu = (subId, parentItem) => {
    if (openSubId === subId) {
      return;
    }
    closeSub();
    const sub = subPopupOf(subId);
    if (!sub) {
      return;
    }
    sub.hidden = false;
    openSubId = subId;
    parentItem.setAttribute("aria-expanded", "true");
    const box = parentItem.getBoundingClientRect();
    placePopup({ left: box.right + 2, right: box.right + 2, top: box.top, bottom: box.top }, sub, 0);
  };

  const focusFirst = (popup) => {
    enabledItemsOf(popup)[0]?.focus();
  };

  const open = (id, { focus = true } = {}) => {
    if (openId === id) {
      return;
    }
    onOpening?.();
    closeAll();
    const popup = popupOf(id);
    const anchor = anchors.get(id);
    if (!popup || !anchor) {
      return;
    }
    openId = id;
    refresh();
    popup.hidden = false;
    anchor.setAttribute("aria-expanded", "true");
    anchor.classList.add("open");
    placePopup(anchor.getBoundingClientRect(), popup);
    if (focus) {
      focusFirst(popup);
    }
  };

  for (const [id, anchor] of anchors) {
    anchor.addEventListener("click", () => {
      if (openId === id) {
        closeAll();
      } else {
        open(id);
      }
    });
    anchor.addEventListener("pointerenter", () => {
      // 已有菜单展开时，悬停切到相邻标题直接换菜单（状态机 MenuOpen → 相邻菜单）。
      if (openId && openId !== id) {
        open(id);
      }
    });
  }

  // 下拉内：子菜单悬停展开 + 项悬停关闭别的子菜单 + 点击执行。
  layer.addEventListener("pointerover", (event) => {
    const target = event.target;
    const subItem = target.closest?.(".menu-item-sub");
    if (subItem) {
      openSubmenu(subItem.dataset.submenu, subItem);
      return;
    }
    const plain = target.closest?.("[data-action-id]");
    if (plain && !plain.closest("[data-submenu]")) {
      closeSub();
    }
  });
  layer.addEventListener("click", (event) => {
    const target = event.target;
    const subItem = target.closest?.(".menu-item-sub");
    if (subItem) {
      if (openSubId === subItem.dataset.submenu) {
        closeSub();
      } else {
        openSubmenu(subItem.dataset.submenu, subItem);
        focusFirst(subPopupOf(subItem.dataset.submenu));
      }
      return;
    }
    const item = target.closest?.("[data-action-id]");
    if (!item) {
      return;
    }
    if (item.getAttribute("aria-disabled") === "true") {
      // 禁用项不执行，但把原因留在状态栏（R-5.6.11 c）。
      void actions.run(item.dataset.actionId);
      return;
    }
    const id = item.dataset.actionId;
    closeAll({ focusEditor: true });
    onRun(id);
  });

  // 点击外部关闭（pointerdown 阶段即关，判定顺序保证正文点击不丢字）。
  document.addEventListener("pointerdown", (event) => {
    if (!openId) {
      return;
    }
    if (bar.contains(event.target) || layer.contains(event.target)) {
      return;
    }
    closeAll();
  });
  // 窗口失焦同样关闭（R-5.6.11）。
  window.addEventListener("blur", () => closeAll());

  const moveFocus = (popup, delta) => {
    const list = enabledItemsOf(popup);
    if (list.length === 0) {
      return;
    }
    const index = list.indexOf(document.activeElement);
    const next = index < 0 ? 0 : (index + delta + list.length) % list.length;
    list[next].focus();
  };

  const depthPopup = () => {
    if (openSubId) {
      return subPopupOf(openSubId);
    }
    return openId ? popupOf(openId) : null;
  };

  const cycleMenu = (delta) => {
    const ids = MENU_DEFS.map((def) => def.id);
    const current = openId ?? ids[0];
    const index = ids.indexOf(current);
    const next = ids[(index + delta + ids.length) % ids.length];
    open(next);
  };

  /**
   * 菜单相关的键盘入口；返回 true 表示按键已被菜单消费。
   * @param {KeyboardEvent} event 按键事件
   */
  const handleKeydown = (event) => {
    const { key } = event;
    const onBar = bar.contains(document.activeElement);
    const anyOpen = openId !== null;
    if (!anyOpen && !onBar) {
      if (key === "F10" || (key === "Alt" && !event.ctrlKey && !event.shiftKey)) {
        event.preventDefault();
        anchors.get(MENU_DEFS[0].id)?.focus();
        return true;
      }
      return false;
    }
    if (key === "Escape") {
      event.preventDefault();
      if (openSubId) {
        const sub = subPopupOf(openSubId);
        const parent = sub?.parentElement?.querySelector(`[data-submenu="${openSubId}"]`);
        closeSub();
        parent?.focus();
        return true;
      }
      if (anyOpen) {
        const anchor = anchors.get(openId);
        anchor?.focus();
        closeAll();
        return true;
      }
      closeAll({ focusEditor: true });
      return true;
    }
    if (key === "Tab") {
      closeAll();
      return false;
    }
    if (key === "ArrowRight" || key === "ArrowLeft") {
      event.preventDefault();
      const delta = key === "ArrowRight" ? 1 : -1;
      const focused = document.activeElement;
      if (focused?.matches?.(".menu-item-sub") && delta === 1) {
        openSubmenu(focused.dataset.submenu, focused);
        focusFirst(subPopupOf(focused.dataset.submenu));
        return true;
      }
      if (openSubId) {
        const sub = subPopupOf(openSubId);
        const parent =
          sub?.parentElement?.querySelector(`[data-submenu="${openSubId}"]`) ?? null;
        closeSub();
        parent?.focus();
        return true;
      }
      cycleMenu(delta);
      return true;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (!anyOpen) {
        open(openId ?? MENU_DEFS[0].id);
        return true;
      }
      const popup = depthPopup();
      if (!popup) {
        return true;
      }
      if (onBar && !openSubId) {
        open(openId);
        return true;
      }
      moveFocus(popup, key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (key === "Enter" || key === " ") {
      const focused = document.activeElement;
      if (onBar && focused?.classList?.contains("menu-title")) {
        event.preventDefault();
        open(focused.dataset.menu);
        return true;
      }
      if (!anyOpen && focused?.classList?.contains("menu-item-sub")) {
        event.preventDefault();
        openSubmenu(focused.dataset.submenu, focused);
        focusFirst(subPopupOf(focused.dataset.submenu));
        return true;
      }
      return false;
    }
    return false;
  };

  refresh();
  return {
    defs: MENU_DEFS,
    closeAll,
    isOpen: () => openId !== null,
    refresh,
    handleKeydown,
    /** 工具栏的标题下拉复用同一套状态机与关闭收敛。 */
    bindDropdown(anchor, id, items) {
      anchors.set(id, anchor);
      const popup = document.createElement("div");
      popup.className = "menu-dropdown";
      popup.dataset.dropdown = id;
      popup.setAttribute("role", "menu");
      popup.hidden = true;
      renderItems(popup, items);
      layer.append(popup);
      popups.set(id, popup);
      anchor.setAttribute("aria-haspopup", "menu");
      anchor.setAttribute("aria-expanded", "false");
      anchor.addEventListener("click", () => {
        if (openId === id) {
          closeAll();
        } else {
          open(id);
        }
      });
      return popup;
    },
  };
}