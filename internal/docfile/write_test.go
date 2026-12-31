package docfile

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"testing"
)

func containerOpen(t *testing.T, data []byte) *zip.Reader {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("zip open: %v", err)
	}
	return zr
}

func containerRead(t *testing.T, zr *zip.Reader, name string) []byte {
	t.Helper()
	for _, f := range zr.File {
		if f.Name != name {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open %s: %v", name, err)
		}
		body, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		return body
	}
	t.Fatalf("entry %s not found", name)
	return nil
}

func manifestRecord(t *testing.T, m *Manifest, path string) Entry {
	t.Helper()
	for _, e := range m.Entries {
		if e.Path == path {
			return e
		}
	}
	t.Fatalf("manifest has no entry %s", path)
	return Entry{}
}

func TestWrite(t *testing.T) {
	pdf := make([]byte, 30<<20)
	txt := bytes.Repeat([]byte("abcdefg\n"), 384<<10) // about 3MB, below the 4MB threshold

	doc := validDoc()
	doc.ContainerDigest = ""
	doc.Attachments = []Attachment{
		{ID: "k3m9f2a1", Name: "季度 报告 (终版).XLSX", MIME: "application/vnd.ms-excel"},
		{ID: "7q2b0c4d", Name: "手册.pdf", MIME: "application/pdf"},
		{ID: "aaaabbbb", Name: "备注.txt", MIME: "text/plain"},
	}
	assets := []AssetInput{
		{ID: "aaaabbbb", Ext: "txt", Data: txt},
		{ID: "k3m9f2a1", Ext: "xlsx", Data: []byte("xlsx-bytes")},
		{ID: "7q2b0c4d", Ext: "pdf", Data: pdf},
	}

	var buf bytes.Buffer
	saved, err := Write(&buf, doc, []byte("\xEF\xBB\xBF# 标题\r\n\r\n正文"), assets)
	if err != nil {
		t.Fatalf("Write: %v", err)
	}

	zr := containerOpen(t, buf.Bytes())
	want := []string{
		EntryDocument, EntryContent,
		"assets/7q2b0c4d.pdf", "assets/aaaabbbb.txt", "assets/k3m9f2a1.xlsx",
		EntryManifest,
	}
	if len(zr.File) != len(want) {
		t.Fatalf("entry count = %d, want %d", len(zr.File), len(want))
	}
	for i := range want {
		if zr.File[i].Name != want[i] {
			got := make([]string, len(zr.File))
			for j, f := range zr.File {
				got[j] = f.Name
			}
			t.Fatalf("entry order = %v, want %v", got, want)
		}
	}

	body := containerRead(t, zr, EntryContent)
	if bytes.HasPrefix(body, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("content.md keeps a BOM")
	}
	if bytes.ContainsRune(body, '\r') {
		t.Fatalf("content.md keeps a CR")
	}
	if string(body) != "# 标题\n\n正文" {
		t.Fatalf("content.md = %q", body)
	}

	var man Manifest
	if err := json.Unmarshal(containerRead(t, zr, EntryManifest), &man); err != nil {
		t.Fatalf("manifest decode: %v", err)
	}
	if err := man.Validate(); err != nil {
		t.Fatalf("manifest validate: %v", err)
	}

	pdfEntry := manifestRecord(t, &man, "assets/7q2b0c4d.pdf")
	if pdfEntry.Method != MethodStored || pdfEntry.CompressedSize != pdfEntry.UncompressedSize {
		t.Fatalf("30MB pdf entry = %+v, want stored with equal sizes", pdfEntry)
	}
	if got := manifestRecord(t, &man, "assets/k3m9f2a1.xlsx").Method; got != MethodStored {
		t.Fatalf("xlsx entry method = %q, want stored", got)
	}
	txtEntry := manifestRecord(t, &man, "assets/aaaabbbb.txt")
	if txtEntry.Method != MethodDeflate || txtEntry.CompressedSize >= txtEntry.UncompressedSize {
		t.Fatalf("5MB txt entry = %+v, want deflate with a smaller compressed size", txtEntry)
	}

	// Recompute containerDigest independently: parse manifest.json, drop the
	// document.json record, marshal and hash.
	core := Manifest{Algorithm: man.Algorithm}
	for _, e := range man.Entries {
		if e.Path != EntryDocument {
			core.Entries = append(core.Entries, e)
		}
	}
	rawCore, err := json.Marshal(core)
	if err != nil {
		t.Fatalf("core marshal: %v", err)
	}
	sum := sha256.Sum256(rawCore)
	independent := "sha256:" + hex.EncodeToString(sum[:])
	if saved.ContainerDigest != independent {
		t.Fatalf("containerDigest = %q, want %q", saved.ContainerDigest, independent)
	}

	roundTrip, err := DecodeDocument(containerRead(t, zr, EntryDocument))
	if err != nil {
		t.Fatalf("document.json decode: %v", err)
	}
	if roundTrip.ContainerDigest != saved.ContainerDigest {
		t.Fatalf("stored containerDigest = %q, want %q", roundTrip.ContainerDigest, saved.ContainerDigest)
	}
	if len(saved.Attachments) != 3 {
		t.Fatalf("attachment records = %d, want 3", len(saved.Attachments))
	}
	if saved.Attachments[0].Entry != "assets/k3m9f2a1.xlsx" {
		t.Fatalf("first attachment entry = %q", saved.Attachments[0].Entry)
	}
	if saved.Attachments[1].Size != int64(len(pdf)) || saved.Attachments[2].Size != int64(len(txt)) {
		t.Fatalf("attachment sizes = %+v", saved.Attachments)
	}
}

