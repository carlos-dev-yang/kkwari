package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"maps"
	"strconv"
	"strings"
)

type cartState struct {
	Version, Changed uint32
	Items            map[string]int
	Quote            terms
}

type order struct {
	Number, Account, Stage string
	At                     int64
	Amount                 int
	Items                  map[string]int
	Quote                  terms
}

type deliveryTerms struct {
	FreeFrom int `json:"freeFromKrw"`
	Fee      int `json:"feeKrw"`
}

var delivery = deliveryTerms{FreeFrom: 50000, Fee: 3000}

// Bind a review to unit prices and shipping terms. A different price plus a
// different fee can produce the same total. Orders keep their original quote.
type terms struct {
	Delivery deliveryTerms
	Prices   map[string]int
}

func quote(items map[string]int) terms {
	if len(items) == 0 {
		return terms{}
	}
	q := terms{Delivery: delivery, Prices: map[string]int{}}
	for sku := range items {
		p, _ := find(sku)
		q.Prices[sku] = p.Price
	}
	return q
}

func (q terms) current(items map[string]int) bool {
	now := quote(items)
	return now.Delivery == q.Delivery && maps.Equal(q.Prices, now.Prices)
}

func (q terms) valid(items map[string]int) bool {
	if len(items) == 0 {
		return q.Delivery == (deliveryTerms{}) && len(q.Prices) == 0
	}
	if len(items) != len(q.Prices) || q.Delivery.FreeFrom < 1 || q.Delivery.FreeFrom > 1_000_000_000 || q.Delivery.Fee < 0 || q.Delivery.Fee > 1_000_000 {
		return false
	}
	for sku, n := range items {
		if _, ok := find(sku); !ok || n < 1 || n > 10 || q.Prices[sku] < 1 || q.Prices[sku] > 1_000_000 {
			return false
		}
	}
	return true
}

func (q terms) total(items map[string]int) int {
	sum := 0
	for sku, n := range items {
		sum += q.Prices[sku] * n
	}
	if sum > 0 && sum < q.Delivery.FreeFrom {
		sum += q.Delivery.Fee
	}
	return sum
}

func (s *clubState) validMarket() bool {
	if s.Market == 0 || s.Market > s.Version || s.Orders == nil || len(s.Carts) != len(profiles) || len(s.Available) != len(catalogue) {
		return false
	}
	for actor := range profiles {
		c := s.Carts[actor]
		if c.Version == 0 || c.Version > c.Changed || c.Changed > s.Version || c.Items == nil || !c.Quote.valid(c.Items) {
			return false
		}
	}
	sold := map[string]int{}
	var previous uint32
	for _, o := range s.Orders {
		seq := orderSequence(o.Number)
		if seq <= previous || seq > s.Version || profiles[o.Account] == "" || o.At < s.CreatedAt || o.At > s.UpdatedAt || len(o.Items) == 0 || !o.Quote.valid(o.Items) || o.Amount != o.Quote.total(o.Items) {
			return false
		}
		previous = seq
		switch o.Stage {
		case "cancelled":
			continue
		case "ordered", "printing", "shipped":
		default:
			return false
		}
		for sku, n := range o.Items {
			sold[sku] += n
		}
	}
	for _, p := range catalogue {
		if n, ok := s.Available[p.SKU]; !ok || n < 0 || n+sold[p.SKU] != p.Initial {
			return false
		}
	}
	return true
}

func (o order) currentStage(now int64) string {
	switch {
	case o.Stage == "cancelled" || o.Stage == "shipped":
		return o.Stage
	case now-o.At >= 120:
		return "shipped"
	case now-o.At >= 60:
		return "printing"
	default:
		return o.Stage
	}
}

