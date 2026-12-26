---
title: "Defeating HTTP Request Smuggling: Detecting Desync Between Your CDN and Origin"
date: 2026-12-26
category: "thought-leadership"
tags: ["http-request-smuggling", "cdn", "detection-engineering", "web-security", "siem", "nginx"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Request smuggling is one of the few web vulnerabilities where a perfectly healthy WAF dashboard can sit next to a live exploit. Every component in the..."
---

Request smuggling is one of the few web vulnerabilities where a perfectly healthy WAF dashboard can sit next to a live exploit. Every component in the chain can be individually "correct" and the chain as a whole can still be broken. The bug lives in the gap between two parsers, and your CDN and your origin are two parsers written by different people with different ideas about where one request ends and the next begins.

This post covers the two variants I see most in CDN-fronted environments, **CL.TE** and **H2.CL**. For each I'll explain how it works, how to find it on infrastructure you own, and which telemetry catches it when someone else is probing.

## The one-sentence version

HTTP/1.1 gives you two ways to say how long a body is: `Content-Length` and `Transfer-Encoding: chunked`. If the CDN frames the request one way and the origin frames it another, the leftover bytes on a reused upstream connection become the *beginning of someone else's request*.

That requires **connection reuse** between the CDN and the origin. Nearly every CDN does this for performance, which is why the attack is practical.

## CL.TE: the front end trusts Content-Length, the back end trusts chunked

In CL.TE, the CDN uses `Content-Length` and the origin uses `Transfer-Encoding`.

```http
POST /search HTTP/1.1
Host: www.example.com
Content-Length: 6
Transfer-Encoding: chunked

0

G
```

Walking through it:

1. The CDN counts 6 bytes of body (`0\r\n\r\nG`) and forwards the whole thing as one request.
2. The origin reads chunked encoding, sees the `0` terminator chunk, and considers the request complete.
3. The trailing `G` stays in the connection buffer.
4. The next request that CDN sends down that connection, perhaps from an unrelated user, arrives as `GGET /account HTTP/1.1...`.

The attacker usually replaces `G` with a full prefix, such as a request to an internal path or one with an oversized `Content-Length` that captures the victim's request as its body. The "GPOST" and "GGET" artifacts are a classic fingerprint in origin logs, and we'll hunt for them below.

## H2.CL: the downgrade problem

The second variant is more relevant today because most CDNs terminate HTTP/2 from clients and then speak HTTP/1.1 to the origin. In HTTP/2, message length comes from the framing layer, so `content-length` is redundant, but it's still allowed. If the CDN doesn't validate that the header matches the actual data frames, it may copy the attacker's value into the downgraded HTTP/1.1 request.

Here is the request as the client sends it over HTTP/2 (rendered as pseudo-headers):

```plaintext
:method           POST
:path             /static/logo.png
:authority        www.example.com
content-type      application/x-www-form-urlencoded
content-length    0

GET /admin/export HTTP/1.1
X-Ignore: x
```

The HTTP/2 layer delivers a DATA frame containing the second request. The spec calls that length mismatch malformed, but a CDN that skips the check sees one ordinary HTTP/2 message. It downgrades the request to HTTP/1.1 and forwards `Content-Length: 0`. The origin dutifully reads zero body bytes, then treats the DATA payload as the start of the **next** request on the connection. The last line, `X-Ignore: x`, is left unterminated, so it swallows the victim's request line while the victim's headers complete the attacker's request. The victim then receives the response to the attacker's smuggled request. If the attacker smuggles a complete request instead of a prefix, the result is response queue poisoning, where the CDN starts matching responses to the wrong requests.

Related H2 downgrade issues share the same root cause: CRLF injection inside header values (HTTP/2's binary framing can carry those bytes, the spec forbids them, and they're catastrophic if they survive the downgrade), and a `transfer-encoding` header that HTTP/2 forbids but some proxies pass through anyway.

## Step 1: Make your origin tell you what it saw

You can't detect desync if you only log what the CDN thought happened. The origin needs to record the **framing-relevant** details of each request. Here's an nginx log format that does that:

```nginx
log_format smuggle_audit escape=json
  '{"ts":"$time_iso8601","req_id":"$http_x_request_id",'
  '"conn":"$connection","conn_reqs":"$connection_requests",'
  '"remote":"$remote_addr","xff":"$http_x_forwarded_for",'
  '"method":"$request_method","uri":"$request_uri",'
  '"proto":"$server_protocol","status":$status,'
  '"req_len":$request_length,"cl":"$http_content_length",'
  '"te":"$http_transfer_encoding","ua":"$http_user_agent"}';

access_log /var/log/nginx/smuggle_audit.json smuggle_audit;
```

Two fields here deserve a note:

- **`req_id`**: have the CDN inject a unique request ID header (most can) and overwrite any value the client sent. A complete smuggled request never passed through the CDN's header injection, so it arrives with no ID or one the CDN never issued. A smuggled *prefix* absorbs the victim's headers, so it arrives with the victim's real ID attached to a URI the CDN never saw under that ID. Checking both the ID and the URI gives you a correlation signal later.
- **`conn` and `conn_reqs`**: these let you pivot to "what else happened on this upstream connection?", which is exactly the question during an investigation.

## Step 2: Reject ambiguity at the origin

Logging finds the problem and normalization removes it. The origin should refuse any request whose framing is ambiguous, regardless of what the CDN does. Recent nginx versions are stricter about this than older ones, but don't rely on defaults. Test against your actual build.

```nginx
# Flag requests carrying both framing headers, or an unexpected TE value
map "$http_transfer_encoding:$http_content_length" $both_framing {
    default      0;
    "~^.+:.+$"   1;
}

map $http_transfer_encoding $odd_te {
    default      1;
    ""           0;
    "chunked"    0;
}

server {
    listen 443 ssl;
    # ...

    if ($both_framing) { return 400; }
    if ($odd_te)       { return 400; }
}
```

The `odd_te` map matters because the most common CL.TE bypasses are TE obfuscations such as `Transfer-Encoding: xchunked` or a tab before the value. Anything that isn't `chunked` (in any letter case) or absent gets rejected, often by nginx's own `501` before the map is consulted. The map can't see `Transfer-Encoding : chunked`, with a space before the colon. nginx 1.21.1 and later rejects that request on its own, as it does one carrying both framing headers. Older versions drop the misspelled header by default, so upgrade if you're behind.

## Step 3: Normalize at the edge

At the CDN, the equivalent rule set looks like this. It's vendor-neutral pseudo-logic, so translate it to your provider's rule language:

```plaintext
BLOCK when ANY of:
  - request.protocol == "HTTP/1.1"
      AND has_header("Content-Length") AND has_header("Transfer-Encoding")
  - request.protocol == "HTTP/2"
      AND has_header("Transfer-Encoding")
  - request.protocol == "HTTP/2"
      AND has_header("Content-Length")
      AND header("Content-Length") != actual_body_bytes
  - any header name or value contains CR, LF, or NUL
  - any HTTP/2 header name contains ":" outside of pseudo-headers
  - Transfer-Encoding value (lowercased, trimmed) not in ["", "chunked"]
```

If your CDN can't enforce the H2 content-length check, ask the vendor. If the answer is vague, consider whether you can use HTTP/2 end to end to the origin, which eliminates the downgrade entirely.

## Step 4: Hunt in your SIEM

Now the detection content. The queries below assume the nginx JSON log above is ingested into your platform. Table, sourcetype, and field names are placeholders, so map them to your own schema.

### Microsoft Sentinel

This query looks for origin requests carrying both `Content-Length` and `Transfer-Encoding`, grouped by the original client address and user agent, which is the textbook CL.TE probe pattern.

```kql
NginxAudit_CL
| where TimeGenerated > ago(24h)
| where isnotempty(cl_s) and isnotempty(te_s)
| summarize hits = count(),
            sample_uris = make_set(uri_s, 5),
            first_seen = min(TimeGenerated),
            last_seen = max(TimeGenerated)
    by xff_s, ua_s
| order by hits desc
```

This query looks for unexpected HTTP methods at the origin, which catch the `GPOST` and `GGET` artifacts left behind when a smuggled prefix merges with a victim's request line. It also returns requests nginx couldn't parse, which it logs with an empty method and URI.

```kql
let valid_methods = dynamic(["GET","POST","HEAD","PUT","PATCH","DELETE","OPTIONS"]);
NginxAudit_CL
| where TimeGenerated > ago(24h)
| where method_s !in (valid_methods) or not(uri_s startswith "/")
| summarize events = count(),
            statuses = make_set(status_d, 5),
            sample_uris = make_set(uri_s, 3)
    by method_s, bin(TimeGenerated, 15m)
| order by events desc
```

This query looks for origin requests that don't match the CDN's access logs, in two ways. "Orphans" have a request ID the CDN never logged, which is what a complete smuggled request looks like. "Mismatches" have a real ID but a different URI, which is what a smuggled prefix looks like after it absorbs a victim's headers. An ID check alone misses the second kind. The origin window is shifted back ten minutes to absorb ingestion lag, and the CDN window is wider on both sides so requests at the edges still match.

```kql
let cdn = CdnAccess_CL
    | where TimeGenerated > ago(130m)
    | summarize cdn_uri = take_any(uri_s) by req_id_s;
NginxAudit_CL
| where TimeGenerated between (ago(2h) .. ago(10m))
| where uri_s !startswith "/healthz"
| join kind=leftouter cdn on req_id_s
| where isempty(cdn_uri) or cdn_uri != uri_s
| summarize orphans = countif(isempty(cdn_uri)),
            mismatches = countif(isnotempty(cdn_uri)),
            sample_uris = make_set(uri_s, 5),
            conns = dcount(conn_s)
    by bin(TimeGenerated, 10m)
```

Expect some false positives from health checks, internal tooling, and anything that hits the origin directly. Allowlist those sources rather than disabling the rule, because direct-to-origin traffic is worth knowing about anyway. If your CDN rewrites paths, log the rewritten URI on its side, or every rewritten request will show up as a mismatch.

### Splunk

This search looks for requests where both framing headers are populated, using an explicit length check because empty-string JSON fields can otherwise match a wildcard.

```spl
index=web sourcetype=nginx:audit
| where len(cl) > 0 AND len(te) > 0
| stats count AS hits min(_time) AS first_seen max(_time) AS last_seen values(uri) AS uris BY xff ua
| sort - hits
```

This search looks for bursts of 400, 405, and 501 responses clustered by client address in five-minute windows. Desync probing typically generates a run of parser errors as the attacker tunes offsets and header obfuscation.

```spl
index=web sourcetype=nginx:audit (status=400 OR status=405 OR status=501)
| bin _time span=5m
| stats count AS errors dc(uri) AS distinct_uris values(method) AS methods BY _time xff
| where errors > 5
| sort - errors
```

### Correlation logic you can port anywhere

If you're on another platform, the core idea is three independent signals. Any one is interesting, and two together deserve a page:

```plaintext
signal_A: origin request has (Content-Length AND Transfer-Encoding)
          OR Transfer-Encoding not in ("", "chunked")
signal_B: origin request method not in allowed set
          OR request target does not begin with "/"
signal_C: origin request ID has no matching CDN log entry
          within +/- 60 seconds, OR the matching entry has a different URI

ALERT(high)   if count(distinct signals) >= 2 for the same source IP or upstream connection
ALERT(medium) if signal_A fires from an IP never seen before
```

## Step 5: Actively test your own stack

Passive detection is half the job. You should also probe your own environment on a schedule, ideally against staging, because a bad probe can disturb shared upstream connections in production. The following timing probe tests for CL.TE. A fast `400` means something in the chain rejected the request, so this probe found no CL.TE. It doesn't clear the reverse case, TE.CL, because a front end that trusts chunked also rejects this probe quickly (`X` isn't a valid chunk size). A hang, or an error such as a `504` that only arrives after several seconds, suggests the CDN and origin disagree about framing.

