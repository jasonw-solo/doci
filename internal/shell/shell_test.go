package shell

import (
	"testing"

	"github.com/egoist/mygo"
)

func TestPageOptionsDevTools(t *testing.T) {
	cases := []struct {
		name  string
		debug bool
		want  mygo.DevTools
	}{
		{"debug enables devtools", true, mygo.DevToolsEnabled},
		{"production disables devtools", false, mygo.DevToolsDisabled},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := pageOptions(tc.debug).DevTools; got != tc.want {
				t.Fatalf("pageOptions(%t).DevTools = %v, want %v", tc.debug, got, tc.want)
			}
		})
	}
}
