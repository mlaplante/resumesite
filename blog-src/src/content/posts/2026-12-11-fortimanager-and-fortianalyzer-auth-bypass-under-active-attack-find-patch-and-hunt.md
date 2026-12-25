---
title: "FortiManager and FortiAnalyzer Auth Bypass Under Active Attack: Find, Patch, and Hunt"
date: 2026-12-11
category: "thought-leadership"
tags: ["fortinet", "vulnerability-management", "incident-response", "threat-hunting", "network-security"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Firewalls get the headlines. The systems that manage firewalls are where an attacker gets leverage. Fortinet has disclosed that CVE-2026-147577, a..."
---

Firewalls get the headlines. The systems that *manage* firewalls are where an attacker gets leverage.

Fortinet has disclosed that **CVE-2026-147577**, a critical improper authentication flaw (CWE-287) in the administrative interface of **FortiManager and FortiAnalyzer**, is being actively exploited in the wild. It carries a **CVSS score of 9.6**, and the reporting describes it as allowing **unauthenticated code execution**. An unauthenticated attacker who can reach the admin interface may be able to bypass authentication and run code on the appliance.

Consider what FortiManager is in most environments. It is the central console that pushes policy, objects, VPN configs, and firmware to every FortiGate you own. FortiAnalyzer holds your security logs, which you need for investigations. An attacker on either box gets more than one compromised host. They may be able to change your entire perimeter, or erase the evidence that they did.

This post is the playbook I'd hand my team today. It covers how to find every instance, cut exposure immediately, patch without destroying evidence, and hunt for signs that someone got there first.

## What We Know, and What You Need to Confirm

The facts from the disclosure:

- **CVE:** CVE-2026-147577
- **Products:** FortiManager and FortiAnalyzer
- **Weakness:** Improper authentication (CWE-287) in the administrative interface
- **Impact:** Unauthenticated code execution
- **Severity:** CVSS 9.6
- **Status:** Under active exploitation

What I'm *not* going to state, because it isn't in the information I have:

- **Affected and fixed version numbers.** Get these from the Fortinet PSIRT advisory. Don't take them from a blog post, a Reddit thread, or a vendor sales email.
- **Specific indicators of compromise** such as IPs, file paths, or log signatures. If Fortinet published IOCs in the advisory, use those first. The hunting guidance below is behavior-based so it still helps if official IOCs are thin.
- **Attribution.** Who is exploiting this doesn't change what you do in the next 24 hours.
- **Workarounds.** If the advisory lists interim mitigations, apply them. The network-level controls below are general hardening, not a vendor-sanctioned fix.

Treat the advisory as the source of truth. Use this post for the operational work around it.

## Step 1: Find Every Instance (Including the Ones You Forgot)

Every org I've worked with has a "known" FortiManager and at least one they didn't know about: a lab VM, an MSP-managed instance, a FortiAnalyzer someone spun up in a cloud tenant for a POC in 2021. Start with discovery, not patching.

### Check your CMDB, then distrust it

Pull your asset inventory for FortiManager and FortiAnalyzer hardware and VMs. Then check it against reality using cloud marketplace subscriptions, hypervisor inventories, license portals, and network scans.

### Scan for the interfaces

The admin interface is typically HTTPS. FortiManager also listens on TCP 541 for the FortiGate-to-FortiManager (FGFM) protocol. Scan your internal ranges for both:

```bash
# Internal sweep for likely Fortinet management services
nmap -Pn -p 443,541 --open -sV \
  --script ssl-cert \
  -oA fortimgmt_sweep \
  10.0.0.0/8 172.16.0.0/12 192.168.0.0/16
```

Fortinet appliances commonly ship with self-signed certificates whose subject fields reference the product or serial number. If nobody replaced the default cert, that makes them easy to fingerprint. This small Python script pulls certs from a target list and flags likely Fortinet management devices:

```python
#!/usr/bin/env python3
"""
Fingerprint likely FortiManager/FortiAnalyzer instances by TLS certificate.
Requires: pip install cryptography
Usage: python3 forti_fingerprint.py targets.txt
"""
import socket
import ssl
import sys
from concurrent.futures import ThreadPoolExecutor
from cryptography import x509

PORTS = [443]
KEYWORDS = ("fortinet", "fortimanager", "fortianalyzer", "fmg", "faz")

def grab_cert(host, port, timeout=4):
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        with socket.create_connection((host, port), timeout=timeout) as sock:
            with ctx.wrap_socket(sock, server_hostname=host) as tls:
                der = tls.getpeercert(binary_form=True)
                return x509.load_der_x509_certificate(der)
    except Exception:
        return None

def check(host):
    results = []
    for port in PORTS:
        cert = grab_cert(host, port)
        if not cert:
            continue
        subject = cert.subject.rfc4514_string()
        issuer = cert.issuer.rfc4514_string()
        blob = f"{subject} {issuer}".lower()
        if any(k in blob for k in KEYWORDS):
            results.append(f"[!] {host}:{port}  subject={subject}  issuer={issuer}")
    return results

if __name__ == "__main__":
    targets = [l.strip() for l in open(sys.argv[1]) if l.strip()]
    with ThreadPoolExecutor(max_workers=64) as pool:
        for hits in pool.map(check, targets):
            for h in hits:
                print(h)
```

This is a heuristic. If your team replaced the default certificates, which is good practice, you'll need to rely on the nmap service detection and your inventory instead.

### Check external exposure, from the outside

Run the same checks from a host *outside* your network, or use your attack surface management tooling. The question that matters most for prioritization is:

> **Can the administrative interface of any FortiManager or FortiAnalyzer be reached from the internet, or from any network you don't fully trust?**

If the answer is yes, that instance moves to the top of the list. You should also assume it may already have been targeted.

### Record versions

On each appliance, grab the current firmware version from the CLI:

```
get system status
```

Record hostname, serial, version, management IP, and exposure (internet / partner / internal-only) in one table. Compare each version against the affected ranges in the Fortinet advisory.

## Step 2: Cut Exposure Now, Before the Maintenance Window

Patching takes planning. Restricting access takes minutes. Do this first.

### Network-layer ACLs are your real control

This vulnerability is an **authentication bypass**, so any control that runs *inside* the authentication layer is suspect. Network-level filtering stops the attacker before they reach the vulnerable code at all.

Restrict the admin interface to a dedicated management subnet or jump host. On an upstream FortiGate, that looks roughly like this (adapt interfaces and object names to your environment):

```
config firewall address
    edit "MGMT-JUMP-HOSTS"
        set subnet 10.10.50.0 255.255.255.0
    next
    edit "FMG-PRIMARY"
        set subnet 10.20.0.10 255.255.255.255
    next
end

config firewall policy
    edit 0
        set name "allow-fmg-admin-from-jump"
        set srcintf "mgmt-vlan"
        set dstintf "infra-vlan"
        set srcaddr "MGMT-JUMP-HOSTS"
        set dstaddr "FMG-PRIMARY"
        set action accept
        set service "HTTPS" "SSH"
        set schedule "always"
        set logtraffic all
    next
end
```

Then make sure nothing else reaches it. Put an explicit deny with logging below the allow rule if your default isn't already deny-and-log. Those deny logs also become hunting data.

Keep FGFM (TCP 541) separate in your thinking. Managed FortiGates need to reach FortiManager on that port, so restrict it to your known FortiGate management IPs instead of blocking it outright.

### Trusted hosts: useful, but not sufficient

FortiManager supports per-admin trusted host restrictions:

```
config system admin user
    edit "admin"
        set trusthost1 10.10.50.0 255.255.255.0
    next
end
```

Configure this on **every** admin account, not just one. [Fortinet's advisory](https://fortiguard.fortinet.com/psirt/FG-IR-26-290) lists trusted hosts on all administrators as an interim workaround for this flaw, and warns that leaving even one account unrestricted keeps the unit accepting access attempts. Keep the upstream ACLs as well, so you aren't relying on the appliance to protect itself.

### If it's internet-facing and you can't restrict it

Take the admin interface offline from the internet entirely, and route admin access through a VPN or bastion. "The vendor needs remote access" isn't a reason to leave an actively exploited management interface exposed. Give them a jump host.

## Step 3: Patch, but Preserve Evidence First

The mistake I see most often during actively exploited vulns is this: teams rush to patch, the box reboots, and volatile evidence of compromise disappears. When the patch is done, nobody can say whether the attacker got in beforehand.

Do it in this order for any instance that was exposed to untrusted networks:

1. **Snapshot the VM** (or note that hardware can't be snapshotted) *before* touching anything.
2. **Export logs** off the box. This includes local event logs, admin activity logs, and anything held locally. Send them to storage the appliance can't write to.
3. **Back up the configuration** and store a hash of the file:
   ```bash
   sha256sum fmg-primary-config-$(date +%F).dat > fmg-primary-config.sha256
   ```
4. **Capture current state** from the CLI. Record the admin accounts and managed devices so you can compare them later:
   ```
   show system admin user
   diagnose dvm device list
   ```
5. **Apply the fixed firmware** listed in the Fortinet advisory, following Fortinet's documented upgrade path for your current version. Don't skip intermediate versions if the upgrade path requires them.
6. **Validate post-upgrade** with `get system status`, then confirm managed device connectivity and policy package status.

If you run FortiManager in HA, check the advisory and upgrade documentation for the correct sequencing. Don't improvise on a cluster that controls your perimeter.

## Step 4: Hunt for Compromise

Patching closes the door. It doesn't remove anyone who's already inside. Any instance that was reachable from an untrusted network needs a hunt, not just a patch.

Because I'm not inventing IOCs, the hunts below are **behavioral**. They look for what an attacker with code execution on a management plane would plausibly *do*. If Fortinet published specific IOCs in the advisory, run those searches too.

### Hunt 1: Admin activity from unexpected sources

Every legitimate admin session should originate from your management subnet. Anything else deserves investigation. Here's a parser for exported key=value syslog that flags logins and admin changes from outside your allowlist:

```python
#!/usr/bin/env python3
"""
Flag FortiManager/FortiAnalyzer admin events from non-allowlisted sources.
Field names vary by version and log type -- inspect a sample of your logs
and adjust FIELD_* constants before trusting the output.
"""
import ipaddress
import re
import sys

ALLOWED_NETS = [ipaddress.ip_network(n) for n in ("10.10.50.0/24",)]

FIELD_SRC = "ui"        # often contains source info, e.g. "GUI(10.10.50.5)"
FIELD_USER = "user"
FIELD_ACTION = "action"
FIELD_MSG = "msg"

KV = re.compile(r'(\w+)=("([^"]*)"|\S+)')
IP = re.compile(r'(\d{1,3}(?:\.\d{1,3}){3})')
SUSPICIOUS = ("login", "add", "create", "edit", "delete", "upload", "install")

def parse(line):
    return {m.group(1): (m.group(3) if m.group(3) is not None else m.group(2))
            for m in KV.finditer(line)}

def allowed(ip):
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return any(addr in net for net in ALLOWED_NETS)

for line in open(sys.argv[1], errors="replace"):
    ev = parse(line)
    blob = " ".join(str(ev.get(f, "")) for f in (FIELD_ACTION, FIELD_MSG)).lower()
    if not any(k in blob for k in SUSPICIOUS):
        continue
    ips = IP.findall(ev.get(FIELD_SRC, "") + " " + ev.get(FIELD_MSG, ""))
    for ip in ips:
        if not allowed(ip):
            print(f"[!] src={ip} user={ev.get(FIELD_USER)} "
                  f"action={ev.get(FIELD_ACTION)} msg={ev.get(FIELD_MSG)}")
            break
```

If your logs already go to a SIEM, the equivalent Splunk-style search looks like this (index and field names are placeholders):

```
index=fortinet (devname="FMG*" OR devname="FAZ*")
    (action="login" OR msg="*admin*" OR msg="*add*" OR msg="*delete*")
| eval src_ip=coalesce(srcip, src)
| where NOT cidrmatch("10.10.50.0/24", src_ip)
| stats count min(_time) as first max(_time) as last values(msg) by src_ip, user
| sort - count
```

Note: an auth bypass may not produce a normal "login" event at all. Look closely at *actions attributed to users who didn't log in*, and at activity during hours when your team wasn't working.

### Hunt 2: Admin accounts you didn't create

Compare `show system admin user` against your snapshot and your identity records. Look for:

- Accounts nobody recognizes
- Existing accounts with elevated profiles or changed trusted hosts
- Accounts with names that blend in (`fortinet-support`, `backup`, `admin2`)

### Hunt 3: Managed device and policy changes

This is the one that worries me most. Code execution on FortiManager could mean changes pushed to every FortiGate it manages. Check:

- `diagnose dvm device list` against your known device inventory. Is there an unknown device registered, or a known device that's missing?
- Policy package and install history for installs nobody scheduled
- New firewall policies, VIPs, or address objects allowing inbound access
- New or modified VPN configurations, particularly SSL-VPN users or IPsec peers
- Admin accounts created **on the managed FortiGates themselves**

Diff configs against your last known-good backup. If you don't have one, today is a good day to start nightly config exports.

### Hunt 4: Unusual traffic to and from the appliance

A management appliance has a predictable traffic profile: admins in, FortiGates on 541, updates to Fortinet, logs to your SIEM. Pull firewall and NetFlow data for the appliance's IP and look for:

- **Outbound connections** to destinations other than Fortinet update services and your known infrastructure
- **Large outbound transfers**, since configs and logs are valuable to exfiltrate
- **Inbound admin-port connections** from IPs outside your management ranges. Your new deny rule from Step 2 will start logging these.

```
index=netflow (src_ip="10.20.0.10" OR dest_ip="10.20.0.10")
| where NOT (cidrmatch("10.0.0.0/8", dest_ip) AND cidrmatch("10.0.0.0/8", src_ip))
| stats sum(bytes) as total_bytes dc(dest_port) as ports values(dest_port) by src_ip, dest_ip
| sort - total_bytes
```

### Hunt 5: FortiAnalyzer integrity

If FortiAnalyzer was exposed, consider that an attacker may have tampered with logs. Compare log volumes over time for gaps, and check FortiAnalyzer's data against any copies you forward to a separate SIEM. A sudden silence from a normally chatty device is a finding.

## Step 5: If You Find Something, Scope Wide

If the hunt turns up evidence of compromise, scope the incident by the trust the appliance held. Scoping it as a single compromised host underestimates it. A compromised FortiManager is effectively a compromise of your perimeter management. Plan for:

- **Rotating every credential the appliance stored or could access.** That includes admin passwords on managed FortiGates, API keys, pre-shared keys for VPNs it configured, and LDAP/RADIUS bind accounts.
- **Re-baselining every managed FortiGate config** against a known-good backup from before the suspected compromise window.
- **Rebuilding the appliance** from clean, patched firmware rather than just patching in place. Restore configuration only after reviewing it.
- **Engaging your IR process and Fortinet support** formally, and preserving the snapshots and logs from Step 3.

It's expensive. It's also cheaper than finding a rogue VPN peer six months from now.

## The Checklist

Print this, assign owners, and track it to closure:

- [ ] Inventory every FortiManager and FortiAnalyzer, including lab, cloud, and MSP-managed instances
- [ ] Determine exposure for each: internet, partner, or internal-only
- [ ] Restrict admin interfaces to management networks with upstream ACLs and logged denies
- [ ] Configure trusted hosts on every admin account
- [ ] Confirm affected and fixed versions **in the Fortinet advisory**
- [ ] Snapshot, export logs, and back up configs *before* patching
- [ ] Patch following Fortinet's documented upgrade path
- [ ] Hunt: admin sources, new accounts, device registrations, config changes, network anomalies, log gaps
- [ ] Apply any vendor-published IOCs from the advisory
- [ ] If compromise is suspected, rotate credentials, re-baseline managed devices, and rebuild

## The Bigger Lesson

Every few months, another management plane gets hit, and it isn't always the same vendor. The pattern is consistent. The systems we use to secure everything else are concentrated, highly privileged targets, and too often they're reachable from networks they have no business being reachable from.

The org that handles this well isn't necessarily the one that patches fastest. It's the one that already had its management interfaces behind a jump host, its configs backed up nightly, and its logs forwarded somewhere an attacker couldn't edit. If this vulnerability catches you without those, fix the immediate problem today. Then put those controls in place so the next advisory is a routine patch instead of an incident.

## Sources

- [Critical Fortinet Flaw Allowing Unauthenticated Code Execution Under Active Exploitation](https://thehackernews.com/2026/12/critical-fortinet-flaw-allowing.html) (2026-12-10)