```python
import socket
import ssl
import time

def probe_cl_te(host: str, path: str = "/", port: int = 443, timeout: float = 10.0,
                slow_after: float = 3.0):
    """Timing probe for CL.TE. Only run against systems you own or are authorized to test."""
    body = b"1\r\nA\r\nX"
    request = (
        f"POST {path} HTTP/1.1\r\n"
        f"Host: {host}\r\n"
        "Transfer-Encoding: chunked\r\n"
        "Content-Length: 4\r\n"
        "Connection: close\r\n"
        "\r\n"
    ).encode() + body

    ctx = ssl.create_default_context()
    start = time.monotonic()
    with socket.create_connection((host, port), timeout=timeout) as raw:
        with ctx.wrap_socket(raw, server_hostname=host) as tls:
            tls.settimeout(timeout)
            tls.sendall(request)
            try:
                data = tls.recv(4096)
            except socket.timeout:
                return {"result": "TIMEOUT - possible CL.TE desync",
                        "elapsed": round(time.monotonic() - start, 2)}

    status_line = data.split(b"\r\n", 1)[0].decode(errors="replace")
    elapsed = round(time.monotonic() - start, 2)
    if elapsed >= slow_after:
        # The CDN may give up on the origin before our own timeout and send a 502/504
        return {"result": f"SLOW ({status_line}) - possible CL.TE desync", "elapsed": elapsed}
    return {"result": status_line, "elapsed": elapsed}

if __name__ == "__main__":
    print(probe_cl_te("staging.example.com"))
```

