package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

type message struct {
	Type, ID, Code, Module string
	Revision               uint32
	Revisions              map[string]uint32
	Response               json.RawMessage
}

func readFrame(t *testing.T, raw []byte) message {
	t.Helper()
	var frame message
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if dec.Decode(&frame) != nil || dec.Decode(new(any)) != io.EOF {
		t.Fatalf("malformed stream packet %.100s", raw)
	}
	count := map[string]int{"ready": 2, "ping": 1, "change": 3, "response": 3, "end": 2}[frame.Type]
	if count == 0 || count != len(parseObject(raw)) {
		t.Fatalf("unexpected stream fields %.100s", raw)
	}
	return frame
}

func readWS(t *testing.T, conn *websocket.Conn) message {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(6 * time.Second))
	kind, data, err := conn.ReadMessage()
	if err != nil || kind != websocket.TextMessage {
		t.Fatalf("no text packet, %v", err)
	}
	return readFrame(t, data)
}

func (c *clubTest) dial(t *testing.T, auth credentials, origin string, status int) *websocket.Conn {
	t.Helper()
	header := http.Header{"Origin": {origin}}
	if auth.cookie != nil {
		header.Set("Cookie", auth.cookie.Name+"="+auth.cookie.Value)
	}
	socket, res, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(c.url, "http")+"/api/socket", header)
	if res == nil || res.StatusCode != status || (err != nil) == (status == 101) {
		t.Fatalf("wanted handshake %d, got %v", status, err)
	}
	if res.Body != nil {
		res.Body.Close()
	}
	if socket != nil {
		t.Cleanup(func() { socket.Close() })
	}
	return socket
}

func (c *clubTest) openSocket(t *testing.T, auth credentials) (*websocket.Conn, map[string]uint32) {
	t.Helper()
	ws := c.dial(t, auth, c.url, 101)
	if err := ws.WriteJSON(map[string]string{"type": "hello", "id": auth.id}); err != nil {
		t.Fatal(err)
	}
	first := readWS(t, ws)
	if first.Type != "ready" || len(first.Revisions) != 2 || first.Revisions["market"] == 0 || first.Revisions["gallery"] == 0 {
		t.Fatal("incorrect WS initial revisions")
	}
	return ws, first.Revisions
}

func socketRequest(t *testing.T, conn *websocket.Conn, number int, action, input string) string {
	t.Helper()
	id := fmt.Sprintf("db3938a0-8d69-4d47-85ba-%012x", number)
	body := fmt.Sprintf(`{"type":"request","id":%q,"action":%q,"input":%s}`, id, action, input)
	if err := conn.WriteMessage(websocket.TextMessage, []byte(body)); err != nil {
		t.Fatal(err)
	}
	return id
}

func socketEffect(t *testing.T, conn *websocket.Conn, number int, action, input, code string) packet {
	t.Helper()
	id := socketRequest(t, conn, number, action, input)
	for {
		frame := readWS(t, conn)
		if frame.Type == "change" || frame.Type == "ping" {
			continue
		}
		if frame.Type != "response" || frame.ID != id {
			t.Fatal("uncorrelated WS response")
		}
		return observation(t, frame.Response, code)
	}
}

type eventStream struct {
	*bufio.Reader
	io.Closer
}

func (s eventStream) next(t *testing.T) message {
	t.Helper()
	line, err := s.ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	empty, err := s.ReadString('\n')
	if err != nil || empty != "\n" || !strings.HasPrefix(line, "data: ") {
		t.Fatal("expected one JSON data line per event")
	}
	return readFrame(t, []byte(line[6:]))
}

func (c *clubTest) subscribe(t *testing.T, auth credentials) (eventStream, map[string]uint32) {
	t.Helper()
	response, err := c.client.Do(c.request("/api/events", "", auth))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	if response.StatusCode != 200 || response.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatal("invalid SSE subscription")
	}
	stream := eventStream{bufio.NewReader(response.Body), response.Body}
	first := stream.next(t)
	if first.Type != "ready" || len(first.Revisions) != 2 || first.Revisions["social"] == 0 || first.Revisions["pulse"] == 0 {
		t.Fatal("incorrect SSE initial revisions")
	}
	return stream, first.Revisions
}

