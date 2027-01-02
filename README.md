# doci

doci 是一款面向 Windows x64 的本地 Markdown 文档桌面应用，当前版本 1.0.0。它用 Go 1.27 + mygo v1.0.0-beta.19 承载原生窗口，用 Go `//go:embed` 把纯静态前端内嵌进单个 exe，运行期不联网、零 Node 工具链。文档以 `.doci` 文件保存——一个 ZIP 容器，正文、附件与文档布局都在同一个文件里。

## 核心能力

- **`.doci` 文档容器**：ZIP 格式，固定条目 `document.json`、`content.md`、`manifest.json` 与 `assets/<附件标识>.<扩展名>`；正文 Markdown 是唯一权威源，附件原始字节随文档保存，条目完整性用 CRC32 + SHA-256 双摘要校验，保存为原子写入。
- **双视图编辑**：所见即所得（TiPTap 3.35.3 族）与 Markdown 源码视图，`Ctrl+Shift+V` 切换；只有这两种视图，没有第三种。
- **大纲与查找替换**：侧栏实时大纲可点击跳转；状态栏统计字数（中文按字、连续西文/数字按词）；查找栏支持 `Ctrl+F` 查找、`Ctrl+H` 打开替换、上一处/下一处/全部替换。
- **附件管理**：多选插入或拖入附件，正文附件卡片与侧栏附件列表；附件右键菜单可「导出附件」（走系统另存为对话框）或「删除附件」。单个附件超过 20MB 需确认；单文件上限 256MB，单文档附件数上限 509、未压缩总量上限 512MB。
- **图片布局**：单击正文里的图片附件选中它，图片旁出现布局工具条，可设宽度（25% / 50% / 75% / 100% / 原始）与对齐（左 / 居中 / 右 / 默认）。布局写在 Markdown 图片标题位，例如 `![图](attachment:k3m9f2a1 "w=50% align=center")`；不设置时保持 `![图](attachment:k3m9f2a1)` 原样，旧文档逐字不变。
- **导出为 HTML**：菜单「文件→导出为 HTML…」把整篇文档导出为单个 HTML 文件，图片与文件附件、KaTeX 公式样式与字体内嵌其中，离线双击即可完整阅读；导出不修改原文档，取消不落盘。
- **4 类附件预览**：
  - 表格：`.xlsx`、`.xls`、`.csv`
  - 纯文本/源码：`.txt` 等文本类文件
  - Markdown：`.md`
  - PDF：`.pdf`
  
  `docx`、`pptx`、图片、压缩包等其他格式显示「暂不支持」，可另存为后用本地程序打开。预览限额：表格超过 20MB 或 5 万行、文本超过 5MB（只展示前 2MB）、PDF 超过 100MB 时不会整份载入。
- **KaTeX 公式**：支持行内 `$...$` 与块级 `$$...$$`，本地 KaTeX 0.16.11 渲染。语法错误或无法解析时降级显示公式原文并附「公式渲染失败」徽标，不改写、不删除公式文本；公式原文始终保存在 `content.md` 中。
- **4 套皮肤**：`win11-light`、`win11-dark`、`fluent2`（Fluent 2）、`carbon`（Carbon），另可「跟随系统」。默认跟随系统，锁定后持久化；切换在 200 毫秒内完成且不改变文档内容、滚动位置与光标位置。界面元素（菜单栏、工具栏、侧栏、编辑器、弹窗、预览容器等）全部使用皮肤变量。
- **最近/草稿/日志**：最近文档最多 12 条；崩溃恢复草稿按文档保存，超过 7 天自动清理，启动时横幅提示恢复/忽略/删除；窗口位置与侧栏宽度会记忆；元数据存于 SQLite 元库 `doci.db`，滚动日志 `doci.log` 单文件 10MB、最多保留 5 份，日志不记录正文与附件字节。
- **单实例**：同一时间只运行一个实例；再次启动时把打开请求转交主实例并退出；若主实例 10 秒内未接收请求则提示后退出。
- **未保存修改保护**：关闭窗口或退出时检查未保存修改，提供「保存并退出 / 不保存 / 取消」；打开新文档时清空上一文档的撤销栈、查找与预览状态。

