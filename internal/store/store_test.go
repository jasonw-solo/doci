package store

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestRecents covers the recent-list rules of spec 6.6.3: at most Limit rows,
// newest first, one row per path, and a missing file is flagged not dropped.
func TestRecents(t *testing.T) {
	home := t.TempDir()
	s, err := Open(home)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Errorf("close: %v", err)
		}
	})
	if got := s.Home(); got != home {
		t.Fatalf("home = %q, want %q", got, home)
	}

	const count = Limit + 1
	paths := make([]string, count)
	start := time.Date(2026, 3, 5, 9, 0, 0, 0, time.UTC)
	for i := 0; i < count; i++ {
		paths[i] = filepath.Join(home, fmt.Sprintf("doc-%02d.doci", i))
		if err := os.WriteFile(paths[i], []byte("x"), 0o644); err != nil {
			t.Fatalf("write %d: %v", i, err)
		}
		if err := s.AddRecent(paths[i], fmt.Sprintf("doc-%02d", i), start.Add(time.Duration(i)*time.Minute)); err != nil {
			t.Fatalf("add %d: %v", i, err)
		}
	}

	list, err := s.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	if len(list) != Limit {
		t.Fatalf("len = %d, want %d", len(list), Limit)
	}
	if list[0].Path != paths[count-1] {
		t.Fatalf("newest = %q, want %q", list[0].Path, paths[count-1])
	}
	for _, one := range list {
		if one.Path == paths[0] {
			t.Fatalf("oldest row %q was not trimmed", paths[0])
		}
	}

	// Re-adding a path updates its title and time instead of adding a row.
	if err := s.AddRecent(paths[5], "doc-05 renamed", start.Add(time.Hour)); err != nil {
		t.Fatalf("re-add: %v", err)
	}
	list, err = s.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	if len(list) != Limit {
		t.Fatalf("len after re-add = %d, want %d", len(list), Limit)
	}
	if list[0].Path != paths[5] || list[0].Title != "doc-05 renamed" {
		t.Fatalf("head = %q/%q, want %q/%q", list[0].Path, list[0].Title, paths[5], "doc-05 renamed")
	}
	hits := 0
	for _, one := range list {
		if one.Path == paths[5] {
			hits++
		}
	}
	if hits != 1 {
		t.Fatalf("path %q appears %d times, want 1", paths[5], hits)
	}

	// A path that vanished from disk stays in the list, flagged as missing.
	if err := os.Remove(paths[3]); err != nil {
		t.Fatalf("remove: %v", err)
	}
	list, err = s.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	seen := false
	for _, one := range list {
		switch one.Path {
		case paths[3]:
			seen = true
			if !one.Missing {
				t.Fatalf("%q is gone but not flagged missing", one.Path)
			}
		default:
			if one.Missing {
				t.Fatalf("%q exists but is flagged missing", one.Path)
			}
		}
	}
	if !seen {
		t.Fatalf("%q was dropped instead of flagged", paths[3])
	}

	// The list holds absolute paths only.
	if err := s.AddRecent("a.doci", "a", start); err == nil {
		t.Fatalf("relative path was accepted")
	}

	// The list survives a restart: it is the disk database that holds it.
	reopened, err := Open(home)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	list, err = reopened.Recents()
	if err != nil {
		t.Fatalf("recents after reopen: %v", err)
	}
	if len(list) != Limit || list[0].Path != paths[5] {
		t.Fatalf("after reopen len = %d head = %q, want %d/%q", len(list), list[0].Path, Limit, paths[5])
	}

	// Forgetting a path removes it for good.
	if err := reopened.ForgetRecent(paths[5]); err != nil {
		t.Fatalf("forget: %v", err)
	}
	list, err = reopened.Recents()
	if err != nil {
		t.Fatalf("recents after forget: %v", err)
	}
	for _, one := range list {
		if one.Path == paths[5] {
			t.Fatalf("%q was not forgotten", paths[5])
		}
	}
}

