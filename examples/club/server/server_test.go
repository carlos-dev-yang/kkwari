package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

type clubTest struct {
	app    *clubServer
	url    string
	client *http.Client
	codes  map[string]string
}

type credentials struct {
	cookie *http.Cookie
	id     string
}

func serveTest(t *testing.T) *clubTest {
	t.Helper()
	d, err := openDomain(filepath.Join(t.TempDir(), "club.json"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.close)
	srv := httptest.NewUnstartedServer(nil)
	app := newClub(srv.Listener.Addr().String(), d, nil)
	srv.Config.Handler = app
	srv.Start()
	t.Cleanup(srv.Close)
	t.Cleanup(app.stop)
	client := srv.Client()
	client.Timeout = 7 * time.Second
	return &clubTest{app: app, url: srv.URL, client: client, codes: app.codes}
}

func (c *clubTest) request(path, body string, auth credentials) *http.Request {
	method := "GET"
	if body != "" {
		method = "POST"
	}
	r, err := http.NewRequest(method, c.url+path, strings.NewReader(body))
	if err != nil {
		panic(err)
	}
	if body != "" {
		r.Header.Set("Origin", c.url)
		r.Header.Set("Content-Type", "application/json")
	}
	if auth.cookie != nil {
		r.AddCookie(auth.cookie)
	}
	if auth.id != "" {
		r.Header.Set("X-Kkwari-Session", auth.id)
	}
	return r
}

func (c *clubTest) send(t *testing.T, r *http.Request, status int) (http.Header, []byte) {
	t.Helper()
	response, err := c.client.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != status {
		t.Fatalf("%s %s got HTTP %d, expected %d, body %.180s", r.Method, r.URL.Path, response.StatusCode, status, body)
	}
	if response.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("API result can be cached")
	}
	if r.URL.Path == "/api/logout" && len(response.Header.Values("Set-Cookie")) != 0 {
		t.Error("a logout reply must not write cookies")
	}
	for _, code := range c.codes {
		if bytes.Contains(body, []byte(code)) {
			t.Fatal("launch code exposed")
		}
	}
	for _, cookie := range r.Cookies() {
		if bytes.Contains(body, []byte(cookie.Value)) {
			t.Fatal("cookie exposed")
		}
	}
	return response.Header, body
}

func (c *clubTest) login(t *testing.T, name string, previous credentials) credentials {
	t.Helper()
	body := fmt.Sprintf(`{"name":%q,"password":%q}`, name, c.codes[name])
	header, b := c.send(t, c.request("/api/login", body, previous), 200)
	if strings.TrimSpace(string(b)) != fmt.Sprintf(`{"actor":%q}`, name) {
		t.Fatal("login must return actor only")
	}
	cookies := (&http.Response{Header: header}).Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].Path != "/api" || len(cookies[0].Value) < 32 || cookies[0].MaxAge != 8*3600 {
		t.Fatal("expected one eight-hour opaque API cookie with HttpOnly + SameSite=Strict")
	}
	a := credentials{cookie: cookies[0]}
	_, b = c.send(t, c.request("/api/me", "", a), 200)
	me := parseObject(b)
	if len(me) != 2 || me.text("actor") != name || me.text("id") == "" {
		t.Fatal("me must return actor and binding ID only")
	}
	_, b = c.send(t, c.request("/api/session", "", a), 200)
	var session struct {
		Protocol, ID, Actor string
		Permissions         map[string][]string
	}
	if json.Unmarshal(b, &session) != nil || len(parseObject(b)) != 4 || session.Protocol != "kkwari.session/1" || session.Actor != name ||
		len(session.ID) < 16 || session.ID == a.cookie.Value || session.ID != me.text("id") {
		t.Fatal("missing distinct session binding")
	}
	role := "voter"
	if name == "curator" {
		role = "curator"
	}
	want := map[string][]string{"market": {"customer"}, "pulse": {"observer"}, "social": {"member"}, "gallery": {"audience", role}}
	if !reflect.DeepEqual(session.Permissions, want) {
		t.Errorf("wrong permissions for %s", name)
	}
	a.id = session.ID
	return a
}

