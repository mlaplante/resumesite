---
title: "Responding to NFS2ROOT: Find Exposed NFS Servers, Patch, and Hunt"
date: 2026-11-28
category: "thought-leadership"
tags: ["linux", "nfs", "vulnerability-management", "incident-response", "threat-hunting"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Every few years a bug lands in a subsystem everyone forgot they were running. This week it's the Linux kernel NFS server. NFS2ROOT, tracked as..."
---

Every few years a bug lands in a subsystem everyone forgot they were running. This week it's the Linux kernel NFS server.

**NFS2ROOT**, tracked as **CVE-2026-99362**, is a critical vulnerability in the Linux kernel's NFS server. It reportedly dates back about 12 years, and it can let remote attackers gain root privileges. That combination is why it deserves a fast response: it's remote, it ends in root, and it lives in kernel code that has quietly shipped in a huge number of distributions, appliances, and lab boxes.

I'm deliberately not going to speculate about exploit mechanics, affected kernel ranges, fixed versions, or severity scores. The public details are still thin, and guessing wrong costs you more than waiting for the advisory. **Confirm affected and fixed versions in your distribution's or vendor's advisory.** What I can give you is the playbook we run for this class of bug: find every kernel NFS server, shrink exposure today, patch and verify, then hunt for signs that someone got there first.

## Why This One Matters

A few things make NFS bugs worse than they look on paper:

1. **The server runs in the kernel.** The in-kernel server (`nfsd`, often called knfsd) runs in kernel context. A memory-safety bug there isn't "the NFS daemon got popped." It means the kernel itself may be compromised. That changes how you do incident response, which I'll cover below.
2. **NFS hides in odd places.** It's on the big file server you know about. It's also on the build box someone set up in 2017, the Kubernetes node running a "simple" NFS provisioner, the backup target, and the Linux-based NAS appliance in the corner.
3. **NFS was built for trusted networks.** Many environments still run it with flat network access, NFSv3, and `AUTH_SYS`, assuming nobody hostile can reach port 2049. That assumption is now a liability.
4. **Twelve years is a long window.** You can't know whether anyone found this before it was disclosed. Your logs won't go back that far either, so hunt across the retention you actually have.

## Step 1: Find Every Kernel NFS Server

### Network discovery

Start from the outside in. Scan your address space for the portmapper (111) and NFS (2049) on both TCP and UDP:

```bash
# Fast TCP sweep for portmapper and NFS
sudo nmap -Pn -p 111,2049 --open -oG nfs-tcp.gnmap 10.0.0.0/16

# UDP matters for older NFSv3 deployments (slower, so scope it)
sudo nmap -Pn -sU -p 111,2049 --open -oG nfs-udp.gnmap 10.0.0.0/16

# Enumerate RPC services and exports on discovered hosts
grep -oP 'Host: \K[\d.]+' nfs-tcp.gnmap | sort -u > nfs-hosts.txt
sudo nmap -Pn -p 111,2049 --script rpcinfo,nfs-showmount -iL nfs-hosts.txt -oN nfs-detail.txt
```

Run the same discovery from **outside** your perimeter against your public ranges. If 2049 or 111 answers from the internet, that host goes to the top of your list, no discussion needed.

### Cloud security groups

In AWS, look for security groups that allow NFS from anywhere:

```bash
aws ec2 describe-security-groups \
  --filters Name=ip-permission.from-port,Values=2049 \
            Name=ip-permission.cidr,Values=0.0.0.0/0 \
  --query 'SecurityGroups[].[GroupId,GroupName,VpcId]' \
  --output table
```

Two caveats. First, EC2 filters match independently across a group's rules, so treat the hits as candidates and confirm them by hand. Second, rules that allow a port *range* covering 2049 (or "all traffic") won't match a `from-port=2049` filter. Pull the full rule set and evaluate ranges in code if your estate is large. Run the equivalent checks in Azure NSGs and GCP firewall rules.

Managed file services such as EFS aren't running knfsd on a host you control. They're your provider's problem, but check their bulletin anyway.

### Host-side inventory

Network scans miss servers behind host firewalls and servers bound only to internal interfaces. On the hosts themselves, check whether the kernel NFS server is actually present and running:

```bash
#!/usr/bin/env bash
# nfsd-inventory.sh — emit one CSV line per host
host=$(hostname -f)
kernel=$(uname -r)

nfsd_mod="no"
lsmod | grep -qw '^nfsd' && nfsd_mod="loaded"
[ -d /proc/fs/nfsd ] && [ -r /proc/fs/nfsd/versions ] && nfsd_mod="active"

versions=$(cat /proc/fs/nfsd/versions 2>/dev/null | tr ' ' ';')
threads=$(cat /proc/fs/nfsd/threads 2>/dev/null || echo 0)
svc=$({ systemctl is-active nfs-server || systemctl is-active nfs-kernel-server; } 2>/dev/null | tail -n1)
svc=${svc:-n/a}
listen=$(ss -Hltn 'sport = :2049' 2>/dev/null | awk '{print $4}' | paste -sd';')
exports=$(exportfs -s 2>/dev/null | wc -l)

echo "${host},${kernel},${nfsd_mod},${svc},${threads},${versions},${listen},${exports}"
```

Push it out with whatever you already use (Ansible, SSM Run Command, Salt, a `for` loop over SSH) and collect the results into one CSV:

```bash
ansible all -b -m script -a ./nfsd-inventory.sh -o \
  | sed -n 's/^[^|]*| [A-Z]* => //p' | jq -r '.stdout_lines[]' > nfsd-inventory.csv
```

A non-zero `threads` value is the clearest signal that knfsd is serving. `exportfs -s` tells you what's exported. Pay close attention to anything exported to `*`, to broad subnets, or with `no_root_squash`.

### The places people forget

- **Kubernetes NFS servers.** Many "NFS server in a container" images actually drive the **host kernel's** nfsd from a privileged pod. Patching the container image does nothing for that. The node kernel is what needs the fix. Search your clusters for privileged pods exposing 2049:

  ```bash
  kubectl get pods -A -o json | jq -r '
    .items[] | select(any(.spec.containers[]; 
      any(.ports[]?; .containerPort==2049) and (.securityContext.privileged==true)))
    | "\(.metadata.namespace)/\(.metadata.name) on \(.spec.nodeName)"'
  ```

- **Userspace NFS servers** like NFS-Ganesha don't use the kernel nfsd code path. They're probably not affected by a kernel bug, but confirm that against the advisory rather than assuming.
- **Appliances.** NAS boxes, backup targets, and storage gateways built on Linux need a vendor firmware update. Open tickets with those vendors now, because they're usually the long pole.

## Step 2: Reduce Exposure Today

Patching takes reboots, and reboots take change windows. Here's what you can do in the meantime.

### If you don't need the NFS server, turn it off

This is the cheapest and most effective option:

```bash
# RHEL/Fedora family
sudo systemctl disable --now nfs-server

# Debian/Ubuntu
sudo systemctl disable --now nfs-kernel-server

# Prevent the module from loading at all
echo 'install nfsd /bin/false' | sudo tee /etc/modprobe.d/disable-nfsd.conf
sudo modprobe -r nfsd 2>/dev/null || echo "nfsd in use or built-in; reboot after disabling services"
```

This only affects the **server**. NFS client mounts use different modules and keep working. Do confirm a box isn't quietly serving exports before you turn it off.

### If you do need it, fence it in

Restrict 2049 and 111 to the clients that actually need them. A minimal nftables guard looks like this:

```bash
# nft -f only loads the rules until the next reboot. To keep them, include this file from
# the config your nftables service loads (/etc/nftables.conf on Debian/Ubuntu).
sudo mkdir -p /etc/nftables.d
sudo tee /etc/nftables.d/nfs-guard.nft >/dev/null <<'EOF'
table inet nfs_guard {
  set nfs_clients {
    type ipv4_addr
    flags interval
    elements = { 10.20.0.0/24, 10.20.5.17 }
  }
  chain input {
    type filter hook input priority -10; policy accept;
    ip saddr @nfs_clients tcp dport { 111, 2049 } accept
    ip saddr @nfs_clients udp dport { 111, 2049 } accept
    tcp dport { 111, 2049 } counter drop
    udp dport { 111, 2049 } counter drop
  }
}
EOF
sudo nft -f /etc/nftables.d/nfs-guard.nft
```

If you're on NFSv3, `mountd`, `statd`, and `lockd` use dynamic ports by default. Pin them in `/etc/nfs.conf` so you can firewall them too:

```ini
[mountd]
port=20048

[statd]
port=32765
outgoing-port=32766

[lockd]
port=32803
udp-port=32803
```

While you're in there, review `/etc/exports`. Replace `*` and wide CIDRs with specific hosts, and remove `no_root_squash` unless you can defend it out loud. Then reload with `exportfs -ra`.

One honest caveat. Turning off older protocol versions and tightening export options is good hygiene, but **don't assume any of it mitigates CVE-2026-99362** until the advisory says which code paths are affected. Pre-authentication kernel bugs often fire before export rules are ever evaluated. Network-level restriction is the control you can rely on until you patch.

## Step 3: Patch the Kernel and Verify the Fix Is Running

Once your distribution publishes fixed packages, pull the exact versions from the advisory and update.

```bash
# Debian/Ubuntu
sudo apt update && sudo apt install --only-upgrade 'linux-image-*'

# RHEL/Rocky/Alma/Fedora
sudo dnf upgrade kernel kernel-core
```

Then verify. People skip this step constantly, and it's exactly where "patched" fleets turn out not to be patched.

**1. Confirm the fix is in the package you installed.** Most distributions reference CVEs in kernel changelogs:

```bash
# RHEL family
rpm -q --changelog kernel-core | grep -m1 -B2 'CVE-2026-99362'

# Debian (check the installed, not yet running, version)
pkg=$(dpkg -l 'linux-image-[0-9]*' | awk '/^ii/{print $2}' | sort -V | tail -1)
apt changelog "$pkg" 2>/dev/null | grep -m1 'CVE-2026-99362'

# Ubuntu: the signed linux-image changelog doesn't list CVEs, so read linux-modules instead
apt changelog "linux-modules-${pkg#linux-image-}" 2>/dev/null | grep -m1 'CVE-2026-99362'
```

If the CVE isn't in the changelog, go back to the vendor advisory before declaring victory. Some vendors list fixes only in their security trackers.

**2. Confirm you're actually running the fixed kernel.** An installed kernel does nothing until you reboot into it:

```bash
echo "Running: $(uname -r)"

# RHEL family
sudo needs-restarting -r || echo ">>> Reboot required"

# Debian/Ubuntu
[ -f /var/run/reboot-required ] && cat /var/run/reboot-required.pkgs
```

**3. Track it fleet-wide.** Add the running kernel version to the inventory CSV from Step 1. Your patch dashboard should be driven by `uname -r` on hosts where knfsd is active, not by package state.

**Live patching:** if you use a livepatch service (Canonical Livepatch, kpatch/RHEL live patching, SUSE's equivalent, or a third party), check whether your vendor ships a livepatch for this CVE. Don't assume it covers this one. And schedule a real reboot onto a fixed kernel anyway.

### Patch order

1. Internet-exposed NFS servers
2. NFS servers reachable from user or guest networks
3. Kubernetes nodes running privileged NFS pods
4. Internal servers with broad export ACLs
5. Everything else running knfsd

## Step 4: Hunt for Root Compromise

Here's the uncomfortable part. If an attacker turned a kernel bug into root, **the host is not a trustworthy witness**. A competent attacker with kernel-level access can hide processes, files, and modules from the very tools you run on that box. So hunt in two tiers. Use cheap on-host checks to triage quickly, then lean on evidence collected *off* the host to reach conclusions.

### Off-host evidence first

Your strongest data never touched the potentially compromised kernel:

- **Network flow and firewall logs.** Who talked to 2049 and 111? Any source outside your known client list deserves a look, especially internet sources or workstation subnets.
- **Outbound connections from NFS servers.** File servers rarely start outbound sessions to the internet. New egress after a suspicious inbound NFS session is a strong signal.

If you run Zeek, this pulls inbound NFS sessions from unexpected sources:

```bash
# Inbound NFS connections from outside known client ranges
zcat conn.*.log.gz | zeek-cut ts id.orig_h id.resp_h id.resp_p proto duration orig_bytes resp_bytes \
  | awk '$4==2049 || $4==111' \
  | grep -vE '^\S+\s+(10\.20\.0\.|10\.20\.5\.17)' \
  | sort -k2,2 | less
```

Then correlate: for each NFS server, did new outbound connections start shortly after an unusual inbound NFS session?

### Kernel-level signals

Kernel exploits often aren't clean. Failed or unstable attempts can leave oopses, warnings, or crashes behind. Check centrally shipped logs first, then local ones:

```bash
# Kernel messages mentioning nfsd/sunrpc problems
# (not "journalctl -k", which limits the search to the current boot)
journalctl _TRANSPORT=kernel --since "-30d" | grep -Ei 'nfsd|sunrpc|svc_|BUG:|Oops|general protection|KASAN|refcount'

# Unexpected reboots or crashes
last -x reboot shutdown | head -20
ls -la /var/crash/ 2>/dev/null

# Kernel taint flags (non-zero isn't proof of anything, but investigate changes)
cat /proc/sys/kernel/tainted

# Modules: compare against a known-good baseline from a clean host of the same build
lsmod | awk 'NR>1{print $1}' | sort > /tmp/mods.$(hostname)
```

A pattern of nfsd-related oopses followed by a reboot on an otherwise stable file server would justify escalation by itself.

### Classic post-root persistence

Once attackers have root, they tend to drop the same kinds of persistence regardless of how they got in. These checks are fast:

```bash
# Extra UID 0 accounts
awk -F: '$3==0 {print $1}' /etc/passwd

# Recently modified SSH keys, sudoers, cron, systemd units
find /root/.ssh /home/*/.ssh /etc/sudoers /etc/sudoers.d /etc/cron* \
     /var/spool/cron /etc/systemd/system /usr/lib/systemd/system \
     -newermt "$(date -d '-30 days' +%F)" -ls 2>/dev/null

# New SUID/SGID binaries, on local filesystems AND on exported paths
find / -xdev \( -perm -4000 -o -perm -2000 \) -type f -newermt "$(date -d '-30 days' +%F)" -ls 2>/dev/null

# Package integrity drift
rpm -Va 2>/dev/null | grep -E '^..5' | grep -v ' c ' | head -50   # RHEL family
debsums -c 2>/dev/null | head -50                                 # Debian/Ubuntu

# Processes with deleted executables (common for in-memory droppers)
ls -l /proc/*/exe 2>/dev/null | grep '(deleted)'
```

Don't forget the **exports themselves**. An attacker with root on the file server can tamper with data that every client mounts: scripts, binaries on shared tool paths, home directories with `.bashrc` files. Check recent changes to executable content on shared paths:

```bash
for path in $(exportfs -s | awk '{print $1}'); do
  find "$path" -type f -perm -u+x -newermt "$(date -d '-30 days' +%F)" -ls 2>/dev/null
done
```

### Make detection stick going forward

Add auditd rules on NFS servers so the next anomaly leaves a trail:

```bash
sudo tee /etc/audit/rules.d/nfs-server.rules >/dev/null <<'EOF'
# Module loading
-a always,exit -F arch=b64 -S init_module,finit_module,delete_module -k kmod
# Persistence locations
-w /etc/passwd -p wa -k identity
-w /etc/shadow -p wa -k identity
-w /etc/sudoers -p wa -k priv
-w /etc/sudoers.d/ -p wa -k priv
-w /root/.ssh/ -p wa -k ssh_keys
-w /etc/systemd/system/ -p wa -k persistence
-w /etc/exports -p wa -k nfs_exports
-w /etc/exports.d/ -p wa -k nfs_exports
# Root executing shells is rare on a dedicated file server
-a always,exit -F arch=b64 -S execve -F euid=0 -F exe=/usr/bin/bash -k root_shell
EOF
sudo augenrules --load
```

Ship these logs off the box. Audit logs that only live on a host an attacker owns are just a suggestion.

### If you find something

Treat a confirmed or strongly suspected compromise as a **rebuild**, not a cleanup. Kernel-level access means you can't prove you removed everything. In practice:

1. Isolate the host at the network layer instead of shutting it down, so you preserve memory if you plan to do forensics.
2. Capture memory and disk images if you have the tooling and the need.
3. Rebuild from known-good media onto a patched kernel.
4. Restore data from backups that predate the suspected intrusion, and verify the integrity of executable content on exports.
5. Rotate any credentials, keys, or Kerberos keytabs that lived on or passed through the host.
6. Review every NFS client that mounted from it, since tampered shared content is a lateral-movement path.

## Actionable Checklist

- [ ] Scan internal and external ranges for TCP/UDP 111 and 2049
- [ ] Audit cloud firewall rules for NFS exposure, including port ranges
- [ ] Run host inventory and identify every host with active knfsd threads
- [ ] Find privileged Kubernetes pods driving the host nfsd
- [ ] Open tickets with NAS and appliance vendors
- [ ] Disable the NFS server wherever it isn't needed and block the module
- [ ] Firewall 111, 2049, and pinned NFSv3 auxiliary ports to known clients
- [ ] Get exact fixed versions from your vendor advisory
- [ ] Patch, reboot, and verify via `uname -r` and the changelog
- [ ] Hunt using off-host network logs first, then on-host checks
- [ ] Deploy auditd rules and ship logs centrally
- [ ] Rebuild anything you can't clear with confidence

## Final Thought

The lesson goes beyond this CVE. Bugs like NFS2ROOT keep reminding us that "internal-only, trusted network" protocols are a big part of our attack surface. If this fire drill showed that you couldn't produce a list of every NFS server in under an hour, fix that while the urgency lasts. Keep the inventory script, keep the dashboards, and keep the firewall rules. The next 12-year-old kernel bug is already out there, waiting to be found.

## Sources

- [New NFS2ROOT Linux flaw can let attackers gain root privileges](https://www.bleepingcomputer.com/news/security/new-nfs2root-linux-flaw-can-let-attackers-gain-root-privileges/) (2026-11-27)
