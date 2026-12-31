package app

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// exportedFile writes one file the "open with" test can hand to the stub.
func exportedFile(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "导出.txt")
	if err := os.WriteFile(path, []byte("正文\n"), 0o600); err != nil {
		t.Fatalf("write: %v", err)
	}
	return path
}

// TestOpenWithSystemDefault covers the reply the降级 panel uses after an
// export: the system program starts for the exported path, and every refusal
// keeps a user-facing message (design 2.2.2, 2.7).
func TestOpenWithSystemDefault(t *testing.T) {
	path := exportedFile(t)
	var opened []string
	svc := &AppService{OpenFunc: func(got string) error {
		opened = append(opened, got)
		return nil
	}}
	got := svc.OpenWithSystemDefault(PathArg{Path: path})
	if !got.OK {
		t.Fatalf("result = %+v", got)
	}
	if len(opened) != 1 || opened[0] != path {
		t.Errorf("opened = %v, want [%s]", opened, path)
	}

	cases := []struct {
		name string
		arg  PathArg
		code string
	}{
		{name: "empty path", arg: PathArg{}, code: docfile.CodeBadArg},
		{name: "relative path", arg: PathArg{Path: "导出.txt"}, code: docfile.CodeBadArg},
		{name: "missing file", arg: PathArg{Path: filepath.Join(t.TempDir(), "no.txt")},
			code: docfile.CodeFileMissing},
		{name: "directory", arg: PathArg{Path: t.TempDir()}, code: docfile.CodeBadArg},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			reply := svc.OpenWithSystemDefault(tc.arg)
			if reply.OK || reply.Code != tc.code {
				t.Fatalf("result = %+v, want %q", reply, tc.code)
			}
			if reply.Message == "" || reply.Hint == "" {
				t.Errorf("failure has no user text: %+v", reply)
			}
		})
	}
	// A refused call must not have started anything.
	if len(opened) != 1 {
		t.Errorf("opened = %v, want only the successful call", opened)
	}
}

// TestOpenWithSystemDefaultShellFailure reports the shell failure instead of
// letting an error escape the binding layer (design 2.7).
func TestOpenWithSystemDefaultShellFailure(t *testing.T) {
	path := exportedFile(t)
	svc := &AppService{OpenFunc: func(string) error { return errors.New("no association") }}
	got := svc.OpenWithSystemDefault(PathArg{Path: path})
	if got.OK || got.Code != docfile.CodeShellExec {
		t.Fatalf("result = %+v, want %q", got, docfile.CodeShellExec)
	}
	if got.Message == "" || got.Hint == "" {
		t.Errorf("failure has no user text: %+v", got)
	}
	if got.Detail != "system default program refused the file" {
		t.Errorf("detail = %q", got.Detail)
	}
}
