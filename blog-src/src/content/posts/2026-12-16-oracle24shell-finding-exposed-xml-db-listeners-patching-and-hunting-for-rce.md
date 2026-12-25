---
title: "Oracle24Shell: Finding Exposed XML DB Listeners, Patching, and Hunting for RCE"
date: 2026-12-16
category: "thought-leadership"
tags: ["oracle", "vulnerability-management", "threat-hunting", "database-security", "incident-response"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Most database bugs that make headlines come with an asterisk: the attacker needs credentials, or a low-privileged account, or an existing foothold...."
---

Most database bugs that make headlines come with an asterisk: *the attacker needs credentials*, or *a low-privileged account*, or *an existing foothold*. Oracle24Shell has no asterisk.

Xint discovered the flaw and gave it that name. It lives in Oracle Database's XML DB component. According to the public reporting, an attacker who can reach the database over the network can run operating-system commands on the host. They don't need a database account. Oracle shipped a fix in its latest security update, and the "24" refers to the bug's age. The code path has apparently been around for roughly 24 years, which lines up with XML DB's arrival in the Oracle 9i Release 2 era.

This post covers what I'd have my team do this week:

1. Find every XML DB protocol listener you have, internal and external.
2. Shut off the ones you don't need, today.
3. Patch, and verify the patch actually took.
4. Hunt for signs that someone got there first.

## What We Know and What We Don't

Here's what's public right now.

**Known:**

- The vulnerability is in **XML DB**, the built-in component that handles HTTP, HTTPS, FTP, and WebDAV requests directly inside the database.
- Exploitation requires **network access to the database** and **no database account**.
- The impact is **OS command execution** on the database host.
- Oracle has released a fix in its most recent security update.

**Not confirmed in the reporting I've seen:**

- The CVE identifier
- The CVSS score
- The exact list of affected releases and patch levels
- Whether exploitation in the wild has been observed

Pull all of these from Oracle's official advisory for your specific release. Don't rely on a blog post, including this one. I won't guess at version numbers here. The steps below work regardless of which releases turn out to be affected.

## Why XML DB Is Such a Juicy Target

XML DB is more than an XML datatype. It includes a **protocol server**, which is a lightweight HTTP, FTP, and WebDAV server running *inside the database instance*. Oracle exposes it through the listener using shared-server dispatchers. That means:

- Requests hit code running as the Oracle software owner, typically the `oracle` OS user.
- It's often enabled without anyone deciding to enable it. The classic example is **Enterprise Manager Express**, which on 12c and later rides on the XML DB HTTPS port, commonly 5500.
- It listens on ports that firewall reviewers don't associate with "the database." Everyone knows to lock down 1521. Fewer people think about 8080, 2100, or 5500 on a DB server.

That last point is the real risk. In nearly every environment I've assessed, the database team believes the DB is only reachable on the SQL*Net port. The network team believes the DB team has it handled. Meanwhile, an HTTP listener has been answering on a random high port since the database was built.

Don't treat those extra ports as the whole exposure, though. [Xint's write-up](https://xint.io/blog/oracle24shell-remote-code-execution) reached the flaw through the ordinary listener on 1521, by asking it for the XML DB service with `PRESENTATION=HTTP`. A database with no separate HTTP port can still be exposed.

## Step 1: Find Exposed XML DB Listeners From the Outside

Start by scanning from where an attacker would sit: your perimeter, your user VLANs, and your general server segments. Leave out your DBA jump hosts for now.

### Nmap sweep

```bash
# Default listener plus common XML DB / EM Express ports. Adjust to your environment.
nmap -Pn -sV --open \
  -p 1521,2100,5500,5501,8080,8081,8443,443 \
  -oA xdb_sweep \
  10.0.0.0/16
```

XML DB's HTTP server has a distinctive fingerprint. Unauthenticated requests usually get a `401` with an `XDB` realm, and the `Server` header often identifies Oracle XML DB:

```
HTTP/1.1 401 Unauthorized
Server: Oracle XML DB/Oracle Database
WWW-Authenticate: Basic realm="XDB"
```

### Quick fingerprint script

Nmap's service detection doesn't always label it cleanly, so I like a quick confirmation pass with `curl`:

```bash
#!/usr/bin/env bash
# xdb_fingerprint.sh - confirm XML DB HTTP(S) listeners from an nmap grepable file
# Usage: ./xdb_fingerprint.sh xdb_sweep.gnmap

INPUT="${1:?usage: $0 <nmap .gnmap file>}"

grep -oP 'Host: \K[\d.]+|\d+/open/tcp' "$INPUT" | \
awk '/^[0-9]+\.[0-9]+/{host=$0; next} {split($0,p,"/"); print host":"p[1]}' | \
while IFS=: read -r host port; do
  for scheme in http https; do
    hdrs=$(curl -sk -m 5 -I "${scheme}://${host}:${port}/" 2>/dev/null)
    if echo "$hdrs" | grep -qiE 'Oracle XML DB|realm="XDB"'; then
      echo "[XDB] ${scheme}://${host}:${port}"
      echo "$hdrs" | grep -iE '^(Server|WWW-Authenticate):' | sed 's/^/      /'
      break
    fi
  done
done
```

Don't forget **FTP on 2100**. The XML DB FTP server greets you with a banner that typically names the Oracle XML DB FTP server:

```bash
timeout 5 bash -c 'exec 3<>/dev/tcp/10.0.4.21/2100; head -n1 <&3'
```

Treat any hit reachable from somewhere other than an admin network as a priority-one finding until the host is patched. Do the same for any unpatched database whose port 1521 is reachable from hosts that don't need it. The fingerprint script won't flag those, because it only checks for a plain HTTP response.

## Step 2: Inventory From the Inside

External scanning misses hosts behind segmentation you don't fully understand. Cross-check from the database side.

### Ask the database which ports it's serving

Run this in **every container** if you're on multitenant. XML DB port configuration can differ per PDB.

```sql
SET SERVEROUTPUT ON
DECLARE
  l_http  NUMBER := DBMS_XDB_CONFIG.GETHTTPPORT;
  l_https NUMBER := DBMS_XDB_CONFIG.GETHTTPSPORT;
  l_ftp   NUMBER := DBMS_XDB_CONFIG.GETFTPPORT;
BEGIN
  DBMS_OUTPUT.PUT_LINE('Container : ' || SYS_CONTEXT('USERENV','CON_NAME'));
  DBMS_OUTPUT.PUT_LINE('HTTP port : ' || l_http);
  DBMS_OUTPUT.PUT_LINE('HTTPS port: ' || l_https);
  DBMS_OUTPUT.PUT_LINE('FTP port  : ' || l_ftp);
END;
/
```

A value of `0` means that protocol has no port of its own. Anything else is a live listener. Zeros across the board don't mean you're safe from this bug, because the XML DB service can still be reached through the main listener on 1521.

Also check whether the XDB dispatcher is configured at all:

```sql
SHOW PARAMETER dispatchers
-- Look for something like: (PROTOCOL=TCP) (SERVICE=ORCLXDB)
```

### Ask the listener

```bash
lsnrctl status | grep -iE 'Presentation=HTTP|Presentation=FTP'
```

You're looking for endpoint lines like this:

```
(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=db01.corp.local)(PORT=5500))
  (Security=(my_wallet_directory=/u01/app/oracle/admin/ORCL/xdb_wallet))
  (Presentation=HTTP)(Session=RAW))
```

### Fleet-wide with Ansible

If you have more than a handful of databases, automate it. Here's a minimal sketch:

```yaml
# xdb_inventory.yml
- hosts: oracle_db_servers
  become: true
  become_user: oracle
  gather_facts: false
  tasks:
    - name: List XDB protocol endpoints registered with the listener
      ansible.builtin.shell: |
        . /home/oracle/.bash_profile
        lsnrctl status | grep -iE 'Presentation=(HTTP|FTP)' || true
      register: xdb_endpoints
      changed_when: false

    - name: Report
      ansible.builtin.debug:
        msg: "{{ inventory_hostname }}: {{ xdb_endpoints.stdout_lines | default(['none']) }}"
```

Put the output in a spreadsheet: host, port, protocol, reachable-from, owner, business justification. Any row without a justification gets disabled in Step 3.

## Step 3: Reduce Exposure Right Now

Patching Oracle takes planning, change windows, and testing. Reducing the attack surface often doesn't, so do it first. For this bug that means two things: restrict port 1521 to trusted clients, and shut off the XML DB ports you don't need.

### Disable unneeded XML DB protocol ports

```sql
-- Run in each relevant container (CDB$ROOT and each PDB)
EXEC DBMS_XDB_CONFIG.SETHTTPPORT(0);
EXEC DBMS_XDB_CONFIG.SETHTTPSPORT(0);
EXEC DBMS_XDB_CONFIG.SETFTPPORT(0);

-- Force the listener to pick up the change
ALTER SYSTEM REGISTER;
```

This closes the dedicated ports only. It doesn't close the path through the listener on 1521, so an unpatched database still needs the network restriction below.

Be aware of what breaks before you do this:

- **EM Express** stops working if you zero the HTTPS port. Most shops with OEM Cloud Control don't need it.
- **APEX** deployments using the embedded PL/SQL gateway (EPG) rely on XML DB HTTP. If you're still on EPG in production, this is a good excuse to move to ORDS.
- **WebDAV or FTP integrations** into the XDB repository are rare, but some legacy apps use them. Check with app owners.

> **Warning:** Don't blindly clear the `dispatchers` parameter to kill XDB. If the instance uses shared server for other services, you'll break those connections. Zeroing the protocol ports is the more surgical move.

### Restrict at the network layer

Wherever a listener has to stay up, lock it to the networks that need it. Start with 1521: until you've patched, only application servers and DBA hosts should reach it. The same goes for EM Express. On the host:

```bash
# firewalld: allow EM Express only from the DBA jump subnet
firewall-cmd --permanent --new-zone=dba-admin
firewall-cmd --permanent --zone=dba-admin --add-source=10.50.10.0/24
firewall-cmd --permanent --zone=dba-admin --add-port=5500/tcp
firewall-cmd --permanent --zone=public --remove-port=5500/tcp
firewall-cmd --reload
```

Mirror the rule in your network firewall or security groups. Host firewalls get disabled during troubleshooting more often than anyone admits.

You can also enforce source restrictions at the listener with valid node checking in `sqlnet.ora`:

```ini
TCP.VALIDNODE_CHECKING = YES
TCP.INVITED_NODES = (10.50.10.0/24, app01.corp.local, app02.corp.local)
```

Test this one carefully. It applies to SQL*Net traffic too, and getting the invited list wrong is a quick way to cause an outage.

## Step 4: Patch and Prove It

Get the exact patch identifiers for your release from Oracle's advisory. Mechanically, the workflow looks like what you already do for any Release Update. Applying the binary patch isn't enough on its own. **The SQL portion has to be applied to every database and every PDB.**

### Before patching

```bash
# Record current binary patch state
$ORACLE_HOME/OPatch/opatch lspatches > /tmp/pre_patch_$(hostname).txt

# Confirm OPatch meets the minimum version listed in the patch README
$ORACLE_HOME/OPatch/opatch version
```

### Apply (simplified)

```bash
# Follow the README for your patch. This is the general shape for a single-instance home.
cd /stage/<patch_dir>
$ORACLE_HOME/OPatch/opatch prereq CheckConflictAgainstOHWithDetail -ph ./
# Shut down instances using this home, then:
$ORACLE_HOME/OPatch/opatch apply
# Start instances, open all PDBs, then apply the SQL changes:
$ORACLE_HOME/OPatch/datapatch -verbose
```

### Verify, because "we patched it" isn't evidence

```sql
-- Binary and SQL patch status as seen by the database
SELECT patch_id,
       action,
       status,
       TO_CHAR(action_time, 'YYYY-MM-DD HH24:MI') AS action_time,
       description
FROM   dba_registry_sqlpatch
ORDER  BY action_time DESC;
```

On multitenant, check every container:

```sql
SELECT con_id, patch_id, action, status
FROM   cdb_registry_sqlpatch
ORDER  BY con_id, action_time DESC;
```

I've seen more than one "patched" fleet where `opatch lspatches` looked perfect, but a PDB was closed during `datapatch` and never got the SQL portion. Close that loop explicitly.

Once you're patched, **leave the XML DB ports disabled** wherever there's no business need. The patch fixes this bug. Turning off the ports shrinks the attack surface where the next bug would land.

## Step 5: Hunt for Prior Exploitation

The bug is 24 years old, so assume it may have been found before December 2026 by someone who didn't publish. The public reporting doesn't include exploit internals, so I won't speculate about request patterns. The *outcome* is predictable, though: OS commands running as the Oracle software owner, spawned from database processes. Hunt for that.

### Live triage: shells spawned by Oracle processes

On Linux, Oracle server processes show up as `ora_*` background processes and `oracle<SID>` foreground processes. A shell, downloader, or interpreter whose parent is one of those deserves a close look.

```bash
#!/usr/bin/env bash
# oracle_child_triage.sh - flag suspicious children of Oracle DB processes
SUSPICIOUS='^(sh|bash|dash|ksh|zsh|curl|wget|python[0-9.]*|perl|nc|ncat|socat|base64|telnet)$'

ps -eo pid=,ppid=,user=,comm=,args= | while read -r pid ppid user comm args; do
  [[ "$comm" =~ $SUSPICIOUS ]] || continue
  pcomm=$(ps -o comm= -p "$ppid" 2>/dev/null)
  if [[ "$pcomm" == oracle* || "$pcomm" == ora_* ]]; then
    echo "[!] pid=$pid ppid=$ppid($pcomm) user=$user cmd=$args"
  fi
done
```

This only catches what's running *right now*. For history, you need process telemetry.

### Auditd: log execve by the Oracle owner

```bash
# /etc/audit/rules.d/oracle-exec.rules
# Replace 54321 with your oracle user's UID (id -u oracle)
-a always,exit -F arch=b64 -S execve -F euid=54321 -k oracle_exec
-a always,exit -F arch=b32 -S execve -F euid=54321 -k oracle_exec
```

The `oracle` user legitimately runs a lot of things: RMAN, scripts, cron jobs. So filter for what shouldn't be there:

```bash
ausearch -k oracle_exec -i --start recent \
  | grep -E 'proctitle=.*(curl|wget|/tmp/|/dev/shm|base64 -d|bash -i|nc |python.*-c)'
```

### Falco rule for container or host runtime detection

```yaml
- rule: Oracle Database Process Spawned Suspicious Child
  desc: >
    An Oracle server process spawned a shell, downloader, or interpreter.
    Possible post-exploitation activity (e.g., Oracle24Shell).
  condition: >
    spawned_process
    and (proc.pname startswith "oracle" or proc.pname startswith "ora_")
    and proc.name in (sh, bash, dash, ksh, curl, wget, python, python3, perl, nc, ncat, socat)
  output: >
    Suspicious child of Oracle DB process
    (user=%user.name parent=%proc.pname cmd=%proc.cmdline pid=%proc.pid host=%evt.hostname)
  priority: CRITICAL
  tags: [oracle, rce, database]
```

**Baseline first.** `DBMS_SCHEDULER` external jobs (via `extjob`), external procedures (`extproc`), and some backup tooling legitimately launch OS processes. Learn what normal looks like on each host and allowlist it by full command line, not just process name.

### Windows-hosted Oracle

If you run Oracle on Windows, the parent is `oracle.exe`. In Microsoft Defender for Endpoint:

```kusto
DeviceProcessEvents
| where Timestamp > ago(90d)
| where InitiatingProcessFileName =~ "oracle.exe"
| where FileName in~ ("cmd.exe", "powershell.exe", "pwsh.exe", "certutil.exe",
                      "bitsadmin.exe", "mshta.exe", "rundll32.exe", "wscript.exe", "cscript.exe")
| project Timestamp, DeviceName, AccountName, FileName, ProcessCommandLine,
          InitiatingProcessCommandLine
| order by Timestamp desc
```

The same logic applies to Sysmon Event ID 1 if you're shipping to another SIEM.

### Network and flow logs

Pull 90 days or more of flow data for **inbound** connections to the XML DB ports you found in Step 1. Then filter out your known admin subnets. Any source outside that set talking to 8080, 2100, or 5500 on a database server needs an explanation. So does any source talking to 1521 that isn't a known application server or DBA host, since this bug can be reached that way too.

Also look for **outbound** connections from DB servers to the internet. A healthy database server rarely initiates outbound HTTP to arbitrary hosts. Callbacks and payload downloads are classic post-RCE behavior.

### Filesystem artifacts

```bash
# Files written by the oracle user in common staging locations recently
find /tmp /var/tmp /dev/shm -user oracle -newermt "$(date -d '-90 days' +%F)" \
  -type f -printf '%TY-%Tm-%Td %TH:%TM  %u  %p\n' 2>/dev/null | sort

# Unexpected cron entries or SSH keys for the oracle account
crontab -l -u oracle
ls -la ~oracle/.ssh/ && cat ~oracle/.ssh/authorized_keys
```

### Inside the XDB repository

If an attacker has interacted with the XML DB protocol server, the XDB repository is worth a look for recently created or modified resources:

```sql
SELECT r.any_path,
       XMLCast(
         XMLQuery('declare default element namespace
                   "http://xmlns.oracle.com/xdb/XDBResource.xsd";
                   /Resource/ModificationDate'
                  PASSING r.res RETURNING CONTENT)
         AS TIMESTAMP) AS modified
FROM   resource_view r
WHERE  XMLCast(
         XMLQuery('declare default element namespace
                   "http://xmlns.oracle.com/xdb/XDBResource.xsd";
                   /Resource/ModificationDate'
                  PASSING r.res RETURNING CONTENT)
         AS TIMESTAMP) > SYSTIMESTAMP - INTERVAL '90' DAY
ORDER  BY modified DESC;
```

This won't catch every technique, but it's cheap to run and occasionally surfaces something nobody can explain.

## Step 6: If You Find Something

If any of the hunts turn up a real hit, treat it as a full host compromise and not a database incident:

- **Isolate at the network layer.** Don't just stop the instance. You'll lose volatile evidence and the attacker may already have persistence outside Oracle.
- **Capture memory and process state** before you reboot anything.
- **Assume credential exposure.** The Oracle owner can typically read the wallet, the password file, and any scripts with embedded credentials. Rotate database passwords, wallet contents, and anything stored in `~oracle`.
- **Check lateral paths.** DB servers often hold SSH keys to other DB servers, backup systems, and app servers. Follow those.
- **Review the data.** Depending on what's in that database, you may have notification obligations. Bring in legal and privacy early.

## Key Takeaways

- **Oracle24Shell is unauthenticated RCE via XML DB.** Network reachability is the only prerequisite, so exposure management is your first and fastest control.
- **Your database probably listens on more than 1521.** Scan for XML DB HTTP, HTTPS, and FTP listeners, including EM Express on 5500, from every network segment and not only the perimeter.
- **Disable XML DB protocol ports you don't need** with `DBMS_XDB_CONFIG.SETHTTPPORT(0)` and friends, in every container. Keep them off after patching. That alone doesn't stop this bug, so restrict 1521 to trusted clients until you've patched.
- **Patch using the identifiers in Oracle's advisory, then verify** with `dba_registry_sqlpatch` and `cdb_registry_sqlpatch`. A binary patch without `datapatch` isn't done.
- **Hunt for outcomes, not exploits.** Shells and downloaders spawned by `oracle*` and `ora_*` processes, outbound traffic from DB servers, and new files owned by `oracle` in temp directories are high-signal regardless of exploit details.
- **Confirm specifics with the vendor.** CVE IDs, affected versions, and severity scores should come from Oracle's advisory, not secondhand reporting.

Twenty-four years is a long time for a door to stand open. Use this week to find all the doors you didn't know you had, not only this one.

## Sources

- [24-Year-Old Oracle24Shell Database Flaw Lets Attackers Run Server Commands Without a Login](https://thehackernews.com/2026/12/24-year-old-oracle24shell-database-flaw.html) (2026-12-16)
