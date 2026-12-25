---
title: "TeamViewer CVSS 10 RCE Chain: Find Every Install, Patch Fast, Hunt for Abuse"
date: 2026-12-08
category: "thought-leadership"
tags: ["vulnerability-management", "incident-response", "threat-hunting", "remote-access", "patch-management"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "On Monday, December 7, 2026, TeamViewer released security updates for all supported platforms. One of them fixes a critical vulnerability chain..."
---

On Monday, December 7, 2026, TeamViewer released security updates for all supported platforms. One of them fixes a critical vulnerability chain tracked as **CVE-2026-125690**, rated **CVSS 10.0**. Per the vendor, "successful exploitation could allow an attacker to execute code on affected devices over a network."

A remote access tool with a network-reachable code execution flaw at maximum severity is about as bad as patch Tuesday gets, and this one arrived a day early. TeamViewer exists to give someone else control of a machine. If an attacker can get code running inside it, they get the same reach your helpdesk has.

Early in a disclosure, the public details are thin. As I write this, I am not going to guess at affected version ranges, attack preconditions, authentication requirements, or whether exploitation has been observed. **Pull the fixed versions and any stated preconditions directly from TeamViewer's security bulletin**, and treat anything else you read, including this post, as secondary.

What I can give you is the playbook I use for this class of event:

1. **Find every install**, including the ones nobody approved.
2. **Patch or contain** within hours, not days.
3. **Hunt** for signs that someone got there before you.

Let's get into the code.

---

## Why TeamViewer Is Harder to Inventory Than You Think

In most enterprises, TeamViewer shows up in at least four forms:

| Form | How it gets there | Shows up in software inventory? |
|---|---|---|
| Full installed client | IT deployment, user install | Usually |
| TeamViewer Host | Unattended access deployments, MSP tooling | Usually |
| QuickSupport / portable EXE | Downloaded during a support call | **Almost never** |
| Bundled/OEM or vendor-installed | Third-party support contracts, appliances, kiosks | Sometimes |

The third row is where incident responders lose sleep. A user runs `TeamViewerQS.exe` from `Downloads` during a vendor support call. It never touches the uninstall registry, and your CMDB has no idea it exists. Then it gets run again six months later.

So we inventory three ways: **installed software**, **files on disk**, and **network behavior**. Any one of them alone will miss machines.

---

## Step 1: Find Every Install

### Windows: Registry and Disk Sweep

This PowerShell script checks the uninstall keys, the TeamViewer-specific registry hive, and the common drop locations for portable binaries. It emits structured objects you can ship to a central share or your SIEM.

```powershell
# Find-TeamViewer.ps1
# Run as SYSTEM via your RMM/Intune/SCCM. Outputs JSON to stdout.

$results = New-Object System.Collections.Generic.List[object]
$hostname = $env:COMPUTERNAME

# 1. Uninstall keys (32- and 64-bit views)
$uninstallPaths = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
foreach ($path in $uninstallPaths) {
    Get-ItemProperty $path -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like '*TeamViewer*' } |
        ForEach-Object {
            $results.Add([pscustomobject]@{
                Host    = $hostname
                Source  = 'UninstallKey'
                Name    = $_.DisplayName
                Version = $_.DisplayVersion
                Path    = $_.InstallLocation
            })
        }
}

# 2. Per-user installs (HKU) - catches non-admin installs
Get-ChildItem 'Registry::HKEY_USERS' -ErrorAction SilentlyContinue | ForEach-Object {
    $userUninstall = "Registry::$($_.Name)\Software\Microsoft\Windows\CurrentVersion\Uninstall\*"
    Get-ItemProperty $userUninstall -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like '*TeamViewer*' } |
        ForEach-Object {
            $results.Add([pscustomobject]@{
                Host    = $hostname
                Source  = 'UserUninstallKey'
                Name    = $_.DisplayName
                Version = $_.DisplayVersion
                Path    = $_.InstallLocation
            })
        }
}

# 3. Portable / QuickSupport binaries on disk
$searchRoots = @('C:\Users', 'C:\ProgramData', 'C:\Temp', 'C:\Windows\Temp')
foreach ($root in $searchRoots) {
    Get-ChildItem -Path $root -Recurse -Include 'TeamViewer*.exe' `
        -ErrorAction SilentlyContinue -Force |
        ForEach-Object {
            $vi = $_.VersionInfo
            $results.Add([pscustomobject]@{
                Host    = $hostname
                Source  = 'FileOnDisk'
                Name    = $_.Name
                Version = $vi.FileVersion
                Path    = $_.FullName
            })
        }
}

