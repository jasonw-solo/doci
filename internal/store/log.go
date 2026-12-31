package store

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Log rolling constants (spec 4.4.1, design 2.8.4): one current file plus four
// rotated ones, each at most 10MB.
const (
	// LogName is the current log file inside the data directory.
	LogName = "doci.log"
	// LogLimit is the per-file size cap in bytes.
	LogLimit = 10 << 20
	// LogFiles is how many files are kept: doci.log and doci.1.log..doci.4.log.
	LogFiles = 5
	// logLineMax caps one record so an oversized message cannot push a file
	// over the limit on its own.
	logLineMax = 2048
)

// userDirPattern matches the user name segment of a Windows profile path, with
// single, doubled or forward separators, and captures the drive and "Users"
// prefix so the replacement keeps the shape of design 2.8.4.
var userDirPattern = regexp.MustCompile(`(?i)([a-z]:[\\/]+users[\\/]+)[^\\/\s"'<>|:*?]+`)

// stdlibStamp matches the date/time prefix the standard log package adds; the
// structured record carries its own timestamp.
var stdlibStamp = regexp.MustCompile(`^\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2} `)

// Redact removes user privacy from a log value: newlines collapse into spaces
// so every record stays on one line, and the user name inside a Windows
// profile path becomes <user> (design 2.8.4).
func Redact(text string) string {
	text = strings.ReplaceAll(text, "\r", " ")
	text = strings.ReplaceAll(text, "\n", " ")
	return userDirPattern.ReplaceAllString(text, "${1}<user>")
}

// Logger writes structured single-line records to a rolling log file in the
// data directory. In read-only mode it has no directory and keeps the last
// records in memory instead (design 2.3.3 step 4). A nil Logger discards.
type Logger struct {
	mu    sync.Mutex
	dir   string
	file  *os.File
	size  int64
	limit int64
	files int
	debug bool

	mirror io.Writer

	mem     bytes.Buffer
	memLock int
}

// OpenLog opens doci.log inside dir with the default 10MB x 5 rolling. An
// empty dir keeps the records in memory only.
func OpenLog(dir string, debug bool) (*Logger, error) {
	return openLogAt(dir, LogLimit, LogFiles, debug)
}

// openLogAt is OpenLog with the rolling parameters supplied by tests.
func openLogAt(dir string, limit int64, files int, debug bool) (*Logger, error) {
	if limit <= 0 {
		limit = LogLimit
	}
	if files <= 0 {
		files = LogFiles
	}
	l := &Logger{dir: dir, limit: limit, files: files, debug: debug, memLock: 64 << 10}
	if dir == "" {
		return l, nil
	}
	if err := l.openLocked(true); err != nil {
		return nil, err
	}
	return l, nil
}

// openLocked opens doci.log for appending and rotates first when the file is
// already at the limit.
func (l *Logger) openLocked(rotateIfFull bool) error {
	path := filepath.Join(l.dir, LogName)
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return fmt.Errorf("store: open log %s: %w", path, err)
	}
	l.file = f
	l.size = 0
	if info, err := f.Stat(); err == nil {
		l.size = info.Size()
	}
	if rotateIfFull && l.size >= l.limit {
		return l.rotateLocked()
	}
	return nil
}

// rotatedName is doci.1.log .. doci.4.log for the rotated files.
func rotatedName(index int) string {
	base := strings.TrimSuffix(LogName, ".log")
	return fmt.Sprintf("%s.%d.log", base, index)
}

// rotateLocked shifts the rotated files one slot down, dropping the oldest,
// and starts a fresh doci.log.
func (l *Logger) rotateLocked() error {
	if l.file != nil {
		_ = l.file.Close()
		l.file = nil
	}
	if l.files > 1 {
		_ = os.Remove(filepath.Join(l.dir, rotatedName(l.files-1)))
		for i := l.files - 1; i >= 2; i-- {
			_ = os.Rename(filepath.Join(l.dir, rotatedName(i-1)), filepath.Join(l.dir, rotatedName(i)))
		}
		_ = os.Rename(filepath.Join(l.dir, LogName), filepath.Join(l.dir, rotatedName(1)))
	}
	_ = os.Remove(filepath.Join(l.dir, LogName))
	path := filepath.Join(l.dir, LogName)
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return fmt.Errorf("store: rotate log %s: %w", path, err)
	}
	l.file = f
	l.size = 0
	return nil
}

