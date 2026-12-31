// Package theme owns the four skins doci ships and the mapping between the
// system colour scheme and what the page applies (design 2.4.6, spec R-5.6.1).
package theme

// IDs lists the skins in the order the settings list shows them. The page's
// skins.css has one block per id, so adding an id here without a matching block
// leaves that skin unstyled.
var IDs = []string{"win11-light", "win11-dark", "fluent2", "carbon"}

// Default is the skin a fresh profile uses and the fallback for an unknown or
// damaged setting (spec R-5.6.7).
const Default = "win11-light"

// darkSkins are the skins that are dark by design; locking one of them keeps
// the page dark even when the system is light.
var darkSkins = map[string]bool{"win11-dark": true, "carbon": true}

// Choice is what the page writes into dataset.skin and dataset.mode.
type Choice struct {
	Skin string `json:"skin"`
	Mode string `json:"mode"`
}

// Normalize reports the skin id to put on the page. Unknown or empty ids fall
// back to Default instead of failing, which is how a damaged setting is handled.
func Normalize(id string) string {
	for _, known := range IDs {
		if id == known {
			return known
		}
	}
	return Default
}

// IsDark reports whether a skin is dark by design. Unknown ids use the
// fallback skin's answer.
func IsDark(id string) bool {
	return darkSkins[Normalize(id)]
}

// Resolve reports the skin and mode to apply. While followSystem is on the
// system colour scheme wins (R-5.6.2); once the author locks a skin, system
// changes no longer switch it.
func Resolve(skin string, followSystem, systemDark bool) Choice {
	if followSystem {
		if systemDark {
			return Choice{Skin: "win11-dark", Mode: "dark"}
		}
		return Choice{Skin: "win11-light", Mode: "light"}
	}
	chosen := Normalize(skin)
	if darkSkins[chosen] {
		return Choice{Skin: chosen, Mode: "dark"}
	}
	return Choice{Skin: chosen, Mode: "light"}
}
