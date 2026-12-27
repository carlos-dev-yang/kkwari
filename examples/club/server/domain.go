package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"strings"
	"unicode/utf8"
)

type domainRow = map[string]any

const (
	invalid     = "INVALID_INPUT"
	conflict    = "STALE_RESOURCE"
	missing     = "NOT_FOUND"
	mismatch    = "MISMATCHED_INPUT"
	denied      = "FORBIDDEN"
	unavailable = "UNAVAILABLE"
)

var domainID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")

// Only effect inputs cross this boundary. UI commands such as review, sort,
// pause and back are local. No command accepts an actor or caller's grants.
var effectFields = map[string]string{
	"market.read":    "",
	"market.history": "cursor",
	"market.adjust":  "reference cartRevision sku quantity",
	"market.clear":   "reference cartRevision",
	"market.order":   "reference cartRevision dueKrw",
	"market.cancel":  "reference orderNumber",
	"market.status":  "reference",
	"social.read":    "",
	"social.publish": "reference body sku",
	"social.like":    "reference postId liked",
	"social.comment": "reference postId body",
	"social.delete":  "reference postId",
	"social.status":  "reference",
	"pulse.read":     "minutes",
	"pulse.tick":     "minutes",
	"pulse.resume":   "minutes",
	"gallery.read":   "",
	"gallery.cast":   "reference round turn sku",
	"gallery.timer":  "reference round turn seconds",
	"gallery.finish": "reference round turn",
	"gallery.next":   "reference round turn",
	"gallery.status": "reference",
	"gallery.audit":  "reference",
}

func allowed(actor, action string) bool {
	if _, ok := effectFields[action]; !ok || profiles[actor] == "" {
		return false
	}
	switch action {
	case "gallery.cast", "gallery.status":
		return actor == "mina" || actor == "jun"
	case "gallery.timer", "gallery.finish", "gallery.next", "gallery.audit":
		return actor == "curator"
	}
	return true
}

type clubInput struct {
	Reference, SKU, OrderNumber, PostID, Cursor, Body string
	CartRevision, Round, Turn                         uint32
	Quantity, DueKrw, Seconds                         int
	Minutes                                           int64
	Liked                                             bool
}

