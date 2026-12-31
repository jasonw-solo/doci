package attach

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// StreamBuffer is the copy buffer used while hashing a file. Attachment bytes
// never enter memory: a 256MB file costs this buffer and nothing more (M3-T2).
const StreamBuffer = 64 << 10

// FallbackName is recorded when pasted bytes arrive without a name (R-5.3.3);
// ExtOf then yields DefaultExt and the payload stays insertable.
const FallbackName = "未命名附件"

// Item is one attachment whose payload has not entered the container yet. Path
// names the source file for a file picked from disk, Data carries pasted bytes,
// and exactly one of them is set. The identifier is drawn when the item is
// registered, so a failed hash never reserves one.
type Item struct {
	Name   string
	Ext    string
	Size   int64
	MIME   string
	Digest string
	Path   string
	Data   []byte
}

// Attachment returns the document.json record for id. Size, digest and entry are
// already known, so the record is complete before the first save.
func (i Item) Attachment(id string) docfile.Attachment {
	return docfile.Attachment{
		ID:     id,
		Name:   i.Name,
		Size:   i.Size,
		MIME:   i.MIME,
		Digest: i.Digest,
		Entry:  docfile.AssetEntry(id, i.Ext),
	}
}

// FileItem hashes one file from disk. The size and digest come from a single
// streaming pass and the payload never enters memory (M3-T2). A missing file is
// E_FILE_MISSING, a directory E_BAD_ARG and an empty file E_ATTACH_EMPTY, so the
// page can tell the three apart.
func FileItem(path string) (Item, error) {
	info, err := os.Stat(path)
	if err != nil {
		base := filepath.Base(path)
		if os.IsNotExist(err) {
			return Item{}, docfile.NewError(docfile.CodeFileMissing, "attach: "+base+" is gone")
		}
		return Item{}, docfile.NewError(docfile.CodeIO, "attach: stat "+base+": "+err.Error())
	}
	name := filepath.Base(path)
	if !info.Mode().IsRegular() {
		return Item{}, docfile.NewError(docfile.CodeBadArg, "attach: "+name+" is not a file")
	}
	digest, size, err := HashFile(path)
	if err != nil {
		return Item{}, err
	}
	return Item{
		Name:   name,
		Ext:    ExtOf(name),
		Size:   size,
		MIME:   MIMEOf(name),
		Digest: digest,
		Path:   path,
	}, nil
}

// HashFile returns the SHA-256 of the file at path in the recorded form plus the
// number of bytes read. One StreamBuffer chunk is held at a time.
func HashFile(path string) (string, int64, error) {
	base := filepath.Base(path)
	f, err := os.Open(path)
	if err != nil {
		return "", 0, docfile.NewError(docfile.CodeIO, "attach: open "+base+": "+err.Error())
	}
	defer f.Close()
	sum := sha256.New()
	buf := make([]byte, StreamBuffer)
	n := int64(0)
	for {
		read, err := f.Read(buf)
		if read > 0 {
			sum.Write(buf[:read])
			n += int64(read)
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", 0, docfile.NewError(docfile.CodeIO, "attach: read "+base+": "+err.Error())
		}
	}
	if n == 0 {
		// E_ATTACH_EMPTY: a zero byte attachment is refused before it can reach
		// the container, so no 0 byte entry is ever written.
		return "", 0, docfile.NewError(docfile.CodeAttachEmpty, "attach: "+base+" is empty")
	}
	return docfile.FormatDigest(hex.EncodeToString(sum.Sum(nil))), n, nil
}

// BytesItem builds the item for pasted bytes: the digest covers the buffer
// itself, and the bytes are kept until the next save writes them.
func BytesItem(name string, data []byte) (Item, error) {
	if len(data) == 0 {
		return Item{}, docfile.NewError(docfile.CodeAttachEmpty, "attach: pasted data is empty")
	}
	if name == "" {
		name = FallbackName
	}
	sum := sha256.Sum256(data)
	return Item{
		Name:   name,
		Ext:    ExtOf(name),
		Size:   int64(len(data)),
		MIME:   MIMEOf(name),
		Digest: docfile.FormatDigest(hex.EncodeToString(sum[:])),
		Data:   data,
	}, nil
}
