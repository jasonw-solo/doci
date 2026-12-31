package store

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// FileName is the metadata database inside the data directory (design 2.3.3).
const FileName = "doci.db"

// Limit is how many documents the recent list keeps (spec 6.6.3).
const Limit = 12

// Schema is the DDL version this build writes.
const Schema = 1

// SettingsVersion is the settings schema version this build writes and reads
// (spec 4.5.5, design 2.3.3): a higher stored version keeps the old rows and
// starts on defaults with a notice.
const SettingsVersion = 1

// ErrSchemaTooNew is returned by Open when the database was written by a newer
// build; the caller then runs on defaults and keeps the file untouched.
var ErrSchemaTooNew = errors.New("store: metadata schema is newer than this build")

// ErrSettingsTooNew is returned by PutSetting when the stored settings version
// is higher than this build understands; the old settings stay untouched.
var ErrSettingsTooNew = errors.New("store: settings version is newer than this build")

// Store is the single writer of the metadata database (spec 6.6.9).
type Store struct {
	db            *sql.DB
	home          string
	settingsNewer bool
}

// Recent is one document of the recently opened list (spec 6.6.3).
type Recent struct {
	Path     string `json:"path"`
	Title    string `json:"title"`
	OpenedAt int64  `json:"openedAt"`
	Missing  bool   `json:"missing"`
}

// schema is applied one statement at a time so a broken table does not hide the
// statements after it.
var schema = []string{
	`CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS recents (
		path TEXT PRIMARY KEY,
		title TEXT NOT NULL,
		opened_at INTEGER NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS recents_opened_at ON recents (opened_at DESC)`,
	`CREATE TABLE IF NOT EXISTS draft (
		key TEXT PRIMARY KEY,
		source TEXT NOT NULL,
		title TEXT NOT NULL,
		saved_at INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS settings (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS window_state (
		id INTEGER PRIMARY KEY CHECK(id = 1),
		x INTEGER NOT NULL,
		y INTEGER NOT NULL,
		w INTEGER NOT NULL,
		h INTEGER NOT NULL,
		zoomed INTEGER NOT NULL,
		sidebar_w INTEGER NOT NULL
	)`,
}

// Open opens doci.db inside home, creating the schema when needed. An empty
// home opens an in-memory database, which is what ModeReadOnly uses.
func Open(home string) (*Store, error) {
	dsn := filepath.Join(home, FileName)
	if home == "" {
		dsn = ":memory:"
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("store: open %s: %w", dsn, err)
	}
	// One connection: SQLite metadata is small and WAL with a single writer is
	// what spec 6.6.9 asks for.
	db.SetMaxOpenConns(1)
	if home != "" {
		// Check the version before touching the file: a database written by a
		// newer build must stay byte-for-byte untouched, including its journal
		// mode (design 2.3.3).
		version, found, err := readVersion(db)
		if err != nil {
			db.Close()
			return nil, err
		}
		if found && version > Schema {
			db.Close()
			return nil, ErrSchemaTooNew
		}
		// WAL needs a writable directory; a read-only medium falls back to the
		// rollback journal.
		if _, err := db.Exec("PRAGMA journal_mode=WAL"); err != nil {
			db.Exec("PRAGMA journal_mode=DELETE")
		}
	}
	db.Exec("PRAGMA busy_timeout=3000")
	settingsNewer, err := prepare(db)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db, home: home, settingsNewer: settingsNewer}, nil
}

// prepare applies the schema and checks its version; it also reports whether
// the stored settings version is newer than this build.
func prepare(db *sql.DB) (bool, error) {
	version, found, err := readVersion(db)
	if err != nil {
		return false, err
	}
	if found && version > Schema {
		return false, ErrSchemaTooNew
	}
	for _, stmt := range schema {
		if _, err := db.Exec(stmt); err != nil {
			return false, fmt.Errorf("store: schema: %w", err)
		}
	}
	if !found {
		if _, err := db.Exec("INSERT INTO schema_version (version) VALUES (?)", Schema); err != nil {
			return false, fmt.Errorf("store: schema version: %w", err)
		}
	}
	settingsNewer, err := prepareSettingsVersion(db)
	if err != nil {
		return false, err
	}
	return settingsNewer, nil
}

