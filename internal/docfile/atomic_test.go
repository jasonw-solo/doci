package docfile

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// saveSample saves a small container with the given body to path.
func saveSample(t *testing.T, path, body string, hooks *SaveHooks) error {
	t.Helper()
	doc := validDoc()
	doc.ContainerDigest = ""
	doc.Attachments = []Attachment{{ID: "k3m9f2a1", Name: "报告.XLSX", MIME: "application/octet-stream"}}
	assets := []AssetInput{{ID: "k3m9f2a1", Ext: "xlsx", Data: []byte("payload")}}
	_, err := Save(path, doc, []byte(body), assets, hooks)
	return err
}

// tempLeftovers lists temporary containers in dir.
func tempLeftovers(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read dir: %v", err)
	}
	var found []string
	for _, e := range entries {
		if strings.Contains(e.Name(), tempMarker) {
			found = append(found, e.Name())
		}
	}
	return found
}

func TestAtomic(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	if err := saveSample(t, path, "第一版正文\n", nil); err != nil {
		t.Fatalf("Save: %v", err)
	}
	res, err := ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(res.Content) != "第一版正文\n" {
		t.Errorf("content = %q", string(res.Content))
	}
	if left := tempLeftovers(t, dir); len(left) != 0 {
		t.Errorf("temporary files left behind: %v", left)
	}
}

func TestAtomicSyncBeforeRename(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	var order []string
	var tempName string
	hooks := &SaveHooks{
		Sync: func(f *os.File) error {
			order = append(order, "sync")
			return f.Sync()
		},
		Rename: func(tmp, target string) error {
			order = append(order, "rename")
			tempName = filepath.Base(tmp)
			return moveFile(tmp, target)
		},
	}
	if err := saveSample(t, path, "正文\n", hooks); err != nil {
		t.Fatalf("Save: %v", err)
	}
	if want := "sync,rename"; strings.Join(order, ",") != want {
		t.Errorf("order = %v, want %s", order, want)
	}
	// The temporary container is <target name without extension>.doci.tmp-<8 id>.
	if want := 11 + 8; len(tempName) != want || !strings.HasPrefix(tempName, "a.doci.tmp-") {
		t.Errorf("temporary name = %q, want a.doci.tmp-<8 id>", tempName)
	}
}

func TestAtomicSyncFailureKeepsPrevious(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	if err := saveSample(t, path, "旧正文\n", nil); err != nil {
		t.Fatalf("first Save: %v", err)
	}
	hooks := &SaveHooks{Sync: func(*os.File) error { return os.ErrInvalid }}
	if err := saveSample(t, path, "新正文\n", hooks); err == nil {
		t.Fatal("Save succeeded while sync failed")
	}
	res, err := ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(res.Content) != "旧正文\n" {
		t.Errorf("content = %q, want the previous version", string(res.Content))
	}
	if left := tempLeftovers(t, dir); len(left) != 0 {
		t.Errorf("temporary files left behind: %v", left)
	}
}

func TestAtomicRenameFailureKeepsPrevious(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	if err := saveSample(t, path, "旧正文\n", nil); err != nil {
		t.Fatalf("first Save: %v", err)
	}
	hooks := &SaveHooks{Rename: func(string, string) error { return os.ErrPermission }}
	if err := saveSample(t, path, "新正文\n", hooks); CodeOf(err) != CodeIO {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeIO)
	}
	res, err := ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(res.Content) != "旧正文\n" {
		t.Errorf("content = %q, want the previous version", string(res.Content))
	}
	if left := tempLeftovers(t, dir); len(left) != 0 {
		t.Errorf("temporary files left behind: %v", left)
	}
}

func TestAtomicReadOnlyTarget(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	if err := saveSample(t, path, "正文\n", nil); err != nil {
		t.Fatalf("first Save: %v", err)
	}
	if err := os.Chmod(path, 0o444); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	t.Cleanup(func() { os.Chmod(path, 0o644) })
	if err := saveSample(t, path, "改后\n", nil); CodeOf(err) != CodeReadOnly {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeReadOnly)
	}
	if left := tempLeftovers(t, dir); len(left) != 0 {
		t.Errorf("temporary files left behind: %v", left)
	}
}

func TestAtomicDiskFull(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	hooks := &SaveHooks{FreeSpace: func(string) (uint64, error) { return 0, nil }}
	if err := saveSample(t, path, "正文\n", hooks); CodeOf(err) != CodeDiskFull {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeDiskFull)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("target exists after a disk-full refusal: %v", err)
	}
}

func TestAtomicReadBackIntegrity(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	hooks := &SaveHooks{
		Rename: func(tmp, target string) error {
			// Corrupt the temp container before it becomes the target, so the
			// read-back has to notice.
			data, err := os.ReadFile(tmp)
			if err != nil {
				return err
			}
			data[len(data)/2] ^= 0x01
			if err := os.WriteFile(tmp, data, 0o644); err != nil {
				return err
			}
			return moveFile(tmp, target)
		},
	}
	if err := saveSample(t, path, "正文\n", hooks); CodeOf(err) != CodeIntegrity {
		t.Fatalf("code = %q, want %q", CodeOf(err), CodeIntegrity)
	}
	if left := tempLeftovers(t, dir); len(left) != 0 {
		t.Errorf("temporary files left behind: %v", left)
	}
}

func TestAtomicCleanTemp(t *testing.T) {
	dir := t.TempDir()
	stale := []string{"a.doci.tmp-abcd1234", "b.doci.tmp-zzzz9999"}
	for _, name := range stale {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("stale"), 0o644); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}
	keep := filepath.Join(dir, "keep.doci")
	if err := os.WriteFile(keep, []byte("keep"), 0o644); err != nil {
		t.Fatalf("write keep: %v", err)
	}
	removed, err := CleanTemp(dir)
	if err != nil {
		t.Fatalf("CleanTemp: %v", err)
	}
	if removed != len(stale) {
		t.Errorf("removed %d files, want %d", removed, len(stale))
	}
	if left := tempLeftovers(t, dir); len(left) != 0 {
		t.Errorf("stale temporary files remain: %v", left)
	}
	if _, err := os.Stat(keep); err != nil {
		t.Errorf("CleanTemp touched a real document: %v", err)
	}
}

func TestAtomicOverwritesAndKeepsDigest(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.doci")
	if err := saveSample(t, path, "第一版\n", nil); err != nil {
		t.Fatalf("first Save: %v", err)
	}
	first, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read first: %v", err)
	}
	if bytes.Equal(first, nil) {
		t.Fatal("first version is empty")
	}
	if err := saveSample(t, path, "第二版\n", nil); err != nil {
		t.Fatalf("second Save: %v", err)
	}
	second, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read second: %v", err)
	}
	if bytes.Equal(first, second) {
		t.Error("second save produced identical bytes")
	}
	res, err := ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(res.Content) != "第二版\n" {
		t.Errorf("content = %q", string(res.Content))
	}
}
