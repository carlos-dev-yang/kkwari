package main

import (
	"encoding/json"
	"os"
	"testing"
)

// The price list is fixed for a running server. Change it only between
// servers, as a rebuild would. No parallel tests share this interval.
func bluePrice(t *testing.T, amount int) {
	t.Helper()
	for index := range catalogue {
		if catalogue[index].SKU == "blue" {
			old := catalogue[index].Price
			catalogue[index].Price = amount
			t.Cleanup(func() { catalogue[index].Price = old })
			return
		}
	}
	t.Fatal("missing blue")
}

func configured(t *testing.T, path string, terms deliveryTerms) *server {
	t.Helper()
	next, err := open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(next.close)
	if err = next.setDelivery(terms); err != nil {
		t.Fatal(err)
	}
	return next
}

func TestPriceReviewAcrossRestart(t *testing.T) {
	const a = "seoyun"
	s, path := testAPI(t)
	must(t, s, a, "PUT", "cart", cart("c1", "blue", 1, 1), 200)
	must(t, s, a, "PUT", "cart", cart("c2", "sun", 1, 2), 200)
	must(t, s, "daon", "PUT", "cart", cart("c1", "sun", 1, 1), 200)
	s.close()

	// 28,000+24,000 free -> 25,000+24,000 plus shipping. Same total.
	bluePrice(t, 25000)
	updated := configured(t, path, originalDelivery())
	must(t, updated, a, "POST", "orders", buy("old", 3, 52000), 409)
	if len(updated.store.Orders) > 0 || updated.store.Available["blue"] != 84 ||
		updated.store.Carts[a].Version != 4 || updated.store.Carts["daon"].Version != 2 ||
		updated.store.Carts["seoyeon"].Version != 1 {
		t.Fatal("price change touched stock, the wrong basket or failed to withdraw the affected approval")
	}
	updated.close()
	same := configured(t, path, originalDelivery())
	if same.store.Carts[a].Version != 4 {
		t.Fatal("same prices invalidated a cart twice")
	}
	same.close()

	// Returning to the original price must not re-enable the old approval.
	bluePrice(t, 28000)
	restored := configured(t, path, originalDelivery())
	must(t, restored, a, "POST", "orders", buy("old-again", 3, 52000), 409)
	must(t, restored, a, "POST", "orders", buy("reviewed", 5, 52000), 200)
	restored.close()

	// A past sale and its receipt retain their value at a higher price.
	bluePrice(t, 32000)
	higher := configured(t, path, originalDelivery())
	must(t, higher, a, "POST", "orders", buy("reviewed", 5, 52000), 200)
	if len(higher.store.Orders) != 1 || higher.store.Orders[0].Amount != 52000 || higher.store.Available["blue"] != 83 {
		t.Fatal("history repriced or written twice")
	}
	must(t, higher, a, "PUT", "cart", cart("new", "blue", 1, 6), 200)
	must(t, higher, a, "POST", "orders", buy("today", 7, 35000), 200)
	higher.close()
	bluePrice(t, 28000)
	final := configured(t, path, originalDelivery())
	if len(final.store.Orders) != 2 || final.store.Orders[1].Amount != 35000 || final.store.Available["blue"] != 82 {
		t.Fatal("orders with two different price lists did not survive restart")
	}
}

func TestPrePriceStoreUsesOriginalRates(t *testing.T) {
	for _, schema := range []int{1, 2} {
		t.Run(string(rune('0'+schema)), func(t *testing.T) {
			s, path := testAPI(t)
			must(t, s, "seoyun", "PUT", "cart", cart("first", "blue", 1, 1), 200)
			must(t, s, "seoyun", "POST", "orders", buy("paid", 2, 31000), 200)
			must(t, s, "seoyun", "PUT", "cart", cart("second", "blue", 1, 3), 200)
			s.close()
			raw, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			var old map[string]any
			if err := json.Unmarshal(raw, &old); err != nil {
				t.Fatal(err)
			}
			old["Schema"] = schema
			for _, v := range []map[string]any{
				old["Orders"].([]any)[0].(map[string]any),
				old["Carts"].(map[string]any)["seoyun"].(map[string]any),
			} {
				delete(v, "UnitKrw")
				if schema == 1 {
					delete(v, "Delivery")
				}
			}
			if err = replaceDocument(path, old); err != nil {
				t.Fatal(err)
			}
			bluePrice(t, 32000)
			next := configured(t, path, originalDelivery())
			must(t, next, "seoyun", "POST", "orders", buy("stale", 4, 35000), 409)
			must(t, next, "seoyun", "POST", "orders", buy("now", 5, 35000), 200)
			if next.store.Schema != 3 || next.store.Orders[0].Amount != 31000 {
				t.Fatal("schema or amount")
			}
		})
	}
}

