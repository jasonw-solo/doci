// Package docfile owns the .doci container format: the ZIP entry layout, the
// document and manifest schemas, digests, entry-name safety checks and atomic
// writes. No other package may know the container format.
package docfile

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

// Format version of the container this build writes, and the version it is
// compatible with (spec 6.1.1). A different major version is rejected, a
// higher minor version opens read-only.
const (
	FormatVersion = "1.0"
	FormatMajor   = 1
	FormatMinor   = 0
)

// Container limits (spec 6.1.6, 6.2.6, 6.4.4).
const (
	MaxAttachments    = 509
	MaxAttachmentSize = 256 << 20
	MaxContainerSize  = 512 << 20
	MaxEntries        = 512
	MaxTitleRunes     = 200
	MaxNameRunes      = 255
	MinCustomWidth    = 300
	MaxCustomWidth    = 3000
)

// Fixed top-level entries and the attachment directory (spec 6.1).
const (
	EntryDocument = "document.json"
	EntryContent  = "content.md"
	EntryManifest = "manifest.json"
	AssetsDir     = "assets/"
)

// ZIP compression methods recorded in manifest.entries (spec 6.5.2).
const (
	MethodDeflate = "deflate"
	MethodStored  = "stored"
)

// Digest algorithm identifiers recorded in manifest.algorithm (spec 6.5.1).
const (
	AlgorithmCRC32  = "ieee"
	AlgorithmSHA256 = "fips-180-4"
)

// Stable error codes owned by the container (design 2.7). The messages and
// hints for them are mapped in errors.go. CodeShellExec belongs to
// internal/shell but is listed here so its user text has one home.
const (
	CodeNotDoci            = "E_NOT_DOCI"
	CodeContainerStructure = "E_CONTAINER_STRUCTURE"
	CodeUnsafeEntry        = "E_UNSAFE_ENTRY"
	CodeContainerBomb      = "E_CONTAINER_BOMB"
	CodeIntegrity          = "E_INTEGRITY"
	CodeFormatTooNew       = "E_FORMAT_TOO_NEW"
	CodeLimitExceeded      = "E_LIMIT_EXCEEDED"
	CodeAttachTooLarge     = "E_ATTACH_TOO_LARGE"
	CodeAttachEmpty        = "E_ATTACH_EMPTY"
	CodeBadArg             = "E_BAD_ARG"
	CodeIO                 = "E_IO"
	CodeShellExec          = "E_SHELL_EXEC"
	CodeFileMissing        = "E_FILE_MISSING"
	CodeFileLocked         = "E_FILE_LOCKED"
	CodeDiskFull           = "E_DISK_FULL"
	CodeReadOnly           = "E_READONLY"
	CodeInternal           = "E_INTERNAL"
	CodeConfirmRequired    = "E_CONFIRM_REQUIRED"
	CodeAttachMissing      = "E_ATTACH_MISSING"
	CodeAttachCorrupt      = "E_ATTACH_CORRUPT"
	CodeCancel             = "CANCEL"
	CodeSessionNone        = "E_SESSION_NONE"
	CodeSessionBusy        = "E_SESSION_BUSY"
	CodeUnsavedConflict    = "E_UNSAVED_CONFLICT"
	CodeForwardTimeout     = "E_FORWARD_TIMEOUT"
)

// Error carries a stable code plus a detail line. Detail only ever holds
// entry names, field names and digest prefixes: never body text or attachment
// bytes (design 2.7).
type Error struct {
	Code   string
	Detail string
}

func (e *Error) Error() string {
	if e.Detail == "" {
		return e.Code
	}
	return e.Code + ": " + e.Detail
}

// newError builds a container error with a plain detail line.
func newError(code, detail string) *Error {
	return &Error{Code: code, Detail: detail}
}

// errorf builds a container error with a formatted detail line.
func errorf(code, format string, args ...any) *Error {
	return &Error{Code: code, Detail: fmt.Sprintf(format, args...)}
}

