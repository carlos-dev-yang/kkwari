package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestClientCacheBoundary(t *testing.T) {
	dir := t.TempDir()
	body := []byte("named module")
	name := "engine/demo-" + fmt.Sprintf("%x", sha256.Sum256(body))[:16] + ".wasm"
	list := []string{"room.html", "assets/worker.js", "assets/chunk-B4JSDFG2.js", "assets/base.css", name}
	b, _ := json.Marshal(list)
	if err := os.WriteFile(filepath.Join(dir, "files.json"), b, 0600); err != nil {
		t.Fatal(err)
	}
	for _, f := range list {
		file := filepath.Join(dir, f)
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, body, 0600); err != nil {
			t.Fatal(err)
		}
	}
	files, err := loadAssets(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		route     string
		want      int
		immutable bool
	}{
		{"/room", 200, false}, {"/room.html", 404, false}, {"/assets/worker.js", 200, false}, {"/assets/chunk-B4JSDFG2.js", 200, true}, {"/assets/base.css", 200, false}, {"/" + name, 200, true}, {"/store.json", 404, false}, {"/files.json", 404, false}, {"/v1/engine", 404, false},
	} {
		const origin = "http://127.0.0.1:4610"
		req := httptest.NewRequest("GET", origin+c.route, nil)
		w := httptest.NewRecorder()
		files.serve(w, req, origin, "seoyun")
		if w.Code != c.want || strings.Contains(w.Header().Get("Cache-Control"), "immutable") != c.immutable {
			t.Errorf("%s code %d headers %v", c.route, w.Code, w.Header())
		}
		if c.want == 200 {
			tag := w.Header().Get("ETag")
			if tag == "" {
				t.Fatal("missing ETag")
			}
			req.Header.Set("If-None-Match", tag)
			again := httptest.NewRecorder()
			files.serve(again, req, origin, "seoyun")
			if again.Code != 304 || again.Body.Len() != 0 {
				t.Fatal("revalidation", c.route)
			}
		}
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte("modified"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadAssets(dir); err == nil {
		t.Fatal("modified Wasm kept an immutable URL")
	}
}

func TestWorkerOwnsClientIO(t *testing.T) {
	const root = "http://127.0.0.1:4610"
	files := assets{"/room.html": {etag: "room"}, "/assets/worker.js": {etag: "worker"}}
	for _, route := range []string{"/room", "/assets/worker.js"} {
		for _, verb := range []string{"GET", "HEAD"} {
			for _, revalidate := range []bool{false, true} {
				key := route
				if route == "/room" {
					key = "/room.html"
				}
				r := httptest.NewRequest(verb, root+route, nil)
				if revalidate {
					r.Header.Set("If-None-Match", files[key].etag)
				}
				w := httptest.NewRecorder()
				files.serve(w, r, root, "seoyun")
				if (!revalidate && w.Code != 200) || (revalidate && w.Code != 304) {
					t.Fatal(route, verb, w.Code)
				}
				csp := w.Header().Get("Content-Security-Policy")
				if route == "/room" {
					if !strings.Contains(csp, "connect-src 'none'") || !strings.Contains(csp, "worker-src "+root+"/assets/worker.js") || !strings.Contains(csp, "form-action 'none'") || strings.Contains(csp, "unsafe-eval") {
						t.Fatalf("render policy %q", csp)
					}
				} else {
					if !strings.Contains(csp, "'wasm-unsafe-eval'") || strings.Contains(csp, "'unsafe-eval'") || !strings.Contains(csp, "worker-src 'none'") || !strings.Contains(csp, "connect-src "+root+"/v1/ "+root+"/engine/ ws://127.0.0.1:4610/v1/") {
						t.Fatalf("worker policy %q", csp)
					}
				}
			}
		}
	}
}

// A top-level SVG has no HTML <link rel="icon">. Firefox can ask for
// /favicon.ico even when the user opens it directly from a clean profile.
func TestStandaloneIconIsDataOnly(t *testing.T) {
	const origin = "http://127.0.0.1:4610"
	const body = "<svg/>"
	const tag = "W/\"icon\""
	files := assets{
		"/layers.svg": {data: []byte(body), kind: "image/svg+xml", etag: tag},
	}
	for _, path := range []string{"/layers.svg", "/favicon.ico"} {
		for _, c := range []struct {
			method     string
			revalidate bool
			code       int
			want       string
		}{
			{"GET", false, 200, body}, {"HEAD", false, 200, ""},
			{"GET", true, 304, ""}, {"HEAD", true, 304, ""},
			{"POST", false, 405, ""},
		} {
			request := httptest.NewRequest(c.method, origin+path, nil)
			if c.revalidate {
				request.Header.Set("If-None-Match", tag)
			}
			response := httptest.NewRecorder()
			files.serve(response, request, origin, "seoyun")
			if response.Code != c.code || response.Body.String() != c.want {
				t.Errorf("%s %s with revalidation %t got %d %q", c.method, path, c.revalidate, response.Code, response.Body.String())
				continue
			}
			if c.code == 405 {
				continue
			}
			values := response.Header()
			if values.Get("Content-Type") != "image/svg+xml" || values.Get("ETag") != tag ||
				values.Get("Cross-Origin-Resource-Policy") != "same-origin" {
				t.Errorf("%s invalid headers %v", path, values)
			}
			want := "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'none'; worker-src 'none'; img-src " + origin + "/favicon.ico"
			if policy := values.Get("Content-Security-Policy"); policy != want {
				t.Errorf("%s unexpected icon policy %q", path, policy)
			}
		}
	}
	for _, path := range []string{"/room.html", "/assets/worker.js"} {
		if strings.Contains(clientPolicy(origin, path), "favicon.ico") {
			t.Errorf("icon exception crossed into %s", path)
		}
	}
	for _, path := range []string{"/favicon.ico", "/favicon.svg", "/favicons/favicon.ico"} {
		response := httptest.NewRecorder()
		assets{}.serve(response, httptest.NewRequest("GET", origin+path, nil), origin, "seoyun")
		if response.Code != 404 {
			t.Errorf("without a declared icon %s got %d", path, response.Code)
		}
	}
}
