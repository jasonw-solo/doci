// src/dom.ts
function resolveContainer(container) {
  if (typeof container !== "string") {
    return container;
  }
  const element = document.querySelector(container);
  if (!element) {
    throw new Error(`File viewer container not found: ${container}`);
  }
  return element;
}
function applyBoxSize(element, width, height) {
  if (width !== void 0) {
    element.style.width = typeof width === "number" ? `${width}px` : width;
  }
  if (height !== void 0) {
    element.style.height = typeof height === "number" ? `${height}px` : height;
  }
}
function getElementSize(element) {
  const rect = element.getBoundingClientRect();
  return {
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height))
  };
}
function createObjectUrl(file) {
  if (file.url) {
    return file.url;
  }
  if (!file.blob) {
    throw new Error("File source cannot be converted to an object URL.");
  }
  return URL.createObjectURL(file.blob);
}
function revokeObjectUrl(url, isExternal) {
  if (!isExternal) {
    URL.revokeObjectURL(url);
  }
}

// src/plugins/fallback.ts
function fallbackPlugin() {
  return {
    name: "fallback",
    match() {
      return true;
    },
    render(ctx) {
      ctx.options.onUnsupported?.(ctx.file);
      if (ctx.options.fallback === "custom" && ctx.options.renderFallback) {
        return ctx.options.renderFallback(ctx);
      }
      const url = createObjectUrl(ctx.file);
      const isExternal = Boolean(ctx.file.url);
      const panel = document.createElement("div");
      panel.className = "ofv-fallback";
      const title = document.createElement("strong");
      title.textContent = ctx.options.fallback === "download" ? ctx.options.messages.downloadTitle : ctx.options.messages.unsupportedTitle;
      const meta = createFallbackMeta(ctx.file, ctx.options.messages);
      const download = document.createElement("a");
      download.href = url;
      download.download = ctx.file.name;
      download.textContent = ctx.options.messages.downloadFile;
      panel.append(title, meta, download);
      ctx.viewport.classList.add("ofv-center");
      ctx.viewport.append(panel);
      if (ctx.options.fallback === "download") {
        download.focus();
      }
      return {
        destroy() {
          ctx.viewport.classList.remove("ofv-center");
          revokeObjectUrl(url, isExternal);
        }
      };
    }
  };
}
function createFallbackMeta(file, messages) {
  const meta = document.createElement("dl");
  meta.className = "ofv-fallback-meta";
  appendFallbackMeta(meta, messages.file, file.name || messages.unnamedFile);
  appendFallbackMeta(meta, messages.format, file.extension ? `.${file.extension}` : messages.unknown);
  appendFallbackMeta(meta, messages.mime, file.mimeType || messages.undeclared);
  appendFallbackMeta(meta, messages.size, file.size === void 0 ? messages.unknown : formatFallbackBytes(file.size));
  appendFallbackMeta(meta, messages.source, file.url ? messages.remoteUrl : messages.localFile);
  return meta;
}
function appendFallbackMeta(parent, label, value) {
  const key = document.createElement("dt");
  key.textContent = label;
  const content = document.createElement("dd");
  content.textContent = value;
  parent.append(key, content);
}
function formatFallbackBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