// NewError builds an error carrying one of the stable codes of design 2.7 for
// packages that hold domain rules of their own: CodeOf and Describe treat it
// like a container error, so the page shows the same message and hint.
func NewError(code, detail string) *Error {
	return newError(code, detail)
}

// CodeOf returns the stable code carried by err, or CodeIO when err is not a
// container error.
func CodeOf(err error) string {
	if err == nil {
		return ""
	}
	var e *Error
	if errors.As(err, &e) {
		return e.Code
	}
	return CodeIO
}

// Skin is one of the four bundled skins (design 2.4.6).
type Skin string

const (
	SkinWin11Light Skin = "win11-light"
	SkinWin11Dark  Skin = "win11-dark"
	SkinFluent2    Skin = "fluent2"
	SkinCarbon     Skin = "carbon"
)

// Valid reports whether s is a known skin id.
func (s Skin) Valid() bool {
	switch s {
	case SkinWin11Light, SkinWin11Dark, SkinFluent2, SkinCarbon:
		return true
	}
	return false
}

// WidthMode is the body width mode of a document (spec 6.2.4).
type WidthMode string

const (
	WidthStandard WidthMode = "standard"
	WidthWide     WidthMode = "wide"
	WidthFull     WidthMode = "full"
	WidthCustom   WidthMode = "custom"
)

// Valid reports whether w is a known width mode.
func (w WidthMode) Valid() bool {
	switch w {
	case WidthStandard, WidthWide, WidthFull, WidthCustom:
		return true
	}
	return false
}

// Layout is document.json.layout. CustomWidth is a pointer so that "absent"
// and "0" stay distinguishable (spec 6.2.4).
type Layout struct {
	Skin        Skin      `json:"skin"`
	WidthMode   WidthMode `json:"widthMode"`
	CustomWidth *int      `json:"customWidth,omitempty"`
}

// Attachment is one element of document.json.attachments (design 2.3.2-2).
// Name is the original file name; Entry is the asset entry it maps to.
type Attachment struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	MIME   string `json:"mime"`
	Digest string `json:"digest"`
	Entry  string `json:"entry"`
}

// Document is document.json (spec 6.2). Title may be empty on disk only when
// it is resolved from the file name first (see meta.go).
type Document struct {
	FormatVersion   string       `json:"formatVersion"`
	Generator       string       `json:"generator"`
	Title           string       `json:"title"`
	Layout          Layout       `json:"layout"`
	SavedAt         string       `json:"savedAt"`
	Attachments     []Attachment `json:"attachments,omitempty"`
	ContainerDigest string       `json:"containerDigest"`
}

// Algorithm is manifest.json.algorithm (spec 6.5.1).
type Algorithm struct {
	CRC32  string `json:"crc32"`
	SHA256 string `json:"sha256"`
}

// Entry is one element of manifest.json.entries (spec 6.5.2). Sizes are the
// uncompressed and compressed byte counts of the entry.
type Entry struct {
	Path             string `json:"path"`
	Method           string `json:"method"`
	CompressedSize   int64  `json:"compressedSize"`
	UncompressedSize int64  `json:"uncompressedSize"`
	CRC32            string `json:"crc32"`
	SHA256           string `json:"sha256"`
}

// Manifest is manifest.json (spec 6.5). Its entries cover every entry except
// manifest.json itself.
type Manifest struct {
	Algorithm Algorithm `json:"algorithm"`
	Entries   []Entry   `json:"entries"`
}

// DecodeDocument parses document.json bytes and validates the schema. Unknown
// fields are ignored so that optional additions stay readable (design 2.3.1-3).
func DecodeDocument(data []byte) (*Document, error) {
	if err := rejectBOM(data); err != nil {
		return nil, err
	}
	var d Document
	if err := json.Unmarshal(data, &d); err != nil {
		return nil, errorf(CodeContainerStructure, "document.json: %v", err)
	}
	if err := d.Validate(); err != nil {
		return nil, err
	}
	return &d, nil
}