# 4. Running processes and services right now
Get-CimInstance Win32_Service |
    Where-Object { $_.Name -like '*TeamViewer*' } |
    ForEach-Object {
        $results.Add([pscustomobject]@{
            Host    = $hostname
            Source  = 'Service'
            Name    = $_.Name
            Version = $_.State
            Path    = $_.PathName
        })
    }

$results | ConvertTo-Json -Depth 3
```

A few notes from running sweeps like this at scale:

- **The recursive `C:\Users` walk is slow** on machines with large profiles. Run it at low priority, or scope it to `Downloads`, `Desktop`, and `AppData\Local\Temp` if your fleet is big.
- **Product-name matching is noisy on purpose.** You will catch MSP-branded and custom-module builds that way. Triage by hand rather than filtering them out.
- **Unsigned or oddly-signed `TeamViewer*.exe` files are a finding in their own right.** Add `Get-AuthenticodeSignature` if you have time to spare:

```powershell
Get-AuthenticodeSignature $path | Select-Object Status, @{n='Signer';e={$_.SignerCertificate.Subject}}
```

### macOS

```bash
#!/bin/bash
# find-teamviewer-macos.sh
for app in /Applications/TeamViewer*.app /Users/*/Applications/TeamViewer*.app \
           /Users/*/Downloads/TeamViewer*.app; do
  [ -d "$app" ] || continue
  ver=$(defaults read "$app/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null)
  echo "$(hostname),$app,$ver"
done

# Launch daemons/agents indicate unattended access is configured
ls /Library/LaunchDaemons/ /Library/LaunchAgents/ 2>/dev/null | grep -i teamviewer
```

### Linux

```bash
#!/bin/bash
# find-teamviewer-linux.sh
if command -v dpkg >/dev/null; then
  dpkg-query -W -f='${Package},${Version}\n' 'teamviewer*' 2>/dev/null
fi
if command -v rpm >/dev/null; then
  rpm -qa --qf '%{NAME},%{VERSION}-%{RELEASE}\n' | grep -i teamviewer
fi
systemctl list-units --all --no-legend | grep -i teamviewer
# Tarball/portable installs
find /opt /home /tmp -maxdepth 4 -iname 'teamviewer*' -type f 2>/dev/null
```

### osquery: One Query, Every Platform

If you run osquery or a product built on it, these queries give you fleet-wide coverage in minutes:

```sql
-- Windows installed programs
SELECT name, version, install_location, install_date
FROM programs WHERE name LIKE '%TeamViewer%';

-- macOS apps
SELECT name, bundle_short_version, path
FROM apps WHERE name LIKE 'TeamViewer%';

-- Linux packages
SELECT name, version FROM deb_packages WHERE name LIKE 'teamviewer%'
UNION
SELECT name, version FROM rpm_packages WHERE name LIKE 'teamviewer%';

-- Anything TeamViewer-ish running right now, any OS
SELECT pid, name, path, cmdline, start_time
FROM processes WHERE name LIKE '%TeamViewer%' OR path LIKE '%TeamViewer%';
```

### Network Discovery: Catch the Machines Your Agents Can't See

Endpoint agents miss unmanaged devices, contractor laptops, and the kiosk in the lobby. Network telemetry catches them. TeamViewer clients typically talk to TeamViewer's infrastructure over **TCP 5938** and fall back to 443/80 when that port is blocked. Look for both the port and the DNS pattern.

**Zeek (conn.log + dns.log):**

```bash
# Hosts talking on the TeamViewer native port
zcat conn.*.log.gz | zeek-cut id.orig_h id.resp_h id.resp_p \
  | awk '$3 == 5938 {print $1}' | sort | uniq -c | sort -rn

# Hosts resolving TeamViewer infrastructure
zcat dns.*.log.gz | zeek-cut id.orig_h query \
  | grep -i 'teamviewer\.com' | awk '{print $1}' | sort -u
```

**Splunk (firewall + DNS):**

```spl
(index=firewall dest_port=5938) OR (index=dns query="*teamviewer.com")
| stats earliest(_time) as first_seen latest(_time) as last_seen
        values(dest_port) as ports count by src_ip
| convert ctime(first_seen) ctime(last_seen)
| sort - count
```

Join this list against your endpoint inventory. **Any IP that shows TeamViewer network activity but has no matching install record is your highest-priority investigation.** It is either a portable binary, an unmanaged device, or something worse.

---

## Step 2: Patch Fast (or Contain Faster)

### Build a Version Gate

Don't hardcode a "safe" version from a blog post or a Slack thread. Pull the minimum fixed version **for each product line and platform** from TeamViewer's advisory, and put it in a variable. The comparison logic is straightforward because TeamViewer uses dotted numeric versions that cast cleanly to `[version]`:

```powershell
# Set from the vendor advisory. Do not guess.
$MinFixed = [version]'X.Y.Z.W'

$installed = Get-ItemProperty 'HKLM:\SOFTWARE\*\Microsoft\Windows\CurrentVersion\Uninstall\*',
                              'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*' `
                              -ErrorAction SilentlyContinue |
             Where-Object DisplayName -like '*TeamViewer*'

foreach ($app in $installed) {
    try { $v = [version]$app.DisplayVersion } catch { $v = $null }
    $status = if ($v -and $v -ge $MinFixed) { 'PATCHED' } else { 'VULNERABLE_OR_UNKNOWN' }
    "{0},{1},{2},{3}" -f $env:COMPUTERNAME, $app.DisplayName, $app.DisplayVersion, $status
}
```

Note the `VULNERABLE_OR_UNKNOWN` bucket. If you can't parse the version, assume the machine is exposed until a human checks it.

### Deployment Options

**Windows, via winget** (useful for smaller fleets or as an RMM script):

```powershell
winget upgrade --id TeamViewer.TeamViewer --silent --accept-package-agreements --accept-source-agreements
winget upgrade --id TeamViewer.TeamViewer.Host --silent --accept-package-agreements --accept-source-agreements
```

**Windows, via MSI** (preferred for managed deployments). If you deploy TeamViewer with a customized MSI tied to your TeamViewer management console configuration, rebuild or re-download the package from your account so your policy and assignment settings carry forward. Then push it with your normal tooling:

```powershell
msiexec.exe /i "TeamViewer_Full.msi" /qn /norestart /l*v "C:\Windows\Temp\tv_upgrade.log"
```

**macOS:**

```bash
# Homebrew-managed endpoints
brew upgrade --cask teamviewer
# Otherwise push the updated PKG via Jamf/Kandji/Intune
```

**Linux:**

```bash
sudo apt-get update && sudo apt-get install --only-upgrade teamviewer   # Debian/Ubuntu
sudo dnf upgrade teamviewer                                            # RHEL/Fedora
```

Verify after deployment. A "succeeded" status in your deployment tool is not the same as the new version running in memory. Re-run the inventory query, and also check the running process's file version:

```powershell
Get-Process TeamViewer* -ErrorAction SilentlyContinue |
    Select-Object Name, Id, @{n='FileVersion';e={$_.MainModule.FileVersion}}
```

### If You Can't Patch Today: Contain

Some systems can't take an update on short notice. Production-floor machines, medical devices, and vendor-controlled appliances are the usual examples. For those, reduce exposure in this order:

1. **Stop and disable the service** on machines that don't need unattended access right now:
   ```powershell
   Stop-Service TeamViewer -Force
   Set-Service TeamViewer -StartupType Disabled
   ```
   ```bash
   sudo systemctl disable --now teamviewerd
   ```
2. **Block TeamViewer at the egress firewall** for every segment that doesn't have a documented business need. Block TCP 5938 and the TeamViewer domains at your DNS/proxy layer. Without the 443 fallback rule in place, port-blocking alone is insufficient.
3. **Disable incoming LAN connections** if your deployment allows them. Direct LAN connectivity widens the attack surface beyond the vendor's brokered path. Check the advisory to see whether this matters for this specific chain.
4. **Enforce allowlists and two-factor connection approval** through TeamViewer's management policies. This does not fix a code execution bug, but it shrinks the surrounding blast radius.
5. **Block portable execution** with AppLocker or WDAC, so the next `TeamViewerQS.exe` can't run from `Downloads`:

```xml
<!-- AppLocker: deny TeamViewer binaries outside Program Files -->
<FilePathRule Id="b1c3e8a2-0000-4000-8000-000000000001"
              Name="Deny TeamViewer outside Program Files"
              Description="Block portable/QuickSupport execution from user-writable paths"
              UserOrGroupSid="S-1-1-0" Action="Deny">
  <Conditions>
    <FilePathCondition Path="%OSDRIVE%\Users\*\TeamViewer*.exe" />
  </Conditions>
</FilePathRule>
```

Pair that with a path rule that allows the centrally-deployed build under `%PROGRAMFILES%\TeamViewer\*`. A publisher rule matches the signature and file details, not the location, so it would also allow a signed portable copy. That way you get one sanctioned TeamViewer instead of a dozen unknown ones.

---

## Step 3: Hunt for Abuse

Patching closes the door. It tells you nothing about whether someone already came through it. Given a CVSS 10.0 rating on network-reachable code execution in a remote access tool, run a hunt even if no exploitation has been publicly reported. **Check the vendor advisory and your threat intel feeds for any published indicators**, and use the behavioral hunts below to cover the gaps.

### Hunt 1: TeamViewer Spawning Shells and LOLBins

TeamViewer legitimately launches child processes during remote sessions, because a technician might open a command prompt. That makes this hunt baseline-dependent. Still, the parent-child relationship is your strongest signal.

**Microsoft Defender XDR (KQL):**

```kql
DeviceProcessEvents
| where Timestamp > ago(30d)
| where InitiatingProcessFileName in~ (
    "TeamViewer.exe", "TeamViewer_Service.exe", "TeamViewer_Desktop.exe", "TeamViewerQS.exe")
| where FileName in~ (
    "cmd.exe", "powershell.exe", "pwsh.exe", "rundll32.exe", "regsvr32.exe",
    "mshta.exe", "wscript.exe", "cscript.exe", "certutil.exe", "bitsadmin.exe",
    "net.exe", "net1.exe", "whoami.exe", "nltest.exe", "schtasks.exe")
| project Timestamp, DeviceName, InitiatingProcessFileName, FileName,
          ProcessCommandLine, AccountName
| order by Timestamp desc
```

Pay particular attention to **children of the service process** (`TeamViewer_Service.exe`) rather than the user-session process. The service runs with elevated privileges, and code execution against it is the scenario you most need to rule out.

**Sigma rule** (convert for your SIEM of choice):

```yaml
title: Suspicious Child Process of TeamViewer Service
id: 7f2c1a9e-3b4d-4e5f-8a6b-1c2d3e4f5a6b
status: experimental
description: Detects shells and LOLBins spawned by the TeamViewer service process
logsource:
  category: process_creation
  product: windows
detection:
  selection_parent:
    ParentImage|endswith: '\TeamViewer_Service.exe'
  selection_child:
    Image|endswith:
      - '\cmd.exe'
      - '\powershell.exe'
      - '\pwsh.exe'
      - '\rundll32.exe'
      - '\regsvr32.exe'
      - '\mshta.exe'
      - '\certutil.exe'
  condition: selection_parent and selection_child
falsepositives:
  - Legitimate administrative remote sessions (baseline by technician and time window)
level: high
```

**Linux equivalent (auditd):** watch for `execve` calls whose parent is `teamviewerd`:

```bash
for pid in $(pgrep teamviewerd); do
  ausearch -sc execve -pp "$pid" -ts this-month -i
done
```

This needs an audit rule that already logs `execve`, and it only finds children of the `teamviewerd` process that is running now.

### Hunt 2: Reconcile TeamViewer's Own Connection Logs

TeamViewer keeps local logs that make excellent ground truth. On Windows, check the install directory for:

- `Connections_incoming.txt`: a record of incoming sessions, including the remote TeamViewer ID, display name, start and end timestamps, and session type
- `TeamViewer<major>_Logfile.log`: verbose operational logging

Collect these fleet-wide and reconcile them against your sanctioned support activity:

```powershell
$log = @(${env:ProgramFiles}, ${env:ProgramFiles(x86)}) | Where-Object { $_ } |
    ForEach-Object { Join-Path $_ 'TeamViewer\Connections_incoming.txt' } |
    Where-Object { Test-Path $_ } | Select-Object -First 1
if ($log) {
    Get-Content $log | ForEach-Object {
        $f = $_ -split "`t"
        [pscustomobject]@{
            Host      = $env:COMPUTERNAME
            RemoteID  = $f[0]
            Name      = $f[1]
            Start     = $f[2]
            End       = $f[3]
            User      = $f[4]
            Type      = $f[5]
        }
    } | Export-Csv "\\collect-share\tv-logs\$env:COMPUTERNAME.csv" -NoTypeInformation
}
```

Then look for:

- **Remote IDs that don't belong to your helpdesk or approved vendors.** Maintain that list. If you don't have one, this incident is the reason to build it.
- **Sessions outside business hours** on machines that aren't in a follow-the-sun support model.
- **Very short sessions**, which can indicate scripted access.
- **Gaps or truncation in the log file.** Attackers clean up, and a log that ends abruptly is worth a look.

One caveat matters here. A code execution flaw in the network-facing component may not produce a normal "connection" entry at all. A clean connection log does **not** clear a host. Treat it as one input alongside the process and network hunts.

### Hunt 3: Post-Exploitation Footprints

If someone got code execution through TeamViewer, their next moves look like any other intrusion. Scope these hunts to hosts where TeamViewer is or was present:

```kql
// New services or scheduled tasks created shortly after TeamViewer activity
let tvHosts = DeviceProcessEvents
    | where Timestamp > ago(30d)
    | where FileName in~ ("TeamViewer.exe","TeamViewer_Service.exe")
    | distinct DeviceId;
