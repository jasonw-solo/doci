package docfile

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

const sampleContent = "# 标题\n\n正文段落。\n"

// rawEntry is one entry of a container being rebuilt by a test.
type rawEntry struct {
	name string
	data []byte
}

// snapshot lists every entry of raw in central-directory order.
func snapshot(t *testing.T, raw []byte) []rawEntry {
	t.Helper()
	zr := containerOpen(t, raw)
	entries := make([]rawEntry, 0, len(zr.File))
	for _, f := range zr.File {
		entries = append(entries, rawEntry{name: f.Name, data: containerRead(t, zr, f.Name)})
	}
	return entries
}

// rebuildContainer repacks entries into a fresh ZIP. Digests inside
// manifest.json are carried over untouched, so any change to a payload makes
// the container disagree with its own manifest.
func rebuildContainer(t *testing.T, entries []rawEntry) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		w, err := zw.Create(e.name)
		if err != nil {
			t.Fatalf("create %q: %v", e.name, err)
		}
		if _, err := w.Write(e.data); err != nil {
			t.Fatalf("write %q: %v", e.name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	return buf.Bytes()
}

// flipByte copies data and inverts its first byte.
func flipByte(data []byte) []byte {
	out := append([]byte(nil), data...)
	out[0] ^= 0x01
	return out
}

// sampleContainer writes a container with one xlsx attachment; mutate adjusts
// the document before it is serialized.
func sampleContainer(t *testing.T, mutate func(*Document)) []byte {
	t.Helper()
	doc := validDoc()
	doc.ContainerDigest = ""
	if mutate != nil {
		mutate(&doc)
	}
	var buf bytes.Buffer
	assets := []AssetInput{{ID: "k3m9f2a1", Ext: "xlsx", Data: []byte("PK\x03\x04 fake workbook")}}
	if _, err := Write(&buf, doc, []byte(sampleContent), assets); err != nil {
		t.Fatalf("write container: %v", err)
	}
	return buf.Bytes()
}

// writeTempFile stores data under dir with the given file name.
func writeTempFile(t *testing.T, dir, name string, data []byte) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatalf("write %s: %v", name, err)
	}
	return path
}

func TestRead(t *testing.T) {
	raw := sampleContainer(t, nil)
	res, err := Read(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if res.Document.Title != "季度复盘" {
		t.Errorf("title = %q", res.Document.Title)
	}
	if res.Document.FormatVersion != FormatVersion {
		t.Errorf("formatVersion = %q", res.Document.FormatVersion)
	}
	if string(res.Content) != sampleContent {
		t.Errorf("content = %q", string(res.Content))
	}
	if len(res.Document.Attachments) != 1 {
		t.Fatalf("%d attachments", len(res.Document.Attachments))
	}
	if got := res.Document.Attachments[0].Entry; got != "assets/k3m9f2a1.xlsx" {
		t.Errorf("entry = %q", got)
	}
	if res.ReadOnly {
		t.Error("readOnly = true for a current-version container")
	}
	if len(res.Warnings) != 0 || len(res.Skipped) != 0 {
		t.Errorf("warnings = %v, skipped = %v", res.Warnings, res.Skipped)
	}
}

func TestReadEmptyContent(t *testing.T) {
	doc := validDoc()
	doc.ContainerDigest = ""
	doc.Attachments = nil
	var buf bytes.Buffer
	if _, err := Write(&buf, doc, nil, nil); err != nil {
		t.Fatalf("write: %v", err)
	}
	res, err := Read(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if len(res.Content) != 0 {
		t.Errorf("content = %q, want empty", string(res.Content))
	}
	if len(res.Skipped) != 0 {
		t.Errorf("skipped = %v", res.Skipped)
	}
}

func TestReadFile(t *testing.T) {
	raw := sampleContainer(t, nil)
	path := writeTempFile(t, t.TempDir(), "smoke.doci", raw)
	res, err := ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(res.Content) != sampleContent {
		t.Errorf("content = %q", string(res.Content))
	}
}

func TestReadFileRejectsExtension(t *testing.T) {
	dir := t.TempDir()
	raw := sampleContainer(t, nil)
	for _, name := range []string{"smoke.txt", "smoke", "smoke.doci.bak"} {
		path := writeTempFile(t, dir, name, raw)
		if _, err := ReadFile(path); CodeOf(err) != CodeNotDoci {
			t.Errorf("ReadFile(%q) code = %q, want %q", name, CodeOf(err), CodeNotDoci)
		}
	}
}

func TestReadRejectsNonContainer(t *testing.T) {
	raw := []byte("this is not a zip archive at all, only plain text")
	if _, err := Read(bytes.NewReader(raw), int64(len(raw))); CodeOf(err) != CodeNotDoci {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeNotDoci)
	}
}

func TestReadTamperedContent(t *testing.T) {
	entries := snapshot(t, sampleContainer(t, nil))
	for i := range entries {
		if entries[i].name == EntryContent {
			entries[i].data = flipByte(entries[i].data)
		}
	}
	raw := rebuildContainer(t, entries)
	if _, err := Read(bytes.NewReader(raw), int64(len(raw))); CodeOf(err) != CodeIntegrity {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeIntegrity)
	}
}

