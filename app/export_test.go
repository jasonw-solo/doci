package app

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jasonw-solo/doci/internal/attach"
	"github.com/jasonw-solo/doci/internal/docfile"
)

// TestExportAttachment covers R-5.3.8 through the session: the author's name is
// kept, a name without an extension gets the original one, and the container is
// left byte for byte as it was.
func TestExportAttachment(t *testing.T) {
	s, container := attachContainer(t)
	before, err := docfile.ReadFile(container)
	if err != nil {
		t.Fatalf("read before: %v", err)
	}
	dir := t.TempDir()

	// A name without an extension lands as 图.png.
	target := filepath.Join(dir, "图-副本")
	if err := s.ExportAttachment(ExportArg{AttachmentID: "k3m9f2a1", Path: target}); err != nil {
		t.Fatalf("export: %v", err)
	}
	got, err := os.ReadFile(target + ".png")
	if err != nil {
		t.Fatalf("read export: %v", err)
	}
	if string(got) != attachBody {
		t.Fatalf("exported %q, want %q", got, attachBody)
	}

	// A typed extension is kept as typed.
	typed := filepath.Join(dir, "图-副本.bin")
	if err := s.ExportAttachment(ExportArg{AttachmentID: "k3m9f2a1", Path: typed}); err != nil {
		t.Fatalf("export typed: %v", err)
	}
	if _, err := os.Stat(typed); err != nil {
		t.Fatalf("typed target missing: %v", err)
	}

	// The manifest still describes the entry the same way.
	after, err := docfile.ReadFile(container)
	if err != nil {
		t.Fatalf("read after: %v", err)
	}
	if len(after.Document.Attachments) != len(before.Document.Attachments) {
		t.Fatalf("attachment count = %d, want %d", len(after.Document.Attachments), len(before.Document.Attachments))
	}
	was, now := before.Document.Attachments[0], after.Document.Attachments[0]
	if was.Digest != now.Digest || was.Size != now.Size || was.Entry != now.Entry {
		t.Fatalf("container changed: %+v -> %+v", was, now)
	}

	// Refusals: an unknown id, a relative path and a .doci target all fail and
	// leave nothing behind.
	cases := []struct {
		name string
		arg  ExportArg
		code string
	}{
		{"unknown id", ExportArg{AttachmentID: "ffffffff", Path: filepath.Join(dir, "x.png")}, docfile.CodeAttachMissing},
		{"relative path", ExportArg{AttachmentID: "k3m9f2a1", Path: "x.png"}, docfile.CodeBadArg},
		{"doci target", ExportArg{AttachmentID: "k3m9f2a1", Path: filepath.Join(dir, "x.doci")}, docfile.CodeBadArg},
	}
	for _, c := range cases {
		if code := docfile.CodeOf(s.ExportAttachment(c.arg)); code != c.code {
			t.Fatalf("%s: code = %q, want %q", c.name, code, c.code)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "x.png")); !os.IsNotExist(err) {
		t.Fatalf("refused export left a file behind: %v", err)
	}
}

// TestExportPending covers the attachment inserted since the last save: it has
// no container entry yet, so the bytes come from memory and the document is not
// saved as a side effect of exporting (R-5.3.8).
func TestExportPending(t *testing.T) {
	s := NewSession("doci test")
	payload := []byte("待保存附件")
	item := attach.Item{
		Name:   "待保存.txt",
		Ext:    "txt",
		Size:   int64(len(payload)),
		MIME:   "text/plain",
		Digest: strings.Repeat("a", 64),
		Data:   payload,
	}
	added, err := s.AddAttachments([]attach.Item{item}, false)
	if err != nil {
		t.Fatalf("add: %v", err)
	}
	target := filepath.Join(t.TempDir(), "待保存-副本")
	if err := s.ExportAttachment(ExportArg{AttachmentID: added[0].Record.ID, Path: target}); err != nil {
		t.Fatalf("export: %v", err)
	}
	got, err := os.ReadFile(target + ".txt")
	if err != nil {
		t.Fatalf("read export: %v", err)
	}
	if string(got) != string(payload) {
		t.Fatalf("exported %q, want %q", got, payload)
	}
	// 导出不得保存文档：会话仍没有路径，附件仍在清单里等着下次保存。
	state := s.State()
	if state.Path != "" {
		t.Fatalf("export saved the document to %q", state.Path)
	}
	list := s.Attachments().Items
	if len(list) != 1 || list[0].ID != added[0].Record.ID {
		t.Fatalf("attachment left the list: %+v", list)
	}
}

// TestExportUnsaved checks that a document that was never saved has no entry to
// copy out, so the page reports a missing attachment instead of writing a file.
func TestExportUnsaved(t *testing.T) {
	s := NewSession("doci test")
	arg := ExportArg{AttachmentID: "k3m9f2a1", Path: filepath.Join(t.TempDir(), "x.png")}
	if code := docfile.CodeOf(s.ExportAttachment(arg)); code != docfile.CodeAttachMissing {
		t.Fatalf("code = %q, want %q", code, docfile.CodeAttachMissing)
	}
}

// TestExportPendingFile covers the attachment inserted from a file path since
// the last save: the payload never entered memory, so the export streams the
// source file and lands the same bytes. A source that was moved away is
// E_FILE_MISSING instead of an empty target (M3 返工).
func TestExportPendingFile(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "报表.xlsx")
	payload := []byte("PK\x03\x04 fake workbook")
	if err := os.WriteFile(src, payload, 0o600); err != nil {
		t.Fatalf("write source: %v", err)
	}
	item, err := attach.FileItem(src)
	if err != nil {
		t.Fatalf("FileItem: %v", err)
	}
	s := NewSession("doci test")
	added, err := s.AddAttachments([]attach.Item{item}, false)
	if err != nil {
		t.Fatalf("add: %v", err)
	}
	target := filepath.Join(t.TempDir(), "报表-副本.xlsx")
	if err := s.ExportAttachment(ExportArg{AttachmentID: added[0].Record.ID, Path: target}); err != nil {
		t.Fatalf("export: %v", err)
	}
	got, err := os.ReadFile(target)
	if err != nil {
		t.Fatalf("read export: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("exported %q, want %q", got, payload)
	}

	// The source is gone: the export refuses instead of writing an empty file.
	if err := os.Remove(src); err != nil {
		t.Fatalf("remove source: %v", err)
	}
	lost := filepath.Join(t.TempDir(), "x.xlsx")
	code := docfile.CodeOf(s.ExportAttachment(ExportArg{AttachmentID: added[0].Record.ID, Path: lost}))
	if code != docfile.CodeFileMissing {
		t.Fatalf("missing source code = %q, want %q", code, docfile.CodeFileMissing)
	}
	if _, err := os.Stat(lost); !os.IsNotExist(err) {
		t.Fatalf("failed export left a file behind: %v", err)
	}
}
