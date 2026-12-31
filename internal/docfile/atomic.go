package docfile

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// MaxSaveAttempts bounds the retries when a temporary file name collides with
// a leftover file (design 2.3.2-7).
const MaxSaveAttempts = 8

// tempMarker is the infix of an in-flight temporary container. A file carrying
// it is never a valid document and is removed on start-up.
const tempMarker = ".doci.tmp-"

// base36Digits is the alphabet used for temporary name suffixes.
const base36Digits = "0123456789abcdefghijklmnopqrstuvwxyz"

// SaveHooks lets tests observe and interrupt the individual save steps. Every
// field may be nil, in which case the real operation runs.
type SaveHooks struct {
	Sync      func(*os.File) error
	Rename    func(tmp, target string) error
	FreeSpace func(dir string) (uint64, error)
}

// Save writes the container to path atomically: same-directory temp file, sync,
// replace, then a full read-back (design 2.3.2-7). The target is only replaced
// after the temp file is complete, so an interrupted save leaves the previous
// version intact.
func Save(path string, doc Document, content []byte, assets []AssetInput,
	hooks *SaveHooks) (*Document, error) {
	dir := filepath.Dir(path)
	if err := checkTarget(path); err != nil {
		return nil, err
	}
	free, err := freeSpaceOf(dir, hooks)
	if err != nil {
		return nil, err
	}
	if need := estimateSize(path, content, assets); need > free {
		return nil, errorf(CodeDiskFull, "need %d MB, %d MB available", need>>20, free>>20)
	}

	tmp, f, err := createTemp(path)
	if err != nil {
		return nil, err
	}
	written, err := Write(f, doc, content, assets)
	if err != nil {
		f.Close()
		discard(tmp)
		return nil, err
	}
	if err := syncFile(f, hooks); err != nil {
		f.Close()
		discard(tmp)
		return nil, err
	}
	if err := f.Close(); err != nil {
		discard(tmp)
		return nil, errorf(CodeIO, "close %s: %v", filepath.Base(tmp), err)
	}
	if err := renameFile(tmp, path, hooks); err != nil {
		discard(tmp)
		return nil, err
	}
	if err := verifyReadBack(path, written); err != nil {
		return nil, err
	}
	return written, nil
}

// CleanTemp removes temporary containers left behind by an interrupted save and
// returns how many it deleted. It runs once at start-up (design 2.3.2-7).
func CleanTemp(dir string) (int, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, nil
		}
		return 0, errorf(CodeIO, "list %s: %v", dir, err)
	}
	removed := 0
	for _, e := range entries {
		if e.IsDir() || !strings.Contains(e.Name(), tempMarker) {
			continue
		}
		if err := os.Remove(filepath.Join(dir, e.Name())); err != nil {
			return removed, errorf(CodeIO, "remove %s: %v", e.Name(), err)
		}
		removed++
	}
	return removed, nil
}

// checkTarget refuses a target that cannot be replaced: a read-only attribute
// is reported separately from a file another program holds open.
func checkTarget(path string) error {
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return errorf(CodeIO, "stat %s: %v", filepath.Base(path), err)
	}
	if info.Mode().Perm()&0200 == 0 {
		return errorf(CodeReadOnly, "%s is read-only", filepath.Base(path))
	}
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return errorf(CodeFileLocked, "%s is in use", filepath.Base(path))
	}
	return f.Close()
}

// createTemp opens a fresh file next to path, retrying when the random suffix
// collides with a leftover temporary file.
func createTemp(path string) (string, *os.File, error) {
	for attempt := 0; attempt < MaxSaveAttempts; attempt++ {
		id, err := randomID()
		if err != nil {
			return "", nil, err
		}
		// The temporary name drops the target extension: <name>.doci.tmp-<id>
		// (design 2.3.2-7).
		tmp := strings.TrimSuffix(path, filepath.Ext(path)) + tempMarker + id
		f, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err == nil {
			return tmp, f, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return "", nil, errorf(CodeIO, "create %s: %v", filepath.Base(tmp), err)
		}
	}
	return "", nil, errorf(CodeIO, "no free temporary name after %d attempts", MaxSaveAttempts)
}

// randomID returns an 8 character suffix in [0-9a-z].
func randomID() (string, error) {
	var raw [8]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", errorf(CodeIO, "random id: %v", err)
	}
	out := make([]byte, len(raw))
	for i, b := range raw {
		out[i] = base36Digits[int(b)%len(base36Digits)]
	}
	return string(out), nil
}

// syncFile flushes the temporary container to the device before it replaces
// the target (design 2.3.2-7).
func syncFile(f *os.File, hooks *SaveHooks) error {
	if hooks != nil && hooks.Sync != nil {
		if err := hooks.Sync(f); err != nil {
			return errorf(CodeIO, "sync: %v", err)
		}
		return nil
	}
	if err := f.Sync(); err != nil {
		return errorf(CodeIO, "sync: %v", err)
	}
	return nil
}

// renameFile replaces the target, either through a test hook or the platform
// atomic replace.
func renameFile(tmp, target string, hooks *SaveHooks) error {
	if hooks != nil && hooks.Rename != nil {
		return hooks.Rename(tmp, target)
	}
	return moveFile(tmp, target)
}

// freeSpaceOf reports the bytes available for dir.
func freeSpaceOf(dir string, hooks *SaveHooks) (uint64, error) {
	if hooks != nil && hooks.FreeSpace != nil {
		return hooks.FreeSpace(dir)
	}
	return freeSpace(dir)
}

// FreeSpace reports the bytes available on the volume that holds dir, so a
// caller that copies a file out can refuse before it writes a partial one
// (design 2.7, E_DISK_FULL).
func FreeSpace(dir string) (uint64, error) {
	return freeSpace(dir)
}

// estimateSize bounds the bytes the save may need: the current file plus the
// uncompressed payloads plus a fixed metadata allowance. Compressed formats only
// need less, so the estimate never under-counts a write.
func estimateSize(path string, content []byte, assets []AssetInput) uint64 {
	need := uint64(len(content)) + 1<<20
	for _, a := range assets {
		need += uint64(len(a.Data))
	}
	if info, err := os.Stat(path); err == nil && info.Size() > 0 {
		need += uint64(info.Size())
	}
	return need
}

// verifyReadBack re-opens what was just written and confirms it survived the
// replace (design 2.3.2-7).
func verifyReadBack(path string, written *Document) error {
	res, err := ReadFile(path)
	if err != nil {
		return errorf(CodeIntegrity, "read back %s: %s", filepath.Base(path), CodeOf(err))
	}
	if len(res.Skipped) > 0 {
		return errorf(CodeIntegrity, "read back %s: %d damaged entries",
			filepath.Base(path), len(res.Skipped))
	}
	if res.Document.ContainerDigest != written.ContainerDigest {
		return errorf(CodeIntegrity, "read back digest %s, wrote %s",
			prefixOf(res.Document.ContainerDigest), prefixOf(written.ContainerDigest))
	}
	return nil
}

// discard removes a temporary file that will not become the target.
func discard(tmp string) { os.Remove(tmp) }
