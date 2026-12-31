package app

import (
	"errors"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// Result is the uniform reply every service method returns. The page reads OK
// first and only shows Message/Hint on failure; Detail stays folded away
// (design 2.7).
type Result struct {
	OK      bool   `json:"ok"`
	Code    string `json:"code"`
	Message string `json:"message"`
	Hint    string `json:"hint"`
	Detail  string `json:"detail"`
}

// CodeCancel is the reply of a cancelled open read (design 2.7, R-5.5.9); the
// page restores the blank state and the status bar.
const CodeCancel = docfile.CodeCancel

// Success reports a call that did what it was asked.
func Success() Result { return Result{OK: true} }

// Failure builds the reply for err: the stable code, the design 2.7 text and
// the log-only detail.
func Failure(err error) Result {
	code := docfile.CodeOf(err)
	text := docfile.Describe(code)
	return Result{
		Code:    code,
		Message: text.Message,
		Hint:    text.Hint,
		Detail:  detailOf(err),
	}
}

// detailOf returns the container detail line of err, never the message text.
func detailOf(err error) string {
	var ce *docfile.Error
	if errors.As(err, &ce) {
		return ce.Detail
	}
	return ""
}

// DocState is the document view the page renders: identity, authoritative
// source, save state and the non-fatal diagnostics of the last open.
type DocState struct {
	Result
	Path        string                 `json:"path"`
	Title       string                 `json:"title"`
	Source      string                 `json:"source"`
	Dirty       bool                   `json:"dirty"`
	ReadOnly    bool                   `json:"readOnly"`
	SavedAt     string                 `json:"savedAt"`
	Attachments int                    `json:"attachments"`
	Warnings    []string               `json:"warnings"`
	Skipped     []docfile.SkippedEntry `json:"skipped"`
}
