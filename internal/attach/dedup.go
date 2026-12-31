package attach

import (
	"strconv"
	"strings"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// MaxNameAttempts bounds the counter search of DisplayName. A document holds at
// most MaxAttachments attachments, so a free counter always exists below it.
const MaxNameAttempts = docfile.MaxAttachments + 1

// Find returns the record whose digest matches, which is the one a repeated
// insert must reuse instead of storing a second copy (R-5.3.4). Comparison is on
// the recorded digest, so the same bytes always match.
func Find(digest string, records []docfile.Attachment) (docfile.Attachment, bool) {
	if digest == "" {
		return docfile.Attachment{}, false
	}
	for _, a := range records {
		if a.Digest == digest {
			return a, true
		}
	}
	return docfile.Attachment{}, false
}

// DisplayName returns name when taken reports it free, otherwise a numbered form
// with the counter before the extension: "报告.pdf" becomes "报告 (2).pdf". The
// identifier and the entry never change (R-5.3.2, spec 5.3.3-2).
func DisplayName(name string, taken func(string) bool) string {
	if taken == nil || !taken(name) {
		return name
	}
	for n := 2; n <= MaxNameAttempts; n++ {
		candidate := numbered(name, n)
		if !taken(candidate) {
			return candidate
		}
	}
	// Every counter below the attachment ceiling is taken, which cannot happen
	// inside one document; the last form is returned rather than looping.
	return numbered(name, MaxNameAttempts)
}

// numbered inserts " (n)" before the extension. A leading dot is part of the
// name, not the start of an extension, matching ExtOf.
func numbered(name string, n int) string {
	suffix := " (" + strconv.Itoa(n) + ")"
	dot := strings.LastIndexByte(name, '.')
	if dot <= 0 {
		return name + suffix
	}
	return name[:dot] + suffix + name[dot:]
}
