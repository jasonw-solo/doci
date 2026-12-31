package docfile

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

// designCases lists the design 2.7 rows owned by this package.
func designCases() []UserText {
	return []UserText{
		{CodeNotDoci, "不是 doci 文档或文件已损坏", "仅支持 `.doci`"},
		{CodeContainerStructure, "文档结构不完整", "该文件可能由其他工具改写"},
		{CodeUnsafeEntry, "文档包含非法内部路径，已拒绝打开", "请联系文档提供者"},
		{CodeContainerBomb, "文档体积异常，已中止打开", "请确认文件来源"},
		{
			Code:    CodeIntegrity,
			Message: "文件完整性校验失败，可能已被修改或损坏",
			Hint:    "从备份恢复；或另存为新文档",
		},
		{CodeFormatTooNew, "文档由更高版本的 doci 创建", "升级 doci 后再打开"},
		{CodeLimitExceeded, "已达文档容量上限", "移除部分附件或拆分文档"},
		{CodeAttachTooLarge, "附件超过 256MB 上限", "压缩后再插入"},
		{CodeAttachEmpty, "附件为空文件，无法插入", "重新选择文件"},
		{CodeAttachMissing, "附件不存在（引用失效）", "从附件列表中移除该引用"},
		{CodeAttachCorrupt, "附件内容损坏，无法预览/导出", "从备份恢复或移除"},
		{CodeBadArg, "请求参数无效", "重启 doci"},
		{CodeFileMissing, "文件不存在", "已从最近列表移除"},
		{CodeFileLocked, "文件正被占用，请关闭占用程序后重试", "另存为"},
		{CodeDiskFull, "磁盘空间不足（需要 X MB，可用 Y MB）", "清理磁盘或另存到其他位置"},
		{CodeReadOnly, "文件为只读，无法保存", "另存为 / 取消只读属性"},
		{CodeInternal, "程序内部错误", "已记录日志，可继续编辑"},
		{CodeConfirmRequired, "需要确认", "确认后继续，取消则不做任何改动"},
		{CodeIO, "读写文件失败", "查看详情 / 另存为"},
		{CodeShellExec, "无法用系统默认程序打开", "已导出，请手动打开"},
		{WarnFormatMinor, "已以只读方式打开（新版本特性不可编辑）", "升级 doci 后可保存"},
		{WarnAttachSkipped, "1 个附件损坏（可点击查看）", "定位到附件卡片"},
		{CodeCancel, "已取消打开", ""},
		{CodeSessionNone, "当前没有打开的文档", "新建或打开文档"},
		{CodeSessionBusy, "上一个操作尚未完成", "稍候再试"},
		{CodeUnsavedConflict, "当前文档有未保存修改", "保存并打开 / 放弃 / 取消"},
		{CodeForwardTimeout, "另一实例未响应，请手动关闭后重试", ""},
	}
}

func TestErrorCode(t *testing.T) {
	seen := make(map[string]UserText, len(designCases()))
	for _, want := range designCases() {
		if _, dup := seen[want.Code]; dup {
			t.Fatalf("duplicate mapping for %q", want.Code)
		}
		seen[want.Code] = want
		got := Describe(want.Code)
		if got != want {
			t.Errorf("Describe(%q) = %+v, want %+v", want.Code, got, want)
		}
	}
	if len(messages) != len(designCases()) {
		t.Errorf("%d mapped codes, %d expected", len(messages), len(designCases()))
	}
}

func TestErrorCodeUnknownFallsBackToIO(t *testing.T) {
	got := Describe("E_NOT_A_REAL_CODE")
	if got.Code != CodeIO {
		t.Errorf("code = %q, want %q", got.Code, CodeIO)
	}
	if got.Message != "读写文件失败" {
		t.Errorf("message = %q", got.Message)
	}
	if got := Described(errors.New("boom")); got.Code != CodeIO {
		t.Errorf("Described(plain error) code = %q, want %q", got.Code, CodeIO)
	}
	if got := Described(nil); got.Code != "" || got.Message != "" || got.Hint != "" {
		t.Errorf("Described(nil) = %+v, want the zero value", got)
	}
}

func TestErrorCodeKnownError(t *testing.T) {
	err := errorf(CodeIntegrity, "entry %q does not match", EntryContent)
	if got := Described(err); got.Code != CodeIntegrity {
		t.Fatalf("code = %q, want %q", got.Code, CodeIntegrity)
	}
}

func TestErrorDetailHasNoPayload(t *testing.T) {
	const body = "SECRET-BODY-TEXT"
	const asset = "SECRET-ASSET-BYTES"

	t.Run("body", func(t *testing.T) {
		entries := snapshot(t, sampleContainer(t, nil))
		for i := range entries {
			if entries[i].name == EntryContent {
				entries[i].data = []byte(body + "\n")
			}
		}
		raw := rebuildContainer(t, entries)
		_, err := Read(bytes.NewReader(raw), int64(len(raw)))
		var ce *Error
		if !errors.As(err, &ce) {
			t.Fatalf("error = %v, want a container error", err)
		}
		if CodeOf(err) != CodeIntegrity {
			t.Fatalf("code = %q, want %q", CodeOf(err), CodeIntegrity)
		}
		if strings.Contains(ce.Detail, body) {
			t.Errorf("detail %q leaks body text", ce.Detail)
		}
		if len(ce.Detail) > 200 {
			t.Errorf("detail is %d bytes", len(ce.Detail))
		}
	})

	t.Run("asset", func(t *testing.T) {
		entries := snapshot(t, sampleContainer(t, nil))
		target := AssetsDir + "k3m9f2a1.xlsx"
		for i := range entries {
			if entries[i].name == target {
				entries[i].data = []byte(asset)
			}
		}
		raw := rebuildContainer(t, entries)
		res, err := Read(bytes.NewReader(raw), int64(len(raw)))
		if err != nil {
			t.Fatalf("Read: %v", err)
		}
		if len(res.Skipped) != 1 {
			t.Fatalf("skipped = %v", res.Skipped)
		}
		if strings.Contains(res.Skipped[0].Reason, asset) {
			t.Errorf("reason %q leaks attachment bytes", res.Skipped[0].Reason)
		}
	})
}
