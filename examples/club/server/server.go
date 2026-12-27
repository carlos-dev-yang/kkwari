package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"maps"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const sessionLifetime = 8 * time.Hour

// One lock orders authority checks, durable writes, change notifications and
// revocation. Neither HTTP bodies nor stream writes hold this lock.
type clubServer struct {
	host, cookieName string
	files            map[string]asset
	codes            map[string]string
	store            *domain

	mu       sync.Mutex
	sessions map[string]*authSession
	changed  chan struct{}
	stopped  bool
}

type authSession struct {
	cookie, id, actor string
	expires           time.Time
	done              chan struct{}
	reason            string // published by closing done
}

func secret(bytes int) string {
	b := make([]byte, bytes)
	if _, err := rand.Read(b); err != nil {
		panic("no system entropy")
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func newClub(host string, store *domain, files map[string]asset) *clubServer {
	_, port, _ := net.SplitHostPort(host)
	return &clubServer{
		host: host, cookieName: "club_" + port, files: files, store: store,
		codes:    map[string]string{"mina": secret(12), "jun": secret(12), "curator": secret(12)},
		sessions: make(map[string]*authSession), changed: make(chan struct{}),
	}
}

func (a *authSession) identity() any {
	// Advertise only capabilities authorized by this server's role policy.
	permissions := map[string][]string{
		"market": {"customer"}, "social": {"member"}, "pulse": {"observer"}, "gallery": {"audience"},
	}
	if allowed(a.actor, "gallery.cast") {
		permissions["gallery"] = append(permissions["gallery"], "voter")
	}
	if allowed(a.actor, "gallery.finish") {
		permissions["gallery"] = append(permissions["gallery"], "curator")
	}
	return map[string]any{"protocol": "kkwari.session/1", "id": a.id, "actor": a.actor, "permissions": permissions}
}

func (s *clubServer) session(r *http.Request) *authSession {
	cookies := r.CookiesNamed(s.cookieName)
	if len(cookies) != 1 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.sessions[cookies[0].Value]
	if !s.activeLocked(a) {
		return nil
	}
	return a
}

func (s *clubServer) activeLocked(a *authSession) bool {
	if a == nil || s.sessions[a.cookie] != a {
		return false
	}
	if !time.Now().Before(a.expires) {
		s.revokeLocked(a, "EXPIRED")
		return false
	}
	return true
}

func (s *clubServer) revokeLocked(a *authSession, reason string) {
	if a != nil && s.sessions[a.cookie] == a {
		delete(s.sessions, a.cookie)
		a.reason = reason
		close(a.done)
	}
}

func (s *clubServer) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopped = true
	for _, a := range s.sessions {
		s.revokeLocked(a, "FORBIDDEN")
	}
}

func (s *clubServer) login(w http.ResponseWriter, r *http.Request) {
	data := readBody(w, r)
	if data == nil {
		return
	}
	obj := parseObject(data)
	name, password := obj.text("name"), obj.text("password")
	cookies := r.CookiesNamed(s.cookieName)
	if len(obj) != 2 || name == "" || password == "" || len(cookies) > 1 {
		failHTTP(w, 400)
		return
	}
	code, ok := s.codes[name]
	if !ok || subtle.ConstantTimeCompare([]byte(password), []byte(code)) != 1 {
		failHTTP(w, 401)
		return
	}
	a := &authSession{cookie: secret(32), id: secret(18), actor: name, expires: time.Now().Add(sessionLifetime), done: make(chan struct{})}
	s.mu.Lock()
	if s.stopped || r.Context().Err() != nil {
		s.mu.Unlock()
		failHTTP(w, 503)
		return
	}
	if len(cookies) == 1 {
		s.revokeLocked(s.sessions[cookies[0].Value], "FORBIDDEN")
	}
	s.sessions[a.cookie] = a
	s.mu.Unlock()
	http.SetCookie(w, &http.Cookie{
		Name: s.cookieName, Value: a.cookie, MaxAge: int(sessionLifetime / time.Second), Expires: a.expires.UTC(),
		HttpOnly: true, SameSite: http.SameSiteStrictMode, Path: "/api",
	})
	sendJSON(w, 200, map[string]string{"actor": name})
}

func (s *clubServer) logout(w http.ResponseWriter, r *http.Request, a *authSession) {
	data := readBody(w, r)
	if data == nil {
		return
	}
	if obj := parseObject(data); obj == nil || len(obj) != 0 {
		failHTTP(w, 400)
		return
	}
	s.mu.Lock()
	// A replacement login can revoke this exact session during body upload.
	if !s.activeLocked(a) {
		s.mu.Unlock()
		failHTTP(w, 401)
		return
	}
	s.revokeLocked(a, "FORBIDDEN")
	s.mu.Unlock()
	// Only login writes the shared cookie. A late logout response must not
	// clear a newer login in another tab. The revoked cookie cannot be reused.
	w.WriteHeader(204)
}

func (s *clubServer) bumpLocked() {
	// Coalesce slow consumers. A subscriber snapshots the next channel and
	// authoritative revisions under this same lock, including on reconnect.
	close(s.changed)
	s.changed = make(chan struct{})
}

func (s *clubServer) tick() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped {
		return
	}
	for _, a := range s.sessions {
		s.activeLocked(a)
	}
	s.store.tick()
	s.bumpLocked()
}