// encoding/json by itself accepts case-insensitive keys, duplicate keys and
// nulls for zero values. Check exact membership first, then decode Go types.
func decodeEffect(action string, raw []byte) (clubInput, bool) {
	var input clubInput
	if len(raw) > 8192 || !utf8.Valid(raw) || !json.Valid(raw) {
		return input, false
	}
	required := map[string]bool{}
	for _, field := range strings.Fields(effectFields[action]) {
		required[field] = true
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	if t, _ := dec.Token(); t != json.Delim('{') {
		return input, false
	}
	for dec.More() {
		key, _ := dec.Token()
		name, ok := key.(string)
		if !ok || !required[name] {
			return input, false
		}
		delete(required, name)
		item, err := dec.Token()
		if err != nil || item == nil {
			return input, false
		}
		switch v := item.(type) {
		case json.Delim:
			return input, false
		case json.Number:
			if strings.HasPrefix(string(v), "-") {
				return input, false
			}
		case string:
			if name != "body" && !domainID.MatchString(v) || name == "reference" && v == "read" {
				return input, false
			}
		}
	}
	if len(required) != 0 || json.Unmarshal(raw, &input) != nil {
		return input, false
	}
	switch action {
	case "market.order", "market.adjust", "market.clear":
		return input, input.CartRevision > 0 && input.Quantity <= 10 && input.DueKrw <= 1_000_000_000
	case "gallery.cast", "gallery.timer", "gallery.finish", "gallery.next":
		return input, input.Round > 0 && input.Turn > 0 && (action != "gallery.timer" || input.Seconds >= 5 && input.Seconds <= 600)
	case "pulse.read", "pulse.tick", "pulse.resume":
		return input, input.Minutes == 1 || input.Minutes == 5 || input.Minutes == 15
	case "social.publish", "social.comment":
		limit := 240
		if action == "social.comment" {
			limit = 120
		}
		body, ok := clean(input.Body, limit)
		return input, ok && body == input.Body
	}
	return input, true
}

func domainFailure(code string) (int, any) {
	status := map[string]int{invalid: 400, denied: 403, missing: 404, conflict: 409, mismatch: 409, unavailable: 503}[code]
	return status, domainRow{"kind": "failure", "code": code}
}

func (d *domain) execute(actor, action string, raw json.RawMessage) (int, any) {
	if !allowed(actor, action) {
		return domainFailure(denied)
	}
	input, ok := decodeEffect(action, raw)
	if !ok {
		return domainFailure(invalid)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.lock == nil || d.advance(d.now()) != nil {
		return domainFailure(unavailable)
	}
	d.observe(d.asOf)
	data, code := d.perform(actor, action, input)
	if code != "" {
		return domainFailure(code)
	}
	return 200, domainRow{"kind": "fact", "api": 1, "data": data}
}

// Independent reads in different tabs need different references even when
// they read the same cart. Bind an issued nonce to this actor and module,
// without writing to disk on reads. A restart invalidates unused nonces but
// never invalidates a committed operation or the ability to look it up.
func randomBytes(dst []byte) {
	if _, err := rand.Read(dst); err != nil {
		panic("system entropy unavailable")
	}
}

func randomID() string {
	var b [16]byte
	randomBytes(b[:])
	return hex.EncodeToString(b[:])
}

func (d *domain) ticket(actor, module, nonce string) string {
	mac := hmac.New(sha256.New, d.key[:])
	fmt.Fprintf(mac, "%s/%s/%s", actor, module, nonce)
	return nonce + hex.EncodeToString(mac.Sum(nil)[:16])
}

func (d *domain) issued(actor, module, ref string) bool {
	if module == "gallery" {
		return d.db.Gallery.Turns[actor].Next == ref
	}
	return len(ref) == 64 && hmac.Equal([]byte(ref), []byte(d.ticket(actor, module, ref[:32])))
}

// The first miss is an observation, not a decision. The next lookup after
// the grace period competes with the delayed write under the same lock.
// 409 on a lookup means the original can no longer commit. Never infer that
// from a timeout or report it before the fence has been saved.
func (d *domain) absent(actor, module, ref, key string) string {
	until, seen := d.probes[key]
	if !seen {
		// Bound process-local misses, including malformed or foreign tickets.
		// An evicted probe starts a fresh grace period on the next lookup.
		if len(d.probes) >= 1024 {
			oldest := ""
			for k, deadline := range d.probes {
				if oldest == "" || deadline < d.probes[oldest] {
					oldest = k
				}
			}
			delete(d.probes, oldest)
		}
		d.probes[key] = d.asOf + 5
		return missing
	}
	if d.asOf < until {
		return missing
	}
	// A retired turn or ticket from a previous server cannot pass issued.
	// Never create permanent entries for references supplied by strangers.
	if !d.issued(actor, module, ref) {
		return conflict
	}
	next := d.draft()
	next.Closed = maps.Clone(d.db.Closed)
	if next.Closed == nil {
		next.Closed = make(map[string]bool)
	}
	next.Closed[key] = true
	if module == "gallery" {
		// Only the affected actor needs a new turn, not a new ballot.
		next.Gallery.Revision++
		next.Gallery.rotate(actor)
	}
	if d.commit(next) != nil {
		return unavailable
	}
	delete(d.probes, key)
	return conflict
}

// Store a canonical digest instead of a second copy of post/comment text.
// Market and social lookups report current rows plus the specific receipt.
// Ballot acknowledgements must instead identify the exact original round.
type operation struct {
	Action, Signature, Subject string
	Snapshot                   *galleryPacket `json:",omitempty"`
}

func (d *domain) summary(actor, module, reference, outcome, subject string) domainRow {
	var out domainRow
	if module == "market" {
		out = d.db.market(actor, outcome, subject)
	} else {
		out = d.db.social(actor)
	}
	out["reference"] = reference
	out["nextReference"] = d.ticket(actor, module, randomID())
	out["outcome"] = outcome
	out["subject"] = subject
	return out
}

func outcome(action string) string {
	if action == "market.adjust" {
		return "cart"
	}
	_, kind, _ := strings.Cut(action, ".")
	return kind
}

func (d *domain) perform(actor, action string, in clubInput) (any, string) {
	module, kind, _ := strings.Cut(action, ".")
	switch {
	case module == "pulse":
		return d.live(d.asOf, in.Minutes), ""
	case action == "market.history":
		return d.db.history(actor, in.Cursor)
	case action == "gallery.read":
		return d.db.Gallery.packet(actor, "read", "read"), ""
	case kind == "read":
		return d.summary(actor, module, "read", "read", "none"), ""
	}
	lookup := kind == "status" || kind == "audit"
	key := actor + "/" + module + "/" + in.Reference
	if d.db.Closed[key] {
		return nil, conflict
	}
	raw, _ := json.Marshal(in)
	signature := fmt.Sprintf("%x", sha256.Sum256(raw))
	if old, ok := d.db.Operations[key]; ok {
		if !lookup && (old.Action != action || old.Signature != signature) {
			return nil, mismatch
		}
		if old.Snapshot != nil {
			return *old.Snapshot, ""
		}
		return d.summary(actor, module, in.Reference, outcome(old.Action), old.Subject), ""
	}
	if lookup {
		return nil, d.absent(actor, module, in.Reference, key)
	}
	if !d.issued(actor, module, in.Reference) {
		return nil, conflict
	}
	next := d.draft()
	receipt := operation{Action: action, Signature: signature, Subject: "none"}
	var code string
	switch module {
	case "market":
		receipt.Subject, code = next.trade(actor, kind, in, d.asOf)
	case "social":
		receipt.Subject, code = next.publish(actor, kind, in, d.asOf)
		next.Social = next.Version
	case "gallery":
		receipt.Snapshot, code = next.cast(actor, kind, in, d.asOf)
	default:
		return nil, invalid
	}
	if code != "" {
		return nil, code
	}
	next.Operations[key] = receipt
	if d.commit(next) != nil {
		return nil, unavailable
	}
	delete(d.probes, key)
	if receipt.Snapshot != nil {
		return *receipt.Snapshot, ""
	}
	return d.summary(actor, module, in.Reference, outcome(action), receipt.Subject), ""
}
