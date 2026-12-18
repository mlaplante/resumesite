---
title: "ServiceNow Sandbox Escape Under Active Attack: Find, Patch, and Hunt"
date: 2026-12-18
category: "thought-leadership"
tags: ["servicenow", "vulnerability-management", "incident-response", "threat-hunting", "saas-security"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "In most of the enterprises I've worked with, ServiceNow is not just a ticketing system. It holds the CMDB, the integration credentials, the HR cases,..."
---

In most of the enterprises I've worked with, ServiceNow is not just a ticketing system. It holds the CMDB, the integration credentials, the HR cases, the change approvals, and MID servers sitting inside the network with discovery credentials. When a ServiceNow vulnerability is described as "unauthenticated code execution" and "exploited in attacks," I don't put it in the normal patch queue. I treat it as a possible incident.

ServiceNow has shipped updates for three security flaws in the ServiceNow AI Platform. The critical one is **CVE-2026-138442** (CVSS 9.3), a sandbox escape that could let an **unauthenticated** user bypass script sandbox restrictions and execute arbitrary code on an affected instance. Reporting indicates it is being exploited in the wild.

This post covers what I'd do this week: confirm exposure, get patched, reduce attack surface, and hunt for evidence that someone got in before you closed the door.

## What We Know and What We Don't

Before running anything, separate confirmed facts from assumptions.

| Item | Status |
|---|---|
| CVE identifier | CVE-2026-138442 |
| Severity | CVSS 9.3 (critical) |
| Vulnerability class | Script sandbox escape leading to arbitrary code execution |
| Authentication required | None (unauthenticated) |
| Exploitation | Reported as exploited in attacks |
| Other flaws in the release | Two additional flaws fixed in the same update. **Check the vendor advisory for their details.** |
| Fixed builds / patch versions | **Check the ServiceNow advisory and support knowledge base.** I won't guess at build numbers here. |
| Hosted vs. self-hosted handling | **Check with ServiceNow** whether hosted instances were patched for you and what self-hosted customers must do. |
| Public IOCs | None in the reporting I've seen. Watch the advisory for updates. |

Copy that table into your incident ticket. Fill in the "check" rows from the advisory and your ServiceNow account team, then run everything below against your actual instance list.

## Why a Sandbox Escape Here Is So Dangerous

ServiceNow runs a large amount of customer-written server-side JavaScript: business rules, script includes, scripted REST APIs, UI pages, scheduled jobs. The script sandbox is the boundary that stops scripts from reaching things they shouldn't, especially in contexts that unauthenticated or low-privilege users can trigger.

If an unauthenticated attacker can escape that sandbox, there is a credible path to:

- **Reading anything in the instance.** That includes credential records, OAuth tokens, connection aliases, and HR or security incident data.
- **Persisting through platform features.** An attacker can create a scheduled job, business rule, or scripted REST endpoint that looks like normal admin work.
- **Pivoting on-prem through MID servers.** The instance queues work for MID servers inside your network. If an attacker controls the instance, those MID servers become a potential foothold into your environment.
- **Abusing integrations.** Credentials for AD, cloud accounts, ITSM-to-SIEM connectors, and similar systems often live in ServiceNow.

So "patched" is not the same as "done." You need to decide whether anything happened before the patch.

## Step 1: Inventory Every Instance

Organizations almost always undercount their instances. Look for:

- Production (`yourco.service-now.com`)
- Sub-production: dev, test, UAT, staging. These are often cloned from production, so they **contain production data and credentials**.
- Instances owned by acquired companies or individual business units
- Self-hosted deployments, if you have any
- Personal developer instances where engineers may have pasted real integration credentials

Pull the list from your ServiceNow account team, SSO app catalog, DNS, and finance (who's paying for licenses). Then check that each one is actually reachable:

```bash
#!/usr/bin/env bash
# instances.txt: one instance hostname per line
while read -r host; do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "https://${host}/")
  echo "${host},${code}"
done < instances.txt | tee instance_reachability.csv
```

Anything that answers from the internet is in scope. Sub-production instances count too.

## Step 2: Confirm the Build You're Running

Get the build or patch level of each instance and compare it to the fixed versions in the advisory. In the UI, go to **System Diagnostics → Stats** or check the build info on the instance. To check many instances at once, use the Table API with an admin service account:

```python
#!/usr/bin/env python3
"""Pull build-related system properties from each ServiceNow instance."""
import csv
import os
import requests

USER = os.environ["SN_USER"]
PASS = os.environ["SN_PASS"]

def build_info(instance: str) -> dict:
    url = f"https://{instance}/api/now/table/sys_properties"
    params = {
        # Property names vary by release; this grabs the build-related ones.
        "sysparm_query": "nameSTARTSWITHglide.build^ORnameSTARTSWITHglide.war",
        "sysparm_fields": "name,value",
        "sysparm_limit": "20",
    }
    r = requests.get(url, auth=(USER, PASS), params=params,
                     headers={"Accept": "application/json"}, timeout=30)
    r.raise_for_status()
    return {row["name"]: row["value"] for row in r.json()["result"]}

with open("instances.txt") as f, open("build_report.csv", "w", newline="") as out:
    w = csv.writer(out)
    w.writerow(["instance", "property", "value"])
    for inst in (line.strip() for line in f if line.strip()):
        try:
            for k, v in build_info(inst).items():
                w.writerow([inst, k, v])
        except Exception as e:
            w.writerow([inst, "ERROR", str(e)])
```

Property names differ between releases, so look at the output once by hand before you automate any pass/fail logic. The goal is a single spreadsheet showing each instance, its current build, the fixed build, and the owner.

## Step 3: Patch, Then Shrink the Attack Surface

### Patch first

Request or schedule the fixed build through the normal ServiceNow upgrade or patch process. Ask the vendor to expedite if needed, and get written confirmation of when each instance was updated. For an actively exploited unauthenticated bug, treat production and production clones as emergency changes. Don't wait for the next maintenance window.

### Reduce exposure while you wait (and afterward)

Interim hardening doesn't replace the patch, but it reduces how many paths reach unauthenticated script contexts.

**1. Restrict network access where your use case allows it.** If your instance only serves employees on corporate networks or VPN, use ServiceNow's IP address access controls to limit who can reach it. Be careful with customer- or partner-facing portals, and test in sub-production before you lock yourself out.

**2. Audit what's publicly accessible.** The `sys_public` table controls which pages are reachable without a login. Pull it and question every entry:

```bash
curl -s -u "$SN_USER:$SN_PASS" \
  -H "Accept: application/json" \
  "https://${INSTANCE}/api/now/table/sys_public?sysparm_query=active=true&sysparm_fields=page,active,sys_updated_on,sys_updated_by" \
  | jq -r '.result[] | [.page, .sys_updated_on, .sys_updated_by] | @tsv'
```

**3. Find scripted REST endpoints that don't require authentication.** Each one is an unauthenticated entry point into server-side script:

```bash
curl -s -u "$SN_USER:$SN_PASS" \
  -H "Accept: application/json" \
  "https://${INSTANCE}/api/now/table/sys_ws_operation?sysparm_query=requires_authentication=false^active=true&sysparm_fields=name,http_method,operation_uri,sys_updated_on,sys_updated_by" \
  | jq .
```

Every result needs an owner and a business reason. If nobody claims it, disable it.

**4. Put a WAF or rate limiting in front if your architecture supports it.** We don't have public exploit details, so I wouldn't rely on custom signatures. Anomaly-based rules for bursts of unauthenticated requests to script-heavy endpoints are still useful.

## Step 4: Hunt for Pre-Patch Compromise

Before you start, keep one problem in mind: **if an attacker had code execution, they may have been able to tamper with in-instance logs.** Use logs you've already exported to your SIEM as the authoritative source wherever you have them. Treat in-instance tables as supporting evidence.

Set your hunt window from well before the disclosure up to your confirmed patch time. Exploitation often starts before public disclosure, so I'd go back at least 30 to 60 days if retention allows.

### 4a. Unauthenticated transactions

Transactions from unauthenticated sessions are typically attributed to the `guest` user. Look for guest activity against unusual URLs, script processors, or endpoints you don't recognize:

```bash
curl -s -u "$SN_USER:$SN_PASS" -H "Accept: application/json" \
  "https://${INSTANCE}/api/now/table/syslog_transaction?sysparm_query=sys_created_by=guest^sys_created_on>=javascript:gs.daysAgoStart(30)^ORDERBYDESCsys_created_on&sysparm_limit=5000&sysparm_fields=sys_created_on,url,type,response_time" \
  > guest_transactions.json

# Summarize by URL path (strip query strings) and look at the long tail
jq -r '.result[].url' guest_transactions.json \
  | sed 's/?.*//' | sort | uniq -c | sort -rn | tail -50
```

Transaction log tables are large, and field names can differ between releases. Check the table's dictionary and filter tightly. The long tail matters most here: rare endpoints hit by unauthenticated users deserve a closer look.

### 4b. New or modified server-side code

The most likely persistence method is new platform code that blends in with normal admin changes. This script pulls recent changes across the script-bearing tables and flags patterns worth reviewing:

```python
#!/usr/bin/env python3
"""Hunt recently created/updated server-side script artifacts in ServiceNow."""
import json
import os
import re
import requests

INSTANCE = os.environ["SN_INSTANCE"]
AUTH = (os.environ["SN_USER"], os.environ["SN_PASS"])
DAYS = int(os.environ.get("HUNT_DAYS", "45"))

# table -> field holding script content
TABLES = {
    "sys_script": "script",               # business rules
    "sys_script_include": "script",       # script includes
    "sys_ws_operation": "operation_script",  # scripted REST resources
    "sysauto_script": "script",           # scheduled script executions
    "sys_ui_page": "processing_script",   # UI pages (also review html/client script)
    "sys_processor": "script",            # processors
    "sys_script_fix": "script",           # fix scripts
}

# Patterns worth a human look -- not proof of compromise.
SUSPICIOUS = [
    r"Packages\.",                # Java package access attempts
    r"RESTMessageV2|SOAPMessageV2|GlideHTTPRequest",  # outbound calls
    r"ecc_queue",                 # MID server tasking
    r"discovery_credentials|sys_auth_profile|oauth_credential|getDecryptedValue",
    r"sys_user_has_role",         # role grants from script
    r"eval\s*\(|GlideEvaluator",  # dynamic code
    r"atob\(|base64|fromCharCode",  # obfuscation
]

def fetch(table, field):
    q = (f"sys_updated_on>=javascript:gs.daysAgoStart({DAYS})"
         "^ORDERBYDESCsys_updated_on")
    r = requests.get(
        f"https://{INSTANCE}/api/now/table/{table}",
        auth=AUTH,
        headers={"Accept": "application/json"},
        params={
            "sysparm_query": q,
            "sysparm_fields": f"sys_id,name,sys_created_on,sys_created_by,"
                              f"sys_updated_on,sys_updated_by,active,{field}",
            "sysparm_limit": "2000",
        },
        timeout=60,
    )
    r.raise_for_status()
    return r.json()["result"]

findings = []
for table, field in TABLES.items():
    try:
        rows = fetch(table, field)
    except requests.HTTPError as e:
        print(f"[!] {table}: {e}")
        continue
    for row in rows:
        body = row.get(field) or ""
        hits = [p for p in SUSPICIOUS if re.search(p, body, re.IGNORECASE)]
        odd_author = row.get("sys_created_by") in ("guest", "system", "")
        if hits or odd_author:
            findings.append({
                "table": table,
                "sys_id": row["sys_id"],
                "name": row.get("name"),
                "created": f'{row.get("sys_created_on")} by {row.get("sys_created_by")}',
                "updated": f'{row.get("sys_updated_on")} by {row.get("sys_updated_by")}',
                "active": row.get("active"),
                "patterns": hits,
            })

print(json.dumps(findings, indent=2))
print(f"\n{len(findings)} artifacts flagged for review across {len(TABLES)} tables")
```

Some notes from running hunts like this:

- **Expect a lot of noise.** Legitimate integrations use `RESTMessageV2` constantly. The value comes from comparing results against your update sets and change records. If an artifact has no matching change ticket, investigate it.
- **`system` as an author isn't automatically bad.** Plugins and upgrades write as `system`. It is still worth checking timestamps that don't line up with known upgrades.
- **Compare against `sys_update_xml` and `sys_update_version`.** Legitimate development usually leaves update set records. Code that appears directly in production without a corresponding update set is a red flag.

### 4c. Privilege and identity changes

Look for new users and new elevated role grants in the window:

```bash
# New admin / security_admin role grants
curl -s -u "$SN_USER:$SN_PASS" -H "Accept: application/json" \
  "https://${INSTANCE}/api/now/table/sys_user_has_role?sysparm_query=sys_created_on>=javascript:gs.daysAgoStart(45)^role.nameINadmin,security_admin,impersonator&sysparm_display_value=true&sysparm_fields=user,role,sys_created_on,sys_created_by,granted_by" \
  | jq -r '.result[] | [.sys_created_on, .user, .role, .sys_created_by] | @tsv'

# Recently created local accounts (bypassing SSO is a classic persistence trick)
curl -s -u "$SN_USER:$SN_PASS" -H "Accept: application/json" \
  "https://${INSTANCE}/api/now/table/sys_user?sysparm_query=sys_created_on>=javascript:gs.daysAgoStart(45)&sysparm_fields=user_name,email,sys_created_on,sys_created_by,web_service_access_only,internal_integration_user" \
  | jq .
```

Pay extra attention to new users flagged as web-service-only or integration users, since they don't show up in normal interactive login reviews. Also look for any new `impersonator` grants.

### 4d. MID server tasking

This is where an instance compromise could reach into your network. Review the ECC queue for outbound work in the hunt window that doesn't match scheduled discovery or orchestration:

```bash
curl -s -u "$SN_USER:$SN_PASS" -H "Accept: application/json" \
  "https://${INSTANCE}/api/now/table/ecc_queue?sysparm_query=queue=output^sys_created_on>=javascript:gs.daysAgoStart(30)&sysparm_fields=topic,name,agent,source,sys_created_on,sys_created_by&sysparm_limit=10000" \
  > ecc_output.json

jq -r '.result[] | [.topic, .agent, .sys_created_by] | @tsv' ecc_output.json \
  | sort | uniq -c | sort -rn
```

Get a baseline of normal topics and creators, then investigate the outliers. ECC queue records age out, so pull this early. On the MID server hosts, review process creation (Sysmon Event ID 1 or EDR telemetry) for child processes of the MID server service that don't match normal probe activity.

### 4e. Credential access and outbound data

Check the instance's outbound HTTP logs, if you capture them, for destinations that aren't known integration endpoints. If you route ServiceNow egress through a proxy for MID or outbound REST, look for new domains there too. Also review access to credential tables in whatever audit data you have.

## Step 5: Decide the Blast Radius and Rotate

If your hunt finds anything unexplained, or if you can't rule out compromise because log retention is too short, assume the secrets in the instance are exposed:

1. **Integration credentials:** basic auth profiles, OAuth client secrets, API keys used by outbound REST messages
2. **Discovery and orchestration credentials:** service accounts used against Windows, Linux, network devices, and cloud accounts. These are often highly privileged.
3. **MID server service accounts and hosts:** rebuild the hosts if you find suspicious process activity
4. **Inbound integration users:** rotate passwords and tokens for accounts that external systems use to call ServiceNow
5. **Downstream review:** check authentication logs in the systems those credentials unlock, starting from the earliest suspicious ServiceNow activity

Order the work by privilege. In most organizations, rotating the discovery service account matters more than rotating the Slack webhook.

## Step 6: Make the Next One Easier

Many teams can't answer the hunt questions above because ServiceNow logs never leave ServiceNow. Fix that once the urgent work is done:

- **Stream transaction, audit, and system logs to your SIEM** so you have a tamper-resistant copy with retention you control.
- **Write standing detections** for guest access to rare endpoints, new admin grants, new unauthenticated scripted REST operations, and production code changes without an update set.
- **Treat `sys_public` and unauthenticated REST operations as change-controlled.** Changes should need security review.
- **Keep the instance inventory current.** It should be a live list with owners, not something you rebuild during an incident.

A simple example SIEM detection (Splunk-style; adjust field names to your ingestion):

```spl
index=servicenow sourcetype=servicenow:transaction user="guest"
| rex field=url "^(?<path>[^?]+)"
| stats count dc(src_ip) as sources earliest(_time) as first_seen by path
| where count < 20
| sort first_seen
```

This finds rare paths hit by unauthenticated users, which is the same long-tail analysis as above, run continuously.

## The Checklist

- [ ] Every ServiceNow instance inventoried, including sub-production clones and business-unit instances
- [ ] Build level recorded per instance and compared against the **fixed versions in the vendor advisory**
- [ ] Patch applied or confirmed by ServiceNow, with timestamps, for every in-scope instance
- [ ] Details of the other two flaws in this release reviewed from the advisory
- [ ] `sys_public` entries and unauthenticated scripted REST operations reviewed and minimized
- [ ] IP access restrictions applied where the business model allows
- [ ] Guest transaction hunt completed for the full window
- [ ] Script artifact hunt completed and reconciled against update sets and change records
- [ ] New users and role grants reviewed
- [ ] ECC queue and MID server host activity reviewed
- [ ] Credential rotation decision made and documented
- [ ] Log export and standing detections scheduled as follow-up work

## Final Thought

SaaS platforms like ServiceNow tend to fall into a gap in ownership. The vendor runs the infrastructure, IT owns the configuration, and security assumes someone else has it covered. An unauthenticated sandbox escape under active exploitation exposes that gap quickly.

Patch today. Then do the hunt properly, because if the attacker got in before you patched, the patch doesn't remove them. If you find something interesting in your hunt, or the advisory adds details that change this guidance, I'd like to hear about it.

## Sources

- [Critical ServiceNow AI Platform Bug Exploited in Attacks Allows Unauthenticated Code Execution](https://thehackernews.com/2026/12/critical-servicenow-ai-platform-bug.html) (2026-12-18)
