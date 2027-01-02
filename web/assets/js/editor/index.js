// 编辑器内核（M2-T1）：Markdown 是权威源，ProseMirror 文档只是它的呈现。
// 编辑在 400ms 防抖后提交给 onChange；保存、失焦前必须 flush()。
import { Editor } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { Table, TableKit } from "@tiptap/extension-table";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { BlockMath, InlineMath, MathInput } from "/assets/js/editor/math.js";
import { DociAttachment } from "/assets/js/editor/attachment.js";
import { DociCodeBlock } from "/assets/js/editor/codeblock.js";
import { DociFootnoteRef, DociRawBlock, renderCompactTable } from "/assets/js/editor/markdown.js";
import { createPasteHandler } from "/assets/js/editor/paste.js";

// 权威源提交间隔（design §2.4.3）。
const COMMIT_DELAY = 400;

// 表格换掉 vendored 的序列化：后者按列宽补空格，会改写用户原文（R-5.2.3）。
const DociTable = Table.extend({
  renderMarkdown(node, helpers) {
    return renderCompactTable(node, helpers);
  },
});

/**
 * 创建以 Markdown 为权威源的编辑器。
 * @param {object} options 创建参数
 * @param {HTMLElement} options.element 挂载点
 * @param {string} [options.markdown] 初始 Markdown
 * @param {(markdown: string) => unknown} [options.onChange] 防抖提交回调，可返回 Promise
 * @param {(text: string) => void} [options.onStatus] 状态栏回调（粘贴等长耗时动作）
 * @param {(files: File[]) => void} [options.onPasteFiles] 剪贴板文件回调（M3-T5）
 * @param {number} [options.commitDelay] 防抖间隔（毫秒）
 */
// 解析与编辑共用的扩展清单：新建编辑器与导出时的离屏解析都从这里取，避免两处漂移。
function buildExtensions() {
  return [
    // 代码块换成带语言选择/复制/行号的 NodeView（仍走 codeBlock 同语义与 ```lang 往返）。
    StarterKit.configure({ codeBlock: false }),
    DociCodeBlock,
    Markdown,
    // M2-T8：子集外的块级原文整体保留为只读块，序列化逐字节还原。
    DociRawBlock,
    // 超集行内语法：脚注引用原样保留，不被转义。
    DociFootnoteRef,
    // 关掉列宽拖拽与 vendored 表格序列化：宽度/空格都不该进权威源。
    TableKit.configure({ table: false }),
    DociTable,
    // 子集内 StarterKit 没覆盖的两项：图片与任务列表（R-5.2.3）。
    Image,
    TaskList,
    TaskItem.configure({ nested: true }),
    InlineMath,
    BlockMath,
    MathInput,
    DociAttachment,
  ];
}

/**
 * 把 Markdown 解析为 ProseMirror 文档（导出为 HTML 用）：离屏编辑器解析后立即销毁，
 * 不挂到页面，因此 NodeView 不绘制、不读取附件，也不触发任何更新回调。
 * @param {string} markdown 权威源文本
 * @returns {object} ProseMirror 文档节点
 */
export function parseMarkdownDoc(markdown) {
  const host = document.createElement("div");
  const editor = new Editor({
    element: host,
    extensions: buildExtensions(),
    content: markdown ?? "",
    contentType: "markdown",
  });
  const docNode = editor.state.doc;
  editor.destroy();
  return docNode;
}

export function createEditor({
  element,
  markdown = "",
  onChange,
  onStatus,
  onPasteFiles,
  commitDelay = COMMIT_DELAY,
}) {
  let timer = 0;
  let pending = false;
  let committed = markdown;

  const editor = new Editor({
    element,
    extensions: buildExtensions(),
    content: markdown,
    contentType: "markdown",
    editorProps: {
      // M2-T7：粘贴先清洗再建节点，表格保留合并，样式属性丢弃。
      handlePaste: createPasteHandler({ onStatus, onFiles: onPasteFiles }),
    },
    onUpdate() {
      pending = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void flush(), commitDelay);
    },
    onBlur() {
      void flush();
    },
  });

  /**
   * 立即把当前文档提交给 onChange，Promise 在回调完成（含 Go 侧确认）后 resolve。
   * @returns {Promise<boolean>} 提交是否成功；无待提交内容视为成功
   */
  function flush() {
    window.clearTimeout(timer);
    if (!pending) {
      return Promise.resolve(true);
    }
    pending = false;
    committed = editor.getMarkdown();
    if (typeof onChange !== "function") {
      return Promise.resolve(true);
    }
    return Promise.resolve(onChange(committed)).then((ok) => ok !== false);
  }

  /**
   * 重建编辑器 state 以清空撤销栈：切换文档后撤销不得回到上一个文档（M2-T6）。
   * 文档与选区原样带入，plugin state（含 history）从头初始化。
   */
  function clearUndoHistory() {
    const { state, view } = editor;
    if (!view) {
      return;
    }
    const next = EditorState.create({
      doc: state.doc,
      selection: state.selection,
      plugins: state.plugins,
    });
    view.updateState(next);
  }

  /**
   * 用权威源整体替换视图内容（新建/打开/恢复草稿），不触发提交。
   * @param {string} text Markdown 文本
   * @param {{resetHistory?: boolean}} [options] resetHistory=true 时清空撤销栈
   */
  function setMarkdown(text, { resetHistory = false } = {}) {
    window.clearTimeout(timer);
    pending = false;
    committed = text ?? "";
    editor.commands.setContent(committed, { contentType: "markdown" });
    // tiptap v3 的 setContent 默认 emitUpdate=true：整体替换不是用户编辑，清掉它排程的
    // 提交，否则 400ms 后会把再序列化结果回写，打开文档也被误标为未保存。
    window.clearTimeout(timer);
    pending = false;
    if (resetHistory) {
      clearUndoHistory();
    }
  }

  return {
    ready: true,
    instance: editor,
    getMarkdown: () => editor.getMarkdown(),
    committedMarkdown: () => committed,
    setMarkdown,
    flush,
    focus: () => editor.commands.focus(),
  };
}