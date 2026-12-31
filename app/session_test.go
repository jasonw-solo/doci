package app

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// blankSession returns a session over a blank document.
func blankSession() *Session { return NewSession("doci test") }

func TestSession(t *testing.T) {
	dir := t.TempDir()
	s := blankSession()

	state := s.State()
	if !state.OK {
		t.Fatalf("blank state is not ok: %+v", state.Result)
	}
	if state.Title != docfile.DefaultTitle {
		t.Errorf("title = %q, want %q", state.Title, docfile.DefaultTitle)
	}
	if state.Dirty {
		t.Error("dirty = true for a blank document")
	}
	if state.Attachments != 0 {
		t.Errorf("attachments = %d, want 0", state.Attachments)
	}
	if state.Path != "" {
		t.Errorf("path = %q, want empty", state.Path)
	}

	// A blank document has no target yet, so Save must refuse by argument.
	if err := s.Save(); docfile.CodeOf(err) != docfile.CodeBadArg {
		t.Fatalf("Save without a path code = %q", docfile.CodeOf(err))
	}

	path := filepath.Join(dir, "smoke.doci")
	if err := s.SaveAs(path); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}
	state = s.State()
	if state.Title != "smoke" {
		t.Errorf("title = %q, want the file name", state.Title)
	}
	if state.Dirty {
		t.Error("dirty = true right after a save")
	}
	if state.Path != path {
		t.Errorf("path = %q, want %q", state.Path, path)
	}

	// The blank body is stored as a zero-length content.md and can be reopened.
	other := blankSession()
	if err := other.Open(path); err != nil {
		t.Fatalf("Open: %v", err)
	}
	reopened := other.State()
	if reopened.Source != "" {
		t.Errorf("source = %q, want empty", reopened.Source)
	}
	if reopened.Title != "smoke" {
		t.Errorf("title = %q, want smoke", reopened.Title)
	}
	if reopened.Dirty {
		t.Error("dirty = true right after a successful open")
	}
}

func TestSessionSourceAndDirty(t *testing.T) {
	s := blankSession()
	path := filepath.Join(t.TempDir(), "doc.doci")
	if err := s.SaveAs(path); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}
	s.SetSource("# 标题\n\n正文\n")
	state := s.State()
	if !state.Dirty {
		t.Error("dirty = false after SetSource changed the text")
	}
	if err := s.Save(); err != nil {
		t.Fatalf("Save: %v", err)
	}
	if s.State().Dirty {
		t.Error("dirty = true right after a save")
	}
	other := blankSession()
	if err := other.Open(path); err != nil {
		t.Fatalf("Open: %v", err)
	}
	if got := other.State().Source; got != "# 标题\n\n正文\n" {
		t.Errorf("source = %q", got)
	}
}

func TestSessionReadOnlyAndSaveAs(t *testing.T) {
	dir := t.TempDir()
	a := filepath.Join(dir, "a.doci")
	s := blankSession()
	if err := s.SaveAs(a); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}
	if err := os.Chmod(a, 0o444); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	t.Cleanup(func() { os.Chmod(a, 0o644) })

	ro := blankSession()
	if err := ro.Open(a); err != nil {
		t.Fatalf("Open: %v", err)
	}
	if !ro.State().ReadOnly {
		t.Fatal("readOnly = false for a read-only file")
	}
	if err := ro.Save(); docfile.CodeOf(err) != docfile.CodeReadOnly {
		t.Fatalf("Save code = %q, want %q", docfile.CodeOf(err), docfile.CodeReadOnly)
	}

	b := filepath.Join(dir, "b.doci")
	if err := ro.SaveAs(b); err != nil {
		t.Fatalf("SaveAs out of a read-only session: %v", err)
	}
	state := ro.State()
	if state.ReadOnly {
		t.Error("readOnly = true after SaveAs succeeded")
	}
	if state.Title != "b" {
		t.Errorf("title = %q, want b after SaveAs", state.Title)
	}
	if state.Dirty {
		t.Error("dirty = true right after SaveAs")
	}
	if _, err := os.Stat(b); err != nil {
		t.Errorf("SaveAs did not create %s: %v", filepath.Base(b), err)
	}
}

func TestSessionOpenFailureKeepsDocument(t *testing.T) {
	dir := t.TempDir()
	s := blankSession()
	s.SetSource("保留我\n")
	missing := filepath.Join(dir, "missing.doci")
	if err := s.Open(missing); err == nil {
		t.Fatal("Open succeeded for a missing file")
	}
	state := s.State()
	if state.Source != "保留我\n" {
		t.Errorf("source = %q, want the untouched document", state.Source)
	}
	if !state.Dirty {
		t.Error("dirty = false after a failed open")
	}
}

func TestCloseLeavesBlankDocument(t *testing.T) {
	dir := t.TempDir()
	s := blankSession()
	path := filepath.Join(dir, "doc.doci")
	if err := s.SaveAs(path); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}
	s.SetSource("正文\n")
	s.Close()
	state := s.State()
	if state.Path != "" || state.Title != docfile.DefaultTitle || state.Source != "" {
		t.Errorf("close left %+v", state)
	}
	if state.Dirty {
		t.Error("dirty = true after close")
	}
}

func TestDocService(t *testing.T) {
	svc := NewDocService("doci test")
	if state := svc.New(); state.Title != docfile.DefaultTitle {
		t.Errorf("New title = %q", state.Title)
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "doc.doci")
	res := svc.SaveAs(SaveAsArg{Path: path})
	if !res.OK {
		t.Fatalf("SaveAs failed: %+v", res.Result)
	}
	if res.Title != "doc" {
		t.Errorf("title = %q, want doc", res.Title)
	}
	if got := svc.SetSource(SourceArg{Source: "正文\n"}); !got.OK {
		t.Errorf("SetSource failed: %+v", got)
	}
	if state := svc.State(); !state.Dirty {
		t.Error("dirty = false after SetSource")
	}
	if state := svc.Save(); !state.OK || state.Dirty {
		t.Errorf("Save = %+v", state)
	}

	bad := svc.Open(OpenArg{Path: filepath.Join(dir, "missing.doci")})
	if bad.OK {
		t.Fatal("Open succeeded for a missing file")
	}
	if bad.Code != docfile.CodeIO {
		t.Errorf("code = %q, want %q", bad.Code, docfile.CodeIO)
	}
	if bad.Message == "" || bad.Hint == "" {
		t.Errorf("failure has no user text: %+v", bad.Result)
	}
}

func TestDocServiceClose(t *testing.T) {
	svc := NewDocService("doci test")
	path := filepath.Join(t.TempDir(), "doc.doci")
	if res := svc.SaveAs(SaveAsArg{Path: path}); !res.OK {
		t.Fatalf("SaveAs failed: %+v", res.Result)
	}
	if got := svc.Close(); !got.OK {
		t.Errorf("Close = %+v", got)
	}
	if state := svc.State(); state.Path != "" || state.Source != "" {
		t.Errorf("state after close = %+v", state)
	}
}
