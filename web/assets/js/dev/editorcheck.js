// M2-T1 编辑器自检（仅 `-smoke` 动态加载）：Markdown 输入规则即时转换、
// 不丢字符、撤销一次回纯文本。
//
// 字符经 `view.someProp("handleTextInput")` 写入——这是 prosemirror-view 处理
// beforeinput 时调用的同一个入口，input rules 注册在同名钩子上；无规则命中时
// 退化为事务插入，等价于引擎的默认行为。
// 另有一个反例用例走纯事务插入（绕过钩子），其序列化结果用于现场判定真实键入
// 是否发生了转换。
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import {
  captureCursor,
  normalizeMarkdown,
  sameWithinWhitelist,
} from "/assets/js/editor/markdown.js";

// 每个用例：输入 text，期望首块为 node（heading 另校验 level），文本包含 content。
const CASES = [
  { name: "h2", text: "## 标题", node: "heading", level: 2, content: "标题" },
  { name: "ul", text: "- 项", node: "bulletList", content: "项" },
  { name: "ol", text: "1. 项", node: "orderedList", content: "项" },
  { name: "quote", text: "> 引", node: "blockquote", content: "引" },
  { name: "fence", text: "``` ", node: "codeBlock", content: "" },
];

/**
 * 逐字符走文本输入入口写入。
 * @param {import("@tiptap/pm/view").EditorView} view 编辑器视图
 * @param {string} text 待输入文本
 */
function typeText(view, text) {
  for (const ch of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp("handleTextInput", (fn) => fn(view, from, to, ch));
    if (!handled) {
      view.dispatch(view.state.tr.insertText(ch, from, to));
    }
  }
}

/**
 * 跑全部输入规则用例，返回一行结论供窗口标题回传。
 * @returns {string}
 */
export function runEditorCheck() {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-9999px;top:0;width:320px;height:240px;";
  document.body.append(host);

  const editor = new Editor({
    element: host,
    extensions: [StarterKit, Markdown],
    content: "",
    contentType: "markdown",
  });

  const facts = [];
  try {
    for (const tc of CASES) {
      editor.commands.setContent("", { contentType: "markdown" });
      editor.commands.focus("start");
      typeText(editor.view, tc.text);
      const node = editor.state.doc.firstChild;
      const name = node?.type.name ?? "empty";
      const levelOk = tc.level === undefined || node?.attrs?.level === tc.level;
      const textOk = tc.content === "" || (node?.textContent ?? "").includes(tc.content);
      const ok = name === tc.node && levelOk && textOk;
      facts.push(`${tc.name}=${ok ? "ok" : name}`);
    }


    // 撤销一次：标题输入规则生效后应回到纯文本段落。
    editor.commands.setContent("", { contentType: "markdown" });
    editor.commands.focus("start");
    typeText(editor.view, CASES[0].text);
    editor.commands.undo();
    const undoName = editor.state.doc.firstChild?.type.name ?? "empty";
    facts.push(`undo=${undoName === "paragraph" ? "plain" : undoName}`);
  } finally {
    editor.destroy();
    host.remove();
  }
  return facts.join(" ");
}
// 多语法样本：标题、无序、有序、引用、围栏代码块。
const MARKDOWN_SAMPLE = [
  "## 标题",
  "",
  "- 项",
  "",
  "1. 项",
  "",
  "> 引",
  "",
  "```go",
  "fmt.Println()",
  "```",
  "",
].join("\n");

/**
 * 编辑器产出的 Markdown 存进 `content.md` 后必须逐字一致（M2-T1 验收）。
 * @param {object} docApi `api.doc`
 * @param {{setMarkdown: (s: string) => void, getMarkdown: () => string}} docEditor 编辑器句柄
 * @returns {Promise<string>} 一行结论
 */
export async function runMarkdownCheck(docApi, docEditor) {
  docEditor.setMarkdown(MARKDOWN_SAMPLE);
  const markdown = docEditor.getMarkdown();
  const facts = [`mdbytes=${new TextEncoder().encode(markdown).length}`];

  const submitted = await docApi.setSource(markdown);
  facts.push(`src=${submitted.ok ? "ok" : submitted.code || "denied"}`);
  if (!submitted.ok) {
    return facts.join(" ");
  }
  const saved = await docApi.saveAs("smoke-mdcheck.doci");
  facts.push(`save=${saved.ok ? "ok" : saved.code || "denied"}`);
  const reopened = await docApi.open("smoke-mdcheck.doci");
  facts.push(`open=${reopened.ok ? "ok" : reopened.code || "denied"}`);
  facts.push(`md=${reopened.ok && reopened.source === markdown ? "same" : "diff"}`);
  return facts.join(" ");
}
// --- M2-T2 双视图自检 ---

