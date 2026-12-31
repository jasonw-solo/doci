package app

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/store"
)

// TestEventQueue covers the buffer between services and the page polling loop
// (design 2.2.2): a nil queue drops pushes safely, Drain always answers a
// non-nil slice so the JSON reply carries [], and one Drain empties the queue.
func TestEventQueue(t *testing.T) {
	var nilQ *EventQueue
	nilQ.Push(EventOpenRequest, OpenRequest{Path: "a.doci"})
	if got := nilQ.Drain(); got == nil || len(got) != 0 {
		t.Fatalf("nil queue Drain = %#v, want empty non-nil", got)
	}

	q := &EventQueue{}
	if got := q.Drain(); got == nil || len(got) != 0 {
		t.Fatalf("fresh queue Drain = %#v, want empty non-nil", got)
	}
	q.Push(EventOpenRequest, OpenRequest{Path: `C:\a.doci`})
	q.Push(EventCloseRequest, nil)
	got := q.Drain()
	if len(got) != 2 {
		t.Fatalf("Drain len = %d, want 2", len(got))
	}
	if got[0].Name != EventOpenRequest || got[1].Name != EventCloseRequest {
		t.Errorf("Drain names = %q, %q", got[0].Name, got[1].Name)
	}
	req, ok := got[0].Payload.(OpenRequest)
	if !ok || req.Path != `C:\a.doci` {
		t.Errorf("payload = %#v", got[0].Payload)
	}
	if again := q.Drain(); len(again) != 0 {
		t.Errorf("second Drain = %#v, want empty", again)
	}
}

// TestPollEvents covers AppService.PollEvents: queued events reach the page in
// order and an empty queue serialises as "events":[] rather than null.
func TestPollEvents(t *testing.T) {
	svc := &AppService{}
	empty := svc.PollEvents()
	if !empty.OK || empty.Events == nil || len(empty.Events) != 0 {
		t.Fatalf("empty poll = %+v", empty)
	}
	raw, err := json.Marshal(empty)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if !strings.Contains(string(raw), `"events":[]`) {
		t.Errorf("empty poll JSON = %s, want \"events\":[]", raw)
	}

	q := &EventQueue{}
	svc.Events = q
	q.Push(EventOpenRequest, OpenRequest{Path: `C:\b.doci`})
	q.Push(EventOpenProgress, OpenProgress{Stage: docfile.StageContent, Percent: 60, Bytes: 200 << 20})
	polled := svc.PollEvents()
	if !polled.OK || len(polled.Events) != 2 {
		t.Fatalf("poll = %+v, want 2 events", polled)
	}
	if polled.Events[0].Name != EventOpenRequest || polled.Events[1].Name != EventOpenProgress {
		t.Errorf("event names = %q, %q", polled.Events[0].Name, polled.Events[1].Name)
	}
	if again := svc.PollEvents(); len(again.Events) != 0 {
		t.Errorf("second poll = %+v, want empty", again)
	}
}

// TestSessionOpenBusyAndCancel covers the Loading state of R-5.5.9: a second
// open while one is running answers E_SESSION_BUSY, and a cancelled read drops
// half-loaded content and resets the session to the blank NoDoc state.
func TestSessionOpenBusyAndCancel(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "doc.doci")
	maker := blankSession()
	maker.SetSource("# 正文\n")
	if err := maker.SaveAs(path); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}

	s := blankSession()
	s.SetSource("保留\n")
	s.busy.Store(true)
	if err := s.Open(path); docfile.CodeOf(err) != docfile.CodeSessionBusy {
		t.Fatalf("busy Open code = %q, want %q", docfile.CodeOf(err), docfile.CodeSessionBusy)
	}
	s.busy.Store(false)
	if got := s.State().Source; got != "保留\n" {
		t.Errorf("source after busy refusal = %q, want untouched", got)
	}

	// Cancel at the last progress point: the read itself finished, so this
	// exercises the post-read cancel check deterministically.
	err := s.OpenWith(path, OpenOptions{Progress: func(percent int, _ string, _ int64) {
		if percent == 100 {
			s.CancelOpen()
		}
	}})
	if docfile.CodeOf(err) != docfile.CodeCancel {
		t.Fatalf("cancelled Open code = %q, want %q", docfile.CodeOf(err), docfile.CodeCancel)
	}
	state := s.State()
	if state.Path != "" || state.Title != docfile.DefaultTitle || state.Source != "" || state.Dirty {
		t.Errorf("state after cancel = %+v, want the blank NoDoc state", state)
	}
	if s.Busy() {
		t.Error("busy = true after the read ended")
	}
	if err := s.Open(path); err != nil {
		t.Fatalf("Open after cancel: %v", err)
	}
	if got := s.State().Source; got != "# 正文\n" {
		t.Errorf("source after reopen = %q", got)
	}
}

