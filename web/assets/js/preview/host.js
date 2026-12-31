// 附件预览宿主：按 Go 侧给出的 kind 显式分派，只让 4 类格式进入 @open-file-viewer。
// docx/pptx 等（该库其实能渲染）一律走"暂不支持"分支，保证行为可预期。
// kind 只在 internal/preview 判定一次（design §2.4.5），页面不再自己猜扩展名。
import { loadOfv, pdfOptions } from "./loader.js";
import { renderMarkdown, renderPlainText } from "./sanitize.js";

// R-5.4.13：pdf 加密或损坏时 ofv 默认给英文提示；这里统一成中文文案，
// 并使 fallback 保持可见（不白屏）。
const OFV_MESSAGES = {
  pdfEncryptedTitle: "文件已加密或已损坏，无法预览",
  pdfEncryptedMessage: "请另存为后使用本地阅读器打开。",
  pdfEncryptedAction: "下载 PDF",
  pdfPreviewFailedTitle: "文件已加密或已损坏，无法预览",
  pdfCorruptedMessage: "文件已加密或已损坏，无法预览。",
  pdfCannotLoadMessage: "文件已加密或已损坏，无法预览。",
  pdfDownload: "下载 PDF",
};

// active 是当前预览：destroy 释放 viewer，parts 是读附件时累计的分片数组，
// container 是挂载点。关闭时三者都要放手，预览 DOM 归零（M4-T2）。
let active = null;

// track 登记当前预览，关闭时按登记内容释放。
function track(container, parts, destroy = () => {}) {
  active = { container, parts, destroy };
}

/** 关闭当前预览：释放 viewer、分片数组与预览 DOM。 */
export function closePreview() {
  if (active) {
    active.destroy();
    if (active.parts) {
      // 分片数组由读取附件的一方持有，置空后字节可被回收（R-5.4.4）。
      active.parts.length = 0;
    }
    active.container?.replaceChildren();
    active = null;
  }
}

function block(className, text) {
  const el = document.createElement("div");
  el.className = className;
  el.textContent = text;
  return el;
}

// 不支持格式的降级面板（4.6.5 b/c）：另存为与系统打开由调用方注入，
// 没有动作时按钮置灰，面板仍说明原因，不白屏也不报错。
function renderUnsupported(container, name, actions) {
  const panel = block("doci-preview-unsupported", `暂不支持该格式预览：${name}`);
  for (const [label, run] of [
    ["另存为…", actions?.saveAs],
    ["用系统默认程序打开", actions?.openWith],
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-sm btn-outline-secondary";
    button.textContent = label;
    button.disabled = typeof run !== "function";
    button.addEventListener("click", () => {
      if (typeof run === "function") {
        void run();
      }
    });
    panel.append(button);
  }
  container.append(panel);
}

/**
 * Markdown 预览：默认渲染视图，并提供"查看源码"切换（R-5.4.6）。
 * 源码用同一份原文，切回渲染视图时重新净化，避免残留上一次的 DOM。
 */
async function renderMarkdownView(container, text) {
  const bar = document.createElement("div");
  bar.className = "doci-preview-mdbar";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "btn btn-sm btn-outline-secondary";
  toggle.textContent = "查看源码";
  toggle.setAttribute("aria-pressed", "false");
  const view = document.createElement("div");
  view.className = "doci-preview-mdview";
  view.append(await renderMarkdown(text));

  let source = false;
  let busy = false;
  toggle.addEventListener("click", () => {
    if (busy) {
      return;
    }
    busy = true;
    source = !source;
    toggle.textContent = source ? "查看渲染" : "查看源码";
    toggle.setAttribute("aria-pressed", String(source));
    const next = source ? Promise.resolve(renderPlainText(text)) : renderMarkdown(text);
    void next.then(
      (node) => {
        view.replaceChildren(node);
        busy = false;
      },
      () => {
        source = !source;
        toggle.textContent = source ? "查看渲染" : "查看源码";
        toggle.setAttribute("aria-pressed", String(source));
        busy = false;
      },
    );
  });

  bar.append(toggle);
  container.append(bar, view);
}

/**
 * 在容器中预览一个附件。
 * @param {HTMLElement} container 预览挂载点
 * @param {{kind: string, name: string, blob: Blob, parts?: Uint8Array[],
 *   plan?: {limited: boolean, prefix: number, note: string},
 *   actions?: {saveAs?: Function, openWith?: Function}}} file
 *   附件类别（来自 Go 侧）、文件名、内容、分片、阈值判定与降级动作
 * @returns {Promise<string>} xlsx|txt|md|pdf|unsupported|failed
 */
export async function openPreview(container, file) {
  closePreview();
  container.replaceChildren();
  const parts = file.parts ?? null;
  const kind = file.kind || "unsupported";
  // 先登记：文本分支不建 viewer，失败分支也可能提前返回，关闭时仍要清分片。
  track(container, parts);
  if (kind === "unsupported") {
    renderUnsupported(container, file.name, file.actions);
    return kind;
  }
  // 超限提示放在最上方，正文/表格/PDF 都在它下面（R-5.4.10）。
  if (file.plan?.limited && file.plan.note) {
    container.append(block("doci-preview-note", file.plan.note));
  }
  if (kind === "txt") {
    container.append(renderPlainText(await file.blob.text()));
    return kind;
  }
  if (kind === "md") {
    await renderMarkdownView(container, await file.blob.text());
    return kind;
  }

  // 加载态必须先于模块下载出现：首次预览要等 6MB 的预览族。
  // wrap 负责承接皮肤变量（ofv 会把 --ofv-* 直接写在 .ofv-root 上），
  // stage 单独承载 viewer，避免就绪时把上方的超限提示一起清掉。
  const wrap = document.createElement("div");
  wrap.className = "doci-preview-stage";
  const stage = document.createElement("div");
  stage.className = "doci-preview-canvas";
  const loading = block("doci-preview-loading", "正在加载预览组件…");
  stage.append(loading);
  wrap.append(stage);
  container.append(wrap);
  try {
    const ofv = await loadOfv();
    loading.remove();
    const plugins = kind === "pdf" ? [ofv.pdfPlugin(pdfOptions)] : [ofv.officePlugin()];
    const viewer = ofv.createViewer({
      container: stage,
      file: file.blob,
      fileName: file.name,
      plugins,
      messages: OFV_MESSAGES,
    });
    track(container, parts, () => viewer.destroy());
    return kind;
  } catch (err) {
    stage.replaceChildren(
      block("doci-preview-failed", `预览组件加载失败：${String(err?.message ?? err)}`),
    );
    return "failed";
  }
}