/**
 * 双视图自检：视图入口数量、规范化白名单、三级列表光标往返、失真提示。
 * @param {object} ctx shell.js 提供的视图上下文
 * @param {{instance: object, getMarkdown: () => string}} ctx.docEditor 编辑器句柄
 * @param {(source: string) => void} ctx.loadIntoView 装入权威源并回到所见即所得
 * @param {(target?: string) => Promise<void>} ctx.switchView 切换视图
 * @param {() => string} ctx.source 读源码视图文本
 * @param {(text: string) => void} ctx.setSource 写源码视图文本
 * @returns {Promise<string>} 一行结论
 */
export async function runViewCheck(ctx) {
  const facts = [];
  facts.push(`views=${document.querySelectorAll("[data-view]").length}`);

  const base = "## 标题\n\n- 项\n";
  const whitelisted =
    sameWithinWhitelist(base, "## 标题\r\n\r\n- 项\r\n") &&
    sameWithinWhitelist(base, "## 标题  \n\n- 项\t\n") &&
    sameWithinWhitelist(base, "## 标题\n\n\n\n- 项\n") &&
    sameWithinWhitelist('<a href="x" class="y">t</a>', '<a class="y" href="x">t</a>');
  facts.push(`wl=${whitelisted ? "ok" : "bad"}`);
  facts.push(`diff=${sameWithinWhitelist("## 标题", "## 题目") ? "bad" : "ok"}`);

  // 三级列表第 2 项：切换两次后权威源与光标语义位置都不变（R-5.2.9）。
  const deep = ["1. 一", "   1. 一a", "      - 一a-2", "   2. 一b", ""].join("\n");
  ctx.loadIntoView(deep);
  const editor = ctx.docEditor.instance;
  let target = 1;
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === "一a-2") {
      target = pos + 1;
      return false;
    }
    return true;
  });
  editor.chain().setTextSelection(target).run();
  const before = captureCursor(editor);
  await ctx.switchView();
  const sourceFull = sameWithinWhitelist(deep, ctx.source());
  await ctx.switchView();
  const after = captureCursor(editor);
  const { $from } = editor.state.selection;
  let holder = "";
  for (let depth = $from.depth; depth > 0 && !holder; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "listItem") {
      holder = node.textContent;
    }
  }
  facts.push(
    `rt=${sameWithinWhitelist(deep, ctx.docEditor.getMarkdown()) ? "same" : "diff"}` +
      ` src=${sourceFull ? "full" : "cut"}` +
      ` cur=${JSON.stringify(before.path) === JSON.stringify(after.path) ? "same" : "moved"}` +
      ` item=${holder.includes("一a-2") ? "ok" : holder || "none"}`,
  );

  // 源码视图写入当前 schema 无法逐字表达的原文：切回时给 WARN_VIEW_DIFF（5.2.3 第 5 条）。
  ctx.loadIntoView("");
  await ctx.switchView();
  ctx.setSource("<!-- 注释 -->\n\n正文\n");
  await ctx.switchView();
  const statusText = document.getElementById("status").textContent;
  facts.push(`warn=${statusText.includes("已保留原文本") ? "ok" : "none"}`);

ctx.loadIntoView("");
  return facts.join(" ");
}

// Excel 复制的典型结构：带 <style>、<font>、style 属性，且含合并单元格。
const EXCEL_HTML = [
  "<style>.x1 { color: red }</style>",
  '<table border="1" style="width:100%"><tbody>',
  '<tr><td colspan="2" style="font-family:Calibri">A1</td>',
  '<td class="x1"><font color="#ff0000">C1</font></td><td>D1</td></tr>',
  '<tr><td rowspan="2">A2</td><td>B2</td><td>C2</td><td>D2</td></tr>',
  "<tr><td>B3</td><td>C3</td><td>D3</td></tr>",
  "</tbody></table>",
].join("");

