package main

import (
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"testing"
)

// A quick check without building the site or launching a browser. See
// tests/publication/product.ko.md for the independent publication policy.
func TestPublicPrint(t *testing.T) {
	db, _ := testAPI(t)
	const origin = "http://127.0.0.1:4179"
	const url = origin + "/products/blue/"
	site := browserAPI{origin: origin, sites: map[string]string{"seoyun": origin}, actor: "seoyun", db: db}
	read := func(tag string, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest("GET", url+"document.json", nil)
		req.Header.Set("If-None-Match", tag)
		res := httptest.NewRecorder()
		site.ServeHTTP(res, req)
		if res.Code != want || res.Header().Get("X-Robots-Tag") != "noindex" {
			t.Fatalf("got %d %v, expected %d and noindex", res.Code, res.Header(), want)
		}
		return res
	}
	first := read("", 200)
	expected := object{
		"protocol": "folio.product/1", "url": url, "revision": "blue-v1-28000-in",
		"sku": "blue", "title": "블루 가든", "unitKrw": 28000.0, "inStock": true,
	}
	var fields object
	if err := json.Unmarshal(first.Body.Bytes(), &fields); err != nil || !reflect.DeepEqual(fields, expected) {
		t.Fatalf("unapproved public shape: %v %v", fields, err)
	}
	tag := first.Header().Get("ETag")
	must(t, db, "seoyun", "PUT", "cart", cart("hidden", "blue", 1, 1), 200)
	read(tag, 304)
	must(t, db, "seoyun", "POST", "orders", buy("secret", 2, 31000), 200)
	read(tag, 304)
	// Isolate the read boundary: no further transactions on this test DB.
	db.store.Available["blue"] = 0
	sold := read(tag, 200)
	if sold.Header().Get("Relay-Revision") != "blue-v1-28000-out" {
		t.Fatal("stock transition did not change the public version")
	}
	delete(db.store.Available, "blue")
	bad := read(sold.Header().Get("ETag"), 503)
	if bad.Header().Get("Relay-Revision") != "" || bad.Header().Get("ETag") != "" {
		t.Fatal("unknown stock was represented as a product")
	}
}
