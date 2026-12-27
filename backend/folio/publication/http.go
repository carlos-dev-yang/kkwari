package publication

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"time"
)

const product = "/products/blue/"
const machine = product + "document.json"
const policy = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'none'; worker-src 'none'; connect-src 'none'; "

var pin = regexp.MustCompile(`^v=blue-v1-([1-9][0-9]{0,5}|1000000)-(in|out)$`)

var issues = map[int]struct{ code, message string }{
	http.StatusBadRequest:         {"INVALID_REQUEST", "올바른 작품 주소를 확인해 주세요."},
	http.StatusMethodNotAllowed:   {"READ_ONLY", "작품 정보는 조회만 가능합니다."},
	http.StatusConflict:           {"REVISION_CHANGED", "작품 정보가 변경됐습니다. 최신 페이지를 다시 열어 주세요."},
	http.StatusGone:               {"GONE", "판매 목록에서 내린 작품입니다."},
	http.StatusServiceUnavailable: {"SOURCE_ERROR", "지금은 작품 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요."},
}

func reject(w http.ResponseWriter, r *http.Request, status int) {
	issue := issues[status]
	if r.URL.Path == machine {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"code": issue.code})
		return
	}
	http.Error(w, issue.message, status)
}

// Serve handles only the fixed public URLs. All other paths retain the
// browser site's private defaults, including its CSP and noindex policy.
func Serve(w http.ResponseWriter, r *http.Request, origin, canonical string, read func() (Print, int)) bool {
	path := r.URL.Path
	switch path {
	case product, machine, "/products/blue", "/robots.txt", "/sitemap.xml":
	default:
		return false
	}
	h := w.Header()
	h.Set("Content-Security-Policy", policy+"style-src "+origin+"/assets/product.css; img-src "+origin+"/layers.svg")
	if r.Method != "GET" && r.Method != "HEAD" {
		h.Set("Allow", "GET, HEAD")
		reject(w, r, http.StatusMethodNotAllowed)
		return true
	}
	query := r.URL.RawQuery
	if query != "" && ((path != product && path != machine) || !pin.MatchString(query)) {
		reject(w, r, http.StatusBadRequest)
		return true
	}
	if path == "/products/blue" {
		h.Set("Location", product)
		w.WriteHeader(http.StatusPermanentRedirect)
		return true
	}
	if path == "/robots.txt" {
		send(w, r, "text/plain", []byte("User-agent: *\nAllow: /products/\nSitemap: "+canonical+"/sitemap.xml\n"))
		return true
	}
	p, status := read()
	if status != http.StatusOK && !(path == "/sitemap.xml" && status == http.StatusGone) {
		reject(w, r, status)
		return true
	}
	url := canonical + product
	if path == "/sitemap.xml" {
		entry := ""
		if status == http.StatusOK {
			entry = "<url><loc>" + url + "</loc></url>"
		}
		send(w, r, "application/xml", []byte(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`+entry+"</urlset>"))
		return true
	}
	d := project(url, p)
	if query != "" && query != "v="+d.Revision {
		reject(w, r, http.StatusConflict)
		return true
	}
	var body []byte
	var err error
	kind := "text/html"
	if path == machine {
		kind = "application/json"
		body, err = json.Marshal(d)
	} else {
		body, err = d.html()
	}
	if err != nil {
		reject(w, r, http.StatusServiceUnavailable)
		return true
	}
	if path == product && query == "" {
		h.Del("X-Robots-Tag")
	}
	h.Set("Relay-Revision", d.Revision)
	h.Set("Link", "<"+url+">; rel=\"canonical\", <"+url+"document.json?v="+d.Revision+">; rel=\"alternate\"; type=\"application/json\"")
	send(w, r, kind, body)
	return true
}

func send(w http.ResponseWriter, r *http.Request, kind string, body []byte) {
	w.Header().Set("Content-Type", kind+"; charset=utf-8")
	w.Header().Set("Cache-Control", "public, no-cache, must-revalidate")
	w.Header().Set("ETag", fmt.Sprintf(`"%x"`, sha256.Sum256(body)))
	http.ServeContent(representation{w}, r, "", time.Time{}, bytes.NewReader(body))
}

// ServeContent decides HTTP preconditions and ranges after assembling
// the response. A 412 or 416 is not an indexable product representation.
type representation struct{ http.ResponseWriter }

func (w representation) WriteHeader(code int) {
	if code >= 400 {
		h := w.Header()
		h.Set("Cache-Control", "private, no-store")
		h.Set("X-Robots-Tag", "noindex")
		h.Del("ETag")
		h.Del("Relay-Revision")
		h.Del("Link")
	}
	w.ResponseWriter.WriteHeader(code)
}
