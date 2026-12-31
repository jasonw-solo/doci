package app

import (
	"log"
	"strings"
	"time"

	"github.com/jasonw-solo/doci/internal/docfile"
	"github.com/jasonw-solo/doci/internal/store"
	"github.com/jasonw-solo/doci/internal/theme"
)

// settingSkin and settingFollowSystem are the keys of the appearance preference
// stored in doci.db (design 2.4.6, spec R-5.6.7).
const (
	settingSkin         = "skin"
	settingFollowSystem = "follow_system"
)

// SessionDraftKey is the draft key of a document that was never saved. doci
// edits one document per window, so the key is fixed and a restart still finds
// the draft (spec 6.6.5).
const SessionDraftKey = "session:new"

// SettingsService is bound as window.mygo.call("SettingsService.<方法>"). It
// owns the application metadata the page writes; M2 only needs the
// crash-recovery draft (design 2.3.3, 2.6.8).
type SettingsService struct {
	store *store.Store
	mode  store.Mode
}

// NewSettingsService returns a service over st. ModeReadOnly disables draft
// writes because neither data directory was writable (spec 5.5.3).
func NewSettingsService(st *store.Store, mode store.Mode) *SettingsService {
	return &SettingsService{store: st, mode: mode}
}

// DraftArg is the payload of SettingsService.DraftPut. An empty path means the
// document has no file yet, which is the session draft.
type DraftArg struct {
	Path   string `json:"path"`
	Source string `json:"source"`
	Title  string `json:"title"`
}

// DraftKeyArg names the draft to read or drop; an empty path is the session
// draft again.
type DraftKeyArg struct {
	Path string `json:"path"`
}

// DraftView is the reply of DraftTake. Found=false means there is nothing to
// restore, which is not a failure.
type DraftView struct {
	Result
	Key    string `json:"key"`
	Title  string `json:"title"`
	Source string `json:"source"`
	At     int64  `json:"at"`
	AgeMs  int64  `json:"ageMs"`
	Found  bool   `json:"found"`
}

// DraftPut stores the unsaved text. The page calls it only while the document
// is dirty, at most every 30 seconds (R-5.2.12).
func (s *SettingsService) DraftPut(arg DraftArg) Result {
	key := draftKey(arg.Path)
	if err := s.writable(); err != nil {
		return Failure(err)
	}
	if err := s.store.SaveDraft(key, arg.Source, arg.Title, time.Now()); err != nil {
		log.Printf("app.draft: put %q: %v", key, err)
		return Failure(err)
	}
	return Success()
}

// DraftTake returns the draft for the key, if there is one.
func (s *SettingsService) DraftTake(arg DraftKeyArg) DraftView {
	key := draftKey(arg.Path)
	if err := s.writable(); err != nil {
		return DraftView{Result: Failure(err), Key: key}
	}
	one, found, err := s.store.Draft(key)
	if err != nil {
		log.Printf("app.draft: take %q: %v", key, err)
		return DraftView{Result: Failure(err), Key: key}
	}
	if !found {
		return DraftView{Result: Success(), Key: key}
	}
	return DraftView{
		Result: Success(),
		Key:    key,
		Title:  one.Title,
		Source: one.Source,
		At:     one.SavedAt,
		AgeMs:  time.Since(time.UnixMilli(one.SavedAt)).Milliseconds(),
		Found:  true,
	}
}

// DraftDrop deletes the draft, which every successful save does (R-5.2.12).
func (s *SettingsService) DraftDrop(arg DraftKeyArg) Result {
	key := draftKey(arg.Path)
	if s.store == nil {
		return Success()
	}
	if err := s.store.DropDraft(key); err != nil {
		log.Printf("app.draft: drop %q: %v", key, err)
		return Failure(err)
	}
	return Success()
}

// writable reports why a draft cannot be stored.
func (s *SettingsService) writable() error {
	if s.store == nil {
		return &docfile.Error{Code: docfile.CodeIO, Detail: "metadata store is unavailable"}
	}
	if s.mode == store.ModeReadOnly {
		return &docfile.Error{Code: docfile.CodeReadOnly, Detail: "data directory is not writable"}
	}
	return nil
}

// draftKey maps a document path to its draft key; an unsaved document shares
// the one session draft. A key the page got back from DraftTake is accepted
// as-is, so dropping never turns "session:new" into a path.
func draftKey(path string) string {
	if path == "" || strings.HasPrefix(path, "session:") {
		return SessionDraftKey
	}
	return absPath(path)
}

// PrefsView is the reply of PrefsGet. FollowSystem defaults to true on a fresh
// profile, which is the first-run state of spec R-5.6.2.
type PrefsView struct {
	Result
	Skin         string `json:"skin"`
	FollowSystem bool   `json:"followSystem"`
}

// PrefsArg is the payload of PrefsSet.
type PrefsArg struct {
	Skin         string `json:"skin"`
	FollowSystem bool   `json:"followSystem"`
}

// PrefsGet returns the stored appearance preference. The skin goes through
// theme.Normalize here, so a damaged value falls back to win11-light before it
// reaches the page (spec R-5.6.7).
func (s *SettingsService) PrefsGet() PrefsView {
	view := PrefsView{Result: Success(), Skin: theme.Default, FollowSystem: true}
	if s.store == nil {
		view.Result = Failure(&docfile.Error{Code: docfile.CodeIO,
			Detail: "metadata store is unavailable"})
		return view
	}
	skin, err := s.store.Setting(settingSkin)
	if err != nil {
		view.Result = Failure(err)
		return view
	}
	view.Skin = theme.Normalize(skin)
	if skin != "" && view.Skin != skin {
		log.Printf("app.prefs: unknown skin %q falls back to %s", skin, view.Skin)
	}
	follow, err := s.store.Setting(settingFollowSystem)
	if err != nil {
		view.Result = Failure(err)
		return view
	}
	// A fresh profile has no row, and "follow system" is the first-run state.
	view.FollowSystem = follow != "false"
	return view
}

// PrefsSet stores the appearance preference. The skin is normalized first, so the
// page and the next start always agree on a known id.
func (s *SettingsService) PrefsSet(arg PrefsArg) Result {
	if err := s.writable(); err != nil {
		return Failure(err)
	}
	skin := theme.Normalize(arg.Skin)
	if err := s.store.PutSetting(settingSkin, skin); err != nil {
		log.Printf("app.prefs: put skin: %v", err)
		return Failure(err)
	}
	follow := "false"
	if arg.FollowSystem {
		follow = "true"
	}
	if err := s.store.PutSetting(settingFollowSystem, follow); err != nil {
		log.Printf("app.prefs: put follow_system: %v", err)
		return Failure(err)
	}
	return Success()
}
