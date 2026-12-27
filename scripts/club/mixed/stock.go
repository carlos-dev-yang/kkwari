// Added to the temporary consumer's server. Public stock and member orders
// must read the same ledger. All existing routes keep their original policy.
package main

import "net/http"

func (s *clubServer) withStock(w http.ResponseWriter, r *http.Request) {
	if r.RequestURI != "/public/stock" {
		s.ServeHTTP(w, r)
		return
	}
	if r.Host != s.host || r.Method != "POST" || oneHeader(r, "Origin") != "http://"+s.host ||
		len(r.Header.Values("X-Kkwari-Session")) != 0 || len(r.Header.Values("Cookie")) != 0 {
		failHTTP(w, 403)
		return
	}
	body := readBody(w, r)
	if body == nil {
		return
	}
	effect, ok := parseEffect(body, false)
	input := parseObject(effect.input)
	sku := input.text("itemId")
	if !ok || effect.action != "stock.read" || len(input) != 1 || sku == "" {
		failHTTP(w, 400)
		return
	}
	s.store.mu.Lock()
	available, found := s.store.db.Available[sku]
	s.store.mu.Unlock()
	if !found {
		failHTTP(w, 404)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	sendJSON(w, 200, domainRow{"kind": "fact", "api": 1, "data": domainRow{"itemId": sku, "available": available}})
}
