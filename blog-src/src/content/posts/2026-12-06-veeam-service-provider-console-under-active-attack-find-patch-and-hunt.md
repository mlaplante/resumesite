---
title: "Veeam Service Provider Console Under Active Attack: Find, Patch, and Hunt"
date: 2026-12-06
category: "thought-leadership"
tags: ["veeam", "vulnerability-management", "threat-hunting", "incident-response", "powershell"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Attackers like backup infrastructure for a simple reason. If you control the backups, you control the recovery. Every ransomware crew that has made..."
---

Attackers like backup infrastructure for a simple reason. If you control the backups, you control the recovery. Every ransomware crew that has made real money understands this, and it is why vulnerabilities in backup management planes get weaponized so quickly.

The latest example: the Canadian Centre for Cyber Security has warned that two security flaws in the **Veeam Service Provider Console (VSPC)** are being exploited in the wild. Veeam patched both in August 2026 in **version 9.3.0.35057**. If you run VSPC, either as an MSP or as an enterprise using it to manage distributed Veeam deployments, this post walks you through three jobs:

1. **Find** every VSPC instance you own, including the ones you forgot about.
2. **Patch** them to the fixed build and confirm the update applied.
3. **Hunt** for signs that someone got there before you did.

## What We Know (and What We Don't)

Here is what the public reporting supports:

| Detail | Status |
|---|---|
| Affected product | Veeam Service Provider Console |
| Fixed version | 9.3.0.35057 (released August 2026) |
| Exploitation status | Actively exploited, per the Canadian Centre for Cyber Security |
| CVE-2026-58072 | CVSS 9.0. Allows arbitrary file write on the management server |
| Second CVE | **Confirm the identifier and details in Veeam's advisory** |

The coverage that carried this warning also grouped these flaws with vulnerabilities in other products, including OpenEMR, under a broader "actively exploited" banner. This post covers only the VSPC side. If you run the other affected software, read those advisories separately.

There are also gaps. I have not seen public detail on the exploitation preconditions for CVE-2026-58072, such as whether it needs authentication. I also don't know of any attribution to a particular threat actor or any published indicators of compromise. **Read Veeam's advisory for the authoritative component list and preconditions** before you scope your response. I won't guess at those details, and you shouldn't build your response plan around guesses either.

Even without those details, "arbitrary file write on the management server" tells you a lot about what to look for. We'll use it.

## Why a File Write Bug on VSPC Is So Dangerous

An arbitrary file write sounds less dramatic than "remote code execution." On a Windows server running IIS and a pile of .NET services, the gap between the two is usually small. Attackers who can write files anywhere on disk tend to turn that into code execution in a few common ways:

- **Drop a web shell** (`.aspx`, `.ashx`, `.asmx`) into a directory served by IIS.
- **Overwrite or plant a DLL** that a privileged service loads on its next start.
- **Write a script or config file** that something scheduled will execute or parse later.
- **Tamper with application configuration** (`web.config`, service configs) to change behavior.

VSPC also sits in a privileged spot. It is the multi-tenant control plane: it talks to managed Veeam Backup & Replication servers, agents, and Cloud Connect infrastructure, and it often holds integration credentials for RMM and PSA tools. For an MSP, a compromised VSPC can become a supply-chain incident across every customer it manages.

That is the threat model. Now let's work through it.

## Step 1: Find Every VSPC Instance

You can't patch what you don't know about. In my experience the dangerous instances are rarely the production console the team logs into every day. They are the lab build someone stood up for a proof-of-concept, the instance inherited in an acquisition, or the "temporary" second console that has been running for four years.

### Inventory from the endpoint side

Software inventory from your CMDB or endpoint management tool is a good start. I also like to check the uninstall registry keys directly, because that reflects what is actually installed rather than what someone recorded. VSPC was previously named Veeam Availability Console, so match on both names:

```powershell
# Find-VSPC.ps1 - run locally or via Invoke-Command
$TargetVersion = [version]'9.3.0.35057'

$uninstallPaths = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)

Get-ItemProperty -Path $uninstallPaths -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match 'Service Provider Console|Availability Console' } |
    ForEach-Object {
        $parsed = $null
        $ok = [version]::TryParse($_.DisplayVersion, [ref]$parsed)
        [pscustomobject]@{
            Computer        = $env:COMPUTERNAME
            Product         = $_.DisplayName
            DisplayVersion  = $_.DisplayVersion
            AtOrAboveFixed  = if ($ok) { $parsed -ge $TargetVersion } else { 'CheckManually' }
            InstallLocation = $_.InstallLocation
        }
    }
```

To run it across your Windows estate:

```powershell
$servers = Get-ADComputer -Filter 'OperatingSystem -like "*Server*"' |
           Select-Object -ExpandProperty DNSHostName

Invoke-Command -ComputerName $servers -FilePath .\Find-VSPC.ps1 `
    -ErrorAction SilentlyContinue -ThrottleLimit 32 |
    Select-Object Computer, Product, DisplayVersion, AtOrAboveFixed, InstallLocation |
    Export-Csv .\vspc-inventory.csv -NoTypeInformation
```

Some caveats:

- **VSPC has multiple components**, including the server, the web UI, and management agents. Each may register under its own display name. Check Veeam's advisory to see which components need updating. Don't assume a single version string covers everything.
- **The `DisplayVersion` format may not exactly match the build number** in the advisory. Anything marked `CheckManually` should be verified in the console's About page.
- **Hosts you can't reach over WinRM still count.** Track them as inventory gaps.

### Inventory from the network side

Endpoint inventory misses unmanaged hosts. Back it up with a network sweep. The VSPC web UI is commonly deployed on TCP 1280, but deployments vary, so check your own configuration and add any custom ports:

```bash
# Sweep internal ranges for likely VSPC web UIs
nmap -p 1280,443 --open -sV --script http-title \
  -oA vspc-sweep 10.0.0.0/16

# Pull out hits that look like Veeam
grep -i -E "veeam|service provider console" vspc-sweep.gnmap
```

Then check from the **outside**. Run the same sweep against your public IP space from an external vantage point, or query your attack surface management tool. Internet-exposed VSPC instances go to the top of the priority list.

## Step 2: Patch, Then Verify

The fix is version **9.3.0.35057**. Getting there safely looks like this:

1. **Back up the VSPC configuration database.** VSPC uses Microsoft SQL Server, so take a full backup before the upgrade:

   ```sql
   -- Adjust the database name to match your deployment
   -- On SQL Server Express, remove COMPRESSION: that edition doesn't support it
   BACKUP DATABASE [VSPC] 
   TO DISK = N'D:\Backups\VSPC_pre_9.3.0.35057.bak'
   WITH COPY_ONLY, COMPRESSION, CHECKSUM, STATS = 10;
   ```

2. **Snapshot the VM** if VSPC is virtualized. Keep the snapshot only as long as you need it for rollback.

3. **Follow Veeam's documented upgrade order** for multi-component deployments, where the server and web UI live on separate hosts. Check the release notes for that order instead of guessing.

4. **Don't skip the hunt (Step 3) just because the patch went in.** Patching closes the door. It does not remove anyone already inside. If you can, collect forensic artifacts *before* patching, because the upgrade overwrites files and timestamps you may want later.

5. **Re-run your inventory script** afterward and confirm every row reads `AtOrAboveFixed = True`.

If you can't patch right away, cut off exposure. Remove internet-facing access to the web UI, restrict it to a management VLAN or VPN with MFA, and turn up monitoring on the host until the upgrade lands. That reduces risk but does not fix the vulnerability, so schedule the patch anyway.

## Step 3: Hunt for Exploitation

With active exploitation confirmed and no public IOCs (that I'm aware of), we hunt on behavior. An arbitrary file write points to four high-signal places to look:

1. **New or modified files** in VSPC install directories and IIS web roots
2. **Unsigned binaries** where only Veeam-signed code should exist
3. **Unusual child processes** spawned by VSPC services or IIS worker processes
4. **Web requests** to files that shouldn't exist

### Hunt 1: Recently written files in VSPC and IIS paths

First, discover the actual paths instead of hardcoding them:

```powershell
Import-Module WebAdministration -ErrorAction SilentlyContinue

$roots = @()

# IIS sites (VSPC Web UI is hosted in IIS)
$roots += Get-Website | ForEach-Object {
    [Environment]::ExpandEnvironmentVariables($_.physicalPath)
}

# VSPC install locations from the registry
$roots += Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
                           'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' `
          -ErrorAction SilentlyContinue |
          Where-Object { $_.DisplayName -match 'Service Provider Console|Availability Console' -and $_.InstallLocation } |
          Select-Object -ExpandProperty InstallLocation

$roots = $roots | Where-Object { $_ -and (Test-Path $_) } | Sort-Object -Unique
$roots
```

Next, look for suspicious file types written within your hunt window. We don't know when exploitation started, so go back as far as your data allows and at least well before the August 2026 patch release:

```powershell
$Since = (Get-Date).AddDays(-180)
$suspectExt = '.aspx','.ashx','.asmx','.asp','.dll','.exe','.ps1','.bat','.cmd','.vbs','.js','.config'

$findings = foreach ($root in $roots) {
    Get-ChildItem -Path $root -Recurse -File -Force -ErrorAction SilentlyContinue |
        Where-Object {
            $suspectExt -contains $_.Extension.ToLower() -and
            ($_.CreationTime -gt $Since -or $_.LastWriteTime -gt $Since)
        } |
        ForEach-Object {
            $sig = Get-AuthenticodeSignature -FilePath $_.FullName -ErrorAction SilentlyContinue
            [pscustomobject]@{
                Path          = $_.FullName
                Created       = $_.CreationTime
                Modified      = $_.LastWriteTime
                SizeBytes     = $_.Length
                SHA256        = (Get-FileHash $_.FullName -Algorithm SHA256).Hash
                SignStatus    = $sig.Status
                Signer        = $sig.SignerCertificate.Subject
            }
        }
}

$findings | Sort-Object Created -Descending |
    Export-Csv .\vspc-file-hunt.csv -NoTypeInformation
```

How to triage the output:

- **ASP.NET files (`.aspx`, `.ashx`) aren't Authenticode-signed**, so judge them by location and timing. `.ps1` files can be signed, so check their signature too. A lone `.aspx` with a random name, created on a date with no corresponding upgrade, is a strong lead.
- **Binaries (`.dll`, `.exe`) in Veeam paths should be signed by Veeam.** Anything `NotSigned` or signed by someone else needs an explanation.
- **Correlate timestamps against your change records.** Legitimate upgrades write many files at once. A single file written at 03:12 on a Sunday is a different story.
- **Be aware of timestomping.** If an attacker could write files, they could also alter timestamps. Use EDR file-creation telemetry or MFT analysis where possible, since those sources are much harder to fake than `CreationTime`.

### Hunt 2: Grep IIS logs for requests to suspect files

If Hunt 1 turns up a candidate web shell, check whether anyone actually used it. This also gives you attacker source IPs to pivot on:

```powershell
$suspectNames = $findings |
    Where-Object { $_.Path -match '\.(aspx|ashx|asmx|asp)$' } |
    ForEach-Object { Split-Path $_.Path -Leaf }

$iisLogRoot = "$env:SystemDrive\inetpub\logs\LogFiles"

Get-ChildItem $iisLogRoot -Recurse -Filter *.log |
    Select-String -Pattern ($suspectNames | ForEach-Object { [regex]::Escape($_) }) |
    Select-Object Path, LineNumber, Line |
    Export-Csv .\vspc-iis-hits.csv -NoTypeInformation
```

If your IIS logs live somewhere else or were already shipped to a SIEM, run the same search there. Look for POST requests and odd user agents, and note which client IPs touched the file first.

### Hunt 3: Process lineage in your EDR or SIEM

A web shell or planted DLL eventually runs commands. The classic signal is a shell or LOLBin spawned by `w3wp.exe` or by a Veeam service process. Here is a KQL query for Microsoft Defender for Endpoint / Sentinel:

```kql
let lookback = 180d;
DeviceProcessEvents
| where Timestamp > ago(lookback)
| where InitiatingProcessFileName =~ "w3wp.exe"
     or InitiatingProcessFolderPath has @"\Veeam\"
| where FileName in~ ("cmd.exe","powershell.exe","pwsh.exe","rundll32.exe",
                      "regsvr32.exe","mshta.exe","certutil.exe","bitsadmin.exe",
                      "whoami.exe","net.exe","net1.exe","nltest.exe","wmic.exe")
| project Timestamp, DeviceName, AccountName,
          InitiatingProcessFileName, InitiatingProcessCommandLine,
          FileName, ProcessCommandLine
| order by Timestamp desc
```

Pair it with file-creation telemetry, which also helps with the timestomping problem:

```kql
DeviceFileEvents
| where Timestamp > ago(180d)
| where ActionType in ("FileCreated","FileModified")
| where FolderPath has @"\Veeam\" or FolderPath has @"\inetpub\"
| where FileName matches regex @"(?i)\.(aspx|ashx|asmx|dll|exe|ps1|bat|config)$"
| where InitiatingProcessFileName !in~ ("msiexec.exe","TrustedInstaller.exe")
| project Timestamp, DeviceName, FolderPath, FileName, SHA256,
          InitiatingProcessFileName, InitiatingProcessCommandLine
| order by Timestamp desc
```

**Check how far back your data goes.** Defender advanced hunting keeps 30 days of native data by default, so `ago(180d)` won't reach August unless your tenant has longer retention or you keep these tables in Microsoft Sentinel. An empty result is not proof of a clean 180 days.

Expect some noise. Veeam components legitimately launch PowerShell for certain operations, and your installer exclusions may need tuning. **Baseline first**: run the query over a known-clean period, record the normal parent/child pairs, and then exclude those specific command lines. Don't exclude whole binaries.

If you run Sysmon with a different SIEM, here is a portable Sigma rule:

```yaml
title: Suspicious Child Process of Veeam Service Provider Console Host Processes
id: 4f1c2a7e-9b3d-4e8a-a6c1-2d7e5f0b9c13
status: experimental
description: Detects shells and LOLBins spawned by IIS workers or Veeam processes on VSPC servers
logsource:
  category: process_creation
  product: windows
detection:
  parent:
    - ParentImage|endswith: '\w3wp.exe'
    - ParentImage|contains: '\Veeam\'
  child:
    Image|endswith:
      - '\cmd.exe'
      - '\powershell.exe'
      - '\pwsh.exe'
      - '\rundll32.exe'
      - '\regsvr32.exe'
      - '\mshta.exe'
      - '\certutil.exe'
      - '\whoami.exe'
      - '\nltest.exe'
  condition: parent and child
falsepositives:
  - Legitimate Veeam maintenance scripts (baseline and exclude by command line)
level: high
```

### Hunt 4: Persistence and lateral movement

If an attacker got code execution, they probably tried to keep it. On each VSPC host, check:

```powershell
# Services created recently (System log, Event ID 7045)
Get-WinEvent -FilterHashtable @{ LogName='System'; Id=7045; StartTime=$Since } |
    Select-Object TimeCreated, @{n='Service';e={$_.Properties[0].Value}},
                  @{n='ImagePath';e={$_.Properties[1].Value}}

# Scheduled tasks with actions pointing outside expected paths
Get-ScheduledTask | ForEach-Object {
    foreach ($a in $_.Actions) {
        [pscustomobject]@{ Task = $_.TaskPath + $_.TaskName; Execute = $a.Execute; Args = $a.Arguments }
    }
} | Where-Object { $_.Execute -and $_.Execute -notmatch '^(%windir%|C:\\Windows\\|C:\\Program Files)' }

# Local admin group membership
Get-LocalGroupMember -Group Administrators
```

Also review authentication logs for the VSPC service accounts and console admin accounts. Look for logons from unexpected hosts, especially toward the managed Veeam Backup & Replication servers. For an attacker, VSPC is a starting point, not the final target.

## If You Find Something

Treat a confirmed hit as a backup-infrastructure compromise. Act accordingly:

1. **Isolate the host at the network layer** using EDR containment or switch ACLs. Don't power it off or rebuild it yet. Collect memory and disk images first.
2. **Assume stored credentials are burned.** Rotate VSPC admin accounts, SQL service accounts, and any credentials VSPC holds for managed servers, Cloud Connect, and RMM/PSA integrations.
3. **Check backup integrity across managed environments.** Look for deleted restore points, changed retention policies, disabled jobs, or encryption settings changed without approval. Confirm your immutable or air-gapped copies are intact.
4. **Scope downstream.** For MSPs, this means working out which customers the compromised console could reach, and meeting your contractual and regulatory notification obligations.
5. **Rebuild from known-good media** at the fixed version rather than "cleaning" the compromised host.

## Hardening So the Next One Hurts Less

This won't be the last VSPC vulnerability, and backup management planes will stay a favorite target. A few structural changes pay off over time:

- **Don't expose management consoles directly to the internet.** Put them behind VPN or zero-trust access with phishing-resistant MFA.
- **Isolate backup infrastructure** in its own management network and, ideally, its own administrative identity domain. Your backup admins shouldn't share credentials with the production AD they're protecting.
- **Run EDR on backup servers.** I still see backup hosts excluded "for performance." That trade-off isn't worth it.
- **Alert on version drift.** Schedule the inventory script above, ship its CSV to your SIEM, and alert on any VSPC instance below the current fixed build.
- **Keep at least one immutable backup copy** that the VSPC control plane cannot delete, even if fully compromised.

## Key Takeaways

- Two VSPC flaws are under active exploitation. The fix is **version 9.3.0.35057**, released in August 2026.
- **CVE-2026-58072 (CVSS 9.0)** allows arbitrary file write on the management server. Treat that as a path to code execution. Confirm the second CVE and the affected components in Veeam's advisory.
- **Find** instances through registry inventory *and* network sweeps, internal and external.
- **Patch**, then verify every component reports the fixed build.
- **Hunt** for unsigned or unexpected files in VSPC and IIS paths, shells spawned by `w3wp.exe` or Veeam processes, and IIS requests to suspect files. Go back further than the patch date.
- If you find evidence of compromise, assume your backups and stored credentials are in scope, and respond on that basis.

Patching is the easy part, and most teams will finish it this week. The hunt is where you learn whether you need to start an incident response.

## Sources

- [Hackers Exploit 10 Veeam and OpenEMR Vulnerabilities in Active Cyberattacks](https://thehackernews.com/2026/12/hackers-exploit-10-veeam-and-openemr.html) (2026-12-05)
