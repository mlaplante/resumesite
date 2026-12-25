---
title: "Responding to the Unpatched Exchange OWA Zero-Day: Exposure, Mitigation, and Hunting"
date: 2026-12-07
category: "thought-leadership"
tags: ["exchange", "incident-response", "xss", "threat-hunting", "powershell"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "On Sunday, December 6, 2026, Microsoft disclosed that attackers are actively exploiting a previously unknown vulnerability in Outlook Web Access..."
---

On Sunday, December 6, 2026, Microsoft disclosed that attackers are actively exploiting a previously unknown vulnerability in Outlook Web Access (OWA), the webmail front end for on-premises Exchange Server. It is tracked as **CVE-2026-145693** and carries a **CVSS score of 9.3**. No patch is available.

The attack works like this. An attacker sends a specially crafted email. When a user opens it in OWA, and certain other interaction conditions are met, the email runs malicious JavaScript inside that user's authenticated webmail session.

That is stored XSS delivered through the most reliable channel there is: the inbox. If you run on-prem Exchange with OWA reachable by users (and especially by the internet), this is your week.

Here is how I'd work the problem, in order:

1. Know exactly where OWA lives and what it exposes.
2. Shrink the attack surface while there's no patch.
3. Filter at the mail-flow layer.
4. Hunt for messages already delivered, and for signs of post-exploitation.
5. Have a containment playbook ready.

## What We Know and What We Don't

Be disciplined about this. Early in a zero-day, half of what circulates on social media is guesswork.

| Detail | Status |
|---|---|
| CVE | CVE-2026-145693 |
| CVSS | 9.3 |
| Component | OWA, on-premises Exchange Server |
| Vector | Specially crafted email; JavaScript runs in the reader's OWA session when opened plus additional interaction conditions |
| Exploitation | Active, per Microsoft |
| Patch | None at time of disclosure |
| Affected versions/CUs | **Confirm in the Microsoft advisory.** I'm not going to guess. |
| Specific interaction conditions | **Confirm in the advisory.** |
| Official mitigations (EEMS, URL rewrite, etc.) | **Check the advisory and your EEMS status** (covered below) |

Two practical implications follow from the "what we know" column.

- **The payload executes as the user.** Whatever that user can do in OWA, the script can probably do. That includes reading mail, sending mail, creating inbox rules, setting forwarding, and grabbing data the session can reach. Your hunting should focus on those actions.
- **Delivery is just email.** Your perimeter firewall won't help. Your mail gateway and your OWA exposure are the control points.

## Step 1: Find Every OWA Endpoint You Own

You can't mitigate what you haven't inventoried. In every Exchange incident I've worked, someone discovered a forgotten hybrid box, a DR server, or a "temporary" migration host that was still serving OWA.

### Inside-out: ask Exchange

Run this from the Exchange Management Shell:

```powershell
# All Exchange servers with version strings
Get-ExchangeServer |
  Select-Object Name, Edition, AdminDisplayVersion, ServerRole, Site |
  Sort-Object Name | Format-Table -AutoSize

# Where OWA is published, internally and externally
Get-OwaVirtualDirectory -ADPropertiesOnly |
  Select-Object Server, Name, InternalUrl, ExternalUrl,
                FormsAuthentication, BasicAuthentication, WindowsAuthentication |
  Format-Table -AutoSize
```

`AdminDisplayVersion` isn't always granular enough to pin the exact build. To get the real file version, run this on each server:

```powershell
Invoke-Command -ComputerName (Get-ExchangeServer).Name -ScriptBlock {
    $exsetup = Get-Command Exsetup.exe -ErrorAction SilentlyContinue
    [PSCustomObject]@{
        Server      = $env:COMPUTERNAME
        FileVersion = $exsetup.FileVersionInfo.FileVersion
    }
} | Format-Table Server, FileVersion -AutoSize
```

Map those builds to CUs and SUs using Microsoft's published Exchange build numbers page. Then compare against the affected list in the CVE-2026-145693 advisory.

### Outside-in: what does the internet see?

Your internal inventory tells you what you *intended*. External probing tells you what's *true*. OWA usually returns an `X-OWA-Version` header, which makes fingerprinting simple:

```bash
#!/usr/bin/env bash
# owa-probe.sh: check a list of hostnames for exposed OWA
# Usage: ./owa-probe.sh hosts.txt

while read -r host; do
  [[ -z "$host" || "$host" =~ ^# ]] && continue
  resp=$(curl -sk --max-time 8 -o /dev/null -D - \
         "https://${host}/owa/auth/logon.aspx" 2>/dev/null)
  code=$(echo "$resp" | awk 'NR==1{print $2}')
  ver=$(echo "$resp" | grep -i '^X-OWA-Version' | awk '{print $2}' | tr -d '\r')
  if [[ -n "$code" ]]; then
    printf "%-40s HTTP %-4s OWA-Version: %s\n" "$host" "$code" "${ver:-<none>}"
  fi
done < "$1"
```

Feed it everything you know about: MX hosts, `mail.`, `webmail.`, `owa.`, `autodiscover.`, and every Exchange-related SAN on your public certificates. Certificate Transparency logs are a good source for hostnames you've forgotten.

```bash
# Pull historical hostnames from CT logs for your domain
curl -s "https://crt.sh/?q=%25.example.com&output=json" \
  | jq -r '.[].name_value' | tr '\n' '\n' | sort -u > ct_hosts.txt
./owa-probe.sh ct_hosts.txt
```

Also query your external attack surface tooling, or Shodan/Censys if you use them, for your IP ranges. Look for responses carrying `X-OWA-Version` or titled "Outlook". Any hit you can't explain is now a priority-one ticket.

## Step 2: Shrink the Attack Surface Until a Patch Lands

Without a patch, you're trading usability for risk. Here are the levers, roughly from least to most disruptive.

### Check whether Microsoft has shipped a mitigation through EEMS

The Exchange Emergency Mitigation Service exists for exactly this situation. It can push URL Rewrite-based mitigations to supported servers before a fix ships. Whether Microsoft has released one for CVE-2026-145693 is something **you need to confirm in the advisory**. Either way, verify the service is actually working on your servers:

```powershell
# Org-level and server-level mitigation settings
Get-OrganizationConfig | Format-List MitigationsEnabled
Get-ExchangeServer | Format-List Name, MitigationsEnabled, MitigationsApplied, MitigationsBlocked

# Force a mitigation check on the local server (it runs about 10 minutes after the restart)
Restart-Service MSExchangeMitigation
```

If `MitigationsEnabled` is false, or your servers can't reach the Office Config Service endpoint, EEMS won't help you. Servers on CUs too old to support EEMS also miss out. Fix those gaps now. You'll want them for the next zero-day too.

### Take OWA off the open internet

This is the single highest-value move if the business can tolerate it. Options:

- **Require VPN or zero-trust access** for OWA. Remove the external publishing rule entirely.
- **Front OWA with a pre-authenticating reverse proxy** so unauthenticated traffic never reaches Exchange.

Be honest about the limits here. The attack is delivered by *email*, not by hitting OWA directly. Restricting external access reduces exposure and makes post-exploitation harder, but a user on VPN who opens the malicious message in OWA is still a victim. External restriction is necessary but not sufficient.

### Disable OWA for high-risk mailboxes

For executives, finance, IT admins, and anyone with a history of being targeted, push them to Outlook desktop or mobile and turn off OWA:

```powershell
# Disable OWA for a group of high-value users
$highRisk = Get-DistributionGroupMember -Identity "SEC-HighRisk-Mailboxes" -ResultSize Unlimited

$highRisk | ForEach-Object {
    Set-CASMailbox -Identity $_.PrimarySmtpAddress -OWAEnabled $false
    Write-Host "OWA disabled for $($_.PrimarySmtpAddress)"
}

# Verify
$highRisk | ForEach-Object { Get-CASMailbox $_.PrimarySmtpAddress } |
  Select-Object Name, OWAEnabled | Format-Table -AutoSize
```

Keep a record of what you changed so you can reverse it cleanly after patching. If your risk appetite is low and your org can absorb it, disabling OWA org-wide is a legitimate call for a 9.3 under active exploitation.

### A word on hand-rolled CSP headers

Someone on your team will suggest adding a strict Content-Security-Policy to the OWA virtual directory in IIS. In principle, CSP is the textbook XSS defense.

In practice, OWA is a large, script-heavy application. A strict CSP bolted on from outside will likely break it in ways you won't discover until Monday morning. If you go down this path, do it in a lab first, start with `Content-Security-Policy-Report-Only`, and watch the reports. Don't make it your primary mitigation.

## Step 3: Filter at the Mail Flow Layer

The malicious content arrives as email, so inspect email. We don't have published details on the exact payload structure, so treat the following as **generic stored-XSS heuristics**, not a signature for this CVE. Replace them with vendor- or community-published indicators as soon as they exist.

The best place to do this is your **secure email gateway**. It inspects raw MIME and HTML source. Exchange transport rules work on message content but don't always see raw HTML attributes the way you might expect, so test any rule against sample messages before you rely on it.

Generic patterns worth flagging in HTML bodies from **external senders**:

```text
<script\b
javascript:
\bon(error|load|mouseover|focus|click|animationstart)\s*=
<svg\b[^>]*\bon\w+\s*=
<iframe\b
srcdoc\s*=
data:text/html
<meta\b[^>]*http-equiv\s*=\s*["']?refresh
```

As an Exchange transport rule, a hold-for-review approach looks like this. The `-Quarantine` action works only on Edge Transport servers, so this version holds matches for a moderator's approval. Have the moderator review them in Outlook desktop, not OWA:

```powershell
New-TransportRule -Name "TEMP-CVE-2026-145693-Suspicious-HTML" `
  -FromScope NotInOrganization `
  -SubjectOrBodyMatchesPatterns '<script\b','javascript:','\bonerror\s*=','\bonload\s*=','srcdoc\s*=','data:text/html' `
  -SetHeaderName "X-Sec-Hold" -SetHeaderValue "CVE-2026-145693-review" `
  -ModerateMessageByUser "secops-reviewer@example.com" `
  -Comments "Temporary rule for OWA zero-day. Review daily. Remove after patch." `
  -Mode AuditAndNotify   # start in audit mode, then switch to Enforce
```

A few operational notes:

- **Start in audit mode.** Marketing emails are full of `onclick` handlers and odd HTML. Measure false positives for a few hours before you enforce.
- **Scope to external senders.** Internal-to-internal mail can still be a vector if a mailbox is already compromised, but scoping externally keeps the noise manageable initially.
- **Tag everything** with a header. That lets you hunt on it later and lets the help desk explain why a message was held.
- **Name the rule with a `TEMP-` prefix** and a CVE reference so it doesn't live forever.

## Step 4: Hunt for What Already Got Through

Exploitation was active before disclosure. Assume some malicious messages are already sitting in mailboxes. Hunting happens on two tracks: find the messages, and find what the script did after it ran.

### Track A: find the messages

Your **gateway's message archive or logs** are the best source, because they hold raw content. Search them for the HTML patterns above over the last 30 to 60 days. Once you have IOCs (sender addresses, subjects, sending IPs), use them in Exchange.

Use message tracking to see who received a suspicious message:

```powershell
$start = (Get-Date).AddDays(-30)

Get-TransportService | ForEach-Object {
    Get-MessageTrackingLog -Server $_.Name -Start $start -ResultSize Unlimited `
        -EventId DELIVER -Sender "suspicious@attacker-domain.example"
} | Select-Object Timestamp, Sender, @{n='Recipients';e={$_.Recipients -join ';'}},
                  MessageSubject, MessageId, OriginalClientIp |
    Sort-Object Timestamp |
    Export-Csv .\cve-2026-145693-deliveries.csv -NoTypeInformation
