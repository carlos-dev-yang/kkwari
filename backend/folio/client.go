// A loopback-only development site. Each listener owns a fixed demo identity.
// It serves files and the existing database API. There is no UI session in Go.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var participants = []string{"seoyun", "daon", "seoyeon", "curator", "wall"}

func home(a string) string {
	if a == "curator" {
		return "/host"
	}
	if a == "wall" {
		return "/wall"
	}
	return "/room"
}

type browserAPI struct {
	audit         *netAudit
	db            *server
	gallery       *gallery
	actor, origin string
	sites         map[string]string
	files         assets
}

func (site browserAPI) identity() object {
	accounts, links := []object{}, []object{}
	labels := map[string]string{"curator": "진행자", "wall": "전광판"}
	for _, actor := range participants {
		label, page := labels[actor], strings.TrimPrefix(home(actor), "/")
		if profiles[actor] != "" {
			label, page = profiles[actor], "vote"
			accounts = append(accounts, object{"name": actor, "label": label, "url": site.sites[actor]})
		}
		links = append(links, object{"name": actor, "label": label, "page": page, "url": site.sites[actor] + "/" + page})
	}
	// Display links never grant access. Each origin supplies its own
	// effective grants. Every write is still enforced by Go.
	permissions := object{"gallery": []string{"audience"}}
	switch site.actor {
	case "curator":
		permissions["gallery"] = []string{"audience", "curator"}
	case "wall":
	default:
		if profiles[site.actor] != "" {
			permissions["gallery"] = []string{"audience", "voter"}
			permissions["market"] = []string{"customer"}
			permissions["social"] = []string{"member"}
			permissions["pulse"] = []string{"observer"}
		}
	}
	return object{"protocol": "relay.session/1", "actor": site.actor, "permissions": permissions, "accounts": accounts, "links": links}
}

func (site browserAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.Header().Set("Referrer-Policy", "same-origin")
	if "http://"+r.Host != site.origin || r.URL.RawPath != "" || r.URL.ForceQuery {
		fail(w, denied)
		return
	}
	route := r.URL.Path
	if !strings.HasPrefix(route, "/v1/") {
		if site.audit != nil {
			size := &measuredFile{ResponseWriter: w, status: http.StatusOK}
			w = size
			defer func() { site.audit.record(site.actor, route, r.Method, size.size, size.status) }()
		}
		if route == "/health" && r.Method == "GET" {
			respond(w, 200, object{"ok": true})
			return
		}
		if route == "/" {
			http.Redirect(w, r, home(site.actor), http.StatusFound)
			return
		}
		if site.servePublication(w, r) {
			return
		}
		site.files.serve(w, r, site.origin, site.actor)
		return
	}
	r = site.audit.begin(r, site.actor)
	// The demo uses origins, never a user-selected header or command field.
	origins := r.Header.Values("Origin")
	if len(origins) > 1 || (len(origins) == 1 && origins[0] != site.origin) ||
		(len(origins) == 0 && (r.Method != "GET" || strings.HasSuffix(route, "/socket"))) ||
		len(r.Header.Values("Authorization")) != 0 || (r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin") {
		fail(w, denied)
		return
	}
	if r.Method == "GET" && route == "/v1/session" && r.URL.RawQuery == "" {
		respond(w, 200, site.identity())
		return
	}
	if strings.HasPrefix(route, "/v1/gallery/") {
		if site.actor == "wall" && r.Method != "GET" {
			fail(w, denied)
			return
		}
		site.gallery.serveAs(w, r, site.actor, true)
		return
	}
	if profiles[site.actor] == "" {
		fail(w, denied)
		return
	}
	switch route {
	case "/v1/changes/socket", "/v1/changes/stream", "/v1/live/socket", "/v1/live/stream":
		site.push(w, r)
	default:
		site.db.serveAs(w, r, site.actor)
	}
}

func runClientSite(dir, file, first string, managed bool, db *server, audit *netAudit) error {
	files, err := loadAssets(dir)
	if err != nil {
		return err
	}
	base := decimal(first)
	if base < 0 || base > 65536-len(participants) {
		return fmt.Errorf("invalid base port")
	}
	exhibition, err := openGallery(file+".gallery", time.Now().Unix())
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if managed {
		go func() { _, _ = io.Copy(io.Discard, os.Stdin); stop() }()
	}
	origins := map[string]string{}
	hosts := make([]*http.Server, 0, len(participants))
	sockets := make([]net.Listener, 0, len(participants))
	for i, a := range participants {
		port := base
		if base != 0 {
			port += i
		}
		socket, e := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(port))
		if e != nil {
			return e
		}
		defer socket.Close()
		sockets = append(sockets, socket)
		origins[a] = "http://" + socket.Addr().String()
	}
	for i, a := range participants {
		handler := browserAPI{audit: audit, db: db, gallery: exhibition, actor: a, origin: origins[a], sites: origins, files: files}
		app := &http.Server{Handler: handler, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 6 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 8192, BaseContext: func(net.Listener) context.Context { return ctx }}
		hosts = append(hosts, app)
		go func() {
			if e := app.Serve(sockets[i]); e != nil && e != http.ErrServerClosed {
				log.Printf("site: %v", e)
				stop()
			}
		}()
	}
	if err = json.NewEncoder(os.Stdout).Encode(object{"origins": origins}); err != nil {
		return err
	}
	if !managed {
		log.Printf("Folio  %s/room   %s/vote   %s/host   %s/wall", origins["seoyun"], origins["seoyun"], origins["curator"], origins["wall"])
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case now := <-ticker.C:
			if e := db.advance(now); e != nil {
				log.Printf("order: %v", e)
			}
			if e := exhibition.advance(now.Unix()); e != nil {
				log.Printf("gallery: %v", e)
			}
		case <-ctx.Done():
			for _, host := range hosts {
				_ = host.Close()
			}
			return nil
		}
	}
}