func TestSocketAuthority(t *testing.T) {
	c := serveTest(t)
	a := c.login(t, "mina", credentials{})
	b := c.login(t, "jun", credentials{})
	c.dial(t, a, "https://other.invalid", 403)
	c.dial(t, credentials{}, c.url, 401)
	for _, bad := range []string{
		fmt.Sprintf(`{"type":"hello","id":%q}`, b.id),
		fmt.Sprintf(`{"type":"hello","id":%q,"id":%q}`, a.id, a.id),
		fmt.Sprintf(`{"type":"hello","id":%q,"actor":"jun"}`, a.id),
		`{"type":"hello","id":null}`,
	} {
		ws := c.dial(t, a, c.url, 101)
		if err := ws.WriteMessage(websocket.TextMessage, []byte(bad)); err != nil {
			t.Fatal(err)
		}
		if frame := readWS(t, ws); frame.Type != "end" || frame.Code != "FORBIDDEN" {
			t.Fatal("bad hello accepted")
		}
		_, _, err := ws.ReadMessage()
		if !websocket.IsCloseError(err, 4403) {
			t.Fatalf("unexpected end %v", err)
		}
	}
	for _, bad := range []string{
		`{"type":"hello","id":"again"}`,
		`{"type":"request","id":"x","action":"gallery.read","input":{}}`,
		`{"type":"request","id":"db3938a0-8d69-4d47-85ba-000000000001","action":"gallery.cast","input":{"turn":1,"turn":1}}`,
		strings.Repeat("a", maxMessage+1),
	} {
		ws, _ := c.openSocket(t, a)
		if err := ws.WriteMessage(websocket.TextMessage, []byte(bad)); err != nil {
			t.Fatal(err)
		}
		_ = ws.SetReadDeadline(time.Now().Add(time.Second))
		if _, _, err := ws.ReadMessage(); err == nil {
			t.Fatal("bad WS request accepted")
		} else if timeout, ok := err.(interface{ Timeout() bool }); ok && timeout.Timeout() {
			t.Fatal("bad request left connection open")
		}
	}
}

func TestLostVoteAndCuratorAudit(t *testing.T) {
	c := serveTest(t)
	mina := c.login(t, "mina", credentials{})
	jun := c.login(t, "jun", credentials{})
	curator := c.login(t, "curator", credentials{})
	a, ready := c.openSocket(t, mina)
	b, _ := c.openSocket(t, jun)
	m, _ := c.openSocket(t, curator)
	poll := socketEffect(t, a, 1, "gallery.read", "{}", "")
	if poll.Revision != ready["gallery"] || poll.Round != 1 || !poll.Open {
		t.Fatal("expected open first round")
	}
	input := fmt.Sprintf(`{"reference":%q,"round":1,"turn":%d,"sku":"blue"}`, poll.NextReference, poll.Turn)
	c.effect(t, mina, "gallery.cast", input, 400, "INVALID_INPUT")
	socketEffect(t, m, 2, "gallery.cast", input, "FORBIDDEN")
	socketEffect(t, a, 3, "gallery.finish", "{}", "FORBIDDEN")
	socketEffect(t, a, 4, "social.read", "{}", "INVALID_INPUT")
	socketRequest(t, a, 5, "gallery.cast", input)
	// A separate connection observes commit while the sender discards its ack.
	hint := readWS(t, b)
	if hint.Type != "change" || hint.Module != "gallery" || hint.Revision <= poll.Revision {
		t.Fatal("expected poll change")
	}
	a.Close()
	recovered := c.effect(t, mina, "gallery.status", lookup(poll.NextReference), 200, "")
	if recovered.Reference != poll.NextReference || recovered.Revision != hint.Revision || recovered.Choice != "blue" {
		t.Fatal("incorrect recovered ballot")
	}
	c.effect(t, jun, "gallery.status", lookup(poll.NextReference), 404, "NOT_FOUND")
	c.effect(t, curator, "gallery.status", lookup(poll.NextReference), 403, "FORBIDDEN")
	other := socketEffect(t, b, 6, "gallery.read", "{}", "")
	if other.Choice != "none" || len(other.Works) != 3 || other.Works[0].SKU != "blue" || other.Works[0].Votes != 1 {
		t.Fatal("vote leaked or counted incorrectly")
	}
	_, resume := c.openSocket(t, mina)
	if resume["gallery"] != hint.Revision {
		t.Fatal("WS reconnect behind")
	}
	control := socketEffect(t, m, 7, "gallery.read", "{}", "")
	finish := fmt.Sprintf(`{"reference":%q,"round":1,"turn":%d}`, control.NextReference, control.Turn)
	closed := socketEffect(t, m, 8, "gallery.finish", finish, "")
	if closed.Open || closed.Reference != control.NextReference {
		t.Fatal("finish failed")
	}
	audit := c.effect(t, curator, "gallery.audit", lookup(control.NextReference), 200, "")
	if audit.Revision != closed.Revision || audit.Open {
		t.Fatal("lost curator recovery")
	}
	c.effect(t, mina, "gallery.audit", lookup(control.NextReference), 403, "FORBIDDEN")
}

