package main

import (
	"flag"
	"path/filepath"
	"testing"
)

// TestStartupOpenPath covers R-5.5.6: the -open flag wins over a plain
// argument, a plain argument works on its own, and the result is absolute so a
// forwarded request resolves the same in the primary instance.
func TestStartupOpenPath(t *testing.T) {
	old := flag.CommandLine
	t.Cleanup(func() { flag.CommandLine = old })

	setArgs := func(args ...string) {
		flag.CommandLine = flag.NewFlagSet("doci", flag.ContinueOnError)
		if err := flag.CommandLine.Parse(args); err != nil {
			t.Fatalf("parse %v: %v", args, err)
		}
	}
	absOf := func(path string) string {
		abs, err := filepath.Abs(path)
		if err != nil {
			t.Fatalf("abs %q: %v", path, err)
		}
		return abs
	}

	setArgs("b.doci", "c.doci")
	if got, want := startupOpenPath("a.doci"), absOf("a.doci"); got != want {
		t.Errorf("-open path = %q, want %q", got, want)
	}

	setArgs("b.doci", "c.doci")
	if got, want := startupOpenPath("  "), absOf("b.doci"); got != want {
		t.Errorf("positional path = %q, want %q", got, want)
	}

	setArgs()
	if got := startupOpenPath(""); got != "" {
		t.Errorf("no path = %q, want empty", got)
	}
}
