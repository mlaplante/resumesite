---
title: "Ivanti Credential Abuse and Storm-3429: Audit Entra ID Service Principals"
date: 2026-12-22
category: "thought-leadership"
tags: ["entra-id", "incident-response", "threat-hunting", "identity-security", "kql", "ivanti"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Microsoft disclosed details of a campaign it tracks as Storm-3429. Per the report, it targeted Ivanti's service principals and application..."
---

Microsoft disclosed details of a campaign it tracks as **Storm-3429**. Per the report, it targeted Ivanti's service principals and application integrations created under Entra ID tenants, with the first confirmed sign-in on December 18, 2026. Microsoft describes it as involving unauthorized access and use of application credentials, and the headline characterizes it as suspected AI-assisted.

The summary I have is truncated, so I won't speculate about which Ivanti products are affected, what data was accessed, or what the indicators are. **Read the Microsoft and Ivanti advisories for scope, affected products, IOCs, and vendor-recommended remediation.**

The defensive lesson doesn't depend on those details, though. Whenever an attacker abuses application credentials, the questions are the same:

1. Which third-party apps have standing access to my tenant?
2. What can they do, and with what credentials?
3. Can I prove those credentials haven't been used from somewhere unexpected?

Below is a practical playbook for answering all three.

## Why service principals are a blind spot

Service principals don't have MFA prompts or a user to notice a weird login. They authenticate with a client secret or certificate, often a secret created years ago by someone who has since left. The credential tends to live in a config file, a vault, or a vendor's SaaS backend.

If an attacker gets that credential, they authenticate as the app and inherit its permissions. That's often broad (`Directory.Read.All`, `Mail.Read`, `Sites.ReadWrite.All`) and consented once by an admin, then forgotten.

## Step 1: Inventory every Ivanti-related app

Start with the Microsoft Graph PowerShell SDK. Connect with the least privilege you need for read-only review:

```powershell
Connect-MgGraph -Scopes "Application.Read.All","Directory.Read.All","AuditLog.Read.All"

# Find Ivanti-related service principals (adjust the match for your naming)
$sps = Get-MgServicePrincipal -All |
  Where-Object {
    $_.DisplayName -match 'ivanti|neurons|ems' -or
    $_.PublisherName -match 'ivanti'
  }

$sps | Select-Object DisplayName, AppId, Id, AccountEnabled, PublisherName |
  Format-Table -AutoSize
```

Name matching is a starting point, not a guarantee. Integrations may have been registered with custom names, so also check which apps your Ivanti admins say they've configured and compare against the vendor advisory's list of affected integrations.

Then enumerate credentials on both the app registration and the service principal, since either can hold secrets:

```powershell
$report = foreach ($sp in $sps) {
  $app = Get-MgApplication -Filter "appId eq '$($sp.AppId)'" -ErrorAction SilentlyContinue
  $spCreds = Get-MgServicePrincipal -ServicePrincipalId $sp.Id -Property Id,PasswordCredentials,KeyCredentials

  foreach ($pw in @($app.PasswordCredentials; $spCreds.PasswordCredentials) | Where-Object KeyId) {
    [pscustomobject]@{
      App        = $sp.DisplayName
      AppId      = $sp.AppId
      Type       = 'Secret'
      KeyId      = $pw.KeyId
      Hint       = $pw.Hint
      Start      = $pw.StartDateTime
      End        = $pw.EndDateTime
    }
  }
  foreach ($kc in @($app.KeyCredentials; $spCreds.KeyCredentials) | Where-Object KeyId) {
    [pscustomobject]@{
      App   = $sp.DisplayName
      AppId = $sp.AppId
      Type  = 'Certificate'
      KeyId = $kc.KeyId
      Hint  = $kc.DisplayName
      Start = $kc.StartDateTime
      End   = $kc.EndDateTime
    }
  }
}

$report | Sort-Object Start -Descending | Format-Table -AutoSize
```

Flag anything that is:

- **Created on or after December 17, 2026** and not tied to a change ticket
- **Long-lived** (multi-year secrets)
- **Unexpected in count** (an app with three secrets when you documented one)

## Step 2: Review permissions

Credentials matter because of what they unlock. Pull application permissions (app roles) and delegated grants:

```powershell
foreach ($sp in $sps) {
  Write-Host "== $($sp.DisplayName) ==" -ForegroundColor Cyan

  # Application permissions granted to this SP
  Get-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $sp.Id -All |
    Select-Object ResourceDisplayName, AppRoleId, CreatedDateTime

  # Delegated grants
  Get-MgServicePrincipalOauth2PermissionGrant -ServicePrincipalId $sp.Id -All |
    Select-Object ConsentType, Scope
}
```

`AppRoleId` is a GUID, so resolve it against the resource's `AppRoles` to get readable names. Pay attention to tenant-wide consent (`ConsentType = AllPrincipals`) and anything in the mail, files, directory-write, or role-management families. If a permission can't be justified by what the integration does, remove it now and re-add only if something breaks.

Also check **owners**, since anyone who owns the app or service principal can add credentials:

```powershell
foreach ($sp in $sps) {
  Get-MgServicePrincipalOwner -ServicePrincipalId $sp.Id |
    Select-Object @{n='SP';e={$sp.DisplayName}}, Id
}
```

## Step 3: Hunt for abuse

Send Entra audit and sign-in logs to Log Analytics or Sentinel. Service principal sign-ins are in a separate table from user sign-ins and require the right diagnostic setting (`ServicePrincipalSignInLogs`). Confirm it's enabled, because otherwise you're hunting blind.

**Credential and permission changes since the reported start date:**

```kusto
AuditLogs
| where TimeGenerated >= datetime(2026-12-17)
| where OperationName in (
    "Add service principal credentials",
    "Update application – Certificates and secrets management ",
    "Add app role assignment to service principal",
    "Add delegated permission grant",
    "Consent to application",
    "Add owner to service principal",
    "Add owner to application")
| extend Actor = coalesce(
    tostring(InitiatedBy.user.userPrincipalName),
    tostring(InitiatedBy.app.displayName))
| extend Target = tostring(TargetResources[0].displayName)
| project TimeGenerated, OperationName, Actor, Target, Result, CorrelationId
| order by TimeGenerated desc
```

Exact `OperationName` strings vary slightly (note the trailing space on one of them), so validate against your own data.

**New source IPs for Ivanti-related service principals:**

```kusto
let lookback = 30d;
let huntStart = datetime(2026-12-17);   // Microsoft's suggested start for this campaign
let ivantiApps = dynamic(["<appId-1>", "<appId-2>"]);
let baseline =
  AADServicePrincipalSignInLogs
  | where TimeGenerated between ((huntStart - lookback) .. huntStart)
  | where AppId in (ivantiApps)
  | distinct AppId, IPAddress;
AADServicePrincipalSignInLogs
| where TimeGenerated >= huntStart
| where AppId in (ivantiApps)
| where ResultType == "0"
| join kind=leftanti baseline on AppId, IPAddress
| summarize Count = count(), FirstSeen = min(TimeGenerated),
            Resources = make_set(ResourceDisplayName)
    by ServicePrincipalName, AppId, IPAddress, Location
| order by Count desc
```

Replace the app ID placeholders with the IDs from your inventory. If the vendor publishes egress IP ranges for its integrations, compare against those directly. Don't assume a new IP is malicious, but you should be able to explain every one.

**Sign-ins followed quickly by credential changes** is a classic persistence pattern. Join sign-ins and audit events on the service principal ID within a short window and review anything that appears.

## Step 4: Rotate secrets safely

Rotate in the right order so you don't break the integration or leave the old secret alive:

1. Check the Ivanti advisory for any vendor-specific rotation steps.
2. Create the new credential.
3. Update the integration on the Ivanti side.
4. Verify successful sign-ins with the new credential.
5. Delete the old one.

```powershell
$appObjectId = "<application object id>"   # not the AppId

$new = Add-MgApplicationPassword -ApplicationId $appObjectId -PasswordCredential @{
  displayName = "rotated-$(Get-Date -Format yyyyMMdd)"
  endDateTime = (Get-Date).AddMonths(6)
}

# Hand $new.SecretText to your vault or the vendor config.
# It is shown once; don't write it to disk or logs.

# After verifying the integration works:
Remove-MgApplicationPassword -ApplicationId $appObjectId -KeyId "<old key id>"
```

If you suspect compromise rather than doing hygiene, remove the old secret immediately and accept the short outage. Also remove any credentials you can't attribute to a legitimate change, and check whether additional credentials were added to related apps.

Keep lifetimes short. Prefer certificates or federated credentials over client secrets where the vendor supports them.

## Step 5: Harden going forward

- **Conditional Access for workload identities** can restrict service principals to known IP ranges. It requires Entra Workload ID licensing, so confirm that applies to you.
- **Alert on credential changes** with the audit query above as a scheduled analytics rule, routed to someone who will act.
- **Require admin consent workflows** and review existing tenant-wide grants quarterly.
- **Assign owners** to every enterprise app, and remove stale ones.
- **Delete unused integrations.** A dormant service principal with valid credentials is attack surface that provides no value.

## Takeaways

- Treat the Microsoft and Ivanti advisories as the source of truth for scope and IOCs.
- Inventory Ivanti-related apps, credentials, permissions, and owners today.
- Hunt from at least December 17, 2026 forward, but include a baseline window so "new" has meaning.
- Rotate in a way that proves the new credential works before removing the old one, and shorten lifetimes.
- Make credential changes on service principals a high-signal alert permanently, not just for this incident.

Whether or not you run Ivanti, this audit is worth doing. Most tenants have third-party service principals nobody has looked at in a long time, and attackers have noticed.

## Sources

- [Microsoft Links Ivanti Credential Abuse to Suspected AI-Assisted Storm-3429 Campaign](https://thehackernews.com/2026/12/microsoft-links-ivanti-credential-abuse.html) (2026-12-22)
