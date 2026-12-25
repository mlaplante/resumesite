---
title: "IIS Forms Authentication RCE Under Active Attack: Find, Patch, and Hunt"
date: 2026-12-13
category: "thought-leadership"
tags: ["iis", "aspnet", "patch-management", "threat-hunting", "incident-response", "windows-security"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Microsoft has shipped another out-of-band patch for IIS, this time for CVE-2026-105519. It is a remote code execution vulnerability with a CVSS score..."
---

Microsoft has shipped another out-of-band patch for IIS, this time for **CVE-2026-105519**. It is a remote code execution vulnerability with a CVSS score of **8.1**, and it is **already being exploited in the wild**. Microsoft describes the root cause as *improper resolution of path equivalence*. Exploitation requires the affected application to use **ASP.NET Forms Authentication**.

When Microsoft breaks its Patch Tuesday cadence, the people deciding whether to ship a fix have usually seen something that worries them. My answer for this one is to treat it as an incident, not a routine maintenance item.

This post covers four things:

1. What the vulnerability class means, so you can reason about your exposure.
2. How to find the IIS applications in your estate that use Forms Authentication.
3. How to patch and verify, plus defense-in-depth hardening while you work through the backlog.
4. How to hunt for signs that someone got there before you did.

A note on what we *don't* know yet. Public details are thin. I won't guess at affected Windows/IIS versions, KB numbers, the full CVSS vector, or attacker attribution. **Pull those from Microsoft's Security Update Guide entry for CVE-2026-105519.** Wherever this post says "confirm in the advisory," take that literally.

---

## What "Improper Resolution of Path Equivalence" Actually Means

This is a well-known weakness class (CWE-41). The core problem: **two components disagree about whether two different-looking paths refer to the same resource.**

On Windows and IIS, many strings can resolve to the same file or route:

| Variant | Example | Why it can be "equivalent" |
|---|---|---|
| Case differences | `/Admin/` vs `/admin/` | NTFS is case-insensitive |
| Trailing dots/spaces | `/admin./` or `/admin%20/` | Win32 path normalization strips them |
| 8.3 short names | `/ADMINI~1/` | Legacy short filename aliases |
| Alternate data streams | `/page.aspx::$DATA` | NTFS default stream syntax |
| Encoded separators | `/admin%2fpage.aspx`, `%5c` | Decoded at different layers |
| Double encoding | `%252e%252e` | Decoded twice by different components |
| Redundant separators | `//admin//page.aspx` | Collapsed during canonicalization |

Now consider how **Forms Authentication** usually protects content. Many classic ASP.NET apps rely on declarative, path-based authorization in `web.config`:

```xml
<configuration>
  <system.web>
    <authentication mode="Forms">
      <forms loginUrl="~/Account/Login.aspx" timeout="30" />
    </authentication>
  </system.web>

  <location path="Admin">
    <system.web>
      <authorization>
        <deny users="?" />
      </authorization>
    </system.web>
  </location>
</configuration>
```

This model only holds if the path the authorization module evaluates is the same path the handler executes. Suppose an attacker can craft a URL that the authorization layer sees as "not `/Admin`" while the request pipeline or file system still resolves it to something under `/Admin`. At that point you have a bypass, and depending on what sits behind it, a bypass can become code execution.

**I'm not claiming this is the exact exploit mechanism for CVE-2026-105519.** Microsoft hasn't published that level of detail, and you should read the advisory for the specifics. The point is that this class explains why the Forms Authentication precondition matters, and it tells you what to look for in logs.

---

## Step 1: Find Your Exposure

The precondition narrows your scope. You aren't looking for "every IIS server." You're looking for **IIS servers hosting classic ASP.NET (System.Web) apps with `authentication mode="Forms"`**, at any level of the config hierarchy.

ASP.NET Core apps use a different authentication stack. Don't assume they're out of scope until the advisory confirms it, but they are not your first priority.

### Option A: Query the IIS configuration system

Run this on each IIS host (or via `Invoke-Command` across a server list). It walks every site and application and reads the *effective* authentication mode, so inherited settings are included.

```powershell
#Requires -RunAsAdministrator
Import-Module WebAdministration

$results = foreach ($site in Get-Website) {
    # Root app plus every child application
    $appPaths = @('') + (Get-WebApplication -Site $site.Name |
                         ForEach-Object { $_.Path.TrimStart('/') })

    foreach ($app in $appPaths) {
        $psPath = if ($app) { "IIS:\Sites\$($site.Name)\$($app -replace '/','\')" }
                  else      { "IIS:\Sites\$($site.Name)" }

        $mode = Get-WebConfigurationProperty -PSPath $psPath `
                    -Filter 'system.web/authentication' -Name 'mode' `
                    -ErrorAction SilentlyContinue

        [pscustomobject]@{
            Server      = $env:COMPUTERNAME
            Site        = $site.Name
            Application = if ($app) { "/$app" } else { '/' }
            AuthMode    = "$mode"
            Bindings    = ($site.Bindings.Collection |
                           ForEach-Object { $_.bindingInformation }) -join '; '
            State       = $site.State
        }
    }
}

$results | Where-Object AuthMode -eq 'Forms' | Format-Table -AutoSize
$results | Export-Csv "$env:TEMP\iis-forms-auth-inventory.csv" -NoTypeInformation
```

### Option B: Brute-force grep the file system

The configuration API can miss things, such as orphaned folders, nested `web.config` files outside registered apps, or apps with broken config. Back it up with a plain file search:

```powershell
$roots = @('C:\inetpub', 'D:\Sites', 'E:\Web')   # adjust to your layout

Get-ChildItem -Path $roots -Recurse -Filter 'web.config' -ErrorAction SilentlyContinue |
    Select-String -Pattern 'authentication\s+mode\s*=\s*"Forms"' |
    Select-Object Path, LineNumber, Line |
    Format-Table -AutoSize
```

### Prioritize by exposure

Rank the results like this:

1. **Internet-facing**, Forms auth, sensitive functions behind `<location>` rules
2. **Internet-facing**, Forms auth, anything else
3. Internal-only, Forms auth (still patch; lateral movement is real)
4. IIS hosts without Forms auth (patch on your normal emergency cadence)

Cross-reference the bindings column with your external attack surface data, such as your EASM tool, load balancer VIPs, and WAF origin lists. People routinely discover the "internal" app that has had a public NAT rule since 2019.

---

## Step 2: Patch and Verify

### Get the right update

Since this is out-of-band, **don't assume your normal Patch Tuesday ring will pick it up automatically.** Check the advisory for:

- Affected Windows Server / IIS versions
- The KB article number(s) for each OS build
- Whether a reboot or IIS restart is required
- Any known issues or prerequisites

Then make sure the update has actually been approved in WSUS, Intune, SCCM/MECM, or whatever you use. For a handful of critical hosts, pulling the package directly from the Microsoft Update Catalog is often faster than waiting for a sync cycle.

### Verify, don't trust the dashboard

Patch management consoles report on *intent* and *last check-in*, not current reality. Verify on the box itself. Fill in the KB number(s) from the advisory:

```powershell
# Populate from the Microsoft advisory for your OS builds
$requiredKBs = @('KBxxxxxxx')

$servers = Import-Csv "$env:TEMP\iis-forms-auth-inventory.csv" |
           Select-Object -ExpandProperty Server -Unique

Invoke-Command -ComputerName $servers -ScriptBlock {
    param($kbs)
    $installed = Get-HotFix | Select-Object -ExpandProperty HotFixID
    $lastBoot  = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
    [pscustomobject]@{
        Server        = $env:COMPUTERNAME
        Patched       = [bool]($kbs | Where-Object { $_ -in $installed })
        LastBoot      = $lastBoot
        PendingReboot = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
    }
} -ArgumentList (,$requiredKBs) | Format-Table -AutoSize
```

Two caveats:

- `Get-HotFix` doesn't always reflect cumulative or servicing stack updates cleanly. If results look wrong, check the full OS build, including the revision, against the build the advisory lists as fixed. Read `CurrentBuild` and `UBR` from `HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion`. `[System.Environment]::OSVersion.Version` reports the revision as 0, so it can't tell a patched host from an unpatched one.
- **"Installed, pending reboot" counts as not patched.** The vulnerable binaries stay loaded until the reboot.

### Order of operations for web farms

For load-balanced farms: drain one node, patch it, reboot, run a smoke test that **includes a Forms auth login flow and an access attempt against a protected path**, then return it to the pool and move to the next node. Watch out for auth-ticket compatibility across mixed-patch nodes. Sessions bouncing between patched and unpatched nodes during rollout can produce odd behavior that looks like a regression but isn't.

---

## Interim Hardening (Defense in Depth, Not a Substitute)

If you have hosts you genuinely can't patch in the next few hours, these controls make path-equivalence tricks harder in general. **They are not a confirmed mitigation for this CVE.** Unless Microsoft's advisory lists a specific workaround, assume only the patch closes the hole.

### Tighten Request Filtering

```cmd
:: Reject double-escaped URLs (often already the default; verify)
%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/security/requestFiltering /allowDoubleEscaping:false /commit:apphost

:: Block NTFS alternate data stream syntax in URLs
%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/security/requestFiltering /+"denyUrlSequences.[sequence='::$DATA']" /commit:apphost

:: Block tilde, used in 8.3 short-name probing (test first; some apps use ~ legitimately)
%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/security/requestFiltering /+"denyUrlSequences.[sequence='~']" /commit:apphost
```

### Kill 8.3 short names on web volumes

```cmd
:: Disable 8.3 name creation on the volume hosting web content
fsutil 8dot3name set D: 1

:: Optionally strip existing short names from the web root (test in staging, since this can break legacy apps)
fsutil 8dot3name strip /s /v D:\Sites
```

### Put authorization in code, not only in config

This is the longer-term lesson. Path-based `<location>` rules are a single point of failure against canonicalization bugs. Add an in-code check on sensitive pages so that a URL trick alone isn't enough:

```csharp
// Base class for every page under /Admin
public class SecurePage : System.Web.UI.Page
{
    protected override void OnPreInit(EventArgs e)
    {
        if (!Request.IsAuthenticated || !User.IsInRole("Administrators"))
        {
            Response.StatusCode = 403;
            Response.End();
        }
        base.OnPreInit(e);
    }
}
```

For MVC or Web API apps on System.Web, use `[Authorize]` as a global filter and opt specific actions *out* with `[AllowAnonymous]`, rather than opting sensitive ones in.

### Reduce reachability

If the app doesn't need to be public, take it off the internet now. Use IP restrictions, VPN-only access, or a reverse proxy with pre-authentication. If you run a WAF, have it normalize URLs and block requests containing encoded separators, trailing-dot path segments, and stream syntax aimed at your Forms-auth apps.

---

## Step 3: Hunt for Prior Exploitation

This vulnerability has been exploited in the wild, possibly before the patch existed. Patching closes the door but doesn't remove anyone already inside. Hunt across three layers: **web logs, process telemetry, and file system changes.**

### Make sure you're logging the right fields first

IIS's default W3C fields don't include cookies or forwarded client IPs. Without them, you can't tell an authenticated request from an unauthenticated one hitting a protected path. Add them now so future hunting is possible:

```cmd
%windir%\system32\inetsrv\appcmd.exe set config -section:system.applicationHost/sites /siteDefaults.logFile.logExtFileFlags:"Date,Time,ClientIP,UserName,ServerIP,Method,UriStem,UriQuery,HttpStatus,Win32Status,TimeTaken,ServerPort,UserAgent,Cookie,Referer,Host,HttpSubStatus" /commit:apphost
```

If you sit behind a load balancer, also add a custom field for `X-Forwarded-For` via `<customFields>` in the site's log configuration.

### Web log hunting

This script parses W3C logs and flags URLs with path-equivalence indicators. IIS may log some encoded sequences after partial decoding, so the patterns cover both encoded and decoded forms.

```powershell
$logRoot  = 'C:\inetpub\logs\LogFiles'
$since    = (Get-Date).AddDays(-30)

$patterns = @(
    '%2e', '%2f', '%5c', '%25', '%00', '%20/',   # encoded dot, slashes, double-encode, null, space
    '::\$DATA', '~\d',                           # ADS, 8.3 short names
    '\.\./', '\.\.\\',                           # traversal
    '/\./', '\./?\?', '\.\s*/',                   # trailing-dot segments
    '//'                                          # redundant separators in the stem
) -join '|'

Get-ChildItem $logRoot -Recurse -Filter '*.log' |
  Where-Object LastWriteTime -ge $since |
  ForEach-Object {
    $fields = $null
    foreach ($line in [System.IO.File]::ReadLines($_.FullName)) {
        if ($line.StartsWith('#Fields:')) { $fields = $line.Substring(9).Split(' '); continue }
        if ($line.StartsWith('#') -or -not $fields) { continue }

        $vals = $line.Split(' ')
        $rec  = @{}
        for ($i = 0; $i -lt $fields.Count; $i++) { $rec[$fields[$i]] = $vals[$i] }

        $uri = "$($rec['cs-uri-stem'])?$($rec['cs-uri-query'])"
        if ($uri -match $patterns -and $rec['sc-status'] -match '^(200|302|500)$') {
            [pscustomobject]@{
                Log      = $_.Name
                Time     = "$($rec['date']) $($rec['time'])"
                ClientIP = $rec['c-ip']
                Method   = $rec['cs-method']
                Uri      = $uri
                Status   = $rec['sc-status']
                User     = $rec['cs-username']
                UA       = $rec['cs(User-Agent)']
            }
        }
    }
  } | Export-Csv "$env:TEMP\iis-path-equivalence-hits.csv" -NoTypeInformation
```

Weight these signals most heavily:

- **2xx responses on paths you protect with `<location>` rules**, from clients with no preceding login POST in the same session window
- **Odd-looking URLs followed by POSTs to `.aspx`/`.ashx` files** that didn't exist in your last deployment
- **Single source IPs cycling through many encoding variants** of the same path, which is classic fuzzing before a successful hit

Expect noise. Scanners spray these patterns constantly. You care about the *successful* ones against *your* protected paths.

### Process telemetry: what is w3wp.exe launching?

Successful RCE in IIS almost always shows up as the worker process (`w3wp.exe`) spawning something it shouldn't. This is the highest-signal hunt in the post.

**Microsoft Defender for Endpoint (KQL):**

```kql
DeviceProcessEvents
| where Timestamp > ago(30d)
| where InitiatingProcessFileName =~ "w3wp.exe"
| where FileName in~ ("cmd.exe","powershell.exe","pwsh.exe","whoami.exe","net.exe","net1.exe",
                      "nltest.exe","certutil.exe","bitsadmin.exe","rundll32.exe","regsvr32.exe",
                      "mshta.exe","wmic.exe","csc.exe","curl.exe","tasklist.exe","systeminfo.exe")
| project Timestamp, DeviceName, InitiatingProcessCommandLine, FileName, ProcessCommandLine, AccountName
| order by Timestamp desc
```

**Sysmon / Windows Event Logs (if you're not on Defender):** look for Sysmon Event ID 1, or Security Event 4688 with command-line auditing enabled, where the parent process (`ParentImage` in Sysmon, `ParentProcessName` in 4688) ends in `\w3wp.exe`. A minimal Sysmon include rule:

```xml
<RuleGroup name="IIS child processes" groupRelation="or">
  <ProcessCreate onmatch="include">
    <ParentImage condition="end with">\w3wp.exe</ParentImage>
  </ProcessCreate>
</RuleGroup>
```

Some legitimate apps do shell out, for example to PDF converters or image tools. Baseline those, then treat everything else as an incident until proven otherwise.

### File system: webshells and persistence

Look for script files written by the IIS worker process, or modified recently in web roots:

```kql
DeviceFileEvents
| where Timestamp > ago(30d)
| where InitiatingProcessFileName =~ "w3wp.exe"
| where FileName matches regex @"(?i)\.(aspx|ashx|asmx|asp|cshtml|config|dll)$"
| project Timestamp, DeviceName, FolderPath, FileName, ActionType, InitiatingProcessCommandLine
```

Locally, without EDR:

```powershell
Get-ChildItem 'C:\inetpub','D:\Sites' -Recurse -Include *.aspx,*.ashx,*.asmx,*.config,*.dll `
  -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -gt (Get-Date).AddDays(-30) } |
  Sort-Object LastWriteTime -Descending |
  Select-Object LastWriteTime, FullName, Length
```

Compare the results against your last known-good deployment artifact. If you deploy from CI, a hash diff against the build output is the cleanest test.

Also check **IIS-level persistence**, which survives app redeploys:

```cmd
%windir%\system32\inetsrv\appcmd.exe list modules
%windir%\system32\inetsrv\appcmd.exe list config -section:system.webServer/globalModules
```

Any native or managed module you can't account for deserves immediate scrutiny. Malicious IIS modules are a known persistence technique because they sit inside every request and rarely get reviewed.

---

## Step 4: If You Find Something

If the hunt turns up a hit, switch from patch mode to incident response:

1. **Isolate, don't wipe.** Pull the node from the load balancer and network-isolate it through EDR. Preserve memory and disk before anything else, since `w3wp.exe` memory is often where the interesting evidence lives.
2. **Rotate the `machineKey`.** Forms Authentication tickets (and ViewState) are protected by the application's machine key. If an attacker had code execution, assume they read it, which lets them forge authentication tickets for any user even *after* you patch. Generate new keys, deploy them consistently across every node in the farm, and accept that all users will be logged out.
3. **Rotate everything the app pool identity could reach:** connection strings, service account passwords, API keys in `web.config` or environment variables.
4. **Rebuild rather than clean** if you find webshells or rogue modules. You can't prove a negative on a box an attacker controlled.
5. **Widen scope.** Check whether the app pool identity or server account was used elsewhere in the environment after the first suspicious request.

---

## The Short Checklist

- [ ] Read the Microsoft advisory for CVE-2026-105519: affected versions, KBs, any official workarounds
- [ ] Inventory every IIS app using `authentication mode="Forms"`
- [ ] Prioritize internet-facing Forms-auth apps; patch them first
- [ ] Verify patch state on the host, including reboot status
- [ ] Apply request filtering and 8.3 hardening as defense in depth
- [ ] Enable cookie and forwarded-IP logging in IIS
- [ ] Hunt: suspicious URLs → `w3wp.exe` child processes → new script files → unknown IIS modules
- [ ] If compromised: isolate, preserve, rotate the machine key and secrets, rebuild

---

## Closing Thought

This is "another" actively exploited IIS RCE, which says something about the long tail of classic ASP.NET still running in most enterprises. Many of these Forms-auth apps were written a decade ago, protected by a handful of `<location>` blocks, and haven't had a meaningful security review since.

Patch today. Hunt this week. Then put those legacy apps on a real roadmap: move authorization into code, put them behind pre-authentication, or retire them. Path-equivalence bugs will keep showing up. Your goal is to be in a position where one of them, on its own, isn't enough to get an attacker in.

## Sources

- [Microsoft Issues Emergency Patch for Another Actively Exploited IIS RCE Vulnerability](https://thehackernews.com/2026/12/microsoft-releases-emergency-patch-for.html) (2026-12-11)
