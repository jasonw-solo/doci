package app

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// writeTestFile writes one file under dir and returns its absolute path.
func writeTestFile(t *testing.T, dir, name, data string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatalf("write %s: %v", name, err)
	}
	return path
}

// TestInsert covers M3-T2: a picked path, pasted bytes and a multi file insert
// each register a record carrying ID/Name/Size/MIME/Entry, and the pending
// payloads reach the container on the next save with matching records.
func TestInsert(t *testing.T) {
	dir := t.TempDir()
	const xlsxBody = "PK\x03\x04 fake workbook"
	book := writeTestFile(t, dir, "季度 报告 (终版).XLSX", xlsxBody)
	pic := writeTestFile(t, dir, "图.PNG", "\x89PNG fake")
	s := NewSession("doci test")
	svc := NewAttachService(s)

	// One path.
	one := svc.InsertFiles(InsertFilesArg{Paths: []string{book}})
	if !one.OK || len(one.Items) != 1 {
		t.Fatalf("InsertFiles: ok=%v items=%d code=%q", one.OK, len(one.Items), one.Code)
	}
	item := one.Items[0]
	if len(item.ID) != 8 {
		t.Fatalf("id = %q, want 8 characters", item.ID)
	}
	if item.Name != "季度 报告 (终版).XLSX" {
		t.Fatalf("name = %q, want the original file name", item.Name)
	}
	if item.Size != int64(len(xlsxBody)) {
		t.Fatalf("size = %d, want %d", item.Size, len(xlsxBody))
	}
	wantMIME := "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	if item.MIME != wantMIME {
		t.Fatalf("mime = %q, want %q", item.MIME, wantMIME)
	}
	if item.Entry != "assets/"+item.ID+".xlsx" {
		t.Fatalf("entry = %q, want assets/%s.xlsx", item.Entry, item.ID)
	}

	// Pasted bytes.
	pasted := svc.InsertBytes(InsertBytesArg{Name: "粘贴.txt", Data: []byte("你好世界\n")})
	if !pasted.OK || len(pasted.Items) != 1 {
		t.Fatalf("InsertBytes: ok=%v items=%d code=%q", pasted.OK, len(pasted.Items), pasted.Code)
	}
	if got := pasted.Items[0]; got.Size != 13 || got.MIME != "text/plain" || got.Entry != "assets/"+got.ID+".txt" {
		t.Fatalf("pasted item = %+v, want size 13, text/plain and .txt entry", got)
	}

	// Several files at once. The two payloads differ from every earlier insert,
	// so de-duplication does not collapse them (R-5.3.4).
	notes := writeTestFile(t, dir, "笔记.MD", "# 笔记")
	both := svc.InsertFiles(InsertFilesArg{Paths: []string{pic, notes}})
	if !both.OK || len(both.Items) != 2 {
		t.Fatalf("multi file insert: ok=%v items=%d code=%q", both.OK, len(both.Items), both.Code)
	}
	for _, got := range both.Items {
		if got.Duplicated {
			t.Fatalf("multi file item %q reported Duplicated, want a fresh record", got.Name)
		}
	}
	if both.Items[0].Entry == both.Items[1].Entry || both.Items[0].ID == both.Items[1].ID {
		t.Fatalf("entries %q and %q must differ", both.Items[0].Entry, both.Items[1].Entry)
	}

	if got := s.State().Attachments; got != 4 {
		t.Fatalf("attachments = %d, want 4 registered records", got)
	}

	// The next save writes the pending payloads: record, size and entry agree
	// with what the insert reported (R-5.3.5).
	target := filepath.Join(dir, "saved.doci")
	if err := s.SaveAs(target); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}
	opened, err := docfile.ReadFile(target)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if len(opened.Document.Attachments) != 4 {
		t.Fatalf("saved attachments = %d, want 4", len(opened.Document.Attachments))
	}
	assets, err := docfile.ReadAssets(target)
	if err != nil {
		t.Fatalf("ReadAssets: %v", err)
	}
	payloads := make(map[string]docfile.AssetInput, len(assets))
	for _, a := range assets {
		payloads[a.ID] = a
	}
	for _, want := range append([]AttachItem{item}, pasted.Items...) {
		var found bool
		for _, saved := range opened.Document.Attachments {
			if saved.ID != want.ID {
				continue
			}
			found = true
			if saved.Size != want.Size || saved.Entry != want.Entry || saved.MIME != want.MIME {
				t.Fatalf("saved record = %+v, want %+v", saved, want)
			}
			if _, ok := payloads[want.ID]; !ok {
				t.Fatalf("entry %q has no payload in the container", want.Entry)
			}
		}
		if !found {
			t.Fatalf("record %q missing from the saved container", want.ID)
		}
	}
}

