package docfile

import (
	"archive/zip"
	"io"
	"os"
	"path/filepath"
)

// ReadFileSlice returns up to length bytes of the file at path starting at
// offset, its size and whether the slice reached the end. A pending attachment
// is still a file on disk, so it is read the same way a container entry is,
// one block at a time (spec 4.2.5, R-5.4.4).
func ReadFileSlice(path string, offset int64, length int) ([]byte, int64, bool, error) {
	if length <= 0 || length > ChunkSize {
		return nil, 0, false, errorf(CodeBadArg, "chunk length %d is outside 1-%d", length, ChunkSize)
	}
	if offset < 0 {
		return nil, 0, false, errorf(CodeBadArg, "chunk offset %d is negative", offset)
	}
	src, err := os.Open(path)
	if err != nil {
		base := filepath.Base(path)
		if os.IsNotExist(err) {
			// E_FILE_MISSING: the source of a pending attachment was moved away
			// before the first save, the same code a save reports for it.
			return nil, 0, false, errorf(CodeFileMissing, "pending attachment %q is gone", base)
		}
		return nil, 0, false, errorf(CodeIO, "open pending attachment %q: %v", base, err)
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil {
		return nil, 0, false, errorf(CodeIO, "stat pending attachment: %v", err)
	}
	total := info.Size()
	if offset > total {
		return nil, 0, false, errorf(CodeBadArg, "chunk offset %d is past the %d byte file", offset, total)
	}
	buf := make([]byte, length)
	n, err := src.ReadAt(buf, offset)
	switch err {
	case nil:
		return buf[:n], total, offset+int64(n) >= total, nil
	case io.EOF:
		return buf[:n], total, true, nil
	default:
		return nil, 0, false, errorf(CodeIO, "read pending attachment: %v", err)
	}
}

// ReadDataSlice returns up to length bytes of data starting at offset, its size
// and whether the slice reached the end. Pasted bytes live in memory, so they
// are sliced directly instead of opening a file (M3-T5).
func ReadDataSlice(data []byte, offset int64, length int) ([]byte, int64, bool, error) {
	if length <= 0 || length > ChunkSize {
		return nil, 0, false, errorf(CodeBadArg, "chunk length %d is outside 1-%d", length, ChunkSize)
	}
	if offset < 0 {
		return nil, 0, false, errorf(CodeBadArg, "chunk offset %d is negative", offset)
	}
	total := int64(len(data))
	if offset > total {
		return nil, 0, false, errorf(CodeBadArg, "chunk offset %d is past the %d byte payload", offset, total)
	}
	end := offset + int64(length)
	if end > total {
		end = total
	}
	return data[offset:end], total, end >= total, nil
}

// ReadAssetSlice returns up to length bytes of entry starting at offset, the
// entry's declared size and whether the slice reached the end of the entry.
// Only the requested slice is ever held in memory, so reading one block of a
// 200MB attachment costs a block (spec 4.2.5, R-5.4.4).
//
// The whole container is never verified here: the open pipeline already did
// that and recorded damaged entries in Skipped, which the session turns into
// E_ATTACH_CORRUPT before any byte is read (design 2.4.5).
func ReadAssetSlice(path, entry string, offset int64, length int) ([]byte, int64, bool, error) {
	if length <= 0 || length > ChunkSize {
		return nil, 0, false, errorf(CodeBadArg, "chunk length %d is outside 1-%d", length, ChunkSize)
	}
	if offset < 0 {
		return nil, 0, false, errorf(CodeBadArg, "chunk offset %d is negative", offset)
	}
	src, err := os.Open(path)
	if err != nil {
		return nil, 0, false, errorf(CodeIO, "open container: %v", err)
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil {
		return nil, 0, false, errorf(CodeIO, "stat container: %v", err)
	}
	zr, err := zip.NewReader(src, info.Size())
	if err != nil {
		return nil, 0, false, errorf(CodeNotDoci, "not a doci container: %v", err)
	}
	if err := CheckStructure(zr.File); err != nil {
		return nil, 0, false, err
	}
	var f *zip.File
	for _, candidate := range zr.File {
		if candidate.Name == entry {
			f = candidate
			break
		}
	}
	if f == nil {
		return nil, 0, false, errorf(CodeAttachMissing, "entry %q is missing", entry)
	}
	total := int64(f.UncompressedSize64)
	if total > MaxAttachmentSize {
		return nil, 0, false, errorf(CodeContainerBomb, "entry %q declares %d bytes, limit is %d",
			entry, total, int64(MaxAttachmentSize))
	}
	if offset > total {
		return nil, 0, false, errorf(CodeBadArg, "chunk offset %d is past the %d byte entry", offset, total)
	}
	rc, err := f.Open()
	if err != nil {
		return nil, 0, false, errorf(CodeIO, "open entry %q: %v", entry, err)
	}
	defer rc.Close()

	// Skipped bytes still pass the guard: a stream that claims to be shorter
	// than it is must fail here, not in the caller (design 2.3.2-6).
	guard := (&Budget{}).Guard(total)
	if offset > 0 {
		skipped, cerr := io.CopyN(io.Discard, rc, offset)
		if cerr != nil {
			return nil, 0, false, errorf(CodeAttachCorrupt, "entry %q ended after %d of %d bytes",
				entry, skipped, total)
		}
		if gerr := guard.Consume(int(skipped)); gerr != nil {
			return nil, 0, false, gerr
		}
	}

	buf := make([]byte, length)
	n, err := io.ReadFull(rc, buf)
	if n > 0 {
		if gerr := guard.Consume(n); gerr != nil {
			return nil, 0, false, gerr
		}
	}
	switch err {
	case nil:
		return buf[:n], total, offset+int64(n) >= total, nil
	case io.EOF, io.ErrUnexpectedEOF:
		return buf[:n], total, true, nil
	default:
		return nil, 0, false, errorf(CodeIO, "read entry %q: %v", entry, err)
	}
}