func (s *clubState) marketVersion(actor string) uint32 {
	return max(s.Market, s.Carts[actor].Changed)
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

func (o order) sale() domainRow {
	items, n := describe(o.Items)
	return domainRow{"orderNumber": o.Number, "placedAt": o.At, "stage": o.Stage, "amountKrw": o.Amount, "items": items, "quantity": n}
}

func (d *clubState) market(account, outcome, subject string) domainRow {
	cart := d.Carts[account]
	products, orders := []domainRow{}, []domainRow{}
	for _, p := range catalogue {
		products = append(products, domainRow{
			"sku": p.SKU, "title": p.Title, "category": p.Category, "unitKrw": p.Price,
			"available": d.Available[p.SKU], "quantity": cart.Items[p.SKU],
		})
	}
	// The acknowledgement belongs to a specific operation. Its subject
	// can fall outside the bounded history while the client is offline.
	out := domainRow{"delivery": delivery, "revision": d.marketVersion(account), "cartRevision": cart.Version, "products": products}
	need := outcome == "order" || outcome == "cancel"
	for i := len(d.Orders) - 1; i >= 0 && (len(orders) < 30 || need); i-- {
		o := d.Orders[i]
		if o.Account != account {
			continue
		}
		if len(orders) < 30 {
			orders = append(orders, o.sale())
		}
		if need && o.Number == subject {
			out["confirmed"] = o.sale()
			need = false
		}
	}
	out["orders"] = orders
	return out
}

func (d *clubState) trade(a, kind string, w clubInput, now int64) (string, string) {
	cart := d.Carts[a]
	if kind == "cancel" {
		for i := range d.Orders {
			o := &d.Orders[i]
			if o.Number != w.OrderNumber || o.Account != a {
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
			d.Market = d.Version
			d.record(now, kind, items)
			return o.Number, ""
		}
		return "", missing
	}
	if w.CartRevision != cart.Version {
		return "", conflict
	}
	cart.Items = maps.Clone(cart.Items)
	var subject = "none"
	switch kind {
	case "adjust":
		if _, ok := find(w.SKU); !ok {
			return "", invalid
		}
		previous := cart.Items[w.SKU]
		if w.Quantity == previous || (w.Quantity != 0 && w.Quantity != previous+1 && w.Quantity != previous-1) {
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
		if len(cart.Items) == 0 {
			return "", conflict
		}
		clear(cart.Items)
	case "order":
		due := cart.Quote.total(cart.Items)
		if !cart.Quote.current(cart.Items) || due == 0 || due != w.DueKrw {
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
		d.Orders = append(d.Orders, order{
			Number: subject, Account: a, Stage: "ordered", At: now,
			Amount: due, Items: cart.Items, Quote: cart.Quote,
		})
		items, _ := describe(cart.Items)
		d.Market = d.Version
		d.record(now, kind, items)
		cart.Items = map[string]int{}
	default:
		return "", invalid
	}
	cart.Changed = d.Version
	cart.Version++
	cart.Quote = quote(cart.Items)
	d.Carts[a] = cart
	return subject, ""
}

const orderPageSize = 30

// F plus the commit sequence, padded to a minimum of six digits. Lexical
// ordering and second-resolution timestamps do not identify page boundaries.
func orderSequence(id string) uint32 {
	raw, ok := strings.CutPrefix(id, "F")
	n, err := strconv.ParseUint(raw, 10, 32)
	if !ok || err != nil || id != number("F", uint32(n)) {
		return 0
	}
	return uint32(n)
}

func orderCursor(snapshot, last string, remaining int) string {
	return fmt.Sprintf("%s_%s_%d", snapshot, last, remaining)
}

func validOrderCursor(raw string) bool {
	if !domainID.MatchString(raw) {
		return false
	}
	snapshot, tail, _ := strings.Cut(raw, "_")
	last, left, _ := strings.Cut(tail, "_")
	_, err := hex.DecodeString(snapshot)
	n, countErr := strconv.ParseUint(left, 10, 32)
	return len(snapshot) == 32 && err == nil && strings.ToLower(snapshot) == snapshot &&
		orderSequence(last) != 0 && countErr == nil && n > 0 && left[0] != '0'
}

// Called under the same lock as commit. Order details are immutable except
// for stage. Bind the page to *this account's* ordered IDs and stages, not
// its cart version, the other customers' orders, or the activity window.
// The digest identifies a range. It never grants access to it.
func (d *clubState) history(account, cursor string) (domainRow, string) {
	if cursor != "first" && !validOrderCursor(cursor) {
		return nil, invalid
	}
	hash := sha256.New()
	fmt.Fprintln(hash, account)
	total := 0
	for _, o := range d.Orders {
		if o.Account == account {
			fmt.Fprintln(hash, o.Number, o.Stage)
			total++
		}
	}
	snapshot := hex.EncodeToString(hash.Sum(nil)[:16])
	entries := make([]domainRow, 0, orderPageSize)
	remaining, reading := total, cursor == "first"
	var last string
	for i := len(d.Orders) - 1; i >= 0; i-- {
		o := d.Orders[i]
		if o.Account != account {
			continue
		}
		if !reading {
			remaining--
			reading = remaining > 0 && (total-remaining)%orderPageSize == 0 &&
				cursor == orderCursor(snapshot, o.Number, remaining)
			continue
		}
		entries = append(entries, o.sale())
		last = o.Number
		if len(entries) == orderPageSize {
			break
		}
	}
	if !reading {
		return nil, conflict
	}
	result := domainRow{"cursor": cursor, "rangeId": snapshot, "remaining": remaining, "entries": entries}
	if left := remaining - len(entries); left > 0 {
		result["nextCursor"] = orderCursor(snapshot, last, left)
	}
	return result, ""
}
