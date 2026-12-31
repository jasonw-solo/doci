package app

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jasonw-solo/doci/internal/attach"
	"github.com/jasonw-solo/doci/internal/docfile"
)

// Session holds the one document the window edits. The page never keeps the
// truth: the authoritative source, the save state and the read-only state all
// live here (design 2.5).
type Session struct {
	mu        sync.Mutex
	generator string
	doc       docfile.Document
	path      string
	title     string
	source    string
	saved     string
	readOnly  bool
	skipped   []docfile.SkippedEntry
	warnings  []string
	// pending holds attachments registered since the last save: their payload
	// still lives in the source file or in pasted bytes (M3-T2).
	pending []pendingAsset
	// busy marks the Loading state while an open read runs; cancel asks that
	// read to stop (design 2.1.4(2), R-5.5.9). Both live outside mu so
	// CancelOpen can answer while the read holds no lock.
	busy   atomic.Bool
	cancel atomic.Bool
}

// pendingAsset is one attachment whose bytes are not inside the container yet.
// path is set for a file picked from disk, input.Data for pasted bytes.
type pendingAsset struct {
	input docfile.AssetInput
	path  string
}

// NewSession returns a session holding a blank document.
func NewSession(generator string) *Session {
	s := &Session{generator: generator}
	s.New()
	return s
}

// New replaces the current document with a blank one (Ctrl+N): no path, the
// default title, an empty source and nothing to save.
func (s *Session) New() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.doc = docfile.Document{
		FormatVersion: docfile.FormatVersion,
		Generator:     s.generator,
		Title:         docfile.DefaultTitle,
		Layout: docfile.Layout{
			Skin:      docfile.SkinWin11Light,
			WidthMode: docfile.WidthStandard,
		},
	}
	s.path = ""
	s.title = docfile.DefaultTitle
	s.source = ""
	s.saved = ""
	s.readOnly = false
	s.skipped = nil
	s.warnings = nil
	s.pending = nil
}

// Open loads path into the session. A failure leaves the current document
// untouched, so the page can keep editing what it had (design 2.6.2).
func (s *Session) Open(path string) error {
	return s.OpenWith(path, OpenOptions{})
}

// OpenOptions carries the progress hook of one open call (R-5.5.9).
type OpenOptions struct {
	// Progress receives the open pipeline progress when set.
	Progress func(percent int, stage string, total int64)
}

// Busy reports whether an open read is in progress (Loading state).
func (s *Session) Busy() bool { return s.busy.Load() }

// CancelOpen asks the running open read to stop. It is safe to call when
// nothing is loading.
func (s *Session) CancelOpen() { s.cancel.Store(true) }

// Dirty reports whether the authoritative source differs from the last saved
// source.
func (s *Session) Dirty() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.source != s.saved
}

// OpenWith loads path while reporting progress and honouring CancelOpen. A
// plain failure leaves the current document untouched; a cancellation resets
// the session to the blank NoDoc state and drops half-loaded content
// (design 2.1.4, R-5.5.9).
func (s *Session) OpenWith(path string, opts OpenOptions) error {
	if !s.busy.CompareAndSwap(false, true) {
		return &docfile.Error{
			Code:   docfile.CodeSessionBusy,
			Detail: "another open is already in progress",
		}
	}
	s.cancel.Store(false)
	defer s.busy.Store(false)
	res, err := docfile.ReadFileWith(path, docfile.ReadOptions{
		Progress:  opts.Progress,
		Cancelled: func() bool { return s.cancel.Load() },
	})
	if err != nil {
		if docfile.CodeOf(err) == docfile.CodeCancel {
			s.New()
		}
		return err
	}
	if s.cancel.Load() {
		s.New()
		return &docfile.Error{Code: docfile.CodeCancel, Detail: "open cancelled"}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.doc = *res.Document
	s.path = path
	s.title = docfile.NormalizeTitle(res.Document.Title, path)
	s.doc.Title = s.title
	s.source = string(res.Content)
	s.saved = s.source
	s.readOnly = res.ReadOnly
	s.skipped = res.Skipped
	s.warnings = res.Warnings
	s.pending = nil
	return nil
}

// Save writes the document to its current path.
func (s *Session) Save() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.path == "" {
		return &docfile.Error{Code: docfile.CodeBadArg, Detail: "session has no saved path"}
	}
	if s.readOnly {
		return &docfile.Error{Code: docfile.CodeReadOnly, Detail: filepath.Base(s.path) + " is read-only"}
	}
	return s.saveLocked(s.path)
}

