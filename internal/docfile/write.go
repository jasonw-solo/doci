package docfile

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"io"
	"sort"
	"strconv"
)

// DeflateThreshold is the uncompressed size below which an attachment that is
// not already a compressed format is deflated (spec 6.1.4).
const DeflateThreshold = 4 << 20

// compressedExts lists extensions whose payload is already compressed, so
// deflating them saves nothing (design 2.3.2-1). The decision depends on the
// extension and the size only, never on a compression trial, so that the same
// input always produces the same container (spec 4.6.9).
var compressedExts = map[string]bool{
	"png": true, "jpg": true, "jpeg": true, "gif": true, "webp": true,
	"zip": true, "xlsx": true, "docx": true, "pptx": true,
	"pdf": true, "mp4": true, "mp3": true, "7z": true, "rar": true, "gz": true,
}

// AssetInput is one attachment payload to write. Write derives its size,
// digests and entry name, so callers only supply identity and bytes.
type AssetInput struct {
	ID   string
	Ext  string
	Data []byte
}

// CompressMethod decides how an entry is stored. The returned name is used
// both for the ZIP header and for the manifest record, so the two can never
// disagree (design 2.3.2-1).
func CompressMethod(path string, size int64) string {
	switch path {
	case EntryDocument, EntryContent, EntryManifest:
		return MethodDeflate
	}
	_, ext, ok := splitAttachmentEntry(path)
	if !ok || size >= DeflateThreshold || compressedExts[ext] {
		return MethodStored
	}
	return MethodDeflate
}

// Write serializes a container into w in the fixed entry order: document.json,
// content.md, assets by ascending id, then manifest.json (spec 6.1.8).
//
// Every entry is compressed up front, so its compressed size is known before
// the manifest is built. That removes the need to rewrite anything: the
// digest of document.json covers the canonical manifest core only (D-C1).
//
// The caller supplies attachment identity (id, name, mime) in doc.Attachments
// and the bytes in assets; Write fills size, digest and entry and returns the
// completed document. Content newlines are normalized to LF and a leading BOM
// is dropped (spec 6.1.3).
func Write(w io.Writer, doc Document, content []byte, assets []AssetInput) (*Document, error) {
	body := normalizeNewlines(content)

	byID := make(map[string]Attachment, len(doc.Attachments))
	for _, a := range doc.Attachments {
		if _, dup := byID[a.ID]; dup {
			return nil, errorf(CodeBadArg, "duplicate attachment id %q", a.ID)
		}
		byID[a.ID] = a
	}
	if len(assets) != len(doc.Attachments) {
		return nil, errorf(CodeBadArg, "%d asset payloads for %d attachment records",
			len(assets), len(doc.Attachments))
	}

	sorted := make([]AssetInput, len(assets))
	copy(sorted, assets)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].ID < sorted[j].ID })

	records := make([]Attachment, len(doc.Attachments))
	copy(records, doc.Attachments)
	pos := make(map[string]int, len(records))
	for i := range records {
		pos[records[i].ID] = i
	}

	payloads := make(map[string][]byte, len(sorted)+3)
	assetEntries := make([]Entry, 0, len(sorted))
	for _, a := range sorted {
		if _, ok := byID[a.ID]; !ok {
			return nil, errorf(CodeBadArg, "asset %q has no attachment record", a.ID)
		}
		if len(a.Data) == 0 {
			return nil, errorf(CodeAttachEmpty, "asset %q is empty", a.ID)
		}
		path := AssetEntry(a.ID, a.Ext)
		if _, dup := payloads[path]; dup {
			return nil, errorf(CodeBadArg, "duplicate asset path %q", path)
		}
		entry, payload, err := prepareEntry(path, a.Data)
		if err != nil {
			return nil, err
		}
		payloads[path] = payload
		assetEntries = append(assetEntries, entry)

		meta := records[pos[a.ID]]
		meta.Size = entry.UncompressedSize
		meta.Digest = FormatDigest(entry.SHA256)
		meta.Entry = path
		records[pos[a.ID]] = meta
	}

	contentEntry, contentPayload, err := prepareEntry(EntryContent, body)
	if err != nil {
		return nil, err
	}
	payloads[EntryContent] = contentPayload

	core := Manifest{Algorithm: Algorithm{CRC32: AlgorithmCRC32, SHA256: AlgorithmSHA256}}
	core.Entries = append(core.Entries, assetEntries...)
	core.Entries = append(core.Entries, contentEntry)
	sort.Slice(core.Entries, func(i, j int) bool { return core.Entries[i].Path < core.Entries[j].Path })

	digest, err := ContainerDigest(&core)
	if err != nil {
		return nil, err
	}

	doc.Attachments = records
	doc.ContainerDigest = digest
	if err := doc.Validate(); err != nil {
		return nil, err
	}
	rawDoc, err := marshalCanonical(doc)
	if err != nil {
		return nil, err
	}
	docEntry, docPayload, err := prepareEntry(EntryDocument, rawDoc)
	if err != nil {
		return nil, err
	}
	payloads[EntryDocument] = docPayload

	full := Manifest{Algorithm: core.Algorithm}
	full.Entries = append(full.Entries, core.Entries...)
	full.Entries = append(full.Entries, docEntry)
	sort.Slice(full.Entries, func(i, j int) bool { return full.Entries[i].Path < full.Entries[j].Path })
	rawManifest, err := marshalCanonical(full)
	if err != nil {
		return nil, err
	}
	manifestEntry, manifestPayload, err := prepareEntry(EntryManifest, rawManifest)
	if err != nil {
		return nil, err
	}
	payloads[EntryManifest] = manifestPayload

	zw := zip.NewWriter(w)
	order := make([]Entry, 0, len(assetEntries)+3)
	order = append(order, docEntry, contentEntry)
	order = append(order, assetEntries...)
	order = append(order, manifestEntry)
	for _, e := range order {
		crc, err := strconv.ParseUint(e.CRC32, 16, 32)
		if err != nil {
			return nil, errorf(CodeIO, "crc32 %q: %v", e.Path, err)
		}
		header := &zip.FileHeader{
			Name:               e.Path,
			Method:             zipMethod(e.Method),
			CRC32:              uint32(crc),
			CompressedSize64:   uint64(e.CompressedSize),
			UncompressedSize64: uint64(e.UncompressedSize),
		}
		fw, err := zw.CreateRaw(header)
		if err != nil {
			return nil, errorf(CodeIO, "zip create %q: %v", e.Path, err)
		}
		if _, err := fw.Write(payloads[e.Path]); err != nil {
			return nil, errorf(CodeIO, "zip write %q: %v", e.Path, err)
		}
	}
	if err := zw.Close(); err != nil {
		return nil, errorf(CodeIO, "zip close: %v", err)
	}
	return &doc, nil
}

