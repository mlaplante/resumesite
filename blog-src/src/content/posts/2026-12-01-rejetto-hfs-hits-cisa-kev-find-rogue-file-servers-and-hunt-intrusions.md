---
title: "Rejetto HFS Hits CISA KEV: Find Rogue File Servers and Hunt Intrusions"
date: 2026-12-01
category: "thought-leadership"
tags: ["vulnerability-management", "threat-hunting", "incident-response", "network-security", "check-point"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Every few years an old tool comes back into the news, and every time I ask my team the same question: do we actually know where this is running? For..."
---

Every few years an old tool comes back into the news, and every time I ask my team the same question: *do we actually know where this is running?* For Rejetto HTTP File Server (HFS), the honest answer at most organizations is "probably not."

This week CISA added two vulnerabilities, one affecting Rejetto HFS and one affecting TYPO3, to its Known Exploited Vulnerabilities (KEV) catalog, citing evidence of active exploitation. The reporting around it says attackers are exploiting Rejetto HFS as part of activity aimed at Check Point servers. That combination deserves a fast, organized response. A drag-and-drop file server that nobody inventoried is now tied to intrusions against perimeter security appliances.

This post covers three jobs:

1. **Find** every HFS instance in your environment, including the ones nobody admits to running.
2. **Patch or remove** them, and clean up anything a weak-randomness bug may have exposed.
3. **Hunt** for signs that your Check Point infrastructure was touched.

## What We Know and What We Don't

The reporting I'm working from confirms the following:

- CISA added **two** flaws to KEV, one in **Rejetto HFS** and one in **TYPO3**, based on evidence of active exploitation.
- The HFS flaw is **CVE-2026-61500**, rated **CVSS v4 9.3** and described as a *use of a cryptographically weak pseudo-random number generator*. It affects HFS 3.0.0 through 3.2.0 and is fixed in 3.2.1.
- Attackers are reported to be exploiting Rejetto HFS in activity **targeting Check Point servers**.

Several things are still unclear from the summary:

- **The TYPO3 details.** The second flaw is CVE-2026-125160. Check the TYPO3 advisory for affected and fixed versions.
- **How the Check Point servers were first breached.** HFS was the attacker's infrastructure: the actor compromised a Rejetto HFS server through CVE-2026-61500 and used it as an operational relay.
- **Who is behind it.** GreyNoise tracks the actor as GreyNoise Threat 13 (GT13), which is a tracking label rather than an identity.

So the guidance below is built to hold up whichever way those details land. Before you change anything in production, confirm the affected versions, fixed releases, and your KEV remediation due date in the CISA catalog entry and the vendor advisories.

## Why HFS Is a Recurring Problem

HFS is popular for good reasons. It's a single portable executable. You double-click it, drag files in, and you're serving HTTP. No installer, no service registration, no ticket.

Those same traits make it a security headache:

- **It shows up as shadow IT.** Engineers use it to move a large file between hosts, then forget it's running.
- **It doesn't show up in software inventory.** Portable executables often bypass the MSI and package-manager records your CMDB depends on.
- **Attackers use it as tooling.** HFS has a long history of being used to host payloads and stage data. It's quick to deploy and blends in.
- **Its legacy line keeps circulating.** The old 2.x branch is still found on file shares and old jump boxes, while the project's current development is on the 3.x line. Check the project's own guidance on which versions are supported.

So we're looking for two populations. The first is **legitimate but forgotten** instances that need patching or removal. The second is **attacker-deployed** instances, which point to a compromise.

## Step 1: Find Every HFS Instance

Use both network and endpoint discovery. Network scans catch hosts you don't manage. Endpoint telemetry catches instances bound to localhost or blocked by host firewalls.

### Network Discovery

Fingerprints differ between HFS versions. Validate any signature against a known instance in a lab before you rely on it. In my experience these indicators work well:

- The legacy 2.x line usually announces itself in the `Server` header, for example `Server: HFS 2.3...`.
- HFS 3.x serves an admin interface under the `/~/admin` path, and its HTML or JS assets reference HFS.
- Both lines frequently run on ports 80 and 8080, but don't limit yourself to those. HFS goes wherever the user put it.

Start with a broad nmap sweep:

```bash
# Broad HTTP header grab across common and not-so-common web ports
nmap -Pn -sT --open \
  -p 80,81,443,8000,8008,8080,8081,8088,8443,8888,9000 \
  --script http-headers,http-title \
  -oA hfs_sweep 10.0.0.0/16

# Pull legacy 2.x candidates out of the normal output (script results aren't in the .gnmap file)
grep -iE -B5 "Server: HFS|rejetto|HttpFileServer" hfs_sweep.nmap
```

Then run a dedicated checker. It is more reliable than parsing nmap output and easy to schedule:

```python
#!/usr/bin/env python3
"""hfs_hunt.py - fingerprint Rejetto HFS instances across a host/port list."""
import concurrent.futures as cf
import ipaddress
import sys
import requests
import urllib3

urllib3.disable_warnings()
PORTS = [80, 81, 443, 8000, 8008, 8080, 8081, 8088, 8443, 8888, 9000]
TIMEOUT = 3
SESSION = requests.Session()
SESSION.headers["User-Agent"] = "secops-hfs-inventory/1.0"

def probe(host: str, port: int):
    scheme = "https" if port in (443, 8443) else "http"
    base = f"{scheme}://{host}:{port}"
    evidence = []
    try:
        r = SESSION.get(base + "/", timeout=TIMEOUT, verify=False, allow_redirects=False)
        server = r.headers.get("Server", "")
        if "hfs" in server.lower():
            evidence.append(f"server-header={server}")
        body = r.text[:20000].lower()
        if "rejetto" in body or "httpfileserver" in body or "hfs = {" in body:  # last one: 3.x
            evidence.append("body-marker")
        # HFS 3.x admin path. A 200/401/403 here plus another marker is a strong signal.
        a = SESSION.get(base + "/~/admin/", timeout=TIMEOUT, verify=False, allow_redirects=False)
        if a.status_code in (200, 401, 403) and "hfs" in a.text[:20000].lower():
            evidence.append(f"admin-path={a.status_code}")
    except requests.RequestException:
        return None
    return (host, port, evidence) if evidence else None

def targets(cidr: str):
    for ip in ipaddress.ip_network(cidr, strict=False).hosts():
        for p in PORTS:
            yield str(ip), p

if __name__ == "__main__":
    cidr = sys.argv[1]
    with cf.ThreadPoolExecutor(max_workers=128) as pool:
        for res in pool.map(lambda t: probe(*t), targets(cidr)):
            if res:
                host, port, ev = res
                print(f"[HFS] {host}:{port} -> {', '.join(ev)}")
```

Only run this against networks you're authorized to scan, and coordinate with whoever owns your IDS so the sweep doesn't page someone at 2 a.m.

### Endpoint Discovery

Network scans miss anything behind a host firewall. Your EDR and osquery fleet fill that gap.

**osquery**: find processes that look like HFS and are holding a listening socket:

```sql
SELECT p.pid, p.name, p.path, p.cmdline, l.address, l.port, u.username
FROM processes p
JOIN listening_ports l USING (pid)
LEFT JOIN users u ON p.uid = u.uid
WHERE lower(p.name) LIKE '%hfs%'
   OR lower(p.path) LIKE '%hfs%'
   OR lower(p.cmdline) LIKE '%hfs%';
```

Process names are trivial to change, so also look on disk for the binary and its config. HFS 3.x keeps a `config.yaml` beside its data:

```sql
SELECT path, size, mtime, sha256
FROM file
JOIN hash USING (path)
WHERE (path LIKE 'C:\Users\%\%%' OR path LIKE '/home/%/%%' OR path LIKE '/opt/%%')
  AND lower(filename) IN ('hfs.exe', 'hfs', 'hfs.ini', 'config.yaml');
```

You'll get some false positives on `config.yaml`. Filter by sibling files or by parent directory naming.

**Microsoft Defender XDR (KQL)**: process and network activity over 30 days:

```kql
let lookback = 30d;
let hfsProcs = DeviceProcessEvents
| where Timestamp > ago(lookback)
| where FileName =~ "hfs.exe"
    or ProcessVersionInfoProductName has "HFS"
    or ProcessVersionInfoCompanyName has "rejetto"
    or ProcessCommandLine has_any ("npx hfs", "\\hfs.exe")
| summarize FirstSeen=min(Timestamp), LastSeen=max(Timestamp),
            Paths=make_set(FolderPath), Users=make_set(AccountName)
    by DeviceName, SHA256;
hfsProcs
| join kind=leftouter (
    DeviceNetworkEvents
    | where Timestamp > ago(lookback)
    | where ActionType == "ListeningConnectionCreated"
    | where InitiatingProcessFileName =~ "hfs.exe"
    | summarize ListenPorts=make_set(LocalPort) by DeviceName
) on DeviceName
| order by LastSeen desc
```

Sort the results into two groups:

| Signal | Likely legitimate | Investigate as possible compromise |
|---|---|---|
| Location | `Downloads`, `Desktop`, tools share | `C:\ProgramData`, `%TEMP%`, `C:\Windows\*`, `/tmp`, `/dev/shm` |
| Launched by | `explorer.exe` (user double-click) | `cmd.exe`/`powershell.exe` from a service, `w3wp.exe`, scheduled task, `rundll32` |
| Host type | Engineer workstation | Server, domain controller, jump box, anything near the firewall management plane |
| Owner | Responds when asked | Nobody claims it |

Anything in the right-hand column goes to incident response, not to the patch queue.

## Step 2: Patch, Remove, and Clean Up

For legitimate instances, choose one of three outcomes and record which one you chose:

1. **Remove it.** This should be the default. Most HFS instances exist because someone needed to move a file once. Offer a sanctioned alternative such as an internal object store, SFTP, or your managed file transfer platform.
2. **Upgrade it.** If there's a real business need, move to the fixed release named in the vendor advisory. Don't assume a version number from memory or from a forum post. If you're still on the legacy 2.x line, treat this as the push to migrate.
3. **Isolate it.** If you can't upgrade before your KEV deadline, cut off exposure now and keep it that way until you can.

Here's a quick isolation pattern for a Windows host that must keep HFS temporarily:

```powershell
# Block inbound to HFS from everywhere except a named admin subnet
$hfs = (Get-Process -Name hfs -ErrorAction SilentlyContinue).Path
if ($hfs) {
  # Don't add a block rule: it would override the allow rule below. Disable the existing
  # allow rules for this program and rely on the default inbound block instead.
  # (Allow rules keyed to a port rather than this program still apply, so check those too.)
  Get-NetFirewallRule -Direction Inbound -Action Allow -Enabled True |
    Where-Object { ($_ | Get-NetFirewallApplicationFilter).Program -eq $hfs } |
    Disable-NetFirewallRule
  New-NetFirewallRule -DisplayName "HFS-Allow-AdminSubnet" -Direction Inbound `
    -Program $hfs -RemoteAddress 10.20.30.0/24 -Action Allow -Profile Domain
}
```

To keep it from coming back, block the binary through application control. Here's an AppLocker deny rule keyed on file hash, which also covers unsigned builds:

```powershell
# Generate hash rules for every HFS binary your hunt found, then merge into policy
Get-ChildItem -Path \\fileserver\hunt-results\hfs-binaries\*.exe |
  Get-AppLockerFileInformation |
  New-AppLockerPolicy -RuleType Hash -User Everyone -RuleNamePrefix "Deny-HFS" -Xml |
  Out-File .\deny-hfs.xml
