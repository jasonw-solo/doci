package store

import (
	"path/filepath"
	"testing"
	"time"
)

// TestDraft covers spec 6.6.5: a draft round-trips, one row per key, and drafts
// older than seven days are cleaned while newer ones stay.
func TestDraft(t *testing.T) {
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
	now := time.Date(2026, 3, 5, 9, 0, 0, 0, time.UTC)
	key := filepath.Join(home, "a.doci")

	if _, found, err := s.Draft(key); err != nil || found {
		t.Fatalf("empty store: found = %v err = %v, want false/nil", found, err)
	}

	if err := s.SaveDraft(key, "第一版\n", "a", now); err != nil {
		t.Fatalf("save draft: %v", err)
	}
	got, found, err := s.Draft(key)
	if err != nil || !found {
		t.Fatalf("read draft: found = %v err = %v", found, err)
	}
	if got.Source != "第一版\n" || got.Title != "a" || got.SavedAt != now.UnixMilli() {
		t.Fatalf("draft = %+v, want source/title/time of the first save", got)
	}

	// A second save for the same key replaces the row instead of adding one.
	if err := s.SaveDraft(key, "第二版\n", "a-b", now.Add(time.Minute)); err != nil {
		t.Fatalf("resave draft: %v", err)
	}
	got, found, err = s.Draft(key)
	if err != nil || !found || got.Source != "第二版\n" || got.Title != "a-b" {
		t.Fatalf("after resave: found = %v draft = %+v err = %v", found, got, err)
	}

	// Seven days is the cutoff: an eight-day-old draft goes, a three-day-old one
	// stays.
	old := filepath.Join(home, "old.doci")
	fresh := filepath.Join(home, "fresh.doci")
	if err := s.SaveDraft(old, "旧\n", "old", now.Add(-8*24*time.Hour)); err != nil {
		t.Fatalf("save old draft: %v", err)
	}
	if err := s.SaveDraft(fresh, "新\n", "fresh", now.Add(-3*24*time.Hour)); err != nil {
		t.Fatalf("save fresh draft: %v", err)
	}
	removed, err := s.CleanDrafts(now)
	if err != nil {
		t.Fatalf("clean drafts: %v", err)
	}
	if removed != 1 {
		t.Fatalf("removed = %d, want 1", removed)
	}
	if _, found, err := s.Draft(old); err != nil || found {
		t.Fatalf("old draft survived: found = %v err = %v", found, err)
	}
	if _, found, err := s.Draft(fresh); err != nil || !found {
		t.Fatalf("fresh draft was cleaned: found = %v err = %v", found, err)
	}

	// The draft survives a restart: it lives in the disk database.
	reopened, err := Open(home)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	if _, found, err := reopened.Draft(key); err != nil || !found {
		t.Fatalf("draft lost on reopen: found = %v err = %v", found, err)
	}

	// Dropping is what a successful save does.
	if err := reopened.DropDraft(key); err != nil {
		t.Fatalf("drop draft: %v", err)
	}
	if _, found, err := reopened.Draft(key); err != nil || found {
		t.Fatalf("dropped draft came back: found = %v err = %v", found, err)
	}

	// A key is required: an empty one is a caller bug, not a document.
	if err := reopened.SaveDraft("", "x", "x", now); err == nil {
		t.Fatalf("empty key was accepted")
	}
}
