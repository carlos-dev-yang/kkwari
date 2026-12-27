package publication

import (
	"encoding/json"
	"strings"
	"testing"
)

// Exercise the renderer separately from the stricter name allowlist.
// A title must stay text in markup and data in JSON, never a second slot.
func TestProductText(t *testing.T) {
	const title = `"><input value="{{price}}"></script><script>1</script>`
	d := project("http://127.0.0.1:4180/products/blue/", Print{"blue", title, 1000000, true})
	raw, err := d.html()
	if err != nil {
		t.Fatal(err)
	}
	body := string(raw)
	if strings.Contains(body, "<input") || strings.Count(body, "</script>") != 1 ||
		!strings.Contains(body, "1,000,000원") || !strings.Contains(body, "&lt;input") {
		t.Fatal("unsafe title or incorrect KRW formatting")
	}
	_, rest, _ := strings.Cut(body, `<script type="application/ld+json">`)
	text, _, _ := strings.Cut(rest, "</script>")
	var product struct{ Name string }
	if err := json.Unmarshal([]byte(text), &product); err != nil || product.Name != title {
		t.Fatalf("structured name %q, error %v", product.Name, err)
	}
}
