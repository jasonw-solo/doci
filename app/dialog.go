package app

import (
	"log"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"

	"github.com/jasonw-solo/doci/internal/attach"
	"github.com/jasonw-solo/doci/internal/docfile"
)

// docExt is the only extension a document is written as (spec 6.1.1).
const docExt = ".doci"

// docFilters limits the document dialogs to doci containers.
var docFilters = []mygo.FileFilter{{Name: "doci 文档", Extensions: []string{"doci"}}}

// htmlFilters limits the HTML export dialog to web pages.
var htmlFilters = []mygo.FileFilter{{Name: "HTML 网页", Extensions: []string{"html", "htm"}}}

// anyFilters lets the insert dialog pick files of any kind.
var anyFilters = []mygo.FileFilter{{Name: "所有文件", Extensions: []string{"*"}}}

// PickMode says which dialog the page asked for. The save modes share one
// native save dialog; picking attachment files is the only one that accepts
// several files at once (design 2.2.4).
type PickMode int

const (
	// PickOpenDocMode opens a document (Ctrl+O).
	PickOpenDocMode PickMode = iota + 1
	// PickSaveDocMode picks where a document or an export is written.
	PickSaveDocMode
	// PickInsertFilesMode picks attachments, several at a time.
	PickInsertFilesMode
	// PickExportHtmlMode picks where the single-file HTML export lands.
	PickExportHtmlMode
)

// saves reports whether the mode opens the native save dialog.
func (m PickMode) saves() bool { return m == PickSaveDocMode || m == PickExportHtmlMode }

// NameArg is the payload of the picker methods that need a default file name.
type NameArg struct {
	Name string `json:"name"`
}

// PathResult is the reply of the picker methods that return one path. A
// cancelled dialog answers CodeCancel (design 2.2.4).
type PathResult struct {
	Result
	Path string `json:"path"`
}

// PathsResult is the reply of PickInsertFiles.
type PathsResult struct {
	Result
	Paths []string `json:"paths"`
}

// pickDialog is the only place that opens a native file dialog (R-5.1.19 b).
// The four picker methods all come through here; they only prepare the default
// name and check the answer. PickDialog replaces the native dialog in tests and
// in -smoke, where a dialog would block the run; nil opens the real one.
func (s *AppService) pickDialog(mode PickMode, opts mygo.SaveDialogOptions) ([]string, error) {
	if s.PickDialog != nil {
		return s.PickDialog(mode, opts.DefaultPath, opts.Title)
	}
	if mode.saves() {
		picked, err := mygo.Dialog.Save(opts)
		if err != nil || picked == "" {
			return nil, err
		}
		return []string{picked}, nil
	}
	return mygo.Dialog.Open(mygo.OpenDialogOptions{
		Title:    opts.Title,
		Filters:  opts.Filters,
		Multiple: mode == PickInsertFilesMode,
	})
}

// PickSaveDocAs asks where a document without a path should be written
// (R-5.1.16). The default name is the title plus .doci, and an empty title
// falls back to the unnamed document title. No start directory is passed: the
// system dialog remembers its own last folder (R-5.1.16 a).
func (s *AppService) PickSaveDocAs(arg NameArg) PathResult {
	name := strings.TrimSpace(arg.Name)
	if name == "" {
		name = docfile.DefaultTitle
	}
	if !strings.HasSuffix(strings.ToLower(name), docExt) {
		name += docExt
	}
	picked, err := s.pickDialog(PickSaveDocMode, mygo.SaveDialogOptions{
		Title:       "另存为 doci 文档",
		DefaultPath: name,
		Filters:     docFilters,
	})
	if err != nil {
		return PathResult{Result: pickFailure("PickSaveDocAs", err)}
	}
	if len(picked) == 0 {
		return PathResult{Result: Result{Code: CodeCancel, Message: "已取消"}}
	}
	target, err := docSaveTarget(picked[0])
	if err != nil {
		return PathResult{Result: Failure(err)}
	}
	return PathResult{Result: Success(), Path: target}
}

// PickOpenDoc asks which document to open (Ctrl+O). The reader still runs its
// own structure and safety checks on whatever comes back.
func (s *AppService) PickOpenDoc() PathResult {
	picked, err := s.pickDialog(PickOpenDocMode, mygo.SaveDialogOptions{
		Title:   "打开 doci 文档",
		Filters: docFilters,
	})
	if err != nil {
		return PathResult{Result: pickFailure("PickOpenDoc", err)}
	}
	if len(picked) == 0 {
		return PathResult{Result: Result{Code: CodeCancel, Message: "已取消"}}
	}
	return PathResult{Result: Success(), Path: picked[0]}
}

// PickInsertFiles asks which files to insert as attachments (Ctrl+Shift+A).
func (s *AppService) PickInsertFiles() PathsResult {
	picked, err := s.pickDialog(PickInsertFilesMode, mygo.SaveDialogOptions{
		Title:   "插入附件",
		Filters: anyFilters,
	})
	if err != nil {
		return PathsResult{Result: pickFailure("PickInsertFiles", err)}
	}
	if len(picked) == 0 {
		return PathsResult{Result: Result{Code: CodeCancel, Message: "已取消"}, Paths: []string{}}
	}
	return PathsResult{Result: Success(), Paths: picked}
}