func TestSessionBoundary(t *testing.T) {
	c := serveTest(t)
	for _, endpoint := range []string{"/api/session", "/api/me", "/api/socket", "/api/events"} {
		r := c.request(endpoint, "", credentials{})
		r.Header.Set("Origin", c.url)
		c.send(t, r, 401)
	}
	bad := `{"name":"mina","password":"bad"}`
	good := strings.Replace(bad, "bad", c.app.codes["mina"], 1)
	c.send(t, c.request("/api/login", bad, credentials{}), 401)
	for _, body := range []string{good + "{}", strings.Replace(good, "name", "Name", 1), strings.Replace(good, `"mina"`, `"jun","name":"mina"`, 1),
		strings.Replace(good, "}", `,"permissions":{}}`, 1), `{"name":"mina","password":false}`, `null`} {
		c.send(t, c.request("/api/login", body, credentials{}), 400)
	}
	for _, origin := range []string{"", "https://attacker.invalid", "null"} {
		r := c.request("/api/login", good, credentials{})
		if origin == "" {
			r.Header.Del("Origin")
		} else {
			r.Header.Set("Origin", origin)
		}
		c.send(t, r, 403)
	}
	r := c.request("/api/login", good, credentials{})
	r.Header.Set("Content-Type", "text/plain")
	c.send(t, r, 415)
	r = c.request("/api/login", good, credentials{})
	r.Host = "localhost.invalid"
	c.send(t, r, 403)
	r = c.request("/api/login", good, credentials{})
	r.Header.Add("Origin", c.url)
	c.send(t, r, 403)

	a := c.login(t, "mina", credentials{})
	other := c.login(t, "mina", credentials{})
	c.login(t, "curator", credentials{})
	if a.id == other.id || a.cookie.Value == other.cookie.Value {
		t.Fatal("independent sessions shared credentials")
	}
	read := `{"action":"market.read","input":{}}`
	c.send(t, c.request("/api/effects", read, credentials{id: a.id}), 401)
	c.send(t, c.request("/api/logout", "{}", credentials{id: a.id}), 401)
	for _, badAuth := range []credentials{{cookie: a.cookie, id: other.id}, {cookie: a.cookie}, {cookie: a.cookie, id: a.cookie.Value}} {
		c.send(t, c.request("/api/effects", read, badAuth), 403)
		c.send(t, c.request("/api/events", "", badAuth), 403)
		c.send(t, c.request("/api/logout", "{}", badAuth), 403)
	}
	r = c.request("/api/logout", "{}", a)
	r.Header.Add("X-Kkwari-Session", a.id)
	c.send(t, r, 403)
	r = c.request("/api/logout", "{}", a)
	r.AddCookie(other.cookie)
	c.send(t, r, 401)
	r = c.request("/api/effects", read, a)
	r.Header.Add("X-Kkwari-Session", a.id)
	c.send(t, r, 403)
	r = c.request("/api/effects", read, a)
	r.AddCookie(other.cookie)
	c.send(t, r, 401)
	r = c.request("/api/effects", read, a)
	r.Header.Del("Origin")
	c.send(t, r, 403)
	c.send(t, c.request("/api/effects", strings.Repeat(" ", maxMessage+1), a), 413)
	c.send(t, c.request("/api/effects", read, a), 200)
	b := c.login(t, "jun", a)
	if a.id == b.id || a.cookie.Value == b.cookie.Value {
		t.Fatal("login did not rotate session")
	}
	c.send(t, c.request("/api/effects", read, a), 401)
	c.send(t, c.request("/api/logout", `{"actor":"jun"}`, b), 400)
	r = c.request("/api/logout", "{}", b)
	r.Header.Del("Origin")
	c.send(t, r, 403)
	c.send(t, c.request("/api/logout", "{}", b), 204)
	c.send(t, c.request("/api/logout", "{}", b), 401)
	c.send(t, c.request("/api/me", "", b), 401)
	c.send(t, c.request("/api/session", "", b), 401)
	c.send(t, c.request("/api/effects", read, b), 401)
	c.send(t, c.request("/api/effects", read, other), 200)
}

func TestLogoutBodyAcrossSessionRotation(t *testing.T) {
	c := serveTest(t)
	old := c.login(t, "mina", credentials{})
	complete := pendingRevokedPost(t, c, old, "/api/logout", "{}")
	fresh := c.login(t, "mina", old)
	complete()
	c.send(t, c.request("/api/me", "", old), 401)
	c.send(t, c.request("/api/me", "", fresh), 200)
	c.effect(t, fresh, "market.read", "{}", 200, "")
}

func TestDelayedLogoutResponse(t *testing.T) {
	for _, name := range []string{"mina", "curator"} {
		t.Run(name, func(t *testing.T) {
			c := serveTest(t)
			previous := c.login(t, "mina", credentials{})
			logout := c.request("/api/logout", "{}", previous)
			late, _ := c.send(t, logout, 204)
			c.send(t, c.request("/api/session", "", previous), 401)

			// The other tab logs in before the browser receives the 204.
			current := c.login(t, name, credentials{cookie: previous.cookie})
			if current.id == previous.id || current.cookie.Value == previous.cookie.Value {
				t.Fatal("replacement reused the old binding")
			}
			jar, err := cookiejar.New(nil)
			if err != nil {
				t.Fatal(err)
			}
			jar.SetCookies(logout.URL, []*http.Cookie{current.cookie})
			jar.SetCookies(logout.URL, (&http.Response{Header: late}).Cookies())
			got := jar.Cookies(logout.URL)
			if len(got) != 1 || got[0].Value != current.cookie.Value || len(late.Values("Set-Cookie")) != 0 {
				t.Fatal("late logout changed the newer session cookie")
			}
			c.send(t, c.request("/api/me", "", current), 200)
		})
	}
}

func TestStaleLogoutRetry(t *testing.T) {
	for _, name := range []string{"mina", "curator"} {
		t.Run(name, func(t *testing.T) {
			c := serveTest(t)
			previous := c.login(t, "mina", credentials{})
			c.send(t, c.request("/api/logout", "{}", previous), 204)
			current := c.login(t, name, credentials{cookie: previous.cookie})
			socket, _ := c.openSocket(t, current)
			events, _ := c.subscribe(t, current)
			// Retrying after a lost response sends the new cookie automatically
			// but must still identify the session the user meant to close.
			retry := credentials{cookie: current.cookie, id: previous.id}
			c.send(t, c.request("/api/logout", "{}", retry), 403)
			c.send(t, c.request("/api/logout", "{}", previous), 401)
			c.effect(t, current, "market.read", "{}", 200, "")
			socketEffect(t, socket, 1, "gallery.read", "{}", "")
			c.send(t, c.request("/api/logout", "{}", current), 204)
			for {
				end := events.next(t)
				if end.Type == "change" && end.Module == "pulse" {
					continue
				}
				if end.Type != "end" || end.Code != "FORBIDDEN" {
					t.Fatal("new logout did not revoke SSE")
				}
				break
			}
			if end := readWS(t, socket); end.Type != "end" || end.Code != "FORBIDDEN" {
				t.Fatal("new logout did not revoke WS")
			}
		})
	}
}
