package app

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// answerDialog builds a stub that records the mode and default name the picker
// asked for and answers with reply, which is how the tests stand in for a
// native dialog that cannot run headless (design 2.2.4).
func answerDialog(mode *PickMode, name *string, reply []string) func(PickMode, string, string) ([]string, error) {
	return func(m PickMode, defaultName, _ string) ([]string, error) {
		*mode = m
		*name = defaultName
		return reply, nil
	}
}

// TestPickSaveDocAs covers R-5.1.16 a/b and design 2.2.4: the default name is
// the title plus .doci (an empty title falls back to the unnamed document
// title), no start directory is passed, and the answer is checked before it is
// handed to the save path.
func TestPickSaveDocAs(t *testing.T) {
	dir := t.TempDir()
	// The native dialog normalises paths, so a walking-up answer only exists
	// for a page that bypasses it: build the segment by hand.
	up := dir + string(filepath.Separator) + ".." + string(filepath.Separator) + "报表.doci"
	cases := []struct {
		name  string
		arg   string
		reply []string
		def   string
		want  string
		code  string
	}{
		{"title plus extension", "报表", []string{filepath.Join(dir, "报表.doci")},
			"报表.doci", filepath.Join(dir, "报表.doci"), ""},
		{"extension not doubled", "报表.doci", []string{filepath.Join(dir, "报表.doci")},
			"报表.doci", filepath.Join(dir, "报表.doci"), ""},
		{"empty title falls back", "", []string{filepath.Join(dir, "未命名文档.doci")},
			"未命名文档.doci", filepath.Join(dir, "未命名文档.doci"), ""},
		{"missing extension added", "报表", []string{filepath.Join(dir, "报表")},
			"报表.doci", filepath.Join(dir, "报表.doci"), ""},
		{"upper case extension kept", "报表", []string{filepath.Join(dir, "报表.DOCI")},
			"报表.doci", filepath.Join(dir, "报表.DOCI"), ""},
		{"cancel", "报表", nil, "报表.doci", "", CodeCancel},
		{"empty answer refused", "报表", []string{"   "}, "报表.doci", "", docfile.CodeBadArg},
		{"relative refused", "报表", []string{"报表.doci"}, "报表.doci", "", docfile.CodeBadArg},
		{"walking up refused", "报表", []string{up},
			"报表.doci", "", docfile.CodeBadArg},
		{"other extension refused", "报表", []string{filepath.Join(dir, "报表.md")},
			"报表.doci", "", docfile.CodeBadArg},
		{"extension only refused", "报表", []string{filepath.Join(dir, ".doci")},
			"报表.doci", "", docfile.CodeBadArg},
	}
	for _, c := range cases {
		var mode PickMode
		var asked string
		svc := &AppService{PickDialog: answerDialog(&mode, &asked, c.reply)}
		reply := svc.PickSaveDocAs(NameArg{Name: c.arg})
		if mode != PickSaveDocMode {
			t.Fatalf("%s: mode = %d, want save", c.name, mode)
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
}

// TestPickOpenDoc covers the open dialog: one document at a time, a cancelled
// dialog answers CANCEL, and a dialog error is E_IO.
func TestPickOpenDoc(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "a.doci")
	var mode PickMode
	svc := &AppService{PickDialog: answerDialog(&mode, new(string), []string{doc})}
	if reply := svc.PickOpenDoc(); !reply.OK || reply.Path != doc {
		t.Fatalf("reply = %+v, want %q", reply, doc)
	}
	if mode != PickOpenDocMode {
		t.Fatalf("mode = %d, want open", mode)
	}

	svc = &AppService{PickDialog: answerDialog(&mode, new(string), nil)}
	if reply := svc.PickOpenDoc(); reply.OK || reply.Code != CodeCancel {
		t.Fatalf("cancel = %+v, want %q", reply, CodeCancel)
	}

	svc = &AppService{PickDialog: func(PickMode, string, string) ([]string, error) {
		return nil, errStub{}
	}}
	if reply := svc.PickOpenDoc(); reply.OK || reply.Code != docfile.CodeIO {
		t.Fatalf("dialog error = %+v, want %q", reply, docfile.CodeIO)
	}
}

// TestPickInsertFiles covers the multi-file insert dialog (Ctrl+Shift+A).
func TestPickInsertFiles(t *testing.T) {
	dir := t.TempDir()
	want := []string{filepath.Join(dir, "a.png"), filepath.Join(dir, "b.xlsx")}
	var mode PickMode
	svc := &AppService{PickDialog: answerDialog(&mode, new(string), want)}
	reply := svc.PickInsertFiles()
	if !reply.OK || len(reply.Paths) != 2 || reply.Paths[1] != want[1] {
		t.Fatalf("reply = %+v, want %v", reply, want)
	}
	if mode != PickInsertFilesMode {
		t.Fatalf("mode = %d, want insert files", mode)
	}

	svc = &AppService{PickDialog: answerDialog(&mode, new(string), nil)}
	if reply := svc.PickInsertFiles(); reply.OK || reply.Code != CodeCancel || len(reply.Paths) != 0 {
		t.Fatalf("cancel = %+v, want %q without paths", reply, CodeCancel)
	}
}

// TestPickExportPath covers the dialog half of R-5.3.8: the default name is the
// attachment's own name, a name the author left without an extension gets the
// original one, and a cancelled dialog writes nothing.
func TestPickExportPath(t *testing.T) {
	dir := t.TempDir()
	cases := []struct {
		name   string
		arg    string
		picked []string
		want   string
		code   string
	}{
		{"typed name kept", "报表.xlsx",
			[]string{filepath.Join(dir, "报表-副本.xlsx")}, filepath.Join(dir, "报表-副本.xlsx"), ""},
		{"extension restored", "报表.xlsx",
			[]string{filepath.Join(dir, "报表-副本")}, filepath.Join(dir, "报表-副本.xlsx"), ""},
		{"cancel", "报表.xlsx", nil, "", CodeCancel},
		{"doci refused", "报表.xlsx", []string{filepath.Join(dir, "x.doci")}, "", docfile.CodeBadArg},
	}
	for _, c := range cases {
		var asked string
		svc := &AppService{PickDialog: answerDialog(new(PickMode), &asked, c.picked)}
		reply := svc.PickExportPath(NameArg{Name: c.arg})
		if asked != c.arg {
			t.Fatalf("%s: default name = %q, want %q", c.name, asked, c.arg)
		}
		if c.code != "" {
			if reply.OK || reply.Code != c.code {
				t.Fatalf("%s: reply = %+v, want code %q", c.name, reply, c.code)
			}
			continue
		}
		if !reply.OK || reply.Path != c.want {
			t.Fatalf("%s: reply = %+v, want path %q", c.name, reply, c.want)
		}
	}
}

// errStub stands in for a dialog that failed to open.
type errStub struct{}

// Error satisfies error.
func (errStub) Error() string { return "dialog unavailable" }
