// 图片布局工具条（作者反馈）：选中图片附件后在图片旁显示一行按钮，
// 提供宽度（25%/50%/75%/100%/原始）与对齐（左/居中/右/默认）。
// 按钮只持有动作 id，启用/禁用/执行全部走 actions 注册表（R-5.6.12）；
// 工具条自身不进入 #toolbar（R-5.2.19 的 15 个控件集合不变）。

/** 工具条按钮：短标签供按钮显示，完整说明取自动作 label。 */
const ITEMS = [
  { actionId: "image.width.25", short: "25%" },
  { actionId: "image.width.50", short: "50%" },
  { actionId: "image.width.75", short: "75%" },
  { actionId: "image.width.100", short: "100%" },
  { actionId: "image.width.reset", short: "原始" },
  { actionId: "image.align.left", short: "左" },
  { actionId: "image.align.center", short: "居中" },
  { actionId: "image.align.right", short: "右" },
  { actionId: "image.align.reset", short: "默认" },
];

/**
 * 当前选区若选中了图片附件节点，返回节点位置。
 * @param {import("@tiptap/pm/state").EditorState} state 编辑器状态
 * @returns {number} 节点位置；未选中图片附件返回 -1
 */
function imagePosOf(state) {
  const selection = state.selection;
  const node = selection?.node;
  if (!node || node.type?.name !== "dociAttachment" || node.attrs?.image !== true) {
    return -1;
  }
  return selection.from;
}

/**
 * 创建图片布局工具条并挂到页面。
 * @param {{
 *   editor: () => ({instance: object} | null),
 *   actions: object,
 *   visible: () => boolean,
 *   refreshMs?: number,
 * }} options 依赖
 */
export function createImageTools({ editor, actions, visible, refreshMs = 80 }) {
  const bar = document.createElement("div");
  bar.className = "doci-image-tools";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "图片布局");
  const buttons = [];
  for (const spec of ITEMS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "doci-image-tool";
    button.dataset.actionId = spec.actionId;
    button.textContent = spec.short;
    const label = actions.get(spec.actionId)?.label ?? spec.actionId;
    button.title = label;
    button.setAttribute("aria-label", label);
    bar.append(button);
    buttons.push(button);
  }
  document.body.append(bar);

  /** 刷新可见性、按钮禁用/按下态，并把工具条贴到当前图片上方（空间不足时放下方）。 */
  const refresh = () => {
    const handle = editor();
    if (!handle || visible?.() !== true) {
      bar.hidden = true;
      return;
    }
    const pos = imagePosOf(handle.instance.state);
    if (pos < 0) {
      bar.hidden = true;
      return;
    }
    const node = handle.instance.view.nodeDOM(pos);
    if (!(node instanceof HTMLElement) || !node.isConnected) {
      bar.hidden = true;
      return;
    }
    for (const button of buttons) {
      const id = button.dataset.actionId;
      const action = actions.get(id);
      const snapshot = actions.stateOf(id);
      const disabled = snapshot.enabled !== true;
      button.disabled = disabled;
      button.setAttribute("aria-pressed", snapshot.pressed === true ? "true" : "false");
      const label = action?.label ?? id;
      button.title = disabled ? `${label}：${snapshot.reason || "当前不可用"}` : label;
    }
    bar.hidden = false;
    const rect = node.getBoundingClientRect();
    const height = bar.offsetHeight || 30;
    const width = bar.offsetWidth || 300;
    const top = rect.top - height - 6 >= 4 ? rect.top - height - 6 : rect.bottom + 6;
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - width - 8),
    );
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
  };

  let timer = 0;
  /** 事务/选区变化与滚动后节流刷新。 */
  const schedule = () => {
    if (timer) {
      return;
    }
    timer = window.setTimeout(() => {
      timer = 0;
      refresh();
    }, refreshMs);
  };

  bar.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-action-id]");
    if (!button || button.disabled) {
      return;
    }
    void actions.run(button.dataset.actionId);
  });
  // 点击按钮不抢走编辑器选区（NodeSelection 是动作的作用对象）。
  bar.addEventListener("mousedown", (event) => event.preventDefault());
  window.addEventListener("resize", schedule);
  document.querySelector(".app-body")?.addEventListener("scroll", schedule);

  refresh();
  return { bar, refresh, schedule };
}