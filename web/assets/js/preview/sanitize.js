// 附件预览的文本与 Markdown 渲染。
// 不走 @open-file-viewer 的 textPlugin：它的 Markdown 分支会动态 import
// prismjs 与 mermaid，而这两个包不在 4 类支持格式的依赖里。这里只用
// marked + DOMPurify，保持预览族体积与断网可用性。
// 两个依赖都是动态 import：只有真正预览 Markdown 时才加载，
// 启动期（含 shell.js → host.js 的静态链）不产生任何 /vendor/preview/ 请求。
const UNSAFE_URL = /^\s*(?:javascript|data|vbscript):/i;
// 外部地址：断网时预览不该等这些请求（R-5.4.12，CSP 另有 img-src 兜底）。
const EXTERNAL_URL = /^(?:https?:)?\/\//i;

/** 把一个文本附件渲染成纯文本块。 */
export function renderPlainText(text) {
  const pre = document.createElement("pre");
  pre.className = "doci-preview-text";
  pre.textContent = text;
  return pre;
}

/** 把 Markdown 渲染成净化后的 HTML 块。 */
export async function renderMarkdown(text) {
  const [markedModule, purifyModule] = await Promise.all([import("marked"), import("dompurify")]);
  const marked = markedModule.marked ?? markedModule.default;
  const DOMPurify = purifyModule.default ?? purifyModule;

  const html = marked.parse(text, { async: false });
  const box = document.createElement("div");
  box.className = "doci-preview-markdown";
  box.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
  for (const link of box.querySelectorAll("a[href]")) {
    if (UNSAFE_URL.test(link.getAttribute("href") ?? "")) {
      link.removeAttribute("href");
    }
  }
  // 预览只渲染内存里的图片：绝对外链一律剥离 src，保留 alt 供作者辨认。
  for (const img of box.querySelectorAll("img[src]")) {
    if (EXTERNAL_URL.test(img.getAttribute("src") ?? "")) {
      img.removeAttribute("src");
    }
  }
  return box;
}