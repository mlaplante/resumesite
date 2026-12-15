---
title: "SoftSeal: Hunting Brand-Spoofed Phishing That Passed Microsoft 365 Authentication"
date: 2026-12-15
category: "thought-leadership"
tags: ["email-security", "microsoft-365", "phishing", "kql", "incident-response"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Most of my career in email security has been spent getting people to trust three acronyms: SPF, DKIM, and DMARC. Publish the records, enforce the..."
---

Most of my career in email security has been spent getting people to trust three acronyms: SPF, DKIM, and DMARC. Publish the records, enforce the policy, watch spoofing drop. That advice is still correct. But the SoftSeal campaign shows its limit: **authentication tells you who sent a message, not who the message claims to be.**

Guardio named the campaign SoftSeal. According to reporting, attackers impersonated more than 100 trusted brands, including GitHub, Cisco, Accenture, Hilton, American Airlines, and UBS. The campaign ran for months starting in October 2026. It abused Microsoft 365 to get past email authentication checks and into users' inboxes, and it is estimated to have sent tens of millions of messages.

This post covers what that means for defenders, and gives you working KQL, PowerShell, and Python to find these messages in your tenant and block them.

## What We Know, and What We Don't

Here is what the public reporting supports:

- The campaign was large: over 100 impersonated brands and an estimated tens of millions of messages.
- It abused Microsoft 365 infrastructure.
- The messages passed email authentication checks and were delivered to inboxes.
- Guardio identified it and named it SoftSeal.

Here is what I'm **not** going to claim:

- The exact abuse mechanism, meaning which Microsoft 365 feature or configuration path the attackers used.
- Whether Microsoft has shipped a fix, or what any fix changes.
- Any CVE identifier or severity score.

**Confirm those details in Guardio's research and in Microsoft's own advisory or Message Center posts before you change policy based on them.** The detection approach below does not depend on the exact mechanism. It targets the one property every message in a campaign like this has to share: *the brand the message claims to be does not match the domain that actually authenticated.*

## Why "Pass" Doesn't Mean "Trusted"

Here is a quick refresher on what each check actually proves:

| Check | What it validates | What it does *not* validate |
|---|---|---|
| SPF | The connecting IP is authorized for the envelope sender (`MAIL FROM`) domain | The visible `From:` header, the display name |
| DKIM | The message was signed by a key published under `d=<domain>` | Whether `d=` has anything to do with the brand in the content |
| DMARC | SPF or DKIM passed *and* aligned with the `From:` header domain | The display name, the subject, the body, the logos |
| CompAuth | Microsoft's composite verdict across the above plus its own heuristics | Brand legitimacy |

None of these checks looks at the display name. Here is an **illustrative** header set. The domains are fictitious, and this is not a SoftSeal sample:

```text
From: "GitHub Security" <alerts@secure-notify-portal.example>
Return-Path: <bounce@secure-notify-portal.example>
Authentication-Results: spf=pass smtp.mailfrom=secure-notify-portal.example;
  dkim=pass header.d=secure-notify-portal.example;
  dmarc=pass action=none header.from=secure-notify-portal.example;
  compauth=pass reason=100
Subject: [GitHub] Unusual sign-in detected on your account
```

Every check passes, and every check is telling the truth. The sender really does control `secure-notify-portal.example`. The lie is in `"GitHub Security"` and `[GitHub]`, and those fields are not authenticated.

When the sending infrastructure is a reputable cloud mail platform, the reputation signals that would normally catch a throwaway domain get weaker too. That's why the defensive question has to change from *"did it authenticate?"* to *"does the authenticated identity match the claimed identity?"*

## Layer 1: Hunt for Brand/Domain Mismatch in Defender

If you have Microsoft Defender for Office 365 with Advanced Hunting, the `EmailEvents` table has what you need. The query below:

1. Defines a brand-to-legitimate-domain map.
2. Keeps inbound messages that passed DMARC or CompAuth.
3. Flags messages whose display name or subject mentions a brand while the `From:` domain isn't one of that brand's domains.

```kql
// Brand map: populate LegitDomains from YOUR observed legitimate mail flow.
// The domains below are starting points only; verify each one before relying on it.
let BrandMap = datatable(Brand:string, LegitDomain:string)
[
    "github",    "github.com",
    "cisco",     "cisco.com",
    "accenture", "accenture.com",
    "hilton",    "hilton.com",
    "american airlines", "aa.com",
    "ubs",       "ubs.com"
]
| summarize LegitDomains = make_set(LegitDomain) by Brand
| extend JoinKey = 1;
let Lookback = 30d;
EmailEvents
| where Timestamp > ago(Lookback)
| where EmailDirection == "Inbound"
| extend Auth = parse_json(AuthenticationDetails)
| extend SPF = tostring(Auth.SPF),
         DKIM = tostring(Auth.DKIM),
         DMARC = tostring(Auth.DMARC),
         CompAuth = tostring(Auth.CompAuth)
| where DMARC =~ "pass" or CompAuth =~ "pass"
| extend DisplayLower = tolower(SenderDisplayName),
         SubjectLower = tolower(Subject),
         FromDomain   = tolower(SenderFromDomain)
// Naive registrable-domain extraction; tune for ccTLDs like .co.uk
| extend FromRoot = extract(@"([^.]+\.[^.]+)$", 1, FromDomain)
| extend JoinKey = 1
| join kind=inner (BrandMap) on JoinKey
| where DisplayLower has Brand or SubjectLower has Brand
| where not(set_has_element(LegitDomains, FromRoot))
| project Timestamp, Brand, SenderDisplayName, SenderFromAddress,
          SenderMailFromAddress, Subject, SPF, DKIM, DMARC, CompAuth,
          DeliveryAction, DeliveryLocation, RecipientEmailAddress,
          NetworkMessageId
| order by Timestamp desc
```

Some notes from running queries like this in production:

- **`has` matches whole terms.** That's what you want for `"github"`. It's noisy for short brand strings like `"ubs"`. For short brands, match only on display name, or require a second signal.
- **Expect legitimate noise.** Resellers, travel agents, and newsletters mention Cisco or Hilton all the time. Sort by `SenderFromDomain`, review the top 20 by volume, and add legitimate partners to an exclusion list.
- **Watch `DeliveryLocation`.** Rows with `Inbox` are your exposure. Rows with `Quarantine` or `JunkFolder` are your existing controls doing their job.

To see scale, aggregate the results:

```kql
// Append to the previous query in place of project/order
| summarize Messages = count(),
            Recipients = dcount(RecipientEmailAddress),
            Brands = make_set(Brand),
            FirstSeen = min(Timestamp),
            LastSeen = max(Timestamp)
  by SenderFromDomain
| order by Messages desc
```

A single sending domain claiming several unrelated brands is about as clear a signal as you'll get. GitHub, Hilton, and UBS have no legitimate reason to share a mailer.

## Layer 2: Look at the Infrastructure, Not Just the Brand

Because the reporting says SoftSeal abused Microsoft 365, it's worth hunting for brand-claiming mail sent from Microsoft-hosted tenant domains. I'm presenting this as a **general Microsoft 365 abuse pattern**, not as the confirmed SoftSeal technique. Check Guardio's write-up for the specifics.

```kql
EmailEvents
| where Timestamp > ago(30d)
| where EmailDirection == "Inbound"
| where SenderMailFromDomain endswith "onmicrosoft.com"
     or SenderFromDomain endswith "onmicrosoft.com"
| extend DisplayLower = tolower(SenderDisplayName)
| where DisplayLower has_any ("github", "cisco", "accenture", "hilton",
                              "american airlines", "ubs", "security",
                              "account", "verify", "support")
| summarize Count = count(),
            Recipients = dcount(RecipientEmailAddress),
            SampleSubjects = make_set(Subject, 5)
  by SenderFromDomain, SenderDisplayName
| order by Count desc
```

Very few real brands send customer notifications from an `*.onmicrosoft.com` address. If "GitHub Security" shows up from one, you have found a problem.

Also check the raw headers of a few hits. Mail that moved through Exchange Online often carries headers such as `X-OriginatorOrg`, which can show the originating organization. Treat header interpretation as a lead to investigate, not proof. Headers vary by mail path, and some are restamped along the way.

## Layer 3: Enforce With Exchange Online Transport Rules

Hunting finds what already landed. Transport rules can stop the next batch. Exchange mail flow rules can't evaluate "display name" as its own condition. They can, however, pattern-match the full `From` header, and that header includes the display name. Combine that with a sender domain exception and you get a brand-mismatch rule.

**Deploy in Audit mode first.** I've seen too many well-meaning rules quarantine the CFO's airline receipts on day one.

```powershell
Connect-ExchangeOnline

# Brand -> legitimate From: domains. Build this from YOUR mail flow data.
$BrandMap = [ordered]@{
    "GitHub"            = @("github.com")
    "Cisco"             = @("cisco.com")
    "Accenture"         = @("accenture.com")
    "Hilton"            = @("hilton.com")
    "American Airlines" = @("aa.com")
    "UBS"               = @("ubs.com")
}

foreach ($Brand in $BrandMap.Keys) {
    $RuleName = "BrandMismatch - $Brand"

    if (Get-TransportRule -Identity $RuleName -ErrorAction SilentlyContinue) {
        Write-Host "Skipping existing rule: $RuleName"
        continue
    }

    New-TransportRule -Name $RuleName `
        -FromScope NotInOrganization `
        -HeaderMatchesMessageHeader "From" `
        -HeaderMatchesPatterns $Brand `
        -ExceptIfSenderDomainIs $BrandMap[$Brand] `
        -SetHeaderName "X-Brand-Mismatch" `
        -SetHeaderValue $Brand `
        -SetAuditSeverity Medium `
        -Mode Audit `
        -Comments "Flags external mail whose From header claims $Brand from a non-$Brand domain."
}
```

Run it in Audit mode for one to two weeks, then review hits in the message trace and rule reports. When the false positive rate is acceptable, switch to enforcement:

```powershell
Get-TransportRule | Where-Object Name -like "BrandMismatch - *" | ForEach-Object {
    Set-TransportRule -Identity $_.Identity `
        -Mode Enforce `
        -Quarantine $true
}
```

If quarantine feels too aggressive for some brands, a softer action still helps users:

```powershell
Set-TransportRule -Identity "BrandMismatch - Hilton" `
    -PrependSubject "[EXTERNAL - UNVERIFIED BRAND] " `
    -Mode Enforce
