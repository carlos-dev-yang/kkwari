package main

import (
	"bytes"
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Exercise the same JSON observations the Worker receives, independently of
// the state structs. The server test file uses Orders[].{Number,Account,Stage,
// Amount,Items}, Carts[name].Items, Available[sku], Posts[].{Account,Body,
// Hearts,Comments}, Gallery.{Votes,Round,Open}, Operations[actor/module/ref].
type testRow = map[string]any

func testDomain(t *testing.T, path string) *domain {
	t.Helper()
	d, err := openDomain(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.close)
	return d
}

func newTestDomain(t *testing.T) *domain {
	t.Helper()
	return testDomain(t, filepath.Join(t.TempDir(), "club.json"))
}

func testClock(d *domain) *int64 {
	now := d.asOf
	d.now = func() int64 { return now }
	return &now
}

func diskBytes(t *testing.T, path string) []byte {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func diskState(t *testing.T, d *domain) testRow {
	t.Helper()
	var state testRow
	if err := json.Unmarshal(diskBytes(t, d.file), &state); err != nil {
		t.Fatal(err)
	}
	return state
}

func testEffect(t *testing.T, d *domain, actor, action string, fields any, want int) testRow {
	t.Helper()
	raw, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	if s, ok := fields.(string); ok {
		raw = []byte(s)
	}
	status, result := d.execute(actor, action, raw)
	response, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if want != status {
		t.Fatalf("%s %s %s: want %d got %d %s", actor, action, raw, want, status, response)
	}
	var env testRow
	if err := json.Unmarshal(response, &env); err != nil {
		t.Fatal(err)
	}
	if status != 200 {
		if env["kind"] != "failure" || len(env) != 2 || env["code"] == nil {
			t.Fatalf("bad failure %s", response)
		}
		return env
	}
	if env["kind"] != "fact" || env["api"] != 1.0 || len(env) != 3 {
		t.Fatalf("bad success %s", response)
	}
	data := env["data"].(testRow)
	module, _, _ := strings.Cut(action, ".")
	if action != "market.history" && module != "gallery" && data["revision"] != float64(d.revisions(actor)[module]) {
		t.Fatalf("revision disagrees with subscription for %s: %v", action, data)
	}
	return data
}

func testWrite(t *testing.T, d *domain, actor, action string, previous, fields testRow, status int) testRow {
	t.Helper()
	fields["reference"] = previous["nextReference"]
	switch action {
	case "market.adjust", "market.clear", "market.order":
		fields["cartRevision"] = previous["cartRevision"]
	case "gallery.cast", "gallery.timer", "gallery.finish", "gallery.next":
		fields["turn"], fields["round"] = previous["turn"], previous["round"]
	}
	return testEffect(t, d, actor, action, fields, status)
}

func TestDomainExactEffects(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	before := diskBytes(t, d.file)
	for _, tc := range []struct{ action, raw string }{
		{"market.read", "null"}, {"market.read", "[{}]"}, {"market.read", "{}{}"},
		{"market.read", `{"account":"jun"}`}, {"market.read", `{"actor":null}`},
		{"pulse.read", `{"Minutes":1}`}, {"pulse.read", `{"minutes":1,"minutes":1}`},
		{"pulse.read", `{"minutes":1,"m\u0069nutes":5}`}, {"pulse.read", `{"minutes":"1"}`},
		{"pulse.read", `{"minutes":1.0}`}, {"pulse.tick", `{"minutes":2}`},
		{"pulse.resume", `{"minutes":-1}`}, {"pulse.resume", `{"minutes":1e0}`},
		{"social.like", `{"postId":"p1","liked":null,"reference":"abc"}`},
		{"social.like", `{"postId":"p1","liked":"false","reference":"abc"}`},
		{"social.like", `{"postId":"p1","reference":"abc"}`},
		{"market.adjust", `{"sku":"blue","cartRevision":1,"quantity":-0,"reference":"abc"}`},
		{"market.adjust", `{"sku":"blue","cartRevision":4294967296,"quantity":1,"reference":"abc"}`},
		{"market.order", `{"cartRevision":0,"dueKrw":0,"reference":"abc"}`},
		{"market.status", `{"reference":"read"}`}, {"market.status", `{"reference":"../other"}`},
		{"gallery.cast", `{"round":1,"turn":1,"sku":"blue","reference":"a","seconds":5}`},
	} {
		if got := testEffect(t, d, "mina", tc.action, tc.raw, 400); got["code"] != "INVALID_INPUT" {
			t.Fatal(got)
		}
	}
	for _, tc := range [][2]string{
		{"unknown", "social.read"}, {"mina", "gallery.finish"}, {"jun", "gallery.audit"}, {"jun", "gallery.next"},
		{"mina", "gallery.timer"}, {"curator", "gallery.cast"}, {"curator", "gallery.status"},
		{"mina", "market.review"}, {"mina", "market.back"}, {"jun", "social.sort"}, {"jun", "pulse.pause"}, {"jun", "other.read"},
	} {
		if got := testEffect(t, d, tc[0], tc[1], "{}", 403); got["code"] != "FORBIDDEN" {
			t.Fatal(got)
		}
	}
	if !bytes.Equal(before, diskBytes(t, d.file)) {
		t.Fatal("rejected effects mutated the store")
	}
}

func TestDomainOrderAndRecovery(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	shop := testEffect(t, d, "mina", "market.read", "{}", 200)
	other := d.revisions("jun")["market"]
	if shop["cartRevision"] != 1.0 || shop["delivery"].(testRow)["freeFromKrw"] != 50000.0 || shop["delivery"].(testRow)["feeKrw"] != 3000.0 {
		t.Fatal(shop)
	}
	stale := testEffect(t, d, "mina", "market.read", "{}", 200)
	cart := testWrite(t, d, "mina", "market.adjust", shop, testRow{"sku": "blue", "quantity": 1}, 200)
	if cart["outcome"] != "cart" || cart["subject"] != "blue" || cart["cartRevision"] != 2.0 || d.revisions("jun")["market"] != other {
		t.Fatal(cart)
	}
	testWrite(t, d, "mina", "market.adjust", stale, testRow{"sku": "blue", "quantity": 1}, 409)
	testWrite(t, d, "mina", "market.order", cart, testRow{"dueKrw": 28000}, 409)
	testWrite(t, d, "jun", "market.adjust", cart, testRow{"sku": "coast", "quantity": 1}, 409)
	paid := testWrite(t, d, "mina", "market.order", cart, testRow{"dueKrw": 31000}, 200)
	number := paid["subject"]
	sale := paid["confirmed"].(testRow)
	if sale["orderNumber"] != number || sale["quantity"] != 1.0 || sale["stage"] != "ordered" || sale["amountKrw"] != 31000.0 || d.revisions("jun")["market"] <= other {
		t.Fatal(paid)
	}
	path := d.file
	d.close()
	d = testDomain(t, path)
	testClock(d)
	old := testEffect(t, d, "mina", "market.status", testRow{"reference": cart["nextReference"]}, 200)
	if old["outcome"] != "order" || old["subject"] != number || old["reference"] != cart["nextReference"] {
		t.Fatal(old)
	}
	testWrite(t, d, "mina", "market.order", cart, testRow{"dueKrw": 31000}, 200)
	if got := testWrite(t, d, "mina", "market.order", cart, testRow{"dueKrw": 56000}, 409); got["code"] != "MISMATCHED_INPUT" {
		t.Fatal(got)
	}
	testEffect(t, d, "jun", "market.status", testRow{"reference": cart["nextReference"]}, 404)
	testEffect(t, d, "mina", "social.status", testRow{"reference": cart["nextReference"]}, 404)
	otherShop := testEffect(t, d, "jun", "market.read", "{}", 200)
	if len(otherShop["orders"].([]any)) != 0 {
		t.Fatal("private orders leaked")
	}
	testWrite(t, d, "jun", "market.cancel", otherShop, testRow{"orderNumber": number}, 404)
	state := diskState(t, d)
	orders := state["Orders"].([]any)
	if len(orders) != 1 || orders[0].(testRow)["Amount"] != 31000.0 || orders[0].(testRow)["Account"] != "mina" || state["Available"].(testRow)["blue"] != 83.0 {
		t.Fatal(state)
	}
	cancel := testWrite(t, d, "mina", "market.cancel", old, testRow{"orderNumber": number}, 200)
	if cancel["confirmed"].(testRow)["stage"] != "cancelled" || diskState(t, d)["Available"].(testRow)["blue"] != 84.0 {
		t.Fatal(cancel)
	}
	testWrite(t, d, "mina", "market.cancel", old, testRow{"orderNumber": number}, 200)
	testWrite(t, d, "mina", "market.cancel", cancel, testRow{"orderNumber": number}, 409)
	again := testWrite(t, d, "mina", "market.adjust", cancel, testRow{"sku": "coast", "quantity": 1}, 200)
	cleared := testWrite(t, d, "mina", "market.clear", again, testRow{}, 200)
	if cleared["outcome"] != "clear" || cleared["subject"] != "none" || len(diskState(t, d)["Carts"].(testRow)["mina"].(testRow)["Items"].(testRow)) != 0 {
		t.Fatal(cleared)
	}
}

func TestDomainRacingLastPrint(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	actors := []string{"mina", "jun"}
	orders := make([][]byte, len(actors))
	for i, actor := range actors {
		shop := testEffect(t, d, actor, "market.read", "{}", 200)
		cart := testWrite(t, d, actor, "market.adjust", shop, testRow{"sku": "ink", "quantity": 1}, 200)
		orders[i], _ = json.Marshal(testRow{"reference": cart["nextReference"], "cartRevision": cart["cartRevision"], "dueKrw": 29000})
	}
	results := make(chan int, 2)
	for i, actor := range actors {
		go func() {
			status, _ := d.execute(actor, "market.order", orders[i])
			results <- status
		}()
	}
	a, b := <-results, <-results
	if min(a, b) != 200 || max(a, b) != 409 {
		t.Fatalf("competing replies %d %d", a, b)
	}
	state := diskState(t, d)
	if len(state["Orders"].([]any)) != 1 || state["Available"].(testRow)["ink"] != 0.0 {
		t.Fatal(state)
	}
}

func TestDomainSocialVisibility(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	feed := testEffect(t, d, "mina", "social.read", "{}", 200)
	for _, body := range []string{"   ", "x\tbad", "unsafe\u202E", "\uFFFD", strings.Repeat("가", 241)} {
		testWrite(t, d, "mina", "social.publish", feed, testRow{"body": body, "sku": "blue"}, 400)
	}
	create := testRow{"sku": "blue", "body": "창가에 걸어 둔 판화"}
	p := testWrite(t, d, "mina", "social.publish", feed, create, 200)
	testEffect(t, d, "mina", "social.publish", create, 200)
	post := p["subject"]
	if p["posts"].([]any)[0].(testRow)["mine"] != true {
		t.Fatal(p)
	}
	viewer := testEffect(t, d, "jun", "social.read", "{}", 200)
	if viewer["posts"].([]any)[0].(testRow)["mine"] != false {
		t.Fatal(viewer)
	}
	testWrite(t, d, "jun", "social.delete", viewer, testRow{"postId": post}, 404)
	viewer = testWrite(t, d, "jun", "social.like", viewer, testRow{"postId": post, "liked": true}, 200)
	if row := viewer["posts"].([]any)[0].(testRow); row["likes"] != 1.0 || row["liked"] != true {
		t.Fatal(row)
	}
	viewer = testWrite(t, d, "jun", "social.like", viewer, testRow{"postId": post, "liked": false}, 200)
	for range 5 {
		viewer = testWrite(t, d, "jun", "social.comment", viewer, testRow{"postId": post, "body": "청록색 댓글"}, 200)
	}
	if len(viewer["comments"].([]any)) != 4 || viewer["posts"].([]any)[0].(testRow)["replyCount"] != 5.0 {
		t.Fatal(viewer)
	}
	testWrite(t, d, "mina", "social.delete", p, testRow{"postId": post}, 200)
	recovered := testEffect(t, d, "mina", "social.status", testRow{"reference": feed["nextReference"]}, 200)
	if recovered["subject"] != post || recovered["outcome"] != "publish" || len(recovered["posts"].([]any)) != len(feed["posts"].([]any)) {
		t.Fatal(recovered)
	}
	raw := diskBytes(t, d.file)
	if bytes.Contains(raw, []byte("창가에 걸어 둔 판화")) || bytes.Contains(raw, []byte("청록색 댓글")) {
		t.Fatal("deleted text survived in receipts or chart")
	}
}

func TestDomainGalleryTurnAndAudit(t *testing.T) {
	d := newTestDomain(t)
	now := testClock(d)
	a := testEffect(t, d, "mina", "gallery.read", "{}", 200)
	b := testEffect(t, d, "jun", "gallery.read", "{}", 200)
	mod := testEffect(t, d, "curator", "gallery.read", "{}", 200)
	vote := testWrite(t, d, "mina", "gallery.cast", a, testRow{"sku": "blue"}, 200)
	if vote["choice"] != "blue" || vote["turn"] != vote["revision"] {
		t.Fatal(vote)
	}
	testWrite(t, d, "mina", "gallery.cast", a, testRow{"sku": "blue"}, 200)
	testWrite(t, d, "mina", "gallery.cast", a, testRow{"sku": "coast"}, 409)
	other := testWrite(t, d, "jun", "gallery.cast", b, testRow{"sku": "blue"}, 200)
	if other["works"].([]any)[0].(testRow)["votes"] != 2.0 {
		t.Fatal(other)
	}
	moved := testWrite(t, d, "mina", "gallery.cast", vote, testRow{"sku": "coast"}, 200)
	if moved["works"].([]any)[0].(testRow)["votes"] != 1.0 || moved["works"].([]any)[1].(testRow)["votes"] != 1.0 {
		t.Fatal(moved)
	}
	testWrite(t, d, "curator", "gallery.timer", mod, testRow{"seconds": 4}, 400)
	timer := testWrite(t, d, "curator", "gallery.timer", mod, testRow{"seconds": 5}, 200)
	testWrite(t, d, "jun", "gallery.cast", other, testRow{"sku": "sun"}, 409)
	*now += 2
	d.tick()
	countdown := testEffect(t, d, "curator", "gallery.read", "{}", 200)
	if countdown["remaining"] != 3.0 || timer["turn"] != countdown["turn"] || timer["nextReference"] != countdown["nextReference"] || countdown["revision"] != float64(d.revisions("curator")["gallery"]) {
		t.Fatal(countdown)
	}
	*now += 3
	closed := testEffect(t, d, "curator", "gallery.read", "{}", 200)
	if closed["open"] != false || closed["remaining"] != 0.0 || closed["timed"] != true {
		t.Fatal(closed)
	}
	next := testWrite(t, d, "curator", "gallery.next", closed, testRow{}, 200)
	if next["round"] != 2.0 || next["timed"] != false || next["works"].([]any)[0].(testRow)["votes"] != 0.0 {
		t.Fatal(next)
	}
	testWrite(t, d, "curator", "gallery.finish", next, testRow{}, 200)
	path := d.file
	d.close()
	d = testDomain(t, path)
	old := testEffect(t, d, "mina", "gallery.status", testRow{"reference": a["nextReference"]}, 200)
	if old["round"] != 1.0 || old["choice"] != "blue" || old["revision"] != vote["revision"] || old["nextReference"] != vote["nextReference"] {
		t.Fatal(old)
	}
	oldTimer := testEffect(t, d, "curator", "gallery.audit", testRow{"reference": mod["nextReference"]}, 200)
	if oldTimer["remaining"] != 5.0 || oldTimer["round"] != 1.0 {
		t.Fatal(oldTimer)
	}
	testEffect(t, d, "jun", "gallery.status", testRow{"reference": a["nextReference"]}, 404)
}

func TestDomainPulseAndFulfillment(t *testing.T) {
	d := newTestDomain(t)
	now := testClock(d)
	steady := d.revisions("mina")["pulse"]
	for range 2 {
		testEffect(t, d, "mina", "pulse.tick", testRow{"minutes": 1}, 200)
	}
	if d.revisions("mina")["pulse"] != steady {
		t.Fatal("reading the chart triggers a feedback loop")
	}
	shop := testEffect(t, d, "mina", "market.read", "{}", 200)
	one := testWrite(t, d, "mina", "market.adjust", shop, testRow{"sku": "blue", "quantity": 1}, 200)
	both := testWrite(t, d, "mina", "market.adjust", one, testRow{"sku": "coast", "quantity": 1}, 200)
	sale := testWrite(t, d, "mina", "market.order", both, testRow{"dueKrw": 52000}, 200)
	feed := testEffect(t, d, "jun", "social.read", "{}", 200)
	testWrite(t, d, "jun", "social.publish", feed, testRow{"sku": "none", "body": "피드 활동"}, 200)
	chart := testEffect(t, d, "jun", "pulse.read", testRow{"minutes": 1}, 200)
	samples := chart["samples"].([]any)
	last := samples[len(samples)-1].(testRow)
	if len(samples) != 60 || last["at"] != float64(*now) || last["orders"] != 1.0 || last["amountKrw"] != 52000.0 || last["interactions"] != 1.0 || last["requests"] != 9.0 {
		t.Fatal(last)
	}
	if chart["sales"].([]any)[0].(testRow)["sold"] != 1.0 || chart["recent"].([]any)[0].(testRow)["kind"] != "publish" {
		t.Fatal(chart)
	}
	*now++
	d.tick()
	if d.revisions("mina")["pulse"] <= uint32(chart["revision"].(float64)) {
		t.Fatal("chart did not tick")
	}
	*now += 59
	d.tick()
	testWrite(t, d, "mina", "market.cancel", sale, testRow{"orderNumber": sale["subject"]}, 409)
	page := testEffect(t, d, "mina", "market.history", testRow{"cursor": "first"}, 200)
	if page["remaining"] != 1.0 || page["entries"].([]any)[0].(testRow)["stage"] != "printing" {
		t.Fatal(page)
	}
	*now += 60
	d.tick()
	earlier := testEffect(t, d, "mina", "pulse.resume", testRow{"minutes": 5}, 200)
	if earlier["recent"].([]any)[0].(testRow)["kind"] != "shipped" || earlier["samples"].([]any)[59].(testRow)["at"] != float64(*now-4) {
		t.Fatal(earlier)
	}
}

func TestDomainAtomicFailureAndClose(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	if other, err := openDomain(d.file); err == nil {
		other.close()
		t.Fatal("two writers accepted")
	}
	shop := testEffect(t, d, "mina", "market.read", "{}", 200)
	path := d.file
	before := diskBytes(t, path)
	d.file = filepath.Join(path, "impossible")
	testWrite(t, d, "mina", "market.adjust", shop, testRow{"sku": "blue", "quantity": 1}, 503)
	d.file = path
	same := testEffect(t, d, "mina", "market.read", "{}", 200)
	if same["cartRevision"] != shop["cartRevision"] || !bytes.Equal(before, diskBytes(t, path)) {
		t.Fatal("failed commit became visible")
	}
	testWrite(t, d, "mina", "market.adjust", shop, testRow{"sku": "blue", "quantity": 1}, 200)
	d.close()
	d.close()
	testEffect(t, d, "mina", "market.read", "{}", 503)
	d.tick()
	damaged := []byte(`{"Schema":1,"Orders":[]}`)
	if err := os.WriteFile(path, damaged, 0600); err != nil {
		t.Fatal(err)
	}
	if other, err := openDomain(path); err == nil {
		other.close()
		t.Fatal("corrupt store was accepted")
	}
	if !bytes.Equal(damaged, diskBytes(t, path)) {
		t.Fatal("corrupt store overwritten")
	}
}

func TestDomainTabsCompeteButReplaysAgree(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	first := testEffect(t, d, "mina", "market.read", "{}", 200)
	testWrite(t, d, "mina", "market.adjust", first, testRow{"sku": "blue", "quantity": 2}, 400)
	first = testWrite(t, d, "mina", "market.adjust", first, testRow{"sku": "blue", "quantity": 1}, 200)
	first = testWrite(t, d, "mina", "market.adjust", first, testRow{"sku": "blue", "quantity": 2}, 200)
	second := testEffect(t, d, "mina", "market.read", "{}", 200)
	if first["nextReference"] == second["nextReference"] {
		t.Fatal("distinct tabs share a request key")
	}
	tickets := []testRow{first, second}
	type finish struct{ tab, status int }
	const repeats = 5
	done := make(chan finish, 2*repeats)
	for tab, shop := range tickets {
		raw, _ := json.Marshal(testRow{"cartRevision": shop["cartRevision"], "reference": shop["nextReference"], "dueKrw": 56000})
		for range repeats {
			go func() { status, _ := d.execute("mina", "market.order", raw); done <- finish{tab, status} }()
		}
	}
	won := map[int]int{}
	for range 2 * repeats {
		result := <-done
		switch result.status {
		case 200:
			won[result.tab]++
		case 409:
		default:
			t.Fatalf("invalid racing status %v", result)
		}
	}
	if len(won) != 1 || len(diskState(t, d)["Orders"].([]any)) != 1 {
		t.Fatal(won)
	}
	for tab, count := range won {
		if count != repeats {
			t.Fatal("one replay did not resolve to its own order")
		}
		ok := testEffect(t, d, "mina", "market.status", testRow{"reference": tickets[tab]["nextReference"]}, 200)
		if ok["confirmed"].(testRow)["amountKrw"] != 56000.0 {
			t.Fatal(ok)
		}
		testEffect(t, d, "mina", "market.status", testRow{"reference": tickets[1-tab]["nextReference"]}, 404)
	}
}

func TestDomainHistoryBeyondWindow(t *testing.T) {
	d := newTestDomain(t)
	now := testClock(d)
	testEffect(t, d, "mina", "market.history", testRow{"cursor": "wrong"}, 400)
	shop := testEffect(t, d, "mina", "market.read", "{}", 200)
	var reference, first any
	for i := range 31 {
		cart := testWrite(t, d, "mina", "market.adjust", shop, testRow{"sku": "blue", "quantity": 1}, 200)
		shop = testWrite(t, d, "mina", "market.order", cart, testRow{"dueKrw": 31000}, 200)
		if i == 0 {
			reference = cart["nextReference"]
			first = shop["subject"]
		}
	}
	old := testEffect(t, d, "mina", "market.status", testRow{"reference": reference}, 200)
	if len(old["orders"].([]any)) != 30 || old["confirmed"].(testRow)["orderNumber"] != first {
		t.Fatal("missing confirmation outside the current window")
	}
	page := testEffect(t, d, "mina", "market.history", testRow{"cursor": "first"}, 200)
	if page["remaining"] != 31.0 || len(page["entries"].([]any)) != 30 {
		t.Fatal("bad first page")
	}
	cursor := testRow{"cursor": page["nextCursor"]}
	testEffect(t, d, "jun", "market.history", cursor, 409)
	last := testEffect(t, d, "mina", "market.history", cursor, 200)
	if last["remaining"] != 1.0 || last["entries"].([]any)[0].(testRow)["orderNumber"] != first || last["rangeId"] != page["rangeId"] || last["nextCursor"] != nil {
		t.Fatal(last)
	}
	*now += 61
	d.tick()
	testEffect(t, d, "mina", "market.history", cursor, 409)
	latest := testEffect(t, d, "mina", "pulse.read", testRow{"minutes": 5}, 200)
	recent := latest["recent"].([]any)
	for i, item := range recent {
		row := item.(testRow)
		if row["kind"] != "printing" || i > 0 && row["eventNumber"].(float64) >= recent[i-1].(testRow)["eventNumber"].(float64) {
			t.Fatal(recent)
		}
	}
}

func TestDomainSameTotalDifferentQuote(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	var waiting testRow
	for _, name := range []string{"mina", "jun"} {
		shop := testEffect(t, d, name, "market.read", "{}", 200)
		one := testWrite(t, d, name, "market.adjust", shop, testRow{"sku": "blue", "quantity": 1}, 200)
		cart := testWrite(t, d, name, "market.adjust", one, testRow{"sku": "coast", "quantity": 1}, 200)
		if name == "mina" {
			waiting = cart
		} else {
			testWrite(t, d, name, "market.order", cart, testRow{"dueKrw": 52000}, 200)
		}
	}
	path := d.file
	d.close()
	// 28,000 + 24,000 changes to 25,000 + 24,000 plus 3,000 for shipping.
	old := catalogue[0].Price
	defer func() { catalogue[0].Price = old }()
	catalogue[0].Price = 25000
	d = testDomain(t, path)
	after := testEffect(t, d, "mina", "market.read", "{}", 200)
	if after["cartRevision"] != 4.0 {
		t.Fatal("price change did not invalidate pending review")
	}
	stale := testRow{"reference": after["nextReference"], "cartRevision": waiting["cartRevision"], "dueKrw": 52000}
	if status := testEffect(t, d, "mina", "market.order", stale, 409); status["code"] != "STALE_RESOURCE" {
		t.Fatal(status)
	}
	if len(diskState(t, d)["Orders"].([]any)) != 1 {
		t.Fatal("stale order was saved")
	}
	previous := testEffect(t, d, "jun", "market.read", "{}", 200)
	if previous["orders"].([]any)[0].(testRow)["amountKrw"] != 52000.0 {
		t.Fatal("history repriced")
	}
	testWrite(t, d, "mina", "market.order", after, testRow{"dueKrw": 52000}, 200)
}

func TestDomainRestartResolvesDeadlines(t *testing.T) {
	d := newTestDomain(t)
	// Seed a file in the past instead of sleeping for shipping and a timer.
	before := time.Now().Unix() - 180
	d.now = func() int64 { return before }
	d.asOf = before
	if err := d.commit(seed(before)); err != nil {
		t.Fatal(err)
	}
	view := testEffect(t, d, "curator", "gallery.read", "{}", 200)
	testWrite(t, d, "curator", "gallery.timer", view, testRow{"seconds": 60}, 200)
	shop := testEffect(t, d, "mina", "market.read", "{}", 200)
	cart := testWrite(t, d, "mina", "market.adjust", shop, testRow{"sku": "blue", "quantity": 1}, 200)
	testWrite(t, d, "mina", "market.order", cart, testRow{"dueKrw": 31000}, 200)
	path := d.file
	d.close()
	d = testDomain(t, path)
	poll := testEffect(t, d, "jun", "gallery.read", "{}", 200)
	if poll["open"] != false || poll["remaining"] != 0.0 {
		t.Fatal(poll)
	}
	current := testEffect(t, d, "mina", "market.read", "{}", 200)
	if current["orders"].([]any)[0].(testRow)["stage"] != "shipped" {
		t.Fatal(current)
	}
	testWrite(t, d, "jun", "gallery.cast", poll, testRow{"sku": "coast"}, 409)
	original := testEffect(t, d, "curator", "gallery.audit", testRow{"reference": view["nextReference"]}, 200)
	if original["remaining"] != 60.0 || original["open"] != true {
		t.Fatal(original)
	}
}

func TestDomainCorruptDataRejectedWithoutRepair(t *testing.T) {
	d := newTestDomain(t)
	testClock(d)
	poll := testEffect(t, d, "mina", "gallery.read", "{}", 200)
	testWrite(t, d, "mina", "gallery.cast", poll, testRow{"sku": "blue"}, 200)
	cart := testEffect(t, d, "mina", "market.read", "{}", 200)
	cart = testWrite(t, d, "mina", "market.adjust", cart, testRow{"sku": "blue", "quantity": 1}, 200)
	testWrite(t, d, "mina", "market.order", cart, testRow{"dueKrw": 31000}, 200)
	path := d.file
	d.close()
	valid := diskBytes(t, path)
	for _, change := range [][2]string{
		{`"Schema":1`, `"Schema":1,"Schema":1`},
		{`"Amount":31000`, `"Amount":28000`},
		{`"blue":83`, `"blue":84`},
		{`"choice":"blue"`, `"choice":"coast"`},
		{`"Action":"market.order","Signature":"`, `"Action":"market.order","Signature":"zzz`},
	} {
		damaged := bytes.Replace(valid, []byte(change[0]), []byte(change[1]), 1)
		if bytes.Equal(valid, damaged) {
			t.Fatalf("missing fixture field %s", change[0])
		}
		if err := os.WriteFile(path, damaged, 0600); err != nil {
			t.Fatal(err)
		}
		if bad, err := openDomain(path); err == nil {
			bad.close()
			t.Errorf("accepted inconsistent record %s", change[1])
		}
		if !bytes.Equal(diskBytes(t, path), damaged) {
			t.Fatal("overwrote damaged data")
		}
	}
	if err := os.WriteFile(path, valid, 0600); err != nil {
		t.Fatal(err)
	}
	for i, link := range []func(string, string) error{os.Link, os.Symlink} {
		alias := filepath.Join(t.TempDir(), "alias.json")
		if err := link(path, alias); err != nil {
			t.Fatal(err)
		}
		if other, err := openDomain(alias); err == nil {
			other.close()
			t.Fatalf("accepted data alias %d", i)
		}
		if err := os.Remove(alias); err != nil {
			t.Fatal(err)
		}
	}
	testDomain(t, path)
}

// A missing receipt is provisional. Only a lookup that fences the still
// unused ticket may release the client to start a new logical submission.
func TestRecoveryBeforeWrite(t *testing.T) {
	for _, tt := range []struct {
		actor, module, write, lookup string
		input                        testRow
	}{
		{"mina", "market", "order", "status", testRow{"dueKrw": 31000}},
		{"mina", "social", "publish", "status", testRow{"body": "one post", "sku": "blue"}},
		{"mina", "gallery", "cast", "status", testRow{"sku": "sun"}},
		{"curator", "gallery", "finish", "audit", testRow{}},
	} {
		for _, winner := range []string{"write", "close"} {
			t.Run(tt.write+"/"+winner, func(t *testing.T) {
				d := newTestDomain(t)
				now := testClock(d)
				read := func() testRow { return testEffect(t, d, tt.actor, tt.module+".read", "{}", 200) }
				before := read()
				wantOperations := 1
				if tt.module == "market" {
					wantOperations++
					before = testWrite(t, d, tt.actor, "market.adjust", before, testRow{"sku": "blue", "quantity": 1}, 200)
				}
				if tt.write == "cast" {
					wantOperations++
					before = testWrite(t, d, tt.actor, "gallery.cast", before, testRow{"sku": "blue"}, 200)
				}
				ref := before["nextReference"]
				lookup := func(want int) testRow {
					return testEffect(t, d, tt.actor, tt.module+"."+tt.lookup, testRow{"reference": ref}, want)
				}
				submit := func(view testRow, want int) testRow {
					return testWrite(t, d, tt.actor, tt.module+"."+tt.write, view, maps.Clone(tt.input), want)
				}
				original := diskBytes(t, d.file)
				if lookup(404)["code"] != "NOT_FOUND" {
					t.Fatal("missing receipt was treated as definitive")
				}
				*now += 4
				lookup(404)
				if !bytes.Equal(original, diskBytes(t, d.file)) {
					t.Fatal("a provisional lookup mutated the ledger")
				}
				*now += 1
				if winner == "write" {
					submit(before, 200)
					if lookup(200)["reference"] != ref {
						t.Fatal("lookup did not settle original write")
					}
					submit(before, 200)
				} else {
					file := d.file
					d.file = filepath.Join(t.TempDir(), "absent", "file")
					lookup(503)
					d.file = file
					if !bytes.Equal(original, diskBytes(t, d.file)) {
						t.Fatal("failed closure modified the ledger")
					}
					if lookup(409)["code"] != "STALE_RESOURCE" {
						t.Fatal("expected final closure")
					}
					submit(before, 409)
					d.close()
					d = testDomain(t, file)
					testClock(d)
					lookup(409)
					submit(before, 409)
					fresh := read()
					if fresh["nextReference"] == ref || (tt.module == "gallery" &&
						(fresh["turn"].(float64) <= before["turn"].(float64) || fresh["choice"] != before["choice"])) {
						t.Fatal("closure did not renew the correct ticket")
					}
					submit(fresh, 200)
					submit(before, 409)
				}
				if got := len(diskState(t, d)["Operations"].(testRow)); got != wantOperations {
					t.Fatal("unexpected count of committed writes", got)
				}
			})
		}
	}
}

func TestWriteAndClosureSerialize(t *testing.T) {
	d := newTestDomain(t)
	now := testClock(d)
	initial := testEffect(t, d, "mina", "social.read", "{}", 200)
	ref := initial["nextReference"]
	check, _ := json.Marshal(testRow{"reference": ref})
	request, _ := json.Marshal(testRow{"reference": ref, "body": "one post", "sku": "none"})
	testEffect(t, d, "mina", "social.status", string(check), 404)
	*now += 5
	release := make(chan struct{})
	results := make(chan int, 2)
	for action, input := range map[string][]byte{"social.status": check, "social.publish": request} {
		go func() {
			<-release
			status, _ := d.execute("mina", action, input)
			results <- status
		}()
	}
	close(release)
	first, second := <-results, <-results
	if first != second || first != 200 && first != 409 {
		t.Fatalf("competing commit and closure disagree: %d %d", first, second)
	}
	d.close()
	d = testDomain(t, d.file)
	testEffect(t, d, "mina", "social.status", string(check), first)
	testEffect(t, d, "mina", "social.publish", string(request), first)
	writes := len(diskState(t, d)["Operations"].(testRow))
	if first == 200 && writes != 1 || first == 409 && writes != 0 {
		t.Fatalf("unexpected write count %d after %d", writes, first)
	}
}