// SaveAs writes the document to path and adopts it as the new location. It is
// the way out of a read-only session (design 2.5).
func (s *Session) SaveAs(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if path == "" {
		return &docfile.Error{Code: docfile.CodeBadArg, Detail: "save-as path is empty"}
	}
	// The title follows the new file name, so the window, the sidebar and the
	// file agree after a save-as (spec R-5.1.11).
	if title := docfile.TitleFromPath(path); title != "" {
		s.title = title
	}
	return s.saveLocked(path)
}

// saveLocked performs the atomic write and adopts the new state. The title
// follows the file name so that the window, the sidebar and the file agree
// (spec R-5.1.11).
func (s *Session) saveLocked(path string) error {
	assets, err := s.assetsLocked()
	if err != nil {
		return err
	}
	doc := s.doc
	doc.FormatVersion = docfile.FormatVersion
	doc.Generator = s.generator
	doc.Title = s.title
	doc.SavedAt = time.Now().Format(time.RFC3339)
	written, err := docfile.Save(path, doc, []byte(s.source), assets, nil)
	if err != nil {
		return err
	}
	s.doc = *written
	s.path = path
	s.saved = s.source
	s.readOnly = false
	s.skipped = nil
	s.warnings = nil
	s.pending = nil
	return nil
}

// assetsLocked collects every attachment payload a save must write: the ones
// already inside the container at s.path, then the pending ones whose bytes
// still come from a source file or from pasted data. A blank document has none.
func (s *Session) assetsLocked() ([]docfile.AssetInput, error) {
	if len(s.doc.Attachments) == 0 {
		return nil, nil
	}
	out := make([]docfile.AssetInput, 0, len(s.doc.Attachments))
	if s.path != "" {
		stored, err := docfile.ReadAssets(s.path)
		if err != nil {
			return nil, err
		}
		// Only entries the document still lists are written back, so a deleted
		// attachment does not reappear on the next save (R-5.3.7). Nothing is
		// dropped without an explicit delete: an unreferenced body keeps its
		// record (R-5.3.6).
		keep := make(map[string]bool, len(s.doc.Attachments))
		for _, a := range s.doc.Attachments {
			keep[a.ID] = true
		}
		for _, input := range stored {
			if keep[input.ID] {
				out = append(out, input)
			}
		}
	}
	for _, p := range s.pending {
		input := p.input
		if p.path != "" {
			data, err := os.ReadFile(p.path)
			if err != nil {
				base := filepath.Base(p.path)
				if os.IsNotExist(err) {
					return nil, &docfile.Error{
						Code:   docfile.CodeFileMissing,
						Detail: "pending attachment " + base + " is gone",
					}
				}
				return nil, &docfile.Error{
					Code:   docfile.CodeIO,
					Detail: "read pending attachment " + base + ": " + err.Error(),
				}
			}
			input.Data = data
		}
		out = append(out, input)
	}
	return out, nil
}

// Added is the outcome of one requested attachment: the record the page shows
// plus whether it reused an existing attachment with the same digest (R-5.3.4).
type Added struct {
	Record     docfile.Attachment
	Duplicated bool
}