// DecodeManifest parses manifest.json bytes and validates the schema.
func DecodeManifest(data []byte) (*Manifest, error) {
	if err := rejectBOM(data); err != nil {
		return nil, err
	}
	var m Manifest
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, errorf(CodeContainerStructure, "manifest.json: %v", err)
	}
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return &m, nil
}

// Validate checks document.json field rules that do not need the ZIP entry
// list: version shape, generator, title length, layout, savedAt, digests,
// attachment count and per-attachment fields. Cross-checks against assets/
// belong to the reader, title fallback belongs to Meta.
func (d *Document) Validate() error {
	if d.FormatVersion == "" {
		return newError(CodeContainerStructure, "document.json: formatVersion is required")
	}
	if !validFormatVersion(d.FormatVersion) {
		return errorf(CodeContainerStructure, "document.json: formatVersion %q is not <major>.<minor>", d.FormatVersion)
	}
	if d.Generator == "" {
		return newError(CodeContainerStructure, "document.json: generator is required")
	}
	if n := utf8.RuneCountInString(d.Title); n > MaxTitleRunes {
		return errorf(CodeContainerStructure, "document.json: title is %d characters, limit is %d", n, MaxTitleRunes)
	}
	if err := d.Layout.Validate(); err != nil {
		return err
	}
	if err := validSavedAt(d.SavedAt); err != nil {
		return err
	}
	if d.ContainerDigest == "" {
		return newError(CodeContainerStructure, "document.json: containerDigest is required")
	}
	if !validDigest(d.ContainerDigest) {
		return errorf(CodeContainerStructure,
			"document.json: containerDigest %q is not sha256:<64 lowercase hex>",
			prefixOf(d.ContainerDigest))
	}
	if len(d.Attachments) > MaxAttachments {
		return errorf(CodeLimitExceeded, "document.json: %d attachments, limit is %d", len(d.Attachments), MaxAttachments)
	}
	seen := make(map[string]struct{}, len(d.Attachments))
	for i := range d.Attachments {
		if err := d.Attachments[i].Validate(); err != nil {
			return err
		}
		id := d.Attachments[i].ID
		if _, dup := seen[id]; dup {
			return errorf(CodeContainerStructure, "document.json: duplicate attachment id %q", id)
		}
		seen[id] = struct{}{}
	}
	return nil
}

// Validate checks layout.skin, layout.widthMode and the custom width range
// (spec 6.2.4). A customWidth given for a non-custom mode is ignored here and
// dropped by Meta normalization.
func (l Layout) Validate() error {
	if !l.Skin.Valid() {
		return errorf(CodeContainerStructure,
			"document.json: layout.skin %q is not one of win11-light, win11-dark, fluent2, carbon",
			string(l.Skin))
	}
	if !l.WidthMode.Valid() {
		return errorf(CodeContainerStructure,
			"document.json: layout.widthMode %q is not one of standard, wide, full, custom",
			string(l.WidthMode))
	}
	if l.WidthMode != WidthCustom {
		return nil
	}
	if l.CustomWidth == nil {
		return newError(CodeBadArg, "document.json: layout.customWidth is required when widthMode is custom")
	}
	if *l.CustomWidth < MinCustomWidth || *l.CustomWidth > MaxCustomWidth {
		return errorf(CodeBadArg,
			"document.json: layout.customWidth %d is outside %d-%d",
			*l.CustomWidth, MinCustomWidth, MaxCustomWidth)
	}
	return nil
}

