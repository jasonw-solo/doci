// M0 自检：窗口没有 DevTools，所以把结论写进 document.title，由外部脚本
// 读窗口标题判定。只在 exe 以 -smoke 启动时被 shell.js 动态加载，
// 正常启动不加载本文件，也不加载任何 /vendor/preview/ 资源。
import { closePreview, openPreview } from "/assets/js/preview/host.js";

// kind 用 Go 侧 internal/preview 的词表；自检直接 fetch 样本，不经 Go，
// 因此在这里显式给出，保证断言的是同一套类别名（M4-T3）。
const SAMPLES = [
  { file: "sample.txt", kind: "txt" },
  { file: "sample.md", kind: "md" },
  { file: "sample.xlsx", kind: "xlsx" },
  { file: "sample.pdf", kind: "pdf" },
];

// 等到容器里出现 viewer 真正产出的节点，最多等 8 秒。
function waitRendered(container) {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      const hit = container.querySelector(
        ".ofv-viewport *, .doci-preview-markdown *, .doci-preview-text, .doci-preview-unsupported",
      );
      if (hit || performance.now() - start > 8000) {
        resolve(Boolean(hit));
        return;
      }
      setTimeout(tick, 100);
    };
    tick();
  });
}

function previewRequests() {
  return performance
    .getEntriesByType("resource")
    .filter((e) => e.name.includes("/vendor/preview/")).length;
}

