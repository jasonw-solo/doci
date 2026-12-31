package store

import (
	"errors"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// TestSetting covers spec R-5.6.7: a skin preference round-trips, a second
// write replaces the row, and an empty value removes it again.
func TestSetting(t *testing.T) {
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

	if value, err := s.Setting("skin"); err != nil || value != "" {
		t.Fatalf("empty store: value = %q err = %v, want \"\"/nil", value, err)
	}
	if err := s.PutSetting("skin", "win11-dark"); err != nil {
		t.Fatalf("put: %v", err)
	}
	if value, err := s.Setting("skin"); err != nil || value != "win11-dark" {
		t.Fatalf("read back: value = %q err = %v, want win11-dark", value, err)
	}
	// The second write replaces the row instead of failing on the primary key.
	if err := s.PutSetting("skin", "carbon"); err != nil {
		t.Fatalf("put again: %v", err)
	}
	if value, _ := s.Setting("skin"); value != "carbon" {
		t.Fatalf("after second put: value = %q, want carbon", value)
	}
	// An empty value drops the row, so the caller's next read falls back.
	if err := s.PutSetting("skin", ""); err != nil {
		t.Fatalf("clear: %v", err)
	}
	if value, err := s.Setting("skin"); err != nil || value != "" {
		t.Fatalf("after clear: value = %q err = %v, want \"\"/nil", value, err)
	}
}

// TestSettingWhitelist covers design 2.3.3: only the listed keys may be
// written; any other key is E_BAD_ARG on both read and write.
func TestSettingWhitelist(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { s.Close() })

	for _, key := range []string{"skin", "follow_system", "width_mode", "custom_width",
		"sidebar_visible", "view", "settings_version"} {
		if !ValidSettingKey(key) {
			t.Fatalf("%q should be whitelisted", key)
		}
	}
	if err := s.PutSetting("password", "x"); docfile.CodeOf(err) != docfile.CodeBadArg {
		t.Fatalf("put unknown key = %v, want E_BAD_ARG", err)
	}
	if _, err := s.Setting("password"); docfile.CodeOf(err) != docfile.CodeBadArg {
		t.Fatalf("get unknown key = %v, want E_BAD_ARG", err)
	}
	if err := s.PutSetting("width_mode", "standard"); err != nil {
		t.Fatalf("put width_mode: %v", err)
	}
}

// TestSettingsVersionNewer covers spec 4.5.5: a fresh database records this
// build's settings version, and a higher stored version answers defaults and
// refuses writes without touching the rows.
func TestSettingsVersionNewer(t *testing.T) {
	home := t.TempDir()
	s, err := Open(home)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	version, err := s.Setting("settings_version")
	if err != nil || version != "1" {
		t.Fatalf("fresh settings_version = %q err = %v, want \"1\"", version, err)
	}
	if err := s.PutSetting("skin", "carbon"); err != nil {
		t.Fatalf("put skin: %v", err)
	}
	if _, err := s.db.Exec("UPDATE settings SET value = '99' WHERE key = 'settings_version'"); err != nil {
		t.Fatalf("bump settings version: %v", err)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	reopened, err := Open(home)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	if !reopened.SettingsNewer() {
		t.Fatalf("SettingsNewer = false, want true for version 99")
	}
	if value, err := reopened.Setting("skin"); err != nil || value != "" {
		t.Fatalf("skin with newer settings = %q err = %v, want default", value, err)
	}
	if err := reopened.PutSetting("skin", "carbon"); !errors.Is(err, ErrSettingsTooNew) {
		t.Fatalf("put with newer settings = %v, want ErrSettingsTooNew", err)
	}
	var raw string
	if err := reopened.db.QueryRow("SELECT value FROM settings WHERE key = 'skin'").Scan(&raw); err != nil || raw != "carbon" {
		t.Fatalf("stored skin = %q err = %v, want carbon untouched", raw, err)
	}
}
