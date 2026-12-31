package docfile

import (
	"strings"
	"testing"
)

func TestMetaTitle(t *testing.T) {
	cases := []struct {
		title, path, want string
	}{
		{"季度复盘", "/tmp/a.doci", "季度复盘"},
		{"  季度复盘  ", "/tmp/a.doci", "季度复盘"},
		{"", "/tmp/季度 报告.doci", "季度 报告"},
		{"", "/tmp/Quarterly.DOCI", "Quarterly"},
		{"", ".doci", DefaultTitle},
		{"", "", DefaultTitle},
		{"   ", "/tmp/空白标题.doci", "空白标题"},
	}
	for _, c := range cases {
		if got := NormalizeTitle(c.title, c.path); got != c.want {
			t.Errorf("NormalizeTitle(%q, %q) = %q, want %q", c.title, c.path, got, c.want)
		}
	}
}

func TestMetaTitleTruncatesLongName(t *testing.T) {
	long := strings.Repeat("文", 260)
	got := NormalizeTitle("", "/tmp/"+long+".doci")
	if n := len([]rune(got)); n != MaxTitleRunes {
		t.Fatalf("title has %d runes, want %d", n, MaxTitleRunes)
	}
}

func TestMetaCustomWidth(t *testing.T) {
	cases := []struct {
		mode  WidthMode
		width *int
		code  string
	}{
		{WidthCustom, nil, CodeBadArg},
		{WidthCustom, intPtr(299), CodeBadArg},
		{WidthCustom, intPtr(3001), CodeBadArg},
		{WidthCustom, intPtr(300), ""},
		{WidthCustom, intPtr(3000), ""},
		{WidthStandard, intPtr(1200), ""},
		{WidthFull, intPtr(1), ""},
	}
	for _, c := range cases {
		doc := validDoc()
		doc.Layout = Layout{Skin: SkinWin11Light, WidthMode: c.mode, CustomWidth: c.width}
		if err := CheckMeta(&doc, containerNames(&doc)); CodeOf(err) != c.code {
			t.Errorf("CheckMeta(%s, %v) code = %q, want %q",
				c.mode, c.width, CodeOf(err), c.code)
			continue
		}
		if c.code == "" && c.mode != WidthCustom && doc.Layout.CustomWidth != nil {
			t.Errorf("%s kept customWidth %d after normalization", c.mode, *doc.Layout.CustomWidth)
		}
	}
}

func TestMetaEntryContract(t *testing.T) {
	doc := validDoc()
	names := containerNames(&doc)
	if err := CheckMeta(&doc, names); err != nil {
		t.Fatalf("valid document: %v", err)
	}

	missing := validDoc()
	missing.Attachments[0].Entry = AssetsDir + "k3m9f2a1.pdf"
	if err := CheckMeta(&missing, names); CodeOf(err) != CodeContainerStructure {
		t.Errorf("unregistered entry code = %q", CodeOf(err))
	}

	orphan := validDoc()
	orphan.Attachments = nil
	if err := CheckMeta(&orphan, names); CodeOf(err) != CodeContainerStructure {
		t.Errorf("orphan asset code = %q", CodeOf(err))
	}

	dup := validDoc()
	dup.Attachments = append(dup.Attachments, dup.Attachments[0])
	dup.Attachments[1].ID = "zzzzzzzz"
	if err := CheckMeta(&dup, names); CodeOf(err) != CodeContainerStructure {
		t.Errorf("double claim code = %q", CodeOf(err))
	}
}

func TestMetaTooManyAttachments(t *testing.T) {
	doc := validDoc()
	doc.Attachments = attachmentSet(MaxAttachments + 1)
	if err := CheckMeta(&doc, containerNames(&doc)); CodeOf(err) != CodeLimitExceeded {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeLimitExceeded)
	}
}

// containerNames lists the entries a container for doc would hold.
func containerNames(doc *Document) []string {
	names := []string{EntryDocument, EntryContent, EntryManifest}
	for _, a := range doc.Attachments {
		names = append(names, a.Entry)
	}
	return names
}

func intPtr(v int) *int { return &v }