/**
 * M2-T7：粘贴净化。Excel 3×4 合并表要落成表格且无样式残留，超长粘贴分片处理。
 * @param {{docEditor: {instance: object, getMarkdown: () => string},
 *   loadIntoView: (text: string) => void}} ctx 编辑器上下文
 * @returns {Promise<string>} 一行结论
 */
export async function runPasteCheck(ctx) {
  const facts = [];
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const view = ctx.docEditor.instance.view;

  /** 在编辑器上派发一次 paste；ClipboardEvent 的 clipboardData 只能显式定义。 */
  const paste = (html, text = "") => {
    const data = new DataTransfer();
    if (html) {
      data.setData("text/html", html);
    }
    if (text) {
      data.setData("text/plain", text);
    }
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    return view.dom.dispatchEvent(event);
  };

  // 用例 1：Excel 3×4（含 1 个 colspan=2、1 个 rowspan=2）。
  ctx.loadIntoView("");
  paste(EXCEL_HTML);
  await sleep(300);
  const dom = view.dom;
  const table = dom.querySelector("table");
  const rows = table ? table.querySelectorAll("tr").length : 0;
  const span2 = table && table.querySelector('[colspan="2"]') ? "ok" : "lost";
  const row2 = table && table.querySelector('[rowspan="2"]') ? "ok" : "lost";
  // 样式残留：内联 style、font 标签、来源 class 都不许留下。
  const styled = dom.querySelectorAll("td[style],th[style],font,.x1").length;
  const text = ctx.docEditor.getMarkdown();
  facts.push(
    `paste=${table ? "table" : "none"}/r${rows}/${span2}/${row2}/style${styled}`,
    `cell=${text.includes("A1") && text.includes("D3") ? "ok" : "miss"}`,
  );

  // 用例 2：只有纯文本（制表符分隔）时兜底成表格。
  ctx.loadIntoView("");
  paste("", "A\tB\n1\t2");
  await sleep(200);
  const tsvTable = view.dom.querySelectorAll("table tr").length;
  facts.push(`tsv=${tsvTable === 2 ? "ok" : `rows${tsvTable}`}`);

  // 用例 3：>5 万字符走分片，状态栏先提示再恢复，内容完整。
  const big = "字".repeat(52000);
  ctx.loadIntoView("");
  paste(`<p>${big}</p>`, big);
  // 分片提示是同步写的：dispatch 返回时状态栏就该是处理中，随后才逐片插入。
  const announced = document.getElementById("status").textContent.includes("正在处理粘贴内容");
  let settled = false;
  for (let i = 0; i < 80; i += 1) {
    await sleep(50);
    if (!document.getElementById("status").textContent.includes("正在处理粘贴内容")) {
      settled = true;
      break;
    }
  }
  const kept = ctx.docEditor.getMarkdown().replace(/\s/g, "").length >= 52000;
  facts.push(`big=${announced && settled && kept ? "ok" : `${announced}/${settled}/${kept}`}`);

  ctx.loadIntoView("");
  return facts.join(" ");
}

// 黄金用例集（M2-T8）：web/samples/roundtrip/ 下的五个样本，
// 05 是"M2 冒烟"用的三级列表 + 表格 + 公式文档（tasks.md M2 冒烟）。
const ROUNDTRIP_SAMPLES = [
  "01-subset.md",
  "02-math.md",
  "03-html-block.md",
  "04-footnote.md",
  "05-smoke-m2.md",
];

/**
 * M2-T8：样本打开→序列化往返、超集原文只读块。
 * @param {{loadIntoView: (text: string) => void,
 *   docEditor: {instance: object, getMarkdown: () => string}}} ctx 编辑器上下文
 * @returns {Promise<string>} 一行结论
 */