# Edit Action="Allow" to Action="Deny" in the XML.
# STOP if this machine has no AppLocker allow rules for executables yet. A collection that
# holds only deny rules blocks everything else, Windows system files included.
# Create the default rules or an "allow *" rule first, then:
Set-AppLockerPolicy -XmlPolicy .\deny-hfs.xml -Merge
```

### The Weak-PRNG Problem Doesn't End at Patch Time

CVE-2026-61500 is described as using a cryptographically weak pseudo-random number generator. Confirm the specifics in the advisory, but bugs in this class usually share one property: **anything the vulnerable code generated may be predictable.** That can include session tokens, share links, password-reset tokens, API keys, or nonces, depending on where the weak randomness was used.

Patching stops new weak values from being generated. It does nothing about the ones already issued. After you upgrade any product affected by this CVE:

- **Invalidate all active sessions** and force re-authentication.
- **Rotate credentials, tokens, and shared links** that the application generated or stored while it was vulnerable.
- **Review access logs** for successful authenticated access from unfamiliar sources, especially access that skipped the normal login flow. That pattern suggests someone predicted a token instead of earning one.

## Step 3: Hunt for Check Point-Targeted Activity

This step needs care. The report ties HFS exploitation to targeting of Check Point servers, but the summary doesn't describe the technique. I'm not going to guess at a Check Point CVE or claim a specific exploit chain. The hunt below looks for the behaviors any intrusion against a firewall gateway or management server tends to produce, plus the overlap with HFS. If Check Point or CISA publishes specific IOCs, add them on top of this.

### Look for Gateways Talking to HFS

Your perimeter devices should not be downloading files from ad-hoc web servers. Take the HFS hosts from Step 1 and cross-reference them against traffic sourced from your Check Point gateways and management servers:

```kql
// Generic SIEM pattern: substitute your firewall/proxy/NetFlow table names
let hfsHosts = dynamic(["10.4.12.77", "10.9.3.15"]);    // from Step 1
let cpAssets = dynamic(["10.0.0.1", "10.0.0.2", "10.0.5.10"]); // gateways + SMS/MDS
NetworkFlows
| where TimeGenerated > ago(60d)
| where SrcIp in (cpAssets)
| where DstIp in (hfsHosts) or DstPort in (8080, 8000, 8888)
| summarize Bytes=sum(BytesOut + BytesIn), Sessions=count(),
            First=min(TimeGenerated), Last=max(TimeGenerated)
    by SrcIp, DstIp, DstPort
