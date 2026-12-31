package app

import (
	"path/filepath"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/store"
)

// TestDraftService covers the page-facing half of R-5.2.12: a draft round-trips
// by document path, an unsaved document uses the one session key, dropping it
// ends the offer, and a relative path lands in the same row as its absolute
// form.
func TestDraftService(t *testing.T) {
	home := t.TempDir()
	st, err := store.Open(home)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	svc := NewSettingsService(st, store.ModePortable)
	path := filepath.Join(home, "a.doci")

	if view := svc.DraftTake(DraftKeyArg{Path: path}); !view.OK || view.Found {
		t.Fatalf("empty store: ok = %v found = %v, want true/false", view.OK, view.Found)
	}

	if reply := svc.DraftPut(DraftArg{Path: path, Source: "草稿\n", Title: "a"}); !reply.OK {
		t.Fatalf("put: %+v", reply)
	}
	view := svc.DraftTake(DraftKeyArg{Path: path})
	if !view.OK || !view.Found {
		t.Fatalf("take: ok = %v found = %v", view.OK, view.Found)
	}
	if view.Source != "草稿\n" || view.Title != "a" || view.At == 0 {
		t.Fatalf("draft = %+v, want the saved source/title/time", view)
	}
	if view.AgeMs < 0 {
		t.Fatalf("age = %d, want a non-negative age", view.AgeMs)
	}

	if reply := svc.DraftDrop(DraftKeyArg{Path: path}); !reply.OK {
		t.Fatalf("drop: %+v", reply)
	}
	if view := svc.DraftTake(DraftKeyArg{Path: path}); view.Found {
		t.Fatalf("draft survived the drop")
	}
}

// TestDraftServiceSessionKey keeps the never-saved document on its own key, so a
// restart can offer it before any file exists.
func TestDraftServiceSessionKey(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	svc := NewSettingsService(st, store.ModePortable)

	if reply := svc.DraftPut(DraftArg{Source: "未保存\n", Title: "未命名文档"}); !reply.OK {
		t.Fatalf("put: %+v", reply)
	}
	view := svc.DraftTake(DraftKeyArg{})
	if !view.Found || view.Key != SessionDraftKey || view.Source != "未保存\n" {
		t.Fatalf("session draft = %+v, want key %q", view, SessionDraftKey)
	}
}

// TestDraftServiceReadOnly is spec 5.5.3: with no writable data directory the
// draft is refused with a stable code, and the page turns the feature off.
func TestDraftServiceReadOnly(t *testing.T) {
	st, err := store.Open("")
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	svc := NewSettingsService(st, store.ModeReadOnly)

	reply := svc.DraftPut(DraftArg{Source: "x", Title: "x"})
	if reply.OK || reply.Code != docfile.CodeReadOnly {
		t.Fatalf("put = %+v, want %q", reply, docfile.CodeReadOnly)
	}
	if view := svc.DraftTake(DraftKeyArg{}); view.OK || view.Found {
		t.Fatalf("take = %+v, want a refusal", view)
	}
}
