package main

type sample struct {
	At           int64 `json:"at"`
	Requests     int   `json:"requests"`
	Orders       int   `json:"orders"`
	Amount       int   `json:"amountKrw"`
	Interactions int   `json:"interactions"`
}

func (s *server) observe(now int64) {
	p := &s.traffic[now%int64(len(s.traffic))]
	if p.At != now {
		*p = sample{At: now}
	}
	p.Requests++
}
func (s *server) live(now, minutes int64) object {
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
	d := s.store
	for _, o := range d.Orders {
		if b := bucket(o.At); b != nil && o.Stage != "cancelled" {
			b.Orders++
			b.Amount += o.Amount
		}
	}
	recent, sales := []object{}, []object{}
	for i := len(d.Events) - 1; i >= 0; i-- {
		e := d.Events[i]
		if len(recent) < 5 {
			recent = append(recent, object{"eventNumber": e.Sequence, "kind": e.Kind, "at": e.At, "detail": e.Detail})
		}
		if b := bucket(e.At); b != nil {
			switch e.Kind {
			case "publish", "comment", "like", "delete":
				b.Interactions++
			}
		}
	}
	for _, p := range catalogue {
		sales = append(sales, object{"sku": p.SKU, "title": p.Title, "unitKrw": p.Price, "sold": p.Initial - d.Available[p.SKU], "available": d.Available[p.SKU]})
	}
	return object{"revision": d.Version, "minutes": minutes, "asOf": now, "samples": samples, "sales": sales, "recent": recent}
}
