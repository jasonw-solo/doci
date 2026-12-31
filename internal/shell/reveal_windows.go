//go:build windows

package shell

import (
	"os"
	"os/exec"
)

// RevealInExplorer opens path in File Explorer: a directory is opened directly,
// a file is selected inside its folder (design 2.2.2: the settings page opens
// the data directory through this call).
func RevealInExplorer(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if info.IsDir() {
		return OpenWithDefault(path)
	}
	explorer, err := exec.LookPath("explorer.exe")
	if err != nil {
		return err
	}
	return exec.Command(explorer, "/select,"+path).Start()
}
