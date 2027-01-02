// 动作注册表（M4-T9，design §2.5）：菜单项、工具栏按钮与快捷键只读这一份表。
// 每条动作有 6 个必填字段（id/label/group/enabled/reason/run）与 4 个可选字段
// （shortcut/icon/checkable/pressed）；快捷键文本由 shortcut 结构派生，
// 不允许另写一份文本，避免三处入口的提示互相漂移。
// 页面不在这里碰 DOM：run 只调注入进来的命令，菜单与工具栏各自渲染。
// M4-T10/T11 的 id 与 design §2.4.8 菜单表、§2.4.9 工具栏表逐条对齐。

export const GROUPS = [
  "file",
  "edit",
  "insert",
  "format",
  "heading",
  "view",
  "help",
  "attach",
  "app",
  "table",
  "image",
];

/**
 * 定义一个动作，补齐可选字段。
 * @param {object} spec 动作描述符
 */
function defineAction(spec) {
  return {
    id: spec.id,
    label: spec.label,
    group: spec.group,
    shortcut: spec.shortcut ?? null,
    icon: spec.icon ?? "",
    checkable: spec.checkable === true,
    enabled: spec.enabled ?? (() => true),
    reason: spec.reason ?? (() => ""),
    pressed: spec.pressed ?? (() => false),
    run: spec.run,
  };
}

/** 把 shortcut 结构转成展示文本，例如 {ctrl:true, key:"s"} → "Ctrl+S"。 */
export function shortcutText(shortcut) {
  if (!shortcut) {
    return "";
  }
  const parts = [];
  if (shortcut.ctrl) {
    parts.push("Ctrl");
  }
  if (shortcut.shift) {
    parts.push("Shift");
  }
  if (shortcut.alt) {
    parts.push("Alt");
  }
  const key = shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key;
  parts.push(key);
  return parts.join("+");
}

/**
 * 把一次按键事件解析成动作；修饰键必须完全一致，否则 Ctrl+S 会误命中 Ctrl+Shift+S。
 * @param {readonly object[]} actions 注册表
 * @param {KeyboardEvent} event 按键事件
 */
export function actionForKey(actions, event) {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const ctrl = event.ctrlKey || event.metaKey;
  return (
    actions.find(
      (action) =>
        action.shortcut &&
        action.shortcut.key === key &&
        Boolean(action.shortcut.ctrl) === ctrl &&
        Boolean(action.shortcut.shift) === Boolean(event.shiftKey) &&
        Boolean(action.shortcut.alt) === Boolean(event.altKey),
    ) ?? null
  );
}

/**
 * 建动作注册表。依赖全部注入，注册表本身不 import 任何页面模块。
 * @param {{
 *   editor: () => ({instance: object} | null),
 *   state: () => ({readOnly: boolean}),
 *   view: () => string,
 *   sidebar: () => boolean,
 *   prefs: () => ({skin: string, followSystem: boolean}),
 *   status: (text: string, detail?: string) => void,
 *   commands: Record<string, Function>,
 * }} host 注入的依赖
 * @returns {{list: readonly object[], get: (id: string) => object|null, stateOf: Function, run: Function}}
 *   注册表：`list` 供菜单与工具栏渲染，`run` 供三个入口统一派发
 */
