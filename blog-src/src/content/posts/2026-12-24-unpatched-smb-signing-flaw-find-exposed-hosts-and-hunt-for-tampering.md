---
title: "Unpatched SMB Signing Flaw: Find Exposed Hosts and Hunt for Tampering"
date: 2026-12-24
category: "thought-leadership"
tags: ["smb", "windows-server", "network-security", "threat-hunting", "powershell", "vulnerability-management"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Microsoft has warned of an unpatched flaw in SMB signing on Windows 11 and Windows Server. Signing is the control meant to stop file-sharing traffic..."
---

Microsoft has warned of an unpatched flaw in SMB signing on Windows 11 and Windows Server. Signing is the control meant to stop file-sharing traffic from being modified in transit. According to the report, an attacker who can intercept a session signed with the **AES-GMAC** algorithm could forge session traffic and read, change, or delete any files the signed-in user can reach. The attacker doesn't need an account on the server.

I don't have a CVE, affected build list, or fix timeline for this one, and I won't guess. Confirm those in Microsoft's advisory. Meanwhile, you can do plenty of useful work: inventory where AES-GMAC signing might be negotiated, reduce your exposure, and put detection in place.

## What the threat looks like

SMB signing gives you integrity and authenticity for each message. When it breaks, an on-path attacker can alter traffic undetected. Two things follow:

- **The attacker needs a network position.** They have to intercept the session, whether through a compromised switch or router, ARP/DHCP/NDP manipulation, or a foothold on a segment that carries SMB. This isn't a "spray the internet" bug, but flat internal networks and branch links are exactly where it matters.
- **The blast radius is the user's permissions.** A forged session acts with the privileges of the signed-in user. An admin session is a much worse day than a standard user's.

Many of us treat "signing required" as a checkbox we've already ticked. This is a reminder that the checkbox says nothing about which algorithm is protecting the session.

## Step 1: Inventory your SMB posture

Start with what each host is configured to do. This PowerShell collects the settings that matter across a list of hosts:

```powershell
$targets = Get-Content .\smb-hosts.txt

$results = Invoke-Command -ComputerName $targets -ErrorAction SilentlyContinue -ScriptBlock {
    $os  = Get-CimInstance Win32_OperatingSystem
    $cfg = Get-SmbServerConfiguration
    [pscustomobject]@{
        Host              = $env:COMPUTERNAME
        OS                = $os.Caption
        Build             = $os.BuildNumber
        RequireSigning    = $cfg.RequireSecuritySignature
        EnableSigning     = $cfg.EnableSecuritySignature
        EncryptData       = $cfg.EncryptData
        RejectUnencrypted = $cfg.RejectUnencryptedAccess
        SMB1Enabled       = $cfg.EnableSMB1Protocol
    }
}

$results | Sort-Object OS, Build | Export-Csv .\smb-posture.csv -NoTypeInformation
$results | Format-Table -AutoSize
```

Once you have the advisory's affected-build list, join `Build` against it to get a prioritized exposure list. Until then, treat all Windows 11 and Windows Server hosts as candidates.

To see what is actually being negotiated, look at live sessions on a file server:

```powershell
Get-SmbSession |
  Select-Object ClientComputerName, ClientUserName, Dialect, NumOpens |
  Sort-Object NumOpens -Descending
```

That shows who is connected and with which dialect, but not whether the session is signed or encrypted. For that, run `Get-SmbConnection | Select-Object ServerName, ShareName, Dialect, Signed, Encrypted` on the clients. Connections showing `Signed: True` and `Encrypted: False` are the ones whose integrity depends entirely on signing. Those are your priority.

## Step 2: Identify AES-GMAC negotiation on the wire

Signing algorithms are negotiated in the SMB 3.1.1 handshake via the signing capabilities negotiate context. Per the MS-SMB2 spec, the algorithm IDs are:

| ID | Algorithm |
|----|-----------|
| 0x0000 | HMAC-SHA256 |
| 0x0001 | AES-CMAC |
| 0x0002 | AES-GMAC |

If you have a packet capture at a file server, a SPAN port, or a sensor on a branch uplink, you can pull the negotiate contexts with `tshark`:

```bash
# Context type 8 = SMB2_SIGNING_CAPABILITIES
tshark -r smb-capture.pcapng \
  -Y "smb2.cmd == 0 && smb2.negotiate_context.type == 8" \
  -T fields -e ip.src -e ip.dst -e smb2.flags.response -e smb2.negotiate_context.signing_id
```

Field names vary by Wireshark version, so run one packet through `-V` first and adjust. The goal is a list of client/server pairs and the signing algorithm each side offers or selects. The server's negotiate response tells you which algorithm won.

Pairs that select AES-GMAC are the ones to harden or isolate first.

## Step 3: Mitigate without breaking file sharing

I'll assume no patch is available yet, so layer your controls. Check each against the advisory before rollout, since Microsoft may publish a specific workaround that supersedes these.

### Reduce who can get on-path

This is the highest-value control because the attack requires interception.

- **Block SMB at the edge in both directions.** TCP 445 shouldn't cross your perimeter. Check egress rules as well as ingress.
- **Segment file servers.** Restrict 445 to the client subnets that need it, not "all internal".
- **Harden L2.** Enable Dynamic ARP Inspection, DHCP snooping, and RA Guard where your switches support them. These make the interception step harder.
- **Prefer SMB over QUIC for remote and branch access** where it's supported. It wraps SMB in TLS 1.3, so a network attacker no longer sits on a plaintext SMB path.

### Add encryption on sensitive shares

SMB encryption is a separate mechanism from signing. Whether it fully covers this flaw is something to confirm in the advisory, but it's a sensible layer for high-value data regardless:

```powershell
# Per-share encryption (preferred; limits blast radius of compatibility problems)
Set-SmbShare -Name "Finance" -EncryptData $true -Force

# Server-wide, once you've validated clients
Set-SmbServerConfiguration -EncryptData $true -Force

# Refusing clients that can't encrypt is already the default; this restores it if it was turned off
Set-SmbServerConfiguration -RejectUnencryptedAccess $true -Force
```

Roll this out per share, starting with sensitive ones. Older clients and some third-party appliances won't negotiate encryption, and `RejectUnencryptedAccess`, which is on by default, will lock them out as soon as you enable encryption.

### Keep signing required

Don't weaken signing as a reaction. Turning it off turns a narrow flaw into a trivial one:

```powershell
Set-SmbServerConfiguration -RequireSecuritySignature $true -Force
Set-SmbClientConfiguration -RequireSecuritySignature $true -Force
```

### Limit session privilege

Since the attacker inherits the signed-in user's access, reduce what that is:

- Keep admins from browsing file shares with privileged accounts.
- Use tiered admin accounts and Protected Users where appropriate.
- Review share and NTFS ACLs for broad "Everyone/Authenticated Users: Modify" grants.

## Step 4: Hunt for tampering

You can't reliably detect a forged signature on the wire after the fact, so hunt for the conditions and side effects around it.

### Detect the interception setup

Look for evidence of on-path positioning on the segments carrying SMB:

- ARP table changes, such as a gateway or file server IP suddenly mapping to a new MAC.
- Rogue DHCP offers or router advertisements.
- Switch logs showing MAC flapping or port-security violations.

### Hunt for suspicious file activity

If you have file share auditing enabled (Event ID 5140 for share access, 5145 for detailed file-share checks), look for activity that doesn't match the user's real behavior. Here's a KQL starting point for Sentinel or Defender-style `SecurityEvent` data:

```kusto
SecurityEvent
| where EventID == 5145
| where TimeGenerated > ago(7d)
// AccessMask is a sum of rights in hex; match any mask that includes write data (0x2) or delete (0x10000)
| where AccessMask matches regex @"(?i)^0x[0-9a-f]*([2367abef]|[13579bdf][0-9a-f]{4})$"
| summarize Ops = count(),
            Files = dcount(RelativeTargetName),
            Sources = make_set(IpAddress, 10)
          by SubjectUserName, ShareName, bin(TimeGenerated, 1h)
| where Ops > 200 or array_length(Sources) > 1
| order by Ops desc
```

Review hits for the pattern that matters here: a user's session performing bulk reads, writes, or deletes while that user's endpoint was idle, offline, or locked. Correlate with VPN, EDR, and logon telemetry.

Also check:

- **Unexpected modification of executables, scripts, and config files on shares.** Hash and baseline your login scripts, deployment shares, and software repositories, since these are high-value tampering targets.
- **Spikes in SMB session resets or authentication failures** on the server's `Microsoft-Windows-SMBServer/Security` log (Event ID 551 covers session authentication failures; verify behavior in your environment).
- **File integrity changes** on shares where you already run FIM.

### Turn on the logging you'll want later

```powershell
auditpol /set /subcategory:"File Share" /success:enable /failure:enable
auditpol /set /subcategory:"Detailed File Share" /success:enable /failure:enable
```

Detailed File Share auditing is noisy. Scope it to sensitive servers and forward to your SIEM rather than enabling it everywhere.

## A practical checklist

1. Watch Microsoft's advisory for affected builds, a CVE, and a patch or workaround. Don't rely on my summary for specifics.
2. Run the inventory script and export `Get-SmbSession` data from critical file servers.
3. Capture negotiation traffic and identify pairs using AES-GMAC.
4. Tighten network paths: block 445 at the edge, segment file servers, enable L2 protections.
5. Enable encryption on sensitive shares after compatibility testing.
6. Keep signing required everywhere.
7. Enable file share auditing on crown-jewel servers and baseline their contents.
8. Prepare a patch deployment plan now so you can move quickly when the fix lands.

## Closing thought

Network-position attacks tend to get deprioritized because "an attacker would need to be inside already." But assume-breach is the working model for most of us, and SMB is the protocol that lets an internal foothold turn into data access. A flaw that undermines SMB signing is a good prompt to find out which of your file servers are reachable from segments you don't trust, and whether you'd notice if someone started quietly editing files on them.

If you've already mapped your SMB negotiation data, I'd like to hear how widespread AES-GMAC turned out to be in your environment.

## Sources

- [Microsoft Warns of Unpatched SMB Flaw That Defeats Signing in Windows 11 and Windows Server](https://thehackernews.com/2026/12/microsoft-warns-of-unpatched-smb-flaw.html) (2026-12-24)
