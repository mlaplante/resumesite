---
title: "Halo2Shell Under Active Attack: Find, Patch, and Hunt on Self-Hosted HaloPSA Servers"
date: 2026-12-29
category: "thought-leadership"
tags: ["halopsa", "vulnerability-management", "incident-response", "threat-hunting", "iis", "msp-security"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "If you run HaloPSA on your own infrastructure, treat this as an incident. Halo has confirmed limited exploitation of Halo2Shell, a newly disclosed..."
---

If you run HaloPSA on your own infrastructure, treat this as an incident. Halo has confirmed limited exploitation of Halo2Shell, a newly disclosed critical flaw in its Professional Services Automation platform, against some unpatched self-hosted instances. The company says its hosted instances are all patched.

"Limited" describes what has been observed so far. It tells you nothing about your server.

A PSA platform is also an unusually valuable target. It can hold customer records, ticket history, asset details, and credentials for integrations with RMM, identity, email, and billing systems. For a managed service provider, one compromised PSA server can become a path into many customers.

The order of work matters:

1. Find every self-hosted instance.
2. Restrict exposure.
3. Preserve evidence.
4. Patch and verify.
5. Hunt for compromise that predates the patch.
6. Rotate secrets if you find evidence of access or can't rule it out.

## What We Know, and What to Confirm

| Question | Status |
|---|---|
| Is it being exploited? | Yes, in some unpatched self-hosted instances, per Halo |
| Are hosted instances patched? | Yes, per Halo |
| Which versions are affected and fixed? | Confirm in the vendor advisory |
| Is authentication required? | Confirm in the vendor advisory |
| Are there official indicators or workarounds? | Confirm in the vendor advisory |

The name suggests shell access, but a name isn't a technical analysis. The hunts below target general post-exploitation behavior on a web server, not a Halo2Shell signature. They assume a Windows and IIS deployment, so adjust them if yours differs.

## Step 1: Find Every Instance

Start with the CMDB, but don't stop there. The servers that get missed are usually test systems, old migration hosts, disaster recovery replicas, and instances inherited through acquisitions.

Run this in an elevated Windows PowerShell session on candidate IIS servers. It lists sites and nested applications whose name, path, or binding contains "halo":

```powershell
Import-Module WebAdministration

$results = foreach ($site in Get-Website) {
    $bindings = ($site.Bindings.Collection |
        ForEach-Object { $_.bindingInformation }) -join '; '

    [pscustomobject]@{
        Computer = $env:COMPUTERNAME
        Site     = $site.Name
        App      = '/'
        AppPool  = $site.applicationPool
        Path     = [Environment]::ExpandEnvironmentVariables($site.physicalPath)
        Bindings = $bindings
    }

    foreach ($app in Get-WebApplication -Site $site.Name) {
        [pscustomobject]@{
            Computer = $env:COMPUTERNAME
            Site     = $site.Name
            App      = $app.path
            AppPool  = $app.applicationPool
            Path     = [Environment]::ExpandEnvironmentVariables($app.PhysicalPath)
            Bindings = $bindings
        }
    }
}

$results |
    Where-Object { "$($_.Site) $($_.App) $($_.Path) $($_.Bindings)" -match 'halo' } |
    Format-List
```

If you have Defender for Endpoint, this query looks for IIS worker processes with "halo" in the command line, which often includes the application pool name:

```kql
DeviceProcessEvents
| where Timestamp > ago(30d)
| where FileName =~ "w3wp.exe"
| where ProcessCommandLine contains "halo"
| summarize FirstSeen = min(Timestamp), LastSeen = max(Timestamp),
    CommandLines = make_set(ProcessCommandLine, 10)
    by DeviceId, DeviceName
| order by LastSeen desc
```

For networks you're authorized to scan, collect web page titles as another discovery signal:

```bash
nmap -p 80,443,8080,8443 --open \
  --script http-title \
  -iL authorized-ranges.txt \
  -oA halo-discovery
```

An IP-based scan can miss sites that depend on a hostname. Cross-check public DNS, reverse proxy configurations, load balancer pools, and certificate inventories. A renamed site with a generic app pool will also evade the "halo" string match, so ask the service desk and application owners directly.

For each instance, record its **owner, version, internet exposure, database server, service accounts, and integrations**. You'll need all of it later.

## Step 2: Restrict Access

If you can't patch immediately, remove public access. The best control point is usually the edge firewall, reverse proxy, or load balancer. Allow only a trusted VPN or management range, and make sure nobody can bypass the proxy by reaching the origin directly.

If the server uses the built-in IIS firewall rules, you can narrow their scope locally:

```powershell
# Replace with your approved VPN or management ranges.
$trusted = @('10.20.30.0/24', '10.20.40.0/24')

Get-NetFirewallRule -Name 'IIS-WebServerRole-HTTP*-In-TCP' |
    Set-NetFirewallRule -RemoteAddress $trusted

# Review the resulting scope.
Get-NetFirewallRule -Name 'IIS-WebServerRole-HTTP*-In-TCP' |
    Get-NetFirewallAddressFilter |
    Select-Object InstanceID, RemoteAddress
```

Check for other inbound allow rules, because a broader one can defeat this change. If a proxy sits in front of the server, Windows sees the proxy's address, so enforce client restrictions at the proxy.

Restricting inbound access won't evict an attacker who already has a foothold. Limit outbound traffic from the server to required destinations as well.

If you already see signs of compromise, isolate the host and bring in your incident response team before going further.

## Step 3: Preserve Evidence Before Patching

An upgrade can replace files, restart processes, and destroy useful evidence. Take a VM snapshot, including memory where your platform and procedures support it, and protect it as sensitive data. Don't let evidence collection leave an exposed server online: restrict access first.

This script collects IIS logs, IIS configuration, key event logs, and a hash inventory of the web root:

```powershell
# Run elevated. Adjust all three paths for your environment.
$webRoot = 'D:\Sites\HaloPSA'
$iisLogs = 'C:\inetpub\logs\LogFiles'
$case    = "E:\IR\$env:COMPUTERNAME-$(Get-Date -Format yyyyMMdd-HHmmss)"

New-Item -ItemType Directory -Path $case -Force | Out-Null

robocopy $iisLogs "$case\iis-logs" /E /COPY:DAT /DCOPY:T /R:1 /W:1
robocopy "$env:windir\System32\inetsrv\config" "$case\iis-config" /E /R:1 /W:1

wevtutil epl Security "$case\Security.evtx"
wevtutil epl System "$case\System.evtx"
wevtutil epl Application "$case\Application.evtx"
wevtutil epl 'Microsoft-Windows-PowerShell/Operational' "$case\PowerShell.evtx"

Get-ChildItem $webRoot -Recurse -File -Force |
    ForEach-Object {
        [pscustomobject]@{
            Path        = $_.FullName
            Length      = $_.Length
            CreatedUtc  = $_.CreationTimeUtc
            ModifiedUtc = $_.LastWriteTimeUtc
            SHA256      = (Get-FileHash $_.FullName -Algorithm SHA256).Hash
        }
    } | Export-Csv "$case\webroot-hashes.csv" -NoTypeInformation
```

Copy the results off the host and restrict access to them, since configuration files and logs can contain secrets. Also export reverse proxy, WAF, firewall, and EDR telemetry before retention limits erase it.

## Step 4: Patch, Then Prove It

Get the update and instructions through Halo's official channels. Confirm the fixed release for your deployment branch, take a tested database backup, and follow the supported upgrade path.

Then verify the result:

- The running version matches a fixed release in the advisory.
- Every web node, not just the primary, has been updated.
- Test, staging, and recovery instances are patched or shut down.
- Old application directories are no longer being served.
- VM templates and backups can't silently reintroduce the vulnerable build.
- Any vendor-specified post-upgrade steps are complete.

Keep public access restricted until you've finished the initial compromise review. **Patching closes the vulnerability. It doesn't remove a web shell, a rogue account, or a stolen API key.**

## Step 5: Hunt for Compromise

Because Halo described this as a zero-day, don't start your search at the disclosure date. I'd begin with 30 days and extend it if you find something suspicious or the advisory supports an earlier window. Defender advanced hunting holds up to 30 days of native data by default (up to 90 for supported data with an eligible ISOC license), so going further back may depend on Sentinel or another store that already retained it.

The Defender queries below use `Timestamp`. If you run them against the same tables in Sentinel, use `TimeGenerated`. Replace the example server names throughout.

### Suspicious Child Processes

This query looks for web application processes launching shells, scripting engines, and common living-off-the-land tools:

```kql
let HaloServers = dynamic(["halo-web-01", "halo-web-02"]);
DeviceProcessEvents
| where Timestamp > ago(30d)
| where DeviceName has_any (HaloServers)
| where InitiatingProcessFileName in~ ("w3wp.exe", "dotnet.exe")
| where FileName in~ (
    "cmd.exe", "powershell.exe", "pwsh.exe", "cscript.exe",
    "wscript.exe", "mshta.exe", "rundll32.exe", "regsvr32.exe",
    "certutil.exe", "bitsadmin.exe", "curl.exe", "whoami.exe",
    "net.exe", "net1.exe", "nltest.exe", "systeminfo.exe")
| project Timestamp, DeviceName, AccountName, InitiatingProcessFileName,
    InitiatingProcessCommandLine, FileName, ProcessCommandLine, SHA256
| order by Timestamp asc
```

A web worker process launching `cmd.exe` or `whoami.exe` deserves immediate investigation. If the application runs under its own executable, add that name to the parent list.

If you collect Sysmon in Splunk, this search looks for the same parent-child behavior:

```spl
index=windows source="*Microsoft-Windows-Sysmon/Operational" EventCode=1 earliest=-30d
| search host IN ("halo-web-01", "halo-web-02")
| where match(ParentImage, "(?i)(w3wp|dotnet)\.exe$")
| where match(Image, "(?i)(cmd|powershell|pwsh|cscript|wscript|mshta|rundll32|regsvr32|certutil|bitsadmin|curl|whoami|net|net1|nltest|systeminfo)\.exe$")
| table _time host User ParentImage ParentCommandLine Image CommandLine Hashes
| sort 0 _time
```

### Executable Content Written by the Web Process

This query looks for scripts, binaries, and server-side web files created, modified, or renamed by the web application:

```kql
let HaloServers = dynamic(["halo-web-01", "halo-web-02"]);
DeviceFileEvents
| where Timestamp > ago(30d)
| where DeviceName has_any (HaloServers)
| where InitiatingProcessFileName in~ ("w3wp.exe", "dotnet.exe")
| where ActionType in ("FileCreated", "FileModified", "FileRenamed")
| where FileName matches regex @"(?i)\.(aspx|ashx|asmx|asp|cshtml|config|dll|exe|ps1|bat|cmd|vbs|js)$"
| project Timestamp, DeviceName, ActionType, FolderPath, FileName, SHA256,
    InitiatingProcessAccountName, InitiatingProcessCommandLine
| order by Timestamp asc
```

ASP.NET can legitimately write compiled files to temporary directories. Prioritize new files in web-accessible or upload paths, then compare hashes with a clean vendor package of the same version. Don't rely on timestamps alone, because attackers can alter them.

### Newly Seen Web Paths

If IIS logs flow into Sentinel, this query looks for successfully requested paths that first appeared in the last seven days of a 30-day window:

```kql
let HaloServers = dynamic(["halo-web-01", "halo-web-02"]);
W3CIISLog
| where TimeGenerated > ago(30d)
| where Computer has_any (HaloServers)
| where scStatus startswith "2"
| summarize FirstSeen = min(TimeGenerated), LastSeen = max(TimeGenerated),
    Requests = count(), ClientCount = dcount(cIP),
    Methods = make_set(csMethod, 10), Clients = make_set(cIP, 20)
    by Computer, csUriStem
| where FirstSeen > ago(7d)
| order by ClientCount asc, FirstSeen asc
```

Paths containing record IDs will create noise. Look closely at unfamiliar server-side files, paths used by only one or two clients, and requests that line up with process or file alerts. Behind a proxy, `cIP` may be the proxy address, so correlate with its logs.

### Unexpected Outbound Connections

This query looks for public destinations contacted by the web process, with the least common listed first:

```kql
let HaloServers = dynamic(["halo-web-01", "halo-web-02"]);
DeviceNetworkEvents
| where Timestamp > ago(30d)
| where DeviceName has_any (HaloServers)
| where InitiatingProcessFileName in~ ("w3wp.exe", "dotnet.exe")
| where ActionType == "ConnectionSuccess" and RemoteIPType in ("Public", "FourToSixMapping")
| extend RemoteIP = iff(RemoteIPType == "FourToSixMapping", replace_string(RemoteIP, "::ffff:", ""), RemoteIP)
| where RemoteIPType == "Public"
    or not(ipv4_is_private(RemoteIP) or ipv4_is_in_range(RemoteIP, "127.0.0.0/8"))
| summarize FirstSeen = min(Timestamp), LastSeen = max(Timestamp),
    Connections = count()
    by DeviceName, RemoteIP, RemoteUrl, RemotePort
| order by Connections asc, FirstSeen desc
```

Compare the results with your integration inventory. Legitimate email, identity, and RMM connections should have an owner and a reason.

### Database and Application Changes

On a dedicated SQL Server instance, check whether command execution is enabled and review recently changed logins:

```sql
SELECT name, value_in_use
FROM sys.configurations
WHERE name IN ('xp_cmdshell', 'Ole Automation Procedures', 'clr enabled');

SELECT name, type_desc, create_date, modify_date, is_disabled,
       IS_SRVROLEMEMBER('sysadmin', name) AS is_sysadmin
FROM sys.server_principals
WHERE type IN ('S', 'U', 'G')
ORDER BY modify_date DESC;
```

An enabled feature isn't proof of compromise, but it should match your approved baseline.

Inside HaloPSA, review:

- New or modified administrators, agents, roles, and SSO settings
- New API applications, permissions, and secrets
- Changed webhooks, automations, and integrations
- Unusual exports, bulk record access, or report activity
- Tickets or messages used to send unexpected links or files

On the host, check scheduled tasks, services, local administrators, IIS modules, and remote access tools.

## Step 6: Decide Whether to Rebuild

Use a simple decision rule:

| Finding | Response |
|---|---|
| Patched, good telemetry, no suspicious activity | Restore access gradually and keep monitoring |
| Exposed while unpatched, with major log gaps | Treat compromise as unresolved; rotate high-value secrets and consider a rebuild |
| Web shell, unexplained command execution, or rogue admin | Isolate, investigate, rebuild from trusted media, and rotate secrets |

I wouldn't clean a confirmed compromised server in place. Deleting the file you found doesn't prove you found everything.

Rotate secrets from a known-clean system, after containment, so an attacker can't collect the replacements. Prioritize:

1. RMM and remote access integrations
2. Identity provider and Microsoft 365 application secrets
3. HaloPSA API credentials and administrator accounts
4. Database and Windows service accounts
5. Email, billing, documentation, and webhook credentials
6. TLS private keys stored on the host

Revoke active sessions and tokens too, then review each connected system's audit logs for use of the old credentials. If you're an MSP, bring in legal, privacy, and customer communications leads early enough to assess your notification duties.

## The Takeaway

Your checklist for right now:

- [ ] Inventory production, test, recovery, and forgotten instances
- [ ] Remove unnecessary internet exposure
- [ ] Preserve logs, snapshots, and file hashes
- [ ] Apply the fixed release and verify every node
- [ ] Hunt back before the public disclosure date
- [ ] Review PSA integrations and downstream systems
- [ ] Rebuild and rotate secrets where evidence warrants it

Once the emergency passes, keep the improvements. Put the PSA behind a VPN or identity-aware proxy where practical, run it with least-privilege service accounts, restrict outbound traffic, and ship its logs off the host.

The question to answer isn't only "Are we patched?" It's **"Can we show that nobody got in before we patched?"** Don't close the incident until you have a defensible answer to both.

## Sources

- [Halo Confirms Hackers Are Exploiting Halo2Shell on Unpatched Self-Hosted HaloPSA Servers](https://thehackernews.com/2026/12/halo-confirms-hackers-are-exploiting.html) (2026-12-29)
