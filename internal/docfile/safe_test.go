package docfile

import (
	"archive/zip"
	"bytes"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"strings"
	"testing"
)

// fakeFile builds a zip.File that carries only a central-directory record, so
// structure checks can run without a real container.
func fakeFile(name string, mutate func(*zip.FileHeader)) *zip.File {
	h := &zip.FileHeader{Name: name}
	if mutate != nil {
		mutate(h)
	}
	return &zip.File{FileHeader: *h}
}

func fixedFiles() []*zip.File {
	return []*zip.File{
		fakeFile(EntryDocument, nil),
		fakeFile(EntryContent, nil),
		fakeFile(EntryManifest, nil),
	}
}

func manyAssets(n int) []*zip.File {
	files := make([]*zip.File, n)
	for i := range files {
		files[i] = fakeFile(fmt.Sprintf("%sa%07d.bin", AssetsDir, i), nil)
	}
	return files
}

func TestUnsafeEntry(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{"parent segment", "../x", CodeUnsafeEntry},
		{"parent segment inside", "a/../b", CodeUnsafeEntry},
		{"current segment", "a/./b", CodeUnsafeEntry},
		{"absolute", "/x", CodeUnsafeEntry},
		{"drive letter", "C:/x", CodeUnsafeEntry},
		{"backslash", `a\b`, CodeUnsafeEntry},
		{"control character", "a\x01b", CodeUnsafeEntry},
		{"delete character", "a\x7fb", CodeUnsafeEntry},
		{"trailing space", "assets/x ", CodeUnsafeEntry},
		{"leading space", " assets/x", CodeUnsafeEntry},
		{"empty segment", "a//b", CodeUnsafeEntry},
		{"trailing slash", "assets/", CodeUnsafeEntry},
		{"non ascii", "附件.txt", CodeUnsafeEntry},
		{"colon outside drive", "a:b", CodeUnsafeEntry},
		{"name over 255 bytes", strings.Repeat("a", 256), CodeUnsafeEntry},
		{"name at 255 bytes", strings.Repeat("a", 255), ""},
		{"plain entry", "document.json", ""},
		{"asset entry", "assets/k3m9f2a1.xlsx", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := CodeOf(CheckEntryName(tc.in)); got != tc.want {
				t.Fatalf("CheckEntryName(%q) code = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestStructure(t *testing.T) {
	withAsset := func(extra ...*zip.File) []*zip.File {
		return append(fixedFiles(), extra...)
	}

	tests := []struct {
		name  string
		files []*zip.File
		want  string
	}{
		{"fixed entries only", fixedFiles(), ""},
		{"one asset", withAsset(fakeFile("assets/k3m9f2a1.xlsx", nil)), ""},
		{"509 assets", withAsset(manyAssets(MaxAttachments)...), ""},
		{"missing document", []*zip.File{fakeFile(EntryContent, nil), fakeFile(EntryManifest, nil)},
			CodeContainerStructure},
		{"missing content", []*zip.File{fakeFile(EntryDocument, nil), fakeFile(EntryManifest, nil)},
			CodeContainerStructure},
		{"missing manifest", []*zip.File{fakeFile(EntryDocument, nil), fakeFile(EntryContent, nil)},
			CodeContainerStructure},
		{"extra top level", withAsset(fakeFile("notes.txt", nil)), CodeContainerStructure},
		{"nested top level", withAsset(fakeFile("docs/notes.txt", nil)), CodeContainerStructure},
		{"directory entry", withAsset(fakeFile("assets/", nil)), CodeContainerStructure},
		{"symlink", withAsset(fakeFile("assets/k3m9f2a1.xlsx", func(h *zip.FileHeader) {
			h.SetMode(fs.ModeSymlink | 0o777)
		})), CodeContainerStructure},
		{"encrypted", withAsset(fakeFile("assets/k3m9f2a1.xlsx", func(h *zip.FileHeader) {
			h.Flags = zipEncryptedFlag
		})), CodeContainerStructure},
		{"duplicate path", withAsset(fakeFile(EntryContent, nil)), CodeContainerStructure},
		{"duplicate asset", withAsset(fakeFile("assets/k3m9f2a1.xlsx", nil),
			fakeFile("assets/k3m9f2a1.xlsx", nil)), CodeContainerStructure},
		{"asset subdirectory", withAsset(fakeFile("assets/x/y.txt", nil)), CodeContainerStructure},
		{"asset without extension", withAsset(fakeFile("assets/abcdefgh", nil)), CodeContainerStructure},
		{"asset id too short", withAsset(fakeFile("assets/abcdefg.xlsx", nil)), CodeContainerStructure},
		{"asset id uppercase", withAsset(fakeFile("assets/ABCDEFGH.xlsx", nil)), CodeContainerStructure},
		{"unsafe name wins", withAsset(fakeFile("../escape.txt", nil)), CodeUnsafeEntry},
		{"510 assets", withAsset(manyAssets(MaxAttachments + 1)...), CodeContainerBomb},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := CodeOf(CheckStructure(tc.files)); got != tc.want {
				t.Fatalf("CheckStructure() code = %q, want %q", got, tc.want)
			}
		})
	}
}

// countingReaderAt records how many bytes are read through ReadAt.
type countingReaderAt struct {
	inner io.ReaderAt
	read  int64
}

func (r *countingReaderAt) ReadAt(p []byte, off int64) (int, error) {
	n, err := r.inner.ReadAt(p, off)
	r.read += int64(n)
	return n, err
}

// TestUnsafeEntryNoContentRead proves that name and structure checks happen
// before any entry content is read (design 2.3.2-6).
func TestUnsafeEntryNoContentRead(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	names := []string{EntryDocument, EntryContent, EntryManifest, "../escape.txt"}
	for _, name := range names {
		fw, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create %s: %v", name, err)
		}
		if _, err := fw.Write([]byte("payload-payload-payload")); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}

	cr := &countingReaderAt{inner: bytes.NewReader(buf.Bytes())}
	zr, err := zip.NewReader(cr, int64(buf.Len()))
	if err != nil {
		t.Fatalf("zip open: %v", err)
	}
	baseline := cr.read
	if got := CodeOf(CheckStructure(zr.File)); got != CodeUnsafeEntry {
		t.Fatalf("CheckStructure() code = %q, want %q", got, CodeUnsafeEntry)
	}
	if cr.read != baseline {
		t.Fatalf("CheckStructure read %d bytes of entry content", cr.read-baseline)
	}
}

