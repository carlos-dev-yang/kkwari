package main

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"
)

type product struct {
	SKU, Title, Category string
	Price, Initial       int
}

var catalogue = []product{
	{"blue", "블루 가든", "art", 28000, 84},
	{"coast", "여름의 해안", "photo", 24000, 48},
	{"sun", "오후의 온도", "riso", 32000, 72},
	{"forest", "안개 숲", "photo", 30000, 32},
	{"ink", "순환", "art", 26000, 1},
	{"lemon", "레몬 나무", "riso", 28000, 36},
}
var profiles = map[string]string{"mina": "미나", "jun": "준", "curator": "큐레이터"}

func find(sku string) (product, bool) {
	for _, p := range catalogue {
		if p.SKU == sku {
			return p, true
		}
	}
	return product{}, false
}

func number(prefix string, n uint32) string { return fmt.Sprintf("%s%06d", prefix, n) }

type activity struct {
	Sequence     uint32
	At           int64
	Kind, Detail string
}

type clubState struct {
	Schema                  int
	CreatedAt, UpdatedAt    int64
	Version, Market, Social uint32
	Available               map[string]int
	Carts                   map[string]cartState
	Orders                  []order
	Posts                   []post
	Events                  []activity
	Gallery                 galleryState
	Operations              map[string]operation
	Closed                  map[string]bool `json:",omitempty"`
}

// Only the local server owns the file. Request counts are process-local,
// while orders, social actions, deadlines and receipts survive a restart.
type domain struct {
	mu      sync.Mutex
	file    string
	lock    *os.File
	key     [32]byte
	db      *clubState
	now     func() int64
	asOf    int64
	traffic [900]sample
	// Non-durable grace only. Losing a probe can delay a final decision,
	// but can never make a durably closed reference usable again.
	probes map[string]int64
}

func seed(now int64) *clubState {
	s := &clubState{Schema: 1, CreatedAt: now, UpdatedAt: now, Version: 1, Market: 1, Social: 1,
		Available: map[string]int{}, Carts: map[string]cartState{}, Orders: []order{}, Events: []activity{},
		Gallery:    galleryState{Revision: 1, Round: 1, Open: true, Votes: map[string]string{}, Turns: map[string]galleryTurn{}},
		Operations: map[string]operation{},
	}
	for _, p := range catalogue {
		s.Available[p.SKU] = p.Initial
	}
	for account := range profiles {
		s.Carts[account] = cartState{Version: 1, Changed: 1, Items: map[string]int{}}
		s.Gallery.rotate(account)
	}
	// Editorial posts seed the feed only. Likes, comments, sales and chart
	// activity always reflect actual writes.
	s.Posts = []post{
		{"p1", "curator", "바다를 좋아하는 분께 여름의 해안을 추천해요.", "coast", "none", now - 1680, map[string]bool{}, nil},
		{"p2", "mina", "겹겹이 쌓인 산을 가까이서 보면 잉크의 결이 보여요.", "sun", "none", now - 970, map[string]bool{}, nil},
		{"p3", "jun", "오후 빛이 닿는 자리에 블루 가든을 걸었어요.", "blue", "room", now - 300, map[string]bool{}, nil},
	}
	return s
}

func openDomain(filename string) (*domain, error) {
	lock, err := os.OpenFile(filename+".lock", os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, err
	}
	if err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		lock.Close()
		return nil, errors.New("Print Club data file already in use")
	}
	d := &domain{file: filename, lock: lock, now: func() int64 { return time.Now().Unix() }, probes: make(map[string]int64)}
	randomBytes(d.key[:])
	d.asOf = d.now()
	if err = d.load(); err != nil {
		d.close()
		return nil, err
	}
	return d, nil
}

func (d *domain) load() error {
	info, err := os.Lstat(d.file)
	if os.IsNotExist(err) {
		return d.commit(seed(d.asOf))
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Sys().(*syscall.Stat_t).Nlink != 1 {
		return errors.New("expected a single regular Print Club data file")
	}
	raw, err := os.ReadFile(d.file)
	if err != nil {
		return err
	}
	var state clubState
	if err = json.Unmarshal(raw, &state); err != nil {
		return err
	}
	// This is an application-owned, versioned file. Reject partial records,
	// duplicate/case-folded keys and unknown fields instead of reseeding.
	encoded, err := json.Marshal(&state)
	if err != nil || !bytes.Equal(bytes.TrimSpace(raw), encoded) || !state.valid() {
		return errors.New("inconsistent Print Club data file")
	}
	d.db = &state
	d.asOf = max(d.asOf, state.UpdatedAt)
	return d.advance(d.asOf)
}

func (d *domain) close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.lock != nil {
		d.lock.Close()
		d.lock = nil
	}
}

// Copy-on-write. Each module copies nested maps/slices before changing them.
// No draft, including its receipt, becomes observable until rename succeeds.
func (d *domain) draft() *clubState {
	s := *d.db
	s.Version++
	s.UpdatedAt = d.asOf
	s.Available = maps.Clone(s.Available)
	s.Carts = maps.Clone(s.Carts)
	s.Orders = slices.Clone(s.Orders)
	s.Posts = slices.Clone(s.Posts)
	s.Events = slices.Clone(s.Events)
	s.Gallery.Votes = maps.Clone(s.Gallery.Votes)
	s.Gallery.Turns = maps.Clone(s.Gallery.Turns)
	s.Operations = maps.Clone(s.Operations)
	return &s
}

