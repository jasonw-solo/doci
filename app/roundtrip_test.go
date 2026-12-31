package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// roundtripDir holds the golden Markdown samples (spec 7.4 M2 item 8).
const roundtripDir = "../web/samples/roundtrip"

// subsetCases are the syntax classes 01-subset.md must cover. Each mark is a
// literal fragment of the sample; a missing one means the sample stopped
// exercising that class.
var subsetCases = []struct{ kind, mark string }{
	{"h1", "# 一级标题\n"},
	{"h2", "\n## 二级标题\n"},
	{"h3", "\n### 三级标题\n"},
	{"h4", "\n#### 四级标题\n"},
	{"h5", "\n##### 五级标题\n"},
	{"h6", "\n###### 六级标题\n"},
	{"bold", "**粗体**"},
	{"italic", "*斜体*"},
	{"strike", "~~删除线~~"},
	{"inline-code", "`行内代码`"},
	{"link", "[链接](https://example.com/doc)"},
	{"image", "![示意图](pic.png)"},
	{"blockquote", "> 引用第一行"},
	{"bullet-list", "\n- 无序一\n"},
	{"nested-list", "\n  - 嵌套二点一\n"},
	{"ordered-list", "\n1. 有序一\n"},
	{"thematic-break", "\n---\n"},
	{"fenced-code", "```js"},
	{"table", "| 列一 | 列二 | 列三 |"},
}

// TestRoundtrip saves every sample unchanged and reopens it: the container
// must return content.md byte for byte (spec R-5.2.15).
func TestRoundtrip(t *testing.T) {
	files, err := filepath.Glob(filepath.Join(roundtripDir, "*.md"))
	if err != nil {
		t.Fatalf("glob %s: %v", roundtripDir, err)
	}
	if len(files) < 4 {
		t.Fatalf("samples under %s = %d, want at least 4", roundtripDir, len(files))
	}
	for _, file := range files {
		body, err := os.ReadFile(file)
		if err != nil {
			t.Fatalf("read %s: %v", file, err)
		}
		source := string(body)
		t.Run(filepath.Base(file), func(t *testing.T) {
			session := blankSession()
			session.SetSource(source)
			path := filepath.Join(t.TempDir(), "roundtrip.doci")
			if err := session.SaveAs(path); err != nil {
				t.Fatalf("SaveAs: %v", err)
			}
			loaded, err := docfile.ReadFile(path)
			if err != nil {
				t.Fatalf("ReadFile: %v", err)
			}
			if got := string(loaded.Content); got != source {
				t.Fatalf("content.md changed:\n--- want ---\n%s\n--- got ---\n%s", source, got)
			}
			// The reopen path must hand the same bytes to the editor.
			again := blankSession()
			if err := again.Open(path); err != nil {
				t.Fatalf("Open: %v", err)
			}
			if got := again.State().Source; got != source {
				t.Fatalf("reopened source changed:\n--- want ---\n%s\n--- got ---\n%s", source, got)
			}
		})
	}
}

// TestRoundtripSubset guards the breadth of the subset sample: 18 syntax
// classes plus inline and block math.
func TestRoundtripSubset(t *testing.T) {
	body, err := os.ReadFile(filepath.Join(roundtripDir, "01-subset.md"))
	if err != nil {
		t.Fatalf("read subset sample: %v", err)
	}
	sample := string(body)
	for _, c := range subsetCases {
		if !strings.Contains(sample, c.mark) {
			t.Errorf("subset sample lost the %s class (%q)", c.kind, c.mark)
		}
	}
	math, err := os.ReadFile(filepath.Join(roundtripDir, "02-math.md"))
	if err != nil {
		t.Fatalf("read math sample: %v", err)
	}
	for kind, mark := range map[string]string{"inline": "$E=mc^2$", "block": "$$\na^2+b^2=c^2\n$$"} {
		if !strings.Contains(string(math), mark) {
			t.Errorf("math sample lost the %s formula (%q)", kind, mark)
		}
	}
}

// TestRoundtripRawHTML keeps the super-set promise of R-5.2.4: a <details>
// block and a footnote definition survive a save untouched.
func TestRoundtripRawHTML(t *testing.T) {
	for _, name := range []string{"03-html-block.md", "04-footnote.md"} {
		body, err := os.ReadFile(filepath.Join(roundtripDir, name))
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		session := blankSession()
		session.SetSource(string(body))
		path := filepath.Join(t.TempDir(), name+".doci")
		if err := session.SaveAs(path); err != nil {
			t.Fatalf("SaveAs %s: %v", name, err)
		}
		loaded, err := docfile.ReadFile(path)
		if err != nil {
			t.Fatalf("ReadFile %s: %v", name, err)
		}
		content := string(loaded.Content)
		if content != string(body) {
			t.Fatalf("%s: content.md is not byte identical", name)
		}
		for _, mark := range rawMarks(name) {
			if !strings.Contains(content, mark) {
				t.Errorf("%s: content.md lost %q", name, mark)
			}
		}
	}
}

// rawMarks lists the fragments that must appear in a raw sample's content.
func rawMarks(name string) []string {
	if name == "03-html-block.md" {
		return []string{"<details>", "<summary>", "</details>", "<figure>", "<figcaption>"}
	}
	return []string{"[^1]: 脚注内容。", "[^long]:"}
}