The logic: a CL-preferring CDN forwards only the first 4 bytes (`1\r\nA`). A TE-preferring origin then waits for the rest of the chunk, which never arrives, so the request hangs until something times out. Set `slow_after` well above your normal response time and below the CDN's origin timeout. Run the probe in CI against staging after any CDN config change, origin upgrade, or proxy swap, since those are the moments when parser behavior drifts.

For H2.CL, use a purpose-built tool such as Burp's HTTP Request Smuggler extension, or an HTTP/2 client library that lets you send a mismatched `content-length`. Standard clients "helpfully" fix the header for you, which defeats the test.

## What I'd do on Monday

1. **Inventory the path.** Document every hop between client and application: CDN, WAF, load balancer, ingress, sidecar, app server. Note the HTTP version and connection reuse behavior at each one.
2. **Add framing fields to origin logs** and the request ID correlation described above.
3. **Reject ambiguity at both layers.** Edge normalization is your primary control and origin rejection is your safety net.
4. **Prefer HTTP/2 or HTTP/3 to the origin** where the stack supports it. No downgrade means no H2.CL.
5. **Deploy the three detections** and tune out health checks and internal traffic in the first week.
6. **Schedule the probe** against staging in CI, and re-run it after every infrastructure change.
7. **If you can't fix a vulnerable hop quickly**, disable upstream connection reuse for that path. It costs latency, but it stops one user's request from poisoning another's while you fix the real problem. It doesn't stop request tunnelling, where an attacker hides a second request inside their own to get past front-end controls.

Request smuggling is a systems-integration bug, and no single product "has" it. The defense is the same: make every parser in the chain agree, and instrument the seams so you can tell when they stop agreeing.