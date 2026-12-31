package attach

import (
	"strconv"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// Insert limits. The container ceilings are the ones docfile enforces on write
// (spec 6.4.4); ConfirmThreshold is the size above which an insert needs the
// author's second confirmation (spec 5.3.3-1, R-5.3.5).
const (
	MaxAttachmentSize = docfile.MaxAttachmentSize
	MaxContainerSize  = docfile.MaxContainerSize
	MaxAttachments    = docfile.MaxAttachments
	ConfirmThreshold  = 20 << 20
)

// Usage is what the document already holds: the attachment count and the bytes of
// the source plus every payload. Inserting an item adds one to Attachments and
// item.Size to Bytes.
type Usage struct {
	Attachments int
	Bytes       int64
}

// Check reports whether item may join the document under usage. The order is the
// order the author meets the limits: an empty file, an oversized one, the size
// that needs confirmation, then the 509 record and 512MB ceilings. The returned
// error carries the code of design 2.7 so the page can branch on it.
func Check(usage Usage, item Item, allowLarge bool) error {
	if item.Size <= 0 {
		return docfile.NewError(docfile.CodeAttachEmpty, "attach: "+item.Name+" is empty")
	}
	if item.Size > MaxAttachmentSize {
		return docfile.NewError(docfile.CodeAttachTooLarge,
			"attach: "+item.Name+" is "+strconv.FormatInt(item.Size>>20, 10)+" MB")
	}
	if item.Size > ConfirmThreshold && !allowLarge {
		return docfile.NewError(docfile.CodeConfirmRequired,
			"attach: "+item.Name+" is "+strconv.FormatInt(item.Size>>20, 10)+" MB")
	}
	if usage.Attachments+1 > MaxAttachments {
		return docfile.NewError(docfile.CodeLimitExceeded,
			"attach: "+strconv.Itoa(usage.Attachments)+" records already, 509 allowed")
	}
	if usage.Bytes+item.Size > MaxContainerSize {
		return docfile.NewError(docfile.CodeLimitExceeded,
			"attach: document would be "+
				strconv.FormatInt((usage.Bytes+item.Size)>>20, 10)+" MB")
	}
	return nil
}