| order by First asc
```

Also look for the opposite direction: HFS hosts **receiving** large uploads, or appearing shortly before or after administrative logins to SmartConsole or the Gaia portal.

### On the Gateways and Management Servers

From Expert mode on each Gaia appliance, collect state before you change anything. Write output to off-box storage, because a compromised box shouldn't be the only copy of the evidence.

```bash
# Baseline the appliance: version/hotfix state for comparison against advisories
fw ver
cpinfo -y all > /var/tmp/ir_cpinfo_$(hostname).txt 2>&1

# Accounts and recent logins
clish -c "show users"
awk -F: '$3 == 0 || $7 !~ /nologin|false/ {print}' /etc/passwd
last -Fai | head -100
grep -Ei "accepted|failed|invalid" /var/log/secure* | tail -500

# Persistence: cron, startup scripts, authorized keys
for u in $(cut -d: -f1 /etc/passwd); do crontab -l -u "$u" 2>/dev/null | sed "s/^/$u: /"; done
ls -la /etc/cron.* /etc/rc.d/rc.local 2>/dev/null
find / -xdev -name authorized_keys -exec ls -la {} \; -exec cat {} \; 2>/dev/null

# Live network state: anything unexpected listening or calling out?
netstat -antp | grep -Ev "127.0.0.1|::1"

