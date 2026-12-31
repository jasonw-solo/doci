package main

import "testing"

func TestColorLiteral(t *testing.T) {
	cases := []struct {
		line string
		want bool
	}{
		{"  color: #fff;", true},
		{"  border: 1px solid #1f2328;", true},
		{"  background: rgb(0 0 0 / 12%);", true},
		{"  color: rgba(0, 0, 0, 0.5);", true},
		{"  color: hsl(0 0% 100%);", true},
		{"  fill: var(--ui-accent);", false},
		{"  background: transparent;", false},
		{"  border-color: currentColor;", false},
		{"#attach-list { display: none; }", false},
		{"#menu-layer { position: fixed; }", false},
		{"  --ui-bg: #ffffff;", true},
	}
	for _, tc := range cases {
		if got := colorLiteral.MatchString(tc.line); got != tc.want {
			t.Errorf("colorLiteral(%q) = %v, want %v", tc.line, got, tc.want)
		}
	}
}
