package app

import (
	"strings"

	"github.com/jasonw-solo/doci/internal/attach"
	"github.com/jasonw-solo/doci/internal/docfile"
)

// htmlExt is the suffix a single-file HTML export lands as.
const htmlExt = ".html"

// HtmlExportArg is the payload of AppService.ExportHtml: the path the save
// dialog returned and the complete single-file HTML text (attachments and
// formula resources already embedded).
type HtmlExportArg struct {
	Path string `json:"path"`
	Html string `json:"html"`
}

// ExportHtml writes the single-file HTML export to arg.Path through the same
// temporary file and disk-room check as an attachment export, so a failure
// never leaves a half written file behind. The document, its container and the
// recent list are not touched: exporting never changes the document state.
func (s *AppService) ExportHtml(arg HtmlExportArg) Result {
	if strings.TrimSpace(arg.Html) == "" {
		return Failure(&docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "export html is empty",
		})
	}
	target, err := htmlExportTarget(arg.Path)
	if err != nil {
		return Failure(err)
	}
	if err := attach.WriteExport(target, []byte(arg.Html)); err != nil {
		return Failure(err)
	}
	return Success()
}