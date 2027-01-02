package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// TestPickExportHtmlPath covers the dialog half of the single-file HTML export:
// the default name is the document title plus .html (a .doci suffix is swapped,
// other suffixes get .html appended), a cancelled dialog writes nothing and the
// answer is checked like a document save path.
func TestPickExportHtmlPath(t *testing.T) {
	dir := t.TempDir()
	up := dir + string(filepath.Separator) + ".." + string(filepath.Separator) + "报表.html"
	cases := []struct {
		name  string
		arg   string
		reply []string
		def   string
		want  string
		code  string
	}{
		{"title plus extension", "报表", []string{filepath.Join(dir, "报表.html")},
			"报表.html", filepath.Join(dir, "报表.html"), ""},
		{"doci suffix swapped", "报表.doci", []string{filepath.Join(dir, "报表.html")},
			"报表.html", filepath.Join(dir, "报表.html"), ""},
		{"html suffix kept", "报表.html", []string{filepath.Join(dir, "报表.html")},
			"报表.html", filepath.Join(dir, "报表.html"), ""},
		{"htm suffix kept", "报表.htm", []string{filepath.Join(dir, "报表.htm")},
			"报表.htm", filepath.Join(dir, "报表.htm"), ""},
		{"other suffix gets html", "报表.xlsx", []string{filepath.Join(dir, "报表.xlsx.html")},
			"报表.xlsx.html", filepath.Join(dir, "报表.xlsx.html"), ""},
		{"empty title falls back", "", []string{filepath.Join(dir, "未命名文档.html")},
			"未命名文档.html", filepath.Join(dir, "未命名文档.html"), ""},
		{"missing extension added", "报表", []string{filepath.Join(dir, "报表")},
			"报表.html", filepath.Join(dir, "报表.html"), ""},
		{"cancel", "报表", nil, "报表.html", "", CodeCancel},
		{"empty answer refused", "报表", []string{"   "}, "报表.html", "", docfile.CodeBadArg},
		{"relative refused", "报表", []string{"报表.html"}, "报表.html", "", docfile.CodeBadArg},
		{"walking up refused", "报表", []string{up}, "报表.html", "", docfile.CodeBadArg},
		{"doci answer refused", "报表", []string{filepath.Join(dir, "报表.doci")},
			"报表.html", "", docfile.CodeBadArg},
		{"extension only refused", "报表", []string{filepath.Join(dir, ".html")},
			"报表.html", "", docfile.CodeBadArg},
	}
	for _, c := range cases {
		var mode PickMode
		var asked string
		svc := &AppService{PickDialog: answerDialog(&mode, &asked, c.reply)}
		reply := svc.PickExportHtmlPath(NameArg{Name: c.arg})
		if mode != PickExportHtmlMode {
			t.Fatalf("%s: mode = %d, want export html", c.name, mode)
		}
		if asked != c.def {
			t.Fatalf("%s: default name = %q, want %q", c.name, asked, c.def)
		}
		if strings.ContainsAny(asked, `\/`) {
			t.Fatalf("%s: default name carries a folder: %q", c.name, asked)
		}
		if c.code != "" {
			if reply.OK || reply.Code != c.code || reply.Path != "" {
				t.Fatalf("%s: reply = %+v, want code %q", c.name, reply, c.code)
			}
			continue
		}
		if !reply.OK || reply.Path != c.want {
			t.Fatalf("%s: reply = %+v, want path %q", c.name, reply, c.want)
		}
	}

	var title string
	svc := &AppService{PickDialog: func(_ PickMode, _ string, shown string) ([]string, error) {
		title = shown
		return nil, nil
	}}
	if reply := svc.PickExportHtmlPath(NameArg{Name: "报表"}); reply.Code != CodeCancel {
		t.Fatalf("cancel = %+v, want %q", reply, CodeCancel)
	}
	if title != "导出为 HTML" {
		t.Fatalf("title = %q, want %q", title, "导出为 HTML")
	}
	if reply := (&AppService{PickDialog: answerDialog(new(PickMode), new(string), nil)}).
		PickExportHtmlPath(NameArg{Name: "报表"}); reply.Message != "已取消导出" {
		t.Fatalf("cancel message = %q, want %q", reply.Message, "已取消导出")
	}

	svc = &AppService{PickDialog: func(PickMode, string, string) ([]string, error) {
		return nil, errStub{}
	}}
	if reply := svc.PickExportHtmlPath(NameArg{Name: "报表"}); reply.OK || reply.Code != docfile.CodeIO {
		t.Fatalf("dialog error = %+v, want %q", reply, docfile.CodeIO)
	}
}

// TestExportHtml covers the write half of the single-file HTML export: the page
// text lands byte for byte at the checked path, a missing extension becomes
// .html, an existing file is replaced, and nothing is left behind when the
// payload or the path is refused.
func TestExportHtml(t *testing.T) {
	dir := t.TempDir()
	svc := &AppService{}
	page := "<!doctype html>\r\n<html><body>报表</body></html>\n"

	// 不带扩展名的目标补上 .html，正文按字节原样落盘。
	target := filepath.Join(dir, "报表")
	if reply := svc.ExportHtml(HtmlExportArg{Path: target, Html: page}); !reply.OK {
		t.Fatalf("export: %+v", reply)
	}
	got, err := os.ReadFile(target + ".html")
	if err != nil {
		t.Fatalf("read export: %v", err)
	}
	if string(got) != page {
		t.Fatalf("exported %q, want %q", got, page)
	}
	if _, err := os.Stat(target + ".html.doci-export"); !os.IsNotExist(err) {
		t.Fatalf("temporary file left behind: %v", err)
	}

	// 已有文件被整体替换。
	if reply := svc.ExportHtml(HtmlExportArg{Path: target + ".html", Html: "<p>新</p>"}); !reply.OK {
		t.Fatalf("overwrite: %+v", reply)
	}
	got, err = os.ReadFile(target + ".html")
	if err != nil {
		t.Fatalf("read overwrite: %v", err)
	}
	if string(got) != "<p>新</p>" {
		t.Fatalf("overwritten %q, want %q", got, "<p>新</p>")
	}

	// Refusals: an empty payload and a bad path fail without leaving a file.
	cases := []struct {
		name string
		arg  HtmlExportArg
		code string
	}{
		{"empty payload", HtmlExportArg{Path: filepath.Join(dir, "空.html"), Html: "   "},
			docfile.CodeBadArg},
		{"empty path", HtmlExportArg{Path: "", Html: page}, docfile.CodeBadArg},
		{"relative path", HtmlExportArg{Path: "报表.html", Html: page}, docfile.CodeBadArg},
		{"doci target", HtmlExportArg{Path: filepath.Join(dir, "报表.doci"), Html: page},
			docfile.CodeBadArg},
	}
	for _, c := range cases {
		if reply := svc.ExportHtml(c.arg); reply.OK || reply.Code != c.code {
			t.Fatalf("%s: reply = %+v, want code %q", c.name, reply, c.code)
		}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read dir: %v", err)
	}
	if len(entries) != 1 || entries[0].Name() != "报表.html" {
		names := make([]string, 0, len(entries))
		for _, entry := range entries {
			names = append(names, entry.Name())
		}
		t.Fatalf("refused exports left files behind: %v", names)
	}
}