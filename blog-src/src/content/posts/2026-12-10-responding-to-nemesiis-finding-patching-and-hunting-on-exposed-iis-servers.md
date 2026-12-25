---
title: "Responding to NemesIIS: Finding, Patching, and Hunting on Exposed IIS Servers"
date: 2026-12-10
category: "thought-leadership"
tags: ["iis", "aspnet", "vulnerability-management", "incident-response", "threat-hunting", "windows-server"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Some vulnerabilities make you schedule a patch window. Others make you cancel your weekend. NemesIIS (CVE-2026-142748) belongs in the second group...."
---

Some vulnerabilities make you schedule a patch window. Others make you cancel your weekend. **NemesIIS (CVE-2026-142748)** belongs in the second group.

According to the initial reporting, this is a critical flaw in Microsoft Internet Information Services (IIS) and ASP.NET. An attacker can exploit it with a **single unauthenticated HTTP request**. It needs no credentials and no user interaction. The applications that sit on this stack are the ones every enterprise exposes to the internet: Exchange, RD Web Access, and Citrix remote access portals.

You may also see the name **IIS2Bleed** mentioned in the same conversations. The reporting I'm working from doesn't explain what IIS2Bleed refers to. It could be a companion bug, a variant, or the name of exploit tooling. Don't build your response around guesses. **Confirm the scope of IIS2Bleed in the Microsoft advisory** before you treat it as covered by the same patch.

Here's the response playbook I'd run. Most of it applies to any pre-auth IIS bug, so it's worth keeping even after this one is behind us.

---

## The Response in Four Phases

1. **Find** every IIS server, especially the internet-facing ones you forgot about.
2. **Patch** IIS and the .NET/ASP.NET components, then *verify* the patch is actually installed.
3. **Rotate** ASP.NET machine keys. If a host was exposed and unpatched, treat its secrets as burned.
4. **Hunt** for signs of exploitation and remote code execution (RCE) that happened before you patched.

Don't run these strictly in sequence. Phases 1 and 4 should start at the same time. If the exploit really is zero-click, the attackers probably began scanning before your change ticket was approved.

---

## Phase 1: Find Your IIS Footprint (Inside and Out)

Your CMDB will be wrong. Mine always is during incidents like this. Build the list from two directions.

### Inside-Out: Enumerate IIS Across the Domain

This sweep finds every server running the W3SVC service. It then pulls the IIS version, .NET Framework release, sites, and bindings from each one:

```powershell
# Requires RSAT AD module and WinRM access to targets
$servers = Get-ADComputer -Filter 'OperatingSystem -like "*Server*" -and Enabled -eq $true' |
    Select-Object -ExpandProperty DNSHostName

$results = Invoke-Command -ComputerName $servers -ErrorAction SilentlyContinue -ThrottleLimit 32 -ScriptBlock {
    $svc = Get-Service -Name W3SVC -ErrorAction SilentlyContinue
    if (-not $svc) { return }

    $inetStp = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\InetStp' -ErrorAction SilentlyContinue
    $ndp     = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full' -ErrorAction SilentlyContinue
    $os      = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'

    Import-Module WebAdministration -ErrorAction SilentlyContinue
    $bindings = Get-Website | ForEach-Object {
        foreach ($b in $_.bindings.Collection) {
            "{0} [{1}] {2}" -f $_.Name, $b.protocol, $b.bindingInformation
        }
    }

    [pscustomobject]@{
        Host          = $env:COMPUTERNAME
        W3SVCStatus   = $svc.Status
        IISVersion    = $inetStp.VersionString
        NetFxRelease  = $ndp.Release
        OSBuild       = "{0}.{1}" -f $os.CurrentBuild, $os.UBR
        Bindings      = ($bindings -join '; ')
    }
}

$results | Sort-Object Host | Export-Csv .\iis_inventory.csv -NoTypeInformation
$results | Format-Table Host, IISVersion, NetFxRelease, OSBuild -AutoSize
```

A few things I watch for in the output:

- **Servers nobody claims.** Old SharePoint dev boxes, vendor appliances running on Windows, a "temporary" reporting portal from years ago.
- **Bindings on `*:443:` with no host header.** These answer to anything and are often the exposed ones.
- **Hosts where WinRM failed.** That gap is your next to-do list, not a rounding error. Unreachable servers are disproportionately the unmanaged ones.

### Outside-In: What Does the Internet See?

Internal inventory tells you what exists. External scanning tells you what is *reachable*, and that drives your priority order. Run this only against IP space you own:

```bash
# Scan your own public ranges for IIS / ASP.NET fingerprints
nmap -Pn -p 80,443,8080,8443 \
  --script http-server-header,http-headers \
  -iL our_public_ranges.txt -oA iis_external

# Pull out hosts that identify as IIS or ASP.NET
grep -Ei "Microsoft-IIS|X-Powered-By: ASP.NET|X-AspNet-Version" iis_external.nmap
```

Then cross-reference with the products named in the reporting. These paths are common tells:

| Application | Typical paths to check |
|---|---|
| Exchange (OWA/ECP/EWS) | `/owa/`, `/ecp/`, `/EWS/`, `/autodiscover/` |
| RD Web Access | `/RDWeb/` |
| Citrix remote access portals | Vendor-specific login paths. Check your gateway configuration. |

```bash
while read host; do
  for path in /owa/ /ecp/ /RDWeb/ /autodiscover/autodiscover.xml; do
    code=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 "https://${host}${path}")
    [[ "$code" != "000" && "$code" != "404" ]] && echo "${host}${path} -> ${code}"
  done
done < iis_hosts.txt
```

**Prioritize ruthlessly.** Patch internet-facing Exchange, RD Web, and remote access portals first. Internal-only IIS comes second. It still matters, because an attacker with a foothold will reach it next.

---

## Phase 2: Patch and Verify

I'm deliberately **not** listing KB numbers, affected builds, or fixed versions here. The reporting doesn't specify them, and a wrong KB number in a blog post is worse than none. Pull the exact updates for each OS and .NET combination from Microsoft's advisory for CVE-2026-142748.

What I can give you is a verification harness. Patching is not done when the deployment tool says "success." It's done when you've confirmed the fix is installed and the box has rebooted.

```powershell
# Populate from the Microsoft advisory. Do NOT guess these values.
$RequiredKBs = @(
    # 'KBxxxxxxx'   # e.g., OS cumulative update for Server 20xx
    # 'KBxxxxxxx'   # e.g., .NET Framework update
)

$patchStatus = Invoke-Command -ComputerName $results.Host -ScriptBlock {
    param($kbs)
    $installed = Get-HotFix | Select-Object -ExpandProperty HotFixID
    $os = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $pendingReboot = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired'

    [pscustomobject]@{
        Host          = $env:COMPUTERNAME
        OSBuild       = "{0}.{1}" -f $os.CurrentBuild, $os.UBR
        MissingKBs    = ($kbs | Where-Object { $_ -notin $installed }) -join ','
        PendingReboot = $pendingReboot
    }
} -ArgumentList (,$RequiredKBs)

$patchStatus | Where-Object { $_.MissingKBs -or $_.PendingReboot } | Format-Table -AutoSize
```

Two practical notes:

- **`Get-HotFix` can miss things.** Cumulative updates on newer Windows Server releases sometimes don't show up the way you expect. That's why the script also captures `CurrentBuild.UBR`, which you can compare against a fixed Windows build. It doesn't prove the .NET fix is there: on Windows Server 2019 and later, the .NET Framework update ships separately from the Windows cumulative update. Check for the .NET KB and the fixed .NET Framework version in the advisory as well.
- **Pending reboot means unpatched.** The vulnerable code is still loaded in `w3wp.exe` until the box restarts. Count these as exposed in your metrics.

### If You Can't Patch Tonight

Sometimes an Exchange server can't take an outage until a maintenance window, or a vendor appliance needs the vendor to ship the fix. In those cases:

- **Reduce exposure first.** Put the service behind a VPN, ZTNA, or pre-authentication reverse proxy so unauthenticated internet traffic can't reach IIS directly.
- **Check whether Microsoft published a mitigation**, such as a URL Rewrite rule or a configuration change, and apply it exactly as written.
- **Don't invent a WAF signature from the headline.** Without exploit details, a homemade rule gives you false confidence. Use vendor-provided signatures if they exist.
- **Turn up logging now** (see Phase 4) so you have evidence if the worst happens.

---

## Phase 3: Rotate ASP.NET Machine Keys

This is the step teams most often skip, and it's the one that bites them later.

ASP.NET **machine keys** sign and encrypt ViewState, forms authentication tickets, and other protected payloads. If an attacker gets your keys, they can forge ViewState payloads. That is a well-documented route to deserialization-based RCE, and **patching does not close it.** The keys still work after the patch.

I don't know yet whether NemesIIS or IIS2Bleed directly exposes key material. Confirm that in the advisory. My working rule for any pre-auth IIS compromise is simple: **if a server was internet-exposed and unpatched while exploitation was possible, assume its secrets are compromised.** Machine keys are the most dangerous of those secrets on an IIS box.

### Step 1: Find Hardcoded Keys

Explicit keys in `web.config` are common in web farms. They're also common because someone copied a config sample from the internet, and publicly posted keys are a known attack vector. Find them:

```powershell
$roots = @(
    'C:\inetpub',
    'D:\inetpub',
    "$env:windir\Microsoft.NET\Framework64\v4.0.30319\Config",
    "$env:windir\Microsoft.NET\Framework\v4.0.30319\Config"
)

Get-ChildItem -Path $roots -Recurse -Include web.config, machine.config -ErrorAction SilentlyContinue |
    Select-String -Pattern '<machineKey[^>]*validationKey\s*=\s*"[0-9A-Fa-f]{16,}' |
    Select-Object Path, LineNumber |
    Format-Table -AutoSize
```

Also search your source control for `validationKey=`. If the same key shows up in a Git repo, a deployment template, and production, rotate it everywhere. Then take it out of source control.

### Step 2: Generate Strong New Keys

```powershell
function New-MachineKeyHex {
    param([int]$Bytes)
    $buf = New-Object byte[] $Bytes
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($buf)
    $rng.Dispose()
    -join ($buf | ForEach-Object { $_.ToString('X2') })
}

$validationKey = New-MachineKeyHex -Bytes 64   # HMACSHA256/512
$decryptionKey = New-MachineKeyHex -Bytes 32   # AES-256

@"
<machineKey validationKey="$validationKey"
            decryptionKey="$decryptionKey"
            validation="HMACSHA256"
            decryption="AES" />
"@
```

### Step 3: Deploy, and Protect the Keys at Rest

In a web farm, every node behind the load balancer needs the **same** key. Plan the rollout as one coordinated change. If you roll node-by-node, sessions will break as users bounce between servers with mismatched keys.

Once the keys are in place, encrypt the section so the next attacker who reads `web.config` doesn't get them in plaintext:

```cmd
:: Encrypt the machineKey section in a site's web.config (physical path)
%windir%\Microsoft.NET\Framework64\v4.0.30319\aspnet_regiis.exe -pef "system.web/machineKey" "C:\inetpub\wwwroot\MyApp"
```

In a farm, use an exportable RSA key container shared across nodes. A per-machine container will only decrypt on the server that created it.

### Step 4: Don't Forget Auto-Generated Keys

Many apps use the default `AutoGenerate,IsolateApps`. On typical configurations, those keys are stored per app pool identity in the registry under the identity's hive. Look under `HKEY_USERS\<AppPoolSID>\Software\Microsoft\ASP.NET\4.0.30319.0\` for `AutoGenKeyV4`. To rotate them:

1. Stop the app pool.
2. Remove the stored auto-generated key value for that identity.
3. Restart the pool so ASP.NET generates a new key.

Test this in a lab first.

### Product-Specific Caution

**Exchange, RD Web Access, and Citrix portals have their own key-handling and supported procedures.** Don't hand-edit Exchange's ASP.NET configuration because a blog post (including this one) told you to. Follow Microsoft's and Citrix's documented key-rotation guidance for those products.

### Expect User Impact

Rotation invalidates outstanding forms-auth cookies, in-flight ViewState, and some anti-forgery tokens. Users get logged out and some form posts fail. Tell the help desk *before* you rotate, not after.

---

## Phase 4: Hunt for Exploitation and RCE

Patching closes the door. Hunting tells you whether someone already came through it. Scope the hunt back at least to the earliest date the vulnerability could have been exploited. Use the advisory's timeline if it provides one, and go wider if you're unsure.

I'm not going to make up exploit signatures. Instead, these hunts target what attackers do **after** they get code execution in IIS. That behavior looks much the same whichever bug gets them in.

### Hunt 1: w3wp.exe Spawning Shells

The IIS worker process has almost no legitimate reason to launch a command interpreter. If you run Microsoft Defender for Endpoint:

```kql
DeviceProcessEvents
| where Timestamp > ago(30d)
| where InitiatingProcessFileName =~ "w3wp.exe"
| where FileName in~ ("cmd.exe", "powershell.exe", "pwsh.exe", "rundll32.exe",
                      "regsvr32.exe", "mshta.exe", "certutil.exe", "bitsadmin.exe",
                      "whoami.exe", "net.exe", "net1.exe", "nltest.exe", "csc.exe")
| project Timestamp, DeviceName, InitiatingProcessCommandLine, FileName, ProcessCommandLine, AccountName
| order by Timestamp desc
```

On a Sysmon-only shop, the same logic against Event ID 1:

```powershell
Get-WinEvent -FilterHashtable @{ LogName='Microsoft-Windows-Sysmon/Operational'; Id=1 } -MaxEvents 50000 |
    Where-Object {
        $_.Properties[20].Value -like '*\w3wp.exe' -and
        $_.Properties[4].Value  -match '\\(cmd|powershell|pwsh|rundll32|certutil|whoami|nltest)\.exe$'
    } |
    Select-Object TimeCreated,
        @{n='Image';e={$_.Properties[4].Value}},
        @{n='CommandLine';e={$_.Properties[10].Value}}
```

> **Note:** Sysmon property indexes can differ between schema versions. Validate the field positions on your build, or parse the event XML by field name instead.

Expect some noise. Exchange and certain line-of-business apps legitimately spawn helpers. **Baseline before you panic, but don't let a baseline excuse an obvious `whoami`.**

### Hunt 2: New Script Files in Web Roots

Web shells are still the most common way attackers keep access to a compromised IIS server:

```powershell
$since = (Get-Date).AddDays(-30)
$webRoots = @('C:\inetpub', 'C:\Program Files\Microsoft\Exchange Server')

Get-ChildItem -Path $webRoots -Recurse -Include *.aspx, *.ashx, *.asmx, *.asp, *.config -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -gt $since -or $_.CreationTime -gt $since } |
    Select-Object FullName, CreationTime, LastWriteTime, Length |
    Sort-Object LastWriteTime -Descending
```

Then cross-check any hits against your deployment records. A file that changed when nobody deployed anything is a finding until proven otherwise.

Also check `Temporary ASP.NET Files` under the .NET Framework directory for unexpected compiled `App_Web_*.dll` assemblies. Attackers who load code in memory sometimes leave artifacts there.

### Hunt 3: IIS Logs for Pre-Auth Anomalies

Start with the default log location, `C:\inetpub\logs\LogFiles\W3SVC*`. First, confirm that logging is enabled with useful fields: `cs-uri-query`, `cs(User-Agent)`, `sc-status`, `time-taken`, and ideally `cs-bytes` and `X-Forwarded-For` if you sit behind a proxy.

```powershell
# Unauthenticated POSTs with large bodies or 500 errors: a coarse first pass
$logs = Get-ChildItem 'C:\inetpub\logs\LogFiles\W3SVC*\*.log' |
        Where-Object LastWriteTime -gt (Get-Date).AddDays(-30)

foreach ($log in $logs) {
    $fields = $null
    Get-Content $log.FullName | ForEach-Object {
        if ($_ -like '#Fields:*') { $fields = ($_ -replace '#Fields: ','') -split ' '; return }
        if ($_ -like '#*' -or -not $fields) { return }
        $v = $_ -split ' '
        $row = @{}; for ($i=0; $i -lt $fields.Count; $i++) { $row[$fields[$i]] = $v[$i] }

        if ($row['cs-method'] -eq 'POST' -and
            ($row['cs-username'] -eq '-' -or -not $row['cs-username']) -and
            ($row['sc-status'] -eq '500' -or [int]($row['cs-bytes'] | ForEach-Object { if ($_ -match '^\d+$') { $_ } else { 0 } }) -gt 50000)) {
            "{0} {1} {2} {3} {4}" -f $row['date'], $row['time'], $row['c-ip'], $row['cs-uri-stem'], $row['sc-status']
        }
    }
}
```

For anything bigger than a handful of servers, ship the logs to your SIEM and run the equivalent query there. The patterns I look for:

- **Bursts of 500s** from one source against a single endpoint. That often means someone is tuning an exploit.
- **Requests to `.aspx` files that never appeared before** in your logs.
- **Odd user agents** or none at all on unauthenticated endpoints.
- **Once the advisory or reputable researchers publish IOCs**, add their specific paths, parameters, and source IPs to these queries and re-run them across the full lookback window.

### Hunt 4: ASP.NET Event Logs

Check the Application log for ASP.NET warnings, particularly **Event ID 1316**, which covers ViewState verification failures among other things. A sudden spike in ViewState validation errors can mean someone is sending forged or malformed payloads:

```powershell
Get-WinEvent -FilterHashtable @{ LogName='Application'; Id=1316; StartTime=(Get-Date).AddDays(-30) } -ErrorAction SilentlyContinue |
    Group-Object { $_.TimeCreated.Date } |
    Select-Object Name, Count |
    Sort-Object Name
```

A flat line is good news. A sudden jump on one day deserves a closer look at the matching IIS logs.

---

## If You Find Something

If any hunt returns a real hit, change modes. You're no longer patching. You're running an incident.

1. **Isolate, don't wipe.** Use EDR network containment if you have it, and preserve memory and disk before rebooting.
2. **Rotate keys *after* containment.** If you rotate on a live compromised host, the attacker can simply read the new keys.
3. **Assume credential exposure.** IIS app pool identities, service accounts, and on Exchange servers potentially much more. Rotate accordingly.
4. **Rebuild rather than clean** for internet-facing systems where you can't establish a clear timeline.
5. **Look sideways.** The IIS box is rarely the goal. Hunt for lateral movement from that host's identity across the environment.

---

## Key Takeaways

- **Inventory from both directions.** Domain-wide enumeration finds what exists, and external scanning finds what's exposed. Patch exposed servers first.
- **Verify patches, don't assume them.** Check build numbers and pending reboots, using the exact fixed versions from Microsoft's advisory.
- **Patching doesn't revoke stolen secrets.** Rotate ASP.NET machine keys on any server that was exposed while vulnerable. Use vendor procedures for Exchange, RD Web, and Citrix.
- **Hunt for behavior, not just signatures.** `w3wp.exe` spawning shells, new `.aspx` files, and spikes in ViewState errors are durable signals whatever the entry point.
- **Get clarity on IIS2Bleed.** Until the advisory confirms its relationship to NemesIIS, track it as a separate open item in your response.

Pre-auth bugs in IIS will keep coming. The teams that handle them well aren't the ones with the fastest patch tool. They're the ones who already know where every IIS server lives, which keys it holds, and what normal looks like in its logs. If this one exposed gaps in any of those areas, fix them now, while you still have the urgency to get it approved.

## Sources

- [NemesIIS flaw exposes Microsoft IIS servers to zero-click attacks](https://www.bleepingcomputer.com/news/security/nemesiis-flaw-exposes-microsoft-iis-servers-to-zero-click-attacks/) (2026-12-09)