```

Message tracking only gives you metadata. Content indexes generally strip HTML markup, so searching mailbox content for `<script>` usually won't work. Pivot on sender, subject, and Message-ID from your gateway findings instead.

### Track B: hunt for post-exploitation in OWA

Think like the attacker. A script running in a victim's OWA session would most likely aim for persistence and data access through OWA's own features:

- Inbox rules that forward, redirect, or hide mail
- Mailbox-level forwarding
- Sending mail as the victim, for example internal phishing to spread further

**Inbox rules** are the classic tell:

```powershell
$suspicious = Get-Mailbox -ResultSize Unlimited | ForEach-Object {
    $mbx = $_
    Get-InboxRule -Mailbox $mbx.PrimarySmtpAddress -ErrorAction SilentlyContinue |
      Where-Object {
        $_.ForwardTo -or $_.ForwardAsAttachmentTo -or $_.RedirectTo -or
        $_.DeleteMessage -or
        ($_.MoveToFolder -match 'RSS|Conversation History|Archive|Junk') -or
        ($_.Name -match '^[\.\s\-_]{1,3}$')   # junk-named rules like "." or ".."
      } |
      Select-Object @{n='Mailbox';e={$mbx.PrimarySmtpAddress}}, Name, Enabled,
                    ForwardTo, RedirectTo, DeleteMessage, MoveToFolder,
                    SubjectContainsWords, BodyContainsWords
}
$suspicious | Export-Csv .\suspicious-inbox-rules.csv -NoTypeInformation
$suspicious | Format-Table -AutoSize
```

Rules that move messages containing words like "invoice," "password," "security," or "phish" into RSS Feeds or a deleted folder are a well-worn attacker technique. Treat them as high-confidence.

**Mailbox forwarding**:

```powershell
Get-Mailbox -ResultSize Unlimited |
  Where-Object { $_.ForwardingSmtpAddress -or $_.ForwardingAddress } |
  Select-Object PrimarySmtpAddress, ForwardingSmtpAddress, ForwardingAddress,
                DeliverToMailboxAndForward |
  Format-Table -AutoSize
