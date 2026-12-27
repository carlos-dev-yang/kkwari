package main

import (
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

const maxMessage = 16 << 10

var requestID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

type envelope map[string]json.RawMessage

// encoding/json silently substitutes a replacement rune for an unpaired
// surrogate. Preserve actual replacement runes, but reject broken escapes.
func validStrings(data []byte) bool {
	if !utf8.Valid(data) {
		return false
	}
	for i := 0; i < len(data); i++ {
		if data[i] != '\\' {
			continue
		}
		i++
		if data[i] != 'u' {
			continue
		} // json.Valid already checked escape syntax
		n, _ := strconv.ParseUint(string(data[i+1:i+5]), 16, 16)
		i += 4
		if n < 0xd800 || n > 0xdfff {
			continue
		}
		if n > 0xdbff || i+6 >= len(data) || data[i+1] != '\\' || data[i+2] != 'u' {
			return false
		}
		low, _ := strconv.ParseUint(string(data[i+3:i+7]), 16, 16)
		if low < 0xdc00 || low > 0xdfff {
			return false
		}
		i += 6
	}
	return true
}

// Decode object keys before comparing them, so "\u0061ction" and "action"
// cannot occur together. Keep values raw until the receiving layer checks types.
func parseObject(data []byte) envelope {
	if len(data) > maxMessage || !json.Valid(data) || !validStrings(data) {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if first, _ := dec.Token(); first != json.Delim('{') {
		return nil
	}
	result := envelope{}
	for dec.More() {
		token, err := dec.Token()
		key, ok := token.(string)
		if err != nil || !ok || result[key] != nil {
			return nil
		}
		var raw json.RawMessage
		if dec.Decode(&raw) != nil {
			return nil
		}
		result[key] = raw
	}
	return result
}

func (o envelope) text(key string) string {
	var value string
	if json.Unmarshal(o[key], &value) != nil {
		return ""
	}
	return value
}

type effectRequest struct {
	id, action string
	input      json.RawMessage
}

func parseEffect(data []byte, ws bool) (effectRequest, bool) {
	obj := parseObject(data)
	req := effectRequest{action: obj.text("action"), input: obj["input"]}
	if ws {
		req.id = obj.text("id")
		if len(obj) != 4 || obj.text("type") != "request" || !requestID.MatchString(req.id) {
			return req, false
		}
	} else if len(obj) != 2 {
		return req, false
	}
	fields := parseObject(req.input)
	if req.action == "" || fields == nil {
		return req, false
	}
	// Every effect in this application takes a flat record. Domain validation
	// checks field names, required values, types and ranges for each action.
	for _, raw := range fields {
		switch raw[0] {
		case '{', '[', 'n':
			return req, false
		}
	}
	return req, true
}

func oneHeader(r *http.Request, name string) string {
	if values := r.Header.Values(name); len(values) == 1 {
		return values[0]
	}
	return ""
}

func readBody(w http.ResponseWriter, r *http.Request) []byte {
	media, params, err := mime.ParseMediaType(oneHeader(r, "Content-Type"))
	if err != nil || media != "application/json" || len(r.Header.Values("Content-Encoding")) != 0 ||
		len(params) > 0 && (len(params) != 1 || !strings.EqualFold(params["charset"], "utf-8")) {
		failHTTP(w, 415)
		return nil
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxMessage))
	if _, tooLarge := err.(*http.MaxBytesError); tooLarge {
		failHTTP(w, 413)
		return nil
	}
	if err != nil || len(data) == 0 {
		failHTTP(w, 400)
		return nil
	}
	return data
}

func sendJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func failHTTP(w http.ResponseWriter, status int) {
	code := "INVALID_INPUT"
	switch status {
	case 401, 403:
		code = "FORBIDDEN"
	case 404:
		code = "NOT_FOUND"
	case 503:
		code = "UNAVAILABLE"
	}
	sendJSON(w, status, map[string]string{"kind": "failure", "code": code})
}
