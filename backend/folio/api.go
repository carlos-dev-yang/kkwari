package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	invalid     = "INVALID_INPUT"
	conflict    = "STALE_RESOURCE"
	missing     = "NOT_FOUND"
	mismatch    = "MISMATCHED_INPUT"
	denied      = "FORBIDDEN"
	unavailable = "UNAVAILABLE"
)

var id = regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")

type command struct {
	domain, kind, target string
	Reference            string `json:"reference"`
	SKU                  string `json:"sku"`
	Quantity             int    `json:"quantity"`
	CartRevision         uint32 `json:"cartRevision"`
	DueKrw               int    `json:"dueKrw"`
	Body                 string `json:"body"`
	Liked                bool   `json:"liked"`
}

func route(method string, parts []string) (command, []string) {
	path := strings.Join(parts, "/")
	key := method + " " + path
	switch key {
	case "PUT cart":
		return command{domain: "market", kind: "cart"}, []string{"sku", "quantity", "cartRevision"}
	case "DELETE cart":
		return command{domain: "market", kind: "clear"}, []string{"cartRevision"}
	case "POST orders":
		return command{domain: "market", kind: "order"}, []string{"cartRevision", "dueKrw"}
	case "POST posts":
		return command{domain: "social", kind: "publish"}, []string{"sku", "body"}
	}
	if len(parts) >= 2 && id.MatchString(parts[1]) {
		t := parts[1]
		switch key {
		case "POST orders/" + t + "/cancel":
			return command{domain: "market", kind: "cancel", target: t}, nil
		case "PUT posts/" + t + "/like":
			return command{domain: "social", kind: "like", target: t}, []string{"liked"}
		case "POST posts/" + t + "/comments":
			return command{domain: "social", kind: "comment", target: t}, []string{"body"}
		case "DELETE posts/" + t:
			return command{domain: "social", kind: "delete", target: t}, nil
		}
	}
	return command{}, nil
}

// All REST commands are flat, bounded and have exact, case-sensitive keys.
// Token scanning catches duplicates (including escaped spellings) and nulls
// before encoding/json can normalize them into a valid zero value.
func (w *command) decode(req *http.Request, keys []string) bool {
	if strings.TrimSpace(strings.Split(req.Header.Get("Content-Type"), ";")[0]) != "application/json" {
		return false
	}
	data, err := io.ReadAll(io.LimitReader(req.Body, 8193))
	if err != nil || len(data) > 8192 || !utf8.Valid(data) {
		return false
	}
	fields := map[string]bool{"reference": true}
	for _, k := range keys {
		fields[k] = true
	}
	return decodeFlat(data, fields, w) && id.MatchString(w.Reference) && !strings.ContainsRune(w.Body, utf8.RuneError)
}

// Every listed key must occur exactly once. Disallow nested containers and null.
func decodeFlat(data []byte, fields map[string]bool, target any) bool {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return false
	}
	for dec.More() {
		k, err := dec.Token()
		name, ok := k.(string)
		if err != nil || !ok || !fields[name] {
			return false
		}
		delete(fields, name)
		v, err := dec.Token()
		if err != nil || v == nil {
			return false
		}
		if _, delim := v.(json.Delim); delim {
			return false
		}
		if n, ok := v.(json.Number); ok && strings.HasPrefix(n.String(), "-") {
			return false
		}
	}
	if len(fields) != 0 || json.Unmarshal(data, target) != nil {
		return false
	}
	return true
}
func respond(res http.ResponseWriter, code int, data any) {
	res.Header().Set("Content-Type", "application/json")
	res.WriteHeader(code)
	enc := json.NewEncoder(res)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(data)
}
func fail(res http.ResponseWriter, code string) {
	status := map[string]int{invalid: 400, conflict: 409, missing: 404, denied: 401, mismatch: 409, unavailable: 503}[code]
	respond(res, status, object{"code": code})
}
func (s *server) ServeHTTP(res http.ResponseWriter, req *http.Request) {
	res.Header().Set("Cache-Control", "private, no-store")
	res.Header().Set("X-Content-Type-Options", "nosniff")
	if req.URL.Path == "/health" && req.Method == "GET" {
		respond(res, 200, object{"ok": true})
		return
	}
	a := ""
	if len(req.Header.Values("Authorization")) == 1 {
		for actor, k := range s.keys {
			if req.Header.Get("Authorization") == "Bearer "+k {
				a = actor
				break
			}
		}
	}
	if a == "" {
		fail(res, denied)
		return
	}
	s.serveAs(res, req, a)
}

