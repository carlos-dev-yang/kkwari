package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http/httptest"
	"testing"
	"time"
)

type packet struct {
	Reference, NextReference, Outcome, Subject, Choice string
	Revision, CartRevision, Round, Turn                uint32
	Open                                               bool
	Orders                                             []struct {
		AmountKrw   int
		OrderNumber string
	}
	Works []struct {
		SKU   string
		Votes int
	}
	Posts []struct {
		Body string
		Mine bool
	}
}

func observation(t *testing.T, body []byte, failure string) packet {
	t.Helper()
	var frame struct {
		Kind, Code string
		API        int
		Data       packet
	}
	if err := json.Unmarshal(body, &frame); err != nil {
		t.Fatal(err)
	}
	if failure == "" {
		if frame.Kind != "fact" || frame.API != 1 || frame.Data.Revision == 0 {
			t.Fatalf("invalid fact %.180s", body)
		}
	} else if frame.Kind != "failure" || frame.Code != failure {
		t.Fatalf("expected %s, got %.180s", failure, body)
	}
	return frame.Data
}

func (c *clubTest) effect(t *testing.T, auth credentials, action, input string, status int, failure string) packet {
	t.Helper()
	body := fmt.Sprintf(`{"action":%q,"input":%s}`, action, input)
	_, b := c.send(t, c.request("/api/effects", body, auth), status)
	return observation(t, b, failure)
}

func lookup(reference string) string {
	return fmt.Sprintf(`{"reference":%q}`, reference)
}

func TestOrderAcrossHTTPClients(t *testing.T) {
	c := serveTest(t)
	a := c.login(t, "mina", credentials{})
	b := c.login(t, "mina", credentials{})
	jun := c.login(t, "jun", credentials{})
	socket, ready := c.openSocket(t, b)
	shop := c.effect(t, a, "market.read", "{}", 200, "")
	if ready["market"] != shop.Revision || shop.CartRevision != 1 {
		t.Fatal("unexpected initial cart revision")
	}
	for _, bad := range []string{`"1"`, "null", "true", "1.0", `1,"quant\u0069ty":1`, `1,"actor":"jun"`} {
		c.effect(t, a, "market.adjust", fmt.Sprintf(`{"reference":%q,"sku":"blue","cartRevision":1,"quantity":%s}`, shop.NextReference, bad), 400, "INVALID_INPUT")
	}
	c.effect(t, a, "market.review", "{}", 403, "FORBIDDEN")
	c.effect(t, a, "social.sort", "{}", 403, "FORBIDDEN")
	c.effect(t, a, "pulse.pause", "{}", 403, "FORBIDDEN")
	cart := c.effect(t, a, "market.adjust", fmt.Sprintf(`{"reference":%q,"sku":"blue","cartRevision":1,"quantity":1}`, shop.NextReference), 200, "")
	if cart.Reference != shop.NextReference || cart.CartRevision != 2 || cart.Outcome != "cart" {
		t.Fatal("unexpected cart receipt")
	}
	if hint := readWS(t, socket); hint.Type != "change" || hint.Module != "market" || hint.Revision != cart.Revision {
		t.Fatal("wrong cart hint")
	}
	c.effect(t, a, "market.order", fmt.Sprintf(`{"reference":%q,"cartRevision":2,"dueKrw":28000}`, cart.NextReference), 409, "STALE_RESOURCE")
	c.effect(t, a, "market.status", lookup(cart.NextReference), 404, "NOT_FOUND")

	// Two logged-in clients submit the identical already-issued operation.
	// Exactly one order must exist even if neither caller reads its response.
	body := fmt.Sprintf(`{"action":"market.order","input":{"reference":%q,"cartRevision":2,"dueKrw":31000}}`, cart.NextReference)
	statuses := make(chan int, 2)
	for _, auth := range []credentials{a, b} {
		go func() {
			reply, err := c.client.Do(c.request("/api/effects", body, auth))
			if err != nil {
				statuses <- 0
				return
			}
			reply.Body.Close()
			statuses <- reply.StatusCode
		}()
	}
	first, second := <-statuses, <-statuses
	if first != 200 || second != 200 {
		t.Fatalf("retry statuses %d and %d", first, second)
	}
	receipt := c.effect(t, b, "market.status", lookup(cart.NextReference), 200, "")
	if receipt.Reference != cart.NextReference || receipt.Outcome != "order" || len(receipt.Orders) != 1 ||
		receipt.Orders[0].OrderNumber != receipt.Subject || receipt.Orders[0].AmountKrw != 31000 {
		t.Fatal("missing or duplicate 31,000 KRW order")
	}
	c.effect(t, jun, "market.status", lookup(cart.NextReference), 404, "NOT_FOUND")
	if other := c.effect(t, jun, "market.read", "{}", 200, ""); len(other.Orders) != 0 {
		t.Fatal("another account saw a private order")
	}
	_ = socket.Close()
	_, reconnected := c.openSocket(t, b)
	if reconnected["market"] != receipt.Revision {
		t.Fatal("reconnect missed order")
	}
}

func TestRevokeWhileReceivingBody(t *testing.T) {
	c := serveTest(t)
	a := c.login(t, "mina", credentials{})
	b := c.login(t, "mina", credentials{})
	shop := c.effect(t, a, "market.read", "{}", 200, "")
	raw := fmt.Sprintf(`{"action":"market.adjust","input":{"sku":"blue","quantity":1,"cartRevision":1,"reference":%q}}`, shop.NextReference)
	canceled := c.request("/api/effects", raw, a)
	canceled.RequestURI = canceled.URL.Path
	ctx, cancel := context.WithCancel(canceled.Context())
	cancel()
	aborted := httptest.NewRecorder()
	c.app.ServeHTTP(aborted, canceled.WithContext(ctx))
	if aborted.Code != 503 {
		t.Fatal("canceled write was accepted")
	}
	req := c.request("/api/effects", raw, a)
	req.RequestURI = req.URL.Path
	reader, writer := io.Pipe()
	req.Body = reader
	defer reader.Close()
	defer writer.Close()
	response := httptest.NewRecorder()
	done := make(chan struct{})
	go func() { defer reader.Close(); c.app.ServeHTTP(response, req); close(done) }()
	// The first byte returns after the handler has authorized its headers.
	if _, err := writer.Write([]byte(raw[:1])); err != nil {
		t.Fatal(err)
	}
	c.send(t, c.request("/api/logout", "{}", a), 204)
	if _, err := writer.Write([]byte(raw[1:])); err != nil {
		t.Fatal(err)
	}
	writer.Close()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("blocked after revocation")
	}
	if response.Code != 401 {
		t.Fatalf("revoked request got %d", response.Code)
	}
	if current := c.effect(t, b, "market.read", "{}", 200, ""); current.CartRevision != 1 {
		t.Fatal("revoked request mutated cart")
	}
}
