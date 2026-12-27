package main

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"syscall"
)

// Freeze this build in memory at launch. A request never supplies a disk path.
// Test helpers, manifests, type declarations and source files stay private.
var publicWeb = []string{
	"index.html", "style.css", "app.mjs", "ui.mjs", "market.mjs", "social.mjs", "pulse.mjs", "gallery.mjs", "prints.webp",
}
var publicKit = []string{
	"index.mjs", "flows.mjs", "binding.mjs", "worker.mjs", "options.mjs", "page.mjs", "session.mjs", "streams.mjs", "engine.wasm",
	"adapters/realtime.mjs", "adapters/recovery.mjs", "adapters/stream-codec.mjs",
	"runtime/app.mjs", "runtime/bind.mjs", "runtime/client.mjs", "runtime/controller.mjs",
	"runtime/host.mjs", "runtime/operation.mjs", "runtime/publisher.mjs", "runtime/session.mjs",
	"runtime/stream.mjs", "runtime/wasm.mjs",
}

type asset struct {
	mime string
	body []byte
}

func localAsset(path string, private os.FileInfo) (asset, error) {
	types := map[string]string{
		".mjs": "text/javascript", ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
		".wasm": "application/wasm", ".webp": "image/webp",
	}
	media := types[filepath.Ext(path)]
	info, err := os.Lstat(path)
	if err != nil {
		return asset{}, err
	}
	if private != nil && os.SameFile(info, private) {
		return asset{}, fmt.Errorf("data file conflicts with asset at %s", path)
	}
	if media == "" || !info.Mode().IsRegular() || info.Sys().(*syscall.Stat_t).Nlink != 1 {
		return asset{}, fmt.Errorf("expected a regular local asset at %s", path)
	}
	f, err := os.Open(path)
	if err != nil {
		return asset{}, err
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return asset{}, fmt.Errorf("asset changed at %s", path)
	}
	body, err := io.ReadAll(f)
	return asset{media, body}, err
}

func loadAssets(root, data string) (map[string]asset, error) {
	private, err := os.Stat(data)
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	for _, dir := range []string{"web", "dist", "dist/kkwari", "dist/kkwari/runtime", "dist/kkwari/adapters"} {
		info, err := os.Lstat(filepath.Join(root, dir))
		if err != nil || !info.IsDir() {
			return nil, fmt.Errorf("expected local directory %s (run npm run build first)", dir)
		}
	}
	files := make(map[string]asset)
	for _, set := range []struct {
		dir, prefix string
		names       []string
	}{
		{"web", "/", publicWeb}, {"dist/kkwari", "/kkwari/", publicKit},
	} {
		for _, name := range set.names {
			file, err := localAsset(filepath.Join(root, set.dir, name), private)
			if err != nil {
				return nil, err
			}
			files[set.prefix+name] = file
		}
	}
	files["/"] = files["/index.html"]
	return files, nil
}

func (s *clubServer) serveAsset(w http.ResponseWriter, r *http.Request) {
	file, ok := s.files[r.URL.Path]
	if !ok {
		failHTTP(w, 404)
		return
	}
	if r.Method != "GET" && r.Method != "HEAD" {
		failHTTP(w, 405)
		return
	}
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ws://"+s.host+"; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
	w.Header().Set("Content-Type", file.mime)
	_, _ = w.Write(file.body)
}
