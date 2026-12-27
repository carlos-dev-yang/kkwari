package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
)

type asset struct {
	data, compressed []byte
	etag, kind       string
	immutable        bool
}
type assets map[string]asset

// The only hashed JavaScript names in this manifest are esbuild chunks.
// Entry points, HTML and named styles must still revalidate on deployment.
var chunkFile = regexp.MustCompile(`^assets/[A-Za-z0-9_-]+-[A-Z0-9]{8}\.js$`)

// A renderer may be replaced without a bundler. Validate the optional
// representation once on startup, bounded by the canonical asset size.
func matchesGzip(data, compressed []byte) bool {
	z, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return false
	}
	defer z.Close()
	actual, err := io.ReadAll(io.LimitReader(z, int64(len(data))+1))
	return err == nil && bytes.Equal(actual, data)
}

// Only the prebuilt, named assets are public. No file access based on URLs.
func loadAssets(dir string) (assets, error) {
	input := os.DirFS(dir)
	body, err := fs.ReadFile(input, "files.json")
	if err != nil {
		return nil, err
	}
	var list []string
	if err = json.Unmarshal(body, &list); err != nil {
		return nil, err
	}
	files := assets{}
	types := map[string]string{".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".webp": "image/webp", ".svg": "image/svg+xml", ".css": "text/css; charset=utf-8"}
	for _, name := range list {
		kind := types[path.Ext(name)]
		if !fs.ValidPath(name) || kind == "" {
			return nil, fmt.Errorf("invalid public file %q", name)
		}
		data, e := fs.ReadFile(input, name)
		if e != nil {
			return nil, e
		}
		compressed, e := fs.ReadFile(input, name+".gz")
		if e != nil && !os.IsNotExist(e) {
			return nil, e
		}
		if compressed != nil && !matchesGzip(data, compressed) {
			compressed = nil
		}
		hash := fmt.Sprintf("%x", sha256.Sum256(data))
		wasm := path.Ext(name) == ".wasm"
		if wasm && !strings.HasSuffix(name, "-"+hash[:16]+".wasm") {
			return nil, fmt.Errorf("Wasm content does not match its address: %s", name)
		}
		files["/"+name] = asset{data: data, compressed: compressed, kind: kind, etag: "W/\"" + hash + "\"", immutable: wasm || chunkFile.MatchString(name)}
	}
	return files, nil
}

// The application talks to the network only from the dedicated worker.
// Scope this policy to its entry response, including revalidation. A UI
// module can still render, navigate and post to the existing controller.
func clientPolicy(origin, uri string) string {
	const base = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; "
	if uri == "/layers.svg" {
		// A standalone image document can trigger a browser favicon request.
		// It needs neither the page's scripts nor its Worker permissions.
		return base + "connect-src 'none'; worker-src 'none'; img-src " + origin + "/favicon.ico"
	}
	if uri == "/assets/worker.js" {
		ws := strings.Replace(origin, "http:", "ws:", 1)
		return base + "worker-src 'none'; script-src " + origin + "/assets/ 'wasm-unsafe-eval'; connect-src " + origin + "/v1/ " + origin + "/engine/ " + ws + "/v1/"
	}
	return base + "connect-src 'none'; worker-src " + origin + "/assets/worker.js; script-src " + origin + "/assets/; style-src " + origin + "/assets/; img-src " + origin + "/media/ " + origin + "/layers.svg"
}

func (files assets) serve(w http.ResponseWriter, r *http.Request, origin, actor string) {
	if r.Method != "GET" && r.Method != "HEAD" {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	uri := r.URL.Path
	switch uri {
	case "/favicon.ico":
		// Reuse only the existing manifest entry, including its MIME type,
		// CSP, ETag and compression. There is no independent file lookup.
		uri = "/layers.svg"
	case "/room", "/shop", "/live", "/feed", "/vote", "/shared":
		if profiles[actor] == "" {
			http.NotFound(w, r)
			return
		}
		uri += ".html"
	case "/host", "/wall":
		if uri != home(actor) {
			http.NotFound(w, r)
			return
		}
		uri += ".html"
	default:
		if strings.HasSuffix(uri, ".html") {
			http.NotFound(w, r)
			return
		}
	}
	f, ok := files[uri]
	if !ok {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", f.kind)
	w.Header().Set("Content-Security-Policy", clientPolicy(origin, uri))
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if f.immutable {
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "private, no-cache")
	}
	w.Header().Set("ETag", f.etag)
	if f.compressed != nil {
		w.Header().Set("Vary", "Accept-Encoding")
	}
	if r.Header.Get("If-None-Match") == f.etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	data := f.data
	if f.compressed != nil {
		for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
			if strings.TrimSpace(part) == "gzip" {
				w.Header().Set("Content-Encoding", "gzip")
				data = f.compressed
				break
			}
		}
	}
	w.Header().Set("Content-Length", fmt.Sprint(len(data)))
	w.WriteHeader(http.StatusOK)
	if r.Method == "GET" {
		_, _ = w.Write(data)
	}
}