export function createActions(host) {
  const { editor, state, view, sidebar, prefs, status, commands } = host;

  // 只有所见即所得视图且文档可写时，格式命令才有意义（R-5.2.18）。
  const authoringBlocked = () => {
    if (state().readOnly) {
      return "只读文档不可编辑";
    }
    if (view() !== "wysiwyg") {
      return "源码视图下不可用";
    }
    if (!editor()) {
      return "编辑器尚未就绪";
    }
    return "";
  };
  const authoring = (run) => ({
    enabled: () => authoringBlocked() === "",
    reason: authoringBlocked,
    run,
  });
  // chain 取当前编辑器；格式动作只在 authoring 通过后被调用。
  const chain = () => editor().instance.chain().focus();
  const isActive = (name, attrs) => () => {
    const handle = editor();
    return Boolean(handle && authoringBlocked() === "" && handle.instance.isActive(name, attrs));
  };
  const can = (name) => () => {
    const handle = editor();
    return Boolean(handle && handle.instance.can()[name]?.());
  };
  const hasSelection = () => {
    const handle = editor();
    if (!handle) {
      return false;
    }
    return handle.instance.state.selection.empty === false;
  };
  // 选区是否位于表格内：沿 $from 向上找 table 节点（表格工具条与动作用同一判定）。
  const inTable = () => {
    const handle = editor();
    if (!handle) {
      return false;
    }
    const { $from } = handle.instance.state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name === "table") {
        return true;
      }
    }
    return false;
  };
  // 当前选区是否是图片附件节点（选中后由图片工具条调整大小与对齐）。
  const selectedImage = () => {
    const handle = editor();
    if (!handle) {
      return null;
    }
    const node = handle.instance.state.selection?.node;
    if (node?.type?.name === "dociAttachment" && node.attrs.image === true) {
      return node;
    }
    return null;
  };
  const imageBlocked = () => {
    const cause = authoringBlocked();
    if (cause) {
      return cause;
    }
    return selectedImage() ? "" : "未选中图片附件";
  };
  const setImageAttrs = (attrs) => {
    const handle = editor();
    if (!handle) {
      return;
    }
    const inst = handle.instance;
    const selection = inst.state.selection;
    const isImage = (node) =>
      node?.type?.name === "dociAttachment" && node.attrs.image === true;
    // updateAttributes 会重设节点标记并把 NodeSelection 降为文本选区，
    // 导致图片布局工具条随即隐藏；记住位置并在丢失选区时恢复。
    const pos = isImage(selection?.node) ? selection.from : -1;
    inst.commands.updateAttributes("dociAttachment", attrs);
    if (pos >= 0 && !isImage(inst.state.selection?.node)) {
      if (inst.state.doc.nodeAt(pos)?.type?.name === "dociAttachment") {
        inst.commands.setNodeSelection(pos);
      }
    }
  };
  // 公式动作（R-5.2.20 b）：直接插公式节点模板，落位与键入由 MathInput 按 D-TB2 接管。
  const insertMath = (display) => {
    const ok = chain().insertMathTemplate(display).run();
    if (!ok) {
      status(display ? "当前位置不能插入公式块" : "当前位置不能插入行内公式");
    }
  };
  const dispatch = (name) => void commands[name]();

  const list = [
    // --- 文件（6） ---
    defineAction({
      id: "file.new",
      label: "新建",
      group: "file",
      shortcut: { ctrl: true, key: "n" },
      icon: "new",
      run: () => dispatch("newDocument"),
    }),
    defineAction({
      id: "file.open",
      label: "打开…",
      group: "file",
      shortcut: { ctrl: true, key: "o" },
      icon: "open",
      run: () => dispatch("openDocument"),
    }),
    defineAction({
      id: "file.save",
      label: "保存",
      group: "file",
      shortcut: { ctrl: true, key: "s" },
      icon: "save",
      enabled: () => !state().readOnly,
      reason: () => (state().readOnly ? "只读文档不可保存，请用另存为" : ""),
      run: () => dispatch("saveDocument"),
    }),
    defineAction({
      id: "file.saveAs",
      label: "另存为…",
      group: "file",
      shortcut: { ctrl: true, shift: true, key: "s" },
      icon: "saveAs",
      run: () => dispatch("saveAsDocument"),
    }),
    // 导出为 HTML（作者反馈）：导出整篇文档（单文件，附件内嵌），不是导出附件。
    defineAction({
      id: "file.exportHtml",
      label: "导出为 HTML…",
      group: "file",
      run: () => dispatch("exportHtml"),
    }),
    defineAction({
      id: "file.exit",
      label: "退出",
      group: "file",
      icon: "exit",
      run: () => dispatch("quitApp"),
    }),

    // --- 编辑（8） ---
    defineAction({
      id: "edit.undo",
      label: "撤销",
      group: "edit",
      shortcut: { ctrl: true, key: "z" },
      icon: "undo",
      enabled: () => authoringBlocked() === "" && can("undo")(),
      reason: () => authoringBlocked() || (can("undo")() ? "" : "撤销栈为空"),
      run: () => chain().undo().run(),
    }),
    defineAction({
      id: "edit.redo",
      label: "重做",
      group: "edit",
      shortcut: { ctrl: true, shift: true, key: "z" },
      icon: "redo",
      enabled: () => authoringBlocked() === "" && can("redo")(),
      reason: () => authoringBlocked() || (can("redo")() ? "" : "重做栈为空"),
      run: () => chain().redo().run(),
    }),
    defineAction({
      id: "edit.cut",
      label: "剪切",
      group: "edit",
      shortcut: { ctrl: true, key: "x" },
      icon: "cut",
      enabled: () => authoringBlocked() === "" && hasSelection(),
      reason: () => authoringBlocked() || (hasSelection() ? "" : "没有选区"),
      run: () => dispatch("cutSelection"),
    }),
    defineAction({
      id: "edit.copy",
      label: "复制",
      group: "edit",
      shortcut: { ctrl: true, key: "c" },
      icon: "copy",
      enabled: () => hasSelection(),
      reason: () => (hasSelection() ? "" : "没有选区"),
      run: () => dispatch("copySelection"),
    }),
    defineAction({
      id: "edit.paste",
      label: "粘贴",
      group: "edit",
      shortcut: { ctrl: true, key: "v" },
      icon: "paste",
      ...authoring(() => dispatch("pasteClipboard")),
    }),
    defineAction({
      id: "edit.find",
      label: "查找…",
      group: "edit",
      shortcut: { ctrl: true, key: "f" },
      icon: "find",
      run: () => dispatch("openFind"),
    }),
    defineAction({
      id: "edit.replace",
      label: "替换…",
      group: "edit",
      shortcut: { ctrl: true, key: "h" },
      icon: "replace",
      run: () => dispatch("openReplace"),
    }),
    defineAction({
      id: "edit.selectAll",
      label: "全选",
      group: "edit",
      shortcut: { ctrl: true, key: "a" },
      icon: "selectAll",
      ...authoring(() => chain().selectAll().run()),
    }),

    // --- 插入（5）：附件、块模板与链接（design §2.4.8 插入菜单） ---
    defineAction({
      id: "insert.attach",
      label: "插入附件…",
      group: "insert",
      shortcut: { ctrl: true, shift: true, key: "a" },
      icon: "attach",
      enabled: () => !state().readOnly,
      reason: () => (state().readOnly ? "只读文档不可插入附件" : ""),
      run: () => dispatch("insertAttachment"),
    }),
    defineAction({
      id: "insert.table",
      label: "表格 3×3",
      group: "insert",
      icon: "table",
      ...authoring(() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
    }),
    defineAction({
      id: "insert.mathInline",
      label: "行内公式",
      group: "insert",
      icon: "inlineMath",
      ...authoring(() => insertMath(false)),
    }),
    defineAction({
      id: "insert.mathBlock",
      label: "公式块",
      group: "insert",
      icon: "blockMath",
      ...authoring(() => insertMath(true)),
    }),
    defineAction({
      id: "insert.link",
      label: "链接…",
      group: "insert",
      shortcut: { ctrl: true, key: "k" },
      icon: "link",
      ...authoring(() => dispatch("insertLink")),
    }),

    // --- 格式（10） ---
    defineAction({
      id: "format.bold",
      label: "加粗",
      group: "format",
      shortcut: { ctrl: true, key: "b" },
      icon: "bold",
      checkable: true,
      pressed: isActive("bold"),
      ...authoring(() => chain().toggleBold().run()),
    }),
    defineAction({
      id: "format.italic",
      label: "斜体",
      group: "format",
      shortcut: { ctrl: true, key: "i" },
      icon: "italic",
      checkable: true,
      pressed: isActive("italic"),
      ...authoring(() => chain().toggleItalic().run()),
    }),
    // 下划线只留在注册表供快捷键与菜单之外的入口使用，工具栏 15 项里没有它（R-5.2.19）。
    defineAction({
      id: "format.underline",
      label: "下划线",
      group: "format",
      shortcut: { ctrl: true, key: "u" },
      icon: "underline",
      checkable: true,
      pressed: isActive("underline"),
      ...authoring(() => chain().toggleUnderline().run()),
    }),
    defineAction({
      id: "format.strike",
      label: "删除线",
      group: "format",
      icon: "strike",
      checkable: true,
      pressed: isActive("strike"),
      ...authoring(() => chain().toggleStrike().run()),
    }),
    defineAction({
      id: "format.code",
      label: "行内代码",
      group: "format",
      icon: "code",
      checkable: true,
      pressed: isActive("code"),
      ...authoring(() => chain().toggleCode().run()),
    }),
    defineAction({
      id: "format.quote",
      label: "引用",
      group: "format",
      icon: "quote",
      checkable: true,
      pressed: isActive("blockquote"),
      ...authoring(() => chain().toggleBlockquote().run()),
    }),
    defineAction({
      id: "format.bulletList",
      label: "无序列表",
      group: "format",
      icon: "bulletList",
      checkable: true,
      pressed: isActive("bulletList"),
      ...authoring(() => chain().toggleBulletList().run()),
    }),
    defineAction({
      id: "format.orderedList",
      label: "有序列表",
      group: "format",
      icon: "orderedList",
      checkable: true,
      pressed: isActive("orderedList"),
      ...authoring(() => chain().toggleOrderedList().run()),
    }),
    defineAction({
      id: "format.taskList",
      label: "任务列表",
      group: "format",
      icon: "taskList",
      checkable: true,
      pressed: isActive("taskList"),
      ...authoring(() => chain().toggleTaskList().run()),
    }),
    defineAction({
      id: "format.codeBlock",
      label: "代码块",
      group: "format",
      icon: "codeBlock",
      checkable: true,
      pressed: isActive("codeBlock"),
      ...authoring(() => chain().toggleCodeBlock().run()),
    }),
    // 多级标题编号（作者反馈）：按全文大纲刷新 1 / 1.1 / 1.1.1 编号。
    defineAction({
      id: "format.numbering",
      label: "多级标题编号",
      group: "format",
      icon: "numbering",
      ...authoring(() => dispatch("headingNumbering")),
    }),

    // --- 标题（8）：菜单是 format.heading 子菜单，工具栏是同一个动作的下拉。 ---
    defineAction({
      id: "format.heading",
      label: "标题",
      group: "heading",
      icon: "heading",
      checkable: true,
      pressed: isActive("heading"),
      ...authoring(() => {}),
    }),
    defineAction({
      id: "heading.paragraph",
      label: "正文",
      group: "heading",
      checkable: true,
      pressed: isActive("paragraph"),
      ...authoring(() => chain().setParagraph().run()),
    }),
    ...[1, 2, 3, 4, 5, 6].map((level) =>
      defineAction({
        id: `heading.h${level}`,
        label: `标题 ${level}`,
        group: "heading",
        checkable: true,
        pressed: isActive("heading", { level }),
        ...authoring(() => chain().toggleHeading({ level }).run()),
      }),
    ),

    // --- 视图（9）：只有所见即所得与 Markdown 源码两种，禁止第三视图（R-5.2.8）。 ---
    defineAction({
      id: "view.wysiwyg",
      label: "所见即所得",
      group: "view",
      icon: "wysiwyg",
      checkable: true,
      pressed: () => view() === "wysiwyg",
      enabled: () => view() !== "wysiwyg",
      reason: () => (view() === "wysiwyg" ? "已在所见即所得视图" : ""),
      run: () => dispatch("switchView"),
    }),
    defineAction({
      id: "view.source",
      label: "Markdown 源码",
      group: "view",
      // 切换键挂在源码项上，菜单里只出现一次（design §2.4.8）。
      shortcut: { ctrl: true, shift: true, key: "v" },
      icon: "source",
      checkable: true,
      pressed: () => view() === "source",
      run: () => dispatch("switchView"),
    }),
    defineAction({
      id: "view.sidebar",
      label: "侧栏",
      group: "view",
      icon: "sidebar",
      checkable: true,
      pressed: () => sidebar(),
      run: () => dispatch("toggleSidebar"),
    }),
    defineAction({
      id: "view.skin",
      label: "皮肤",
      group: "view",
      icon: "skin",
      checkable: false,
      run: () => {},
    }),
    ...[
      ["win11-light", "Windows 11 浅色"],
      ["win11-dark", "Windows 11 深色"],
      ["fluent2", "Fluent 2"],
      ["carbon", "Carbon"],
      ["system", "跟随系统"],
    ].map(([skin, label]) =>
      defineAction({
        id: `view.skin.${skin}`,
        label,
        group: "view",
        checkable: true,
        pressed: () =>
          skin === "system"
            ? prefs().followSystem === true
            : prefs().followSystem !== true && prefs().skin === skin,
        run: () => commands.setSkinChoice(skin),
      }),
    ),

    // --- 表格（9）：光标在表格内时由上下文工具条呈现（tabletools.js），不进菜单与 #toolbar。 ---
    ...[
      ["table.addRowBefore", "上方插入行", "addRowBefore"],
      ["table.addRowAfter", "下方插入行", "addRowAfter"],
      ["table.addColumnBefore", "左侧插入列", "addColumnBefore"],
      ["table.addColumnAfter", "右侧插入列", "addColumnAfter"],
      ["table.deleteRow", "删除当前行", "deleteRow"],
      ["table.deleteColumn", "删除当前列", "deleteColumn"],
      ["table.mergeCells", "合并单元格", "mergeCells"],
      ["table.splitCell", "拆分单元格", "splitCell"],
      ["table.deleteTable", "删除表格", "deleteTable"],
    ].map(([id, label, command]) =>
      defineAction({
        id,
        label,
        group: "table",
        enabled: () => authoringBlocked() === "" && inTable() && can(command)(),
        reason: () => {
          const cause = authoringBlocked();
          if (cause) {
            return cause;
          }
          if (!inTable()) {
            return "光标不在表格内";
          }
          return can(command)() ? "" : "当前表格不支持该操作";
        },
        run: () => chain()[command]().run(),
      }),
    ),

    // --- 图片布局（9）：选中图片附件后由上下文工具条呈现（imagelayout.js），不进菜单与 #toolbar。 ---
    ...[
      ["25%", "宽度 25%"],
      ["50%", "宽度 50%"],
      ["75%", "宽度 75%"],
      ["100%", "宽度 100%"],
    ].map(([width, label]) =>
      defineAction({
        id: `image.width.${width.replace("%", "")}`,
        label,
        group: "image",
        checkable: true,
        pressed: () => selectedImage()?.attrs.width === width,
        enabled: () => imageBlocked() === "",
        reason: imageBlocked,
        run: () => setImageAttrs({ width }),
      }),
    ),
    defineAction({
      id: "image.width.reset",
      label: "原始宽度",
      group: "image",
      checkable: true,
      pressed: () => (selectedImage()?.attrs.width ?? "") === "",
      enabled: () => imageBlocked() === "",
      reason: imageBlocked,
      run: () => setImageAttrs({ width: "" }),
    }),
    ...[
      ["left", "左对齐"],
      ["center", "居中对齐"],
      ["right", "右对齐"],
    ].map(([align, label]) =>
      defineAction({
        id: `image.align.${align}`,
        label,
        group: "image",
        checkable: true,
        pressed: () => selectedImage()?.attrs.align === align,
        enabled: () => imageBlocked() === "",
        reason: imageBlocked,
        run: () => setImageAttrs({ align }),
      }),
    ),
    defineAction({
      id: "image.align.reset",
      label: "默认对齐",
      group: "image",
      checkable: true,
      pressed: () => (selectedImage()?.attrs.align ?? "") === "",
      enabled: () => imageBlocked() === "",
      reason: imageBlocked,
      run: () => setImageAttrs({ align: "" }),
    }),

    // --- 帮助（2） ---
    defineAction({
      id: "help.about",
      label: "关于 doci",
      group: "help",
      icon: "about",
      run: () => dispatch("about"),
    }),
    defineAction({
      id: "help.shortcuts",
      label: "快捷键一览",
      group: "help",
      icon: "keyboard",
      run: () => dispatch("showShortcuts"),
    }),

    // --- 附件（1）：列表刷新不在菜单里，仍保留给工具栏之外的入口与快捷键表。 ---
    defineAction({
      id: "attach.refresh",
      label: "刷新附件列表",
      group: "attach",
      icon: "refresh",
      run: () => dispatch("refreshAttachments"),
    }),

    // --- 应用（1）：轮换皮肤是快速入口，菜单里改走 view.skin 子菜单。 ---
    defineAction({
      id: "app.skin",
      label: "轮换皮肤",
      group: "app",
      icon: "skin",
      run: () => dispatch("cycleSkin"),
    }),
  ];

  const byId = new Map(list.map((action) => [action.id, action]));
  // 菜单的 aria-checked、工具栏的 aria-pressed 与快捷键拦截都从这一处取数。
  const stateOf = (id) => {
    const action = byId.get(id);
    if (!action) {
      return { enabled: false, reason: `未知动作 ${id}`, pressed: false };
    }
    return { enabled: action.enabled(), reason: action.reason(), pressed: action.pressed() };
  };
  return {
    list,
    get: (id) => byId.get(id) ?? null,
    stateOf,
    /**
     * 三个入口共用的执行口：先看启用条件，不可用时把原因说到状态栏，不静默忽略。
     * @param {string} id 动作 id
     * @returns {Promise<boolean>} 是否真的执行了
     */
    run: async (id) => {
      const action = byId.get(id);
      if (!action) {
        status(`未知动作 ${id}`);
        return false;
      }
      const snapshot = stateOf(id);
      if (!snapshot.enabled) {
        status(`${action.label}不可用`, snapshot.reason);
        return false;
      }
      await action.run();
      return true;
    },
  };
}