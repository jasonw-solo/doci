package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jasonw-solo/doci/internal/store"
)

// TestAppLogRedacts covers design 2.8.4: a front-end error report lands in
// doci.log under the requested level, with the user profile segment redacted
// and DEBUG records dropped unless debug mode is on.
func TestAppLogRedacts(t *testing.T) {
	home := t.TempDir()
	logger, err := store.OpenLog(home, false)
	if err != nil {
		t.Fatalf("open log: %v", err)
	}
	svc := &AppService{Logger: logger}
	reply := svc.Log(LogArg{
		Level:   "Error",
		Event:   "ui crash",
		Message: `打开 C:\Users\alice\a.doci 失败`,
	})
	if !reply.OK {
		t.Fatalf("log reply = %+v", reply)
	}
	if reply := svc.Log(LogArg{Level: "DEBUG", Event: "ui.debug", Message: "hidden"}); !reply.OK {
		t.Fatalf("debug reply = %+v", reply)
	}
	if err := logger.Close(); err != nil {
		t.Fatalf("close log: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(home, store.LogName))
	if err != nil {
		t.Fatalf("read log: %v", err)
	}
	text := string(data)
	if !strings.Contains(text, "ERROR ui_crash") {
		t.Fatalf("missing structured ERROR record: %q", text)
	}
	if !strings.Contains(text, "<user>") {
		t.Fatalf("user segment not redacted: %q", text)
	}
	if strings.Contains(text, "alice") || strings.Contains(text, "ui.debug") {
		t.Fatalf("privacy or debug leak in log: %q", text)
	}
}

// TestAppLogWithoutLogger proves the page report is harmless when logging is
// unavailable.
func TestAppLogWithoutLogger(t *testing.T) {
	if reply := (&AppService{}).Log(LogArg{Level: "WARN", Event: "ui", Message: "x"}); !reply.OK {
		t.Fatalf("log without logger = %+v", reply)
	}
}

// TestInfoCarriesMetaNotice keeps the defaults-start prompt visible to the page.
func TestInfoCarriesMetaNotice(t *testing.T) {
	svc := &AppService{MetaNotice: NoticeSchemaTooNew}
	if got := svc.Info().MetaNotice; got != NoticeSchemaTooNew {
		t.Fatalf("metaNotice = %q, want %q", got, NoticeSchemaTooNew)
	}
}
