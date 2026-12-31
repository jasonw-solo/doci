package docfile

import (
	"archive/zip"
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// ChunkSize is the largest block a single read call hands out (spec 4.2.5).
const ChunkSize = 4 << 20

// WarnAttachSkipped reports that at least one attachment failed verification
// and was left out of the usable set (design 2.7).
const WarnAttachSkipped = "WARN_ATTACH_SKIPPED"

// Open progress stages shown by the page for containers over 100MB
// (R-5.5.9, design 2.1.4(2)).
const (
	StageManifest    = "读取清单"
	StageDigest      = "校验摘要"
	StageContent     = "载入正文"
	StageAttachments = "载入附件索引"
	StageReady       = "完成"
)

// ReadOptions carries the optional progress and cancellation hooks of one open
// (R-5.5.9). The zero value reads without progress and never cancels.
type ReadOptions struct {
	// Progress receives a monotonically non-decreasing percent (0-100), the
	// current stage label and the container size in bytes.
	Progress func(percent int, stage string, total int64)
	// Cancelled is checked once per read chunk (every 4MB); returning true
	// stops the read with CodeCancel.
	Cancelled func() bool
}

// reportProgress forwards one progress point when a hook is installed.
func reportProgress(opts ReadOptions, percent int, stage string, total int64) {
	if opts.Progress != nil {
		opts.Progress(percent, stage, total)
	}
}

// checkCancelled turns a cancel flag into CodeCancel.
func checkCancelled(opts ReadOptions) error {
	if opts.Cancelled != nil && opts.Cancelled() {
		return errorf(CodeCancel, "open cancelled")
	}
	return nil
}

// SkippedEntry names one attachment that failed verification. The document
// still opens; the attachment shows a "damaged" badge (spec 4.2.5).
type SkippedEntry struct {
	Entry  string `json:"entry"`
	Reason string `json:"reason"`
}

// LoadResult is everything a successful open produces: the decoded document,
// the authoritative markdown source, the read-only state and the non-fatal
// diagnostics that the shell shows in the status bar.
type LoadResult struct {
	Document *Document
	Content  []byte
	ReadOnly bool
	Warnings []string
	Skipped  []SkippedEntry
}

// ReadFile opens path and reads its container (design 2.5 open pipeline). The
// extension gate runs first, so a file that is not named .doci never reaches
// the ZIP parser.
func ReadFile(path string) (*LoadResult, error) {
	return ReadFileWith(path, ReadOptions{})
}

// ReadFileWith is ReadFile with the progress and cancellation hooks of
// R-5.5.9. The read-only attribute is the last step of the pipeline.
func ReadFileWith(path string, opts ReadOptions) (*LoadResult, error) {
	if !strings.EqualFold(filepath.Ext(path), ".doci") {
		return nil, errorf(CodeNotDoci, "%s does not have the .doci extension", filepath.Base(path))
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errorf(CodeIO, "open %s: %v", filepath.Base(path), err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, errorf(CodeIO, "stat %s: %v", filepath.Base(path), err)
	}
	res, err := read(f, info.Size(), opts)
	if err != nil {
		return nil, err
	}
	// Step 9: the read-only attribute downgrades the session; it never fails
	// the open (design 2.5 step 9).
	if info.Mode().Perm()&0200 == 0 {
		res.ReadOnly = true
	}
	return res, nil
}

// Read parses one container of size bytes from r. Steps 2-8 of the open
// pipeline run here in a fixed order; every limit is tracked while streaming,
// never taken from the central directory afterwards (design 2.3.2-6).
func Read(r io.ReaderAt, size int64) (*LoadResult, error) {
	return read(r, size, ReadOptions{})
}

// read is the pipeline behind Read and ReadFileWith.
func read(r io.ReaderAt, size int64, opts ReadOptions) (*LoadResult, error) {
	if size > MaxContainerSize {
		return nil, errorf(CodeContainerBomb,
			"container is %d bytes, limit is %d", size, int64(MaxContainerSize))
	}
	reportProgress(opts, 0, StageManifest, size)
	zr, err := zip.NewReader(r, size)
	if err != nil {
		return nil, errorf(CodeNotDoci, "not a doci container: %v", err)
	}
	reportProgress(opts, 10, StageManifest, size)

	// Steps 3-4: entry-name safety, structure and the declared-size budget.
	// All of them judge the central directory only, before any content is read.
	if err := CheckStructure(zr.File); err != nil {
		return nil, err
	}
	reportProgress(opts, 20, StageManifest, size)
	budget := &Budget{}
	byName := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		if err := budget.AddEntry(f.Name, f.UncompressedSize64, f.CompressedSize64); err != nil {
			return nil, err
		}
		byName[f.Name] = f
	}
	reportProgress(opts, 30, StageManifest, size)

	rawManifest, err := readEntry(byName[EntryManifest], budget, opts)
	if err != nil {
		return nil, err
	}
	manifest, err := DecodeManifest(rawManifest)
	if err != nil {
		return nil, err
	}
	if err := checkManifestCoverage(manifest, zr.File); err != nil {
		return nil, err
	}
	reportProgress(opts, 35, StageManifest, size)

	// The document digest is checked before decoding so that any edit to
	// document.json reports integrity, not whichever field happens to break
	// first.
	rawDoc, err := readEntry(byName[EntryDocument], budget, opts)
	if err != nil {
		return nil, err
	}
	if err := checkFixedDigest(manifest, EntryDocument, rawDoc); err != nil {
		return nil, err
	}
	reportProgress(opts, 50, StageDigest, size)
	doc, err := DecodeDocument(rawDoc)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(zr.File))
	for _, f := range zr.File {
		names = append(names, f.Name)
	}
	if err := CheckMeta(doc, names); err != nil {
		return nil, err
	}

	// Step 5: the version gate decides whether the session can be written.
	status, err := CheckFormatVersion(doc.FormatVersion)
	if err != nil {
		return nil, err
	}
	reportProgress(opts, 55, StageDigest, size)

	// Steps 6-7: the authoritative source and then the whole-container digest.
	reportProgress(opts, 60, StageContent, size)
	content, err := readEntry(byName[EntryContent], budget, opts)
	if err != nil {
		return nil, err
	}
	if err := checkFixedDigest(manifest, EntryContent, content); err != nil {
		return nil, err
	}
	if err := checkContainerDigest(manifest, doc); err != nil {
		return nil, err
	}

	// Step 8: attachments stream through their digests; a damaged one is
	// skipped, a bomb aborts the whole read.
	skipped, err := verifyAttachments(manifest, byName, budget, opts, size)
	if err != nil {
		return nil, err
	}
	reportProgress(opts, 100, StageReady, size)

	res := &LoadResult{
		Document: doc,
		Content:  content,
		ReadOnly: status.ReadOnly,
		Warnings: []string{},
		Skipped:  skipped,
	}
	if status.Code != "" {
		res.Warnings = append(res.Warnings, status.Code)
	}
	if len(skipped) > 0 {
		res.Warnings = append(res.Warnings, WarnAttachSkipped)
	}
	return res, nil
}

