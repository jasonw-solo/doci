package app

import "sync"

// Event names exchanged through AppService.PollEvents (design 2.2.2, 2.2.3,
// 2.6.2).
const (
	EventOpenRequest  = "open.request"
	EventOpenProgress = "open.progress"
	EventCloseRequest = "close.request"
)

// Event is one queued notification read by the page polling loop.
type Event struct {
	Name    string `json:"name"`
	Payload any    `json:"payload"`
}

// EventsResult is the reply of AppService.PollEvents.
type EventsResult struct {
	Result
	Events []Event `json:"events"`
}

// OpenRequest is the payload of open.request: a path handed to the primary
// instance by the command line or a second launch (R-5.5.1, R-5.5.6).
type OpenRequest struct {
	Path string `json:"path"`
}

// OpenProgress is the payload of open.progress (R-5.5.9). Bytes lets the page
// decide whether the container is large enough to show the progress panel.
type OpenProgress struct {
	Stage   string `json:"stage"`
	Percent int    `json:"percent"`
	Bytes   int64  `json:"bytes"`
}

// EventQueue buffers page-bound events between polls. Services push while
// handling a call; only the page drains through AppService.PollEvents.
type EventQueue struct {
	mu     sync.Mutex
	events []Event
}

// Push appends one event for the next poll. A nil queue drops it.
func (q *EventQueue) Push(name string, payload any) {
	if q == nil {
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	q.events = append(q.events, Event{Name: name, Payload: payload})
}

// Drain returns and clears every queued event, never nil so the JSON reply
// carries an empty array.
func (q *EventQueue) Drain() []Event {
	if q == nil {
		return []Event{}
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	out := q.events
	q.events = nil
	if out == nil {
		out = []Event{}
	}
	return out
}