func TestInvalidOrderPriceRecordStopsOpening(t *testing.T) {
	s, path := testAPI(t)
	must(t, s, "seoyun", "PUT", "cart", cart("first", "blue", 1, 1), 200)
	must(t, s, "seoyun", "POST", "orders", buy("paid", 2, 31000), 200)
	s.close()
	for _, corrupt := range []unitPrices{
		nil,
		{"sun": 28000},
		{"blue": 29000},
		{"blue": 28000, "sun": 24000},
		{"blue": 0},
	} {
		s.store.Orders[0].UnitKrw = corrupt
		if err := replaceDocument(path, s.store); err != nil {
			t.Fatal(err)
		}
		if reopened, err := open(path); err == nil {
			reopened.close()
			t.Fatalf("accepted invalid price snapshot %v", corrupt)
		}
	}
}

func TestLinePriceSwapAndTermChangeHaveOneVersion(t *testing.T) {
	s, path := testAPI(t)
	must(t, s, "seoyun", "PUT", "cart", cart("first", "blue", 1, 1), 200)
	must(t, s, "seoyun", "PUT", "cart", cart("second", "sun", 1, 2), 200)
	s.close()
	bluePrice(t, 24000)
	for index := range catalogue {
		if catalogue[index].SKU == "sun" {
			old := catalogue[index].Price
			catalogue[index].Price = 28000
			t.Cleanup(func() { catalogue[index].Price = old })
		}
	}
	fresh := configured(t, path, originalDelivery())
	must(t, fresh, "seoyun", "POST", "orders", buy("old", 3, 52000), 409)
	fresh.close()
	bluePrice(t, 26000)
	current := configured(t, path, deliveryTerms{FreeFrom: 51000, Fee: 500})
	must(t, current, "seoyun", "POST", "orders", buy("new", 5, 54000), 200)
}

// Six amounts are pinned independently from the last pre-price database
// (666ba9b). Each sale sat below the free threshold and paid 3,000 delivery.
func TestAllPrePriceSales(t *testing.T) {
	original := []struct {
		sku  string
		paid int
	}{
		{"blue", 31000}, {"coast", 35000}, {"sun", 27000},
		{"forest", 33000}, {"ink", 29000}, {"lemon", 31000},
	}
	for _, schema := range []int{1, 2} {
		t.Run(string(rune('0'+schema)), func(t *testing.T) {
			s, path := testAPI(t)
			for i, sale := range original {
				revision := 2*i + 1
				must(t, s, "daon", "PUT", "cart", cart("old-"+sale.sku, sale.sku, 1, revision), 200)
				must(t, s, "daon", "POST", "orders", buy("paid-"+sale.sku, revision+1, sale.paid), 200)
			}
			s.close()
			data, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			var legacy map[string]any
			if err = json.Unmarshal(data, &legacy); err != nil {
				t.Fatal(err)
			}
			legacy["Schema"] = schema
			for _, record := range legacy["Orders"].([]any) {
				sale := record.(map[string]any)
				delete(sale, "UnitKrw")
				if schema == 1 {
					delete(sale, "Delivery")
				}
			}
			if err = replaceDocument(path, legacy); err != nil {
				t.Fatal(err)
			}
			bluePrice(t, 32000)
			reopened := configured(t, path, originalDelivery())
			if len(reopened.store.Orders) != len(original) {
				t.Fatal("lost an old sale")
			}
			for i, sale := range original {
				actual := reopened.store.Orders[i]
				if actual.Amount != sale.paid || actual.UnitKrw[sale.sku] != sale.paid-3000 {
					t.Fatalf("changed paid price for %s", sale.sku)
				}
			}
		})
	}
}