// readEntry reads one entry fully, never trusting its declared size: the guard
// fails the read as soon as the stream grows past the declaration. The cancel
// flag is checked once per chunk (every 4MB) (design 2.1.4(2)).
func readEntry(f *zip.File, budget *Budget, opts ReadOptions) ([]byte, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, errorf(CodeIO, "open entry %q: %v", f.Name, err)
	}
	defer rc.Close()
	guard := budget.Guard(int64(f.UncompressedSize64))
	var buf bytes.Buffer
	chunk := make([]byte, ChunkSize)
	for {
		if err := checkCancelled(opts); err != nil {
			return nil, err
		}
		n, err := rc.Read(chunk)
		if n > 0 {
			if gerr := guard.Consume(n); gerr != nil {
				return nil, gerr
			}
			buf.Write(chunk[:n])
		}
		if err == io.EOF {
			return buf.Bytes(), nil
		}
		if err != nil {
			return nil, errorf(CodeIO, "read entry %q: %v", f.Name, err)
		}
	}
}

// verifyStream consumes one entry without keeping it in memory. It reuses the
// chunk reader so that digests have exactly one implementation. onRead, when
// set, receives the size of every block so the caller can report progress.
func verifyStream(f *zip.File, budget *Budget, opts ReadOptions, onRead func(int)) (Entry, error) {
	cr, err := NewChunkReader(f, budget)
	if err != nil {
		return Entry{}, err
	}
	defer cr.Close()
	for {
		if err := checkCancelled(opts); err != nil {
			return Entry{}, err
		}
		data, err := cr.ReadChunk(ChunkSize)
		if err != nil {
			if err == io.EOF {
				return cr.Digests(), nil
			}
			return Entry{}, err
		}
		if onRead != nil {
			onRead(len(data))
		}
	}
}

// verifyAttachments checks every assets/ record against its manifest digest.
// A mismatch or a read failure becomes a Skipped entry; only a bomb or a
// cancellation aborts. Progress runs from 65 to 95 percent by bytes processed.
func verifyAttachments(m *Manifest, byName map[string]*zip.File,
	budget *Budget, opts ReadOptions, total int64) ([]SkippedEntry, error) {
	skipped := []SkippedEntry{}
	var assetBytes int64
	for _, rec := range m.Entries {
		if strings.HasPrefix(rec.Path, AssetsDir) {
			assetBytes += rec.UncompressedSize
		}
	}
	processed := int64(0)
	last := 65
	report := func(percent int) {
		if percent > last {
			last = percent
			reportProgress(opts, percent, StageAttachments, total)
		}
	}
	reportProgress(opts, 65, StageAttachments, total)
	for _, rec := range m.Entries {
		if !strings.HasPrefix(rec.Path, AssetsDir) {
			continue
		}
		f, ok := byName[rec.Path]
		if !ok {
			skipped = append(skipped, SkippedEntry{Entry: rec.Path, Reason: "entry is missing"})
			continue
		}
		got, err := verifyStream(f, budget, opts, func(n int) {
			processed += int64(n)
			if assetBytes > 0 {
				p := 65 + int(processed*30/assetBytes)
				if p > 95 {
					p = 95
				}
				report(p)
			}
		})
		if err != nil {
			if CodeOf(err) == CodeContainerBomb || CodeOf(err) == CodeCancel {
				return nil, err
			}
			skipped = append(skipped, SkippedEntry{Entry: rec.Path, Reason: "stream read failed"})
			continue
		}
		if reason := mismatchReason(rec, got); reason != "" {
			skipped = append(skipped, SkippedEntry{Entry: rec.Path, Reason: reason})
		}
	}
	report(95)
	return skipped, nil
}

