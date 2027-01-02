package main

import (
	"embed"
	"errors"
	"flag"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jasonw-solo/doci/app"
	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/shell"
	"github.com/jasonw-solo/doci/internal/store"
)

//go:embed all:web
var webFiles embed.FS

// buildVersion is the single source of the app version, embedded from VERSION.
//
//go:embed VERSION
var buildVersion string

// appIcon is the window icon (title bar and taskbar), rendered from
// assets/app-icon.svg by tools/genicon.
//
//go:embed assets/app-256.png
var appIcon []byte

// buildTime is stamped by build.bat through -ldflags; a plain go build leaves
// it empty and the About page says so.
var buildTime string

func main() {
	logPath := flag.String("log", "", "also write the redacted log to this file (debug builds)")
	debug := flag.Bool("debug", false, "enable DEBUG log records (debug builds)")
	smoke := flag.Bool("smoke", false, "run the built-in M0 checks on start and report in the window title")
	dataDir := flag.String("data-dir", "", "use this data directory for this run only (spec 6.6.7d)")
	open := flag.String("open", "", "open this .doci document on start (also accepted as a plain argument)")
	flag.Parse()

	// The single instance lock comes first: a later launch must forward its
	// open request and exit without touching the metadata database or showing
	// a window (R-5.5.1, R-5.5.12, design 2.6.2).
	events := &app.EventQueue{}
	openPath := startupOpenPath(*open)
	instance, instErr := shell.AcquireInstance("doci", openPath, func(path string) {
		if path != "" {
			events.Push(app.EventOpenRequest, app.OpenRequest{Path: path})
		}
		shell.FocusMain()
	})
	if instErr != nil {
		// Another doci holds the lock but did not take the request in ten
		// seconds (R-5.5.3): tell the author and stop.
		shell.Alert("doci", docfile.Describe(docfile.CodeForwardTimeout).Message)
		return
	}
	if !instance.Primary {
		instance.Close()
		return
	}
	defer instance.Close()
	if openPath != "" {
		events.Push(app.EventOpenRequest, app.OpenRequest{Path: openPath})
	}

	frontend, err := fs.Sub(webFiles, "web")
	if err != nil {
		log.Fatalf("doci: embed web: %v", err)
	}

	appSvc := &app.AppService{
		Version:       version(),
		BuildTime:     buildTime,
		FormatVersion: docfile.FormatVersion,
		WebView2:      shell.WebViewVersion(),
		Smoke:         *smoke,
	}
	home := store.Locate(*dataDir, appSvc.Version)

	// doci.log lives in the actual data directory; read-only mode keeps the
	// records in memory instead (design 2.3.3 step 4, 2.8.4).
	logger, logErr := store.OpenLog(home.Path, *debug)
	if logErr != nil {
		log.Printf("doci: open rolling log: %v", logErr)
		logger = nil
	} else {
		defer logger.Close()
	}
	var logFile *os.File
	if *logPath != "" {
		f, err := os.OpenFile(*logPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			log.Fatalf("doci: open log: %v", err)
		}
		logFile = f
		defer logFile.Close()
	}
	switch {
	case logger != nil:
		if logFile != nil {
			logger.SetMirror(logFile)
		}
		log.SetOutput(logger)
	case logFile != nil:
		log.SetOutput(io.MultiWriter(os.Stderr, logFile))
	}

	if logger != nil {
		logger.Info("datadir.resolved",
			"mode", string(home.Mode), "writable", home.Writable,
			"path", home.Path, "attempts", home.Attempts)
		if home.ModeChanged {
			logger.Info("datadir.modeChanged",
				"from", string(home.PrevMode), "to", string(home.Mode), "migrated", false)
		}
	} else {
		if home.ModeChanged {
			log.Printf("doci: data directory mode changed: %s -> %s (no migration)",
				home.PrevMode, home.Mode)
		}
		log.Printf("doci: data directory: mode=%s writable=%t path=%q attempts=%q",
			home.Mode, home.Writable, home.Path, home.Attempts)
	}

	metaNotice := ""
	meta, err := store.Open(home.Path)
	if err != nil {
		// A newer database or a broken file: keep it untouched and run on
		// defaults, which is the in-memory store (design 2.3.3).
		if errors.Is(err, store.ErrSchemaTooNew) {
			metaNotice = app.NoticeSchemaTooNew
		} else {
			metaNotice = app.NoticeMetadataUnavailable
		}
		log.Printf("doci: metadata: %v; running on defaults", err)
		if meta, err = store.Open(""); err != nil {
			log.Printf("doci: in-memory metadata: %v", err)
			meta = nil
		}
	} else if meta != nil && meta.SettingsNewer() {
		// Settings written by a newer build stay untouched; reads answer
		// defaults and writes are refused by the store (spec 4.5.5).
		metaNotice = app.NoticeSettingsTooNew
		log.Printf("doci: settings version is newer than this build; running on defaults")
	}
	if meta != nil {
		defer meta.Close()
	}
	appSvc.Store = meta
	appSvc.Home = home
	appSvc.MetaNotice = metaNotice
	appSvc.Logger = logger
	// -smoke 下用注入的对话框回答：真实对话框会阻塞自检（design 2.8.6）。
	if *smoke {
		// No data directory in readonly mode: the smoke save-as still needs a
		// writable target, so fall back to the system temp folder.
		pickDir := home.Path
		if pickDir == "" {
			pickDir = os.TempDir()
		}
		appSvc.PickDialog = smokePicker(pickDir)
	}
	docSvc := app.NewDocService("doci " + appSvc.Version)
	docSvc.Recents = meta
	docSvc.Events = events
	// The close guard sees the session and the event queue through AppService
	// (R-5.5.4); both services share the one session.
	appSvc.Session = docSvc.Session
	appSvc.Events = events
	settingsSvc := app.NewSettingsService(meta, home.Mode)
	// AttachService shares the session of DocService: an inserted attachment is
	// a record of the document the window edits (M3-T2).
	attachSvc := app.NewAttachService(docSvc.Session)
	if meta != nil {
		// Drafts older than seven days are gone before the page can offer them
		// (spec 6.6.5).
		if removed, err := meta.CleanDrafts(time.Now()); err != nil {
			log.Printf("doci: clean drafts: %v", err)
		} else if removed > 0 {
			log.Printf("doci: removed %d expired draft(s)", removed)
		}
	}
	log.Printf("doci: starting version=%s data=%s(%s)", appSvc.Version, home.Path, home.Mode)
	cleanLeftovers(home.Path)
	if err := shell.Run(shell.Options{
		Frontend:    frontend,
		Title:       "doci",
		Width:       1280,
		Height:      820,
		Icon:        appIcon,
		Services:    []any{appSvc, docSvc, attachSvc, settingsSvc},
		Geometry:    app.NewWindowStore(meta),
		BeforeClose: appSvc.BeforeClose,
		DevTools:    *debug,
	}); err != nil {
		log.Fatalf("doci: run: %v", err)
	}
}

