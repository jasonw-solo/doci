package app

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jasonw-solo/doci/internal/attach"
	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/preview"
)

// attachBody is the attachment payload every test container carries; the
// length matters because the slice cases use literal offsets.
const attachBody = "PK\x03\x04 fake workbook"

// attachContainer saves a container holding one png attachment and opens it in
// a session, so the tests read through the same path the page uses.
func attachContainer(t *testing.T) (*Session, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "attach.doci")
	doc := docfile.Document{
		FormatVersion: docfile.FormatVersion,
		Generator:     "doci test",
		Title:         "附件",
		Layout:        docfile.Layout{Skin: docfile.SkinWin11Light, WidthMode: docfile.WidthStandard},
		SavedAt:       time.Now().Format(time.RFC3339),
		Attachments: []docfile.Attachment{{
			ID:   "k3m9f2a1",
			Name: "图.png",
			MIME: "image/png",
		}},
	}
	assets := []docfile.AssetInput{{ID: "k3m9f2a1", Ext: "png", Data: []byte(attachBody)}}
	if _, err := docfile.Save(path, doc, []byte("正文\n"), assets, nil); err != nil {
		t.Fatalf("Save: %v", err)
	}
	s := NewSession("doci test")
	if err := s.Open(path); err != nil {
		t.Fatalf("Open: %v", err)
	}
	return s, path
}

// tamperAsset rewrites the container with the first byte of every asset entry
// inverted, which leaves the manifest digest stale (a damaged attachment).
func tamperAsset(t *testing.T, path string) {
	t.Helper()
	src, err := zip.OpenReader(path)
	if err != nil {
		t.Fatalf("open container: %v", err)
	}
	defer src.Close()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, f := range src.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open entry %q: %v", f.Name, err)
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatalf("read entry %q: %v", f.Name, err)
		}
		if strings.HasPrefix(f.Name, docfile.AssetsDir) {
			data[0] ^= 0x01
		}
		w, err := zw.CreateHeader(&zip.FileHeader{Name: f.Name, Method: f.Method})
		if err != nil {
			t.Fatalf("create entry %q: %v", f.Name, err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatalf("write entry %q: %v", f.Name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close container: %v", err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatalf("rewrite %s: %v", path, err)
	}
}

func TestDocServiceAttachments(t *testing.T) {
	svc := NewDocService("doci test")
	if list := svc.Attachments(); !list.OK || len(list.Items) != 0 {
		t.Fatalf("blank document list = %+v", list)
	}
	path := filepath.Join(t.TempDir(), "attach.doci")
	s, _ := attachContainer(t)
	if err := s.SaveAs(path); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}
	list := svc.Attachments()
	if !list.OK || len(list.Items) != 0 {
		t.Errorf("service over a blank session = %+v", list)
	}
	opened := svc.Open(OpenArg{Path: path})
	if !opened.OK || opened.Attachments != 1 {
		t.Fatalf("Open = %+v", opened)
	}
	list = svc.Attachments()
	if len(list.Items) != 1 {
		t.Fatalf("%d items, want 1", len(list.Items))
	}
	item := list.Items[0]
	if item.ID != "k3m9f2a1" || item.Name != "图.png" || item.MIME != "image/png" {
		t.Errorf("item = %+v", item)
	}
	if item.Size != int64(len(attachBody)) || item.Entry != "assets/k3m9f2a1.png" {
		t.Errorf("item size/entry = %d/%q", item.Size, item.Entry)
	}
	if item.Status != AttachmentOK {
		t.Errorf("status = %q, want %q", item.Status, AttachmentOK)
	}
}

func TestReadAttachment(t *testing.T) {
	s, _ := attachContainer(t)
	cases := []struct {
		name   string
		offset int64
		length int
		want   string
		total  int64
		done   bool
	}{
		{name: "whole", offset: 0, length: 64, want: attachBody, total: int64(len(attachBody)), done: true},
		{name: "head", offset: 0, length: 8, want: attachBody[:8], total: int64(len(attachBody))},
		{name: "tail", offset: 8, length: 16, want: attachBody[8:], total: int64(len(attachBody)), done: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := s.ReadChunk(ChunkArg{ID: "k3m9f2a1", Offset: tc.offset, Length: tc.length})
			if !got.OK {
				t.Fatalf("ReadAttachment = %+v", got.Result)
			}
			data, err := base64.StdEncoding.DecodeString(got.Data)
			if err != nil {
				t.Fatalf("data is not base64: %v", err)
			}
			if string(data) != tc.want {
				t.Errorf("data = %q, want %q", string(data), tc.want)
			}
			if got.Total != tc.total {
				t.Errorf("total = %d, want %d", got.Total, tc.total)
			}
			if got.Done != tc.done {
				t.Errorf("done = %v, want %v", got.Done, tc.done)
			}
			if got.Name != "图.png" || got.MIME != "image/png" {
				t.Errorf("name/mime = %q/%q", got.Name, got.MIME)
			}
		})
	}
}

