package docfile

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash/crc32"
)

// Digest returns the CRC32 (IEEE 802.3) and SHA-256 (FIPS 180-4) of data as
// lowercase hex, the two forms recorded in manifest.json (spec 6.1.5).
func Digest(data []byte) (crc32Hex, sha256Hex string) {
	sum := sha256.Sum256(data)
	return fmt.Sprintf("%08x", crc32.ChecksumIEEE(data)), hex.EncodeToString(sum[:])
}

// ContainerDigest computes document.json.containerDigest from a manifest: the
// SHA-256 of the canonical manifest bytes without the document.json entry
// (design 2.3.2-4, decision D-C1). The exclusion breaks the digest cycle and
// does not weaken the check: any change to content.md or an asset still
// changes the result.
func ContainerDigest(m *Manifest) (string, error) {
	core, err := manifestCore(m)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(core)
	return FormatDigest(hex.EncodeToString(sum[:])), nil
}

// manifestCore renders the canonical bytes covered by containerDigest.
func manifestCore(m *Manifest) ([]byte, error) {
	core := Manifest{Algorithm: m.Algorithm}
	for _, e := range m.Entries {
		if e.Path == EntryDocument {
			continue
		}
		core.Entries = append(core.Entries, e)
	}
	// core excludes document.json, so it may hold fewer entries than a full
	// manifest and Manifest.Validate does not apply here.
	return marshalCanonical(core)
}

// marshalCanonical renders compact JSON in struct field order, the fixed key
// order that makes the same content produce the same bytes (design 2.3.2-3).
// encoding/json emits fields in declaration order, no indentation and no
// trailing space, so the struct tags define the canonical form.
func marshalCanonical(v any) ([]byte, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, errorf(CodeIO, "marshal container metadata: %v", err)
	}
	return raw, nil
}

// ManifestBytes renders manifest.json in canonical form. The same bytes are
// written to the container and used for the containerDigest computation.
func ManifestBytes(m *Manifest) ([]byte, error) {
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return marshalCanonical(m)
}
