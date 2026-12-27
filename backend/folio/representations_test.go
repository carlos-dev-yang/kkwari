package main

import (
	"bytes"
	"compress/gzip"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// Editing a renderer after extracting the client kit must take effect for
// compressed and uncompressed requests on the very next Go start.
func TestReplacingAnEntryCannotServeItsOldCompressedCopy(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, b []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("files.json", []byte(`["shop.html"]`))
	var zipped bytes.Buffer
	zw := gzip.NewWriter(&zipped)
	if _, err := zw.Write([]byte("first")); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	write("shop.html.gz", zipped.Bytes())
	const origin = "http://127.0.0.1:4610"
	for _, step := range []struct {
		page     string
		accept   string
		encoding string
		want     []byte
	}{
		{"first", "gzip", "gzip", zipped.Bytes()},
		{"first", "gzip;q=0", "", []byte("first")},
		{"changed", "", "", []byte("changed")},
		{"changed", "gzip", "", []byte("changed")},
	} {
		write("shop.html", []byte(step.page))
		files, err := loadAssets(dir)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("GET", origin+"/shop", nil)
		req.Header.Set("Accept-Encoding", step.accept)
		out := httptest.NewRecorder()
		files.serve(out, req, origin, "seoyun")
		if out.Code != 200 || out.Header().Get("Content-Encoding") != step.encoding || !bytes.Equal(out.Body.Bytes(), step.want) {
			t.Fatalf("%s accepted %q and received %q", step.page, step.accept, out.Body.Bytes())
		}
	}
}