func (d *domain) commit(s *clubState) error {
	if !s.valid() {
		return errors.New("invalid Print Club transaction")
	}
	f, err := os.CreateTemp(filepath.Dir(d.file), ".club-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = json.NewEncoder(f).Encode(s); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = os.Rename(f.Name(), d.file); err != nil {
		return err
	}
	d.db = s
	return nil
}

func (s *clubState) valid() bool {
	if s.Schema != 1 || s.CreatedAt <= 1680 || s.UpdatedAt < s.CreatedAt || s.UpdatedAt > 9_999_999_999 || s.Version == 0 ||
		s.UpdatedAt-s.CreatedAt+int64(s.Version) > math.MaxUint32 || s.Operations == nil || s.Events == nil ||
		!s.validMarket() || !s.validSocial() || !s.Gallery.valid(s.Version) || !s.validReceipts() {
		return false
	}
	var prev uint32
	for _, e := range s.Events {
		if e.Sequence <= prev || e.Sequence > s.Version || e.At > s.UpdatedAt || e.At < s.CreatedAt || e.Detail == "" {
			return false
		}
		switch e.Kind {
		case "order", "cancel", "printing", "shipped", "publish", "comment", "like", "delete":
		default:
			return false
		}
		prev = e.Sequence
	}
	return true
}

// A persisted order must have exactly one matching write receipt, and a
// cancelled order also needs a cancellation receipt for the same owner.
func (s *clubState) validReceipts() bool {
	for key, closed := range s.Closed {
		actor, tail, _ := strings.Cut(key, "/")
		module, ref, _ := strings.Cut(tail, "/")
		_, committed := s.Operations[key]
		if !closed || committed || profiles[actor] == "" || !domainID.MatchString(ref) {
			return false
		}
		switch module {
		case "market", "social":
			if len(ref) != 64 {
				return false
			}
		case "gallery":
			if ref == s.Gallery.Turns[actor].Next {
				return false
			}
		default:
			return false
		}
	}
	orders := make(map[string]bool, len(s.Orders))
	for _, o := range s.Orders {
		orders[o.Account+"/market.order/"+o.Number] = true
		if o.Stage == "cancelled" {
			orders[o.Account+"/market.cancel/"+o.Number] = true
		}
	}
	for key, r := range s.Operations {
		actor, tail, _ := strings.Cut(key, "/")
		module, ref, _ := strings.Cut(tail, "/")
		digest, err := hex.DecodeString(r.Signature)
		if err != nil || len(digest) != 32 || !domainID.MatchString(ref) || !domainID.MatchString(r.Subject) ||
			!allowed(actor, r.Action) || !strings.HasPrefix(r.Action, module+".") || (module == "gallery") != (r.Snapshot != nil) {
			return false
		}
		switch r.Action {
		case "market.order", "market.cancel":
			k := actor + "/" + r.Action + "/" + r.Subject
			if !orders[k] {
				return false
			}
			delete(orders, k)
		case "market.adjust":
			if _, ok := find(r.Subject); !ok {
				return false
			}
		case "market.clear":
			if r.Subject != "none" {
				return false
			}
		case "social.publish", "social.comment", "social.like", "social.delete":
			// A deleted post must not be retained just to verify a receipt.
			if r.Subject == "none" {
				return false
			}
		default:
			if r.Snapshot == nil || !r.Snapshot.validReceipt(s.Gallery, ref, outcome(r.Action)) {
				return false
			}
		}
	}
	return len(orders) == 0
}

func (s *clubState) record(at int64, kind, detail string) {
	s.Events = append(s.Events, activity{s.Version, at, kind, detail})
	for len(s.Events) > 5 && s.Events[0].At < at-900 {
		s.Events = s.Events[1:]
	}
}

func (d *domain) revisions(actor string) map[string]uint32 {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.lock == nil || profiles[actor] == "" {
		return nil
	}
	return map[string]uint32{
		"market": d.db.marketVersion(actor), "social": d.db.Social,
		"gallery": d.db.Gallery.Revision, "pulse": d.pulseVersion(),
	}
}

func (d *domain) tick() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.lock != nil {
		// On I/O failure keep the last committed rows. The next tick retries
		// and execute returns UNAVAILABLE until the transition commits.
		_ = d.advance(d.now())
	}
}

// Tick and incoming effects share the same deadline and order-stage check.
// Clock changes cannot make an old vote valid or a shipment cancellable.
func (d *domain) advance(now int64) error {
	now = max(d.asOf, now)
	if now-d.db.CreatedAt+int64(d.db.Version) > math.MaxUint32 {
		return errors.New("revision limit reached")
	}
	d.asOf = now
	var draft *clubState
	edit := func() *clubState {
		if draft == nil {
			draft = d.draft()
		} else {
			draft.Version++
		}
		return draft
	}
	if d.db.Gallery.due(now) {
		edit().Gallery.advance(now)
	}
	for i, o := range d.db.Orders {
		stage := o.currentStage(now)
		if o.Stage != stage {
			s := edit()
			s.Orders[i].Stage = stage
			cart := s.Carts[o.Account]
			cart.Changed = s.Version
			s.Carts[o.Account] = cart
			detail, _ := describe(o.Items)
			s.record(now, stage, detail)
		}
	}
	for actor, cart := range d.db.Carts {
		if !cart.Quote.current(cart.Items) {
			s := edit()
			cart.Quote = quote(cart.Items)
			cart.Version++
			cart.Changed = s.Version
			s.Carts[actor] = cart
		}
	}
	if draft == nil {
		return nil
	}
	return d.commit(draft)
}