// TestReadOnlyOpensMemory proves the fallback mode works without a directory.
func TestReadOnlyOpensMemory(t *testing.T) {
	s, err := Open("")
	if err != nil {
		t.Fatalf("open memory: %v", err)
	}
	defer s.Close()
	if got := s.Home(); got != "" {
		t.Fatalf("home = %q, want empty", got)
	}
	list, err := s.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("len = %d, want 0", len(list))
	}
}

// TestSchemaTables covers the metadata tables, single connection and WAL mode
// of spec 6.6 and design 2.3.3.
func TestSchemaTables(t *testing.T) {
	home := t.TempDir()
	s, err := Open(home)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer s.Close()
	if got := s.db.Stats().MaxOpenConnections; got != 1 {
		t.Fatalf("MaxOpenConnections = %d, want 1", got)
	}
	var mode string
	if err := s.db.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || !strings.EqualFold(mode, "wal") {
		t.Fatalf("journal_mode = %q err = %v, want wal", mode, err)
	}
	for _, table := range []string{"schema_version", "recents", "draft", "settings", "window_state"} {
		var name string
		err := s.db.QueryRow("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", table).Scan(&name)
		if err != nil || name != table {
			t.Fatalf("table %s missing: name=%q err=%v", table, name, err)
		}
	}
	columns := []string{"id", "x", "y", "w", "h", "zoomed", "sidebar_w"}
	rows, err := s.db.Query("PRAGMA table_info(window_state)")
	if err != nil {
		t.Fatalf("window_state columns: %v", err)
	}
	defer rows.Close()
	got := map[string]bool{}
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			t.Fatalf("scan column: %v", err)
		}
		got[name] = true
	}
	for _, column := range columns {
		if !got[column] {
			t.Fatalf("window_state missing column %s (have %v)", column, got)
		}
	}
}

// TestSchemaTooNewKeepsDeleteModeFile covers a database written by a newer
// build before this build ever switched it to WAL: refusing it must not flip
// the journal mode or touch any byte.
func TestSchemaTooNewKeepsDeleteModeFile(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, FileName)
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("raw open: %v", err)
	}
	if _, err := raw.Exec("CREATE TABLE schema_version (version INTEGER NOT NULL)"); err != nil {
		t.Fatalf("create schema_version: %v", err)
	}
	if _, err := raw.Exec("INSERT INTO schema_version (version) VALUES (?)", Schema+7); err != nil {
		t.Fatalf("write newer version: %v", err)
	}
	if _, err := raw.Exec("CREATE TABLE future_data (body TEXT NOT NULL)"); err != nil {
		t.Fatalf("create future table: %v", err)
	}
	if _, err := raw.Exec("INSERT INTO future_data (body) VALUES ('keep')"); err != nil {
		t.Fatalf("write future row: %v", err)
	}
	raw.Close()
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read before: %v", err)
	}
	again, err := Open(home)
	if !errors.Is(err, ErrSchemaTooNew) {
		if again != nil {
			again.Close()
		}
		t.Fatalf("open newer schema = %v, want ErrSchemaTooNew", err)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read after: %v", err)
	}
	if !bytes.Equal(before, after) {
		t.Fatalf("newer database was modified instead of kept untouched")
	}
}

// TestSchemaTooNewKeepsFile covers design 2.3.3: a database written by a newer
// build is refused with ErrSchemaTooNew and its bytes stay untouched.
func TestSchemaTooNewKeepsFile(t *testing.T) {
	home := t.TempDir()
	s, err := Open(home)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	s.Close()
	path := filepath.Join(home, FileName)
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("raw open: %v", err)
	}
	if _, err := raw.Exec("UPDATE schema_version SET version = ?", Schema+1); err != nil {
		t.Fatalf("bump schema: %v", err)
	}
	raw.Close()
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read before: %v", err)
	}
	again, err := Open(home)
	if !errors.Is(err, ErrSchemaTooNew) {
		if again != nil {
			again.Close()
		}
		t.Fatalf("open newer schema = %v, want ErrSchemaTooNew", err)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read after: %v", err)
	}
	if !bytes.Equal(before, after) {
		t.Fatalf("database file changed after refusing a newer schema")
	}
}
