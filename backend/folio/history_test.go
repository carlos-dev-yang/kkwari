package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

// Use real writes, then read the file independently of both GET responses.
func placePrint(t *testing.T, s *server, account string, n int) {
	t.Helper()
	key := fmt.Sprint(n)
	must(t, s, account, "PUT", "cart", cart("c"+key, "blue", 1, 2*n-1), 200)
	must(t, s, account, "POST", "orders", buy("o"+key, 2*n, 31000), 200)
}

func savedOrders(t *testing.T, path, account string) []object {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var disk struct{ Orders []order }
	if err := json.Unmarshal(data, &disk); err != nil {
		t.Fatal(err)
	}
	out := []object{}
	for _, o := range disk.Orders {
		if o.Account != account {
			continue
		}
		if o.Amount != 31000 || len(o.Items) != 1 || o.Items["blue"] != 1 {
			t.Fatalf("unexpected saved order %s", o.Number)
		}
		out = append(out, object{"orderNumber": o.Number, "stage": o.Stage, "placedAt": float64(o.At),
			"amountKrw": 31000.0, "quantity": 1.0, "items": "블루 가든 × 1"})
	}
	slices.Reverse(out)
	return out
}

func checkPages(t *testing.T, s *server, account string, want []object) []string {
	t.Helper()
	route, cursor := "orders", "first"
	var routes []string
	var snapshot string
	for {
		routes = append(routes, route)
		page := must(t, s, account, "GET", route, "", 200)
		entries := rows(page, "entries")
		if snapshot == "" {
			snapshot, _ = page["rangeId"].(string)
		}
		if snapshot == "" || page["rangeId"] != snapshot || page["cursor"] != cursor || page["remaining"] != float64(len(want)) {
			t.Fatalf("wrong range on page %d", len(routes))
		}
		if len(entries) != min(30, len(want)) {
			t.Fatalf("page %d: got %d of %d", len(routes), len(entries), len(want))
		}
		for i, entry := range entries {
			if !reflect.DeepEqual(entry, want[i]) {
				t.Fatalf("page %d entry %d: got %v want %v", len(routes), i, entry, want[i])
			}
		}
		want = want[len(entries):]
		next, exists := page["nextCursor"]
		if len(want) == 0 {
			if exists || len(page) != 4 {
				t.Fatal("last page has a cursor or unapproved fields")
			}
			return routes
		}
		cursor, _ = next.(string)
		if len(page) != 5 || !id.MatchString(cursor) || cursor == "first" {
			t.Fatal("missing next cursor or unapproved fields")
		}
		route = "orders?cursor=" + cursor
	}
}

// Pause after selecting the page but before serializing its rows. An
// overlapping commit must finish independently of this slow HTTP client.
type delayedOrderPage struct {
	*httptest.ResponseRecorder
	beforeBody func()
}

func (r *delayedOrderPage) WriteHeader(code int) {
	r.ResponseRecorder.WriteHeader(code)
	r.beforeBody()
}

func cancelDuringPage(t *testing.T, s *server, route string, original object) {
	t.Helper()
	req := httptest.NewRequest("GET", "/v1/"+route, nil)
	req.Header.Set("Authorization", "Bearer "+s.keys["seoyun"])
	res := &delayedOrderPage{httptest.NewRecorder(), func() {
		saved := make(chan int, 1)
		go func() {
			saved <- execute(s, "seoyun", "POST", "orders/F000003/cancel", `{"reference":"cancel"}`).Code
		}()
		select {
		case code := <-saved:
			if code != 200 {
				t.Fatalf("cancel during GET: %d", code)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("a pending GET held the commit lock")
		}
	}}
	s.ServeHTTP(res, req)
	var page object
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &page) != nil ||
		len(rows(page, "entries")) != 1 || !reflect.DeepEqual(row(page, "entries", 0), original) {
		t.Fatalf("late page changed after cancellation: %s", res.Body)
	}
}