```

A note on scale: SoftSeal reportedly spanned more than 100 brands. Don't try to write 100 rules on day one. Start with the brands your users actually do business with: your code hosting provider, your network vendor, your bank, your travel provider. Those are the lures most likely to work on your users.

## Layer 4: Tighten Defender Anti-Phishing Impersonation Settings

If you're licensed for Defender for Office 365, impersonation protection is built for this problem and is often left at defaults. Check what you have:

```powershell
Get-AntiPhishPolicy | Format-List Name, Enabled, EnableTargetedDomainsProtection,
    TargetedDomainsToProtect, TargetedDomainProtectionAction,
    EnableMailboxIntelligenceProtection, EnableFirstContactSafetyTips,
    PhishThresholdLevel
```

Then add the brands your organization depends on as protected domains:

```powershell
Set-AntiPhishPolicy -Identity "Office365 AntiPhish Default" `
    -EnableTargetedDomainsProtection $true `
    -TargetedDomainsToProtect @{Add = "github.com","cisco.com","ubs.com"} `
    -TargetedDomainProtectionAction Quarantine `
    -EnableMailboxIntelligenceProtection $true `
    -EnableFirstContactSafetyTips $true `
    -PhishThresholdLevel 2
```

Some caveats:

- Domain impersonation protection catches **lookalike domains** (`g1thub.com`, `github-security.com`). It is not designed to catch a completely unrelated domain using a brand display name. That's why Layer 3 still matters.
- Raising `PhishThresholdLevel` increases sensitivity, which also means more false positives. Move one step at a time.
- First-contact safety tips are cheap and effective. They tell users when a sender has never emailed them before, which fits most impersonation campaigns.

Turn on external sender tagging in Outlook too, if you haven't already:

```powershell
Set-ExternalInOutlook -Enabled $true
```

## Layer 5: Triage User-Reported Messages Faster

Your users will report some of these before your tooling flags them. Here's a small Python script my team-style workflow would use on `.eml` files from the report mailbox. It pulls the authenticated domains and compares them to the brand being claimed.

```python
#!/usr/bin/env python3
"""Triage reported .eml files for brand/authenticated-domain mismatch."""
import re
import sys
from email import policy
from email.parser import BytesParser
from email.utils import parseaddr

