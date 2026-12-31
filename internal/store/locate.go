// Package store keeps the app-level metadata in one SQLite file (spec 6.6):
// recents today, settings and crash drafts next. Documents and attachment bytes
// never come here (spec 6.3, R-5.1.13).
package store

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// portableFlag marks a data directory this build created next to the exe.
const portableFlag = "portable.flag"

// lastModeFile records the mode of the previous run (design 2.3.3 step 5).
const lastModeFile = "last_mode"

// Mode says where the data directory came from (spec 6.6.7).
type Mode string

const (
	// ModeOverride is a -data-dir value; it only lasts for this run.
	ModeOverride Mode = "override"
	// ModePortable is <exe>/data, marked by portable.flag.
	ModePortable Mode = "portable"
	// ModeFallback is %APPDATA%\doci.
	ModeFallback Mode = "fallback"
	// ModeReadOnly keeps metadata in memory: neither location was writable.
	ModeReadOnly Mode = "readonly"
)

// Home is the resolved data directory, the mode it came from and what the
// resolution tried, which the settings page shows (spec 6.6.7e).
type Home struct {
	Path     string
	Mode     Mode
	Writable bool
	// Attempts lists each candidate and its outcome, e.g.
	// "portable: C:\x\data (denied)".
	Attempts []string
	// PrevMode is the mode recorded by an earlier run; ModeChanged is true
	// when this run picked a different one (spec 6.6.7c).
	PrevMode    Mode
	ModeChanged bool
}

// Locate resolves the data directory in the fixed order of spec 6.6.7: the
// -data-dir override, <exe>/data, %APPDATA%\doci, then read-only memory.
func Locate(override, version string) Home {
	portable, _ := portableDir()
	fallback, _ := fallbackDir()
	return Resolve(portable, fallback, override, version)
}

// Resolve is Locate with both candidate directories supplied by the caller,
// so the order, the fallback and the mode-change notice can be tested without
// a real install location. portable is <exe>\data, fallback is %APPDATA%\doci.
func Resolve(portable, fallback, override, version string) Home {
	if override != "" {
		if ensureWritable(override) {
			return Home{
				Path: override, Mode: ModeOverride, Writable: true,
				Attempts: []string{fmt.Sprintf("override: %s (ok)", override)},
			}
		}
		return Home{
			Mode:     ModeReadOnly,
			Attempts: []string{fmt.Sprintf("override: %s (denied)", override)},
		}
	}
	attempts := make([]string, 0, 2)
	if portable != "" && ensureWritable(portable) {
		attempts = append(attempts, fmt.Sprintf("portable: %s (ok)", portable))
		prev := readLastMode(portable, fallback)
		writeFlag(portable, version)
		writeLastMode(portable, ModePortable)
		writeFallbackMode(fallback, ModePortable)
		return Home{
			Path: portable, Mode: ModePortable, Writable: true, Attempts: attempts,
			PrevMode: prev, ModeChanged: prev != "" && prev != ModePortable,
		}
	}
	attempts = append(attempts, fmt.Sprintf("portable: %s (denied)", portable))
	if fallback != "" && ensureWritable(fallback) {
		attempts = append(attempts, fmt.Sprintf("fallback: %s (ok)", fallback))
		prev := readLastMode(portable, fallback)
		writeLastMode(fallback, ModeFallback)
		return Home{
			Path: fallback, Mode: ModeFallback, Writable: true, Attempts: attempts,
			PrevMode: prev, ModeChanged: prev != "" && prev != ModeFallback,
		}
	}
	attempts = append(attempts, fmt.Sprintf("fallback: %s (denied)", fallback))
	prev := readLastMode(portable, fallback)
	return Home{
		Mode: ModeReadOnly, Attempts: attempts,
		PrevMode: prev, ModeChanged: prev != "",
	}
}

// readLastMode returns the mode an earlier run recorded: the last_mode file in
// the fallback directory wins, then a portable.flag next to the exe means the
// previous run was portable.
func readLastMode(portable, fallback string) Mode {
	if fallback != "" {
		if data, err := os.ReadFile(filepath.Join(fallback, lastModeFile)); err == nil {
			switch m := Mode(strings.TrimSpace(string(data))); m {
			case ModePortable, ModeFallback:
				return m
			}
		}
	}
	if portable != "" {
		if _, err := os.Stat(filepath.Join(portable, portableFlag)); err == nil {
			return ModePortable
		}
	}
	return ""
}

// writeLastMode records the mode of this run in dir; it leaves an identical
// file untouched and ignores a directory it cannot write.
func writeLastMode(dir string, mode Mode) {
	path := filepath.Join(dir, lastModeFile)
	if data, err := os.ReadFile(path); err == nil && strings.TrimSpace(string(data)) == string(mode) {
		return
	}
	os.WriteFile(path, []byte(string(mode)+"\n"), 0o644)
}

// writeFallbackMode keeps the fallback directory's last_mode current while it
// already exists, so switching between portable and fallback is noticed; it
// never creates %APPDATA%\doci on a portable run (spec 6.6.7c: no mixing).
func writeFallbackMode(fallback string, mode Mode) {
	if fallback == "" {
		return
	}
	if info, err := os.Stat(fallback); err != nil || !info.IsDir() {
		return
	}
	writeLastMode(fallback, mode)
}

// portableDir is the data folder next to the exe.
func portableDir() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(exe), "data"), nil
}

// fallbackDir is %APPDATA%\doci on Windows.
func fallbackDir() (string, error) {
	appData, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(appData, "doci"), nil
}

// ensureWritable creates dir when it is missing and proves it takes a write. A
// directory this call created is removed again when the probe fails, so a
// protected install location keeps no empty data folder (spec 6.6.7b).
func ensureWritable(dir string) bool {
	_, statErr := os.Stat(dir)
	created := errors.Is(statErr, fs.ErrNotExist)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return false
	}
	probe := filepath.Join(dir, ".write-probe")
	if err := os.WriteFile(probe, []byte("doci"), 0o644); err != nil {
		if created {
			os.Remove(dir)
		}
		return false
	}
	os.Remove(probe)
	return true
}

// writeFlag records the portable marker once, with the time and version that
// created it (design 2.3.3).
func writeFlag(dir, version string) {
	path := filepath.Join(dir, portableFlag)
	if _, err := os.Stat(path); err == nil {
		return
	}
	stamp := fmt.Sprintf("created=%s\nversion=%s\n", time.Now().Format(time.RFC3339), version)
	os.WriteFile(path, []byte(stamp), 0o644)
}
