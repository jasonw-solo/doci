// 表格工具条（作者反馈）：光标进入表格时在表格旁显示一行按钮，
// 提供插入/删除行列、合并/拆分单元格、删除表格。
// 按钮只持有动作 id，启用/禁用/执行全部走 actions 注册表（R-5.6.12）；
// 工具条自身不进入 #toolbar（R-5.2.19 的 15 个控件集合不变）。

/** 工具条按钮：短标签供按钮显示，完整说明取自动作 label。 */
const ITEMS = [
  { actionId: "table.addRowBefore", short: "＋行上" },
  { actionId: "table.addRowAfter", short: "＋行下" },
  { actionId: "table.addColumnBefore", short: "＋列左" },
  { actionId: "table.addColumnAfter", short: "＋列右" },
  { actionId: "table.deleteRow", short: "－行" },
  { actionId: "table.deleteColumn", short: "－列" },
  { actionId: "table.mergeCells", short: "合并" },
  { actionId: "table.splitCell", short: "拆分" },
  { actionId: "table.deleteTable", short: "删表" },
];

/**
 * 找当前选区所在的表格节点位置。
 * @param {import("@tiptap/pm/state").EditorState} state 编辑器状态
 * @returns {number} 表格节点位置；不在表格内返回 -1
 */
function tablePosOf(state) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "table") {
      return $from.before(depth);
    }
  }
  return -1;
}

/**
 * 创建表格工具条并挂到页面。
 * @param {{
 *   editor: () => ({instance: object} | null),
 *   actions: object,
 *   visible: () => boolean,
 *   refreshMs?: number,
 * }} options 依赖
 */
export function createTableTools({ editor, actions, visible, refreshMs = 80 }) {
  const bar = document.createElement("div");
  bar.className = "doci-table-tools";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "表格工具");
  const buttons = [];
  for (const spec of ITEMS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "doci-table-tool";
    button.dataset.actionId = spec.actionId;
    button.textContent = spec.short;
    const label = actions.get(spec.actionId)?.label ?? spec.actionId;
    button.title = label;
    button.setAttribute("aria-label", label);
    bar.append(button);
    buttons.push(button);
  }
  document.body.append(bar);

  /** 刷新可见性、按钮禁用态，并把工具条贴到当前表格上方（空间不足时放下方）。 */
  const refresh = () => {
    const handle = editor();
    if (!handle || visible?.() !== true) {
      bar.hidden = true;
      return;
    }
    const pos = tablePosOf(handle.instance.state);
    if (pos < 0) {
      bar.hidden = true;
      return;
    }
    const table = handle.instance.view.nodeDOM(pos);
    if (!(table instanceof HTMLElement) || !table.isConnected) {
      bar.hidden = true;
      return;
    }
    for (const button of buttons) {
      const id = button.dataset.actionId;
      const action = actions.get(id);
      const snapshot = actions.stateOf(id);
      const disabled = snapshot.enabled !== true;
      button.disabled = disabled;
      const label = action?.label ?? id;
      button.title = disabled ? `${label}：${snapshot.reason || "当前不可用"}` : label;
    }
    bar.hidden = false;
    const rect = table.getBoundingClientRect();
    const height = bar.offsetHeight || 30;
    const width = bar.offsetWidth || 240;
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
  // 点击按钮不抢走编辑器选区。
  bar.addEventListener("mousedown", (event) => event.preventDefault());
  window.addEventListener("resize", schedule);
  document.querySelector(".app-body")?.addEventListener("scroll", schedule);

  refresh();
  return { bar, refresh, schedule };
}