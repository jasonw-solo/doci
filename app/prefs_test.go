package app

import (
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/store"
	"github.com/jasonw-solo/doci/internal/theme"
)

// TestPrefsService covers spec R-5.6.2 and R-5.6.7: a fresh profile follows the
// system, a chosen skin round-trips, an unknown id falls back to win11-light,
// and a read-only data directory refuses the write but still answers reads.
func TestPrefsService(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	svc := NewSettingsService(st, store.ModePortable)

	view := svc.PrefsGet()
	if !view.OK || view.Skin != theme.Default || !view.FollowSystem {
		t.Fatalf("fresh profile: %+v, want %s following the system",
			view, theme.Default)
	}

	if reply := svc.PrefsSet(PrefsArg{Skin: "carbon"}); !reply.OK {
		t.Fatalf("set carbon: %+v", reply)
	}
	view = svc.PrefsGet()
	if !view.OK || view.Skin != "carbon" || view.FollowSystem {
		t.Fatalf("after locking carbon: %+v, want carbon without follow_system", view)
	}

	// A damaged or outdated skin id must land on the fallback, not on the page.
	if reply := svc.PrefsSet(PrefsArg{Skin: "solarized", FollowSystem: true}); !reply.OK {
		t.Fatalf("set unknown: %+v", reply)
	}
	view = svc.PrefsGet()
	if view.Skin != theme.Default || !view.FollowSystem {
		t.Fatalf("unknown id: %+v, want %s following the system", view, theme.Default)
	}

	ro := NewSettingsService(st, store.ModeReadOnly)
	if reply := ro.PrefsSet(PrefsArg{Skin: "fluent2"}); reply.OK || reply.Code != docfile.CodeReadOnly {
		t.Fatalf("read-only set = %+v, want %s", reply, docfile.CodeReadOnly)
	}
	if view := ro.PrefsGet(); !view.OK || view.Skin != theme.Default {
		t.Fatalf("read-only get = %+v, want the stored value", view)
	}
}
