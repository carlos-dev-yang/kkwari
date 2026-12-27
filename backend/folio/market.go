package main

import (
	"errors"
	"fmt"
	"maps"
	"strings"
	"time"
)

// Parameters travel with the store response. Go independently checks the
// amount submitted by the engine against the active terms, never client prices.
type deliveryTerms struct {
	FreeFrom int `json:"freeFromKrw"`
	Fee      int `json:"feeKrw"`
}

// Schema 1 did not record its delivery parameters. Keep the original values
// here even if the defaults for new stores change in a future release.
func originalDelivery() deliveryTerms { return deliveryTerms{FreeFrom: 50000, Fee: 3000} }

func (d deliveryTerms) valid() bool {
	return d.FreeFrom >= 1 && d.FreeFrom <= 1000000000 && d.Fee >= 0 && d.Fee <= 1000000
}

// A delayed order can reach the new server before its Worker reconnects.
// Bind the existing cart precondition to all prices and terms, even when the
// total is unchanged. Never reprice an existing order or replay a write.
func (s *server) setDelivery(next deliveryTerms) error {
	if !next.valid() {
		return errors.New("invalid delivery terms")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var draft *state
	for account, cart := range s.store.Carts {
		prices := pricesFor(cart.Items)
		if len(cart.Items) == 0 || cart.matches(next, prices) {
			continue
		}
		if draft == nil {
			draft = s.draft()
		}
		cart.Version++
		cart.Changed = draft.Version
		cart.Delivery = &next
		cart.UnitKrw = prices
		draft.Carts[account] = cart
	}
	if draft != nil {
		if err := s.commit(draft); err != nil {
			return err
		}
	}
	s.delivery = next
	return nil
}

func (cart cartState) matches(delivery deliveryTerms, prices unitPrices) bool {
	return cart.Delivery != nil && *cart.Delivery == delivery && maps.Equal(cart.UnitKrw, prices)
}

func (d deliveryTerms) total(items map[string]int) int {
	return pricesFor(items).total(items, d)
}
func describe(items map[string]int) (string, int) {
	var names []string
	count := 0
	for _, p := range catalogue {
		if n := items[p.SKU]; n > 0 {
			names = append(names, fmt.Sprintf("%s × %d", p.Title, n))
			count += n
		}
	}
	return strings.Join(names, ", "), count
}
func (o order) sale() object {
	items, n := describe(o.Items)
	return object{"orderNumber": o.Number, "placedAt": o.At, "stage": o.Stage, "amountKrw": o.Amount, "items": items, "quantity": n}
}
func (d *state) market(account string, r receipt) object {
	cart := d.Carts[account]
	products, orders := []object{}, []object{}
	for _, p := range catalogue {
		products = append(products, object{"sku": p.SKU, "title": p.Title, "category": p.Category, "unitKrw": p.Price, "available": d.Available[p.SKU], "quantity": cart.Items[p.SKU]})
	}
	// The acknowledgement belongs to a specific operation. Its subject
	// can fall outside the bounded history while the client is offline.
	out := object{"revision": d.marketVersion(account), "cartRevision": cart.Version, "products": products}
	need := r.Outcome == "order" || r.Outcome == "cancel"
	for i := len(d.Orders) - 1; i >= 0 && (len(orders) < 30 || need); i-- {
		o := d.Orders[i]
		if o.Account != account {
			continue
		}
		if len(orders) < 30 {
			orders = append(orders, o.sale())
		}
		if need && o.Number == r.Subject {
			out["confirmed"] = o.sale()
			need = false
		}
	}
	out["orders"] = orders
	return out
}
func (d *state) trade(w command, a string, now int64, delivery deliveryTerms) (string, string) {
	cart := d.Carts[a]
	if w.kind == "cancel" {
		for i := range d.Orders {
			o := &d.Orders[i]
			if o.Number != w.target || o.Account != a {
				continue
			}
			if o.Stage != "ordered" || now-o.At >= 60 {
				return "", conflict
			}
			for sku, n := range o.Items {
				d.Available[sku] += n
			}
			o.Stage = "cancelled"
			items, _ := describe(o.Items)
			d.record(now, w.kind, items)
			return o.Number, ""
		}
		return "", missing
	}
	if w.CartRevision != cart.Version {
		return "", conflict
	}
	cart.Items = clone(cart.Items)
	var subject = "none"
	switch w.kind {
	case "cart":
		if _, ok := find(w.SKU); !ok || w.Quantity < 0 || w.Quantity > 10 {
			return "", invalid
		}
		if w.Quantity > d.Available[w.SKU] && w.Quantity >= cart.Items[w.SKU] {
			return "", conflict
		}
		if w.Quantity == 0 {
			delete(cart.Items, w.SKU)
		} else {
			cart.Items[w.SKU] = w.Quantity
		}
		subject = w.SKU
	case "clear":
		clear(cart.Items)
	case "order":
		prices := pricesFor(cart.Items)
		due := prices.total(cart.Items, delivery)
		if !cart.matches(delivery, prices) || due == 0 || due != w.DueKrw {
			return "", conflict
		}
		for sku, n := range cart.Items {
			if d.Available[sku] < n {
				return "", conflict
			}
		}
		for sku, n := range cart.Items {
			d.Available[sku] -= n
		}
		subject = number("F", d.Version)
		d.Orders = append(d.Orders, order{Number: subject, Account: a, Stage: "ordered", At: now, Amount: due, Items: cart.Items, Delivery: delivery, UnitKrw: prices})
		items, _ := describe(cart.Items)
		d.record(now, w.kind, items)
		cart.Items = map[string]int{}
	default:
		return "", invalid
	}
	cart.Changed = d.Version
	cart.Version++
	cart.Delivery = nil
	cart.UnitKrw = pricesFor(cart.Items)
	if len(cart.Items) != 0 {
		cart.Delivery = &delivery
	}
	d.Carts[a] = cart
	return subject, ""
}

// Real transitions are driven by the server's clock, including after restart.
// No browser timer is needed to manufacture a delivery status.
func (s *server) advance(t time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := t.Unix()
	var draft *state
	for i, o := range s.store.Orders {
		if o.Stage == "cancelled" || o.Stage == "shipped" {
			continue
		}
		next := o.Stage
		if now-o.At >= 120 {
			next = "shipped"
		} else if now-o.At >= 60 {
			next = "printing"
		}
		if o.Stage == next {
			continue
		}
		if draft == nil {
			draft = s.draft()
		} else {
			draft.Version++
		}
		draft.Orders[i].Stage = next
		cart := draft.Carts[o.Account]
		cart.Changed = draft.Version
		draft.Carts[o.Account] = cart
		items, _ := describe(o.Items)
		draft.record(now, next, items)
	}
	if draft == nil {
		return nil
	}
	return s.commit(draft)
}