// src/detect.ts
var extensionMimeMap = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  pjpe: "image/pjpeg",
  pjpeg: "image/pjpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  jxl: "image/jxl",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  cur: "image/x-icon",
  tif: "image/tiff",
  tiff: "image/tiff",
  apng: "image/apng",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  mpe: "video/mpeg",
  mpv: "video/mpv",
  webm: "video/webm",
  ogg: "audio/ogg",
  ogv: "video/ogg",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
  flv: "video/x-flv",
  wmv: "video/x-ms-wmv",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
  m2ts: "video/mp2t",
  m3u8: "application/vnd.apple.mpegurl",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aif: "audio/aiff",
  aiff: "audio/aiff",
  aifc: "audio/aiff",
  aac: "audio/aac",
  m4a: "audio/mp4",
  flac: "audio/flac",
  opus: "audio/opus",
  oga: "audio/ogg",
  weba: "audio/webm",
  amr: "audio/amr",
  mid: "audio/midi",
  midi: "audio/midi",
  caf: "audio/x-caf",
  au: "audio/basic",
  snd: "audio/basic",
  wma: "audio/x-ms-wma",
  pdf: "application/pdf",
  epub: "application/epub+zip",
  xps: "application/vnd.ms-xpsdocument",
  oxps: "application/oxps",
  txt: "text/plain",
  lrc: "text/plain",
  log: "text/plain",
  env: "text/plain",
  gitignore: "text/plain",
  dockerignore: "text/plain",
  npmrc: "text/plain",
  yarnrc: "text/plain",
  pnpmrc: "text/plain",
  editorconfig: "text/plain",
  browserslistrc: "text/plain",
  prettierrc: "application/json",
  eslintrc: "application/json",
  stylelintrc: "application/json",
  conf: "text/plain",
  config: "text/plain",
  properties: "text/plain",
  lock: "text/plain",
  json: "application/json",
  jsonc: "application/json",
  json5: "application/json5",
  ipynb: "application/x-ipynb+json",
  jsonl: "application/x-ndjson",
  ndjson: "application/x-ndjson",
  xml: "application/xml",
  yaml: "text/yaml",
  yml: "text/yaml",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  md: "text/markdown",
  markdown: "text/markdown",
  mmd: "text/vnd.mermaid",
  mermaid: "text/vnd.mermaid",
  toml: "application/toml",
  ini: "text/plain",
  proto: "text/x-protobuf",
  tf: "text/x-hcl",
  tfvars: "text/x-hcl",
  hcl: "text/x-hcl",
  tex: "application/x-tex",
  latex: "application/x-tex",
  bib: "text/x-bibtex",
  gv: "text/vnd.graphviz",
  http: "message/http",
  css: "text/css",
  scss: "text/css",
  less: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  jsx: "text/javascript",
  htm: "text/html",
  html: "text/html",
  vue: "text/plain",
  py: "text/x-python",
  java: "text/x-java-source",
  go: "text/x-go",
  rs: "text/rust",
  rb: "text/x-ruby",
  swift: "text/x-swift",
  kt: "text/x-kotlin",
  kts: "text/x-kotlin",
  scala: "text/x-scala",
  lua: "text/x-lua",
  r: "text/x-r",
  dart: "text/x-dart",
  svelte: "text/plain",
  astro: "text/plain",
  elm: "text/x-elm",
  ex: "text/x-elixir",
  exs: "text/x-elixir",
  clj: "text/x-clojure",
  cljs: "text/x-clojure",
  erl: "text/x-erlang",
  hrl: "text/x-erlang",
  fs: "text/x-fsharp",
  fsx: "text/x-fsharp",
  hs: "text/x-haskell",
  lhs: "text/x-haskell",
  php: "application/x-httpd-php",
  c: "text/x-c",
  cpp: "text/x-c++src",
  h: "text/x-c",
  hpp: "text/x-c++hdr",
  cs: "text/x-csharp",
  sql: "application/sql",
  sh: "application/x-sh",
  bash: "application/x-sh",
  zsh: "application/x-sh",
  fish: "application/x-sh",
  ps1: "text/plain",
  bat: "text/plain",
  cmd: "text/plain",
  dockerfile: "text/plain",
  nginxconf: "text/plain",
  gradle: "text/plain",
  graphql: "application/graphql",
  gql: "application/graphql",
  pem: "application/x-pem-file",
  crt: "application/x-x509-ca-cert",
  cer: "application/pkix-cert",
  ics: "text/calendar",
  vcf: "text/vcard",
  diff: "text/x-diff",
  patch: "text/x-diff",
  geojson: "application/geo+json",
  topojson: "application/topo+json",
  kml: "application/vnd.google-earth.kml+xml",
  kmz: "application/vnd.google-earth.kmz",
  gpx: "application/gpx+xml",
  shp: "application/octet-stream",
  drawio: "application/vnd.jgraph.mxfile",
  dio: "application/vnd.jgraph.mxfile",
  xmind: "application/vnd.xmind.workbook",
  excalidraw: "application/vnd.excalidraw+json",
  tldraw: "application/json",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  tar: "application/x-tar",
  gz: "application/gzip",
  tgz: "application/gzip",
  bz2: "application/x-bzip2",
  xz: "application/x-xz",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  docm: "application/vnd.ms-word.document.macroenabled.12",
  dotx: "application/vnd.openxmlformats-officedocument.wordprocessingml.template",
  dotm: "application/vnd.ms-word.template.macroenabled.12",
  dot: "application/msword",
  doc: "application/msword",
  rtf: "application/rtf",
  odt: "application/vnd.oasis.opendocument.text",
  fodt: "application/vnd.oasis.opendocument.text-flat-xml",
  wps: "application/vnd.ms-works",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xltx: "application/vnd.openxmlformats-officedocument.spreadsheetml.template",
  xls: "application/vnd.ms-excel",
  xlt: "application/vnd.ms-excel",
  xlsm: "application/vnd.ms-excel.sheet.macroenabled.12",
  xltm: "application/vnd.ms-excel.template.macroenabled.12",
  xlsb: "application/vnd.ms-excel.sheet.binary.macroenabled.12",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  fods: "application/vnd.oasis.opendocument.spreadsheet-flat-xml",
  numbers: "application/vnd.apple.numbers",
  et: "application/vnd.ms-excel",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pptm: "application/vnd.ms-powerpoint.presentation.macroenabled.12",
  ppsx: "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
  ppsm: "application/vnd.ms-powerpoint.slideshow.macroenabled.12",
  potx: "application/vnd.openxmlformats-officedocument.presentationml.template",
  potm: "application/vnd.ms-powerpoint.template.macroenabled.12",
  ppt: "application/vnd.ms-powerpoint",
  pps: "application/vnd.ms-powerpoint",
  odp: "application/vnd.oasis.opendocument.presentation",
  fodp: "application/vnd.oasis.opendocument.presentation-flat-xml",
  key: "application/vnd.apple.keynote",
  dps: "application/vnd.ms-powerpoint",
  eml: "message/rfc822",
  msg: "application/vnd.ms-outlook",
  mbox: "application/mbox",
  ofd: "application/ofd",
  gltf: "model/gltf+json",
  glb: "model/gltf-binary",
  stl: "model/stl",
  obj: "model/obj",
  "3ds": "model/3ds",
  fbx: "application/vnd.autodesk.fbx",
  dae: "model/vnd.collada+xml",
  ply: "application/ply",
  "3mf": "model/3mf",
  usdz: "model/vnd.usdz+zip",
  usdc: "model/vnd.usd",
  usda: "model/vnd.usd",
  usd: "model/vnd.usd",
  wrl: "model/vrml",
  vrml: "model/vrml",
  dxf: "image/vnd.dxf",
  dwg: "application/acad",
  dwf: "model/vnd.dwf",
  step: "model/step",
  stp: "model/step",
  iges: "application/iges",
  igs: "application/iges",
  ifc: "application/x-step",
  sat: "application/sat",
  sab: "application/sab",
  "x_t": "application/x-parasolid",
  "x_b": "application/x-parasolid",
  "3dm": "model/vnd.3dm",
  skp: "application/vnd.sketchup.skp",
  sldprt: "application/sldworks",
  sldasm: "application/sldworks",
  gds: "application/vnd.gds",
  gdsii: "application/x-gdsii",
  oas: "application/vnd.oasis.layout",
  oasis: "application/vnd.oasis.layout",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  eot: "application/vnd.ms-fontobject",
  psd: "image/vnd.adobe.photoshop",
  psb: "image/vnd.adobe.photoshop",
  ai: "application/postscript",
  eps: "application/postscript",
  ps: "application/postscript",
  webarchive: "application/x-webarchive",
  sqlite: "application/vnd.sqlite3",
  sqlite3: "application/vnd.sqlite3",
  db: "application/vnd.sqlite3",
  wasm: "application/wasm",
  parquet: "application/vnd.apache.parquet",
  avro: "application/avro"
};
async function normalizeFile(source, fileName, mimeType) {
  if (typeof source === "string") {
    const name2 = fileName || getFileNameFromUrl(source) || "remote-file";
    const extension2 = getExtension(name2);
    return rememberExplicitMimeType({
      source,
      name: name2,
      extension: extension2,
      mimeType: mimeType || extensionMimeMap[extension2] || "",
      url: source
    }, mimeType);
  }
  if (source instanceof File) {
    const extension2 = getExtension(fileName || source.name);
    return rememberExplicitMimeType({
      source,
      name: fileName || source.name,
      extension: extension2,
      mimeType: mimeType || source.type || extensionMimeMap[extension2] || "",
      size: source.size,
      blob: source
    }, mimeType);
  }
  if (source instanceof Blob) {
    const name2 = fileName || "blob";
    const extension2 = getExtension(name2);
    return rememberExplicitMimeType({
      source,
      name: name2,
      extension: extension2,
      mimeType: mimeType || source.type || extensionMimeMap[extension2] || "",
      size: source.size,
      blob: source
    }, mimeType);
  }
  const name = fileName || "buffer";
  const extension = getExtension(name);
  const blob = new Blob([source], { type: mimeType || extensionMimeMap[extension] || "" });
  return rememberExplicitMimeType({
    source,
    name,
    extension,
    mimeType: blob.type,
    size: blob.size,
    blob
  }, mimeType);
}
var filesWithExplicitMimeType = /* @__PURE__ */ new WeakSet();
function rememberExplicitMimeType(file, mimeType) {
  if (mimeType) {
    filesWithExplicitMimeType.add(file);
  }
  return file;
}
function hasExplicitMimeType(file) {
  return filesWithExplicitMimeType.has(file);
}
function getFileNameFromUrl(source) {
  const rawName = source.split(/[?#]/, 1)[0]?.split("/").filter(Boolean).pop() || "";
  if (!rawName) {
    return "";
  }
  try {
    return decodeURIComponent(rawName);
  } catch {
    return rawName;
  }
}
function getExtension(name) {
  const clean = name.split("?")[0]?.split("#")[0] || "";
  const index = clean.lastIndexOf(".");
  return index >= 0 ? clean.slice(index + 1).split("!", 1)[0].toLowerCase() : "";
}
function isTextLike(file) {
  const textFileName = normalizeFileName(file.name);
  const textFileStem = textFileName.split(".")[0];
  return file.mimeType.startsWith("text/") || [
    "application/json",
    "application/json5",
    "application/x-ipynb+json",
    "application/xml",
    "application/yaml",
    "application/x-yaml",
    "application/sql",
    "application/x-sh",
    "application/x-httpd-php",
    "application/javascript",
    "application/x-javascript",
    "application/typescript",
    "application/x-typescript",
    "application/toml",
    "application/x-toml",
    "application/x-ndjson",
    "application/graphql",
    "application/x-pem-file",
    "application/x-x509-ca-cert",
    "application/pkix-cert",
    "application/x-tex",
    "application/lrc",
    "application/x-lrc",
    "message/http",
    "text/calendar",
    "text/vcard",
    "text/x-bibtex",
    "text/x-hcl",
    "text/x-protobuf",
    "text/vnd.graphviz"
  ].includes(file.mimeType) || [
    "txt",
    "lrc",
    "json",
    "jsonc",
    "json5",
    "ipynb",
    "jsonl",
    "ndjson",
    "xml",
    "yaml",
    "yml",
    "csv",
    "log",
    "env",
    "gitignore",
    "dockerignore",
    "npmrc",
    "yarnrc",
    "pnpmrc",
    "editorconfig",
    "browserslistrc",
    "prettierrc",
    "eslintrc",
    "stylelintrc",
    "conf",
    "config",
    "properties",
    "lock",
    "md",
    "markdown",
    "mmd",
    "mermaid",
    "js",
    "mjs",
    "cjs",
    "ts",
    "tsx",
    "jsx",
    "vue",
    "css",
    "scss",
    "less",
    "html",
    "htm",
    "toml",
    "ini",
    "proto",
    "tf",
    "tfvars",
    "hcl",
    "tex",
    "latex",
    "bib",
    "gv",
    "http",
    "java",
    "py",
    "go",
    "rs",
    "rb",
    "swift",
    "kt",
    "kts",
    "scala",
    "lua",
    "r",
    "dart",
    "svelte",
    "astro",
    "elm",
    "ex",
    "exs",
    "clj",
    "cljs",
    "erl",
    "hrl",
    "fs",
    "fsx",
    "hs",
    "lhs",
    "php",
    "c",
    "cpp",
    "h",
    "hpp",
    "cs",
    "sql",
    "sh",
    "bash",
    "zsh",
    "fish",
    "ps1",
    "bat",
    "cmd",
    "dockerfile",
    "nginxconf",
    "gradle",
    "graphql",
    "gql",
    "pem",
    "crt",
    "cer",
    "ics",
    "vcf",
    "diff",
    "patch"
  ].includes(file.extension) || [
    "dockerfile",
    "makefile",
    "rakefile",
    "gemfile",
    "procfile",
    "jenkinsfile",
    "vagrantfile",
    "brewfile",
    "podfile",
    "go.mod",
    "go.sum",
    "cargo.toml",
    "cargo.lock",
    ".gitignore",
    ".dockerignore",
    ".npmrc",
    ".yarnrc",
    ".pnpmrc",
    ".editorconfig",
    ".browserslistrc",
    ".prettierrc",
    ".eslintrc",
    ".stylelintrc"
  ].includes(textFileName) || [
    "readme",
    "changelog",
    "changes",
    "history",
    "license",
    "licence",
    "copying",
    "notice",
    "authors",
    "contributors",
    "codeowners"
  ].includes(textFileStem);
}
function normalizeFileName(name) {
  const baseName = name.split(/[\\/]/).pop() || name;
  return baseName.toLowerCase();
}

// src/messages.ts
var defaultMessages = {
  "zh-CN": {
    loading: "\u6B63\u5728\u52A0\u8F7D\u9884\u89C8...",
    unsupportedTitle: "\u5F53\u524D\u6587\u4EF6\u6682\u4E0D\u652F\u6301\u5728\u7EBF\u9884\u89C8",
    downloadTitle: "\u5F53\u524D\u6587\u4EF6\u53EF\u4E0B\u8F7D\u540E\u67E5\u770B",
    downloadFile: "\u4E0B\u8F7D\u6587\u4EF6",
    file: "\u6587\u4EF6",
    unnamedFile: "\u672A\u547D\u540D\u6587\u4EF6",
    format: "\u683C\u5F0F",
    unknown: "\u672A\u77E5",
    mime: "MIME",
    undeclared: "\u672A\u58F0\u660E",
    size: "\u5927\u5C0F",
    source: "\u6765\u6E90",
    remoteUrl: "\u8FDC\u7A0B URL",
    localFile: "\u672C\u5730/\u5185\u5B58\u6587\u4EF6",
    textPlainLanguage: "\u7EAF\u6587\u672C",
    textLineCount: "{count} \u884C",
    textWrap: "\u6362\u884C",
    textCopy: "\u590D\u5236",
    textCopied: "\u5DF2\u590D\u5236",
    textCopyFailed: "\u590D\u5236\u5931\u8D25",
    textDownload: "\u4E0B\u8F7D",
    textDownloadReady: "\u4E0B\u8F7D\u5DF2\u51C6\u5907",
    textLargeFileNotice: "\u6587\u4EF6\u8F83\u5927\uFF0C\u5F53\u524D\u5C55\u793A\u524D {size}\uFF0C\u590D\u5236\u548C\u4E0B\u8F7D\u4ECD\u4F1A\u4F7F\u7528\u5B8C\u6574\u5185\u5BB9\u3002",
    textHighlightSkipped: "\u5185\u5BB9\u8F83\u5927\uFF0C\u5DF2\u8DF3\u8FC7\u8BED\u6CD5\u9AD8\u4EAE\u4EE5\u4FDD\u6301\u6EDA\u52A8\u6D41\u7545\u3002",
    textPreviewFailedTitle: "\u6587\u672C\u9884\u89C8\u5931\u8D25",
    textPreviewFailedMessage: "\u65E0\u6CD5\u8BFB\u53D6\u8BE5\u6587\u672C\u5185\u5BB9\uFF0C\u53EF\u80FD\u662F\u8FDC\u7A0B\u6587\u4EF6\u4E0D\u53EF\u8BBF\u95EE\u6216\u54CD\u5E94\u72B6\u6001\u5F02\u5E38\u3002",
    textOpenOriginal: "\u6253\u5F00\u539F\u6587\u4EF6",
    lrcPreviewMode: "LRC \u9884\u89C8\u6A21\u5F0F",
    lrcDisplayMode: "\u5C55\u793A\u6A21\u5F0F",
    lrcAnnotatedMode: "\u7F8E\u89C2\u6A21\u5F0F",
    lrcSourceMode: "\u6E90\u7801\u6A21\u5F0F",
    lrcWordTimestamp: "\u9010\u5B57\u65F6\u95F4",
    lrcMale: "\u7537\u58F0",
    lrcFemale: "\u5973\u58F0",
    lrcDuet: "\u5408\u5531",
    lrcAuthor: "\u8BCD\u66F2",
    lrcLyricist: "\u4F5C\u8BCD",
    lrcLrcBy: "\u6B4C\u8BCD\u5236\u4F5C",
    lrcAlbum: "\u4E13\u8F91",
    lrcLength: "\u65F6\u957F",
    lrcOffset: "\u65F6\u95F4\u504F\u79FB",
    lrcTool: "\u5236\u4F5C\u5DE5\u5177",
    lrcVersion: "\u7248\u672C",
    lrcTrackInformation: "\u97F3\u4E50\u4F5C\u54C1\u4FE1\u606F",
    lrcEmpty: "\u6CA1\u6709\u53EF\u5C55\u793A\u7684\u6B4C\u8BCD\u5185\u5BB9\u3002",
    officeLegacyConversionTitle: "Office \u8F6C\u6362\u63D0\u793A",
    officeLegacyBinaryNotice: "\u5C5E\u4E8E\u65E7\u7248 Microsoft Office \u4E8C\u8FDB\u5236\u683C\u5F0F\uFF0C\u6D4F\u89C8\u5668\u5185\u65E0\u6CD5\u9AD8\u4FDD\u771F\u89E3\u6790\uFF1B\u5F53\u524D\u4EC5\u5C55\u793A\u53EF\u4FE1\u6587\u672C\u7247\u6BB5\u548C\u7ED3\u6784\u6307\u7EB9\uFF0C\u5B8C\u6574\u6392\u7248\u5EFA\u8BAE\u63A5\u5165 LibreOffice/OnlyOffice \u670D\u52A1\u7AEF\u8F6C\u6362\u4E3A PDF/HTML\u3002",
    officeLegacyMetaFormatType: "\u683C\u5F0F\u7C7B\u578B",
    officeLegacyMetaFileStructure: "\u6587\u4EF6\u7ED3\u6784",
    officeLegacyOleDetected: "\u68C0\u6D4B\u5230 OLE Compound File \u7B7E\u540D",
    officeLegacyOleMissing: "\u672A\u68C0\u6D4B\u5230\u6807\u51C6 OLE \u7B7E\u540D\uFF0C\u6309\u539F\u59CB\u4E8C\u8FDB\u5236\u5C1D\u8BD5\u63D0\u53D6",
    officeLegacyMetaTextFragments: "\u6587\u672C\u7247\u6BB5",
    officeLegacyTextFragmentCount: "{count} \u6BB5",
    officeLegacyMetaParseStatus: "\u89E3\u6790\u72B6\u6001",
    officeLegacyReadableFragments: "\u53EF\u8BFB\u6587\u672C\u7247\u6BB5",
    officeLegacyNoText: "\u672A\u63D0\u53D6\u5230\u7A33\u5B9A\u53EF\u8BFB\u6587\u672C\u3002\u8BE5\u6587\u4EF6\u53EF\u80FD\u7ECF\u8FC7\u538B\u7F29\u3001\u52A0\u5BC6\uFF0C\u6216\u6587\u672C\u7F16\u7801\u65E0\u6CD5\u5728\u6D4F\u89C8\u5668\u7AEF\u53EF\u9760\u8BC6\u522B\uFF1B\u8BF7\u4F7F\u7528\u670D\u52A1\u7AEF LibreOffice/OnlyOffice \u8F6C\u6362\u540E\u9884\u89C8\u3002",
    officeLegacyWordParseFailed: "Word \u4E8C\u8FDB\u5236\u89E3\u6790\u5931\u8D25\uFF1A{message}",
    officeSheetParseFailed: "\u8868\u683C\u89E3\u6790\u5931\u8D25\uFF1A{message}",
    officeUnsupportedTitle: "Office \u57FA\u7840\u9884\u89C8",
    officeUnsupportedLegacyMessage: "\u8BE5\u683C\u5F0F\u5C5E\u4E8E\u8001\u4E8C\u8FDB\u5236\u6216\u4E13\u6709\u683C\u5F0F\uFF0C\u6D4F\u89C8\u5668\u5185\u65E0\u6CD5\u53EF\u9760\u89E3\u6790\uFF1B\u5EFA\u8BAE\u63A5\u5165 LibreOffice/OnlyOffice \u670D\u52A1\u7AEF\u8F6C\u6362\u4E3A PDF/HTML \u540E\u9884\u89C8\u3002",
    officeUnsupportedGenericMessage: "\u8BE5\u683C\u5F0F\u901A\u5E38\u9700\u8981\u670D\u52A1\u7AEF\u8F6C\u6362\u6216\u4E13\u7528\u89E3\u6790\u5668\u624D\u80FD\u9AD8\u4FDD\u771F\u9884\u89C8\u3002",
    officeUnsupportedIntro: "\u5DF2\u8FDB\u5165 Office \u63D2\u4EF6\u3002{message}",
    officeUnsupportedSupportedFormats: "\u5F53\u524D\u7248\u672C\u4F18\u5148\u652F\u6301 docx\u3001rtf\u3001odt/fodt\u3001xlsx/xls/csv/ods\u3001pptx/ppsx\u3001odp/fodp \u7684\u57FA\u7840\u5185\u5BB9\u9884\u89C8\u3002",
    officeErrorWithMessage: "\u89E3\u6790\u5668\u8FD4\u56DE\uFF1A{message}",
    officeErrorWithoutMessage: "\u89E3\u6790\u5668\u672A\u8FD4\u56DE\u5177\u4F53\u9519\u8BEF\u4FE1\u606F\u3002",
    officeConvertedTitle: "Office \u9AD8\u4FDD\u771F\u8F6C\u6362\u9884\u89C8",
    officeConvertedPdfFailed: "Office \u8F6C\u6362\u540E\u7684 PDF \u65E0\u6CD5\u9884\u89C8",
    pdfEncryptedTitle: "PDF \u5DF2\u52A0\u5BC6\uFF0C\u65E0\u6CD5\u5728\u7EBF\u9884\u89C8",
    pdfEncryptedMessage: "\u8BF7\u4E0B\u8F7D\u540E\u4F7F\u7528\u5BC6\u7801\u6253\u5F00\uFF0C\u6216\u4E0A\u4F20\u89E3\u5BC6\u540E\u7684 PDF \u6587\u4EF6\u3002",
    pdfPreviewFailedTitle: "PDF \u9884\u89C8\u5931\u8D25",
    pdfCorruptedMessage: "\u8BE5 PDF \u6587\u4EF6\u53EF\u80FD\u5DF2\u635F\u574F\u6216\u683C\u5F0F\u65E0\u6548\u3002",
    pdfCannotLoadMessage: "\u5F53\u524D\u6D4F\u89C8\u5668\u65E0\u6CD5\u52A0\u8F7D\u8BE5 PDF\u3002",
    pdfDownload: "\u4E0B\u8F7D PDF",
    pdfPageLoading: "\u9875\u9762 {page} \u52A0\u8F7D\u4E2D...",
    pdfPageEmpty: "\u8BE5\u9875\u6CA1\u6709\u68C0\u6D4B\u5230\u53EF\u663E\u793A\u7684 PDF \u517C\u5BB9\u5185\u5BB9\u3002\u82E5\u8FD9\u662F Illustrator/AI \u6587\u4EF6\uFF0C\u53EF\u80FD\u53EA\u5305\u542B\u79C1\u6709\u7F16\u8F91\u6570\u636E\uFF0C\u5EFA\u8BAE\u5BFC\u51FA\u4E3A PDF/SVG/PNG \u540E\u9884\u89C8\u3002",
    pdfPageRenderFailed: "\u65E0\u6CD5\u6E32\u67D3\u8BE5\u9875\u9762\u3002\u8BE5\u9875\u53EF\u80FD\u5305\u542B\u6D4F\u89C8\u5668 PDF \u5F15\u64CE\u6682\u4E0D\u652F\u6301\u7684\u56FE\u5F62\u3001\u5B57\u4F53\u6216\u538B\u7F29\u7279\u6027\u3002",
    pdfPreviousPage: "\u4E0A\u4E00\u9875",
    pdfNextPage: "\u4E0B\u4E00\u9875",
    pdfPageInput: "\u5F53\u524D\u9875\u7801",
    pdfPagePosition: "/ {total}",
    pdfPageLabel: "\u7B2C {page} \u9875",
    pdfSummaryPages: "\u9875\u6570",
    pdfSummaryPageSizes: "\u9875\u9762\u5C3A\u5BF8",
    pdfSummaryFit: "\u9002\u914D",
    pdfSummaryActualSize: "\u539F\u59CB\u5927\u5C0F",
    pdfSummaryFitWidth: "\u9002\u5408\u5BBD\u5EA6",
    pdfSummaryZoom: "\u7F29\u653E",
    imagePreviewFailedTitle: "\u56FE\u7247\u9884\u89C8\u5931\u8D25",
    imagePreviewFailedMessage: "\u5F53\u524D\u6D4F\u89C8\u5668\u65E0\u6CD5\u76F4\u63A5\u663E\u793A\u8BE5\u56FE\u7247\uFF0C\u6587\u4EF6\u53EF\u80FD\u5DF2\u635F\u574F\u6216\u7F16\u7801\u6682\u4E0D\u53D7\u652F\u6301\u3002",
    imageDownload: "\u4E0B\u8F7D\u56FE\u7247",
    imageZoomOut: "\u7F29\u5C0F",
    imageZoomIn: "\u653E\u5927",
    imageRotate: "\u65CB\u8F6C\u56FE\u7247",
    imageReset: "\u91CD\u7F6E\u56FE\u7247\u89C6\u56FE"
  },
  "en-US": {
    loading: "Loading preview...",
    unsupportedTitle: "Preview is not available for this file",
    downloadTitle: "This file can be downloaded and opened locally",
    downloadFile: "Download file",
    file: "File",
    unnamedFile: "Untitled file",
    format: "Format",
    unknown: "Unknown",
    mime: "MIME",
    undeclared: "Not declared",
    size: "Size",
    source: "Source",
    remoteUrl: "Remote URL",
    localFile: "Local or in-memory file",
    textPlainLanguage: "plain text",
    textLineCount: "{count} lines",
    textWrap: "Wrap",
    textCopy: "Copy",
    textCopied: "Copied",
    textCopyFailed: "Copy failed",
    textDownload: "Download",
    textDownloadReady: "Download ready",
    textLargeFileNotice: "Large file, showing the first {size}. Copy and download still use the full content.",
    textHighlightSkipped: "Large content, syntax highlighting was skipped to keep scrolling smooth.",
    textPreviewFailedTitle: "Text preview failed",
    textPreviewFailedMessage: "Unable to read this text content. The remote file may be unreachable or returned an invalid response.",
    textOpenOriginal: "Open original file",
    lrcPreviewMode: "LRC preview mode",
    lrcDisplayMode: "Lyrics mode",
    lrcAnnotatedMode: "Annotated mode",
    lrcSourceMode: "Source mode",
    lrcWordTimestamp: "Word timestamp",
    lrcMale: "Male vocal",
    lrcFemale: "Female vocal",
    lrcDuet: "Duet",
    lrcAuthor: "Written by",
    lrcLyricist: "Lyrics by",
    lrcLrcBy: "LRC by",
    lrcAlbum: "Album",
    lrcLength: "Length",
    lrcOffset: "Timing offset",
    lrcTool: "Created with",
    lrcVersion: "Version",
    lrcTrackInformation: "Music information",
    lrcEmpty: "No lyrics to display.",
    officeLegacyConversionTitle: "Office conversion guidance",
    officeLegacyBinaryNotice: "belongs to a legacy Microsoft Office binary format that cannot be rendered with high fidelity in the browser. The preview shows trusted text fragments and structural fingerprints; use a LibreOffice/OnlyOffice server conversion to PDF/HTML for complete layout fidelity.",
    officeLegacyMetaFormatType: "Format type",
    officeLegacyMetaFileStructure: "File structure",
    officeLegacyOleDetected: "OLE Compound File signature detected",
    officeLegacyOleMissing: "No standard OLE signature detected; extracting from raw binary data",
    officeLegacyMetaTextFragments: "Text fragments",
    officeLegacyTextFragmentCount: "{count} fragments",
    officeLegacyMetaParseStatus: "Parse status",
    officeLegacyReadableFragments: "Readable text fragments",
    officeLegacyNoText: "No stable readable text was extracted. The file may be compressed, encrypted, or use text encoding that cannot be reliably recognized in the browser; use LibreOffice/OnlyOffice server conversion before previewing.",
    officeLegacyWordParseFailed: "Word binary parse failed: {message}",
    officeSheetParseFailed: "Spreadsheet parse failed: {message}",
    officeUnsupportedTitle: "Office basic preview",
    officeUnsupportedLegacyMessage: "This is a legacy binary or proprietary format that cannot be reliably parsed in the browser; convert it to PDF/HTML through LibreOffice/OnlyOffice on the server before previewing.",
    officeUnsupportedGenericMessage: "This format usually needs server-side conversion or a dedicated parser for high-fidelity preview.",
    officeUnsupportedIntro: "is handled by the Office plugin. {message}",
    officeUnsupportedSupportedFormats: "This version prioritizes basic previews for docx, rtf, odt/fodt, xlsx/xls/csv/ods, pptx/ppsx, and odp/fodp files.",
    officeErrorWithMessage: "Parser returned: {message}",
    officeErrorWithoutMessage: "Parser did not return a specific error.",
    officeConvertedTitle: "High-fidelity Office conversion preview",
    officeConvertedPdfFailed: "The converted Office PDF could not be previewed",
    pdfEncryptedTitle: "This PDF is encrypted and cannot be previewed online",
    pdfEncryptedMessage: "Download and open it with the password, or upload a decrypted PDF file.",
    pdfPreviewFailedTitle: "PDF preview failed",
    pdfCorruptedMessage: "The PDF may be corrupted or use an invalid format.",
    pdfCannotLoadMessage: "This browser could not load the PDF.",
    pdfDownload: "Download PDF",
    pdfPageLoading: "Loading page {page}...",
    pdfPageEmpty: "No displayable PDF-compatible content was detected on this page. If this is an Illustrator/AI file, export it as PDF, SVG, or PNG before previewing.",
    pdfPageRenderFailed: "This page could not be rendered. It may contain graphics, fonts, or compression features that the browser PDF engine does not support.",
    pdfPreviousPage: "Previous page",
    pdfNextPage: "Next page",
    pdfPageInput: "Current page",
    pdfPagePosition: "/ {total}",
    pdfPageLabel: "Page {page}",
    pdfSummaryPages: "Pages",
    pdfSummaryPageSizes: "Page sizes",
    pdfSummaryFit: "Fit",
    pdfSummaryActualSize: "Actual size",
    pdfSummaryFitWidth: "Fit width",
    pdfSummaryZoom: "Zoom",
    imagePreviewFailedTitle: "Image preview failed",
    imagePreviewFailedMessage: "This browser cannot display the image. The file may be corrupted or use an unsupported encoding.",
    imageDownload: "Download image",
    imageZoomOut: "Zoom out",
    imageZoomIn: "Zoom in",
    imageRotate: "Rotate image",
    imageReset: "Reset image view"
  }
};
function resolveMessages(options) {
  return {
    ...defaultMessages[options.locale || "en-US"],
    ...options.messages
  };
}
function formatPreviewMessage(template, values) {
  return template.replace(/\{(\w+)\}/g, (match, key) => String(values[key] ?? match));
}

// src/sandbox-compat.ts
var SAFE_SET_IMMEDIATE_FLAG = "__ofvSafeSetImmediate__";
function isMicroFrontendSandbox(win) {
  const flags = win;
  return Boolean(
    flags.__POWERED_BY_QIANKUN__ || flags.__MICRO_APP_ENVIRONMENT__ || flags.__POWERED_BY_WUJIE__ || flags.__GARFISH__
  );
}
function createScheduler(win) {
  let nextHandle = 1;
  const pending = /* @__PURE__ */ new Map();
  const MessageChannelCtor = win.MessageChannel;
  if (typeof MessageChannelCtor === "function") {
    const channel = new MessageChannelCtor();
    channel.port1.onmessage = (event) => {
      const task = pending.get(event.data);
      if (task) {
        pending.delete(event.data);
        task();
      }
    };
    return {
      schedule(callback, args) {
        const handle = nextHandle++;
        pending.set(handle, () => callback(...args));
        channel.port2.postMessage(handle);
        return handle;
      },
      cancel(handle) {
        pending.delete(handle);
      }
    };
  }
  const timers = /* @__PURE__ */ new Map();
  return {
    schedule(callback, args) {
      const handle = nextHandle++;
      timers.set(
        handle,
        setTimeout(() => {
          timers.delete(handle);
          callback(...args);
        }, 0)
      );
      return handle;
    },
    cancel(handle) {
      const timer = timers.get(handle);
      if (timer !== void 0) {
        clearTimeout(timer);
        timers.delete(handle);
      }
    }
  };
}
function ensureSafeAsyncScheduling(win = typeof window === "undefined" ? void 0 : window) {
  if (!win || !isMicroFrontendSandbox(win)) {
    return;
  }
  const target = win;
  if (target.setImmediate?.[SAFE_SET_IMMEDIATE_FLAG]) {
    return;
  }
  const scheduler = createScheduler(win);
  const safeSetImmediate = ((callback, ...args) => scheduler.schedule(callback, args));
  safeSetImmediate[SAFE_SET_IMMEDIATE_FLAG] = true;
  target.setImmediate = safeSetImmediate;
  target.clearImmediate = (handle) => scheduler.cancel(handle);
}

// src/viewer.ts
function createViewer(options) {
  ensureSafeAsyncScheduling();
  const container = resolveContainer(options.container);
  applyBoxSize(container, options.width, options.height);
  const customClassNames = parseClassNameTokens(options.className);
  container.classList.add("ofv-root");
  if (customClassNames.length > 0) {
    container.classList.add(...customClassNames);
  }
  const theme = applyTheme(container, options.theme || "light");
  const host = document.createElement("div");
  host.className = "ofv-host";
  const status = document.createElement("div");
  status.className = "ofv-status";
  status.setAttribute("role", "status");
  status.hidden = true;
  const statusChip = document.createElement("div");
  statusChip.className = "ofv-status-chip";
  const statusSpinner = document.createElement("span");
  statusSpinner.className = "ofv-status-spinner";
  statusSpinner.setAttribute("aria-hidden", "true");
  const statusText = document.createElement("span");
  statusText.className = "ofv-status-text";
  statusChip.append(statusSpinner, statusText);
  status.append(statusChip);
  const viewport = document.createElement("div");
  viewport.className = "ofv-viewport";
  const queue = normalizeQueue(options);
  let currentIndex = clampIndex(options.initialIndex || 0, queue.length);
  let currentInstance;
  let printPreparationPending = false;
  const goTo = async (index) => {
    if (destroyed || queue.length === 0) {
      return;
    }
    currentIndex = clampIndex(index, queue.length);
    await renderQueueItem(currentIndex);
  };
  const toolbar = createToolbar(
    options.toolbar,
    viewport,
    {
      getLength: () => queue.length,
      next: () => goTo(currentIndex + 1),
      previous: () => goTo(currentIndex - 1),
      goToPage: (page) => currentInstance?.goToPage?.(page) ?? false,
      command: (command) => currentInstance?.command?.(command),
      print: async () => {
        if (printPreparationPending) {
          return;
        }
        printPreparationPending = true;
        const instance = currentInstance;
        try {
          await instance?.preparePrint?.();
        } catch (error) {
          console.error("Failed to prepare file preview for printing:", error);
          printPreparationPending = false;
          return;
        }
        printPreparationPending = false;
        if (destroyed || instance !== currentInstance) {
          return;
        }
        printPreview(viewport);
      }
    },
    options.locale || "en-US"
  );
  if (toolbar) {
    host.append(toolbar.element);
  }
  host.append(status, viewport);
  container.replaceChildren(host);
  const normalizedOptions = {
    ...options,
    fit: options.fit || "contain",
    fitWasProvided: options.fit !== void 0,
    fallback: options.fallback || "inline",
    zoom: normalizeInitialZoom(options.zoom),
    messages: resolveMessages(options)
  };
  let destroyed = false;
  let renderToken = 0;
  let renderAbortController;
  const gestureZoom = installGestureZoom(
    viewport,
    (command) => !destroyed && Boolean(currentInstance?.command) && (currentInstance?.canCommand ? currentInstance.canCommand(command) : true),
    (command) => currentInstance?.command?.(command)
  );
  const setLoading = (loading) => {
    status.hidden = !loading;
    status.classList.remove("ofv-status-error");
    statusText.textContent = loading ? normalizedOptions.messages.loading : "";
  };
  const setError = (error) => {
    status.hidden = false;
    status.classList.add("ofv-status-error");
    statusText.textContent = typeof error === "string" ? error : error.message;
  };
  const resize = () => {
    if (destroyed) {
      return;
    }
    const size = getElementSize(viewport);
    currentInstance?.resize?.(size);
  };
  const resizeObserver = observeResize(container, resize);
  const renderFile = async (file, token = ++renderToken) => {
    if (destroyed || token !== renderToken) {
      return;
    }
    destroyPreviewInstance(currentInstance);
    currentInstance = void 0;
    renderAbortController?.abort();
    const abortController = new AbortController();
    renderAbortController = abortController;
    viewport.replaceChildren();
    setLoading(true);
    toolbar?.update(file, currentIndex, queue.length);
    const plugins = [...options.plugins || [], fallbackPlugin()];
    const plugin = await findPlugin(plugins, file);
    if (destroyed || token !== renderToken) {
      return;
    }
    try {
      const nextInstance = await plugin.render({
        host,
        viewport,
        file,
        size: getElementSize(viewport),
        options: normalizedOptions,
        toolbar: toolbar?.getContext(),
        signal: abortController.signal,
        setLoading,
        setError
      });
      if (destroyed || token !== renderToken) {
        destroyPreviewInstance(nextInstance);
        return;
      }
      if (renderAbortController === abortController) {
        renderAbortController = void 0;
      }
      currentInstance = nextInstance;
      if (normalizedOptions.initialPage !== void 0) {
        nextInstance.goToPage?.(normalizedOptions.initialPage);
      }
      setLoading(false);
      toolbar?.setCommandSupport(
        (command) => Boolean(nextInstance.command) && (nextInstance.canCommand ? nextInstance.canCommand(command) : true)
      );
      options.onLoad?.(file);
      resize();
    } catch (error) {
      if (renderAbortController === abortController) {
        renderAbortController = void 0;
      }
      if (destroyed || token !== renderToken) {
        return;
      }
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      viewport.replaceChildren();
      setLoading(false);
      setError(normalizedError);
      options.onError?.(normalizedError, file);
    }
  };
  async function renderQueueItem(index) {
    const token = ++renderToken;
    renderAbortController?.abort();
    renderAbortController = void 0;
    const item = queue[index];
    const file = await normalizeFile(item.file, item.fileName, item.mimeType);
    if (destroyed || token !== renderToken) {
      return;
    }
    await renderFile(file, token);
  }
  void goTo(currentIndex);
  return {
    async reload(file) {
      if (destroyed) {
        return;
      }
      if (file !== void 0) {
        const currentItem = queue[currentIndex];
        queue.splice(currentIndex, 1, createReloadItem(file, currentItem, options));
      }
      await renderQueueItem(currentIndex);
    },
    async next() {
      await goTo(currentIndex + 1);
    },
    async previous() {
      await goTo(currentIndex - 1);
    },
    goTo,
    goToPage(page) {
      return destroyed ? false : currentInstance?.goToPage?.(page) ?? false;
    },
    getCurrentIndex() {
      return currentIndex;
    },
    resize,
    destroy() {
      destroyed = true;
      renderToken += 1;
      renderAbortController?.abort();
      renderAbortController = void 0;
      resizeObserver.destroy();
      gestureZoom.destroy();
      destroyPreviewInstance(currentInstance);
      toolbar?.destroy();
      theme.destroy();
      container.replaceChildren();
      container.classList.remove("ofv-root");
      if (customClassNames.length > 0) {
        container.classList.remove(...customClassNames);
      }
    }
  };
}
function installGestureZoom(viewport, canCommand, command) {
  const wheelThreshold = 40;
  const pinchThreshold = 1.08;
  let accumulatedWheelDelta = 0;
  let pinchDistance;
  const onWheel = (event) => {
    if (event.defaultPrevented || !event.ctrlKey && !event.metaKey || event.deltaY === 0) {
      return;
    }
    const zoomCommand = event.deltaY < 0 ? "zoom-in" : "zoom-out";
    if (!canCommand(zoomCommand)) {
      accumulatedWheelDelta = 0;
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    const delta = event.deltaY * (event.deltaMode === 0 ? 1 : wheelThreshold);
    if (accumulatedWheelDelta !== 0 && Math.sign(accumulatedWheelDelta) !== Math.sign(delta)) {
      accumulatedWheelDelta = 0;
    }
    accumulatedWheelDelta += delta;
    if (Math.abs(accumulatedWheelDelta) < wheelThreshold) {
      return;
    }
    command(zoomCommand);
    accumulatedWheelDelta = 0;
  };
  const onTouchStart = (event) => {
    pinchDistance = event.touches.length === 2 ? touchDistance(event.touches) : void 0;
  };
  const onTouchMove = (event) => {
    if (event.defaultPrevented || event.touches.length !== 2) {
      pinchDistance = void 0;
      return;
    }
    const nextDistance = touchDistance(event.touches);
    if (!(nextDistance > 0)) {
      return;
    }
    if (!(pinchDistance && pinchDistance > 0)) {
      pinchDistance = nextDistance;
      return;
    }
    const zoomCommand = nextDistance > pinchDistance ? "zoom-in" : "zoom-out";
    if (!canCommand(zoomCommand)) {
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    const ratio = nextDistance / pinchDistance;
    if (ratio < pinchThreshold && ratio > 1 / pinchThreshold) {
      return;
    }
    command(zoomCommand);
    pinchDistance = nextDistance;
  };
  const onTouchEnd = (event) => {
    pinchDistance = event.touches.length === 2 ? touchDistance(event.touches) : void 0;
  };
  viewport.addEventListener("wheel", onWheel, { passive: false });
  viewport.addEventListener("touchstart", onTouchStart, { passive: true });
  viewport.addEventListener("touchmove", onTouchMove, { passive: false });
  viewport.addEventListener("touchend", onTouchEnd, { passive: true });
  viewport.addEventListener("touchcancel", onTouchEnd, { passive: true });
  return {
    destroy() {
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      viewport.removeEventListener("touchend", onTouchEnd);
      viewport.removeEventListener("touchcancel", onTouchEnd);
    }
  };
}
function touchDistance(touches) {
  const first = touches.item(0);
  const second = touches.item(1);
  return first && second ? Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY) : 0;
}
function parseClassNameTokens(className) {
  return className?.trim().split(/\s+/).filter(Boolean) ?? [];
}
function destroyPreviewInstance(instance) {
  if (!instance) {
    return;
  }
  try {
    instance.destroy();
  } catch (error) {
    console.error("Failed to destroy file preview instance:", error);
  }
}
function normalizeQueue(options) {
  if (options.files && options.files.length > 0) {
    return options.files.map(
      (item) => isPreviewItem(item) ? item : {
        file: item
      }
    );
  }
  if (options.file === void 0) {
    throw new Error("File viewer requires either file or files.");
  }
  return [
    {
      file: options.file,
      fileName: options.fileName,
      mimeType: options.mimeType
    }
  ];
}
function isPreviewItem(item) {
  return typeof item === "object" && item !== null && "file" in item;
}
function createReloadItem(file, currentItem, options) {
  if (typeof File !== "undefined" && file instanceof File) {
    return { file };
  }
  return {
    file,
    fileName: currentItem?.fileName || options.fileName,
    mimeType: currentItem?.mimeType || options.mimeType
  };
}
function clampIndex(index, length) {
  if (length <= 0) {
    return 0;
  }
  return Math.min(Math.max(index, 0), length - 1);
}
function normalizeInitialZoom(zoom) {
  return typeof zoom === "number" && Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}
function applyTheme(container, theme) {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  const classes = ["ofv-theme-light", "ofv-theme-dark"];
  const setThemeClass = () => {
    container.classList.remove(...classes);
    const resolvedTheme = theme === "auto" && media?.matches ? "dark" : theme === "auto" ? "light" : theme;
    container.classList.add(`ofv-theme-${resolvedTheme}`);
  };
  setThemeClass();
  if (theme === "auto") {
    addMediaListener(media, setThemeClass);
  }
  return {
    destroy() {
      if (theme === "auto") {
        removeMediaListener(media, setThemeClass);
      }
      container.classList.remove(...classes);
    }
  };
}
function observeResize(element, callback) {
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(callback);
    observer.observe(element);
    return {
      destroy() {
        observer.disconnect();
      }
    };
  }
  window.addEventListener("resize", callback);
  return {
    destroy() {
      window.removeEventListener("resize", callback);
    }
  };
}
function addMediaListener(media, listener) {
  if (!media) {
    return;
  }
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", listener);
    return;
  }
  media.addListener?.(listener);
}
function removeMediaListener(media, listener) {
  if (!media) {
    return;
  }
  if (typeof media.removeEventListener === "function") {
    media.removeEventListener("change", listener);
    return;
  }
  media.removeListener?.(listener);
}
function createToolbar(toolbar, viewport, queue, locale) {
  if (!toolbar) {
    return void 0;
  }
  const options = typeof toolbar === "boolean" ? { zoom: true, rotate: true, download: true, fullscreen: true, print: true, search: true } : toolbar;
  const element = document.createElement("div");
  element.className = "ofv-toolbar";
  element.setAttribute("role", "toolbar");
  element.setAttribute("aria-label", defaultToolbarText[locale].ariaLabel);
  let file;
  let currentIndex = 0;
  let currentLength = queue.getLength();
  let queueLabel;
  let previousButton;
  let nextButton;
  let zoomResetButton;
  let fullscreenButton;
  let currentZoom;
  const commandButtons = [];
  const customButtons = [];
  const disposers = [];
  const search = createSearchController(viewport);
  let searchInput;
  let searchCount;
  let canRunCommand = (_command) => false;
  const getContext = () => createToolbarContext({
    file,
    index: currentIndex,
    length: currentLength,
    viewport,
    queue,
    element,
    search,
    canCommand: canRunCommand,
    refreshCommandSupport,
    zoom: currentZoom,
    setZoom
  });
  const addButton = (label, title, action, className, icon, iconOnly = false) => {
    const button = document.createElement("button");
    button.type = "button";
    setToolbarButtonContent(button, label, icon, iconOnly);
    button.title = title;
    button.setAttribute("aria-label", title);
    if (className) {
      button.className = className;
    }
    button.addEventListener("click", action);
    element.append(button);
    disposers.push(() => button.removeEventListener("click", action));
    return button;
  };
  const addCommandButton = (id, label, title, command) => {
    const button = addButton(label, title, () => {
      queue.command(command);
    }, void 0, getToolbarIcon(options, id), id !== "zoom-reset");
    button.disabled = true;
    commandButtons.push({ button, command });
  };
  const renderDefaultAction = (id) => {
    if (!isBuiltInToolbarAction(id)) {
      const customAction = options.actions?.find((action) => action.id === id);
      if (customAction) {
        renderCustomAction(customAction);
      }
      return;
    }
    if (id === "previous" && queue.getLength() > 1) {
      previousButton = addButton(
        getToolbarLabel(options, locale, "previous"),
        getToolbarTitle(options, locale, "previous"),
        () => void queue.previous(),
        void 0,
        getToolbarIcon(options, "previous"),
        true
      );
      return;
    }
    if (id === "next" && queue.getLength() > 1) {
      nextButton = addButton(
        getToolbarLabel(options, locale, "next"),
        getToolbarTitle(options, locale, "next"),
        () => void queue.next(),
        void 0,
        getToolbarIcon(options, "next"),
        true
      );
      return;
    }
    if (id === "queue" && queue.getLength() > 1) {
      queueLabel = document.createElement("span");
      queueLabel.className = "ofv-toolbar-queue";
      element.append(queueLabel);
      return;
    }
    if (id === "zoom-out" && options.zoom) {
      addCommandButton(id, getToolbarLabel(options, locale, id), getToolbarTitle(options, locale, id), "zoom-out");
      return;
    }
    if (id === "zoom-in" && options.zoom) {
      addCommandButton(id, getToolbarLabel(options, locale, id), getToolbarTitle(options, locale, id), "zoom-in");
      return;
    }
    if (id === "zoom-reset" && options.zoom) {
      addCommandButton(id, getToolbarLabel(options, locale, id), getToolbarTitle(options, locale, id), "zoom-reset");
      zoomResetButton = commandButtons[commandButtons.length - 1]?.button;
      updateZoomLabel();
      return;
    }
    if (id === "rotate-left" && options.rotate) {
      addCommandButton(id, getToolbarLabel(options, locale, id), getToolbarTitle(options, locale, id), "rotate-left");
      return;
    }
    if (id === "rotate-right" && options.rotate) {
      addCommandButton(id, getToolbarLabel(options, locale, id), getToolbarTitle(options, locale, id), "rotate-right");
      return;
    }
    if (id === "download" && options.download !== false) {
      addButton(
        getToolbarLabel(options, locale, id),
        getToolbarTitle(options, locale, id),
        () => getContext().download(),
        void 0,
        getToolbarIcon(options, "download"),
        true
      );
      return;
    }
    if (id === "fullscreen" && options.fullscreen !== false) {
      fullscreenButton = addButton(
        getToolbarLabel(options, locale, id),
        getToolbarTitle(options, locale, id),
        () => getContext().fullscreen(),
        void 0,
        getToolbarIcon(options, "fullscreen"),
        true
      );
      updateFullscreenButton();
      return;
    }
    if (id === "print" && options.print) {
      addButton(
        getToolbarLabel(options, locale, id),
        getToolbarTitle(options, locale, id),
        () => getContext().print(),
        void 0,
        getToolbarIcon(options, "print"),
        true
      );
      return;
    }
    if (id === "search" && options.search !== false) {
      renderSearchControl();
      return;
    }
  };
  const renderCustomAction = (action) => {
    const button = addButton(
      action.label,
      action.title || action.label,
      () => void action.onClick(getContext()),
      action.className,
      action.icon
    );
    button.dataset.ofvToolbarAction = action.id;
    customButtons.push({ button, action });
  };
  const renderSearchControl = () => {
    const searchGroup = document.createElement("div");
    searchGroup.className = "ofv-toolbar-search";
    searchGroup.title = getToolbarTitle(options, locale, "search");
    const searchIcon = document.createElement("span");
    searchIcon.className = "ofv-toolbar-search-icon";
    searchIcon.setAttribute("aria-hidden", "true");
    searchIcon.append(sanitizeToolbarIcon(defaultToolbarIcons.search ?? ""));
    searchGroup.append(searchIcon);
    const nextSearchInput = document.createElement("input");
    nextSearchInput.type = "search";
    nextSearchInput.placeholder = getToolbarLabel(options, locale, "search");
    nextSearchInput.setAttribute("aria-label", getToolbarTitle(options, locale, "search"));
    const nextSearchCount = document.createElement("span");
    nextSearchCount.className = "ofv-toolbar-search-count";
    searchInput = nextSearchInput;
    searchCount = nextSearchCount;
    const runSearch = () => {
      const count = search.search(nextSearchInput.value);
      nextSearchCount.textContent = nextSearchInput.value ? String(count) : "";
    };
    nextSearchInput.addEventListener("input", runSearch);
    searchGroup.append(nextSearchInput, nextSearchCount);
    element.append(searchGroup);
    disposers.push(() => nextSearchInput.removeEventListener("input", runSearch));
  };
  const renderToolbar = () => {
    if (options.render) {
      element.replaceChildren();
      const customElement = options.render(getContext());
      if (customElement) {
        element.append(customElement);
      }
      return;
    }
    const order = getToolbarOrder(options, queue.getLength());
    if (options.order) {
      order.forEach(renderDefaultAction);
    } else {
      const rendered = /* @__PURE__ */ new Set();
      for (const group of defaultToolbarGroups) {
        const ids = group.filter((id) => order.includes(id));
        if (ids.length === 0) {
          continue;
        }
        const before = element.childElementCount;
        for (const id of ids) {
          rendered.add(id);
          renderDefaultAction(id);
        }
        if (before > 0 && element.childElementCount > before) {
          const separator = document.createElement("span");
          separator.className = "ofv-toolbar-sep";
          separator.setAttribute("aria-hidden", "true");
          element.insertBefore(separator, element.children[before]);
        }
      }
      order.filter((id) => !rendered.has(id)).forEach(renderDefaultAction);
    }
    getImplicitCustomActions(options).forEach(renderCustomAction);
  };
  renderToolbar();
  const updateCustomButtons = () => {
    const context = getContext();
    for (const { button, action } of customButtons) {
      button.disabled = evaluateToolbarFlag(action.disabled, context);
      button.hidden = evaluateToolbarFlag(action.hidden, context);
    }
  };
  const resetSearch = () => {
    search.clear();
    if (searchInput) {
      searchInput.value = "";
    }
    if (searchCount) {
      searchCount.textContent = "";
    }
  };
  function setZoom(zoom) {
    currentZoom = typeof zoom === "number" && Number.isFinite(zoom) && zoom > 0 ? zoom : void 0;
    updateZoomLabel();
    updateCustomButtons();
    refreshCustomRender();
  }
  function updateZoomLabel() {
    if (!zoomResetButton) {
      return;
    }
    setToolbarButtonContent(
      zoomResetButton,
      currentZoom === void 0 ? getToolbarLabel(options, locale, "zoom-reset") : formatToolbarZoom(currentZoom),
      options.icons?.["zoom-reset"]
    );
    zoomResetButton.classList.add("ofv-toolbar-zoom-reset");
  }
  function refreshCommandSupport() {
    commandButtons.forEach(({ button, command }) => {
      button.disabled = !canRunCommand(command);
    });
    updateCustomButtons();
    refreshCustomRender();
  }
  function isFullscreenActive() {
    return Boolean(
      typeof document !== "undefined" && element.parentElement && document.fullscreenElement === element.parentElement
    );
  }
  function updateFullscreenButton() {
    if (!fullscreenButton) {
      return;
    }
    const active = isFullscreenActive();
    const id = active ? "exit-fullscreen" : "fullscreen";
    const icon = active ? options.icons?.["exit-fullscreen"] ?? options.icons?.fullscreen ?? defaultToolbarIcons["exit-fullscreen"] : getToolbarIcon(options, "fullscreen");
    setToolbarButtonContent(fullscreenButton, getToolbarLabel(options, locale, id), icon, true);
    const title = getToolbarTitle(options, locale, id);
    fullscreenButton.title = title;
    fullscreenButton.setAttribute("aria-label", title);
    fullscreenButton.setAttribute("aria-pressed", String(active));
  }
  const handleFullscreenChange = () => {
    updateFullscreenButton();
    refreshCustomRender();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    disposers.push(() => document.removeEventListener("fullscreenchange", handleFullscreenChange));
  }
  const refreshCustomRender = () => {
    if (!options.render) {
      return;
    }
    element.replaceChildren();
    const customElement = options.render(getContext());
    if (customElement) {
      element.append(customElement);
    }
  };
  return {
    element,
    update(nextFile, index, length) {
      file = nextFile;
      currentIndex = index;
      currentLength = length;
      currentZoom = void 0;
      updateZoomLabel();
      resetSearch();
      commandButtons.forEach(({ button }) => {
        button.disabled = true;
      });
      if (queueLabel) {
        queueLabel.textContent = `${index + 1} / ${length}`;
      }
      if (previousButton) {
        previousButton.disabled = index <= 0;
      }
      if (nextButton) {
        nextButton.disabled = index >= length - 1;
      }
      updateCustomButtons();
      refreshCustomRender();
    },
    setCommandSupport(isSupported) {
      canRunCommand = isSupported;
      if (!canRunCommand("zoom-in") && !canRunCommand("zoom-out") && !canRunCommand("zoom-reset")) {
        currentZoom = void 0;
        updateZoomLabel();
      }
      refreshCommandSupport();
    },
    getContext,
    setZoom,
    destroy() {
      search.clear();
      for (const dispose of disposers) {
        dispose();
      }
      element.replaceChildren();
    }
  };
}
function createToolbarContext({
  file,
  index,
  length,
  viewport,
  queue,
  element,
  search,
  canCommand,
  refreshCommandSupport,
  zoom,
  setZoom
}) {
  return {
    file,
    index,
    length,
    viewport,
    canPrevious: index > 0,
    canNext: index < length - 1,
    isFullscreen: Boolean(
      typeof document !== "undefined" && element.parentElement && document.fullscreenElement === element.parentElement
    ),
    zoom,
    zoomLabel: zoom === void 0 ? void 0 : formatToolbarZoom(zoom),
    async previous() {
      await queue.previous();
    },
    async next() {
      await queue.next();
    },
    goToPage: queue.goToPage,
    command: queue.command,
    canCommand,
    refreshCommandSupport,
    setZoom,
    download() {
      if (file) {
        downloadFile(file);
      }
    },
    fullscreen() {
      const target = element.parentElement;
      if (!target) {
        return;
      }
      if (typeof document !== "undefined" && document.fullscreenElement === target) {
        void document.exitFullscreen?.();
      } else {
        void target.requestFullscreen?.();
      }
    },
    print() {
      void queue.print();
    },
    search: search.search,
    clearSearch: search.clear
  };
}
var toolbarIcon = (content) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${content}</svg>`;
var defaultToolbarIcons = {
  previous: toolbarIcon('<path d="M9.8 3.8 5.6 8l4.2 4.2"/>'),
  next: toolbarIcon('<path d="M6.2 3.8 10.4 8l-4.2 4.2"/>'),
  "zoom-out": toolbarIcon(
    '<circle cx="7.2" cy="7.2" r="4.4"/><path d="M13.5 13.5l-3.2-3.2"/><path d="M5.4 7.2h3.6"/>'
  ),
  "zoom-in": toolbarIcon(
    '<circle cx="7.2" cy="7.2" r="4.4"/><path d="M13.5 13.5l-3.2-3.2"/><path d="M5.4 7.2h3.6"/><path d="M7.2 5.4v3.6"/>'
  ),
  "rotate-left": toolbarIcon(
    '<path d="M2.2 8a5.8 5.8 0 1 0 1.7-4.1L2.2 5.6"/><path d="M2.2 2.2v3.4h3.4"/>'
  ),
  "rotate-right": toolbarIcon(
    '<path d="M13.8 8a5.8 5.8 0 1 1-1.7-4.1l1.7 1.7"/><path d="M13.8 2.2v3.4h-3.4"/>'
  ),
  download: toolbarIcon(
    '<path d="M8 2.6v6.9"/><path d="m4.9 6.6 3.1 3.1 3.1-3.1"/><path d="M2.9 11.2v1a1.3 1.3 0 0 0 1.3 1.3h7.6a1.3 1.3 0 0 0 1.3-1.3v-1"/>'
  ),
  fullscreen: toolbarIcon(
    '<path d="M6 2.9H4.2A1.3 1.3 0 0 0 2.9 4.2V6"/><path d="M10 2.9h1.8a1.3 1.3 0 0 1 1.3 1.3V6"/><path d="M6 13.1H4.2a1.3 1.3 0 0 1-1.3-1.3V10"/><path d="M10 13.1h1.8a1.3 1.3 0 0 0 1.3-1.3V10"/>'
  ),
  "exit-fullscreen": toolbarIcon(
    '<path d="M2.9 6h1.8A1.3 1.3 0 0 0 6 4.7V2.9"/><path d="M13.1 6h-1.8A1.3 1.3 0 0 1 10 4.7V2.9"/><path d="M2.9 10h1.8A1.3 1.3 0 0 1 6 11.3v1.8"/><path d="M13.1 10h-1.8a1.3 1.3 0 0 0-1.3 1.3v1.8"/>'
  ),
  print: toolbarIcon(
    '<path d="M4.7 5.8V2.9h6.6v2.9"/><path d="M4.7 11.4H3.5a1.3 1.3 0 0 1-1.3-1.3V7.2a1.4 1.4 0 0 1 1.4-1.4h8.8a1.4 1.4 0 0 1 1.4 1.4v2.9a1.3 1.3 0 0 1-1.3 1.3h-1.2"/><path d="M4.7 9.5h6.6v3.6H4.7z"/>'
  ),
  search: toolbarIcon('<circle cx="7.2" cy="7.2" r="4.4"/><path d="M13.5 13.5l-3.2-3.2"/>')
};
function getToolbarIcon(options, id) {
  return options.icons?.[id] ?? defaultToolbarIcons[id];
}
var defaultToolbarGroups = [
  ["previous", "next", "queue"],
  ["zoom-out", "zoom-in", "zoom-reset", "rotate-left", "rotate-right"],
  ["download", "fullscreen", "print"]
];
var defaultToolbarText = {
  "zh-CN": {
    ariaLabel: "\u6587\u4EF6\u9884\u89C8\u5DE5\u5177\u680F",
    labels: {
      previous: "\u4E0A\u4E00\u4E2A",
      next: "\u4E0B\u4E00\u4E2A",
      queue: "",
      "zoom-out": "-",
      "zoom-in": "+",
      "zoom-reset": "100%",
      "rotate-left": "\u5DE6\u65CB",
      "rotate-right": "\u65CB\u8F6C",
      download: "\u4E0B\u8F7D",
      fullscreen: "\u5168\u5C4F",
      "exit-fullscreen": "\u9000\u51FA\u5168\u5C4F",
      print: "\u6253\u5370",
      search: "\u641C\u7D22"
    },
    titles: {
      previous: "\u4E0A\u4E00\u4E2A\u6587\u4EF6",
      next: "\u4E0B\u4E00\u4E2A\u6587\u4EF6",
      queue: "\u5F53\u524D\u6587\u4EF6\u4F4D\u7F6E",
      "zoom-out": "\u7F29\u5C0F",
      "zoom-in": "\u653E\u5927",
      "zoom-reset": "\u91CD\u7F6E\u7F29\u653E",
      "rotate-left": "\u5411\u5DE6\u65CB\u8F6C",
      "rotate-right": "\u5411\u53F3\u65CB\u8F6C",
      download: "\u4E0B\u8F7D\u6587\u4EF6",
      fullscreen: "\u5168\u5C4F\u67E5\u770B\u9884\u89C8",
      "exit-fullscreen": "\u9000\u51FA\u5168\u5C4F",
      print: "\u6253\u5370\u9884\u89C8",
      search: "\u641C\u7D22\u9884\u89C8\u6587\u672C"
    }
  },
  "en-US": {
    ariaLabel: "File preview toolbar",
    labels: {
      previous: "Prev",
      next: "Next",
      queue: "",
      "zoom-out": "-",
      "zoom-in": "+",
      "zoom-reset": "100%",
      "rotate-left": "Rotate left",
      "rotate-right": "Rotate",
      download: "Download",
      fullscreen: "Fullscreen",
      "exit-fullscreen": "Exit fullscreen",
      print: "Print",
      search: "Search"
    },
    titles: {
      previous: "Previous file",
      next: "Next file",
      queue: "Current file position",
      "zoom-out": "Zoom out",
      "zoom-in": "Zoom in",
      "zoom-reset": "Reset zoom",
      "rotate-left": "Rotate left",
      "rotate-right": "Rotate right",
      download: "Download file",
      fullscreen: "Open preview fullscreen",
      "exit-fullscreen": "Exit fullscreen",
      print: "Print preview",
      search: "Search preview text"
    }
  }
};
function getToolbarLabel(options, locale, id) {
  return options.labels?.[id] ?? defaultToolbarText[locale].labels[id];
}
function getToolbarTitle(options, locale, id) {
  return options.titles?.[id] ?? options.labels?.[id] ?? defaultToolbarText[locale].titles[id];
}
function formatToolbarZoom(zoom) {
  return `${Math.round(zoom * 100)}%`;
}
function getToolbarOrder(options, queueLength) {
  if (options.order) {
    return options.order;
  }
  const actions = [];
  if (queueLength > 1) {
    actions.push("previous", "next", "queue");
  }
  if (options.zoom) {
    actions.push("zoom-out", "zoom-in", "zoom-reset");
  }
  if (options.rotate) {
    actions.push("rotate-left", "rotate-right");
  }
  if (options.download !== false) {
    actions.push("download");
  }
  if (options.fullscreen !== false) {
    actions.push("fullscreen");
  }
  if (options.print) {
    actions.push("print");
  }
  if (options.search !== false) {
    actions.push("search");
  }
  return actions;
}
function getImplicitCustomActions(options) {
  if (options.order || !options.actions) {
    return [];
  }
  return [...options.actions].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
function evaluateToolbarFlag(value, context) {
  return typeof value === "function" ? value(context) : Boolean(value);
}
function setToolbarButtonContent(button, label, icon, iconOnly = false) {
  button.replaceChildren();
  button.classList.toggle("ofv-toolbar-icon-button", Boolean(icon) && iconOnly);
  if (!icon) {
    button.textContent = label;
    return;
  }
  const iconElement = document.createElement("span");
  iconElement.className = "ofv-toolbar-icon";
  iconElement.setAttribute("aria-hidden", "true");
  if (typeof icon === "string") {
    iconElement.append(sanitizeToolbarIcon(icon));
  } else {
    iconElement.append(icon.cloneNode(true));
  }
  const labelElement = document.createElement("span");
  labelElement.className = "ofv-toolbar-label";
  labelElement.textContent = label;
  button.append(iconElement, labelElement);
}
var allowedToolbarIconTags = /* @__PURE__ */ new Set([
  "svg",
  "g",
  "path",
  "circle",
  "rect",
  "line",
  "polyline",
  "polygon",
  "ellipse",
  "defs",
  "title",
  "desc"
]);
var allowedToolbarIconAttrs = /* @__PURE__ */ new Set([
  "aria-hidden",
  "class",
  "cx",
  "cy",
  "d",
  "fill",
  "focusable",
  "height",
  "id",
  "points",
  "r",
  "rx",
  "ry",
  "stroke",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-width",
  "transform",
  "viewBox",
  "width",
  "x",
  "x1",
  "x2",
  "y",
  "y1",
  "y2"
]);
function sanitizeToolbarIcon(icon) {
  const template = document.createElement("template");
  template.innerHTML = icon.trim();
  const fragment = document.createDocumentFragment();
  for (const child of Array.from(template.content.childNodes)) {
    const sanitized = sanitizeToolbarIconNode(child);
    if (sanitized) {
      fragment.append(sanitized);
    }
  }
  return fragment;
}
function sanitizeToolbarIconNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent || "";
    return text.trim() ? document.createTextNode(text) : null;
  }
  if (!(node instanceof Element)) {
    return null;
  }
  const tagName = node.tagName.toLowerCase();
  if (!allowedToolbarIconTags.has(tagName)) {
    return null;
  }
  const sanitized = document.createElementNS("http://www.w3.org/2000/svg", tagName);
  for (const attr of Array.from(node.attributes)) {
    if (isSafeToolbarIconAttribute(attr.name, attr.value)) {
      sanitized.setAttribute(attr.name, attr.value);
    }
  }
  for (const child of Array.from(node.childNodes)) {
    const sanitizedChild = sanitizeToolbarIconNode(child);
    if (sanitizedChild) {
      sanitized.append(sanitizedChild);
    }
  }
  return sanitized;
}
function isSafeToolbarIconAttribute(name, value) {
  const attrName = name.toLowerCase();
  if (attrName.startsWith("on") || attrName.includes(":")) {
    return false;
  }
  if (!allowedToolbarIconAttrs.has(name) && !allowedToolbarIconAttrs.has(attrName) && !attrName.startsWith("data-")) {
    return false;
  }
  return !/^\s*(?:javascript|data:text\/html|vbscript):/i.test(value);
}
function isBuiltInToolbarAction(id) {
  return id in defaultToolbarText["en-US"].labels;
}
function createSearchController(root) {
  const markerClass = "ofv-search-match";
  const clear = () => {
    const markers = collectSearchRoots(root).flatMap((searchRoot) => [
      ...searchRoot.querySelectorAll(`mark.${markerClass}`)
    ]);
    for (const marker of markers) {
      marker.replaceWith(document.createTextNode(marker.textContent || ""));
    }
    collectSearchRoots(root).forEach((searchRoot) => searchRoot.normalize());
  };
  const search = (query) => {
    clear();
    const normalizedQuery = query.trim();
    if (!normalizedQuery) {
      return 0;
    }
    const textNodes = collectSearchRoots(root).flatMap((searchRoot) => collectSearchableTextNodes(searchRoot));
    let count = 0;
    let firstMatch;
    for (const node of textNodes) {
      const text = node.nodeValue || "";
      const lowerText = text.toLowerCase();
      const lowerQuery = normalizedQuery.toLowerCase();
      let start = 0;
      let index = lowerText.indexOf(lowerQuery, start);
      if (index < 0) {
        continue;
      }
      const fragment = document.createDocumentFragment();
      while (index >= 0) {
        if (index > start) {
          fragment.append(document.createTextNode(text.slice(start, index)));
        }
        const marker = document.createElement("mark");
        marker.className = markerClass;
        marker.textContent = text.slice(index, index + normalizedQuery.length);
        fragment.append(marker);
        firstMatch ||= marker;
        count += 1;
        start = index + normalizedQuery.length;
        index = lowerText.indexOf(lowerQuery, start);
      }
      if (start < text.length) {
        fragment.append(document.createTextNode(text.slice(start)));
      }
      node.replaceWith(fragment);
    }
    firstMatch?.scrollIntoView?.({ block: "center", inline: "nearest" });
    return count;
  };
  return { search, clear };
}
function collectSearchRoots(root) {
  const roots = [root];
  for (const iframe of root.querySelectorAll("iframe")) {
    try {
      const body = iframe.contentDocument?.body;
      if (body) {
        roots.push(body);
      }
    } catch {
    }
  }
  return roots;
}
function collectSearchableTextNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue?.trim()) {
        return NodeFilter.FILTER_REJECT;
      }
      if (["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "BUTTON"].includes(parent.tagName)) {
        return NodeFilter.FILTER_REJECT;
      }
      if (hasHiddenSearchAncestor(parent, root)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  let current = walker.nextNode();
  while (current) {
    nodes.push(current);
    current = walker.nextNode();
  }
  return nodes;
}
function hasHiddenSearchAncestor(element, root) {
  let current = element;
  while (current) {
    if (current.hidden || current.getAttribute("aria-hidden") === "true" || current.style.display === "none" || current.style.visibility === "hidden") {
      return true;
    }
    if (current === root) {
      break;
    }
    current = current.parentElement;
  }
  return false;
}
var PRINT_RESOURCE_WAIT_TIMEOUT_MS = 15e3;
var PRINT_FRAME_CLEANUP_TIMEOUT_MS = 5 * 6e4;
function printPreview(viewport) {
  const frame = document.createElement("iframe");
  frame.className = "ofv-print-frame";
  frame.setAttribute("aria-hidden", "true");
  document.body.append(frame);
  const clone = viewport.cloneNode(true);
  copyCanvasContent(viewport, clone);
  clone.classList.add("ofv-print-root", "ofv-root");
  const docxPage = viewport.querySelector(".ofv-docx-page-frame > section.ofv-docx");
  const docxPageStyle = docxPage ? getComputedStyle(docxPage) : void 0;
  const docxPageWidth = Number.parseFloat(docxPageStyle?.width || "");
  const docxPageHeight = Number.parseFloat(docxPageStyle?.height || "");
  const docxPageSizeRule = Number.isFinite(docxPageWidth) && Number.isFinite(docxPageHeight) ? `size: ${docxPageWidth}px ${docxPageHeight}px;` : "";
  const pptxViewer = clone.querySelector(".ofv-pptx-viewer") || (clone.classList.contains("ofv-pptx-viewer") ? clone : null);
  let intrinsicWidth = 960;
  let intrinsicHeight = 540;
  let hasSlides = false;
  if (pptxViewer) {
    const slides = pptxViewer.querySelectorAll("[data-slide-index]");
    if (slides.length > 0) {
      hasSlides = true;
      const firstWrapper = slides[0].firstElementChild;
      const firstSlide = firstWrapper?.firstElementChild;
      if (firstSlide) {
        intrinsicWidth = parseInt(firstSlide.style.width) || 960;
        intrinsicHeight = parseInt(firstSlide.style.height) || 540;
      }
      slides.forEach((slideEl) => {
        const item = slideEl;
        item.style.width = "100%";
        item.style.margin = "0 0 20px 0";
        const wrapper = item.firstElementChild;
        if (wrapper) {
          wrapper.style.width = `${intrinsicWidth}px`;
          wrapper.style.height = `${intrinsicHeight}px`;
          wrapper.style.boxShadow = "none";
          wrapper.style.margin = "0 auto";
          const slideContent = wrapper.firstElementChild;
          if (slideContent) {
            slideContent.style.transform = "none";
            slideContent.style.width = `${intrinsicWidth}px`;
            slideContent.style.height = `${intrinsicHeight}px`;
          }
        }
      });
    }
  }
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(`<!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Print preview</title>
      </head>
      <body></body>
    </html>`);
  doc.close();
  Array.from(document.querySelectorAll("style, link[rel='stylesheet']")).forEach((el) => {
    doc.head.appendChild(el.cloneNode(true));
  });
  const baseStyle = doc.createElement("style");
  baseStyle.textContent = `
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #111827;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    body { padding: 16px; }
    img, video, canvas, svg { max-width: 100%; }
    pre {
      white-space: pre-wrap;
      word-break: break-word;
      font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .ofv-viewport, .ofv-print-root {
      width: 100% !important;
      height: auto !important;
      overflow: visible !important;
      background: #fff !important;
      color: #111827 !important;
      border: none !important;
      box-shadow: none !important;
    }
    .ofv-pdf {
      padding: 0;
      overflow: visible;
      background: #fff;
    }
    .ofv-pdf-page {
      display: block;
      max-width: 100%;
      height: auto;
      margin: 0 auto 16px;
      box-shadow: none;
    }
    .ofv-panel,
    .ofv-text,
    .ofv-text-block,
    .ofv-file-list {
      max-height: none;
      min-height: 0;
      overflow: visible;
    }
    .ofv-section {
      break-inside: avoid;
      page-break-inside: avoid;
    }
  `;
  doc.head.appendChild(baseStyle);
  if (docxPage) {
    const docxStyle = doc.createElement("style");
    docxStyle.textContent = `
      @media print {
        @page {
          ${docxPageSizeRule}
          margin: 0;
        }
        html, body,
        .ofv-print-root,
        .ofv-office-docx,
        .ofv-docx-document {
          width: 100% !important;
          max-width: none !important;
          margin: 0 !important;
          padding: 0 !important;
          overflow: visible !important;
        }
        .ofv-office-docx {
          --ofv-office-zoom: 1 !important;
        }
        .ofv-docx-document .ofv-docx-wrapper {
          display: block !important;
          width: 100% !important;
          max-width: none !important;
          margin: 0 !important;
          padding: 0 !important;
          overflow: visible !important;
          --ofv-docx-scale: 1 !important;
        }
        .ofv-docx-page-frame {
          display: block !important;
          width: max-content !important;
          max-width: none !important;
          height: auto !important;
          margin: 0 !important;
          break-after: page;
          page-break-after: always;
        }
        .ofv-docx-page-frame:last-child {
          break-after: auto;
          page-break-after: auto;
        }
        .ofv-docx-page-frame > section.ofv-docx {
          max-width: none !important;
          margin: 0 !important;
          box-shadow: none !important;
          transform: none !important;
          break-inside: avoid;
          page-break-inside: avoid;
        }
      }
    `;
    doc.head.appendChild(docxStyle);
  }
  if (hasSlides) {
    const pptxStyle = doc.createElement("style");
    pptxStyle.textContent = `
      @media print {
        @page {
          size: ${intrinsicWidth > intrinsicHeight ? "landscape" : "portrait"};
          margin: 0;
        }
        html, body {
          background: #fff;
        }
        body {
          width: ${intrinsicWidth}px !important;
          margin: 0 !important;
          padding: 0 !important;
        }
        .ofv-print-root {
          width: ${intrinsicWidth}px !important;
          padding: 0 !important;
        }
        .ofv-pptx-viewer {
          width: ${intrinsicWidth}px !important;
          padding: 0 !important;
          background: #fff !important;
          overflow: visible !important;
        }
        .ofv-pptx-viewer > div[data-slide-index] {
          page-break-after: always;
          break-after: page;
          break-inside: avoid;
          page-break-inside: avoid;
          margin: 0 !important;
          padding: 0 !important;
          overflow: visible !important;
        }
        .ofv-pptx-viewer > div[data-slide-index]:last-child {
          page-break-after: avoid;
          break-after: avoid;
        }
      }
    `;
    doc.head.appendChild(pptxStyle);
  }
  doc.body.append(clone);
  const printWindow = frame.contentWindow;
  if (!printWindow) {
    frame.remove();
    return;
  }
  let cleanedUp = false;
  let cleanupTimer;
  const cleanup = () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    window.clearTimeout(cleanupTimer);
    printWindow.removeEventListener?.("afterprint", cleanup);
    frame.remove();
  };
  printWindow.addEventListener?.("afterprint", cleanup, { once: true });
  void waitForPrintResources(doc).then(() => {
    if (cleanedUp || !frame.isConnected) {
      return;
    }
    cleanupTimer = window.setTimeout(cleanup, PRINT_FRAME_CLEANUP_TIMEOUT_MS);
    try {
      printWindow.focus();
      printWindow.print();
    } catch {
      cleanup();
    }
  });
}
async function waitForPrintResources(doc) {
  const pending = [];
  for (const image of Array.from(doc.images)) {
    pending.push(waitForPrintImage(image));
  }
  for (const stylesheet of Array.from(doc.querySelectorAll("link[rel='stylesheet']"))) {
    pending.push(waitForPrintStylesheet(stylesheet));
  }
  if (doc.fonts?.ready) {
    pending.push(Promise.resolve(doc.fonts.ready).then(() => void 0, () => void 0));
  }
  await settlePrintResources(pending);
  void doc.body.offsetHeight;
  await new Promise((resolve) => window.setTimeout(resolve, 0));
}
function waitForPrintImage(image) {
  if (typeof image.decode === "function") {
    return image.decode().then(() => void 0, () => void 0);
  }
  if (image.complete) {
    return Promise.resolve();
  }
  return waitForPrintElement(image);
}
function waitForPrintStylesheet(stylesheet) {
  try {
    if (stylesheet.sheet) {
      return Promise.resolve();
    }
  } catch {
  }
  return waitForPrintElement(stylesheet);
}
function waitForPrintElement(element) {
  return new Promise((resolve) => {
    const done = () => {
      element.removeEventListener("load", done);
      element.removeEventListener("error", done);
      resolve();
    };
    element.addEventListener("load", done, { once: true });
    element.addEventListener("error", done, { once: true });
  });
}
function settlePrintResources(pending) {
  if (pending.length === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timeout);
      resolve();
    };
    const timeout = window.setTimeout(finish, PRINT_RESOURCE_WAIT_TIMEOUT_MS);
    void Promise.all(pending).then(finish, finish);
  });
}
function copyCanvasContent(sourceRoot, targetRoot) {
  const sourceCanvases = [...sourceRoot.querySelectorAll("canvas")];
  const targetCanvases = [...targetRoot.querySelectorAll("canvas")];
  sourceCanvases.forEach((sourceCanvas, index) => {
    const targetCanvas = targetCanvases[index];
    if (!targetCanvas) {
      return;
    }
    const image = document.createElement("img");
    image.className = targetCanvas.className;
    image.alt = "Canvas preview page";
    try {
      image.src = sourceCanvas.toDataURL("image/png");
    } catch {
      return;
    }
    image.width = sourceCanvas.width;
    image.height = sourceCanvas.height;
    targetCanvas.replaceWith(image);
  });
}
function downloadFile(file) {
  const url = createObjectUrl(file);
  const isExternal = Boolean(file.url);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.rel = "noopener";
  link.hidden = true;
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    revokeObjectUrl(url, isExternal);
  }, 0);
}
async function findPlugin(plugins, file) {
  for (const plugin of plugins) {
    if (await plugin.match(file)) {
      return plugin;
    }
  }
  return fallbackPlugin();
}

// src/support.ts
async function isPreviewSupported(source, plugins, options = {}) {
  const file = await normalizeFile(source, options.fileName, options.mimeType);
  for (const plugin of plugins) {
    if (await plugin.match(file)) {
      return plugin.name !== "fallback";
    }
  }
  return false;
}

// src/plugins/utils.ts
async function readArrayBuffer(file) {
  if (file.source instanceof ArrayBuffer) {
    return file.source;
  }
  if (file.blob) {
    return file.blob.arrayBuffer();
  }
  if (typeof file.source === "string") {
    const response = await fetch(file.source);
    if (!response.ok) {
      throw new Error(`Failed to fetch file: ${response.status}`);
    }
    return response.arrayBuffer();
  }
  throw new Error("Unsupported file source.");
}
async function readTextFile(file) {
  const decode = (buffer) => decodeTextBuffer(buffer);
  if (typeof file.source === "string") {
    const response = await fetch(file.source);
    if (!response.ok) {
      throw new Error(`Failed to fetch text file: ${response.status}`);
    }
    return decode(await response.arrayBuffer());
  }
  if (file.blob) {
    return decode(await file.blob.arrayBuffer());
  }
  if (file.source instanceof ArrayBuffer) {
    return decode(file.source);
  }
  return String(file.source);
}
function createPanel(className = "") {
  const panel = document.createElement("div");
  panel.className = `ofv-panel ${className}`.trim();
  return panel;
}
function goToRenderedPage(root, selector, page, scroller) {
  const pages = Array.from(root.querySelectorAll(selector));
  if (pages.length === 0) {
    return false;
  }
  const rounded = Math.round(page);
  const pageNumber = Math.min(pages.length, Math.max(1, Number.isFinite(rounded) ? rounded : 1));
  const target = pages[pageNumber - 1];
  const targetTop = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const top = Math.max(0, targetTop - 16);
  if (typeof scroller.scrollTo === "function") {
    scroller.scrollTo({ top, behavior: "smooth" });
  } else {
    scroller.scrollTop = top;
  }
  return true;
}
function getInitialZoom(ctx, min = 0.1, max = 8) {
  return Math.min(max, Math.max(min, ctx.options.zoom));
}
function createSection(title) {
  const section = document.createElement("section");
  section.className = "ofv-section";
  const heading = document.createElement("h3");
  heading.textContent = title;
  section.append(heading);
  return section;
}
function appendMeta(parent, label, value) {
  const row = document.createElement("div");
  row.className = "ofv-meta-row";
  const key = document.createElement("span");
  key.textContent = label;
  const content = document.createElement("strong");
  content.textContent = String(value);
  row.append(key, content);
  parent.append(row);
}
function decodeTextBuffer(buffer) {
  return decodeTextBytes(new Uint8Array(buffer));
}
function decodeTextBytes(bytes) {
  if (bytes.length >= 3 && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2) {
    if (bytes[0] === 255 && bytes[1] === 254) {
      return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    }
    if (bytes[0] === 254 && bytes[1] === 255) {
      return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeWithFallback(bytes, "gb18030") || decodeWithFallback(bytes, "gbk") || new TextDecoder("utf-8").decode(bytes);
  }
}
function decodeWithFallback(bytes, encoding) {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    return void 0;
  }
}
function resolveFormat(file, mimeMap) {
  return file.extension || mimeMap[file.mimeType] || "";
}

// src/plugins/image.ts
var imageExtensions = /* @__PURE__ */ new Set([
  "jpg",
  "jpeg",
  "jfif",
  "pjpe",
  "pjpeg",
  "png",
  "gif",
  "webp",
  "avif",
  "jxl",
  "svg",
  "bmp",
  "ico",
  "cur",
  "tif",
  "tiff",
  "apng",
  "heic",
  "heif"
]);
var nonRasterImageExtensions = /* @__PURE__ */ new Set(["dxf"]);
var nonRasterImageMimeTypes = /* @__PURE__ */ new Set(["image/vnd.dxf", "image/vnd.adobe.photoshop"]);
var heicMimeTypes = /* @__PURE__ */ new Set(["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"]);
function imagePlugin() {
  return {
    name: "image",
    match(file) {
      if (nonRasterImageExtensions.has(file.extension) || nonRasterImageMimeTypes.has(file.mimeType)) {
        return false;
      }
      return file.mimeType.startsWith("image/") || imageExtensions.has(file.extension);
    },
    async render(ctx) {
      const ext = ctx.file.extension.toLowerCase();
      const isHeic = ext === "heic" || ext === "heif" || heicMimeTypes.has(ctx.file.mimeType.toLowerCase());
      const isTiff = ext === "tif" || ext === "tiff" || ctx.file.mimeType.toLowerCase() === "image/tiff";
      const sourceBytesPromise = readImageBytes(ctx.file);
      let url = "";
      let convertedBlob = null;
      let isExternal = Boolean(ctx.file.url);
      let tiffSource = null;
      if (isTiff) {
        ctx.setLoading(true);
        try {
          const bytes = await sourceBytesPromise;
          tiffSource = await createTiffPreview(bytes, ctx.file.name);
        } catch (err) {
          console.error("TIFF image conversion failed:", err);
          url = createObjectUrl(ctx.file);
        } finally {
          ctx.setLoading(false);
        }
      } else if (isHeic) {
        ctx.setLoading(true);
        try {
          let blob = ctx.file.blob;
          if (!blob && typeof ctx.file.source === "string") {
            const res = await fetch(ctx.file.source);
            if (!res.ok) {
              throw new Error(`Failed to fetch HEIC file: ${res.status}`);
            }
            blob = await res.blob();
          }
          if (!blob) {
            throw new Error("HEIC file source cannot be resolved to a Blob.");
          }
          const heic2anyModule = await import("heic2any");
          const heic2any = heic2anyModule.default || heic2anyModule;
          const converted = await heic2any({
            blob,
            toType: "image/jpeg",
            quality: 0.8
          });
          convertedBlob = Array.isArray(converted) ? converted[0] : converted;
          url = URL.createObjectURL(convertedBlob);
          isExternal = false;
        } catch (err) {
          console.error("HEIC image conversion failed:", err);
          url = createObjectUrl(ctx.file);
          isExternal = Boolean(ctx.file.url);
        } finally {
          ctx.setLoading(false);
        }
      } else {
        url = createObjectUrl(ctx.file);
      }
      const wrapper = document.createElement("div");
      wrapper.className = "ofv-image-viewer";
      const showInlineControls = !ctx.options.toolbar;
      const controls = document.createElement("div");
      controls.className = "ofv-image-controls";
      const stage = document.createElement("div");
      stage.className = "ofv-image-stage";
      const infoBar = createImageInfoBar(await sourceBytesPromise, ext, ctx.file.mimeType, ctx.file.name);
      infoBar.hidden = true;
      infoBar.setAttribute("aria-hidden", "true");
      infoBar.style.display = "none";
      const image = document.createElement("img");
      image.className = "ofv-media ofv-image-content";
      image.alt = ctx.file.name;
      image.draggable = false;
      image.style.objectFit = objectFit(ctx.options.fit);
      if (url) {
        image.src = url;
      }
      const visual = tiffSource || image;
      if (tiffSource) {
        tiffSource.classList.add("ofv-image-content");
        if (tiffSource.classList.contains("ofv-tiff-pages")) {
          stage.classList.add("ofv-image-stage-pages");
        }
      }
      const visualBox = document.createElement("div");
      visualBox.className = "ofv-image-scrollbox";
      let scale = getInitialZoom(ctx);
      let rotation = 0;
      let offsetX = 0;
      let offsetY = 0;
      let dragging = false;
      let dragStartX = 0;
      let dragStartY = 0;
      let startOffsetX = 0;
      let startOffsetY = 0;
      let activePointerId = null;
      let previewAvailable = true;
      const zoomLabel = document.createElement("span");
      zoomLabel.className = "ofv-image-zoom";
      let measuredBase = null;
      const invalidateBaseSize = () => {
        measuredBase = null;
        visual.style.removeProperty("width");
        visual.style.removeProperty("height");
        visualBox.style.removeProperty("width");
        visualBox.style.removeProperty("height");
      };
      const updateScrollBox = () => {
        if (visual.classList.contains("ofv-tiff-pages")) {
          visualBox.style.removeProperty("width");
          visualBox.style.removeProperty("height");
          return;
        }
        if (!measuredBase) {
          visual.style.removeProperty("width");
          visual.style.removeProperty("height");
          visualBox.style.removeProperty("width");
          visualBox.style.removeProperty("height");
          const width = visual.offsetWidth || visual.getBoundingClientRect().width || visual.naturalWidth || 0;
          const height = visual.offsetHeight || visual.getBoundingClientRect().height || visual.naturalHeight || 0;
          if (width <= 0 || height <= 0) {
            return;
          }
          measuredBase = { width, height };
          visual.style.width = `${width}px`;
          visual.style.height = `${height}px`;
        }
        const sideways = Math.abs(rotation % 180) === 90;
        const boxWidth = sideways ? measuredBase.height : measuredBase.width;
        const boxHeight = sideways ? measuredBase.width : measuredBase.height;
        visualBox.style.width = `${Math.ceil(boxWidth * scale)}px`;
        visualBox.style.height = `${Math.ceil(boxHeight * scale)}px`;
      };
      const updateTransform = () => {
        updateScrollBox();
        visual.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale}) rotate(${rotation}deg)`;
        zoomLabel.textContent = `${Math.round(scale * 100)}%`;
        ctx.toolbar?.setZoom(previewAvailable ? scale : void 0);
      };
      const showImageFallback = () => {
        previewAvailable = false;
        ctx.toolbar?.setZoom(void 0);
        infoBar.hidden = false;
        infoBar.removeAttribute("aria-hidden");
        infoBar.style.removeProperty("display");
        stage.replaceChildren(createImageFallback(ctx.file.name, url, ctx.options.messages));
        ctx.toolbar?.refreshCommandSupport();
      };
      const setScale = (nextScale) => {
        scale = Math.min(8, Math.max(0.1, nextScale));
        updateTransform();
      };
      const reset = () => {
        scale = 1;
        rotation = 0;
        offsetX = 0;
        offsetY = 0;
        updateTransform();
      };
      const addButton = (label, title, action) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.title = title;
        button.setAttribute("aria-label", title);
        button.addEventListener("click", action);
        controls.append(button);
        return () => button.removeEventListener("click", action);
      };
      const disposers = showInlineControls ? [
        addButton("-", ctx.options.messages.imageZoomOut, () => setScale(scale - 0.25)),
        addButton("+", ctx.options.messages.imageZoomIn, () => setScale(scale + 0.25)),
        addButton(ctx.options.messages.imageRotate, ctx.options.messages.imageRotate, () => {
          rotation += 90;
          updateTransform();
        }),
        addButton(ctx.options.messages.imageReset, ctx.options.messages.imageReset, reset)
      ] : [];
      if (showInlineControls) {
        controls.append(zoomLabel);
      }
      const onPointerDown = (event) => {
        if (event.button !== 0) {
          return;
        }
        if (activePointerId !== null && activePointerId !== event.pointerId) {
          finishDrag(activePointerId);
        }
        dragging = true;
        activePointerId = event.pointerId;
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        startOffsetX = offsetX;
        startOffsetY = offsetY;
        stage.classList.add("is-dragging");
        try {
          stage.setPointerCapture(event.pointerId);
        } catch {
        }
      };
      const onPointerMove = (event) => {
        if (!dragging || event.pointerId !== activePointerId) {
          return;
        }
        offsetX = startOffsetX + event.clientX - dragStartX;
        offsetY = startOffsetY + event.clientY - dragStartY;
        updateTransform();
      };
      const finishDrag = (pointerId) => {
        const captureId = pointerId ?? activePointerId;
        dragging = false;
        activePointerId = null;
        stage.classList.remove("is-dragging");
        if (captureId !== null && captureId !== void 0) {
          try {
            if (stage.hasPointerCapture(captureId)) {
              stage.releasePointerCapture(captureId);
            }
          } catch {
          }
        }
      };
      const onPointerUp = (event) => {
        if (event.pointerId === activePointerId) {
          finishDrag(event.pointerId);
        }
      };
      const onLostPointerCapture = (event) => {
        if (event.pointerId === activePointerId) {
          finishDrag(null);
        }
      };
      const onPointerLeave = (event) => {
        if (event.pointerId === activePointerId && event.buttons === 0) {
          finishDrag(event.pointerId);
        }
      };
      const onWindowBlur = () => {
        finishDrag();
      };
      const onWheel = (event) => {
        if (!event.ctrlKey && !event.metaKey) {
          return;
        }
        event.preventDefault();
        setScale(scale + (event.deltaY > 0 ? -0.1 : 0.1));
      };
      stage.addEventListener("pointerdown", onPointerDown);
      stage.addEventListener("pointermove", onPointerMove);
      stage.addEventListener("pointerup", onPointerUp);
      stage.addEventListener("pointercancel", onPointerUp);
      stage.addEventListener("lostpointercapture", onLostPointerCapture);
      stage.addEventListener("pointerleave", onPointerLeave);
      stage.addEventListener("wheel", onWheel, { passive: false });
      const onImageLoad = () => {
        invalidateBaseSize();
        updateScrollBox();
      };
      if (!tiffSource) {
        image.addEventListener("error", showImageFallback);
        image.addEventListener("load", onImageLoad);
      }
      window.addEventListener("blur", onWindowBlur);
      visualBox.append(visual);
      stage.append(visualBox);
      wrapper.append(...showInlineControls ? [controls, stage, infoBar] : [stage, infoBar]);
      ctx.viewport.append(wrapper);
      updateTransform();
      return {
        goToPage(page) {
          return goToRenderedPage(stage, ".ofv-tiff-page", page, stage);
        },
        canCommand(command) {
          return previewAvailable && (command === "zoom-in" || command === "zoom-out" || command === "zoom-reset" || command === "rotate-right" || command === "rotate-left");
        },
        command(command) {
          if (!previewAvailable) {
            return false;
          }
          if (command === "zoom-in") {
            setScale(scale + 0.25);
            return true;
          }
          if (command === "zoom-out") {
            setScale(scale - 0.25);
            return true;
          }
          if (command === "zoom-reset") {
            reset();
            return true;
          }
          if (command === "rotate-right") {
            rotation += 90;
            updateTransform();
            return true;
          }
          if (command === "rotate-left") {
            rotation -= 90;
            updateTransform();
            return true;
          }
          return false;
        },
        resize(size) {
          visual.style.maxWidth = `${size.width}px`;
          if (visual.classList.contains("ofv-tiff-pages")) {
            visual.style.removeProperty("max-height");
          } else {
            visual.style.maxHeight = `${Math.max(0, size.height - controls.offsetHeight)}px`;
          }
          invalidateBaseSize();
          updateScrollBox();
        },
        destroy() {
          ctx.toolbar?.setZoom(void 0);
          for (const dispose of disposers) {
            dispose();
          }
          stage.removeEventListener("pointerdown", onPointerDown);
          stage.removeEventListener("pointermove", onPointerMove);
          stage.removeEventListener("pointerup", onPointerUp);
          stage.removeEventListener("pointercancel", onPointerUp);
          stage.removeEventListener("lostpointercapture", onLostPointerCapture);
          stage.removeEventListener("pointerleave", onPointerLeave);
          stage.removeEventListener("wheel", onWheel);
          image.removeEventListener("error", showImageFallback);
          image.removeEventListener("load", onImageLoad);
          window.removeEventListener("blur", onWindowBlur);
          finishDrag();
          wrapper.remove();
          if (convertedBlob) {
            URL.revokeObjectURL(url);
          } else if (url) {
            revokeObjectUrl(url, isExternal);
          }
        }
      };
    }
  };
}
async function createTiffPreview(bytes, fileName) {
  if (bytes.byteLength === 0) {
    throw new Error("\u65E0\u6CD5\u8BFB\u53D6 TIFF \u6587\u4EF6\u5185\u5BB9\u3002");
  }
  const UTIF = await import("utif");
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const ifds = UTIF.decode(buffer);
  const imageIfds = ifds.filter((item) => hasTiffDimensions(item));
  if (imageIfds.length === 0) {
    throw new Error("TIFF \u6587\u4EF6\u6CA1\u6709\u53EF\u89E3\u7801\u7684\u56FE\u50CF\u76EE\u5F55\u3002");
  }
  const pages = imageIfds.map((ifd, index) => createTiffPage(UTIF, buffer, ifd, index, imageIfds.length, fileName));
  if (pages.length === 1) {
    return pages[0].canvas;
  }
  const container = document.createElement("div");
  container.className = "ofv-tiff-pages";
  container.setAttribute("role", "group");
  container.setAttribute("aria-label", `${fileName}\uFF0C\u5171 ${pages.length} \u9875`);
  for (const page of pages) {
    const figure = document.createElement("figure");
    figure.className = "ofv-tiff-page";
    const caption = document.createElement("figcaption");
    caption.textContent = `\u7B2C ${page.index + 1} / ${pages.length} \u9875 \xB7 ${page.width} x ${page.height}px`;
    figure.append(page.canvas, caption);
    container.append(figure);
  }
  return container;
}
function createTiffPage(UTIF, buffer, ifd, index, total, fileName) {
  UTIF.decodeImage(buffer, ifd);
  const rgba = UTIF.toRGBA8(ifd);
  const { width, height } = getTiffDimensions(ifd);
  if (!width || !height || rgba.length < width * height * 4) {
    throw new Error("TIFF \u56FE\u50CF\u50CF\u7D20\u6570\u636E\u4E0D\u5B8C\u6574\u3002");
  }
  const canvas = document.createElement("canvas");
  canvas.className = "ofv-tiff-canvas";
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", total > 1 ? `${fileName} \u7B2C ${index + 1} \u9875` : fileName);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301 Canvas 2D\uFF0C\u65E0\u6CD5\u5C55\u793A TIFF\u3002");
  }
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return { canvas, width, height, index };
}
function hasTiffDimensions(ifd) {
  const { width, height } = getTiffDimensions(ifd);
  return width > 0 && height > 0;
}
function getTiffDimensions(ifd) {
  return {
    width: Number(ifd.width || ifd.t256 || 0),
    height: Number(ifd.height || ifd.t257 || 0)
  };
}
function createImageFallback(fileName, url, messages) {
  const fallback = document.createElement("div");
  fallback.className = "ofv-fallback";
  const title = document.createElement("strong");
  title.textContent = messages.imagePreviewFailedTitle;
  const meta = document.createElement("span");
  meta.textContent = messages.imagePreviewFailedMessage;
  const download = document.createElement("a");
  download.href = url;
  download.download = fileName;
  download.textContent = messages.imageDownload;
  fallback.append(title, meta, download);
  return fallback;
}
async function readImageBytes(file) {
  if (file.blob) {
    return new Uint8Array(await file.blob.arrayBuffer().catch(() => new ArrayBuffer(0)));
  }
  const url = file.url || (typeof file.source === "string" ? file.source : "");
  if (!url) {
    return new Uint8Array();
  }
  try {
    const response = await fetch(url);
    if (!response.ok) {
      return new Uint8Array();
    }
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return new Uint8Array();
  }
}
function createImageInfoBar(bytes, extension, mimeType, fileName) {
  const info = parseImageInfo(bytes, extension, mimeType, fileName);
  const bar = document.createElement("div");
  bar.className = "ofv-image-info";
  appendImageInfo(bar, "\u683C\u5F0F", info.format);
  if (info.width && info.height) {
    appendImageInfo(bar, "\u5C3A\u5BF8", `${info.width} x ${info.height}px`);
  }
  if (info.bitDepth) {
    appendImageInfo(bar, "\u4F4D\u6DF1", info.bitDepth);
  }
  if (info.color) {
    appendImageInfo(bar, "\u989C\u8272", info.color);
  }
  if (info.frames !== void 0) {
    appendImageInfo(bar, "\u5E27", String(info.frames));
  }
  if (info.count !== void 0) {
    appendImageInfo(bar, "\u56FE\u50CF", String(info.count));
  }
  if (info.note) {
    appendImageInfo(bar, "\u8BF4\u660E", info.note);
  }
  return bar;
}
function appendImageInfo(parent, label, value) {
  const row = document.createElement("span");
  row.className = "ofv-image-info-item";
  const key = document.createElement("span");
  key.textContent = label;
  const content = document.createElement("strong");
  content.textContent = value;
  row.append(key, content);
  parent.append(row);
}
function parseImageInfo(bytes, extension, mimeType, fileName) {
  const fallbackFormat = (extension || mimeType || fileName.split(".").pop() || "image").toUpperCase();
  if (bytes.length === 0) {
    return { format: fallbackFormat, note: "\u65E0\u6CD5\u8BFB\u53D6\u672C\u5730\u5934\u4FE1\u606F" };
  }
  return parsePngInfo(bytes) || parseJpegInfo(bytes) || parseGifInfo(bytes) || parseWebpInfo(bytes) || parseAvifInfo(bytes) || parseBmpInfo(bytes) || parseIcoInfo(bytes) || parseTiffInfo(bytes) || parseSvgInfo(bytes) || { format: fallbackFormat, note: "\u6682\u672A\u8BC6\u522B\u56FE\u7247\u5934\u7ED3\u6784" };
}
function parsePngInfo(bytes) {
  if (bytes.length < 33 || !bytesMatch(bytes, 0, [137, 80, 78, 71, 13, 10, 26, 10])) {
    return null;
  }
  const view = dataView(bytes);
  const frames = countPngChunks(bytes, "fcTL");
  return {
    format: frames > 0 ? "APNG" : "PNG",
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
    bitDepth: `${bytes[24]} bit`,
    color: pngColorType(bytes[25]),
    frames: frames > 0 ? frames : void 0
  };
}
function parseJpegInfo(bytes) {
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) {
    return null;
  }
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 255) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1];
    offset += 2;
    while (bytes[offset] === 255) {
      offset++;
    }
    if (marker === 217 || marker === 218) {
      break;
    }
    if (offset + 2 > bytes.length) {
      break;
    }
    const length = bytes[offset] << 8 | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) {
      break;
    }
    if (marker >= 192 && marker <= 195 || marker >= 197 && marker <= 199 || marker >= 201 && marker <= 203 || marker >= 205 && marker <= 207) {
      return {
        format: "JPEG",
        width: bytes[offset + 5] << 8 | bytes[offset + 6],
        height: bytes[offset + 3] << 8 | bytes[offset + 4],
        bitDepth: `${bytes[offset + 2]} bit`,
        color: `${bytes[offset + 7]} component`
      };
    }
    offset += length;
  }
  return { format: "JPEG", note: "\u672A\u5728\u5934\u90E8\u626B\u63CF\u5230 SOF \u5C3A\u5BF8\u6BB5" };
}
function parseGifInfo(bytes) {
  const header = asciiAt(bytes, 0, 6);
  if (header !== "GIF87a" && header !== "GIF89a") {
    return null;
  }
  const packed = bytes[10] || 0;
  return {
    format: header,
    width: readUint16Le(bytes, 6),
    height: readUint16Le(bytes, 8),
    bitDepth: `${(packed & 7) + 1} bit`,
    color: packed & 128 ? "Global color table" : "No global color table",
    frames: countGifFrames(bytes)
  };
}
function parseWebpInfo(bytes) {
  if (bytes.length < 16 || asciiAt(bytes, 0, 4) !== "RIFF" || asciiAt(bytes, 8, 4) !== "WEBP") {
    return null;
  }
  const chunk = asciiAt(bytes, 12, 4);
  if (chunk === "VP8X" && bytes.length >= 30) {
    const flags = bytes[20];
    return {
      format: "WebP",
      width: 1 + readUint24Le(bytes, 24),
      height: 1 + readUint24Le(bytes, 27),
      frames: (flags & 2) !== 0 ? countWebpAnimationFrames(bytes) : void 0,
      color: (flags & 16) !== 0 ? "Alpha" : void 0
    };
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    const start = 20;
    if (bytes[start + 3] === 157 && bytes[start + 4] === 1 && bytes[start + 5] === 42) {
      return {
        format: "WebP",
        width: readUint16Le(bytes, start + 6) & 16383,
        height: readUint16Le(bytes, start + 8) & 16383
      };
    }
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    return {
      format: "WebP",
      width: 1 + ((b1 & 63) << 8 | b0),
      height: 1 + ((b3 & 15) << 10 | b2 << 2 | (b1 & 192) >> 6),
      color: "Lossless"
    };
  }
  return { format: "WebP", note: `\u672A\u77E5 ${chunk || "chunk"} \u5934` };
}
function parseAvifInfo(bytes) {
  const boxes = collectBmffBoxes(bytes, 0, bytes.length);
  const ftyp = boxes.find((box) => box.type === "ftyp");
  if (!ftyp) {
    return null;
  }
  const majorBrand = asciiAt(bytes, ftyp.dataStart, 4);
  const compatibleBrands = asciiAt(bytes, ftyp.dataStart + 8, Math.max(0, ftyp.dataEnd - ftyp.dataStart - 8));
  if (!/\b(avif|avis|mif1|msf1|heic|heix|hevc|hevx)\b/.test(`${majorBrand} ${compatibleBrands}`)) {
    return null;
  }
  const ispe = findBmffBox(bytes, boxes, "ispe");
  return {
    format: majorBrand === "avis" || compatibleBrands.includes("avis") ? "AVIF Sequence" : majorBrand.startsWith("hei") ? "HEIF" : "AVIF",
    width: ispe && ispe.dataStart + 12 <= ispe.dataEnd ? readUint32Be(bytes, ispe.dataStart + 4) : void 0,
    height: ispe && ispe.dataStart + 12 <= ispe.dataEnd ? readUint32Be(bytes, ispe.dataStart + 8) : void 0,
    note: `brand ${majorBrand}${compatibleBrands.trim() ? ` \xB7 ${formatBmffBrands(compatibleBrands)}` : ""}`
  };
}
function collectBmffBoxes(bytes, start, end) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end && boxes.length < 512) {
    let size = readUint32Be(bytes, offset);
    const type = asciiAt(bytes, offset + 4, 4);
    let headerSize = 8;
    if (!/^[A-Za-z0-9 _-]{4}$/.test(type)) {
      break;
    }
    if (size === 1 && offset + 16 <= end) {
      const high = readUint32Be(bytes, offset + 8);
      const low = readUint32Be(bytes, offset + 12);
      size = high > 0 ? end - offset : low;
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize || offset + size > end) {
      break;
    }
    boxes.push({
      type,
      start: offset,
      dataStart: offset + headerSize,
      dataEnd: offset + size,
      end: offset + size
    });
    offset += size;
  }
  return boxes;
}
function findBmffBox(bytes, boxes, type) {
  for (const box of boxes) {
    if (box.type === type) {
      return box;
    }
    if (["meta", "iprp", "ipco", "moov", "trak", "mdia", "minf", "stbl"].includes(box.type)) {
      const childStart = box.type === "meta" ? box.dataStart + 4 : box.dataStart;
      const found = findBmffBox(bytes, collectBmffBoxes(bytes, childStart, box.dataEnd), type);
      if (found) {
        return found;
      }
    }
  }
  return void 0;
}
function formatBmffBrands(value) {
  const brands = value.match(/.{1,4}/g)?.map((brand) => brand.trim()).filter(Boolean) || [];
  return brands.slice(0, 6).join(", ");
}
function parseBmpInfo(bytes) {
  if (bytes.length < 30 || asciiAt(bytes, 0, 2) !== "BM") {
    return null;
  }
  const dibSize = readUint32Le(bytes, 14);
  if (dibSize < 12) {
    return { format: "BMP", note: "DIB header \u592A\u77ED" };
  }
  if (dibSize === 12 && bytes.length >= 26) {
    return {
      format: "BMP",
      width: readUint16Le(bytes, 18),
      height: readUint16Le(bytes, 20),
      bitDepth: `${readUint16Le(bytes, 24)} bit`
    };
  }
  return {
    format: "BMP",
    width: readInt32Le(bytes, 18),
    height: Math.abs(readInt32Le(bytes, 22)),
    bitDepth: `${readUint16Le(bytes, 28)} bit`
  };
}
function parseIcoInfo(bytes) {
  if (bytes.length < 6 || readUint16Le(bytes, 0) !== 0 || ![1, 2].includes(readUint16Le(bytes, 2))) {
    return null;
  }
  const count = readUint16Le(bytes, 4);
  if (count < 1 || bytes.length < 6 + count * 16) {
    return { format: "ICO/CUR", count };
  }
  const width = bytes[6] || 256;
  const height = bytes[7] || 256;
  return {
    format: readUint16Le(bytes, 2) === 1 ? "ICO" : "CUR",
    width,
    height,
    bitDepth: `${readUint16Le(bytes, 12)} bit`,
    count
  };
}
function parseSvgInfo(bytes) {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, Math.min(bytes.length, 8192)));
  if (!/<svg[\s>]/i.test(text)) {
    return null;
  }
  const tag = text.match(/<svg\b[^>]*>/i)?.[0] || "";
  const width = numberAttribute(tag, "width");
  const height = numberAttribute(tag, "height");
  const viewBox = tag.match(/\bviewBox=["']([^"']+)["']/i)?.[1]?.trim();
  const viewBoxParts = viewBox?.split(/[\s,]+/).map(Number).filter(Number.isFinite);
  return {
    format: "SVG",
    width: width || (viewBoxParts?.length === 4 ? viewBoxParts[2] : void 0),
    height: height || (viewBoxParts?.length === 4 ? viewBoxParts[3] : void 0),
    note: viewBox ? `viewBox ${viewBox}` : void 0
  };
}
function parseTiffInfo(bytes) {
  if (bytes.length < 8) {
    return null;
  }
  const littleEndian = asciiAt(bytes, 0, 2) === "II";
  const bigEndian = asciiAt(bytes, 0, 2) === "MM";
  if (!littleEndian && !bigEndian) {
    return null;
  }
  const magic = readTiffUint16(bytes, 2, littleEndian);
  if (magic !== 42 && magic !== 43) {
    return null;
  }
  const ifdOffset = magic === 43 ? readTiffUint64AsNumber(bytes, 8, littleEndian) : readTiffUint32(bytes, 4, littleEndian);
  if (!Number.isFinite(ifdOffset) || ifdOffset + 2 > bytes.length) {
    return { format: magic === 43 ? "BigTIFF" : "TIFF", note: "IFD \u504F\u79FB\u8D85\u51FA\u6587\u4EF6\u8303\u56F4" };
  }
  const count = magic === 43 ? readTiffUint64AsNumber(bytes, ifdOffset, littleEndian) : readTiffUint16(bytes, ifdOffset, littleEndian);
  const imageCount = countTiffIfds(bytes, ifdOffset, magic === 43, littleEndian);
  const entrySize = magic === 43 ? 20 : 12;
  const entriesStart = ifdOffset + (magic === 43 ? 8 : 2);
  let width;
  let height;
  let bitDepth;
  let compression;
  for (let index = 0; index < Math.min(count, 256); index++) {
    const offset = entriesStart + index * entrySize;
    if (offset + entrySize > bytes.length) {
      break;
    }
    const tag = readTiffUint16(bytes, offset, littleEndian);
    const type = readTiffUint16(bytes, offset + 2, littleEndian);
    const valueOffset = magic === 43 ? offset + 12 : offset + 8;
    const value = readTiffInlineValue(bytes, valueOffset, type, littleEndian);
    if (tag === 256) width = value;
    if (tag === 257) height = value;
    if (tag === 258) bitDepth = value;
    if (tag === 259) compression = value;
  }
  return {
    format: magic === 43 ? "BigTIFF" : "TIFF",
    width,
    height,
    bitDepth: bitDepth ? `${bitDepth} bit` : void 0,
    color: compression ? tiffCompressionName(compression) : void 0,
    count: imageCount || void 0
  };
}
function countTiffIfds(bytes, firstOffset, bigTiff, littleEndian) {
  const seen = /* @__PURE__ */ new Set();
  let offset = firstOffset;
  let count = 0;
  while (Number.isFinite(offset) && offset > 0 && offset < bytes.length && !seen.has(offset) && count < 512) {
    seen.add(offset);
    const entryCount = bigTiff ? readTiffUint64AsNumber(bytes, offset, littleEndian) : readTiffUint16(bytes, offset, littleEndian);
    const entrySize = bigTiff ? 20 : 12;
    const nextOffsetPosition = offset + (bigTiff ? 8 : 2) + entryCount * entrySize;
    if (!Number.isFinite(entryCount) || nextOffsetPosition + (bigTiff ? 8 : 4) > bytes.length) {
      break;
    }
    count++;
    offset = bigTiff ? readTiffUint64AsNumber(bytes, nextOffsetPosition, littleEndian) : readTiffUint32(bytes, nextOffsetPosition, littleEndian);
  }
  return count;
}
function readTiffInlineValue(bytes, offset, type, littleEndian) {
  if (offset + 4 > bytes.length) {
    return void 0;
  }
  if (type === 3) {
    return readTiffUint16(bytes, offset, littleEndian);
  }
  if (type === 4 || type === 13) {
    return readTiffUint32(bytes, offset, littleEndian);
  }
  return readTiffUint16(bytes, offset, littleEndian);
}
function tiffCompressionName(value) {
  const names = {
    1: "Uncompressed",
    3: "CCITT Group 3",
    4: "CCITT Group 4",
    5: "LZW",
    6: "Old JPEG",
    7: "JPEG",
    8: "Deflate",
    32773: "PackBits"
  };
  return names[value] || `Compression ${value}`;
}
function countPngChunks(bytes, chunkType) {
  let offset = 8;
  let count = 0;
  while (offset + 12 <= bytes.length) {
    const length = readUint32Be(bytes, offset);
    const type = asciiAt(bytes, offset + 4, 4);
    if (type === chunkType) {
      count++;
    }
    offset += 12 + length;
  }
  return count;
}
function countGifFrames(bytes) {
  let count = 0;
  for (let index = 13; index < bytes.length; index++) {
    if (bytes[index] === 44) {
      count++;
    }
  }
  return count || 1;
}
function countWebpAnimationFrames(bytes) {
  let count = 0;
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const type = asciiAt(bytes, offset, 4);
    const size = readUint32Le(bytes, offset + 4);
    if (type === "ANMF") {
      count++;
    }
    offset += 8 + size + size % 2;
  }
  return count || 1;
}
function pngColorType(value) {
  const colors = {
    0: "Grayscale",
    2: "Truecolor",
    3: "Indexed color",
    4: "Grayscale + alpha",
    6: "Truecolor + alpha"
  };
  return colors[value] || `Unknown (${value})`;
}
function numberAttribute(tag, name) {
  const value = tag.match(new RegExp(`\\b${name}=["']([0-9.]+)`, "i"))?.[1];
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : void 0;
}
function bytesMatch(bytes, offset, expected) {
  return expected.every((byte, index) => bytes[offset + index] === byte);
}
function dataView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function asciiAt(bytes, offset, length) {
  if (offset < 0 || offset + length > bytes.length) {
    return "";
  }
  return new TextDecoder("ascii").decode(bytes.slice(offset, offset + length));
}
function readUint16Le(bytes, offset) {
  return dataView(bytes).getUint16(offset, true);
}
function readUint24Le(bytes, offset) {
  return bytes[offset] | bytes[offset + 1] << 8 | bytes[offset + 2] << 16;
}
function readUint32Le(bytes, offset) {
  return dataView(bytes).getUint32(offset, true);
}
function readUint32Be(bytes, offset) {
  return dataView(bytes).getUint32(offset, false);
}
function readInt32Le(bytes, offset) {
  return dataView(bytes).getInt32(offset, true);
}
function readTiffUint16(bytes, offset, littleEndian) {
  return dataView(bytes).getUint16(offset, littleEndian);
}
function readTiffUint32(bytes, offset, littleEndian) {
  return dataView(bytes).getUint32(offset, littleEndian);
}
function readTiffUint64AsNumber(bytes, offset, littleEndian) {
  if (offset + 8 > bytes.length) {
    return Number.NaN;
  }
  const view = dataView(bytes);
  const low = view.getUint32(offset + (littleEndian ? 0 : 4), littleEndian);
  const high = view.getUint32(offset + (littleEndian ? 4 : 0), littleEndian);
  return high * 2 ** 32 + low;
}
function objectFit(fit) {
  if (fit === "cover") {
    return "cover";
  }
  if (fit === "actual") {
    return "none";
  }
  if (fit === "scale-down") {
    return "scale-down";
  }
  return "contain";
}