// TestDocServiceUnsavedConflict covers R-5.5.2: opening over a dirty document
// without Force answers E_UNSAVED_CONFLICT and keeps the current one; with
// Force it replaces it.
func TestDocServiceUnsavedConflict(t *testing.T) {
	dir := t.TempDir()
	maker := blankSession()
	maker.SetSource("B 正文\n")
	b := filepath.Join(dir, "b.doci")
	if err := maker.SaveAs(b); err != nil {
		t.Fatalf("SaveAs b: %v", err)
	}

	svc := NewDocService("doci test")
	svc.Events = &EventQueue{}
	a := filepath.Join(dir, "a.doci")
	if reply := svc.SaveAs(SaveAsArg{Path: a}); !reply.OK {
		t.Fatalf("SaveAs a: %+v", reply)
	}
	svc.SetSource(SourceArg{Source: "A 改动\n"})
	if !svc.State().Dirty {
		t.Fatal("document is not dirty after SetSource")
	}

	refused := svc.Open(OpenArg{Path: b})
	if refused.OK || refused.Code != docfile.CodeUnsavedConflict {
		t.Fatalf("dirty Open = %+v, want %q", refused, docfile.CodeUnsavedConflict)
	}
	if refused.Message == "" {
		t.Error("conflict reply has no user text")
	}
	state := svc.State()
	if state.Path != a || state.Source != "A 改动\n" || !state.Dirty {
		t.Errorf("state after conflict = %+v, want the untouched document", state)
	}

	forced := svc.Open(OpenArg{Path: b, Force: true})
	if !forced.OK {
		t.Fatalf("forced Open = %+v", forced)
	}
	if forced.Path != b || forced.Source != "B 正文\n" || forced.Dirty {
		t.Errorf("state after forced open = %+v", forced)
	}
}

// TestDocServiceBusy covers the E_SESSION_BUSY gate every mutating call shares
// while an open read runs (design 2.7).
func TestDocServiceBusy(t *testing.T) {
	svc := NewDocService("doci test")
	svc.Session.busy.Store(true)
	path := filepath.Join(t.TempDir(), "doc.doci")
	cases := []struct {
		name string
		call func() DocState
	}{
		{name: "new", call: svc.New},
		{name: "open", call: func() DocState { return svc.Open(OpenArg{Path: path}) }},
		{name: "save", call: svc.Save},
		{name: "save as", call: func() DocState { return svc.SaveAs(SaveAsArg{Path: path}) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			reply := tc.call()
			if reply.OK || reply.Code != docfile.CodeSessionBusy {
				t.Fatalf("reply = %+v, want %q", reply, docfile.CodeSessionBusy)
			}
			if reply.Message == "" {
				t.Error("busy reply has no user text")
			}
		})
	}
	svc.Session.busy.Store(false)
}

// TestDocServiceOpenProgress covers R-5.5.9 from the service side: an open
// queues open.progress events carrying the stage, percent and container size.
func TestDocServiceOpenProgress(t *testing.T) {
	dir := t.TempDir()
	maker := blankSession()
	maker.SetSource("# 正文\n")
	path := filepath.Join(dir, "doc.doci")
	if err := maker.SaveAs(path); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}

	svc := NewDocService("doci test")
	q := &EventQueue{}
	svc.Events = q
	if reply := svc.Open(OpenArg{Path: path}); !reply.OK {
		t.Fatalf("Open = %+v", reply)
	}
	events := q.Drain()
	if len(events) == 0 {
		t.Fatal("no open.progress events queued")
	}
	last, ok := events[len(events)-1].Payload.(OpenProgress)
	if !ok {
		t.Fatalf("last payload = %#v", events[len(events)-1].Payload)
	}
	if last.Percent != 100 || last.Stage != docfile.StageReady || last.Bytes <= 0 {
		t.Errorf("last progress = %+v, want 100/%s with a positive size", last, docfile.StageReady)
	}
	for _, ev := range events {
		if ev.Name != EventOpenProgress {
			t.Errorf("event name = %q, want %q", ev.Name, EventOpenProgress)
		}
	}
}

