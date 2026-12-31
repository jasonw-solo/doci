package attach

import "strings"

// Extension limits (spec 6.4.1, R-5.3.11): 1-16 lowercase alphanumerics, and
// "bin" when the name carries none that survive.
const (
	DefaultExt = "bin"
	MaxExtLen  = 16
)

// ExtOf returns the container extension for name: the text after the last dot,
// lower cased, reduced to [a-z0-9] and cut to MaxExtLen characters. A name
// without a usable tail (no dot, empty tail, nothing left after filtering)
// yields DefaultExt. The original name is never modified: it stays in
// document.json as the attachment name (spec 6.4.1, R-5.3.3).
//
// ExtOf(".gitignore") is "gitignore" and ExtOf("a.tar.gz") is "gz": the last
// dot decides, and a double extension never becomes the entry ext.
func ExtOf(name string) string {
	dot := strings.LastIndexByte(name, '.')
	if dot < 0 || dot == len(name)-1 {
		return DefaultExt
	}
	ext := strings.Builder{}
	for i := dot + 1; i < len(name); i++ {
		c := name[i]
		switch {
		case c >= 'a' && c <= 'z':
			ext.WriteByte(c)
		case c >= 'A' && c <= 'Z':
			ext.WriteByte(c - 'A' + 'a')
		case c >= '0' && c <= '9':
			ext.WriteByte(c)
		}
		if ext.Len() == MaxExtLen {
			break
		}
	}
	if ext.Len() == 0 {
		return DefaultExt
	}
	return ext.String()
}

// mimeByExt maps the extensions this build names explicitly (R-5.3.3). The table
// is fixed rather than read from the system registry, so the same file records
// the same type on every machine (spec 4.6.9).
var mimeByExt = map[string]string{
	"xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	"xls":  "application/vnd.ms-excel",
	"csv":  "text/csv",
	"txt":  "text/plain",
	"md":   "text/markdown",
	"pdf":  "application/pdf",
	"png":  "image/png",
	"jpg":  "image/jpeg",
	"jpeg": "image/jpeg",
	"gif":  "image/gif",
	"webp": "image/webp",
	"bmp":  "image/bmp",
	"svg":  "image/svg+xml",
	"doc":  "application/msword",
	"docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"ppt":  "application/vnd.ms-powerpoint",
	"pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	"zip":  "application/zip",
	"7z":   "application/x-7z-compressed",
	"rar":  "application/vnd.rar",
	"gz":   "application/gzip",
	"json": "application/json",
	"xml":  "application/xml",
	"html": "text/html",
	"css":  "text/css",
	"js":   "text/javascript",
}

// textExts are the source and configuration extensions recorded as plain text:
// R-5.4.1 previews them as text rather than as an unknown binary.
var textExts = map[string]bool{
	"go": true, "py": true, "java": true, "c": true, "h": true, "cpp": true,
	"hpp": true, "rs": true, "ts": true, "tsx": true, "jsx": true, "sh": true,
	"bat": true, "ps1": true, "log": true, "ini": true, "cfg": true, "yaml": true,
	"yml": true, "toml": true, "sql": true,
}

// UnknownMIME is recorded for an extension the table does not name; it never
// blocks insertion, it only tells a preview that the format is not known.
const UnknownMIME = "application/octet-stream"

// MIMEOf returns the content type recorded in document.json for name, inferred
// from the same normalised extension the entry uses (R-5.3.3). The result only
// depends on the name, never on the bytes or on the machine.
func MIMEOf(name string) string {
	ext := ExtOf(name)
	if mime, ok := mimeByExt[ext]; ok {
		return mime
	}
	if textExts[ext] {
		return "text/plain"
	}
	return UnknownMIME
}
