package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/gorilla/websocket"
)

type streamFrame struct {
	Type      string            `json:"type"`
	Code      string            `json:"code,omitempty"`
	Revisions map[string]uint32 `json:"revisions,omitempty"`
	Module    string            `json:"module,omitempty"`
	Revision  uint32            `json:"revision,omitempty"`
	ID        string            `json:"id,omitempty"`
	Response  any               `json:"response,omitempty"`
}

type frameWriter func(streamFrame) error

const (
	pingInterval = 4 * time.Second
	writeWindow  = 3 * time.Second
)

func (s *clubServer) snapshot(a *authSession, modules []string) (map[string]uint32, <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.activeLocked(a) {
		return nil, nil
	}
	versions := s.store.revisions(a.actor)
	selected := make(map[string]uint32, len(modules))
	for _, m := range modules {
		selected[m] = versions[m]
	}
	return selected, s.changed
}

// The connection has one writer. Network backpressure never delays a store
// operation, and a slow reader can skip redundant hints but not RPC responses.
func (s *clubServer) stream(ctx context.Context, a *authSession, requests <-chan []byte, send frameWriter) {
	modules := []string{"social", "pulse"}
	if requests != nil {
		modules = []string{"market", "gallery"}
	}
	last, changed := s.snapshot(a, modules)
	end := func() { _ = send(streamFrame{Type: "end", Code: a.reason}) }
	if last == nil {
		end()
		return
	}
	if send(streamFrame{Type: "ready", Revisions: last}) != nil {
		return
	}
	ping := time.NewTicker(pingInterval)
	defer ping.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-a.done:
			end()
			return
		case <-ping.C:
			if send(streamFrame{Type: "ping"}) != nil {
				return
			}
		case data, ok := <-requests:
			if !ok {
				return
			}
			req, valid := parseEffect(data, true)
			if !valid {
				return
			}
			_, observation := s.execute(ctx, a, req, true)
			select {
			case <-a.done:
				end()
				return
			default:
			}
			if observation == nil || send(streamFrame{Type: "response", ID: req.id, Response: observation}) != nil {
				return
			}
		case <-changed:
			var next map[string]uint32
			next, changed = s.snapshot(a, modules)
			if next == nil {
				end()
				return
			}
			for _, module := range modules {
				if next[module] > last[module] {
					if send(streamFrame{Type: "change", Module: module, Revision: next[module]}) != nil {
						return
					}
				}
			}
			last = next
		}
	}
}

func (s *clubServer) events(w http.ResponseWriter, r *http.Request, a *authSession) {
	w.Header().Set("Content-Type", "text/event-stream")
	control := http.NewResponseController(w)
	s.stream(r.Context(), a, nil, func(frame streamFrame) error {
		if err := control.SetWriteDeadline(time.Now().Add(writeWindow)); err != nil {
			return err
		}
		packet, err := json.Marshal(frame)
		if err != nil {
			return err
		}
		if _, err = fmt.Fprintf(w, "data: %s\n\n", packet); err != nil {
			return err
		}
		if err := control.Flush(); err != nil {
			return err
		}
		return control.SetWriteDeadline(time.Time{})
	})
}

func readSocket(ctx context.Context, conn *websocket.Conn, requests chan<- []byte) {
	defer close(requests)
	conn.SetReadLimit(maxMessage)
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(15 * time.Second))
	})
	for {
		kind, data, err := conn.ReadMessage()
		if err != nil || kind != websocket.TextMessage {
			return
		}
		_ = conn.SetReadDeadline(time.Now().Add(15 * time.Second))
		select {
		case requests <- data:
		case <-ctx.Done():
			return
		}
	}
}

func (s *clubServer) socket(w http.ResponseWriter, r *http.Request, a *authSession) {
	// The API router has already checked the exact Origin, Host and cookie.
	upgrader := websocket.Upgrader{HandshakeTimeout: writeWindow}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	requests := make(chan []byte)
	go readSocket(ctx, conn, requests)
	send := func(frame streamFrame) error {
		deadline := time.Now().Add(writeWindow)
		if frame.Type == "ping" {
			if err := conn.WriteControl(websocket.PingMessage, nil, deadline); err != nil {
				return err
			}
		}
		if err := conn.SetWriteDeadline(deadline); err != nil {
			return err
		}
		if err := conn.WriteJSON(frame); err != nil {
			return err
		}
		if frame.Type == "end" {
			return conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4403, frame.Code), deadline)
		}
		return nil
	}
	select {
	case <-ctx.Done():
		return
	case <-time.After(5 * time.Second):
		// Limit an unauthenticated hello even if the peer sends control frames.
		return
	case <-a.done:
		_ = send(streamFrame{Type: "end", Code: a.reason})
		return
	case raw, ok := <-requests:
		if !ok {
			return
		}
		hello := parseObject(raw)
		if len(hello) != 2 || hello.text("type") != "hello" || hello.text("id") != a.id {
			_ = send(streamFrame{Type: "end", Code: "FORBIDDEN"})
			return
		}
	}
	s.stream(ctx, a, requests, send)
}