# Keep in sync with your KQL and transport-rule brand maps.
BRAND_MAP = {
    "github": {"github.com"},
    "cisco": {"cisco.com"},
    "accenture": {"accenture.com"},
    "hilton": {"hilton.com"},
    "american airlines": {"aa.com"},
    "ubs": {"ubs.com"},
}

def root_domain(domain: str) -> str:
    parts = domain.lower().strip(".").split(".")
    return ".".join(parts[-2:]) if len(parts) >= 2 else domain.lower()

def parse_auth_results(header: str) -> dict:
    results = {}
    for key in ("spf", "dkim", "dmarc", "compauth"):
        m = re.search(rf"\b{key}=(\w+)", header, re.IGNORECASE)
        results[key] = m.group(1).lower() if m else "none"
    d = re.search(r"header\.d=([\w.-]+)", header, re.IGNORECASE)
    results["dkim_d"] = d.group(1).lower() if d else None
    return results

def triage(path: str) -> None:
    with open(path, "rb") as fh:
        msg = BytesParser(policy=policy.default).parse(fh)

    display, addr = parseaddr(str(msg.get("From", "")))
    from_domain = addr.split("@")[-1].lower() if "@" in addr else ""
    subject = str(msg.get("Subject", ""))
    auth = parse_auth_results(" ".join(str(h) for h in msg.get_all("Authentication-Results", [])))
    claim_text = f"{display} {subject}".lower()

    findings = []
    for brand, legit in BRAND_MAP.items():
        if re.search(rf"\b{re.escape(brand)}\b", claim_text):
            if root_domain(from_domain) not in legit:
                findings.append(f"claims '{brand}' but From domain is '{from_domain}'")

    if from_domain.endswith("onmicrosoft.com") and findings:
        findings.append("sent from a Microsoft-hosted tenant domain")

    verdict = "SUSPICIOUS" if findings else "no brand mismatch"
    print(f"\n== {path}")
    print(f"From:     {display!r} <{addr}>")
    print(f"Subject:  {subject}")
    print(f"Auth:     spf={auth['spf']} dkim={auth['dkim']} (d={auth['dkim_d']}) "
          f"dmarc={auth['dmarc']} compauth={auth['compauth']}")
    print(f"Verdict:  {verdict}")
    for f in findings:
        print(f"  - {f}")

