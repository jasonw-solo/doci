package docfile

// UserText is the user-visible rendering of a stable code: a short message and
// an actionable hint (design 2.7). Detail never appears here; it stays in the
// log and the "details" fold.
type UserText struct {
	Code    string
	Message string
	Hint    string
}

// message is one row of the design 2.7 table.
type message struct {
	text string
	hint string
}

// messages maps every code this package can return to its design 2.7 text,
// copied verbatim. Codes owned by other packages are deliberately absent.
var messages = map[string]message{
	CodeNotDoci: {
		text: "不是 doci 文档或文件已损坏",
		hint: "仅支持 `.doci`",
	},
	CodeContainerStructure: {
		text: "文档结构不完整",
		hint: "该文件可能由其他工具改写",
	},
	CodeUnsafeEntry: {
		text: "文档包含非法内部路径，已拒绝打开",
		hint: "请联系文档提供者",
	},
	CodeContainerBomb: {
		text: "文档体积异常，已中止打开",
		hint: "请确认文件来源",
	},
	CodeIntegrity: {
		text: "文件完整性校验失败，可能已被修改或损坏",
		hint: "从备份恢复；或另存为新文档",
	},
	CodeFormatTooNew: {
		text: "文档由更高版本的 doci 创建",
		hint: "升级 doci 后再打开",
	},
	CodeLimitExceeded: {
		text: "已达文档容量上限",
		hint: "移除部分附件或拆分文档",
	},
	CodeAttachTooLarge: {
		text: "附件超过 256MB 上限",
		hint: "压缩后再插入",
	},
	CodeAttachEmpty: {
		text: "附件为空文件，无法插入",
		hint: "重新选择文件",
	},
	CodeAttachMissing: {
		text: "附件不存在（引用失效）",
		hint: "从附件列表中移除该引用",
	},
	CodeAttachCorrupt: {
		text: "附件内容损坏，无法预览/导出",
		hint: "从备份恢复或移除",
	},
	CodeBadArg: {
		text: "请求参数无效",
		hint: "重启 doci",
	},
	CodeFileMissing: {
		text: "文件不存在",
		hint: "已从最近列表移除",
	},
	CodeFileLocked: {
		text: "文件正被占用，请关闭占用程序后重试",
		hint: "另存为",
	},
	CodeDiskFull: {
		text: "磁盘空间不足（需要 X MB，可用 Y MB）",
		hint: "清理磁盘或另存到其他位置",
	},
	CodeReadOnly: {
		text: "文件为只读，无法保存",
		hint: "另存为 / 取消只读属性",
	},
	CodeInternal: {
		text: "程序内部错误",
		hint: "已记录日志，可继续编辑",
	},
	CodeConfirmRequired: {
		text: "需要确认",
		hint: "确认后继续，取消则不做任何改动",
	},
	CodeIO: {
		text: "读写文件失败",
		hint: "查看详情 / 另存为",
	},
	CodeShellExec: {
		text: "无法用系统默认程序打开",
		hint: "已导出，请手动打开",
	},
	WarnFormatMinor: {
		text: "已以只读方式打开（新版本特性不可编辑）",
		hint: "升级 doci 后可保存",
	},
	WarnAttachSkipped: {
		text: "1 个附件损坏（可点击查看）",
		hint: "定位到附件卡片",
	},
	CodeCancel: {
		text: "已取消打开",
		hint: "",
	},
	CodeSessionNone: {
		text: "当前没有打开的文档",
		hint: "新建或打开文档",
	},
	CodeSessionBusy: {
		text: "上一个操作尚未完成",
		hint: "稍候再试",
	},
	CodeUnsavedConflict: {
		text: "当前文档有未保存修改",
		hint: "保存并打开 / 放弃 / 取消",
	},
	CodeForwardTimeout: {
		text: "另一实例未响应，请手动关闭后重试",
		hint: "",
	},
}

// Describe returns the user-visible text for code. An unknown code is reported
// as CodeIO, the generic read/write failure row; the empty code means success
// and has no text.
func Describe(code string) UserText {
	if code == "" {
		return UserText{}
	}
	m, ok := messages[code]
	if !ok {
		return UserText{Code: CodeIO, Message: messages[CodeIO].text, Hint: messages[CodeIO].hint}
	}
	return UserText{Code: code, Message: m.text, Hint: m.hint}
}

// Described returns the user-visible text for err as classified by CodeOf.
func Described(err error) UserText {
	return Describe(CodeOf(err))
}