// smokePicker answers the system file dialogs while -smoke runs: the first
// save-as hands back a path inside the data directory, the second one cancels;
// the first HTML export picks a path inside the data directory, the next one
// cancels; open and insert cancel at once. Production leaves PickDialog nil and
// opens the real dialogs (design 2.8.6).
func smokePicker(dir string) func(app.PickMode, string, string) ([]string, error) {
	saves := 0
	htmlExports := 0
	target := filepath.Join(dir, "smoke-saveas.doci")
	htmlTarget := filepath.Join(dir, "smoke-export.html")
	return func(mode app.PickMode, _ string, _ string) ([]string, error) {
		if mode == app.PickExportHtmlMode {
			htmlExports++
			if htmlExports == 1 {
				return []string{htmlTarget}, nil
			}
			return nil, nil
		}
		if mode != app.PickSaveDocMode {
			return nil, nil
		}
		saves++
		if saves == 1 {
			return []string{target}, nil
		}
		return nil, nil
	}
}

// startupOpenPath picks the document to open at start: the -open flag wins,
// otherwise the first plain argument (R-5.5.6: doci.exe D:\a.doci and
// doci -open <path>). It returns an absolute path so a forwarded request
// resolves the same in the primary instance.
func startupOpenPath(flagValue string) string {
	path := strings.TrimSpace(flagValue)
	if path == "" {
		for _, arg := range flag.Args() {
			if trimmed := strings.TrimSpace(arg); trimmed != "" {
				path = trimmed
				break
			}
		}
	}
	if path == "" {
		return ""
	}
	if abs, err := filepath.Abs(path); err == nil {
		return abs
	}
	return path
}

// cleanLeftovers removes temporary containers left behind by an interrupted
// save in the resolved data directory (spec 6.6.7).
func cleanLeftovers(dir string) {
	if dir == "" {
		return
	}
	removed, err := docfile.CleanTemp(dir)
	if err != nil {
		log.Printf("doci: clean temporary files: %v", err)
		return
	}
	if removed > 0 {
		log.Printf("doci: removed %d leftover temporary file(s)", removed)
	}
}

// version returns the app version with whitespace from the VERSION file removed.
func version() string {
	v := buildVersion
	for len(v) > 0 {
		switch v[len(v)-1] {
		case '\n', '\r', ' ', '\t':
			v = v[:len(v)-1]
		default:
			return v
		}
	}
	return "0.0.0"
}
