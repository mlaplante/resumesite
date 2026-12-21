---
title: "Keycloak Auth Bypass Under Active Attack: Find Exposed Instances, Patch, and Hunt Takeovers"
date: 2026-12-21
category: "thought-leadership"
tags: ["keycloak", "identity", "incident-response", "threat-hunting", "vulnerability-management"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Your identity provider holds the keys to everything else. When it fails, the damage spreads to every application that trusts its tokens. That is why..."
---

Your identity provider holds the keys to everything else. When it fails, the damage spreads to every application that trusts its tokens.

That is why the latest Keycloak news deserves your attention this week. According to a BleepingComputer report, a **critical authentication bypass in Keycloak is reportedly being exploited in the wild**. It lets attackers take over user accounts, **including administrator accounts**, without knowing the password and without completing MFA.

Read that last part again. MFA is the control most of us lean on when passwords leak. A bypass that skips it changes your threat model.

In this post I'll walk through the response playbook I'd run across a Keycloak estate:

1. Find every instance, including the ones nobody told you about.
2. Patch, with a plan.
3. Shrink the attack surface now, before and after patching.
4. Hunt for account takeovers using Keycloak's own event data.
5. Contain properly, so a patched server doesn't keep honoring an attacker's sessions.

## What We Know and What You Need to Confirm

As of this writing, the public reporting establishes three things:

- The flaw is a critical authentication bypass in Keycloak.
- It is reportedly being exploited in attacks.
- Successful exploitation allows account takeover, including admin accounts, without the password or MFA.

I'm deliberately **not** listing a CVE ID, affected version ranges, fixed versions, or a severity score here. Pull those from the **official Keycloak security advisory**. If you run a downstream distribution, also check your vendor's advisory. That includes the Red Hat build of Keycloak, older Red Hat SSO deployments, or packaged Helm charts and container images. Downstream builds often have their own version numbering and patch timelines.

Everything below works regardless of the specific bug. It focuses on exposure, patching mechanics, and detecting the outcome: unauthorized access to accounts.

## Step 1: Find Every Keycloak Instance

In most organizations I've worked with, the "official" Keycloak is not the only one. You'll find a dev realm someone stood up for a proof of concept, a vendor appliance with Keycloak embedded, and a Helm release in a forgotten namespace. Attackers scanning the internet will find those before your CMDB does.

### Fingerprint from the outside

Every Keycloak instance has a `master` realm, and every realm publishes an OIDC discovery document. That makes fingerprinting reliable. Quarkus-based Keycloak serves paths at the root. Legacy WildFly-based deployments, and anyone who kept the old behavior, use an `/auth` prefix.

```bash
#!/usr/bin/env bash
# kc-probe.sh — fingerprint Keycloak and check admin console exposure
# Usage: ./kc-probe.sh hosts.txt > keycloak-inventory.csv

echo "host,prefix,issuer,admin_console_status,master_realm_status"
while read -r host; do
  [[ -z "$host" ]] && continue
  for prefix in "" "/auth"; do
    base="https://${host}${prefix}"
    body=$(curl -sk --max-time 5 "${base}/realms/master/.well-known/openid-configuration")
    issuer=$(echo "$body" | jq -r '.issuer // empty' 2>/dev/null)
    if [[ -n "$issuer" ]]; then
      admin=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 "${base}/admin/master/console/")
      master=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 "${base}/realms/master/account/")
      echo "${host},${prefix:-/},${issuer},${admin},${master}"
    fi
  done
done < "$1"
```

Feed it your external DNS zone exports, certificate transparency results for your domains, and your cloud load balancer inventory. Two columns matter most:

- **`admin_console_status`**: a `200` from the internet means your admin console is publicly reachable.
- **`master_realm_status`**: if the master realm's endpoints answer from the internet, anyone can attempt to authenticate as a master-realm admin.

Also run equivalent searches on internet-scan platforms such as Shodan or Censys. Look for Keycloak's login page title and markup on your organization's netblocks. Attackers are doing exactly this.

### Sweep Kubernetes and container hosts

```bash
# Every pod running a Keycloak-ish image, across all namespaces
kubectl get pods -A -o json | jq -r '
  .items[] | . as $p | .spec.containers[]
  | select(.image | test("keycloak|rhbk|rh-sso|sso7"; "i"))
  | "\($p.metadata.namespace)\t\($p.metadata.name)\t\(.image)"'

# Ingresses routing to anything Keycloak-shaped
kubectl get ingress -A -o json | jq -r '
  .items[] | . as $i | .spec.rules[]? | .host as $h | .http.paths[]?
  | select(.backend.service.name | test("keycloak|sso|auth|iam"; "i"))
  | "\($i.metadata.namespace)\t\($h)\t\(.path)\t\(.backend.service.name)"'
```

On VMs and bare Docker hosts:

```bash
docker ps --format '{{.Names}}\t{{.Image}}' | grep -iE 'keycloak|rhbk|sso'
```

### Get the actual running version

Image tags lie, especially `latest` or a custom internal tag. Ask the binary directly. On Quarkus-based distributions:

```bash
kubectl exec -n iam deploy/keycloak -- /opt/keycloak/bin/kc.sh --version
```

Record the output alongside the inventory. Then compare each instance against the affected and fixed versions **in the advisory**. Don't trust a blog post, including this one, for those numbers.

## Step 2: Patch With a Plan

Keycloak upgrades are usually straightforward. Still, they touch the database schema, and your IdP is a tier-zero dependency, so a little rigor pays off.

**Before you upgrade:**

```bash
# 1. Snapshot the database (Postgres example)
pg_dump -Fc -h db.internal -U keycloak keycloak > keycloak-pre-patch-$(date +%F).dump

# 2. Preserve event data for the hunt (see Step 4). Do this BEFORE anything purges it.
psql -h db.internal -U keycloak -d keycloak -c \
  "\copy (SELECT * FROM event_entity) TO 'event_entity.csv' CSV HEADER"
psql -h db.internal -U keycloak -d keycloak -c \
  "\copy (SELECT * FROM admin_event_entity) TO 'admin_event_entity.csv' CSV HEADER"

# 3. Export realm config for a diff baseline
kubectl exec -n iam deploy/keycloak -- /opt/keycloak/bin/kc.sh export \
  --dir /tmp/realm-export --users skip
```

That second step is easy to forget. Keycloak expires stored events based on each realm's configured expiration. You do not want routine housekeeping eating your forensic evidence mid-incident.

**During the upgrade:**

- Pin to the **exact fixed version** from the advisory. Avoid floating tags.
- If you run a clustered deployment, read the release notes for the target version. Some upgrades require a full stop rather than a rolling restart, because cache and schema changes can make mixed-version clusters unsafe.
- Watch startup logs for schema migration completion before routing traffic.

```yaml
# Helm values snippet: pin by digest, not tag
image:
  repository: quay.io/keycloak/keycloak
  # Use the fixed version from the advisory, then pin the digest
  tag: "<FIXED_VERSION_FROM_ADVISORY>"
  digest: "sha256:<digest-you-verified>"
```

**After the upgrade:** re-run `kc.sh --version` on every pod and confirm the result matches the advisory. Then move on to containment (Step 5). Patching stops new exploitation. It does **not** invalidate sessions or tokens an attacker already obtained.

## Step 3: Shrink the Attack Surface Now

These controls won't substitute for the patch. If the bypass lives in the login flow, any realm you expose is in scope. What they do is sharply reduce the blast radius, and they're good hygiene anyway.

### Don't expose the master realm or admin console to the internet

Your end users almost never live in the `master` realm. Your Keycloak administrators do. If `master` is reachable only from a management network, an internet-based attacker can't use an admin takeover to get into the console.

Here's an NGINX front-end pattern that exposes only what public clients need:

```nginx
# Internal admin/ops networks
geo $kc_admin_allowed {
    default        0;
    10.20.0.0/16   1;   # corp VPN
    10.50.10.0/24  1;   # bastion subnet
}

server {
    listen 443 ssl;
    server_name sso.example.com;

    # Admin console and admin REST API: internal only
    location /admin/ {
        if ($kc_admin_allowed = 0) { return 404; }
        proxy_pass http://keycloak:8080;
    }

    # Master realm: internal only (admins authenticate here)
    location /realms/master/ {
        if ($kc_admin_allowed = 0) { return 404; }
        proxy_pass http://keycloak:8080;
    }

    # Public realms and static assets
    location /realms/  { proxy_pass http://keycloak:8080; }
    location /resources/ { proxy_pass http://keycloak:8080; }

    # Everything else (metrics, health, legacy paths): not on the public edge
    location / { return 404; }

    proxy_set_header Host              $host;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Two notes:

- If you use the `/auth` prefix, adjust paths accordingly.
- Make sure Keycloak trusts the proxy headers so its event logs record real client IPs. On recent releases that means `--proxy-headers=xforwarded` (or `forwarded`). Without it, every event shows your proxy's IP and the hunt below gets much harder.

### Split the admin hostname

Recent Keycloak releases support serving the admin console on a separate hostname. For example, set `--hostname-admin=https://kc-admin.internal.example.com` and only resolve that name on internal DNS. Check your version's hostname documentation, because the options changed across releases. Combined with the proxy rules above, this makes the admin plane invisible from the internet.

### Move management endpoints off the public port

Health and metrics should live on the management interface (port 9000 by default in recent versions). They should not be reachable through your public ingress.

## Step 4: Hunt for Account Takeovers

The bug lets attackers skip authentication factors, so you won't see a flood of failed logins. You'll see successful logins that shouldn't have happened, followed by attacker activity. That shapes the hunt.

### First, confirm you have data

Keycloak only stores events if you turned that on per realm. There are two kinds:

- **User events**: logins, credential changes, and so on.
- **Admin events**: configuration changes made through the admin API. "Include representation" captures the actual payload.

Check quickly:

```bash
kcadm.sh config credentials --server https://kc-admin.internal.example.com \
  --realm master --user "$KC_ADMIN"

for realm in $(kcadm.sh get realms --fields realm --format csv --noquotes); do
  kcadm.sh get realms/$realm --fields realm,eventsEnabled,adminEventsEnabled,adminEventsDetailsEnabled,eventsExpiration
done
```

If events were disabled, turn them on **now** for all realms. Make sure the `jboss-logging` event listener ships to your SIEM. For historical activity, fall back to reverse proxy and load balancer logs (more on that below).

Also check whether events were **recently disabled**. Turning off auditing is a classic post-compromise move, and it shows up as a `REALM` update in admin events, assuming admin events were on when it happened.

### Hunt 1: Credential and MFA tampering

After taking over an account, attackers commonly entrench. They change the password, register their own OTP or WebAuthn device, or remove the victim's.

```sql
-- PostgreSQL; event_time is epoch milliseconds
SELECT to_timestamp(e.event_time / 1000) AS ts,
       r.name        AS realm,
       e.type,
       u.username,
       e.ip_address,
       e.client_id,
       e.details_json
FROM event_entity e
LEFT JOIN realm r       ON r.id = e.realm_id
LEFT JOIN user_entity u ON u.id = e.user_id
WHERE e.event_time > extract(epoch FROM now() - interval '30 days') * 1000
  AND e.type IN ('UPDATE_PASSWORD', 'RESET_PASSWORD', 'SEND_RESET_PASSWORD',
                 'UPDATE_TOTP', 'REMOVE_TOTP',
                 'UPDATE_CREDENTIAL', 'REMOVE_CREDENTIAL',
                 'UPDATE_EMAIL', 'IMPERSONATE')
ORDER BY e.event_time DESC;
```

Event type names have shifted somewhat across versions. Run `SELECT DISTINCT type FROM event_entity;` first to see what your deployment actually emits.

### Hunt 2: First-seen IPs for privileged users

Build a per-user IP baseline, then flag recent first appearances. Prioritize the `master` realm and anyone holding admin roles.

```sql
WITH login_ips AS (
  SELECT e.realm_id, e.user_id, e.ip_address,
         min(e.event_time) AS first_seen,
         max(e.event_time) AS last_seen,
         count(*)          AS logins
  FROM event_entity e
  WHERE e.type IN ('LOGIN', 'CODE_TO_TOKEN', 'REFRESH_TOKEN')
  GROUP BY 1, 2, 3
)
SELECT r.name AS realm, u.username, l.ip_address,
       to_timestamp(l.first_seen / 1000) AS first_seen,
       to_timestamp(l.last_seen / 1000)  AS last_seen,
       l.logins
FROM login_ips l
JOIN realm r       ON r.id = l.realm_id
JOIN user_entity u ON u.id = l.user_id
WHERE l.first_seen > extract(epoch FROM now() - interval '14 days') * 1000
ORDER BY (r.name = 'master') DESC, l.first_seen DESC;
```

Enrich the IPs with your threat intel and geo/ASN data. An admin who has always logged in from the corporate VPN and suddenly appears from a hosting provider is your lead.

### Hunt 3: Admin-plane changes

If an attacker reached an admin account, look for the changes that create persistence or widen access:

```sql
SELECT to_timestamp(a.admin_event_time / 1000) AS ts,
       a.realm_id,
       a.operation_type,
       a.resource_type,
       a.resource_path,
       a.auth_user_id,
       a.auth_realm_id,
       a.ip_address,
       left(a.representation, 500) AS representation
FROM admin_event_entity a
WHERE a.admin_event_time > extract(epoch FROM now() - interval '30 days') * 1000
  AND a.resource_type IN (
      'REALM_ROLE_MAPPING', 'CLIENT_ROLE_MAPPING', 'GROUP_MEMBERSHIP',  -- privilege grants
      'USER',                                                           -- new/modified users
      'CLIENT', 'CLIENT_SCOPE', 'PROTOCOL_MAPPER',                      -- new clients, token claim tampering
      'IDENTITY_PROVIDER', 'IDENTITY_PROVIDER_MAPPER',                  -- rogue external IdP
      'AUTH_FLOW', 'AUTH_EXECUTION', 'AUTH_EXECUTION_FLOW',             -- MFA downgraded in flows
      'AUTHENTICATOR_CONFIG', 'REQUIRED_ACTION',
      'COMPONENT', 'USER_FEDERATION_PROVIDER',                          -- key providers, LDAP changes
      'REALM')                                                          -- events disabled, settings changed
ORDER BY a.admin_event_time DESC;
```

The highest-signal patterns, in my experience:

- **A new client with a service account and admin roles.** It survives password resets and MFA re-enrollment.
- **A new identity provider** with auto-linking or first-broker-login settings that let an external account sign in as an existing user.
- **Authentication flow edits** that make OTP "alternative" instead of "required," or remove a condition.
- **Protocol mapper changes** that inject roles or groups into tokens for downstream apps.
- **Role mappings granting `realm-admin` or master `admin`** to an account nobody recognizes.

### Hunt 4: Audit who holds admin power right now

Event logs show history. You also need the current state. This script enumerates direct holders of the most powerful roles, their creation time, their credentials, and their active sessions.

```python
#!/usr/bin/env python3
"""kc_priv_audit.py - enumerate Keycloak admin-role holders and recent credential changes.

Env: KC_URL (e.g. https://kc-admin.internal.example.com), KC_CLIENT_ID, KC_CLIENT_SECRET
The client must be a confidential client in the master realm with a service account
that has read access to all realms (for example, the master 'admin' role, used temporarily).
"""
import os
import datetime as dt
import requests

KC = os.environ["KC_URL"].rstrip("/")
RECENT = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=30)


def ts(ms):
    return dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc) if ms else None


def get_token():
    r = requests.post(
        f"{KC}/realms/master/protocol/openid-connect/token",
        data={"grant_type": "client_credentials",
              "client_id": os.environ["KC_CLIENT_ID"],
              "client_secret": os.environ["KC_CLIENT_SECRET"]},
        timeout=10)
    r.raise_for_status()
    return r.json()["access_token"]


S = requests.Session()
S.headers["Authorization"] = f"Bearer {get_token()}"


def api(path, **params):
    r = S.get(f"{KC}/admin/realms{path}", params=params, timeout=15)
    r.raise_for_status()
    return r.json()


def report_user(realm, user, why):
    created = ts(user.get("createdTimestamp"))
    creds = api(f"/{realm}/users/{user['id']}/credentials")
    sessions = api(f"/{realm}/users/{user['id']}/sessions")
    flags = []
    if created and created > RECENT:
        flags.append("NEW_ACCOUNT")
    for c in creds:
        cd = ts(c.get("createdDate"))
        if cd and cd > RECENT:
            flags.append(f"RECENT_{c['type'].upper()}")
    print(f"[{realm}] {user['username']:<30} via={why:<25} created={created} "
          f"creds={[c['type'] for c in creds]} sessions={len(sessions)} "
          f"flags={','.join(flags) or '-'}")
    for s in sessions:
        print(f"      session ip={s.get('ipAddress')} start={ts(s.get('start'))} "
              f"last={ts(s.get('lastAccess'))}")


# 1. Master realm super-admins
for u in api("/master/roles/admin/users", max=500):
    report_user("master", u, "master:admin")

# 2. Per-realm realm-admin holders
for realm in [r["realm"] for r in api("")]:
    rm = api(f"/{realm}/clients", clientId="realm-management")
    if not rm:
        continue
    for u in api(f"/{realm}/clients/{rm[0]['id']}/roles/realm-admin/users", max=500):
        report_user(realm, u, "realm-management:realm-admin")
```

A caveat: this catches **direct** role assignments only. Admin power can also arrive through group membership or composite roles. Extend the script to walk `/roles/{role}/groups` and group members, or cross-check with the admin role-mapping events from Hunt 3.

### Hunt 5: Edge logs when Keycloak logs are thin

If events weren't enabled, your reverse proxy or load balancer logs are the next-best source. Look for:

- External source IPs hitting `/admin/realms/...`. Each hit is an admin API call, and the method tells you whether it was a read or a write.
- Successful `POST`s to `/realms/master/protocol/openid-connect/token` from unfamiliar IPs.
- Spikes of unusual requests against login and authentication endpoints around the time exploitation was reported.

### Don't stop at Keycloak

A taken-over IdP account means the attacker could sign in to **every relying application** that user can reach. For each suspicious account, pull the user's subject (`sub`) or username and search the downstream applications' logs for the same window. Cover your Kubernetes API (if it uses OIDC), Grafana, Git hosting, internal portals, and cloud federation.

## Step 5: Contain After You Patch

Order matters. **Patch first, then evict.** If you kill sessions on a vulnerable server, the attacker can simply come back in.

```bash
TOKEN=$(...)   # admin token obtained from the internal admin hostname
KC=https://kc-admin.internal.example.com

# 1. Log out every session in an affected realm
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
  "$KC/admin/realms/myrealm/logout-all"

# 2. Set a not-before policy so previously issued tokens are rejected
#    (use the admin console: Sessions > Revocation > Set to now, then Push,
#     or PUT the realm's notBefore via the admin API)

# 3. Rotate secrets for confidential clients, starting with any that hold admin roles
CID=$(curl -s -H "Authorization: Bearer $TOKEN" \
  "$KC/admin/realms/myrealm/clients?clientId=my-backend" | jq -r '.[0].id')
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
  "$KC/admin/realms/myrealm/clients/$CID/client-secret"
```

Beyond that:

- **Offline sessions and long-lived refresh tokens** deserve special attention. Verify that your logout and revocation steps actually cover them in your version.
- **For suspected admin compromise, rotate realm signing keys.** Add a new key provider with higher priority, let clients pick up the new JWKS, then disable and remove the old keys. This is the heavy-handed but definitive way to invalidate everything an attacker might hold.
- **For every confirmed-compromised account:** reset the password, delete and re-enroll all MFA credentials through a verified out-of-band process, and remove unrecognized credentials.
- **Revert persistence.** Delete rogue clients, IdPs, and users. Restore authentication flows and protocol mappers. Diff against the pre-patch realm export you took in Step 2.
- **Rotate the bootstrap and break-glass admin credentials** for the master realm, regardless of what the hunt finds.

## The Checklist

If you only skim one section, make it this one:

- [ ] Inventory every Keycloak instance: external scan, Kubernetes, container hosts, vendor appliances.
- [ ] Confirm the running version with `kc.sh --version`, compared against the **official advisory**.
- [ ] Back up the database and **export event tables** before anything purges them.
- [ ] Upgrade to the fixed version from the advisory, pinned by digest.
- [ ] Block the `master` realm and `/admin/` from the internet. Split the admin hostname.
- [ ] Ensure Keycloak records real client IPs via proxy header configuration.
- [ ] Enable user and admin events, with representations, on every realm. Ship them to your SIEM.
- [ ] Hunt for credential and MFA changes, first-seen admin IPs, privilege grants, new clients and IdPs, and auth-flow edits.
- [ ] Audit current admin-role holders, including group and composite paths.
- [ ] After patching, revoke sessions and tokens, rotate client secrets, and rotate signing keys if admins were touched.
- [ ] Extend the investigation to downstream applications for any compromised identity.

An MFA bypass in your identity provider is about as bad as it gets, because it quietly undoes the control everyone assumes is protecting them. The response doesn't need to be heroic, though. It needs to be thorough: know where your IdPs are, patch quickly, keep the admin plane off the internet, and make sure your audit trail was already recording before you needed it. If this incident shows you that events were never enabled, fixing that is one of the most valuable things you'll do this quarter.

## Sources

- [Critical Keycloak flaw reportedly exploited to hijack accounts](https://www.bleepingcomputer.com/news/security/critical-keycloak-flaw-reportedly-exploited-to-hijack-accounts/) (2026-12-21)