func TestReadAttachmentRejects(t *testing.T) {
	s, _ := attachContainer(t)
	blank := NewSession("doci test")
	cases := []struct {
		name string
		s    *Session
		arg  ChunkArg
		code string
	}{
		{name: "unknown id", s: s, arg: ChunkArg{ID: "zzzzzzzz", Length: 4}, code: docfile.CodeAttachMissing},
		{name: "blank document", s: blank, arg: ChunkArg{ID: "k3m9f2a1", Length: 4},
			code: docfile.CodeAttachMissing},
		{name: "zero length", s: s, arg: ChunkArg{ID: "k3m9f2a1", Length: 0}, code: docfile.CodeBadArg},
		{name: "negative offset", s: s, arg: ChunkArg{ID: "k3m9f2a1", Offset: -1, Length: 4},
			code: docfile.CodeBadArg},
		{name: "offset past entry", s: s, arg: ChunkArg{ID: "k3m9f2a1", Offset: 64, Length: 4},
			code: docfile.CodeBadArg},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := tc.s.ReadChunk(tc.arg)
			if got.OK || got.Code != tc.code {
				t.Errorf("result = %+v, want code %q", got.Result, tc.code)
			}
			if got.Data != "" {
				t.Errorf("failure carried %d bytes", len(got.Data))
			}
			if got.Message == "" || got.Hint == "" {
				t.Errorf("failure has no user text: %+v", got.Result)
			}
		})
	}
}

func TestReadAttachmentDamaged(t *testing.T) {
	s, path := attachContainer(t)
	tamperAsset(t, path)
	s.Close()
	if err := s.Open(path); err != nil {
		t.Fatalf("Open: %v", err)
	}
	list := s.Attachments()
	if len(list.Items) != 1 || list.Items[0].Status != AttachmentDamaged {
		t.Fatalf("list = %+v, want one damaged item", list.Items)
	}
	got := s.ReadChunk(ChunkArg{ID: "k3m9f2a1", Length: 4})
	if got.OK || got.Code != docfile.CodeAttachCorrupt {
		t.Errorf("result = %+v, want %q", got.Result, docfile.CodeAttachCorrupt)
	}
	if got.Data != "" {
		t.Errorf("damaged attachment returned %d bytes", len(got.Data))
	}
}

// TestReadChunkPending covers the attachment inserted since the last save: it
// has no container entry, so a slice comes from the source file (path insert)
// or from pasted bytes (M3-T5). Without this the editor paints every unsaved
// image as damaged (M3 返工).
func TestReadChunkPending(t *testing.T) {
	payload := []byte("PK\x03\x04 pasted workbook")
	s := NewSession("doci test")
	pasted, err := s.AddAttachments([]attach.Item{{
		Name:   "image.png",
		Ext:    "png",
		Size:   int64(len(payload)),
		MIME:   "image/png",
		Digest: strings.Repeat("b", 64),
		Data:   payload,
	}}, false)
	if err != nil {
		t.Fatalf("add pasted: %v", err)
	}

	src := filepath.Join(t.TempDir(), "报表.xlsx")
	if err := os.WriteFile(src, payload, 0o600); err != nil {
		t.Fatalf("write source: %v", err)
	}
	item, err := attach.FileItem(src)
	if err != nil {
		t.Fatalf("FileItem: %v", err)
	}
	fromFile, err := s.AddAttachments([]attach.Item{item}, false)
	if err != nil {
		t.Fatalf("add file: %v", err)
	}

	for _, tc := range []struct {
		name string
		id   string
	}{
		{"pasted", pasted[0].Record.ID},
		{"file", fromFile[0].Record.ID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			head := s.ReadChunk(ChunkArg{ID: tc.id, Offset: 0, Length: 4})
			if !head.OK || head.Total != int64(len(payload)) || head.Done {
				t.Fatalf("head = %+v", head)
			}
			data, err := base64.StdEncoding.DecodeString(head.Data)
			if err != nil || string(data) != string(payload[:4]) {
				t.Fatalf("head data = %q, err = %v", data, err)
			}
			tail := s.ReadChunk(ChunkArg{ID: tc.id, Offset: 4, Length: 64})
			if !tail.OK || !tail.Done {
				t.Fatalf("tail = %+v", tail)
			}
			data, err = base64.StdEncoding.DecodeString(tail.Data)
			if err != nil || string(data) != string(payload[4:]) {
				t.Fatalf("tail data = %q, err = %v", data, err)
			}
		})
	}

	// The source of a path insert is gone: the slice fails instead of reading
	// garbage, and the page can show the real reason.
	if err := os.Remove(src); err != nil {
		t.Fatalf("remove source: %v", err)
	}
	gone := s.ReadChunk(ChunkArg{ID: fromFile[0].Record.ID, Length: 4})
	if gone.OK || gone.Code != docfile.CodeFileMissing {
		t.Fatalf("missing source = %+v, want %q", gone.Result, docfile.CodeFileMissing)
	}
}

