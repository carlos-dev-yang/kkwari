package main

var ballot = [3]string{"blue", "coast", "sun"}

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

type galleryTurn struct {
	Turn uint32
	Next string
}

type galleryState struct {
	Revision, Round uint32
	Open            bool
	Deadline        int64
	Remaining       int
	Votes           map[string]string
	Turns           map[string]galleryTurn
}

func (g galleryState) valid(version uint32) bool {
	if g.Round == 0 || g.Round > g.Revision || g.Revision > version || g.Votes == nil || len(g.Turns) != len(profiles) ||
		g.Deadline < 0 || g.Remaining < 0 || g.Remaining > 600 || (g.Open && g.Deadline > 0) != (g.Remaining > 0) {
		return false
	}
	for a := range profiles {
		turn := g.Turns[a]
		if turn.Turn < g.Round || turn.Turn > g.Revision || turn.Next == "read" || !domainID.MatchString(turn.Next) {
			return false
		}
	}
	for a, choice := range g.Votes {
		if !allowed(a, "gallery.cast") || !onBallot(choice) {
			return false
		}
	}
	return true
}

func onBallot(sku string) bool {
	for _, work := range ballot {
		if work == sku {
			return true
		}
	}
	return false
}

// A recovered packet is a historical result. Check its own vote totals and
// turn, not the current vote map, which may belong to another round.
func (p galleryPacket) validReceipt(current galleryState, ref, kind string) bool {
	if p.Reference != ref || p.Outcome != kind || p.NextReference == ref || p.NextReference == "read" || !domainID.MatchString(p.NextReference) ||
		p.Revision > current.Revision || p.Turn != p.Revision || p.Round < 1 || p.Round > p.Turn || p.Round > current.Round ||
		p.Remaining < 0 || p.Remaining > 600 || (p.Timed && p.Open) != (p.Remaining > 0) {
		return false
	}
	eligible := 0
	for actor := range profiles {
		if allowed(actor, "gallery.cast") {
			eligible++
		}
	}
	total, own := 0, 0
	for i, work := range p.Works {
		if work.SKU != ballot[i] || work.Title == "" || work.Votes < 0 || work.Votes > eligible {
			return false
		}
		total += work.Votes
		if work.SKU == p.Choice {
			own = work.Votes
		}
	}
	if total > eligible || kind != "cast" && p.Choice != "none" {
		return false
	}
	switch kind {
	case "cast":
		return p.Open && own > 0
	case "timer":
		return p.Open && p.Remaining >= 5
	case "finish":
		return !p.Open
	case "next":
		return p.Open && !p.Timed && total == 0 && p.Round > 1
	default:
		return false
	}
}

// One voter moving their vote does not invalidate another's permission. A
// control action (timer, finish or next) invalidates everybody's old turn.
func (g *galleryState) rotate(actor string) {
	g.Turns[actor] = galleryTurn{Turn: g.Revision, Next: randomID()}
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
	for i, sku := range ballot {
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

func (g *galleryState) due(now int64) bool {
	return g.Open && g.Deadline > 0 && g.Deadline-now < int64(g.Remaining)
}

func (g *galleryState) advance(now int64) {
	g.Revision++
	g.Remaining = int(max(0, g.Deadline-now))
	if g.Remaining == 0 {
		g.Open = false
		g.rotateAll()
	}
}

func (s *clubState) cast(a, kind string, c clubInput, now int64) (*galleryPacket, string) {
	d := &s.Gallery
	d.Revision++
	key := d.Turns[a]
	if key.Turn != c.Turn || key.Next != c.Reference || d.Round != c.Round || d.Open == (kind == "next") {
		return nil, conflict
	}
	switch kind {
	case "cast":
		if !onBallot(c.SKU) || d.Votes[a] == c.SKU {
			return nil, invalid
		}
		d.Votes[a] = c.SKU
		d.rotate(a)
	case "timer":
		if d.Deadline != 0 || c.Seconds < 5 || c.Seconds > 600 {
			return nil, invalid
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
		return nil, invalid
	}
	p := d.packet(a, c.Reference, kind)
	return &p, ""
}
