---
title: "TeamCity Build Agent Hijacking: Find Exposure, Patch, and Hunt Rogue Agents"
date: 2026-12-05
category: "thought-leadership"
tags: ["ci-cd-security", "teamcity", "incident-response", "supply-chain", "threat-hunting"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Attacks on CI/CD servers follow a familiar pattern. A critical bug lands in a build server, someone finds the internet-facing instances within days,..."
---

Attacks on CI/CD servers follow a familiar pattern. A critical bug lands in a build server, someone finds the internet-facing instances within days, and the security team learns how many TeamCity servers exist that nobody told them about.

The latest case is **CVE-2026-136858**, a critical vulnerability in **JetBrains TeamCity On-Premises**. Public reporting says attackers are actively exploiting it to **hijack build agents**. That is the detail that should change your plans. Build agents are where source code, signing keys, cloud credentials, and deployment tokens all meet. An attacker who controls a build agent has a foothold in your software supply chain.

This post walks through the work in order:

1. **Find** every TeamCity server you own, especially the exposed ones.
2. **Patch**, or isolate first if you can't patch immediately.
3. **Hunt** for rogue or tampered agents and the activity around them.
4. **Contain and rebuild** if you find something.

## What We Know and What We Don't

Here is what has been reported:

- **CVE-2026-136858** is a **critical** vulnerability in **TeamCity On-Premises**.
- It is **being exploited in the wild**.
- Attackers are using it to **hijack build agents**.

Here is what I'm deliberately not going to guess at:

- **Affected and fixed version numbers.** Get these from the JetBrains security advisory.
- **The CVSS score and the root-cause mechanics.** Read the advisory and JetBrains' security bulletin.
- **Whether a security patch plugin is available for older versions.** JetBrains has offered these for some past critical TeamCity issues. Confirm whether one exists for this CVE before you plan around it.
- **Attribution.** Nothing reliable has been published, and IOCs from vendor or government sources should outrank anything else you read.

The playbook below works regardless of the exact exploit path. It assumes that an attacker with this kind of access could have touched agents, users, tokens, and build configurations, and it checks all of them.

## Why Build Agent Hijacking Is a Big Deal

In TeamCity, the **server** orchestrates and the **agents** do the work. Agents check out code, resolve dependencies, run build scripts, and often hold or receive:

- VCS credentials (SSH keys, tokens)
- Cloud credentials (instance roles, injected secrets)
- Artifact repository credentials (npm, Maven, PyPI, container registries)
- Code-signing material
- Deployment credentials for production

An attacker who can influence agents can usually do one or more of the following:

- **Register a rogue agent** that receives build jobs, along with their secrets and source code.
- **Run arbitrary commands on legitimate agents** by modifying build steps or triggering builds.
- **Tamper with artifacts** that you then sign and ship. This is the supply-chain scenario that should worry you most.
- **Move laterally** from the agent host into the networks it can reach, which for deployment agents is often production.

So "we patched it" is not enough to close this out. You also need to confirm that nothing changed while you were exposed.

## Step 1: Find Every TeamCity Server You Own

### External exposure

Start with what the internet can see. Internet scanning services index TeamCity login pages. Search them for your own IP space and domains with queries like:

```text
http.title:"TeamCity" org:"Your Org Name"
http.title:"Log in to TeamCity" net:203.0.113.0/24
```

Exact query syntax varies by platform. Scope by your ASN, netblocks, and certificate subject names, not only by org name. Many TeamCity servers sit on cloud IPs registered to the cloud provider rather than to you.

Certificate transparency logs are another good source. Hostnames like `teamcity.`, `ci.`, `build.`, and `tc.` turn up a lot:

```bash
# Pull CT-logged hostnames for your domain and look for CI-ish names
curl -s "https://crt.sh/?q=%25.example.com&output=json" \
  | jq -r '.[].name_value' \
  | tr '[:upper:]' '[:lower:]' \
  | sort -u \
  | grep -E '(^|\.)(teamcity|tc|ci|build|builds)[0-9-]*\.'
```

### Internal discovery

Internal TeamCity sprawl is common. Teams stand up "temporary" servers that are still running years later. TeamCity listens on **8111** by default, but production setups often sit behind a reverse proxy on 443.

```bash
nmap -p 80,443,8111,8443 --open \
  --script http-title \
  -oA teamcity-sweep 10.0.0.0/8

# Pull out likely TeamCity hits
grep -i "teamcity" teamcity-sweep.nmap
```

Also check your cloud inventory for instances, containers, or images named after TeamCity, such as the `jetbrains/teamcity-server` image:

```bash
# AWS example: EC2 instances with "teamcity" in the Name tag
aws ec2 describe-instances \
  --filters "Name=tag:Name,Values=*teamcity*,*TeamCity*" \
  --query 'Reservations[].Instances[].[InstanceId,PrivateIpAddress,PublicIpAddress,State.Name]' \
  --output table

# Kubernetes: anything running a TeamCity server image
kubectl get pods -A -o json \
  | jq -r '.items[] | select(.spec.containers[].image | test("teamcity-server")) 
           | "\(.metadata.namespace)/\(.metadata.name)"'
```

### Fingerprint the version

The TeamCity login page usually shows the version and build number in the footer. Here's a quick way to collect it across a list of hosts:

```bash
while read -r url; do
  ver=$(curl -sk --max-time 10 "$url/login.html" \
        | grep -oE 'Version[^<]{0,80}' | head -1)
  echo -e "${url}\t${ver:-UNKNOWN}"
done < teamcity-hosts.txt
```

Compare each result against the **affected and fixed versions in the JetBrains advisory**. Treat any host reporting `UNKNOWN` as vulnerable until someone confirms otherwise.

**Prioritize in this order:**
1. Internet-exposed servers running affected versions
2. Internal servers whose agents have deployment or signing access
3. Everything else

## Step 2: Patch, or Isolate First If You Can't

### Patching

Upgrade to the fixed release named in the JetBrains advisory. Before you do:

- **Back up first.** Use TeamCity's built-in backup or the `maintainDB` tool, and snapshot the data directory and database.
- **Preserve evidence** if you suspect compromise. Copy `<TeamCity Home>/logs/` and the data directory *before* the upgrade. Upgrades and restarts can rotate logs you'll need later.
- **Upgrade agents too.** Agents normally auto-update from the server after an upgrade. Verify that every agent comes back on the expected version, and investigate any that don't.

If JetBrains has published a security patch plugin for your version line, it can be a stopgap. A full upgrade is still the goal.

### Isolation (do this now if patching takes more than a few hours)

If a server is exposed and you can't upgrade today, remove its internet exposure:

```nginx
# nginx in front of TeamCity: restrict to VPN / corporate egress ranges
location / {
    allow 10.0.0.0/8;
    allow 198.51.100.0/24;   # corporate egress / VPN
    deny  all;

    proxy_pass         http://127.0.0.1:8111;
    proxy_set_header   Host $host;
    proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_set_header   Upgrade $http_upgrade;
    proxy_set_header   Connection "upgrade";
}
```

Or block it at the cloud security group level:

```bash
# Revoke world access to 443/8111 on the TeamCity server's security group
aws ec2 revoke-security-group-ingress --group-id sg-0123456789abcdef0 \
  --protocol tcp --port 443 --cidr 0.0.0.0/0
aws ec2 revoke-security-group-ingress --group-id sg-0123456789abcdef0 \
  --protocol tcp --port 8111 --cidr 0.0.0.0/0
```

Isolation reduces exposure while you schedule the upgrade. It does not fix anything. If the server was reachable while the vulnerability was being exploited, carry on to the hunt either way.

## Step 3: Hunt for Rogue Agents and Related Activity

This is the most important section. Work from four angles: **agent inventory**, **server-side changes**, **logs**, and **agent hosts themselves**.

### 3a. Inventory every agent, including unauthorized and disconnected ones

The REST API is the fastest way to do this. Create a read-only token for an admin-equivalent account and pull all agents. The default locator hides unauthorized agents, so include them explicitly.

```python
#!/usr/bin/env python3
"""
teamcity_agent_audit.py - enumerate all TeamCity agents and flag anomalies.
Usage: TC_URL=https://teamcity.example.com TC_TOKEN=xxxx python3 teamcity_agent_audit.py
"""
import csv
import ipaddress
import os
import sys

import requests

TC_URL = os.environ["TC_URL"].rstrip("/")
TC_TOKEN = os.environ["TC_TOKEN"]

# Networks your legitimate agents live in - adjust to your environment
EXPECTED_NETS = [ipaddress.ip_network(n) for n in (
    "10.20.0.0/16",     # on-prem build farm
    "10.50.0.0/16",     # cloud agent subnet
)]
# Agent naming convention, if you have one
EXPECTED_NAME_PREFIXES = ("build-", "tc-agent-", "ci-")

session = requests.Session()
session.headers.update({
    "Authorization": f"Bearer {TC_TOKEN}",
    "Accept": "application/json",
})

fields = ("agent(id,name,ip,connected,enabled,authorized,"
          "pool(name),properties(property(name,value)))")
resp = session.get(
    f"{TC_URL}/app/rest/agents",
    params={
        "locator": "authorized:any,connected:any,enabled:any,defaultFilter:false",
        "fields": fields,
    },
    timeout=30,
)
resp.raise_for_status()
agents = resp.json().get("agent", [])


def in_expected_net(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return any(addr in net for net in EXPECTED_NETS)


writer = csv.writer(sys.stdout)
writer.writerow(["id", "name", "ip", "connected", "enabled",
                 "authorized", "pool", "os", "flags"])

for a in agents:
    props = {p["name"]: p.get("value", "")
             for p in a.get("properties", {}).get("property", [])}
    flags = []
    if not in_expected_net(a.get("ip", "")):
        flags.append("UNEXPECTED_IP")
    if not a["name"].startswith(EXPECTED_NAME_PREFIXES):
        flags.append("UNEXPECTED_NAME")
    if a.get("authorized") and not a.get("connected"):
        flags.append("AUTHORIZED_BUT_OFFLINE")

    writer.writerow([
        a["id"], a["name"], a.get("ip", ""),
        a.get("connected"), a.get("enabled"), a.get("authorized"),
        a.get("pool", {}).get("name", ""),
        props.get("teamcity.agent.jvm.os.name", ""),
        ";".join(flags),
    ])
```

Field and locator support can vary slightly across TeamCity versions. If a locator dimension is rejected, check the REST API docs for your release.

**What to look for:**

- **Agents with IPs outside your build networks.** An agent connecting from a residential ISP or an unfamiliar cloud provider is a strong red flag.
- **Names that break your convention**, or names that imitate it with small variations such as `build-07` versus `bui1d-07`.
- **Agents in pools with sensitive projects** (release, signing, deploy) that you can't account for.
- **Recently authorized agents** that nobody on your team remembers approving.

Compare the results against your source of truth: Terraform state, your agent AMI or ASG inventory, cloud agent profiles, or a spreadsheet. Every agent should map to a host you own.

### 3b. Check for server-side changes

Look past the agents themselves. Previous waves of TeamCity exploitation have included attackers creating admin users and access tokens for persistence. Verify that none of that happened here.

```bash
TC=https://teamcity.example.com
AUTH="Authorization: Bearer $TC_TOKEN"

# All users. Review anything unfamiliar, especially with admin roles
curl -s -H "$AUTH" -H "Accept: application/json" \
  "$TC/app/rest/users?fields=user(id,username,name,email,lastLogin,roles(role(roleId,scope)))" \
  | jq -r '.user[] | [.id, .username, (.lastLogin // "never"),
           ([.roles.role[]?.roleId] | join(","))] | @tsv'

# Access tokens per user (check each user, focusing on admins)
curl -s -H "$AUTH" -H "Accept: application/json" \
  "$TC/app/rest/users/username:admin/tokens"
```

Also review:

- **Audit log.** In the UI, go to *Administration → Audit*. Filter for agent authorization changes, user creation, role assignments, token creation, and build configuration edits during your exposure window.
- **Build configurations and templates.** Look for new or modified build steps, particularly command-line or script steps that `curl | sh`, run base64 blobs, or reach out to unfamiliar hosts. If you use versioned settings (Kotlin DSL in VCS), diff the settings repo. That's one of the best arguments for versioned settings.
- **Plugins.** List `<TeamCity Data Directory>/plugins/` and compare against what you intentionally installed. A malicious plugin is a quiet way to keep server-side code execution.
- **Parameters and VCS roots.** Look for new parameters that override tool paths, or VCS roots pointed at unfamiliar repositories.

```bash
# Plugins modified recently (adjust window to your exposure period)
find /data/teamcity_server/datadir/plugins -maxdepth 1 -type f -mtime -30 -ls

# Grep build settings on disk for suspicious patterns
grep -rEn --include='*.xml' \
  '(curl|wget)[^"]*\|[^"]*(sh|bash)|base64 -d|FromBase64String|Invoke-Expression|IEX' \
  /data/teamcity_server/datadir/config/projects/
```

### 3c. Mine the server logs

TeamCity's logs live in `<TeamCity Home>/logs/`. The files I check first are `teamcity-server.log`, `teamcity-activities.log`, `teamcity-auth.log`, and `teamcity-rest.log` if REST logging is enabled. Exact message wording varies by version, so treat these patterns as a starting point and tune them against your own logs:

```bash
cd /opt/teamcity/logs

# Agent registration / authorization events
grep -hiE 'agent.*(regist|authoriz|unauthoriz)' teamcity-server.log* teamcity-activities.log* \
  | sort | less

# User and token lifecycle events
grep -hiE '(user.*(created|added)|token.*(created|generated)|role.*(assign|grant))' \
  teamcity-activities.log* teamcity-auth.log*

# Authentication from unexpected sources
grep -hiE 'login|authenticat' teamcity-auth.log* \
  | grep -vE '10\.20\.|10\.50\.'    # exclude known networks
```

If a reverse proxy sits in front of TeamCity, its access logs are often the best evidence you have. They're independent of the application and harder for an attacker to tamper with. Look for:

- Requests from unfamiliar IPs to authentication, REST (`/app/rest/`), admin, or agent-related endpoints
- Bursts of unusual 200 responses on endpoints that normally require auth
- User agents typical of scripts (`python-requests`, `curl`, `Go-http-client`) hitting admin paths

Example for nginx combined logs:

```bash
awk '$7 ~ /^\/app\/rest\// {print $1, $4, $6, $7, $9}' /var/log/nginx/access.log* \
  | grep -vE '^(10\.|198\.51\.100\.)' \
  | sort | uniq -c | sort -rn | head -50
```

If you ship these logs to a SIEM, here's a starting query (Splunk SPL; adapt for your platform):

```text
index=proxy sourcetype=nginx:access host=teamcity*
  uri_path="/app/rest/*"
  NOT src_ip IN ("10.0.0.0/8", "198.51.100.0/24")
| stats count, values(uri_path) as paths, values(http_user_agent) as uas,
        earliest(_time) as first_seen, latest(_time) as last_seen by src_ip
| sort - count
```

### 3d. Inspect the agent hosts

"Hijacking" can also show up on the agent side. Check each legitimate agent for signs of tampering.

**Verify the agent points where you think it does.** The agent's `conf/buildAgent.properties` controls which server it talks to:

```bash
# Run across your fleet (via SSM, Ansible, etc.)
grep -E '^(serverUrl|name)=' /opt/buildAgent/conf/buildAgent.properties
stat -c '%y %n' /opt/buildAgent/conf/buildAgent.properties
```

A `serverUrl` that doesn't match your server, or a recently modified properties file with no matching change ticket, needs investigation.

Here is an Ansible ad-hoc version for a fleet:

```bash
ansible build_agents -b -m shell -a \
  "grep -E '^serverUrl=' /opt/buildAgent/conf/buildAgent.properties; \
   stat -c '%y' /opt/buildAgent/conf/buildAgent.properties"
```

**Look for persistence and odd child processes.** The agent runs as a Java process, and its children should be your build tools. In EDR telemetry, hunt for the agent's process tree spawning things your builds never run:

```text
# Pseudo-query: adapt to your EDR's schema
parent_process_name in ("java", "java.exe")
AND parent_command_line contains "buildAgent"
AND process_name in ("nc", "ncat", "socat", "ssh", "certutil.exe",
                     "bitsadmin.exe", "mshta.exe", "rundll32.exe")
```

Also check agent hosts for:

- New cron jobs, systemd units, scheduled tasks, or SSH `authorized_keys` entries
- Unexpected outbound connections, especially from agents that should only talk to the TeamCity server, your VCS, and your artifact repositories
- Modified build tooling in the agent's `tools/` or `plugins/` directories

## Step 4: Contain and Rebuild

### Kill rogue agents immediately

Unauthorize and disable any agent you can't account for. The REST API makes this scriptable. Check the endpoint shape for your version, since newer releases also expose structured `authorizedInfo` and `enabledInfo` resources.

```bash
AGENT_ID=42
curl -s -X PUT -H "$AUTH" -H "Content-Type: text/plain" \
  --data "false" "$TC/app/rest/agents/id:$AGENT_ID/authorized"
curl -s -X PUT -H "$AUTH" -H "Content-Type: text/plain" \
  --data "false" "$TC/app/rest/agents/id:$AGENT_ID/enabled"
```

Record the agent's details (name, IP, pool, and the builds it ran) **before** you delete it. You'll need the build history to scope what it saw.

### Scope the blast radius

For each rogue or compromised agent, answer two questions:

1. **Which builds did it run?** Pull the build history:
   ```bash
   curl -s -H "$AUTH" -H "Accept: application/json" \
     "$TC/app/rest/builds?locator=agent:(id:$AGENT_ID),defaultFilter:false,count:1000&fields=build(id,buildTypeId,number,startDate,status)"
   ```
2. **Which secrets did those builds have access to?** Every password parameter, VCS credential, cloud connection, and token injected into those build configurations should be considered exposed.

### Rotate, then rebuild

- **Rotate every secret** in scope. That includes the TeamCity-stored secure parameters, VCS deploy keys, artifact repo tokens, cloud credentials, and signing material. If signing keys were reachable, involve your release team to decide whether revocation is needed.
- **Revoke and reissue TeamCity access tokens**, especially for admin accounts.
- **Rebuild agents from known-good images.** Don't try to clean them in place. Agents should be disposable, and if yours aren't, this is a good reason to fix that.
- **Re-validate recent release artifacts** from affected pipelines. Compare hashes against independently rebuilt artifacts where you can, and check for unexpected dependencies or binaries.
- **If the server itself shows signs of compromise** (unknown admins, malicious plugins, modified configs you can't explain), consider rebuilding the server from a pre-exposure backup and treat this as a full incident.

## Hardening So the Next One Hurts Less

This won't be the last critical CI/CD vulnerability. These changes reduce the impact of the next one:

1. **Never expose the TeamCity UI to the internet.** Put it behind a VPN, a zero-trust access proxy, or at minimum an IP allowlist. If agents in remote locations need to connect, give them a narrowly scoped path rather than opening the whole UI.
2. **Require manual agent authorization** for anything that isn't a managed cloud agent profile, and alert on authorization events.
3. **Segment agent pools by trust level.** Release, signing, and deploy builds should run on dedicated pools with tight project assignments. A generic PR-build agent should never receive production deploy secrets.
4. **Use short-lived credentials.** OIDC-based federation to your cloud provider beats long-lived keys stored in parameters. A stolen token that expires in 15 minutes is a much smaller problem.
5. **Keep settings in version control** (Kotlin DSL) with branch protection, so build-step tampering shows up as a diff instead of a silent change in the UI.
6. **Make agents ephemeral.** Cloud agent profiles that destroy the instance after each build (or after a short idle period) give attackers less time to persist.
7. **Ship logs off-box.** Server logs, proxy logs, and agent EDR telemetry should land somewhere an attacker on the TeamCity server can't edit.
8. **Track CI/CD servers as Tier 0 assets.** Your build system can ship code to production, so it deserves the same patch SLAs and monitoring as your identity provider.

## Quick Checklist

- [ ] Inventory all TeamCity servers (external scan, CT logs, internal sweep, cloud and K8s inventory)
- [ ] Confirm versions against the **JetBrains advisory** for CVE-2026-136858
- [ ] Isolate exposed servers immediately; patch as fast as possible
- [ ] Preserve logs and data directory before upgrading
- [ ] Enumerate **all** agents (including unauthorized/disconnected) and reconcile against your source of truth
- [ ] Review users, roles, access tokens, plugins, and build configuration changes
- [ ] Hunt server, proxy, and agent-host logs for anomalies
- [ ] Unauthorize and disable unknown agents and document what they ran
- [ ] Rotate every secret reachable by affected builds
- [ ] Rebuild affected agents from known-good images; re-validate recent artifacts
- [ ] Implement the hardening items so the next CVE has less to work with

## Final Thought

Patching closes the vulnerability, but it doesn't tell you whether anyone used it before you patched. With build agent hijacking, the real risk is in the builds those agents ran: the secrets they handled and the artifacts they produced. Patch quickly, run the hunt anyway, and if you find a rogue agent, assume its builds were exposed until you can show otherwise.

Check the JetBrains advisory for the authoritative version and remediation details, and watch for official IOCs as they're published. Then run the agent inventory script above. It takes about ten minutes, and you'll know whether every agent connected to your server is one you own.

## Sources

- [Critical JetBrains TeamCity flaw exploited to hijack build agents](https://www.bleepingcomputer.com/news/security/critical-jetbrains-teamcity-flaw-exploited-to-hijack-build-agents/) (2026-12-04)
