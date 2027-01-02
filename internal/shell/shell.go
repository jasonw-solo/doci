// Package shell owns the desktop window and the bridge between the page and
// the Go services. It is the only package that imports mygo.
package shell

import (
	"errors"
	"io/fs"
	"log"
	"sync/atomic"

	"github.com/egoist/mygo"
)

// mainWindow is the app window, so a later launch can bring it to the front
// when it forwards an open request (design 2.6.2).
var mainWindow atomic.Pointer[mygo.Window]

// Geometry is the window position, size and maximized state saved across runs
// (spec 6.6.4).
type Geometry struct {
	X, Y          int
	Width, Height int
	Maximized     bool
}

// GeometryStore persists the window geometry; Run hands it to mygo's
// WindowStateStore so the state lives in doci.db, not in PathUserData.
type GeometryStore interface {
	// LoadGeometry returns the saved geometry; ok=false means none is stored.
	LoadGeometry() (Geometry, bool, error)
	// SaveGeometry replaces the saved geometry.
	SaveGeometry(Geometry) error
}

// windowStateKey is the one mygo window state key of the app window.
const windowStateKey = "main"

// geometryAdapter bridges GeometryStore to mygo.WindowStateStore.
type geometryAdapter struct {
	store GeometryStore
}

// LoadWindowStates implements mygo.WindowStateStore.
func (a geometryAdapter) LoadWindowStates() (map[string]mygo.WindowState, error) {
	g, ok, err := a.store.LoadGeometry()
	if err != nil {
		return nil, err
	}
	if !ok || g.Width <= 0 || g.Height <= 0 {
		return nil, nil
	}
	return map[string]mygo.WindowState{
		windowStateKey: {
			X: g.X, Y: g.Y, Width: g.Width, Height: g.Height, Maximized: g.Maximized,
		},
	}, nil
}

// SaveWindowStates implements mygo.WindowStateStore. An empty map (as
// ClearWindowStates sends) leaves the stored row alone so the sidebar width the
// page owns survives.
func (a geometryAdapter) SaveWindowStates(states map[string]mygo.WindowState) error {
	st, ok := states[windowStateKey]
	if !ok {
		return nil
	}
	return a.store.SaveGeometry(Geometry{
		X: st.X, Y: st.Y, Width: st.Width, Height: st.Height, Maximized: st.Maximized,
	})
}

// Options describes the app window and what it serves.
type Options struct {
	// Frontend is served at mygo://localhost/ .
	Frontend fs.FS
	// Title of the app window.
	Title string
	// Width and Height of the window in DIPs.
	Width, Height int
	// Icon is a PNG image for the title bar and taskbar button (Windows,
	// Linux); nil leaves the application icon from the executable.
	Icon []byte
	// Services are bound to the page and callable with window.mygo.
	Services []any
	// Geometry remembers the window position, size and maximized state across
	// runs (spec 6.6.4); nil remembers nothing.
	Geometry GeometryStore
	// BeforeClose is consulted when the window is about to close; returning
	// false cancels the close so the page can ask about unsaved changes first
	// (R-5.5.4). nil lets every close through.
	BeforeClose func() bool
	// DevTools enables the web inspector for debug builds (R-5.7.6). When
	// false the inspector is disabled explicitly, independent of mygo's
	// development default (IsDev).
	DevTools bool
}

// pageOptions maps doci's debug switch to mygo's page options: -debug enables
// DevTools, production always disables them (R-5.7.6).
func pageOptions(debug bool) mygo.PageOptions {
	if debug {
		return mygo.PageOptions{DevTools: mygo.DevToolsEnabled}
	}
	return mygo.PageOptions{DevTools: mygo.DevToolsDisabled}
}

// Quit asks the app event loop to exit; the "文件 → 退出" action calls it.
func Quit() {
	mygo.App.Quit()
}

// FocusMain brings the main window to the front; it does nothing before the
// window exists. A later launch's open request uses it (design 2.6.2).
func FocusMain() {
	win := mainWindow.Load()
	if win == nil {
		return
	}
	win.Restore()
	win.Show()
	win.Focus()
}

// Run binds the services, opens the window and blocks until the app quits.
//
// It must be called from main, as mygo drives the system UI on the main thread.
func Run(o Options) error {
	if o.Frontend == nil {
		return errors.New("shell: no frontend")
	}
	for _, s := range o.Services {
		mygo.Bind(s)
	}
	mygo.SetFrontend(o.Frontend)
	if o.Geometry != nil {
		mygo.App.SetWindowStateStore(geometryAdapter{store: o.Geometry})
	}

	mygo.App.WhenReady(func() {
		opts := mygo.WindowOptions{
			Title:  o.Title,
			URL:    "/",
			Width:  o.Width,
			Height: o.Height,
			Page:   pageOptions(o.DevTools),
		}
		if o.Geometry != nil {
			// StateKey makes mygo restore the saved geometry, fall back to the
			// primary display centered when it is off every display, and save
			// it through geometryAdapter when the window closes or the app
			// quits (spec 6.6.4).
			opts.StateKey = windowStateKey
		}
		win := mygo.NewWindow(opts)
		if len(o.Icon) > 0 {
			if err := win.SetIcon(o.Icon); err != nil {
				log.Printf("shell: set window icon: %v", err)
			}
		}
		mainWindow.Store(win)
		if o.BeforeClose != nil {
			win.OnClose(func(e *mygo.CloseEvent) {
				if !o.BeforeClose() {
					e.PreventDefault()
				}
			})
		}
	})
	return mygo.App.Run()
}
