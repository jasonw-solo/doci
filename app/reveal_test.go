package app

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

func TestRevealInExplorerChecksPath(t *testing.T) {
	cases := []struct {
		name string
		path string
		code string
	}{
		{"empty", "", docfile.CodeBadArg},
		{"relative", "data", docfile.CodeBadArg},
		{"parent segment", t.TempDir() + string(os.PathSeparator) + ".." + string(os.PathSeparator) + "x",
			docfile.CodeBadArg},
		{"missing", filepath.Join(t.TempDir(), "gone"), docfile.CodeFileMissing},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			svc := &AppService{RevealFunc: func(string) error {
				t.Fatal("RevealFunc must not run for a rejected path")
				return nil
			}}
			reply := svc.RevealInExplorer(PathArg{Path: c.path})
			if reply.OK || reply.Code != c.code {
				t.Fatalf("want code %s, got %+v", c.code, reply)
			}
		})
	}
}

func TestRevealInExplorerOpensExistingDir(t *testing.T) {
	dir := t.TempDir()
	var got string
	svc := &AppService{RevealFunc: func(path string) error {
		got = path
		return nil
	}}
	reply := svc.RevealInExplorer(PathArg{Path: dir})
	if !reply.OK || got != dir {
		t.Fatalf("reply=%+v got=%q", reply, got)
	}

	svc.RevealFunc = func(string) error { return errors.New("no explorer") }
	reply = svc.RevealInExplorer(PathArg{Path: dir})
	if reply.OK || reply.Code != docfile.CodeShellExec {
		t.Fatalf("want shell error, got %+v", reply)
	}
	// The probe directory was a real directory on disk.
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		t.Fatalf("temp dir disappeared: %v", err)
	}
}