// prepareSettingsVersion writes this build's settings version on a fresh or
// older row. A higher stored version is left untouched and reported so the
// caller keeps defaults (spec 4.5.5).
func prepareSettingsVersion(db *sql.DB) (bool, error) {
	var raw string
	err := db.QueryRow("SELECT value FROM settings WHERE key = ?", settingVersionKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		if _, err := db.Exec("INSERT INTO settings (key, value) VALUES (?, ?)",
			settingVersionKey, fmt.Sprint(SettingsVersion)); err != nil {
			return false, fmt.Errorf("store: settings version: %w", err)
		}
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("store: read settings version: %w", err)
	}
	stored, convErr := strconv.Atoi(strings.TrimSpace(raw))
	if convErr != nil {
		// A damaged version row is treated like a missing one.
		if _, err := db.Exec("UPDATE settings SET value = ? WHERE key = ?",
			fmt.Sprint(SettingsVersion), settingVersionKey); err != nil {
			return false, fmt.Errorf("store: settings version: %w", err)
		}
		return false, nil
	}
	if stored > SettingsVersion {
		return true, nil
	}
	if stored < SettingsVersion {
		if _, err := db.Exec("UPDATE settings SET value = ? WHERE key = ?",
			fmt.Sprint(SettingsVersion), settingVersionKey); err != nil {
			return false, fmt.Errorf("store: settings version: %w", err)
		}
	}
	return false, nil
}

// SettingsNewer reports whether the database holds a settings version this
// build does not understand; reads then answer defaults and writes are refused.
func (s *Store) SettingsNewer() bool {
	return s.settingsNewer
}

// readVersion reports the stored schema version, which may be missing in a
// database this build creates.
func readVersion(db *sql.DB) (int, bool, error) {
	var version int
	err := db.QueryRow("SELECT version FROM schema_version LIMIT 1").Scan(&version)
	if errors.Is(err, sql.ErrNoRows) || isMissingTable(err) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, fmt.Errorf("store: read schema version: %w", err)
	}
	return version, true, nil
}

// isMissingTable reports the "no such table" failure of a first run.
func isMissingTable(err error) bool {
	return err != nil && strings.Contains(err.Error(), "no such table")
}

// Close closes the database.
func (s *Store) Close() error {
	return s.db.Close()
}

// Home reports the directory the database lives in; it is empty for the
// in-memory store of ModeReadOnly.
func (s *Store) Home() string {
	return s.home
}

// AddRecent records path as opened at now, replacing any earlier row for the
// same path, and drops the oldest rows beyond Limit. The path must be absolute
// so the list can never hold a relative entry (spec 6.6.3).
func (s *Store) AddRecent(path, title string, now time.Time) error {
	if path == "" {
		return nil
	}
	if !filepath.IsAbs(path) {
		return fmt.Errorf("store: recent path must be absolute: %q", path)
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: add recent: %w", err)
	}
	defer tx.Rollback()
	_, err = tx.Exec(`INSERT INTO recents (path, title, opened_at) VALUES (?, ?, ?)
		ON CONFLICT(path) DO UPDATE SET title = excluded.title, opened_at = excluded.opened_at`,
		path, title, now.UnixMilli())
	if err != nil {
		return fmt.Errorf("store: add recent: %w", err)
	}
	_, err = tx.Exec(`DELETE FROM recents WHERE path NOT IN (
		SELECT path FROM recents ORDER BY opened_at DESC, path LIMIT ?)`, Limit)
	if err != nil {
		return fmt.Errorf("store: trim recents: %w", err)
	}
	return tx.Commit()
}

// Recents returns up to Limit rows, newest first, marking rows whose file is
// gone instead of dropping them: the page decides when to forget a path.
func (s *Store) Recents() ([]Recent, error) {
	rows, err := s.db.Query(`SELECT path, title, opened_at FROM recents
		ORDER BY opened_at DESC, path LIMIT ?`, Limit)
	if err != nil {
		return nil, fmt.Errorf("store: read recents: %w", err)
	}
	defer rows.Close()
	list := make([]Recent, 0, Limit)
	for rows.Next() {
		var one Recent
		if err := rows.Scan(&one.Path, &one.Title, &one.OpenedAt); err != nil {
			return nil, fmt.Errorf("store: scan recent: %w", err)
		}
		if _, err := os.Stat(one.Path); errors.Is(err, fs.ErrNotExist) {
			one.Missing = true
		}
		list = append(list, one)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: read recents: %w", err)
	}
	return list, nil
}

// ForgetRecent removes path from the list, which the page does after an open
// fails.
func (s *Store) ForgetRecent(path string) error {
	if _, err := s.db.Exec("DELETE FROM recents WHERE path = ?", path); err != nil {
		return fmt.Errorf("store: forget recent: %w", err)
	}
	return nil
}
