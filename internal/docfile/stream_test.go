package docfile

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"testing"
)

// zipEntry returns the named entry of a container.
func zipEntry(t *testing.T, zr *zip.Reader, name string) *zip.File {
	t.Helper()
	for _, f := range zr.File {
		if f.Name == name {
			return f
		}
	}
	t.Fatalf("entry %s not found", name)
	return nil
}

// bigAssetContainer writes a container holding one 30MB stored attachment.
func bigAssetContainer(t *testing.T, data []byte) []byte {
	t.Helper()
	doc := validDoc()
	doc.ContainerDigest = ""
	doc.Attachments = []Attachment{{ID: "k3m9f2a1", Name: "大表.xlsx", MIME: "application/octet-stream"}}
	var buf bytes.Buffer
	assets := []AssetInput{{ID: "k3m9f2a1", Ext: "xlsx", Data: data}}
	if _, err := Write(&buf, doc, []byte(sampleContent), assets); err != nil {
		t.Fatalf("write container: %v", err)
	}
	return buf.Bytes()
}

func TestStream(t *testing.T) {
	data := bytes.Repeat([]byte("0123456789abcdef"), (30<<20)/16)
	raw := bigAssetContainer(t, data)
	zr := containerOpen(t, raw)
	f := zipEntry(t, zr, AssetsDir+"k3m9f2a1.xlsx")

	cr, err := NewChunkReader(f, &Budget{})
	if err != nil {
		t.Fatalf("NewChunkReader: %v", err)
	}
	defer cr.Close()

	sha := sha256.New()
	blocks := 0
	for {
		block, err := cr.ReadChunk(ChunkSize)
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("ReadChunk: %v", err)
		}
		blocks++
		if len(block) > ChunkSize {
			t.Fatalf("block %d has %d bytes, limit is %d", blocks, len(block), ChunkSize)
		}
		sha.Write(block)
	}
	if blocks != 8 {
		t.Errorf("%d blocks for 30MB at %d bytes each, want 8", blocks, ChunkSize)
	}
	if !cr.Complete() {
		t.Error("Complete = false after io.EOF")
	}
	want := sha256.Sum256(data)
	got := cr.Digests()
	if got.SHA256 != hex.EncodeToString(want[:]) {
		t.Errorf("sha256 = %s, want %s", got.SHA256, hex.EncodeToString(want[:]))
	}
	if got.UncompressedSize != int64(len(data)) {
		t.Errorf("size = %d, want %d", got.UncompressedSize, len(data))
	}
	wantCRC, wantSHA := Digest(data)
	if got.CRC32 != wantCRC || got.SHA256 != wantSHA {
		t.Errorf("digests = %s/%s, want %s/%s", got.CRC32, got.SHA256, wantCRC, wantSHA)
	}
}

func TestStreamLengthLimit(t *testing.T) {
	raw := bigAssetContainer(t, []byte("small payload"))
	zr := containerOpen(t, raw)
	f := zipEntry(t, zr, AssetsDir+"k3m9f2a1.xlsx")
	cr, err := NewChunkReader(f, &Budget{})
	if err != nil {
		t.Fatalf("NewChunkReader: %v", err)
	}
	defer cr.Close()
	for _, length := range []int{0, -1, ChunkSize + 1} {
		if _, err := cr.ReadChunk(length); CodeOf(err) != CodeBadArg {
			t.Errorf("ReadChunk(%d) code = %q, want %q", length, CodeOf(err), CodeBadArg)
		}
	}
	if _, err := cr.ReadChunk(1); err != nil {
		t.Fatalf("ReadChunk(1): %v", err)
	}
}

func TestStreamTamperedAttachmentKeepsOthers(t *testing.T) {
	doc := validDoc()
	doc.ContainerDigest = ""
	doc.Attachments = []Attachment{
		{ID: "k3m9f2a1", Name: "a.xlsx", MIME: "application/octet-stream"},
		{ID: "b7c1d2e3", Name: "b.xlsx", MIME: "application/octet-stream"},
	}
	var buf bytes.Buffer
	assets := []AssetInput{
		{ID: "k3m9f2a1", Ext: "xlsx", Data: []byte("first payload")},
		{ID: "b7c1d2e3", Ext: "xlsx", Data: []byte("second payload")},
	}
	if _, err := Write(&buf, doc, []byte(sampleContent), assets); err != nil {
		t.Fatalf("write container: %v", err)
	}

	entries := snapshot(t, buf.Bytes())
	broken := AssetsDir + "b7c1d2e3.xlsx"
	for i := range entries {
		if entries[i].name == broken {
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
	if len(res.Skipped) != 1 || res.Skipped[0].Entry != broken {
		t.Fatalf("skipped = %v, want only %q", res.Skipped, broken)
	}

	// The intact attachment still reads chunk by chunk and matches its record.
	zr := containerOpen(t, raw)
	manifest, err := DecodeManifest(containerRead(t, zr, EntryManifest))
	if err != nil {
		t.Fatalf("decode manifest: %v", err)
	}
	intact := AssetsDir + "k3m9f2a1.xlsx"
	rec, ok := entryOf(manifest, intact)
	if !ok {
		t.Fatalf("manifest has no record for %s", intact)
	}
	cr, err := NewChunkReader(zipEntry(t, zr, intact), &Budget{})
	if err != nil {
		t.Fatalf("NewChunkReader: %v", err)
	}
	defer cr.Close()
	for {
		if _, err := cr.ReadChunk(ChunkSize); err != nil {
			if err == io.EOF {
				break
			}
			t.Fatalf("ReadChunk: %v", err)
		}
	}
	if reason := mismatchReason(rec, cr.Digests()); reason != "" {
		t.Errorf("intact attachment mismatch: %s", reason)
	}
}