// A socket may carry only poll RPC. HTTP can recover uncertain poll writes by
// reference, never replay the write. Domain.execute checks the actor's grants
// and the complete typed input for either transport.
func (s *clubServer) execute(ctx context.Context, a *authSession, req effectRequest, ws bool) (int, any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.activeLocked(a) {
		return 401, nil
	}
	if ctx.Err() != nil {
		return 503, nil
	}
	poll := strings.HasPrefix(req.action, "gallery.")
	recovery := req.action == "gallery.status" || req.action == "gallery.audit"
	if ws != poll && !recovery {
		return domainFailure(invalid)
	}
	// Reads can advance a deadline. Wake subscribers only for an actual
	// revision change, so each refresh need not wake every connected client.
	before := s.store.revisions(a.actor)
	status, value := s.store.execute(a.actor, req.action, req.input)
	if !maps.Equal(before, s.store.revisions(a.actor)) {
		s.bumpLocked()
	}
	return status, value
}

func (s *clubServer) effects(w http.ResponseWriter, r *http.Request, a *authSession) {
	data := readBody(w, r)
	if data == nil {
		return
	}
	req, ok := parseEffect(data, false)
	if !ok {
		failHTTP(w, 400)
		return
	}
	status, observation := s.execute(r.Context(), a, req, false)
	if observation == nil {
		failHTTP(w, status)
		return
	}
	sendJSON(w, status, observation)
}

func (s *clubServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.Header().Set("Referrer-Policy", "no-referrer")
	if r.Host != s.host {
		failHTTP(w, 403)
		return
	}
	// No redirects, query credentials, path cleaning or escaped route aliases.
	if r.RequestURI != r.URL.Path {
		failHTTP(w, 404)
		return
	}
	path := r.URL.Path
	if !strings.HasPrefix(path, "/api/") {
		s.serveAsset(w, r)
		return
	}
	post := path == "/api/login" || path == "/api/logout" || path == "/api/effects"
	if !post && path != "/api/me" && path != "/api/session" && path != "/api/socket" && path != "/api/events" {
		failHTTP(w, 404)
		return
	}
	if post && r.Method != "POST" || !post && r.Method != "GET" {
		failHTTP(w, 405)
		return
	}
	if !post && r.ContentLength != 0 {
		failHTTP(w, 400)
		return
	}
	if (post || path == "/api/socket" || len(r.Header.Values("Origin")) != 0) && oneHeader(r, "Origin") != "http://"+s.host {
		failHTTP(w, 403)
		return
	}
	if path == "/api/login" {
		s.login(w, r)
		return
	}
	a := s.session(r)
	if a == nil {
		failHTTP(w, 401)
		return
	}
	if (path == "/api/effects" || path == "/api/events" || path == "/api/logout") && oneHeader(r, "X-Kkwari-Session") != a.id {
		failHTTP(w, 403)
		return
	}
	switch path {
	case "/api/me":
		sendJSON(w, 200, map[string]string{"actor": a.actor, "id": a.id})
	case "/api/session":
		sendJSON(w, 200, a.identity())
	case "/api/logout":
		s.logout(w, r, a)
	case "/api/effects":
		s.effects(w, r, a)
	case "/api/socket":
		s.socket(w, r, a)
	case "/api/events":
		s.events(w, r, a)
	}
}
