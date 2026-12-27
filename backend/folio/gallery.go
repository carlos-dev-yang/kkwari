package main

// A second bounded resource, served by the same local Go process. Every update
// is a complete per-principal snapshot. An observation carries no authority.
import (
	"encoding/json"
	"errors"
	"maps"
	"os"
	"slices"
	"sync"
)

type gallery struct {
	mu      sync.Mutex
	file    string
	keys    map[string]string
	store   galleryState
	changes chan struct{}
}

type galleryIntent struct {
	Kind      string `json:"kind"`
	Reference string `json:"reference"`
	Round     uint32 `json:"round,omitempty"`
	Turn      uint32 `json:"turn,omitempty"`
	SKU       string `json:"sku,omitempty"`
	Seconds   int    `json:"seconds,omitempty"`
}

type artwork struct {
	SKU   string `json:"sku"`
	Title string `json:"title"`
	Votes int    `json:"votes"`
}

type galleryPacket struct {
	Revision      uint32     `json:"revision"`
	Turn          uint32     `json:"turn"`
	Round         uint32     `json:"round"`
	Open          bool       `json:"open"`
	Timed         bool       `json:"timed"`
	Remaining     int        `json:"remaining"`
	Choice        string     `json:"choice"`
	Works         [3]artwork `json:"works"`
	Reference     string     `json:"reference"`
	NextReference string     `json:"nextReference"`
	Outcome       string     `json:"outcome"`
}

type grant struct {
	Turn uint32
	Next string
}
type galleryReceipt struct {
	Actor  string
	Intent galleryIntent
	Packet galleryPacket
}
type galleryState struct {
	Revision, Round uint32
	Open            bool
	Deadline        int64
	Remaining       int
	Votes           map[string]string
	Turns           map[string]grant
	Receipts        []galleryReceipt
}

func openGallery(path string, now int64) (*gallery, error) {
	g := &gallery{file: path, keys: map[string]string{"curator": token(), "wall": token()}, changes: make(chan struct{})}
	for actor := range profiles {
		g.keys[actor] = token()
	}
	raw, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		d := galleryState{Revision: 1, Round: 1, Open: true, Votes: map[string]string{}, Turns: map[string]grant{}, Receipts: []galleryReceipt{}}
		for a := range g.keys {
			d.rotate(a)
		}
		err = g.commit(d)
	} else if err == nil {
		if err = json.Unmarshal(raw, &g.store); err == nil {
			err = g.validate(g.store)
		}
	}
	if err != nil {
		return nil, err
	}
	return g, g.advance(now)
}

func (g *gallery) validate(d galleryState) error {
	bad := errors.New("invalid gallery state")
	if d.Round < 1 || d.Revision < d.Round || d.Votes == nil || len(d.Turns) != len(g.keys) || d.Deadline < 0 || d.Remaining < 0 || d.Remaining > 600 || (d.Deadline != 0 && d.Open) != (d.Remaining > 0) || len(d.Receipts) > 256 {
		return bad
	}
	for a := range g.keys {
		key := d.Turns[a]
		if key.Turn < d.Round || key.Turn > d.Revision || !id.MatchString(key.Next) {
			return bad
		}
	}
	for a, sku := range d.Votes {
		if profiles[a] == "" || !onBallot(sku) {
			return bad
		}
	}
	for _, r := range d.Receipts {
		p := r.Packet
		if g.keys[r.Actor] == "" || p.Revision > d.Revision || p.Turn != p.Revision || p.Reference != r.Intent.Reference || p.Outcome != r.Intent.Kind || p.Round > d.Round || !galleryAllows(r.Actor, p.Outcome) {
			return bad
		}
	}
	return nil
}
func onBallot(sku string) bool { return sku == "blue" || sku == "coast" || sku == "sun" }
func (d *galleryState) rotate(a string) {
	next := "none"
	if a != "wall" {
		next = token()
	}
	d.Turns[a] = grant{d.Revision, next}
}
func (d *galleryState) rotateAll() {
	for a := range d.Turns {
		d.rotate(a)
	}
}
func (d *galleryState) packet(a, reference, outcome string) galleryPacket {
	choice := d.Votes[a]
	if choice == "" {
		choice = "none"
	}
	key := d.Turns[a]
	p := galleryPacket{Revision: d.Revision, Turn: key.Turn, Round: d.Round, Open: d.Open, Timed: d.Deadline > 0, Remaining: d.Remaining,
		Choice: choice, Reference: reference, NextReference: key.Next, Outcome: outcome}
	for i, sku := range []string{"blue", "coast", "sun"} {
		item, _ := find(sku)
		p.Works[i] = artwork{SKU: sku, Title: item.Title}
		for _, v := range d.Votes {
			if v == sku {
				p.Works[i].Votes++
			}
		}
	}
	return p
}

