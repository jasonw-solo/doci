package app

import (
	"github.com/jasonw-solo/doci/internal/attach"
	"github.com/jasonw-solo/doci/internal/docfile"
)

// AttachService is bound to the page as window.mygo.call("AttachService.Xxx").
// It turns picked paths and pasted bytes into attachment records of the current
// session; the payload stays outside the container until the next save (M3-T2).
type AttachService struct {
	Session *Session
}

// NewAttachService returns a service over the session the window edits.
func NewAttachService(s *Session) *AttachService {
	return &AttachService{Session: s}
}

// InsertFilesArg is the payload of AttachService.InsertFiles. AllowLarge is the
// page's answer to the over-20MB question (M3-T4).
type InsertFilesArg struct {
	Paths      []string `json:"paths"`
	AllowLarge bool     `json:"allowLarge"`
}

// InsertBytesArg is the payload of AttachService.InsertBytes: pasted bytes travel
// as a base64 JSON string, which encoding/json decodes into Data (design 2.6.1).
type InsertBytesArg struct {
	Name       string `json:"name"`
	Data       []byte `json:"data"`
	AllowLarge bool   `json:"allowLarge"`
}

// AttachItem is one inserted attachment as the page renders it. Duplicated
// tells the page to show "已存在相同附件" instead of adding a body block
// (R-5.3.4).
type AttachItem struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Size       int64  `json:"size"`
	MIME       string `json:"mime"`
	Entry      string `json:"entry"`
	Duplicated bool   `json:"duplicated"`
}

// InsertResult is the reply of both insert methods: the uniform Result plus the
// records that were registered, in the order they were inserted.
type InsertResult struct {
	Result
	Items []AttachItem `json:"items"`
}

// InsertFiles registers one attachment per path. Every path is hashed before
// anything is registered, so a missing or empty file leaves no trace at all
// (M3-T2); the hashing itself never loads a payload into memory.
func (a *AttachService) InsertFiles(arg InsertFilesArg) InsertResult {
	if len(arg.Paths) == 0 {
		return insertFailure(docfile.NewError(docfile.CodeBadArg, "attach: no path given"))
	}
	items := make([]attach.Item, 0, len(arg.Paths))
	for _, path := range arg.Paths {
		item, err := attach.FileItem(path)
		if err != nil {
			return insertFailure(err)
		}
		items = append(items, item)
	}
	return a.register(items, arg.AllowLarge)
}

// InsertBytes registers one attachment from pasted bytes: a screenshot, or a
// file copied in Explorer. The bytes are held until the next save writes them.
func (a *AttachService) InsertBytes(arg InsertBytesArg) InsertResult {
	item, err := attach.BytesItem(arg.Name, arg.Data)
	if err != nil {
		return insertFailure(err)
	}
	return a.register([]attach.Item{item}, arg.AllowLarge)
}

// register draws the identifiers and appends the records in one session call, so
// the session never holds half of a multi file insert.
func (a *AttachService) register(items []attach.Item, allowLarge bool) InsertResult {
	added, err := a.Session.AddAttachments(items, allowLarge)
	if err != nil {
		return insertFailure(err)
	}
	out := make([]AttachItem, len(added))
	for i, rec := range added {
		out[i] = AttachItem{
			ID:         rec.Record.ID,
			Name:       rec.Record.Name,
			Size:       rec.Record.Size,
			MIME:       rec.Record.MIME,
			Entry:      rec.Record.Entry,
			Duplicated: rec.Duplicated,
		}
	}
	return InsertResult{Result: Success(), Items: out}
}

// insertFailure marks the reply as failed and leaves Items empty: the page shows
// Message/Hint and inserts nothing.
func insertFailure(err error) InsertResult {
	return InsertResult{Result: Failure(err)}
}
