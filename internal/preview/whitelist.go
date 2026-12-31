package preview

import "github.com/jasonw-solo/doci/internal/attach"

// Kind is how a preview renders an attachment (R-5.4.1). Only the four kinds
// below are previewed in the app window; everything else is offered as "save
// as" / "open with the system default program" instead (R-5.4.8).
type Kind string

const (
	// KindXLSX covers xlsx, xls and csv: one table renderer handles all three.
	KindXLSX Kind = "xlsx"
	// KindTXT covers plain text and source code.
	KindTXT Kind = "txt"
	// KindMD is Markdown, rendered by the sanitised in-app renderer.
	KindMD Kind = "md"
	// KindPDF is sent to the vendored viewer.
	KindPDF Kind = "pdf"
	// KindUnsupported is any other format (docx, pptx, images, archives).
	KindUnsupported Kind = "unsupported"
)

// textPlain is the type attach.MIMEOf reports for plain text and source code,
// so the preview table and the recorded type never drift apart (R-5.3.3).
const textPlain = "text/plain"

// KindOf names how an attachment called name is previewed. The decision uses
// only the name, never the bytes or the machine registry, so the same file
// previews the same way everywhere (spec 4.6.9).
func KindOf(name string) Kind {
	switch attach.ExtOf(name) {
	case "xlsx", "xls", "csv":
		return KindXLSX
	case "md":
		return KindMD
	case "pdf":
		return KindPDF
	}
	if attach.MIMEOf(name) == textPlain {
		return KindTXT
	}
	return KindUnsupported
}

// Supported reports whether the kind renders inside the app window.
func (k Kind) Supported() bool { return k != KindUnsupported }