func TestReadTamperedAttachment(t *testing.T) {
	entries := snapshot(t, sampleContainer(t, nil))
	target := AssetsDir + "k3m9f2a1.xlsx"
	for i := range entries {
		if entries[i].name == target {
			entries[i].data = flipByte(entries[i].data)
		}
	}
	raw := rebuildContainer(t, entries)
	res, err := Read(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if string(res.Content) != sampleContent {
		t.Errorf("content = %q, want the original body", string(res.Content))
	}
	if len(res.Skipped) != 1 {
		t.Fatalf("skipped = %v, want one entry", res.Skipped)
	}
	if res.Skipped[0].Entry != target {
		t.Errorf("skipped entry = %q, want %q", res.Skipped[0].Entry, target)
	}
	if res.Skipped[0].Reason == "" {
		t.Error("skipped reason is empty")
	}
	if !contains(res.Warnings, WarnAttachSkipped) {
		t.Errorf("warnings = %v, want %q", res.Warnings, WarnAttachSkipped)
	}
}

func TestReadManifestMissesEntry(t *testing.T) {
	entries := snapshot(t, sampleContainer(t, nil))
	entries = append(entries, rawEntry{name: AssetsDir + "zzzzzzzz.txt", data: []byte("orphan")})
	raw := rebuildContainer(t, entries)
	if _, err := Read(bytes.NewReader(raw), int64(len(raw))); CodeOf(err) != CodeContainerStructure {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeContainerStructure)
	}
}

func TestReadFormatTooNew(t *testing.T) {
	raw := sampleContainer(t, func(d *Document) { d.FormatVersion = "9.0" })
	if _, err := Read(bytes.NewReader(raw), int64(len(raw))); CodeOf(err) != CodeFormatTooNew {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeFormatTooNew)
	}
}

func TestReadNewerMinorIsReadOnly(t *testing.T) {
	raw := sampleContainer(t, func(d *Document) { d.FormatVersion = "1.9" })
	res, err := Read(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if !res.ReadOnly {
		t.Error("readOnly = false for a newer minor version")
	}
	if !contains(res.Warnings, WarnFormatMinor) {
		t.Errorf("warnings = %v, want %q", res.Warnings, WarnFormatMinor)
	}
	if len(res.Skipped) != 0 {
		t.Errorf("skipped = %v, want none", res.Skipped)
	}
}

func TestReadFileReadOnlyAttribute(t *testing.T) {
	path := writeTempFile(t, t.TempDir(), "locked.doci", sampleContainer(t, nil))
	if err := os.Chmod(path, 0o444); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	t.Cleanup(func() { os.Chmod(path, 0o644) })
	res, err := ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if !res.ReadOnly {
		t.Error("readOnly = false for a read-only file")
	}
}

func TestReadOversizedContainer(t *testing.T) {
	raw := sampleContainer(t, nil)
	_, err := Read(bytes.NewReader(raw), MaxContainerSize+1)
	if CodeOf(err) != CodeContainerBomb {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeContainerBomb)
	}
}

// contains reports whether list holds want.
func contains(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}