# Recently modified executables/scripts in unusual places (adjust window to your exposure)
find /tmp /var/tmp /dev/shm /home /opt -xdev -type f -mtime -45 \
  \( -perm -u+x -o -name "*.sh" -o -name "*.py" -o -name "*.so" \) -ls 2>/dev/null

# Signs of tool transfer: curl/wget invocations in shell histories
grep -HnE "curl|wget|tftp|scp|nc " /home/*/.bash_history /root/.bash_history 2>/dev/null
```

On the management side, pull the **SmartConsole audit logs** and check the following:

- Admin accounts created or modified outside a change window.
- Policy installs nobody can tie to a ticket.
- New or modified access rules that allow inbound traffic to internal hosts, especially the HFS hosts you found.
- Logins from source IPs that aren't your admin jump hosts.

Also review `$FWDIR/log/fwd.elg` and `/var/log/messages` for daemon crashes or restarts around the suspicious windows. Failed exploitation attempts often leave a crash behind before the attempt that succeeds.

### Correlate the Timeline

The goal is one timeline that answers four questions:

1. When did each unauthorized HFS instance first appear?
2. Did any Check Point asset communicate with it, and when?
3. Were there admin logins, config changes, or new files on that asset within that window?
4. Was data sent anywhere afterward?

If questions 1 through 3 all come back yes for the same window, stop hunting and start incident response. Preserve evidence, bring in Check Point support and your IR retainer, and rotate every credential that touched the management plane.

## Don't Forget TYPO3

The second KEV addition affects TYPO3. Many organizations run it on marketing sites that IT doesn't manage day to day. Run the same three steps: inventory every TYPO3 instance, including agency-hosted ones, apply the fixes from the TYPO3 advisory, and check web and admin logs for exploitation. Confirm which CVE applies to TYPO3 and its fixed versions directly from the advisory.

## The Checklist

- [ ] Confirm CVE mapping, affected versions, fixed versions, and your KEV due date from the CISA entry and vendor advisories.
- [ ] Network-sweep all internal ranges for HFS fingerprints.
- [ ] Query EDR/osquery for HFS binaries, processes, and listeners.
- [ ] Triage findings: legitimate goes to remove or upgrade; suspicious goes to IR.
- [ ] Block HFS via application control where it isn't sanctioned.
- [ ] After patching, invalidate sessions and rotate any tokens or secrets generated by the affected product.
- [ ] Hunt Check Point gateways and management servers for HFS communication, rogue accounts, persistence, and unauthorized policy changes.
- [ ] Inventory and patch TYPO3.
- [ ] Add a recurring HFS detection to your scheduled hunts so this isn't a one-time exercise.

## The Real Lesson

The CVE will be patched within weeks. The bigger problem is that a portable tool can run for years in an environment that thinks it has an asset inventory. Attackers rely on that gap. Close it by making "find unapproved file servers" a scheduled detection rather than something you only do when a KEV entry forces it.

Run the sweep this week. I'd bet you find at least one instance nobody remembers starting.

## Sources

- [Hackers Exploit Rejetto HFS to Target Check Point Servers as CISA Flags Two Flaws](https://thehackernews.com/2026/12/hackers-exploit-rejetto-hfs-to-target.html) (2026-12-01)