// src/plugins/encrypted.ts
function createEncryptedFallback(file, url, copy = {}) {
  const fallback = document.createElement("div");
  fallback.className = "ofv-fallback ofv-encrypted";
  const title = document.createElement("strong");
  title.textContent = copy.title || "\u6587\u4EF6\u5DF2\u52A0\u5BC6\uFF0C\u65E0\u6CD5\u5728\u7EBF\u9884\u89C8";
  const message = document.createElement("span");
  message.textContent = copy.message || "\u8BF7\u4E0B\u8F7D\u540E\u5728\u672C\u5730\u8F93\u5165\u5BC6\u7801\u6253\u5F00\uFF0C\u6216\u4E0A\u4F20\u89E3\u5BC6\u540E\u7684\u6587\u4EF6\u3002";
  const meta = document.createElement("dl");
  meta.className = "ofv-fallback-meta ofv-encrypted-meta";
  appendEncryptedMeta(meta, "\u6587\u4EF6", file.name || "\u672A\u547D\u540D\u6587\u4EF6");
  appendEncryptedMeta(meta, "\u683C\u5F0F", file.extension ? `.${file.extension}` : file.mimeType || "\u672A\u77E5");
  const download = document.createElement("a");
  download.href = url;
  download.download = file.name;
  download.textContent = copy.action || "\u4E0B\u8F7D\u6587\u4EF6";
  fallback.append(title, message, meta, download);
  return fallback;
}
function isEncryptedError(error) {
  const message = error instanceof Error ? error.message : String(error || "");
  const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
  return /\b(password|encrypted|encrypt|protected|decrypt|permission|加密|密码|受保护)\b/i.test(`${name} ${message}`);
}
function appendEncryptedMeta(parent, label, value) {
  const key = document.createElement("dt");
  key.textContent = label;
  const content = document.createElement("dd");
  content.textContent = value;
  parent.append(key, content);
}

