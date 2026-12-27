// Package main implements the local REST service. The persisted state belongs
// to the service, never to a browser or to a kkwari controller.
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"
)

type object = map[string]any
type product struct {
	SKU, Title, Category string
	Price, Initial       int
}

// Keep this factory fixed for schema 1 and 2. Apply new prices to the
// independent active copy, never to the historical data used at migration.
func originalCatalogue() []product {
	return []product{
		{"blue", "블루 가든", "art", 28000, 84},
		{"coast", "여름의 해안", "photo", 32000, 48},
		{"sun", "오후의 온도", "riso", 24000, 72},
		{"forest", "안개 숲", "photo", 30000, 32},
		{"ink", "순환", "art", 26000, 1},
		{"lemon", "레몬 나무", "riso", 28000, 36},
	}
}

var catalogue = originalCatalogue()
var profiles = map[string]string{"seoyun": "한서윤", "daon": "이다온", "seoyeon": "김서연"}

func find(sku string) (product, bool) {
	for _, p := range catalogue {
		if p.SKU == sku {
			return p, true
		}
	}
	return product{}, false
}

type cartState struct {
	// Version protects basket edits, unit prices and delivery terms.
	// Missing terms in a legacy cart require a fresh review.
	Changed  uint32
	Version  uint32
	Items    map[string]int
	Delivery *deliveryTerms `json:",omitempty"`
	UnitKrw  unitPrices     `json:",omitempty"`
}
type order struct {
	UnitKrw                unitPrices
	Delivery               deliveryTerms
	Number, Account, Stage string
	At                     int64
	Amount                 int
	Items                  map[string]int
}
type comment struct {
	ID, Account, Body string
	At                int64
}
type post struct {
	ID, Account, Body, SKU, Photo string
	At                            int64
	Hearts                        map[string]bool
	Comments                      []comment
}
type activity struct {
	Sequence     uint32
	At           int64
	Kind, Detail string
}
type receipt struct{ Domain, Signature, Outcome, Subject string }

// Equality of retried commands must not require retaining deleted content.
func signature(raw string) string { return fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(raw))) }

type state struct {
	Schema                  int
	Version, Market, Social uint32
	Available               map[string]int
	Carts                   map[string]cartState
	Orders                  []order
	Posts                   []post
	Operations              map[string]receipt
	Events                  []activity
}

func seed(now int64) *state {
	d := &state{Schema: 3, Version: 1, Market: 1, Social: 1,
		Available: map[string]int{}, Carts: map[string]cartState{}, Operations: map[string]receipt{}}
	for _, p := range catalogue {
		d.Available[p.SKU] = p.Initial
	}
	for name := range profiles {
		d.Carts[name] = cartState{Version: 1, Changed: 1, Items: map[string]int{}}
	}
	// Initial editorial entries only. These do not manufacture activity, likes,
	// inventory movements, sales, requests or chart history.
	d.Posts = []post{
		{"p1", "seoyeon", "여름의 해안 프린트를 받았어요. 창가에 두니 바다 색이 더 맑아 보여요.", "coast", "none", now - 1680, map[string]bool{}, nil},
		{"p2", "seoyeon", "붉은 해 아래 여러 겹의 산이 보이네요. 종이에 찍힌 결이 정말 좋아요.", "sun", "none", now - 970, map[string]bool{}, nil},
		{"p3", "daon", "오후 빛이 닿는 자리에 블루 가든을 걸었어요.\n거실 분위기가 한결 산뜻해졌네요.", "blue", "room", now - 300, map[string]bool{}, nil},
	}
	return d
}

type server struct {
	delivery deliveryTerms
	mu       sync.Mutex
	file     string
	lock     *os.File
	keys     map[string]string
	store    *state
	traffic  [900]sample
	changes  chan struct{}
}

