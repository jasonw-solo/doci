// Package app holds the services the page calls. Only exported methods of
// values bound by mygo.Bind are reachable from the page.
package app

import (
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"

	"github.com/egoist/mygo"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/shell"
	"github.com/jasonw-solo/doci/internal/store"
)

// Metadata notices shown on the start banner (spec 4.5.5, design 2.3.3).
const (
	// NoticeSchemaTooNew means doci.db carries a newer schema version; the file
	// is kept untouched and the app starts on defaults.
	NoticeSchemaTooNew = "schema_too_new"
	// NoticeSettingsTooNew means settings_version is newer than this build; the
	// stored rows stay untouched and reads answer defaults.
	NoticeSettingsTooNew = "settings_too_new"
	// NoticeMetadataUnavailable means doci.db could not be read at all.
	NoticeMetadataUnavailable = "metadata_unavailable"
)

// AppService reports the app's identity and runtime versions.
type AppService struct {
	// Version is the app version, taken from the VERSION file.
	Version string
	// BuildTime is stamped by build.bat; empty on a plain go build.
	BuildTime string
	// FormatVersion is the container format version this build writes.
	FormatVersion string
	// WebView2 is the installed WebView2 Runtime version for the About page.
	WebView2 string
	// Smoke makes the page run its built-in M0 checks on start; it is set by
	// the -smoke flag, which exists because the window has no DevTools.
	Smoke bool
	// Store is the metadata database; nil means metadata is unavailable and
	// the recent list stays empty.
	Store *store.Store
	// Home is the resolved data directory, its mode and the attempts made
	// (spec 6.6.7e).
	Home store.Home
	// MetaNotice is empty or one of the Notice* values above, set by main when
	// the metadata database needs a defaults start (spec 4.5.5).
	MetaNotice string
	// Logger receives front-end error reports through AppService.Log.
	Logger *store.Logger
	// PickDialog replaces the native dialog in tests and in -smoke, where a
	// dialog would block the run. nil opens the real one (design 2.2.4).
	PickDialog func(mode PickMode, defaultName, title string) ([]string, error)
	// OpenFunc replaces the system default program in tests and in -smoke,
	// where launching a window would block the run. nil uses ShellExecuteW.
	OpenFunc func(path string) error
	// RevealFunc replaces File Explorer in tests, where opening a window would
	// block the run. nil uses shell.RevealInExplorer.
	RevealFunc func(path string) error
	// QuitFunc replaces the event loop exit in tests, where quitting would end
	// the test binary. nil calls shell.Quit.
	QuitFunc func()
	// Session lets the close guard see whether the document has unsaved
	// changes (R-5.5.4); nil disables the guard.
	Session *Session
	// Events carries page-bound notifications; nil drops them.
	Events *EventQueue
	// closeConfirmed marks that the page already answered the unsaved-changes
	// question, so the next window close must not be blocked again.
	closeConfirmed atomic.Bool
}

// PollEvents drains the queued events for the page polling loop (design 2.2.2,
// 2.6.2).
func (s *AppService) PollEvents() EventsResult {
	return EventsResult{Result: Success(), Events: s.Events.Drain()}
}

// BeforeClose is called when the window is about to close (Alt+F4, the title
// bar X or App.Quit). An unsaved document blocks the close and queues a
// close.request event for the page, which asks the author (R-5.5.4). While an
// open read is running the close is allowed: the read dies with the process
// and nothing is written.
func (s *AppService) BeforeClose() bool {
	if s.closeConfirmed.Load() || s.Session == nil || !s.Session.Dirty() || s.Session.Busy() {
		return true
	}
	s.Events.Push(EventCloseRequest, nil)
	return false
}

// Info describes the running app (design 2.2.2 InfoResult plus the data
// directory state the settings page reads).
type Info struct {
	Name            string     `json:"name"`
	Version         string     `json:"version"`
	BuildTime       string     `json:"buildTime"`
	Go              string     `json:"go"`
	OS              string     `json:"os"`
	Mygo            string     `json:"mygo"`
	WebView2        string     `json:"webview2"`
	FormatVersion   string     `json:"formatVersion"`
	Smoke           bool       `json:"smoke"`
	DataDir         string     `json:"dataDir"`
	DataMode        store.Mode `json:"dataMode"`
	DataWritable    bool       `json:"dataWritable"`
	DataAttempts    []string   `json:"dataAttempts"`
	DataModeChanged bool       `json:"dataModeChanged"`
	DataPrevMode    store.Mode `json:"dataPrevMode"`
	MetaNotice      string     `json:"metaNotice"`
}

// Info returns the app's identity and runtime versions.
func (s *AppService) Info() Info {
	attempts := s.Home.Attempts
	if attempts == nil {
		attempts = []string{}
	}
	info := Info{
		Name:            "doci",
		Version:         s.Version,
		BuildTime:       s.BuildTime,
		Go:              runtime.Version(),
		OS:              runtime.GOOS + "/" + runtime.GOARCH,
		Mygo:            mygo.Version,
		WebView2:        s.WebView2,
		FormatVersion:   s.FormatVersion,
		Smoke:           s.Smoke,
		DataDir:         s.Home.Path,
		DataMode:        s.Home.Mode,
		DataWritable:    s.Home.Writable,
		DataAttempts:    attempts,
		DataModeChanged: s.Home.ModeChanged,
		DataPrevMode:    s.Home.PrevMode,
		MetaNotice:      s.MetaNotice,
	}
	log.Printf("app.info: version=%s go=%s data=%s(%s) writable=%t",
		info.Version, info.Go, info.DataDir, info.DataMode, info.DataWritable)
	return info
}