// AddAttachments registers items as attachments of the current document and
// reports one Added per item. An item whose digest already exists reuses that
// record instead of storing a copy; a different payload with a taken name gets a
// numbered display name (R-5.3.4, spec 5.3.3-2). It is all-or-nothing: the
// identifiers are drawn and the records appended under one lock, so an
// interrupted insert leaves no trace (M3-T2).
func (s *Session) AddAttachments(items []attach.Item, allowLarge bool) ([]Added, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.readOnly {
		return nil, &docfile.Error{
			Code:   docfile.CodeReadOnly,
			Detail: "attachments cannot be added to a read-only document",
		}
	}
	used := make(map[string]bool, len(s.doc.Attachments)+len(items))
	names := make(map[string]bool, len(s.doc.Attachments)+len(items))
	usage := attach.Usage{Attachments: len(s.doc.Attachments), Bytes: int64(len(s.source))}
	for _, a := range s.doc.Attachments {
		used[a.ID] = true
		names[a.Name] = true
		usage.Bytes += a.Size
	}
	out := make([]Added, 0, len(items))
	pending := make([]pendingAsset, 0, len(items))
	for _, item := range items {
		if found, ok := attach.Find(item.Digest, s.doc.Attachments); ok {
			// The same payload is reused, so it neither adds a record nor bytes and
			// never meets a ceiling (R-5.3.4).
			out = append(out, Added{Record: found, Duplicated: true})
			continue
		}
		if err := attach.Check(usage, item, allowLarge); err != nil {
			return nil, err
		}
		usage.Attachments++
		usage.Bytes += item.Size
		id, err := attach.NewUniqueID(func(id string) bool { return used[id] })
		if err != nil {
			return nil, err
		}
		used[id] = true
		name := attach.DisplayName(item.Name, func(name string) bool { return names[name] })
		names[name] = true
		record := item.Attachment(id)
		record.Name = name
		s.doc.Attachments = append(s.doc.Attachments, record)
		out = append(out, Added{Record: record})
		input := docfile.AssetInput{ID: id, Ext: item.Ext, Data: item.Data}
		pending = append(pending, pendingAsset{input: input, path: item.Path})
	}
	s.pending = append(s.pending, pending...)
	return out, nil
}

// DeleteAttachment removes one attachment on the author's request. Nothing is
// cleaned up automatically (R-5.3.6): a body that no longer references an
// attachment keeps its record. When the body still references id and the caller
// has not confirmed, the delete is refused with E_CONFIRM_REQUIRED, so the page
// asks first and only then removes the record; the reference stays in the
// source and turns into a stale one the editor shows as invalid (R-5.3.7).
func (s *Session) DeleteAttachment(id string, confirmed bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.readOnly {
		return &docfile.Error{
			Code:   docfile.CodeReadOnly,
			Detail: "attachments cannot be deleted from a read-only document",
		}
	}
	if _, ok := s.attachmentLocked(id); !ok {
		return &docfile.Error{
			Code:   docfile.CodeAttachMissing,
			Detail: "attachment id is not in the document",
		}
	}
	if !confirmed && strings.Contains(s.source, "attachment:"+id) {
		return &docfile.Error{
			Code:   docfile.CodeConfirmRequired,
			Detail: "the body still references attachment " + id,
		}
	}
	kept := s.doc.Attachments[:0]
	for _, a := range s.doc.Attachments {
		if a.ID != id {
			kept = append(kept, a)
		}
	}
	s.doc.Attachments = kept
	// A payload that never reached the container must not be written back.
	pending := s.pending[:0]
	for _, p := range s.pending {
		if p.input.ID != id {
			pending = append(pending, p)
		}
	}
	s.pending = pending
	return nil
}

// Close discards the current document, leaving a blank one behind.
func (s *Session) Close() {
	s.New()
}

// SetSource replaces the authoritative source with what the editor produced
// (spec 5.2). Normalization belongs to the editor layer, not here.
func (s *Session) SetSource(source string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.source = source
}

// State returns the current view without changing anything.
func (s *Session) State() DocState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.stateLocked()
}

// stateLocked builds the view under the lock.
func (s *Session) stateLocked() DocState {
	return DocState{
		Result:      Success(),
		Path:        s.path,
		Title:       s.title,
		Source:      s.source,
		Dirty:       s.source != s.saved,
		ReadOnly:    s.readOnly,
		SavedAt:     s.doc.SavedAt,
		Attachments: len(s.doc.Attachments),
		Warnings:    append([]string{}, s.warnings...),
		Skipped:     append([]docfile.SkippedEntry{}, s.skipped...),
	}
}