## 构建

### 前置条件

- Windows x64
- **Go 1.27.3+**（`go.mod` 声明 `go 1.27`）
- **NSIS 3.x（可选）**：仅用于产出安装包；未安装时构建仍可产出便携 exe

构建**不需要** Node、npm、bun、vite：前端依赖全部 vendored 在 `web/vendor/`，构建不联网（首次安装 `goversioninfo` 工具除外）。

### 构建命令

```bat
build.bat            :: 按 VERSION 文件中的版本号构建（当前 1.0.0）
build.bat 1.0.1      :: 指定版本号构建
```

`build.bat` 是唯一构建入口，内部调用 `tools\build.ps1`，流程依次为：

1. **vendor 校验**：检查 `web/vendor/` 中 import map 声明的全部条目（含 KaTeX 的 CSS 与字体）可解析到实际文件，并核对体积预算；缺失会使构建失败并给出获取命令（`go run ./tools/fetch-vendor -group=all`），超预算输出超限项报告。
2. **体积报告**：输出各类资源实测体积（预算：Bootstrap 500KB、编辑器族 2.5MB、KaTeX 2MB、预览族 8MB、合计 15MB）。
3. **版本资源注入**：把 `VERSION` 写入版本信息模板，生成 `resource_windows_amd64.syso`（图标、产品名、版本、DPI 感知与 UTF-8 清单）；图标缺失时自动 `go run ./tools/genicon` 生成。
4. **`go build`**：`-trimpath -s -w -H windowsgui` 编译单文件便携 exe。
5. **NSIS 打包**：用同一次构建的 exe 与版本号产出安装包。本机未安装 NSIS 时会告警「安装包未生成」，但**保留便携 exe、构建不失败**。

### 构建产物

同一次构建、同版本号产出两份发布物：

- `dist\doci-v1.0.0-windows-x64.exe` —— 便携单 exe
- `dist\doci-v1.0.0-windows-x64-setup.exe` —— NSIS 安装包

命名遵循 GitHub Release 常见约定：`<产品>-v<版本>-<系统>-<架构>[-setup].exe`。

把便携 exe 单独拷贝到任意目录即可运行，界面、编辑器、公式、预览与皮肤资源全部内嵌，不依赖任何旁置文件。

### 测试与开发工具

```bat
go test ./...
go vet ./...
go run ./tools/verify-vendor -verify             :: 核对 web/vendor 文件与 lock/import map（构建前置校验）
go run ./tools/verify-vendor -report             :: 输出 frontend 资源体积报告
go run ./tools/verify-vendor -check=importmap    :: 核对 import map 与 lock/vendor 一致
go run ./tools/verify-vendor -check=firstpaint   :: 首屏资源检查
go run ./tools/verify-vendor -check=colors       :: 界面样式颜色字面量检查
go run ./tools/fetch-vendor -verify              :: 按 lock 校验磁盘上的 vendor 文件
go run ./tools/verify-vendor -notices            :: 重新生成第三方许可清单
```

`-smoke` 参数启动内置自检，并在窗口标题汇报结果，可用于本机快速回归。

## 依赖与镜像来源

- **前端第三方资源**全部本地 vendored 在 `web/vendor/`，运行期从本地加载（页面 CSP 禁止外链）。主要包括：
  - `bootstrap` 5.3.9（dist）
  - `@tiptap/*` 3.35.3 系列、`@tiptap/pm`、`prosemirror-*`、`marked`、`linkifyjs` 等编辑器栈
  - `katex` 0.16.11（CSS、JS 与字体）
  - `@open-file-viewer/core` 1.0.0、`@stackline/xlsx` 1.0.6、`pdfjs-dist` 4.10.38、`docx-preview` 0.3.7、`dompurify` 3.5.2、`pako` 2.2.0 等预览栈