// until 轮询到条件成立，最多等 3 秒；异步渲染与动态 import 都要等一帧以上。
function until(check, ms = 3000) {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      if (check()) {
        resolve(true);
        return;
      }
      if (performance.now() - start > ms) {
        resolve(false);
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

/** 依次预览四类样本与一个 docx，返回一行判定结果。 */
export async function runSmoke(container) {
  container.className = "preview-host";
  const results = [];
  const beforeFirst = previewRequests();
  // M4-T7：首个需要 ofv 的样本会先插入加载条再下载预览族，记两段时间。
  let loadingMs = -1;
  let contentMs = -1;
  let loadingText = "";

  for (const s of SAMPLES) {
    const res = await fetch(`/samples/${s.file}`);
    const blob = await res.blob();
    const start = performance.now();
    const pending = openPreview(container, { kind: s.kind, name: s.file, blob });
    // openPreview 的同步段已把加载条挂进容器，此刻读到的就是首帧状态。
    if (loadingMs < 0 && (s.kind === "xlsx" || s.kind === "pdf")) {
      const loading = container.querySelector(".doci-preview-loading");
      if (loading) {
        loadingText = loading.textContent.trim() === "正在加载预览组件…" ? "text" : "badtext";
        loadingMs = Math.round(performance.now() - start);
      }
    }
    const kind = await pending;
    const rendered = await waitRendered(container);
    if (contentMs < 0 && loadingMs >= 0) {
      contentMs = Math.round(performance.now() - start);
    }
    results.push(`${s.file}=${kind === s.kind && rendered ? "ok" : `FAIL(${kind},${rendered})`}`);
  }
  const afterFirst = previewRequests();

  // M4-T3：md 默认渲染视图，可切"查看源码"再切回（R-5.4.6）。
  await openPreview(container, {
    kind: "md",
    name: "sample.md",
    blob: new Blob(["# 切换\n\n正文 **加粗**\n"]),
  });
  const toggle = container.querySelector(".doci-preview-mdbar button");
  const mdView = Boolean(container.querySelector(".doci-preview-markdown"));
  toggle?.click();
  const toSource = await until(() => container.querySelector(".doci-preview-text") !== null);
  toggle?.click();
  const backToView = await until(() => container.querySelector(".doci-preview-markdown") !== null);
  const switchOk = mdView && toSource && backToView;
  results.push(`mdswitch=${switchOk ? "ok" : `FAIL(${mdView},${toSource},${backToView})`}`);

  // M4-T4：>5 万行表格只渲染可视区域（R-5.4.10）：DOM 行数远小于总行数。
  const totalRows = 60000;
  const lines = ["序号,值"];
  for (let i = 1; i <= totalRows; i += 1) {
    lines.push(`${i},v${i}`);
  }
  const tableStart = performance.now();
  await openPreview(container, { kind: "xlsx", name: "big.csv", blob: new Blob([lines.join("\n")]) });
  await until(() => container.querySelector(".ofv-viewport *") !== null, 8000);
  const tableMs = Math.round(performance.now() - tableStart);
  const trCount = container.querySelectorAll("tr").length;
  const viewport = container.querySelector(".ofv-viewport");
  const rowDivs = container.querySelectorAll(".ofv-viewport [data-row], .ofv-viewport .ofv-row").length;
  const virtualTable = trCount > 0 && trCount < 2000 && tableMs < 10000;
  results.push(
    `table=${virtualTable ? "ok" : `FAIL(tr=${trCount},ms=${tableMs},vp=${viewport?.childElementCount},dv=${rowDivs})`}`,
  );

  // M4-T5：md 里的脚本与 on* 事件被剥离，外链图片不外连（R-5.4.12）。
  await openPreview(container, {
    kind: "md",
    name: "xss.md",
    blob: new Blob([
      '<script>window.__xss = 1</script>\n\n<img src="https://example.com/a.png" onerror="window.__xss = 2">\n',
    ]),
  });
  const mdBox = container.querySelector(".doci-preview-markdown");
  const noScript = !mdBox?.querySelector("script");
  const noEvent = !mdBox?.querySelector("[onerror]");
  const noRemote = !mdBox?.querySelector('img[src*="example.com"]');
  const sanitizeOk = noScript && noEvent && noRemote && !globalThis.__xss;
  results.push(`sanitize=${sanitizeOk ? "ok" : `FAIL(${noScript},${noEvent},${noRemote})`}`);

  // M4-T4：超限文本只渲染给定前缀，并在最上方显示截断提示（R-5.4.10）。
  await openPreview(container, {
    kind: "txt",
    name: "large.txt",
    blob: new Blob(["0123456789"]),
    plan: { limited: true, prefix: 10, note: "文件较大，已截断显示；完整内容请另存为后查看" },
  });
  const note = container.querySelector(".doci-preview-note");
  const noteText = container.querySelector(".doci-preview-text");
  const noteOk = Boolean(note) && noteText?.textContent === "0123456789" && note?.textContent.includes("另存为");
  results.push(`note=${noteOk ? "ok" : `FAIL(${Boolean(note)},${noteText?.textContent})`}`);

  // docx 必须落到"暂不支持"，降级面板两个按钮可操作，且不新增预览族请求。
  let savedAs = 0;
  let openedWith = 0;
  const docx = await openPreview(container, {
    kind: "unsupported",
    name: "note.docx",
    blob: new Blob(["x"]),
    actions: {
      saveAs: () => {
        savedAs += 1;
      },
      openWith: () => {
        openedWith += 1;
      },
    },
  });
  for (const button of container.querySelectorAll(".doci-preview-unsupported button")) {
    button.click();
  }
  const docxOk = docx === "unsupported" && savedAs === 1 && openedWith === 1;
  results.push(`docx=${docxOk ? "ok" : `FAIL(${docx},${savedAs},${openedWith})`}`);

  // M4-T8：损坏 pdf 必须给出中文提示且不白屏（R-5.4.13）。
  await openPreview(container, {
    kind: "pdf",
    name: "broken.pdf",
    blob: new Blob(["%PDF-1.4\nnot a real pdf"], { type: "application/pdf" }),
  });
  const pdfBadOk = await until(() => container.textContent.includes("文件已加密或已损坏，无法预览"), 8000);
  results.push(`pdfbad=${pdfBadOk ? "ok" : "FAIL"}`);

  // 二次预览不应再下载预览族文件。
  const beforeSecond = previewRequests();
  await openPreview(container, {
    kind: "md",
    name: "sample.md",
    blob: new Blob(["# 二次预览\n"]),
  });
  const afterSecond = previewRequests();

  closePreview();

  // M4-T2：关闭后预览 DOM 归零，分片数组被清空（字节可回收）。
  const probeParts = [new Uint8Array([1])];
  await openPreview(container, {
    kind: "txt",
    name: "sample.txt",
    blob: new Blob(["x"]),
    parts: probeParts,
  });
  closePreview();
  const closed = container.childElementCount === 0 && probeParts.length === 0;
  results.push(`close=${closed ? "ok" : `FAIL(dom=${container.childElementCount},parts=${probeParts.length})`}`);

  // C12：marked 未在构建里内嵌版本号，因此断言 import map 的结构：
  // 顶层映射 17（编辑器），/vendor/preview/ 前缀的 scopes 映射 18（预览）。
  const mapNode = document.querySelector('script[type="importmap"]');
  const map = mapNode ? JSON.parse(mapNode.textContent) : {};
  const top = String(map.imports?.marked ?? "");
  const scoped = String(map.scopes?.["/vendor/preview/"]?.marked ?? "");
  const markedOk = top.includes("marked@17") && scoped.includes("marked@18");

  // M4-T7：加载条 300ms 内出现且文案正确，内容 1.5s 内出现。
  const loadOk =
    loadingMs >= 0 && loadingMs <= 300 && loadingText === "text" &&
    contentMs >= 0 && contentMs <= 1500;
  const loadLine =
    `load=${loadOk ? "ok" : "FAIL"}` +
    `/${loadingMs}ms/${contentMs}ms/${loadingText || "missing"}`;

  return [
    ...results,
    `requests=${beforeFirst}/${afterFirst}/${beforeSecond}/${afterSecond}`,
    loadLine,
    `marked=${markedOk ? "17@top/18@scope ok" : `FAIL(${top}|${scoped})`}`,
  ].join(" ");
}