// prepareEntry compresses one entry and returns its manifest record plus the
// bytes to put in the ZIP. The compressed size is measured, so the record and
// the payload cannot disagree (design 2.3.2-1).
func prepareEntry(path string, data []byte) (Entry, []byte, error) {
	crc, sha := Digest(data)
	entry := Entry{
		Path:             path,
		Method:           CompressMethod(path, int64(len(data))),
		UncompressedSize: int64(len(data)),
		CRC32:            crc,
		SHA256:           sha,
	}
	if entry.Method == MethodStored {
		entry.CompressedSize = entry.UncompressedSize
		return entry, data, nil
	}
	var buf bytes.Buffer
	fw, err := flate.NewWriter(&buf, flate.DefaultCompression)
	if err != nil {
		return Entry{}, nil, errorf(CodeIO, "deflate %q: %v", path, err)
	}
	if _, err := fw.Write(data); err != nil {
		return Entry{}, nil, errorf(CodeIO, "deflate %q: %v", path, err)
	}
	if err := fw.Close(); err != nil {
		return Entry{}, nil, errorf(CodeIO, "deflate %q: %v", path, err)
	}
	entry.CompressedSize = int64(buf.Len())
	return entry, buf.Bytes(), nil
}

// zipMethod maps a recorded method name to the ZIP header constant.
func zipMethod(method string) uint16 {
	if method == MethodStored {
		return zip.Store
	}
	return zip.Deflate
}

// normalizeNewlines drops a leading UTF-8 BOM and converts CRLF and lone CR
// to LF, so content.md is always UTF-8 without BOM and LF only (spec 6.1.3,
// 6.3.1).
func normalizeNewlines(b []byte) []byte {
	b = bytes.TrimPrefix(b, []byte{0xEF, 0xBB, 0xBF})
	if !bytes.ContainsRune(b, '\r') {
		return b
	}
	out := make([]byte, 0, len(b))
	for i := 0; i < len(b); i++ {
		if b[i] != '\r' {
			out = append(out, b[i])
			continue
		}
		if i+1 < len(b) && b[i+1] == '\n' {
			continue
		}
		out = append(out, '\n')
	}
	return out
}