// TestInsertRejects covers the M3-T2 rejection rules: a missing file is
// E_FILE_MISSING and leaves no trace, even when it comes after a good path; an
// empty file, a directory and an empty path list are refused the same way.
func TestInsertRejects(t *testing.T) {
	dir := t.TempDir()
	good := writeTestFile(t, dir, "a.txt", "text")
	empty := writeTestFile(t, dir, "empty.txt", "")
	gone := filepath.Join(dir, "gone.txt")
	s := NewSession("doci test")
	svc := NewAttachService(s)

	cases := []struct {
		arg  InsertFilesArg
		code string
		why  string
	}{
		{InsertFilesArg{Paths: []string{gone}}, docfile.CodeFileMissing, "the file is gone"},
		{InsertFilesArg{Paths: []string{good, gone}}, docfile.CodeFileMissing, "gone comes second"},
		{InsertFilesArg{Paths: []string{empty}}, docfile.CodeAttachEmpty, "zero byte file"},
		{InsertFilesArg{Paths: []string{dir}}, docfile.CodeBadArg, "a directory is not a file"},
		{InsertFilesArg{}, docfile.CodeBadArg, "no path at all"},
	}
	for _, c := range cases {
		res := svc.InsertFiles(c.arg)
		if res.Code != c.code || res.OK || len(res.Items) != 0 {
			t.Fatalf("%s: code = %q ok = %v items = %d, want %q and nothing inserted",
				c.why, res.Code, res.OK, len(res.Items), c.code)
		}
		if got := s.State().Attachments; got != 0 {
			t.Fatalf("%s: attachments = %d, want 0", c.why, got)
		}
		if len(s.pending) != 0 {
			t.Fatalf("%s: %d pending payloads left, want 0", c.why, len(s.pending))
		}
	}

	if res := svc.InsertBytes(InsertBytesArg{Name: "empty.txt", Data: nil}); res.Code != docfile.CodeAttachEmpty {
		t.Fatalf("empty paste: code = %q, want %q", res.Code, docfile.CodeAttachEmpty)
	}

	// A read-only session refuses the insert before any hashing work is kept.
	s.readOnly = true
	if res := svc.InsertFiles(InsertFilesArg{Paths: []string{good}}); res.Code != docfile.CodeReadOnly {
		t.Fatalf("read-only insert: code = %q, want %q", res.Code, docfile.CodeReadOnly)
	}
	if got := s.State().Attachments; got != 0 {
		t.Fatalf("read-only insert left %d records, want 0", got)
	}
}

// TestInsertDedup covers R-5.3.4 and spec 5.3.3-2 end to end: inserting the same
// bytes twice keeps one entry and reports Duplicated, while a same-name payload
// with a different digest keeps both records under 报告.pdf and 报告 (2).pdf.
func TestInsertDedup(t *testing.T) {
	dir := t.TempDir()
	firstPath := writeTestFile(t, dir, "报告.pdf", "first payload")
	otherPath := writeTestFile(t, t.TempDir(), "报告.pdf", "second payload")
	s := NewSession("doci test")
	svc := NewAttachService(s)

	first := svc.InsertFiles(InsertFilesArg{Paths: []string{firstPath}})
	if !first.OK || len(first.Items) != 1 || first.Items[0].Duplicated {
		t.Fatalf("first insert: ok=%v items=%d code=%q", first.OK, len(first.Items), first.Code)
	}
	again := svc.InsertFiles(InsertFilesArg{Paths: []string{firstPath}})
	if !again.OK || len(again.Items) != 1 {
		t.Fatalf("second insert: ok=%v code=%q", again.OK, again.Code)
	}
	if !again.Items[0].Duplicated || again.Items[0].ID != first.Items[0].ID {
		t.Fatalf("second insert = %+v, want Duplicated with id %q", again.Items[0], first.Items[0].ID)
	}
	if got := s.State().Attachments; got != 1 {
		t.Fatalf("attachments = %d, want 1 after a repeated insert", got)
	}
	if len(s.pending) != 1 {
		t.Fatalf("pending payloads = %d, want 1 (no second copy)", len(s.pending))
	}

	other := svc.InsertFiles(InsertFilesArg{Paths: []string{otherPath}})
	if !other.OK || len(other.Items) != 1 || other.Items[0].Duplicated {
		t.Fatalf("same name insert: ok=%v items=%d code=%q", other.OK, len(other.Items), other.Code)
	}
	if other.Items[0].Name != "报告 (2).pdf" {
		t.Fatalf("name = %q, want 报告 (2).pdf", other.Items[0].Name)
	}
	if other.Items[0].Entry == first.Items[0].Entry {
		t.Fatalf("entries %q must differ", other.Items[0].Entry)
	}

	// After one save the container holds exactly two entries for three inserts.
	target := filepath.Join(dir, "dedup.doci")
	if err := s.SaveAs(target); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}
	assets, err := docfile.ReadAssets(target)
	if err != nil {
		t.Fatalf("ReadAssets: %v", err)
	}
	if len(assets) != 2 {
		t.Fatalf("container entries = %d, want 2", len(assets))
	}
	opened, err := docfile.ReadFile(target)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	names := make(map[string]bool, 2)
	for _, a := range opened.Document.Attachments {
		names[a.Name] = true
	}
	if !names["报告.pdf"] || !names["报告 (2).pdf"] {
		t.Fatalf("saved names = %v, want 报告.pdf and 报告 (2).pdf", names)
	}
}

