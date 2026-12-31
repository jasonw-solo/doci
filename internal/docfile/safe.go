package docfile

import (
	"archive/zip"
	"io/fs"
	"strings"
)

// Entry-name and decompression-bomb limits (spec 6.1.2, design 2.3.2-6).
const (
	MaxEntryNameBytes     = 255
	MaxCompressionRatio   = 1000
	CompressionRatioFloor = 64 << 20
	// zipEncryptedFlag is the general-purpose bit that marks an encrypted entry.
	zipEncryptedFlag = 0x1
)

// CheckEntryName rejects unsafe entry names. The rules follow spec 6.1.2: no
// absolute path, drive letter, backslash, dot segments, empty segments,
// leading or trailing spaces, control characters, foreign bytes or names over
// 255 bytes. It must run before any entry content is opened (design 2.3.2-6).
func CheckEntryName(name string) error {
	if len(name) > MaxEntryNameBytes {
		return errorf(CodeUnsafeEntry, "entry name is %d bytes, limit is %d", len(name), MaxEntryNameBytes)
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		if c < 0x20 || c == 0x7f {
			return errorf(CodeUnsafeEntry, "entry name %q contains a control character", name)
		}
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9',
			c == '.', c == '_', c == '-', c == '/':
		default:
			return errorf(CodeUnsafeEntry, "entry name %q contains byte 0x%02x", name, c)
		}
	}
	if strings.HasPrefix(name, "/") {
		return errorf(CodeUnsafeEntry, "entry name %q is absolute", name)
	}
	if len(name) >= 2 && name[1] == ':' {
		return errorf(CodeUnsafeEntry, "entry name %q starts with a drive letter", name)
	}
	for _, seg := range strings.Split(name, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return errorf(CodeUnsafeEntry, "entry name %q has an invalid segment", name)
		}
		if strings.HasPrefix(seg, " ") || strings.HasSuffix(seg, " ") {
			return errorf(CodeUnsafeEntry, "entry name %q has a padded segment", name)
		}
	}
	return nil
}

// CheckStructure validates the central directory before any entry content is
// read: required fixed entries, forbidden entry kinds, duplicate paths,
// top-level extras, the assets sub-directory rule and asset entry names
// (spec 6.1.7, design 2.3.2-6). It never opens an entry stream.
func CheckStructure(files []*zip.File) error {
	if len(files) > MaxEntries {
		return errorf(CodeContainerBomb, "%d entries, limit is %d", len(files), MaxEntries)
	}
	seen := make(map[string]struct{}, len(files))
	var hasDocument, hasContent, hasManifest bool
	for _, f := range files {
		name := f.Name
		// Entry kinds are judged before the name rules: a directory entry such
		// as "assets/" ends with an empty segment but is a structure problem,
		// not an unsafe name (design 2.3.2-6).
		if f.FileInfo().IsDir() {
			return errorf(CodeContainerStructure, "directory entry %q is forbidden", name)
		}
		if f.Mode()&fs.ModeSymlink != 0 {
			return errorf(CodeContainerStructure, "symbolic link entry %q is forbidden", name)
		}
		if f.Flags&zipEncryptedFlag != 0 {
			return errorf(CodeContainerStructure, "encrypted entry %q is forbidden", name)
		}
		if err := CheckEntryName(name); err != nil {
			return err
		}
		if _, dup := seen[name]; dup {
			return errorf(CodeContainerStructure, "duplicate entry %q", name)
		}
		seen[name] = struct{}{}

		switch {
		case name == EntryDocument:
			hasDocument = true
		case name == EntryContent:
			hasContent = true
		case name == EntryManifest:
			hasManifest = true
		case strings.HasPrefix(name, AssetsDir):
			if err := checkAssetEntry(name); err != nil {
				return err
			}
		default:
			return errorf(CodeContainerStructure, "unexpected top-level entry %q", name)
		}
	}
	switch {
	case !hasDocument:
		return errorf(CodeContainerStructure, "entry %s is missing", EntryDocument)
	case !hasContent:
		return errorf(CodeContainerStructure, "entry %s is missing", EntryContent)
	case !hasManifest:
		return errorf(CodeContainerStructure, "entry %s is missing", EntryManifest)
	}
	return nil
}

// checkAssetEntry enforces assets/<id>.<ext> with no further subdirectories
// (spec 6.4.1, 6.4.2).
func checkAssetEntry(name string) error {
	rest, _ := strings.CutPrefix(name, AssetsDir)
	if strings.Contains(rest, "/") {
		return errorf(CodeContainerStructure, "asset entry %q has a subdirectory", name)
	}
	id, ext, ok := splitAttachmentEntry(name)
	if !ok {
		return errorf(CodeContainerStructure, "asset entry %q is not assets/<id>.<ext>", name)
	}
	if err := validAttachmentID(id); err != nil {
		return errorf(CodeContainerStructure, "asset entry %q has an invalid id", name)
	}
	if !validExt(ext) {
		return errorf(CodeContainerStructure, "asset entry %q has an invalid extension", name)
	}
	return nil
}

// Budget enforces the limits that must be tracked while reading rather than
// judged from the central directory afterwards (design 2.3.2-6).
type Budget struct {
	Declared int64 // sum of the declared uncompressed sizes
	Actual   int64 // sum of the bytes actually read
	Entries  int
}

// AddEntry folds one central-directory record into the budget and rejects a
// single entry that declares more than 256MB, an implausible compression
// ratio or a total above 512MB. It must run before the entry is opened.
func (b *Budget) AddEntry(name string, uncompressedSize, compressedSize uint64) error {
	b.Entries++
	if b.Entries > MaxEntries {
		return errorf(CodeContainerBomb, "%d entries, limit is %d", b.Entries, MaxEntries)
	}
	if uncompressedSize > MaxAttachmentSize {
		return errorf(CodeContainerBomb,
			"entry %q declares %d bytes, limit is %d",
			name, uncompressedSize, int64(MaxAttachmentSize))
	}
	if compressedSize > 0 && uncompressedSize > CompressionRatioFloor {
		if ratio := uncompressedSize / compressedSize; ratio > MaxCompressionRatio {
			return errorf(CodeContainerBomb,
				"entry %q compression ratio %d:1 is above %d:1",
				name, ratio, MaxCompressionRatio)
		}
	}
	total := b.Declared + int64(uncompressedSize)
	if total > MaxContainerSize {
		return errorf(CodeContainerBomb,
			"declared total %d bytes, limit is %d", total, int64(MaxContainerSize))
	}
	b.Declared = total
	return nil
}

// Guard starts tracking the actual bytes of one entry stream.
func (b *Budget) Guard(declared int64) *StreamGuard {
	return &StreamGuard{budget: b, declared: declared}
}

// StreamGuard rejects a stream that grows past its declared size, which is the
// check a lying central directory cannot bypass (design 2.3.2-6).
type StreamGuard struct {
	budget   *Budget
	declared int64
	read     int64
}

// Consume accounts n bytes just read from the guarded stream.
func (g *StreamGuard) Consume(n int) error {
	g.read += int64(n)
	if g.read > g.declared {
		return errorf(CodeContainerBomb,
			"entry stream read %d bytes, declared as %d", g.read, g.declared)
	}
	g.budget.Actual += int64(n)
	if g.budget.Actual > MaxContainerSize {
		return errorf(CodeContainerBomb,
			"read %d bytes in total, limit is %d", g.budget.Actual, int64(MaxContainerSize))
	}
	return nil
}
