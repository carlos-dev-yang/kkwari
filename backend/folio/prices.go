package main

// Only the prices for the SKUs in the cart belong to the review. These maps
// are immutable snapshots. A draft always replaces them, never edits in place.
type unitPrices map[string]int

func pricesFor(items map[string]int) unitPrices {
	if len(items) == 0 {
		return nil
	}
	prices := make(unitPrices, len(items))
	for _, product := range catalogue {
		if items[product.SKU] > 0 {
			prices[product.SKU] = product.Price
		}
	}
	return prices
}

func (p unitPrices) valid(items map[string]int) bool {
	if len(p) != len(items) {
		return false
	}
	for sku := range items {
		if p[sku] < 1 || p[sku] > 1000000 {
			return false
		}
	}
	return true
}

func (p unitPrices) total(items map[string]int, delivery deliveryTerms) int {
	sum := 0
	for sku, n := range items {
		sum += p[sku] * n
	}
	if sum > 0 && sum < delivery.FreeFrom {
		sum += delivery.Fee
	}
	return sum
}

// The bundled v1/v2 data files predate per-order unit prices. Validate the
// original catalogue against the stored amount. Never guess today's price if
// a custom legacy deployment used a different price list.
func (d *state) upgradePrices() {
	original := unitPrices{}
	for _, item := range originalCatalogue() {
		original[item.SKU] = item.Price
	}
	for i, o := range d.Orders {
		rates := make(unitPrices, len(o.Items))
		for sku := range o.Items {
			rates[sku] = original[sku]
		}
		d.Orders[i].UnitKrw = rates
	}
	for account, cart := range d.Carts {
		cart.UnitKrw = nil // no reliable review record, require a new revision
		d.Carts[account] = cart
	}
	d.Schema = 3
}
