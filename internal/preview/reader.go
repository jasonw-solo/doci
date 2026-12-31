package preview

// Preview limits (R-5.4.10). A table over 20 MB or over fifty thousand rows, a
// text file over 5 MB, and a PDF over 100 MB are never loaded whole.
const (
	// TableMaxBytes is the largest spreadsheet read in one go.
	TableMaxBytes int64 = 20 << 20
	// TextMaxBytes is the largest text or Markdown file read in one go.
	TextMaxBytes int64 = 5 << 20
	// PDFMaxBytes is the largest PDF read in one go.
	PDFMaxBytes int64 = 100 << 20
	// TextPrefixBytes is how much of a large text file is shown.
	TextPrefixBytes int64 = 2 << 20
	// TableRowLimit is where a spreadsheet switches to the visible area only.
	// The count needs the parsed sheet, so the page applies it (R-5.4.10).
	TableRowLimit = 50000
)

// truncatedNote and pagedNote are the two notices a large attachment shows.
// Both end with the same advice, so an author always knows where the whole
// file is (R-5.4.10).
const (
	truncatedNote = "文件较大，已截断显示；完整内容请另存为后查看"
	pagedNote     = "文件较大，已切换分页加载；完整内容请另存为后查看"
)

// Plan says how one preview reads an attachment. A limited plan either shows
// the first Prefix bytes (text) or leaves the page to fetch chunks on demand
// (table, PDF), which is why Prefix stays zero for those two.
type Plan struct {
	Kind    Kind   `json:"kind"`
	Size    int64  `json:"size"`
	Max     int64  `json:"max"`
	Limited bool   `json:"limited"`
	Prefix  int64  `json:"prefix"`
	Note    string `json:"note"`
}

// PlanFor returns how an attachment of size bytes should be read. The limits
// are strict: a file exactly at the limit is read whole.
func PlanFor(kind Kind, size int64) Plan {
	plan := Plan{Kind: kind, Size: size}
	switch kind {
	case KindXLSX:
		plan.Max = TableMaxBytes
	case KindTXT, KindMD:
		plan.Max = TextMaxBytes
	case KindPDF:
		plan.Max = PDFMaxBytes
	default:
		return plan
	}
	if size <= plan.Max {
		return plan
	}
	plan.Limited = true
	if plan.Max == TextMaxBytes {
		plan.Prefix = TextPrefixBytes
		plan.Note = truncatedNote
		return plan
	}
	plan.Note = pagedNote
	return plan
}
