package main

import (
	"context"
	"encoding/json"
	"flag"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

func decimal(value string) int {
	n, err := strconv.Atoi(value)
	if err != nil || strconv.Itoa(n) != value {
		return -1
	}
	return n
}

func main() {
	file := flag.String("db", "folio.json", "local data file")
	measure := flag.String("audit", "", "optional local request and WebSocket message counts (new file)")
	site := flag.String("site", "", "serve prebuilt browser files with the direct demo API on five local account origins")
	port := flag.String("port", "0", "loopback REST port")
	withGallery := flag.Bool("gallery", false, "enable the separate live exhibition resource")
	managed := flag.Bool("managed", false, "close when the host exits")
	defaults := originalDelivery()
	free := flag.String("free-from-krw", strconv.Itoa(defaults.FreeFrom), "minimum item subtotal for free shipping")
	fee := flag.String("fee-krw", strconv.Itoa(defaults.Fee), "shipping fee below the threshold")
	flag.Parse()
	delivery := deliveryTerms{FreeFrom: decimal(*free), Fee: decimal(*fee)}
	if !delivery.valid() {
		log.Fatal("expected free-from-krw 1..1000000000 and fee-krw 0..1000000 in decimal KRW")
	}
	s, err := open(*file)
	if err != nil {
		log.Fatal(err)
	}
	defer s.close()
	if err = s.setDelivery(delivery); err != nil {
		log.Fatal(err)
	}
	if err = s.advance(time.Now()); err != nil {
		log.Fatal(err)
	}
	if *site != "" {
		var audit *netAudit
		if *measure != "" {
			dst, e := os.OpenFile(*measure, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if e != nil {
				log.Fatal(e)
			}
			defer dst.Close()
			audit = &netAudit{out: json.NewEncoder(dst), start: time.Now()}
		}
		if err := runClientSite(*site, *file, *port, *managed, s, audit); err != nil {
			log.Fatal(err)
		}
		return
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:"+*port)
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *managed {
		go func() { _, _ = io.Copy(io.Discard, os.Stdin); stop() }()
	}
	var galleryService *gallery
	info := object{"url": "http://" + listener.Addr().String(), "keys": s.keys}
	var handler http.Handler = s
	if *withGallery {
		galleryService, err = openGallery(*file+".gallery", time.Now().Unix())
		if err != nil {
			log.Fatal(err)
		}
		info["galleryKeys"] = galleryService.keys
		handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/v1/gallery/") {
				galleryService.ServeHTTP(w, r)
				return
			}
			s.ServeHTTP(w, r)
		})
	}
	app := &http.Server{Handler: handler, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8192, BaseContext: func(net.Listener) context.Context { return ctx }}
	// A cancelled fetch can immediately preconnect an unused replacement.
	// Close only connections that never started a request, leaving active
	// handlers the entire graceful deadline to finish their commits.
	if *managed {
		var idle sync.Map
		app.ConnState = func(c net.Conn, phase http.ConnState) {
			switch phase {
			case http.StateNew:
				idle.Store(c, true)
				if ctx.Err() != nil {
					_ = c.Close()
				}
			case http.StateActive, http.StateClosed:
				idle.Delete(c)
			}
		}
		app.RegisterOnShutdown(func() {
			idle.Range(func(key, value any) bool {
				if _, waiting := idle.LoadAndDelete(key); waiting {
					_ = key.(net.Conn).Close()
				}
				return true
			})
		})
	}
	// Only the parent receives the ephemeral REST credentials on this pipe.
	if err = json.NewEncoder(os.Stdout).Encode(info); err != nil {
		log.Fatal(err)
	}
	go func() {
		if err := app.Serve(listener); err != http.ErrServerClosed {
			log.Print(err)
			stop()
		}
	}()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case now := <-ticker.C:
			if galleryService != nil {
				if err := galleryService.advance(now.Unix()); err != nil {
					log.Printf("gallery: %v", err)
				}
			}
			if err := s.advance(now); err != nil {
				log.Printf("progress: %v", err)
			}
		case <-ctx.Done():
			deadline, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			if app.Shutdown(deadline) != nil {
				_ = app.Close()
			}
			return
		}
	}
}
