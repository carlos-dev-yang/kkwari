package main

import (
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
)

func testAPI(t *testing.T) (*server, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "state.json")
	srv, err := open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(srv.close)
	return srv, path
}

func execute(s *server, actor, method, path, payload string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "http://localhost/v1/"+path, strings.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+s.keys[actor])
	if payload != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	res := httptest.NewRecorder()
	s.ServeHTTP(res, req)
	return res
}
func must(t *testing.T, s *server, actor, method, path, body string, want int) map[string]any {
	t.Helper()
	res := execute(s, actor, method, path, body)
	if res.Code != want {
		t.Fatalf("%s %s got %d want %d: %s", method, path, res.Code, want, res.Body)
	}
	var v map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	return v
}
func rows(v map[string]any, key string) []any                { return v[key].([]any) }
func row(v map[string]any, key string, i int) map[string]any { return rows(v, key)[i].(map[string]any) }
func cart(key, sku string, qty, revision int) string {
	return fmt.Sprintf(`{"reference":"%s","sku":"%s","quantity":%d,"cartRevision":%d}`, key, sku, qty, revision)
}
func buy(key string, version, amount int) string {
	return fmt.Sprintf(`{"reference":"%s","cartRevision":%d,"dueKrw":%d}`, key, version, amount)
}
func TestCheckout(t *testing.T) {
	s, path := testAPI(t)
	a, b := "seoyun", "daon"
	must(t, s, a, "PUT", "cart", cart("c1", "blue", 1, 1), 200)
	must(t, s, a, "PUT", "cart", cart("old", "sun", 1, 1), 409)
	must(t, s, a, "PUT", "cart", cart("c2", "sun", 1, 2), 200)
	must(t, s, a, "POST", "orders", buy("price", 3, 51999), 409)
	must(t, s, a, "POST", "orders", buy("new", 3, 52000), 200)
	receipt := must(t, s, a, "POST", "orders", buy("new", 3, 52000), 200)
	if len(rows(receipt, "orders")) != 1 || row(receipt, "orders", 0)["amountKrw"] != 52000.0 || row(receipt, "products", 0)["quantity"] != 0.0 {
		t.Fatal(receipt)
	}
	number := row(receipt, "orders", 0)["orderNumber"].(string)
	must(t, s, a, "POST", "orders", buy("new", 3, 1000), 409)
	must(t, s, b, "GET", "store/operations/new", "", 404)
	if len(rows(must(t, s, b, "GET", "store", "", 200), "orders")) != 0 {
		t.Fatal("leaked order")
	}
	must(t, s, b, "POST", "orders/"+number+"/cancel", `{"reference":"other"}`, 404)
	live := must(t, s, a, "GET", "live?minutes=1", "", 200)
	if len(rows(live, "samples")) != 60 || row(live, "sales", 0)["sold"] != 1.0 || row(live, "sales", 2)["sold"] != 1.0 {
		t.Fatal("inconsistent sale")
	}
	if data, _ := json.Marshal(live); strings.Contains(string(data), number) || strings.Contains(string(data), a) {
		t.Fatal("public chart has private data")
	}
	s.close()
	other, err := open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer other.close()
	again := must(t, other, a, "GET", "store/operations/new", "", 200)
	if again["subject"] != number || len(rows(again, "orders")) != 1 {
		t.Fatal(again)
	}
	must(t, other, a, "POST", "orders/"+number+"/cancel", `{"reference":"cancel"}`, 200)
	must(t, other, a, "POST", "orders/"+number+"/cancel", `{"reference":"double"}`, 409)
	if row(must(t, other, b, "GET", "live?minutes=5", "", 200), "sales", 0)["sold"] != 0.0 {
		t.Fatal("no restitution")
	}
}
func TestLastCopy(t *testing.T) {
	s, _ := testAPI(t)
	actors := []string{"daon", "seoyun"}
	for _, a := range actors {
		must(t, s, a, "PUT", "cart", cart("first", "blue", 1, 1), 200)
		must(t, s, a, "PUT", "cart", cart("last", "ink", 1, 2), 200)
	}
	results := make(chan int, 2)
	var wg sync.WaitGroup
	for _, a := range actors {
		wg.Add(1)
		go func() { defer wg.Done(); results <- execute(s, a, "POST", "orders", buy("one", 3, 54000)).Code }()
	}
	wg.Wait()
	counts := map[int]int{}
	counts[<-results]++
	counts[<-results]++
	if counts[200] != 1 || counts[409] != 1 {
		t.Fatal(counts)
	}
	live := must(t, s, "daon", "GET", "live?minutes=15", "", 200)
	if row(live, "sales", 0)["sold"] != 1.0 || row(live, "sales", 4)["available"] != 0.0 {
		t.Fatal("partial order or oversell")
	}
}
func TestFeed(t *testing.T) {
	s, _ := testAPI(t)
	a, b := "seoyun", "daon"
	for _, body := range []string{`{"reference":"r","sku":"bad","body":"Hi"}`, `{"reference":"r","sku":"blue","body":"   "}`} {
		must(t, s, a, "POST", "posts", body, 400)
	}
	data := `{"reference":"post","sku":"blue","body":"  한강의 오후  "}`
	r := must(t, s, a, "POST", "posts", data, 200)
	id := r["subject"].(string)
	must(t, s, a, "POST", "posts", data, 200)
	url := "posts/" + id
	must(t, s, b, "DELETE", url, `{"reference":"no"}`, 404)
	must(t, s, b, "POST", url+"/comments", `{"reference":"comment","body":"멋져요"}`, 200)
	for i := 1; i <= 2; i++ {
		must(t, s, b, "PUT", url+"/like", fmt.Sprintf(`{"reference":"l%d","liked":true}`, i), 200)
	}
	result := must(t, s, a, "GET", "feed", "", 200)
	top := row(result, "posts", 0)
	if top["body"] != "한강의 오후" || top["mine"] != true || top["likes"] != 1.0 || top["liked"] != false || top["replyCount"] != 1.0 {
		t.Fatal(top)
	}
	if row(result, "comments", 0)["body"] != "멋져요" {
		t.Fatal("missing reply")
	}
	if row(must(t, s, b, "GET", "feed", "", 200), "posts", 0)["liked"] != true {
		t.Fatal("liked state leaked")
	}
	must(t, s, a, "DELETE", url, `{"reference":"remove"}`, 200)
	must(t, s, b, "POST", url+"/comments", `{"reference":"lost","body":"no"}`, 404)
}
func TestStrictAndDurable(t *testing.T) {
	s, path := testAPI(t)
	must(t, s, "unknown", "GET", "store", "", 401)
	must(t, s, "seoyun", "GET", "live?minutes=2", "", 400)
	must(t, s, "seoyun", "GET", "live?minutes=1&minutes=5", "", 400)
	for _, bad := range []string{`"false"`, `1`, `null`, `false,"liked":true`, `false,"Liked":true`, `false,"actor":"daon"`, `false}{}`} {
		must(t, s, "seoyun", "PUT", "posts/p1/like", `{"reference":"l","liked":`+bad+`}`, 400)
	}
	for _, bad := range []string{`"1"`, `true`, `null`, `-1`, `1.0`, `1e0`, `0,"quantity":1`} {
		must(t, s, "seoyun", "PUT", "cart", `{"reference":"z","sku":"blue","cartRevision":1,"quantity":`+bad+`}`, 400)
	}
	if other, err := open(path); err == nil {
		other.close()
		t.Fatal("second writer")
	}
	// Publishing must never precede durable commit.
	old := s.file
	s.file = filepath.Join(t.TempDir(), "missing", "state.json")
	must(t, s, "seoyun", "PUT", "cart", cart("io", "blue", 1, 1), 503)
	s.file = old
	if row(must(t, s, "seoyun", "GET", "store", "", 200), "products", 0)["quantity"] != 0.0 {
		t.Fatal("failed commit visible")
	}
	s.close()
	if err := os.WriteFile(path, []byte("truncated"), 0600); err != nil {
		t.Fatal(err)
	}
	if other, err := open(path); err == nil {
		other.close()
		t.Fatal("overwrote corrupt file")
	}
}
func TestBackground(t *testing.T) {
	s, _ := testAPI(t)
	a := "daon"
	must(t, s, a, "PUT", "cart", cart("buy", "blue", 1, 1), 200)
	o := must(t, s, a, "POST", "orders", buy("ord", 2, 31000), 200)
	s.advance(time.Now().Add(3 * time.Minute))
	current := must(t, s, a, "GET", "store", "", 200)
	if row(current, "orders", 0)["stage"] != "shipped" {
		t.Fatal("did not progress")
	}
	must(t, s, a, "POST", "orders/"+o["subject"].(string)+"/cancel", `{"reference":"late"}`, 409)
}

