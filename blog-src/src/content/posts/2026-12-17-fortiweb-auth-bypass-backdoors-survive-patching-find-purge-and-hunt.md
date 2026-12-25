---
title: "FortiWeb Auth Bypass Backdoors Survive Patching: Find, Purge, and Hunt"
date: 2026-12-17
category: "thought-leadership"
tags: ["fortinet", "incident-response", "threat-hunting", "vulnerability-management", "network-security"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Many teams treat a critical edge-device CVE like this: the advisory drops, firmware gets staged, the maintenance window happens, and the ticket is..."
---

Many teams treat a critical edge-device CVE like this: the advisory drops, firmware gets staged, the maintenance window happens, and the ticket is closed. That approach fails for the latest FortiWeb issue.

Fortinet has patched a critical flaw in FortiWeb, tracked as **CVE-2026-142383 (CVSS 9.8)**. It is a path traversal bug in the GUI component. A remote, unauthenticated attacker can use it to bypass authentication and run requests as an administrator. It is being exploited in the wild. Attackers are using that admin access to create their own administrator accounts, which means **the backdoor lives in the configuration, not in the vulnerable code**. A firmware upgrade closes the door they came through. It does not remove the key they cut while inside.

This post covers how I'd approach it: find your exposure, patch, remove rogue admins, and hunt for anything else the attacker left behind.

> **Before anything else:** confirm the affected and fixed versions in Fortinet's official PSIRT advisory for CVE-2026-142383. I won't list version numbers here because guessing at them in a post like this does more harm than good. Use the vendor advisory as your source of truth.

## Why Patching Alone Doesn't Fix This

Firmware upgrades are built to preserve configuration. If they didn't, every upgrade would wipe your server policies, certificates, and admin accounts. That's the right design for normal operations. Here it works against you.

```
Attacker exploits path traversal in GUI
        │
        ▼
Requests execute with admin privileges (no credentials needed)
        │
        ▼
Attacker creates a new admin account  ──►  stored in system config
        │
        ▼
You upgrade firmware  ──►  vuln fixed, config preserved
        │
        ▼
Attacker logs in normally with their own valid admin account
```

After the patch, the attacker doesn't need an exploit anymore. They have working credentials. Their login looks like any other admin login unless you know which accounts belong there.

There's a second issue specific to WAFs. **FortiWeb usually terminates TLS for the applications it protects.** An attacker with admin rights on the WAF may have been able to reach your certificates and private keys, backend server details, and any LDAP or RADIUS bind credentials configured on the box. Scope the incident with that in mind.

## Step 1: Find Your Exposure

The key question is whether anyone untrusted can reach the FortiWeb management GUI. The bug is in the GUI component, so management-plane exposure is what matters.

### Inventory every FortiWeb

Start with your asset inventory, then check it against reality. Teams regularly find a forgotten FortiWeb VM from an old project, or an HA secondary nobody monitors. Pull from your CMDB, cloud marketplace subscriptions, Fortinet licensing portal, and FortiManager if you use it.

Then scan your own address space for listening management ports. Replace the ports below with whatever your admin GUI is actually configured to use:

```bash
# Internal sweep for HTTPS management listeners; adjust ports to your config
nmap -Pn -p 443,8443 --open \
  -sV --script ssl-cert \
  -oA fortiweb_mgmt_sweep \
  10.0.0.0/16 172.16.0.0/12

# Pull hosts whose cert subject/issuer looks like a Fortinet default cert
grep -iE "fortinet|fortiweb" fortiweb_mgmt_sweep.nmap
```

A default Fortinet certificate on the management interface is a useful lead. It's also a finding in its own right, since it means nobody replaced the default cert.

### Test from the outside

Internal scans don't show whether the internet can reach the GUI. Test from a host outside your perimeter, such as a cloud VM you control:

```bash
#!/usr/bin/env bash
# check_mgmt_exposure.sh: run from OUTSIDE your network
# Usage: ./check_mgmt_exposure.sh public_ips.txt 443 8443

TARGETS_FILE="$1"; shift
PORTS=("$@")

while read -r ip; do
  for port in "${PORTS[@]}"; do
    code=$(curl -sk -o /dev/null -w "%{http_code}" \
      --connect-timeout 5 "https://${ip}:${port}/")
    if [[ "$code" != "000" ]]; then
      echo "[EXPOSED] ${ip}:${port} responded HTTP ${code}"
    fi
  done
done < "$TARGETS_FILE"
```

Any FortiWeb management interface that answers from the public internet should be treated as **potentially compromised** until your hunt shows otherwise. If the GUI was exposed during the exploitation window, assume compromise.

### Check what the box itself allows

On each appliance, look at which interfaces allow administrative access. The FortiWeb CLI follows the familiar Fortinet `config/show` pattern. Exact syntax can vary by firmware, so check it against your version's CLI reference:

```
get system status
show system interface
```

Look for `allowaccess` lines that include `https`, `http`, or `ssh` on interfaces facing untrusted networks:

```
config system interface
    edit "port1"
        set ip 203.0.113.10 255.255.255.0
        set allowaccess https ping      <-- GUI exposed on the public-facing port
    next
end
```

The `get system status` output also gives you the running firmware version to compare against the advisory.

## Step 2: Patch, But Snapshot First

Before you upgrade, **take a full configuration backup and preserve the logs**. The upgrade won't wipe the config, but you want an evidence snapshot of the exact pre-remediation state. If you later need to bring in IR help or reconstruct a timeline, you'll need it.

My order of operations:

1. **Restrict management access immediately.** Limit the GUI to a management network or jump host. This is the fastest way to reduce risk and it doesn't depend on a maintenance window.
2. **Export the config and logs** to a write-once location.
3. **Upgrade to a fixed release** listed in the vendor advisory.
4. **Then** move on to admin cleanup and hunting.

Restricting access before patching matters because an attacker with a valid rogue admin account can still log in over an exposed interface after you patch.

## Step 3: Purge Rogue Admins

This step deals directly with the persistence mechanism. You need a known-good list of admin accounts, and you need to compare every appliance against it.

### Enumerate accounts manually

```
show system admin
```

Each account appears as an `edit "<name>"` block with its access profile and trusted hosts:

```
config system admin
    edit "admin"
        set access-profile "prof_admin"
        set trusthost1 10.10.50.0 255.255.255.0
    next
    edit "netops-jsmith"
        set access-profile "prof_admin"
    next
    edit "svc_backup2"                 <-- who created this?
        set access-profile "prof_admin"
    next
end
```

The setting names vary by release. Recent FortiWeb CLI references list the trusted-host setting as `trusthosts`, older ones as `trusthost1` to `trusthost3`, and some call the profile setting `accprofile`. Match whatever your version prints.

Watch for:

- **Names that look plausible but aren't yours.** Attackers often choose names like `support`, `backup`, `fortinet`, or close variants of real service accounts.
- **Accounts with no trusted host restriction** (or `0.0.0.0 0.0.0.0`), especially with full admin profiles.
- **Accounts that aren't in your identity governance system.** If it isn't in your access review records, it needs an explanation.

### Automate it across the fleet

If you manage more than a couple of these, script it. Here's a Python example using Netmiko that pulls admin accounts from each appliance and compares them with an allowlist. The Fortinet device type works for many Fortinet CLIs. If it doesn't handle your FortiWeb prompt cleanly, fall back to `terminal_server` or `generic`.

```python
#!/usr/bin/env python3
"""
fortiweb_admin_audit.py
Compare FortiWeb admin accounts against an approved allowlist.
"""
import re
import sys
import yaml
from getpass import getpass
from netmiko import ConnectHandler

ADMIN_BLOCK = re.compile(r'edit\s+"([^"]+)"(.*?)\n\s*next', re.S)

def parse_admins(output: str) -> dict:
    admins = {}
    for name, body in ADMIN_BLOCK.findall(output):
        # Covers both spellings: access-profile/accprofile, trusthosts/trusthost1-3
        profile = re.search(r'set acc(?:ess-)?profile\s+"?([^"\n]+)"?', body)
        trusthosts = re.findall(r'set trusthosts?\d*\s+"?([^"\n]+)"?', body)
        admins[name] = {
            "profile": profile.group(1) if profile else "unknown",
            "trusthosts": trusthosts,
        }
    return admins

def audit(host: str, user: str, password: str, allowlist: set) -> list:
    conn = ConnectHandler(
        device_type="fortinet",
        host=host,
        username=user,
        password=password,
        fast_cli=False,
    )
    try:
        output = conn.send_command("show system admin", read_timeout=60)
    finally:
        conn.disconnect()

    findings = []
    for name, meta in parse_admins(output).items():
        if name not in allowlist:
            findings.append(f"[ROGUE?] {host}: '{name}' profile={meta['profile']}")
        if not meta["trusthosts"] or any(
            re.search(r"(?<!\d)0\.0\.0\.0", t) for t in meta["trusthosts"]
        ):
            findings.append(f"[NO-TRUSTHOST] {host}: '{name}'")
    return findings

def main():
    cfg = yaml.safe_load(open(sys.argv[1]))
    allowlist = set(cfg["approved_admins"])
    user = cfg["audit_user"]
    password = getpass(f"Password for {user}: ")

    all_findings = []
    for host in cfg["appliances"]:
        try:
            all_findings += audit(host, user, password, allowlist)
        except Exception as exc:
            all_findings.append(f"[ERROR] {host}: {exc}")

    print("\n".join(all_findings) or "No findings.")
    sys.exit(1 if all_findings else 0)

if __name__ == "__main__":
    main()
```

With a config file like:

```yaml
audit_user: audit-ro
approved_admins:
  - admin
  - netops-jsmith
  - netops-akumar
appliances:
  - 10.10.50.11
  - 10.10.50.12
```

Use a **read-only audit account** for this, and give the script a non-zero exit code on findings so it can run as a scheduled check later. It's useful beyond this incident as ongoing drift detection.

### Remove and rotate

When you confirm an account is rogue:

1. **Document it first**: name, profile, trusted hosts, and any creation timestamp you can get from logs. That's evidence.
2. Delete it:
   ```
   config system admin
       delete "svc_backup2"
   end
   ```
3. **Rotate every legitimate admin password** on the appliance. An attacker with admin-level request execution may have changed or captured more than you can see.
4. **Rotate secrets stored on the box**: LDAP/RADIUS bind credentials, SNMP communities, API credentials, and integration tokens.
5. **Treat TLS private keys as exposed** if compromise is confirmed or can't be ruled out. Reissue and revoke the certificates for applications behind that WAF. It's tedious, but if an attacker has your private keys, they can impersonate your applications.

## Step 4: Hunt Beyond the Obvious

Rogue admin accounts are the reported persistence method, but an attacker with admin execution could have changed many other things. Assume they did more than one thing until you've checked.

### Diff the configuration against a known-good baseline

This is the most effective hunting technique for network appliances, and few teams have the baseline ready. If you back up configs to git, you're in good shape:

```bash
# Compare current running config against last known-good backup
git -C /srv/netconfigs diff \
  "HEAD@{2 weeks ago}" -- fortiweb-prod-01.conf
```

If you don't have history, compare the current config with your HA peer (keeping in mind both may be compromised), or with the most recent backup taken before the exploitation window. Look closely at:

- `config system admin`: new accounts, profile changes, trusted host changes
- `config system interface`: new `allowaccess` entries
- Access profiles: has a read-only profile been quietly given write permissions?
- Logging and syslog destinations: **was logging disabled or redirected?** Attackers commonly do this.
- Server policies and protected hostnames: anything forwarding traffic somewhere unexpected?
- Certificates: new certs uploaded, or existing ones exported

### Search the logs

Send FortiWeb event and attack logs to your SIEM if you don't already. Field names depend on your log format and parser, so treat these as templates. Here's a Splunk-style approach:

```spl
index=network sourcetype=fortiweb* (type=event)
| search msg="*admin*" AND (msg="*add*" OR msg="*create*" OR msg="*delete*" OR msg="*modif*")
| table _time, devname, user, ui, srcip, msg
| sort _time
```

Admin logins from unexpected sources:

```spl
index=network sourcetype=fortiweb* type=event msg="*login*"
| eval trusted=if(cidrmatch("10.10.50.0/24", srcip), "yes", "no")
| where trusted="no"
| stats count min(_time) as first_seen max(_time) as last_seen by devname, user, srcip
| convert ctime(first_seen) ctime(last_seen)
```

If anything upstream logs requests to the management GUI, such as a load balancer, reverse proxy, or network sensor, search for traversal patterns aimed at management ports:

```spl
index=proxy dest_port IN (443, 8443) dest_ip IN ("10.10.50.11", "10.10.50.12")
| regex uri="(\.\./|\.\.%2[fF]|%2[eE]%2[eE]|\.\.%5[cC]|%252[eE])"
| table _time, src_ip, dest_ip, uri, status, http_user_agent
```

I'm deliberately not publishing a precise exploit signature. Check Fortinet's advisory and reputable threat intel for published IOCs, and treat broad traversal patterns as a starting point, not proof.

### Build a timeline and expand outward

When you have a first suspicious event, such as an account creation or an odd login, use it as an anchor:

- **Which source IPs** touched the management interface around that time? Search those IPs across your whole environment: firewall logs, VPN logs, other edge devices.
- **Did the WAF's own traffic change?** Look for new outbound connections from the appliance and changes to policies that might route traffic through attacker infrastructure.
- **Are backend servers showing anything unusual?** A compromised WAF sits in a privileged network position in front of them.

### Know when to rebuild

If you find evidence of compromise beyond a rogue account, such as modified logging, unexplained policy changes, or anything suggesting system-level tampering, **stop cleaning and rebuild**. Factory reset, install a fixed firmware release, and restore from a known-good config that predates the compromise. Have the restored config reviewed line by line before it goes back into production. Removing individual items you've found on a box you can't trust doesn't make it trustworthy, because you can only remove what you've found.

## Step 5: Harden So the Next One Hurts Less

There will be another management-plane CVE on some edge device you run. These controls reduce the impact:

```
config system interface
    edit "port1"                 # public / traffic-facing
        set allowaccess ping     # no GUI, no SSH
    next
    edit "mgmt"                  # dedicated management interface
        set allowaccess https ssh ping
    next
end

config system admin
    edit "netops-jsmith"
        set trusthost1 10.10.50.0 255.255.255.0   # jump host subnet only
    next
end
```

The broader checklist:

- **Management interfaces should never be internet-reachable.** Put them on a dedicated management network, behind a jump host or ZTNA.
- **Trusted hosts on every admin account**, including break-glass accounts.
- **MFA and centralized auth** for admins where your deployment supports it, with local accounts limited to documented break-glass use.
- **Automated config backups to git** with diffs reviewed or alerted on. The audit script above, run daily, will catch a new admin account within 24 hours.
- **Off-box logging** to a SIEM the appliance can't modify, with an alert when log volume from the device drops to zero.
- **An edge-device patch SLA measured in hours or days** for actively exploited critical vulnerabilities, with a separate "restrict access now" playbook that doesn't require a change window.

## The Takeaway

The main point of this incident is that **patching addresses the vulnerability, not the compromise.** If an attacker had admin execution on your FortiWeb before you patched, their changes are still in the config after you patch.

Your action list for this week:

1. Confirm affected and fixed versions in **Fortinet's advisory for CVE-2026-142383**.
2. Find every FortiWeb you own and **pull the management GUI off untrusted networks** today.
3. Snapshot configs and logs, then **patch**.
4. **Audit admin accounts** against an allowlist, remove rogue ones, and rotate everything stored on the box, including TLS keys if compromise is plausible.
5. **Diff configs and search logs** for anything else the attacker changed, and rebuild if you find more than a rogue account.
6. Turn the audit into a **scheduled control** so a future rogue admin gets caught in hours instead of months.

Edge devices are attractive targets because they're internet-facing, highly privileged, and often poorly monitored. Applying the same visibility you'd expect on your servers is the most effective way to close that gap.

## Sources

- [Hackers Exploit Critical FortiWeb Flaw to Plant Admin Backdoors that Survive Patching](https://thehackernews.com/2026/12/hackers-exploit-critical-fortiweb-flaw.html) (2026-12-17)
