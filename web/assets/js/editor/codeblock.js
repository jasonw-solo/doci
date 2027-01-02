// 代码块增强（作者反馈）：语言下拉、复制按钮、逐行行号。
// 沿用 @tiptap/extension-code-block 的节点语义与 Markdown 往返（```lang 围栏），
// 只额外挂一个 NodeView；权威源仍是 Markdown，语言写在围栏上（R-5.2.3）。
import { CodeBlock } from "@tiptap/extension-code-block";

// 常用语言列表；文档里出现列表外的语言时原样保留，不强制改写。
const LANGUAGES = [
  { value: "", label: "纯文本" },
  { value: "bash", label: "Bash" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "csharp", label: "C#" },
  { value: "css", label: "CSS" },
  { value: "go", label: "Go" },
  { value: "html", label: "HTML" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "json", label: "JSON" },
  { value: "markdown", label: "Markdown" },
  { value: "python", label: "Python" },
  { value: "rust", label: "Rust" },
  { value: "sql", label: "SQL" },
  { value: "typescript", label: "TypeScript" },
  { value: "xml", label: "XML" },
  { value: "yaml", label: "YAML" },
];

/**
 * 写剪贴板：优先异步 API，失败时退回页面内临时 textarea（WebView2 两种都可用）。
 * @param {string} text 待复制文本
 * @returns {Promise<boolean>} 是否复制成功
 */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限被拒时继续走回退路径。
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export const DociCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const wrap = document.createElement("div");
      wrap.className = "doci-code-block";

      const bar = document.createElement("div");
      bar.className = "doci-code-bar";
      bar.contentEditable = "false";
      const select = document.createElement("select");
      select.className = "doci-code-lang";
      select.setAttribute("aria-label", "代码块语言");
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "doci-code-copy";
      copy.textContent = "复制";
      bar.append(select, copy);

      const pre = document.createElement("pre");
      pre.className = "doci-code-pre";
      const code = document.createElement("code");
      code.className = "doci-code-content";
      pre.append(code);
      const gutter = document.createElement("div");
      gutter.className = "doci-code-gutter";
      gutter.setAttribute("aria-hidden", "true");
      gutter.contentEditable = "false";
      const body = document.createElement("div");
      body.className = "doci-code-body";
      body.append(gutter, pre);
      wrap.append(bar, body);

      let currentNode = node;
      let resetTimer = 0;

      // 语言选项：固定列表 + 文档里已有的自定义值（避免打开即被改写成"纯文本"）。
      const fillOptions = (current) => {
        select.replaceChildren();
        const known = new Set();
        for (const lang of LANGUAGES) {
          if (lang.value) {
            known.add(lang.value);
          }
          const option = document.createElement("option");
          option.value = lang.value;
          option.textContent = lang.label;
          select.append(option);
        }
        if (current && !known.has(current)) {
          const option = document.createElement("option");
          option.value = current;
          option.textContent = current;
          select.append(option);
        }
        select.value = current || "";
      };

      const renderGutter = () => {
        const text = currentNode.textContent;
        const lines = text.length === 0 ? 1 : text.split("\n").length;
        const frag = document.createDocumentFragment();
        for (let i = 1; i <= lines; i += 1) {
          const line = document.createElement("span");
          line.className = "doci-code-line";
          line.textContent = String(i);
          frag.append(line);
        }
        gutter.replaceChildren(frag);
        const language = currentNode.attrs.language || "";
        if (language) {
          code.dataset.language = language;
        } else {
          delete code.dataset.language;
        }
      };

      const setLanguage = (value) => {
        const pos = typeof getPos === "function" ? getPos() : null;
        if (typeof pos !== "number") {
          return;
        }
        const { state, dispatch } = editor.view;
        dispatch(
          state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, language: value || null }),
        );
      };

      fillOptions(node.attrs.language || "");
      renderGutter();

      select.addEventListener("change", () => {
        setLanguage(select.value);
        editor.commands.focus();
      });
      // 工具条上的交互不交给 ProseMirror 当作文本输入处理。
      const swallow = (event) => event.stopPropagation();
      select.addEventListener("mousedown", swallow);
      copy.addEventListener("mousedown", swallow);
      copy.addEventListener("click", () => {
        void copyText(currentNode.textContent).then((ok) => {
          window.clearTimeout(resetTimer);
          copy.textContent = ok ? "已复制" : "复制失败";
          resetTimer = window.setTimeout(() => {
            copy.textContent = "复制";
          }, 1200);
        });
      });

      return {
        dom: wrap,
        contentDOM: code,
        update(next) {
          if (next.type.name !== "codeBlock") {
            return false;
          }
          const language = next.attrs.language || "";
          currentNode = next;
          if (language !== (select.value || "")) {
            fillOptions(language);
          }
          renderGutter();
          return true;
        },
        stopEvent(event) {
          return bar.contains(event.target) || gutter.contains(event.target);
        },
        ignoreMutation(mutation) {
          if (mutation.type === "selection") {
            return false;
          }
          return !code.contains(mutation.target);
        },
        destroy() {
          window.clearTimeout(resetTimer);
        },
      };
    };
  },
});