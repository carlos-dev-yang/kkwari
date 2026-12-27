package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testAssets(t *testing.T) string {
	t.Helper()
	root := filepath.Join(t.TempDir(), "한글 Print Club")
	for dir, list := range map[string]string{
		"web":                  "index.html style.css app.mjs ui.mjs market.mjs social.mjs pulse.mjs gallery.mjs prints.webp README.md unrelated.mjs",
		"dist/kkwari":          "engine.wasm binding.mjs index.mjs flows.mjs worker.mjs options.mjs page.mjs streams.mjs session.mjs .kkwari-build index.d.mts unrelated.mjs",
		"dist/kkwari/runtime":  "app.mjs bind.mjs client.mjs controller.mjs host.mjs operation.mjs publisher.mjs session.mjs stream.mjs wasm.mjs unrelated.mjs",
		"dist/kkwari/adapters": "realtime.mjs recovery.mjs stream-codec.mjs",
	} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0700); err != nil {
			t.Fatal(err)
		}
		for _, file := range strings.Fields(list) {
			if err := os.WriteFile(filepath.Join(root, dir, file), []byte(file), 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
	return root
}

func TestRejectAliasedFiles(t *testing.T) {
	root := testAssets(t)
	if _, err := loadAssets(root, filepath.Join(root, "web", "app.mjs")); err == nil {
		t.Fatal("database path is public")
	}
	for _, kind := range []string{"symlink", "directory", "hardlink"} {
		t.Run(kind, func(t *testing.T) {
			root := testAssets(t)
			file := filepath.Join(root, "web", "app.mjs")
			if kind == "directory" {
				file = filepath.Join(root, "dist", "kkwari")
			}
			target := filepath.Join(root, "private")
			if err := os.Rename(file, target); err != nil {
				t.Fatal(err)
			}
			link := os.Symlink
			if kind == "hardlink" {
				link = os.Link
			}
			if err := link(target, file); err != nil {
				t.Fatal(err)
			}
			if _, err := loadAssets(root, filepath.Join(root, "club.json")); err == nil {
				t.Fatal("accepted aliased asset")
			}
		})
	}
}

func TestLoopbackAndPublicFiles(t *testing.T) {
	root := testAssets(t)
	data := filepath.Join(root, "local-demo.json")
	for _, address := range []string{"0.0.0.0:0", "[::]:0", "example.test:80", ":0", "127.0.0.1", "192.0.2.1:8080"} {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		if err := runClub(ctx, address, data, root, io.Discard); err == nil || !strings.Contains(err.Error(), "loopback") {
			t.Errorf("accepted address %s", address)
		}
	}
	issued := map[string]bool{}
	for range 2 {
		ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
		t.Cleanup(cancel)
		output, writer := io.Pipe()
		t.Cleanup(func() { _ = output.Close() })
		exit := make(chan error, 1)
		go func() {
			err := runClub(ctx, "127.0.0.1:0", data, root, writer)
			_ = writer.CloseWithError(err)
			exit <- err
		}()
		var startup struct {
			URL   string
			Codes map[string]string
		}
		if err := json.NewDecoder(output).Decode(&startup); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(startup.URL, "http://127.0.0.1:") || len(startup.Codes) != 3 {
			t.Fatal("wrong startup record")
		}
		for _, user := range []string{"mina", "jun", "curator"} {
			code := startup.Codes[user]
			if len(code) < 12 || issued[code] {
				t.Fatal("missing or reused launch code")
			}
			issued[code] = true
		}
		client := http.Client{Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		check := func(path string, want int, mime string) {
			t.Helper()
			response, err := client.Get(startup.URL + path)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			body, err := io.ReadAll(response.Body)
			if err != nil {
				t.Fatal(err)
			}
			if response.StatusCode != want || !strings.HasPrefix(response.Header.Get("Content-Type"), mime) {
				t.Errorf("path %s got %d %s", path, response.StatusCode, response.Header.Get("Content-Type"))
			}
			if want == 200 && response.Header.Get("Referrer-Policy") != "no-referrer" {
				t.Errorf("%s must suppress referrers", path)
			}
			if want == 200 && response.Header.Get("Content-Security-Policy") == "" {
				t.Errorf("%s lacks CSP", path)
			}
			for code := range issued {
				if bytes.Contains(body, []byte(code)) {
					t.Fatal("code exposed")
				}
			}
		}
		for path, mime := range map[string]string{
			"/": "text/html", "/index.html": "text/html", "/style.css": "text/css", "/app.mjs": "text/javascript",
			"/prints.webp": "image/webp", "/kkwari/flows.mjs": "text/javascript", "/kkwari/adapters/recovery.mjs": "text/javascript",
			"/kkwari/worker.mjs": "text/javascript", "/kkwari/engine.wasm": "application/wasm",
			"/kkwari/runtime/session.mjs": "text/javascript", "/kkwari/adapters/realtime.mjs": "text/javascript",
		} {
			check(path, 200, mime)
		}
		for _, path := range []string{
			"/README.md", "/../app.mjs", "//app.mjs", "/%61pp.mjs", "/web/app.mjs", "/app.mjs?code=x",
			"/local-demo.json", "/unrelated.mjs", "/kkwari/", "/kkwari/unrelated.mjs", "/kkwari/runtime/unrelated.mjs",
			"/kkwari/.kkwari-build", "/kkwari/index.d.mts", "/dist/kkwari/index.mjs", "/server/main.go", "/engine/host.json",
			"/api/session?token=x", "/api/%73ession", "/api/socket?session=x", "/api/debug",
		} {
			check(path, 404, "application/json")
		}
		client.CloseIdleConnections()
		cancel()
		if err := <-exit; err != nil {
			t.Fatal(err)
		}
	}
}

// Wait for the server to authorize the headers and start reading a body.
// Unlike a preconnect, this request must receive an HTTP response.
func pendingRevokedPost(t *testing.T, c *clubTest, a credentials, path, raw string) func() {
	t.Helper()
	req := c.request(path, raw, a)
	conn, err := net.DialTimeout("tcp", req.Host, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(7 * time.Second))
	if _, err := fmt.Fprintf(conn, "POST %s HTTP/1.1\r\nHost: %s\r\nContent-Length: %d\r\nExpect: 100-continue\r\n", path, req.Host, len(raw)); err != nil {
		t.Fatal(err)
	}
	if err := req.Header.Write(conn); err != nil {
		t.Fatal(err)
	}
	if _, err := io.WriteString(conn, "\r\n"); err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewReader(conn)
	expect := func(status int) {
		t.Helper()
		response, err := http.ReadResponse(reader, req)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if response.StatusCode != status {
			t.Fatalf("pending %s got %d, want %d", path, response.StatusCode, status)
		}
		if len(response.Header.Values("Set-Cookie")) != 0 {
			t.Fatal("pending request modified the browser cookie")
		}
	}
	expect(100)
	return func() {
		if _, err := io.WriteString(conn, raw); err != nil {
			t.Fatal(err)
		}
		expect(401)
	}
}

func TestShutdownWithPreconnect(t *testing.T) {
	root := testAssets(t)
	data := filepath.Join(root, "shutdown.json")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	output, writer := io.Pipe()
	defer output.Close()
	exit := make(chan error, 1)
	go func() {
		err := runClub(ctx, "127.0.0.1:0", data, root, writer)
		_ = writer.CloseWithError(err)
		exit <- err
	}()
	var startup struct {
		URL   string
		Codes map[string]string
	}
	if err := json.NewDecoder(output).Decode(&startup); err != nil {
		t.Fatal(err)
	}
	// A browser can preconnect without writing a byte. A subsequent request
	// on a separate socket ensures the listener has accepted this one.
	idle, err := net.DialTimeout("tcp", strings.TrimPrefix(startup.URL, "http://"), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer idle.Close()
	c := &clubTest{url: startup.URL, client: &http.Client{Timeout: 8 * time.Second}, codes: startup.Codes}
	defer c.client.CloseIdleConnections()
	old := c.login(t, "jun", credentials{})
	a := c.login(t, "mina", old)
	shop := c.effect(t, a, "market.read", "{}", 200, "")
	cart := c.effect(t, a, "market.adjust", fmt.Sprintf(`{"reference":%q,"cartRevision":1,"quantity":1,"sku":"blue"}`, shop.NextReference), 200, "")
	events, _ := c.subscribe(t, a)
	c.send(t, c.request("/api/me", "", a), 200)
	order := fmt.Sprintf(`{"action":"market.order","input":{"cartRevision":2,"dueKrw":31000,"reference":%q}}`, cart.NextReference)
	finishOrder := pendingRevokedPost(t, c, a, "/api/effects", order)

	start := time.Now()
	cancel()
	for {
		frame := events.next(t)
		if frame.Type == "change" || frame.Type == "ping" {
			continue
		}
		if frame.Type != "end" || frame.Code != "FORBIDDEN" {
			t.Fatal("missing SSE revocation")
		}
		break
	}
	// stop has revoked the session. Completing a previously authorized
	// request now must not submit an order after that boundary.
	finishOrder()
	err = <-exit
	elapsed := time.Since(start)
	if err != nil || elapsed >= 3*time.Second {
		t.Fatalf("shutdown with preconnect and live SSE took %v, err=%v", elapsed, err)
	}
	t.Logf("shutdown with preconnect, active HTTP and SSE: %v", elapsed)
	if _, err := events.ReadByte(); err != io.EOF {
		t.Fatalf("SSE not closed: %v", err)
	}
	_ = idle.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := idle.Read(make([]byte, 1)); err != io.EOF {
		t.Fatalf("preconnect not closed: %v", err)
	}
	d := testDomain(t, data)
	receipt := testEffect(t, d, "mina", "market.status", testRow{"reference": cart.Reference}, 200)
	if receipt["outcome"] != "cart" || receipt["cartRevision"] != 2.0 {
		t.Fatal("committed write lost on shutdown")
	}
	testEffect(t, d, "mina", "market.status", testRow{"reference": cart.NextReference}, 404)
}
