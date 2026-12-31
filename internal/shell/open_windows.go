//go:build windows

package shell

import "golang.org/x/sys/windows"

// OpenWithDefault starts the system default program for path with ShellExecuteW.
// Only a file the author already exported is passed in, so the app never keeps
// a temporary copy of an attachment (R-5.4.4, design 2.4.5).
func OpenWithDefault(path string) error {
	verb, err := windows.UTF16PtrFromString("open")
	if err != nil {
		return err
	}
	target, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	// SW_SHOWNORMAL: a missing association shows the system picker instead of
	// failing silently.
	const showNormal = 1
	return windows.ShellExecute(0, verb, target, nil, nil, showNormal)
}
