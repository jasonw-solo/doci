package docfile

import (
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// DefaultTitle is the last fallback of the title chain (spec 6.2.1).
const DefaultTitle = "未命名文档"

// TitleFromPath derives a title from a container path: the base name without
// the .doci extension, trimmed and cut to the title limit.
func TitleFromPath(path string) string {
	if strings.TrimSpace(path) == "" {
		return ""
	}
	base := filepath.Base(path)
	if ext := filepath.Ext(base); strings.EqualFold(ext, ".doci") {
		base = strings.TrimSuffix(base, ext)
	}
	return truncateRunes(strings.TrimSpace(base), MaxTitleRunes)
}

// NormalizeTitle applies the title fallback chain of spec 6.2.1: the stored
// title, then the file name without its extension, then DefaultTitle.
func NormalizeTitle(title, path string) string {
	if t := strings.TrimSpace(title); t != "" {
		return t
	}
	if t := TitleFromPath(path); t != "" {
		return t
	}
	return DefaultTitle
}

// CheckMeta cross-checks document.json against the container entry names and
// normalizes fields a reader may legally ignore (spec 6.2.4, 6.5.3). It runs
// once the entry list is known and before the session becomes editable, so a
// misregistered attachment is reported as a structure error, not as damage.
func CheckMeta(doc *Document, entries []string) error {
	if err := doc.Layout.Validate(); err != nil {
		return err
	}
	// A customWidth stored next to a non-custom mode is meaningless; drop it
	// instead of failing a document that is otherwise writable.
	if doc.Layout.WidthMode != WidthCustom {
		doc.Layout.CustomWidth = nil
	}
	if len(doc.Attachments) > MaxAttachments {
		return errorf(CodeLimitExceeded,
			"%d attachments, limit is %d", len(doc.Attachments), MaxAttachments)
	}
	present := make(map[string]struct{}, len(entries))
	for _, name := range entries {
		present[name] = struct{}{}
	}
	claimed := make(map[string]struct{}, len(doc.Attachments))
	for _, a := range doc.Attachments {
		if _, ok := present[a.Entry]; !ok {
			return errorf(CodeContainerStructure,
				"attachment %q entry %q is not in the container", a.ID, a.Entry)
		}
		if _, dup := claimed[a.Entry]; dup {
			return errorf(CodeContainerStructure, "attachment entry %q is claimed twice", a.Entry)
		}
		claimed[a.Entry] = struct{}{}
	}
	for _, name := range entries {
		if !strings.HasPrefix(name, AssetsDir) {
			continue
		}
		if _, ok := claimed[name]; !ok {
			return errorf(CodeContainerStructure, "asset entry %q has no attachment record", name)
		}
	}
	return nil
}

// truncateRunes cuts s to at most limit runes without splitting one.
func truncateRunes(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	return string([]rune(s)[:limit])
}
