package preview

import "testing"

// TestKind covers R-5.4.1: three spreadsheet extensions share one renderer,
// plain text and source code are text, Markdown and PDF have their own
// renderers, and everything else previews as unsupported.
func TestKind(t *testing.T) {
	cases := []struct {
		name string
		want Kind
	}{
		{"报表.xlsx", KindXLSX},
		{"旧表.xls", KindXLSX},
		{"导出.csv", KindXLSX},
		{"报表.XLSX", KindXLSX},
		{"说明.txt", KindTXT},
		{"main.go", KindTXT},
		{"app.py", KindTXT},
		{"settings.yaml", KindTXT},
		{"notes.md", KindMD},
		{"README.MD", KindMD},
		{"手册.pdf", KindPDF},
		{"方案.docx", KindUnsupported},
		{"汇报.pptx", KindUnsupported},
		{"图.png", KindUnsupported},
		{"打包.zip", KindUnsupported},
		{"README", KindUnsupported},
		{".gitignore", KindUnsupported},
		{"a.tar.gz", KindUnsupported},
		{"a.markdown", KindUnsupported},
		{"", KindUnsupported},
	}
	for _, c := range cases {
		if got := KindOf(c.name); got != c.want {
			t.Errorf("KindOf(%q) = %q, want %q", c.name, got, c.want)
		}
	}
}

// TestKindSupported keeps the unsupported branch in one place: the page asks
// this before it offers "save as" instead of a preview (R-5.4.8).
func TestKindSupported(t *testing.T) {
	for _, k := range []Kind{KindXLSX, KindTXT, KindMD, KindPDF} {
		if !k.Supported() {
			t.Errorf("%q reports unsupported", k)
		}
	}
	if KindUnsupported.Supported() {
		t.Error(`"unsupported" reports supported`)
	}
}

// TestPlan covers R-5.4.10: the limits are strict (a file exactly at the limit
// is read whole), text keeps the first 2 MB, and a table or PDF is left to
// on-demand chunks with no prefix.
func TestPlan(t *testing.T) {
	cases := []struct {
		name    string
		kind    Kind
		size    int64
		limited bool
		max     int64
		prefix  int64
		note    string
	}{
		{"small table", KindXLSX, 1 << 20, false, TableMaxBytes, 0, ""},
		{"table at the limit", KindXLSX, TableMaxBytes, false, TableMaxBytes, 0, ""},
		{"table over the limit", KindXLSX, TableMaxBytes + 1, true, TableMaxBytes, 0, pagedNote},
		{"small text", KindTXT, 1 << 20, false, TextMaxBytes, 0, ""},
		{"text at the limit", KindTXT, TextMaxBytes, false, TextMaxBytes, 0, ""},
		{"text over the limit", KindTXT, TextMaxBytes + 1, true, TextMaxBytes, TextPrefixBytes, truncatedNote},
		{"markdown over the limit", KindMD, TextMaxBytes + 1, true, TextMaxBytes, TextPrefixBytes, truncatedNote},
		{"pdf at the limit", KindPDF, PDFMaxBytes, false, PDFMaxBytes, 0, ""},
		{"pdf over the limit", KindPDF, PDFMaxBytes + 1, true, PDFMaxBytes, 0, pagedNote},
		{"unsupported has no limit", KindUnsupported, 1 << 40, false, 0, 0, ""},
	}
	for _, c := range cases {
		plan := PlanFor(c.kind, c.size)
		if plan.Kind != c.kind || plan.Size != c.size || plan.Max != c.max {
			t.Errorf("%s: plan = %+v, want kind=%q size=%d max=%d",
				c.name, plan, c.kind, c.size, c.max)
		}
		if plan.Limited != c.limited || plan.Prefix != c.prefix || plan.Note != c.note {
			t.Errorf("%s: limited=%v prefix=%d note=%q, want %v/%d/%q",
				c.name, plan.Limited, plan.Prefix, plan.Note, c.limited, c.prefix, c.note)
		}
	}
}

// TestPlanBoundaries re-checks the strictness with sizes that are not the
// round numbers above: one byte under the limit stays whole.
func TestPlanBoundaries(t *testing.T) {
	if plan := PlanFor(KindTXT, TextMaxBytes-1); plan.Limited {
		t.Errorf("one byte under the text limit: %+v", plan)
	}
	if plan := PlanFor(KindTXT, TextMaxBytes+2); !plan.Limited || plan.Prefix != TextPrefixBytes {
		t.Errorf("two bytes over the text limit: %+v", plan)
	}
	if plan := PlanFor(KindMD, 0); plan.Limited {
		t.Errorf("empty markdown: %+v", plan)
	}
}
