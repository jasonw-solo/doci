package app

import (
	"errors"
	"path/filepath"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// codeOf reads the error code out of a docfile.Error.
func codeOf(t *testing.T, err error) string {
	t.Helper()
	var de *docfile.Error
	if errors.As(err, &de) {
		return de.Code
	}
	if err == nil {
		return ""
	}
	return "not a docfile.Error: " + err.Error()
}

// TestDeleteConfirm covers R-5.3.7: deleting an attachment the body still
// references needs confirmation, and cancelling keeps both the record and the
// reference. A confirmed delete drops the record and leaves the reference in the
// source, where the editor shows it as stale. Deleting the same id twice reports
// E_ATTACH_MISSING.
func TestDeleteConfirm(t *testing.T) {
	s := NewSession("doci test")
	svc := NewAttachService(s)
	made := svc.InsertBytes(InsertBytesArg{Name: "引用.txt", Data: []byte("payload")})
	if !made.OK || len(made.Items) != 1 {
		t.Fatalf("insert: ok=%v items=%d code=%q", made.OK, len(made.Items), made.Code)
	}
	id := made.Items[0].ID
	source := "正文 [" + made.Items[0].Name + "](attachment:" + id + ")\n"
	s.SetSource(source)

	if err := s.DeleteAttachment(id, false); codeOf(t, err) != docfile.CodeConfirmRequired {
		t.Fatalf("unconfirmed delete: code = %q, want %q", codeOf(t, err), docfile.CodeConfirmRequired)
	}
	if got := s.State().Attachments; got != 1 {
		t.Fatalf("after cancel: attachments = %d, want 1", got)
	}
	if len(s.pending) != 1 {
		t.Fatalf("after cancel: %d pending payloads, want 1", len(s.pending))
	}

	if err := s.DeleteAttachment(id, true); err != nil {
		t.Fatalf("confirmed delete: %v", err)
	}
	if got := s.State().Attachments; got != 0 {
		t.Fatalf("after delete: attachments = %d, want 0", got)
	}
	if len(s.pending) != 0 {
		t.Fatalf("after delete: %d pending payloads left, want 0", len(s.pending))
	}
	// The reference stays: it is the editor that marks it stale (6.3.4).
	if got := s.State().Source; got != source {
		t.Fatalf("source = %q, want the reference kept", got)
	}

	if err := s.DeleteAttachment(id, true); codeOf(t, err) != docfile.CodeAttachMissing {
		t.Fatalf("second delete: code = %q, want %q", codeOf(t, err), docfile.CodeAttachMissing)
	}

	s.readOnly = true
	if err := s.DeleteAttachment("00000000", true); codeOf(t, err) != docfile.CodeReadOnly {
		t.Fatalf("read-only delete: code = %q, want %q", codeOf(t, err), docfile.CodeReadOnly)
	}
}

// TestDeleteKeepsUnreferenced covers R-5.3.6 and the container half of R-5.3.7:
// a body that stopped referencing an attachment keeps it through a save and a
// reload, so nothing is cleaned up automatically; an explicit delete removes the
// record and the stored entry, and a reload finds neither.
func TestDeleteKeepsUnreferenced(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "keep.doci")
	s := NewSession("doci test")
	svc := NewAttachService(s)
	made := svc.InsertBytes(InsertBytesArg{Name: "报告.xlsx", Data: []byte("PK\x03\x04 body")})
	if !made.OK || len(made.Items) != 1 {
		t.Fatalf("insert: ok=%v items=%d code=%q", made.OK, len(made.Items), made.Code)
	}
	id := made.Items[0].ID
	s.SetSource("[报告](attachment:" + id + ")\n")
	if err := s.SaveAs(path); err != nil {
		t.Fatalf("save as: %v", err)
	}
	if got := len(mustAssets(t, path)); got != 1 {
		t.Fatalf("stored entries = %d, want 1", got)
	}

	// The body drops the reference; the attachment must survive the save.
	s.SetSource("正文不再引用\n")
	if err := s.Save(); err != nil {
		t.Fatalf("save: %v", err)
	}
	reopened := NewSession("doci test")
	if err := reopened.Open(path); err != nil {
		t.Fatalf("open: %v", err)
	}
	if got := reopened.State().Attachments; got != 1 {
		t.Fatalf("after reload: attachments = %d, want 1", got)
	}
	if got := len(mustAssets(t, path)); got != 1 {
		t.Fatalf("after reload: stored entries = %d, want 1", got)
	}

	// An explicit delete removes the record and the entry on the next save.
	if err := reopened.DeleteAttachment(id, false); err != nil {
		t.Fatalf("delete without a reference needs no confirm: %v", err)
	}
	if err := reopened.Save(); err != nil {
		t.Fatalf("save after delete: %v", err)
	}
	if got := len(mustAssets(t, path)); got != 0 {
		t.Fatalf("after delete: stored entries = %d, want 0", got)
	}
	again := NewSession("doci test")
	if err := again.Open(path); err != nil {
		t.Fatalf("reopen after delete: %v", err)
	}
	if got := again.State().Attachments; got != 0 {
		t.Fatalf("after delete and reload: attachments = %d, want 0", got)
	}
}

// mustAssets reads the stored attachment payloads of one container.
func mustAssets(t *testing.T, path string) []docfile.AssetInput {
	t.Helper()
	assets, err := docfile.ReadAssets(path)
	if err != nil {
		t.Fatalf("read assets of %s: %v", filepath.Base(path), err)
	}
	return assets
}
