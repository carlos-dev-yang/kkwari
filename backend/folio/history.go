package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
)

const orderPageSize = 30

// F plus the commit sequence, padded to a minimum of six digits. Lexical
// ordering and second-resolution timestamps do not identify page boundaries.
func orderSequence(id string) uint32 {
	raw, ok := strings.CutPrefix(id, "F")
	n, err := strconv.ParseUint(raw, 10, 32)
	if !ok || err != nil || id != number("F", uint32(n)) {
		return 0
	}
	return uint32(n)
}

func orderCursor(snapshot, last string, remaining int) string {
	return fmt.Sprintf("%s_%s_%d", snapshot, last, remaining)
}

func validOrderCursor(raw string) bool {
	if !id.MatchString(raw) {
		return false
	}
	snapshot, tail, _ := strings.Cut(raw, "_")
	last, left, _ := strings.Cut(tail, "_")
	_, err := hex.DecodeString(snapshot)
	n, countErr := strconv.ParseUint(left, 10, 32)
	return len(snapshot) == 32 && err == nil && strings.ToLower(snapshot) == snapshot &&
		orderSequence(last) != 0 && countErr == nil && n > 0 && left[0] != '0'
}

// Called under the same lock as commit. Order details are immutable except
// for stage. Bind the page to *this account's* ordered IDs and stages, not
// its cart version, the other customers' orders, or the activity window.
// The digest identifies a range. It never grants access to it.
func (d *state) history(account, query string) (object, string) {
	cursor := "first"
	if query != "" {
		raw, ok := strings.CutPrefix(query, "cursor=")
		if !ok || !validOrderCursor(raw) {
			return nil, invalid
		}
		cursor = raw
	}
	hash := sha256.New()
	fmt.Fprintln(hash, account)
	total := 0
	for _, o := range d.Orders {
		if o.Account == account {
			fmt.Fprintln(hash, o.Number, o.Stage)
			total++
		}
	}
	snapshot := hex.EncodeToString(hash.Sum(nil)[:16])
	entries := make([]object, 0, orderPageSize)
	remaining, reading := total, cursor == "first"
	var last string
	for i := len(d.Orders) - 1; i >= 0; i-- {
		o := d.Orders[i]
		if o.Account != account {
			continue
		}
		if !reading {
			remaining--
			reading = remaining > 0 && (total-remaining)%orderPageSize == 0 &&
				cursor == orderCursor(snapshot, o.Number, remaining)
			continue
		}
		entries = append(entries, o.sale())
		last = o.Number
		if len(entries) == orderPageSize {
			break
		}
	}
	if !reading {
		return nil, conflict
	}
	result := object{"cursor": cursor, "rangeId": snapshot, "remaining": remaining, "entries": entries}
	if left := remaining - len(entries); left > 0 {
		result["nextCursor"] = orderCursor(snapshot, last, left)
	}
	return result, ""
}
