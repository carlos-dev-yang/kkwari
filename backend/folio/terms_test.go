package main

import (
	"encoding/json"
	"os"
	"testing"
)

// A displayed price alone doesn't identify the conditions of an approval.
func TestDeliveryReviewAcrossRestart(t *testing.T) {
	const a = "seoyun"
	for _, change := range []struct {
		name string
		next deliveryTerms
	}{
		{"free threshold", deliveryTerms{FreeFrom: 55000, Fee: 3000}},
		{"unused fee", deliveryTerms{FreeFrom: 50000, Fee: 3500}},
	} {
		t.Run(change.name, func(t *testing.T) {
			s, path := testAPI(t)
			must(t, s, a, "PUT", "cart", cart("c1", "blue", 2, 1), 200)
			s.close()
			restart := func(terms deliveryTerms) *server {
				next, err := open(path)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(next.close)
				if err := next.setDelivery(terms); err != nil {
					t.Fatal(err)
				}
				return next
			}
			same := restart(originalDelivery())
			current := must(t, same, a, "GET", "store", "", 200)
			if current["cartRevision"] != 2.0 || current["revision"] != 2.0 {
				t.Fatal("unchanged delivery invalidated the cart")
			}
			same.close()
			next := restart(change.next)
			must(t, next, a, "POST", "orders", buy("prior", 2, 56000), 409)
			if len(next.store.Orders) != 0 || next.store.Available["blue"] != 84 || next.store.Carts[a].Items["blue"] != 2 {
				t.Fatal("order submitted on an earlier policy changed data")
			}
			now := must(t, next, a, "GET", "store", "", 200)
			if now["cartRevision"] != 3.0 || now["revision"] != 3.0 {
				t.Fatalf("wrong refreshed cart %v", now)
			}
			if other := must(t, next, "daon", "GET", "store", "", 200); other["cartRevision"] != 1.0 {
				t.Fatal("empty cart acquired a spurious edit")
			}
			next.close()
			updated := restart(change.next)
			must(t, updated, a, "POST", "orders", buy("confirmed", 3, 56000), 200)
			updated.close()
			restored := restart(originalDelivery())
			must(t, restored, a, "POST", "orders", buy("confirmed", 3, 56000), 200)
			if len(restored.store.Orders) != 1 || restored.store.Orders[0].Delivery != change.next || restored.store.Available["blue"] != 82 {
				t.Fatal("history was repriced or replayed")
			}
		})
	}
}

func TestLegacyReviewedCart(t *testing.T) {
	s, path := testAPI(t)
	must(t, s, "seoyun", "PUT", "cart", cart("c1", "blue", 2, 1), 200)
	s.close()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var old map[string]any
	if err = json.Unmarshal(data, &old); err != nil {
		t.Fatal(err)
	}
	delete(old["Carts"].(map[string]any)["seoyun"].(map[string]any), "Delivery")
	raw, err := json.Marshal(old)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	next, err := open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer next.close()
	if err = next.setDelivery(originalDelivery()); err != nil {
		t.Fatal(err)
	}
	must(t, next, "seoyun", "POST", "orders", buy("prior", 2, 56000), 409)
	must(t, next, "seoyun", "POST", "orders", buy("rechecked", 3, 56000), 200)
}

func TestDeliveryChangeAtomicity(t *testing.T) {
	s, path := testAPI(t)
	for _, a := range []string{"seoyun", "daon"} {
		must(t, s, a, "PUT", "cart", cart(a, "blue", 2, 1), 200)
	}
	before := s.store
	notices := s.changes
	original := originalDelivery()
	next := deliveryTerms{FreeFrom: 55000, Fee: 3000}
	s.file = path + "/not-a-directory"
	if err := s.setDelivery(original); err != nil {
		t.Fatal("attempted to rewrite unchanged terms")
	}
	if s.setDelivery(deliveryTerms{}) == nil || s.setDelivery(next) == nil {
		t.Fatal("invalid policy or failed persistence was accepted")
	}
	if s.store != before || s.delivery != original || s.changes != notices {
		t.Fatal("uncommitted terms visible")
	}
	for _, a := range []string{"seoyun", "daon"} {
		cart := s.store.Carts[a]
		if cart.Version != 2 || cart.Delivery == nil || *cart.Delivery != original {
			t.Fatal("mutated a previous cart during failed transition")
		}
	}
	s.file = path
	if err := s.setDelivery(next); err != nil {
		t.Fatal(err)
	}
	if s.store.Version != before.Version+1 || s.delivery != next || s.changes == notices {
		t.Fatal("expected one durable transition for all affected accounts")
	}
	for _, a := range []string{"seoyun", "daon"} {
		cart := s.store.Carts[a]
		if cart.Version != 3 || cart.Changed != s.store.Version || cart.Delivery == nil || *cart.Delivery != next {
			t.Fatal("incomplete terms update")
		}
	}
}
