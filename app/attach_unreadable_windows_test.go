//go:build windows

package app

import (
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// TestInsertUnreadable covers 7.4 M3 第 6 条 with a real unreadable file: the
// sample is opened with no sharing allowed, so the insert cannot read a byte.
// The refusal must leave the attachment count, the body and the container
// untouched (R-5.3.9).
func TestInsertUnreadable(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "locked.txt")
	if err := os.WriteFile(path, []byte("不可读样本"), 0o600); err != nil {
		t.Fatalf("write sample: %v", err)
	}
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		t.Fatalf("path: %v", err)
	}
	// Share mode 0: any second handle, including the insert's own open, is refused.
	handle, err := windows.CreateFile(name, windows.GENERIC_READ, 0, nil,
		windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		t.Fatalf("lock sample: %v", err)
	}
	defer windows.CloseHandle(handle)

	s := NewSession("doci test")
	s.SetSource("正文\n")
	svc := NewAttachService(s)
	res := svc.InsertFiles(InsertFilesArg{Paths: []string{path}})
	if res.OK || res.Code != docfile.CodeIO {
		t.Fatalf("code = %q ok = %v, want %q", res.Code, res.OK, docfile.CodeIO)
	}
	if len(res.Items) != 0 {
		t.Fatalf("%d items returned, want none", len(res.Items))
	}
	if got := s.State().Attachments; got != 0 {
		t.Fatalf("attachments = %d, want 0", got)
	}
	if len(s.pending) != 0 {
		t.Fatalf("%d pending payloads left, want 0", len(s.pending))
	}
	if got := s.source; got != "正文\n" {
		t.Fatalf("body changed to %q", got)
	}
}