func TestBudget(t *testing.T) {
	tests := []struct {
		name  string
		apply func(*Budget) error
		want  string
	}{
		{"accepts 256MB entry", func(b *Budget) error {
			return b.AddEntry("assets/aaaabbbb.pdf", MaxAttachmentSize, MaxAttachmentSize)
		}, ""},
		{"rejects 257MB entry", func(b *Budget) error {
			return b.AddEntry("assets/aaaabbbb.pdf", MaxAttachmentSize+1, 1024)
		}, CodeContainerBomb},
		{"accepts ratio 999", func(b *Budget) error {
			const size = 65 << 20
			return b.AddEntry("assets/aaaabbbb.bin", size, size/999)
		}, ""},
		{"rejects ratio 1001", func(b *Budget) error {
			const size = 65 << 20
			return b.AddEntry("assets/aaaabbbb.bin", size, size/1002)
		}, CodeContainerBomb},
		{"ignores ratio below the floor", func(b *Budget) error {
			return b.AddEntry("assets/aaaabbbb.bin", CompressionRatioFloor, 1)
		}, ""},
		{"rejects total above 512MB", func(b *Budget) error {
			for i := 0; i < 3; i++ {
				if err := b.AddEntry(fmt.Sprintf("assets/a%07d.bin", i), 200<<20, 200<<20); err != nil {
					return err
				}
			}
			return nil
		}, CodeContainerBomb},
		{"rejects more than 512 entries", func(b *Budget) error {
			for i := 0; i < MaxEntries+1; i++ {
				if err := b.AddEntry(fmt.Sprintf("assets/a%07d.bin", i), 1, 1); err != nil {
					return err
				}
			}
			return nil
		}, CodeContainerBomb},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			budget := &Budget{}
			if got := CodeOf(tc.apply(budget)); got != tc.want {
				t.Fatalf("AddEntry chain code = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestStreamGuard(t *testing.T) {
	budget := &Budget{}
	guard := budget.Guard(10)
	if err := guard.Consume(10); err != nil {
		t.Fatalf("Consume(10) = %v, want nil", err)
	}
	if got := CodeOf(guard.Consume(1)); got != CodeContainerBomb {
		t.Fatalf("Consume(1) past the declared size = %q, want %q", got, CodeContainerBomb)
	}

	budget = &Budget{}
	for i := 0; i < 2; i++ {
		if err := budget.Guard(200 << 20).Consume(200 << 20); err != nil {
			t.Fatalf("consume %d = %v, want nil", i, err)
		}
	}
	if got := CodeOf(budget.Guard(200 << 20).Consume(200 << 20)); got != CodeContainerBomb {
		t.Fatalf("total past 512MB = %q, want %q", got, CodeContainerBomb)
	}
}

func TestDigestHex(t *testing.T) {
	crc, sha := Digest([]byte("doci"))
	if len(crc) != 8 || !validLowerHex(crc, 8) {
		t.Fatalf("crc32 = %q", crc)
	}
	if len(sha) != 64 || !validLowerHex(sha, 64) {
		t.Fatalf("sha256 = %q", sha)
	}
	if sha != strings.ToLower(sha) {
		t.Fatalf("sha256 %q is not lowercase", sha)
	}
	if _, err := hex.DecodeString(sha); err != nil {
		t.Fatalf("sha256 %q is not hex: %v", sha, err)
	}
}