// TestInsertLargeStaysStreamed covers the M3-T2 memory bound: a 200MB file is
// hashed in StreamBuffer chunks, so the resident heap grows by far less than the
// payload. The 32MB ceiling only trips when a payload is buffered whole.
func TestInsertLargeStaysStreamed(t *testing.T) {
	const size = 200 << 20
	dir := t.TempDir()
	path := filepath.Join(dir, "big.bin")
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := f.Truncate(size); err != nil {
		f.Close()
		t.Fatalf("truncate: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	runtime.GC()
	var before runtime.MemStats
	runtime.ReadMemStats(&before)

	svc := NewAttachService(NewSession("doci test"))
	// 200MB is above the 20MB confirmation threshold, so the page must have
	// agreed already (M3-T4); the hashing is what this test measures.
	res := svc.InsertFiles(InsertFilesArg{Paths: []string{path}, AllowLarge: true})
	if !res.OK || len(res.Items) != 1 {
		t.Fatalf("insert: ok=%v items=%d code=%q detail=%q", res.OK, len(res.Items), res.Code, res.Detail)
	}
	if res.Items[0].Size != size {
		t.Fatalf("size = %d, want %d", res.Items[0].Size, size)
	}
	runtime.KeepAlive(res)

	var after runtime.MemStats
	runtime.ReadMemStats(&after)
	grew := int64(after.HeapAlloc) - int64(before.HeapAlloc)
	if grew > 32<<20 {
		t.Fatalf("heap grew %d bytes while hashing %d bytes, want at most %d",
			grew, size, 32<<20)
	}
}

// TestInsertConfirm covers the M3-T4 confirmation round trip: a 25MB file is
// E_CONFIRM_REQUIRED while the page has not agreed, the same call with
// AllowLarge inserts it, and the refused attempt leaves nothing behind.
func TestInsertConfirm(t *testing.T) {
	const size = 25 << 20
	dir := t.TempDir()
	path := filepath.Join(dir, "big.pdf")
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := f.Truncate(size); err != nil {
		f.Close()
		t.Fatalf("truncate: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	s := NewSession("doci test")
	svc := NewAttachService(s)

	cancelled := svc.InsertFiles(InsertFilesArg{Paths: []string{path}})
	if cancelled.OK || cancelled.Code != docfile.CodeConfirmRequired || len(cancelled.Items) != 0 {
		t.Fatalf("unconfirmed: ok=%v code=%q items=%d, want %q and nothing inserted",
			cancelled.OK, cancelled.Code, len(cancelled.Items), docfile.CodeConfirmRequired)
	}
	if got := s.State().Attachments; got != 0 {
		t.Fatalf("attachments = %d after a cancelled confirm, want 0", got)
	}
	if len(s.pending) != 0 {
		t.Fatalf("pending payloads = %d after a cancelled confirm, want 0", len(s.pending))
	}

	accepted := svc.InsertFiles(InsertFilesArg{Paths: []string{path}, AllowLarge: true})
	if !accepted.OK || len(accepted.Items) != 1 {
		t.Fatalf("confirmed: ok=%v items=%d code=%q", accepted.OK, len(accepted.Items), accepted.Code)
	}
	if accepted.Items[0].Size != size {
		t.Fatalf("size = %d, want %d", accepted.Items[0].Size, size)
	}
}
