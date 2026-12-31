package store

import (
	"fmt"
	"time"
)

// DraftTTL is how long an untouched draft survives (spec 6.6.5).
const DraftTTL = 7 * 24 * time.Hour

// Draft is the unsaved text kept for crash recovery. Key is the absolute
// document path, or session:<id> for a document that was never saved.
type Draft struct {
	Key     string `json:"key"`
	Source  string `json:"source"`
	Title   string `json:"title"`
	SavedAt int64  `json:"savedAt"`
}

// SaveDraft stores the draft for key, replacing an earlier copy.
func (s *Store) SaveDraft(key, source, title string, now time.Time) error {
	if key == "" {
		return fmt.Errorf("store: draft key is empty")
	}
	_, err := s.db.Exec(`INSERT INTO draft (key, source, title, saved_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET source = excluded.source,
			title = excluded.title, saved_at = excluded.saved_at`,
		key, source, title, now.UnixMilli())
	if err != nil {
		return fmt.Errorf("store: save draft: %w", err)
	}
	return nil
}

// Draft returns the draft for key; the second result is false when there is
// none.
func (s *Store) Draft(key string) (Draft, bool, error) {
	var one Draft
	err := s.db.QueryRow(`SELECT key, source, title, saved_at FROM draft WHERE key = ?`, key).
		Scan(&one.Key, &one.Source, &one.Title, &one.SavedAt)
	if err != nil {
		if isMissingTable(err) || err.Error() == "sql: no rows in result set" {
			return Draft{}, false, nil
		}
		return Draft{}, false, fmt.Errorf("store: read draft: %w", err)
	}
	return one, true, nil
}

// DropDraft removes the draft for key, which every successful save does.
func (s *Store) DropDraft(key string) error {
	if _, err := s.db.Exec("DELETE FROM draft WHERE key = ?", key); err != nil {
		return fmt.Errorf("store: drop draft: %w", err)
	}
	return nil
}

// CleanDrafts removes drafts older than DraftTTL and reports how many went.
func (s *Store) CleanDrafts(now time.Time) (int, error) {
	cutoff := now.Add(-DraftTTL).UnixMilli()
	res, err := s.db.Exec("DELETE FROM draft WHERE saved_at < ?", cutoff)
	if err != nil {
		return 0, fmt.Errorf("store: clean drafts: %w", err)
	}
	removed, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("store: clean drafts: %w", err)
	}
	return int(removed), nil
}
