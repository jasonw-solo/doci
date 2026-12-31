package app

import (
	"encoding/base64"

	"github.com/jasonw-solo/doci/internal/attach"
	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/preview"
)

// Attachment status values the editor renders as badges (design 2.4.4).
const (
	AttachmentOK      = "ok"
	AttachmentDamaged = "damaged"
)

// AttachmentItem is one row of the attachment list. The editor resolves an
// `attachment:<id>` reference against it and never guesses a name or size.
type AttachmentItem struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	MIME   string `json:"mime"`
	Entry  string `json:"entry"`
	Status string `json:"status"`
}

// AttachmentList is the reply of DocService.Attachments.
type AttachmentList struct {
	Result
	Items []AttachmentItem `json:"items"`
}

// ChunkArg is the payload of DocService.ReadChunk: one slice of one
// attachment, at most docfile.ChunkSize (4MB) per call (design 2.2.2).
type ChunkArg struct {
	ID     string `json:"id"`
	Offset int64  `json:"offset"`
	Length int    `json:"length"`
}

// ChunkResult carries one slice of attachment bytes. Data is base64 because
// the binding layer only carries JSON text, so the page decodes it into a
// Uint8Array and keeps at most one slice at a time (design 2.4.5).
type ChunkResult struct {
	Result
	ID     string `json:"id"`
	Name   string `json:"name"`
	MIME   string `json:"mime"`
	Offset int64  `json:"offset"`
	Data   string `json:"data"`
	Total  int64  `json:"total"`
	Done   bool   `json:"done"`
}

// DeleteArg is the payload of DocService.DeleteAttachment: the id to remove and
// whether the page already asked, because the body still references it
// (R-5.3.7).
type DeleteArg struct {
	AttachmentID string `json:"attachmentId"`
	Confirmed    bool   `json:"confirmed"`
}

// ExportArg is the payload of DocService.ExportAttachment: the id to copy out
// and the path the save dialog returned (design 2.2.2).
type ExportArg struct {
	AttachmentID string `json:"attachmentId"`
	Path         string `json:"path"`
}

// MetaArg is the payload of DocService.AttachmentMeta.
type MetaArg struct {
	AttachmentID string `json:"attachmentId"`
}

// MetaResult tells the page how one attachment previews. Kind selects the
// renderer, Corrupt marks an entry the open pipeline skipped, and Plan carries
// the over-limit notice of R-5.4.10.
type MetaResult struct {
	Result
	Name    string       `json:"name"`
	Size    int64        `json:"size"`
	MIME    string       `json:"mime"`
	Kind    preview.Kind `json:"kind"`
	Corrupt bool         `json:"corrupt"`
	Plan    preview.Plan `json:"plan"`
}

// AttachmentMeta answers how the page should preview one attachment.
func (d *DocService) AttachmentMeta(arg MetaArg) MetaResult {
	return d.Session.AttachmentMeta(arg)
}

// AttachmentMeta looks the attachment up before any byte is read: a reference
// the document dropped is E_ATTACH_MISSING, so the editor can keep its badge
// instead of opening an empty preview (design 2.4.5).
func (s *Session) AttachmentMeta(arg MetaArg) MetaResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	att, ok := s.attachmentLocked(arg.AttachmentID)
	if !ok {
		return MetaResult{Result: Failure(&docfile.Error{
			Code:   docfile.CodeAttachMissing,
			Detail: "attachment id is not in the document",
		})}
	}
	kind := preview.KindOf(att.Name)
	corrupt := false
	for _, entry := range s.skipped {
		if entry.Entry == att.Entry {
			corrupt = true
			break
		}
	}
	return MetaResult{
		Result:  Success(),
		Name:    att.Name,
		Size:    att.Size,
		MIME:    att.MIME,
		Kind:    kind,
		Corrupt: corrupt,
		Plan:    preview.PlanFor(kind, att.Size),
	}
}

// Attachments returns the attachment list of the open document.
func (d *DocService) Attachments() AttachmentList {
	return d.Session.Attachments()
}

// DeleteAttachment removes one attachment the author deleted explicitly.
func (d *DocService) DeleteAttachment(arg DeleteArg) Result {
	if err := d.Session.DeleteAttachment(arg.AttachmentID, arg.Confirmed); err != nil {
		return Failure(err)
	}
	return Success()
}

// ExportAttachment writes one stored attachment to arg.Path. The container is
// only read, so an export never changes the document or its manifest digests
// (R-5.3.8).
func (d *DocService) ExportAttachment(arg ExportArg) Result {
	if err := d.Session.ExportAttachment(arg); err != nil {
		return Failure(err)
	}
	return Success()
}

// ReadChunk returns one slice of the attachment arg.ID.
func (d *DocService) ReadChunk(arg ChunkArg) ChunkResult {
	return d.Session.ReadChunk(arg)
}