// TestCancelOpenKeepsRecent covers the recent-list rule of design 2.6.2: a
// cancelled open says nothing about the file, so the entry stays listed while a
// plain failure still forgets it.
func TestCancelOpenKeepsRecent(t *testing.T) {
	dir := t.TempDir()
	maker := blankSession()
	maker.SetSource(strings.Repeat("a", 1<<20))
	path := filepath.Join(dir, "keep.doci")
	if err := maker.SaveAs(path); err != nil {
		t.Fatalf("SaveAs: %v", err)
	}

	meta, err := store.Open(dir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer meta.Close()
	if err := meta.AddRecent(path, "keep", time.Now()); err != nil {
		t.Fatalf("add recent: %v", err)
	}

	svc := NewDocService("doci test")
	svc.Recents = meta
	svc.Events = &EventQueue{}

	// Cancel from another goroutine as soon as the read starts; the big body
	// keeps the read busy long enough for the loop to land on a check.
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				svc.CancelOpen()
			}
		}
	}()
	reply := svc.Open(OpenArg{Path: path})
	close(stop)
	<-done

	if reply.OK || reply.Code != docfile.CodeCancel {
		t.Fatalf("Open = %+v, want %q", reply, docfile.CodeCancel)
	}
	list, err := meta.Recents()
	if err != nil {
		t.Fatalf("recents: %v", err)
	}
	if len(list) != 1 || list[0].Path != path {
		t.Fatalf("recents after cancel = %+v, want the entry kept", list)
	}
	if state := svc.State(); state.Path != "" || state.Dirty {
		t.Errorf("state after cancel = %+v, want the blank state", state)
	}

	// A plain failure still forgets the entry.
	if reply := svc.Open(OpenArg{Path: filepath.Join(dir, "gone.doci")}); reply.OK {
		t.Fatal("opening a missing file succeeded")
	}
	if list, err = meta.Recents(); err != nil || len(list) != 1 {
		t.Fatalf("recents after missing open = %+v, err=%v", list, err)
	}
}

// TestBeforeClose covers R-5.5.4: a dirty document blocks the window close and
// queues close.request; a clean, busy or already-confirmed close goes through.
func TestBeforeClose(t *testing.T) {
	doc := NewDocService("doci test")
	appSvc := &AppService{Session: doc.Session, Events: &EventQueue{}}

	if !appSvc.BeforeClose() {
		t.Fatal("close was blocked for a clean document")
	}
	if events := appSvc.Events.Drain(); len(events) != 0 {
		t.Errorf("clean close queued %+v", events)
	}

	doc.Session.SetSource("改动\n")
	if appSvc.BeforeClose() {
		t.Fatal("close was allowed for a dirty document")
	}
	events := appSvc.Events.Drain()
	if len(events) != 1 || events[0].Name != EventCloseRequest {
		t.Fatalf("dirty close queued %+v, want one %q", events, EventCloseRequest)
	}

	// A close arriving while an open read runs is allowed: nothing is written
	// and the read dies with the process.
	doc.Session.busy.Store(true)
	if !appSvc.BeforeClose() {
		t.Fatal("close was blocked while busy")
	}
	doc.Session.busy.Store(false)

	// After the page answered the question, Quit lets the next close through.
	quits := 0
	appSvc.QuitFunc = func() { quits++ }
	if reply := appSvc.Quit(); !reply.OK || quits != 1 {
		t.Fatalf("Quit = %+v, calls=%d", reply, quits)
	}
	if !appSvc.BeforeClose() {
		t.Fatal("close after Quit was blocked")
	}
	if events := appSvc.Events.Drain(); len(events) != 0 {
		t.Errorf("close after Quit queued %+v", events)
	}

	if !(&AppService{}).BeforeClose() {
		t.Fatal("close without a session was blocked")
	}
}