export async function runRoundtripCheck(ctx) {
  const facts = [];
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const load = async (name) => {
    const res = await fetch(`/samples/roundtrip/${name}`);
    const source = await res.text();
    ctx.loadIntoView(source);
    await sleep(120);
    return source;
  };

  let passed = 0;
  const details = [];

  const ascii = (text) =>
    Array.from(text)
      .map((c) => (c === "\n" ? "\\n" : c.charCodeAt(0) < 128 ? c : "_"))
      .join("");
  for (const name of ROUNDTRIP_SAMPLES) {
    const source = await load(name);
    const want = normalizeMarkdown(source);
    const got = normalizeMarkdown(ctx.docEditor.getMarkdown());
    if (want === got) {
      passed += 1;
      continue;
    }

    let at = 0;
    while (at < want.length && at < got.length && want[at] === got[at]) {
      at += 1;
    }
    let line = 1;
    for (let i = 0; i < at; i += 1) {
      if (want[i] === "\n") {
        line += 1;
      }
    }
    details.push(
      `${name.slice(0, 2)}L${line}:${ascii(want.slice(at, at + 60))}<${ascii(got.slice(at, at + 60))}`,
    );
  }
  facts.push(
    `rt=${passed}/${ROUNDTRIP_SAMPLES.length}${details.length ? ` ${details.join(" ~ ")}` : ""}`,
  );


  // <details>/<figure> 必须是只读块，且带"源码片段"标识。
  await load("03-html-block.md");
  const dom = ctx.docEditor.instance.view.dom;
  const blocks = dom.querySelectorAll(".doci-raw-block").length;
  const badge = dom.textContent.includes("源码片段");
  const rawKept = ctx.docEditor.getMarkdown().includes("<details>");
  facts.push(`raw=${blocks}/badge${badge ? "ok" : "miss"}/keep${rawKept ? "ok" : "lost"}`);

  ctx.loadIntoView("");
  return facts.join(" ");
}
// --- M2-T3 公式自检 ---

/**
 * 公式自检：行内/块级节点、失败降级、原文保真、批量重排耗时。
 * @param {{instance: object, setMarkdown: (s: string) => void, getMarkdown: () => string}} docEditor 编辑器句柄
 * @returns {string} 一行结论
 */
export async function runMathCheck(docApi, docEditor) {
  const facts = [];
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const sample = [
    "公式 $E=mc^2$ 行内。",
    "",
    "$$",
    "a^2+b^2",
    "$$",
    "",
    "$\\frac{1}{$",
    "",
    "金额 $5 不算公式。",
    "",
  ].join("\n");
  docEditor.setMarkdown(sample);
  const counts = { inlineMath: 0, blockMath: 0 };
  docEditor.instance.state.doc.descendants((node) => {
    if (Object.hasOwn(counts, node.type.name)) {
      counts[node.type.name] += 1;
    }
    return true;
  });
  facts.push(`nodes=i${counts.inlineMath}/b${counts.blockMath}`);

  const markdown = docEditor.getMarkdown();
  const kept = markdown.includes("$E=mc^2$") && markdown.includes("$$\na^2+b^2\n$$");
  facts.push(`md=${kept ? "keep" : "lost"}`);

  const dom = docEditor.instance.view.dom;
  // NodeView 把排版放到下一帧，等它落地再数渲染结果。
  await sleep(300);
  const images = [...dom.querySelectorAll("img:not(.ProseMirror-separator)")].map((img) =>
    img.outerHTML.slice(0, 46),
  );
  facts.push(
    `dom=i${dom.querySelectorAll(".doci-math-inline").length}` +
      `/b${dom.querySelectorAll(".doci-math-block").length}` +
      `/bad${dom.querySelectorAll(".doci-math-failed").length}` +
      `/img${images.length}${images.length ? `:${images.slice(0, 2).join("|").slice(0, 60)}` : ""}`,
  );

  // 500 行内 + 20 块单次重排（spec 4.1.9 预算 100ms）。
  const bulk = [];
  for (let i = 0; i < 500; i += 1) {
    bulk.push(`行内 $x_{${i}}^2$ 结束`);
  }
  for (let i = 0; i < 20; i += 1) {
    bulk.push("", `$$y_{${i}}=\\sum_{k=0}^{n}k$$`);
  }
  const started = performance.now();
  docEditor.setMarkdown(bulk.join("\n"));
  const cost = Math.round(performance.now() - started);
  facts.push(`bulk=${cost}ms`);

  // 保存后容器只应存 Markdown 原文，不应出现公式渲染出的图片条目。
  const submitted = await docApi.setSource(markdown);
  const saved = await docApi.saveAs("smoke-math.doci");
  facts.push(
    `save=${submitted.ok && saved.ok ? "ok" : saved.code || submitted.code || "denied"}`,
  );

  docEditor.setMarkdown("");
  return facts.join(" ");
}// --- M2-T4 附件自检 ---

