package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// makeBlocked turns path into a regular file so a directory can never be
// created there: the portable way to simulate a read-only install location
// without depending on the test user's ACLs.
func makeBlocked(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir parent: %v", err)
	}
	if err := os.WriteFile(path, []byte("blocked"), 0o644); err != nil {
		t.Fatalf("block path %s: %v", path, err)
	}
}

// blockWrites puts a directory at the probe path of dir: the write probe
// fails while the directory and its marker files stay readable.
func blockWrites(t *testing.T, dir string) {
	t.Helper()
	if err := os.Mkdir(filepath.Join(dir, ".write-probe"), 0o755); err != nil {
		t.Fatalf("block probe: %v", err)
	}
}

func TestLocatePortableWritable(t *testing.T) {
	root := t.TempDir()
	portable := filepath.Join(root, "exe", "data")
	fallback := filepath.Join(root, "appdata", "doci")

	home := Resolve(portable, fallback, "", "1.0.0")
	if home.Mode != ModePortable || home.Path != portable || !home.Writable {
		t.Fatalf("want portable at %s, got %+v", portable, home)
	}
	if _, err := os.Stat(filepath.Join(portable, portableFlag)); err != nil {
		t.Fatalf("portable.flag missing: %v", err)
	}
	if _, err := os.Stat(fallback); !os.IsNotExist(err) {
		t.Fatalf("fallback directory must not be created on a portable run")
	}
	if len(home.Attempts) != 1 || !strings.Contains(home.Attempts[0], "portable: ") ||
		!strings.HasSuffix(home.Attempts[0], "(ok)") {
		t.Fatalf("attempts = %v", home.Attempts)
	}
	if home.ModeChanged || home.PrevMode != "" {
		t.Fatalf("first run must not report a mode change: %+v", home)
	}
}

func TestLocateFallbackWhenPortableBlocked(t *testing.T) {
	root := t.TempDir()
	portable := filepath.Join(root, "exe", "data")
	fallback := filepath.Join(root, "appdata", "doci")
	makeBlocked(t, portable)

	home := Resolve(portable, fallback, "", "1.0.0")
	if home.Mode != ModeFallback || home.Path != fallback || !home.Writable {
		t.Fatalf("want fallback at %s, got %+v", fallback, home)
	}
	// The blocked location keeps no data\ directory behind.
	if info, err := os.Stat(portable); err != nil || info.IsDir() {
		t.Fatalf("portable location must have no data directory, stat=%v", info)
	}
	if len(home.Attempts) != 2 ||
		!strings.HasSuffix(home.Attempts[0], "(denied)") ||
		!strings.HasSuffix(home.Attempts[1], "(ok)") {
		t.Fatalf("attempts = %v", home.Attempts)
	}
	if _, err := os.Stat(fallback); err != nil {
		t.Fatalf("fallback directory missing: %v", err)
	}
	if home.ModeChanged {
		t.Fatalf("first run on fallback must not report a mode change: %+v", home)
	}
}

func TestLocateReadOnlyWhenBothBlocked(t *testing.T) {
	root := t.TempDir()
	portable := filepath.Join(root, "exe", "data")
	fallback := filepath.Join(root, "appdata", "doci")
	makeBlocked(t, portable)
	makeBlocked(t, fallback)

	home := Resolve(portable, fallback, "", "1.0.0")
	if home.Mode != ModeReadOnly || home.Writable || home.Path != "" {
		t.Fatalf("want readonly, got %+v", home)
	}
	if len(home.Attempts) != 2 ||
		!strings.Contains(home.Attempts[0], portable) ||
		!strings.Contains(home.Attempts[1], fallback) ||
		!strings.HasSuffix(home.Attempts[0], "(denied)") ||
		!strings.HasSuffix(home.Attempts[1], "(denied)") {
		t.Fatalf("attempts = %v", home.Attempts)
	}
}

func TestLocateOverrideIsForThisRunOnly(t *testing.T) {
	root := t.TempDir()
	portable := filepath.Join(root, "exe", "data")
	fallback := filepath.Join(root, "appdata", "doci")
	override := filepath.Join(root, "chosen")

	home := Resolve(portable, fallback, override, "1.0.0")
	if home.Mode != ModeOverride || home.Path != override || !home.Writable {
		t.Fatalf("want override at %s, got %+v", override, home)
	}
	if len(home.Attempts) != 1 || !strings.Contains(home.Attempts[0], "override: ") {
		t.Fatalf("attempts = %v", home.Attempts)
	}
	for _, name := range []string{portableFlag, lastModeFile} {
		if _, err := os.Stat(filepath.Join(override, name)); !os.IsNotExist(err) {
			t.Fatalf("override run must not leave %s behind", name)
		}
	}
	if _, err := os.Stat(portable); !os.IsNotExist(err) {
		t.Fatalf("override run must not create the portable directory")
	}

	makeBlocked(t, filepath.Join(root, "blocked"))
	bad := Resolve(portable, fallback, filepath.Join(root, "blocked"), "1.0.0")
	if bad.Mode != ModeReadOnly || bad.Writable {
		t.Fatalf("blocked override must be readonly, got %+v", bad)
	}
}

func TestLocateModeChange(t *testing.T) {
	root := t.TempDir()
	portable := filepath.Join(root, "exe", "data")
	fallback := filepath.Join(root, "appdata", "doci")

	first := Resolve(portable, fallback, "", "1.0.0")
	if first.Mode != ModePortable || first.ModeChanged {
		t.Fatalf("first run: %+v", first)
	}
	// The portable directory becomes unwritable while its marker stays readable.
	blockWrites(t, portable)

	second := Resolve(portable, fallback, "", "1.0.0")
	if second.Mode != ModeFallback || !second.ModeChanged || second.PrevMode != ModePortable {
		t.Fatalf("portable -> fallback was not noticed: %+v", second)
	}
	if data, err := os.ReadFile(filepath.Join(fallback, lastModeFile)); err != nil ||
		strings.TrimSpace(string(data)) != string(ModeFallback) {
		t.Fatalf("fallback last_mode = %q, %v", data, err)
	}

	// Back to writable: the fallback's last_mode says the previous run was
	// fallback, so the return to portable is reported too.
	if err := os.Remove(filepath.Join(portable, ".write-probe")); err != nil {
		t.Fatalf("unblock portable: %v", err)
	}
	third := Resolve(portable, fallback, "", "1.0.0")
	if third.Mode != ModePortable || !third.ModeChanged || third.PrevMode != ModeFallback {
		t.Fatalf("fallback -> portable was not noticed: %+v", third)
	}

	fourth := Resolve(portable, fallback, "", "1.0.0")
	if fourth.Mode != ModePortable || fourth.ModeChanged || fourth.PrevMode != ModePortable {
		t.Fatalf("same mode twice must not report a change: %+v", fourth)
	}
}
