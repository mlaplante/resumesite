---
title: "Reproducible Builds in CI: Verifying Artifacts Bit for Bit with Sigstore and SLSA"
date: 2026-12-25
category: "thought-leadership"
tags: ["reproducible-builds", "sigstore", "slsa", "supply-chain-security", "ci-cd"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Most teams I talk to have signed artifacts and some form of provenance. Far fewer can answer a harder question: if someone compromised our build..."
---

Most teams I talk to have signed artifacts and some form of provenance. Far fewer can answer a harder question: if someone compromised our build runner last Tuesday, would we know?

Signing proves *who* produced an artifact. SLSA provenance describes *how* it was supposedly produced. Neither proves the artifact actually matches the source. A compromised builder can sign a backdoored binary with a perfectly valid identity, and the provenance it emits will happily claim everything was fine.

Reproducible builds close that gap. If a second, independent pipeline rebuilds the same commit and gets the same bytes, the first builder's output is corroborated. If the bytes differ, you have a signal worth waking someone up for.

This post walks through the practical pieces: making builds deterministic, generating SLSA provenance with Sigstore identities, running a rebuilder pipeline, and wiring the results into verification and monitoring.

## Step 1: Make the Build Deterministic

Reproducibility fails in boring ways. The usual suspects are:

- Embedded timestamps
- Filesystem ordering in archives
- Absolute build paths baked into binaries
- Unpinned dependencies and base images
- Locale, timezone, and umask differences
- Embedded identifiers that vary with the build, such as Go build IDs or the source timestamps in Python bytecode files

Start with a Go service as a concrete example:

```bash
export SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)"
export CGO_ENABLED=0
export TZ=UTC LC_ALL=C

go build \
  -trimpath \
  -buildvcs=true \
  -ldflags="-s -w -buildid=" \
  -o dist/app ./cmd/app
```

`-trimpath` strips local filesystem paths, and an empty `-buildid=` removes a source of drift. Pinning the Go toolchain version matters too, since a different compiler produces different bytes.

Archives are the next trap. A plain `tar | gzip` embeds mtimes, owner IDs, and the gzip header timestamp:

```bash
tar --sort=name \
    --mtime="@${SOURCE_DATE_EPOCH}" \
    --owner=0 --group=0 --numeric-owner \
    --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime \
    -cf - dist/ | gzip -n > app.tar.gz
```

The `-n` on gzip drops the name and timestamp from the header.

For container images, pin base images by digest and let BuildKit normalize layer timestamps:

```dockerfile
# syntax=docker/dockerfile:1.7
FROM golang:1.22.5@sha256:<digest-you-pinned> AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -buildid=" -o /out/app ./cmd/app

FROM gcr.io/distroless/static@sha256:<digest-you-pinned>
COPY --from=build /out/app /app
ENTRYPOINT ["/app"]
```

```bash
SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)" \
docker buildx build \
  --provenance=false \
  --output type=oci,dest=image.tar,rewrite-timestamp=true .
```

Note `--provenance=false`: BuildKit's default attestations can embed non-deterministic data in the image index. We generate provenance separately, so we compare the image content itself.

A tip from experience: do not chase perfection on day one. Pick one artifact, get it reproducing, and expand from there.

## Step 2: Build and Emit SLSA Provenance

For the primary pipeline, the goal is a build that runs in an isolated, ephemeral environment and produces provenance signed by an identity the build author can't forge. The SLSA GitHub generator does this with a reusable workflow, so the signing identity is the workflow itself rather than your repo's code.

```yaml
name: release
on:
  push:
    tags: ["v*"]

permissions: read-all

jobs:
  build:
    runs-on: ubuntu-24.04
    outputs:
      hashes: ${{ steps.hash.outputs.hashes }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-go@v5
        with:
          go-version: "1.22.5"
      - name: Build
        run: |
          export SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)"
          CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -buildid=" -o dist/app ./cmd/app
      - name: Hash artifacts
        id: hash
        run: |
          cd dist
          echo "hashes=$(sha256sum app | base64 -w0)" >> "$GITHUB_OUTPUT"
      - uses: actions/upload-artifact@v4
        with:
          name: app
          path: dist/app

  provenance:
    needs: build
    permissions:
      actions: read
      id-token: write
      contents: write
    uses: slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@v2.0.0
    with:
      base64-subjects: ${{ needs.build.outputs.hashes }}
      upload-assets: true
```

Two details people trip on. The generator must be referenced by a tag, not a commit SHA, because the verifier relies on that ref to validate the builder identity. And the `id-token: write` permission is what lets Sigstore's Fulcio issue a short-lived certificate bound to the workflow's OIDC identity. There are no long-lived signing keys to steal.

Verify the result as a consumer would:

```bash
slsa-verifier verify-artifact app \
  --provenance-path app.intoto.jsonl \
  --source-uri github.com/example-org/example-svc \
  --source-tag v1.4.2
```

This passes if the provenance is validly signed, was produced by the trusted builder workflow, and matches the source repo and tag. It still doesn't tell you the bytes correspond to the source. That's the rebuilder's job.

## Step 3: The Rebuilder Pipeline

The rebuilder is a second pipeline with a different trust root. The more it differs from the primary, the more value it adds:

- A separate cloud account or CI tenant, ideally a separate team
- Different runner infrastructure
- No shared caches or credentials
- Read-only access to the source and the published artifacts

Its logic is simple. Fetch the published artifact and provenance, verify the provenance, extract the commit, rebuild from scratch, and compare digests.

```bash
#!/usr/bin/env bash
set -euo pipefail

ARTIFACT="app"
PROV="app.intoto.jsonl"
REPO="github.com/example-org/example-svc"
TAG="$1"

# 1. Verify the original provenance before trusting anything inside it
slsa-verifier verify-artifact "$ARTIFACT" \
  --provenance-path "$PROV" \
  --source-uri "$REPO" \
  --source-tag "$TAG"

# 2. Pull the commit and digest out of the DSSE envelope (SLSA v0.2 layout)
PAYLOAD="$(jq -r '.payload' "$PROV" | base64 -d)"
COMMIT="$(jq -r '.predicate.invocation.configSource.digest.sha1' <<<"$PAYLOAD")"
CLAIMED="$(jq -r '.subject[0].digest.sha256' <<<"$PAYLOAD")"

# 3. Rebuild from the exact commit in a clean checkout
rm -rf rebuild && git clone "https://${REPO}.git" rebuild
git -C rebuild checkout "$COMMIT"
( cd rebuild && ./scripts/build.sh )   # same deterministic script as the primary

# 4. Compare
REBUILT="$(sha256sum rebuild/dist/app | cut -d' ' -f1)"

if [[ "$REBUILT" == "$CLAIMED" ]]; then
  STATUS="match"
else
  STATUS="mismatch"
  diffoscope --html diff.html "$ARTIFACT" rebuild/dist/app || true
fi

jq -n --arg s "$STATUS" --arg c "$COMMIT" \
      --arg claimed "$CLAIMED" --arg rebuilt "$REBUILT" \
      '{status:$s, commit:$c, claimed_sha256:$claimed, rebuilt_sha256:$rebuilt}' \
      > rebuild.json
```

If you use SLSA v1 provenance, the field paths change, so check your generator's output format. When there's a mismatch, `diffoscope` earns its keep. It recursively unpacks archives, disassembles binaries, and shows you exactly which bytes differ, so you can tell a stray timestamp from a tampered function.

### Sign the Rebuild Result

A rebuild result that isn't signed is just a log line. Attest it with the rebuilder's own Sigstore identity, so a verifier can require *both* the builder's and the rebuilder's signatures:

```bash
DIGEST="$(sha256sum app | cut -d' ' -f1)"

cosign attest-blob app \
  --predicate rebuild.json \
  --type https://example.com/attestations/rebuild/v1 \
  --bundle rebuild.bundle.json \
  --yes
```

In CI, this runs keyless using the rebuilder workflow's OIDC token. The signing event lands in the Rekor transparency log, so even a later attempt to quietly delete a "mismatch" result leaves evidence behind.

## Step 4: Enforce at Deploy Time

Verification only matters if something refuses to run unverified artifacts. For images in Kubernetes, an admission policy (Kyverno, Sigstore policy-controller, or Ratify) can require provenance from the expected identity:

```bash
cosign verify-attestation \
  --type slsaprovenance \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github.com/slsa-framework/slsa-github-generator/' \
  --certificate-github-workflow-repository example-org/example-svc \
  registry.example.com/svc@sha256:<digest>
```

Then add a second policy requiring a rebuild attestation from your rebuilder's identity with `status == "match"`. A pragmatic rollout looks like this:

1. **Audit mode** for the first few weeks. Log violations, don't block.
2. **Block for new services**, since they start clean.
3. **Block everywhere** once your mismatch rate is near zero.

Expect a lag. The rebuilder takes minutes, so decide whether production promotion waits for it (my preference for high-risk services) or whether you alert asynchronously and roll back on failure.

## Step 5: Monitor the Rebuilder

A rebuilder that quietly breaks is worse than none, because everyone assumes it's working. Ship its results to your SIEM and alert on both mismatches *and* silence.

This Sentinel query looks for artifacts whose rebuilds mismatched in the past week, grouped by repo:

```kql
RebuildResults_CL
| where TimeGenerated > ago(7d)
| where Status_s == "mismatch"
| summarize Mismatches = count(), LastSeen = max(TimeGenerated) by Repo_s, Artifact_s
| order by Mismatches desc
```

The Splunk equivalent searches for the same mismatches over the same window:

```spl
index=cicd sourcetype="rebuilder:result" status=mismatch earliest=-7d
| stats count AS mismatches latest(_time) AS last_seen BY repo artifact
| sort - mismatches
```

The most important detection is the absence of a result. This vendor-neutral pseudo-query describes an alert for releases that were deployed with no matching rebuild attestation:

```plaintext
ALERT WHEN deployment(artifact_digest = D, time = T)
  AND NOT EXISTS rebuild_attestation(digest = D, status = "match")
  WITHIN 24h OF release_time(D)
```

Map that to whatever your pipeline and deployment telemetry looks like. The shape is what matters.

## What Goes Wrong in Practice

A few lessons from rolling this out:

- **Mismatches are usually your bug, not an attacker.** Treat the first month as a determinism-hardening exercise. Triage with diffoscope and fix the root cause rather than allowlisting.
- **Toolchain drift is the top offender.** Pin compilers, base images, and package versions by digest or hash. Floating `latest` tags will bite you.
- **Don't let the rebuilder share the builder's cache.** A poisoned cache would produce the same poisoned bytes in both places and defeat the whole point.
- **Protect the rebuilder's identity policy.** If anyone can change which identities are trusted, an attacker just adds themselves.
- **Document your threat model.** Reproducible builds defend against a compromised build environment. They don't defend against malicious source committed by a legitimate developer. You still need code review and branch protection.

## Takeaways

1. Signing and provenance tell you who and how. Only independent rebuilding tells you *whether the bytes are right*.
2. Make one artifact deterministic first: pin toolchains, strip paths and timestamps, and normalize archives.
3. Use a hardened, identity-bound builder like the SLSA generator so provenance can't be forged by the repo's own code.
4. Run the rebuilder on genuinely separate infrastructure, and sign its verdict with its own Sigstore identity.
5. Enforce at admission, and alert on missing rebuild results as loudly as on mismatches.

None of this is exotic anymore. The tooling exists, and the work is mostly in the unglamorous details of removing nondeterminism. But the payoff is a supply chain where "trust the build server" becomes "verify the build server," and that is a meaningful shift in your security posture.