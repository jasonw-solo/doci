package app

import (
	"log"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/shell"
	"github.com/jasonw-solo/doci/internal/store"
)

// Sidebar width bounds in DIPs (spec 6.6.4). The page clamps to the same range
// in doc.js so a drag and the stored value never disagree.
const (
	DefaultSidebarWidth = 180
	MinSidebarWidth     = 120
	MaxSidebarWidth     = 420
)

// WindowArg is the payload of SettingsService.SaveWindowState. Width and Height
// zero means "keep the stored geometry" so the page can save just the sidebar
// width; SidebarW zero keeps the stored sidebar width.
type WindowArg struct {
	X        int  `json:"x"`
	Y        int  `json:"y"`
	W        int  `json:"w"`
	H        int  `json:"h"`
	Zoomed   bool `json:"zoomed"`
	SidebarW int  `json:"sidebarW"`
}

// WindowStateView is the reply of SettingsService.WindowState. Found=false means
// no row is stored yet and the page uses the defaults.
type WindowStateView struct {
	Result
	X        int  `json:"x"`
	Y        int  `json:"y"`
	W        int  `json:"w"`
	H        int  `json:"h"`
	Zoomed   bool `json:"zoomed"`
	SidebarW int  `json:"sidebarW"`
	Found    bool `json:"found"`
}

// clampSidebarWidth keeps the sidebar width inside [MinSidebarWidth,
// MaxSidebarWidth]; a missing or non-positive value falls back to the default.
func clampSidebarWidth(width int) int {
	switch {
	case width <= 0:
		return DefaultSidebarWidth
	case width < MinSidebarWidth:
		return MinSidebarWidth
	case width > MaxSidebarWidth:
		return MaxSidebarWidth
	default:
		return width
	}
}

// WindowState returns the stored window state for the page, which needs the
// sidebar width (spec 6.6.4).
func (s *SettingsService) WindowState() WindowStateView {
	view := WindowStateView{Result: Success(), SidebarW: DefaultSidebarWidth}
	if s.store == nil {
		view.Result = Failure(&docfile.Error{Code: docfile.CodeIO,
			Detail: "metadata store is unavailable"})
		return view
	}
	st, found, err := s.store.WindowState()
	if err != nil {
		log.Printf("app.window: read: %v", err)
		view.Result = Failure(err)
		return view
	}
	if !found {
		return view
	}
	view.X, view.Y, view.W, view.H = st.X, st.Y, st.W, st.H
	view.Zoomed = st.Zoomed
	view.SidebarW = clampSidebarWidth(st.SidebarW)
	view.Found = true
	return view
}

// SaveWindowState stores the window geometry and sidebar width. The page calls
// it with just SidebarW after a drag; the geometry from the window is saved by
// the shell when the window closes.
func (s *SettingsService) SaveWindowState(arg WindowArg) Result {
	if err := s.writable(); err != nil {
		return Failure(err)
	}
	st := store.WindowState{SidebarW: DefaultSidebarWidth}
	if cur, found, err := s.store.WindowState(); err != nil {
		log.Printf("app.window: read: %v", err)
		return Failure(err)
	} else if found {
		st = cur
		if st.SidebarW <= 0 {
			st.SidebarW = DefaultSidebarWidth
		}
	}
	if arg.W > 0 && arg.H > 0 {
		st.X, st.Y, st.W, st.H = arg.X, arg.Y, arg.W, arg.H
		st.Zoomed = arg.Zoomed
	}
	if arg.SidebarW > 0 {
		st.SidebarW = clampSidebarWidth(arg.SidebarW)
	}
	if err := s.store.SaveWindowState(st); err != nil {
		log.Printf("app.window: save: %v", err)
		return Failure(err)
	}
	return Success()
}

// WindowStore keeps the window geometry in doci.db for the shell
// (spec 6.6.4). The shell hands it to mygo as the WindowStateStore, so the
// geometry never lands in window-state.json outside the data directory.
type WindowStore struct {
	st *store.Store
}

// NewWindowStore returns the geometry store over st; a nil store answers no
// geometry and ignores saves.
func NewWindowStore(st *store.Store) *WindowStore {
	return &WindowStore{st: st}
}

// LoadGeometry implements shell.GeometryStore. No row, or a zero-sized row
// written by a sidebar-only save, reports ok=false so the window uses its
// default geometry.
func (w *WindowStore) LoadGeometry() (shell.Geometry, bool, error) {
	if w == nil || w.st == nil {
		return shell.Geometry{}, false, nil
	}
	st, found, err := w.st.WindowState()
	if err != nil || !found || st.W <= 0 || st.H <= 0 {
		return shell.Geometry{}, false, err
	}
	return shell.Geometry{
		X: st.X, Y: st.Y, Width: st.W, Height: st.H, Maximized: st.Zoomed,
	}, true, nil
}

// SaveGeometry implements shell.GeometryStore and keeps the stored sidebar
// width, which the page owns.
func (w *WindowStore) SaveGeometry(g shell.Geometry) error {
	if w == nil || w.st == nil {
		return nil
	}
	existing, found, err := w.st.WindowState()
	if err != nil {
		return err
	}
	st := store.WindowState{
		X: g.X, Y: g.Y, W: g.Width, H: g.Height,
		Zoomed: g.Maximized, SidebarW: DefaultSidebarWidth,
	}
	if found && existing.SidebarW > 0 {
		st.SidebarW = clampSidebarWidth(existing.SidebarW)
	}
	return w.st.SaveWindowState(st)
}
