---
title: "HashiCorp CI Compromise: Freeze Upgrades, Verify Binaries, Rotate Secrets, Hunt"
date: 2026-12-09
category: "thought-leadership"
tags: ["supply-chain-security", "terraform", "vault", "incident-response", "ci-cd"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Terraform and Vault are not ordinary dependencies. Terraform holds the keys to your cloud accounts, and Vault holds the keys to everything else. So..."
---

Terraform and Vault are not ordinary dependencies. Terraform holds the keys to your cloud accounts, and Vault holds the keys to everything else. So when HashiCorp tells customers to *stop automatically upgrading its software*, I treat that as a top-priority event and don't wait for the next sprint.

Here is what's been reported. HashiCorp has restricted new software releases and advised users to temporarily avoid automated upgrades of Terraform, Vault, and its other products. Researchers found that late last week, attackers used HashiCorp's own automation accounts to run credential-stealing code in its repositories. HashiCorp has said it has not identified evidence of certain downstream impacts. Read the full advisory to see exactly what it does and doesn't rule out, because that wording will drive your scoping decisions.

This post doesn't speculate about how the attackers got in, and it won't cite version numbers or identifiers that haven't been published. It covers what I'd do in the first 72 hours as a HashiCorp customer, with commands you can run today. Where a detail depends on the vendor's findings, I'll flag it so you can confirm it in the advisory.

## Why a Vendor CI Compromise Is Your Problem

The attack reportedly used *automation accounts*: the bot identities that open PRs, tag releases, and push artifacts. Those accounts sit at the most trusted point in the supply chain. If one can run arbitrary code in a repository, the worst case includes:

1. **Credential theft from the vendor's CI**, such as publishing tokens, signing material, and cloud credentials.
2. **Tampered artifacts** built or published using those credentials.
3. **Tampered automation you consume directly**, such as GitHub Actions, Helm charts, container images, or modules referenced by tag.

The vendor statement helps you place yourself on that spectrum. Until you know where you are, assume the middle and work outward. Freezing is cheap. Everything else gets easier once the freeze is in place.

## Step 1: Freeze Upgrades Everywhere They Happen

Most organizations don't upgrade HashiCorp tooling in one place. It happens in at least five:

- Terraform CLI versions in CI images and developer laptops
- Terraform providers and modules from the registry
- Vault server and agent packages (apt/yum, containers, Helm)
- GitHub Actions or other CI plugins published by HashiCorp
- Bots like Renovate and Dependabot that bump all of the above

### Pin the Terraform CLI and Providers

If your `required_version` uses `>=` or `~>` with a loose range, tighten it to the exact version you're currently running and have already validated:

```hcl
terraform {
  # Pin to the exact version currently deployed. Do not bump during the freeze.
  required_version = "= X.Y.Z"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= A.B.C" # whatever is in your lock file today
    }
  }
}
```

More importantly, **commit your `.terraform.lock.hcl` and make CI respect it**. The lock file records provider hashes, so a provider binary that doesn't match will fail `init`:

```bash
# In CI: refuse to modify the lock file. Fails if providers don't match recorded hashes.
terraform init -lockfile=readonly
```

If you have repos that don't commit lock files, this incident is your reason to fix that. Generate multi-platform hashes from a known-good state:

```bash
terraform providers lock \
  -platform=linux_amd64 \
  -platform=darwin_arm64 \
  -platform=windows_amd64
```

Only do that against provider versions you already trust from *before* the incident window. Generating lock hashes for a freshly published release right now just records whatever the registry serves today.

### Hold OS Packages

For Vault (and Consul, Nomad, etc.) installed from HashiCorp's package repos:

```bash
# Debian/Ubuntu
sudo apt-mark hold vault terraform consul
apt-mark showhold

# RHEL/Rocky/Amazon Linux
sudo dnf install -y 'dnf-command(versionlock)'
sudo dnf versionlock add vault terraform consul
sudo dnf versionlock list
```

Also check your config management. An Ansible task with `state: latest`, or a Chef/Puppet resource without a pinned version, will undo the hold on the next run.

```bash
# Find "latest" installs of HashiCorp packages in your Ansible repo
grep -rnE "name:\s*(vault|terraform|consul|nomad)" -A3 roles/ playbooks/ | grep -i latest
```

### Pin Containers and Helm Charts by Digest

Tags are mutable and digests are not. If your Vault StatefulSet references `hashicorp/vault:<tag>`, resolve the digest of what's *currently running* and pin to that:

```bash
# What image digests are actually running right now?
kubectl get pods -n vault -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.containerStatuses[*].imageID}{"\n"}{end}'
```

Then in your Helm values:

```yaml
server:
  image:
    repository: "hashicorp/vault"
    # Pin to the digest observed above, not a tag
    tag: "<current-tag>@sha256:<digest-from-running-pods>"
```

And pin the chart version in whatever deploys it (Argo CD, Flux, Terraform's `helm_release`):

```hcl
resource "helm_release" "vault" {
  name       = "vault"
  repository = "https://helm.releases.hashicorp.com"
  chart      = "vault"
  version    = "<currently-deployed-chart-version>" # explicit, no ranges
}
```

### Silence the Bots

Renovate:

```json
{
  "packageRules": [
    {
      "description": "Freeze HashiCorp updates pending vendor incident advisory",
      "matchPackageNames": ["hashicorp/**", "/^hashicorp\\//"],
      "enabled": false
    }
  ]
}
```

Dependabot:

```yaml
version: 2
updates:
  - package-ecosystem: "terraform"
    directory: "/"
    schedule:
      interval: "weekly"
    ignore:
      - dependency-name: "hashicorp/*"
  - package-ecosystem: "docker"
    directory: "/"
    schedule:
      interval: "weekly"
    ignore:
      - dependency-name: "hashicorp/*"
```

Close any open bot PRs that bump HashiCorp components, and leave a comment linking to your incident ticket. That way nobody merges one "because it was green."

### Pin HashiCorp GitHub Actions to Commit SHAs

If your workflows use HashiCorp-published actions by tag, find them:

```bash
grep -rnE "uses:\s*hashicorp/" .github/workflows/
```

A tag reference like `@v3` can be re-pointed by anyone who controls the repo. Pin to a full commit SHA that you've reviewed and that predates the incident window:

```yaml
- uses: hashicorp/setup-terraform@<full-40-char-commit-sha>  # was @vN
```

I'm not claiming any particular action was in scope. Check the advisory for which repositories were affected. Pinning third-party actions to SHAs is the right posture regardless.

## Step 2: Verify the Binaries You Already Have

Freezing stops new risk from coming in. Verification tells you whether something already got in.

### Standard Signature and Checksum Verification

HashiCorp publishes `SHA256SUMS` files and detached GPG signatures for releases. Get HashiCorp's public key and fingerprint from its official security page, and compare the fingerprint out-of-band. Don't take it from a blog post, including this one.

```bash
PRODUCT=vault
VERSION="<version-you-run>"
BASE="https://releases.hashicorp.com/${PRODUCT}/${VERSION}"

curl -fsSLO "${BASE}/${PRODUCT}_${VERSION}_SHA256SUMS"
curl -fsSLO "${BASE}/${PRODUCT}_${VERSION}_SHA256SUMS.sig"
curl -fsSLO "${BASE}/${PRODUCT}_${VERSION}_linux_amd64.zip"

gpg --verify "${PRODUCT}_${VERSION}_SHA256SUMS.sig" "${PRODUCT}_${VERSION}_SHA256SUMS"
sha256sum --ignore-missing -c "${PRODUCT}_${VERSION}_SHA256SUMS"

# So far this only proves the zip you just downloaded is good.
# If you installed from the zip, these two hashes should match:
unzip -p "${PRODUCT}_${VERSION}_linux_amd64.zip" "$PRODUCT" | sha256sum
sha256sum "$(command -v "$PRODUCT")"
```

### The Important Caveat

**A valid signature proves the artifact went through the vendor's signing process. It doesn't prove the process wasn't abused.** If an attacker can drive release automation, they may be able to produce correctly signed output. Whether that happened here is exactly the kind of thing to confirm in HashiCorp's advisory rather than assume either way.

The stronger check is to compare against **hashes you recorded before the incident window**. You probably have more of these than you realize:

- `.terraform.lock.hcl` history in git
- Your artifact proxy (Artifactory, Nexus) caches with stored checksums
- Container image digests in deployment manifests, Argo CD history, or admission controller logs
- Golden AMI / base image build logs

Check whether any lock file hashes changed recently:

```bash
# Every lock-file change in the last 30 days, across the repo
git log --since="30 days ago" -p -- ':(glob)**/.terraform.lock.hcl' | grep -E '^[+-]\s+"(h1|zh):'
```

An unexpected hash change for a version that *didn't* change is a serious red flag. Investigate it before doing anything else.

### Fleet-Wide Binary Inventory

You need to know every HashiCorp binary in your environment and its hash. Here's a minimal sweep you can push via SSM, Ansible, or your EDR's live-response feature:

```bash
#!/usr/bin/env bash
# hashicorp-inventory.sh: emit hostname, path, version, sha256 for HashiCorp binaries
set -euo pipefail
HOST=$(hostname -f)
for bin in terraform vault consul nomad packer boundary waypoint; do
  while IFS= read -r path; do
    ver=$("$path" version 2>/dev/null | head -n1 | tr -d '\n' || echo "unknown")
    sum=$(sha256sum "$path" | awk '{print $1}')
    printf '%s\t%s\t%s\t%s\n' "$HOST" "$path" "$ver" "$sum"
  done < <(find / -xdev -type f -name "$bin" -perm -u+x 2>/dev/null)
done
```

Aggregate the output and group by `(version, sha256)`. Every unique version should map to exactly one hash per platform. If you see the same version with two different hashes, start your investigation there.

For package-managed installs, the OS can verify installed files against package metadata:

```bash
dpkg -V vault        # Debian/Ubuntu: no output means files match package checksums
rpm -V vault         # RHEL family: no output means no deviations
```

This catches post-install tampering. It doesn't catch a malicious package, but it's fast and worth running.

## Step 3: Rotate Secrets, Prioritized by Blast Radius

Rotation is expensive, and rotating everything at once tends to cause outages that look like attacks. I prioritize by asking: *if a malicious HashiCorp binary or CI step ran in this context, what could it read?*

**Tier 1: rotate now if there's any doubt about the binaries or CI components you ran**
- Cloud credentials injected into Terraform CI jobs (long-lived access keys especially)
- HCP Terraform / Terraform Enterprise API tokens (user, team, and organization tokens)
- Vault tokens used by CI pipelines, and any AppRole `secret_id`s distributed to them
- Credentials stored in Terraform state backends (state often contains plaintext secrets)

**Tier 2: rotate if Vault server binaries are in question**
- Vault's barrier encryption key: `vault operator rotate`
- Unseal or recovery keys: `vault operator rekey` (or `-target=recovery` for auto-unseal)
- Root tokens: revoke them, and generate new ones only when needed via `vault operator generate-root`

**Tier 3: standard hygiene**
- Developer workstation credentials where engineers ran Terraform locally during the window

Here's a quick way to find long-lived tokens in Vault that are worth reviewing:

```bash
# List token accessors and flag non-expiring or long-TTL tokens
vault list -format=json auth/token/accessors | jq -r '.[]' | while read -r acc; do
  vault token lookup -format=json -accessor "$acc" 2>/dev/null \
    | jq -r --arg a "$acc" 'select(.data.ttl == 0 or .data.ttl > 2592000)
        | [$a, .data.display_name, (.data.policies|join(",")), .data.ttl] | @tsv'
done
```

**The long-term fix is to stop having secrets worth stealing in CI.** Move Terraform pipelines to OIDC federation so jobs receive short-lived cloud credentials scoped to a single run:

```hcl
# AWS: trust GitHub Actions OIDC for a specific repo and branch only
data "aws_iam_policy_document" "gha_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:your-org/infra-live:ref:refs/heads/main"]
    }
  }
}
```

A credential-stealer that runs in a job with a 15-minute session token scoped to one repo and branch gets a lot less than one that finds a static admin key in the environment.

## Step 4: Hunt

Hunting is easier when you define the window first. Use the dates in HashiCorp's advisory, and pad them generously on both sides.

### CI: What Ran, and What Did It Talk To?

List workflow runs across repos that use Terraform or Vault during the window:

```bash
gh run list --repo your-org/infra-live --limit 500 \
  --json databaseId,workflowName,createdAt,headBranch,event,conclusion \
  | jq -r '.[] | select(.createdAt >= "WINDOW_START" and .createdAt <= "WINDOW_END")
           | [.databaseId, .workflowName, .createdAt, .headBranch, .event] | @tsv'
```

Then review the logs of those runs for:
- Downloads of HashiCorp binaries or providers (`releases.hashicorp.com`, registry fetches) and which versions came down
- Unexpected `curl`/`wget` calls, base64 blobs, or reads of `env`, `~/.aws`, `~/.vault-token`
- Steps that took noticeably longer than their historical baseline

If your runners are self-hosted, egress logs are your best evidence. Look for connections from runner subnets to destinations outside your allowlist during the window. If you *don't* have an egress allowlist for CI runners, add one. This incident shows why.

### Cloud Audit Logs: Did CI Credentials Get Used From Somewhere Else?

Stolen CI credentials usually show up as the same principal operating from an unfamiliar network. In AWS with CloudTrail in Athena:

```sql
SELECT useridentity.arn,
       sourceipaddress,
       useragent,
       eventname,
       count(*) AS calls,
       min(eventtime) AS first_seen,
       max(eventtime) AS last_seen
FROM cloudtrail_logs
WHERE useridentity.arn LIKE '%terraform-ci%'
  AND eventtime BETWEEN 'WINDOW_START' AND 'WINDOW_END'
  AND sourceipaddress NOT IN (/* your runner egress IPs / NAT gateways */)
GROUP BY 1,2,3,4
ORDER BY calls DESC;
```

Pay extra attention to `GetCallerIdentity` from new IPs (attackers almost always call it first), `ListBuckets`, `GetSecretValue`, IAM mutations, and `CreateAccessKey`.

### Vault Audit Logs: Sensitive Paths and Odd Sources

If you're shipping Vault audit logs (you are, right?), look for sensitive operations from unexpected addresses:

```bash
jq -c 'select(.type=="request")
  | select(.request.path | test("^(sys/|auth/token/create|identity/|auth/approle/role/.+/secret-id)"))
  | {time, path: .request.path, op: .request.operation,
     addr: .request.remote_address, who: .auth.display_name,
     policies: .auth.policies}' /var/log/vault/audit.log \
| grep -v -E '"addr":"(10\.20\.|10\.30\.)'   # filter your known-good networks
```

Also look for spikes in secret reads by CI identities, and any token creation by a CI role that normally only reads.

### State Backends

Terraform state is a credential store whether or not you intended it to be. Check access logs on your state buckets or HCP Terraform workspace audit trails for reads from principals or IPs that don't match your pipelines.

## What This Teaches Us About Our Own CI

It's easy to read about a vendor's CI compromise and think only about the vendor. But the reported pattern, where automation accounts ran credential-stealing code inside repositories, could happen to most engineering organizations, including mine and probably yours. A few things I'm auditing internally this week:

- **Bot account scopes.** Every automation identity should have the minimum permission set, a named owner, and a token with an expiry. "Org admin because it was easier" isn't acceptable.
- **Workflow triggers that run untrusted code with secrets.** Audit for `pull_request_target` and `workflow_run` patterns that check out PR code.
- **Default `GITHUB_TOKEN` permissions.** Set the org default to read-only, and grant write per job:

  ```yaml
  permissions:
    contents: read
  ```

- **Release signing isolation.** Signing keys should live in an HSM or KMS behind a separate, tightly controlled pipeline. Your general CI runners should never touch them.
- **Artifact provenance.** Signatures prove who signed something. Build provenance (SLSA-style attestations) shows *how* it was built, which helps answer "was the release process itself abused?"

## The 72-Hour Checklist

1. **Freeze:** pin Terraform CLI and providers, enforce `-lockfile=readonly`, hold OS packages, pin images and charts by digest, disable Renovate/Dependabot for HashiCorp, pin HashiCorp actions to SHAs.
2. **Verify:** inventory every HashiCorp binary in your environment, validate signatures, and compare against pre-incident hashes from lock files, artifact caches, and deployment history.
3. **Rotate:** start with CI-injected cloud credentials, HCP Terraform tokens, and CI Vault tokens. Move on to Vault keys if server binaries are in doubt.
4. **Hunt:** check CI run logs and egress, cloud audit logs for CI principals from unfamiliar IPs, Vault audit logs for sensitive paths, and state backend access.
5. **Read the advisory closely:** let HashiCorp's stated scope, affected repositories, and timeline refine everything above. Don't lift the freeze until HashiCorp says it's safe *and* you've confirmed the specific versions you plan to adopt.

Treat this as a rehearsal as well as a response. The organizations that handle this calmly will be the ones that already had lock files committed, digests pinned, OIDC in place of static keys, and audit logs flowing somewhere searchable. If some of those were missing for you this week, add them to the backlog before the next vendor incident.

## Sources

- [HashiCorp Urges Users to Pause Automated Terraform and Vault Upgrades After CI Attack](https://thehackernews.com/2026/12/hashicorp-urges-users-to-pause.html) (2026-12-08)