func token() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func open(path string) (*server, error) {
	file, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		file.Close()
		return nil, errors.New("data file already in use")
	}
	s := &server{delivery: originalDelivery(), file: path, lock: file, changes: make(chan struct{}), keys: map[string]string{"events": token()}}
	for account := range profiles {
		s.keys[account] = token()
	}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		err = s.commit(seed(time.Now().Unix()))
	} else if err == nil {
		d := new(state)
		if err = json.Unmarshal(data, d); err == nil {
			// Keep the historical fee policy. Staging this upgrade in memory
			// leaves a legacy file unchanged until the next successful commit.
			if d.Schema == 1 {
				for i := range d.Orders {
					d.Orders[i].Delivery = originalDelivery()
				}
				d.Schema = 2
			}
			if d.Schema == 2 {
				d.upgradePrices()
			}
			// Legacy receipt bodies must be redacted immediately.
			changed := false
			for key, item := range d.Operations {
				if strings.Contains(item.Signature, "/{") {
					item.Signature = signature(item.Signature)
					d.Operations[key] = item
					changed = true
				}
			}
			if err = d.valid(); err == nil {
				if changed {
					err = s.commit(d)
				} else {
					s.store = d
				}
			}
		}
	}
	if err != nil {
		s.close()
		return nil, err
	}
	return s, nil
}
func (s *server) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.lock != nil {
		s.lock.Close()
		s.lock = nil
	}
}
func (d *state) valid() error {
	bad := errors.New("inconsistent Folio data file")
	if d.Schema != 3 || d.Market < 1 || d.Social < 1 || d.Version < d.Market || d.Version < d.Social || d.Operations == nil || len(d.Available) != len(catalogue) {
		return bad
	}
	sold := map[string]int{}
	var previous uint32
	for _, o := range d.Orders {
		sequence := orderSequence(o.Number)
		if sequence <= previous || sequence > d.Version {
			return bad
		}
		previous = sequence
		if o.Stage != "ordered" && o.Stage != "cancelled" && o.Stage != "printing" && o.Stage != "shipped" {
			return bad
		}
		if profiles[o.Account] == "" || len(o.Items) == 0 || !o.Delivery.valid() || !o.UnitKrw.valid(o.Items) {
			return bad
		}
		for sku, n := range o.Items {
			if _, ok := find(sku); !ok || n < 1 || n > 10 {
				return bad
			}
			if o.Stage != "cancelled" {
				sold[sku] += n
			}
		}
		if o.Amount != o.UnitKrw.total(o.Items, o.Delivery) {
			return bad
		}
	}
	for _, p := range catalogue {
		if n, ok := d.Available[p.SKU]; !ok || n < 0 || p.Initial != n+sold[p.SKU] {
			return bad
		}
	}
	for a := range profiles {
		c := d.Carts[a]
		if c.Items == nil || c.Version == 0 || c.Changed > d.Version ||
			(c.Delivery != nil && !c.Delivery.valid()) || (c.UnitKrw != nil && !c.UnitKrw.valid(c.Items)) {
			return bad
		}
		for sku, n := range c.Items {
			if _, ok := find(sku); !ok || n < 1 || n > 10 {
				return bad
			}
		}
	}
	for _, p := range d.Posts {
		if profiles[p.Account] == "" || p.Hearts == nil {
			return bad
		}
	}
	return nil
}

// Bound the service to one writer. Work on an isolated copy under mu. Publish
// only after the entire transaction (including the replay key) is on disk.
func (s *server) draft() *state {
	d := *s.store
	d.Version++
	d.Available = clone(s.store.Available)
	d.Carts = clone(s.store.Carts)
	d.Orders = slices.Clone(s.store.Orders)
	d.Posts = slices.Clone(s.store.Posts)
	d.Operations = clone(s.store.Operations)
	d.Events = slices.Clone(s.store.Events)
	return &d
}
func clone[V any](m map[string]V) map[string]V {
	n := make(map[string]V, len(m))
	for k, v := range m {
		n[k] = v
	}
	return n
}
func (s *server) commit(d *state) error {
	if err := d.valid(); err != nil {
		return err
	}
	if err := replaceDocument(s.file, d); err != nil {
		return err
	}
	s.store = d
	close(s.changes)
	s.changes = make(chan struct{})
	return nil
}

func replaceDocument(path string, d any) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".folio-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if err = json.NewEncoder(file).Encode(d); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}
func (d *state) record(at int64, kind, detail string) {
	d.Events = append(d.Events, activity{d.Version, at, kind, detail})
	// Keep the newest five for the recent list and every event in the longest
	// live window. The store itself is independent of this activity history.
	n := 0
	for n < len(d.Events)-5 && d.Events[n].At < at-900 {
		n++
	}
	d.Events = d.Events[n:]
}
func (d *state) marketVersion(a string) uint32 {
	return max(d.Market, d.Carts[a].Changed)
}
func (d *state) versions() object {
	notice := object{"social": d.Social, "pulse": d.Version}
	for actor := range profiles {
		notice["market."+actor] = d.marketVersion(actor)
	}
	return notice
}
func (s *server) summary(a, domain, ref string, r receipt) object {
	d := s.store
	var out object
	if domain == "market" {
		out = d.market(a, r)
		out["delivery"] = s.delivery
	} else {
		out = d.social(a)
	}
	out["reference"] = ref
	out["nextReference"] = token()
	out["outcome"] = r.Outcome
	out["subject"] = r.Subject
	return out
}
func number(prefix string, n uint32) string { return fmt.Sprintf("%s%06d", prefix, n) }