- **获取命令**（开发期使用，不是构建依赖）：

  ```bat
  go run ./tools/fetch-vendor -group=all
  go run ./tools/fetch-vendor -group=bootstrap|editor|katex|preview
  ```

- **镜像来源**：`https://gh-proxy.com/` 与 `https://cdn.jsdelivr.net`；lock 文件 `tools/fetch-vendor/vendor.lock.json` 记录每个文件的组件、版本、来源 URL、字节数、SHA-256 与许可。
- **第三方许可清单**：`installer/THIRD-PARTY-NOTICES.md`（由 `go run ./tools/verify-vendor -notices` 生成，与 lock 一一对应）。
- **Go 依赖**：以 `go.mod` / `go.sum` 为准（mygo、golang.org/x/sys、现代c SQLite 等）。

## 数据目录规则

启动时按固定优先级解析数据目录（便携优先）：

1. **`-data-dir <path>`**：仅本次运行生效；路径不可写则进入只读模式。
2. **exe 同级 `data\`**：不存在则尝试创建，可写即使用，并写入 `portable.flag`（便携模式）。
3. **`%APPDATA%\doci\`**：exe 同级目录不可写时回退（回退模式）。
4. **只读模式**：两处都不可写时，元数据只在内存中，不保存设置与最近记录，界面横幅提示。

两种模式**不混用，也不自动迁移**（便携数据不会搬到 `%APPDATA%`，反之亦然）；模式切换会写日志并在界面提示。数据目录内只存放应用级元数据：`doci.db`（SQLite：设置、最近文档、窗口状态、草稿）、`doci.log`（滚动日志）、`portable.flag`、`last_mode`；文档正文与附件字节只存在于 `.doci` 文件内。

## 发布物与文件关联

| | 便携 exe | NSIS 安装包 |
|---|---|---|
| 文件名 | `doci-v1.0.0-windows-x64.exe` | `doci-v1.0.0-windows-x64-setup.exe` |
| 安装 | 无需安装，拷贝即用 | 安装向导，可选安装位置 |
| 默认位置 | 任意目录 | `%LOCALAPPDATA%\Programs\doci`（当前用户，无 UAC） |
| 快捷方式 | 无 | 开始菜单快捷方式；桌面快捷方式（可选，默认勾选） |
| `.doci` 关联 | **不写注册表**，需在 Windows「打开方式」中手动选择 doci | 向导中勾选后注册（`doci.Document` ProgID、默认图标、Open 命令 `"<安装目录>\doci.exe" "%1"`） |
| 数据目录 | 同级 `data\`（便携优先） | 可写目录（含默认目录）用同级 `data\`；受保护目录回退 `%APPDATA%\doci\` |
| 卸载 | 无需卸载，不产生卸载项 | 清理关联/快捷方式/卸载项/程序文件 |

### 安装向导说明

- **默认目录**：`%LOCALAPPDATA%\Programs\doci`，普通用户可写，默认安装全程不弹 UAC。
- **自定义目录**：可在「选择安装位置」页改到任意可写目录（如 `D:\Apps\doci`）；快捷方式、卸载项与 `.doci` 关联 Open 命令都指向所选目录。
- **受保护目录**：选择 `Program Files\doci` 等受保护目录时按需触发 UAC 提权，向导会提示「数据目录将回退至 `%APPDATA%\doci\`，安装目录内不会创建 `data\`」。
- **卸载清理与数据保留**：卸载会删除 `.doci` 关联项、快捷方式、卸载项与安装目录内的程序文件；默认保留安装目录内已生成的 `data\` 与 `%APPDATA%\doci\`，是否删除分别在卸载向导中确认后才执行。用户文档始终保留。

## 命令行参数与单实例

```bat
doci.exe                      :: 启动空白文档
doci.exe D:\a.doci            :: 启动并打开指定文档（位置参数）
doci.exe -open D:\a.doci      :: 同上，显式参数形式
doci.exe -data-dir D:\tmp\data :: 本次运行使用指定数据目录（仅本次生效）
doci.exe -debug               :: 调试模式：输出 DEBUG 级日志（调试构建开放 DevTools）
doci.exe -smoke               :: 启动内置自检并在窗口标题汇报结果
doci.exe -log D:\doci.log     :: 同时把脱敏日志写入指定文件
```

- `-debug` 为调试模式；生产模式关闭 DevTools 与源码映射。
- 便携 exe 运行期不读写注册表；安装包的关联项只在安装/卸载阶段由安装程序写入与清理。
- 单实例：已有实例运行时，新启动进程会把打开请求转交主实例并立即退出，不会打开第二个窗口或碰元数据库；转交超时（10 秒）会提示并退出。

## 公式支持范围

- **行内公式**：`$...$`
- **块级公式**：`$$...$$`（单独成块）
- 渲染：本地 KaTeX 0.16.11，不联网，不接受外部扩展命令（`trust: false`）。
- 不支持其他定界符（如 `\(...\)`、`\[...\]`），这类写法按普通 Markdown 文本保留。
- 语法错误或 KaTeX 无法解析时，降级显示公式原文并附「公式渲染失败」徽标；公式原文不会被改写或删除，保存后仍以 `$...$`/`$$...$$` 形式存在于 `content.md`。
- 插入入口：菜单「插入→行内公式 / 公式块」与工具栏对应按钮。
- 编辑公式：工具栏/菜单插入公式或点选/双击已有公式后，在浮动输入框中编辑源码（支持中文输入法、粘贴、退格与光标移动）；`Enter` 结束、`Esc` 取消编辑；空模板在结束时自动移除。

## 菜单、工具栏与快捷键

菜单栏与工具栏都在页面内自绘（跟随皮肤），与快捷键共用同一份动作注册表（`web/assets/js/actions.js`）：启用条件、勾选状态、执行入口完全同源；不可用项会置灰并在提示中说明原因。

窗口布局遵循 Windows 桌面软件常规：系统标题栏（显示文档标题）下方是菜单栏；菜单栏以下分两列，左侧栏从菜单栏下沿一直延伸到状态栏上沿并自行滚动，右侧自上而下是工具栏、查找栏与编辑区（工具栏左缘与编辑区对齐）；状态提示与字数统计位于窗口底部状态栏；视图切换入口在「视图」菜单（`Ctrl+Shift+V`）。

### 6 个菜单、34 个菜单项

菜单定义在 `web/assets/js/menu.js`，动作在 `web/assets/js/actions.js`。口径：34 项为顶层菜单内的直接项（含「格式→标题」「视图→皮肤」两个子菜单入口）；子菜单二级项另有 12 项（标题 7 项：正文、标题 1–6；皮肤 5 项：4 套皮肤 + 跟随系统）。

| 菜单 | 菜单项（快捷键） |
|---|---|
| 文件（6） | 新建（`Ctrl+N`）、打开…（`Ctrl+O`）、保存（`Ctrl+S`）、另存为…（`Ctrl+Shift+S`）、导出为 HTML…、退出 |
| 编辑（6） | 撤销（`Ctrl+Z`）、重做（`Ctrl+Shift+Z`）、剪切（`Ctrl+X`）、复制（`Ctrl+C`）、粘贴（`Ctrl+V`）、查找…（`Ctrl+F`） |
| 插入（5） | 插入附件…（`Ctrl+Shift+A`）、表格 3×3、行内公式、公式块、链接…（`Ctrl+K`） |
| 格式（11） | 标题 ▸（正文、标题 1、标题 2、标题 3、标题 4、标题 5、标题 6）、加粗（`Ctrl+B`）、斜体（`Ctrl+I`）、删除线、行内代码、引用、无序列表、有序列表、任务列表、代码块、多级标题编号 |
| 视图（4） | 所见即所得、Markdown 源码（`Ctrl+Shift+V`）、侧栏、皮肤 ▸（Windows 11 浅色、Windows 11 深色、Fluent 2、Carbon、跟随系统） |
| 帮助（2） | 关于 doci、快捷键一览 |

合计：6 + 6 + 5 + 11 + 4 + 2 = **34 项**。其中「下划线」不在菜单内，只保留快捷键 `Ctrl+U`；「替换」不单列菜单项，通过 `Ctrl+H` 打开替换框。附件导出/删除属于附件动作，从附件卡片或附件列表右键进入，不在菜单顶层。「文件→导出为 HTML…」导出的是整篇文档（单文件 HTML，附件内嵌），与附件动作「导出附件」不是同一功能。

「格式→多级标题编号」按全文大纲为各级标题添加或刷新多级编号：H1 为 `1`、H2 为 `1.1`、H3 为 `1.1.1`，序号与标题名之间一个空格；已有编号先去除再重排（重复执行不累积），跳级时缺失的上级按 1 补齐；一次撤销可回退整篇编号。

### 工具栏 15 个控件

控件定义在 `web/assets/js/toolbar.js`（顺序即视觉顺序与 Tab 顺序；1 个标题下拉 + 14 个按钮）：

1. 标题（下拉：正文、标题 1–6）
2. 加粗（`Ctrl+B`）
3. 斜体（`Ctrl+I`）
4. 删除线
5. 行内代码
6. 链接（`Ctrl+K`）
7. 引用
8. 无序列表
9. 有序列表
10. 任务列表
11. 代码块
12. 表格 3×3
13. 行内公式
14. 公式块
15. 插入附件（`Ctrl+Shift+A`）

工具栏不包含字体/字号/颜色/下划线/打印/导出 PDF。窗口较窄时工具栏自动压缩到两档密度，不换行、不横向滚动。

- 表格操作不占用工具栏：光标进入表格时在表格旁显示上下文工具条（上方/下方插入行、左侧/右侧插入列、删除当前行/列、合并/拆分单元格、删除表格），按钮与菜单/快捷键共用同一动作注册表。
- 图片布局不占用工具栏：单击选中图片附件后，图片旁显示布局工具条（宽度 25% / 50% / 75% / 100% / 原始，对齐 左 / 居中 / 右 / 默认），按钮同样共用动作注册表。
- 代码块自带顶部工具条（语言下拉、复制按钮）与左侧逐行行号；语言写入 Markdown 围栏（```` ```lang ````），行号与工具条不进入权威源。
- 任务列表每行只显示复选框，不再叠加无序列表圆点。

