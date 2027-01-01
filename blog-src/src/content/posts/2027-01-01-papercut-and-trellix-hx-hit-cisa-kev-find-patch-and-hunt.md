---
title: "PaperCut and Trellix HX Hit CISA KEV: Find, Patch, and Hunt"
date: 2027-01-01
category: "thought-leadership"
tags: ["vulnerability-management", "cisa-kev", "papercut", "trellix", "threat-hunting", "incident-response"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "CISA has added eight flaws affecting Trellix HX Console, Broadcom VMware vCenter, and PaperCut NG and MF to its Known Exploited Vulnerabilities (KEV)..."
---

CISA has added eight flaws affecting Trellix HX Console, Broadcom VMware vCenter, and PaperCut NG and MF to its Known Exploited Vulnerabilities (KEV) catalog, citing evidence of active exploitation. One of the Trellix entries, CVE-2026-107101, carries a CVSS score of 9.2.

All three products are management planes:

- **Trellix HX** administers your endpoint agents.
- **vCenter** administers your virtual infrastructure.
- **PaperCut** often runs with high privileges on a domain-joined server that is reachable from nearly every user subnet.

A KEV listing means exploitation has already happened somewhere. Patching closes the hole, but it doesn't tell you whether someone came through it first. The order I recommend is **find, restrict, preserve, patch, hunt**.

This post focuses on PaperCut and Trellix HX, with a short vCenter section at the end. For affected versions, fixed builds, and exploitation prerequisites, rely on the vendor advisories.

## Step 1: Pull the Authoritative List

Start with the KEV JSON feed, which gives you the CVE IDs, required actions, and federal due dates:

```bash
curl -fsSL https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json \
  | jq -r '
    .vulnerabilities[]
    | select((.vendorProject + " " + .product)
        | test("trellix|papercut|vcenter"; "i"))
    | [.dateAdded, .dueDate, .cveID, .product, .knownRansomwareCampaignUse]
    | @tsv' \
  | sort -r
```

The output may include older entries for the same products, so check `dateAdded`. Older rows are still useful: if you missed one of those too, your investigation window just got longer.

## Step 2: Find Every Console

Don't rely on the CMDB alone. Print servers get stood up by facilities teams, acquired companies, and branch offices.

These are common default ports. Confirm them against your own deployment, because administrators change them:

| Product | Ports to check | Notes |
|---|---|---|
| PaperCut NG/MF | 9191, 9192, 9193 | HTTP, HTTPS, and device communication |
| Trellix HX | 3000, 443 | Console/API and agent traffic; varies by deployment |
| vCenter | 443, 5480 | Client/API and appliance management |

Scan internal ranges you're authorized to test:

```bash
nmap -Pn -n --open \
  -p 443,3000,5480,9191,9192,9193 \
  -sV --script http-title,ssl-cert \
  -iL internal-ranges.txt \
  -oA mgmt-console-sweep
```

Port 3000 is popular with other web applications, so use page titles and certificate names to separate HX from everything else. Then run the same scan from **outside** your network against your public ranges. Firewall rules tell you what should be exposed; an external scan tells you what is.

If you use Defender Vulnerability Management, this query lists devices with PaperCut in their software inventory:

```kql
DeviceTvmSoftwareInventory
| where SoftwareVendor has "papercut" or SoftwareName has "papercut"
| summarize Versions = make_set(SoftwareVersion) by DeviceName, OSPlatform, SoftwareName
| order by DeviceName asc
```

This will also return print clients and secondary components. Identify the Application Servers first, then check the advisory to see whether other components are affected.

This next query looks for PaperCut web ports that have accepted connections from public IP addresses:

```kql
DeviceNetworkEvents
| where Timestamp > ago(30d)
| where ActionType == "InboundConnectionAccepted"
| where LocalPort in (9191, 9192)
| where RemoteIPType in ("Public", "FourToSixMapping")
| extend PeerIP = replace_string(RemoteIP, "::ffff:", "")
| where RemoteIPType == "Public" or not(ipv4_is_private(PeerIP) or ipv4_is_in_range(PeerIP, "127.0.0.0/8"))
| summarize FirstSeen = min(Timestamp), LastSeen = max(Timestamp),
            Connections = count(), SourceIPs = make_set(RemoteIP, 50)
    by DeviceName, LocalPort
| order by Connections desc
```

An empty result isn't proof of safety. A reverse proxy or load balancer can hide the original source, and unmanaged servers won't appear at all.

## Step 3: Restrict Access Now

Remove internet exposure before you schedule the upgrade. For HX, limit console and API access to a management network or jump host at the upstream firewall. Keep agent communication paths intact, or you'll lose endpoint visibility when you need it most.

PaperCut needs more care because users and multifunction devices may depend on the same ports as administrators. Start by seeing what the Windows firewall currently allows:

```powershell
$ports = '9191', '9192', '9193'

Get-NetFirewallRule -PolicyStore ActiveStore -Direction Inbound -Enabled True -Action Allow |
  ForEach-Object {
    $rule = $_
    $portFilter = $rule | Get-NetFirewallPortFilter
    if ($portFilter.LocalPort | Where-Object { $_ -in $ports }) {
      $addressFilter = $rule | Get-NetFirewallAddressFilter
      [pscustomobject]@{
        Name          = $rule.Name
        DisplayName   = $rule.DisplayName
        LocalPort     = $portFilter.LocalPort -join ','
        RemoteAddress = $addressFilter.RemoteAddress -join ','
      }
    }
  } | Format-Table -AutoSize
```

This won't catch port ranges, program-based rules, or rules that allow any port, so review those separately. Then narrow the relevant rule, replacing the example name and subnets with your own. `Set-NetFirewallRule` changes the local persistent store by default, so edit rules that come from Group Policy in the GPO itself:

```powershell
Set-NetFirewallRule -Name 'YOUR-PAPERCUT-RULE-NAME' `
  -RemoteAddress '10.20.30.0/24', '10.40.0.0/16'
```

Scope the existing allow rule rather than adding a broad block rule. In Windows Firewall, explicit blocks generally override allows, which is an easy way to take printing offline.

Avoid relying on a reverse-proxy rule that only blocks the admin path. Unless the vendor endorses it as a mitigation, assume the vulnerable code may be reachable another way.

## Step 4: Preserve Evidence Before Patching

Upgrades restart services, replace files, and can rotate logs. Take a VM snapshot, with memory if your platform and procedures support it, and then capture key artifacts.

For a Windows PaperCut server, run this from an elevated session and adjust the path for NG or MF:

```powershell
$pc  = 'C:\Program Files\PaperCut MF'
$out = "C:\IR\papercut-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Path $out -Force | Out-Null

Get-CimInstance Win32_Process |
  Select-Object ProcessId, ParentProcessId, Name, CommandLine, CreationDate |
  Export-Csv "$out\processes.csv" -NoTypeInformation

Get-NetTCPConnection |
  Select-Object LocalAddress, LocalPort, RemoteAddress, RemotePort, State, OwningProcess |
  Export-Csv "$out\connections.csv" -NoTypeInformation

Get-ScheduledTask |
  Select-Object TaskPath, TaskName, State, Author |
  Export-Csv "$out\tasks.csv" -NoTypeInformation

Copy-Item "$pc\server\logs" "$out\server-logs" -Recurse
wevtutil epl Security "$out\Security.evtx"
wevtutil epl System "$out\System.evtx"

Get-ChildItem $out -Recurse -File |
  Get-FileHash -Algorithm SHA256 |
  Export-Csv "$out-hashes.csv" -NoTypeInformation
```

Move the output off the server. For HX, export audit and system logs through supported appliance methods, and confirm your SIEM has been receiving them. If you already suspect compromise, involve your incident response team and Trellix support before making changes.

## Step 5: Patch and Verify

1. Match each installed version and deployment type to the vendor advisory.
2. Confirm the fixed build covers **every** relevant CVE, not only the highest-scoring one.
3. Back up the application and database, then test that the backup is readable.
4. Upgrade, including any secondary servers or components the advisory names.
5. Verify the running version in the product itself.
6. Repeat the internal and external scans.

If no fix is available for your version, follow the vendor's mitigation guidance or take the system offline. An unsupported version is a replacement project, not an exception request.

## Step 6: Hunt for Compromise

The queries below look for post-exploitation behavior rather than a specific exploit signature. Extend the lookback as far as your retention allows, and add vendor-published indicators as they become available.

### PaperCut: Suspicious Child Processes

On Windows, the PaperCut Application Server typically runs as `pc-app.exe`. This Defender query looks for shells and commonly abused utilities launched by that process:

```kql
DeviceProcessEvents
| where Timestamp > ago(30d)
| where InitiatingProcessFileName =~ "pc-app.exe"
| where FileName in~ ("cmd.exe", "powershell.exe", "pwsh.exe", "wscript.exe",
                      "cscript.exe", "mshta.exe", "rundll32.exe", "regsvr32.exe",
                      "certutil.exe", "bitsadmin.exe", "curl.exe", "msiexec.exe",
                      "net.exe", "whoami.exe", "nltest.exe")
| project Timestamp, DeviceName, AccountName, FileName,
          ProcessCommandLine, SHA256, InitiatingProcessCommandLine
| order by Timestamp desc
```

This Splunk search looks for any child process of the PaperCut service in Sysmon data, with the rarest command lines first:

```spl
index=* source="XmlWinEventLog:Microsoft-Windows-Sysmon/Operational" EventCode=1 ParentImage="*\\pc-app.exe"
| stats count min(_time) as first_seen max(_time) as last_seen values(User) as users by host Image CommandLine
| convert ctime(first_seen) ctime(last_seen)
| sort count
```

Scope `index=*` to your Sysmon index before running it broadly. Some integrations may legitimately spawn processes, so validate results against known configuration.

### PaperCut: Unexpected Outbound Traffic

This query looks for public destinations contacted directly by the PaperCut service process:

```kql
DeviceNetworkEvents
| where Timestamp > ago(30d)
| where InitiatingProcessFileName =~ "pc-app.exe"
| where RemoteIPType in ("Public", "FourToSixMapping")
| extend PeerIP = replace_string(RemoteIP, "::ffff:", "")
| where RemoteIPType == "Public" or not(ipv4_is_private(PeerIP) or ipv4_is_in_range(PeerIP, "127.0.0.0/8"))
| summarize FirstSeen = min(Timestamp), LastSeen = max(Timestamp), Connections = count()
    by DeviceName, RemoteIP, RemoteUrl, RemotePort
| order by FirstSeen desc
```

Expect some legitimate traffic for updates, licensing, cloud services, or payment gateways. Focus on new destinations, bare IP addresses, and unusual ports.

### PaperCut: Configuration Tampering

Scripting is a legitimate PaperCut feature that can also provide code execution, and it was abused in PaperCut attacks in 2023. Check the current settings:

```powershell
Set-Location 'C:\Program Files\PaperCut MF\server\bin\win'
.\server-command.exe get-config print-and-device.script.enabled
.\server-command.exe get-config print.script.sandboxed
```

If scripting is enabled or sandboxing is disabled, find out who changed it and why. Also review printer and device scripts, administrator accounts, user sync settings, and the application audit log.

### Trellix HX: Console Access from Unusual Sources

You may not have EDR telemetry from the HX appliance itself, so network logs matter. This Sentinel query looks for allowed connections to the HX console from outside approved management networks:

```kql
let HXConsoles = dynamic(["10.10.10.25"]);
let AdminNets = dynamic(["10.20.30.0/24"]);
CommonSecurityLog
| where TimeGenerated > ago(30d)
| where DestinationIP in (HXConsoles)
| where DestinationPort in (3000, 22)
| where not(ipv4_is_in_any_range(SourceIP, AdminNets))
| where DeviceAction !in~ ("deny", "denied", "drop", "dropped", "block", "blocked")
| summarize FirstSeen = min(TimeGenerated), LastSeen = max(TimeGenerated), Connections = count()
    by SourceIP, DestinationIP, DestinationPort
| order by Connections desc
```

This Splunk search looks for outbound connections initiated by the HX appliance to non-private addresses:

```spl
index=firewall src_ip="10.10.10.25" NOT (dest_ip="10.0.0.0/8" OR dest_ip="172.16.0.0/12" OR dest_ip="192.168.0.0/16")
| stats count sum(bytes_out) as bytes_out min(_time) as first_seen max(_time) as last_seen by dest_ip dest_port
| convert ctime(first_seen) ctime(last_seen)
| sort - bytes_out
```

Compare the results with documented Trellix update and cloud destinations.

### Trellix HX: Administrative Abuse

An attacker controlling an endpoint security console may not need malware. Built-in features can be enough. Review HX audit data for:

- New or modified local, administrative, and API accounts
- Logins at odd hours or from unfamiliar addresses
- New policy exclusions or disabled protections
- Unexpected file, triage, or data acquisitions
- Containment changes that don't match a case
- Changes to logging, syslog forwarding, or authentication settings

Reconcile each action with a ticket or a named administrator. Also look for gaps in agent check-ins and syslog, because missing telemetry can be a finding.

## Don't Forget vCenter

Apply the same workflow to vCenter: confirm the relevant CVEs and fixed builds with Broadcom, restrict ports 443 and 5480 to management networks, and preserve logs before patching. During the hunt, prioritize new SSO administrators, unexpected SSH enablement, unfamiliar VMs, snapshot or clone activity involving domain controllers, and logins from unusual sources.

## If You Find Something

Treat confirmed console compromise as an incident, not a failed patch ticket:

1. **Isolate** the server while preserving disk and memory evidence.
2. **Scope outward** to systems the console could reach or control.
3. **Rotate credentials** the host stored or used, including service accounts, LDAP bind accounts, API keys, database credentials, and certificates.
4. **Rebuild** from trusted media rather than cleaning in place.
5. **Validate configuration** before restoring it, since a backup can bring back a malicious script or account.

For HX, use an independent source of telemetry. Don't rely on a potentially compromised console to prove your endpoints are clean.

## Takeaways

- **Query the KEV feed directly** and track all eight additions, not just the headline CVE.
- **Scan from inside and outside** to find forgotten consoles.
- **Restrict access first**, then preserve evidence, then patch.
- **Hunt even after a successful upgrade.** A fixed version says nothing about past access.
- **Make isolation permanent.** Management consoles belong on restricted networks behind MFA-protected access paths.

When you close the ticket, record two answers: "Are we patched?" and "Were we compromised before we patched?" If you can only answer the first, the work isn't finished.

## Sources

- [CISA Flags 8 Actively Exploited Flaws in Trellix HX, VMware vCenter, and PaperCut](https://thehackernews.com/2026/12/cisa-flags-8-actively-exploited-flaws.html) (2026-12-31)
