---
title: "BunkerBuster: Find, Patch, and Verify Linux Hosts Leaking SSH Past IPv6 Firewall Rules"
date: 2026-12-31
category: "thought-leadership"
tags: ["linux", "ipv6", "ssh", "vulnerability-management", "firewall", "incident-response"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Most of us treat a host firewall rule as a fact. If the ruleset says SSH is dropped from the internet, we mark the control as working and move on...."
---

Most of us treat a host firewall rule as a fact. If the ruleset says SSH is dropped from the internet, we mark the control as working and move on. BunkerBuster, tracked as CVE-2026-157642, breaks that assumption: your rules can be correct and the service can still be reachable.

According to reporting from December 29, 2026, researchers at Ikotas Labs demonstrated that a Linux kernel flaw can let traffic from the public IPv6 internet reach an SSH service that the server's own firewall blocks. It also **needs its own fix**, separate from an earlier IPv6 firewall bypass patched this month. If you already closed a ticket for that one, you are not done.

## What We Know and What to Confirm

Before building a response plan, separate the reported facts from the gaps.

| Question | Status |
|---|---|
| Can blocked SSH be reached over public IPv6? | Yes, demonstrated by the researchers |
| Does this month's earlier IPv6 firewall fix cover it? | No, a separate fix is needed |
| Which kernel versions are affected? | Confirm in your distribution's advisory |
| Which configurations or modules are required? | Confirm in the vendor advisory |
| Are services other than SSH reachable? | Treat as possible until the advisory says otherwise |
| Is it being exploited in the wild? | Check current vendor and government guidance |

A firewall bypass is not automatically an SSH authentication bypass. An attacker who reaches the daemon still faces whatever authentication you configured. But you have lost a layer, and any weak credential or unpatched SSH daemon behind it matters more.

## Step 1: Find Candidate Hosts

Don't use firewall state to rule hosts out. A host with a perfect drop rule is exactly the kind of host this flaw affects. Instead, look for two conditions:

1. The host has a global unicast IPv6 address.
2. SSH is listening on a non-loopback IPv6 socket.

This read-only script checks both. Run it as root so `sshd -T` can read the effective configuration.

```bash
#!/usr/bin/env bash
# ipv6-ssh-candidates.sh: read-only exposure inventory
set -euo pipefail
PATH="$PATH:/usr/sbin:/sbin"

ports=$(sshd -T 2>/dev/null | awk '$1 == "port" {print $2}' | sort -un || true)
ports=${ports:-22}

# Global unicast space (2000::/3); excludes ULA and link-local
gua=$(ip -6 -o addr show scope global \
  | awk '$4 ~ /^[23][0-9a-f][0-9a-f][0-9a-f]:/ {sub(/\/.*/, "", $4); print $4}' \
  | sort -u | paste -sd, -)

listeners=""
for p in $ports; do
  found=$(ss -H -6 -ltn "sport = :$p" \
    | awk '$4 !~ /^\[::1\]/ {print $4}' | paste -sd, -)
  if [[ -n "$found" ]]; then
    listeners="${listeners:+$listeners,}$found"
  fi
done

status="NO_DIRECT_MATCH"
if [[ -n "$gua" && -n "$listeners" ]]; then
  status="CANDIDATE"
fi

printf '%s\t%s\t%s\t%s\t%s\n' \
  "$status" "$(hostname)" "$(uname -r)" "${gua:-none}" "${listeners:-none}"
```

Ansible can run it across the fleet without installing anything:

```bash
ansible linux -b -m script -a "./ipv6-ssh-candidates.sh" -o | tee candidates.txt
```

A few cautions when reading the results:

- **`CANDIDATE` means exposed by design, not confirmed vulnerable.** Kernel status comes next.
- **`NO_DIRECT_MATCH` is not a clean bill of health.** The host may still need the kernel update, and it may run other IPv6 services.
- **Socket activation can hide the real port.** If systemd owns the listener, compare the output with `systemctl cat ssh.socket`.
- **Containers share the host kernel.** Patch the node, not the image.

To see what else relies on the host firewall, list every non-loopback IPv6 listener:

```bash
sudo ss -H -6 -lntup | awk '$5 !~ /^\[::1\]/'
```

Databases, metrics exporters, and admin consoles that depend on a local drop rule deserve the same scrutiny as SSH.

## Step 2: Contain Without Trusting the Host Firewall

If the kernel's filtering is in question, adding another host firewall rule is not a dependable mitigation. Use controls that work elsewhere.

### Block Upstream

Restrict inbound IPv6 at the cloud security group, network ACL, or edge firewall. Check the IPv6 rules explicitly, because an IPv4 restriction such as `0.0.0.0/0` says nothing about `::/0`.

This AWS CLI query finds security groups with ingress rules open to all IPv6 sources:

```bash
aws ec2 describe-security-groups \
  --filters Name=ip-permission.ipv6-cidr,Values='::/0' \
  --query 'SecurityGroups[].{Id:GroupId,Name:GroupName,Vpc:VpcId}' \
  --output table
```

Run it in each account and region, then review the ports on each match.

### Remove the Public Listener

If you administer hosts over a private IPv4 network, stop SSH from listening on IPv6:

```text
# /etc/ssh/sshd_config.d/00-management-only.conf
AddressFamily inet
ListenAddress 10.20.0.15
PasswordAuthentication no
KbdInteractiveAuthentication no
```

Replace the address with the host's management IP. `ListenAddress` is additive, so entries in other files still apply. `PasswordAuthentication no` also turns off password logins, so confirm that key-based login works before you restart. Also confirm that disabling keyboard-interactive authentication won't break your MFA flow.

This file is read only if `/etc/ssh/sshd_config` has an `Include` line that covers it, so check for that line and confirm the settings in the `sshd -T` output.

Validate the configuration before restarting:

```bash
sudo sshd -t
sudo sshd -T | grep -Ei '^(port|addressfamily|listenaddress|passwordauthentication) '
```

Keep an existing session open, and have console access ready. The service is typically `ssh` on Debian and Ubuntu and `sshd` on RHEL-family systems.

If systemd owns the socket, `sshd_config` may not control the listener. In that case, use `sudo systemctl edit ssh.socket`:

```ini
[Socket]
ListenStream=
ListenStream=10.20.0.15:22
FreeBind=yes
```

The empty `ListenStream=` clears inherited values. Without it, you add a listener and leave the old one in place. `FreeBind=yes` lets the socket bind to the management address even if it isn't configured on an interface yet, such as early in boot. After restarting, run `ss -6 -ltn` to confirm the IPv6 listener is gone.

## Step 3: Patch the Right Flaw

Track this CVE separately from the earlier IPv6 bypass. A ticket called "December IPv6 kernel fix" is how one of them gets missed.

On RHEL-family systems, query the advisory metadata:

```bash
sudo dnf updateinfo list --cve CVE-2026-157642
sudo dnf upgrade --cve CVE-2026-157642
```

An empty result can mean the host is unaffected, already updated, or using repositories without advisory metadata. Check the vendor's CVE page before deciding which.

On Debian and Ubuntu, see which kernel packages are pending:

```bash
sudo apt update
apt list --upgradable 2>/dev/null | grep -E '^linux-(image|generic|virtual|aws|azure|gcp)'
```

Compare the candidate version with the fixed version in the distribution's security tracker. Don't compare against upstream version numbers alone. Distributions backport fixes, so an older-looking kernel may be patched.

Then reboot. Installing a kernel package does not replace the kernel in memory. If you use live patching, confirm that the provider's patch covers this specific CVE and is loaded; `uname -r` may not change.

## Step 4: Verify the Running Kernel

I prefer an explicit allowlist to clever version comparisons. Populate it from vendor advisories, with one approved kernel release per line:

```text
# approved-kernels.txt
# Format: distro_id version_id kernel_release
# Add only releases confirmed by the vendor to fix CVE-2026-157642
```

This check compares the booted kernel with that list and fails closed:

```bash
#!/usr/bin/env bash
# verify-running-kernel.sh <approved-kernels.txt>
set -euo pipefail

allowlist=${1:?usage: $0 approved-kernels.txt}
[[ -r "$allowlist" ]] || { echo "ERROR: cannot read $allowlist" >&2; exit 2; }

. /etc/os-release
entry="${ID} ${VERSION_ID:-rolling} $(uname -r)"

if grep -Fxq -- "$entry" "$allowlist"; then
  echo "PASS: $entry"
else
  echo "FAIL: $entry is not approved"
  exit 1
fi
```

Live-patched hosts need a separate check based on the provider's status output.

## Step 5: Test From Outside

Next, test the policy from an external IPv6 vantage point. Only probe systems you own or are authorized to test.

```python
#!/usr/bin/env python3
"""Read 'IPv6 port' pairs from stdin and report TCP reachability."""
import socket
import sys


def probe(addr, port, timeout=5):
    with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as sock:
        sock.settimeout(timeout)
        try:
            sock.connect((addr, port))
        except socket.timeout:
            return "TIMEOUT", ""
        except ConnectionRefusedError:
            return "REFUSED", ""
        except OSError as exc:
            return "ERROR", str(exc)

        try:
            banner = sock.recv(256).decode("ascii", "replace").strip()
        except OSError:
            banner = ""
        return "OPEN", banner


reachable = False
for line in sys.stdin:
    if not line.strip() or line.startswith("#"):
        continue
    addr, port = line.split()
    state, detail = probe(addr, int(port))
    reachable |= state == "OPEN"
    print(f"{state}\t{addr}\t{port}\t{detail!r}")

sys.exit(1 if reachable else 0)
```

Include a **positive control**: an IPv6 endpoint you own that should be reachable. Expect the script to exit with status 1 because of it. If the control isn't `OPEN`, your vantage point may lack working IPv6, and every other timeout is meaningless.

There is a more important limitation. **This is an ordinary TCP connection, not a BunkerBuster exploit test.** A timeout shows that normal traffic is blocked. It does not show that the kernel is fixed, because the flaw may require conditions this probe doesn't create.

Use the results this way:

| Kernel check | External probe | Conclusion |
|---|---|---|
| Pass | Blocked | Expected end state |
| Pass | Open | Investigate firewall policy or routing |
| Fail | Blocked | Still unpatched; keep containment in place |
| Fail | Open | Prioritize containment and log review |

## Step 6: Hunt for Unexpected SSH Traffic

Look for SSH activity from public IPv6 addresses outside your management ranges. The examples use the documentation prefix `2001:db8:10::/64`, so replace it with your own. Include both `sshd` and `sshd-session`, since newer OpenSSH releases handle sessions in a separate process.

This Microsoft Sentinel query looks for SSH log entries from public IPv6 sources outside approved management prefixes:

```kql
let MgmtPrefixes = dynamic(["2001:db8:10::/64"]);
Syslog
| where TimeGenerated > ago(30d)
| where ProcessName in ("sshd", "sshd-session")
| where SyslogMessage !startswith "Server listening"
| extend SrcIp = extract(@"([0-9A-Fa-f]{1,4}:[0-9A-Fa-f:]+) port \d+", 1, SyslogMessage)
| where isnotempty(SrcIp)
| where ipv6_is_in_range(SrcIp, "2000::/3")
| where not(ipv6_is_in_any_range(SrcIp, MgmtPrefixes))
| summarize Events=count(), FirstSeen=min(TimeGenerated), LastSeen=max(TimeGenerated),
    Accepted=countif(SyslogMessage startswith "Accepted")
    by Computer, SrcIp
| order by Accepted desc, Events desc
```

This Splunk search looks for the same activity; adjust the index to match your environment:

```spl
index=linux ("sshd" OR "sshd-session") " port " NOT "Server listening" earliest=-30d
| rex field=_raw "(?<src_ip6>[0-9A-Fa-f]{1,4}:[0-9A-Fa-f:]+) port \d+"
| where isnotnull(src_ip6)
| where cidrmatch("2000::/3", src_ip6) AND NOT cidrmatch("2001:db8:10::/64", src_ip6)
| eval accepted=if(match(_raw, "Accepted "), 1, 0)
| stats count AS events, sum(accepted) AS accepted, earliest(_time) AS first_seen, latest(_time) AS last_seen BY host, src_ip6
| convert ctime(first_seen) ctime(last_seen)
| sort - accepted - events
```

A match is not proof of exploitation. The firewall may have allowed that source, or the rule may have changed. Compare each hit with the ruleset in force at the time. An **accepted login from an unexpected source** should go straight to incident response: preserve logs, review the account and its keys, and investigate before rebuilding or rebooting if volatile evidence matters.

## The Closeout Checklist

Close the ticket only when you can show that:

- [ ] Every Linux host has been checked against its vendor's advisory for CVE-2026-157642.
- [ ] The earlier IPv6 firewall bypass is tracked and verified separately.
- [ ] Each affected host is **running** a fixed kernel or a confirmed live patch.
- [ ] Upstream controls restrict inbound IPv6 independently of the host.
- [ ] SSH listens only where administrators need it.
- [ ] External probes passed, with a working positive control.
- [ ] Unexpected IPv6 SSH activity has been reviewed.

The lasting lesson is about layers. A host firewall is a valuable control, but it runs inside the kernel it helps protect. Limit the listener, filter upstream, and require strong authentication, and the next kernel bypass becomes an urgent patch rather than an open door.

## Sources

- [New "BunkerBuster" Linux Kernel Flaw Lets Attackers Reach Services Blocked by IPv6 Firewall Rules](https://thehackernews.com/2026/12/new-bunkerbuster-linux-kernel-flaw-lets.html) (2026-12-29)