// mismatchReason compares an expected manifest record with the measured one.
func mismatchReason(want, got Entry) string {
	if want.UncompressedSize != got.UncompressedSize {
		return "size mismatch"
	}
	if want.CRC32 != got.CRC32 {
		return "crc32 mismatch"
	}
	if want.SHA256 != got.SHA256 {
		return "sha256 mismatch"
	}
	return ""
}

// checkManifestCoverage requires the manifest to record every entry except
// itself, with no record for an entry that does not exist (spec 6.5.3).
func checkManifestCoverage(m *Manifest, files []*zip.File) error {
	recorded := make(map[string]struct{}, len(m.Entries))
	for _, e := range m.Entries {
		recorded[e.Path] = struct{}{}
	}
	for _, f := range files {
		if f.Name == EntryManifest {
			continue
		}
		if _, ok := recorded[f.Name]; !ok {
			return errorf(CodeContainerStructure, "entry %q is not recorded in manifest.json", f.Name)
		}
	}
	if len(recorded) != len(files)-1 {
		return errorf(CodeContainerStructure,
			"manifest.json records %d entries, container holds %d", len(recorded), len(files)-1)
	}
	return nil
}

// checkFixedDigest compares one fixed entry against its manifest record.
func checkFixedDigest(m *Manifest, path string, data []byte) error {
	rec, ok := entryOf(m, path)
	if !ok {
		return errorf(CodeContainerStructure, "manifest.json does not record %q", path)
	}
	crc, sha := Digest(data)
	if crc != rec.CRC32 || sha != rec.SHA256 || int64(len(data)) != rec.UncompressedSize {
		return errorf(CodeIntegrity, "entry %q does not match its manifest digest", path)
	}
	return nil
}

// checkContainerDigest recomputes the whole-container digest from the manifest
// and compares it with the value recorded in document.json (D-C1).
func checkContainerDigest(m *Manifest, doc *Document) error {
	want, err := ContainerDigest(m)
	if err != nil {
		return err
	}
	if want != doc.ContainerDigest {
		return errorf(CodeIntegrity,
			"containerDigest %s does not match the recomputed %s",
			prefixOf(doc.ContainerDigest), prefixOf(want))
	}
	return nil
}

// entryOf returns the manifest record for path.
func entryOf(m *Manifest, path string) (Entry, bool) {
	for _, e := range m.Entries {
		if e.Path == path {
			return e, true
		}
	}
	return Entry{}, false
}

// ReadAssets loads every attachment payload of path so that a save can rewrite
// the container without dropping bytes. The container is verified first, so a
// damaged attachment can never be baked into a new file.
func ReadAssets(path string) ([]AssetInput, error) {
	res, err := ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(res.Skipped) > 0 {
		return nil, errorf(CodeIntegrity,
			"%d damaged attachments cannot be copied", len(res.Skipped))
	}
	src, err := os.Open(path)
	if err != nil {
		return nil, errorf(CodeIO, "open %s: %v", filepath.Base(path), err)
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil {
		return nil, errorf(CodeIO, "stat %s: %v", filepath.Base(path), err)
	}
	zr, err := zip.NewReader(src, info.Size())
	if err != nil {
		return nil, errorf(CodeNotDoci, "not a doci container: %v", err)
	}
	byName := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		byName[f.Name] = f
	}
	assets := make([]AssetInput, 0, len(res.Document.Attachments))
	for _, a := range res.Document.Attachments {
		f, ok := byName[a.Entry]
		if !ok {
			return nil, errorf(CodeContainerStructure, "entry %q is missing", a.Entry)
		}
		data, err := readEntry(f, &Budget{}, ReadOptions{})
		if err != nil {
			return nil, err
		}
		id, ext, ok := splitAttachmentEntry(a.Entry)
		if !ok {
			return nil, errorf(CodeContainerStructure, "entry %q is not assets/<id>.<ext>", a.Entry)
		}
		assets = append(assets, AssetInput{ID: id, Ext: ext, Data: data})
	}
	return assets, nil
}
