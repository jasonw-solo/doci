package attach

import (
	"testing"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// sized builds an item of size bytes named name.
func sized(name string, size int64) Item {
	return Item{Name: name, Ext: ExtOf(name), Size: size, MIME: MIMEOf(name)}
}

// TestLimit covers spec 6.4.4 and spec 5.3.3-1: the per attachment ceiling, the
// 20MB confirmation, the 512MB container ceiling, the 509 record ceiling and the
// zero byte refusal, each with the code design 2.7 assigns to it.
func TestLimit(t *testing.T) {
	empty := Usage{}
	cases := []struct {
		name       string
		usage      Usage
		item       Item
		allowLarge bool
		code       string
		why        string
	}{
		{"zero bytes", empty, sized("a.txt", 0), false, docfile.CodeAttachEmpty, "0 字节拒绝"},
		{"257MB", empty, sized("big.bin", 257<<20), true, docfile.CodeAttachTooLarge, "单附件上限"},
		{"256MB exactly", empty, sized("big.bin", 256<<20), true, "", "上限本身可以插入"},
		{"25MB no confirm", empty, sized("big.pdf", 25<<20), false, docfile.CodeConfirmRequired, "20MB 以上需确认"},
		{"25MB confirmed", empty, sized("big.pdf", 25<<20), true, "", "确认后可插入"},
		{"20MB exactly", empty, sized("big.pdf", 20<<20), false, "", "阈值本身不需确认"},
		{"509 records", Usage{Attachments: 509}, sized("a.txt", 1), true, docfile.CodeLimitExceeded, "条目上限"},
		{"508 records", Usage{Attachments: 508}, sized("a.txt", 1), true, "", "最后一个条目仍可插入"},
		{"full container", Usage{Bytes: 400 << 20}, sized("big.bin", 200<<20), true, docfile.CodeLimitExceeded, "整包上限"},
		{"room left", Usage{Bytes: 400 << 20}, sized("a.txt", 1<<20), true, "", "仍有空间"},
	}
	for _, c := range cases {
		err := Check(c.usage, c.item, c.allowLarge)
		if got := docfile.CodeOf(err); got != c.code {
			t.Errorf("%s: code = %q, want %q", c.why, got, c.code)
		}
	}
}

// TestLimitUsageAccounting shows the intended loop: every accepted item moves the
// usage forward, so a batch of files that fits one by one is refused as a whole
// once the container would pass 512MB.
func TestLimitUsageAccounting(t *testing.T) {
	usage := Usage{}
	items := []Item{sized("one.bin", 200<<20), sized("two.bin", 200<<20)}
	for _, item := range items {
		if err := Check(usage, item, true); err != nil {
			t.Fatalf("%s: %v", item.Name, err)
		}
		usage.Attachments++
		usage.Bytes += item.Size
	}
	third := sized("three.bin", 200<<20)
	if code := docfile.CodeOf(Check(usage, third, true)); code != docfile.CodeLimitExceeded {
		t.Fatalf("third 200MB item: code = %q, want %q", code, docfile.CodeLimitExceeded)
	}
}
