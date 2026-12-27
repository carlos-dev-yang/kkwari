package main

import (
	"strings"
	"testing"
)

func TestExactEffectEnvelope(t *testing.T) {
	good := `{"action":"social.publish","input":{"sku":"blue","reference":"one","body":"봄 \\ud800 \ud83d\ude03"}}`
	if r, ok := parseEffect([]byte(good), false); !ok || r.action != "social.publish" || !strings.Contains(string(r.input), `"reference":"one"`) {
		t.Fatal("a valid request must preserve its reference and original JSON types")
	}
	for _, bad := range []string{
		"", "null", "[]", "{}", good + "{}", good + " null",
		`{"action":"market.read","input":null}`,
		`{"action":"market.read","input":[]}`,
		`{"action":"market.read","Input":{}}`,
		`{"action":"market.read","input":{},"actor":"jun"}`,
		`{"action":true,"input":{}}`,
		`{"action":"market.read","action":"market.order","input":{}}`,
		`{"action":"market.read","\u0061ction":"market.order","input":{}}`,
		`{"action":"market.read","input":{},"input":{}}`,
		`{"action":"social.like","input":{"liked":true,"l\u0069ked":false}}`,
		`{"action":"social.publish","input":{"body":"\ud800"}}`,
		`{"action":"social.publish","input":{"body":"\udc00"}}`,
		`{"action":"social.publish","input":{"body":"\ud800\u0041"}}`,
		strings.Replace(good, "봄", "\xff", 1),
		strings.Replace(good, "봄", strings.Repeat("a", maxMessage), 1),
	} {
		if _, ok := parseEffect([]byte(bad), false); ok {
			t.Errorf("accepted malformed HTTP message %.100q", bad)
		}
	}
	const id = "667552c5-e0fa-45e1-926e-c5158a41a65f"
	ws := `{"type":"request","id":"` + id + `","action":"gallery.read","input":{}}`
	if request, ok := parseEffect([]byte(ws), true); !ok || request.id != id {
		t.Fatal("failed to parse WS request")
	}
	for _, bad := range []string{
		good, strings.Replace(ws, id, "other", 1), strings.Replace(ws, "request", "hello", 1),
		strings.Replace(ws, `"input":{}`, `"input":{"turn":1,"turn":2}`, 1),
		strings.Replace(ws, `"input":{}`, `"input":{},"actor":"jun"`, 1),
	} {
		if _, ok := parseEffect([]byte(bad), true); ok {
			t.Errorf("accepted malformed WS message %q", bad)
		}
	}
	if _, ok := parseEffect([]byte(ws), false); ok {
		t.Fatal("accepted WS envelope over HTTP")
	}
}