### 14 组快捷键

| # | 键位 | 功能 | 动作 id（来源） |
|---|---|---|---|
| 1 | `Ctrl+N` | 新建 | `file.new`（actions.js:147） |
| 2 | `Ctrl+O` | 打开 | `file.open`（actions.js:155） |
| 3 | `Ctrl+S` | 保存（只读文档引导另存为） | `file.save`（actions.js:163） |
| 4 | `Ctrl+Shift+S` | 另存为 | `file.saveAs`（actions.js:173） |
| 5 | `Ctrl+Z` | 撤销 | `edit.undo`（actions.js:190） |
| 6 | `Ctrl+Shift+Z` | 重做（`Ctrl+Y` 等效） | `edit.redo`（actions.js:200） |
| 7 | `Ctrl+X` | 剪切 | `edit.cut`（actions.js:210） |
| 8 | `Ctrl+C` | 复制 | `edit.copy`（actions.js:220） |
| 9 | `Ctrl+V` | 粘贴 | `edit.paste`（actions.js:230） |
| 10 | `Ctrl+F` | 查找替换（检索栏；`Ctrl+H` 直接定位替换框） | `edit.find`（actions.js:238） |
| 11 | `Ctrl+B` | 加粗 | `format.bold`（actions.js:305） |
| 12 | `Ctrl+K` | 链接 | `insert.link`（actions.js:295） |
| 13 | `Ctrl+Shift+A` | 插入附件 | `insert.attach`（actions.js:264） |
| 14 | `Ctrl+Shift+V` | 切换视图（所见即所得 ↔ Markdown 源码） | `view.source`（actions.js:441） |