// Validate checks one attachment record: id shape, name length, size range,
// digest shape and the entry name derived from the id.
func (a Attachment) Validate() error {
	if err := validAttachmentID(a.ID); err != nil {
		return err
	}
	if a.Name == "" {
		return errorf(CodeContainerStructure, "document.json: attachment %q has no name", a.ID)
	}
	if n := utf8.RuneCountInString(a.Name); n > MaxNameRunes {
		return errorf(CodeContainerStructure,
			"document.json: attachment %q name is %d characters, limit is %d",
			a.ID, n, MaxNameRunes)
	}
	if a.Size <= 0 {
		return errorf(CodeAttachEmpty, "document.json: attachment %q size is %d", a.ID, a.Size)
	}
	if a.Size > MaxAttachmentSize {
		return errorf(CodeAttachTooLarge,
			"document.json: attachment %q size is %d bytes, limit is %d",
			a.ID, a.Size, int64(MaxAttachmentSize))
	}
	if a.MIME == "" {
		return errorf(CodeContainerStructure, "document.json: attachment %q has no mime", a.ID)
	}
	if !validDigest(a.Digest) {
		return errorf(CodeContainerStructure,
			"document.json: attachment %q digest %q is not sha256:<64 lowercase hex>",
			a.ID, prefixOf(a.Digest))
	}
	id, ext, ok := splitAttachmentEntry(a.Entry)
	if !ok {
		return errorf(CodeContainerStructure, "document.json: attachment %q entry %q is not assets/<id>.<ext>", a.ID, a.Entry)
	}
	if id != a.ID {
		return errorf(CodeContainerStructure, "document.json: attachment %q entry %q carries id %q", a.ID, a.Entry, id)
	}
	if !validExt(ext) {
		return errorf(CodeContainerStructure, "document.json: attachment %q entry %q has extension %q", a.ID, a.Entry, ext)
	}
	return nil
}

// Validate checks manifest.json: fixed algorithm, at least the two fixed
// entries, ascending unique paths, no self record and per-entry field rules.
func (m *Manifest) Validate() error {
	if m.Algorithm.CRC32 != AlgorithmCRC32 || m.Algorithm.SHA256 != AlgorithmSHA256 {
		return errorf(CodeContainerStructure, "manifest.json: algorithm is %q/%q, want %q/%q",
			m.Algorithm.CRC32, m.Algorithm.SHA256, AlgorithmCRC32, AlgorithmSHA256)
	}
	if len(m.Entries) < 2 {
		return errorf(CodeContainerStructure,
			"manifest.json: %d entries, want at least %s and %s",
			len(m.Entries), EntryDocument, EntryContent)
	}
	for i := range m.Entries {
		e := m.Entries[i]
		if err := e.Validate(); err != nil {
			return err
		}
		if e.Path == EntryManifest {
			return newError(CodeContainerStructure, "manifest.json: must not record itself")
		}
		if i > 0 && m.Entries[i-1].Path >= e.Path {
			return errorf(CodeContainerStructure,
				"manifest.json: entries are not in ascending path order (%q then %q)",
				m.Entries[i-1].Path, e.Path)
		}
	}
	return nil
}

// Validate checks one manifest entry: path presence, compression method,
// non-negative sizes, stored sizes equality and digest shapes.
func (e Entry) Validate() error {
	if e.Path == "" {
		return newError(CodeContainerStructure, "manifest.json: entry path is required")
	}
	if e.Method != MethodDeflate && e.Method != MethodStored {
		return errorf(CodeContainerStructure, "manifest.json: entry %q method %q is not deflate or stored", e.Path, e.Method)
	}
	if e.UncompressedSize < 0 || e.CompressedSize < 0 {
		return errorf(CodeContainerStructure, "manifest.json: entry %q has a negative size", e.Path)
	}
	if e.Method == MethodStored && e.CompressedSize != e.UncompressedSize {
		return errorf(CodeContainerStructure,
			"manifest.json: entry %q is stored but sizes differ (%d vs %d)",
			e.Path, e.CompressedSize, e.UncompressedSize)
	}
	if !validLowerHex(e.CRC32, 8) {
		return errorf(CodeContainerStructure,
			"manifest.json: entry %q crc32 %q is not 8 lowercase hex",
			e.Path, prefixOf(e.CRC32))
	}
	if !validLowerHex(e.SHA256, 64) {
		return errorf(CodeContainerStructure,
			"manifest.json: entry %q sha256 %q is not 64 lowercase hex",
			e.Path, prefixOf(e.SHA256))
	}
	return nil
}