func (g *gallery) snapshot(a string) (galleryPacket, <-chan struct{}) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.store.packet(a, "read", "read"), g.changes
}

func (g *gallery) draft() galleryState {
	d := g.store
	d.Revision++
	d.Votes = maps.Clone(d.Votes)
	d.Turns = maps.Clone(d.Turns)
	return d
}
func (g *gallery) commit(d galleryState) error {
	if err := g.validate(d); err != nil {
		return err
	}
	if err := replaceDocument(g.file, &d); err != nil {
		return err
	}
	g.store = d
	close(g.changes)
	g.changes = make(chan struct{})
	return nil
}
func (g *gallery) advance(now int64) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.tick(now)
}
func (g *gallery) tick(now int64) error {
	s := &g.store
	if !s.Open || s.Deadline == 0 || s.Deadline-now >= int64(s.Remaining) {
		return nil
	}
	d := g.draft()
	d.Remaining = int(max(0, s.Deadline-now))
	if d.Remaining == 0 {
		d.Open = false
		d.rotateAll()
	}
	return g.commit(d)
}
func galleryAllows(actor, kind string) bool {
	switch kind {
	case "status", "cast":
		return profiles[actor] != ""
	case "audit", "timer", "next", "finish":
		return actor == "curator"
	}
	return false
}

// Commit before waking readers. The exact receipt survives later changes,
// including a round switch. The reference is consumed even after eviction.
func (g *gallery) apply(a string, c galleryIntent, now int64) (galleryPacket, string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	var none galleryPacket
	if !galleryAllows(a, c.Kind) {
		return none, denied
	}
	if err := g.tick(now); err != nil {
		return none, unavailable
	}
	lookup := c.Kind == "status" || c.Kind == "audit"
	for _, r := range g.store.Receipts {
		if r.Actor == a && r.Intent.Reference == c.Reference {
			if !lookup && r.Intent != c {
				return none, mismatch
			}
			return r.Packet, ""
		}
	}
	if lookup {
		return none, missing
	}
	d := g.draft()
	key := d.Turns[a]
	if key.Turn != c.Turn || key.Next != c.Reference || d.Round != c.Round || d.Open == (c.Kind == "next") {
		return none, conflict
	}
	switch c.Kind {
	case "cast":
		if !onBallot(c.SKU) || d.Votes[a] == c.SKU {
			return none, invalid
		}
		d.Votes[a] = c.SKU
		d.rotate(a)
	case "timer":
		if d.Deadline != 0 || c.Seconds < 5 || c.Seconds > 600 {
			return none, invalid
		}
		d.Deadline = now + int64(c.Seconds)
		d.Remaining = c.Seconds
		d.rotateAll()
	case "finish":
		d.Open = false
		d.Remaining = 0
		d.rotateAll()
	case "next":
		d.Open = true
		d.Round++
		d.Deadline = 0
		d.Votes = map[string]string{}
		d.rotateAll()
	default:
		return none, invalid
	}
	p := d.packet(a, c.Reference, c.Kind)
	d.Receipts = append(slices.Clone(d.Receipts[max(0, len(d.Receipts)-255):]), galleryReceipt{a, c, p})
	if err := g.commit(d); err != nil {
		return none, unavailable
	}
	return p, ""
}
