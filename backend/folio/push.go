package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/gorilla/websocket"
	"net/http"
	"strings"
	"time"
)

// These are database watermarks or a complete bounded sample set. No
// browser command, UI state, prices under review, or grants live here.
type watermark struct {
	Market uint32 `json:"market"`
	Social uint32 `json:"social"`
}
type streamStamp struct {
	Versions watermark
	Revision uint32
	At       int64
}

func (site browserAPI) readStream(minutes int64, previous streamStamp) (streamStamp, any, <-chan struct{}) {
	s := site.db
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.store
	var key streamStamp
	if minutes == 0 {
		key.Versions = watermark{d.marketVersion(site.actor), d.Social}
	} else {
		key.At = time.Now().Unix()
		key.Revision = d.Version
	}
	if previous == key {
		return key, nil, s.changes
	}
	if minutes != 0 {
		return key, s.live(key.At, minutes), s.changes
	}
	return key, key.Versions, s.changes
}

func (site browserAPI) push(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		fail(w, invalid)
		return
	}
	var minutes int64
	if strings.HasPrefix(r.URL.Path, "/v1/live/") {
		switch r.URL.RawQuery {
		case "minutes=1":
			minutes = 1
		case "minutes=5":
			minutes = 5
		case "minutes=15":
			minutes = 15
		default:
			fail(w, invalid)
			return
		}
	} else if r.URL.RawQuery != "" {
		fail(w, invalid)
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	var socket *websocket.Conn
	var counter uint64
	control := http.NewResponseController(w)
	if strings.HasSuffix(r.URL.Path, "/socket") {
		up := websocket.Upgrader{HandshakeTimeout: 3 * time.Second}
		ws, e := up.Upgrade(w, r, nil)
		if e != nil {
			return
		}
		socket = ws
		defer socket.Close()
		socket.SetReadLimit(1024)
		_ = socket.SetReadDeadline(time.Now().Add(30 * time.Second))
		socket.SetPongHandler(func(string) error { return socket.SetReadDeadline(time.Now().Add(30 * time.Second)) })
		// This socket sends data in one direction. No unbounded receive queue.
		go func() {
			defer cancel()
			if _, b, err := ws.ReadMessage(); err == nil {
				received(r, len(b))
			}
		}()
	} else {
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		w.Header().Set("X-Accel-Buffering", "no")
	}
	send := func(data any) error {
		body := []byte(":alive")
		if data != nil {
			var err error
			body, err = json.Marshal(data)
			if err != nil {
				return err
			}
		}
		if socket != nil {
			_ = socket.SetWriteDeadline(time.Now().Add(4 * time.Second))
			return socket.WriteMessage(websocket.TextMessage, body)
		}
		_ = control.SetWriteDeadline(time.Now().Add(4 * time.Second))
		counter++
		if _, err := fmt.Fprintf(w, "id: %d\ndata: %s\n\n", counter, body); err != nil {
			return err
		}
		return control.Flush()
	}
	beat := time.NewTicker(8 * time.Second)
	defer beat.Stop()
	var clock <-chan time.Time
	if minutes > 0 {
		timer := time.NewTicker(time.Second)
		defer timer.Stop()
		clock = timer.C
	}
	var key streamStamp
	for {
		current, data, next := site.readStream(minutes, key)
		if data != nil && send(data) != nil {
			return
		}
		key = current
		select {
		case <-ctx.Done():
			return
		case <-clock:
		case <-next:
		case <-beat.C:
			if socket != nil && socket.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
				return
			}
			if minutes == 0 && send(nil) != nil {
				return
			}
		}
	}
}
