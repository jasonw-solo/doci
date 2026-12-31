package app

import (
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/shell"
	"github.com/jasonw-solo/doci/internal/store"
)

// TestWindowStateService covers spec 6.6.4 from the page: sidebar width and
// geometry round-trip, a sidebar-only save keeps the geometry, and an
// out-of-range width is clamped.
func TestWindowStateService(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	svc := NewSettingsService(st, store.ModePortable)

	view := svc.WindowState()
	if !view.OK || view.Found || view.SidebarW != DefaultSidebarWidth {
		t.Fatalf("empty view = %+v, want ok/default/found=false", view)
	}

	if reply := svc.SaveWindowState(WindowArg{SidebarW: 260}); !reply.OK {
		t.Fatalf("save sidebar: %+v", reply)
	}
	view = svc.WindowState()
	if !view.OK || !view.Found || view.SidebarW != 260 {
		t.Fatalf("after sidebar save = %+v, want found/260", view)
	}

	// Saving geometry without SidebarW keeps the stored sidebar width.
	geo := WindowArg{X: 100, Y: 120, W: 900, H: 600, Zoomed: true}
	if reply := svc.SaveWindowState(geo); !reply.OK {
		t.Fatalf("save geometry: %+v", reply)
	}
	view = svc.WindowState()
	if !view.OK || view.X != 100 || view.Y != 120 || view.W != 900 || view.H != 600 ||
		!view.Zoomed || view.SidebarW != 260 {
		t.Fatalf("after geometry save = %+v", view)
	}

	// A sidebar-only save keeps the stored geometry.
	if reply := svc.SaveWindowState(WindowArg{SidebarW: 999}); !reply.OK {
		t.Fatalf("save wide sidebar: %+v", reply)
	}
	view = svc.WindowState()
	if view.SidebarW != MaxSidebarWidth || view.W != 900 || view.X != 100 {
		t.Fatalf("after clamp = %+v, want sidebar %d and kept geometry", view, MaxSidebarWidth)
	}
	if reply := svc.SaveWindowState(WindowArg{SidebarW: 10}); !reply.OK {
		t.Fatalf("save narrow sidebar: %+v", reply)
	}
	if view = svc.WindowState(); view.SidebarW != MinSidebarWidth {
		t.Fatalf("narrow sidebar = %d, want %d", view.SidebarW, MinSidebarWidth)
	}
}

// TestWindowStateServiceReadOnly covers spec 5.5.3: with no writable data
// directory the save is refused with E_READONLY.
func TestWindowStateServiceReadOnly(t *testing.T) {
	st, err := store.Open("")
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	svc := NewSettingsService(st, store.ModeReadOnly)
	if reply := svc.SaveWindowState(WindowArg{SidebarW: 240}); reply.OK ||
		reply.Code != docfile.CodeReadOnly {
		t.Fatalf("save = %+v, want %q", reply, docfile.CodeReadOnly)
	}
	if view := svc.WindowState(); !view.OK || view.Found {
		t.Fatalf("read only view = %+v, want ok/found=false", view)
	}
}

// TestWindowStoreGeometry covers the shell side: the geometry round-trips and a
// geometry save keeps the sidebar width the page stored.
func TestWindowStoreGeometry(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	storeSvc := NewWindowStore(st)

	if _, ok, err := storeSvc.LoadGeometry(); err != nil || ok {
		t.Fatalf("empty load: ok = %v err = %v, want false/nil", ok, err)
	}
	svc := NewSettingsService(st, store.ModePortable)
	if reply := svc.SaveWindowState(WindowArg{SidebarW: 300}); !reply.OK {
		t.Fatalf("save sidebar: %+v", reply)
	}
	// A sidebar-only row has zero geometry, so the window still uses defaults.
	if _, ok, err := storeSvc.LoadGeometry(); err != nil || ok {
		t.Fatalf("zero geometry load: ok = %v err = %v, want false/nil", ok, err)
	}

	want := shell.Geometry{X: 80, Y: 60, Width: 1000, Height: 700, Maximized: true}
	if err := storeSvc.SaveGeometry(want); err != nil {
		t.Fatalf("save geometry: %v", err)
	}
	got, ok, err := storeSvc.LoadGeometry()
	if err != nil || !ok || got != want {
		t.Fatalf("load = %+v ok = %v err = %v, want %+v", got, ok, err, want)
	}
	view := svc.WindowState()
	if !view.OK || view.SidebarW != 300 || view.X != 80 || view.W != 1000 || !view.Zoomed {
		t.Fatalf("after geometry save = %+v, want sidebar 300 kept", view)
	}

	// A fresh store with no sidebar row uses the default width.
	fresh, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open fresh: %v", err)
	}
	t.Cleanup(func() { fresh.Close() })
	freshStore := NewWindowStore(fresh)
	if err := freshStore.SaveGeometry(want); err != nil {
		t.Fatalf("fresh save geometry: %v", err)
	}
	if view := NewSettingsService(fresh, store.ModePortable).WindowState(); view.SidebarW != DefaultSidebarWidth {
		t.Fatalf("fresh sidebar = %d, want %d", view.SidebarW, DefaultSidebarWidth)
	}
}

// TestClampSidebarWidth pins the shared bounds of doc.js and the service.
func TestClampSidebarWidth(t *testing.T) {
	cases := []struct{ in, want int }{
		{0, DefaultSidebarWidth},
		{-5, DefaultSidebarWidth},
		{119, MinSidebarWidth},
		{180, 180},
		{420, 420},
		{421, MaxSidebarWidth},
	}
	for _, c := range cases {
		if got := clampSidebarWidth(c.in); got != c.want {
			t.Fatalf("clampSidebarWidth(%d) = %d, want %d", c.in, got, c.want)
		}
	}
}
