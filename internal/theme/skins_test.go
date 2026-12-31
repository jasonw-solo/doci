package theme

import "testing"

// TestSkin covers spec R-5.6.1, R-5.6.2 and R-5.6.7: exactly four skins, the
// follow-system mapping, and the win11-light fallback for unknown ids.
func TestSkin(t *testing.T) {
	want := []string{"win11-light", "win11-dark", "fluent2", "carbon"}
	if len(IDs) != len(want) {
		t.Fatalf("ids = %v, want %v", IDs, want)
	}
	for i, id := range want {
		if IDs[i] != id {
			t.Fatalf("ids = %v, want %v", IDs, want)
		}
	}

	cases := []struct {
		name         string
		skin         string
		followSystem bool
		systemDark   bool
		want         Choice
	}{
		{"follow light", "carbon", true, false, Choice{"win11-light", "light"}},
		{"follow dark", "fluent2", true, true, Choice{"win11-dark", "dark"}},
		{"locked light", "fluent2", false, true, Choice{"fluent2", "light"}},
		{"locked dark", "win11-dark", false, false, Choice{"win11-dark", "dark"}},
		{"locked carbon", "carbon", false, false, Choice{"carbon", "dark"}},
		{"empty id", "", false, true, Choice{"win11-light", "light"}},
		{"unknown id", "solarized", false, false, Choice{"win11-light", "light"}},
	}
	for _, one := range cases {
		got := Resolve(one.skin, one.followSystem, one.systemDark)
		if got != one.want {
			t.Fatalf("%s: Resolve(%q, %v, %v) = %+v, want %+v",
				one.name, one.skin, one.followSystem, one.systemDark, got, one.want)
		}
	}

	if Normalize("win11-dark") != "win11-dark" || Normalize("nope") != Default {
		t.Fatalf("Normalize keeps known ids and falls back to %q", Default)
	}
	if !IsDark("carbon") || IsDark("win11-light") || IsDark("nope") {
		t.Fatal("IsDark: carbon is dark, win11-light and unknown ids are not")
	}
}