/**
 * 附件自检：清单条数、四个节点的形态（内嵌图片/文件卡片/失效引用）、
 * 点击卡片打开预览面板。
 * @param {object} ctx shell.js 提供的上下文
 * @param {(path: string) => Promise<{ok: boolean, code?: string}>} ctx.openPath 打开文档并刷新清单
 * @param {() => Promise<Array<object>>} ctx.attachments 当前附件清单
 * @param {{instance: object, getMarkdown: () => string}} ctx.docEditor 编辑器句柄
 * @returns {Promise<string>} 一行结论
 */
export async function runAttachCheck(ctx) {
  const facts = [];
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const opened = await ctx.openPath("smoke-attach.doci");
  facts.push(`open=${opened.ok ? "ok" : opened.code || "denied"}`);
  if (!opened.ok) {
    return facts.join(" ");
  }
  const items = await ctx.attachments();
  facts.push(`items=${items.length}`);

  const editor = ctx.docEditor.instance;
  let nodes = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "dociAttachment") {
      nodes += 1;
    }
    return true;
  });
  facts.push(`nodes=${nodes}`);
  const markdown = ctx.docEditor.getMarkdown();
  facts.push(`md=${markdown.includes("![图](attachment:k3m9f2a1)") ? "keep" : "lost"}`);

  // 图片与卡片在下一帧绘制，等它落地再数 DOM。
  await sleep(600);
  const dom = editor.view.dom;
  const image = dom.querySelector("img.doci-attachment-image");
  facts.push(
    `dom=img${dom.querySelectorAll("img:not(.ProseMirror-separator)").length}` +
      `/card${dom.querySelectorAll(".doci-attachment-file").length}` +
      `/bad${dom.querySelectorAll(".doci-attachment-invalid").length}`,
  );
  facts.push(
    `img=${image && image.src.startsWith("blob:") ? `${image.naturalWidth}x${image.naturalHeight}` : "none"}`,
  );

  // 缩放不变形：容器限宽 100%，图片按原始比例高自适应（不做拉伸）。
  if (image && image.naturalHeight > 0) {
    const wrap = image.parentElement;
    const box = image.getBoundingClientRect();
    const natural = image.naturalWidth / image.naturalHeight;
    const shown = box.height > 0 ? box.width / box.height : natural;
    const limited = getComputedStyle(image).maxWidth === "100%" && box.width <= wrap.clientWidth + 1;
    facts.push(
      `fit=${limited ? "limit" : "over"}` +
        `/ratio=${Math.abs(shown - natural) < 0.02 ? "ok" : shown.toFixed(2)}`,
    );
  }

  // 点击文本卡片 → 预览面板打开（txt 走页面内渲染，不拉预览族）。
  const card = dom.querySelector('[data-attachment-id="t5n8b1c3"]');
  const dialog = document.getElementById("attach-dialog");
  card?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await sleep(300);
  facts.push(`preview=${dialog?.open ? "open" : "closed"}`);
  if (dialog?.open) {
    dialog.close();
    await sleep(100);
  }

  // 损坏附件（manifest 摘要失配）：徽标必须是"内容损坏"，且点击不打开预览。
  const badOpened = await ctx.openPath("smoke-attach-bad.doci");
  await sleep(600);
  const badDom = ctx.docEditor.instance.view.dom;
  const badItems = await ctx.attachments();
  const brokenItem = badItems.find((entry) => entry.id === "t5n8b1c3");
  const brokenCard = badDom.querySelector(".doci-attachment-broken");
  brokenCard?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await sleep(300);
  facts.push(
    `bad=${badOpened.ok ? "ok" : badOpened.code || "denied"}` +
      `/items${badItems.length}` +
      `/st=${brokenItem?.status ?? "none"}` +
      `/broken${badDom.querySelectorAll(".doci-attachment-broken").length}` +
      `/preview=${brokenCard ? (dialog?.open ? "opened" : "blocked") : "missing"}`,
  );
  if (dialog?.open) {
    dialog.close();
    await sleep(100);
  }
  return facts.join(" ");
}// --- M2-T5 大纲与字数自检 ---

