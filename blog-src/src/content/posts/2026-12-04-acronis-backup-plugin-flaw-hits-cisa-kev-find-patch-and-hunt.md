---
title: "Acronis Backup Plugin Flaw Hits CISA KEV: Find, Patch, and Hunt"
date: 2026-12-04
category: "thought-leadership"
tags: ["vulnerability-management", "cpanel", "plesk", "threat-hunting", "incident-response"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Some vulnerabilities can wait for your normal patch cycle. A flaw in the backup tooling on your hosting control panels, confirmed as actively..."
---

Some vulnerabilities can wait for your normal patch cycle. A flaw in the backup tooling on your hosting control panels, confirmed as actively exploited, cannot.

CISA has added **CVE-2026-87887** to its Known Exploited Vulnerabilities (KEV) catalog. It is a high-severity flaw (CVSS 7.5) that affects two products:

- The **Acronis Backup plugin for cPanel and WebHost Manager (WHM)**
- The **Acronis Backup extension for Plesk for Linux**

CISA added it because there is evidence of active exploitation. This is no longer theoretical. Someone is using it right now.

I'm deliberately not going to guess at details that haven't been published here: the vulnerability class, exact affected and fixed versions, and the attack preconditions. **Confirm all of those in the Acronis advisory and the KEV entry itself.** What I can give you is the playbook I'd run today on any fleet of cPanel or Plesk servers:

1. Find every exposed instance.
2. Patch it, or shrink the exposure.
3. Hunt for signs that someone got there first.

## Why This One Jumps the Queue

A CVSS of 7.5 isn't a 9.8, so it's tempting to slot it into next month's maintenance window. Don't. Three things make this worse than the number suggests.

**Hosting panels are multi-tenant and internet-facing by design.** One compromised cPanel or Plesk server can mean dozens or hundreds of customer sites, mailboxes, and databases.

**Backup tooling is a high-value target.** Backup agents usually run with elevated privileges, read nearly everything on disk, and hold credentials for off-host storage. They are also the thing you need intact on your worst day. Ransomware operators love to neutralize backups before they detonate.

**KEV means confirmed exploitation, not "likely" exploitation.** If you're a U.S. federal civilian agency, KEV listings carry a binding remediation deadline (check the catalog entry for the date). If you're not, treat KEV as the best free prioritization signal available.

## Step 1: Find Every Instance

The biggest risk in panel-heavy environments is usually not the box you know about. It's the reseller server someone built in 2019, or the Plesk instance a dev team spun up for staging.

### Per-Host Inventory Script

Package names and install paths can vary by version and install method. So this script casts a wide net instead of checking for one exact package. Run it on each host:

```bash
#!/usr/bin/env bash
# acronis-inventory.sh - identify Acronis integrations on cPanel/Plesk hosts
# Output: one CSV line per host
set -uo pipefail

host=$(hostname -f 2>/dev/null || hostname)

# Detect the control panel
panel="none"
[[ -x /usr/local/cpanel/cpanel ]] && panel="cpanel"
command -v plesk >/dev/null 2>&1 && panel="plesk"

# Package-manager view (RPM- and DEB-based distros)
pkgs=""
if command -v rpm >/dev/null 2>&1; then
  pkgs+=$(rpm -qa --qf '%{NAME}=%{VERSION}-%{RELEASE}\n' 2>/dev/null \
          | grep -i acronis | paste -sd';' - || true)
fi
if command -v dpkg-query >/dev/null 2>&1; then
  pkgs+=$(dpkg-query -W -f='${Package}=${Version}\n' 2>/dev/null \
          | grep -i acronis | paste -sd';' - || true)
fi

# Plesk extension registry
plesk_ext=""
if [[ "$panel" == "plesk" ]]; then
  plesk_ext=$(plesk bin extension --list 2>/dev/null \
              | grep -i acronis | tr -s ' ' | paste -sd';' - || true)
fi

# cPanel/WHM AppConfig registrations (where WHM plugins register themselves)
cp_apps=""
if [[ "$panel" == "cpanel" ]]; then
  cp_apps=$(grep -ril acronis /var/cpanel/apps/ 2>/dev/null \
            | paste -sd';' - || true)
fi

echo "${host},${panel},\"${pkgs}\",\"${plesk_ext}\",\"${cp_apps}\""
```

### Running It Across the Fleet

If you have Ansible:

```bash
ansible panel_servers -m script -a ./acronis-inventory.sh -o \
  | sed -n 's/^[^|]*| [A-Z]* => //p' | jq -r '.stdout_lines[]' > acronis-inventory.csv
```

No Ansible? A plain SSH loop works:

```bash
echo "host,panel,packages,plesk_ext,cpanel_apps" > acronis-inventory.csv
while read -r h; do
  ssh -o ConnectTimeout=5 -o BatchMode=yes "root@$h" 'bash -s' \
    < acronis-inventory.sh >> acronis-inventory.csv \
    || echo "$h,UNREACHABLE,,," >> acronis-inventory.csv
done < panel-hosts.txt
```

**Treat `UNREACHABLE` rows as findings, not noise.** A panel server you can't SSH into is exactly the one nobody is patching.

### Check Exposure From the Outside

Inventory tells you what's installed. You also need to know what's reachable. Scan your public ranges for panel ports from an external vantage point:

```bash
nmap -Pn -p 2082,2083,2086,2087,8443,8880 --open \
  -iL public-ranges.txt -oG panel-exposure.gnmap

grep -E '2087/open|8443/open' panel-exposure.gnmap | awk '{print $2}' | sort -u
```

These ports cover the cPanel user interface (2082/2083), WHM (2086/2087), and Plesk (8443/8880).

Cross-reference this list with your inventory. Pay special attention to hosts that meet both conditions:

- The Acronis integration is installed.
- The WHM or Plesk admin interface answers from the open internet.

Those hosts go to the top of the list.

## Step 2: Patch, or Shrink the Blast Radius

### Patch

Pull the fixed version numbers from the Acronis advisory and compare them against your inventory CSV. How you update depends on how the integration was installed. Follow the vendor-documented path rather than improvising:

- **Plesk:** update the extension through the Extensions catalog, or use `plesk bin extension` per Acronis/Plesk documentation.
- **cPanel/WHM:** if the plugin was installed as a package, update through the package manager. Otherwise, use the vendor's documented update procedure.

After patching, re-run the inventory script and diff the results. "We pushed the update" and "the update landed" are different statements. I've been burned by the gap between them more than once.

```bash
diff <(sort acronis-inventory-before.csv) <(sort acronis-inventory-after.csv)
```

### If You Can't Patch Immediately

Because the published details don't (yet) tell us exactly which interface or precondition the attack uses, compensating controls should be broad. Restrict administrative panel access to known management networks.

On cPanel, if CSF is in use, restrict WHM to your admin CIDRs. Otherwise use nftables. The example below restricts WHM (2086/2087) and the Plesk panel (8443/8880). On Plesk, customers log in on those same ports, so it shuts them out too:

```bash
nft add table inet panel_guard
nft add chain inet panel_guard input '{ type filter hook input priority -10; }'
nft add rule inet panel_guard input tcp dport '{ 2086, 2087, 8443, 8880 }' \
  ip saddr '{ 203.0.113.0/28, 198.51.100.10 }' accept
nft add rule inet panel_guard input tcp dport '{ 2086, 2087, 8443, 8880 }' drop
```

A few caveats:

- **Shared hosting complicates this.** Customers legitimately need ports 2083 and 8443. If you can't restrict a customer-facing port, that host needs the patch first, not a firewall rule.
- **Disabling the plugin is an option, but weigh it carefully.** Turning off backups during an active exploitation campaign trades one risk for another. If you go this route, take an out-of-band snapshot first and set a hard deadline to re-enable.
- **Watch for missed backups.** Whatever you decide, make sure monitoring alerts if backup jobs stop running. An unnoticed backup gap is how a bad week becomes a catastrophic one.

## Step 3: Hunt

Patching closes the door. It doesn't tell you whether someone already walked through it. Because exploitation is confirmed, assume a non-zero chance that exposed hosts were touched, and look.

Without published IOCs (check the advisory and the KEV entry for any), we hunt for **behavior**: what an attacker on a hosting panel tends to do next.

### Panel Access Logs

Start with requests touching Acronis-related paths, then look at who sent them:

```bash
# cPanel/WHM
grep -i acronis /usr/local/cpanel/logs/access_log* \
  | awk '{print $1}' | sort | uniq -c | sort -rn | head -20

# Plesk (path on most installs; verify on yours)
grep -i acronis /var/log/plesk/httpsd_access_log* \
  | awk '{print $1}' | sort | uniq -c | sort -rn | head -20
```

Any source IP that isn't your admin network, your monitoring, or the Acronis service itself deserves a closer look. Also scan for unusual volume, odd user agents, and error spikes around the same timestamps.

On cPanel, check `login_log` and `session_log` in the same directory. You're looking for root or reseller sessions from unfamiliar addresses.

### Suspicious Child Processes

A common post-exploitation tell on panels is a shell or downloader spawned by the panel or backup service. This point-in-time check flags it:

```bash
#!/usr/bin/env bash
# panel-child-check.sh - flag shells/downloaders parented by panel or backup processes
for pid in $(pgrep -x 'sh|bash|dash|python3?|perl|curl|wget|nc|ncat|socat'); do
  ppid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
  [[ -z "$ppid" ]] && continue
  pcmd=$(ps -o args= -p "$ppid" 2>/dev/null)
  if grep -Eqi 'cpsrvd|whostmgr|sw-engine|sw-cp-server|acronis' <<<"$pcmd"; then
    echo "[!] pid=$pid ($(ps -o args= -p "$pid")) parent=$ppid ($pcmd)"
  fi
done
```

Expect some legitimate hits, since panels shell out constantly. Baseline a known-clean host first, then diff against it.

For ongoing coverage, add auditd watches on the directories where panel plugins live. Unexpected writes there are high-signal:

```bash
# Only write rules for paths that exist: auditctl stops loading at the first rule that fails.
# Plesk lives in /usr/local/psa on RPM-based systems and /opt/psa on Debian/Ubuntu.
while read -r dir key; do
  [[ -d "$dir" ]] && echo "-w $dir -p wa -k $key"
done > /etc/audit/rules.d/panel-plugins.rules <<'EOF'
/usr/local/cpanel/whostmgr/docroot/cgi/ whm_plugin_change
/var/cpanel/apps/ whm_appconfig_change
/usr/local/psa/admin/plib/modules/ plesk_ext_change
/opt/psa/admin/plib/modules/ plesk_ext_change
EOF
augenrules --load
```

Query later with `ausearch -k whm_plugin_change -i`.

### Persistence and Account Changes

Pick a lookback window that starts before your earliest plausible exposure. If you don't know when that was, go back as far as your logs allow. Then check the following.

**Recently modified files** in web roots and panel directories:

```bash
find /home/*/public_html /var/www/vhosts/*/httpdocs \
     /usr/local/cpanel/whostmgr/docroot/cgi /usr/local/psa/admin/plib/modules \
     /opt/psa/admin/plib/modules \
     -type f -newermt "2026-11-01" -name '*.php' 2>/dev/null | head -100
```

The date is a placeholder. Set your own window.

**Scheduled tasks and keys:**

```bash
ls -la --time-style=full-iso /var/spool/cron/ /var/spool/cron/crontabs/ /etc/cron.d/ 2>/dev/null
find / -xdev -name authorized_keys -newermt "2026-11-01" 2>/dev/null
awk -F: '$3 == 0 {print $1}' /etc/passwd   # anything besides root?
```

**Panel-level access:**

```bash
# cPanel/WHM: API tokens and resellers
whmapi1 api_token_list
whmapi1 listresellers

# Plesk: API secret keys
plesk bin secret_key --list
```

Any token, reseller, or API key nobody can explain should be revoked first and investigated second.

### Verify the Backups Themselves

This is the step people skip, and it's the one that matters most for this particular bug. An attacker who abused your backup tooling may have done any of the following:

- **Tampered with backups:** deleted backup sets, shortened retention, or disabled jobs.
- **Exfiltrated data:** pulled backup archives, which contain everything.
- **Stolen credentials:** harvested the keys or tokens the agent uses to reach off-host storage.

So do three things:

1. **Review job history and retention settings** for unexpected changes over your lookback window.
2. **Rotate the credentials** used by the backup integration and its storage target. We don't yet know whether this flaw exposes them, but rotation is cheap insurance.
3. **Do an actual test restore** of at least one account per host to a scratch environment. A backup you haven't restored is a hypothesis, not a backup.

## If You Find Something

If the hunt turns up a webshell, an unexplained token, or a shell spawned from the panel, stop treating this as patch management. It's now an incident:

- **Preserve evidence first.** Capture memory if you can, plus logs and a disk snapshot, before you clean anything.
- **Assume tenant impact.** On a shared server, the compromise of the panel is the compromise of every account on it. Your customer notification obligations may kick in.
- **Rebuild rather than clean** when panel binaries or root-level persistence are involved. You can't prove a negative on a box where the attacker had root.

## The Checklist

- [ ] Pull affected and fixed versions from the Acronis advisory and the KEV entry. Don't rely on secondhand summaries.
- [ ] Inventory every cPanel/WHM and Plesk host for Acronis integrations, and chase down the unreachable ones.
- [ ] Scan externally to see which affected hosts expose admin interfaces.
- [ ] Patch, then re-run the inventory to verify the fix landed.
- [ ] Where you can't patch yet, restrict admin panel access to management networks, and watch for backup gaps.
- [ ] Hunt: panel logs, child processes, recent file changes, cron/keys/UID 0, API tokens, and resellers.
- [ ] Rotate the backup integration's credentials and perform a real test restore.
- [ ] Add auditd watches on plugin directories so the next one is easier to catch.

Backup systems sit in a strange spot in our threat models. We treat them as the safety net, so we forget they're also software with privileges, network exposure, and bugs. This KEV listing is a good forcing function: patch this one quickly, and use the exercise to build the inventory and hunting muscle you'll need for the next.

## Sources

- [Hackers Target Acronis Backup Plugin for cPanel and WHM in Active Exploitation Campaign](https://thehackernews.com/2026/12/hackers-target-acronis-backup-plugin.html) (2026-12-04)
