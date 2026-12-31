package docfile

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

// hexDigest builds a well-formed digest body of the requested length.
func hexDigest(pattern string) string {
	var b strings.Builder
	for b.Len() < 64 {
		b.WriteString(pattern)
	}
	return FormatDigest(b.String()[:64])
}

// validDoc returns a document that passes Validate; cases mutate a clone.
func validDoc() Document {
	return Document{
		FormatVersion: FormatVersion,
		Generator:     "doci 0.1.4",
		Title:         "季度复盘",
		Layout:        Layout{Skin: SkinWin11Light, WidthMode: WidthStandard},
		SavedAt:       "2026-12-31T12:00:00+08:00",
		Attachments: []Attachment{{
			ID:     "k3m9f2a1",
			Name:   "季度 报告 (终版).XLSX",
			Size:   245760,
			MIME:   "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			Digest: hexDigest("3b1f"),
			Entry:  "assets/k3m9f2a1.xlsx",
		}},
		ContainerDigest: hexDigest("5f0c"),
	}
}

// attachmentSet returns n distinct attachment records of one byte each.
func attachmentSet(n int) []Attachment {
	list := make([]Attachment, n)
	for i := range list {
		id := fmt.Sprintf("a%07d", i)
		list[i] = Attachment{
			ID:     id,
			Name:   "文件.xlsx",
			Size:   1,
			MIME:   "application/octet-stream",
			Digest: hexDigest("00aa"),
			Entry:  AssetsDir + id + ".xlsx",
		}
	}
	return list
}

func TestDocumentJSON(t *testing.T) {
	width := func(v int) *int { return &v }

	tests := []struct {
		name   string
		mutate func(*Document)
		want   string
	}{
		{"valid", func(*Document) {}, ""},
		{"empty title is resolved later", func(d *Document) { d.Title = "" }, ""},
		{"missing formatVersion", func(d *Document) { d.FormatVersion = "" }, CodeContainerStructure},
		{"formatVersion without minor", func(d *Document) { d.FormatVersion = "1" }, CodeContainerStructure},
		{"formatVersion with two dots", func(d *Document) { d.FormatVersion = "1.0.1" }, CodeContainerStructure},
		{"formatVersion with letter", func(d *Document) { d.FormatVersion = "1.a" }, CodeContainerStructure},
		{"unknown skin", func(d *Document) { d.Layout.Skin = "dracula" }, CodeContainerStructure},
		{"unknown width mode", func(d *Document) { d.Layout.WidthMode = "split" }, CodeContainerStructure},
		{"custom width 299", func(d *Document) {
			d.Layout.WidthMode, d.Layout.CustomWidth = WidthCustom, width(299)
		}, CodeBadArg},
		{"custom width 3001", func(d *Document) {
			d.Layout.WidthMode, d.Layout.CustomWidth = WidthCustom, width(3001)
		}, CodeBadArg},
		{"custom width missing", func(d *Document) { d.Layout.WidthMode = WidthCustom }, CodeBadArg},
		{"custom width 300 boundary", func(d *Document) {
			d.Layout.WidthMode, d.Layout.CustomWidth = WidthCustom, width(300)
		}, ""},
		{"custom width 3000 boundary", func(d *Document) {
			d.Layout.WidthMode, d.Layout.CustomWidth = WidthCustom, width(3000)
		}, ""},
		{"stray custom width is ignored", func(d *Document) { d.Layout.CustomWidth = width(800) }, ""},
		{"title 200 runes", func(d *Document) { d.Title = strings.Repeat("字", 200) }, ""},
		{"title 201 runes", func(d *Document) { d.Title = strings.Repeat("字", 201) }, CodeContainerStructure},
		{"missing generator", func(d *Document) { d.Generator = "" }, CodeContainerStructure},
		{"savedAt without offset", func(d *Document) { d.SavedAt = "2026-12-31T12:00:00" }, CodeContainerStructure},
		{"savedAt with sub-second", func(d *Document) { d.SavedAt = "2026-12-31T12:00:00.5+08:00" }, CodeContainerStructure},
		{"savedAt empty", func(d *Document) { d.SavedAt = "" }, CodeContainerStructure},
		{"missing containerDigest", func(d *Document) { d.ContainerDigest = "" }, CodeContainerStructure},
		{"containerDigest without prefix", func(d *Document) {
			d.ContainerDigest = strings.Repeat("5f0c", 16)
		}, CodeContainerStructure},
		{"containerDigest uppercase", func(d *Document) {
			d.ContainerDigest = "sha256:" + strings.Repeat("5F0C", 16)
		}, CodeContainerStructure},
		{"attachment id 7 chars", func(d *Document) { d.Attachments[0].ID = "k3m9f2a" }, CodeContainerStructure},
		{"attachment id 9 chars", func(d *Document) { d.Attachments[0].ID = "k3m9f2a11" }, CodeContainerStructure},
		{"attachment id uppercase", func(d *Document) {
			d.Attachments[0].ID, d.Attachments[0].Entry = "K3M9F2A1", "assets/K3M9F2A1.xlsx"
		}, CodeContainerStructure},
		{"attachment id with dash", func(d *Document) { d.Attachments[0].ID = "k3m9f2-1" }, CodeContainerStructure},
		{"attachment entry id mismatch", func(d *Document) {
			d.Attachments[0].Entry = "assets/7q2b0c4d.xlsx"
		}, CodeContainerStructure},
		{"attachment entry outside assets", func(d *Document) {
			d.Attachments[0].Entry = "files/k3m9f2a1.xlsx"
		}, CodeContainerStructure},
		{"attachment entry without ext", func(d *Document) {
			d.Attachments[0].Entry = "assets/k3m9f2a1"
		}, CodeContainerStructure},
		{"attachment entry double ext", func(d *Document) {
			d.Attachments[0].Entry = "assets/k3m9f2a1.tar.gz"
		}, CodeContainerStructure},
		{"attachment entry uppercase ext", func(d *Document) {
			d.Attachments[0].Entry = "assets/k3m9f2a1.XLSX"
		}, CodeContainerStructure},
		{"attachment entry ext too long", func(d *Document) {
			d.Attachments[0].Entry = "assets/k3m9f2a1.abcdefghijklmnopq"
		}, CodeContainerStructure},
		{"attachment name empty", func(d *Document) { d.Attachments[0].Name = "" }, CodeContainerStructure},
		{"attachment name 256 runes", func(d *Document) {
			d.Attachments[0].Name = strings.Repeat("名", 256)
		}, CodeContainerStructure},
		{"attachment mime empty", func(d *Document) { d.Attachments[0].MIME = "" }, CodeContainerStructure},
		{"attachment size zero", func(d *Document) { d.Attachments[0].Size = 0 }, CodeAttachEmpty},
		{"attachment size negative", func(d *Document) { d.Attachments[0].Size = -1 }, CodeAttachEmpty},
		{"attachment size over 256MB", func(d *Document) {
			d.Attachments[0].Size = MaxAttachmentSize + 1
		}, CodeAttachTooLarge},
		{"attachment digest without prefix", func(d *Document) {
			d.Attachments[0].Digest = strings.Repeat("3b1f", 16)
		}, CodeContainerStructure},
		{"duplicate attachment id", func(d *Document) {
			d.Attachments = append(d.Attachments, d.Attachments[0])
		}, CodeContainerStructure},
		{"509 attachments", func(d *Document) { d.Attachments = attachmentSet(MaxAttachments) }, ""},
		{"510 attachments", func(d *Document) { d.Attachments = attachmentSet(MaxAttachments + 1) }, CodeLimitExceeded},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			doc := validDoc()
			tc.mutate(&doc)
			err := doc.Validate()
			if got := CodeOf(err); got != tc.want {
				t.Fatalf("Validate() code = %q, want %q (err=%v)", got, tc.want, err)
			}
		})
	}
}

