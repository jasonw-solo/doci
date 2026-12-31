// jszip 3.10.1 只发布 UMD 构建（dist/jszip.min.js，无 ESM 入口）。
// 该 UMD 包装体在导入时探测 `typeof window`，于是把构造器挂到 window.JSZip；
// 这里把它转成 ES 模块的默认导出，供 @open-file-viewer/core 的
// `import JSZip from "jszip"` 使用。导入映射把 "jszip" 指向本文件。
import "/vendor/preview/jszip@3.10.1/dist/jszip.min.js";

const JSZip = globalThis.JSZip;

if (typeof JSZip !== "function") {
  throw new Error("jszip UMD 未挂载到 window.JSZip");
}

export default JSZip;