if __name__ == "__main__":
    for p in sys.argv[1:]:
        triage(p)
```

Example output on our illustrative message:

```text
== reported/msg-0412.eml
From:     'GitHub Security' <alerts@secure-notify-portal.example>
Subject:  [GitHub] Unusual sign-in detected on your account
Auth:     spf=pass dkim=pass (d=secure-notify-portal.example) dmarc=pass compauth=pass
Verdict:  SUSPICIOUS
  - claims 'github' but From domain is 'secure-notify-portal.example'
```

The value here is speed. An analyst sees "all green auth, wrong brand" in a second instead of reading raw headers by hand. Wire it into your report-mailbox automation and it handles the first pass on every submission.

## Response: Purge What Landed, Block What's Coming

When your hunt turns up delivered messages, clean them up across the tenant. Threat Explorer works for one-off remediations. For repeatable, scriptable cleanup, use Purview compliance search:

```powershell
Connect-IPPSSession

$SearchName = "SoftSeal-Hunt-$(Get-Date -Format yyyyMMdd-HHmm)"

New-ComplianceSearch -Name $SearchName `
    -ExchangeLocation All `
    -ContentMatchQuery 'from:"secure-notify-portal.example" AND received>=2026-10-01'

Start-ComplianceSearch -Identity $SearchName