// previewContainer saves one attachment per preview kind and opens it, so the
// meta tests read the same records the page asks about (M4-T3).
func previewContainer(t *testing.T) (*Session, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "preview.doci")
	doc := docfile.Document{
		FormatVersion: docfile.FormatVersion,
		Generator:     "doci test",
		Title:         "预览",
		Layout:        docfile.Layout{Skin: docfile.SkinWin11Light, WidthMode: docfile.WidthStandard},
		SavedAt:       time.Now().Format(time.RFC3339),
	}
	var assets []docfile.AssetInput
	for _, f := range []struct{ id, name, ext string }{
		{"prvw0001", "报表.xlsx", "xlsx"},
		{"prvw0002", "说明.txt", "txt"},
		{"prvw0003", "readme.md", "md"},
		{"prvw0004", "手册.pdf", "pdf"},
		{"prvw0005", "纪要.docx", "docx"},
	} {
		doc.Attachments = append(doc.Attachments, docfile.Attachment{
			ID:   f.id,
			Name: f.name,
			MIME: attach.MIMEOf(f.name),
		})
		assets = append(assets, docfile.AssetInput{ID: f.id, Ext: f.ext, Data: []byte(attachBody)})
	}
	if _, err := docfile.Save(path, doc, []byte("正文\n"), assets, nil); err != nil {
		t.Fatalf("Save: %v", err)
	}
	s := NewSession("doci test")
	if err := s.Open(path); err != nil {
		t.Fatalf("Open: %v", err)
	}
	return s, path
}

// TestAttachmentMeta covers the reply the page uses to pick a renderer: the
// kind comes from the name only, and the plan carries the limit of that kind
// (design 2.4.5, R-5.4.10).
func TestAttachmentMeta(t *testing.T) {
	s, _ := previewContainer(t)
	cases := []struct {
		name string
		id   string
		kind preview.Kind
		file string
		max  int64
	}{
		{name: "spreadsheet", id: "prvw0001", kind: preview.KindXLSX, file: "报表.xlsx", max: preview.TableMaxBytes},
		{name: "plain text", id: "prvw0002", kind: preview.KindTXT, file: "说明.txt", max: preview.TextMaxBytes},
		{name: "markdown", id: "prvw0003", kind: preview.KindMD, file: "readme.md", max: preview.TextMaxBytes},
		{name: "pdf", id: "prvw0004", kind: preview.KindPDF, file: "手册.pdf", max: preview.PDFMaxBytes},
		{name: "docx", id: "prvw0005", kind: preview.KindUnsupported, file: "纪要.docx"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := s.AttachmentMeta(MetaArg{AttachmentID: tc.id})
			if !got.OK {
				t.Fatalf("meta = %+v", got.Result)
			}
			if got.Kind != tc.kind {
				t.Errorf("kind = %q, want %q", got.Kind, tc.kind)
			}
			if got.Name != tc.file {
				t.Errorf("name = %q, want %q", got.Name, tc.file)
			}
			if got.Size != int64(len(attachBody)) {
				t.Errorf("size = %d, want %d", got.Size, len(attachBody))
			}
			if got.Corrupt {
				t.Errorf("corrupt = true for an intact attachment")
			}
			if got.Plan.Kind != tc.kind || got.Plan.Size != got.Size {
				t.Errorf("plan = %+v", got.Plan)
			}
			if got.Plan.Max != tc.max {
				t.Errorf("plan max = %d, want %d", got.Plan.Max, tc.max)
			}
			if got.Plan.Limited {
				t.Errorf("plan limited = true below the limit: %+v", got.Plan)
			}
		})
	}

	// A reference the document dropped and a document that was never saved are
	// refused before any byte is read, so the editor keeps its badge.
	missing := s.AttachmentMeta(MetaArg{AttachmentID: "zzzzzzzz"})
	if missing.OK || missing.Code != docfile.CodeAttachMissing {
		t.Errorf("unknown id = %+v, want %q", missing.Result, docfile.CodeAttachMissing)
	}
	if missing.Message == "" || missing.Hint == "" {
		t.Errorf("failure has no user text: %+v", missing.Result)
	}
	if blank := NewSession("doci test").AttachmentMeta(MetaArg{AttachmentID: "prvw0001"}); blank.OK {
		t.Errorf("blank document answered %+v", blank.Result)
	}
}

// TestAttachmentMetaCorrupt marks the entry the open pipeline skipped, so the
// page can explain the damage instead of opening an empty preview (M4-T3).
func TestAttachmentMetaCorrupt(t *testing.T) {
	s, path := previewContainer(t)
	tamperAsset(t, path)
	s.Close()
	if err := s.Open(path); err != nil {
		t.Fatalf("Open: %v", err)
	}
	got := s.AttachmentMeta(MetaArg{AttachmentID: "prvw0004"})
	if !got.OK {
		t.Fatalf("meta = %+v", got.Result)
	}
	if !got.Corrupt {
		t.Errorf("corrupt = false for a tampered entry")
	}
	// The kind and the plan still answer: the page shows the reason, not a
	// guessed renderer.
	if got.Kind != preview.KindPDF || got.Plan.Max != preview.PDFMaxBytes {
		t.Errorf("meta = %+v", got)
	}
}