func TestSSEChangeAndReconnect(t *testing.T) {
	c := serveTest(t)
	a := c.login(t, "mina", credentials{})
	b := c.login(t, "jun", credentials{})
	events, start := c.subscribe(t, b)
	feed := c.effect(t, a, "social.read", "{}", 200, "")
	ref := feed.NextReference
	input := fmt.Sprintf(`{"reference":%q,"body":"해변에서","sku":"blue"}`, ref)
	saved := c.effect(t, a, "social.publish", input, 200, "")
	for {
		hint := events.next(t)
		if hint.Module == "pulse" {
			continue
		}
		if hint.Type != "change" || hint.Module != "social" || hint.Revision <= start["social"] || hint.Revision != saved.Revision {
			t.Fatal("wrong social hint")
		}
		break
	}
	events.Close()
	other := c.effect(t, b, "social.read", "{}", 200, "")
	if len(other.Posts) == 0 || other.Posts[0].Mine || other.Posts[0].Body != "해변에서" {
		t.Fatal("other actor did not receive the post")
	}
	recovered := c.effect(t, a, "social.status", lookup(ref), 200, "")
	if recovered.Reference != ref || recovered.Outcome != "publish" {
		t.Fatal("social status lost")
	}
	_, resume := c.subscribe(t, b)
	if resume["social"] != saved.Revision {
		t.Fatal("SSE reconnect behind")
	}
}

func TestRevokeAllStreams(t *testing.T) {
	for _, mode := range []string{"logout", "replacement", "expiry"} {
		t.Run(mode, func(t *testing.T) {
			c := serveTest(t)
			a := c.login(t, "mina", credentials{})
			b := c.login(t, "mina", credentials{})
			first, _ := c.openSocket(t, a)
			second, _ := c.openSocket(t, a)
			waiting := c.dial(t, a, c.url, 101)
			one, _ := c.subscribe(t, a)
			two, _ := c.subscribe(t, a)
			independent, _ := c.openSocket(t, b)
			want := "FORBIDDEN"
			switch mode {
			case "logout":
				c.send(t, c.request("/api/logout", "{}", a), 204)
			case "replacement":
				c.login(t, "jun", a)
			case "expiry":
				want = "EXPIRED"
				c.app.mu.Lock()
				c.app.sessions[a.cookie.Value].expires = time.Now().Add(-time.Second)
				c.app.mu.Unlock()
				c.app.tick()
			}
			for _, conn := range []*websocket.Conn{first, second, waiting} {
				if end := readWS(t, conn); end.Type != "end" || end.Code != want {
					t.Fatalf("WS did not end with %s", want)
				}
			}
			for _, stream := range []eventStream{one, two} {
				if end := stream.next(t); end.Type != "end" || end.Code != want {
					t.Fatalf("SSE did not end with %s", want)
				}
				if _, err := stream.ReadByte(); err != io.EOF {
					t.Fatal("SSE did not close")
				}
			}
			c.send(t, c.request("/api/session", "", a), 401)
			socketEffect(t, independent, 1, "gallery.read", "{}", "")
		})
	}
}

func TestChangesDuringReadyAndCancellation(t *testing.T) {
	c := serveTest(t)
	auth := c.login(t, "mina", credentials{})
	session := c.app.session(c.request("/api/events", "", auth))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	frames := make(chan streamFrame)
	resume := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		c.app.stream(ctx, session, nil, func(frame streamFrame) error {
			select {
			case frames <- frame:
				if frame.Type == "ready" {
					select {
					case <-resume:
					case <-ctx.Done():
						return ctx.Err()
					}
				}
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	}()
	next := func() streamFrame {
		select {
		case frame := <-frames:
			return frame
		case <-time.After(2 * time.Second):
			t.Fatal("missed a stream frame")
			return streamFrame{}
		}
	}
	// Wait for the initial snapshot, but deliberately stall that first write.
	// New revisions during attachment must not depend on a later tick.
	first := next()
	if first.Type != "ready" {
		t.Fatal("no initial snapshot")
	}
	feed := c.effect(t, auth, "social.read", "{}", 200, "")
	for i := range 3 {
		feed = c.effect(t, auth, "social.publish", fmt.Sprintf(`{"reference":%q,"body":"print %d","sku":"blue"}`, feed.NextReference, i), 200, "")
	}
	close(resume)
	for {
		frame := next()
		if frame.Module == "pulse" {
			continue
		}
		if frame.Type != "change" || frame.Module != "social" || frame.Revision != feed.Revision || frame.Revision <= first.Revisions["social"] {
			t.Fatal("slow reader missed the latest revision")
		}
		break
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("stream writer ignored cancellation")
	}
}

func TestStreamHeartbeat(t *testing.T) {
	if testing.Short() {
		t.Skip("real heartbeat interval")
	}
	t.Parallel()
	c := serveTest(t)
	a := c.login(t, "mina", credentials{})
	ws, _ := c.openSocket(t, a)
	events, _ := c.subscribe(t, a)
	started := time.Now()
	if readWS(t, ws).Type != "ping" || events.next(t).Type != "ping" || time.Since(started) > 5*time.Second {
		t.Fatal("missing heartbeat")
	}
}
