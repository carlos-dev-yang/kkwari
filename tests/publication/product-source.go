// Only the disposable test binary built by product.mjs includes this file.
// The catalogue is normally fixed at compile time. Change its facts before
// the ordinary database, read handlers and order checks see them.
package main

import "os"

func init() {
	mode, _ := os.ReadFile("test-catalogue")
	for i := range catalogue {
		p := &catalogue[i]
		if p.SKU != "blue" {
			continue
		}
		switch string(mode) {
		case "last":
			p.Initial = 1
		case "repriced":
			p.Initial, p.Price = 1, 32000
		case "same-total":
			p.Initial, p.Price = 1, 25000
		case "gone":
			catalogue = append(catalogue[:i], catalogue[i+1:]...)
		case "bad-price":
			p.Price = 0
		case "bad-stock":
			p.Initial = 10001
		case "unapproved":
			p.Title = "PRIVATE_NAME</script><script>alert(1)</script>"
		case "reclassified":
			p.Category = "photo"
		default:
			panic("unknown test catalogue")
		}
		return
	}
	panic("test product missing")
}
