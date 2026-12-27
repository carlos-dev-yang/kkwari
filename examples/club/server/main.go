package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:0", "loopback IP address and port")
	data := flag.String("data", "club-data.json", "path to the demo data file")
	flag.Parse()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := runClub(ctx, *addr, *data, ".", os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "club:", err)
		os.Exit(1)
	}
}

// Browsers can open a TCP connection without sending a request. Shutdown
// normally waits several seconds for its first header. Track only sockets
// that have never entered a handler so active HTTP and SSE still drain.
func drainPreconnects(server *http.Server) {
	var mu sync.Mutex
	pending := make(map[net.Conn]struct{})
	server.ConnState = func(conn net.Conn, state http.ConnState) {
		mu.Lock()
		defer mu.Unlock()
		if state != http.StateNew {
			delete(pending, conn)
		} else if pending != nil {
			pending[conn] = struct{}{}
		} else {
			// Accept raced with listener shutdown.
			_ = conn.Close()
		}
	}
	server.RegisterOnShutdown(func() {
		mu.Lock()
		waiting := pending
		pending = nil
		mu.Unlock()
		for conn := range waiting {
			_ = conn.Close()
		}
	})
}

func runClub(ctx context.Context, addr, data, root string, output io.Writer) error {
	ip, err := netip.ParseAddrPort(addr)
	if err != nil || !ip.Addr().IsLoopback() || ip.Addr().Zone() != "" {
		return errors.New("use a loopback address, for example 127.0.0.1:0")
	}
	files, err := loadAssets(root, data)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", ip.String())
	if err != nil {
		return err
	}
	defer listener.Close()
	d, err := openDomain(data)
	if err != nil {
		return err
	}
	defer d.close()
	app := newClub(listener.Addr().String(), d, files)
	server := &http.Server{
		Handler: app, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 << 10,
	}
	drainPreconnects(server)
	startup := struct {
		URL   string            `json:"url"`
		Codes map[string]string `json:"codes"`
	}{"http://" + app.host, app.codes}
	if err := json.NewEncoder(output).Encode(startup); err != nil {
		return err
	}

	stopped := make(chan error, 1)
	go func() { stopped <- server.Serve(listener) }()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	defer server.Close()
	for {
		select {
		case err := <-stopped:
			app.stop()
			return err
		case <-ticker.C:
			app.tick()
		case <-ctx.Done():
			app.stop()
			timeout, cancel := context.WithTimeout(context.Background(), 4*time.Second)
			defer cancel()
			return server.Shutdown(timeout)
		}
	}
}
