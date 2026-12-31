package docfile

import "testing"

func TestFormatVersionParse(t *testing.T) {
	cases := []struct {
		in           string
		major, minor int
	}{
		{"1.0", 1, 0},
		{"1.9", 1, 9},
		{"10.20", 10, 20},
		{"0.0", 0, 0},
		{"0001.002", 1, 2},
	}
	for _, c := range cases {
		major, minor, err := ParseFormatVersion(c.in)
		if err != nil {
			t.Errorf("ParseFormatVersion(%q) error = %v", c.in, err)
			continue
		}
		if major != c.major || minor != c.minor {
			t.Errorf("ParseFormatVersion(%q) = %d,%d, want %d,%d", c.in, major, minor, c.major, c.minor)
		}
	}
}

func TestFormatVersionParseInvalid(t *testing.T) {
	cases := []string{
		"", "1", "1.", ".1", "1.0.1", "1.a", "a.1", "-1.0", "1.-0",
		"999999999999.0", "1.999999999999", " 1.0", "1.0 ", "+1.0",
	}
	for _, in := range cases {
		if _, _, err := ParseFormatVersion(in); CodeOf(err) != CodeContainerStructure {
			t.Errorf("ParseFormatVersion(%q) code = %q, want %q", in, CodeOf(err), CodeContainerStructure)
		}
	}
}

func TestFormatVersionGate(t *testing.T) {
	cases := []struct {
		in       string
		readOnly bool
		code     string
		wantErr  string
	}{
		{"1.0", false, "", ""},
		{"1.9", true, WarnFormatMinor, ""},
		{"1.99", true, WarnFormatMinor, ""},
		{"0.9", false, "", CodeFormatTooNew},
		{"2.0", false, "", CodeFormatTooNew},
		{"9.0", false, "", CodeFormatTooNew},
	}
	for _, c := range cases {
		status, err := CheckFormatVersion(c.in)
		if got := CodeOf(err); got != c.wantErr {
			t.Errorf("CheckFormatVersion(%q) code = %q, want %q", c.in, got, c.wantErr)
			continue
		}
		if c.wantErr != "" {
			continue
		}
		if status.ReadOnly != c.readOnly || status.Code != c.code {
			t.Errorf("CheckFormatVersion(%q) = readOnly %v code %q, want %v %q",
				c.in, status.ReadOnly, status.Code, c.readOnly, c.code)
		}
	}
}

func TestFormatVersionGateRejectsMalformed(t *testing.T) {
	if _, err := CheckFormatVersion("v1"); CodeOf(err) != CodeContainerStructure {
		t.Fatalf("CheckFormatVersion(%q) code = %q", "v1", CodeOf(err))
	}
}
