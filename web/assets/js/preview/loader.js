// 预览族只在首次预览时加载：启动期不 import 任何 /vendor/preview 文件。
// 这里也是唯一集中声明 pdf.js 数据目录的地方 —— workerSrc、cMapUrl、
// standardFontDataUrl 一旦留空，pdf.js 会去 jsdelivr 取，断网即失败。

const PDFJS = "/vendor/preview/pdfjs-dist@4.10.38";
const STYLE = "/vendor/preview/@open-file-viewer/core@1.0.0/dist/style.css";

let modulePromise;
let stylePromise;

// 组件样式只在首次预览时插入（R-5.4.4、首屏不加载预览族）；失败也不悬住预览，
// 只是界面退回无组件的兜底排版，加载条照常结束。
function loadStyle() {
  stylePromise ??= new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = STYLE;
    link.addEventListener("load", () => resolve(true), { once: true });
    link.addEventListener("error", () => resolve(false), { once: true });
    document.head.append(link);
  });
  return stylePromise;
}

/** 加载 @open-file-viewer/core 与其样式，同会话内复用同一个模块实例。 */
export function loadOfv() {
  modulePromise ??= import("@open-file-viewer/core");
  return Promise.all([modulePromise, loadStyle()]).then(([mod]) => mod);
}

/** 传给 pdfPlugin 的本地数据目录。 */
export const pdfOptions = {
  workerSrc: `${PDFJS}/build/pdf.worker.min.mjs`,
  cMapUrl: `${PDFJS}/cmaps/`,
  standardFontDataUrl: `${PDFJS}/standard_fonts/`,

};