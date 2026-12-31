package store

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// settingVersionKey is the row that carries the settings schema version
// (spec 4.5.5, design 2.3.3).
const settingVersionKey = "settings_version"

// settingKeys is the whitelist of design 2.3.3: only these keys may be stored
// in the settings table; anything else is E_BAD_ARG.
var settingKeys = map[string]bool{
	"skin":            true,
	"follow_system":   true,
	"width_mode":      true,
	"custom_width":    true,
	"sidebar_visible": true,
	"view":            true,
	settingVersionKey: true,
}

// ValidSettingKey reports whether key is in the settings whitelist.
func ValidSettingKey(key string) bool {
	return settingKeys[key]
}

// badSettingKey builds the E_BAD_ARG returned for a key outside the whitelist.
func badSettingKey(key string) error {
	return &docfile.Error{Code: docfile.CodeBadArg, Detail: "store: setting key not allowed: " + key}
}

// Setting returns the stored value of key. A missing key reports an empty
// string, which callers treat as "use the default" (design 2.4.6). A settings
// version newer than this build answers empty so the page starts on defaults.
func (s *Store) Setting(key string) (string, error) {
	if !ValidSettingKey(key) {
		return "", badSettingKey(key)
	}
	if s.settingsNewer {
		return "", nil
	}
	var value string
	err := s.db.QueryRow("SELECT value FROM settings WHERE key = ?", key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("store: setting %q: %w", key, err)
	}
	return value, nil
}

// PutSetting writes one key; an empty value removes the row so the next read
// falls back to the default. A key outside the whitelist is E_BAD_ARG and a
// newer settings version is ErrSettingsTooNew, leaving the rows untouched.
func (s *Store) PutSetting(key, value string) error {
	if !ValidSettingKey(key) {
		return badSettingKey(key)
	}
	if s.settingsNewer {
		return ErrSettingsTooNew
	}
	if value == "" {
		if _, err := s.db.Exec("DELETE FROM settings WHERE key = ?", key); err != nil {
			return fmt.Errorf("store: drop setting %q: %w", key, err)
		}
		return nil
	}
	_, err := s.db.Exec(
		`INSERT INTO settings (key, value) VALUES (?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	if err != nil {
		return fmt.Errorf("store: put setting %q: %w", key, err)
	}
	return nil
}