var _ http.Handler = (*server)(nil)

func TestDeletionAndTextBounds(t *testing.T) {
	s, path := testAPI(t)
	actor := "seoyun"
	text := "unique-deleted-article"
	reply := "unique-deleted-comment"
	postData := `{"reference":"first","sku":"blue","body":"` + text + `"}`
	id := must(t, s, actor, "POST", "posts", postData, 200)["subject"].(string)
	must(t, s, actor, "POST", "posts/"+id+"/comments", `{"reference":"reply","body":"`+reply+`"}`, 200)
	must(t, s, actor, "DELETE", "posts/"+id, `{"reference":"remove"}`, 200)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), text) || strings.Contains(string(data), reply) {
		t.Error("receipt retained deleted content")
	}
	before := len(s.store.Posts)
	must(t, s, actor, "POST", "posts", postData, 200)
	if len(s.store.Posts) != before {
		t.Fatal("replay restored deleted text")
	}
	must(t, s, actor, "POST", "posts", strings.Replace(postData, text, "different", 1), 409)
	must(t, s, actor, "POST", "posts", `{"reference":"too-long","sku":"none","body":" `+strings.Repeat("가", 240)+`"}`, 400)
	must(t, s, actor, "POST", "posts", `{"reference":"valid","sku":"none","body":"`+strings.Repeat("🍋", 240)+`"}`, 200)
}

