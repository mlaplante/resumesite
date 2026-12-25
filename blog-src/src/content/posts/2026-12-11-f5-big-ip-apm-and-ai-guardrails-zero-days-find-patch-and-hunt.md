---
title: "F5 BIG-IP APM and AI Guardrails Zero-Days: Find, Patch, and Hunt"
date: 2026-12-11
category: "thought-leadership"
tags: ["f5", "big-ip", "vulnerability-management", "incident-response", "threat-hunting"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "On Wednesday, December 9, 2026, F5 disclosed two vulnerabilities that are already being exploited. They affect BIG-IP Access Policy Manager (APM), F5..."
---

On Wednesday, December 9, 2026, F5 disclosed two vulnerabilities that are **already being exploited**. They affect BIG-IP Access Policy Manager (APM), F5 AI Guardrails, and F5 AI Red Team. One is described as a critical remote code execution flaw in BIG-IP. When a vendor says "actively exploited" on the same day it publishes an advisory, your patch window has already closed. You are now running an incident response process that happens to include a patch step.

I've run this playbook for BIG-IP more times than I'd like. The appliance sits at the edge, terminates TLS, brokers authentication, and often has a management plane that someone exposed "temporarily" in 2019. That combination makes it a favorite target. This post walks through how I'd handle this one: find every instance, patch in the right order, and hunt on the assumption that exposed boxes were touched.

## What We Actually Know (and What We Don't)

Let's be disciplined about facts, because bad assumptions waste hours during an incident.

**Known from the disclosure:**

- **Two vulnerabilities are under active exploitation**, per F5.
- **CVE-2026-144435** affects the **Web Interface of F5 AI Guardrails and F5 AI Red Team**. It is scored **CVSS v3 6.5 / CVSS v4 8.5**.
- CVE-2026-144435's exploitability is tied to the configuration setting **`CAI_MODERATOR_ALLOW_WORKFLOW_PRIVATE_URL`**.
- The second flaw is described as a **critical BIG-IP RCE** affecting **BIG-IP APM**.

**Not stated in the summary I'm working from. Confirm these in F5's advisory before acting:**

- The CVE identifier and CVSS score for the APM RCE
- Affected and fixed version ranges for each product
- Whether F5 published interim mitigations, such as an iRule, a configuration change, or a feature disable
- Vendor-published indicators of compromise

I'm not going to guess version numbers or IOCs here. If your team is pattern-matching on numbers from a blog post instead of the advisory, stop and go read the advisory. Everything below is built so you can plug in the vendor's specifics once you have them.

## Hour One: Triage Priorities

Before anyone touches a CLI, set the order of operations:

1. **Inventory.** Find every BIG-IP with APM provisioned, and every AI Guardrails / AI Red Team deployment.
2. **Classify exposure.** Separate internet-facing APM virtual servers, internet-facing management interfaces, and internal-only instances.
3. **Preserve evidence on exposed systems** before patching. Take a qkview and a UCS, and copy logs off the box.
4. **Patch or mitigate**, internet-facing first.
5. **Hunt** on everything that was exposed during the exploitation window.

Step 3 gets skipped constantly. Patching reboots into a new volume, and logs rotate. If you patch first and hunt second, you may be hunting through a cleaner box than the one that got hit.

## Finding Exposed Instances

### From the outside in

Start with what an attacker sees. APM endpoints have recognizable fingerprints. The `/my.policy` path and the `MRHSession` / `LastMRH_Session` cookies are classic tells.

```bash
#!/usr/bin/env bash
# apm_fingerprint.sh - check a list of external hostnames for APM and exposed TMUI
# Usage: ./apm_fingerprint.sh hosts.txt

while read -r host; do
  [[ -z "$host" ]] && continue

  apm=$(curl -skI --max-time 8 "https://${host}/my.policy" \
        | grep -iE 'MRHSession|LastMRH_Session|F5_ST' | head -1)

  tmui=$(curl -sk --max-time 8 -o /dev/null -w '%{http_code}' \
        "https://${host}/tmui/login.jsp")

  printf '%-40s APM:%-5s TMUI:%s\n' "$host" \
    "$([[ -n $apm ]] && echo yes || echo no)" "$tmui"
done < "$1"
```

Feed it everything: your DNS zone exports, certificate transparency results for your domains, and your cloud public IP inventory. A `200` on `/tmui/login.jsp` from the internet is its own emergency, separate from this advisory. The management plane should never be publicly reachable.

Also check your external attack surface management tool or Shodan/Censys for your ASNs and IP ranges. You want the list an attacker would build, not the list in your CMDB.

### From the inside out: fleet inventory via iControl REST

Once you have candidate hosts, pull authoritative version and provisioning data. Here's the script I keep around for this. It reads a host list and reports version and whether APM is provisioned:

```python
#!/usr/bin/env python3
"""bigip_inventory.py - report version and APM provisioning across a BIG-IP fleet."""
import csv
import getpass
import sys

import requests
import urllib3

urllib3.disable_warnings()  # many fleets still use self-signed mgmt certs; fix that later


def get_token(host, user, pw):
    r = requests.post(
        f"https://{host}/mgmt/shared/authn/login",
        json={"username": user, "password": pw, "loginProviderName": "tmos"},
        verify=False, timeout=15,
    )
    r.raise_for_status()
    return r.json()["token"]["token"]


def query(host, token, path):
    r = requests.get(
        f"https://{host}{path}",
        headers={"X-F5-Auth-Token": token},
        verify=False, timeout=15,
    )
    r.raise_for_status()
    return r.json()


def main(hostfile):
    user = input("Username: ")
    pw = getpass.getpass()
    writer = csv.writer(sys.stdout)
    writer.writerow(["host", "version", "build", "apm_level"])

    for host in open(hostfile).read().split():
        try:
            tok = get_token(host, user, pw)
            ver = query(host, tok, "/mgmt/tm/sys/version")
            entries = next(iter(ver["entries"].values()))["nestedStats"]["entries"]
            version = entries["Version"]["description"]
            build = entries["Build"]["description"]

            prov = query(host, tok, "/mgmt/tm/sys/provision")
            apm = next((p["level"] for p in prov["items"] if p["name"] == "apm"), "none")
            writer.writerow([host, version, build, apm])
        except Exception as e:  # keep going; one dead box shouldn't stop the sweep
            writer.writerow([host, "ERROR", str(e)[:60], ""])


if __name__ == "__main__":
    main(sys.argv[1])
```

Any row where `apm_level` is not `none` goes on the APM list. Then compare `version` against the affected ranges in F5's advisory.

If you'd rather do it by hand on a single box:

```bash
tmsh show sys version
tmsh list sys provision apm level
tmsh list apm profile access one-line   # which access profiles exist
tmsh list ltm virtual one-line | grep -F '<access-profile-name>'   # which VIPs use it; repeat for each profile above
```

That last command matters. It searches by profile name because a virtual server's config doesn't show the profile type. Both list commands cover only the current folder, so if you use other partitions, run them recursively from the root, for example `tmsh -q -c "cd /; list ltm virtual recursive one-line"`. APM being provisioned doesn't mean it's exposed. A virtual server with an access profile attached and a public destination address is where your risk actually is.

### AI Guardrails and AI Red Team: check the configuration flag

For CVE-2026-144435, the disclosure ties exploitation to the `CAI_MODERATOR_ALLOW_WORKFLOW_PRIVATE_URL` setting. Packaging varies by deployment, so search wherever your configuration actually lives:

```bash
# Kubernetes
kubectl get deploy,sts,cm,secret -A -o yaml \
  | grep -n -B3 -A1 'CAI_MODERATOR_ALLOW_WORKFLOW_PRIVATE_URL'

# Docker / Compose hosts
for c in $(docker ps -q); do
  docker inspect "$c" --format '{{.Name}} {{range .Config.Env}}{{println .}}{{end}}' \
    | grep -H --label="$c" CAI_MODERATOR_ALLOW_WORKFLOW_PRIVATE_URL
done

# Config repos (Helm values, Terraform, Ansible)
git grep -n 'CAI_MODERATOR_ALLOW_WORKFLOW_PRIVATE_URL'
```

The exact vulnerable condition and the safe value are in F5's advisory, so confirm there. From its name, the setting appears to control whether workflows may reach private URLs. Settings like that should be off unless a documented business need says otherwise.

Whatever the advisory says, apply defense-in-depth egress control on these workloads now. Block access to cloud metadata endpoints and internal management ranges, so that a "reach a private URL" behavior can't reach anything worth stealing:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: guardrails-restrict-egress
  namespace: ai-guardrails        # adjust to your namespace
spec:
  podSelector: {}
  policyTypes: ["Egress"]
  egress:
    - to:
        - ipBlock:
            cidr: 0.0.0.0/0
            except:
              - 169.254.169.254/32   # cloud metadata
              - 10.0.0.0/8
              - 172.16.0.0/12
              - 192.168.0.0/16
    - to:                            # allow DNS
        - namespaceSelector: {}
      ports:
        - { protocol: UDP, port: 53 }
        - { protocol: TCP, port: 53 }
```

Tune the `except` list to fit your environment. If the service legitimately needs one internal endpoint, allow that one explicitly rather than the whole RFC 1918 space.

## Patching BIG-IP Without Making It Worse

### Preserve evidence first

On every internet-exposed box, before you install anything:

```bash
# Config backup
tmsh save sys ucs /var/local/ucs/pre-patch-$(hostname)-$(date +%F).ucs

# Diagnostic snapshot (also useful if you open a case with F5)
qkview -f /shared/tmp/pre-patch-$(hostname).qkview

# Raw logs, before rotation or reboot
tar czf /shared/tmp/logs-$(hostname)-$(date +%F).tgz \
  /var/log/apm* /var/log/ltm* /var/log/audit* /var/log/secure* \
  /var/log/restjavad* /var/log/httpd/ /var/log/auditd/ 2>/dev/null
```

Copy all of it off the appliance with `scp` to your evidence store and hash it. If the box is compromised, the box itself is not a trustworthy place to keep the evidence.

### Install to an inactive volume

BIG-IP's volume-based upgrades are your friend. Install to a spare boot location, then reboot into it. That leaves your rollback path intact.

```bash
# Upload the fixed image (and its .md5) to /shared/images first, then verify:
md5sum -c /shared/images/<fixed-image>.iso.md5

# Full release image:
tmsh install sys software image <fixed-image>.iso volume HD1.2 create-volume
# Or, if F5's fix is a Hotfix-BIGIP-*.iso file:
tmsh install sys software hotfix <hotfix-file>.iso volume HD1.2 create-volume
tmsh show sys software status    # wait for "complete"

# For HA pairs: patch the STANDBY first
tmsh show cm failover-status
tmsh reboot volume HD1.2
```

For an HA pair, the order is:

1. Patch and reboot the standby.
2. Verify it.
3. Fail over with `tmsh run sys failover standby` on the active.
4. Patch the former active.

Don't run a config sync between mixed versions unless the release notes say it's supported.

### If you can't patch today

Reduce exposure while you schedule the maintenance:

```bash
# Lock management GUI/API to admin networks only
tmsh modify sys httpd allow replace-all-with { 10.20.30.0/24 }
tmsh modify sys sshd allow replace-all-with { 10.20.30.0/24 }

# Ensure self IPs don't expose management services on data-plane interfaces
tmsh list net self one-line | grep -i allow-service
tmsh modify net self <external-self-ip> allow-service none

tmsh save sys config
```

These steps harden the management plane. They do **not** necessarily mitigate an APM data-plane RCE. If F5 published a specific interim mitigation for the APM flaw, apply exactly that. If they didn't, the remaining choice is to restrict access to the APM virtual server (geo or IP allowlisting, an upstream WAF) or take it offline. That's a business conversation, and it should happen in the first hour, not the third day.

## Hunting: Assume the Exposed Boxes Were Touched

Active exploitation plus an internet-facing APM VIP means your default position is "potentially compromised until shown otherwise." I don't have vendor IOCs to quote here, so check F5's advisory for them. The hunt below is behavior-based and works regardless.

### 1. Who's been talking to APM?

```bash
# Top source IPs creating APM sessions
grep -h "New session from client IP" /var/log/apm* \
  | grep -oE 'client IP [0-9.]+' | awk '{print $3}' \
  | sort | uniq -c | sort -rn | head -50

# Spikes in access policy errors (often noisy during exploitation attempts)
grep -hiE "error|failed|unexpected" /var/log/apm* \
  | awk '{print $1, $2, $3}' | cut -c1-12 | uniq -c | sort -k1 -rn | head
```

Cross-reference the top talkers against your threat intel and your normal user geography. A burst of brand-new IPs hitting APM in the days around disclosure deserves a close look.

### 2. Configuration and account changes

Attackers who land on a BIG-IP love persistence that looks like administration: a new user, a modified iRule, an SSH key.

```bash
# Audit trail of tmsh/REST changes
grep -hE "tmsh|icrd|restjavad" /var/log/audit* | grep -viE "list|show" | tail -200

# Local accounts and roles
tmsh list auth user one-line

# SSH authorized keys (root and admin)
ls -la /root/.ssh/ /home/*/.ssh/ 2>/dev/null
cat /root/.ssh/authorized_keys

# iRules: diff against your known-good config in source control
tmsh -q -c "cd /; list ltm rule recursive" > /shared/tmp/irules-now.txt
```

The iRule diff is the one I'd prioritize. A malicious iRule on a VIP can silently harvest credentials from every login, and it survives a software upgrade because it's *configuration*. Patching does not remove it. If you don't keep BIG-IP config in version control, compare against your oldest UCS backup you trust.

### 3. Filesystem and process anomalies

```bash
# Recently modified files in common drop locations
find /var/tmp /tmp /shared/tmp /usr/local/www /config -xdev -type f -mtime -30 \
  -printf '%TY-%Tm-%Td %TH:%TM %u %p\n' 2>/dev/null | sort

# Package integrity drift (noisy; focus on binaries and web content)
rpm -Va 2>/dev/null | grep -E '^..5' | grep -vE '\.conf$|/config/'

# Unexpected listeners and outbound connections
ss -antp | grep -vE '127\.0\.0\.1|::1'

# Scheduled persistence
crontab -l; ls -la /etc/cron.* /var/spool/cron/ 2>/dev/null
```

A BIG-IP should not be initiating outbound connections to random internet hosts. Any outbound session from the management or data plane that you can't explain gets escalated.

### 4. SIEM-side sweep

If APM logs ship to your SIEM, run the hunt across the whole fleet at once. A Splunk-flavored example:

```spl
index=network sourcetype=f5:bigip:apm:syslog earliest=-60d "New session from client IP"
| rex "client IP (?<src_ip>\d+\.\d+\.\d+\.\d+)"
| stats count dc(host) as bigips earliest(_time) as first latest(_time) as last by src_ip
| where first > relative_time(now(), "-14d") AND bigips > 1
| sort - count
```

This surfaces source IPs that are *new* in the last two weeks and hit multiple appliances. That pattern points to scanning or exploitation rather than ordinary users.

## If You Find Something

APM brokers authentication, so a compromised APM means assumed credential exposure. The response goes beyond "patch and move on":

- **Rebuild, don't clean.** Reinstall to a fresh volume and restore configuration from a *known-good* UCS predating the suspected compromise. Then re-review the iRules.
- **Kill active sessions.** Terminate existing APM sessions (`sessiondump` handles this on most versions; verify the syntax on yours) so stolen session tokens become useless.
- **Rotate everything the box touched.** That means local admin and root passwords, iControl REST tokens, the AD/LDAP bind accounts used by access policies, RADIUS secrets, and the private keys for certificates served by that device.
- **Force password resets** for users who authenticated through APM during the exposure window, and review MFA enrollment changes for the same population.
- **Open a case with F5** and attach your pre-patch qkview.

## Takeaways

- **Read the advisory before you act.** The APM RCE's CVE, fixed versions, and any interim mitigations must come from F5, not from secondhand summaries.
- **Inventory by behavior, not by CMDB.** Fingerprint APM externally, then confirm provisioning and versions through iControl REST.
- **Check `CAI_MODERATOR_ALLOW_WORKFLOW_PRIVATE_URL`** across every AI Guardrails and AI Red Team deployment, and lock down egress regardless of what you find.
- **Preserve evidence, then patch.** Take a qkview, a UCS, and the logs, and move them off the box. Install fixes to an inactive volume, standby first.
- **Patching doesn't evict an attacker.** Hunt for iRule tampering, new accounts, SSH keys, and outbound connections on anything that was exposed.
- **Fix the chronic problem too.** If this sweep turned up a management interface reachable from the internet, that is the real finding. Close it permanently.

Edge appliances will keep getting zero-days. The teams that handle them well aren't faster at reading CVEs. They already have the inventory script, the evidence checklist, and the HA patch order written down before the advisory drops. If you didn't have those this week, build them while the pain is fresh.

## Sources

- [F5 Warns of Two Actively Exploited Flaws, Including Critical BIG-IP RCE Vulnerability](https://thehackernews.com/2026/12/f5-warns-of-two-actively-exploited.html) (2026-12-10)