DeviceEvents
| where Timestamp > ago(30d)
| where DeviceId in (tvHosts)
| where ActionType in ("ServiceInstalled", "ScheduledTaskCreated")
| project Timestamp, DeviceName, ActionType, AdditionalFields
| order by Timestamp desc
```

Also check for:

- **New local admin accounts** (Event ID 4720 followed by 4732)
- **Credential access tooling** or LSASS access from unexpected processes
- **Additional remote access tools** installed alongside TeamViewer. Attackers love redundancy, so look for AnyDesk, ScreenConnect, or RMM agents you didn't deploy.
- **Outbound connections to rare destinations** from hosts that also show TeamViewer traffic

### Hunt 4: Network Anomalies on 5938

Even after patching, look back at your flow logs for inbound connections to TeamViewer endpoints, unusual peers, or volume spikes:

```spl
index=firewall dest_port=5938
| stats dc(src_ip) as unique_sources sum(bytes) as total_bytes by dest_ip
| where unique_sources > 5 OR total_bytes > 500000000
```

Unexpected **inbound** 5938 traffic to internal hosts deserves immediate attention. In a typical brokered setup, clients make outbound connections, so inbound traffic usually points to LAN-direct connections or something else entirely.

---

## A Realistic 72-Hour Timeline

Here's how I'd sequence this for a mid-to-large organization:

| Window | Action | Owner |
|---|---|---|
| Hour 0–2 | Read the vendor advisory and record fixed versions per platform. Kick off the inventory scripts and network queries. | SecOps |
| Hour 2–6 | Block TeamViewer egress for segments with no documented need. Disable the service on non-essential hosts. | NetOps + Endpoint |
| Hour 6–24 | Patch internet-adjacent, privileged, and server systems first, then workstations. | Endpoint |
| Hour 6–48 | Run hunts 1–4 and escalate anything anomalous to IR. | Threat Hunting |
| Hour 24–72 | Reconcile the inventory delta (network-seen vs. agent-seen). Chase down unmanaged hosts. | SecOps + IT |
| Hour 72+ | Deploy AppLocker/WDAC rules for portable binaries. Formalize the approved remote access tool list. | Security Engineering |

Notice that **containment starts before patching**. If you can block or disable TeamViewer on most of your fleet in two hours, do that. Then patch the systems that actually need it.

---

## The Lesson That Outlasts the CVE

Every time a remote access tool ships a critical patch, the same thing happens. The patching goes fine for the installs IT knows about. The real exposure is in the installs nobody knew about: the QuickSupport binary from 2023, the vendor-managed kiosk, the contractor laptop that never got enrolled.

If this disclosure leaves you with one lasting improvement, make it this one: **define exactly one sanctioned remote access tool per use case, deploy it centrally, and actively block everything else.** Then the next CVSS 10.0 against any of these products becomes a patch-deployment exercise instead of a fleet-wide scavenger hunt.

Run the inventory today. Compare what your agents report against what your network logs show, and investigate the gap between them first.

## Sources

- [TeamViewer Warns of Critical CVSS 10.0 Flaw That Could Allow Remote Code Execution](https://thehackernews.com/2026/12/teamviewer-warns-of-critical-cvss-100.html) (2026-12-07)
