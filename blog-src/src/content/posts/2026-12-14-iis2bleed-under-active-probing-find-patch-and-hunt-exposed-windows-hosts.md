---
title: "IIS2Bleed Under Active Probing: Find, Patch, and Hunt Exposed Windows Hosts"
date: 2026-12-14
category: "thought-leadership"
tags: ["windows", "vulnerability-management", "threat-hunting", "incident-response", "iis"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Every few years HTTP.sys reminds us that it's there. Most teams think of it as \"the IIS thing.\" In practice it is a kernel-mode HTTP listener that..."
---

Every few years HTTP.sys reminds us that it's there. Most teams think of it as "the IIS thing." In practice it is a kernel-mode HTTP listener that ships with Windows, and a surprising amount of your estate talks through it.

Here's what has been reported so far. Threat intelligence firm Previdian has observed attackers probing its honeypots for **IIS2Bleed**, tracked as **CVE-2026-145705** (CVSS 7.5). It is an out-of-bounds read in the Windows HTTP.sys driver that can be exploited to leak memory contents. Microsoft has already shipped a patch, and probing has started. That is usually when the patch window closes quickly.

The same coverage also mentions a separate wave of "NemesIIS" attacks hitting more than 3,200 servers. I'm not going to guess at how that campaign relates to IIS2Bleed. For now, take it as a reminder that internet-facing IIS is drawing attention this month.

This post covers the practical work in three parts:

1. **Find** every host where HTTP.sys is listening, not just the ones with IIS installed.
2. **Patch** them and verify the fix landed.
3. **Hunt** for signs that someone probed you before you got there.

> **A note on specifics:** I don't have trigger details, affected build numbers, or KB article IDs to share, and you shouldn't trust anyone who invents them. Wherever a script needs one of those values, I've left a placeholder. Pull the real value from Microsoft's advisory for CVE-2026-145705.

---

## Why "Do We Run IIS?" Is the Wrong Question

An out-of-bounds read in HTTP.sys matters because of how many things sit on top of HTTP.sys. If a service registers a URL with the HTTP Server API, the kernel driver parses the request before any user-mode code sees it. That means a parsing bug in the driver can be reachable even when the "application" behind it is something you'd never call a web server.

Common HTTP.sys consumers I find in real environments:

| Service | Typical ports |
|---|---|
| IIS (all sites) | 80, 443, custom |
| WinRM / PowerShell Remoting | 5985, 5986, 47001 (local) |
| WSUS | 8530, 8531 |
| AD FS / Web Application Proxy | 443 |
| Exchange (front end via IIS) | 443 |
| SQL Server Reporting Services | 80, 443 |
| RD Gateway / RD Web | 443 |
| Custom .NET apps using `HttpListener` or ASP.NET Core's HTTP.sys server | anything |

The giveaway is that **HTTP.sys listeners are owned by the System process (PID 4)**, not by `w3wp.exe` or your app. That gives us a way to inventory them, as long as you exclude the other kernel listeners that share PID 4, mainly SMB on 445 and 139.

---

## Step 1: Find Every HTTP.sys Listener

### On the host

Start with a single machine to see what you're dealing with:

```powershell
# TCP listeners owned by PID 4 (System), minus SMB - mostly HTTP.sys; confirm with netsh below
Get-NetTCPConnection -State Listen |
    Where-Object { $_.OwningProcess -eq 4 -and $_.LocalPort -notin @(139, 445) } |
    Sort-Object LocalPort -Unique |
    Select-Object LocalAddress, LocalPort
```

Then ask HTTP.sys itself what is registered:

```powershell
# URL reservations and active registrations
netsh http show urlacl
netsh http show servicestate view=requestq verbose=no

# TLS bindings handled by HTTP.sys
netsh http show sslcert
```

`servicestate` is the useful one. It shows each request queue and the process attached to it, so you can map "port 443 on PID 4" back to `w3wp.exe`, `Microsoft.IdentityServer.ServiceHost.exe`, `svchost.exe` (WinRM), and so on.

### Across the fleet

Here's the version I actually run. It fans out over WinRM, which is itself an HTTP.sys consumer and is probably on your list anyway:

```powershell
$computers = Get-ADComputer -Filter 'OperatingSystem -like "*Windows*"' -Properties OperatingSystem |
    Select-Object -ExpandProperty DNSHostName

$results = Invoke-Command -ComputerName $computers -ThrottleLimit 64 -ErrorAction SilentlyContinue -ScriptBlock {
    $listeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.OwningProcess -eq 4 -and $_.LocalPort -notin @(139, 445) } |
        Select-Object -ExpandProperty LocalPort -Unique

    $driver = Get-Item "$env:SystemRoot\System32\drivers\http.sys"

    [pscustomobject]@{
        Host            = $env:COMPUTERNAME
        HttpSysPorts    = ($listeners | Sort-Object) -join ','
        HttpSysVersion  = $driver.VersionInfo.ProductVersion
        IISInstalled    = [bool](Get-Service W3SVC -ErrorAction SilentlyContinue)
        LastBoot        = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
    }
}

$results | Export-Csv .\httpsys-inventory.csv -NoTypeInformation
$results | Where-Object HttpSysPorts | Format-Table -AutoSize
```

Hosts that come back with `IISInstalled = False` but a non-empty `HttpSysPorts` are your blind spots. In my experience that's where the surprises live: an old SSRS box, a vendor appliance VM, a WinRM listener someone opened to the internet "temporarily" three years ago.

### From the outside

Internal inventory tells you what *could* be hit. External scanning tells you what *can* be hit. Run this from a vantage point outside your perimeter:

```bash
nmap -Pn -sV -p 80,443,5985,5986,8080,8443,8530,8531 \
  --script http-server-header,http-headers \
  -oA iis2bleed-external \
  -iL external-ranges.txt
```

Watch the `Server` header:

- `Microsoft-IIS/10.0` means IIS, so HTTP.sys is underneath.
- `Microsoft-HTTPAPI/2.0` means a bare HTTP.sys response. You'll often see it from WinRM, from error paths before a request reaches an app, or from custom `HttpListener` services.

`Microsoft-HTTPAPI/2.0` on an internet-facing IP is almost never intentional. Treat it as a finding even without this CVE.

A quick triage of the results:

```bash
awk '/^Nmap scan report/{host=$NF} /^[0-9]+\/tcp/{port=$1}
     /Microsoft-(IIS|HTTPAPI)/{print host "\t" port "\t" $NF}' \
  iis2bleed-external.nmap | sort -u
```

Cross-reference this list with your attack-surface management tooling and any internet-scan datasets you subscribe to. The attackers are certainly using the same data.

---

## Step 2: Patch and Verify

### Prioritize

Not every host gets patched in the first wave. My ordering:

1. **Internet-facing HTTP.sys listeners**, especially anything handling authentication (AD FS, Exchange, RD Gateway, SSO-fronted IIS apps). A memory disclosure on these could expose high-value data, and they're what the probes will reach first.
2. **Partner/DMZ-reachable listeners**, such as B2B APIs and WSUS servers serving remote sites.
3. **Internal servers with HTTP.sys listeners**, including WinRM everywhere.
4. Everything else, through the normal cycle.

### Deploy

Use whatever you already have: WSUS, ConfigMgr, Intune, Azure Update Manager. HTTP.sys is a **kernel driver**, so plan for a reboot. If the patch is installed and the box hasn't restarted, you're still running the vulnerable driver.

### Verify the driver, not just the KB

"Update installed" in a console doesn't mean the fixed code is in memory. Check the on-disk driver version and the boot time. The minimum fixed version below is a placeholder you need to fill in from Microsoft's advisory for your OS builds:

```powershell
# Fill these in from the vendor advisory for each OS build you run.
# Do NOT guess. Leave them as $null until you've confirmed.
$MinFixed = @{
    # Key is build plus role: Server 2025 and Windows 11 24H2 are both 26100 but have different fixed versions.
    # '10.0.20348-server' = [version]'10.0.20348.XXXX'   # Server 2022 - confirm in advisory
    # '10.0.17763-server' = [version]'10.0.17763.XXXX'   # Server 2019 - confirm in advisory
}

$check = Invoke-Command -ComputerName $computers -ThrottleLimit 64 -ErrorAction SilentlyContinue -ScriptBlock {
    $os     = Get-CimInstance Win32_OperatingSystem
    $driver = [version](Get-Item "$env:SystemRoot\System32\drivers\http.sys").VersionInfo.ProductVersion
    $pendingReboot = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired'

    [pscustomobject]@{
        Host          = $env:COMPUTERNAME
        Build         = $os.Version
        Role          = if ($os.ProductType -eq 1) { 'client' } else { 'server' }
        HttpSys       = $driver
        LastBoot      = $os.LastBootUpTime
        PendingReboot = $pendingReboot
    }
}

$check | ForEach-Object {
    $min = $MinFixed["$($_.Build)-$($_.Role)"]
    $_ | Add-Member -NotePropertyName Status -PassThru -NotePropertyValue $(
        if (-not $min)                { 'UNKNOWN - add build to table' }
        elseif ($_.HttpSys -lt $min)  { 'VULNERABLE' }
        elseif ($_.PendingReboot)     { 'PATCHED - REBOOT PENDING' }
        else                          { 'OK' }
    )
} | Sort-Object Status | Format-Table -AutoSize
```

The `UNKNOWN` bucket is deliberate. It's better to see "I don't know" than a false "OK" because someone guessed a build number.

### If you can't patch yet

Some boxes always lag behind, like the clustered app server with a quarterly change window. For those:

- **Remove internet exposure first.** Use firewall rules, NSGs, and security groups. If a listener doesn't need to be public, take it off the internet today. That helps regardless of this CVE.
- **Restrict WinRM** to management subnets or jump hosts:

  ```powershell
  Set-NetFirewallRule -Name 'WINRM-HTTP-In-TCP' -RemoteAddress 10.20.30.0/24
  ```

- **Front it with a reverse proxy or WAF** that terminates the HTTP connection and builds a new request to the backend. This *may* reduce exposure because malformed client requests don't reach HTTP.sys verbatim. Without knowing the exact trigger, though, I wouldn't count on it as a control. Treat it as defense in depth.
- **Check the advisory for an official workaround.** If Microsoft documents a registry or configuration mitigation for CVE-2026-145705, use that. Don't use something improvised from a forum post.

---

## Step 3: Hunt for Probing

Probing is already confirmed in the wild, so assume your exposed hosts have been touched. The question is whether you can see it.

### Know where HTTP.sys logs

HTTP.sys rejects some requests before they ever reach IIS, and those never appear in your W3C site logs. They go to the **HTTPERR** log instead:

```
%SystemRoot%\System32\LogFiles\HTTPERR\httperr*.log
```

Many teams never ingest these files, and that's a mistake. For a driver-level parsing bug, HTTPERR is where the interesting signal is most likely to show up.

The default fields are:

```
date time c-ip c-port s-ip s-port cs-version cs-method cs-uri streamid sc-status s-siteid s-reason s-queuename
```

Older builds may not have `streamid`. Read the `#Fields:` header rather than hardcoding the layout.

### Parse HTTPERR with PowerShell

```powershell
function Get-HttpErrLog {
    param([string]$Path = "$env:SystemRoot\System32\LogFiles\HTTPERR\httperr*.log")

    foreach ($file in Get-ChildItem $Path) {
        $fields = $null
        foreach ($line in [System.IO.File]::ReadLines($file.FullName)) {
            if ($line.StartsWith('#Fields:')) {
                $fields = $line.Substring(8).Trim() -split ' '
                continue
            }
            if ($line.StartsWith('#') -or -not $fields) { continue }

            $values = $line -split ' '
            $obj = [ordered]@{}
            for ($i = 0; $i -lt $fields.Count; $i++) { $obj[$fields[$i]] = $values[$i] }
            [pscustomobject]$obj
        }
    }
}

$errs = Get-HttpErrLog

# Who is generating the most driver-level rejections?
$errs | Group-Object 'c-ip' | Sort-Object Count -Descending |
    Select-Object -First 25 Count, Name

# What reasons are we seeing, and is anything new?
$errs | Group-Object 's-reason' | Sort-Object Count -Descending |
    Select-Object Count, Name
```

What to look for:

- **New or rare `s-reason` values**, compared with a baseline from before the disclosure. Most environments see a steady background of `Timer_ConnectionIdle`, `Connection_Dropped`, and `BadRequest`. A spike in `BadRequest`, `Header`, `FieldLength`, or `RequestLength`-type reasons from a small set of IPs is worth a closer look.
- **Single IPs hitting many of your hosts** with similar malformed requests in a short window. That's scanner behavior.
- **Requests on non-IIS ports.** HTTPERR entries on 5985/5986 or a WSUS port from external IPs mean someone is enumerating HTTP.sys broadly.

Build a quick baseline comparison:

```powershell
$cutoff = Get-Date '2026-12-01'   # adjust to your pre-disclosure baseline window

$errs | ForEach-Object {
    $_ | Add-Member -NotePropertyName Stamp -PassThru -NotePropertyValue ([datetime]"$($_.date) $($_.time)")
} | Group-Object { if ($_.Stamp -lt $cutoff) { 'Before' } else { 'After' } }, 's-reason' |
    Select-Object Count, Name | Sort-Object Name
```

### At scale: SIEM queries

If IIS logs flow into Microsoft Sentinel through the standard `W3CIISLog` table, start with fan-out detection, meaning one source touching many of your web hosts:

```kql
W3CIISLog
| where TimeGenerated > ago(14d)
| where scStatus in ("400", "416", "413", "431")
| summarize Hosts = dcount(Computer),
            Requests = count(),
            Statuses = make_set(scStatus),
            Sample = take_any(csUriStem)
          by cIP
| where Hosts >= 3
| order by Hosts desc
```

HTTPERR isn't collected by default. Add it as a custom text log through your agent (Azure Monitor Agent data collection rule, Splunk UF monitor stanza, Elastic Agent custom log), then run the same fan-out logic against it. For Splunk users, the shape is identical:

```spl
index=windows sourcetype=httperr earliest=-14d
| stats dc(host) AS hosts count AS requests values(s_reason) AS reasons BY c_ip
| where hosts >= 3
| sort - hosts
```

Enrich the top source IPs against your threat intel feeds and any indicators Previdian or Microsoft publish. Don't invent IOCs. Use the published ones and your own baseline.

### Deeper visibility with ETW

When you need to see exactly what a suspicious client is sending to a specific host, HTTP.sys has an ETW provider:

```powershell
netsh trace start capture=no provider=Microsoft-Windows-HttpService `
    tracefile=C:\Temp\httpsys.etl maxsize=512 overwrite=yes

# ...reproduce or wait for activity...

netsh trace stop
```

Open the `.etl` in Windows Performance Analyzer or convert it with `tracerpt`. This is noisy and resource-hungry, so use it for targeted investigation rather than leaving it running fleet-wide.

### Think about what might have leaked

An out-of-bounds read can expose memory contents. In a busy HTTP stack, nearby memory could plausibly contain fragments of other requests: headers, cookies, bearer tokens, or credentials in Basic auth. I'm not claiming that's confirmed for IIS2Bleed. Check the advisory and follow-on research for what's actually exposable. It is the right risk model to plan against, though.

If a host was **internet-facing, unpatched during the probing window, and shows suspicious HTTPERR or IIS activity**, I would:

- Invalidate active sessions for the applications it serves.
- Rotate service account credentials and API keys that transit that host.
- Review the TLS private key situation for that endpoint, and rotate if the advisory indicates key material could be exposed.
- Look downstream for authentication anomalies, such as tokens used from new IPs or impossible travel, in the days after suspicious probes.

Memory disclosure bugs rarely look dramatic in logs. They show up later, when stolen material gets reused.

---

## A One-Page Checklist

**Today**
- [ ] Run the PID-4 listener inventory across all Windows hosts.
- [ ] Scan external ranges for `Microsoft-IIS` and `Microsoft-HTTPAPI` headers.
- [ ] Pull the advisory for CVE-2026-145705 and record fixed versions per OS build.
- [ ] Patch and reboot internet-facing HTTP.sys hosts.

**This week**
- [ ] Verify the driver version plus reboot state, not just "update installed."
- [ ] Take unnecessary listeners off the internet, starting with WinRM, WSUS, and stray `HttpListener` apps.
- [ ] Start ingesting HTTPERR logs into your SIEM.
- [ ] Run fan-out and baseline-diff hunts covering the full probing window.

**Ongoing**
- [ ] Add "HTTP.sys listener on PID 4 exposed externally" as a standing attack-surface alert.
- [ ] Keep HTTPERR in your log pipeline permanently.
- [ ] Rotate secrets on any host where the hunt turned up something you can't explain.

---

## The Bigger Lesson

IIS2Bleed will get patched and fade like the HTTP.sys bugs before it. The lasting value of this exercise is the inventory. Most organizations I've worked with discover at least one HTTP.sys listener they didn't know was internet-reachable the first time they run the PID-4 check. Most also discover that the logs that would have told them about driver-level attacks were never being collected.

Fix both of those, and the next HTTP.sys advisory will take you an afternoon instead of a week.

## Sources

- [Hackers Begin Probing Microsoft IIS2Bleed Flaw as NemesIIS Attacks Hit Over 3,200 Servers](https://thehackernews.com/2026/12/hackers-begin-probing-microsoft.html) (2026-12-11)
