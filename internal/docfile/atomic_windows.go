//go:build windows

package docfile

import (
	"path/filepath"

	"golang.org/x/sys/windows"
)

// moveFile replaces target with tmp through MoveFileEx, which is atomic on one
// volume. WRITE_THROUGH makes the rename durable before Save returns.
func moveFile(tmp, target string) error {
	from, err := windows.UTF16PtrFromString(tmp)
	if err != nil {
		return errorf(CodeIO, "temp name %q: %v", filepath.Base(tmp), err)
	}
	to, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return errorf(CodeIO, "target name %q: %v", filepath.Base(target), err)
	}
	flags := uint32(windows.MOVEFILE_REPLACE_EXISTING | windows.MOVEFILE_WRITE_THROUGH)
	if err := windows.MoveFileEx(from, to, flags); err != nil {
		return errorf(CodeIO, "replace %s: %v", filepath.Base(target), err)
	}
	return nil
}

// freeSpace reports the bytes available on the volume that holds dir.
func freeSpace(dir string) (uint64, error) {
	name, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return 0, errorf(CodeIO, "directory name %q: %v", dir, err)
	}
	var free, total, totalFree uint64
	if err := windows.GetDiskFreeSpaceEx(name, &free, &total, &totalFree); err != nil {
		return 0, errorf(CodeIO, "disk space for %s: %v", dir, err)
	}
	return free, nil
}