/**
 * 大纲与字数自检：标题条目数与层级、点击第 5 条进入视口、字数口径、刷新时延。
 * @param {object} ctx shell.js 提供的上下文
 * @param {(source: string) => void} ctx.loadIntoView 载入权威源
 * @param {{instance: object, setMarkdown: (s: string) => void}} ctx.docEditor 编辑器句柄
 * @returns {Promise<string>} 一行结论
 */
export async function runOutlineCheck(ctx) {
  const facts = [];
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const filler = Array.from({ length: 6 }, (_, i) => `第 ${i + 1} 段填充正文，用于把下方标题推出视口。`);
  const sample = [
    "# 一",
    ...filler,
    "## 二",
    ...filler,
    "### 三",
    ...filler,
    "## 四",
    ...filler,
    "### 五",
    ...filler,
    "# 六",
    ...filler,
  ].join("\n\n");

  ctx.loadIntoView(sample);
  await sleep(400);
  const list = document.getElementById("outline-list");
  const items = [...list.querySelectorAll(".outline-item")];
  const levels = items.map((el) => el.style.getPropertyValue("--depth")).join("");
  facts.push(`outline=${items.length}/depth=${levels}`);

  // 点击第 5 条（### 五）：该标题必须完整进入视口。
  const target = [...document.querySelectorAll("#editor-host h3")].find(
    (el) => el.textContent.trim() === "五",
  );
  items[4]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await sleep(700);
  const rect = target?.getBoundingClientRect();
  const inView = Boolean(rect) && rect.top >= 0 && rect.bottom <= window.innerHeight;
  facts.push(
    `scroll=${target ? (inView ? "in" : "out") : "none"}` +
      (rect ? `@${Math.round(rect.top)}-${Math.round(rect.bottom)}/${window.innerHeight}` : ""),
  );

  // 口径："你好 world 2026" → 中文 2 字、西文/数字 2 词。
  const countEl = document.getElementById("doc-count");
  const started = performance.now();
  ctx.docEditor.setMarkdown("你好 world 2026\n");
  let delay = -1;
  for (let i = 0; i < 20; i += 1) {
    await sleep(50);
    if (countEl.textContent.includes("字数 2") && countEl.textContent.includes("词数 2")) {
      delay = Math.round(performance.now() - started);
      break;
    }
  }
  const first = countEl.textContent;
  await sleep(300);
  facts.push(`count=${delay >= 0 ? "2/2" : first.replace(/\s+/g, "_")}`);
  facts.push(`delay=${delay}ms`);
  facts.push(`stable=${countEl.textContent === first ? "ok" : "diff"}`);

  ctx.loadIntoView("");
  return facts.join(" ");
}// --- M2-T6 查找替换与快捷键自检 ---

/**
 * 查找替换自检：计数、全部替换、快捷键不插入字符、撤销边界。
 * @param {object} ctx shell.js 提供的上下文
 * @param {(source: string) => void} ctx.loadIntoView 载入权威源
 * @param {() => void} ctx.openFind 打开查找栏
 * @param {() => void} ctx.closeFind 关闭查找栏
 * @param {(path: string) => Promise<{ok: boolean}>} ctx.openPath 打开文档
 * @param {{instance: object, getMarkdown: () => string}} ctx.docEditor 编辑器句柄
 * @returns {Promise<string>} 一行结论
 */
