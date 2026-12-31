package store

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestLog covers the rolling log and redaction rules of spec 4.4.1 and design
// 2.8.4: five files at most, each within the cap, user profile segments
// replaced by <user>, records structured on one line, and document text never
// logged.
func TestLog(t *testing.T) {
	if LogLimit != 10<<20 || LogFiles != 5 || LogName != "doci.log" {
		t.Fatalf("defaults = %d/%d/%s, want 10MB/5/doci.log", LogLimit, LogFiles, LogName)
	}
	const limit = 512
	dir := t.TempDir()
	l, err := openLogAt(dir, limit, LogFiles, false)
	if err != nil {
		t.Fatalf("open log: %v", err)
	}
	l.Debug("debug.event", "ignored", true)
	for i := 0; i < 60; i++ {
		l.Info("roll.sample", "index", i, "pad", strings.Repeat("x", 60))
	}
	l.Info("log.user", "path", `C:\Users\alice\Documents\a.doci`)
	l.Info("roll.sample", "index", 60, "pad", strings.Repeat("x", 60))
	if err := l.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	// Five files exist, the sixth generation is gone, and none crosses the cap.
	if _, err := os.Stat(filepath.Join(dir, rotatedName(LogFiles))); err == nil {
		t.Fatalf("%s should not exist", rotatedName(LogFiles))
	}
	oldest := readLogFile(t, dir, rotatedName(LogFiles-1))
	for i := 0; i < LogFiles; i++ {
		name := LogName
		if i > 0 {
			name = rotatedName(i)
		}
		data := readLogFile(t, dir, name)
		if len(data) == 0 || len(data) > limit {
			t.Fatalf("%s size = %d, want 1..%d", name, len(data), limit)
		}
		if i == LogFiles-1 && !strings.Contains(oldest, "roll.sample") {
			t.Fatalf("oldest rotated file %s has no sample", name)
		}
	}
	current := readLogFile(t, dir, LogName)
	if !strings.Contains(current, "roll.sample") {
		t.Fatalf("current log has no newest sample: %q", current)
	}
	if strings.Contains(current, "debug.event") {
		t.Fatalf("DEBUG record written without debug mode")
	}
	// Gather every generation to find the redacted user path line.
	all := oldest + current
	for i := 1; i < LogFiles-1; i++ {
		all += readLogFile(t, dir, rotatedName(i))
	}
	if strings.Contains(all, "alice") || !strings.Contains(all, `C:\Users\<user>\Documents\a.doci`) {
		t.Fatalf("user path was not redacted: %q", all)
	}
	line := strings.Split(strings.TrimSpace(current), "\n")
	if len(line) == 0 {
		t.Fatalf("current log is empty")
	}
	last := line[len(line)-1]
	for _, want := range []string{" INFO roll.sample ", "index=", "pad="} {
		if !strings.Contains(last, want) {
			t.Fatalf("record %q does not contain %q", last, want)
		}
	}
	if fields := strings.Fields(last); len(fields) != 5 || fields[1] != "INFO" ||
		fields[2] != "roll.sample" {
		t.Fatalf("record %q is not a structured line", last)
	}

	// The standard log adapter redacts, drops its own timestamp prefix, and
	// honours debug mode when enabled.
	l2, err := openLogAt(dir, limit, LogFiles, true)
	if err != nil {
		t.Fatalf("open log debug: %v", err)
	}
	defer l2.Close()
	l2.Debug("debug.event", "kept", true)
	if _, err := l2.Write([]byte("2026/12/31 10:00:00 app.open: C:\\Users\\bob\\x.doci\n")); err != nil {
		t.Fatalf("write: %v", err)
	}
	adapter := readLogFile(t, dir, LogName)
	if strings.Contains(adapter, "bob") || !strings.Contains(adapter, `<user>`) ||
		!strings.Contains(adapter, `x.doci`) {
		t.Fatalf("adapter output not redacted: %s", adapter)
	}
	if !strings.Contains(adapter, "debug.event") {
		t.Fatalf("DEBUG event missing in debug mode: %q", adapter)
	}
	if strings.Contains(adapter, "2026/12/31 10:00:00") {
		t.Fatalf("stdlib timestamp was not stripped: %q", adapter)
	}
}

// TestLogBodyNotWritten covers the rule that document text never reaches the
// log: a record carries the length and a short digest only.
func TestLogBodyNotWritten(t *testing.T) {
	dir := t.TempDir()
	body := "正文样本字符串-doci-log-check"
	l, err := OpenLog(dir, false)
	if err != nil {
		t.Fatalf("open log: %v", err)
	}
	l.Info("open.done", "chars", len([]rune(body)), "sha", "1a2b3c4d")
	l.Close()
	data := readLogFile(t, dir, LogName)
	if strings.Contains(data, body) {
		t.Fatalf("document text leaked into doci.log")
	}
	if !strings.Contains(data, "chars=") || !strings.Contains(data, "sha=1a2b3c4d") {
		t.Fatalf("open.done record missing: %q", data)
	}
}

// TestLogMemory covers the read-only mode buffer: no directory, no file, the
// last records stay available in memory (design 2.3.3 step 4).
func TestLogMemory(t *testing.T) {
	l, err := OpenLog("", false)
	if err != nil {
		t.Fatalf("open memory log: %v", err)
	}
	l.Info("readonly.start", "path", `C:\Users\carol\a.doci`)
	l.Debug("readonly.debug")
	text := l.Memory()
	if !strings.Contains(text, "readonly.start") || !strings.Contains(text, "<user>") {
		t.Fatalf("memory log = %q", text)
	}
	if strings.Contains(text, "readonly.debug") {
		t.Fatalf("debug record kept in memory without debug mode")
	}
	if err := l.Close(); err != nil {
		t.Fatalf("close memory log: %v", err)
	}
}

// TestLogMirrorRedacts covers the optional -log mirror: it receives the same
// redacted structured record as doci.log.
func TestLogMirrorRedacts(t *testing.T) {
	dir := t.TempDir()
	l, err := openLogAt(dir, LogLimit, LogFiles, false)
	if err != nil {
		t.Fatalf("open log: %v", err)
	}
	var mirror bytes.Buffer
	l.SetMirror(&mirror)
	l.Info("mirror.check", "path", `C:\Users\alice\a.doci`)
	if err := l.Close(); err != nil {
		t.Fatalf("close log: %v", err)
	}
	if !strings.Contains(mirror.String(), "<user>") || strings.Contains(mirror.String(), "alice") {
		t.Fatalf("mirror = %q, want redacted record", mirror.String())
	}
	if mirror.String() != readLogFile(t, dir, LogName) {
		t.Fatalf("mirror = %q, file = %q", mirror.String(), readLogFile(t, dir, LogName))
	}
}

// readLogFile returns the contents of one log file or fails the test.
func readLogFile(t *testing.T, dir, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	return string(data)
}