// Digests are recorded as sha256:<64 lowercase hex> (design 2.3.2-2).
const digestPrefix = "sha256:"

// FormatDigest renders a raw SHA-256 hex string in its recorded form.
func FormatDigest(hex string) string { return digestPrefix + hex }

// DigestHex strips the digest prefix and returns the 64 lowercase hex digits
// when digest is well formed.
func DigestHex(digest string) (string, bool) {
	hex, ok := strings.CutPrefix(digest, digestPrefix)
	if !ok || !validLowerHex(hex, 64) {
		return "", false
	}
	return hex, true
}

// validDigest reports whether digest is sha256:<64 lowercase hex>.
func validDigest(digest string) bool {
	_, ok := DigestHex(digest)
	return ok
}

// validLowerHex reports whether s is exactly n lowercase hex digits.
func validLowerHex(s string, n int) bool {
	if len(s) != n {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

// validFormatVersion reports whether s has the shape <major>.<minor> with a
// single decimal integer on each side (spec 6.1.1).
func validFormatVersion(s string) bool {
	major, minor, ok := strings.Cut(s, ".")
	if !ok || major == "" || minor == "" {
		return false
	}
	if strings.Contains(minor, ".") {
		return false
	}
	return allDecimal(major) && allDecimal(minor)
}

func allDecimal(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return len(s) > 0
}

// validSavedAt reports whether s is a local-time ISO 8601 second precision
// stamp (spec 6.2.5). Offsets and the Z designator are both accepted.
func validSavedAt(s string) error {
	if s == "" {
		return newError(CodeContainerStructure, "document.json: savedAt is required")
	}
	if strings.Contains(s, ".") {
		return errorf(CodeContainerStructure, "document.json: savedAt %q has sub-second precision", s)
	}
	if _, err := time.Parse(time.RFC3339, s); err != nil {
		return errorf(CodeContainerStructure, "document.json: savedAt %q is not ISO 8601", s)
	}
	return nil
}

// validAttachmentID reports whether id is exactly 8 characters of [a-z0-9]
// (design 2.3.2-5).
func validAttachmentID(id string) error {
	if len(id) != 8 {
		return errorf(CodeContainerStructure, "document.json: attachment id %q must be 8 characters", id)
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') {
			return errorf(CodeContainerStructure, "document.json: attachment id %q must use [a-z0-9] only", id)
		}
	}
	return nil
}

// validExt reports whether ext is 1-16 lowercase alphanumeric characters with
// no second dot (spec 6.4.1, 6.4.2).
func validExt(ext string) bool {
	if len(ext) < 1 || len(ext) > 16 {
		return false
	}
	for i := 0; i < len(ext); i++ {
		c := ext[i]
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') {
			return false
		}
	}
	return true
}

// AssetEntry returns the container entry name of one attachment (spec 6.4.1):
// assets/<id>.<ext>, where id and ext were already validated by the caller.
func AssetEntry(id, ext string) string {
	return AssetsDir + id + "." + ext
}

// splitAttachmentEntry splits assets/<id>.<ext> into id and ext. ok is false
// when the path is outside assets/, has no dot or carries a second dot.
func splitAttachmentEntry(entry string) (id, ext string, ok bool) {
	rest, found := strings.CutPrefix(entry, AssetsDir)
	if !found {
		return "", "", false
	}
	id, ext, found = strings.Cut(rest, ".")
	if !found {
		return "", "", false
	}
	if strings.Contains(ext, ".") {
		return "", "", false
	}
	return id, ext, true
}

// rejectBOM refuses UTF-8 BOM bytes (spec 6.1.3).
func rejectBOM(data []byte) error {
	if len(data) >= 3 && data[0] == 0xEF && data[1] == 0xBB && data[2] == 0xBF {
		return newError(CodeContainerStructure, "entry starts with a UTF-8 BOM")
	}
	return nil
}

// prefixOf shortens a digest for log details, keeping at most 8 characters.
func prefixOf(s string) string {
	if len(s) <= 8 {
		return s
	}
	return s[:8]
}
