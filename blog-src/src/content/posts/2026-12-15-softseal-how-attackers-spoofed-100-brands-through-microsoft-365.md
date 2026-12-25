---
title: "SoftSeal: How Attackers Spoofed 100+ Brands Through Microsoft 365"
date: 2026-12-15
category: "thought-leadership"
tags: ["email-security", "microsoft-365", "threat-hunting", "dmarc", "incident-response"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Most of us trained our users and our filters on one idea: if a message passes SPF, DKIM, and DMARC, it probably came from who it says it came from...."
---

Most of us trained our users and our filters on one idea: if a message passes SPF, DKIM, and DMARC, it probably came from who it says it came from. SoftSeal is a clear example of why that idea isn't enough.

Researchers at Guardio named the campaign SoftSeal. Here is what has been reported:

- Attackers impersonated **more than 100 trusted brands**, including GitHub, Cisco, Accenture, Hilton, American Airlines, and UBS.
- They **abused Microsoft 365** to get past email authentication checks and into inboxes.
- The campaign **started in October 2026**.
- It is estimated to have sent **tens of millions** of messages.

That's the confirmed scope. One detail decides how you hunt for it: the forged mail carried the brand's **exact domain** in both `From:` and `Return-Path`, and it passed SPF and DMARC. [Guardio's write-up](https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands) explains the header path, and lists December 6 as the date Microsoft deployed its fix, under advisory ADV260002.

You don't need every detail of the exploit to defend against this class of attack. In this post I'll cover why "authenticated" and "legitimate" are different things, then give you hunting queries, a header triage script, and the configuration changes I'd make this week.

## Why "It Passed DMARC" Is the Wrong Question

Email authentication answers a narrow question: **was this message authorized by the domain that's claiming responsibility for it?** It does not answer the question your users actually care about: **is this really GitHub?**

There are three identities in play on every message:

| Identity | Where it lives | What validates it |
|---|---|---|
| Envelope sender (`MAIL FROM`) | `Return-Path` | SPF |
| Signing domain | `DKIM-Signature: d=` | DKIM |
| Visible sender | `From:` header and display name | DMARC (via alignment) |

The display name ("GitHub Security") isn't validated by any of them. The visible `From:` domain is only protected if DMARC alignment holds and the receiver enforces it.

Large shared platforms like Microsoft 365 add a fourth factor: **reputation inherited from the infrastructure itself**. If a message originates from Microsoft's IP space, is signed by a Microsoft-managed key, and passes through Microsoft's own filtering stack, many downstream checks lean toward "trusted". Attackers know this. Over the past few years, several abuse patterns have targeted that inherited trust: free or trial tenants sending as `*.onmicrosoft.com`, unauthenticated "Direct Send" paths into tenants, and overly broad SPF includes. I'm not claiming SoftSeal used any specific one of these. Confirm the actual technique in the vendor research. The point is that **any of them produces mail that looks clean to a checker and fake to a human.**

So we need detections that combine the signals:

1. Authentication results (what the machine thinks).
2. Display name and content (what the human sees).
3. Sending infrastructure and tenant identity (where it actually came from).

## Hunting in Microsoft Defender XDR

If you run Defender for Office 365, the `EmailEvents`, `EmailUrlInfo`, and `UrlClickEvents` tables in Advanced Hunting give you most of what you need. Adjust lookbacks to cover October 2026 onward if your retention allows it.

### Query 1: Brand display names from non-brand domains

This query finds messages where the display name claims a brand from the SoftSeal list (plus a few perennial favorites) but the `From:` domain isn't that brand's. It catches ordinary brand spoofing. It does **not** catch SoftSeal itself, because that mail used the brand's real domain and the domain filter removes it. For SoftSeal, check message headers for Guardio's signature: `FromEntityHeader: HybridOnPrem` together with an `X-OriginatorOrg` tenant that has nothing to do with the brand.

```kql
let BrandNames = dynamic([
    "github", "cisco", "accenture", "hilton", "american airlines", "ubs",
    "microsoft", "docusign", "paypal"
]);
// Domains legitimately owned by those brands. Extend from your own allow data.
let BrandDomainRegex = @"(^|\.)(github\.com|githubapp\.com|cisco\.com|accenture\.com|hilton\.com|aa\.com|ubs\.com|microsoft\.com|docusign\.(com|net)|paypal\.com)$";
EmailEvents
| where Timestamp > ago(30d)
| where EmailDirection == "Inbound"
| extend Display = tolower(SenderDisplayName)
| where Display has_any (BrandNames)
| where not(tolower(SenderFromDomain) matches regex BrandDomainRegex)
| extend Auth = parse_json(AuthenticationDetails)
| extend SPF = tostring(Auth.SPF),
         DKIM = tostring(Auth.DKIM),
         DMARC = tostring(Auth.DMARC),
         CompAuth = tostring(Auth.CompAuth)
| project Timestamp, NetworkMessageId, RecipientEmailAddress,
          SenderDisplayName, SenderFromAddress, SenderMailFromDomain,
          SenderIPv4, Subject, SPF, DKIM, DMARC, CompAuth,
          DeliveryAction, DeliveryLocation, ThreatTypes
| order by Timestamp desc
```

Pay close attention to rows where `DMARC == "pass"` or `CompAuth == "pass"` and `DeliveryLocation == "Inbox/folder"`. Those are messages your stack decided were fine. They're the ones that matter.

### Query 2: "Trust laundering" through tenant infrastructure

This query looks for messages sent from `onmicrosoft.com` envelope domains (or a visible `From:` on one) that display a brand-like name. Real enterprises very rarely send customer-facing brand mail from their default tenant domain.

```kql
EmailEvents
| where Timestamp > ago(30d)
| where EmailDirection == "Inbound"
| where SenderMailFromDomain endswith ".onmicrosoft.com"
    or SenderFromDomain endswith ".onmicrosoft.com"
| extend Auth = parse_json(AuthenticationDetails)
| extend DMARC = tostring(Auth.DMARC), CompAuth = tostring(Auth.CompAuth)
| summarize Messages = count(),
            Recipients = dcount(RecipientEmailAddress),
            DisplayNames = make_set(SenderDisplayName, 20),
            Subjects = make_set(Subject, 10),
            FirstSeen = min(Timestamp),
            LastSeen = max(Timestamp),
            InboxDelivered = countif(DeliveryLocation == "Inbox/folder")
    by SenderMailFromDomain, SenderFromDomain, DMARC, CompAuth
| where InboxDelivered > 0
| order by Recipients desc
```

Expect some noise here: SaaS vendors, partners mid-migration, and your own test tenants. Build an allowlist of known tenant domains and remove them. Whatever is left is worth reading.

### Query 3: Newly seen sending infrastructure at volume

Bulk campaigns like SoftSeal tend to spin up fresh senders. This query flags envelope domains that had no history before the past week and are now hitting many recipients.

```kql
let Baseline = EmailEvents
    | where Timestamp between (ago(60d) .. ago(7d))
    | distinct SenderMailFromDomain;
EmailEvents
| where Timestamp > ago(7d)
| where EmailDirection == "Inbound"
| where SenderMailFromDomain !in (Baseline)
| summarize Recipients = dcount(RecipientEmailAddress),
            DisplayNames = make_set(SenderDisplayName, 10),
            SampleSubjects = make_set(Subject, 5)
    by SenderMailFromDomain
| where Recipients >= 10
| order by Recipients desc
```

### Query 4: Who actually clicked

Detection is only half the job. Scope the exposure by joining suspicious messages to Safe Links click telemetry. Like Query 1, this skips mail that used a brand's exact domain, so for SoftSeal messages replace `Suspect` with the `NetworkMessageId` values you confirmed from headers:

```kql
let Suspect = EmailEvents
    | where Timestamp > ago(30d)
    | where SenderDisplayName has_any (dynamic(["github","cisco","accenture","hilton","american airlines","ubs"]))
    | where not(SenderFromDomain matches regex @"(^|\.)(github\.com|cisco\.com|accenture\.com|hilton\.com|aa\.com|ubs\.com)$")
    | project NetworkMessageId, SenderFromAddress, Subject;
UrlClickEvents
| where Timestamp > ago(30d)
| join kind=inner Suspect on NetworkMessageId
| project Timestamp, AccountUpn, Url, ActionType, IsClickedThrough,
          SenderFromAddress, Subject
| order by Timestamp desc
```

Anyone with `IsClickedThrough == true` goes straight into the credential-reset and session-revocation workflow. Do that first and investigate afterward.

## Header Triage for Your SOC and Reported-Phish Pipeline

When analysts handle user-reported messages, I want them to see the full identity picture in five seconds rather than five minutes. The script below parses a `.eml` and flags the misalignments that matter. It uses only the standard library.

```python
#!/usr/bin/env python3
"""eml_triage.py - surface identity mismatches in a reported message."""
import re
import sys
from email import policy
from email.parser import BytesParser
from email.utils import parseaddr

BRAND_HINTS = {
    "github": "github.com", "cisco": "cisco.com", "accenture": "accenture.com",
    "hilton": "hilton.com", "american airlines": "aa.com", "ubs": "ubs.com",
}

def org_domain(domain: str) -> str:
    # Naive registrable-domain guess. Use the Public Suffix List
    # (e.g. the `publicsuffix2` package) in production for ccTLDs.
    parts = domain.lower().strip(".").split(".")
    return ".".join(parts[-2:]) if len(parts) >= 2 else domain.lower()

def main(path: str) -> None:
    with open(path, "rb") as fh:
        msg = BytesParser(policy=policy.default).parse(fh)

    display, from_addr = parseaddr(msg.get("From", ""))
    from_dom = from_addr.split("@")[-1].lower() if "@" in from_addr else ""
    rp_dom = parseaddr(msg.get("Return-Path", ""))[1].split("@")[-1].lower()

    dkim_domains = re.findall(r"\bd=([^;\s]+)", " ".join(msg.get_all("DKIM-Signature", [])))
    auth_results = " ".join(msg.get_all("Authentication-Results", []))
    verdicts = dict(re.findall(r"\b(spf|dkim|dmarc|compauth)=(\w+)", auth_results))

    findings = []

    # 1. Display name claims a brand the From domain doesn't belong to
    for hint, real in BRAND_HINTS.items():
        if hint in display.lower() and org_domain(from_dom) != real:
            findings.append(f"Display name claims '{hint}' but From domain is {from_dom}")

    # 2. Tenant default domain in the identity chain
    for label, dom in (("From", from_dom), ("Return-Path", rp_dom)):
        if dom.endswith(".onmicrosoft.com"):
            findings.append(f"{label} uses a default tenant domain: {dom}")

    # 3. Alignment checks
    if rp_dom and org_domain(rp_dom) != org_domain(from_dom):
        findings.append(f"SPF domain ({rp_dom}) not aligned with From ({from_dom})")
    if dkim_domains and all(org_domain(d) != org_domain(from_dom) for d in dkim_domains):
        findings.append(f"No DKIM signature aligned with From (d={dkim_domains})")

    # 4. Exchange anonymous-submission hint
    if msg.get("X-MS-Exchange-Organization-AuthAs", "").lower() == "anonymous" \
            and verdicts.get("dmarc") == "pass":
        findings.append("Anonymous submission but DMARC pass - inspect the path manually")

    # 5. SoftSeal: aligned brand domain, relayed through an unrelated tenant's connector.
    #    Real hybrid tenants also show HybridOnPrem, so compare the tenant with From.
    if any(k.lower().endswith("fromentityheader") and "hybridonprem" in str(v).lower()
           for k, v in msg.items()):
        findings.append(f"HybridOnPrem relay via tenant '{msg.get('X-OriginatorOrg', 'unknown')}' "
                        f"- check it really belongs to {from_dom}")

    print(f"From        : {display} <{from_addr}>")
    print(f"Return-Path : {rp_dom}")
    print(f"DKIM d=     : {', '.join(dkim_domains) or 'none'}")
    print(f"Verdicts    : {verdicts}")
    print("\nFindings:")
    for f in findings or ["None - still read the body and links"]:
        print(f"  [!] {f}")

if __name__ == "__main__":
    main(sys.argv[1])
```

Connect this to your phishing-report mailbox automation so the findings appear as a comment on the ticket. The rule I give analysts: **a brand display name plus any alignment finding is malicious until proven otherwise**, whatever the DMARC verdict says.

## Blocking and Hardening: What I'd Change This Week

All of the following uses Exchange Online PowerShell (`Connect-ExchangeOnline`). Test in report-only or a pilot scope before you enforce.

### 1. Turn on impersonation protection for the brands your users trust

Defender's anti-phishing policy can protect external domains you care about, not only your own. Add the vendors, banks, and travel providers your workforce actually uses:

```powershell
Set-AntiPhishPolicy -Identity "Office365 AntiPhish Default" `
    -EnableTargetedDomainsProtection $true `
    -TargetedDomainsToProtect @{Add = "github.com","cisco.com","ubs.com","hilton.com","aa.com","accenture.com"} `
    -TargetedDomainProtectionAction Quarantine `
    -EnableMailboxIntelligenceProtection $true `
    -EnableSpoofIntelligence $true `
    -HonorDmarcPolicy $true
```

Domain impersonation protection catches lookalike domains. It won't catch every display-name trick, which is why the next control exists.

### 2. Transport rule: brand display name from outside the brand

This is a blunt control for brand names on unaffiliated domains. It works on the raw `From` header, so it sees the display name. It would not have stopped SoftSeal, because the exception list lets through the exact brand domains that campaign forged:

```powershell
New-TransportRule -Name "Brand display name from unaffiliated sender" `
    -FromScope NotInOrganization `
    -HeaderMatchesMessageHeader "From" `
    -HeaderMatchesPatterns '(?i)"?[^"<]*(github|cisco|accenture|hilton|american airlines|\bubs\b)[^"<]*"?\s*<' `
    -ExceptIfSenderDomainIs "github.com","cisco.com","accenture.com","hilton.com","aa.com","ubs.com" `
    -SetSCL 6 `
    -PrependSubject "[External Brand Check] " `
    -Mode AuditAndNotify
```

Run it in `AuditAndNotify` for a few days. Review the message trace hits and widen the `ExceptIfSenderDomainIs` list with legitimate subdomains and vendor senders (marketing platforms send on behalf of brands constantly). Then switch to `-Mode Enforce`. Exchange transport rule regex is a .NET subset, so validate your patterns against real headers before you trust them.

### 3. Close unauthenticated inbound paths you don't use

Microsoft added an org-level control to reject Direct Send traffic, meaning unauthenticated mail that arrives as if from your own accepted domains. Even if it turns out SoftSeal didn't use this path, it's a well-known spoofing vector and most tenants don't need it:

```powershell
# Inventory first: printers, scanners, and line-of-business apps often rely on Direct Send
Set-OrganizationConfig -RejectDirectSend $true
Get-OrganizationConfig | Select-Object RejectDirectSend
```

Move any legitimate devices to authenticated SMTP or a partner connector before you flip this.

### 4. Fix your own outbound posture

If your brand is one of the next 100, your DMARC record decides how much cover attackers get. Check it:

```bash
dig +short TXT _dmarc.yourdomain.com
dig +short TXT yourdomain.com | grep -i spf
```

What you want to see:

- `p=reject` (or at minimum `p=quarantine` with a plan to reach `reject`).
- `rua=` reporting configured, **and someone actually reading the aggregate reports**. Sudden volume from Microsoft IP space that you don't recognize is your early warning.
- An SPF record that doesn't use `include:spf.protection.outlook.com` as a catch-all justification. That include authorizes Microsoft's shared infrastructure. Alignment and DKIM are what tie the mail back to *your* tenant, so make sure DKIM signing with your custom domain is enabled in Exchange Online.

## Incident Response: Purge and Contain

Once your hunting queries have produced a list of indicators (sender addresses, subjects, envelope domains), remove the messages from mailboxes:

```powershell
Connect-IPPSSession -EnableSearchOnlySession   # needs ExchangeOnlineManagement 3.9.0 or later

$query = '(From:"github-security@example-bad.onmicrosoft.com" OR Subject:"Action required: verify your GitHub session") AND Received>=2026-10-01'

New-ComplianceSearch -Name "SoftSeal-Purge-01" -ExchangeLocation All -ContentMatchQuery $query
Start-ComplianceSearch -Identity "SoftSeal-Purge-01"

# Review the results before purging
Get-ComplianceSearch -Identity "SoftSeal-Purge-01" | Format-List Items, Size, Status

New-ComplianceSearchAction -SearchName "SoftSeal-Purge-01" -Purge -PurgeType SoftDelete
```

The sender and subject above are placeholders. Use your own indicators. I default to `SoftDelete` so there's a recovery path if the query was too broad, and I move to `HardDelete` only after review.

For every user identified in Query 4:

1. Revoke sessions and refresh tokens.
2. Force a password reset and re-register MFA if credentials may have been entered.
3. Review sign-in logs for new devices, new locations, or inbox rules created after the click.
4. Check for OAuth consent grants made in the same window. Brand-themed lures (GitHub especially) often lead to app-consent phishing instead of a password page.

## Key Takeaways

- **Authentication is not attribution.** SPF, DKIM, and DMARC tell you who authorized a message, not who it claims to be in the display name. SoftSeal went further: it got Microsoft's own infrastructure to vouch for the brand's real domain, so even the authenticated domain was false.
- **Hunt on contradictions.** A brand display name with an unaffiliated or default-tenant domain is a strong signal, whatever the auth verdict says.
- **Layer your controls.** Use impersonation protection, display-name transport rules, and closed unauthenticated inbound paths. Each one catches something the others miss.
- **Measure exposure through clicks.** Run your containment workflow against `UrlClickEvents`, not against delivery counts.
- **Protect your own brand.** Enforce DMARC at `reject`, sign with your own DKIM keys, and read your aggregate reports.
- **Verify the specifics.** Check Guardio's research and Microsoft's guidance for the exact abuse mechanism and any remediation status, and update your detections as those details firm up.

Campaigns like SoftSeal will keep happening because they're cheap and they work: borrowing trust costs attackers far less than earning it. Your detection logic should assume that a passing authentication result can still come from an attacker.

## Sources

- [Microsoft 365 Flaw Let Attackers Spoof Over 100 Brands and Bypass Email Authentication](https://thehackernews.com/2026/12/microsoft-365-flaw-let-attackers-spoof.html) (2026-12-14)
