---
title: "SharePoint Zero-Day and NetScaler Bootkit: Find Exposure, Patch, and Hunt"
date: 2026-12-12
category: "thought-leadership"
tags: ["sharepoint", "netscaler", "threat-hunting", "incident-response", "patch-management"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Two details in this week's reporting should change how you respond. First, Google Threat Intelligence Group (GTIG) and Mandiant report that a..."
---

Two details in this week's reporting should change how you respond.

First, Google Threat Intelligence Group (GTIG) and Mandiant report that a Microsoft SharePoint Server flaw was exploited as a zero-day by a suspected China-nexus espionage cluster they now call **Plume Castle** (formerly tracked as **UNC6851**). The exploitation began **two months before Microsoft shipped a patch**. Second, the same reporting describes NetScaler appliances being hit with a **bootkit that resists firmware remediation**.

Put those together and the usual "patch Tuesday, close the ticket" response does not hold up. If you ran internet-facing SharePoint during that window, patching now does not tell you whether someone got in before you patched. If your NetScaler was compromised, a firmware upgrade may not remove the attacker.

This post covers the practical work: finding your exposure, verifying the patch, and hunting on both platforms. I am deliberately not listing CVE numbers, KB numbers, or fixed build versions here. Pull those from the Microsoft and Citrix/NetScaler advisories directly. I would rather send you to the source of truth than have you patch to a build number I got wrong.

## Why "Exploited Pre-Patch" Changes the Playbook

When a vulnerability is exploited for two months before a fix exists, three things follow:

1. **Patching is containment, not remediation.** It stops new exploitation. It does nothing about access that was already established.
2. **Your hunt window has to reach back past the patch date.** GTIG and Mandiant date the zero-day exploitation to May 2026, and Microsoft's fix came in July 2026. Start before May, add margin, and make sure your logs actually go back that far.
3. **Assume credential and key material may be compromised.** Espionage actors who get onto a SharePoint server tend to go after secrets that outlast the initial bug.

Before you write a single query, check your log retention. If your IIS logs roll after 30 days and your EDR keeps 30 days of telemetry, you cannot see most of the window that matters. Write that gap down now so it is not discovered later during an incident review.

## Part 1: Find Your SharePoint Exposure

### Inventory every farm, not just the ones you know about

Shadow SharePoint is real. Departmental farms, a "temporary" 2016 instance someone stood up for a migration, a DR farm nobody patches. Start from the server side.

Run this on a server in each farm you know about, in the SharePoint Management Shell:

```powershell
# Farm-level build and server roles
Add-PSSnapin Microsoft.SharePoint.PowerShell -ErrorAction SilentlyContinue

$farm = Get-SPFarm
[PSCustomObject]@{
    FarmBuild = $farm.BuildVersion.ToString()
    Servers   = (Get-SPServer | Where-Object { $_.Role -ne 'Invalid' } |
                 ForEach-Object { "$($_.Name) [$($_.Role)]" }) -join '; '
}

# Per-server patch state (catches servers that missed an update)
Get-SPProduct -Local
(Get-SPProduct).Servers | ForEach-Object {
    [PSCustomObject]@{
        Server        = $_.ServerName
        RequiredBuild = $_.RequiredButMissingPatchableUnits.Count -eq 0
        Missing       = ($_.RequiredButMissingPatches | ForEach-Object { $_.Name }) -join ', '
    }
}
```

The per-server check matters. I have seen farms where the build number looks current because one server is current, while a web front end in a second datacenter is three CUs behind.

### Find what the internet can see

Next, look at it from the outside. SharePoint usually advertises itself through the `MicrosoftSharePointTeamServices` response header, which includes a build string:

```bash
#!/usr/bin/env bash
# sp-exposure.sh: check a list of external hostnames for SharePoint fingerprints
while read -r host; do
  hdr=$(curl -sk -m 8 -I "https://${host}/" 2>/dev/null \
        | grep -i '^MicrosoftSharePointTeamServices' | tr -d '\r')
  if [[ -n "$hdr" ]]; then
    echo "${host} | ${hdr}"
  fi
done < external_hosts.txt
```

Feed it everything from your external DNS zones and certificate transparency logs, not only your CMDB. Any host that answers is internet-facing SharePoint and goes to the top of the list for both patching and hunting.

If you use an attack surface management platform or Shodan, search for the same header across your owned IP ranges. A hit you can't explain is a finding on its own.

## Part 2: Patch, and Verify the Patch

Get the fixed build numbers and any required follow-up steps from Microsoft's advisory for this vulnerability. Past SharePoint emergencies have needed more than installing the update, for example running the configuration wizard or rotating keys afterward. Read the whole advisory.

After patching, run the configuration step on every server:

```powershell
# Run on each server after binaries are installed
PSConfig.exe -cmd upgrade -inplace b2b -wait -cmd applicationcontent -install `
  -cmd installfeatures -cmd secureresources -cmd services -install
```

Then re-run the `Get-SPProduct` check above. It only shows whether a server is missing something the rest of the farm has, so a farm where nobody installed the update can still look clean. Compare the patch versions that `Get-SPProduct -Local` lists on each server with the fixed build in the advisory too. A patch that hasn't been verified on every server shouldn't be counted as applied.

### Rotate machine keys if there is any doubt

If any internet-facing farm was exposed during the pre-patch window, rotate ASP.NET machine keys. Stolen validation keys let an attacker forge signed payloads even after the original bug is closed, which has been a recurring theme in past SharePoint intrusions. On SharePoint Server 2019 and Subscription Edition:

```powershell
# Generate and deploy new machine keys to a web application
$wa = Get-SPWebApplication "https://sharepoint.contoso.com"
Set-SPMachineKey -WebApplication $wa
Update-SPMachineKey -WebApplication $wa

# Then restart IIS on every SharePoint server
Get-SPServer | Where-Object Role -ne 'Invalid' | ForEach-Object {
    Invoke-Command -ComputerName $_.Name -ScriptBlock { iisreset /noforce }
}
```

Confirm in Microsoft's guidance whether key rotation is explicitly recommended for this flaw. My view is that if you were exposed and can't prove you weren't compromised, you should rotate anyway.

## Part 3: Hunt SharePoint

I have not seen a full public indicator set for this specific campaign in the reporting I'm working from. Pull IOCs from the GTIG/Mandiant publication when you have it. Meanwhile, behavioral hunts catch SharePoint web-tier compromise regardless of the specific exploit.

### Hunt 1: Web worker spawning shells

After a successful exploit, IIS's `w3wp.exe` launches something it shouldn't. In Microsoft Defender for Endpoint (KQL):

```kql
DeviceProcessEvents
| where Timestamp > ago(240d)   // zero-day use began in May 2026; Defender advanced hunting keeps 30 days (90 with an eligible license), so run this on long-retention data
| where InitiatingProcessFileName =~ "w3wp.exe"
| where FileName in~ ("cmd.exe","powershell.exe","pwsh.exe","cscript.exe",
                      "wscript.exe","mshta.exe","rundll32.exe","certutil.exe",
                      "bitsadmin.exe","whoami.exe","nltest.exe","net.exe")
| where DeviceName contains "sp" or DeviceName contains "sharepoint"  // adjust to your naming
| project Timestamp, DeviceName, InitiatingProcessCommandLine,
          FileName, ProcessCommandLine, AccountName
| order by Timestamp asc
```

Legitimate SharePoint rarely does this. Every hit needs a human to look at it.

### Hunt 2: New ASPX files in SharePoint system directories

Web shells dropped into the `LAYOUTS` hive are a classic SharePoint persistence technique:

```kql
DeviceFileEvents
| where Timestamp > ago(240d)   // reach back before May 2026, on data with that much retention
| where ActionType in ("FileCreated","FileModified")
| where FolderPath has @"\Web Server Extensions\" and FolderPath has @"\TEMPLATE\LAYOUTS"
| where FileName endswith ".aspx" or FileName endswith ".ashx" or FileName endswith ".asmx"
| where InitiatingProcessFileName =~ "w3wp.exe"
     or InitiatingProcessFileName in~ ("cmd.exe","powershell.exe")
| project Timestamp, DeviceName, FolderPath, FileName,
          InitiatingProcessFileName, InitiatingProcessCommandLine, SHA256
```

If you don't have EDR file telemetry that far back, do a point-in-time sweep and compare against a known-clean server or install media:

```powershell
$layouts = Get-ChildItem "C:\Program Files\Common Files\microsoft shared\Web Server Extensions\*\TEMPLATE\LAYOUTS" -Directory
Get-ChildItem $layouts.FullName -Recurse -Include *.aspx,*.ashx,*.asmx |
  Where-Object { $_.LastWriteTime -gt (Get-Date).AddDays(-240) } |
  Select-Object FullName, LastWriteTime, Length,
    @{n='SHA256';e={(Get-FileHash $_.FullName -Algorithm SHA256).Hash}} |
  Export-Csv layouts_recent.csv -NoTypeInformation
```

Diff the hashes across every server in the farm. Legitimate files should match. A file that exists on one front end and nowhere else deserves a close look.

### Hunt 3: IIS log anomalies

Web shell traffic and exploitation attempts leave patterns: POSTs to unusual endpoints, odd user agents, and a burst of 200s from a single source against an ASPX file that has never had traffic before. A quick first-pass triage over raw IIS logs:

```powershell
$logs = Get-ChildItem "C:\inetpub\logs\LogFiles\W3SVC*\u_ex*.log"
$rows = foreach ($f in $logs) {
  $fields = $null
  Get-Content $f | ForEach-Object {
    if ($_ -like '#Fields:*') { $fields = ($_ -replace '#Fields: ','') -split ' ' }
    elseif ($_ -notlike '#*' -and $fields) {
      $v = $_ -split ' '; $o = @{}
      for ($i=0; $i -lt $fields.Count; $i++) { $o[$fields[$i]] = $v[$i] }
      [PSCustomObject]$o
    }
  }
}

# Rare POST targets: endpoints hit by very few distinct clients
$rows | Where-Object { $_.'cs-method' -eq 'POST' -and $_.'sc-status' -eq '200' } |
  Group-Object 'cs-uri-stem' |
  Where-Object { ($_.Group.'c-ip' | Sort-Object -Unique).Count -le 3 } |
  Sort-Object Count -Descending |
  Select-Object Name, Count, @{n='Clients';e={($_.Group.'c-ip' | Sort-Object -Unique) -join ','}}
```

For production volume, ship these to your SIEM and run the same "rare endpoint, few clients" logic there. The key detail is that the time range has to cover the pre-patch window.

### Hunt 4: What happened after initial access

Espionage operators don't stay on the web server. Pivot from any SharePoint hit to:

- Authentication from the SharePoint server's service accounts to systems they normally never touch
- LSASS access or credential dumping tool signatures on SharePoint hosts
- Outbound connections from SharePoint servers to the internet (most farms should have almost none)
- Bulk document access via the SharePoint ULS or audit logs, especially from service or admin accounts

## Part 4: The NetScaler Bootkit Problem

This is the part I'd lose sleep over.

A bootkit that survives firmware remediation means **the device cannot be trusted to report on itself**. Once you suspect it, any command you run on the box, any file listing, any process table, and any hash could be served to you by the implant. Your normal "upgrade the firmware and check for web shells" playbook stops being enough.

Get the specifics of the persistence mechanism, affected platforms, and Citrix/NetScaler's remediation guidance from the vendor advisory and the GTIG/Mandiant write-up. The engineering principles below apply either way.

### Step 1: Inventory and version every appliance

```bash
# On each NetScaler (CLI)
show ns version
show ns hardware
show ha node
```

Record MPX/SDX/VPX type, firmware build, HA pairing, and whether the management interface (NSIP) is reachable from anywhere it shouldn't be. If NSIP or the GUI is exposed to the internet, treat that as a critical finding.

### Step 2: Patch, then kill every session

Apply the fixed build from the vendor advisory. After upgrading, terminate existing sessions so stolen session tokens stop working:

```text
kill aaa session -all
kill icaconnection -all
kill rdp connection -all
kill pcoipConnection -all
clear lb persistentSessions
```

Expect a short burst of help desk calls as users reconnect. That's an acceptable cost.

### Step 3: Do on-box triage, but don't trust it

On-box checks still have value. A sloppy implant or a second-stage tool may show up even if the bootkit hides itself. Go in assuming a clean result proves nothing.

```bash
# From the NetScaler shell (shell command from CLI)
# Recently modified files in commonly abused web-served and writable paths
find /netscaler/ns_gui /var/netscaler/logon /var/vpn /var/tmp /tmp \
     -type f -newermt "YYYY-MM-DD" -ls 2>/dev/null   # set date to start of your window

# Unexpected scheduled tasks
cat /etc/crontab; ls -la /var/cron/tabs/ 2>/dev/null

# Running processes and listeners
ps auxww
sockstat -4 -l
netstat -an | grep -i estab
```

Copy everything off-box before you analyze it. Hash it there.

### Step 4: Hunt from outside the box

This is where you have trustworthy evidence. The implant controls what the appliance reports, but it can't edit your firewall logs, NetFlow, or DNS resolver logs.

Look for traffic sourced from the NetScaler's NSIP, SNIPs, and management interfaces to destinations that aren't your known update servers, NTP, DNS, syslog, or authentication back ends. An example in Splunk against firewall logs:

```spl
index=firewall (src_ip IN ("10.0.10.5","10.0.10.6","10.0.10.7"))  ```your NSIP/SNIP list```
  NOT dest_ip IN ("10.0.0.0/8","172.16.0.0/12","192.168.0.0/16")
  NOT dest_port IN (53,123)
| stats count earliest(_time) as first latest(_time) as last
        values(dest_port) as ports by src_ip dest_ip
| convert ctime(first) ctime(last)
| sort - count
```

Also check:

- **Internal lateral movement from the appliance.** A NetScaler connecting to domain controllers is normal for LDAP auth. A NetScaler making SMB or WinRM connections to file servers is not.
- **Authentication anomalies.** Accounts that authenticated through the gateway and then showed up from new source IPs, or service accounts whose credentials pass through the appliance (LDAP bind accounts, for example).
- **DNS lookups** from the appliance for domains outside your normal set.

### Step 5: Decide whether to rebuild or replace

If evidence points to the bootkit, or you were exposed and can't rule it out, follow the vendor's remediation guidance for this specific threat. Read the advisory carefully on whether reimaging is sufficient. For a persistence mechanism described as resisting firmware remediation, plan for these possibilities:

- **VPX:** deploy a fresh instance from a verified image on a hypervisor host you trust, rather than reimaging in place.
- **MPX/SDX:** you may need replacement hardware or vendor-assisted recovery. Engage support early, because RMA lead time is real.
- **Configuration:** don't blindly paste the old `ns.conf` into the new box. Review it line by line for added users, unexpected responder/rewrite policies, new local accounts, or changed auth profiles.

Then **rotate every secret the appliance ever held**: LDAP bind credentials, RADIUS shared secrets, SSL private keys (reissue certificates, don't just reinstall them), and any local admin passwords. If the appliance terminated TLS, assume its private keys are compromised.

## A 72-Hour Plan

**Hours 0–12**
- Pull the Microsoft and NetScaler advisories plus the GTIG/Mandiant reporting; extract fixed builds and any IOCs
- Inventory all SharePoint farms and NetScaler appliances, internal and external
- Confirm log retention covers the pre-patch exploitation window; preserve logs immediately if they're about to roll

**Hours 12–36**
- Patch internet-facing SharePoint first, then internal; run PSConfig; verify per-server builds
- Patch NetScaler; kill all sessions
- Run SharePoint Hunts 1–3 across the full window

**Hours 36–72**
- Rotate SharePoint machine keys on any exposed farm
- Run off-box network hunts for every NetScaler
- Make the rebuild/replace decision for any appliance with suspicious indicators or unexplained exposure
- Begin secret rotation for anything that passed through a suspect appliance
- Brief leadership: what was exposed, for how long, what you've confirmed, what you can't yet rule out

## The Bigger Lesson

Both halves of this story make the same point: **the patch date is not the start of your risk window, and the device is not always a reliable witness.** Teams that come through events like this well already have three things in place:

1. **An accurate, externally validated asset inventory.** If you can't list your internet-facing SharePoint and NetScaler instances in under an hour, fix that before the next one.
2. **Log retention long enough to cover zero-day windows.** Ninety days is a floor for edge and collaboration infrastructure, and longer is better.
3. **Network telemetry that doesn't depend on the endpoint.** Firewall logs, NetFlow, and DNS logs are the evidence an implant can't rewrite.

Patch today. Then spend the rest of the week finding out whether someone got in before Microsoft shipped the fix in July.

## Sources

- [SharePoint 0-Day Exploited 2 Months Pre-Patch, NetScaler Hit With Firmware-Resistant Bootkit](https://thehackernews.com/2026/12/sharepoint-0-day-exploited-2-months-pre.html) (2026-12-11)
