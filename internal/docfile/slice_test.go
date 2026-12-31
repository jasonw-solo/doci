package docfile

import (
	"bytes"
	"testing"
)

// slicePayload is the attachment body sampleContainer writes under the id
// k3m9f2a1, so offsets in these tests stay readable.
const slicePayload = "PK\x03\x04 fake workbook"

// sliceContainer writes the sample container to a temp file and returns its
// path plus the asset entry name.
func sliceContainer(t *testing.T) (string, string) {
	t.Helper()
	path := writeTempFile(t, t.TempDir(), "doc.doci", sampleContainer(t, nil))
	return path, "assets/k3m9f2a1.xlsx"
}

func TestReadAssetSliceWhole(t *testing.T) {
	path, entry := sliceContainer(t)
	data, total, done, err := ReadAssetSlice(path, entry, 0, 32)
	if err != nil {
		t.Fatalf("ReadAssetSlice: %v", err)
	}
	if !bytes.Equal(data, []byte(slicePayload)) {
		t.Errorf("data = %q, want %q", string(data), slicePayload)
	}
	if total != int64(len(slicePayload)) {
		t.Errorf("total = %d, want %d", total, len(slicePayload))
	}
	if !done {
		t.Error("done = false after the whole entry")
	}
}

func TestReadAssetSliceWindows(t *testing.T) {
	path, entry := sliceContainer(t)
	cases := []struct {
		name   string
		offset int64
		length int
		want   string
		done   bool
	}{
		{name: "head", offset: 0, length: 8, want: slicePayload[:8], done: false},
		{name: "middle", offset: 8, length: 4, want: slicePayload[8:12], done: false},
		{name: "tail", offset: 12, length: 32, want: slicePayload[12:], done: true},
		{name: "past the end", offset: int64(len(slicePayload)), length: 8, want: "", done: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			data, _, done, err := ReadAssetSlice(path, entry, tc.offset, tc.length)
			if err != nil {
				t.Fatalf("ReadAssetSlice: %v", err)
			}
			if string(data) != tc.want {
				t.Errorf("data = %q, want %q", string(data), tc.want)
			}
			if done != tc.done {
				t.Errorf("done = %v, want %v", done, tc.done)
			}
		})
	}
}

func TestReadAssetSliceRejects(t *testing.T) {
	path, entry := sliceContainer(t)
	cases := []struct {
		name   string
		entry  string
		offset int64
		length int
		code   string
	}{
		{name: "zero length", entry: entry, length: 0, code: CodeBadArg},
		{name: "oversized chunk", entry: entry, length: ChunkSize + 1, code: CodeBadArg},
		{name: "negative offset", entry: entry, offset: -1, length: 4, code: CodeBadArg},
		{name: "offset past entry", entry: entry, offset: 21, length: 4, code: CodeBadArg},
		{name: "unknown entry", entry: "assets/zzzzzzzz.xlsx", length: 4, code: CodeAttachMissing},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, _, _, err := ReadAssetSlice(path, tc.entry, tc.offset, tc.length); CodeOf(err) != tc.code {
				t.Errorf("code = %q, want %q", CodeOf(err), tc.code)
			}
		})
	}
}

func TestReadAssetSliceMissingContainer(t *testing.T) {
	path, entry := sliceContainer(t)
	_, _, _, err := ReadAssetSlice(path+".gone", entry, 0, 4)
	if CodeOf(err) != CodeIO {
		t.Errorf("code = %q, want %q", CodeOf(err), CodeIO)
	}
}

func TestReadAssetSliceDescribesCodes(t *testing.T) {
	for _, code := range []string{CodeAttachMissing, CodeAttachCorrupt} {
		text := Describe(code)
		if text.Message == "" || text.Hint == "" {
			t.Errorf("%s has no user text: %+v", code, text)
		}
	}
}

// TestReadFileSlice covers the pending attachment that is still a file on disk:
// the same offsets as a container entry, plus a source that was moved away.
func TestReadFileSlice(t *testing.T) {
	path := writeTempFile(t, t.TempDir(), "pending.xlsx", []byte(slicePayload))
	cases := []struct {
		name   string
		offset int64
		length int
		want   string
		done   bool
	}{
		{name: "head", offset: 0, length: 8, want: slicePayload[:8]},
		{name: "middle", offset: 8, length: 4, want: slicePayload[8:12]},
		{name: "tail", offset: 12, length: 32, want: slicePayload[12:], done: true},
		{name: "past the end", offset: int64(len(slicePayload)), length: 8, want: "", done: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			data, total, done, err := ReadFileSlice(path, tc.offset, tc.length)
			if err != nil {
				t.Fatalf("ReadFileSlice: %v", err)
			}
			if string(data) != tc.want {
				t.Errorf("data = %q, want %q", data, tc.want)
			}
			if total != int64(len(slicePayload)) {
				t.Errorf("total = %d, want %d", total, len(slicePayload))
			}
			if done != tc.done {
				t.Errorf("done = %v, want %v", done, tc.done)
			}
		})
	}
	if code := CodeOf(func() error {
		_, _, _, err := ReadFileSlice(path+".gone", 0, 4)
		return err
	}()); code != CodeFileMissing {
		t.Errorf("missing source code = %q, want %q", code, CodeFileMissing)
	}
}

// TestReadDataSlice covers pasted bytes, which are sliced directly.
func TestReadDataSlice(t *testing.T) {
	data, total, done, err := ReadDataSlice([]byte(slicePayload), 8, 4)
	if err != nil {
		t.Fatalf("ReadDataSlice: %v", err)
	}
	if string(data) != slicePayload[8:12] || total != int64(len(slicePayload)) || done {
		t.Errorf("slice = %q/%d/%v", data, total, done)
	}
	if _, _, done, err := ReadDataSlice([]byte(slicePayload), 0, 32); err != nil || !done {
		t.Errorf("whole payload: done = %v, err = %v", done, err)
	}
	for _, length := range []int{0, -1, ChunkSize + 1} {
		if _, _, _, err := ReadDataSlice([]byte(slicePayload), 0, length); CodeOf(err) != CodeBadArg {
			t.Errorf("length %d code = %q, want %q", length, CodeOf(err), CodeBadArg)
		}
	}
	if _, _, _, err := ReadDataSlice([]byte(slicePayload), -1, 4); CodeOf(err) != CodeBadArg {
		t.Errorf("negative offset code = %q, want %q", CodeOf(err), CodeBadArg)
	}
	if _, _, _, err := ReadDataSlice([]byte(slicePayload), 21, 4); CodeOf(err) != CodeBadArg {
		t.Errorf("offset past payload code = %q, want %q", CodeOf(err), CodeBadArg)
	}
}
