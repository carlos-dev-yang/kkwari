// Package publication renders the approved product projection. It has no
// access to the store, customer response, session, commands or credentials.
package publication

import (
	_ "embed"
	"encoding/json"
	"html"
	"strconv"
	"strings"
)

type Print struct {
	SKU     string `json:"sku"`
	Title   string `json:"title"`
	UnitKrw int    `json:"unitKrw"`
	InStock bool   `json:"inStock"`
}

type document struct {
	Protocol string `json:"protocol"`
	URL      string `json:"url"`
	Revision string `json:"revision"`
	Print
}

func project(url string, p Print) document {
	// v1 pins the work's identity. An order that leaves stock available
	// must not reveal a private inventory change in this identifier.
	state := "out"
	if p.InStock {
		state = "in"
	}
	version := p.SKU + "-v1-" + strconv.Itoa(p.UnitKrw) + "-" + state
	return document{Protocol: "folio.product/1", URL: url, Revision: version, Print: p}
}

//go:embed product.html
var source string

func (d document) price() string {
	s := strconv.Itoa(d.UnitKrw)
	for pos := len(s) - 3; pos > 0; pos -= 3 {
		s = s[:pos] + "," + s[pos:]
	}
	return s + "원"
}

func (d document) html() ([]byte, error) {
	label, state, availability := "품절", "out of stock", "OutOfStock"
	if d.InStock {
		label, state, availability = "재고 있음", "in stock", "InStock"
	}
	// Encode the complete JSON-LD block as JSON. The default encoder
	// escapes HTML delimiters even inside strings in a script data block.
	ld, err := json.Marshal(map[string]any{
		"@context": "https://schema.org", "@type": "Product",
		"name": d.Title, "sku": d.SKU, "url": d.URL,
		"identifier": map[string]string{"@type": "PropertyValue", "propertyID": d.Protocol, "value": d.Revision},
		"offers": map[string]any{
			"@type": "Offer", "priceCurrency": "KRW", "price": d.UnitKrw, "url": d.URL,
			"availability": "https://schema.org/" + availability,
		},
	})
	if err != nil {
		return nil, err
	}
	// One pass over fixed slots in a shipped file. Text slots occur only
	// in text nodes or quoted attributes. The URL comes from the listener.
	page := strings.NewReplacer(
		"{{title}}", html.EscapeString(d.Title), "{{sku}}", html.EscapeString(d.SKU),
		"{{description}}", html.EscapeString(d.Title+" 아트 프린트. 한 장 "+d.price()+" · "+label),
		"{{url}}", html.EscapeString(d.URL), "{{revision}}", html.EscapeString(d.Revision),
		"{{unitKrw}}", strconv.Itoa(d.UnitKrw), "{{price}}", d.price(),
		"{{inStock}}", strconv.FormatBool(d.InStock), "{{label}}", label, "{{state}}", state,
		"{{jsonLD}}", string(ld),
	)
	return []byte(page.Replace(source)), nil
}
