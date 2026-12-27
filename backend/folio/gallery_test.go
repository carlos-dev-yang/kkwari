package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func openRound(t *testing.T) *gallery {
	t.Helper()
	g, err := openGallery(filepath.Join(t.TempDir(), "gallery.json"), 100)
	if err != nil {
		t.Fatal(err)
	}
	return g
}
func sendGallery(t *testing.T, g *gallery, actor, kind, sku string, seconds int, at int64) galleryPacket {
	t.Helper()
	c := nextIntent(g, actor, kind)
	c.SKU = sku
	c.Seconds = seconds
	p, code := g.apply(actor, c, at)
	if code != "" {
		t.Fatal(kind, code)
	}
	return p
}
func nextIntent(g *gallery, a, kind string) galleryIntent {
	p, _ := g.snapshot(a)
	return galleryIntent{Kind: kind, Round: p.Round, Turn: p.Turn, Reference: p.NextReference}
}
func TestGalleryVoteIsolationReplayAndPersistence(t *testing.T) {
	g := openRound(t)
	first := nextIntent(g, "seoyun", "cast")
	first.SKU = "blue"
	sendGallery(t, g, "seoyun", "cast", "blue", 0, 100)
	sendGallery(t, g, "daon", "cast", "coast", 0, 100)
	sendGallery(t, g, "seoyeon", "cast", "blue", 0, 100)
	before, _ := g.snapshot("wall")
	if before.Revision != 4 || before.Choice != "none" || before.NextReference != "none" || before.Works[0].Votes != 2 || before.Works[1].Votes != 1 {
		t.Fatal(before)
	}
	sendGallery(t, g, "daon", "cast", "sun", 0, 100)
	after, _ := g.snapshot("curator")
	if after.Choice != "none" || after.Works[1].Votes != 0 || after.Works[2].Votes != 1 {
		t.Fatal(after)
	}
	restarted, err := openGallery(g.file, 100)
	if err != nil {
		t.Fatal(err)
	}
	p, code := restarted.apply("seoyun", first, 101)
	if code != "" || p.Revision != 2 || p.Reference != first.Reference {
		t.Fatal(code, p)
	}
	first.SKU = "sun"
	if _, code := restarted.apply("seoyun", first, 101); code != mismatch {
		t.Fatal(code)
	}
	if _, code := restarted.apply("daon", galleryIntent{Kind: "status", Reference: first.Reference}, 101); code != missing {
		t.Fatal(code)
	}
	if now, _ := restarted.snapshot("seoyun"); now.Choice != "blue" || now.Revision != 5 {
		t.Fatal(now)
	}
}
func TestGalleryCloseWinsAtDeadlineWithoutTick(t *testing.T) {
	g := openRound(t)
	sendGallery(t, g, "curator", "timer", "", 5, 100)
	draft := nextIntent(g, "daon", "cast")
	draft.SKU = "sun"
	latest := nextIntent(g, "seoyun", "cast")
	latest.SKU = "blue"
	if err := g.advance(103); err != nil {
		t.Fatal(err)
	}
	if p, code := g.apply("seoyun", latest, 104); code != "" || p.Remaining != 1 {
		t.Fatal(code, p)
	}
	if _, code := g.apply("daon", draft, 105); code != conflict {
		t.Fatal(code)
	}
	final, _ := g.snapshot("wall")
	if final.Open || final.Remaining != 0 || final.Works[0].Votes != 1 || final.Works[2].Votes != 0 {
		t.Fatal(final)
	}
	next := sendGallery(t, g, "curator", "next", "", 0, 106)
	if !next.Open || next.Round != 2 || next.Timed || next.Works[0].Votes != 0 {
		t.Fatal(next)
	}
	if _, code := g.apply("daon", draft, 107); code != conflict {
		t.Fatal(code)
	}
	r, err := openGallery(g.file, 108)
	if err != nil {
		t.Fatal(err)
	}
	if x, code := r.apply("seoyun", galleryIntent{Kind: "status", Reference: latest.Reference}, 109); code != "" || x.Round != 1 || x.Choice != "blue" {
		t.Fatal(x, code)
	}
	if x, _ := r.snapshot("seoyun"); x.Choice != "none" || x.Round != 2 {
		t.Fatal(x)
	}
}
func TestGalleryConcurrentClaimsDoNotMultiplyVotes(t *testing.T) {
	g := openRound(t)
	var group sync.WaitGroup
	for _, actor := range []string{"daon", "seoyun", "seoyeon"} {
		c := nextIntent(g, actor, "cast")
		c.SKU = "coast"
		for range 10 {
			group.Add(1)
			go func() {
				defer group.Done()
				if _, code := g.apply(actor, c, 100); code != "" {
					t.Error(code)
				}
			}()
		}
	}
	group.Wait()
	p, _ := g.snapshot("wall")
	if p.Revision != 4 || p.Works[1].Votes != 3 {
		t.Fatal(p)
	}
	for _, row := range [][2]string{{"wall", "cast"}, {"seoyun", "finish"}, {"curator", "cast"}, {"curator", "status"}, {"seoyeon", "audit"}} {
		if _, code := g.apply(row[0], nextIntent(g, row[0], row[1]), 100); code != denied {
			t.Error(row, code)
		}
	}
}
func TestGalleryStrictWireAndSocket(t *testing.T) {
	g := openRound(t)
	for _, raw := range []string{
		`{"kind":"finish","round":1,"turn":"2","reference":"abc"}`,
		`{"kind":"finish","round":1,"turn":1,"reference":"abc","actor":"seoyun"}`,
		`{"kind":"finish","round":1,"turn":false,"reference":"abc"}`,
		`{"kind":"finish","round":1,"turn":1,"reference":"abc","\u0074urn":1}`,
		`{"kind":"finish","round":1,"turn":1,"reference":"abc","seconds":null}`,
		`{"kind":"cast","round":1,"turn":1,"reference":"abc"}`,
		`{"kind":"cast","round":1,"turn":1,"reference":"abc","sku":"blue"} {}`,
	} {
		if _, ok := decodeGallery([]byte(raw)); ok {
			t.Fatal(raw)
		}
	}
	host := httptest.NewServer(g)
	defer host.Close()
	req, err := http.Get(host.URL + "/v1/gallery/stream")
	if err != nil {
		t.Fatal(err)
	}
	req.Body.Close()
	if req.StatusCode != 401 {
		t.Fatal(req.Status)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	ws, _, err := websocket.DefaultDialer.DialContext(ctx, "ws"+strings.TrimPrefix(host.URL, "http")+"/v1/gallery/socket", http.Header{"Authorization": {"Bearer " + g.keys["seoyun"]}})
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	_ = ws.SetReadDeadline(time.Now().Add(3 * time.Second))
	var frame struct {
		Kind string
		Data galleryPacket
	}
	if err := ws.ReadJSON(&frame); err != nil || frame.Kind != "frame" {
		t.Fatal(err, frame.Kind)
	}
	cmd := fmt.Sprintf(`{"kind":"cast","round":1,"turn":1,"reference":%q,"sku":"sun"}`, frame.Data.NextReference)
	if !json.Valid([]byte(cmd)) {
		t.Fatal(cmd)
	}
	if err := ws.WriteMessage(websocket.TextMessage, []byte(cmd)); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for range 2 {
		if err := ws.ReadJSON(&frame); err != nil {
			t.Fatal(err)
		}
		if frame.Data.Revision != 2 || frame.Data.Choice != "sun" {
			t.Fatal(frame)
		}
		seen[frame.Kind] = true
	}
	if !seen["result"] || !seen["frame"] {
		t.Fatal(seen)
	}
}

func TestGallerySSEAndCommittedDeadlineSurviveRestart(t *testing.T) {
	g := openRound(t)
	base := time.Now().Unix()
	sendGallery(t, g, "curator", "timer", "", 10, base)
	host := httptest.NewServer(g)
	defer host.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", host.URL+"/v1/gallery/stream", nil)
	req.Header.Set("Authorization", "Bearer "+g.keys["wall"])
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Last-Event-ID", "1")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatal(res.Status)
	}
	rd := bufio.NewReader(res.Body)
	frame := func(want string) galleryPacket {
		line, err := rd.ReadString('\n')
		if err != nil || line != "id: "+want+"\n" {
			t.Fatal(line, err)
		}
		data, err := rd.ReadString('\n')
		if err != nil || !strings.HasPrefix(data, "data: ") {
			t.Fatal(data, err)
		}
		end, _ := rd.ReadString('\n')
		if end != "\n" {
			t.Fatal("missing SSE separator")
		}
		var msg struct{ Data galleryPacket }
		if err := json.Unmarshal([]byte(data[6:]), &msg); err != nil {
			t.Fatal(err)
		}
		return msg.Data
	}
	if p := frame("2"); p.Remaining != 10 || p.NextReference != "none" {
		t.Fatal(p)
	}
	sendGallery(t, g, "seoyun", "cast", "coast", 0, base)
	if p := frame("3"); p.Choice != "none" || p.Works[1].Votes != 1 {
		t.Fatal(p)
	}
	again, err := openGallery(g.file, base+11)
	if err != nil {
		t.Fatal(err)
	}
	if p, _ := again.snapshot("curator"); p.Remaining != 0 || p.Open || p.Works[1].Votes != 1 {
		t.Fatal(p)
	}
}
func TestGalleryNeverPublishAnUnstoredChange(t *testing.T) {
	g := openRound(t)
	p, next := g.snapshot("daon")
	c := nextIntent(g, "daon", "cast")
	c.SKU = "blue"
	g.file = filepath.Join(t.TempDir(), "missing", "gallery")
	if _, code := g.apply("daon", c, 100); code != unavailable {
		t.Fatal(code)
	}
	after, ch := g.snapshot("daon")
	if p != after || ch != next {
		t.Fatal("write without a durable commit")
	}
	g.file = filepath.Join(t.TempDir(), "gallery")
	if err := os.WriteFile(g.file, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := openGallery(g.file, 105); err == nil {
		t.Fatal("invalid store accepted")
	}
}
