package store

import (
	"errors"
	"path/filepath"
	"testing"
)

// TestWindowStateRoundTrip covers spec 6.6.4 at the store: the single row holds
// position, size, maximized and sidebar width, and survives a restart.
func TestWindowStateRoundTrip(t *testing.T) {
	home := t.TempDir()
	s, err := Open(home)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if _, found, err := s.WindowState(); err != nil || found {
		t.Fatalf("fresh window state: found = %v err = %v, want false/nil", found, err)
	}
	want := WindowState{X: 100, Y: 120, W: 900, H: 600, Zoomed: true, SidebarW: 260}
	if err := s.SaveWindowState(want); err != nil {
		t.Fatalf("save: %v", err)
	}
	got, found, err := s.WindowState()
	if err != nil || !found || got != want {
		t.Fatalf("read = %+v found = %v err = %v, want %+v", got, found, err, want)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	reopened, err := Open(home)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	got, found, err = reopened.WindowState()
	if err != nil || !found || got != want {
		t.Fatalf("after reopen = %+v found = %v err = %v, want %+v", got, found, err, want)
	}

	// Saving again replaces the row instead of adding a second one.
	second := WindowState{X: 10, Y: 20, W: 800, H: 500, SidebarW: 140}
	if err := reopened.SaveWindowState(second); err != nil {
		t.Fatalf("save second: %v", err)
	}
	var count int
	if err := reopened.db.QueryRow("SELECT COUNT(*) FROM window_state").Scan(&count); err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 1 {
		t.Fatalf("window_state rows = %d, want 1", count)
	}
	got, found, err = reopened.WindowState()
	if err != nil || !found || got != second {
		t.Fatalf("second = %+v found = %v err = %v, want %+v", got, found, err, second)
	}
}

// TestWindowStateSettingsNewer covers spec 4.5.5: a newer settings version keeps
// the row untouched and answers defaults.
func TestWindowStateSettingsNewer(t *testing.T) {
	home := t.TempDir()
	s, err := Open(home)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	saved := WindowState{X: 1, Y: 2, W: 800, H: 600, SidebarW: 200}
	if err := s.SaveWindowState(saved); err != nil {
		t.Fatalf("save: %v", err)
	}
	if _, err := s.db.Exec("UPDATE settings SET value = ? WHERE key = ?",
		"99", settingVersionKey); err != nil {
		t.Fatalf("bump settings version: %v", err)
	}
	s.Close()

	again, err := Open(home)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer again.Close()
	if !again.SettingsNewer() {
		t.Fatalf("settingsNewer = false, want true")
	}
	if _, found, err := again.WindowState(); err != nil || found {
		t.Fatalf("newer settings read: found = %v err = %v, want false/nil", found, err)
	}
	if err := again.SaveWindowState(WindowState{X: 9}); !errors.Is(err, ErrSettingsTooNew) {
		t.Fatalf("newer settings save = %v, want ErrSettingsTooNew", err)
	}
	// The stored row is still there for the newer build.
	var x int
	if err := again.db.QueryRow("SELECT x FROM window_state WHERE id = 1").Scan(&x); err != nil {
		t.Fatalf("read stored row: %v", err)
	}
	if x != saved.X {
		t.Fatalf("stored x = %d, want %d", x, saved.X)
	}
}

// TestWindowStateReadOnlyMemory keeps the in-memory store of ModeReadOnly working.
func TestWindowStateReadOnlyMemory(t *testing.T) {
	s, err := Open("")
	if err != nil {
		t.Fatalf("open memory: %v", err)
	}
	defer s.Close()
	if filepath.Base(s.Home()) == FileName {
		t.Fatalf("memory store reports a file home %q", s.Home())
	}
	if _, found, err := s.WindowState(); err != nil || found {
		t.Fatalf("memory read: found = %v err = %v", found, err)
	}
	if err := s.SaveWindowState(WindowState{X: 5, Y: 6, W: 700, H: 500, SidebarW: 180}); err != nil {
		t.Fatalf("memory save: %v", err)
	}
	if got, found, err := s.WindowState(); err != nil || !found || got.X != 5 {
		t.Fatalf("memory read back = %+v found = %v err = %v", got, found, err)
	}
}