// src/plugins/page-scroll.ts
function capturePageScrollAnchor(scroller, pages) {
  if (scroller.scrollTop <= 0) return void 0;
  const top = scroller.getBoundingClientRect().top + scroller.clientTop;
  for (let index = 0; index < pages.length; index += 1) {
    const rect = pages[index].getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > top) {
      return { index, fraction: (top - rect.top) / rect.height };
    }
  }
  return void 0;
}
function restorePageScrollAnchor(scroller, pages, anchor) {
  if (!anchor) return;
  const page = pages[anchor.index];
  if (!page) return;
  const rect = page.getBoundingClientRect();
  if (rect.height <= 0) return;
  const top = scroller.getBoundingClientRect().top + scroller.clientTop;
  scroller.scrollTop = Math.max(0, scroller.scrollTop + rect.top - top + anchor.fraction * rect.height);
}

// src/plugins/pdf.ts
function multiplyMatrices(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ];
}
function pdfPlugin(options = {}) {
  return {
    name: "pdf",
    match(file) {
      return file.mimeType === "application/pdf" || file.extension === "pdf";
    },
    async render(ctx) {
      const normalizedOptions = normalizePdfOptions(options);
      const url = createObjectUrl(ctx.file);
      const isExternal = Boolean(ctx.file.url);
      return renderPdfDocumentPreview({
        ...normalizedOptions,
        fileName: ctx.file.name,
        fileUrl: url,
        fileSize: ctx.file.size,
        isExternal,
        viewport: ctx.viewport,
        size: ctx.size,
        // A scrolling PDF reader historically defaulted to fit-width. Keep
        // that behavior when the host did not choose a fit mode, while still
        // honoring explicit contain/height/cover/scale-down requests.
        fit: ctx.options.fitWasProvided ? ctx.options.fit : "width",
        zoom: ctx.options.zoom,
        toolbar: ctx.toolbar,
        messages: ctx.options.messages,
        revokeUrlOnDestroy: true
      });
    }
  };
}
async function renderPdfDocumentPreview(options) {
  const useLegacyCompatibility = shouldUseLegacyPdfCompatibility(options.compatibilityMode);
  if (useLegacyCompatibility) {
    installPromiseWithResolversPolyfill();
  }
  const pdf = options.pdfjs || (useLegacyCompatibility ? await import("pdfjs-dist/legacy/build/pdf.mjs") : await import("pdfjs-dist"));
  const messages = { ...defaultMessages["en-US"], ...options.messages };
  configurePdfWorker(pdf, options.workerSrc, options.legacyWorkerSrc, useLegacyCompatibility);
  const viewer = document.createElement("div");
  viewer.className = "ofv-pdf-viewer";
  if (options.title) {
    const title = document.createElement("strong");
    title.className = "ofv-pdf-viewer-title";
    title.textContent = options.title;
    viewer.append(title);
  }
  const summary = document.createElement("div");
  summary.className = "ofv-pdf-summary";
  summary.hidden = true;
  summary.setAttribute("aria-hidden", "true");
  summary.style.display = "none";
  const scroller = document.createElement("div");
  scroller.className = "ofv-pdf ofv-pdf-pages";
  viewer.append(summary, scroller);
  options.viewport.append(viewer);
  const showDocumentFallback = (error) => {
    viewer.remove();
    const fileLike = {
      source: options.fileUrl,
      name: options.fileName,
      extension: options.fileName.includes(".") ? options.fileName.split(".").pop() || "pdf" : "pdf",
      mimeType: "application/pdf",
      size: options.fileSize,
      url: options.fileUrl
    };
    const fallback = isEncryptedError(error) ? createEncryptedFallback(fileLike, options.fileUrl, {
      title: options.encryptedTitle || messages.pdfEncryptedTitle,
      message: options.encryptedMessage || messages.pdfEncryptedMessage,
      action: options.encryptedAction || messages.pdfDownload
    }) : createPdfFallback(
      options.fileName,
      options.fileUrl,
      normalizePdfError(error, messages),
      messages,
      options.fallbackTitle,
      options.webFallbackScripts
    );
    if (!fallback.classList.contains("ofv-pdf-web-fallback")) {
      options.viewport.classList.add("ofv-center");
    }
    options.viewport.append(fallback);
  };
  let documentTask;
  let doc;
  try {
    const pdfData = options.useFetchData ? await loadPdfData(options.fileUrl) : void 0;
    const documentOptions = {
      ...pdfData ? { data: pdfData } : { url: options.fileUrl },
      cMapUrl: options.cMapUrl ?? `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdf.version}/cmaps/`,
      cMapPacked: options.cMapPacked ?? true,
      standardFontDataUrl: options.standardFontDataUrl ?? `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdf.version}/standard_fonts/`,
      ...options.wasmUrl === void 0 ? {} : { wasmUrl: options.wasmUrl },
      useSystemFonts: options.useSystemFonts ?? true,
      disableStream: options.disableStream,
      disableAutoFetch: options.disableAutoFetch,
      disableRange: options.disableRange,
      rangeChunkSize: options.rangeChunkSize
    };
    documentTask = pdf.getDocument(documentOptions);
    doc = await documentTask.promise.catch((error) => {
      showDocumentFallback(error);
      return void 0;
    });
  } catch (error) {
    showDocumentFallback(error);
  }
  if (!doc) {
    return {
      canCommand() {
        return false;
      },
      command() {
        return false;
      },
      resize() {
      },
      destroy() {
        options.viewport.classList.remove("ofv-center");
        destroyPdfResource(documentTask);
        if (options.revokeUrlOnDestroy) {
          revokeObjectUrl(options.fileUrl, Boolean(options.isExternal));
        }
      }
    };
  }
  const pdfDocument = doc;
  const pagesMeta = Array.from({ length: pdfDocument.numPages }, () => ({
    width: 612,
    height: 792,
    rotation: 0,
    resolved: false
  }));
  const pagePromises = Array(pdfDocument.numPages);
  const loadPage = (pageIdx) => {
    const existing = pagePromises[pageIdx];
    if (existing) {
      return existing;
    }
    let promise;
    promise = pdfDocument.getPage(pageIdx + 1).then((page) => {
      const baseViewport = page.getViewport({ scale: 1 });
      pagesMeta[pageIdx] = {
        width: baseViewport.width,
        height: baseViewport.height,
        rotation: getPdfPageRotation(page),
        resolved: true
      };
      return page;
    }).catch((error) => {
      if (pagePromises[pageIdx] === promise) {
        pagePromises[pageIdx] = void 0;
      }
      throw error;
    });
    pagePromises[pageIdx] = promise;
    return promise;
  };
  const pageStates = [];
  let observer = null;
  let printPreparation;
  let layoutVersion = 0;
  let destroyed = false;
  let currentSize = options.size;
  let zoomFactor = getInitialZoom({ options: { zoom: options.zoom ?? 1 } }, 0.25, 4);
  let rotation = 0;
  let currentPage = 1;
  const resolveLayoutWidth = (size) => scroller.clientWidth > 0 ? scroller.clientWidth : size.width;
  const resolveLayoutHeight = (size) => scroller.clientHeight > 0 ? scroller.clientHeight : size.height;
  const goToPage = (page, scroll = true) => {
    currentPage = Math.min(pdfDocument.numPages, Math.max(1, Math.round(page) || 1));
    pageNavigator.setCurrent(currentPage);
    const wrapper = pageStates[currentPage - 1]?.wrapper;
    if (!scroll || !wrapper) {
      return true;
    }
    void renderPage(currentPage - 1, currentSize);
    const top = Math.max(0, wrapper.offsetTop - 16);
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top, behavior: "smooth" });
    } else {
      scroller.scrollTop = top;
    }
    return true;
  };
  const pageNavigator = createPdfPageNavigator(pdfDocument.numPages, messages, (page) => goToPage(page));
  viewer.insertBefore(pageNavigator.element, summary);
  const handleScrollerScroll = () => {
    const scrollerRect = scroller.getBoundingClientRect();
    const targetY = scrollerRect.top + Math.min(Math.max(scroller.clientHeight * 0.25, 40), 180);
    let nearestPage = currentPage;
    let nearestDistance = Number.POSITIVE_INFINITY;
    pageStates.forEach((state, index) => {
      const distance = Math.abs(state.wrapper.getBoundingClientRect().top - targetY);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestPage = index + 1;
      }
    });
    if (nearestPage !== currentPage) {
      currentPage = nearestPage;
      pageNavigator.setCurrent(currentPage);
    }
    if (!observer) {
      const firstPage = Math.max(0, nearestPage - 2);
      const lastPage = Math.min(pdfDocument.numPages - 1, nearestPage);
      for (let pageIdx = firstPage; pageIdx <= lastPage; pageIdx += 1) {
        void renderPage(pageIdx, currentSize);
      }
    }
  };
  scroller.addEventListener("scroll", handleScrollerScroll, { passive: true });
  const updateSummary = () => {
    renderPdfSummary(
      summary,
      pdfDocument.numPages,
      pagesMeta.filter((meta) => meta.resolved),
      options.fit,
      zoomFactor,
      messages
    );
    options.toolbar?.setZoom(zoomFactor);
  };
  const updatePageWrapperDimensions = (wrapper, meta, size) => {
    const rotatedWidth = rotatedPdfWidth(meta, rotation);
    const rotatedHeight = rotatedPdfHeight(meta, rotation);
    const scale = resolvePdfPageScale(
      meta,
      options.fit,
      resolveLayoutWidth(size),
      resolveLayoutHeight(size),
      zoomFactor,
      rotation
    );
    wrapper.style.width = `${Math.floor(rotatedWidth * scale)}px`;
    wrapper.style.height = `${Math.floor(rotatedHeight * scale)}px`;
  };
  const invalidatePageState = (state) => {
    state.renderVersion += 1;
    if (state.renderTask) {
      try {
        state.renderTask.cancel();
      } catch (e) {
      }
      state.renderTask = null;
    }
    state.canvas = null;
    state.rendered = false;
  };
  const clearPage = (pageIdx) => {
    const state = pageStates[pageIdx];
    if (!state || !state.rendered && !state.renderPromise) return;
    invalidatePageState(state);
    if (destroyed || pageStates[pageIdx] !== state) return;
    state.wrapper.replaceChildren();
    state.wrapper.append(
      createPageStatus("ofv-pdf-skeleton", formatPreviewMessage(messages.pdfPageLoading, { page: pageIdx + 1 }))
    );
  };
  const renderPage = async (pageIdx, size) => {
    const state = pageStates[pageIdx];
    if (!state || destroyed) return;
    while (state.renderPromise) {
      await state.renderPromise;
    }
    if (destroyed || pageStates[pageIdx] !== state || state.rendered) return;
    const renderVersion = state.renderVersion + 1;
    state.renderVersion = renderVersion;
    state.rendered = true;
    const isCurrentRender = () => !destroyed && pageStates[pageIdx] === state && state.renderVersion === renderVersion;
    const renderPromise = (async () => {
      try {
        const page = await loadPage(pageIdx);
        if (!isCurrentRender()) return;
        const meta = pagesMeta[pageIdx];
        const wrappers = pageStates.map((state2) => state2.wrapper);
        const scrollAnchor = capturePageScrollAnchor(scroller, wrappers);
        const previousHeight = state.wrapper.style.height;
        updatePageWrapperDimensions(state.wrapper, meta, size);
        if (scrollAnchor && pageIdx <= scrollAnchor.index && state.wrapper.style.height !== previousHeight) {
          restorePageScrollAnchor(scroller, wrappers, scrollAnchor);
        }
        updateSummary();
        const scale = resolvePdfPageScale(
          meta,
          options.fit,
          resolveLayoutWidth(size),
          resolveLayoutHeight(size),
          zoomFactor,
          rotation
        );
        const viewport = page.getViewport({ scale, rotation: getPdfRenderRotation(meta, rotation) });
        const outputScale = getPdfOutputScale();
        const cssWidth = Math.floor(viewport.width);
        const cssHeight = Math.floor(viewport.height);
        const canvas = document.createElement("canvas");
        canvas.className = "ofv-pdf-page";
        canvas.width = Math.floor(cssWidth * outputScale);
        canvas.height = Math.floor(cssHeight * outputScale);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        const context = canvas.getContext("2d");
        if (!context) {
          throw new Error("Canvas 2D context is not available.");
        }
        if (!isCurrentRender()) return;
        state.wrapper.replaceChildren(canvas);
        state.canvas = canvas;
        const renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: outputScale === 1 ? void 0 : [outputScale, 0, 0, outputScale, 0, 0]
        });
        state.renderTask = renderTask;
        await renderTask.promise;
        if (state.renderTask === renderTask) {
          state.renderTask = null;
        }
        if (!isCurrentRender()) return;
        const textContent = await page.getTextContent();
        if (!isCurrentRender()) return;
        const textLayer = document.createElement("div");
        textLayer.className = "ofv-pdf-text-layer";
        textLayer.style.width = `${cssWidth}px`;
        textLayer.style.height = `${cssHeight}px`;
        state.wrapper.appendChild(textLayer);
        for (const item of textContent.items) {
          if (!("str" in item)) continue;
          const str = item.str;
          if (!str.trim()) continue;
          const tx = multiplyMatrices(viewport.transform, item.transform);
          const fontHeight = Math.sqrt(tx[2] * tx[2] + tx[3] * tx[3]);
          const span = document.createElement("span");
          span.textContent = str;
          span.style.fontSize = `${fontHeight}px`;
          span.style.lineHeight = "1";
          span.style.height = `${fontHeight}px`;
          span.style.fontFamily = item.fontName || "sans-serif";
          span.style.left = `${tx[4]}px`;
          span.style.top = `${tx[5] - fontHeight}px`;
          span.style.transformOrigin = "0% 0%";
          textLayer.appendChild(span);
          if (item.width) {
            const itemWidth = item.width * scale;
            const actualWidth = span.offsetWidth || span.getBoundingClientRect().width;
            if (actualWidth > 0 && Math.abs(actualWidth - itemWidth) > 1) {
              span.style.transform = `scaleX(${itemWidth / actualWidth})`;
            }
          }
        }
        if (textLayer.childElementCount === 0 && isCanvasVisuallyBlank(canvas, context)) {
          state.wrapper.appendChild(
            createPageStatus(
              "ofv-pdf-empty",
              messages.pdfPageEmpty
            )
          );
        }
      } catch (err) {
        if (!isCurrentRender()) return;
        console.error(`Failed to render PDF page ${pageIdx + 1}:`, err);
        state.rendered = false;
        state.wrapper.replaceChildren(
          createPageStatus("ofv-pdf-error", messages.pdfPageRenderFailed)
        );
      }
    })();
    state.renderPromise = renderPromise;
    try {
      await renderPromise;
    } finally {
      if (state.renderPromise === renderPromise) {
        state.renderPromise = null;
      }
    }
  };
  const renderLayout = (size) => {
    if (destroyed) return;
    const scrollAnchor = capturePageScrollAnchor(scroller, pageStates.map((state) => state.wrapper));
    const activeLayoutVersion = ++layoutVersion;
    observer?.disconnect();
    observer = null;
    pageStates.forEach(invalidatePageState);
    updateSummary();
    scroller.replaceChildren();
    pageStates.length = 0;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (destroyed || layoutVersion !== activeLayoutVersion) return;
          entries.forEach((entry) => {
            const pageIdx = parseInt(entry.target.getAttribute("data-page-index") || "0", 10);
            const state = pageStates[pageIdx];
            if (!state) return;
            if (entry.isIntersecting) {
              if (!state.rendered) {
                void renderPage(pageIdx, size);
              }
            } else if (!printPreparation && state.rendered && pdfDocument.numPages > 8) {
              clearPage(pageIdx);
            }
          });
        },
        {
          root: scroller,
          rootMargin: "400px 0px 400px 0px"
        }
      );
    }
    for (let i = 0; i < pdfDocument.numPages; i++) {
      const meta = pagesMeta[i];
      const wrapper = document.createElement("div");
      wrapper.className = "ofv-pdf-page-wrapper";
      wrapper.setAttribute("data-page-index", String(i));
      wrapper.setAttribute("aria-label", formatPreviewMessage(messages.pdfPageLabel, { page: i + 1 }));
      updatePageWrapperDimensions(wrapper, meta, size);
      wrapper.append(createPageStatus("ofv-pdf-skeleton", formatPreviewMessage(messages.pdfPageLoading, { page: i + 1 })));
      scroller.appendChild(wrapper);
      pageStates.push({
        wrapper,
        canvas: null,
        renderTask: null,
        renderPromise: null,
        rendered: false,
        renderVersion: 0
      });
      if (observer) {
        observer.observe(wrapper);
      }
    }
    restorePageScrollAnchor(scroller, pageStates.map((state) => state.wrapper), scrollAnchor);
    const eagerPages = /* @__PURE__ */ new Set();
    for (let i = 0; i < Math.min(2, pdfDocument.numPages); i += 1) {
      eagerPages.add(i);
    }
    eagerPages.add(currentPage - 1);
    if (scrollAnchor) eagerPages.add(scrollAnchor.index);
    eagerPages.forEach((pageIdx) => void renderPage(pageIdx, size));
    goToPage(currentPage, false);
  };
  renderLayout(options.size);
  const centerHorizontalScroll = () => {
    scroller.scrollLeft = Math.max(0, (scroller.scrollWidth - scroller.clientWidth) / 2);
  };
  let resizeTimer;
  return {
    goToPage(page) {
      return goToPage(page);
    },
    canCommand(command) {
      return command === "zoom-in" || command === "zoom-out" || command === "zoom-reset" || command === "rotate-right" || command === "rotate-left";
    },
    command(command) {
      if (command === "zoom-in") {
        zoomFactor = Math.min(4, zoomFactor + 0.15);
        renderLayout(currentSize);
        centerHorizontalScroll();
        return true;
      }
      if (command === "zoom-out") {
        zoomFactor = Math.max(0.25, zoomFactor - 0.15);
        renderLayout(currentSize);
        centerHorizontalScroll();
        return true;
      }
      if (command === "zoom-reset") {
        zoomFactor = 1;
        rotation = 0;
        renderLayout(currentSize);
        centerHorizontalScroll();
        return true;
      }
      if (command === "rotate-right" || command === "rotate-left") {
        rotation = normalizePdfRotation(rotation + (command === "rotate-right" ? 90 : -90));
        renderLayout(currentSize);
        return true;
      }
      return false;
    },
    resize(size) {
      currentSize = size;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        renderLayout(size);
      }, 120);
    },
    preparePrint() {
      if (printPreparation) {
        return printPreparation;
      }
      const activeObserver = observer;
      activeObserver?.disconnect();
      printPreparation = (async () => {
        let renderedLayoutVersion;
        do {
          renderedLayoutVersion = layoutVersion;
          let nextPage = 0;
          const pageCount = pageStates.length;
          const renderNext = async () => {
            while (!destroyed && nextPage < pageCount) {
              const pageIndex = nextPage;
              nextPage += 1;
              await renderPage(pageIndex, currentSize);
            }
          };
          const workerCount = Math.min(3, pageCount);
          await Promise.all(Array.from({ length: workerCount }, () => renderNext()));
        } while (!destroyed && renderedLayoutVersion !== layoutVersion);
      })().finally(() => {
        if (observer === activeObserver) {
          for (const state of pageStates) {
            activeObserver?.observe(state.wrapper);
          }
        }
        printPreparation = void 0;
      });
      return printPreparation;
    },
    destroy() {
      destroyed = true;
      layoutVersion += 1;
      options.toolbar?.setZoom(void 0);
      pageNavigator.destroy();
      scroller.removeEventListener("scroll", handleScrollerScroll);
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      pageStates.forEach(invalidatePageState);
      pageStates.length = 0;
      destroyPdfResource(pdfDocument);
      destroyPdfResource(documentTask);
      if (options.revokeUrlOnDestroy) {
        revokeObjectUrl(options.fileUrl, Boolean(options.isExternal));
      }
    }
  };
}
function destroyPdfResource(resource) {
  if (!resource || typeof resource !== "object") {
    return;
  }
  const candidate = resource;
  if (typeof candidate.destroy === "function") {
    void candidate.destroy();
    return;
  }
  if (typeof candidate.cleanup === "function") {
    void candidate.cleanup();
  }
}
function getPdfOutputScale() {
  if (typeof window === "undefined") {
    return 1;
  }
  return Math.max(2, Math.min(window.devicePixelRatio || 1, 2.5));
}
function getPdfAvailableWidth(width) {
  if (!Number.isFinite(width) || width <= 0) {
    return 1;
  }
  const gutter = width < 160 ? 16 : 32;
  return Math.max(1, width - gutter);
}
function getPdfAvailableHeight(height) {
  if (!Number.isFinite(height) || height <= 0) {
    return 1;
  }
  const gutter = height < 160 ? 16 : 32;
  return Math.max(1, height - gutter);
}
function resolvePdfPageScale(meta, fit, layoutWidth, layoutHeight, zoomFactor, rotation) {
  const widthScale = getPdfAvailableWidth(layoutWidth) / rotatedPdfWidth(meta, rotation);
  const heightScale = getPdfAvailableHeight(layoutHeight) / rotatedPdfHeight(meta, rotation);
  let fitScale;
  switch (fit) {
    case "actual":
      fitScale = 1;
      break;
    case "width":
      fitScale = widthScale;
      break;
    case "height":
      fitScale = heightScale;
      break;
    case "cover":
      fitScale = Math.max(widthScale, heightScale);
      break;
    case "scale-down":
      fitScale = Math.min(1, widthScale, heightScale);
      break;
    case "contain":
    default:
      fitScale = Math.min(widthScale, heightScale);
      break;
  }
  return Math.max(0.05, Math.min(5, fitScale * zoomFactor));
}
function renderPdfSummary(summary, pages, pagesMeta, fit, zoomFactor, messages) {
  summary.replaceChildren();
  appendPdfSummary(summary, messages.pdfSummaryPages, String(pages));
  const pageSizes = formatPdfPageSizes(pagesMeta);
  if (pageSizes) {
    appendPdfSummary(summary, messages.pdfSummaryPageSizes, pageSizes);
  }
  appendPdfSummary(summary, messages.pdfSummaryFit, fit === "actual" ? messages.pdfSummaryActualSize : messages.pdfSummaryFitWidth);
  appendPdfSummary(summary, messages.pdfSummaryZoom, `${Math.round(zoomFactor * 100)}%`);
}
function appendPdfSummary(parent, label, value) {
  const item = document.createElement("span");
  const key = document.createElement("span");
  key.textContent = label;
  const content = document.createElement("strong");
  content.textContent = value;
  item.append(key, content);
  parent.append(item);
}
function normalizePdfRotation(value) {
  return (value % 360 + 360) % 360;
}
function getPdfPageRotation(page) {
  const rotation = Number(page.rotate);
  return Number.isFinite(rotation) ? normalizePdfRotation(rotation) : 0;
}
function getPdfRenderRotation(meta, userRotation) {
  return normalizePdfRotation((meta.rotation || 0) + userRotation);
}
function isPdfRotatedSideways(rotation) {
  const normalized = normalizePdfRotation(rotation);
  return normalized === 90 || normalized === 270;
}
function rotatedPdfWidth(meta, rotation) {
  return isPdfRotatedSideways(rotation) ? meta.height : meta.width;
}
function rotatedPdfHeight(meta, rotation) {
  return isPdfRotatedSideways(rotation) ? meta.width : meta.height;
}
function formatPdfPageSizes(pagesMeta) {
  const counts = /* @__PURE__ */ new Map();
  for (const page of pagesMeta) {
    const key = `${Math.round(page.width)} x ${Math.round(page.height)}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([size, count]) => count > 1 ? `${size} (${count})` : size).join(", ");
}
function normalizePdfOptions(options) {
  if ("getDocument" in options) {
    return { pdfjs: options };
  }
  return options;
}
async function loadPdfData(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load PDF data: ${response.status} ${response.statusText}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}
function isCanvasVisuallyBlank(canvas, context) {
  if (canvas.width === 0 || canvas.height === 0 || typeof context.getImageData !== "function") {
    return false;
  }
  try {
    const sampleWidth = Math.min(canvas.width, 96);
    const sampleHeight = Math.min(canvas.height, 96);
    const stepX = Math.max(1, Math.floor(canvas.width / sampleWidth));
    const stepY = Math.max(1, Math.floor(canvas.height / sampleHeight));
    let sampled = 0;
    let nonBlank = 0;
    for (let y = 0; y < canvas.height; y += stepY) {
      for (let x = 0; x < canvas.width; x += stepX) {
        const pixel = context.getImageData(x, y, 1, 1).data;
        const red = pixel[0];
        const green = pixel[1];
        const blue = pixel[2];
        const alpha = pixel[3];
        sampled += 1;
        if (alpha > 8 && (red < 248 || green < 248 || blue < 248)) {
          nonBlank += 1;
          if (nonBlank / sampled > 2e-3) {
            return false;
          }
        }
      }
    }
    return sampled > 0;
  } catch {
    return false;
  }
}
function createPageStatus(className, text) {
  const status = document.createElement("div");
  status.className = className;
  status.textContent = text;
  return status;
}
function createPdfFallback(fileName, url, message, messages, titleText = messages.pdfPreviewFailedTitle, webFallbackScripts = "auto") {
  if (isEmbeddableRemoteUrl(url)) {
    return createPdfWebFallback(fileName, url, webFallbackScripts);
  }
  const fallback = document.createElement("div");
  fallback.className = "ofv-fallback";
  const title = document.createElement("strong");
  title.textContent = titleText;
  const meta = document.createElement("span");
  meta.textContent = `${message} ${fileName}`;
  const download = document.createElement("a");
  download.href = url;
  download.download = fileName;
  download.textContent = messages.pdfDownload;
  fallback.append(title, meta, download);
  return fallback;
}
function createPdfWebFallback(fileName, url, webFallbackScripts) {
  const fallback = document.createElement("div");
  fallback.className = "ofv-pdf-web-fallback";
  const iframe = document.createElement("iframe");
  iframe.className = "ofv-pdf-web-fallback-frame";
  iframe.src = url;
  iframe.title = `${fileName} HTML preview`;
  const sandboxTokens = ["allow-forms", "allow-popups", "allow-presentation", "allow-same-origin"];
  if (shouldAllowPdfWebFallbackScripts(url, webFallbackScripts)) {
    sandboxTokens.push("allow-scripts");
  }
  iframe.setAttribute("sandbox", sandboxTokens.join(" "));
  fallback.append(iframe);
  return fallback;
}
function shouldAllowPdfWebFallbackScripts(url, policy) {
  if (policy === "always") {
    return true;
  }
  if (policy === "never" || typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  try {
    const target = document.createElement("a");
    target.href = url;
    return target.origin !== window.location.origin;
  } catch {
    return false;
  }
}
function isEmbeddableRemoteUrl(url) {
  return /^https?:\/\//i.test(url);
}
function normalizePdfError(error, messages) {
  const message = error instanceof Error ? error.message : String(error || "");
  const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
  const lower = `${name} ${message}`.toLowerCase();
  if (lower.includes("invalid") || lower.includes("missing") || lower.includes("corrupt")) {
    return messages.pdfCorruptedMessage;
  }
  return messages.pdfCannotLoadMessage;
}
function createPdfPageNavigator(total, messages, onChange) {
  const element = document.createElement("div");
  element.className = "ofv-pdf-page-navigator";
  const previous = document.createElement("button");
  previous.type = "button";
  previous.textContent = "\u2039";
  previous.title = messages.pdfPreviousPage;
  previous.setAttribute("aria-label", messages.pdfPreviousPage);
  const input = document.createElement("input");
  input.type = "number";
  input.min = "1";
  input.max = String(total);
  input.value = "1";
  input.inputMode = "numeric";
  input.setAttribute("aria-label", messages.pdfPageInput);
  const position = document.createElement("span");
  position.textContent = formatPreviewMessage(messages.pdfPagePosition, { total });
  const next = document.createElement("button");
  next.type = "button";
  next.textContent = "\u203A";
  next.title = messages.pdfNextPage;
  next.setAttribute("aria-label", messages.pdfNextPage);
  const commit = () => onChange(Number(input.value));
  const handleKeydown = (event) => {
    if (event.key === "Enter") {
      commit();
    }
  };
  const handlePrevious = () => onChange(Number(input.value) - 1);
  const handleNext = () => onChange(Number(input.value) + 1);
  input.addEventListener("change", commit);
  input.addEventListener("keydown", handleKeydown);
  previous.addEventListener("click", handlePrevious);
  next.addEventListener("click", handleNext);
  element.append(previous, input, position, next);
  return {
    element,
    setCurrent(page) {
      input.value = String(page);
      previous.disabled = page <= 1;
      next.disabled = page >= total;
    },
    destroy() {
      input.removeEventListener("change", commit);
      input.removeEventListener("keydown", handleKeydown);
      previous.removeEventListener("click", handlePrevious);
      next.removeEventListener("click", handleNext);
    }
  };
}
function configurePdfWorker(pdf, workerSrc, legacyWorkerSrc, legacy = false) {
  const configuredWorkerSrc = legacy ? legacyWorkerSrc || workerSrc : workerSrc;
  if (configuredWorkerSrc) {
    pdf.GlobalWorkerOptions.workerSrc = configuredWorkerSrc;
    return;
  }
  if (!pdf.GlobalWorkerOptions.workerSrc && typeof window !== "undefined") {
    const build = legacy ? "legacy/build" : "build";
    pdf.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdf.version}/${build}/pdf.worker.mjs`;
  }
}
function shouldUseLegacyPdfCompatibility(mode = "auto") {
  if (mode === "legacy") {
    return true;
  }
  if (mode === "modern") {
    return false;
  }
  const promise = Promise;
  if (typeof promise.withResolvers !== "function") {
    return true;
  }
  if (typeof navigator === "undefined") {
    return false;
  }
  const userAgent = navigator.userAgent;
  const isWebKit = /AppleWebKit/i.test(userAgent);
  const isIosWebKit = /(?:iPhone|iPad|iPod)/i.test(userAgent);
  const isNonWebKitBrowser = /(?:Chrome|Chromium|CriOS|Edg|OPR|SamsungBrowser)/i.test(userAgent);
  return /(?:QIHU|360SE|360EE)/i.test(userAgent) || isWebKit && (isIosWebKit || !isNonWebKitBrowser);
}
function installPromiseWithResolversPolyfill() {
  const promise = Promise;
  if (typeof promise.withResolvers === "function") {
    return;
  }
  Object.defineProperty(promise, "withResolvers", {
    configurable: true,
    writable: true,
    value: () => {
      let resolve;
      let reject;
      const pending = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      return { promise: pending, resolve, reject };
    }
  });
}

export {
  normalizeFile,
  hasExplicitMimeType,
  isTextLike,
  createObjectUrl,
  revokeObjectUrl,
  formatPreviewMessage,
  fallbackPlugin,
  createViewer,
  isPreviewSupported,
  readArrayBuffer,
  readTextFile,
  createPanel,
  goToRenderedPage,
  getInitialZoom,
  createSection,
  appendMeta,
  decodeTextBuffer,
  resolveFormat,
  imagePlugin,
  createEncryptedFallback,
  isEncryptedError,
  capturePageScrollAnchor,
  restorePageScrollAnchor,
  pdfPlugin,
  renderPdfDocumentPreview
};
//# sourceMappingURL=chunk-OXLKB6D3.js.map