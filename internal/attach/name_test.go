package attach

import (
	"strings"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// TestAttachID covers spec 6.4.1 and design 2.3.6-5: 2000 draws are eight
// characters of [a-z0-9] and no identifier repeats.
func TestAttachID(t *testing.T) {
	const draws = 2000
	seen := make(map[string]bool, draws)
	for i := 0; i < draws; i++ {
		id, err := NewID()
		if err != nil {
			t.Fatalf("draw %d: %v", i, err)
		}
		if len(id) != IDLength {
			t.Fatalf("draw %d: id %q has %d characters, want %d", i, id, len(id), IDLength)
		}
		for j := 0; j < len(id); j++ {
			c := id[j]
			if (c < 'a' || c > 'z') && (c < '0' || c > '9') {
				t.Fatalf("draw %d: id %q has %q outside [a-z0-9]", i, id, c)
			}
		}
		if seen[id] {
			t.Fatalf("draw %d: id %q drawn twice in %d draws", i, id, draws)
		}
		seen[id] = true
	}
}

// TestAttachIDUnique covers design 2.3.6-5: a colliding draw is retried, and an
// always-colliding used closure ends in E_INTERNAL after MaxIDAttempts draws.
func TestAttachIDUnique(t *testing.T) {
	calls := 0
	id, err := NewUniqueID(func(string) bool {
		calls++
		return calls < 3
	})
	if err != nil {
		t.Fatalf("unique id: %v", err)
	}
	if len(id) != IDLength {
		t.Fatalf("id = %q, want %d characters", id, IDLength)
	}
	if calls != 3 {
		t.Fatalf("drew %d times, want 3 (two collisions then a free draw)", calls)
	}

	calls = 0
	_, err = NewUniqueID(func(string) bool {
		calls++
		return true
	})
	if calls != MaxIDAttempts {
		t.Fatalf("drew %d times before giving up, want %d", calls, MaxIDAttempts)
	}
	if docfile.CodeOf(err) != docfile.CodeInternal {
		t.Fatalf("code = %q, want %q", docfile.CodeOf(err), docfile.CodeInternal)
	}

	// A nil used closure accepts the first draw, the shape used by tests and by
	// callers that insert into an empty document.
	if id, err := NewUniqueID(nil); err != nil || len(id) != IDLength {
		t.Fatalf("nil used: id = %q err = %v, want an eight character id", id, err)
	}
}

// TestAttachExt covers R-5.3.11 and design 2.3.6-5: the entry extension is the
// last dot's tail, lower cased, filtered to [a-z0-9], cut to 16, else "bin".
// Every case below is an input the rule can meet, including the rejection
// shapes (no dot, empty tail, nothing left after filtering, too long).
func TestAttachExt(t *testing.T) {
	cases := []struct {
		name string
		want string
		why  string
	}{
		{"季度 报告 (终版).XLSX", "xlsx", "task case: Chinese, spaces, brackets, upper case"},
		{"README", "bin", "task case: no extension at all"},
		{"报告.", "bin", "dot with an empty tail"},
		{"", "bin", "empty name"},
		{".gitignore", "gitignore", "dot is the first character, tail is usable"},
		{"a.tar.gz", "gz", "only the last dot decides"},
		{"a.PDF", "pdf", "upper case is lowered"},
		{"a.7z", "7z", "digits are kept"},
		{"a.E_X-E", "exe", "underscore and dash are filtered out"},
		{"a.中x", "x", "non-ASCII is filtered out"},
		{"a.中文", "bin", "only non-ASCII left"},
		{"a.abcdefghijklmnop", "abcdefghijklmnop", "exactly 16 characters survive"},
		{"a.abcdefghijklmnopq", "abcdefghijklmnop", "17 characters are cut to 16"},
		{"a.中abcdefghijklmnopq", "abcdefghijklmnop", "cut applies after filtering"},
		{"C:\\dir\\a.PDF", "pdf", "a path keeps only the tail"},
	}
	for _, c := range cases {
		got := ExtOf(c.name)
		if got != c.want {
			t.Errorf("ExtOf(%q) = %q, want %q (%s)", c.name, got, c.want, c.why)
		}
		if len(got) < 1 || len(got) > MaxExtLen {
			t.Errorf("ExtOf(%q) = %q, length %d outside 1-%d", c.name, got, len(got), MaxExtLen)
		}
		if strings.ToLower(got) != got {
			t.Errorf("ExtOf(%q) = %q, want lower case", c.name, got)
		}
	}

	// The attachment name stays verbatim in document.json (R-5.3.3): ExtOf is a
	// pure function over the name and never rewrites it.
	name := "季度 报告 (终版).XLSX"
	first := ExtOf(name)
	second := ExtOf(name)
	if first != second || name != "季度 报告 (终版).XLSX" {
		t.Fatalf("ExtOf(%q) = %q then %q, want a pure function", name, first, second)
	}
}