// PickExportPath asks where an attachment should land. The default name is the
// attachment's own name, and an extension the author left out is restored
// before the page hands the path to ExportAttachment (R-5.3.8).
func (s *AppService) PickExportPath(arg NameArg) PathResult {
	name := strings.TrimSpace(arg.Name)
	picked, err := s.pickDialog(PickSaveDocMode, mygo.SaveDialogOptions{
		Title:       "导出附件",
		DefaultPath: name,
	})
	if err != nil {
		return PathResult{Result: pickFailure("PickExportPath", err)}
	}
	if len(picked) == 0 {
		return PathResult{Result: Result{Code: CodeCancel, Message: "已取消导出"}}
	}
	target, err := attach.ExportTarget(name, picked[0])
	if err != nil {
		return PathResult{Result: Failure(err)}
	}
	return PathResult{Result: Success(), Path: target}
}

// PickExportHtmlPath asks where the single-file HTML export should land. The
// default name is the document title plus .html; the path is checked before the
// page builds and hands over the export.
func (s *AppService) PickExportHtmlPath(arg NameArg) PathResult {
	name := strings.TrimSpace(arg.Name)
	if name == "" {
		name = docfile.DefaultTitle
	}
	if strings.EqualFold(filepath.Ext(name), docExt) {
		name = strings.TrimSuffix(name, filepath.Ext(name)) + htmlExt
	} else if !strings.EqualFold(filepath.Ext(name), htmlExt) &&
		!strings.EqualFold(filepath.Ext(name), ".htm") {
		name += htmlExt
	}
	picked, err := s.pickDialog(PickExportHtmlMode, mygo.SaveDialogOptions{
		Title:       "导出为 HTML",
		DefaultPath: name,
		Filters:     htmlFilters,
	})
	if err != nil {
		return PathResult{Result: pickFailure("PickExportHtmlPath", err)}
	}
	if len(picked) == 0 {
		return PathResult{Result: Result{Code: CodeCancel, Message: "已取消导出"}}
	}
	target, err := htmlExportTarget(picked[0])
	if err != nil {
		return PathResult{Result: Failure(err)}
	}
	return PathResult{Result: Success(), Path: target}
}

// htmlExportTarget checks the path the system save dialog returned for an HTML
// export: empty, relative or walking-up answers are refused, a `.doci` target
// is refused so an export cannot overwrite a document, and a missing extension
// gets `.html`.
func htmlExportTarget(picked string) (string, error) {
	target := strings.TrimSpace(picked)
	if target == "" {
		return "", badTarget("export path is empty")
	}
	if !filepath.IsAbs(target) {
		return "", badTarget("export path must be absolute")
	}
	if hasParentSegment(target) {
		return "", badTarget("export path must not walk up a folder")
	}
	if strings.EqualFold(filepath.Ext(target), docExt) {
		return "", badTarget("an HTML export cannot be written as .doci")
	}
	if filepath.Ext(target) == "" {
		target += htmlExt
	}
	if filepath.Base(target) == htmlExt {
		return "", badTarget("export path has no file name")
	}
	return target, nil
}

// docSaveTarget checks the path the system save dialog returned. The dialog is
// trusted, but the value still crosses the page, so an empty, relative or
// walking-up path is refused together with an extension other than .doci; a
// path without an extension gets .doci (R-5.1.18, design 2.2.4).
func docSaveTarget(picked string) (string, error) {
	target := strings.TrimSpace(picked)
	if target == "" {
		return "", badTarget("save path is empty")
	}
	if !filepath.IsAbs(target) {
		return "", badTarget("save path must be absolute")
	}
	if hasParentSegment(target) {
		return "", badTarget("save path must not walk up a folder")
	}
	if ext := filepath.Ext(target); ext == "" {
		target += docExt
	} else if !strings.EqualFold(ext, docExt) {
		return "", badTarget("a document must be saved as .doci")
	}
	if filepath.Base(target) == docExt {
		return "", badTarget("save path has no file name")
	}
	return target, nil
}

// hasParentSegment reports whether any segment of path is a parent reference.
func hasParentSegment(path string) bool {
	for _, part := range strings.FieldsFunc(path, func(r rune) bool {
		return r == '\\' || r == '/'
	}) {
		if part == ".." {
			return true
		}
	}
	return false
}

// badTarget builds the E_BAD_ARG a refused dialog answer reports.
func badTarget(detail string) error {
	return &docfile.Error{Code: docfile.CodeBadArg, Detail: detail}
}

// pickFailure maps a dialog error to E_IO, with the method name in the detail
// (design 2.2.4).
func pickFailure(method string, err error) Result {
	log.Printf("app.%s: %v", method, err)
	return Failure(&docfile.Error{Code: docfile.CodeIO, Detail: method + ": " + err.Error()})
}