// Authentication happens at the listener. Neither path accepts an account
// or grants as command input.
func (s *server) serveAs(res http.ResponseWriter, req *http.Request, a string) {
	path, ok := strings.CutPrefix(req.URL.Path, "/v1/")
	if !ok || req.URL.RawPath != "" {
		fail(res, missing)
		return
	}
	if a == "events" {
		if path == "events" && req.Method == "GET" {
			s.stream(res, req)
			return
		}
		fail(res, denied)
		return
	}
	parts := strings.Split(path, "/")
	if path == "orders" && req.Method == "GET" {
		if req.ContentLength != 0 || req.URL.ForceQuery {
			fail(res, invalid)
			return
		}
	} else if path != "live" && req.URL.RawQuery != "" {
		fail(res, invalid)
		return
	}
	var w command
	if req.Method != "GET" {
		var keys []string
		w, keys = route(req.Method, parts)
		if w.kind == "" {
			fail(res, missing)
			return
		}
		if !w.decode(req, keys) {
			fail(res, invalid)
			return
		}
	}
	data, code := s.request(a, parts, req.URL.RawQuery, w)
	if code != "" {
		fail(res, code)
		return
	}
	respond(res, 200, data)
}
func (s *server) request(a string, parts []string, query string, w command) (object, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Unix()
	s.observe(now)
	d := s.store
	if w.kind == "" {
		domain := ""
		switch parts[0] {
		case "orders":
			if len(parts) != 1 {
				return nil, missing
			}
			return d.history(a, query)
		case "live":
			if len(parts) != 1 || query != "minutes=1" && query != "minutes=5" && query != "minutes=15" {
				return nil, invalid
			}
			m, _ := strconv.ParseInt(query[8:], 10, 64)
			return s.live(now, m), ""
		case "store":
			domain = "market"
		case "feed":
			domain = "social"
		default:
			return nil, missing
		}
		if len(parts) == 1 {
			return s.summary(a, domain, "read", receipt{Subject: "none", Outcome: "read"}), ""
		}
		if len(parts) == 3 && parts[1] == "operations" && id.MatchString(parts[2]) {
			ref := parts[2]
			if r, ok := d.Operations[a+"/"+ref]; ok && r.Domain == domain {
				return s.summary(a, domain, ref, r), ""
			}
		}
		return nil, missing
	}
	key := a + "/" + w.Reference
	b, _ := json.Marshal(w)
	fingerprint := signature(w.kind + "/" + w.target + "/" + string(b))
	if r, exists := d.Operations[key]; exists {
		if fingerprint != r.Signature {
			return nil, mismatch
		}
		return s.summary(a, w.domain, w.Reference, r), ""
	}
	draft := s.draft()
	var subject, code string
	if w.domain == "market" {
		subject, code = draft.trade(w, a, now, s.delivery)
		if w.kind == "order" || w.kind == "cancel" {
			draft.Market = draft.Version
		}
	} else {
		subject, code = draft.publish(w, a, now)
		draft.Social = draft.Version
	}
	if code != "" {
		return nil, code
	}
	r := receipt{w.domain, fingerprint, w.kind, subject}
	draft.Operations[key] = r
	if err := s.commit(draft); err != nil {
		return nil, unavailable
	}
	return s.summary(a, w.domain, w.Reference, r), ""
}

// A slow reader skips intermediate wakeups. Each packet has the latest
// monotone watermark per domain, so initial connect and reconnect are equal.
func (s *server) stream(res http.ResponseWriter, req *http.Request) {
	res.Header().Set("Content-Type", "application/x-ndjson")
	control := http.NewResponseController(res)
	heartbeat := time.NewTicker(10 * time.Second)
	defer heartbeat.Stop()
	for {
		s.mu.Lock()
		current, next := s.store.versions(), s.changes
		s.mu.Unlock()
		_ = control.SetWriteDeadline(time.Now().Add(5 * time.Second))
		if err := json.NewEncoder(res).Encode(current); err != nil || control.Flush() != nil {
			return
		}
		select {
		case <-req.Context().Done():
			return
		case <-next:
		case <-heartbeat.C:
		}
	}
}