func TestDecodeDocumentJSON(t *testing.T) {
	// editJSON re-encodes the valid document after the case edits its fields,
	// so absent keys and stray keys behave like they would on disk.
	editJSON := func(t *testing.T, mutate func(map[string]any)) []byte {
		t.Helper()
		raw, err := json.Marshal(validDoc())
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		mutate(m)
		out, err := json.Marshal(m)
		if err != nil {
			t.Fatalf("re-marshal: %v", err)
		}
		return out
	}
	firstAttachment := func(m map[string]any) map[string]any {
		list := m["attachments"].([]any)
		return list[0].(map[string]any)
	}
	layout := func(m map[string]any) map[string]any {
		return m["layout"].(map[string]any)
	}

	tests := []struct {
		name   string
		mutate func(map[string]any)
		raw    []byte
		want   string
	}{
		{"valid", func(map[string]any) {}, nil, ""},
		{"missing formatVersion", func(m map[string]any) { delete(m, "formatVersion") }, nil, CodeContainerStructure},
		{"unknown skin", func(m map[string]any) { layout(m)["skin"] = "dracula" }, nil, CodeContainerStructure},
		{"attachment id not 8 chars", func(m map[string]any) {
			firstAttachment(m)["id"] = "k3m9f2a"
		}, nil, CodeContainerStructure},
		{"custom width 299", func(m map[string]any) {
			layout(m)["widthMode"] = "custom"
			layout(m)["customWidth"] = 299
		}, nil, CodeBadArg},
		{"custom width 3001", func(m map[string]any) {
			layout(m)["widthMode"] = "custom"
			layout(m)["customWidth"] = 3001
		}, nil, CodeBadArg},
		{"unknown extra field is ignored", func(m map[string]any) { m["futureField"] = true }, nil, ""},
		{"utf8 bom", func(map[string]any) {}, []byte("\xEF\xBB\xBF{}"), CodeContainerStructure},
		{"trailing comma", func(map[string]any) {}, []byte(`{"formatVersion":"1.0",}`), CodeContainerStructure},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			raw := tc.raw
			if raw == nil {
				raw = editJSON(t, tc.mutate)
			}
			if _, err := DecodeDocument(raw); CodeOf(err) != tc.want {
				t.Fatalf("DecodeDocument() code = %q, want %q (err=%v)", CodeOf(err), tc.want, err)
			}
		})
	}
}

