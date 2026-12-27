package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

// Commands come from the authorized client. No actor or URL is accepted
// in the wire message. SSE and the duplex socket use the same byte validator.
func decodeGallery(b []byte) (galleryIntent, bool) {
	var c galleryIntent
	if len(b) > 4096 || !utf8.Valid(b) || json.Unmarshal(b, &c) != nil {
		return c, false
	}
	fields := map[string]bool{"kind": true, "reference": true}
	switch c.Kind {
	case "status", "audit":
	case "cast", "timer", "finish", "next":
		fields["round"] = true
		fields["turn"] = true
		if c.Kind == "cast" {
			fields["sku"] = true
		}
		if c.Kind == "timer" {
			fields["seconds"] = true
		}
	default:
		return c, false
	}
	ok := decodeFlat(b, fields, &c) && id.MatchString(c.Reference) && (c.Kind != "cast" || id.MatchString(c.SKU))
	return c, ok
}

func (g *gallery) execute(a string, b []byte) object {
	c, ok := decodeGallery(b)
	if !ok {
		return object{"kind": "error", "code": invalid}
	}
	p, code := g.apply(a, c, time.Now().Unix())
	if code != "" {
		return object{"kind": "error", "reference": c.Reference, "code": code}
	}
	return object{"kind": "result", "reference": c.Reference, "data": p}
}

func (g *gallery) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	a := ""
	if len(r.Header.Values("Authorization")) == 1 && r.Header.Get("Origin") == "" {
		for name, k := range g.keys {
			if r.Header.Get("Authorization") == "Bearer "+k {
				a = name
				break
			}
		}
	}
	if a == "" {
		fail(w, denied)
		return
	}
	g.serveAs(w, r, a, false)
}
func (g *gallery) serveAs(w http.ResponseWriter, r *http.Request, a string, browser bool) {
	if r.URL.RawQuery != "" || r.URL.RawPath != "" {
		fail(w, invalid)
		return
	}
	switch r.Method + " " + r.URL.Path {
	case "GET /v1/gallery/socket":
		g.socket(w, r, a, browser)
	case "GET /v1/gallery/stream":
		g.events(w, r, a, browser)
	case "POST /v1/gallery/command":
		if strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]) != "application/json" {
			fail(w, invalid)
			return
		}
		b, err := io.ReadAll(io.LimitReader(r.Body, 4097))
		if err != nil || len(b) > 4096 {
			fail(w, invalid)
			return
		}
		respond(w, http.StatusOK, g.execute(a, b))
	default:
		fail(w, missing)
	}
}

// An SSE event ID is a data watermark. Reconnection always starts with a
// complete snapshot, including changes since any prior Last-Event-ID.
func (g *gallery) events(w http.ResponseWriter, r *http.Request, a string, browser bool) {
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("X-Accel-Buffering", "no")
	control := http.NewResponseController(w)
	timer := time.NewTicker(8 * time.Second)
	defer timer.Stop()
	var last uint32
	for {
		p, next := g.snapshot(a)
		_ = control.SetWriteDeadline(time.Now().Add(4 * time.Second))
		if last != p.Revision {
			b, err := json.Marshal(object{"kind": "frame", "data": p})
			if err != nil {
				return
			}
			if _, err = fmt.Fprintf(w, "id: %d\ndata: %s\n\n", p.Revision, b); err != nil {
				return
			}
			last = p.Revision
		} else {
			// Browser EventSource does not expose SSE comments to a liveness monitor.
			beat := ": alive\n\n"
			if browser {
				beat = "data: :alive\n\n"
			}
			if _, err := io.WriteString(w, beat); err != nil {
				return
			}
		}
		if err := control.Flush(); err != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-timer.C:
		case <-next:
		}
	}
}

func (g *gallery) socket(w http.ResponseWriter, r *http.Request, a string, browser bool) {
	up := websocket.Upgrader{HandshakeTimeout: 3 * time.Second, EnableCompression: false}
	ws, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	ws.SetReadLimit(4096)
	_ = ws.SetReadDeadline(time.Now().Add(24 * time.Second))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(24 * time.Second)) })
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	// One reader and one writer. Backpressure cannot allocate a growing queue.
	commands := make(chan []byte)
	go func() {
		defer cancel()
		for {
			kind, b, err := ws.ReadMessage()
			if err == nil {
				received(r, len(b))
			}
			if err != nil || kind != websocket.TextMessage {
				return
			}
			select {
			case commands <- b:
			case <-ctx.Done():
				return
			}
		}
	}()
	write := func(v any) error { _ = ws.SetWriteDeadline(time.Now().Add(4 * time.Second)); return ws.WriteJSON(v) }
	heart := time.NewTicker(8 * time.Second)
	defer heart.Stop()
	var last uint32
	for {
		p, next := g.snapshot(a)
		if last != p.Revision {
			if err := write(object{"kind": "frame", "data": p}); err != nil {
				return
			}
			last = p.Revision
		}
		select {
		case <-ctx.Done():
			return
		case <-heart.C:
			// Browser JS cannot observe control pings. Keep one bounded text heartbeat.
			if browser {
				_ = ws.SetWriteDeadline(time.Now().Add(4 * time.Second))
				if ws.WriteMessage(websocket.TextMessage, []byte(":alive")) != nil {
					return
				}
			}
			if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
				return
			}
		case b := <-commands:
			if err := write(g.execute(a, b)); err != nil {
				return
			}
		case <-next:
		}
	}
}