```

**IIS logs** show OWA activity patterns. OWA's backend calls go through `/owa/service.svc` with an `action=` parameter. Pull out rule-, forwarding-, and send-related actions and look for spikes or unusual users:

```powershell
$logPath = "C:\inetpub\logs\LogFiles\W3SVC1"
$since   = (Get-Date).AddDays(-14)

Get-ChildItem $logPath -Filter *.log |
  Where-Object LastWriteTime -ge $since |
  ForEach-Object { Get-Content $_.FullName } |
  Where-Object { $_ -notmatch '^#' -and $_ -match '/owa/service\.svc' } |
  ForEach-Object {
      # Default W3C fields: date time s-ip cs-method cs-uri-stem cs-uri-query s-port cs-username c-ip ...
      $f = $_ -split ' '
      if ($f[5] -match 'action=([^&]+)') {
          [PSCustomObject]@{
              Date   = $f[0]; Time = $f[1]
              User   = $f[7]; ClientIP = $f[8]
              Action = $Matches[1]
          }
      }
  } |
  Where-Object { $_.Action -match 'Rule|Forward|Delegate|Send|Export' } |
  Group-Object User, Action |
  Sort-Object Count -Descending |
  Select-Object Count, Name -First 50
```

Two caveats. First, verify the field positions against the `#Fields:` header in your own logs, because custom logging changes them. Second, baseline before you panic: normal users create rules and send mail. You're looking for outliers, such as a user who has never created a rule suddenly creating several, or rule creation immediately after a message from a flagged sender was delivered. Correlate timestamps from Track A with Track B. That correlation is where real findings come from.

