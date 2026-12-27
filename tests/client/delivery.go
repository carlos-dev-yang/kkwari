// Compiled only by tests/client/link.mjs into a throwaway Go executable.
// Interpose AFTER g.execute/readStream. Both values and writes must come
// from the actual database. These switches are absent from the demo.
package main

import (
	"errors"
	"fmt"
	"os"
	"time"
)

func note(name, line string) {
	f, err := os.OpenFile(name, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		panic(err)
	}
	if _, err = fmt.Fprintln(f, line); err != nil {
		panic(err)
	}
	if err = f.Close(); err != nil {
		panic(err)
	}
}
func armed(name string) bool { _, err := os.Stat(name); return err == nil }

// Complete the transport handshake, but cut a newly established stream
// before an application frame is sent. Only the first dial is affected.
func cutOnce(actor, transport string) bool {
	flag := "start-" + actor + "-" + transport
	if os.Remove(flag) != nil {
		return false
	}
	note(flag+"-sent", "dropped before first frame")
	return true
}

func deliver(actor string, raw []byte, reply object, write func(any) error) error {
	c, valid := decodeGallery(raw)
	if valid {
		note("commands", actor+" "+c.Kind)
		if c.Kind == "cast" && reply["kind"] == "result" && armed("lose-"+actor) {
			note("captured-"+actor, "committed")
			until := time.Now().Add(3500 * time.Millisecond)
			for armed("lose-"+actor) && time.Now().Before(until) {
				time.Sleep(time.Millisecond)
			}
			// Break only this connection. The acknowledged result never leaves Go.
			return errors.New("test: lost reply")
		}
	}
	return write(reply)
}

func disorder(channel, actor string, send func(any) error) func(any) error {
	var previous any
	return func(v any) error {
		if v == nil {
			return send(v)
		}
		if channel == "ballot" && v.(object)["kind"] != "frame" {
			return send(v)
		}
		if err := send(v); err != nil {
			return err
		}
		flag := "reverse-" + actor + "-" + channel
		if previous != nil && armed(flag) {
			if err := os.Remove(flag); err != nil {
				return err
			}
			if err := send(v); err != nil {
				return err
			}
			if err := send(previous); err != nil {
				return err
			}
			note(flag+"-sent", "latest duplicate previous")
		}
		previous = v
		return nil
	}
}
