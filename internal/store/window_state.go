package store

import (
	"database/sql"
	"errors"
	"fmt"
)

// WindowState is the one row of window_state: the last window geometry and the
// sidebar width (spec 6.6.4, design 2.3.3).
type WindowState struct {
	X, Y, W, H int
	Zoomed     bool
	SidebarW   int
}

// WindowState returns the saved window state; found=false means there is no row
// yet, which is the first run. A newer settings version answers no row so the
// app starts on defaults (spec 4.5.5).
func (s *Store) WindowState() (WindowState, bool, error) {
	if s.settingsNewer {
		return WindowState{}, false, nil
	}
	var st WindowState
	var zoomed int
	err := s.db.QueryRow(
		"SELECT x, y, w, h, zoomed, sidebar_w FROM window_state WHERE id = 1").
		Scan(&st.X, &st.Y, &st.W, &st.H, &zoomed, &st.SidebarW)
	if errors.Is(err, sql.ErrNoRows) {
		return WindowState{}, false, nil
	}
	if err != nil {
		return WindowState{}, false, fmt.Errorf("store: read window state: %w", err)
	}
	st.Zoomed = zoomed != 0
	return st, true, nil
}

// SaveWindowState replaces the single row. A newer settings version is refused
// with ErrSettingsTooNew, leaving the stored row untouched.
func (s *Store) SaveWindowState(st WindowState) error {
	if s.settingsNewer {
		return ErrSettingsTooNew
	}
	zoomed := 0
	if st.Zoomed {
		zoomed = 1
	}
	_, err := s.db.Exec(`INSERT INTO window_state (id, x, y, w, h, zoomed, sidebar_w)
		VALUES (1, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h,
			zoomed = excluded.zoomed, sidebar_w = excluded.sidebar_w`,
		st.X, st.Y, st.W, st.H, zoomed, st.SidebarW)
	if err != nil {
		return fmt.Errorf("store: save window state: %w", err)
	}
	return nil
}
