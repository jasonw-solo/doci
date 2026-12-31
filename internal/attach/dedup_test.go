package attach

import (
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// record builds one attachment record with the given name and digest.
func record(id, name, digest string) docfile.Attachment {
	return docfile.Attachment{
		ID: id, Name: name, Size: 3,
		MIME: MIMEOf(name), Digest: docfile.FormatDigest(digest),
		Entry: docfile.AssetEntry(id, ExtOf(name)),
	}
}

// TestDedup covers R-5.3.4 and spec 5.3.3-2: an identical digest reuses the
// existing record, and a same-name different-digest insert gets a numbered
// display name while the entry stays assets/<id>.<ext>.
func TestDedup(t *testing.T) {
	first := record("k3m9f2a1", "报告.pdf", "aa11")
	second := record("7q2b0c4d", "报告 (2).pdf", "bb22")

	if got, ok := Find(first.Digest, []docfile.Attachment{first}); !ok || got.ID != first.ID {
		t.Fatalf("Find(%q) = %+v ok=%v, want the existing record", first.Digest, got, ok)
	}
	if _, ok := Find(docfile.FormatDigest("cc33"), []docfile.Attachment{first, second}); ok {
		t.Fatalf("Find of an unknown digest matched, want no match")
	}
	if _, ok := Find("", []docfile.Attachment{first}); ok {
		t.Fatalf("Find of an empty digest matched, want no match")
	}

	if got := DisplayName("报告.pdf", nil); got != "报告.pdf" {
		t.Fatalf("free name = %q, want it unchanged", got)
	}
	used := map[string]bool{"报告.pdf": true}
	if got := DisplayName("报告.pdf", func(n string) bool { return used[n] }); got != "报告 (2).pdf" {
		t.Fatalf("second name = %q, want 报告 (2).pdf", got)
	}
	used["报告 (2).pdf"] = true
	if got := DisplayName("报告.pdf", func(n string) bool { return used[n] }); got != "报告 (3).pdf" {
		t.Fatalf("third name = %q, want 报告 (3).pdf", got)
	}
	if got := DisplayName("README", func(n string) bool { return n == "README" }); got != "README (2)" {
		t.Fatalf("name without extension = %q, want README (2)", got)
	}
	// ExtOf and DisplayName agree that a leading dot does not start the
	// extension: the counter goes to the end.
	if got := DisplayName(".gitignore", func(n string) bool { return n == ".gitignore" }); got != ".gitignore (2)" {
		t.Fatalf("dot file = %q, want .gitignore (2)", got)
	}

	// The numbered name never touches the identifier or the entry.
	renamed := DisplayName("报告.pdf", func(n string) bool { return used[n] })
	if second.Entry != "assets/7q2b0c4d.pdf" || ExtOf(renamed) != "pdf" {
		t.Fatalf("entry = %q ext = %q, want assets/7q2b0c4d.pdf and pdf", second.Entry, ExtOf(renamed))
	}
}
