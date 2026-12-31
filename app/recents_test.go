package app

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/jasonw-solo/doci/internal/store"
)

// TestSaveRemembersRecent covers spec 6.6.3 from the service side: a saved
// document enters the list, and a save-as renaming it moves the new name to the
// head (R-5.1.11).
func TestSaveRemembersRecent(t *testing.T) {
	home := t.TempDir()
	meta, err := store.Open(home)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer meta.Close()

	svc := NewDocService("doci test")
	svc.Recents = meta
	svc.Session.SetSource("正文\n")

	first := filepath.Join(home, "a.doci")
	if reply := svc.SaveAs(SaveAsArg{Path: first}); !reply.OK {
		t.Fatalf("save as a: %s %s", reply.Code, reply.Detail)
	}
	list, err := meta.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	if len(list) != 1 || list[0].Title != "a" || list[0].Path != first {
		t.Fatalf("recents after first save = %+v", list)
	}

	second := filepath.Join(home, "b.doci")
	if reply := svc.SaveAs(SaveAsArg{Path: second}); !reply.OK {
		t.Fatalf("save as b: %s %s", reply.Code, reply.Detail)
	}
	list, err = meta.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	if len(list) != 2 || list[0].Title != "b" || list[0].Path != second {
		t.Fatalf("recents after rename = %+v", list)
	}
}

// TestOpenFailureForgetsRecent covers the other half of the acceptance: a path
// the open call cannot read leaves the list instead of staying as a dead row.
func TestOpenFailureForgetsRecent(t *testing.T) {
	home := t.TempDir()
	meta, err := store.Open(home)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer meta.Close()

	gone := filepath.Join(home, "gone.doci")
	if err := meta.AddRecent(gone, "gone", time.Now()); err != nil {
		t.Fatalf("add recent: %v", err)
	}

	svc := NewDocService("doci test")
	svc.Recents = meta
	if reply := svc.Open(OpenArg{Path: gone}); reply.OK {
		t.Fatalf("opening a missing file succeeded")
	}
	list, err := meta.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("recents after failed open = %+v, want empty", list)
	}
}