func TestDocumentJSONRoundTrip(t *testing.T) {
	doc := validDoc()
	raw, err := json.Marshal(doc)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	got, err := DecodeDocument(raw)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !reflect.DeepEqual(doc, *got) {
		t.Fatalf("round trip mismatch\n want %+v\n got  %+v", doc, *got)
	}
}

// validManifest returns a manifest that passes Validate; cases mutate a clone.
func validManifest() Manifest {
	return Manifest{
		Algorithm: Algorithm{CRC32: AlgorithmCRC32, SHA256: AlgorithmSHA256},
		Entries: []Entry{
			{Path: EntryContent, Method: MethodDeflate, CompressedSize: 1832,
				UncompressedSize: 5120, CRC32: "0011aabb", SHA256: strings.Repeat("c0de", 16)},
			{Path: EntryDocument, Method: MethodDeflate, CompressedSize: 812,
				UncompressedSize: 2048, CRC32: "55aa55aa", SHA256: strings.Repeat("d00d", 16)},
		},
	}
}

func TestManifestJSON(t *testing.T) {
	tests := []struct {
		name   string
		mutate func(*Manifest)
		want   string
	}{
		{"valid", func(*Manifest) {}, ""},
		{"wrong crc32 algorithm", func(m *Manifest) { m.Algorithm.CRC32 = "crc-32" }, CodeContainerStructure},
		{"wrong sha256 algorithm", func(m *Manifest) { m.Algorithm.SHA256 = "sha-256" }, CodeContainerStructure},
		{"unknown method", func(m *Manifest) { m.Entries[0].Method = "gzip" }, CodeContainerStructure},
		{"descending paths", func(m *Manifest) {
			m.Entries[0], m.Entries[1] = m.Entries[1], m.Entries[0]
		}, CodeContainerStructure},
		{"duplicate path", func(m *Manifest) { m.Entries[1].Path = m.Entries[0].Path }, CodeContainerStructure},
		{"records itself", func(m *Manifest) { m.Entries[1].Path = EntryManifest }, CodeContainerStructure},
		{"single entry", func(m *Manifest) { m.Entries = m.Entries[:1] }, CodeContainerStructure},
		{"empty entry path", func(m *Manifest) { m.Entries[0].Path = "" }, CodeContainerStructure},
		{"crc32 uppercase", func(m *Manifest) { m.Entries[0].CRC32 = "0011AABB" }, CodeContainerStructure},
		{"crc32 short", func(m *Manifest) { m.Entries[0].CRC32 = "0011aab" }, CodeContainerStructure},
		{"sha256 short", func(m *Manifest) { m.Entries[0].SHA256 = strings.Repeat("c0de", 16)[:63] }, CodeContainerStructure},
		{"negative size", func(m *Manifest) { m.Entries[0].CompressedSize = -1 }, CodeContainerStructure},
		{"stored sizes differ", func(m *Manifest) {
			m.Entries[0].Method = MethodStored
			m.Entries[0].CompressedSize = m.Entries[0].UncompressedSize + 1
		}, CodeContainerStructure},
		{"stored sizes equal", func(m *Manifest) {
			m.Entries[0].Method = MethodStored
			m.Entries[0].CompressedSize = m.Entries[0].UncompressedSize
		}, ""},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			man := validManifest()
			tc.mutate(&man)
			err := man.Validate()
			if got := CodeOf(err); got != tc.want {
				t.Fatalf("Validate() code = %q, want %q (err=%v)", got, tc.want, err)
			}
		})
	}

	raw, err := json.Marshal(validManifest())
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	got, err := DecodeManifest(raw)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !reflect.DeepEqual(validManifest(), *got) {
		t.Fatalf("round trip mismatch: %+v", *got)
	}
}

func TestFormatVersionMatchesConstants(t *testing.T) {
	if want := fmt.Sprintf("%d.%d", FormatMajor, FormatMinor); want != FormatVersion {
		t.Fatalf("FormatVersion = %q, want %q", FormatVersion, want)
	}
	if !validFormatVersion(FormatVersion) {
		t.Fatalf("FormatVersion %q is not <major>.<minor>", FormatVersion)
	}
}
