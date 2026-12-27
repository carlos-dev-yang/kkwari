# Print Club loopback server checks

Run `go test -race ./...` in this directory. The tests start their own
short-lived loopback services and use disposable data. No running app, Node or
browser is needed.

- Expect one startup record with a loopback URL and separate, random launch
  codes for mina, jun and curator. No application response may include a code,
  cookie value or private file. Only the exact UI and browser build assets are
  public. Reject aliases, links, unknown paths and hosts.
- Require a same-origin JSON login. The opaque HttpOnly cookie binds a separate
  session ID. A missing cookie, another login's ID, a repeated header or a
  changed Origin cannot authorize a write. A replacement login and logout both
  revoke every tab using the old cookie, including both open streams. A login
  with a different cookie stays valid. Do not accept any more writes under a
  revoked identity, including requests whose bodies were still in flight.
- Login sets an eight-hour cookie. GET `/api/me` returns only the actor and
  the non-bearer ID from `/api/session`. POST `/api/logout` requires that
  ID exactly once in `X-Kkwari-Session` and an empty JSON object. Expect 401
  without a live cookie and 403 for a missing, duplicate or mismatched ID.
  Revoke the matching session on 204. No logout reply may set a cookie.
  Applying the reply late or retrying from a previous tab must leave the next
  login intact, including when the actor name has not changed.
- All actors can shop, post, view activity and see the poll. Only mina and jun
  vote. Only the curator can control the poll. Do not accept caller-supplied
  accounts, permissions, paths or local controller commands. Reject duplicate
  keys, invalid types, oversized frames and extra JSON without a mutation.
- Expect WebSocket ready revisions for market and gallery after hello, SSE ready
  revisions for social and pulse. Deliver only monotonic change hints, ping
  within five seconds and replay current revisions on reconnect. Closing a
  subscriber must not stall other clients or leave a writer running.
- With a connection waiting for its very first header, an active HTTP upload
  and an SSE subscriber, shutdown must complete within three seconds. Deliver
  the SSE end event and reject the upload that finishes after revocation. On
  restart the acknowledged cart update must still exist and the order must
  be absent. Run `go test -race -run '^TestShutdownWithPreconnect$' -v`.
- A market adjustment for one blue print followed by an order for 31,000 KRW
  saves once. A forged total fails. A confirmed vote counts once and is private
  to its actor. Status lookups after connection loss use the same reference.
  HTTP may recover a poll write but cannot submit it. A WS request ID correlates
  a single response and is independent of the storage reference in the input.
