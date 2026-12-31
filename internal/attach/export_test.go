package attach

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// exportCode reads the error code out of a docfile.Error.
func exportCode(t *testing.T, err error) string {
	t.Helper()
	var de *docfile.Error
	if errors.As(err, &de) {
		return de.Code
	}
	if err == nil {
		return ""
	}
	t.Fatalf("unexpected error type: %v", err)
	return ""
}

// TestExportTarget covers R-5.3.8: a named target keeps its own name, a target
// without an extension gets the original one, and relative paths, paths that
// walk up a folder and .doci targets are refused.
func TestExportTarget(t *testing.T) {
	dir := t.TempDir()
	up := dir + string(filepath.Separator) + ".." + string(filepath.Separator) + "副本.xlsx"
	cases := []struct {
		name   string
		picked string
		want   string
		code   string
		why    string
	}{
		{"报表.xlsx", filepath.Join(dir, "报表-副本"),
			filepath.Join(dir, "报表-副本.xlsx"), "", "extension added"},
		{"报表.xlsx", filepath.Join(dir, "报表-副本.xlsm"),
			filepath.Join(dir, "报表-副本.xlsm"), "", "own extension kept"},
		{"README", filepath.Join(dir, "说明"), filepath.Join(dir, "说明"),
			"", "no original extension, none added"},
		{"报表.xlsx", filepath.Join(dir, "报表.v2"), filepath.Join(dir, "报表.v2"),
			"", "dotted name keeps its extension"},
		{"报表.xlsx", "", "", docfile.CodeBadArg, "empty target"},
		{"报表.xlsx", "副本.xlsx", "", docfile.CodeBadArg, "relative target"},
		{"报表.xlsx", up, "", docfile.CodeBadArg, "walks up a folder"},
		{"报表.xlsx", filepath.Join(dir, "副本.doci"), "", docfile.CodeBadArg, ".doci target"},
	}
	for _, c := range cases {
		got, err := ExportTarget(c.name, c.picked)
		if c.code != "" {
			if code := exportCode(t, err); code != c.code {
				t.Fatalf("%s: code = %q, want %q", c.why, code, c.code)
			}
			continue
		}
		if err != nil {
			t.Fatalf("%s: %v", c.why, err)
		}
		if got != c.want {
			t.Fatalf("%s: target = %q, want %q", c.why, got, c.want)
		}
	}
}

// TestCopyEntry covers the container half of R-5.3.8: the exported bytes equal
// the stored entry, a missing entry reports E_ATTACH_MISSING, and a failed copy
// leaves neither the target nor the temporary file behind.
func TestCopyEntry(t *testing.T) {
	dir := t.TempDir()
	container := filepath.Join(dir, "src.doci")
	payload := []byte("PK\x03\x04 exported workbook")
	doc := docfile.Document{
		FormatVersion: docfile.FormatVersion,
		Generator:     "doci test",
		Title:         "导出",
		Layout:        docfile.Layout{Skin: docfile.SkinWin11Light, WidthMode: docfile.WidthStandard},
		SavedAt:       time.Now().Format(time.RFC3339),
		Attachments:   []docfile.Attachment{{ID: "abcd1234", Name: "报表.xlsx", MIME: MIMEOf("报表.xlsx")}},
	}
	if _, err := docfile.Save(container, doc, []byte("[报表](attachment:abcd1234)\n"),
		[]docfile.AssetInput{{ID: "abcd1234", Ext: "xlsx", Data: payload}}, nil); err != nil {
		t.Fatalf("save container: %v", err)
	}

	target := filepath.Join(dir, "报表-副本.xlsx")
	if err := CopyEntry(container, "assets/abcd1234.xlsx", target); err != nil {
		t.Fatalf("copy entry: %v", err)
	}
	got, err := os.ReadFile(target)
	if err != nil {
		t.Fatalf("read export: %v", err)
	}
	if string(got) != string(payload) {
		t.Fatalf("exported %d bytes, want the %d stored bytes", len(got), len(payload))
	}
	if _, err := os.Stat(target + exportTmpSuffix); !os.IsNotExist(err) {
		t.Fatalf("temporary file left behind: %v", err)
	}

	if err := CopyEntry(container, "assets/ffffffff.xlsx", target); exportCode(t, err) != docfile.CodeAttachMissing {
		t.Fatalf("missing entry: code = %q, want %q", exportCode(t, err), docfile.CodeAttachMissing)
	}

	// A target folder that does not exist fails without leaving a half file.
	gone := filepath.Join(dir, "no-such-folder", "x.xlsx")
	if err := CopyEntry(container, "assets/abcd1234.xlsx", gone); exportCode(t, err) != docfile.CodeIO {
		t.Fatalf("unwritable target: code = %q, want %q", exportCode(t, err), docfile.CodeIO)
	}
	if _, err := os.Stat(gone); !os.IsNotExist(err) {
		t.Fatalf("failed export left a file behind: %v", err)
	}
}