func TestDeliveryTerms(t *testing.T) {
	s, path := testAPI(t)
	actor := "seoyun"
	must(t, s, actor, "PUT", "cart", cart("blue", "blue", 1, 1), 200)
	must(t, s, actor, "PUT", "cart", cart("sun", "sun", 1, 2), 200)
	if err := s.setDelivery(deliveryTerms{FreeFrom: 60000, Fee: 3000}); err != nil {
		t.Fatal(err)
	}
	must(t, s, actor, "POST", "orders", buy("oldrate", 3, 52000), 409)
	if len(s.store.Orders) != 0 || s.store.Available["blue"] != 84 || s.store.Available["sun"] != 72 {
		t.Fatal("stale offer changed stock")
	}
	must(t, s, actor, "POST", "orders", buy("stale", 3, 55000), 409)
	must(t, s, actor, "POST", "orders", buy("newrate", 4, 55000), 200)
	s.close()
	resumed, err := open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer resumed.close()
	receipt := must(t, resumed, actor, "GET", "store/operations/newrate", "", 200)
	if row(receipt, "orders", 0)["amountKrw"] != 55000.0 {
		t.Fatal("repriced history")
	}
	if resumed.delivery.total(map[string]int{"ink": 1, "sun": 1}) != 50000 {
		t.Fatal("free threshold must be inclusive")
	}
	if (deliveryTerms{FreeFrom: 50000, Fee: 0}).total(map[string]int{"blue": 1}) != 28000 {
		t.Fatal("zero fee not honored")
	}
}
func TestReadLegacyCartAndOrders(t *testing.T) {
	s, path := testAPI(t)
	must(t, s, "seoyun", "PUT", "cart", cart("c1", "blue", 1, 1), 200)
	must(t, s, "seoyun", "POST", "orders", buy("o1", 2, 31000), 200)
	must(t, s, "seoyun", "PUT", "cart", cart("c2", "sun", 1, 3), 200)
	s.close()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var archive map[string]any
	if err = json.Unmarshal(data, &archive); err != nil {
		t.Fatal(err)
	}
	archive["Schema"] = 1
	delete(archive["Orders"].([]any)[0].(map[string]any), "Delivery")
	original, err := json.Marshal(archive)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, original, 0600); err != nil {
		t.Fatal(err)
	}
	next, err := open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer next.close()
	if next.store.Orders[0].Amount != 31000 || next.store.Carts["seoyun"].Items["sun"] != 1 {
		t.Fatal("old order or cart lost")
	}
	raw, err := os.ReadFile(path)
	if err != nil || string(raw) != string(original) {
		t.Fatal("viewing the old store rewrote it")
	}
	if err = next.setDelivery(deliveryTerms{FreeFrom: 60000, Fee: 4500}); err != nil {
		t.Fatal(err)
	}
	must(t, next, "seoyun", "POST", "orders", buy("stale", 4, 28500), 409)
	must(t, next, "seoyun", "POST", "orders", buy("o2", 5, 28500), 200)
	if len(next.store.Orders) != 2 || next.store.Schema != 3 {
		t.Fatal("failed to add second order")
	}
}
