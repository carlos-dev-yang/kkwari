package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Optional measurement on the receiving side. No header, token, command
// data or user text is logged. WebSocket control pongs are not app messages.
type observationKey struct{}
type netAudit struct {
	mu    sync.Mutex
	out   *json.Encoder
	start time.Time
}

func (a *netAudit) begin(r *http.Request, actor string) *http.Request {
	if a == nil {
		return r
	}
	route := r.URL.Path
	if strings.Contains(route, "/operations/") {
		route = strings.Split(route, "/operations/")[0] + "/operations/:id"
	}
	record := func(kind string, size int) { a.record(actor, route, kind, size, 0) }
	record(r.Method, 0)
	return r.WithContext(context.WithValue(r.Context(), observationKey{}, record))
}
func received(r *http.Request, bytes int) {
	if log, ok := r.Context().Value(observationKey{}).(func(string, int)); ok {
		log("WS", bytes)
	}
}

func (a *netAudit) record(actor, route, kind string, size, status int) {
	a.mu.Lock()
	defer a.mu.Unlock()
	_ = a.out.Encode(object{"ms": time.Since(a.start).Milliseconds(), "actor": actor, "path": route, "kind": kind, "bytes": size, "status": status})
}

// Static assets only. Streaming and upgrade writers stay untouched.
// Body bytes are measured after negotiation and exclude headers and TCP.
type measuredFile struct {
	http.ResponseWriter
	size, status int
}

func (m *measuredFile) WriteHeader(status int) {
	m.status = status
	m.ResponseWriter.WriteHeader(status)
}
func (m *measuredFile) Write(p []byte) (int, error) {
	n, err := m.ResponseWriter.Write(p)
	m.size += n
	return n, err
}