// LogArg is the payload of AppService.Log, the front-end error report
// (design 2.8.4). The message carries no document body and is redacted again
// by the logger before it reaches doci.log.
type LogArg struct {
	Level   string `json:"level"`
	Event   string `json:"event"`
	Message string `json:"message"`
}

// Log records a front-end diagnostic in doci.log under the requested level.
func (s *AppService) Log(arg LogArg) Result {
	if s.Logger != nil {
		event := strings.TrimSpace(arg.Event)
		if event == "" {
			event = "ui"
		}
		switch strings.ToUpper(strings.TrimSpace(arg.Level)) {
		case "DEBUG":
			s.Logger.Debug(event, "message", arg.Message)
		case "WARN", "WARNING":
			s.Logger.Warn(event, "message", arg.Message)
		case "ERROR":
			s.Logger.Error(event, "message", arg.Message)
		default:
			s.Logger.Info(event, "message", arg.Message)
		}
	}
	return Success()
}

// DataDirView is the reply of AppService.DataDir (design 2.2.2): the resolved
// path, the mode, whether it takes writes and what was tried.
type DataDirView struct {
	Result
	Path     string     `json:"path"`
	Mode     store.Mode `json:"mode"`
	Writable bool       `json:"writable"`
	Attempts []string   `json:"attempts"`
	PrevMode store.Mode `json:"prevMode"`
}

// DataDir returns the resolved data directory for the settings page.
func (s *AppService) DataDir() DataDirView {
	attempts := s.Home.Attempts
	if attempts == nil {
		attempts = []string{}
	}
	return DataDirView{
		Result:   Success(),
		Path:     s.Home.Path,
		Mode:     s.Home.Mode,
		Writable: s.Home.Writable,
		Attempts: attempts,
		PrevMode: s.Home.PrevMode,
	}
}

// RevealInExplorer opens an absolute path in File Explorer; the settings page
// uses it for the "open data directory" button (spec 6.6.7e).
func (s *AppService) RevealInExplorer(arg PathArg) Result {
	path := arg.Path
	if path == "" || !filepath.IsAbs(path) || hasParentSegment(path) {
		return Failure(&docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "path must be absolute without '..'",
		})
	}
	if _, err := os.Stat(path); err != nil {
		return Failure(&docfile.Error{
			Code:   docfile.CodeFileMissing,
			Detail: "path is not on disk",
		})
	}
	reveal := s.RevealFunc
	if reveal == nil {
		reveal = shell.RevealInExplorer
	}
	if err := reveal(path); err != nil {
		log.Printf("app.reveal: %v", err)
		return Failure(&docfile.Error{
			Code:   docfile.CodeShellExec,
			Detail: "File Explorer refused the path",
		})
	}
	return Success()
}

// RecentList is the reply of AppService.Recents.
type RecentList struct {
	Result
	Items []store.Recent `json:"items"`
}

// PathArg is the payload of the methods that take one absolute path.
type PathArg struct {
	Path string `json:"path"`
}

// OpenWithSystemDefault starts the system default program for an exported file
// (design 2.2.2). The path must be absolute and already on disk: the app never
// writes a temporary copy just to open an attachment (R-5.4.4).
func (s *AppService) OpenWithSystemDefault(arg PathArg) Result {
	path := arg.Path
	if path == "" || !filepath.IsAbs(path) {
		return Failure(&docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "path must be absolute",
		})
	}
	info, err := os.Stat(path)
	if err != nil {
		return Failure(&docfile.Error{
			Code:   docfile.CodeFileMissing,
			Detail: "exported file is not on disk",
		})
	}
	if info.IsDir() {
		return Failure(&docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "path is a directory",
		})
	}
	open := s.OpenFunc
	if open == nil {
		open = shell.OpenWithDefault
	}
	if err := open(path); err != nil {
		log.Printf("app.openwith: %v", err)
		return Failure(&docfile.Error{
			Code:   docfile.CodeShellExec,
			Detail: "system default program refused the file",
		})
	}
	return Success()
}

// Quit closes the app window and ends the event loop (R-5.6.10 file.exit).
// The page calls it only after it has answered the unsaved-changes question
// itself (R-5.5.4), so the close guard lets this close through.
func (s *AppService) Quit() Result {
	s.closeConfirmed.Store(true)
	quit := s.QuitFunc
	if quit == nil {
		quit = shell.Quit
	}
	quit()
	return Success()
}

// Recents returns the recently opened documents, newest first (spec 6.6.3).
func (s *AppService) Recents() RecentList {
	if s.Store == nil {
		return RecentList{Result: Success(), Items: []store.Recent{}}
	}
	items, err := s.Store.Recents()
	if err != nil {
		log.Printf("app.recents: read: %v", err)
		return RecentList{Result: Failure(err), Items: []store.Recent{}}
	}
	return RecentList{Result: Success(), Items: items}
}