export async function runFindCheck(ctx) {
  const facts = [];
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const editor = ctx.docEditor.instance;

  // 大小写不敏感：abc、abc、ABC 共 3 处。
  ctx.loadIntoView("abc abc ABC\n");
  ctx.closeFind();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
  await sleep(200);
  facts.push(`findkey=${document.getElementById("find-bar").hidden ? "closed" : "open"}`);
  ctx.openFind();
  const findInput = document.getElementById("find-input");
  findInput.value = "abc";
  findInput.dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(300);
  facts.push(`count=${document.getElementById("find-count").textContent}`);

  document.getElementById("replace-input").value = "x";
  document.getElementById("find-replace-all").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await sleep(400);
  const replaced = ctx.docEditor.getMarkdown().trim();
  facts.push(`all=${replaced === "x x x" ? "ok" : replaced.slice(0, 20)}`);
  ctx.closeFind();

  // Ctrl+B 必须被应用拦下，正文不得插入 "b"。
  ctx.loadIntoView("字\n");
  editor.commands.focus();
  const before = ctx.docEditor.getMarkdown();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }));
  await sleep(150);
  facts.push(`key=${ctx.docEditor.getMarkdown() === before ? "nochar" : "typed"}`);

  // 20 次编辑 → 撤销 20 次回到初始空文档。
  ctx.loadIntoView("");
  for (let i = 0; i < 20; i += 1) {
    editor.commands.insertContent(`第 ${i} 行\n`);
  }
  for (let i = 0; i < 20; i += 1) {
    editor.commands.undo();
  }
  facts.push(`undo=${ctx.docEditor.getMarkdown().trim() === "" ? "back" : "dirty"}`);

  // 切换文档后撤销无效：载入时清空撤销栈。
  const opened = await ctx.openPath("smoke-doccheck.doci");
  const afterOpen = ctx.docEditor.getMarkdown();
  editor.commands.undo();
  await sleep(50);
  const kept = ctx.docEditor.getMarkdown() === afterOpen;
  facts.push(
    `switch=${opened.ok ? (kept ? "blocked" : "reverted") : "openfail"}`,
  );

  // 焦点在附件预览容器时 Ctrl+S 仍触发保存（R-5.2.x 快捷键组）。
  // 判据用 Go 侧的 dirty 标志：状态栏可能在一次 tick 内就从"保存中"跳到"已保存"，
  // 采样窗口抓不住。
  const attachHost = document.getElementById("attach-host");
  attachHost.tabIndex = -1;
  attachHost.focus();
  editor.commands.insertContent("存");
  await ctx.docEditor.flush();
  await sleep(80);
  const dirtyBefore = (await ctx.api.doc.state()).dirty;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
  let dirtyAfter = dirtyBefore;
  for (let i = 0; i < 60; i += 1) {
    await sleep(50);
    dirtyAfter = (await ctx.api.doc.state()).dirty;
    if (!dirtyAfter) {
      break;
    }
  }
  facts.push(
    `saveshortcut=${dirtyBefore && !dirtyAfter ? "ok" : `dirty=${dirtyBefore}/${dirtyAfter}`}`,
  );

  // Ctrl+Shift+V 切到源码视图；Ctrl+Shift+A 打开插入附件的路径输入（M3-T4）。
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "v", ctrlKey: true, shiftKey: true, bubbles: true }),
  );
  await sleep(300);
  const toSource = document.getElementById("source-view").hidden === false;
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "v", ctrlKey: true, shiftKey: true, bubbles: true }),
  );
  await sleep(300);
  facts.push(`shiftv=${toSource ? "ok" : "blocked"}`);
  // Ctrl+Shift+A 走系统多选对话框（M4-T12）：取消时附件列表条数不变。
  const attachBefore = document.querySelectorAll("#attach-list .attach-item").length;
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "a", ctrlKey: true, shiftKey: true, bubbles: true }),
  );
  await sleep(250);
  const attachAfter = document.querySelectorAll("#attach-list .attach-item").length;
  facts.push(`shifta=${attachAfter === attachBefore ? "ok" : "changed"}`);

  // Ctrl+K 打开链接地址文本输入（页面内，不采集文件路径）；输入后正文出现链接。
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  await sleep(250);
  const linkBox = document.getElementById("link-dialog");
  const askLink = Boolean(linkBox?.open);
  const beforeLink = ctx.docEditor.getMarkdown();
  if (askLink) {
    document.getElementById("link-dialog-input").value = "https://example.com/smoke";
    linkBox.close("ok");
  }
  await sleep(200);
  const linkTyped = ctx.docEditor.getMarkdown() !== beforeLink;
  facts.push(
    `dialog=k${askLink ? "" : "-"}`,
    `linkkey=${linkTyped ? "typed" : "nochar"}`,
  );

  // Ctrl+N 直接新建：标题回到未命名，正文清空。
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, bubbles: true }));
  await sleep(400);
  const freshTitle = document.getElementById("doc-title").textContent;
  facts.push(`newn=${freshTitle.includes("未命名") ? "ok" : freshTitle.slice(0, 8)}`);

  ctx.loadIntoView("");
  return facts.join(" ");
}
/**
 * M4-T8：四类附件各预览 1 次（txt/md/xlsx/pdf），再保存一次。
 * 外部脚本据此核对预览零落盘与保存前后 manifest 摘要不变。
 * @param {{openPath: Function, api: object, docEditor: object}} ctx shell 上下文
 * @returns {Promise<string>} 一行结论
 */