func TestOrderHistoryRanges(t *testing.T) {
	s, path := testAPI(t)
	const a, b = "seoyun", "daon"
	checkPages(t, s, a, []object{})
	for n := 1; n <= 61; n++ {
		placePrint(t, s, a, n)
		if n == 1 {
			placePrint(t, s, b, 1)
		}
		if n == 30 || n == 31 || n == 60 {
			want := savedOrders(t, path, a)
			if len(want) != n {
				t.Fatal("wrong number of orders on disk")
			}
			checkPages(t, s, a, want)
			recent := rows(must(t, s, a, "GET", "store", "", 200), "orders")
			if len(recent) != 30 || !reflect.DeepEqual(recent[29], want[29]) {
				t.Fatal("recent purchases must still stop at 30")
			}
		}
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	want := savedOrders(t, path, a)
	if len(want) != 61 || want[60]["orderNumber"] != "F000003" {
		t.Fatal("first order missing on disk")
	}
	paths := checkPages(t, s, a, want)
	for _, index := range []int{2, 1, 2, 1, 0} {
		result := must(t, s, a, "GET", paths[index], "", 200)
		if !reflect.DeepEqual(row(result, "entries", 0), want[index*30]) {
			t.Fatal("repeated or out of order read moved the boundary")
		}
	}
	checkPages(t, s, b, savedOrders(t, path, b))
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("reading history changed the file")
	}
	// A different customer's purchase and my cart edits do not move my page.
	placePrint(t, s, b, 2)
	must(t, s, a, "PUT", "cart", cart("edit", "blue", 1, 123), 200)
	must(t, s, a, "GET", paths[1], "", 200)
	must(t, s, b, "GET", paths[1], "", 409)
	// The already selected page can arrive late. A new request using its
	// cursor cannot continue across the cancellation.
	cancelDuringPage(t, s, paths[2], want[60])
	for _, route := range paths[1:] {
		stale := must(t, s, a, "GET", route, "", 409)
		if !reflect.DeepEqual(stale, object{"code": "STALE_RESOURCE"}) {
			t.Fatal("stale page disclosed data")
		}
	}
	now := checkPages(t, s, a, savedOrders(t, path, a))
	must(t, s, a, "POST", "orders", buy("more", 124, 31000), 200)
	must(t, s, a, "GET", now[1], "", 409)
	s.close()
	reopened, err := open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.close()
	want = savedOrders(t, path, a)
	if len(want) != 62 || want[61]["stage"] != "cancelled" || want[0]["stage"] != "ordered" {
		t.Fatal("wrong current stages on disk")
	}
	now = checkPages(t, reopened, a, want)
	if err := reopened.advance(time.Now().Add(3 * time.Minute)); err != nil {
		t.Fatal(err)
	}
	must(t, reopened, a, "GET", now[1], "", 409)
	checkPages(t, reopened, a, savedOrders(t, path, a))
}

func TestOrderHistoryDenial(t *testing.T) {
	s, _ := testAPI(t)
	for _, a := range []string{"unknown", "events"} {
		must(t, s, a, "GET", "orders", "", 401)
	}
	for _, q := range []string{"actor=daon", "cursor=", "cursor=first", "cursor=abc", "cursor=one&cursor=two", "cursor=bad%20value", "cursor=one&account=seoyun", "cursor=" + strings.Repeat("a", 65)} {
		must(t, s, "seoyun", "GET", "orders?"+q, "", 400)
	}
	must(t, s, "seoyun", "GET", "orders", `{"actor":"daon"}`, 400)
	for _, a := range []string{"wall", "curator", "seoyun"} {
		site := browserAPI{db: s, actor: a, origin: "http://localhost"}
		req := httptest.NewRequest("GET", "http://localhost/v1/orders", nil)
		if a == "seoyun" {
			req.Header.Set("Origin", "http://elsewhere")
		}
		res := httptest.NewRecorder()
		site.ServeHTTP(res, req)
		if res.Code != 401 {
			t.Errorf("history access for %s: %d", a, res.Code)
		}
	}
}

func TestOrderHistoryFailedCommit(t *testing.T) {
	s, path := testAPI(t)
	for n := 1; n <= 31; n++ {
		placePrint(t, s, "seoyun", n)
	}
	page := checkPages(t, s, "seoyun", savedOrders(t, path, "seoyun"))[1]
	// The last order number of page one is F000005. A skipped boundary must fail.
	altered := strings.Replace(page, "F000005", "F000003", 1)
	if page == altered {
		t.Fatal("cursor does not bind the last order number")
	}
	must(t, s, "seoyun", "GET", altered, "", 409)
	s.file = filepath.Join(t.TempDir(), "missing", "db")
	must(t, s, "seoyun", "POST", "orders/F000003/cancel", `{"reference":"lost"}`, 503)
	if row(must(t, s, "seoyun", "GET", page, "", 200), "entries", 0)["stage"] != "ordered" {
		t.Fatal("failed cancellation reached history")
	}
}

func TestOrderHistoryInvalidStoredBoundary(t *testing.T) {
	s, path := testAPI(t)
	placePrint(t, s, "seoyun", 1)
	placePrint(t, s, "seoyun", 2)
	s.close()
	for _, numbers := range [][2]string{{"F000003", "F000003"}, {"F000005", "F000003"}, {"F3", "F000005"}, {"F000003", "F000999"}} {
		s.store.Orders[0].Number, s.store.Orders[1].Number = numbers[0], numbers[1]
		if err := replaceDocument(path, s.store); err != nil {
			t.Fatal(err)
		}
		if other, err := open(path); err == nil {
			other.close()
			t.Fatalf("accepted invalid order numbers %v", numbers)
		}
	}
}
