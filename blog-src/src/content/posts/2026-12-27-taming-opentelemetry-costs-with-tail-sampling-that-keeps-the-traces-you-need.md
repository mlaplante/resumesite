---
title: "Taming OpenTelemetry Costs With Tail Sampling That Keeps the Traces You Need"
date: 2026-12-27
category: "thought-leadership"
tags: ["opentelemetry", "observability", "kubernetes", "tail-sampling", "sre", "cost-optimization"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Most tracing bills are dominated by successful, fast, uninteresting requests. You pay to ingest, index, and retain millions of copies of \"everything..."
---

Most tracing bills are dominated by successful, fast, uninteresting requests. You pay to ingest, index, and retain millions of copies of "everything worked."

The obvious fix is head sampling: keep 5% of traces, decided when each request starts. It's cheap and simple, but it discards 95% of your failures along with 95% of your successes, because nobody knows a request will fail when it begins.

Tail sampling waits until the trace has (mostly) arrived, then decides. That lets you keep errors, slow requests, and security-relevant activity while thinning out the boring majority. The catch is that you're now running a stateful, memory-bound distributed system, and a careless configuration will silently lose exactly the traces you built it to protect.

This post builds that pipeline and covers the places it leaks.

## The Math That Justifies the Work

Take an illustrative platform:

- 2,000 traces per second
- 20 spans per trace
- About 1 KB per span

That's 40 MB/s, or roughly 3.5 TB per day. Now suppose 1% of traces contain errors, another 2% are slow, and we keep 5% of the rest:

```plaintext
kept = 1% + 2% + (5% of the remaining 97%)
     = 7.85% of traces
     ≈ 271 GB/day instead of ≈ 3,456 GB/day
```

Real savings will be somewhat lower, since failed and slow traces often carry more spans than average. You also still pay to generate and move every span inside your network. What you avoid is backend ingest and retention, which is usually where the money goes.

## Why You Need Two Tiers

A tail sampler can only judge spans it can see. If a trace's spans are spread across three collector replicas, each one makes a decision on a fragment. One sees the error and keeps its piece, while the others drop theirs.

The answer is a routing tier that hashes on trace ID, followed by a sampling tier:

```plaintext
Apps (100% sampled)
   |
   v
Tier 1: gateway collectors (stateless)
   |-- span metrics from 100% of traffic --> metrics backend
   |
   |  consistent hash on trace ID
   v
Tier 2: tail-sampling collectors (stateful)
   |
   v
Tracing backend
```

Every span for a given trace lands on the same Tier 2 instance, regardless of which gateway received it.

## Step 1: Stop Sampling in the SDK

Tail sampling can't recover a trace that was never exported. Set this explicitly instead of trusting defaults:

```bash
export OTEL_TRACES_SAMPLER=parentbased_always_on
```

There's a trap in `parentbased`. It honors the sampled flag in the incoming `traceparent` header, so if your public edge accepts that header from the internet, an outside caller can send `sampled=0` and make their requests invisible to tracing. They can also reuse one trace ID across thousands of requests and build a monster trace in your sampler's memory.

Treat `traceparent` as untrusted input. If your NGINX edge isn't participating in tracing itself, strip the headers. One catch: NGINX inherits `proxy_set_header` directives from the `server` or `http` level only if the `location` defines none of its own, so repeat any inherited ones you still need (such as `Host` or `X-Forwarded-For`) alongside these:

```nginx
location / {
    proxy_set_header traceparent "";
    proxy_set_header tracestate "";
    proxy_pass http://app_upstream;
}
```

## Step 2: Build the Routing Tier

The gateway does two jobs: generate metrics from unsampled traffic, and route spans by trace ID.

```yaml
# gateway.yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318

processors:
  memory_limiter:
    check_interval: 1s
    limit_percentage: 80
    spike_limit_percentage: 20
  batch:
    send_batch_size: 2048
    timeout: 1s
  resource/instance:
    attributes:
      - key: collector.instance.id
        value: ${env:POD_NAME}
        action: upsert

connectors:
  spanmetrics:
    histogram:
      explicit:
        buckets: [25ms, 50ms, 100ms, 250ms, 500ms, 1s, 2s, 5s, 10s]
    dimensions:
      - name: http.route
      - name: http.response.status_code
    metrics_flush_interval: 30s

exporters:
  loadbalancing:
    routing_key: traceID
    sending_queue:
      enabled: true
      queue_size: 5000
    retry_on_failure:
      enabled: true
      max_elapsed_time: 60s
    protocol:
      otlp:
        timeout: 5s
        sending_queue:
          enabled: false
        tls:
          ca_file: /etc/otel/tls/ca.crt
          server_name_override: otel-sampler.observability.svc
    resolver:
      dns:
        hostname: otel-sampler-headless.observability.svc.cluster.local
        port: 4317
        interval: 5s
  otlphttp/metrics:
    endpoint: ${env:METRICS_ENDPOINT}

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [loadbalancing, spanmetrics]
    metrics:
      receivers: [spanmetrics]
      processors: [resource/instance]
      exporters: [otlphttp/metrics]
```

A few choices deserve explanation:

- **Span metrics come before sampling.** Once you preferentially keep errors, your stored traces are biased. An error rate computed from them is fiction. Request rate, errors, and duration should come from the full stream.
- **Each gateway stamps its instance ID.** Otherwise, multiple replicas write to the same metric series and corrupt each other's counters. Confirm that your metrics backend preserves this attribute as a label.
- **The queue sits at the load balancer level.** Retries can then be routed again if a sampler disappears, rather than being stuck in a queue for a dead endpoint.
- **TLS uses a server name override.** The DNS resolver connects to pod IPs, which won't match a certificate issued for a service name.

The resolver needs individual pod addresses, so use a headless Service. A normal ClusterIP returns a single virtual IP and defeats the hashing.

```yaml
apiVersion: v1
kind: Service
metadata:
  name: otel-sampler-headless
  namespace: observability
spec:
  clusterIP: None
  selector:
    app: otel-sampler
  ports:
    - name: otlp-grpc
      port: 4317
      targetPort: 4317
```

## Step 3: Define What "Need" Means

Here's the sampling tier:

```yaml
# tail-sampler.yaml
extensions:
  file_storage:
    directory: /var/lib/otelcol/queue

receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
        tls:
          cert_file: /etc/otel/tls/tls.crt
          key_file: /etc/otel/tls/tls.key

processors:
  memory_limiter:
    check_interval: 1s
    limit_percentage: 80
    spike_limit_percentage: 15

  tail_sampling:
    decision_wait: 30s
    num_traces: 60000
    expected_new_traces_per_sec: 1000
    decision_cache:
      sampled_cache_size: 200000
      non_sampled_cache_size: 500000
    policies:
      - name: errors
        type: status_code
        status_code:
          status_codes: [ERROR]

      - name: slow-traces
        type: latency
        latency:
          threshold_ms: 2000

      - name: slow-checkout
        type: ottl_condition
        ottl_condition:
          error_mode: ignore
          span:
            - 'attributes["http.route"] == "/checkout" and end_time_unix_nano - start_time_unix_nano > 750000000'

      - name: explicit-keep
        type: boolean_attribute
        boolean_attribute:
          key: sampling.keep
          value: true

      - name: access-denied-capped
        type: and
        and:
          and_sub_policy:
            - name: denied-status
              type: numeric_attribute
              numeric_attribute:
                key: http.response.status_code
                min_value: 401
                max_value: 403
            - name: denied-cap
              type: rate_limiting
              rate_limiting:
                spans_per_second: 500

      - name: baseline
        type: probabilistic
        probabilistic:
          sampling_percentage: 5

  batch:
    send_batch_size: 2048
    timeout: 2s

exporters:
  otlp/backend:
    endpoint: ${env:TRACE_BACKEND_ENDPOINT}
    sending_queue:
      enabled: true
      storage: file_storage
      queue_size: 10000
    retry_on_failure:
      enabled: true
      max_elapsed_time: 0s

service:
  extensions: [file_storage]
  pipelines:
    traces:
      receivers: [otlp]
      processors: [memory_limiter, tail_sampling, batch]
      exporters: [otlp/backend]
```

With these policies, a trace is kept if any one of them says to keep it. The details still matter.

**A 403 isn't an error.** Under OpenTelemetry's HTTP conventions, 4xx responses on server spans don't set an error status. If you care about access denials, you need an explicit policy. I cap this one because a credential-stuffing run shouldn't get to set your tracing bill. The cap limits only this policy, though: client spans *should* set an error status on 4xx, so if an internal call returns 401 or 403, the `errors` policy can keep the trace regardless of the cap. The cap applies per replica, and it's a deliberate exception to "never drop." Your audit logs, not your traces, should be the system of record for security events.

**`and` policies work at the trace level.** Combining "route is `/checkout`" and "status is 500" can match when two different spans satisfy those conditions. When both must be true of the same span, use a single OTTL condition, as `slow-checkout` does.

**Protect `sampling.keep`.** Let trusted internal code set it. Never copy it from an unauthenticated request header.

**Attribute names must match your instrumentation.** Older libraries emit `http.status_code` rather than `http.response.status_code`. A mismatched policy doesn't fail; it just never matches.

### Make Sure Errors Are Marked as Errors

The error policy is only as good as your instrumentation. In Go, `RecordError` adds an event but does *not* set the span status:

```go
if err := authorizePayment(ctx, order); err != nil {
    span.RecordError(err)
    span.SetStatus(codes.Error, "payment authorization failed")
    return err
}
```

Omit `SetStatus`, and the sampler may see a perfectly healthy trace. This is worth a lint rule or a shared helper.

## Step 4: Size the Buffer

`num_traces` limits how many traces each replica tracks. When it's too low, older traces are evicted before a decision is made, no matter how important they are.

```plaintext
num_traces per replica =
  peak traces/sec
  ÷ replicas remaining after one failure
  × decision_wait seconds
  × burst factor

2,000 ÷ 2 × 30 × 2 = 60,000
```

That assumes three replicas, sized to survive on two.

For memory, our example buffers 40 MB/s for 30 seconds, or about 1.2 GB of raw span data across the fleet. In-memory representation is larger than the wire format, so I'd start planning at 2–3x that figure and then load test. Leave headroom for replica loss, and set `GOMEMLIMIT` to around 80% of the container limit.

## Where "Never Drops" Breaks Down

No sampling pipeline can offer an absolute guarantee. What you can do is know every loss path and either close it or alert on it.

| Loss path | What happens | Mitigation |
|---|---|---|
| Trace outlives `decision_wait` | The decision is made before the slow or failing span arrives | Set the wait above your long-tail duration plus export delays |
| `num_traces` too low | Traces are evicted undecided | Size for peak traffic with a failed replica |
| Replica added or removed | Some trace IDs hash to a new instance mid-trace | Scale conservatively and avoid twitchy autoscaling |
| Sampler crashes | Buffered, undecided traces are lost | Avoid OOM kills and use disruption budgets |
| Backend outage | Export queue fills | Use a persistent queue on a durable volume |

The first one surprises people most. Spans are exported when they *end*, so a 45-second request with a 30-second decision window gets judged before its root span exists. The latency policy sees only the short child spans and may conclude the trace was fast.

For long-running jobs, don't stretch `decision_wait` to ten minutes for everyone. Emit a short child span early in the job with `sampling.keep=true`. The trace is selected on time, and the decision cache helps late spans follow the same verdict.

## Step 5: Alert on the Sampler Itself

These rules catch the failures that otherwise stay silent:

```yaml
groups:
  - name: otel-tail-sampling
    rules:
      - alert: TailSamplerEvictingUndecidedTraces
        expr: sum(rate(otelcol_processor_tail_sampling_sampling_trace_dropped_too_early[5m])) > 0
        for: 5m
        labels:
          severity: page
        annotations:
          summary: "Traces evicted before a decision; raise num_traces or add capacity"

      - alert: CollectorRefusingSpans
        expr: sum by (job) (rate(otelcol_receiver_refused_spans[5m])) > 0
        for: 5m
        labels:
          severity: page
        annotations:
          summary: "Collector is applying backpressure, likely from the memory limiter"

      - alert: CollectorQueueNearlyFull
        expr: otelcol_exporter_queue_size / otelcol_exporter_queue_capacity > 0.8
        for: 10m
        labels:
          severity: ticket
        annotations:
          summary: "Export queue above 80%; check downstream health"
```

Internal metric names have shifted between collector releases, including whether counters carry a `_total` suffix. Check your collector's `/metrics` endpoint before trusting these expressions. An alert on a nonexistent metric looks exactly like a healthy system.

## Step 6: Prove It Works

Validate the configuration in CI using the same pinned collector version you deploy, with the environment variables set:

```bash
otelcol-contrib validate --config=tail-sampler.yaml
```

Then use `telemetrygen` to send known failures and known-boring traffic through the gateway:

```bash
# Expect all 200 to reach the backend
telemetrygen traces --otlp-insecure --otlp-endpoint localhost:4317 \
  --service sampling-test-errors --traces 200 --rate 50 --status-code Error

# Expect roughly 5% to reach the backend
telemetrygen traces --otlp-insecure --otlp-endpoint localhost:4317 \
  --service sampling-test-ok --traces 2000 --rate 200 --status-code Ok
```

Wait for the decision window to pass, then count traces by service in your backend. Run it again while deleting a sampler pod. That second test tells you far more about your real guarantees than the first.

## Roll It Out Without Regret

1. **Deploy both tiers with `baseline` at 100%.** You prove routing and capacity while keeping everything.
2. **Review per-policy match counts.** The `count_traces_sampled` metric shows what each policy would keep on its own. A policy with zero matches is probably misconfigured.
3. **Lower the baseline in stages**, such as 50%, 25%, 10%, then 5%.
4. **Check against real incidents.** At each stage, ask whether the traces engineers needed were there.
5. **Review policies quarterly**, and after any incident where a trace was missing.

## Key Takeaways

- Sample 100% at the SDK, and don't trust trace headers from outside.
- Route by trace ID before sampling, or you'll store fragments.
- Generate metrics before sampling, because sampled traces are biased by design.
- Size for peak traffic with a replica down.
- Treat early evictions as a paging event.

Cost savings make tail sampling easy to approve, but trust makes it last. If an engineer goes looking for a failed request and it isn't there, they'll ask you to turn sampling off, and they'll have a point. Define the traces you can't afford to lose, test that they survive, and put an alert on every path where they might not.