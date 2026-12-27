package main

type sample struct {
	At           int64 `json:"at"`
	Requests     int   `json:"requests"`
	Orders       int   `json:"orders"`
	Amount       int   `json:"amountKrw"`
	Interactions int   `json:"interactions"`
}

// Time advances at most once per second. Committed business changes advance
// immediately, even within that second. Reading the chart cannot recursively
// publish another change. Calendar ticks alone do not rewrite the database.
func (s *domain) pulseVersion() uint32 {
	return s.db.Version + uint32(s.asOf-s.db.CreatedAt)
}

func (s *domain) observe(now int64) {
	p := &s.traffic[now%int64(len(s.traffic))]
	if p.At != now {
		*p = sample{At: now}
	}
	p.Requests++
}

func (s *domain) live(now, minutes int64) domainRow {
	var samples [60]sample
	from := now - 60*minutes + 1
	for i := range samples {
		samples[i].At = from + int64(i)*minutes
	}
	bucket := func(at int64) *sample {
		if at < from || at > now {
			return nil
		}
		return &samples[(at-from)/minutes]
	}
	for _, p := range s.traffic {
		if b := bucket(p.At); b != nil {
			b.Requests += p.Requests
		}
	}
	d := s.db
	for _, o := range d.Orders {
		if b := bucket(o.At); b != nil && o.Stage != "cancelled" {
			b.Orders++
			b.Amount += o.Amount
		}
	}
	recent, sales := []domainRow{}, []domainRow{}
	for i := len(d.Events) - 1; i >= 0; i-- {
		e := d.Events[i]
		if len(recent) < 5 {
			recent = append(recent, domainRow{"eventNumber": e.Sequence, "kind": e.Kind, "at": e.At, "detail": e.Detail})
		}
		if b := bucket(e.At); b != nil {
			switch e.Kind {
			case "publish", "comment", "like", "delete":
				b.Interactions++
			}
		}
	}
	for _, p := range catalogue {
		sales = append(sales, domainRow{"sku": p.SKU, "title": p.Title, "unitKrw": p.Price, "sold": p.Initial - d.Available[p.SKU], "available": d.Available[p.SKU]})
	}
	return domainRow{"revision": s.pulseVersion(), "minutes": minutes, "asOf": now, "samples": samples, "sales": sales, "recent": recent}
}