// Debug records a DEBUG event; it is dropped unless the logger runs in debug
// mode (spec 4.4, R-5.7.6).
func (l *Logger) Debug(event string, kv ...any) { l.emit("DEBUG", event, kv...) }

// Info records an INFO event.
func (l *Logger) Info(event string, kv ...any) { l.emit("INFO", event, kv...) }

// Warn records a WARN event.
func (l *Logger) Warn(event string, kv ...any) { l.emit("WARN", event, kv...) }

// Error records an ERROR event.
func (l *Logger) Error(event string, kv ...any) { l.emit("ERROR", event, kv...) }

// emit formats one structured record and writes it under the lock.
func (l *Logger) emit(level, event string, kv ...any) {
	if l == nil {
		return
	}
	if level == "DEBUG" && !l.debug {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.writeLineLocked(l.format(level, event, kv))
}

// format builds "<ts> <level> <event> key=value...". Values pass through
// Redact; strings with spaces or quotes are quoted so a record still parses.
func (l *Logger) format(level, event string, kv []any) string {
	var b strings.Builder
	b.WriteString(time.Now().Format("2006-01-02T15:04:05.000"))
	b.WriteByte(' ')
	b.WriteString(level)
	b.WriteByte(' ')
	event = strings.Join(strings.Fields(Redact(event)), "_")
	if event == "" {
		event = "log"
	}
	b.WriteString(event)
	for i := 0; i+1 < len(kv); i += 2 {
		key := strings.Join(strings.Fields(Redact(fmt.Sprint(kv[i]))), "_")
		if key == "" {
			key = "field"
		}
		value := Redact(fmt.Sprint(kv[i+1]))
		b.WriteByte(' ')
		b.WriteString(key)
		b.WriteByte('=')
		if value == "" || strings.ContainsAny(value, " \t\"=") {
			b.WriteString(strconv.Quote(value))
		} else {
			b.WriteString(value)
		}
	}
	return b.String()
}

// writeLineLocked appends one record, rotating before it would cross the cap.
func (l *Logger) writeLineLocked(line string) {
	line = truncateRecord(line) + "\n"
	if l.dir == "" {
		l.mem.WriteString(line)
		if l.mem.Len() > l.memLock {
			keep := l.mem.Bytes()[l.mem.Len()-l.memLock:]
			trimmed := append([]byte(nil), keep...)
			l.mem.Reset()
			l.mem.Write(trimmed)
		}
		l.mirrorLocked(line)
		return
	}
	if l.file == nil {
		return
	}
	if l.size > 0 && l.size+int64(len(line)) > l.limit {
		if err := l.rotateLocked(); err != nil {
			return
		}
	}
	n, err := l.file.WriteString(line)
	if err == nil {
		l.size += int64(n)
		l.mirrorLocked(line)
	}
}

// SetMirror duplicates every redacted record to w as well; main uses it for
// the -log debug copy so that file follows the same privacy rules.
func (l *Logger) SetMirror(w io.Writer) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.mirror = w
}

// mirrorLocked writes one already redacted record to the optional mirror.
func (l *Logger) mirrorLocked(line string) {
	if l.mirror != nil {
		_, _ = io.WriteString(l.mirror, line)
	}
}

// truncateRecord caps a record at logLineMax bytes without splitting a rune.
func truncateRecord(line string) string {
	if len(line) <= logLineMax {
		return line
	}
	cut := 0
	for i := range line {
		if i > logLineMax-3 {
			break
		}
		cut = i
	}
	return line[:cut] + "..."
}

// Write adapts the standard log package: each line becomes an INFO record
// under the "log" event after redaction, so existing log.Printf calls land in
// doci.log with the same rolling and privacy rules.
func (l *Logger) Write(p []byte) (int, error) {
	if l == nil {
		return len(p), nil
	}
	text := strings.TrimSpace(string(p))
	text = stdlibStamp.ReplaceAllString(text, "")
	l.emit("INFO", "log", "message", text)
	return len(p), nil
}

// Memory returns the records kept in memory by a read-only logger.
func (l *Logger) Memory() string {
	if l == nil {
		return ""
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.mem.String()
}

// Close closes the log file; a memory logger keeps its buffer.
func (l *Logger) Close() error {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file == nil {
		return nil
	}
	err := l.file.Close()
	l.file = nil
	return err
}
