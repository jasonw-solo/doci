// Package attach owns the attachment domain rules: the 8 character identifier
// and the normalised entry extension (spec 6.4). Digest, de-duplication and the
// size limits live here too (design 1.1.2-C).
//
// The package never writes the ZIP container and never reads the file system:
// callers hand it paths, bytes and digests, and only docfile knows the layout.
package attach

import (
	"crypto/rand"

	"github.com/jasonw-solo/doci/internal/docfile"
)

// IDLength is the fixed identifier length (spec 6.4.1).
const IDLength = 8

// MaxIDAttempts bounds the collision retries of NewUniqueID (design 2.3.6-5);
// one more collision than that is an internal error, not a user-facing one.
const MaxIDAttempts = 8

// idAlphabet is base36 in ascending order, so a modulo draw stays readable.
const idAlphabet = "0123456789abcdefghijklmnopqrstuvwxyz"

// idSpace is 36^8, the number of distinct identifiers: 2821109907456, still
// below the 2^48 a six byte draw can reach.
const idSpace = 2821109907456

// NewID returns one identifier: six bytes from crypto/rand reduced modulo 36^8
// and written in base36, left padded to eight characters (design 2.3.6-5).
// Every result matches [a-z0-9]{8}.
func NewID() (string, error) {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		return "", docfile.NewError(docfile.CodeInternal, "attach: random source: "+err.Error())
	}
	v := uint64(0)
	for _, b := range buf {
		v = v<<8 | uint64(b)
	}
	v %= idSpace
	out := make([]byte, IDLength)
	for i := IDLength - 1; i >= 0; i-- {
		out[i] = idAlphabet[v%36]
		v /= 36
	}
	return string(out), nil
}

// NewUniqueID returns the first identifier NewID draws that used reports as
// free. used must cover both the identifiers of the document and the entry
// names under assets/, because a stale entry can collide on its own; nil used
// accepts any draw. An always-colliding used yields E_INTERNAL after
// MaxIDAttempts draws (design 2.3.6-5).
func NewUniqueID(used func(id string) bool) (string, error) {
	for i := 0; i < MaxIDAttempts; i++ {
		id, err := NewID()
		if err != nil {
			return "", err
		}
		if used == nil || !used(id) {
			return id, nil
		}
	}
	return "", docfile.NewError(docfile.CodeInternal, "attach: identifier collided 8 times")
}
