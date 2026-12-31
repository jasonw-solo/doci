// M4-T13 皮肤截图取证（一次性留档工具）：4 套皮肤 × 4 类界面依次展示，
// 每步把信标写进 document.title，外部 PowerShell 轮询标题后截窗口。
// 只在 -smoke 且 dist/smoke-shots.doci 存在时由 shell.js 调用。
const SHOTS = [
  ["win11-light", "light"],
  ["win11-dark", "dark"],
  ["fluent2", "light"],
  ["carbon", "dark"],
];

/**
 * 依次展示 4 套皮肤下的主界面、菜单展开、预览容器与弹窗。
 * @param {{openPath: Function, docEditor: object, actions: object}} ctx shell 上下文
 * @returns {Promise<string>} 一行结论
 */
export async function runShots(ctx) {
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const root = document.documentElement;
  const dialog = document.getElementById("attach-dialog");
  const host = document.getElementById("attach-host");
  const shortcuts = document.getElementById("shortcuts-dialog");
  const bar = document.getElementById("menu-bar");
  const layer = document.getElementById("menu-layer");
  const opened = await ctx.openPath("smoke-shots.doci");
  if (!opened.ok) {
    return "shots=openfail";
  }
  await sleep(900);
  const dom = ctx.docEditor.instance.view.dom;
  const step = async (name, ms = 1500) => {
    const end = performance.now() + ms;
    do {
      document.title = name;
      await sleep(120);
    } while (performance.now() < end);
  };
  let made = 0;
  for (const [skin, mode] of SHOTS) {
    root.dataset.skin = skin;
    root.dataset.mode = mode;
    await sleep(300);
    await step(`SHOT-${skin}-main`);
    made += 1;
    const view = bar.querySelectorAll('[role="menuitem"][aria-haspopup]')[4];
    view?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await sleep(250);
    layer.querySelector('[data-submenu="skin"]')?.dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await sleep(350);
    await step(`SHOT-${skin}-menu`);
    made += 1;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await sleep(250);
    const card = dom.querySelector('[data-attachment-id="d0c1m2d3"]');
    card?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const wait = performance.now();
    while (
      performance.now() - wait < 8000 &&
      !(dialog?.open && host?.querySelector(".doci-preview-markdown"))
    ) {
      await sleep(100);
    }
    await sleep(200);
    await step(`SHOT-${skin}-preview`);
    made += 1;
    dialog?.close();
    await sleep(250);
    ctx.actions.run("help.shortcuts");
    await sleep(250);
    await step(`SHOT-${skin}-dialog`);
    made += 1;
    shortcuts?.close();
    await sleep(250);
  }
  return `shots=${made}`;
}