# Wait for completion and REVIEW the result count before purging
Get-ComplianceSearch -Identity $SearchName | Format-List Status, Items

New-ComplianceSearchAction -SearchName $SearchName -Purge -PurgeType SoftDelete
```

Use `SoftDelete` first. It keeps your options open if the query was broader than you meant. Then block the sending domains you've confirmed through the Tenant Allow/Block List:

```powershell
New-TenantAllowBlockListItems -ListType Sender -Block `
    -Entries "secure-notify-portal.example" `
    -NoExpiration `
    -Notes "Brand-spoof campaign; confirmed via hunt $SearchName"
```

Domain blocks are whack-a-mole against a campaign this large. They're worth doing for confirmed infrastructure, but the brand-mismatch logic in Layers 1 and 3 is what lasts.

Finally, check whether anyone clicked. If you have Safe Links, pivot from the `NetworkMessageId` values in your hunt into `UrlClickEvents`:

```kql
let SuspectMessages = EmailEvents
    | where Timestamp > ago(30d)
    | where SenderFromDomain in ("secure-notify-portal.example")
    | distinct NetworkMessageId;
UrlClickEvents
| where Timestamp > ago(30d)
| where NetworkMessageId in (SuspectMessages)
| project Timestamp, AccountUpn, Url, ActionType, IsClickedThrough
```

Any `IsClickedThrough == true` is an incident, not a hunt finding. Reset credentials, revoke sessions, and review sign-in logs for that user.

## What I'd Tell My Own Team

SoftSeal doesn't make SPF, DKIM, and DMARC worthless. Keep them, and keep your own domains at `p=reject`. What it does show is that **authentication is identity verification, not trust verification.** A message can be fully authenticated and still lying.

Here's the checklist I'd hand my team:

1. **Run the Layer 1 and Layer 2 hunts today**, with lookback covering October 2026 onward, the period the reporting identifies.
2. **Build one brand map** and use it across KQL, transport rules, and the triage script. Three copies that drift apart are worse than one.
3. **Deploy brand-mismatch transport rules in Audit mode** for your top 10 to 20 business-relevant brands. Enforce after review.
4. **Audit your anti-phishing policy.** Turn on first-contact safety tips and targeted domain protection if they're off.
5. **Automate first-pass triage** on user-reported mail.
6. **Read Guardio's research and Microsoft's advisory directly** for mechanism-specific guidance and any platform-side fixes. Don't make policy decisions based on secondhand summaries, including this one.

The attackers in this campaign reportedly impersonated more than 100 brands. Your users interact with far fewer than that. Focus on the brands your people actually trust, check every claimed identity against the authenticated one, and treat "dmarc=pass" as the start of your analysis, not the end of it.

## Sources

- [Microsoft 365 Flaw Let Attackers Spoof Over 100 Brands and Bypass Email Authentication](https://thehackernews.com/2026/12/microsoft-365-flaw-let-attackers-spoof.html) (2026-12-14)