- `Ctrl+Y` 作为等效重做：菜单与工具栏重做项显示 `Ctrl+Shift+Z`，编辑器内 `Ctrl+Y` 由 ProseMirror history keymap 处理为一次重做。
- 动作注册表另外还声明了 `Ctrl+H`（替换，`edit.replace`）、`Ctrl+I`（斜体，`format.italic`）、`Ctrl+U`（下划线，`format.underline`）、`Ctrl+A`（全选，`edit.selectAll`）。
- 「帮助→快捷键一览」从注册表现算，列出全部带快捷键的动作，不另存一份文本表。
- 菜单栏键盘可达：`F10` 或 `Alt` 聚焦菜单栏，`←`/`→` 切换顶层菜单，`↓` 展开并聚焦首个可用项，`↑`/`↓` 在可用项间移动（跳过禁用项），`Enter` 执行，`Esc` 关闭并把焦点交回正文。

## 目录结构

```
main.go                  入口：嵌入 web/、单实例锁、数据目录解析、命令行参数
build.bat                唯一构建入口（调用 tools/build.ps1）
VERSION                  版本号单一来源（当前 1.0.0）
app/                     业务服务：文档会话、附件、设置、窗口状态、关闭守卫
internal/docfile/        .doci 容器读写：条目校验、双摘要、原子保存
internal/attach/         附件标识、去重、导出与大小限额
internal/preview/        预览类别判定与读取限额计划
internal/store/          数据目录解析、SQLite 元库、草稿、设置、窗口状态、滚动日志
internal/shell/          mygo 窗口/WebView2、单实例、系统打开与定位
internal/theme/          皮肤标识与解析
web/                     内嵌前端：index.html、assets/（css/js）、vendor/（本地第三方资源）
tools/                   开发工具：build.ps1、fetch-vendor、verify-vendor、genicon
installer/               NSIS 安装脚本与第三方组件许可清单（THIRD-PARTY-NOTICES.md）
assets/                  图标与应用清单（app-icon.svg 源、app.ico、app-256.png、app.manifest）
.codeartsdoer/specs/     需求规格与设计文档（开发期参考）
```