## Step 5: Containment When You Find a Hit

Have this ready before you need it:

1. **Preserve evidence first.** Export the suspicious rules, tracking log results, and relevant IIS log slices before changing anything.
2. **Remove malicious rules and forwarding.**
   ```powershell
   Remove-InboxRule -Mailbox victim@example.com -Identity "<RuleName>" -Confirm:$false
   Set-Mailbox victim@example.com -ForwardingSmtpAddress $null -ForwardingAddress $null
   ```
3. **Reset credentials and kill sessions.** Reset the user's password and disable OWA for that mailbox temporarily. Session invalidation behavior for on-prem OWA forms-based auth varies by configuration, so validate it in your environment. Recycling the `MSExchangeOWAAppPool` during a containment window is a common belt-and-suspenders step.
4. **Purge the malicious message from all recipients.** On Exchange 2016/2019, `Search-Mailbox` is deprecated but still present. Run with `-LogOnly` or `-EstimateResultOnly` first:
   ```powershell
   Get-Mailbox -ResultSize Unlimited |
     Search-Mailbox -SearchQuery 'from:"suspicious@attacker-domain.example" AND subject:"<exact subject>"' `
                    -EstimateResultOnly
   # When the count looks right:
   #   ... -DeleteContent -Force
   ```
5. **Check for lateral phishing.** Search message tracking for mail *sent by* the victim after the compromise window.
6. **Review downstream access.** If the user's session could reach SharePoint links, shared mailboxes, or other web apps, widen the scope accordingly.

## The Checklist

Tape this to the war-room wall:

- [ ] Confirm affected versions and any official mitigations in the Microsoft advisory for CVE-2026-145693
- [ ] Complete inside-out and outside-in OWA inventory; reconcile the two
- [ ] Verify EEMS is enabled and healthy on every server
- [ ] Restrict external OWA access (VPN, zero-trust, or pre-auth proxy)
- [ ] Disable OWA for high-risk mailboxes, or org-wide if tolerable
- [ ] Deploy gateway and transport HTML filtering in audit mode, then enforce
- [ ] Hunt delivered messages via the gateway archive and message tracking
- [ ] Sweep inbox rules, forwarding, and OWA IIS activity for anomalies
- [ ] Stage containment scripts and get approvals *now*
- [ ] Track every temporary change for rollback after patching

## Final Thought

Every few years an on-prem Exchange zero-day reminds us that this is one of the most attacker-attractive pieces of infrastructure most organizations run. The teams that handle these well aren't the ones with the cleverest detections. They're the ones who already knew where every Exchange server was, had EEMS working, could pull OWA off the internet with one change, and had inbox-rule hunting scripted before they needed it.

Use this incident to build that muscle. Then go read the advisory again, because details will keep changing over the coming days. When Microsoft ships a patch, put it at the top of your change calendar.

## Sources

- [New Microsoft Exchange Zero-Day CVE-2026-145693 Under Active Attack with No Patch Available](https://thehackernews.com/2026/12/new-microsoft-exchange-zero-day-cve.html) (2026-12-07)
