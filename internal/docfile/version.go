package docfile

import (
	"strconv"
	"strings"
)

// WarnFormatMinor accompanies the read-only state of a document whose container
// declares a higher minor format version (spec 6.1.1, design 2.7).
const WarnFormatMinor = "WARN_FORMAT_MINOR"

// maxVersionDigits bounds each side of <major>.<minor> so that parsing a
// pathological version string cannot overflow an int.
const maxVersionDigits = 9

// FormatStatus is the outcome of the format-version gate (open step 5). ReadOnly
// is set when only the minor version is newer, in which case Code carries
// WarnFormatMinor; an empty Code means the document is writable.
type FormatStatus struct {
	Major    int
	Minor    int
	ReadOnly bool
	Code     string
}

// ParseFormatVersion splits a <major>.<minor> version string into its numbers.
// Shape errors are container-structure errors, like the other document.json
// rules.
func ParseFormatVersion(s string) (major, minor int, err error) {
	if !validFormatVersion(s) {
		return 0, 0, errorf(CodeContainerStructure, "formatVersion %q is not <major>.<minor>", s)
	}
	head, tail, _ := strings.Cut(s, ".")
	major, err = parseVersionPart("major", head)
	if err != nil {
		return 0, 0, err
	}
	minor, err = parseVersionPart("minor", tail)
	if err != nil {
		return 0, 0, err
	}
	return major, minor, nil
}

// parseVersionPart converts one decimal side of the version string.
func parseVersionPart(field, digits string) (int, error) {
	if len(digits) > maxVersionDigits {
		return 0, errorf(CodeContainerStructure, "formatVersion %s part %q is too long", field, digits)
	}
	n, err := strconv.Atoi(digits)
	if err != nil {
		return 0, errorf(CodeContainerStructure, "formatVersion %s part %q: %v", field, digits, err)
	}
	return n, nil
}

// CheckFormatVersion applies the version gate of spec 6.1.1. A different major
// version is refused because field semantics may have changed; a higher minor
// version opens read-only so that fields this build does not know can never be
// rewritten.
func CheckFormatVersion(s string) (FormatStatus, error) {
	major, minor, err := ParseFormatVersion(s)
	if err != nil {
		return FormatStatus{}, err
	}
	if major != FormatMajor {
		return FormatStatus{}, errorf(CodeFormatTooNew,
			"formatVersion %s, this build supports %d.x", s, FormatMajor)
	}
	status := FormatStatus{Major: major, Minor: minor}
	if minor > FormatMinor {
		status.ReadOnly = true
		status.Code = WarnFormatMinor
	}
	return status, nil
}
