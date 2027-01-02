package attach

import (
	"archive/zip"
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// exportTmpSuffix marks the file an export writes before it is complete, so a
// failure never leaves a half written attachment behind (R-5.3.8).
const exportTmpSuffix = ".doci-export"

// ExportTarget returns where an attachment export lands. The author's own file
// name is kept, and the original extension is added when none was typed
// (R-5.3.8). A relative path, a path that walks up a folder, or a `.doci`
// target is refused, so an export cannot silently land somewhere else or
// overwrite a document (design 2.7).
func ExportTarget(name, picked string) (string, error) {
	target := strings.TrimSpace(picked)
	if target == "" {
		return "", &docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "export path is empty",
		}
	}
	if !filepath.IsAbs(target) {
		return "", &docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "export path must be absolute",
		}
	}
	if walksUp(target) {
		return "", &docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "export path must not walk up a folder",
		}
	}
	if strings.EqualFold(filepath.Ext(target), ".doci") {
		return "", &docfile.Error{
			Code:   docfile.CodeBadArg,
			Detail: "an attachment cannot be exported as .doci",
		}
	}
	if filepath.Ext(target) == "" {
		if ext := filepath.Ext(name); ext != "" {
			target += "." + ExtOf(name)
		}
	}
	return target, nil
}

// walksUp reports whether any segment of path is a parent reference.
func walksUp(path string) bool {
	for _, part := range strings.FieldsFunc(path, func(r rune) bool {
		return r == '\\' || r == '/'
	}) {
		if part == ".." {
			return true
		}
	}
	return false
}

// CopyFile streams an attachment registered from a file that is not in the
// container yet. Saving first would change the document, so the source file is
// copied straight to the target (R-5.3.8, R-5.3.6). A source that is gone is
// E_FILE_MISSING, the same code a save reports for it.
func CopyFile(srcPath, target string) error {
	base := filepath.Base(srcPath)
	src, err := os.Open(srcPath)
	if err != nil {
		if os.IsNotExist(err) {
			return &docfile.Error{
				Code:   docfile.CodeFileMissing,
				Detail: "pending attachment " + base + " is gone",
			}
		}
		return &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "open " + base + ": " + err.Error(),
		}
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil {
		return &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "stat " + base + ": " + err.Error(),
		}
	}
	return copyOut(target, info.Size(), src)
}

// WriteData writes the bytes of an attachment that is registered but not in the
// container yet. Saving first would change the document, so the payload goes
// straight from memory to the target (R-5.3.8, R-5.3.6).
func WriteData(target string, payload []byte) error {
	return copyOut(target, int64(len(payload)), bytes.NewReader(payload))
}

// WriteExport writes a standalone export file (the single-file HTML export)
// through the same temporary file and disk-room check as an attachment export,
// so a failed export never leaves a half written file behind.
func WriteExport(target string, payload []byte) error {
	return copyOut(target, int64(len(payload)), bytes.NewReader(payload))
}

// CopyEntry streams one container entry to target, writing through a temporary
// file so a failed copy leaves nothing behind. The container is only read, so
// an export cannot change the manifest digests (R-5.3.8).
func CopyEntry(containerPath, entry, target string) error {
	src, size, err := openEntry(containerPath, entry)
	if err != nil {
		return err
	}
	defer src.Close()
	return copyOut(target, size, src)
}

// copyOut writes size bytes of src to target through a temporary file, so a
// failure never leaves a half written attachment behind.
func copyOut(target string, size int64, src io.Reader) error {
	if err := checkRoom(filepath.Dir(target), size); err != nil {
		return err
	}
	tmp := target + exportTmpSuffix
	dst, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "create " + filepath.Base(tmp) + ": " + err.Error(),
		}
	}
	if _, err := io.Copy(dst, src); err != nil {
		dst.Close()
		os.Remove(tmp)
		return &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "write " + filepath.Base(tmp) + ": " + err.Error(),
		}
	}
	if err := dst.Close(); err != nil {
		os.Remove(tmp)
		return &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "close " + filepath.Base(tmp) + ": " + err.Error(),
		}
	}
	if err := os.Rename(tmp, target); err != nil {
		os.Remove(tmp)
		return &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "replace " + filepath.Base(target) + ": " + err.Error(),
		}
	}
	return nil
}

// exportSlack is the room an export asks for on top of the entry itself, so a
// target that is exactly full fails before anything is written.
const exportSlack = 1 << 20

// checkRoom refuses an export when the target volume cannot hold the entry.
// The measured free space is the same call the save path uses, so both report
// E_DISK_FULL in the same words (design 2.2.2).
func checkRoom(dir string, size int64) error {
	free, err := docfile.FreeSpace(dir)
	if err != nil {
		return &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "disk space for " + filepath.Base(dir) + ": " + err.Error(),
		}
	}
	need := uint64(size) + exportSlack
	if need <= free {
		return nil
	}
	return &docfile.Error{
		Code: docfile.CodeDiskFull,
		Detail: "need " + strconv.FormatInt(int64(need>>20), 10) + " MB, " +
			strconv.FormatInt(int64(free>>20), 10) + " MB available",
	}
}

// openEntry opens one entry of a container for reading and reports its stored
// size.
func openEntry(containerPath, entry string) (io.ReadCloser, int64, error) {
	zr, err := zip.OpenReader(containerPath)
	if err != nil {
		return nil, 0, &docfile.Error{
			Code:   docfile.CodeIO,
			Detail: "open " + filepath.Base(containerPath) + ": " + err.Error(),
		}
	}
	for _, f := range zr.File {
		if f.Name != entry {
			continue
		}
		// The reader owns the zip handle: closing the entry alone would leak it.
		rc, openErr := f.Open()
		if openErr != nil {
			zr.Close()
			return nil, 0, &docfile.Error{
				Code:   docfile.CodeIO,
				Detail: "open entry " + entry + ": " + openErr.Error(),
			}
		}
		return &zipEntry{ReadCloser: rc, zr: zr}, int64(f.UncompressedSize64), nil
	}
	zr.Close()
	return nil, 0, &docfile.Error{
		Code:   docfile.CodeAttachMissing,
		Detail: "entry " + entry + " is not in the container",
	}
}

// zipEntry closes the zip reader together with the entry.
type zipEntry struct {
	io.ReadCloser
	zr *zip.ReadCloser
}

// Close releases the entry and then the container.
func (z *zipEntry) Close() error {
	err := z.ReadCloser.Close()
	if closeErr := z.zr.Close(); err == nil {
		err = closeErr
	}
	return err
}