func TestWriteErrors(t *testing.T) {
	doc := validDoc()
	doc.ContainerDigest = ""
	doc.Attachments = []Attachment{
		{ID: "k3m9f2a1", Name: "报告.xlsx", MIME: "application/vnd.ms-excel"},
	}
	dup := doc
	dup.Attachments = []Attachment{doc.Attachments[0], doc.Attachments[0]}

	tests := []struct {
		name   string
		doc    Document
		assets []AssetInput
		want   string
	}{
		{"record without asset", doc, nil, CodeBadArg},
		{"asset without record", doc,
			[]AssetInput{{ID: "7q2b0c4d", Ext: "pdf", Data: []byte("x")}}, CodeBadArg},
		{"empty asset", doc,
			[]AssetInput{{ID: "k3m9f2a1", Ext: "xlsx", Data: nil}}, CodeAttachEmpty},
		{"duplicate attachment id", dup, []AssetInput{
			{ID: "k3m9f2a1", Ext: "xlsx", Data: []byte("x")},
			{ID: "k3m9f2a1", Ext: "xlsx", Data: []byte("y")},
		}, CodeBadArg},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var buf bytes.Buffer
			if _, err := Write(&buf, tc.doc, []byte("x"), tc.assets); CodeOf(err) != tc.want {
				t.Fatalf("Write() code = %q, want %q (err=%v)", CodeOf(err), tc.want, err)
			}
			if buf.Len() != 0 {
				t.Fatalf("Write() wrote %d bytes before failing", buf.Len())
			}
		})
	}
}

func TestNormalizeNewlines(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{"plain lf", "a\nb", "a\nb"},
		{"crlf", "a\r\nb", "a\nb"},
		{"lone cr", "a\rb", "a\nb"},
		{"trailing crlf", "a\r\n", "a\n"},
		{"bom", "\xEF\xBB\xBFa\nb", "a\nb"},
		{"bom only", "\xEF\xBB\xBF", ""},
		{"empty", "", ""},
		{"crlf pair collision", "\r\r\n", "\n\n"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := string(normalizeNewlines([]byte(tc.in))); got != tc.want {
				t.Fatalf("normalizeNewlines(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestCompressMethod(t *testing.T) {
	tests := []struct {
		path string
		size int64
		want string
	}{
		{EntryDocument, 2048, MethodDeflate},
		{EntryContent, 10 << 20, MethodDeflate},
		{EntryManifest, 800, MethodDeflate},
		{"assets/aaaabbbb.txt", DeflateThreshold - 1, MethodDeflate},
		{"assets/aaaabbbb.txt", DeflateThreshold, MethodStored},
		{"assets/aaaabbbb.pdf", 1024, MethodStored},
		{"assets/aaaabbbb.xlsx", 1024, MethodStored},
		{"assets/aaaabbbb.png", 1024, MethodStored},
		{"assets/aaaabbbb.bin", 1024, MethodDeflate},
		{"assets/aaaabbbb", 1024, MethodStored},
	}
	for _, tc := range tests {
		if got := CompressMethod(tc.path, tc.size); got != tc.want {
			t.Fatalf("CompressMethod(%q, %d) = %q, want %q", tc.path, tc.size, got, tc.want)
		}
	}
}
