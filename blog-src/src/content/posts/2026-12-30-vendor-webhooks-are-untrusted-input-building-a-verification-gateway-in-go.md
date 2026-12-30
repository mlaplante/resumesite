---
title: "Vendor Webhooks Are Untrusted Input: Building a Verification Gateway in Go"
date: 2026-12-30
category: "thought-leadership"
tags: ["webhooks", "golang", "application-security", "hmac", "idempotency", "detection-engineering"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "A webhook endpoint is a public URL that accepts POST requests from the internet and changes state in your systems. It marks invoices paid, triggers..."
---

A webhook endpoint is a public URL that accepts POST requests from the internet and changes state in your systems. It marks invoices paid, triggers deployments, and disables user accounts. If any other endpoint did that without authentication, it would be a critical finding. Because the traffic comes from a "trusted vendor," webhook handlers often get a pass.

The usual failure looks like this:

```go
func handlePayment(w http.ResponseWriter, r *http.Request) {
	var evt PaymentEvent
	json.NewDecoder(r.Body).Decode(&evt)
	markInvoicePaid(evt.InvoiceID) // says who?
	w.WriteHeader(http.StatusOK)
}
```

Anyone who learns the URL can mark an invoice as paid. Even if you add a signature check, a captured request can be replayed, and an ordinary vendor retry can run the side effect twice.

The fix is a small gateway that every inbound webhook must pass through. It verifies the sender, rejects stale requests, deduplicates events, stores them durably, and only then acknowledges them.

## Three Controls, Three Different Problems

These controls are often treated as interchangeable, but each covers a gap the others leave open.

| Control | Stops | Does not stop |
|---|---|---|
| HMAC signature | Forged or modified payloads | Replay of a valid request |
| Signed timestamp | Replay outside the tolerance window | Replay inside the window |
| Idempotency key | Duplicate processing | Forgery |

The request flow is:

```plaintext
vendor -> size limit -> verify HMAC -> check timestamp -> insert into inbox -> 200 OK
                                                                |
                                                                v
                                                     worker -> business logic
```

The gateway contains no business logic. That keeps the internet-facing component small and easy to review, and it keeps responses fast. Slack expects an Events API response within 3 seconds, and GitHub ends the connection after 10.

## Know What Each Vendor Actually Signs

"HMAC-SHA256" is where the similarity between vendors ends.

| Vendor | Signature header | Signed content | Signed timestamp |
|---|---|---|---|
| Stripe | `Stripe-Signature` | `timestamp.body` | Yes |
| Slack | `X-Slack-Signature` | `v0:timestamp:body` | Yes |
| GitHub | `X-Hub-Signature-256` | `body` | No |

The GitHub row has an important consequence. `X-GitHub-Delivery` and `X-GitHub-Event` are headers, and **the signature does not cover them**. Someone holding a captured request can change the delivery ID and still present a valid signature. If you deduplicate only on that ID, you have no real replay protection.

The rule I recommend: **never base a security decision on a field the signature doesn't cover.**

## The Verifier

Start with a small interface and shared helpers. The examples target Go 1.22 or later.

```go
package webhook

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
)

var (
	ErrMalformed    = errors.New("malformed")
	ErrBadSignature = errors.New("bad_signature")
	ErrStale        = errors.New("stale")
)

type Verified struct {
	EventID   string // must be derived from signed bytes
	EventType string // routing hint; may be unsigned for some vendors
}

type Verifier interface {
	Verify(h http.Header, body []byte, now time.Time) (Verified, error)
}

// matchesAny supports rotation: several active secrets, several signatures.
func matchesAny(secrets [][]byte, signed []byte, candidates [][]byte) bool {
	matched := false
	for _, secret := range secrets {
		mac := hmac.New(sha256.New, secret)
		mac.Write(signed)
		want := mac.Sum(nil)
		for _, got := range candidates {
			if hmac.Equal(want, got) {
				matched = true
			}
		}
	}
	return matched
}

func loadSecrets(raw []string) ([][]byte, error) {
	if len(raw) == 0 {
		return nil, errors.New("no webhook secrets configured")
	}
	out := make([][]byte, 0, len(raw))
	for _, s := range raw {
		if len(s) < 16 {
			return nil, errors.New("webhook secret missing or too short")
		}
		out = append(out, []byte(s))
	}
	return out, nil
}
```

Two details matter here:

- **`hmac.Equal` compares in constant time.** Using `==` or `bytes.Equal` can leak timing information.
- **Empty secrets fail at startup.** Go will happily compute an HMAC with an empty key, and so will an attacker. A missing environment variable should stop the service, not disable authentication.

### A Timestamped Scheme: Stripe

```go
type Stripe struct {
	secrets   [][]byte
	tolerance time.Duration
}

func NewStripe(tolerance time.Duration, secrets ...string) (*Stripe, error) {
	s, err := loadSecrets(secrets)
	if err != nil {
		return nil, err
	}
	return &Stripe{secrets: s, tolerance: tolerance}, nil
}

func (v *Stripe) Verify(h http.Header, body []byte, now time.Time) (Verified, error) {
	const maxSignatures = 5
	var ts string
	var sigs [][]byte

	for _, part := range strings.Split(h.Get("Stripe-Signature"), ",") {
		key, val, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok {
			continue
		}
		switch key {
		case "t":
			ts = val
		case "v1":
			if b, err := hex.DecodeString(val); err == nil && len(sigs) < maxSignatures {
				sigs = append(sigs, b)
			}
		}
	}

	unix, err := strconv.ParseInt(ts, 10, 64)
	if err != nil || len(sigs) == 0 {
		return Verified{}, ErrMalformed
	}

	signed := make([]byte, 0, len(ts)+1+len(body))
	signed = append(signed, ts...)
	signed = append(signed, '.')
	signed = append(signed, body...)

	if !matchesAny(v.secrets, signed, sigs) {
		return Verified{}, ErrBadSignature
	}

	// Checked after the signature, so "stale" means "authentic but old."
	age := now.Sub(time.Unix(unix, 0))
	if age > v.tolerance || age < -v.tolerance {
		return Verified{}, ErrStale
	}

	var env struct {
		ID   string `json:"id"`
		Type string `json:"type"`
	}
	if err := json.Unmarshal(body, &env); err != nil || env.ID == "" {
		return Verified{}, ErrMalformed
	}
	return Verified{EventID: env.ID, EventType: env.Type}, nil
}
```

The order of checks is deliberate. If you test the timestamp first, any scanner can generate "stale" events with a made-up header. When you check the signature first, a stale result means somebody presented a genuinely signed request too late. That points to a replay, a delivery delay, or clock drift, and all three deserve attention.

A five-minute tolerance is a common starting point. Stripe creates a new timestamp and signature for each retry, so a tight window doesn't break legitimate redelivery.

### A Body-Only Scheme: GitHub

With no signed timestamp, the body digest becomes the replay key:

```go
type GitHub struct {
	secrets [][]byte
}

func NewGitHub(secrets ...string) (*GitHub, error) {
	s, err := loadSecrets(secrets)
	if err != nil {
		return nil, err
	}
	return &GitHub{secrets: s}, nil
}

func (v *GitHub) Verify(h http.Header, body []byte, _ time.Time) (Verified, error) {
	hexSig, ok := strings.CutPrefix(h.Get("X-Hub-Signature-256"), "sha256=")
	if !ok {
		return Verified{}, ErrMalformed
	}
	sig, err := hex.DecodeString(hexSig)
	if err != nil {
		return Verified{}, ErrMalformed
	}
	if !matchesAny(v.secrets, body, [][]byte{sig}) {
		return Verified{}, ErrBadSignature
	}

	digest := sha256.Sum256(body)
	return Verified{
		EventID:   "sha256:" + hex.EncodeToString(digest[:]),
		EventType: h.Get("X-GitHub-Event"), // NOT covered by the signature
	}, nil
}
```

There is a tradeoff: two legitimate events with byte-identical bodies will collapse into one. Payloads usually carry timestamps or unique IDs that make this unlikely, but check the event types you consume. Also confirm that the payload's shape matches `EventType` before acting on it, since that header could have been altered.

Because there is no timestamp to bound replays, protection lasts only as long as you retain the dedupe keys. You can purge old bodies, but keep the keys.

## Idempotency Belongs in the Database

An in-memory map disappears on restart and isn't shared between replicas. A "SELECT, then INSERT" check has a race condition. A unique constraint solves both problems.

```sql
CREATE TABLE webhook_inbox (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    vendor          text        NOT NULL,
    event_id        text        NOT NULL,
    event_type      text        NOT NULL,
    body            bytea       NOT NULL,
    body_sha256     bytea       NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    attempts        int         NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    processed_at    timestamptz,
    UNIQUE (vendor, event_id)
);

CREATE INDEX webhook_inbox_pending
    ON webhook_inbox (next_attempt_at)
    WHERE processed_at IS NULL;
```

Scope the key by vendor so that one provider's IDs can't suppress another's. The body is stored as `bytea` rather than `jsonb` because `jsonb` normalizes content, and you want the exact signed bytes for forensics.

```go
package webhook

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
)

type Outcome string

const (
	Accepted  Outcome = "accepted"
	Duplicate Outcome = "duplicate"
	Mismatch  Outcome = "duplicate_body_mismatch"
)

type Store struct{ DB *sql.DB }

func (s *Store) Accept(ctx context.Context, vendor string, v Verified, body []byte) (Outcome, error) {
	sum := sha256.Sum256(body)

	res, err := s.DB.ExecContext(ctx, `
		INSERT INTO webhook_inbox (vendor, event_id, event_type, body, body_sha256)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (vendor, event_id) DO NOTHING`,
		vendor, v.EventID, v.EventType, body, sum[:])
	if err != nil {
		return "", err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return "", err
	}
	if n == 1 {
		return Accepted, nil
	}

	var prior []byte
	err = s.DB.QueryRowContext(ctx, `
		SELECT body_sha256 FROM webhook_inbox
		WHERE vendor = $1 AND event_id = $2`,
		vendor, v.EventID).Scan(&prior)
	if err != nil {
		return "", err
	}
	if !bytes.Equal(prior, sum[:]) {
		return Mismatch, nil
	}
	return Duplicate, nil
}
```

A body mismatch isn't automatically malicious, because some vendors include delivery metadata that changes between retries. Record it, don't process it again, and investigate if it's unusual for that vendor.

## The Gateway Handler

```go
package webhook

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"time"
)

type Source struct {
	Verifier Verifier
	MaxBody  int64
}

type Gateway struct {
	Sources map[string]Source
	Store   *Store
	Log     *slog.Logger
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	vendor := r.PathValue("vendor")
	src, ok := g.Sources[vendor]
	if !ok {
		http.NotFound(w, r)
		return
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr) // drop the port so alerts group by address
	log := g.Log.With("vendor", vendor, "remote_addr", ip)

	// Read the raw bytes. Never verify re-serialized JSON.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, src.MaxBody))
	if err != nil {
		status, reason := http.StatusBadRequest, "read_error"
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			status, reason = http.StatusRequestEntityTooLarge, "too_large"
		}
		log.Warn("webhook", "outcome", "rejected", "reason", reason)
		http.Error(w, "rejected", status)
		return
	}

	v, err := src.Verifier.Verify(r.Header, body, time.Now())
	if err != nil {
		log.Warn("webhook", "outcome", "rejected", "reason", err.Error())
		http.Error(w, "rejected", http.StatusUnauthorized)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()

	outcome, err := g.Store.Accept(ctx, vendor, v, body)
	if err != nil {
		log.Error("webhook", "outcome", "error", "reason", "store_failed",
			"event_id", v.EventID, "err", err)
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
		return
	}

	log.Info("webhook", "outcome", string(outcome),
		"event_id", v.EventID, "event_type", v.EventType)
	w.WriteHeader(http.StatusOK)
}
```

The response codes are part of the design:

- **401 for any verification failure.** The caller gets a generic message, while your logs get the specific reason.
- **503 if storage fails.** Never acknowledge an event you haven't persisted.
- **200 for duplicates.** You already have the event, and an error would only trigger more retries.

Not every vendor retries, though. GitHub doesn't automatically redeliver failed webhooks, so critical flows need a reconciliation job that finds and requests missed deliveries.

Set the server timeouts too, because Go's defaults leave them unlimited:

```go
mux := http.NewServeMux()
mux.Handle("POST /webhooks/{vendor}", gateway)

srv := &http.Server{
	Addr:              ":8080",
	Handler:           mux,
	ReadHeaderTimeout: 5 * time.Second,
	ReadTimeout:       10 * time.Second,
	WriteTimeout:      10 * time.Second,
	IdleTimeout:       60 * time.Second,
	MaxHeaderBytes:    16 << 10,
}
```

Set `MaxBody` per vendor. A 1 MiB limit may suit payment events, but GitHub payloads can reach 25 MB.

## Processing Events Without Repeating Side Effects

The worker claims a row, applies the change, and marks the row processed in one transaction. `SKIP LOCKED` lets several workers run without blocking each other.

```go
type Event struct {
	ID      int64
	Vendor  string
	EventID string
	Type    string
	Body    []byte
}

type HandlerFunc func(context.Context, *sql.Tx, Event) error

func ProcessOne(ctx context.Context, db *sql.DB, handle HandlerFunc) (bool, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()

	var e Event
	err = tx.QueryRowContext(ctx, `
		SELECT id, vendor, event_id, event_type, body
		FROM webhook_inbox
		WHERE processed_at IS NULL
		  AND next_attempt_at <= now()
		  AND attempts < 10
		ORDER BY next_attempt_at
		LIMIT 1
		FOR UPDATE SKIP LOCKED`).
		Scan(&e.ID, &e.Vendor, &e.EventID, &e.Type, &e.Body)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	if _, err := tx.ExecContext(ctx, `SAVEPOINT handler`); err != nil {
		return false, err
	}

	if herr := handle(ctx, tx, e); herr != nil {
		// Undo the handler's writes but keep our row lock.
		if _, err := tx.ExecContext(ctx, `ROLLBACK TO SAVEPOINT handler`); err != nil {
			return false, err
		}
		_, err = tx.ExecContext(ctx, `
			UPDATE webhook_inbox
			SET attempts = attempts + 1,
			    next_attempt_at = now()
			        + least(power(2, attempts), 3600) * interval '1 second'
			WHERE id = $1`, e.ID)
	} else {
		_, err = tx.ExecContext(ctx,
			`UPDATE webhook_inbox SET processed_at = now() WHERE id = $1`, e.ID)
	}
	if err != nil {
		return false, err
	}
	return true, tx.Commit()
}
```

This gives you exactly-once effects **for writes made through that transaction**. It can't cover an email or a call to another API. If the process crashes after the call but before the commit, the call will happen again. For those cases, pass a stable key such as `vendor + ":" + event_id` as the downstream service's idempotency key.

Alert on rows that reach the attempt limit. They are your dead-letter queue. With the limit at 10, the waits between attempts run from 1 to 256 seconds, about 8.5 minutes in total, so the 3600-second cap is never reached and a longer downstream outage can dead-letter events. Raise the limit if you need to ride out longer outages.

## Test the Failures, Not Just the Happy Path

```go
package webhook

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"testing"
	"time"
)

func sign(secret, body string, at time.Time) string {
	ts := strconv.FormatInt(at.Unix(), 10)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(ts + "." + body))
	return "t=" + ts + ",v1=" + hex.EncodeToString(mac.Sum(nil))
}

func TestStripeVerify(t *testing.T) {
	const (
		current  = "test-secret-current-0001"
		previous = "test-secret-previous-001"
		body     = `{"id":"evt_1","type":"invoice.paid"}`
	)
	now := time.Unix(1_700_000_000, 0)

	v, err := NewStripe(5*time.Minute, current, previous)
	if err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name, header, body string
		want               error
	}{
		{"valid", sign(current, body, now), body, nil},
		{"previous secret", sign(previous, body, now), body, nil},
		{"wrong secret", sign("attacker-guess-00001", body, now), body, ErrBadSignature},
		{"tampered body", sign(current, body, now), body + " ", ErrBadSignature},
		{"replayed late", sign(current, body, now.Add(-6*time.Minute)), body, ErrStale},
		{"future dated", sign(current, body, now.Add(6*time.Minute)), body, ErrStale},
		{"missing header", "", body, ErrMalformed},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			h := http.Header{}
			h.Set("Stripe-Signature", tc.header)
			_, err := v.Verify(h, []byte(tc.body), now)
			if !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}
```

The tampered case adds a single trailing space. The JSON means the same thing, but the signature must fail. This test catches the classic regression where middleware parses and re-encodes the body before verification.

Add an integration test that sends the same event from many goroutines to a real Postgres instance, then assert that exactly one call returns `Accepted`.

## Turn Rejections Into Detections

The gateway now produces a useful security signal. These examples assume its JSON logs are ingested into a custom Sentinel table called `WebhookGateway_CL` with the columns shown, or into a Splunk index called `app`. Adjust names and thresholds to your environment.

This Sentinel query looks for addresses generating bursts of invalid signatures, which suggests probing or forgery attempts:

```kql
WebhookGateway_CL
| where TimeGenerated > ago(1h)
| where Outcome == "rejected" and Reason == "bad_signature"
| summarize Failures = count(), Vendors = make_set(Vendor, 10)
    by RemoteAddr, bin(TimeGenerated, 5m)
| where Failures > 20
| order by Failures desc
```

This Splunk search looks for authentic but expired requests, which indicate replay, delayed delivery, or clock drift:

```spl
index=app sourcetype="webhook:gateway" outcome=rejected reason=stale
| bin _time span=15m
| stats count values(remote_addr) as remote_addrs by _time, vendor
| sort - count
```

This Splunk search looks for vendors whose traffic is being entirely rejected for bad signatures, the typical symptom of a botched secret rotation:

```spl
index=app sourcetype="webhook:gateway" earliest=-30m
| stats count as total, count(eval(reason="bad_signature")) as bad by vendor
| where total >= 5 AND bad = total
```

Two logging notes:

- I used `vendor` rather than `source` as the field name because `source` is a default field in Splunk.
- The handler strips the port from `r.RemoteAddr`, but the address will still be your load balancer's if you sit behind one. Trust `X-Forwarded-For` only when your own proxy sets it.

## Rotating Secrets Without Dropping Events

Because the verifier accepts multiple secrets, rotation is routine:

1. Generate the new secret. If the vendor lets you choose it, deploy it to the gateway alongside the old one first.
2. Switch the vendor to the new secret.
3. Confirm that deliveries verify with the new secret and that `bad_signature` stays flat.
4. Remove the old secret from the gateway.

Don't skip step four. A retired secret that still verifies is a live credential nobody is watching. If a secret has been exposed, drop the overlap and revoke it immediately, then reconcile any missed events.

Use a separate secret for each vendor and environment. Otherwise, a staging leak becomes a production forgery capability.

## Verified Does Not Mean Safe

A valid signature proves that the sender held the secret and that the signed bytes weren't modified. It says nothing about whether the content is safe. Pull request titles, customer names, and commit messages may all be attacker-controlled, even in an authentic event.

Downstream code still needs to:

- Validate the schema and use parameterized queries.
- Avoid fetching URLs from payloads without an allowlist, since that is a direct path to SSRF.
- Never interpolate payload fields into shell commands.
- Tolerate out-of-order delivery. For high-value actions, use the event as a hint and fetch the current state from the vendor's API.

## Takeaways

- **Verify the raw bytes** before parsing, using a constant-time comparison.
- **Fail closed** when a secret is missing or empty.
- **Check the signature before the timestamp** so stale events carry real meaning.
- **Derive dedupe keys from signed content**, not from convenient headers.
- **Enforce idempotency with a unique constraint**, not a cache or a read-then-write check.
- **Persist first, acknowledge second**, and process asynchronously.
- **Alert on rejections**, because they reveal both attacks and broken rotations.

A good first step is to inventory every inbound webhook you have and answer three questions for each: what is signed, what stops a replay, and what happens if the event arrives twice? Start with any endpoint that moves money, changes access, or deploys code. If one of those answers is "nothing," that's the first one to put behind the gateway.