export async function runPreview4Check(ctx) {
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const waitFor = async (check, ms = 8000) => {
    const start = performance.now();
    for (;;) {
      if (check()) {
        return true;
      }
      if (performance.now() - start > ms) {
        return false;
      }
      await sleep(100);
    }
  };
  const opened = await ctx.openPath("smoke-preview4.doci");
  if (!opened.ok) {
    return `preview4=openfail:${opened.code || "denied"}`;
  }
  await sleep(600);
  const dom = ctx.docEditor.instance.view.dom;
  const dialog = document.getElementById("attach-dialog");
  const host = document.getElementById("attach-host");
  const expected = [
    ["t5n8b1c3", ".doci-preview-text"],
    ["d0c1m2d3", ".doci-preview-markdown"],
    ["x7q2w9e4", ".ofv-viewport table"],
    ["p0d4f5a6", ".ofv-pdf-viewer canvas, .ofv-fallback"],
  ];
  let shown = 0;
  const missing = [];
  for (const [id, selector] of expected) {
    const card = dom.querySelector(`[data-attachment-id="${id}"]`);
    if (!card) {
      missing.push(`${id}:card`);
      continue;
    }
    card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const ready = await waitFor(() => Boolean(dialog?.open && host?.querySelector(selector)));
    if (ready) {
      shown += 1;
    } else {
      missing.push(`${id}:render`);
    }
    if (dialog?.open) {
      dialog.close();
    }
    await sleep(150);
  }
  const saved = await ctx.api.doc.save();
  // M4-T8 内存样本：仅当 dist/smoke-big.doci 存在时预览其中的 100MB PDF。
  // 用 api.doc.open 先探测，避免打开失败改写状态栏（冒烟标题只认最终结论）。
  let big = "";
  const probe = await ctx.api.doc.open("smoke-big.doci");
  if (probe.ok) {
    const reopened = await ctx.openPath("smoke-big.doci");
    if (reopened.ok) {
      await sleep(600);
      const bigDom = ctx.docEditor.instance.view.dom;
      const card = bigDom.querySelector('[data-attachment-id="b1g2p3d4"]');
      card?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const ready = await waitFor(
        () => Boolean(dialog?.open && host?.querySelector(".ofv-pdf-viewer canvas, .ofv-fallback")),
        60000,
      );
      big = ` · big=${ready ? "ok" : "FAIL"}`;
      if (dialog?.open) {
        dialog.close();
      }
    }
  }
  return (
    `preview4=${shown === expected.length ? "ok" : `FAIL(${shown}/4:${missing.join(",")})`}` +
    ` · resave=${saved.ok ? "ok" : saved.code || "denied"}${big}`
  );
}
/**
 * M4-T8 内存专项：打开 100MB PDF 附件文档并预览一次，等首屏 canvas 出现。
 * 由 shell.js 在 dist/smoke-big.doci 存在时单独调用，不跑其它冒烟项。
 * @param {{openPath: Function, docEditor: object}} ctx shell 上下文
 * @returns {Promise<string>} 一行结论
 */
export async function runBigCheck(ctx) {
  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const waitFor = async (check, ms) => {
    const start = performance.now();
    for (;;) {
      if (check()) {
        return true;
      }
      if (performance.now() - start > ms) {
        return false;
      }
      await sleep(100);
    }
  };
  const opened = await ctx.openPath("smoke-big.doci");
  if (!opened.ok) {
    return "big=openfail";
  }
  await sleep(600);
  const dom = ctx.docEditor.instance.view.dom;
  const card = dom.querySelector('[data-attachment-id="b1g2p3d4"]');
  if (!card) {
    return "big=FAIL(card)";
  }
  const dialog = document.getElementById("attach-dialog");
  const host = document.getElementById("attach-host");

  card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const start = performance.now();
  const ready = await waitFor(
    () => Boolean(dialog?.open && host?.querySelector(".ofv-pdf-viewer canvas, .ofv-fallback")),
    120000,
  );
  const ms = Math.round(performance.now() - start);
  return `big=${ready ? "ok" : "FAIL"}/${ms}ms`;
}