// Attachments lists the attachments of the current document with the status
// the last open produced: an entry the open pipeline skipped is damaged, so
// the editor can show the badge without a second container read.
func (s *Session) Attachments() AttachmentList {
	s.mu.Lock()
	defer s.mu.Unlock()
	damaged := make(map[string]struct{}, len(s.skipped))
	for _, entry := range s.skipped {
		damaged[entry.Entry] = struct{}{}
	}
	items := make([]AttachmentItem, 0, len(s.doc.Attachments))
	for _, a := range s.doc.Attachments {
		status := AttachmentOK
		if _, bad := damaged[a.Entry]; bad {
			status = AttachmentDamaged
		}
		items = append(items, AttachmentItem{
			ID:     a.ID,
			Name:   a.Name,
			Size:   a.Size,
			MIME:   a.MIME,
			Entry:  a.Entry,
			Status: status,
		})
	}
	return AttachmentList{Result: Success(), Items: items}
}

// ReadChunk reads one slice of the attachment arg.ID. A missing id, a
// document that was never saved and an entry the open pipeline skipped are
// refused before any byte is read (design 2.7).
func (s *Session) ReadChunk(arg ChunkArg) ChunkResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	att, ok := s.attachmentLocked(arg.ID)
	if !ok {
		return chunkFailure(arg, &docfile.Error{
			Code:   docfile.CodeAttachMissing,
			Detail: "attachment id is not in the document",
		})
	}
	// An attachment inserted since the last save has no container entry yet, so
	// its bytes come from the source file or from pasted data (M3-T5).
	if p, ok := s.pendingByID(att.ID); ok {
		data, total, done, err := readPending(p, arg.Offset, arg.Length)
		if err != nil {
			return chunkFailure(arg, err)
		}
		return chunkResult(att, arg, data, total, done)
	}
	if s.path == "" {
		return chunkFailure(arg, &docfile.Error{
			Code:   docfile.CodeAttachMissing,
			Detail: "attachment has no container yet",
		})
	}
	for _, entry := range s.skipped {
		if entry.Entry == att.Entry {
			return chunkFailure(arg, &docfile.Error{
				Code:   docfile.CodeAttachCorrupt,
				Detail: entry.Entry + ": " + entry.Reason,
			})
		}
	}
	data, total, done, err := docfile.ReadAssetSlice(s.path, att.Entry, arg.Offset, arg.Length)
	if err != nil {
		return chunkFailure(arg, err)
	}
	return chunkResult(att, arg, data, total, done)
}

// readPending returns one slice of an attachment that is not in the container
// yet: the source file for a path insert, the pasted bytes otherwise.
func readPending(p pendingAsset, offset int64, length int) ([]byte, int64, bool, error) {
	if p.path != "" {
		return docfile.ReadFileSlice(p.path, offset, length)
	}
	return docfile.ReadDataSlice(p.input.Data, offset, length)
}

// chunkResult builds the successful reply of one slice read.
func chunkResult(att docfile.Attachment, arg ChunkArg, data []byte, total int64, done bool) ChunkResult {
	return ChunkResult{
		Result: Success(),
		ID:     att.ID,
		Name:   att.Name,
		MIME:   att.MIME,
		Offset: arg.Offset,
		Data:   base64.StdEncoding.EncodeToString(data),
		Total:  total,
		Done:   done,
	}
}

// ExportAttachment copies the entry behind arg.AttachmentID to arg.Path. A
// missing id, a document that was never saved and an entry the open pipeline
// skipped are refused before any byte leaves the container (design 2.7).
func (s *Session) ExportAttachment(arg ExportArg) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	att, ok := s.attachmentLocked(arg.AttachmentID)
	if !ok {
		return &docfile.Error{
			Code:   docfile.CodeAttachMissing,
			Detail: "attachment id is not in the document",
		}
	}
	target, err := attach.ExportTarget(att.Name, arg.Path)
	if err != nil {
		return err
	}
	// An attachment inserted since the last save has no container entry, and
	// saving here would change the document, so its bytes come from the source
	// file or from memory.
	if p, ok := s.pendingByID(att.ID); ok {
		if p.path != "" {
			return attach.CopyFile(p.path, target)
		}
		return attach.WriteData(target, p.input.Data)
	}
	if s.path == "" {
		return &docfile.Error{
			Code:   docfile.CodeAttachMissing,
			Detail: "attachment has no container yet",
		}
	}
	for _, entry := range s.skipped {
		if entry.Entry == att.Entry {
			return &docfile.Error{
				Code:   docfile.CodeAttachCorrupt,
				Detail: entry.Entry + ": " + entry.Reason,
			}
		}
	}
	return attach.CopyEntry(s.path, att.Entry, target)
}

// pendingByID finds the in-memory bytes of an attachment that is not saved yet.
func (s *Session) pendingByID(id string) (pendingAsset, bool) {
	for _, p := range s.pending {
		if p.input.ID == id {
			return p, true
		}
	}
	return pendingAsset{}, false
}

// attachmentLocked finds one attachment record by id.
func (s *Session) attachmentLocked(id string) (docfile.Attachment, bool) {
	for _, a := range s.doc.Attachments {
		if a.ID == id {
			return a, true
		}
	}
	return docfile.Attachment{}, false
}

// chunkFailure reports a slice that could not be read.
func chunkFailure(arg ChunkArg, err error) ChunkResult {
	return ChunkResult{Result: Failure(err), ID: arg.ID, Offset: arg.Offset}
}
