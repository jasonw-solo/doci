package app

import (
	"log"
	"path/filepath"
	"time"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/store"
)

// DocService is bound to the page as window.mygo.call("DocService.Xxx"). Every
// method returns a value instead of a Go error, so the page can branch on a
// single uniform Result (design 2.7, 2.6.1).
type DocService struct {
	Session *Session
	// Recents records opened and saved documents; nil disables the list.
	Recents *store.Store
	// Events receives open.progress while a large container loads (R-5.5.9);
	// nil drops the events.
	Events *EventQueue
}

// NewDocService returns a service over a blank session.
func NewDocService(generator string) *DocService {
	return &DocService{Session: NewSession(generator)}
}

// New replaces the document with a blank one (Ctrl+N).
func (d *DocService) New() DocState {
	if err := d.busyErr(); err != nil {
		return failureState(err)
	}
	d.Session.New()
	return d.Session.State()
}

// OpenArg is the payload of DocService.Open. Force replaces a document with
// unsaved changes after the author picked save or discard (R-5.5.2).
type OpenArg struct {
	Path  string `json:"path"`
	Force bool   `json:"force"`
}

// busyErr reports E_SESSION_BUSY while an open read is running (design 2.7).
func (d *DocService) busyErr() error {
	if d.Session.Busy() {
		return &docfile.Error{
			Code:   docfile.CodeSessionBusy,
			Detail: "an open read is still running",
		}
	}
	return nil
}

// Open loads the .doci file at arg.Path. A dirty document without Force is
// refused with E_UNSAVED_CONFLICT so the page asks the author first (R-5.5.2).
func (d *DocService) Open(arg OpenArg) DocState {
	if err := d.busyErr(); err != nil {
		return failureState(err)
	}
	if !arg.Force && d.Session.Dirty() {
		return failureState(&docfile.Error{
			Code:   docfile.CodeUnsavedConflict,
			Detail: "the current document has unsaved changes",
		})
	}
	opts := OpenOptions{Progress: d.reportProgress}
	if err := d.Session.OpenWith(arg.Path, opts); err != nil {
		// A path that cannot be opened is a dead entry in the recent list; a
		// cancelled open says nothing about the file, so it stays listed.
		if docfile.CodeOf(err) != docfile.CodeCancel {
			d.forget(arg.Path)
		}
		return failureState(err)
	}
	return d.remember()
}

// reportProgress forwards one open pipeline step to the page as open.progress.
func (d *DocService) reportProgress(percent int, stage string, total int64) {
	d.Events.Push(EventOpenProgress, OpenProgress{
		Stage:   stage,
		Percent: percent,
		Bytes:   total,
	})
}

// CancelOpen asks the running open read to stop (R-5.5.9). The read then
// resets the session to the blank NoDoc state and answers CodeCancel.
func (d *DocService) CancelOpen() Result {
	d.Session.CancelOpen()
	return Success()
}

// Save writes the document to its current path.
func (d *DocService) Save() DocState {
	if err := d.busyErr(); err != nil {
		return failureState(err)
	}
	if err := d.Session.Save(); err != nil {
		return failureState(err)
	}
	return d.remember()
}

// SaveAsArg is the payload of DocService.SaveAs.
type SaveAsArg struct {
	Path string `json:"path"`
}

// SaveAs writes the document to a new path and adopts it.
func (d *DocService) SaveAs(arg SaveAsArg) DocState {
	if err := d.busyErr(); err != nil {
		return failureState(err)
	}
	if err := d.Session.SaveAs(arg.Path); err != nil {
		return failureState(err)
	}
	return d.remember()
}

// SourceArg is the payload of DocService.SetSource.
type SourceArg struct {
	Source string `json:"source"`
}

// SetSource replaces the authoritative source with the editor's Markdown.
func (d *DocService) SetSource(arg SourceArg) Result {
	d.Session.SetSource(arg.Source)
	return Success()
}

// State returns the current view without changing anything.
func (d *DocService) State() DocState {
	return d.Session.State()
}

// Close discards the current document.
func (d *DocService) Close() Result {
	d.Session.Close()
	return Success()
}

// remember returns the current state and moves a saved document to the head of
// the recent list (spec 6.6.3). An unsaved document has no path and is skipped.
func (d *DocService) remember() DocState {
	state := d.Session.State()
	if d.Recents == nil || state.Path == "" {
		return state
	}
	// The recent list only holds absolute paths (spec 6.6.3); the session may
	// still carry the relative path the page passed in.
	if err := d.Recents.AddRecent(absPath(state.Path), state.Title, time.Now()); err != nil {
		log.Printf("app.recents: add %q: %v", state.Path, err)
	}
	return state
}

// forget drops a path the open call could not read.
func (d *DocService) forget(path string) {
	if d.Recents == nil || path == "" {
		return
	}
	if err := d.Recents.ForgetRecent(absPath(path)); err != nil {
		log.Printf("app.recents: forget %q: %v", path, err)
	}
}

// absPath makes path absolute and leaves it untouched when that fails.
func absPath(path string) string {
	abs, err := filepath.Abs(path)
	if err != nil {
		return path
	}
	return abs
}

// failureState wraps a failed call: the page keeps its current document and
// only surfaces the message (design 2.6.2).
func failureState(err error) DocState {
	return DocState{
		Result:   Failure(err),
		Warnings: []string{},
		Skipped:  []docfile.SkippedEntry{},
	}
}
