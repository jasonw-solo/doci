package docfile

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"hash"
	"hash/crc32"
	"io"
)

// ChunkReader consumes one ZIP entry in blocks of at most ChunkSize bytes and
// accumulates CRC32/SHA-256 while it goes, so an attachment never has to be
// held in memory in one piece (design 2.3.2-6, spec 4.2.5).
type ChunkReader struct {
	file  *zip.File
	rc    io.ReadCloser
	guard *StreamGuard
	sha   hash.Hash
	crc   hash.Hash32
	total int64
	done  bool
}

// NewChunkReader opens entry f for chunked reading. Any declared-size
// violation is reported as a bomb while the stream is consumed.
func NewChunkReader(f *zip.File, budget *Budget) (*ChunkReader, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, errorf(CodeIO, "open entry %q: %v", f.Name, err)
	}
	return &ChunkReader{
		file:  f,
		rc:    rc,
		guard: budget.Guard(int64(f.UncompressedSize64)),
		sha:   sha256.New(),
		crc:   crc32.NewIEEE(),
	}, nil
}

// ReadChunk returns the next block of at most length bytes, or io.EOF once the
// entry is exhausted. A length outside 1-ChunkSize is a bad argument.
func (c *ChunkReader) ReadChunk(length int) ([]byte, error) {
	if length <= 0 || length > ChunkSize {
		return nil, errorf(CodeBadArg, "chunk length %d is outside 1-%d", length, ChunkSize)
	}
	if c.done {
		return nil, io.EOF
	}
	buf := make([]byte, length)
	n, err := io.ReadFull(c.rc, buf)
	if n > 0 {
		if gerr := c.guard.Consume(n); gerr != nil {
			return nil, gerr
		}
		c.sha.Write(buf[:n])
		c.crc.Write(buf[:n])
		c.total += int64(n)
	}
	switch err {
	case nil:
		return buf[:n], nil
	case io.EOF, io.ErrUnexpectedEOF:
		c.done = true
		if n == 0 {
			return nil, io.EOF
		}
		return buf[:n], nil
	default:
		return nil, errorf(CodeIO, "read entry %q: %v", c.file.Name, err)
	}
}

// Digests returns the manifest record measured from the bytes read so far. It
// is only final once ReadChunk reported io.EOF or Complete is true.
func (c *ChunkReader) Digests() Entry {
	return Entry{
		Path:             c.file.Name,
		UncompressedSize: c.total,
		CRC32:            fmt.Sprintf("%08x", c.crc.Sum32()),
		SHA256:           hex.EncodeToString(c.sha.Sum(nil)),
	}
}

// Complete reports whether the whole entry has been consumed.
func (c *ChunkReader) Complete() bool { return c.done }

// Close releases the entry stream.
func (c *ChunkReader) Close() error { return c.rc.Close() }