## 开发与测试

- 修改前端后直接 `go build` 或 `build.bat` 即可，资源经 `//go:embed all:web` 嵌入。
- `go test ./...` 覆盖容器读写、附件、预览限额、皮肤解析、数据目录回退、单实例与生命周期等；`go vet ./...` 做静态检查。
- `web/assets/js/dev/` 放开发期自检脚本（smoke、doccheck、editorcheck、shots、skinviz），配合 `-smoke` 使用。
- 构建产物统一输出到 `dist\`；`.build/` 存放版本信息中间文件等构建期产物（已加入 `.gitignore`）。
- 仓库不使用任何 CI/CD 流水线，发布由维护者在本机运行 `build.bat` 并执行阶段验收完成。

## 许可声明

- **doci 自身**：以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布，版权归 `jason-solo@foxmail.com`，全文见仓库根 [`LICENSE`](LICENSE)。
- **前端第三方组件**：均以未修改的 ESM/UMD 产物随 doci 分发，清单、版本与许可见 [`installer/THIRD-PARTY-NOTICES.md`](installer/THIRD-PARTY-NOTICES.md)（由 `go run ./tools/verify-vendor -notices` 依据 `tools/fetch-vendor/vendor.lock.json` 生成）。
- **Go 依赖**：见 `go.mod` 与 `go.sum`。- **应用图标**：`assets/app-icon.svg` 来自 with icons（MIT License，Copyright (c) 2026 with icons contributors，许可全文内嵌在 SVG `<metadata>` 中）；由 `tools/genicon/png/` 的预渲染 PNG 经 `go run ./tools/genicon` 打包为 `assets/app.ico`、`assets/app-256.png` 与 `installer/doci.ico`。