package main

import (
	"net/http"

	"kkwari.local/folio/publication"
)

// The three storefronts share one canonical origin. Never take a host, SKU,
// account or price from a document request. The two exhibition-only origins
// have no shop to navigate to.
func (site browserAPI) servePublication(w http.ResponseWriter, r *http.Request) bool {
	if profiles[site.actor] == "" {
		return false
	}
	return publication.Serve(w, r, site.origin, site.sites[participants[0]], site.db.publicPrint)
}

// Explicit disclosure policy for folio.product/1. A different work in the
// same catalogue slot needs review. Copy only the approved facts under the
// store lock, without constructing a customer's market response.
func (s *server) publicPrint() (publication.Print, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, found := find("blue")
	if !found {
		return publication.Print{}, http.StatusGone
	}
	left, known := s.store.Available[p.SKU]
	if p.Title != "블루 가든" || p.Category != "art" || p.Price < 1 || p.Price > 1000000 ||
		!known || left < 0 || left > 10000 || left > p.Initial {
		return publication.Print{}, http.StatusServiceUnavailable
	}
	return publication.Print{SKU: p.SKU, Title: p.Title, UnitKrw: p.Price, InStock: left > 0}, http.StatusOK
}
