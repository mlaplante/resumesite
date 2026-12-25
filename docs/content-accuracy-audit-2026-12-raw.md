# Content accuracy audit, 2026-09-22 to 2026-12-25: every correction

Raw detail behind [the audit](content-accuracy-audit-2026-12.md), most serious posts first. Long passages are
shortened; the pull request diff has them whole.

### VMware vCenter Zero-Day Exploited by Armory Castle: Find, Patch, and Hunt

`2026-11-20-vmware-vcenter-zero-day-exploited-by-armory-castle-find-patch-and-hunt`

**HARMFUL** Containment leaves TCP 2012, the port this exploit uses, open. Mandiant's report, out the day before the post, says the exploit goes over TCP 2012. The post restricts 22, 389, 443, 636 and 5480 only, and its firewall default is accept, so a reader would think vCenter is contained while the attacked port stays reachable. Fixed in 8 places; the first is shown. Source: <https://cloud.google.com/blog/topics/threat-intelligence/armory-castle-exploits-vsphere>

~~~diff
+ # 2012 = SSO control RPC (the port the CVE-2026-123890 exploit uses)
~~~

**HARMFUL** Outbound-connection check hides anything that goes out over 443. The grep drops every line with port 443 on either side, so a backdoor calling out over HTTPS never shows. This group's LAZYBONES backdoor uses Slack for command and control. Filtering on the local port keeps outbound connections visible. Source: <https://cloud.google.com/blog/topics/threat-intelligence/armory-castle-exploits-vsphere>

~~~diff
- ss -tnp state established | grep -Ev ':(443|389|636|5480|22)\b'
+ # Filter on the local port only, so outbound HTTPS (a common C2 channel) still shows
+ ss -tnp state established 'sport != :443 and sport != :389 and sport != :636 and sport != :5480 and sport != :22'
~~~

**CENTRAL** nftables ruleset has a syntax error, and its 443 rule would block ESXi hosts. nft rejects named sets inside braces ('syntax error, unexpected @'), so the whole file fails to load and nothing is restricted. The rule also leaves out ESXi hosts, which the post's own table says need 443. The corrected set was parsed with nft 1.0.9. Fixed in 2 places; the first is shown. _Medium confidence._ Source: <https://docs.redhat.com/ko/documentation/Red_Hat_Enterprise_Linux/10/html/configuring_firewalls_and_packet_filters/using-sets-in-nftables-commands>

~~~diff
+   set esxi_hosts   { type ipv4_addr; flags interval; elements = { 10.20.1.0/24 } }
~~~

### Oracle24Shell: Finding Exposed XML DB Listeners, Patching, and Hunting for RCE

`2026-12-16-oracle24shell-finding-exposed-xml-db-listeners-patching-and-hunting-for-rce`

**HARMFUL** Post leaves out that the flaw is reachable through the normal listener on 1521. The post treats separate HTTP, HTTPS and FTP ports as the exposure. The researchers reached the bug over the default SQL*Net listener on 1521, so a reader who only looks for the extra ports misses exposed databases. Source: <https://xint.io/blog/oracle24shell-remote-code-execution>

~~~diff
+ Don't treat those extra ports as the whole exposure, though. [Xint's write-up](https://xint.io/blog/oracle24shell-remote-code-execution) reached the flaw through the ordi ...
~~~

**HARMFUL** Exposure scan leaves out port 1521. The sweep never looks at the default listener port, which is the path the researchers used, so an exposed database can come back with no hits. Source: <https://xint.io/blog/oracle24shell-remote-code-execution>

~~~diff
- # Common XML DB / EM Express ports. Adjust to your environment.
-   -p 2100,5500,5501,8080,8081,8443,443 \
+ # Default listener plus common XML DB / EM Express ports. Adjust to your environment.
+   -p 1521,2100,5500,5501,8080,8081,8443,443 \
~~~

**HARMFUL** Triage rule ignores databases reachable only on 1521. The curl fingerprint only finds dedicated HTTP ports; the 1521 path would be missed and read as not exposed. Source: <https://xint.io/blog/oracle24shell-remote-code-execution>

~~~diff
- Treat any hit reachable from somewhere other than an admin network as a priority-one finding until the host is patched.
+ ... network as a priority-one finding until the host is patched. Do the same for any unpatched database whose port 1521 is reachable from hosts that don't need it. The finger ...
~~~

**HARMFUL** Port value 0 does not mean XML DB is unreachable. Setting or reading port 0 only concerns the dedicated port. The path through the 1521 listener stays open, so an all-zero result would be a false all-clear. _Medium confidence._ Source: <https://hivesecurity.gitlab.io/blog/oracle24shell-cve-2026-127507-xml-db-rce>

~~~diff
- A value of `0` means that protocol is disabled. Anything else is a live listener.
+ A value of `0` means that protocol has no port of its own. Anything else is a live listener. Zeros across the board don't mean you're safe from this bug, because the XML ...
~~~

**HARMFUL** Step 3 says cutting off the attack surface is quick, but misses 1521. The interim advice only covers the XML DB ports. The researchers' first interim step is to restrict 1521. Source: <https://xint.io/blog/oracle24shell-remote-code-execution>

~~~diff
- Cutting off the attack surface often doesn't, so do it first.
+ Reducing the attack surface often doesn't, so do it first. For this bug that means two things: restrict port 1521 to trusted clients, and shut off the XML DB ports you do ...
~~~

**HARMFUL** Setting the XML DB ports to 0 is presented as enough on its own. A reader who runs the three SETxxxPORT(0) calls would believe the database is protected while it can still be attacked over 1521. _Medium confidence._ Source: <https://hivesecurity.gitlab.io/blog/oracle24shell-cve-2026-127507-xml-db-rce>

~~~diff
+ This closes the dedicated ports only. It doesn't close the path through the listener on 1521, so an unpatched database still needs the network restriction below.
~~~

**HARMFUL** Network restriction covers 5500 but not 1521. The firewall advice only names the EM Express port and leaves the exploited path open. Source: <https://xint.io/blog/oracle24shell-remote-code-execution>

~~~diff
- Wherever a listener has to stay up, lock it to your admin networks. On the host:
+ Wherever a listener has to stay up, lock it to the networks that need it. Start with 1521: until you've patched, only application servers and DBA hosts should reach it. T ...
~~~

**HARMFUL** Claim that turning off the ports removes the entire attack surface. XML DB is still reachable through the main listener after its own ports are set to 0, so the attack surface is reduced, not removed. _Medium confidence._ Source: <https://hivesecurity.gitlab.io/blog/oracle24shell-cve-2026-127507-xml-db-rce>

~~~diff
- Turning off the ports removes the entire attack surface where the next bug would land.
+ Turning off the ports shrinks the attack surface where the next bug would land.
~~~

**HARMFUL** Takeaway repeats the ports-only advice. The takeaway repeats the ports-only fix, which leaves the 1521 path open. Source: <https://xint.io/blog/oracle24shell-remote-code-execution>

~~~diff
- in every container. Keep them off after patching.
+ in every container. Keep them off after patching. That alone doesn't stop this bug, so restrict 1521 to trusted clients until you've patched.
~~~

**CENTRAL** Flow-log hunt leaves out 1521. The hunt would miss attacks that came through the default listener, which is the published path. Source: <https://xint.io/blog/oracle24shell-remote-code-execution>

~~~diff
- Any source outside that set talking to 8080, 2100, or 5500 on a database server needs an explanation.
+ ... 80, 2100, or 5500 on a database server needs an explanation. So does any source talking to 1521 that isn't a known application server or DBA host, since this bug can be r ...
~~~

### Practical Strategies for Hardening Linux Kernel Modules Against Rootkits

`2026-10-14-practical-strategies-for-hardening-linux-kernel-modules-against-rootkits`

**HARMFUL** blacklist alone does not prevent a module from loading. A reader would believe usb-storage and firewire-core cannot load, but `modprobe usb-storage` still works. Source: <https://raw.githubusercontent.com/kmod-project/kmod/master/man/modprobe.d.5.scd>

~~~diff
- To prevent specific modules from loading, create a file like `/etc/modprobe.d/blacklist.conf` and add entries:
+ A `blacklist` line on its own only stops automatic loading through a module's device aliases; the module still loads when something asks for it by name. To stop that too, ...
~~~

**HARMFUL** Example blacklists usb-storage and firewire-core without blocking them. The two modules that matter most in the example were only blacklisted, so loading them by name still worked. Source: <https://raw.githubusercontent.com/kmod-project/kmod/master/man/modprobe.d.5.scd>

~~~diff
+ install usb-storage /bin/true
+ install firewire-core /bin/true
~~~

**HARMFUL** An install line is said to stop a module from ever loading. install only changes what modprobe does. insmod never reads modprobe.d, and modprobe has a flag to skip the rule, so this does not stop a rootkit. Source: <https://raw.githubusercontent.com/kmod-project/kmod/master/man/modprobe.8.scd>

~~~diff
- By pointing it to `/bin/true`, we effectively prevent the module from ever loading while still making `modprobe` happy.
+ By pointing it to `/bin/true`, we stop `modprobe` from loading the module while still making `modprobe` happy. It isn't a barrier to an attacker with root, who can use `i ...
~~~

**HARMFUL** modprobe.blacklist=ALL does not disable module loading; there is no ALL wildcard. modprobe.blacklist takes module names, so ALL just blacklists a module called ALL and every real module still loads. The kernel parameter that turns module loading off is nomodule. Source: <https://raw.githubusercontent.com/torvalds/linux/master/Documentation/admin-guide/kernel-parameters.txt>

~~~diff
- Add `modprobe.blacklist=ALL` to your kernel boot parameters (e.g., in GRUB's configuration).
+ Add `nomodule` to your kernel boot parameters (e.g., in GRUB's configuration). Everything the machine needs to boot must then be built into the kernel, because modules in ...
~~~

**HARMFUL** Persisting modules_disabled in sysctl.d applies it early in boot and can block drivers. systemd-sysctl runs before sysinit.target, while hardware drivers are still being loaded by udev. The setting is one-way, so a server can come back up without its network card. _Medium confidence._ Source: <https://raw.githubusercontent.com/systemd/systemd/main/units/systemd-sysctl.service.in>

~~~diff
- # To make persistent across reboots
+ # To make persistent across reboots. systemd applies this file early in boot, so any
+ # driver not loaded by then (network cards included) stays blocked: test with console access.
~~~

**HARMFUL** Post tells readers to keep the module signing key on the protected host. The headers directory is on the very machine being protected. A rootkit author with root could sign their module with that key, which defeats signature enforcement. The kernel documentation warns against exactly this. Source: <https://raw.githubusercontent.com/torvalds/linux/master/Documentation/admin-guide/module-signing.rst>

~~~diff
- Place these keys in a secure location (e.g., `/usr/src/linux-headers-$(uname -r)/certs/`).
+ Keep the private key off the systems you're protecting and out of the kernel source and header trees: an attacker with root who finds it can sign their own module. The ke ...
~~~

**HARMFUL** AppArmor example does not restrict module loading and blocks a hardening setting. The original rule only stopped modprobe from touching modules_disabled. That setting can only be turned on, never off, so there was nothing to protect, and no module load was restricted at all. Source: <https://raw.githubusercontent.com/torvalds/linux/master/Documentation/admin-guide/sysctl/kernel.rst>

~~~diff
- # /etc/apparmor.d/usr.sbin.modprobe (example snippet)
- # This profile would define what modprobe is allowed to do.
- (3 more lines)
+ # /etc/apparmor.d/usr.sbin.mydaemon (example snippet)
+ # Stops this service from loading kernel modules, even when it runs as root.
+ (2 more lines)
~~~

**HARMFUL** Audit rules omit finit_module, the call modern tools use to load modules. kmod loads modules with finit_module first. A loader that calls it directly, as a rootkit installer would, leaves no record under the original rules. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/rules/43-module-load.rules>

~~~diff
- -a always,exit -F arch=b64 -S init_module -S delete_module -k module_loading
- -a always,exit -F arch=b32 -S init_module -S delete_module -k module_loading
+ -a always,exit -F arch=b64 -S init_module -S finit_module -S delete_module -k module_loading
+ -a always,exit -F arch=b32 -S init_module -S finit_module -S delete_module -k module_loading
~~~

**CENTRAL** The SELinux rule is not valid policy: no such statement, type or class usage. SELinux access rules are allow, dontaudit, auditallow and neverallow, so the deny line would not compile, and there is no `module` class with a `load` permission. The shipped secure_mode_insmod boolean does what the text describes. Source: <https://raw.githubusercontent.com/fedora-selinux/selinux-policy/rawhide/policy/modules/kernel/kernel.te>

~~~diff
- A basic SELinux policy might prevent an unconfined user from loading modules:
- # Example policy snippet (simplified)
- (2 more lines)
+ On systems built on the SELinux reference policy, such as Fedora and RHEL, one boolean removes module loading from every domain that has it, `unconfined_t` included:
+ # Disable kernel module loading for all domains until the next reboot
+ (1 more lines)
~~~

**CENTRAL** eBPF example does not compile: TASK_COMM_LEN is undefined. TASK_COMM_LEN is a kernel-internal constant that linux/bpf.h does not provide, so clang stops with an undeclared identifier. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/linux/sched.h>

~~~diff
+ #define TASK_COMM_LEN 16
~~~

**CENTRAL** eBPF example never sees modprobe or insmod because it skips finit_module. With only init_module traced, loading a module with current tools prints nothing, which looks like no module was loaded. Source: <https://raw.githubusercontent.com/kmod-project/kmod/master/libkmod/libkmod-module.c>

~~~diff
+ // modprobe and insmod normally use finit_module
+ SEC("tracepoint/syscalls/sys_enter_finit_module")
+ (6 more lines)
~~~

**MODERATE** modules_disabled=1 cannot be undone without a reboot. "Temporary" suggests you can switch it back. The kernel refuses to set it to 0 again. Source: <https://raw.githubusercontent.com/torvalds/linux/master/Documentation/admin-guide/sysctl/kernel.rst>

~~~diff
- # To disable after boot (temporary)
+ # To disable after boot (one-way: only a reboot turns it back on)
~~~

**MODERATE** Module signing arrived in Linux 3.7, not 4.4. The MODULE_SIG options are present in the 3.7 source and absent from 3.6. Source: <https://raw.githubusercontent.com/torvalds/linux/v3.7/init/Kconfig>

~~~diff
- Linux kernel 4.4 and later introduced robust support for cryptographically signing kernel modules.
+ Linux kernel 3.7 introduced support for cryptographically signing kernel modules.
~~~

**MODERATE** /proc/sys/kernel/module_sig_enforce does not exist. sig_enforce is a module parameter with the prefix module., not a sysctl, so it is exposed under /sys/module/module/parameters and reads Y or N. Source: <https://raw.githubusercontent.com/torvalds/linux/master/kernel/module/signing.c>

~~~diff
- # Check current enforcement status (0 = disabled, 1 = enforcing)
- cat /proc/sys/kernel/module_sig_enforce
+ # Check current enforcement status (N = disabled, Y = enforcing)
+ cat /sys/module/module/parameters/sig_enforce
~~~

**MODERATE** Follow-up text describes the invalid SELinux rule. Matches the text to the corrected example and says what the boolean does and does not do. Source: <https://raw.githubusercontent.com/SELinuxProject/refpolicy/main/policy/modules/kernel/kernel.te>

~~~diff
- This requires a deep understanding of SELinux policy writing, but it demonstrates the capability. By default, `modprobe` often runs in a context that allows module loadin ...
+ This blocks every load, so set it once the modules you need are in, and remember that root in an unconfined domain can normally switch the boolean back. By default, `modp ...
~~~

**MODERATE** AppArmor controls module loading through the sys_module capability. Blocking the modprobe binary or module files does not stop a process from calling init_module directly. The capability is what the kernel checks. Source: <https://raw.githubusercontent.com/torvalds/linux/master/kernel/module/main.c>

~~~diff
- AppArmor profiles can similarly restrict access to `modprobe` or specific module files.
+ AppArmor profiles can similarly deny a confined program the `sys_module` capability, which the kernel requires for loading and unloading modules.
~~~

**MODERATE** CONFIG_KASLR is not a kernel option; it is CONFIG_RANDOMIZE_BASE. Searching a kernel config for CONFIG_KASLR finds nothing. Source: <https://raw.githubusercontent.com/torvalds/linux/master/arch/x86/Kconfig>

~~~diff
- Ensure `CONFIG_KASLR=y` is enabled
+ Ensure `CONFIG_RANDOMIZE_BASE=y` is enabled
~~~

**MODERATE** KASLR check looks for the wrong word on the kernel command line. A normal system with KASLR on shows nothing about it in /proc/cmdline. Only nokaslr matters, and a search for "kaslr" also matches "nokaslr", so the check reads backwards. Source: <https://raw.githubusercontent.com/torvalds/linux/master/arch/x86/boot/compressed/kaslr.c>

~~~diff
- # Check if KASLR is enabled
- # Look for 'kaslr' in the kernel command line
+ # KASLR is on by default when built in; make sure nothing has turned it off
+ # Look for 'nokaslr' in the kernel command line: if it's there, KASLR is disabled
~~~

**MODERATE** Audit description leaves out finit_module. Keeps the description in step with the corrected rules. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/rules/43-module-load.rules>

~~~diff
- and direct `init_module`/`delete_module` syscalls.
+ and direct `init_module`/`finit_module`/`delete_module` syscalls.
~~~

**MODERATE** "normal" is not a built-in AIDE group, so the config fails to parse. AIDE's predefined groups are R, L, >, H, X and E. An undefined group name is a config error, so it has to be defined first. Source: <https://raw.githubusercontent.com/aide/aide/master/src/conf_eval.c>

~~~diff
+ normal = p+i+n+u+g+s+m+c+sha256
~~~

**MODERATE** eBPF monitoring text omits finit_module and credits tracepoints with blocking. modprobe and insmod use finit_module, so watching init_module alone misses ordinary loads. Denying an operation is done from LSM hooks, not from the tracepoints the example uses. Source: <https://raw.githubusercontent.com/torvalds/linux/master/Documentation/bpf/prog_lsm.rst>

~~~diff
- You can write eBPF programs to monitor `init_module` and `delete_module` syscalls, potentially logging more context or even preventing specific loads in real-time.
+ You can write eBPF programs to monitor the `init_module`, `finit_module`, and `delete_module` syscalls, potentially logging more context. Preventing specific loads in rea ...
~~~

**MODERATE** eBPF closing text omits finit_module. Keeps the description in step with the corrected program. Source: <https://raw.githubusercontent.com/kmod-project/kmod/master/libkmod/libkmod-module.c>

~~~diff
- whenever `init_module` or `delete_module` syscalls are made
+ whenever `init_module`, `finit_module`, or `delete_module` syscalls are made
~~~

### ICM2SHELL and PROXYGATE: Patching and Hunting Four Critical SAP Flaws

`2026-11-10-icm2shell-and-proxygate-patching-and-hunting-four-critical-sap-flaws`

**HARMFUL** PROXYGATE is an SAP Gateway flaw, not Web Dispatcher; names are Onapsis's. The post says it made the names up and ties PROXYGATE to the Web Dispatcher. A reader would lock down HTTP and leave the vulnerable SAP Gateway ports open. Source: <https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/>

~~~diff
- In this post I call the server-side attack path **ICM2SHELL** and the Web Dispatcher attack path **PROXYGATE**. These are working labels for the two halves of the problem ...
+ The two names come from Onapsis, which reported the issues behind them. [**ICM2SHELL**](https://onapsis.com/blog/icm2shell-cve-2026-76964-cve-2026-89126-sap-netweaver-web ...
~~~

**HARMFUL** Attack-chain paragraph describes PROXYGATE as weakening the Web Dispatcher. ICM2SHELL affects the Web Dispatcher itself, and PROXYGATE has nothing to do with it. The chain as written does not exist. Source: <https://onapsis.com/blog/icm2shell-cve-2026-76964-cve-2026-89126-sap-netweaver-web-dispatcher-threat-advisory/>

~~~diff
- If the PROXYGATE-class flaw weakens the front door and the ICM2SHELL-class flaw provides code execution, an attacker may only need to reach the edge.
+ The ICM2SHELL bug sits in both the front door and the engine behind it, so an attacker may only need to reach the edge. PROXYGATE adds a second way in that never touches ...
~~~

**HARMFUL** Port table leaves out the SAP Gateway ports PROXYGATE is reached on. One of the four 10.0 flaws is reached through these ports. An inventory built from this table would miss it. Source: <https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/>

~~~diff
+ | SAP Gateway (RFC) / with SNC | `33NN`, `48NN` (e.g., 3300, 4800) |
~~~

**HARMFUL** Perimeter scan skips the SAP Gateway ports. The sweep would report a clean perimeter while an exposed SAP Gateway, the PROXYGATE target, was never probed. Source: <https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/>

~~~diff
-   -p 80,443,8000-8010,8100-8110,
+   -p 80,443,3300-3310,4800-4810,8000-8010,8100-8110,
~~~

**HARMFUL** A kernel patch alone may not close PROXYGATE. The post says to verify the fix by kernel version alone. A system with a permissive prxyinfo file passes that check and is still open to unauthenticated code execution. Source: <https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/>

~~~diff
+ - **SAP Gateway (PROXYGATE):** after the kernel update, check the `prxyinfo` file as well. Onapsis warns that a permissive `prxyinfo` leaves the system vulnerable whateve ...
~~~

**HARMFUL** Interim controls cover HTTP only and leave the SAP Gateway open. Following the listed controls would leave one of the four 10.0 flaws fully reachable. Source: <https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/>

~~~diff
+ - Restrict the SAP Gateway ports (33NN and 48NN) to hosts that need RFC access, and tighten `prxyinfo`. On kernels that support it, `gw/acl_mode_proxy = 1` makes the defa ...
~~~

**HARMFUL** URL path rules are not a mitigation for ICM2SHELL. The post offers path blocking as cover while waiting for a window. The flaw is in the component doing the blocking, and the measure that does work was public on patch day. Source: <https://onapsis.com/blog/icm2shell-cve-2026-76964-cve-2026-89126-sap-netweaver-web-dispatcher-threat-advisory/>

~~~diff
+ Path rules reduce exposure, but don't count on them against ICM2SHELL: that bug is in the WebSocket handling of the Web Dispatcher and ICM themselves. Onapsis's interim m ...
~~~

**HARMFUL** Takeaway for unpatched systems ignores the SAP Gateway and WebSockets. The summary repeated the HTTP-only advice, which leaves PROXYGATE open and does not stop ICM2SHELL. Source: <https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/>

~~~diff
- - **If you can't patch today, close the path.** Restrict listeners with IP allowlists, allowlist the paths the Web Dispatcher forwards,
+ ... y, close the path.** Restrict listeners with IP allowlists, including the SAP Gateway ports (33NN and 48NN), tighten `prxyinfo`, turn off WebSocket support if you can liv ...
~~~

**CENTRAL** ausearch pipeline pairs each command with the wrong parent process. ausearch prints an event's records last to first, so SYSCALL comes after EXECVE. The original printed the previous event's SYSCALL line, giving the wrong parent, and grep then dropped it. The new version puts both on one line. Tested on sample output. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/src/ausearch-report.c>

~~~diff
-   awk '/^type=SYSCALL/ {ppid=$0} /^type=EXECVE/ {print ppid; print}' | \
+   awk '/^type=EXECVE/ {cmd=$0} /^type=SYSCALL/ {print $0 " " cmd; cmd=""}' | \
~~~

**MODERATE** Embedded Web Dispatchers live in the (A)SCS instance, not an ABAP instance. The integrated Web Dispatcher is part of the (A)SCS instance and runs as its own process there. Someone looking in ABAP instances, or trusting that no process exists, would miss it. _Medium confidence._ Source: <https://blogs.sap.com/2021/05/09/landscape-architecture-sap-web-dispatcher-deployment/>

~~~diff
- Newer releases can run a Web Dispatcher inside an ABAP instance. Some S/4HANA and Fiori front-end designs use one, and it is easy to miss because no separate `sapwebdisp` ...
+ Newer releases can run a Web Dispatcher inside the (A)SCS instance. Some S/4HANA and Fiori front-end designs use one, and it is easy to miss because it has no instance or ...
~~~

**MODERATE** Patch order omits systems exposed through the SAP Gateway. PROXYGATE needs only network access to the gateway, not to the Web Dispatcher. Source: <https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/>

~~~diff
- 2. **NetWeaver systems reachable through those Dispatchers**, or directly exposed.
+ 2. **NetWeaver systems reachable through those Dispatchers**, or directly exposed, including through an SAP Gateway port.
~~~

**MODERATE** Add the SAP Gateway process to the parent list for the shell hunt. PROXYGATE runs commands through the SAP Gateway, whose main process is gwrd. The list had every SAP process except the one this flaw attacks. Source: <https://help.sap.com/saphelp_nw73/helpdata/en/48/ace69b3b1e35bae10000000a42189d/content.htm>

~~~diff
- Watch these parent process names: `icman`, `disp+work`, `jstart`, `sapwebdisp`, and `sapstartsrv`.
+ Watch these parent process names: `icman`, `gwrd` (the SAP Gateway), `disp+work`, `jstart`, `sapwebdisp`, and `sapstartsrv`.
~~~

**MODERATE** Defender query omits gwrd and the Windows name of sapstartsrv. Shells spawned by the SAP Gateway, or by sapstartsrv on Windows, would not match the query. Source: <https://help.sap.com/saphelp_nw73/helpdata/en/48/ace69b3b1e35bae10000000a42189d/content.htm>

~~~diff
- in~ ("icman","disp+work","jstart","sapwebdisp","sapstartsrv",
-                                        "icman.exe","disp+work.exe","jstart.exe","sapwebdisp.exe")
+ in~ ("icman","gwrd","disp+work","jstart","sapwebdisp","sapstartsrv",
+                                        "icman.exe","gwrd.exe","disp+work.exe","jstart.exe","sapwebdisp.exe","sapstartsrv.exe")
~~~

**COSMETIC** Keep the 'not listing CVE IDs' line consistent with the corrected intro. The corrected intro now names the four CVEs, so this sentence would contradict it. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/89xxx/CVE-2026-89103.json>

~~~diff
- I am **not** going to list CVE IDs, SAP Note numbers, affected kernel or support package levels, or exploitation status.
+ Beyond the CVE IDs above, I am **not** going to list SAP Note numbers, affected kernel or support package levels, or exploitation status.
~~~

**COSMETIC** Same consistency fix in the look-up list. Follows from the corrected intro. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/89xxx/CVE-2026-89103.json>

~~~diff
- - **The CVE IDs and SAP Security Note numbers.** Pull them
+ - **The SAP Security Note number for each CVE.** Pull them
~~~

### Cisco Expressway Under Active Attack: Find Exposure, Patch, and Hunt Lateral Movement

`2026-11-21-cisco-expressway-under-active-attack-find-exposure-patch-and-hunt-lateral-movement`

**HARMFUL** Flow baseline lists E-to-C traversal as normal; the C opens it. The traversal connection is opened by Expressway-C outbound to Expressway-E, never the other way round. Writing E-to-C connections down as normal hides the exact pivot this post hunts for. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
-   allowed_outbound_internal:
-     - dest: expressway_c        # traversal zone
- (1 more lines)
+   allowed_outbound_internal: []   # the C opens the traversal zone, so the E starts nothing inward
~~~

**HARMFUL** Flow baseline: add the C-to-E traversal connection. The traversal connection is opened by Expressway-C outbound to Expressway-E, never the other way round. The baseline needs the connection on the side that starts it. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
+   allowed_outbound_dmz:
+     - dest: expressway_e        # traversal zone, opened by the C
+ (1 more lines)
~~~

**HARMFUL** Hunt rule excludes E-to-C connections, the likeliest pivot. The traversal connection is opened by Expressway-C outbound to Expressway-E, never the other way round. A compromised E connecting to the C is a finding, but the post tells readers to filter it out. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
- The highest-signal query is **Expressway-E initiating connections to internal addresses other than Expressway-C.**
+ ... st-signal query is **Expressway-E initiating connections to any internal address, Expressway-C included.** The C opens the traversal connection, so the E has no reason to ...
~~~

**HARMFUL** Splunk hunt filters out E-to-C connections. The query drops connections from the E to the C, which the design never produces and which would be the natural second hop. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
-     NOT dest_ip IN ("10.20.5.10","10.20.5.11","10.50.0.53","10.50.0.123")
+     NOT dest_ip IN ("10.50.0.53","10.50.0.123")
~~~

**HARMFUL** Sentinel hunt filters out E-to-C connections. Same as the Splunk query: connections started by the E toward the C are hidden. Fixed in 2 places; the first is shown. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
- let Allowed = dynamic(["10.20.5.10","10.20.5.11","10.50.0.53","10.50.0.123"]);
+ let Allowed = dynamic(["10.50.0.53","10.50.0.123"]);
~~~

**HARMFUL** Egress advice opens an unneeded DMZ-to-inside path. The traversal connection is opened by Expressway-C outbound to Expressway-E, never the other way round. Following the post opens the internal firewall from the DMZ to the internal Expressway, which is also affected by this CVE. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
- Your Expressway-E should be able to reach Expressway-C on traversal ports, plus DNS/NTP/syslog. It should not be able to reach anything else internal.
+ The Expressway-C opens the traversal connection outbound to the E, so no inbound ports are needed on the internal firewall for it. Your Expressway-E should be able to rea ...
~~~

**HARMFUL** Example policy permits the DMZ host to connect to Expressway-C. The two permit lines open an inbound hole that Cisco says is not needed, toward a device with the same root flaw. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
- permit tcp host 10.50.1.10 host 10.20.5.10 eq <traversal-port>
- permit tcp host 10.50.1.11 host 10.20.5.11 eq <traversal-port>
+ # No permit toward Expressway-C: it opens the traversal connection itself,
+ # and a stateful firewall allows the return traffic
~~~

**MODERATE** Traversal direction reversed: the C connects out to the E (intro). The traversal connection is opened by Expressway-C outbound to Expressway-E, never the other way round. The post says the internal firewall already expects the E to talk inward, which is the opposite of the design. Source: <https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html>

~~~diff
- ... he Expressway-E must be reachable from the internet, and it has a trusted path inward. An attacker who controls an Expressway-E holds a pre-authorized pivot point. It's a ...
+ ... he Expressway-E must be reachable from the internet, and it shares a trusted session with the inside: the Expressway-C opens the traversal connection outbound to it. An a ...
~~~

**COSMETIC** Syslog host in the example policy is not a valid IP address. An IPv4 octet cannot be 514 (the maximum is 255), so a firewall rejects the line. Source: <https://raw.githubusercontent.com/python/cpython/main/Lib/ipaddress.py>

~~~diff
- permit udp host 10.50.1.10 host 10.50.0.514 eq 514
+ permit udp host 10.50.1.10 host 10.50.0.51 eq 514
~~~

**COSMETIC** Comment describes a second handshake the script never makes. The code stores only the first 120 characters of the PEM text. There is no second handshake and no subject or issuer parsing. Source: <https://raw.githubusercontent.com/python/cpython/main/Doc/library/ssl.rst>

~~~diff
-                 # Parse subject/issuer via a second handshake with verification off
-                 # but cert decoding on; fall back gracefully if unavailable.
+                 # Keep a short PEM prefix as a comparison marker. It does not decode
+                 # the subject or issuer; use openssl x509 on the full cert for that.
~~~

### Ivanti Credential Abuse and Storm-3429: Audit Entra ID Service Principals

`2026-12-22-ivanti-credential-abuse-and-storm-3429-audit-entra-id-service-principals`

**HARMFUL** Script skips credentials stored on the service principal itself. The text says to check both the app registration and the service principal, but the code only reads the app registration. Microsoft says this actor adds secrets to service principals, so a planted secret would not show up. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
-   foreach ($pw in $app.PasswordCredentials) {
+   $spCreds = Get-MgServicePrincipal -ServicePrincipalId $sp.Id -Property Id,PasswordCredentials,KeyCredentials
+   foreach ($pw in @($app.PasswordCredentials; $spCreds.PasswordCredentials) | Where-Object KeyId) {
~~~

**HARMFUL** Script skips certificates stored on the service principal itself. Same gap for certificates. The service principal has its own key credentials, which the script never reads. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
-   foreach ($kc in $app.KeyCredentials) {
+   foreach ($kc in @($app.KeyCredentials; $spCreds.KeyCredentials) | Where-Object KeyId) {
~~~

**HARMFUL** Credential review starts too late. Microsoft saw activity on December 18 and advises starting from December 17. A secret planted on the 18th would not be flagged. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
- - **Created on or after December 19, 2026** and not tied to a change ticket
+ - **Created on or after December 17, 2026** and not tied to a change ticket
~~~

**HARMFUL** Audit query starts after the first attacker activity. The time filter leaves out December 18, when Microsoft saw the first sign-in. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
- | where TimeGenerated >= datetime(2026-12-19)
+ | where TimeGenerated >= datetime(2026-12-17)
~~~

**HARMFUL** Rolling baseline can absorb the attacker's own IP addresses. The baseline ended three days before the query runs. Run on the post's date it already includes December 18, and later runs include the whole wave, so attacker addresses count as known and drop out of the results. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
- let recent = 3d;
+ let huntStart = datetime(2026-12-17);   // Microsoft's suggested start for this campaign
~~~

**HARMFUL** Rolling baseline can absorb the attacker's own IP addresses. Fixes the baseline to the 30 days before the campaign began, so attacker sign-ins can't become part of it. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
-   | where TimeGenerated between (ago(lookback) .. ago(recent))
+   | where TimeGenerated between ((huntStart - lookback) .. huntStart)
~~~

**HARMFUL** Rolling baseline can absorb the attacker's own IP addresses. Hunts from the fixed campaign date to now instead of only the last three days. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
- | where TimeGenerated >= ago(recent)
+ | where TimeGenerated >= huntStart
~~~

**HARMFUL** Takeaway repeats the late start date. Repeats the start date that misses the first day of activity. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
- - Hunt from at least December 19, 2026 forward,
+ - Hunt from at least December 17, 2026 forward,
~~~

**MODERATE** Activity started December 18, not December 19. Microsoft's own write-up gives a first successful sign-in on December 18 at 08:13 UTC. December 19 is when the wider wave began. Source: <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>

~~~diff
- with activity observed since December 19, 2026.
+ with the first confirmed sign-in on December 18, 2026.
~~~

### Patching the OpenWrt uhttpd Root Flaw and Hunting for Compromise

`2026-12-23-patching-the-openwrt-uhttpd-root-flaw-and-hunting-for-compromise`

**HARMFUL** Internet scan can't recognise a default LuCI page (nmap options). OpenWrt's front page has no title, only a browser redirect, so nmap prints "Site doesn't have a title" and the filter for "luci" finds nothing on an exposed router. Asking for the LuCI path returns a header that names LuCI. Source: <https://raw.githubusercontent.com/openwrt/luci/openwrt-25.12/modules/luci-base/ucode/dispatcher.uc>

~~~diff
-   --script http-title,ssl-cert \
+   --script http-headers,ssl-cert \
+   --script-args http-headers.path=/cgi-bin/luci/,http-headers.useget=1 \
~~~

**HARMFUL** Internet scan can't recognise a default LuCI page (filter). Matches the header that LuCI's login page sends, with enough lines above it to show the host. Source: <https://raw.githubusercontent.com/openwrt/luci/openwrt-25.12/modules/luci-base/ucode/dispatcher.uc>

~~~diff
- # Quick filter for LuCI fingerprints
- grep -i -B6 "luci" wan-luci-scan.nmap
+ # Quick filter: LuCI's login page sends an X-LuCI-Login-Required header
+ grep -i -B15 "x-luci" wan-luci-scan.nmap
~~~

**HARMFUL** Spot check silently skips IPv6 addresses. The list holds IPv6 addresses, but a bare one in a URL is invalid. curl fails, its error is hidden, and the router looks unexposed. Confirmed: curl exits with code 3. Source: <https://raw.githubusercontent.com/curl/curl/master/docs/URL-SYNTAX.md>

~~~diff
+   case "$ip" in *:*) host="[$ip]" ;; *) host="$ip" ;; esac   # IPv6 needs brackets
~~~

**HARMFUL** Spot check silently skips IPv6 addresses. Uses the bracketed form, so IPv6 targets are really tested. Source: <https://raw.githubusercontent.com/curl/curl/master/docs/URL-SYNTAX.md>

~~~diff
-     if curl -sk -m 5 "$scheme://$ip/cgi-bin/luci" | grep -qi "luci"; then
-       echo "EXPOSED: $scheme://$ip"
+     if curl -sk -m 5 "$scheme://$host/cgi-bin/luci" | grep -qi "luci"; then
+       echo "EXPOSED: $scheme://$host"
~~~

**HARMFUL** LuCI's login page returns 403, which the post doesn't count as reachable. LuCI answers a visitor who isn't logged in with 403. A reader looking only for 200 or a redirect would take 403 as blocked, when the router is fully reachable. Source: <https://raw.githubusercontent.com/openwrt/luci/openwrt-25.12/modules/luci-base/ucode/dispatcher.uc>

~~~diff
- every one of those requests should time out or be refused. Getting an HTTP 200 or a redirect from a guest network means that network can reach
+ every one of those requests should time out or be refused, which the script prints as `HTTP 000`. Any other code from a guest network, including the `403` that LuCI sends ...
~~~

**HARMFUL** On-device check for port 80/443 rules never matches. OpenWrt uses the musl C library, whose pattern matching has no `\b`: it reads it as a plain letter b. The check prints nothing even when a rule opens port 80 or 443 to the internet. _Medium confidence._ Source: <https://raw.githubusercontent.com/kraj/musl/master/src/regex/regcomp.c>

~~~diff
- uci show firewall | grep -E "(dest_port|src_dport)='?[^']*\b(80|443)\b"
+ uci show firewall | grep -E "(dest_port|src_dport)=(.*[^0-9])?(80|443)([^0-9]|$)"
~~~

**HARMFUL** DNS tampering check looks for a line OpenWrt never writes. dnsmasq's upstream servers are stored as `list server`, and the file is in export format, so neither old pattern can match. A changed DNS server would go unseen. The new one also covers address overrides and DNS set on an interface. Source: <https://raw.githubusercontent.com/openwrt/openwrt/openwrt-25.12/package/network/services/dnsmasq/files/dhcp.conf>

~~~diff
- grep -E "dhcp\..*\.server=|option server" uci-export.txt
+ grep -E "(list|option) (server|address|dns|dhcp_option) " uci-export.txt
~~~

### Synology NAS Ransomware Exploiting an Old DSM Flaw: Find, Patch, and Hunt

`2026-11-04-synology-nas-ransomware-exploiting-an-old-dsm-flaw-find-patch-and-hunt`

**HARMFUL** Audit script marks unpatched NAS devices OK: it ignores the update number. The fix is an update number inside a build and differs per DSM branch (for example 7.2.2-72806-1 and 7.2.1-69057-6). A single minimum build marks an unpatched 72806 as OK, and flags a patched 69057 as vulnerable. Fixed in 6 places; the first is shown. Source: <https://www.synology.com/security/advisory/Synology_SA_24_20>

~~~diff
-         status = "OK" if build >= MIN_BUILD else "VULNERABLE - PATCH NOW"
+         fix = int(info.get("smallfixnumber", "0") or 0)
+         if build in FIXED:
+ (5 more lines)
~~~

### Django4Shell: Finding Exposed GeoDjango Apps, Patching Fast, and Hunting for RCE

`2026-12-03-django4shell-finding-exposed-geodjango-apps-patching-fast-and-hunting-for-rce`

**HARMFUL** Repo search never looks for RasterField, and stops at the first empty result. The affected field isn't in any search pattern, so an exposed app can look clean. With set -e the script also exits as soon as one search has no match, skipping the later sections (reproduced). Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- set -euo pipefail
+ set -uo pipefail   # no -e: rg exits 1 when it finds nothing
+ echo
+ (2 more lines)
~~~

**HARMFUL** Exposure ranking puts unaffected geometry forms first. The list sends teams to geometry forms, which the advisory says were not affected, and never mentions RasterField. Teams would work the wrong apps first. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- - **Highest:** public-facing forms using GIS form fields (e.g., "drop a pin for your delivery location").
- - **High:** `GISModelAdmin` or map widgets in the admin. Admin sits behind auth, but admin credentials get phished, reused, and shared more often than anyone admits.
- (2 more lines)
+ - **Highest:** `RasterField` models that take outside input through a `ModelForm` or a writable model serializer.
+ - **High:** `RasterField` models registered in the admin. Admin sits behind auth, but admin credentials get phished, reused, and shared more often than anyone admits.
+ (2 more lines)
~~~

**HARMFUL** 'Most effective stopgap' turns off inputs the flaw doesn't use. Geometry fields weren't affected, so removing them leaves the real path open while the team believes it is covered. Excluding RasterField is part of Django's own fix. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- **Temporarily disable public geometry inputs.** If a public form accepts geometry and the feature isn't business-critical, use a feature flag to remove it for a few days. ...
+ **Stop accepting untrusted raster input.** Mark every `RasterField` as `editable=False`, which keeps it out of the admin and `ModelForm`s unless a form lists it explicitl ...
~~~

**HARMFUL** Geometry pre-validation is presented as a stopgap for this CVE. The control guards a field type the advisory rules out. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- **Pre-validate geometry strictly, before GeoDjango parses it.** If your form
+ **Pre-validate geometry strictly, as general hardening.** This one does nothing for CVE-2026-124827, because geometry fields weren't affected. Still, if your form
~~~

**HARMFUL** Caveat says the geometry filter 'may or may not' block the exploit; it can't. The path was published on December 2 and doesn't involve geometry fields at all. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- A big caveat applies here. Since we don't know the exact vulnerable path, this may or may not block the specific exploit. If the bug lives in SRID transformation or in la ...
+ To repeat the caveat: this doesn't block the Django4Shell exploit, which goes through `RasterField`. It does reflect
~~~

**HARMFUL** Checklist tells unpatched teams to turn off the wrong inputs. Turning off geometry inputs leaves the RasterField path open. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- restrict admin access, flag off public geometry inputs, and harden the runtime
+ restrict admin access, stop accepting untrusted `RasterField` input, and harden the runtime
~~~

**CENTRAL** The flaw is in RasterField assignment, not GeoDjango forms in general. Django's December 2 advisory names RasterField and rules out geometry fields. The post sends readers after the wrong fields. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- The critical one could allow remote code execution through **GeoDjango form validation**.
+ The headline one could allow remote code execution when untrusted raster data is assigned to a GeoDjango **`RasterField`**. Django says that was reachable by default thro ...
~~~

**CENTRAL** Attack surface row names the wrong thing. The advisory limits the flaw to RasterField, which only works on PostGIS. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- | Attack surface | GeoDjango form validation |
+ | Attack surface | Untrusted raster data assigned to a `RasterField` (PostGIS only) |
~~~

**CENTRAL** kubectl exec without -i passes no script, so the check prints nothing. Without -i, kubectl doesn't forward stdin, so python reads an empty script and exits 0. Every pod shows a heading with no result and no error. Source: <https://raw.githubusercontent.com/kubernetes/kubectl/master/pkg/cmd/exec/exec.go>

~~~diff
- kubectl exec -n "$ns" "$name" -- python -
+ kubectl exec -i -n "$ns" "$name" -- python -
~~~

**CENTRAL** Checklist leaves out RasterField. Matches the checklist to the field the advisory names. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- - [ ] Code-search for `django.contrib.gis`, GIS form fields, map widgets, and `GISModelAdmin`
+ - [ ] Code-search for `RasterField` first, then `django.contrib.gis` more broadly
~~~

**MODERATE** CVE record scores the flaw 8.8 (high), not 9.0 (critical). The Django project's own CVE record gives 8.8 (v3.1) and 8.7 (v4.0), and Django rates it high. The 9.0 comes from news coverage. _Medium confidence._ Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/124xxx/CVE-2026-124827.json>

~~~diff
- tracked as **CVE-2026-124827** with a **CVSS score of 9.0**, fits that pattern.
+ tracked as **CVE-2026-124827** with a **CVSS score of 8.8**, fits that pattern.
~~~

**MODERATE** Table repeats the 9.0 critical score. Same as above: the CVE record says 8.8, high. _Medium confidence._ Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/124xxx/CVE-2026-124827.json>

~~~diff
- | CVSS | 9.0 (critical) |
+ | CVSS | 8.8 (high) |
~~~

**MODERATE** The vulnerable code path was already public. The advisory states the path, and it is none of the guesses listed. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- - The exact vulnerable code path (geometry deserialization, SRID transformation, widget handling, or something else).
+ - Whether any of your models use `RasterField`, and what can write to it.
~~~

**MODERATE** Inventory goal should single out RasterField. Only RasterField models are exposed to this CVE. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- and **which of those actually use GeoDjango**.
+ and **which of those actually use GeoDjango, `RasterField` in particular**.
~~~

**MODERATE** Poetry caret for 6.0.11 can move the project to Django 6.1. A caret allows anything below 7.0, so ^6.0.11 installs 6.1.x rather than staying on 6.0. A tilde keeps the branch. Source: <https://raw.githubusercontent.com/python-poetry/poetry/main/docs/dependency-specification.md>

~~~diff
- # or ^6.0.11 / ^5.2.20 for your branch
+ # or ~6.0.11 / ~5.2.20 to stay on your branch
~~~

**MODERATE** Strict point field rejects input from Django's default map widget. The default OpenLayersWidget submits coordinates in EPSG:3857 metres, so nearly every real pin fails the degree range check. Source: <https://raw.githubusercontent.com/django/django/5.2.19/django/contrib/gis/forms/widgets.py>

~~~diff
-     """Accept only {"type": "Point", "coordinates": [lon, lat]} in WGS84."""
+     """Accept only {"type": "Point", "coordinates": [lon, lat]} in WGS84.
+     Rejects the default OpenLayers widget's input, which is in EPSG:3857, not degrees.
+ (1 more lines)
~~~

**MODERATE** Falco rule doesn't catch workers that show up as python, despite the text. proc.aname[2] checks the grandparent against the same name list, so a worker and master both named python match nothing. The parent's command line still contains the server name. Source: <https://raw.githubusercontent.com/falcosecurity/libs/master/userspace/libsinsp/sinsp_filtercheck_thread.cpp>

~~~diff
-     and (proc.pname in (django_server_procs) or proc.aname[2] in (django_server_procs))
+     and (proc.pname in (django_server_procs) or proc.aname[2] in (django_server_procs)
+          or proc.pcmdline contains "gunicorn" or proc.pcmdline contains "uwsgi"
+ (1 more lines)
~~~

**MODERATE** Text credits the ancestor check with handling python-named workers. The ancestor check compares names only, so it can't solve the problem described. Source: <https://raw.githubusercontent.com/falcosecurity/libs/master/userspace/libsinsp/sinsp_filtercheck_thread.cpp>

~~~diff
- which is why the ancestor check (`proc.aname[2]`) is included.
+ which is why the rule also checks the parent's command line (`proc.pcmdline`).
~~~

**MODERATE** Log hunt looks only at geometry endpoints. The exposed inputs are raster ones. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- validation errors on endpoints that accept geometry:
+ validation errors on endpoints that accept raster data, the admin included:
~~~

**MODERATE** Comment on the log query points at geometry endpoints. Keeps the query's description in line with the affected field. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- # nginx combined log: POSTs with 500s to likely geometry endpoints, top offenders
+ # nginx combined log: POSTs with 500s to likely GIS endpoints, top offenders
~~~

**MODERATE** Log query pattern leaves out raster endpoints. The pattern skips paths named after the affected data type. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- 'admin|location|geo|map|area|boundary'
+ 'admin|raster|location|geo|map|area|boundary'
~~~

**MODERATE** Checklist still treats the vulnerable path as unknown. The path is now stated in the post. Source: <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>

~~~diff
- - [ ] Read the advisory for the other six vulnerabilities and the exact vulnerable path
+ - [ ] Read the advisory for the other six vulnerabilities
~~~

**COSMETIC** Calls the flaw critical where Django rates it high. Keeps the severity wording consistent with the CVE record. _Medium confidence._ Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/124xxx/CVE-2026-124827.json>

~~~diff
- Don't wait on feed latency for a critical, though.
+ Don't wait on feed latency for a flaw like this, though.
~~~

### SoftSeal: How Attackers Spoofed 100+ Brands Through Microsoft 365

`2026-12-15-softseal-how-attackers-spoofed-100-brands-through-microsoft-365`

**HARMFUL** SoftSeal used the brands' real domains, which the post never says. Guardio published this the day before the post. Without it, a reader hunts for lookalike senders, and every query, rule and script here skips real SoftSeal mail. Source: <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>

~~~diff
- That's the confirmed scope. The exact mechanics of the Microsoft 365 abuse (which feature, which header path, and whether and how Microsoft has fixed it) should be checke ...
+ That's the confirmed scope. One detail decides how you hunt for it: the forged mail carried the brand's **exact domain** in both `From:` and `Return-Path`, and it passed ...
~~~

**HARMFUL** Query 1 filters out the SoftSeal messages it claims to find. The query drops any message whose From domain is github.com, cisco.com and so on. SoftSeal mail had exactly those domains, so an empty result would be read as "not targeted". Source: <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>

~~~diff
- This is the highest-yield query. It finds messages where the display name claims a brand from the SoftSeal list (plus a few perennial favorites) but the `From:` domain is ...
+ This query finds messages where the display name claims a brand from the SoftSeal list (plus a few perennial favorites) but the `From:` domain isn't that brand's. It catc ...
~~~

**HARMFUL** Query 4 leaves out clicks on SoftSeal messages. The Suspect list excludes the exact brand domains, so users who clicked a SoftSeal link would not appear and would not get their sessions revoked. Source: <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>

~~~diff
- Scope the exposure by joining suspicious messages to Safe Links click telemetry:
+ ... by joining suspicious messages to Safe Links click telemetry. Like Query 1, this skips mail that used a brand's exact domain, so for SoftSeal messages replace `Suspect` w ...
~~~

**HARMFUL** Triage script reports no findings on a SoftSeal message. SoftSeal mail has matching From and Return-Path domains, so all four checks pass and the script prints "None". Tested with a sample built from Guardio's headers: the old script found nothing, the new check fires. Source: <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>

~~~diff
+     # 5. SoftSeal: aligned brand domain, relayed through an unrelated tenant's connector.
+     #    Real hybrid tenants also show HybridOnPrem, so compare the tenant with From.
+ (4 more lines)
~~~

**HARMFUL** Transport rule exempts the domains SoftSeal forged. ExceptIfSenderDomainIs lists github.com, cisco.com and the rest. SoftSeal mail came "from" those domains, so the rule named after the campaign lets it through. Source: <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>

~~~diff
- This is a blunt control, and blunt is the right tool when a campaign is running at tens of millions of messages. It works on the raw `From` header, so it sees the display ...
+ This is a blunt control for brand names on unaffiliated domains. It works on the raw `From` header, so it sees the display name. It would not have stopped SoftSeal, becau ...
~~~

**HARMFUL** Rule name implies it blocks SoftSeal. An admin who later sees a rule named SoftSeal would think that campaign is covered. It is not. Source: <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>

~~~diff
- New-TransportRule -Name "SoftSeal - Brand display name from unaffiliated sender" `
+ New-TransportRule -Name "Brand display name from unaffiliated sender" `
~~~

**CENTRAL** SoftSeal did not work through the display-name gap. The campaign forged the domain itself and got SPF and DMARC passes for it. It did not rely on a brand display name over an unrelated domain. Source: <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>

~~~diff
- SoftSeal was effective because it exploited that gap at scale through infrastructure people trust.
+ SoftSeal went further: it got Microsoft's own infrastructure to vouch for the brand's real domain, so even the authenticated domain was false.
~~~

**CENTRAL** Purge step fails without the search-only session switch. Microsoft requires this switch for purge actions since August 2025. With a plain connection the cleanup step in the middle of an incident does not work. Source: <https://learn.microsoft.com/en-us/powershell/module/exchangepowershell/new-compliancesearchaction>

~~~diff
- Connect-IPPSSession
+ Connect-IPPSSession -EnableSearchOnlySession   # needs ExchangeOnlineManagement 3.9.0 or later
~~~

### SCKit and ScreenConnect: Finding Exposed MSP Instances and Hunting Rogue Clients

`2026-11-12-sckit-and-screenconnect-finding-exposed-msp-instances-and-hunting-rogue-clients`

**HARMFUL** The flaw is in the ScreenConnect client, not the server. The post sends responders to internet-facing servers. The CVE record, public since September, says servers are not affected, so the exposed technician machines would go unchecked. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/84xxx/CVE-2026-84869.json>

~~~diff
- If an on-prem server was internet-facing and unpatched at any point during the campaign window, **treat it as potentially compromised**. An in-place upgrade overwrites fi ...
+ The vulnerable part is the ScreenConnect **client**, not the server: ConnectWise says servers are not impacted. A malicious guest can get a file transferred and run throu ...
~~~

**HARMFUL** Firewalling the web interface does not mitigate this flaw. The attack comes from a guest inside a session, so limiting who reaches the login page does not stop it. ConnectWise published a different interim step. Source: <https://connectwise.com/company/trust/security-bulletins/2026-09-08-screenconnect-bulletin>

~~~diff
- Restricting access takes minutes, while forensic imaging takes longer.
+ ... g access takes minutes, while forensic imaging takes longer. It doesn't fix the client flaw, though. If you can't update yet, ConnectWise's temporary mitigation is to des ...
~~~

**HARMFUL** Upgrading the server alone leaves technicians vulnerable. The fix is in the client. ConnectWise tells partners to reinstall host clients and update access agents after the upgrade; the post stops at the admin console version. Source: <https://connectwise.com/company/trust/security-bulletins/2026-09-08-screenconnect-bulletin>

~~~diff
- 3. **Patch to the fixed version listed in the ConnectWise advisory.** Verify the version in the admin console afterward.
+ 3. **Upgrade to ScreenConnect 26.6.5 or later, then update the clients.** Reinstall the host client on every technician workstation and update the access agents, because ...
~~~

**HARMFUL** Cloud customers must also reinstall host clients. ConnectWise upgraded cloud instances automatically but left the client updates to customers. A cloud customer reading this would believe the patch was done. Source: <https://connectwise.com/company/trust/security-bulletins/2026-09-08-screenconnect-bulletin>

~~~diff
- Don't assume. Even if the vendor patched your cloud instance, you still need to run the hunting steps below,
+ Don't assume. Even if the vendor patched your cloud instance, you still need to reinstall host clients and update access agents yourself, and run the hunting steps below,
~~~

**HARMFUL** Summary step 2 omits the client update. Readers who use only the summary would still upgrade the server and stop. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/84xxx/CVE-2026-84869.json>

~~~diff
- 2. Contain exposure, preserve evidence, then patch to the fixed version in the ConnectWise advisory.
+ 2. Contain exposure, preserve evidence, then upgrade to 26.6.5 or later and update every host client and access agent.
~~~

**MODERATE** Scope note leaves out the affected version and where the flaw is. The bulletin had been public for two months. The rest of the post now relies on the version and on the flaw being client-side, so the note has to agree. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/84xxx/CVE-2026-84869.json>

~~~diff
- The public summary I'm working from doesn't list affected version ranges, fixed builds, or the exact technical mechanics of CVE-2026-84869. **Confirm those details in the ...
+ ConnectWise's bulletin says versions before **26.6.5** are affected, and that the flaw is in the ScreenConnect client rather than the server. **Confirm the details in the ...
~~~

**MODERATE** Takeaway blames unpatched servers only. Keeps the conclusion in line with where the flaw is. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/84xxx/CVE-2026-84869.json>

~~~diff
- The answer is usually inventory: forgotten servers, unclear ownership,
+ The answer is usually inventory: forgotten servers, technician clients that were never updated after the server was, unclear ownership,
~~~

**COSMETIC** Reword the order heading to match the client-side flaw. The steps now cover clients as well as the server. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/84xxx/CVE-2026-84869.json>

~~~diff
- Here is the order I recommend for an exposed, unpatched on-prem server:
+ Here is the order I recommend for an on-prem deployment that is still unpatched:
~~~

### Patching PostgreSQL's 22-Year-Old Type Confusion RCE the Right Way

`2026-11-14-patching-postgresql-s-22-year-old-type-confusion-rce-the-right-way`

**HARMFUL** Temporary objects are enough to trigger the PostgreSQL flaw. The post says the advisory leaves this open and calls TEMPORARY optional. PostgreSQL's own CVE record says temporary objects suffice, and PUBLIC holds TEMPORARY by default, so on any version every role that can connect qualifies unless it was revoked. Fixed in 5 places; the first is shown. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/6xxx/CVE-2026-6460.json>

~~~diff
- - **Precondition:** an authenticated database user with the ability to create objects
+ - **Precondition:** an authenticated database user with the ability to create objects, temporary ones included
~~~

**MODERATE** Stale .so scan lists freshly patched modules on Debian and Ubuntu. Debian packages clamp file times to one build timestamp, so contrib modules have exactly the same mtime as the postgres binary, and '! -newer' matches equal times. The scan can then never come back clean as the checklist requires. Reproduced locally with dpkg-deb; the replacement lists only strictly older files. Source: <https://raw.githubusercontent.com/guillemj/dpkg/main/man/dpkg-deb.pod>

~~~diff
- find "$LIBDIR" -name '*.so' ! -newer "$POSTGRES_BIN" -printf '%TY-%Tm-%Td  %p\n' | sort
+ # Strictly older than the server binary (files from the same package can share its timestamp)
+ CUTOFF=$(( $(stat -c '%Y' "$POSTGRES_BIN") - 1 ))
+ (1 more lines)
~~~

**MODERATE** Egress rules drop the postgres user's own loopback traffic. The rules accept only 10.0.0.0/8 and established flows before the drop, so new connections by postgres to localhost are dropped. PostgreSQL 14 and earlier send statistics over a UDP socket on localhost, and a local DNS stub breaks too. Source: <https://raw.githubusercontent.com/postgres/postgres/REL_14_STABLE/src/backend/postmaster/pgstat.c>

~~~diff
+ nft add rule inet pgegress out meta skuid $PG_UID oifname "lo" accept
~~~

**COSMETIC** CREATE audit query also returns roles that cannot log in. The query has no filter on rolcanlogin; it returns every non-superuser role and shows can_login as a column. Source: <https://raw.githubusercontent.com/postgres/postgres/REL_18_STABLE/doc/src/sgml/system-views.sgml>

~~~diff
- This query lists every non-superuser login-capable role that can create objects
+ This query lists every non-superuser role that can create objects
~~~

### Optimizely Script Hijack Hit 178 Sites and Your Third-Party JavaScript Needs Guardrails

`2026-11-17-optimizely-script-hijack-hit-178-sites-and-your-third-party-javascript-needs-guardrails`

**HARMFUL** Canary test misses base64 data unless the value is encoded alone. Base64 output depends on byte position, so a card number inside a larger encoded string does not contain base64(card number). In a local test the original needles matched 120 of 900 encoded payloads. The script would print 'No canary leakage detected' while a btoa(JSON) skimmer ran. The replacement matched all 900. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/mdn/content/main/files/en-us/glossary/base64/index.md>

~~~diff
-   const b64 = Buffer.from(value).toString('base64');
+ // Base64 text shifts with the value's position in the encoded string, so build the
+ // part that stays constant at each of the three possible byte alignments.
+ (7 more lines)
~~~

**HARMFUL** Playwright cannot read some beacon bodies in Chromium, so leaks go unseen. The request event fires for sendBeacon, but Playwright's own test suite marks reading its body as failing in Chromium. The script would inspect an empty body and report no leak for the exact exfiltration method the post names. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/microsoft/playwright/main/tests/page/network-post-data.spec.ts>

~~~diff
- page.on('request', req => inspect('http', req.url(), req.postData()));
+ page.on('request', req => {
+   const body = req.postData();
+ (7 more lines)
~~~

**HARMFUL** CSP collector gets no reports from Chrome without CORS support. The policy sends reports to another origin through report-to. Browsers that support report-to ignore report-uri and send a CORS preflight first. The Flask app answers it without CORS headers, so those browsers never deliver a report and the detection stays silent. Source: <https://developer.chrome.com/docs/capabilities/web-apis/reporting-api.md>

~~~diff
+ # The collector is on another origin, so browsers using report-to send a CORS
+ # preflight first. Without these headers they never deliver a report.
+ (6 more lines)
~~~

**MODERATE** SRI check lets plain http:// scripts pass. The text says the build fails for any external script without integrity, but the code only looks at https:// and // sources, so an http:// script is never checked. Source: <https://raw.githubusercontent.com/python/cpython/v3.13.0/Doc/library/stdtypes.rst>

~~~diff
- if src.startswith(("https://", "//")):
+ if src.startswith(("https://", "http://", "//")):
~~~

### Dissecting Linux Auditd: Crafting Custom Rules for Security Monitoring and Forensics

`2026-09-28-dissecting-linux-auditd-crafting-custom-rules-for-security-monitoring-and-forensics`

**HARMFUL** Module rule misses finit_module, the call modprobe and insmod use (64-bit). kmod (modprobe, insmod) calls finit_module first and only falls back to init_module if that is unsupported, so the rule as printed logs nothing for a normal rootkit load. The audit project's own module rule lists both calls. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/rules/43-module-load.rules>

~~~diff
- -a always,exit -F arch=b64 -S init_module -S delete_module -k kernel_module_operations
+ -a always,exit -F arch=b64 -S init_module,finit_module -S delete_module -k kernel_module_operations
~~~

**HARMFUL** Module rule misses finit_module (32-bit). Same gap as the 64-bit rule. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/rules/43-module-load.rules>

~~~diff
- -a always,exit -F arch=b32 -S init_module -S delete_module -k kernel_module_operations
+ -a always,exit -F arch=b32 -S init_module,finit_module -S delete_module -k kernel_module_operations
~~~

**HARMFUL** Prose names init_module as the primary module-loading call. The explanation repeats the gap in the rule: current kmod loads modules with finit_module. Source: <https://raw.githubusercontent.com/kmod-project/kmod/master/libkmod/libkmod-module.c>

~~~diff
- We're monitoring the `init_module` and `delete_module` system calls. These are the primary ways kernel modules are loaded and unloaded.
+ We're monitoring the `init_module`, `finit_module` and `delete_module` system calls. These are the ways kernel modules are loaded and unloaded. Don't leave out `finit_mod ...
~~~

**HARMFUL** "-f 2 in auditd.conf" does not make logs immutable; it is the panic flag. The lock setting is -e 2, it goes in the rules, and it protects the rules only. -f 2 makes the kernel panic on critical audit errors. A reader would believe the logs were tamper-proof when they are not, and could make the host panic. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/auditctl.8>

~~~diff
- *   **Immutable Logs:** Configure `auditd` to make logs immutable (`-f 2` in `/etc/audit/auditd.conf`) to prevent attackers from deleting or altering audit trails. This r ...
+ *   **Immutable Rules:** Lock the loaded audit rules by putting `-e 2` in a file in `/etc/audit/rules.d/` (`augenrules` always places it last). After that, the rules can' ...
~~~

**MODERATE** auditd log is not immutable. auditd writes ordinary log files that root can delete or edit. Nothing in the audit system makes the log itself immutable; only the loaded rules can be locked. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/auditctl.8>

~~~diff
- provides a detailed, immutable log of system activities
+ provides a detailed log of system activities
~~~

**MODERATE** nc and nmap keys never appear because the catch-all rule matches first. An event is keyed by the first matching rule, so with the catch-all rules on top every nc or nmap run is logged as process_execution and "ausearch -k nc_execution" finds nothing. Without an arch field the 64-bit syscall numbers are also applied to 32-bit calls. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/auditctl.8>

~~~diff
- # Optional: Monitor specific tools often used by attackers (e.g., netcat, nmap)
- # This can be noisy, use judiciously.
- (2 more lines)
+ # Optional: Monitor specific tools often used by attackers (e.g., netcat, nmap)
+ # Keep these above the catch-all rules: the first rule that matches sets the key.
+ (2 more lines)
~~~

**MODERATE** ausearch line does not find failed logins for root. -ua matches the uid, euid or auid of the process, not the account being logged in to, and nothing limits it to authentication. It returns every failed event of any root process. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/ausearch.8>

~~~diff
-     # Find all failed authentications by a specific user (e.g., 'root')
-     ausearch -ua root -sv no
+     # Find all failed authentications (acct= in each record names the account tried)
+     ausearch -m USER_AUTH -sv no -i
~~~

**MODERATE** ausearch -x is the executable filter; exit codes use -e. -x searches by executable name, so the printed command looks for a program called "-13" and never matches a permission error. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/ausearch.8>

~~~diff
- ausearch -m SYSCALL -sv no -x -13
+ ausearch -m SYSCALL -sv no -e -13
~~~

### Crafting a Secure and Performant Message Queue with Rust and `io_uring

`2026-10-22-crafting-a-secure-and-performant-message-queue-with-rust-and-io-uring`

**HARMFUL** Append mode plus offset 0 breaks offset tracking after a restart. With O_APPEND Linux ignores the offset given to the write, so the offsets the queue records do not match where messages land. Starting at 0 on an existing file makes every recorded offset wrong. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/pread.2>

~~~diff
-             .append(true) // Always append to the end for new messages
-             next_write_offset: Mutex::new(0), // In a real system, you'd recover this from disk
+         // No O_APPEND here: on Linux it makes the kernel ignore the write offset
+         let end_of_file = file.metadata()?.len(); // Resume after any existing messages
+ (1 more lines)
~~~

**HARMFUL** Submitted buffer is freed while the kernel still reads it; fsync can run before the write. The queue stores a clone but hands the kernel a pointer to the original, which is freed on return: a use after free that can write garbage to the log. The fsync is not linked, so it may finish before the write. The calls ring.sq(), sq.submit(), buffer_select(fd) and four-argument Write::new do not exist. Source: <https://static.crates.io/crates/io-uring/io-uring-0.7.11.crate#src/opcode.rs>

~~~diff
-     pub fn submit_message(&self, message_data: Vec<u8>) -> io::Result<()> {
-         let mut sq = self.ring.sq();
- (17 more lines)
+     pub fn submit_message(&mut self, message_data: Vec<u8>) -> io::Result<()> {
+         let file_fd = types::Fd(self.queue_file.lock().unwrap().as_raw_fd());
+ (18 more lines)
~~~

**HARMFUL** Message is declared durable before its fsync has completed. The post says to acknowledge the producer when the write completes. That data may only be in the page cache, so a crash loses acknowledged messages. ring.cq() and cq.iter() also do not exist; completion() needs &mut self and is itself the iterator. Source: <https://raw.githubusercontent.com/axboe/liburing/master/man/io_uring_enter.2>

~~~diff
-     pub fn poll_completions(&self) -> io::Result<()> {
-         let mut cq = self.ring.cq();
- (8 more lines)
+     pub fn poll_completions(&mut self) -> io::Result<()> {
+         for cqe in self.ring.completion() {
+ (8 more lines)
~~~

**HARMFUL** Buffer lifetime advice must match the fixed code. In the original code pending_writes held a clone, so it did not keep the submitted buffer alive. Source: <https://static.crates.io/crates/io-uring/io-uring-0.7.11.crate#src/squeue.rs>

~~~diff
- Our `pending_writes` `VecDeque` helps with this by keeping the `Vec<u8>` alive.
+ Our `pending_writes` `VecDeque` helps with this by taking ownership of that same `Vec<u8>` (storing a clone would not help, because the kernel reads the original). Drain ...
~~~

**CENTRAL** Imports use names the code never needs and miss io_uring types. The write and fsync entries need io_uring::types::Fd and squeue::Flags. The added constant lets an fsync completion be matched to its message. Source: <https://static.crates.io/crates/io-uring/io-uring-0.7.11.crate#src/types.rs>

~~~diff
- use io_uring::{IoUring, opcode, squeue, cqueue};
- use std::io::{self, Write};
+ use io_uring::{opcode, squeue, types, IoUring};
+ use std::io;
+ (1 more lines)
~~~

**CENTRAL** ProvideBuffers and buffer_select are for reads, not fixed write buffers. Provided buffers let the kernel pick a buffer for incoming data, and buffer_select only decodes completion flags. Fixed write buffers use register_buffers with WriteFixed. Source: <https://static.crates.io/crates/io-uring/io-uring-0.7.11.crate#src/opcode.rs>

~~~diff
- Explore `io_uring::opcode::ProvideBuffers` and `cqueue::buffer_select` for managing fixed buffers.
+ Explore `Submitter::register_buffers` and `opcode::WriteFixed` for managing fixed buffers.
~~~

**MODERATE** Registered buffers alone do not make file writes zero-copy. A buffered file write still copies into the page cache whether or not the buffer is registered. O_DIRECT is what transfers straight from user memory. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/open.2>

~~~diff
- In a real-world scenario, you wouldn't clone `message_data` for each write. You'd use a fixed buffer pool (`io_uring`'s registered buffers feature) to achieve true zero-c ...
+ In a real-world scenario, you wouldn't allocate a fresh `Vec` for each write. You'd use a fixed buffer pool (`io_uring`'s registered buffers feature). This means pre-regi ...
~~~

### PHP2Shell, Node.js Brotli, and the eMudhra CA Key Compromise: A Patch-Week Field Guide

`2026-10-24-php2shell-node-js-brotli-and-the-emudhra-ca-key-compromise-a-patch-week-field-guide`

**HARMFUL** Process search can't see Apache mod_php, the highest-risk PHP deployment. mod_php is a module loaded into the Apache process, so no process has php in its name. A reader with only mod_php hosts gets an empty result for the deployment the post itself calls highest risk. Source: <https://github.com/apache/httpd/blob/trunk/docs/manual/programs/httpd.xml>

~~~diff
+ # Apache mod_php runs inside apache2/httpd, so the line above won't show it
+ apache2ctl -M 2>/dev/null | grep -i php   # RHEL family: httpd -M
~~~

**HARMFUL** Interim PHP mitigation omits the setting PHP 8.5 needs. PHP's advisory for CVE-2026-109619 names fatal_error_backtraces=0 as the step for unpatched PHP 8.5. A reader on 8.5 who follows the post leaves the confirmed exploit path open. Source: <https://github.com/php/php-src/security/advisories/GHSA-6wmf-4rv5-p3rp>

~~~diff
- and to disable `session.upload_progress`. Several write-ups
+ and to disable `session.upload_progress`. On PHP 8.5, also set `fatal_error_backtraces=0`, which [PHP's advisory](https://github.com/php/php-src/security/advisories/GHSA- ...
~~~

**HARMFUL** PHP-FPM mitigation block omits fatal_error_backtraces for PHP 8.5. Same omission in the config the reader would copy. The setting exists only in PHP 8.5, where it is on by default. Source: <https://github.com/php/php-src/blob/PHP-8.5/Zend/zend.c>

~~~diff
+ php_admin_flag[fatal_error_backtraces] = off   ; PHP 8.5 only
~~~

**HARMFUL** A clean Certificate Transparency search is presented as evidence of no misuse. CT only shows certificates that were submitted to a log. The clients the post says are exposed (API clients, JVMs, devices) mostly don't require logging, so a forged certificate would not appear and the reader would wrongly conclude they are clean. Source: <https://blog.google/security/protecting-chrome-and-android-users-from-compromised-emudhra-intermediate-ca-certificates/>

~~~diff
- That's a cheap check that turns "probably fine" into evidence.
+ It's a cheap check, but a clean result isn't proof. Someone holding a recovered key can sign a certificate and never log it, and clients that don't enforce CT won't notic ...
~~~

**CENTRAL** Brotli version check reports patched Node.js as still vulnerable. Node backported the fix without changing the bundled Brotli version, so 22.23.4 still reports 1.1.0 and 24.22.1 and 26.12.1 report 1.2.0, both inside the affected range. The command also reads whichever node is on PATH, not running processes. Source: <https://github.com/nodejs/node/blob/v22.23.4/deps/brotli/c/common/version.h>

~~~diff
- # What's actually running, per process
- node -p 'process.version + " brotli=" + process.versions.brotli'
+ # The Node on this PATH; repeat with each service's own node binary.
+ # Go by the Node version. The fixed releases still report brotli 1.1.0 or 1.2.0.
+ (1 more lines)
~~~

**MODERATE** docker images lists local images only, not a registry. The command only lists images stored by the local Docker engine. Someone relying on it to check a registry would miss every image not pulled to that host. Source: <https://github.com/docker/cli/blob/master/docs/reference/commandline/image_ls.md>

~~~diff
- # Container images in a registry or on a node
+ # Container images already pulled to this node (check your registry separately)
~~~

**MODERATE** Two Node TLS CVEs described as one flaw with the wrong effect. CVE-2026-106069 is about validating against a different IP address, not a DNS-only certificate. The DNS-only description belongs to CVE-2026-106072, a separate medium-severity fix. Source: <https://nodejs.org/en/blog/vulnerability/october-2026-security-releases>

~~~diff
- leading-zero and fullwidth-digit IPv4 spellings let a certificate that carries only a DNS SAN authenticate an IP endpoint.
+ unusual IPv4 spellings defeat the TLS hostname check. With a leading zero (106069), the certificate can be checked against a different IP address than the one you connect ...
~~~

### Oracle EBS Critical Flaw Under Active Scanning: Find, Patch, Hunt

`2026-10-28-oracle-ebs-critical-flaw-under-active-scanning-find-patch-hunt`

**HARMFUL** nginx allow-list can be bypassed with ../ because it matches the raw URI. $request_uri is the unnormalized request, and proxy_pass without a URI forwards it unchanged. A request for /OA_HTML/cabo/../AnyServlet matches the static-assets rule and reaches the blocked servlet, so the reader's deny rule doesn't hold. Source: <https://nginx.org/en/docs/http/ngx_http_proxy_module.html>

~~~diff
- map $request_uri $ebs_allowed {
+ # Match the normalized $uri, not $request_uri: the raw form lets
+ # /OA_HTML/cabo/../<anything> through
+ (2 more lines)
~~~

**HARMFUL** ad_bugs can show a patch as applied after an aborted 12.2 cycle. A row in ad_bugs can come from a patching cycle that was later aborted, so the query can report a system as patched when it isn't. Oracle's note 1963046.1 says to use ad_patch.is_patch_applied. The note's body needs a support login, so this is confirmed through two DBA sites that reproduce it. Fixed in 3 places; the first is shown. _Medium confidence._ Source: <https://oracleappsdbakk1.blogspot.com/2020/01/122-e-business-suite-applications-dba.html>

~~~diff
- -- Confirm the bug/patch is recorded as applied
- SELECT bug_number, creation_date, last_update_date
- (2 more lines)
+ -- EXPLICIT = applied; NOT APPLIED = not applied, or the cycle was aborted
+ -- -1 suits a single application tier; otherwise pass the APPL_TOP ID
+ (3 more lines)
~~~

**CENTRAL** adop patch sequence is missing the prepare phase, so apply fails. In the online patching mode the post describes, apply needs an open cycle. Without prepare, adop stops with "Can only run the apply phase after the prepare phase of a patching cycle." Source: <https://support.oracle.com/knowledge/Oracle%20E-Business%20Suite/2853169_1.html>

~~~diff
+ # Start a new patching cycle (creates the patch edition)
+ adop phase=prepare
~~~

**MODERATE** Environment must be re-sourced after cutover, before cleanup. Cutover swaps the run and patch file systems. Oracle's example sources the run environment again before cleanup; skipping it leaves the shell pointing at the old file system. Source: <https://docs.oracle.com/cd/E26401_01/doc.122/e22954/T202991T531062.htm>

~~~diff
+ . /u01/oracle/EBSPROD/EBSapps.env run   # the run file system has switched
~~~

**MODERATE** ausearch output must be raw before it is piped to aureport. aureport only accepts raw log data on stdin. The default ausearch format adds separator and time lines, so the summary can come back incomplete or empty. Source: <https://github.com/linux-audit/audit-userspace/blob/master/docs/aureport.8>

~~~diff
- ausearch -k ebs_exec -ts this-week | aureport -x --summary
+ ausearch -k ebs_exec -ts this-week --raw | aureport -x --summary
~~~

### N-central Exploited on Hotfix 2: Find Exposure, Lock Down APIs, Hunt Compromise

`2026-11-13-n-central-exploited-on-hotfix-2-find-exposure-lock-down-apis-hunt-compromise`

**HARMFUL** Agents do use the SOAP paths, and the real control is disabling the Legacy API. N-able's agents check in over SOAP, so the claim is wrong and leads to an outage. The post also never mentions turning off the Legacy API, which is what N-able told customers to do. Source: <https://www.n-able.com/blog/new-security-update-on-n-central>

~~~diff
- The agents don't need the admin UI, though, and they almost certainly don't need the legacy SOAP API.
+ The agents don't need the admin UI, though. The SOAP paths are less clear-cut: classic agents and probes talk to the server over SOAP too, and Huntress warned that the af ...
~~~

**HARMFUL** nginx rule for all of /dms and /dms2 would cut off agents. The original pattern returns 403 to every agent outside the admin ranges, which takes monitoring down for all managed devices. The narrower rule covers only the integration APIs the post itself names. Source: <https://www.huntress.com/blog/n-able-disables-cloud-services-following-disclosure-of-able2shell-exploit-chains?setlocale=en>

~~~diff
-     # Legacy SOAP API: integrations and admins only.
-     location ~* ^/dms2?/ {
+     # Integration SOAP APIs (ServerEI, ServerEI2): integrations and admins only.
+     # Don't block all of /dms or /dms2: agents and probes check in through SOAP
+ (2 more lines)
~~~

**HARMFUL** Egress policy drops the server's replies to every agent. Agents connect in to the server, and its replies carry the server's address as the source. With no connection-state rule they hit the final drop, so every agent and admin session dies. Syntax checked with nft. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/netfilter/nf_conntrack_common.h>

~~~diff
+     # Let replies to agents and admins through; only new outbound sessions are filtered
+     ip saddr 10.20.5.10 ct state established,related accept
~~~

**HARMFUL** Allowlist grep hides attackers whose log line contains a known IP. grep -F matches anywhere in the line, so 203.0.113.1 also hides 203.0.113.100, and an attacker can hide by putting a known IP in the Referer. One blank line in the list hides everything. Tested: the original dropped both attacker lines, the new one shows them. Source: <https://www.gnu.org/s/grep/manual/grep.html>

~~~diff
- # API calls from sources NOT in your known-good list
-   | grep -vFf known_integration_ips.txt \
- (1 more lines)
+ # API calls from sources NOT in your known-good list (one IP per line).
+ # Agents and probes will be listed too. Compares the source IP field exactly.
+ (3 more lines)
~~~

**CENTRAL** The new exploits do work against Hotfix 2. The post leaves this open as one of three guesses. It was public the day before, and it decides whether a Hotfix 2 server is safe to leave exposed. Source: <https://www.huntress.com/blog/n-able-disables-cloud-services-following-disclosure-of-able2shell-exploit-chains?setlocale=en>

~~~diff
- - The newly disclosed flaws affect systems **with** Hotfix 2 applied.
+ ... ly disclosed flaws affect systems **with** Hotfix 2 applied. Huntress confirmed this one on November 12: both exploits target a fully patched Hotfix 2 server, and there w ...
~~~

**CENTRAL** 'Nineteen of twenty-one were patched' is wrong: Hotfix 2 did not fix these flaws. The lesson implies the servers were breached earlier and the patch came too late. The exploits work against Hotfix 2 itself. Source: <https://www.huntress.com/blog/n-able-disables-cloud-services-following-disclosure-of-able2shell-exploit-chains?setlocale=en>

~~~diff
- Nineteen of twenty-one compromised servers were patched. A hotfix changes what can be exploited from that point on. Whatever happened before it stays in place.
+ Nineteen of twenty-one compromised servers were on the latest hotfix, and that hotfix didn't fix the flaws being exploited. Even one that does only changes what can be ex ...
~~~

**MODERATE** Agents also appear in the SOAP path logs. Read as written, every managed laptop would look like an intruder. Source: <https://www.huntress.com/blog/n-able-disables-cloud-services-following-disclosure-of-able2shell-exploit-chains?setlocale=en>

~~~diff
- Any other source calling those paths needs an explanation, and that applies to Step 3 as well.
+ Agents and probes will show up too, because they check in through SOAP endpoints under the same prefixes. So sort the rest by endpoint: a source outside your allowlist ca ...
~~~

### Drupal Fail2Install Is Under Active Attack: Find, Patch, and Hunt for Compromise

`2026-11-25-drupal-fail2install-is-under-active-attack-find-patch-and-hunt-for-compromise`

**HARMFUL** git status and git diff do not reveal changes in ignored core or vendor files. On a Composer site that ignores vendor and core, a backdoored core file leaves the output unchanged. Tested locally: editing an ignored file gave the same "!! vendor/" line and an empty git diff. Source: <https://raw.githubusercontent.com/git/git/master/Documentation/git-status.adoc>

~~~diff
- If the deployed tree isn't a Git checkout, build a pristine copy of the same release from your repo or via `composer install` in a clean directory. Then diff the two:
+ Git doesn't compare ignored files. If your repo ignores `vendor/` and `web/core/`, they show up only as a single `!!` line each, whether or not someone changed a file ins ...
~~~

**HARMFUL** Pristine diff skips vendor and silently skips settings.php. In this layout vendor/ sits beside web/, so the command never checks the vendor files the next sentence talks about. It also hides settings.php, the file this attack rewrites. _Medium confidence._ Source: <https://classic.drupal.org/sa-core-2026-017>

~~~diff
-   /tmp/pristine/web /var/www/example-site/web
+ # Compare the whole project so vendor/ is included.
+ # settings*.php is skipped here, so read it by hand.
+ (1 more lines)
~~~

**HARMFUL** Reverse-shell check filters on a user name ss does not print. ss -p prints process names and PIDs, not users. A bash or python reverse shell running as www-data is dropped by the grep, so a compromised host looks clean. The -e option prints the numeric uid. Source: <https://raw.githubusercontent.com/iproute2/iproute2/main/man/man8/ss.8>

~~~diff
- sudo ss -tunp | grep -E 'www-data|php'
+ sudo ss -tunpe | grep -w "uid:$(id -u www-data)"
~~~

**HARMFUL** Rotating hash_salt does not log out existing sessions. Drupal stores sessions under a plain hash of the session ID that does not use the salt. After rotation an attacker's stolen or self-made admin session still works. Source: <https://raw.githubusercontent.com/drupal/drupal/11.x/core/lib/Drupal/Core/Session/SessionHandler.php>

~~~diff
- (rotating it invalidates existing sessions and one-time login links)
+ (rotating it invalidates one-time login links but not existing sessions, so also empty the `sessions` table to log everyone out)
~~~

**CENTRAL** nginx rules: update.php never runs, and path suffixes and order are ignored. An exact-match location covers only /update.php itself, not /update.php/selection, and with no fastcgi_pass nginx serves the file instead of running it. If the PHP location comes first, the installer rule never applies. Source: <https://nginx.org/en/docs/http/ngx_http_core_module.html>

~~~diff
- location ~* ^/core/(install|rebuild|authorize)\.php$ {
- location = /update.php {
+ # Put these above your general PHP location: nginx uses the first regex that matches
+ location ~* ^/core/(install|rebuild|authorize)\.php(/|$) {
+ (2 more lines)
~~~

**MODERATE** chmod 640 on every file makes vendor/bin/drush unrunnable. 640 strips the execute bit from vendor/bin/drush, which the post uses again in the next steps. Checked locally: with X, a 755 file becomes 750 and a 644 file becomes 640. Source: <https://man7.org/linux/man-pages/man1/chmod.1.html>

~~~diff
- find /var/www/example-site -type f -exec chmod 640 {} \;
+ find /var/www/example-site -type f -exec chmod u=rwX,g=rX,o= {} \;   # 640, but X keeps vendor/bin/drush executable
~~~

**MODERATE** watchdog:show --severity=Warning hides errors and critical entries. The option matches one level only, so errors, critical entries and notices such as logins are left out of a compromise review. Source: <https://raw.githubusercontent.com/drush-ops/drush/13.x/src/Commands/core/WatchdogCommands.php>

~~~diff
- vendor/bin/drush watchdog:show --count=200 --severity=Warning
+ vendor/bin/drush watchdog:show --count=200
~~~

### Responding to the PAN-OS Fragnesia Exploit Chain: Exposure, Patching, and Threat Hunting

`2026-11-26-responding-to-the-pan-os-fragnesia-exploit-chain-exposure-patching-and-threat-hunting`

**HARMFUL** permitted-ip check also matches dataplane profiles, giving a false all-clear. Interface management profiles have their own permitted-ip setting, so the match on the whole config can return a hit while the MGT port itself is open to everyone. _Medium confidence._ Source: <https://live.paloaltonetworks.com/t5/General-Topics/ACL-in-PaloAlto-PA-5220-Firewall/m-p/250717>

~~~diff
- admin@fw> show config running | match permitted-ip
+ admin@fw> configure
+ admin@fw# show deviceconfig system permitted-ip
~~~

**HARMFUL** Audit script puts the API key in the URL it warns about. requests puts params into the query string, so the key lands in every proxy and access log, exactly what the note below the script says to avoid. Source: <https://docs.paloaltonetworks.com/pan-os/10-2/pan-os-panorama-api/get-started-with-the-pan-os-xml-api/authenticate-your-api-requests>

~~~diff
-     params = {**params, "key": API_KEY}
+                      headers={"X-PAN-KEY": API_KEY},
~~~

**HARMFUL** API key note: name the header, and warn that template settings are not read. The script reads the local config. A management profile pushed by a Panorama template would not appear, so an exposed firewall could look clean. _Medium confidence._ Source: <https://knowledgebase.paloaltonetworks.com/kCSArticleDetail?id=kA10g000000CmAY>

~~~diff
- Two operational notes:
+ Three operational notes:
+ - **Panorama-managed firewalls need a second look.** Settings pushed from a Panorama template are kept apart from the local running config that this script reads. Run `sh ...
~~~

**HARMFUL** Key-handling advice should name the X-PAN-KEY header. Keeps the advice in line with the corrected script. Source: <https://docs.paloaltonetworks.com/pan-os/10-2/pan-os-panorama-api/get-started-with-the-pan-os-xml-api/authenticate-your-api-requests>

~~~diff
- - **Pass the API key in the request rather than baking it into a URL** that might end up in proxy logs.
+ - **Send the API key in the `X-PAN-KEY` header, as the script does, not in the URL,** which might end up in proxy logs.
~~~

**CENTRAL** System log query groups by a field the add-on does not extract. The Palo Alto add-on sets no client_ip on pan:system; the address is inside the description text. stats drops events with an empty group field, so the search returns nothing and looks clean. Source: <https://raw.githubusercontent.com/PaloAltoNetworks/Splunk-Apps/master/Splunk_TA_paloalto/default/transforms.conf>

~~~diff
- index=pan sourcetype="pan:system" (description="*auth*" OR description="*login*")
- | stats count min(_time) as first max(_time) as last by dvc_name, user, client_ip, mgmt_net
+ index=pan sourcetype="pan:system" (description="*auth*" OR description="*login*" OR description="*logged in*" OR description="*password*")
+ | rex field=description "(?i)(?:from:?|IP:)\s+(?<client_ip>\d{1,3}(?:\.\d{1,3}){3})"
+ (2 more lines)
~~~

**CENTRAL** Config log query groups by a field the add-on does not extract. In pan:config the add-on puts the client address in host_name (aliased to src). With client_ip the search returns no rows. Source: <https://raw.githubusercontent.com/PaloAltoNetworks/Splunk-Apps/master/Splunk_TA_paloalto/default/transforms.conf>

~~~diff
- | stats count values(cmd) as commands values(path) as paths by dvc_name, admin, client_ip
+ | stats count values(cmd) as commands values(path) as paths by dvc_name, admin, host_name
~~~

**MODERATE** PHP2Shell is two PHP flaws, so the chain uses three CVEs, not two. The article the post cites describes PHP2Shell as two CVEs. Tracking only one leaves a gap. Source: <https://www.bleepingcomputer.com/news/security/palo-alto-networks-warns-of-fragnesia-flaw-exploited-in-pan-os-attacks/>

~~~diff
- - Threat actors are **chaining exploits** for two vulnerabilities, PHP2Shell and Fragnesia.
+ - Threat actors are **chaining exploits** for PHP2Shell (two PHP flaws, CVE-2026-109618 and CVE-2026-109619) and Fragnesia (CVE-2026-46300, a Linux kernel flaw).
~~~

**MODERATE** The cited article does give the CVE identifiers. The post says CVE identifiers are not in the reporting it used, but its own source names all three. Source: <https://www.bleepingcomputer.com/news/security/palo-alto-networks-warns-of-fragnesia-flaw-exploited-in-pan-os-attacks/>

~~~diff
- - CVE identifiers
~~~

### SharePoint Zero-Day and NetScaler Bootkit: Find Exposure, Patch, and Hunt

`2026-12-12-sharepoint-zero-day-and-netscaler-bootkit-find-exposure-patch-and-hunt`

**HARMFUL** Give the real zero-day window: May to July 2026. The post reads as if the patch is new. It shipped on July 14, five months before the post, and every hunt window in the post starts after that date, so a reader following it searches none of the zero-day period. Source: <https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework>

~~~diff
- Find out when exploitation started according to the GTIG/Mandiant reporting, add margin, and make sure your logs actually go back that far.
+ GTIG and Mandiant date the zero-day exploitation to May 2026, and Microsoft's fix came in July 2026. Start before May, add margin, and make sure your logs actually go bac ...
~~~

**HARMFUL** Process hunt starts in August, after the whole zero-day window. 120 days back from December 12 is August 14. The zero-day was used from May and patched July 14, so an empty result would say nothing. Defender itself keeps 30 days of raw data, or 90 with a specific license. Source: <https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework>

~~~diff
- | where Timestamp > ago(120d)   // extend to cover the full pre-patch window
+ | where Timestamp > ago(240d)   // zero-day use began in May 2026; Defender advanced hunting keeps 30 days (90 with an eligible license), so run this on long-retention da ...
~~~

**HARMFUL** Web shell file hunt starts in August, after the zero-day window. Same window error as the process hunt: 120 days covers none of the May to July zero-day period. Source: <https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework>

~~~diff
- | where Timestamp > ago(120d)
+ | where Timestamp > ago(240d)   // reach back before May 2026, on data with that much retention
~~~

**HARMFUL** File sweep skips web shells dropped before August. The sweep filters out any file last written before mid-August, which drops everything planted during the zero-day window. Source: <https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework>

~~~diff
- (Get-Date).AddDays(-120)
+ (Get-Date).AddDays(-240)
~~~

**MODERATE** Closing line misplaces the patch in time. The patch came out in July 2026, with exploitation from May. "Two months ago" from the post's date would be October. Source: <https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework>

~~~diff
- Then spend the rest of the week finding out whether you needed the patch two months ago.
+ Then spend the rest of the week finding out whether someone got in before Microsoft shipped the fix in July.
~~~

**MODERATE** Host name filter misses names like SP01. has_any matches whole terms, so "sp" does not match a host called SP01 or SPWFE1 and those servers silently drop out of the hunt. Source: <https://learn.microsoft.com/en-us/kusto/query/datatypes-string-operators>

~~~diff
- | where DeviceName has_any (dynamic(["sp","sharepoint"]))  // adjust to your naming
+ | where DeviceName contains "sp" or DeviceName contains "sharepoint"  // adjust to your naming
~~~

**MODERATE** Get-SPProduct check compares servers, not against the advisory. The script's RequiredBuild and Missing columns describe consistency across the farm. They print no build number, so they can't confirm the fixed build. _Medium confidence._ Source: <https://learn.microsoft.com/nl-be/sharepoint/technical-reference/productpatch-installation-or-server-upgrade-required>

~~~diff
- Then re-run the `Get-SPProduct` check above and confirm every server reports the fixed build. A patch that hasn't been verified on every server shouldn't be counted as ap ...
+ Then re-run the `Get-SPProduct` check above. It only shows whether a server is missing something the rest of the farm has, so a farm where nobody installed the update can ...
~~~

### IIS2Bleed Under Active Probing: Find, Patch, and Hunt Exposed Windows Hosts

`2026-12-14-iis2bleed-under-active-probing-find-patch-and-hunt-exposed-windows-hosts`

**HARMFUL** Patch check can mark unpatched Server 2025 hosts as OK (table). Windows 11 24H2 and Server 2025 share build 26100 but are fixed at 26100.10248 and 26100.34029 (both in the same CVE record). With one entry per build, entering the client value marks an unpatched Server 2025 host "OK". Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/145xxx/CVE-2026-145705.json>

~~~diff
-     # '10.0.20348' = [version]'10.0.20348.XXXX'   # Server 2022 - confirm in advisory
-     # '10.0.17763' = [version]'10.0.17763.XXXX'   # Server 2019 - confirm in advisory
+     # Key is build plus role: Server 2025 and Windows 11 24H2 are both 26100 but have different fixed versions.
+     # '10.0.20348-server' = [version]'10.0.20348.XXXX'   # Server 2022 - confirm in advisory
+ (1 more lines)
~~~

**HARMFUL** Patch check can mark unpatched Server 2025 hosts as OK (collect role). Windows 11 24H2 and Server 2025 share build 26100 but are fixed at 26100.10248 and 26100.34029 (both in the same CVE record). With one entry per build, entering the client value marks an unpatched Server 2025 host "OK". ProductType 1 is a workstation; 2 and 3 are domain controller and server. Source: <https://learn.microsoft.com/windows/win32/cimwin32prov/win32-operatingsystem>

~~~diff
+         Role          = if ($os.ProductType -eq 1) { 'client' } else { 'server' }
~~~

**HARMFUL** External scan never checks headers on WinRM and WSUS ports. Both scripts only run on ports Nmap believes are HTTP. 5985, 5986, 8530 and 8531 aren't on that list, so without -sV an exposed WinRM or WSUS listener shows no Server header and drops out of the triage. Source: <https://github.com/nmap/nmap/blob/master/nselib/shortport.lua>

~~~diff
- nmap -Pn -p 80,443,5985,5986,8080,8443,8530,8531 \
+ nmap -Pn -sV -p 80,443,5985,5986,8080,8443,8530,8531 \
~~~

**CENTRAL** PID 4 also owns SMB ports, so it isn't proof of HTTP.sys. SMB on 445 (and 139) is also held by PID 4, on practically every Windows host. The inventory then flags every machine as an HTTP.sys listener and the "blind spots" list becomes the whole fleet. Fixed in 3 places; the first is shown. _Medium confidence._ Source: <https://specterops.io/blog/2024/08/01/relay-your-heart-away-an-opsec-conscious-approach-to-445-takeover/>

~~~diff
- That gives us a reliable way to inventory them.
+ That gives us a way to inventory them, as long as you exclude the other kernel listeners that share PID 4, mainly SMB on 445 and 139.
~~~

**CENTRAL** Triage one-liner pairs headers with the wrong host. paste joins lines two by two, but both scripts print a Server line, so rows shift, and -B6 can lose the host line. On a sample with two open ports the old command put one port's header beside another's with no host. The replacement was run on the same sample and gives host, port and header. _Medium confidence._ Source: <https://github.com/nmap/nmap/blob/master/scripts/http-headers.nse>

~~~diff
- grep -E "Microsoft-(IIS|HTTPAPI)" iis2bleed-external.nmap -B6 | \
-   grep -E "Nmap scan report|Microsoft-" | paste - -
+ awk '/^Nmap scan report/{host=$NF} /^[0-9]+\/tcp/{port=$1}
+      /Microsoft-(IIS|HTTPAPI)/{print host "\t" port "\t" $NF}' \
+ (1 more lines)
~~~

**COSMETIC** Kestrel does not run on HTTP.sys. Kestrel has its own socket stack. The HTTP.sys server is the alternative to it. Source: <https://learn.microsoft.com/en-us/aspnet/core/fundamentals/servers/httpsys>

~~~diff
- | Custom .NET apps using `HttpListener` or Kestrel-on-HTTP.sys | anything |
+ | Custom .NET apps using `HttpListener` or ASP.NET Core's HTTP.sys server | anything |
~~~

### Understanding and Mitigating the Brotli Decoder Flaw (CVE-2026-111497)

`2026-10-25-understanding-and-mitigating-the-brotli-decoder-flaw-cve-2026-111497`

**HARMFUL** Node.js check looks in package.json, but the flaw is bundled in the runtime. The affected decoder ships inside Node.js. A reader who finds no brotli entry in package.json would conclude they are not exposed when every unpatched runtime is. Source: <https://nodejs.org/en/blog/vulnerability/october-2026-security-releases>

~~~diff
-     *   For Node.js projects, check your `package.json` and `package-lock.json` files for `brotli` or related decompression libraries.
+     *   For Node.js, check the runtime itself with `node -v`. The vulnerable decoder is bundled with Node.js, so it won't appear in `package.json` or `package-lock.json`. ...
~~~

**HARMFUL** Envoy filter name envoy.filters.http.brotli does not exist. Envoy has no filter by that name, so the search never matches and an exposed proxy looks safe. Brotli decompression is a library plugged into the generic decompressor filter, and it works in both directions. Source: <https://github.com/envoyproxy/envoy/blob/main/source/extensions/extensions_metadata.yaml>

~~~diff
- Look for `envoy.filters.http.brotli` or similar settings that enable Brotli decompression on ingress traffic.
+ Look for the `envoy.filters.http.decompressor` filter configured with the Brotli library (`envoy.extensions.compression.brotli.decompressor.v3.Brotli`). It can decompress ...
~~~

**HARMFUL** Size limits on compressed input don't stop this overflow. The bug is an out-of-bounds write past a tiny internal buffer, not a decompression bomb, so a size cap leaves the reader exposed. The published stopgap is to reject Brotli request bodies before they are decoded. Source: <https://nodejs.org/en/blog/vulnerability/october-2026-security-releases>

~~~diff
- Implement strict size limits on incoming compressed data. If a compressed payload exceeds an expected maximum, reject it before it even reaches the decompression stage.
+ Until you've patched, reject requests with `Content-Encoding: br` before any proxy or parser decodes the body. Don't rely on size limits here: the overflow is in an eight ...
~~~

**CENTRAL** Tells readers to wait for a Node.js patch that was already out. The fixed releases came out on October 21, four days before the post. A reader would wait instead of patching. Source: <https://nodejs.org/en/blog/vulnerability/october-2026-security-releases>

~~~diff
- Monitor the official Node.js security advisories and upgrade to the patched version as soon as it's released.
+ Upgrade now to 26.12.1, 24.22.1, or 22.23.4, [released on October 21](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases). Older release lines get no ...
~~~

### Fake IT Support on Teams Meets AD CS Abuse: A Defender's Playbook

`2026-11-02-fake-it-support-on-teams-meets-ad-cs-abuse-a-defender-s-playbook`

**HARMFUL** CA audit setup omits the flag that makes events 4899 and 4900 appear. Template-change events 4899 and 4900 are recorded only when a separate policy flag is set, and the post never sets it. A reader would see no template events and take that as a clean result. Fixed in 3 places; the first is shown. Source: <https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-server-2012-r2-and-2012/dn786432(v=ws.11)>

~~~diff
+ certutil -setreg policy\EditFlags +EDITF_AUDITCERTTEMPLATELOAD   # required for 4899/4900
~~~

**MODERATE** Conclusion blames a template for both cases; the DC certificate came by relay. Microsoft's report covers two paths: a bad template (ESC1) and NTLM relay to web enrollment (ESC8). The domain controller certificate came from the relay, so fixing templates alone would not have stopped it. Source: <https://www.microsoft.com/en-us/security/blog/2026/10/30/help-desk-impersonation-ad-cs-abuse-investigating-esc1-esc8-intrusion-paths/>

~~~diff
- and finished with a certificate template that should have been fixed years ago.
+ and finished with AD CS weaknesses (a vulnerable template in one intrusion, web enrollment open to NTLM relay in the other) that should have been fixed years ago.
~~~

### Linux Kernel TCP RCE: Find Exposed Hosts, Patch RHEL, and Mitigate Ubuntu

`2026-11-03-linux-kernel-tcp-rce-find-exposed-hosts-patch-rhel-and-mitigate-ubuntu`

**HARMFUL** pro fix --dry-run says "is resolved" on hosts that are still vulnerable. In dry-run mode the tool marks the system as not vulnerable after only printing the upgrade command. Once a fix is available, an unpatched host still ends with "is resolved". Source: <https://raw.githubusercontent.com/canonical/ubuntu-pro-client/main/uaclient/cli/fix.py>

~~~diff
- That can differ across releases and kernel flavors.
+ That can differ across releases and kernel flavors. Don't read its last line as proof, though: with `--dry-run` it assumes the upgrade it lists would succeed, so it can e ...
~~~

**HARMFUL** Daily fleet report marks unpatched Ubuntu hosts as fixed. The script trusts "is resolved" from a dry run, which appears as soon as a fix is offered, not when it is installed, and it says nothing about the running kernel. The replacement compares the booted kernel with the fixed version. Source: <https://raw.githubusercontent.com/canonical/ubuntu-pro-client/main/uaclient/cli/fix.py>

~~~diff
-     # Defer to Ubuntu Pro's assessment where available
-     if pro fix CVE-2026-98432 --dry-run 2>/dev/null | grep -qi "is resolved"; then
+     # FIXED_KERNEL: first fixed version for this release *and* flavor, from
+     # Canonical's CVE tracker, written as <version>-<flavor> (e.g. ...-generic)
+ (4 more lines)
~~~

**HARMFUL** Explanation of the Ubuntu check describes the wrong reason for CHECK. This paragraph explains the pro fix check that the corrected script no longer uses. Source: <https://raw.githubusercontent.com/canonical/ubuntu-pro-client/main/uaclient/cli/fix.py>

~~~diff
- The Ubuntu branch reports `CHECK` rather than `VULNERABLE` because the exact wording of `pro fix` output can change between client versions. Validate the match string aga ...
+ The Ubuntu branch reports `CHECK` rather than `VULNERABLE` when `FIXED_KERNEL` isn't set for that host's flavor, as well as when the booted kernel is older than the fix. ...
~~~

**CENTRAL** RHEL playbook's final check fails on patched hosts and halts the rollout. dnf writes lines such as "Last metadata expiration check" to standard output, so the "output must be empty" test fails even when the host is fixed. With max_fail_percentage 5, the rollout stops after the first 20 percent. Source: <https://raw.githubusercontent.com/rpm-software-management/dnf/master/dnf/base.py>

~~~diff
-       ansible.builtin.command: dnf updateinfo list --cve CVE-2026-98432
+       # -q matters: without it dnf prints status lines to stdout and this check always fails
+       ansible.builtin.command: dnf -q updateinfo list --cve CVE-2026-98432
~~~

### OpenSSH Long-Password Auth Bypass on Alpine: Find, Patch, Hunt

`2026-11-06-openssh-long-password-auth-bypass-on-alpine-find-patch-hunt`

**HARMFUL** Fleet loop checks only the first host: ssh swallows the rest of hosts.txt. Inside a "while read" loop, ssh reads the remaining host names as its own input, so the loop ends after the first reachable host. The reader would think that the whole fleet was checked. -n stops that. Source: <https://raw.githubusercontent.com/openssh/openssh-portable/master/ssh.1>

~~~diff
-   ssh -o BatchMode=yes -o ConnectTimeout=5 "$host" \
+   ssh -n -o BatchMode=yes -o ConnectTimeout=5 "$host" \
~~~

**HARMFUL** find -ls does not exist on Alpine, and the hidden error looks like "nothing found". BusyBox find, which is what Alpine ships, has no -ls in its option table. The command fails, the post hides the error with 2>/dev/null, and the empty result looks like a clean host. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/mirror/busybox/master/findutils/find.c>

~~~diff
- find / -xdev -name authorized_keys -mtime -14 -ls 2>/dev/null
+ find / -xdev -name authorized_keys -mtime -14 -exec ls -l {} \; 2>/dev/null
~~~

**MODERATE** Only accounts with * are exposed, and only with password logins on. The bug works on accounts whose field is exactly *, with password logins still enabled. Accounts marked ! are refused by sshd without PAM, and PasswordAuthentication no blocks the attack. Source: <https://www.openwall.com/lists/oss-security/2026/11/05/3>

~~~diff
- Admins lock the password field (`!` or `*` in `/etc/shadow`), disable passwords, and move on.
+ Admins put `*` in the password field of `/etc/shadow` so that no password can match, leave `PasswordAuthentication` at its default of `yes`, and move on.
~~~

**MODERATE** Account listing lumps exposed * accounts together with safe ! accounts. Ranking by this list needs the exposed accounts to stand out. OpenSSH treats a ! prefix as a locked account on Linux and refuses it, while * reaches the flawed password check. Source: <https://raw.githubusercontent.com/openssh/openssh-portable/master/auth.c>

~~~diff
- # Accounts with empty or locked password fields
- awk -F: '{ s=$2; t = (s=="") ? "EMPTY" : (s ~ /^[!*]/) ? "LOCKED" : "HASH"; print $1, t }' /etc/shadow
+ # Accounts by password field. STAR (exactly "*") is what this bug exposes;
+ # sshd without PAM refuses accounts locked with "!" outright
+ (1 more lines)
~~~

**MODERATE** Log hunt should name * accounts as the ones to look for. Accounts with * in the field are the ones that this bug lets in. The old wording points at locked and empty accounts, which is a different set. Source: <https://www.openwall.com/lists/oss-security/2026/11/05/3>

~~~diff
- event appears for an account that is locked or has an empty password field and is supposed to use keys only.
+ event appears for an account whose password field is `*` (STAR in the listing) and that is supposed to use keys only.
~~~

**MODERATE** ls --time-style is not supported by Alpine's BusyBox ls. BusyBox ls has no --time-style option, so the command errors out on a stock Alpine host. Its equivalent is --full-time. Source: <https://raw.githubusercontent.com/mirror/busybox/master/coreutils/ls.c>

~~~diff
- ls -l --time-style=full-iso /etc/passwd /etc/shadow /etc/group
+ ls -l --full-time /etc/passwd /etc/shadow /etc/group
~~~

**MODERATE** last shows no SSH logins on Alpine, and its flags are rejected. Alpine builds OpenSSH with wtmp recording turned off, and its BusyBox last rejects those flags. The reader would get a usage error, or an empty list that looks like no logins. Source: <https://raw.githubusercontent.com/alpinelinux/aports/master/main/openssh/APKBUILD>

~~~diff
- # Recent logins
- last -aiF | head -50
+ # Recent logins: Alpine's sshd is built without wtmp, so `last` won't list them. Use the log
+ grep -E 'sshd.*Accepted' /var/log/messages | tail -50
~~~

**COSMETIC** ss is not on a stock Alpine host. Alpine's BusyBox build turns on netstat and has no entry for ss, so the command is not found unless iproute2 is installed. _Medium confidence._ Source: <https://raw.githubusercontent.com/alpinelinux/aports/master/main/busybox/busyboxconfig>

~~~diff
- ss -tnp state established '( sport = :22 )'
+ ss -tnp state established '( sport = :22 )'   # needs iproute2; otherwise: netstat -tnp | grep ':22 '
~~~

### Qubole Breach Response: Audit Vendor Roles, Hunt CloudTrail, Rotate Secrets

`2026-11-09-qubole-breach-response-audit-vendor-roles-hunt-cloudtrail-rotate-secrets`

**HARMFUL** CloudTrail command would switch off management-event logging on the trail. put-event-selectors replaces what the trail has. The post's list holds only an S3 data selector, so running it on the org trail stops recording AssumeRole, GetSecretValue and IAM changes in the middle of the incident. Source: <https://docs.aws.amazon.com/awscloudtrail/latest/APIReference/API_PutEventSelectors.html>

~~~diff
- Then go enable data events on sensitive buckets today:
+ Then go enable data events on sensitive buckets today. This call overwrites the trail's existing event selectors, so keep the management-events selector in the list and c ...
~~~

**HARMFUL** Add the missing management-events selector to the CloudTrail command. Without a Management selector the trail logs only the S3 data events named in the list. AWS's own example includes this selector first. Source: <https://docs.aws.amazon.com/cli/latest/reference/cloudtrail/put-event-selectors.html>

~~~diff
+       "Name": "Log all management events",
+       "FieldSelectors": [
+ (4 more lines)
~~~

**HARMFUL** EventBridge alert on AssumeRole never fires with a default rule. CloudTrail marks AssumeRole readOnly: true (IAM User Guide examples). A rule in the default state skips read-only management events, so the alert as described stays silent. Source: <https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-service-event-cloudtrail.html>

~~~diff
- takes an afternoon to build. It would have turned a 12-day window into minutes:
+ takes an afternoon to build. Set the rule's state to `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS`: CloudTrail records `AssumeRole` as read-only, and a rule in the defa ...
~~~

**CENTRAL** CloudTrail lookup one-liner fails: jq fromjson gets objects, not strings. With --output text the CLI prints each event as raw JSON, so jq already has an object and fromjson errors with 'only strings can be parsed' on every event. The null default also stops an error on events with no session issuer. Tested with sample events. Source: <https://docs.aws.amazon.com/cli/latest/userguide/cli-usage-output-format.html>

~~~diff
- jq -r 'fromjson | select(.userIdentity.sessionContext.sessionIssuer.arn | test("VendorRoleName"))
+ jq -r 'select(.userIdentity.sessionContext.sessionIssuer.arn // "" | test("VendorRoleName"))
~~~

**MODERATE** Inventory script fails in member accounts because list_accounts is restricted. The script uses one set of credentials for both clients. In an ordinary member account the Organizations call is denied and the script stops before it lists a role. Source: <https://docs.aws.amazon.com/es_es/cli/latest/reference/organizations/list-accounts.html>

~~~diff
- Run it across every account using your org's audit role. Then sort
+ Run it across every account using your org's audit role. `list_accounts` only works from the management account or a delegated administrator, so create the `org` client w ...
~~~

**MODERATE** Inventory script promises permissions but misses inline policies. list_attached_role_policies returns managed policies only. A vendor role whose access sits in an inline policy would look as if it had none. Source: <https://docs.aws.amazon.com/IAM/latest/APIReference/API_ListRolePolicies.html>

~~~diff
+                     inline = iam.list_role_policies(
+                         RoleName=role["RoleName"])["PolicyNames"]
~~~

**MODERATE** Add the inline policy names to the script's output. Second half of the inline-policy fix, so that the output shows them. Source: <https://docs.aws.amazon.com/IAM/latest/APIReference/API_ListRolePolicies.html>

~~~diff
+                         "inline_policies": inline,
~~~

**MODERATE** VPC flow logs cannot show S3 reads made from the vendor's side. An attacker using a cross-account role calls S3 from their own machines, so the traffic never crosses your VPC. A clean flow log would be false comfort. Source: <https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs.html>

~~~diff
- In that case, check S3 server access logs if you had them enabled, and VPC flow logs or S3 request metrics for volume anomalies.
+ ... e, check S3 server access logs if you had them enabled, and S3 request metrics for volume anomalies. VPC flow logs won't show these reads: they only cover traffic through ...
~~~

### Ghostscript Sandbox Escape Through File Uploads: Find, Patch, and Hunt

`2026-11-22-ghostscript-sandbox-escape-through-file-uploads-find-patch-and-hunt`

**HARMFUL** gs --version cannot prove a distro package is patched (container check). Distributions backport the fix without raising the upstream version, so gs --version prints the same number before and after patching. Source: <https://pwn.ai/upload2shell/research.html>

~~~diff
+ # Debian/Ubuntu image: read the full package version, suffix included
+ kubectl exec deploy/media-worker -- sh -c 'dpkg -l | grep -Ei "ghostscript|libgs"'
+ (3 more lines)
~~~

**HARMFUL** Compare the package version, not the upstream version. The upstream fix is 10.08.0, but Ubuntu 24.04 ships the fix as 10.02.1~dfsg1-0ubuntu7.10. The post's check cannot tell a stale image from a patched one. Source: <https://pwn.ai/upload2shell/research.html>

~~~diff
- Compare that output against the fixed version listed in the advisory. Record it in your ticket.
+ Compare that output against the fixed version in your distribution's advisory. Distros backport the fix without raising the upstream number, so `gs --version` can print t ...
~~~

**HARMFUL** Checklist repeats gs --version as proof of patching. Same problem as in Step 2: the upstream version does not change with a distro backport. Source: <https://pwn.ai/upload2shell/research.html>

~~~diff
- rebuild container images, and verify with `gs --version`.
+ rebuild container images, and verify the installed package version, not just `gs --version`.
~~~

**MODERATE** Image.open() alone does not run Ghostscript (indirect call example). Pillow runs Ghostscript when pixels are loaded, not when the file is opened. Source: <https://raw.githubusercontent.com/python-pillow/Pillow/main/src/PIL/Image.py>

~~~diff
- Your code calls `Image.open()` or `$imagick->readImage()`.
+ Your code calls `thumbnail()` on a Pillow image or `$imagick->readImage()`.
~~~

**MODERATE** Pillow reaches Ghostscript on load(), not on open(). The EPS plugin calls Ghostscript in load(). A reader who looks only at open() calls checks the wrong place. Source: <https://raw.githubusercontent.com/python-pillow/Pillow/main/src/PIL/EpsImagePlugin.py>

~~~diff
- A bare `Image.open()` on an untrusted file can reach it.
+ `Image.open()` only identifies the file, but the first call that loads pixels (`load()`, `thumbnail()`, `convert()`, `save()`) reaches it.
~~~

### Azure API Management Classic Tier Flaw: Find Exposure, Rotate Secrets, Hunt

`2026-11-23-azure-api-management-classic-tier-flaw-find-exposure-rotate-secrets-hunt`

**HARMFUL** Secret inventory misses identity, OpenID and OAuth client secrets. The post promises every credential-bearing object, but the script never lists these three. Identity provider and OpenID Connect client secrets were among the types exposed, so they would go unrotated. Source: <https://www.bleepingcomputer.com/news/security/microsoft-azure-flaw-exploited-to-steal-customers-api-credentials/>

~~~diff
+ echo "== Client secrets: identity providers, OpenID Connect, OAuth 2.0 servers =="
+ for kind in identityProviders openidConnectProviders authorizationServers; do
+ (3 more lines)
~~~

**HARMFUL** Rotation list omits identity and OpenID Connect provider secrets. These client secrets are stored in APIM and were in the exposed set, but the rotation section never mentions them. Source: <https://www.bleepingcomputer.com/news/security/microsoft-azure-flaw-exploited-to-steal-customers-api-credentials/>

~~~diff
+ - **Identity provider, OpenID Connect and OAuth 2.0 server client secrets:** Create a new client secret at the provider, update it in APIM, test, and delete the old one.
~~~

**HARMFUL** Checklist omits identity and OpenID Connect provider secrets. Keeps the checklist in line with the fixed inventory. Source: <https://www.bleepingcomputer.com/news/security/microsoft-azure-flaw-exploited-to-steal-customers-api-credentials/>

~~~diff
- Inventory named values, subscriptions, backends, certificates, credential manager connections, and policy XML for each instance
+ ... entory named values, subscriptions, backends, certificates, identity/OpenID Connect/OAuth client secrets, credential manager connections, and policy XML for each instance
~~~

**MODERATE** A grep match is not proof of a hardcoded secret. The grep hits the header name line, for example Authorization, whatever the value is. The secret itself is on the next line and may not match at all. Source: <https://learn.microsoft.com/en-us/azure/api-management/set-header-policy>

~~~diff
- Anything that matches and isn't a `{{named-value}}` reference is a hardcoded secret. It goes on the rotation list, and it gets moved into Key Vault as part of remediation ...
+ Treat every match as a lead, not a verdict. In a `set-header` policy the header name and its `<value>` usually sit on separate lines, so open the file and read the value ...
~~~

**MODERATE** ARM hunt query misses four other secret-read operations. The post says a clean result means this door looks unused, but reads of identity provider, OpenID Connect, OAuth server and backend secrets were not covered. Source: <https://learn.microsoft.com/en-us/azure/role-based-access-control/permissions/integration>

~~~diff
+     "identityProviders/listSecrets/action",
+     "openidConnectProviders/listSecrets/action",
+ (2 more lines)
~~~

### Unpatched Cacti Zero-Day: Find Exposed Servers, Kill Guest Access, Hunt for RCE

`2026-11-27-unpatched-cacti-zero-day-find-exposed-servers-kill-guest-access-hunt-for-rce`

**HARMFUL** nmap sweep always finds nothing: -oG leaves out script output. nmap writes script results to normal and XML output, never to grepable output, so the title is not there to grep. The sweep comes back empty and readers believe they have no Cacti servers. Source: <https://raw.githubusercontent.com/nmap/nmap/master/output.h>

~~~diff
-   -oG - 10.0.0.0/8 2>/dev/null \
-   | grep -i cacti
+   -oN - 10.0.0.0/8 2>/dev/null \
+   | awk '/^Nmap scan report for/ {h=$NF} /http-title:/ && tolower($0) ~ /cacti/ {print h, $0}'
~~~

**HARMFUL** A file in conf-available does nothing until a2enconf enables it. The post saves the rule under conf-available and only reloads. Apache does not read that folder, so the test passes and Cacti stays open. Source: <https://manpages.debian.org/trixie/apache2/a2enconf.8.en.html>

~~~diff
- apachectl configtest && systemctl reload apache2
+ # Debian/Ubuntu: files in conf-available load only after a2enconf
+ a2enconf cacti && apachectl configtest && systemctl reload apache2
~~~

**HARMFUL** nginx allow/deny can be bypassed for PHP requests. A regex location such as "location ~ \.php$" wins over a plain prefix location, so graph_view.php and every other PHP page would skip the allow list. Source: <https://nginx.org/en/docs/http/ngx_http_core_module.html>

~~~diff
- location /cacti/ {
-     # existing php-fpm config follows
+ # ^~ stops a general "location ~ \.php$" block from taking over PHP requests
+ location ^~ /cacti/ {
+ (1 more lines)
~~~

**CENTRAL** Cacti column is lastlogin, not last_login (guest check). MySQL stops with "Unknown column", so the account review does not run. Source: <https://raw.githubusercontent.com/Cacti/cacti/release/1.2.31/cacti.sql>

~~~diff
- SELECT id, username, enabled, realm, last_login
+ SELECT id, username, enabled, realm, lastlogin
~~~

**CENTRAL** Cacti column is lastlogin, not last_login (hunt query). MySQL stops with "Unknown column", so the check for rogue admins does not run. Source: <https://raw.githubusercontent.com/Cacti/cacti/release/1.2.31/cacti.sql>

~~~diff
- SELECT id, username, enabled, realm, last_login, password_change
+ SELECT id, username, enabled, realm, lastlogin, password_change
~~~

**CENTRAL** Apache rejects comments on the same line as a directive. Apache reads the words after # as more IP addresses, so configtest fails and the restriction is never loaded. Source: <https://httpd.apache.org/docs/trunk/configuring.html>

~~~diff
-         Require ip 10.20.30.0/24      # NOC / admin jump hosts
-         Require ip 192.168.100.10     # monitoring bastion
+         # NOC / admin jump hosts
+         Require ip 10.20.30.0/24
+ (2 more lines)
~~~

**MODERATE** 4HTTP2ROOT is the earlier name of the same chain, not a companion. Both names refer to one exploit chain. A reader would look for a second exploit that does not exist. _Medium confidence._ Source: <https://corgea.com/research/cacti-4http2shell-guest-sqli-realtime-poller-rce-november-2026>

~~~diff
- tracked as **4HTTP2SHELL** (with a companion named **4HTTP2ROOT**)
+ tracked as **4HTTP2SHELL** (first published as **4HTTP2ROOT**)
~~~

**MODERATE** 4HTTP2ROOT bullet treats the old name as a separate exploit. Follows from the correction above. Fixed in 2 places; the first is shown. _Medium confidence._ Source: <https://corgea.com/research/cacti-4http2shell-guest-sqli-realtime-poller-rce-november-2026>

~~~diff
- - What "4HTTP2ROOT" achieves in practice. The name suggests escalation to root, but read
+ - Whether the chain can reach root in practice. The earlier name, "4HTTP2ROOT", suggests it, but read
~~~

**MODERATE** Remote data collectors do need web access to the main server. With distributed collectors, the firewall rule in the post would break replication and remote-agent calls. Source: <https://raw.githubusercontent.com/Cacti/documentation/develop/Data-Collectors.md>

~~~diff
- The poller doesn't need inbound HTTP. It makes outbound SNMP and script calls. Cutting off web access won't stop graphs from updating.
+ On a single-server install, the poller doesn't need inbound HTTP. It makes outbound SNMP and script calls, so cutting off web access won't stop graphs from updating. If y ...
~~~

**COSMETIC** The nftables drop rule gives a timeout, not a refusal. The rule uses drop, which discards packets silently. Connection refused would come from a reject rule, or from nothing listening. _Medium confidence._ Source: <https://www.netfilter.org/projects/nftables/manpage.html>

~~~diff
- Unauthorized source gets connection refused or 403
+ Unauthorized source gets a timeout or 403
~~~

### Rejetto HFS Hits CISA KEV: Find Rogue File Servers and Hunt Intrusions

`2026-12-01-rejetto-hfs-hits-cisa-kev-find-rogue-file-servers-and-hunt-intrusions`

**HARMFUL** HFS checker misses every HFS 3.x server, the only line CVE-2026-61500 affects. HFS 3.x answers /~/admin with a redirect to /~/admin/, the script doesn't follow redirects and only accepts 200/401/403, so it reports nothing. HFS 3.x sends no HFS Server header and its front page has no 'rejetto' text either, so vulnerable servers are listed as absent. Source: <https://registry.npmjs.org/hfs/-/hfs-3.2.0.tgz>

~~~diff
- a = SESSION.get(base + "/~/admin", timeout
+ a = SESSION.get(base + "/~/admin/", timeout
~~~

**HARMFUL** HFS checker has no front-page marker for HFS 3.x. The 3.x front page embeds a script block that starts 'HFS = {' and has neither of the two markers the script looks for. Without this, a 3.x server whose admin panel is restricted is still missed. Source: <https://registry.npmjs.org/hfs/-/hfs-3.2.0.tgz>

~~~diff
- if "rejetto" in body or "httpfileserver" in body:
+ if "rejetto" in body or "httpfileserver" in body or "hfs = {" in body:  # last one: 3.x
~~~

**HARMFUL** Merging a deny-only AppLocker policy can block every other program on the machine. Once a rule collection has any rule, AppLocker runs only what is explicitly allowed. Merging this policy on a machine with no allow rules stops all other executables. Source: <https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-applocker-allow-and-deny-actions-on-rules>

~~~diff
- # Edit Action="Allow" to Action="Deny" in the XML, then:
+ # Edit Action="Allow" to Action="Deny" in the XML.
+ # STOP if this machine has no AppLocker allow rules for executables yet. A collection that
+ (2 more lines)
~~~

**CENTRAL** Windows Firewall example also blocks the admin subnet it means to allow. In Windows Firewall an explicit block rule wins over any allow rule, so the admin subnet is cut off as well. The working pattern is a scoped allow rule on top of the default inbound block. Source: <https://learn.microsoft.com/windows/security/operating-system-security/network-security/windows-firewall/rules>

~~~diff
-   New-NetFirewallRule -DisplayName "HFS-Block-Inbound" -Direction Inbound `
-     -Program $hfs -Action Block -Profile Any
+   # Don't add a block rule: it would override the allow rule below. Disable the existing
+   # allow rules for this program and rely on the default inbound block instead.
+ (4 more lines)
~~~

**MODERATE** Grepping the nmap .gnmap file can't find HFS. The sweep has no -sV and nmap's grepable format has no field for script output, so the first grep only ever matches nmap's own command-line comment. The header and title results are in the .nmap file. Source: <https://raw.githubusercontent.com/nmap/nmap/master/docs/refguide.xml>

~~~diff
- # Pull candidates out of the grepable output
- grep -iE "HFS|rejetto" hfs_sweep.gnmap
+ # Pull legacy 2.x candidates out of the normal output (script results aren't in the .gnmap file)
~~~

**MODERATE** CVE-2026-61500 is the HFS flaw, with known affected and fixed versions. The CVE record has named HFS and the version range since July 2026, and the KEV entry names HFS too. The post tells readers the mapping is unknown. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/61xxx/CVE-2026-61500.json>

~~~diff
- - One of them is **CVE-2026-61500**, rated **CVSS v4 9.3** and described as a *use of a cryptographically weak pseudo-random number generator*.
+ - The HFS flaw is **CVE-2026-61500**, rated **CVSS v4 9.3** and described as a *use of a cryptographically weak pseudo-random number generator*. It affects HFS 3.0.0 thro ...
~~~

**MODERATE** Post says the CVE-to-product mapping is unclear when both CVEs were published. CISA's November 30 entries list CVE-2026-61500 as Rejetto HFS and CVE-2026-125160 as TYPO3. Source: <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>

~~~diff
- - **Which product CVE-2026-61500 maps to.** Check the KEV entry and the vendor advisory before you assume it is the HFS bug or the TYPO3 bug.
- - **The second CVE's identifier and details.**
- (1 more lines)
+ - **The TYPO3 details.** The second flaw is CVE-2026-125160. Check the TYPO3 advisory for affected and fixed versions.
~~~

**MODERATE** Role of HFS in the Check Point activity was reported: an attacker relay. The linked article states the role the post calls unsettled. News and GreyNoise's own report agree. Source: <https://thehackernews.com/2026/12/hackers-exploit-rejetto-hfs-to-target.html>

~~~diff
- - **The exact role HFS plays in the Check Point activity.** It could be the initial access vector, staging infrastructure for payloads, or exfiltration tooling. The headl ...
+ - **How the Check Point servers were first breached.** HFS was the attacker's infrastructure: the actor compromised a Rejetto HFS server through CVE-2026-61500 and used i ...
~~~

**MODERATE** The linked article does name a threat actor, GT13. The post says its source names no actor, but the source does. Source: <https://thehackernews.com/2026/12/hackers-exploit-rejetto-hfs-to-target.html>

~~~diff
- - **Attribution.** No threat actor is named in the item I'm working from.
+ - **Who is behind it.** GreyNoise tracks the actor as GreyNoise Threat 13 (GT13), which is a tracking label rather than an identity.
~~~

**COSMETIC** Text promises publisher rules but the command only makes hash rules. The command uses -RuleType Hash only, so no publisher rule is generated. _Medium confidence._ Source: <https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-applocker-allow-and-deny-actions-on-rules>

~~~diff
- Here's an AppLocker deny rule keyed on the publisher/product where available, with a hash rule fallback for unsigned builds:
+ Here's an AppLocker deny rule keyed on file hash, which also covers unsigned builds:
~~~

### Vite Dev Servers Under Attack: Find Exposure, Patch, and Hunt Havoc C2

`2026-12-12-vite-dev-servers-under-attack-find-exposure-patch-and-hunt-havoc-c2`

**HARMFUL** "Hardened" fs.deny list removes Vite's own protections. In current Vite the default list also blocks .npmrc, .yarnrc.yml and p12, pfx, cer and der files. Setting deny replaces that list, so the post's baseline lets the dev server hand out npm tokens and key files it would have refused. Source: <https://github.com/vitejs/vite/blob/v8.4.2/docs/config/server-options.md>

~~~diff
-       // Explicitly deny sensitive files even if they live in the workspace
-       deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/id_*'],
+       // Setting this replaces Vite's default list, so keep the defaults and add to them
+       deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/id_*'],
~~~

**HARMFUL** yarn.lock scan finds nothing with the default awk on Debian or Ubuntu. \s is a gawk extension. Run under mawk, the default awk on Debian and Ubuntu, the line printed nothing for a lockfile that contains Vite, so yarn repos look free of it. The portable class works in both. Source: <https://www.gnu.org/software/gawk/manual/html_node/GNU-Regexp-Operators.html>

~~~diff
- flag && /^\s+version/{gsub
+ flag && /^[[:space:]]+version/{gsub
~~~

**HARMFUL** pnpm 11 and later ignore pnpm.overrides in package.json. pnpm 11 came out in April 2026 and dropped the package.json field, so the override has no effect and nested vulnerable copies of Vite stay. On npm, the post's two steps together (install vite, then override vite) hit a documented EOVERRIDE error. Source: <https://pnpm.io/blog/releases/11.0>

~~~diff
- For pnpm, the equivalent is `pnpm.overrides`. For yarn, it's `resolutions`.
+ For pnpm, the equivalent is `overrides` in `pnpm-workspace.yaml`; pnpm 11 and later no longer read the `pnpm` field in `package.json`. For yarn, it's `resolutions`. If `v ...
~~~

### Demystifying Linux User Namespaces: Crafting Secure Container Isolation Beyond Docker

`2026-09-29-demystifying-linux-user-namespaces-crafting-secure-container-isolation-beyond-docker`

**HARMFUL** Home directory is readable from the namespace, not "Permission denied". The process keeps your own host UID, and a new mount namespace starts as a copy of the host mounts, so your home directory stays readable and writable. A reader would think their files are out of the sandbox's reach. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/mount_namespaces.7>

~~~diff
- # ls: cannot open directory '/home/<youruser>': Permission denied
+ # Works: the host's files are still visible, and on the host you are still <youruser>
~~~

**HARMFUL** CLONE_NEWNS does not hide the host filesystem. A new mount namespace is a copy of the parent's mounts. Without pivot_root the whole host filesystem stays visible, so the text credits the sandbox with isolation it does not have. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/mount_namespaces.7>

~~~diff
- ... ven though you are `root` *inside* the user namespace, the `mount_namespace` you also created (via `CLONE_NEWNS`) means you don't see the host's filesystem directly. More ...
+ ... ven though you are `root` *inside* the user namespace, the `user_namespace` mapping means that your UID 0 *inside* the namespace is mapped to your unprivileged host UID ( ...
~~~

**CENTRAL** C program does not compile: fcntl.h and signal.h are missing. open() and O_WRONLY come from fcntl.h. gcc and clang both stop with "O_WRONLY undeclared". kill() and SIGKILL are declared in signal.h. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/open.2>

~~~diff
+ #include <fcntl.h>
+ #include <signal.h>
~~~

**CENTRAL** Child does not wait for its UID map, so it can start as nobody (child side). Nothing holds the child back until the parent has written uid_map. In a local test about 1 run in 20 printed UID or GID 65534 instead of 0, and a shell started that early also loses its capabilities. The man page's own example uses a pipe for this; the edited program was compiled and run 200 times with no failure. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/user_namespaces.7>

~~~diff
+     // Wait until the parent has written our UID/GID maps. It closes the write
+     // end of the pipe when it is done, so read() then returns 0 (EOF).
+ (8 more lines)
~~~

**CENTRAL** Child does not wait for its UID map (create the pipe). Second part of the synchronisation fix. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/user_namespaces.7>

~~~diff
+     // Pipe that holds the child back until its UID/GID maps exist
+     int pipe_fd[2];
+ (4 more lines)
~~~

**CENTRAL** Child does not wait for its UID map (pass the pipe to clone). Third part of the synchronisation fix. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/user_namespaces.7>

~~~diff
-                             NULL);
+                             pipe_fd);
~~~

**CENTRAL** Child does not wait for its UID map (release the child). Last part of the synchronisation fix. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/user_namespaces.7>

~~~diff
+     close(pipe_fd[1]); // Let the child continue
~~~

**CENTRAL** uid_map error message blames /etc/subuid, which plays no part here. An unprivileged process may map its own UID directly. The kernel never reads /etc/subuid, so configuring it cannot fix this failure. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/user_namespaces.7>

~~~diff
-         // If this fails, it often means /etc/subuid and /etc/subgid aren't configured.
-         fprintf(stderr, "Failed to write uid_map. Ensure /etc/subuid is configured for your user.\n");
+         // Mapping only our own UID needs no /etc/subuid entry
+         fprintf(stderr, "Failed to write uid_map. Unprivileged user namespaces may be restricted here.\n");
~~~

**CENTRAL** gid_map error message blames /etc/subgid. Same error for the group map. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/user_namespaces.7>

~~~diff
- Failed to write gid_map. Ensure /etc/subgid is configured for your user.
+ Failed to write gid_map. Unprivileged user namespaces may be restricted here.
~~~

**CENTRAL** /etc/subuid is not needed before running this program. Creating a user namespace and mapping your own single ID needs no subuid entry (tested as a user with none). The files matter only for ranges and are read by newuidmap/newgidmap. Source: <https://raw.githubusercontent.com/shadow-maint/shadow/master/man/newuidmap.1.xml>

~~~diff
- **Before Running (Important!): `/etc/subuid` and `/etc/subgid`**
- For an unprivileged user to create `user_namespaces` and map UIDs/GIDs, the system needs to know which ranges of UIDs/GIDs that user is allowed to "own" within a namespac ...
- (1 more lines)
+ **Mapping More Than One ID: `/etc/subuid` and `/etc/subgid`**
+ Our program needs no setup: an unprivileged user may always map their own UID and GID, one ID each. To map a whole *range* of IDs, as full containers do, the system needs ...
+ (1 more lines)
~~~

**CENTRAL** The kernel does not read /etc/subuid or /etc/subgid. The kernel allows a single-ID map of the caller's own ID by itself; the subid files belong to the shadow tools. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/kernel/user_namespace.c>

~~~diff
- These lines tell the kernel that `youruser` can map internal UIDs/GIDs starting from `100000` on the host, for a total of `65536` IDs. Our program only maps `0` (inside) ...
+ These lines tell `newuidmap` and `newgidmap` that `youruser` can map internal UIDs/GIDs starting from `100000` on the host, for a total of `65536` IDs. The kernel itself ...
~~~

**CENTRAL** unshare --pid without --fork leaves a shell that cannot run commands. Without --fork, bash itself stays outside the new PID namespace; once its first child exits, every further command fails with "fork: Cannot allocate memory" (reproduced). --mount-proc also gives a new mount namespace with a matching /proc. Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/unshare.1.adoc>

~~~diff
- unshare --map-root-user --pid --mount --net --uts bash
+ unshare --map-root-user --fork --pid --mount-proc --net --uts bash
~~~

**CENTRAL** --map-root-user maps to your own UID, not a subuid range. --map-root-user maps UID 0 to the caller's current effective UID, one ID only. Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/unshare.1.adoc>

~~~diff
- # Your root user inside will be mapped to a subuid/subgid range on the host.
+ # Your root user inside will be mapped to your own unprivileged UID/GID on the host.
~~~

**CENTRAL** unshare --map-root-user does not rely on /etc/subuid. The subid files are used only by the range options such as --map-users=auto. Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/unshare.1.adoc>

~~~diff
- This command relies on `/etc/subuid` and `/etc/subgid` just like our C program.
+ Like our C program, this command maps only your own UID and GID, so it needs no `/etc/subuid` or `/etc/subgid` entries.
~~~

**MODERATE** unprivileged_userns_clone is a distribution patch, not a general check. kernel.unprivileged_userns_clone does not exist in the mainline kernel, so on many distributions the check fails with "No such file or directory" although user namespaces work. The mainline limit is user.max_user_namespaces. On Ubuntu 24.04 the printed check looks fine while AppArmor strips the capabilities the demo needs (Ubuntu 24.04 release notes). _Medium confidence._ Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/namespaces.7>

~~~diff
- sysctl kernel.unprivileged_userns_clone
- # Expected output: kernel.unprivileged_userns_clone = 1
- (1 more lines)
+ sysctl user.max_user_namespaces
+ # Any value above 0 means the kernel allows user namespaces
+ (4 more lines)
~~~

**MODERATE** cgroups are not a namespace. Control groups are a separate kernel feature. The cgroup namespace only changes the view of the cgroup tree and limits nothing. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/cgroups.7>

~~~diff
- you can use `user_namespaces` with other namespaces (like `cgroups` for resource limits) to create
+ you can use `user_namespaces` with other namespaces and with `cgroups` (for resource limits) to create
~~~

### Crafting a Custom x86-64 System Call Fuzzer with AFL++

`2026-10-11-crafting-a-custom-x86-64-system-call-fuzzer-with-afl`

**HARMFUL** chroot and unshare do not contain a fuzzer that attacks the shared host kernel. chroot and namespaces leave the harness on the host's own kernel. A reader who picks one of them can panic or corrupt the machine they are working on. Source: <https://raw.githubusercontent.com/google/gvisor/master/README.md>

~~~diff
- This often means running the harness in a sandbox (e.g., `chroot`, `unshare`, or a VM) or carefully tracking resources.
+ Run the harness in a disposable VM. `chroot` and `unshare` still share the host's kernel, which is the very thing being fuzzed, so a kernel bug (or a random `kill` or `re ...
~~~

**HARMFUL** unshare is said to isolate the fuzzer from the host system. Namespaces give a process its own view of some global resources; they do not separate it from the kernel being fuzzed. The same wrong claim appears in the resource management bullet. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/namespaces.7>

~~~diff
- Use `unshare` to isolate the fuzzer from the host system, creating a fresh namespace for each execution. This helps avoid global state pollution and ensures consistent te ...
+ Inside the test VM, use `unshare` to give each execution a fresh set of namespaces. This helps avoid global state pollution and keeps test environments consistent. It doe ...
~~~

**CENTRAL** Harness never reads the fuzz input: read() is given &buf and &len. read() was passed a pointer as its byte count and the address of a pointer as its buffer. afl-clang-fast (clang) rejects this as an error, and with older compilers it overwrites the stack while len stays 0, so no syscall is ever fuzzed. __AFL_FUZZ_STDIN_FD does not exist in AFL++, and the commented sample was shorter than one 56-byte record. The replacement was compiled and run. Source: <https://raw.githubusercontent.com/AFLplusplus/AFLplusplus/stable/instrumentation/README.persistent_mode.md>

~~~diff
-     unsigned char *buf = NULL;
-     size_t len = 0;
- (18 more lines)
+     // Read one test case. afl-fuzz delivers it on stdin by default.
+     // (For faster shared-memory input, see __AFL_FUZZ_INIT(), __AFL_FUZZ_TESTCASE_BUF
+ (9 more lines)
~~~

**CENTRAL** afl-clang-fast gives no kernel coverage, so AFL++ gets no guidance from the kernel. The post presents this as coverage-guided syscall fuzzing, but only the small user-space parser is instrumented. Kernel coverage comes from KCOV, which the harness never uses. Source: <https://raw.githubusercontent.com/torvalds/linux/master/Documentation/dev-tools/kcov.rst>

~~~diff
- These wrappers instrument your code for coverage tracking.
+ These wrappers instrument the harness for coverage tracking. They don't instrument the kernel, so AFL++ sees new paths in your parser and not in the syscalls it triggers. ...
~~~

**CENTRAL** AFL++ skips empty seed files, so the listed seed setup makes afl-fuzz abort. afl-fuzz ignores zero-length files in the input directory. With empty.bin as the only seed it exits with "No usable test cases". The new command was run and produces a 56-byte file. Source: <https://raw.githubusercontent.com/AFLplusplus/AFLplusplus/stable/src/afl-fuzz-init.c>

~~~diff
-     echo -n "" > in/empty.bin
+     # One 56-byte record: getpid (39 = 0x27) with six zero arguments
+     { printf '\x27'; head -c 55 /dev/zero; } > in/getpid.bin
~~~

**CENTRAL** Seed advice lists empty files, which AFL++ ignores. Zero-length files are skipped when seeds are loaded, so they give the fuzzer nothing to start from. Source: <https://raw.githubusercontent.com/AFLplusplus/AFLplusplus/stable/src/afl-fuzz-init.c>

~~~diff
-     *   Empty files.
+     *   A single harmless record, such as one `getpid` call. (AFL++ skips empty files.)
~~~

**CENTRAL** An AFL++ crash means the harness died, not that the kernel panicked. AFL++ only sees the exit status of the program it runs. Treating every saved crash as a kernel panic gives false kernel bugs, while a real panic stops the fuzzer before it can save anything. Source: <https://raw.githubusercontent.com/AFLplusplus/AFLplusplus/stable/docs/afl-fuzz_approach.md>

~~~diff
- These are the gold standard. A crash indicates a kernel panic, an oops, or an unhandled exception triggered by your fuzzed syscall sequence. You'll get a unique test case ...
+ AFL++ saves a crash when the *harness process* dies from a fatal signal. Many of these will be harness artifacts, such as a fuzzed syscall that unmaps or overwrites the h ...
~~~

**MODERATE** __AFL_HAVE_MANUAL_INIT is not an AFL++ macro; the deferred init never runs. AFL++ defines __AFL_HAVE_MANUAL_CONTROL. With the invented name the #ifdef is always false, so __AFL_INIT() is silently compiled out. Source: <https://raw.githubusercontent.com/AFLplusplus/AFLplusplus/stable/instrumentation/README.persistent_mode.md>

~~~diff
- #ifdef __AFL_HAVE_MANUAL_INIT
+ #ifdef __AFL_HAVE_MANUAL_CONTROL
~~~

**MODERATE** Crash and hang output paths are missing the default/ instance directory. With no -M or -S name, current AFL++ writes to an instance directory called default, so out/crashes does not exist. Source: <https://raw.githubusercontent.com/AFLplusplus/AFLplusplus/stable/docs/env_variables.md>

~~~diff
- AFL++ will report crashes in the `out/crashes` directory and hangs in `out/hangs`.
+ AFL++ will report crashes in the `out/default/crashes` directory and hangs in `out/default/hangs`.
~~~

**MODERATE** afl-replay does not exist. AFL++ ships no afl-replay tool; its documentation says to feed the saved file to the target. The path also needed the default/ directory. Source: <https://raw.githubusercontent.com/AFLplusplus/AFLplusplus/stable/README.md>

~~~diff
- Use `afl-replay` or simply run your fuzzer executable with the crashing input: `./syscall_fuzzer < out/crashes/<id>`.
+ Run your fuzzer executable with the crashing input: `./syscall_fuzzer < out/default/crashes/<id>`.
~~~

### Fortifying Linux Filesystem Integrity with dm-verity and Secure Boot

`2026-10-23-fortifying-linux-filesystem-integrity-with-dm-verity-and-secure-boot`

**HARMFUL** Secure Boot does not protect a root hash on the GRUB command line. The post says putting the root hash on the kernel command line is the verified path. Secure Boot does not check the initramfs or GRUB's config, so an attacker with root can rebuild the hash tree and swap the hash, and the machine still boots cleanly. _Medium confidence._ Source: <https://fedoraproject.org/wiki/Changes/Unified_Kernel_Support_Phase_1>

~~~diff
- Verifies the kernel's signature and the `dm-verity` root hash. This is often done by embedding the root hash directly into the kernel command line or by having the bootlo ...
+ Verifies the kernel's signature. In a standard GRUB setup, that does not cover the initramfs or the kernel command line in GRUB's configuration, so a root hash placed the ...
~~~

**HARMFUL** Secure Boot does not check a separate initramfs. Common distributions build the initramfs locally and leave it unsigned. The initramfs sets up dm-verity, so a reader who assumes it is checked has a gap in the chain. Source: <https://documentation.ubuntu.com/security/security-features/platform-protections/secure-boot/>

~~~diff
- (initramfs) must be signed with keys trusted by Secure Boot.
+ (initramfs) must be signed with keys trusted by Secure Boot. Secure Boot does not check a separate initramfs file by itself, which is why bundling both into a signed UKI ...
~~~

**CENTRAL** veritysetup script uses invented options and output, so it always fails. --data-device, --hash-device and --hash-algo do not exist, and veritysetup never prints VERITY_TABLE_STRING or VERITY_ROOT_HASH lines, so the script always exits 1. Formatting twice would also give a table and root hash that do not match, because the salt is random. Source: <https://raw.githubusercontent.com/mbroz/cryptsetup/main/man/veritysetup.8.adoc>

~~~diff
- #    This command generates the hash tree and outputs the parameters needed for dmsetup.
- #    The 'root_hash' variable will hold the critical root hash.
- (31 more lines)
+ #    This command generates the hash tree and prints the root hash.
+ #    The 'VERITY_ROOT_HASH' variable will hold the critical root hash.
+ (17 more lines)
~~~

**CENTRAL** dm-verity.root_hash and dm-verity.data_device are invented parameters. The kernel's dm-verity module has no such parameters, so the system would not set up verity. systemd-veritysetup-generator reads roothash= and the systemd.verity_root_* options. Source: <https://raw.githubusercontent.com/systemd/systemd/main/man/systemd-veritysetup-generator.xml>

~~~diff
- are often passed to the kernel via the bootloader's command line (e.g., `root=/dev/mapper/verity_root dm-verity.root_hash=<HASH> dm-verity.data_device=<DEVICE>`).
+ are often passed on the kernel command line. With systemd in the initramfs, that is `roothash=<HASH> systemd.verity_root_data=<DATA_DEVICE> systemd.verity_root_hash=<HASH ...
~~~

**MODERATE** systemd-veritysetup activates devices, it does not regenerate or sign hashes. systemd-veritysetup only sets up existing verity devices at boot. Building the hash partition and signing the boot image are done by other tools. Source: <https://raw.githubusercontent.com/systemd/systemd/main/man/systemd-veritysetup@.service.xml>

~~~diff
- Consider solutions like `systemd-veritysetup` or distribution-specific tools that automate this.
+ Consider tools that automate this: `systemd-repart` can generate the verity partitions, `ukify` can build and sign the UKI, and `systemd-veritysetup` activates the device ...
~~~

### Hunting Microsoft 365 Token Replay Attacks and Locking Down Entra ID

`2026-10-26-hunting-microsoft-365-token-replay-attacks-and-locking-down-entra-id`

**HARMFUL** Token Protection credited with stopping replay of AitM-captured browser sessions. Microsoft enforces Token Protection for native apps on Exchange, SharePoint and Teams. Browser support is a preview limited to Azure Resource Manager, so the stolen-cookie attack this post is about still works against Outlook on the web. Source: <https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-token-protection>

~~~diff
- A token exfiltrated from that device, or captured in a relay, will not be accepted when replayed from somewhere else.
+ A bound token exfiltrated from that device will not be accepted when replayed from somewhere else. It covers native apps, not Outlook on the web or other Microsoft 365 br ...
~~~

**HARMFUL** Takeaway repeats that Token Protection makes stolen sessions useless. Same overstatement in the conclusion. Token Protection does not cover Microsoft 365 browser sessions. Source: <https://learn.microsoft.com/en-us/entra/identity/conditional-access/deployment-guide-token-protection-windows>

~~~diff
- Phishing-resistant MFA, compliant-device requirements, and Token Protection make stolen sessions useless.
+ Phishing-resistant MFA and compliant-device requirements make a relayed sign-in fail, and Token Protection blocks replay of tokens bound to native apps.
~~~

**CENTRAL** Hunt 1 query fails: LocationDetails doesn't exist after the union. When a column has different types in the two tables, union renames it to LocationDetails_dynamic and LocationDetails_string. The later reference to LocationDetails then fails to resolve and the whole query errors out. Parsing it inside each leg fixes that. Source: <https://learn.microsoft.com/kusto/query/union-operator>

~~~diff
-     (SigninLogs | where TimeGenerated > ago(lookback)),
-     (AADNonInteractiveUserSignInLogs | where TimeGenerated > ago(lookback))
- (2 more lines)
+ // LocationDetails is dynamic in SigninLogs but a string in the non-interactive table,
+ // so normalize it before the union (union splits mismatched types into separate columns)
+ (6 more lines)
~~~

### Gheist and GitHub Actions Secrets Theft: Detect, Rotate, Lock Down

`2026-10-27-gheist-and-github-actions-secrets-theft-detect-rotate-lock-down`

**HARMFUL** CODEOWNERS and branch protection don't stop a workflow pushed to a new branch. Code owner review applies to pull requests into protected branches. Gheist pushes its workflow on a new ci-sync branch, so a reader with only this control is still fully exposed. A push ruleset on the path covers every branch. Source: <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets>

~~~diff
+ That only guards merges into the branches you protect. A stolen token can still push a workflow on a brand-new branch, where `on: push` runs it with repository secrets, w ...
~~~

**HARMFUL** Checklist repeats the CODEOWNERS-only protection. Keeps the checklist in line with the corrected section: review rules alone don't cover new branches. Source: <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets>

~~~diff
- - [ ] Require review on `.github/workflows/` via CODEOWNERS and rulesets
+ - [ ] Require review on `.github/workflows/` via CODEOWNERS, and block direct pushes to that path with a push ruleset
~~~

**MODERATE** Says the source doesn't explain how Gheist beats log masking, but it does. The Hacker News article the post cites reports Wiz's finding that the secrets are base32-encoded to defeat masking. The post tells readers this is unknown. The source here is news coverage of the Wiz analysis. _Medium confidence._ Source: <https://thehackernews.com/2026/10/gheist-uses-stolen-github-tokens-to.html>

~~~diff
- I'm not claiming that's how Gheist does it, because the source doesn't say. But you should never treat log masking as a security boundary.
+ That is how Gheist does it: according to Wiz, the workflow prints the secrets encoded in base32, so the text no longer matches what GitHub masks. Never treat log masking ...
~~~

**MODERATE** Audit log IP addresses are off by default. Source IPs only appear after an owner enables the setting. A reader querying actor_ip without it gets nothing and may read that as no suspicious activity. Source: <https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/displaying-ip-addresses-in-the-audit-log-for-your-organization>

~~~diff
- - **Token activity from unexpected IPs**, since the audit log records `actor_ip` for many events
+ - **Token activity from unexpected IPs**, if your organization has turned on IP addresses in the audit log (GitHub hides them by default)
~~~

**MODERATE** OIDC trust policy fails for repositories created after July 15, 2026. GitHub changed the default subject claim on July 15, 2026. The exact-match policy in the post would reject every token from a newer repository, and the deploy job would fail to assume the role. Source: <https://docs.github.com/en/actions/reference/security/oidc>

~~~diff
+ Repositories created, renamed, or transferred after July 15, 2026 use a `sub` that includes numeric IDs, such as `repo:YOUR_ORG@123456/YOUR_REPO@456789:environment:produc ...
~~~

### Outlook NTLMv2 Hash Leak: Find, Patch, Block, and Hunt for Relay

`2026-11-11-outlook-ntlmv2-hash-leak-find-patch-block-and-hunt-for-relay`

**HARMFUL** Perimeter SMB block lets IPv6 through. 'ip daddr' matches IPv4 packets only, and the chain's policy is accept. An attacker host with an IPv6 address still receives the SMB connection and the hash. Syntax checked with nft, whose debug output shows the IPv4-only test. Source: <https://manpages.debian.org/trixie/nftables/nft.8.en.html>

~~~diff
+     # The rule above matches IPv4 only. Exclude your own global prefix here if you have one
+     ip6 daddr != { fc00::/7, fe80::/10 } tcp dport { 139, 445 } \
+ (1 more lines)
~~~

**HARMFUL** Windows firewall rule blocks outbound SMB over IPv4 only. A rule matches only the addresses it lists, and all four ranges are IPv4. On a network with IPv6 the laptop can still send SMB, and the hash, to the internet. Source: <https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule?view=windowsserver2025-ps>

~~~diff
+     -Profile Any -Group 'Security Baseline'
+ # The ranges above are IPv4 only, so block SMB to global IPv6 addresses too.
+ (4 more lines)
~~~

**CENTRAL** SMB is opened by the Windows kernel, so filtering on outlook.exe finds nothing. When Outlook touches a UNC path, the Windows SMB client in the kernel makes the connection. The hunt as written would come back empty even on a compromised machine. _Medium confidence._ Source: <https://www.elastic.co/guide/en/security/8.19/prebuilt-rule-8-3-3-direct-outbound-smb-connection.html>

~~~diff
- Outlook has no business initiating SMB connections to public IP addresses:
+ No workstation has business making SMB connections to public IP addresses. The Windows kernel (PID 4) opens these connections, not `outlook.exe`, so don't filter on the O ...
~~~

**CENTRAL** Remove the Outlook process filter from the SMB hunt. Same cause: the process filter excludes the very events the hunt is looking for. Microsoft's own hunt for the 2023 Outlook flaw searches port 445 to public addresses without an Outlook filter. _Medium confidence._ Source: <https://www.elastic.co/guide/en/security/8.19/prebuilt-rule-8-3-3-direct-outbound-smb-connection.html>

~~~diff
- | where InitiatingProcessFileName in~ ("outlook.exe", "olk.exe")
- | project Timestamp, DeviceName, InitiatingProcessAccountName,
- (1 more lines)
+ | project Timestamp, DeviceName, InitiatingProcessFileName, InitiatingProcessId,
+           InitiatingProcessAccountName, RemoteIP, RemotePort, ActionType
~~~

**MODERATE** The WebDAV helper's parent is svchost.exe, never Outlook. The WebClient service starts rundll32, so waiting for an Outlook parent would dismiss every real hit. Source: <https://www.microsoft.com/en-us/security/blog/2023/03/24/guidance-for-investigating-attacks-using-cve-2023-23397/>

~~~diff
- Look for external hostnames or IP addresses in the command line. Pay special attention when the parent chain traces back to Outlook.
+ ... for external hostnames or IP addresses in the command line. The parent will be the `svchost.exe` that hosts the WebClient service, not Outlook, so judge each hit by its d ...
~~~

**MODERATE** Relay query filters out the machine accounts the text says to look for. The query drops every account ending in $, then the text says to prioritise those accounts in its results. They can never appear. _Medium confidence._ Source: <https://learn.microsoft.com/da-dk/azure/data-explorer/kusto/query/not-endswith-operator>

~~~diff
- This is the classic signature of coerced-authentication relay.
+ ... is is the classic signature of coerced-authentication relay. The query above filters these accounts out, so run it again without the `TargetUserName !endswith "$"` condit ...
~~~

**MODERATE** This Outlook flaw does need the user to open a file. The record scores user interaction as required (UI:R), and Microsoft's description is about a missing warning when the user acts. It is not a no-click flaw. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/124xxx/CVE-2026-124194.json>

~~~diff
- and it can hand attackers credential material with little or no user interaction.
+ and it can hand attackers credential material when someone opens a single crafted message file.
~~~

**COSMETIC** Reword the lead-in to the second SMB query to match. The first query no longer filters on a process, so 'widen it' would make no sense. _Medium confidence._ Source: <https://www.elastic.co/guide/en/security/8.19/prebuilt-rule-8-3-3-direct-outbound-smb-connection.html>

~~~diff
- Widen it to any process. SMB to the internet from a workstation is suspicious no matter what started it:
+ Then group the same traffic by destination. SMB to the internet from a workstation is suspicious no matter what started it:
~~~

### HashiCorp CI Compromise: Freeze Upgrades, Verify Binaries, Rotate Secrets, Hunt

`2026-12-09-hashicorp-ci-compromise-freeze-upgrades-verify-binaries-rotate-secrets-hunt`

**HARMFUL** Signature check never touches the binary already installed. The section is titled 'Verify the Binaries You Already Have', but the commands only check a fresh download. A tampered installed binary passes unnoticed. Source: <https://developer.hashicorp.com/well-architected-framework/verify-hashicorp-binary>

~~~diff
+ # So far this only proves the zip you just downloaded is good.
+ # If you installed from the zip, these two hashes should match:
+ (2 more lines)
~~~

**HARMFUL** Lock-file history command skips the lock file in the repo root. Without glob magic, Git needs a folder before the file name, so a lock file in the repo root is left out (tested). A hash change there would not show. Source: <https://raw.githubusercontent.com/git/git/master/Documentation/glossary-content.adoc>

~~~diff
- -- '**/.terraform.lock.hcl' |
+ -- ':(glob)**/.terraform.lock.hcl' |
~~~

### Demystifying IORING_OP_URING_CMD: Crafting Custom Kernel-Bypass Operations for Secure Data Paths

`2026-09-27-demystifying-ioring-op-uring-cmd-crafting-custom-kernel-bypass-operations-for-secure-data-paths`

**HARMFUL** The handler logs 'Securely zeroed' and returns success without clearing anything. The handler does no clearing but logs that the buffer was securely zeroed and reports success, so secrets would stay in memory. cmd->res, IORING_CMD_DEFER and kunmap_local_page() are invented; the return value is the result. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/io_uring/uring_cmd.c>

~~~diff
-     if (data->len == 0) {
-         return 0; // Nothing to do
- (46 more lines)
+     // The payload can sit in memory shared with userspace, so read each field once
+     addr = READ_ONCE(data->addr);
+ (6 more lines)
~~~

**CENTRAL** The handler belongs to the target file (a device), not to an io_uring descriptor. io_uring calls the uring_cmd method of the file named in the request, not anything attached to the ring's own descriptor. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/io_uring/uring_cmd.c>

~~~diff
- to a kernel-side handler associated with a specific `io_uring` file descriptor.
+ to a kernel-side handler associated with a specific file descriptor, such as an open device node.
~~~

**CENTRAL** There is no io_uring callback registry; handlers are a file_operations method. The dispatch is a direct call to file->f_op->uring_cmd. No registration function exists. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/linux/fs.h>

~~~diff
- This typically involves registering a callback with `io_uring`'s internal command dispatch mechanism.
+ You don't register anything with `io_uring` itself: the handler is the `uring_cmd` callback in the `file_operations` of the file that the command is sent to. A small misc ...
~~~

**CENTRAL** linux/io_uring_cmd.h and io_uring_cmd_register don't exist. The header is linux/io_uring/cmd.h (since 6.8), and no io_uring_cmd_register function exists in it. The module fails at the first include. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/linux/io_uring/cmd.h>

~~~diff
- // Simplified kernel module snippet
- #include <linux/io_uring.h>
- (2 more lines)
+ // Simplified kernel module: a misc device with a uring_cmd handler
+ #include <linux/fs.h>
+ (3 more lines)
~~~

**CENTRAL** cmd->cmd is not a field of struct io_uring_cmd on current kernels. The payload is read through cmd->sqe->cmd. The old cmd->cmd pointer is gone from current kernels, so this doesn't compile. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/linux/io_uring/cmd.h>

~~~diff
-     struct my_zero_fill_cmd *data = (struct my_zero_fill_cmd *)cmd->cmd;
-     struct iov_iter iter;
- (1 more lines)
+     const struct my_zero_fill_cmd *data = (const void *)cmd->sqe->cmd;
+     u64 addr;
+ (1 more lines)
~~~

**CENTRAL** struct io_uring_cmd_desc is invented and the module never exposes its handler. No io_uring_cmd_desc structure exists, and the init function registers nothing while logging that it did. A misc device with .uring_cmd in its file_operations is the real way to receive these commands. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/linux/fs.h>

~~~diff
- static struct io_uring_cmd_desc my_cmd_desc = {
-     .cmd_op = MY_SECURE_ZERO_FILL_CMD,
- (21 more lines)
+ static const struct file_operations my_fops = {
+     .owner     = THIS_MODULE,
+ (8 more lines)
~~~

**CENTRAL** The note describes io_uring_cmd_register and uring_cmd_issue, which don't exist. Neither io_uring_cmd_register nor a uring_cmd_issue callback is in the kernel; the callback is file_operations.uring_cmd. Commands to a file without it fail with EOPNOTSUPP. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/io_uring/uring_cmd.c>

~~~diff
- **Important Note on Kernel Module:** The `io_uring_cmd_register` and related functions are part of the internal `io_uring` API and are not directly exposed for arbitrary ...
- 1.  Creating a character device driver.
- (3 more lines)
+ **Important Note on Kernel Module:** `io_uring` has no function for registering a command handler on its own. A handler is always reached through a file, so a practical i ...
+ 1.  Creating a character device driver (a misc device is the simplest kind).
+ (3 more lines)
~~~

**CENTRAL** Userspace example needs the header for opening the device. The command has to be sent to an open device, so the example needs open(). Nothing in it used sys/syscall.h. Source: <https://raw.githubusercontent.com/axboe/liburing/master/src/include/liburing.h>

~~~diff
- #include <sys/syscall.h>
+ #include <fcntl.h> // For open
~~~

**CENTRAL** Userspace example never opens the device that handles the command. Without a device descriptor the command has no handler. liburing also returns -errno, so perror() would print an unrelated error. Source: <https://raw.githubusercontent.com/axboe/liburing/master/man/io_uring_queue_init.3>

~~~diff
-     // Initialize io_uring
-         perror("io_uring_queue_init");
+     // Open the device created by the kernel module
+     int dev_fd = open("/dev/zero_fill", O_RDWR);
+ (6 more lines)
~~~

**CENTRAL** io_uring_prep_uring_cmd takes cmd_op before fd, and fd is required. The arguments were swapped, so this sent command 0 to file descriptor 0x1337 and would fail with EBADF. There are no generic commands without a file. Source: <https://raw.githubusercontent.com/axboe/liburing/master/src/include/liburing.h>

~~~diff
-     io_uring_prep_uring_cmd(sqe, 0 /* fd, not used for generic commands, but for device-specific */, MY_SECURE_ZERO_FILL_CMD);
+     // The arguments are the command code, then the file descriptor that handles it.
+     io_uring_prep_uring_cmd(sqe, MY_SECURE_ZERO_FILL_CMD, dev_fd);
~~~

**CENTRAL** kunmap_local_page doesn't exist; the call is kunmap_local. The counterpart of kmap_local_page() is kunmap_local(). The last sentence described the old handler. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/linux/highmem-internal.h>

~~~diff
- always use safe kernel functions like `copy_from_user`, `get_user_pages_fast`, `kmap_local_page`, `kunmap_local_page`, and `put_page` to validate and access memory. Never ...
+ always use safe kernel functions like `copy_from_user`, `clear_user`, `get_user_pages_fast`, `kmap_local_page`, `kunmap_local`, and `put_page` to validate and access memo ...
~~~

**CENTRAL** fd is the third argument of io_uring_prep_uring_cmd, not the second. The signature is (sqe, cmd_op, fd), and the opcode always needs a file. Source: <https://raw.githubusercontent.com/axboe/liburing/master/src/include/liburing.h>

~~~diff
- your `IORING_OP_URING_CMD` operations will typically be associated with a specific file descriptor (e.g., opened on your custom device driver). The `io_uring_prep_uring_c ...
+ your `IORING_OP_URING_CMD` operations are always sent to a specific file descriptor (e.g., opened on your custom device driver). The `io_uring_prep_uring_cmd` function ta ...
~~~

**MODERATE** The problem with memset is compiler removal, not speculation; the call was malformed too. The real risk is dead-store elimination, and explicit_bzero() already solves it in userspace. A reader would think they need a kernel module to clear a secret. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man3/bzero.3>

~~~diff
- Instead of `memset(0, ...)` in userspace, which could be speculative or leave traces, we want a kernel-guaranteed zero-fill of a userspace buffer.
+ A plain `memset(buf, 0, len)` in userspace can be removed by the compiler if the buffer is never read again. `explicit_bzero()` is the usual fix for that, but a zero-fill ...
~~~

**MODERATE** sqe->cmd is a byte array with 16 usable bytes, not eight __u64. Copying 64 bytes into a normal 64-byte SQE, as the comment allows, would overwrite the next queue entries. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/uapi/linux/io_uring.h>

~~~diff
-     // The `cmd` field in `io_uring_sqe` is an array of __u64.
-     // Ensure the size fits (up to 8 __u64 for `cmd[8]`).
+     // The `cmd` field in `io_uring_sqe` is a byte array at the end of the SQE.
+     // It holds 16 bytes, or 80 if the ring is set up with IORING_SETUP_SQE128.
~~~

**MODERATE** Comment about checking the kernel's 'actual zeroing' no longer applies. Goes with the corrected handler, which does clear the buffer. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/io_uring/uring_cmd.c>

~~~diff
-     // Verify if it's actually zeroed (in a real scenario, this would check against the kernel's actual zeroing)
+     // Verify that the whole buffer is zeroed
~~~

**MODERATE** Run instructions say the example can't work end to end. Goes with the corrected module, which provides the device the app opens. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/drivers/base/devtmpfs.c>

~~~diff
- # You would then need to load your kernel module and run this app.
- # Since the kernel module is a simplified example, this won't work end-to-end
- (1 more lines)
+ # Build and load the kernel module first (on a test machine), then run this
+ # app as root, because /dev/zero_fill is root-only by default.
~~~

**MODERATE** Fewer context switches don't shrink the attack surface; a kernel handler adds to it. The kernel's own docs describe turning io_uring off as what shrinks the attack surface. A reader could add kernel code believing it hardens the system. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/admin-guide/sysctl/kernel.rst>

~~~diff
- you minimize the number of context switches between userspace and kernel space, reducing both performance overhead and the attack surface.
+ ... ntext switches between userspace and kernel space, reducing performance overhead. This doesn't shrink the attack surface: each handler is new kernel code that userspace c ...
~~~

**COSMETIC** perror() after io_uring_submit prints the wrong error. liburing returns -errno and doesn't promise to set errno. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/axboe/liburing/master/man/io_uring_submit.3> <https://raw.githubusercontent.com/axboe/liburing/master/man/io_uring_wait_cqe.3>

~~~diff
-         perror("io_uring_submit");
+         fprintf(stderr, "io_uring_submit: %s\n", strerror(-ret));
~~~

**COSMETIC** cqe->user_data is a __u64 but is printed with %p. Passing a 64-bit integer for %p is undefined and draws a compiler warning. io_uring_cqe_get_data() returns the pointer. Source: <https://raw.githubusercontent.com/axboe/liburing/master/src/include/liburing.h>

~~~diff
- cqe->res, cqe->user_data);
+ cqe->res, io_uring_cqe_get_data(cqe));
~~~

### Building a High-Performance, Secure QUIC Server in Rust from Scratch

`2026-10-06-building-a-high-performance-secure-quic-server-in-rust-from-scratch`

**HARMFUL** Pins a quinn line with unpatched remote denial-of-service flaws. quinn 0.10 resolves to quinn-proto 0.10.6, which one crafted packet from an unauthenticated client can panic (CVE-2026-31812, March 2026) and which can be driven out of memory (CVE-2026-25800, June 2026). Neither has a 0.10 fix, so the post's 'secure' server is remotely crashable. EnvFilter also needs a feature that is off by default. Source: <https://github.com/rustsec/advisory-db/blob/main/crates/quinn-proto/RUSTSEC-2026-0037.md>

~~~diff
- quinn = "0.10"
- quinn-proto = "0.10"
- (3 more lines)
+ quinn = "0.11"
+ quinn-proto = "0.11.19" # Older releases have known remote denial-of-service flaws
+ (4 more lines)
~~~

**CENTRAL** Step 1 imports and types don't match the library. The patched quinn 0.11 uses rustls 0.23 certificate types, and rcgen 0.14 returns the certificate and key separately. This follows quinn's own example. Source: <https://github.com/quinn-rs/quinn/blob/main/quinn/examples/server.rs>

~~~diff
- use rustls::{Certificate, PrivateKey};
- use std::{error::Error, fs, net::SocketAddr, sync::Arc};
- (5 more lines)
+ use quinn::crypto::rustls::QuicServerConfig;
+ use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
+ (5 more lines)
~~~

**CENTRAL** ServerConfig::with_certs and its alpn_protocols field don't exist. quinn has no with_certs constructor in any 0.10 or 0.11 release, and ALPN is set on the rustls config, not on quinn's ServerConfig. The block does not compile. Source: <https://github.com/quinn-rs/quinn/blob/main/quinn/examples/server.rs>

~~~diff
-     let mut server_config = ServerConfig::with_certs(certs, key)?;
-     server_config.alpn_protocols = vec![b"my-quic-app".to_vec()]; // Custom ALPN protocol
- (1 more lines)
+     let mut tls_config = rustls::ServerConfig::builder()
+         .with_no_client_auth()
+ (5 more lines)
~~~

**CENTRAL** Prose names the invented with_certs constructor. Matches the corrected code. Source: <https://github.com/quinn-rs/quinn/blob/main/quinn/examples/server.rs>

~~~diff
- Here, we use `ServerConfig::with_certs` and set an Application-Layer Protocol Negotiation (ALPN) protocol.
+ Here, we build a `rustls::ServerConfig`, set an Application-Layer Protocol Negotiation (ALPN) protocol on it, and pass it to `ServerConfig::with_crypto`.
~~~

**CENTRAL** Endpoint::new is called with the wrong arguments. Endpoint::new needs a std socket and a fourth runtime argument, so this does not compile. Endpoint::server is the short form that quinn's example uses. Source: <https://github.com/quinn-rs/quinn/blob/main/quinn/examples/server.rs>

~~~diff
-     // Bind to the UDP socket
-     let socket = UdpSocket::bind(server_addr).await?;
- (2 more lines)
+     // Bind the UDP socket and create a QUIC endpoint
+     let endpoint = Endpoint::server(server_config, server_addr)?;
~~~

**CENTRAL** Stream handler imports the wrong names. In quinn 0.11 Endpoint::accept yields an Incoming, not a Connecting. quinn's streams have their own read and write methods, so the Tokio traits are not needed. Source: <https://github.com/quinn-rs/quinn/blob/main/quinn/examples/server.rs>

~~~diff
- use quinn::{Connecting, RecvStream, SendStream};
- use tokio::io::{AsyncReadExt, AsyncWriteExt};
- (2 more lines)
+ use quinn::{Incoming, RecvStream, SendStream};
+ async fn handle_connection(incoming: Incoming) -> Result<(), Box<dyn Error>> {
+ (1 more lines)
~~~

**CENTRAL** read_to_end takes a size limit, not a buffer (server). quinn's own read_to_end takes a maximum size and returns the bytes; passing a Vec does not compile. finish is a plain function in 0.11. Source: <https://docs.rs/quinn/0.11.12/quinn/struct.RecvStream.html>

~~~diff
-     let mut buf = Vec::new();
-     // Read all data from the receive stream until EOF
- (4 more lines)
+     // Read all data from the receive stream until EOF, up to 64 KiB
+     let buf = recv.read_to_end(64 * 1024).await?;
+ (3 more lines)
~~~

**CENTRAL** Client snippet: imports and verifier don't match rustls. With the post's own versions the verifier types sit behind a rustls feature the post never enables. In rustls 0.23 they live in client::danger and the trait has more required methods. Source: <https://github.com/quinn-rs/quinn/blob/main/quinn/examples/insecure_connection.rs>

~~~diff
- use quinn::{ClientConfig, Endpoint, TransportConfig};
- use rustls::client::{ServerCertVerified, ServerCertVerifier};
- (8 more lines)
+ use quinn::{crypto::rustls::QuicClientConfig, ClientConfig, Endpoint};
+ use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
+ (32 more lines)
~~~

**CENTRAL** Client snippet: TLS config and endpoint calls don't compile. Endpoint::new is called with the wrong arguments again, and rustls 0.23 reaches a custom verifier through dangerous(). Source: <https://github.com/quinn-rs/quinn/blob/main/quinn/examples/insecure_connection.rs>

~~~diff
-     let mut roots = rustls::RootCertStore::empty();
-     // If using self-signed, you might need to add the server's cert here,
- (5 more lines)
+     // If using self-signed, you might need to trust the server's cert here,
+     let provider = Arc::new(rustls::crypto::ring::default_provider());
+ (4 more lines)
~~~

**CENTRAL** Client snippet: finish, read_to_end and close are misused. Connection::close is not async, so awaiting it does not compile, and read_to_end takes a size limit. Source: <https://docs.rs/quinn/0.11.12/quinn/struct.Connection.html>

~~~diff
-     send.finish().await?;
-     // Read response
- (4 more lines)
+     send.finish()?;
+     // Read response, up to 64 KiB
+ (3 more lines)
~~~

**MODERATE** quinn's Endpoint does not take a Tokio UdpSocket (prose). Endpoint::new takes a std::net::UdpSocket plus a runtime handle, not a Tokio socket. Source: <https://docs.rs/quinn/0.11.12/quinn/struct.Endpoint.html>

~~~diff
- QUIC operates over UDP. We'll use Tokio's `UdpSocket` and `quinn::Endpoint` to bind to an address and listen for incoming QUIC packets.
+ QUIC operates over UDP. `quinn::Endpoint::server` binds the UDP socket for us and listens for incoming QUIC packets.
~~~

**MODERATE** Prose repeats the async finish call and the unlimited read. Matches the corrected code. The limit stops one client from filling memory. Source: <https://docs.rs/quinn/0.11.12/quinn/struct.SendStream.html>

~~~diff
- which reads all data from the client's side of the stream (`recv`) and echoes it back on the server's side (`send`). The `send.finish().await?` call
+ which reads all data from the client's side of the stream (`recv`), up to a size limit, and echoes it back on the server's side (`send`). The `send.finish()?` call
~~~

### Automating Container Escape Detection with eBPF and Falco Custom Rules

`2026-10-08-automating-container-escape-detection-with-ebpf-and-falco-custom-rules`

**HARMFUL** The Falco rule uses invented fields and can never load or fire. Falco has no fd.target or host.name field, and a # comment inside a | block becomes part of the condition, so Falco rejects the rule. Even with valid fields, the post's own test mounts at /host_root, which the target list does not cover. A reader would believe escapes are being watched when nothing is. Source: <https://github.com/falcosecurity/libs/blob/master/userspace/libsinsp/sinsp_filtercheck_fd.cpp>

~~~diff
-   desc: Detects attempts to mount sensitive host directories from within a container.
-   condition: |
- (10 more lines)
+   desc: Detects attempts to mount a host block device from within a container.
+   # proc.name exclusions cover legitimate container runtime mounts
+ (9 more lines)
~~~

**CENTRAL** The mount target is a container path; the host device is the source. A rule keyed on the target sees only the path the attacker picked inside the container, so the host's disk mounted at any other path goes unnoticed. The mount(2) call alone also misses current mount binaries. Source: <https://lwn.net/Articles/932149/>

~~~diff
- We're particularly interested in the `target` argument, as a container escape often involves mounting the host's root (`/`) or other sensitive host directories.
+ We're particularly interested in the `source` argument: `target` is only a path inside the container's own mount namespace, while an escape that mounts the host's root fi ...
~~~

**CENTRAL** Step 2 describes the rule by target path. Matches the corrected rule. Source: <https://github.com/falcosecurity/libs/blob/master/driver/event_table.c>

~~~diff
- We'll create a new rule that looks for `mount` system calls where the target path is a sensitive host directory and the event originates from a container.
+ We'll create a new rule that looks for `mount` and `fsconfig` system calls where the source is a block device path and the event originates from a container.
~~~

**CENTRAL** Rule walkthrough explains the invented fd.target check. Describes the corrected condition and states its limits. Source: <https://github.com/falcosecurity/libs/blob/master/driver/event_table.c>

~~~diff
-     *   `evt.type = mount`: We're looking for `mount` system calls.
-     *   `(fd.target = "/" or ...)`: We check if the target of the mount operation is a sensitive host path. You might expand this list based on your environment.
- (1 more lines)
+     *   `evt.type = mount and evt.arg.dev startswith "/dev/"`: We're looking for `mount` system calls whose source is a block device path.
+     *   `evt.type = fsconfig and evt.arg.key = source and ...`: The same check for the newer mount API, where the device is passed as the `source` setting.
+ (2 more lines)
~~~

**CENTRAL** Falco container is started without the host mounts it needs. The Falco image looks for the host under /host. Without /host/proc and the socket at that path it cannot read existing host processes or resolve container names. Source: <https://falco.org/docs/setup/container/>

~~~diff
-     -v /var/run/docker.sock:/var/run/docker.sock \
-     -v /dev:/dev \
+     -v /var/run/docker.sock:/host/var/run/docker.sock \
+     -v /proc:/host/proc:ro \
+ (1 more lines)
~~~

**CENTRAL** Sample alert shows output the rule could not produce. /host_root is not on the original rule's path list, so the advertised test produced no alert. Now matches the corrected rule. Source: <https://github.com/falcosecurity/libs/blob/master/driver/event_table.c>

~~~diff
- attempted to mount a sensitive host directory (Target: /host_root, Source: /dev/sda1, Type: ext4) from process mount (PID: 12345) on host <hostname>.
+ attempted to mount a host block device (Syscall: fsconfig, Args: <arguments, including /dev/sda1>) with command "mount /dev/sda1 /host_root" from process mount (PID: 1234 ...
~~~

**CENTRAL** Takeaways recommend the invented fd.target field. fd.target is not a Falco field; fd.name is. Source: <https://github.com/falcosecurity/libs/blob/master/userspace/libsinsp/sinsp_filtercheck_fd.cpp>

~~~diff
- Utilize fields like `container.id`, `container.name`, `proc.name`, `fd.target`, etc.,
+ Utilize fields like `container.id`, `container.name`, `proc.name`, `fd.name`, etc.,
~~~

**COSMETIC** Output description mentions the target path. Matches the corrected output line. Source: <https://github.com/falcosecurity/libs/blob/master/userspace/libsinsp/sinsp_filtercheck_event.cpp>

~~~diff
- It includes valuable context like container ID, name, target path, and the process involved.
+ It includes valuable context like container ID, name, the system call's arguments, and the process involved.
~~~

### Optimizing go.mod for Secure, Minimal Container Images

`2026-10-19-optimizing-go-mod-for-secure-minimal-container-images`

**HARMFUL** Dockerfile builds with Go 1.21, out of support since August 2024. Go 1.21 lost support when 1.23 shipped, and the golang:1.21-alpine image was last rebuilt on 2024-08-07. Binaries built with it carry every standard library flaw fixed since then. 1.27 was current on the post date. Source: <https://go.dev/doc/devel/release>

~~~diff
- FROM golang:1.21-alpine AS builder
+ FROM golang:1.27-alpine AS builder
~~~

**CENTRAL** Unused go.mod entries are not compiled into the binary. Go never compiles a module that nothing in the build imports, so this premise is wrong. Testify used only in _test.go files is never in the binary. Source: <https://pkg.go.dev/cmd/go>

~~~diff
- Including these in the main `go.mod` means they'll be resolved and potentially compiled into your production binary, even if unused.
+ Listing these in the main `go.mod` means they'll be resolved and downloaded by `go mod download`. They only end up in your production binary if a package in that build ac ...
~~~

**CENTRAL** go mod tidy does not mark test-only modules as // indirect. A module your tests import directly is a direct requirement. A reader auditing for `// indirect` to find test-only modules would find the wrong ones. Source: <https://raw.githubusercontent.com/golang/website/master/_content/ref/mod.md>

~~~diff
- If a package is *only* imported by `_test.go` files, `go mod tidy` will mark it as `// indirect` and it will not be included in the production binary.
+ If a package is *only* imported by `_test.go` files, it will not be included in the production binary, although `go mod tidy` keeps its module in `go.mod` as a normal dir ...
~~~

**CENTRAL** go mod tidy keeps tag-only modules as direct requirements. tidy ignores build tags (except `ignore`), so it puts lib/pq straight back as a direct requirement. The step as written never gives the stated result. Source: <https://raw.githubusercontent.com/golang/website/master/_content/ref/mod.md>

~~~diff
- 4.  **Update `go.mod`:** Remove the direct `require` for `github.com/lib/pq`. Run `go mod tidy`. Go will now mark `github.com/lib/pq` as `// indirect` if it's only pulled ...
+ 4.  **Update `go.mod`:** Run `go mod tidy`. Expect `github.com/lib/pq` to stay in `go.mod` as a normal requirement: `go mod tidy` acts as if all build tags are enabled, s ...
~~~

**MODERATE** Listed modules are not all linked into the binary. go.mod lists modules; go build compiles only the packages in the import graph of the target. An unused requirement adds no bytes. Source: <https://pkg.go.dev/cmd/go>

~~~diff
- 1.  **Binary Size:** More code means a larger executable.
- 2.  **Build Time:** The Go toolchain needs to resolve and compile all these packages.
+ 1.  **Binary Size:** More code means a larger executable (only packages your build actually imports are linked in, not everything listed in `go.mod`).
+ 2.  **Build Time:** The Go toolchain needs to resolve all these modules and compile the packages you import.
~~~

**MODERATE** go test -modfile=test/go.mod does not run a nested module's tests. -modfile swaps the go.mod contents but keeps the module root, so the main package is treated as the test module. Tried with go 1.27.5: `./...` reports no test files and `./test` fails with "main module does not contain package". Source: <https://pkg.go.dev/cmd/go>

~~~diff
- This approach means you'd run tests from the `test` directory or use specific `go test -modfile=test/go.mod` commands, which can be cumbersome.
+ ... is approach means you'd run tests from the `test` directory (`cd test && go test ./...`), because `go test ./...` at the root skips nested modules, which can be cumbersom ...
~~~

**MODERATE** Build tags select whole files, not sections of code. Build constraints work per file. There is no in-file conditional compilation in Go. Source: <https://pkg.go.dev/cmd/go>

~~~diff
- Go build tags allow you to include or exclude entire files or sections of code based on arbitrary tags.
+ Go build tags allow you to include or exclude entire files based on arbitrary tags.
~~~

**MODERATE** go mod download still fetches modules behind build tags. `go mod download` works from go.mod, not from build tags, so lib/pq and testify are still pulled in the builder. Source: <https://pkg.go.dev/cmd/go>

~~~diff
- you ensure that the `go mod download` and `go build` steps in your builder stage only pull in and compile what is absolutely necessary for your target environment. This t ...
+ you ensure that the `go build` step in your builder stage only compiles what is absolutely necessary for your target environment. (`go mod download` still fetches every m ...
~~~

**COSMETIC** production-tag is not a valid build tag name. Hyphens are not allowed in build tags. A file with `//go:build production-tag` fails with "invalid syntax at -" (tried with go 1.27.5). Source: <https://raw.githubusercontent.com/golang/go/master/src/go/build/constraint/expr.go>

~~~diff
- -tags production-tag .
+ -tags production_tag .
~~~

### Hunting Exploitation of the Max-Severity GitLab Flaw CISA Just Flagged

`2026-10-30-hunting-exploitation-of-the-max-severity-gitlab-flaw-cisa-just-flagged`

**HARMFUL** Searching the .gnmap file never finds GitLab page titles. Nmap writes script results to its normal and XML output only (in its source, the table that holds them goes to LOG_PLAIN, not the grepable log), so the http-title match is never there. A GitLab server behind its bundled nginx shows up only as nginx, and the reader concludes there are no exposed instances. Source: <https://github.com/nmap/nmap/blob/master/output.cc>

~~~diff
- grep -i "gitlab" gitlab_sweep.gnmap
+ # Script output such as http-title is only in the .nmap and .xml files, not .gnmap
+ grep -iE "scan report for|gitlab" gitlab_sweep.nmap
~~~

### WordPress Core RCE Under Mass Exploitation: Find, Patch, and Hunt

`2026-10-31-wordpress-core-rce-under-mass-exploitation-find-patch-and-hunt`

**HARMFUL** Locking /wp-admin/ does not block this attack; the staged copy sits elsewhere. The attack requests installer files such as setup-config.php inside the staging folder under wp-content/upgrade, which a /wp-admin/ rule does not cover. Someone using this as the stopgap would think they were shielded. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/119xxx/CVE-2026-119977.json>

~~~diff
- Lock `/wp-admin/` to VPN or office ranges.
+ Lock `/wp-admin/` to VPN or office ranges. That alone won't stop this attack, which requests staged installer files under `/wp-content/upgrade/`, so deny web access to th ...
~~~

**CENTRAL** "Works no matter which component" is untrue: attack path is wp-content/upgrade. The flaw is a race against staged core files during an upgrade, and the post's own cited article already said so. The post never looks at or blocks that path, so its hunt and stopgaps would miss the attack. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/119xxx/CVE-2026-119977.json>

~~~diff
- Everything below works no matter which component turns out to be the culprit.
+ Most of what follows works no matter which component turns out to be the culprit, but the reported attack goes through web-reachable staging copies of core under `wp-cont ...
~~~

**CENTRAL** Log hunt skips wp-content/upgrade, the path the attackers request. The reported sign of this attack is requests to PHP files under wp-content/upgrade, and none of the post's log searches would show them. Source: <https://thehackernews.com/2026/10/wordpress-rce-flaw-draws-nearly-63000.html>

~~~diff
- # Any request that successfully hit PHP inside uploads
- zcat -f $LOG | grep -E 'wp-content/uploads/.*\.ph(p|tml|ar)' | awk '$9 ~ /^2/'
+ # Any request that successfully hit PHP inside uploads or the core upgrade staging area
+ zcat -f $LOG | grep -E 'wp-content/(uploads|upgrade)/.*\.ph(p|tml|ar)' | awk '$9 ~ /^2/'
~~~

**MODERATE** The flaw does have a CVE: CVE-2026-119977, published October 31. The post says the flaw has no CVE, but CVE-2026-119977 was published at 05:33 UTC on October 31, the post's own date. A reader would leave CVE-keyed tooling blind when a CVE now exists. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/119xxx/CVE-2026-119977.json>

~~~diff
- The flaw **does not have a CVE identifier**. That last point matters more than it sounds, and I'll explain why below.
+ The flaw **shipped without a CVE identifier**: CVE-2026-119977 was only published on October 31, three days after the patch. That gap matters more than it sounds, and I'l ...
~~~

**MODERATE** Text points at the REST API although the reported vector is the upgrade process. The CVE record names the upgrade staging path as the cause, not the REST API. Leaving it open sends the reader to the wrong logs. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/119xxx/CVE-2026-119977.json>

~~~diff
- It is **not** confirmation that the REST API is the attack vector.
+ It is **not** the attack vector reported for this flaw, which sits in the core upgrade process.
~~~

**MODERATE** Inventory script silently stops at the first missing or unreadable root. find exits non-zero if a root is missing or part of it is unreadable, and with set -e and pipefail the script then quits with the error hidden. Tested: with a missing first root, no later root is scanned. Source: <https://www.gnu.org/software/bash/manual/html_node/The-Set-Builtin.html>

~~~diff
-   find "$root" -type f -path '*/wp-includes/version.php' 2>/dev/null | while read -r vf; do
+   # || true: a missing or unreadable root must not end the run under pipefail
+   { find "$root" -type f -path '*/wp-includes/version.php' 2>/dev/null || true; } | while read -r vf; do
~~~

**MODERATE** grep -I skips image files with PHP inside, the case the comment promises to catch. -I makes grep treat binary files as having no match, so a JPEG with PHP embedded in it is never listed. Tested: the file is found only without -I. Source: <https://www.gnu.org/software/grep/manual/grep.html>

~~~diff
- # Files whose content starts like PHP regardless of extension
- grep -rlI --include='*' '<?php' wp-content/uploads 2>/dev/null
+ # Files that contain PHP regardless of extension (no -I: it would skip real images with PHP inside)
+ grep -rl '<?php' wp-content/uploads 2>/dev/null
~~~

**MODERATE** wp core download --force overwrites core but leaves planted extra files in place. The --force option overwrites existing files and does not delete extra ones, so a backdoor dropped into wp-includes survives this "clean" rebuild. Source: <https://raw.githubusercontent.com/wp-cli/core-command/main/src/Core_Command.php>

~~~diff
+    wp core verify-checksums   # --force only overwrites: delete anything listed as "File should not exist"
~~~

**MODERATE** nginx uploads block does nothing if it comes after the general PHP location. nginx takes the first matching regex location in file order. Pasted after the usual PHP block, this rule is never reached and PHP in uploads still runs. Source: <https://nginx.org/en/docs/http/ngx_http_core_module.html>

~~~diff
+ # Must come before your general `location ~ \.php$` block: nginx uses the first regex that matches
~~~

### Ivanti Connect Secure Exploit Chain: Find, Patch, and Hunt for Compromise

`2026-11-01-ivanti-connect-secure-exploit-chain-find-patch-and-hunt-for-compromise`

**HARMFUL** Search of nmap .gnmap file cannot see page titles, so ICS portals are missed. Grepable output holds only host, port and version fields, not http-title or ssl-cert results. Unless the version probe itself names the product, the search comes back empty and the reader concludes there is no appliance. Source: <https://raw.githubusercontent.com/nmap/nmap/master/docs/refguide.xml>

~~~diff
- # Pull anything that looks like an ICS portal out of the grepable output
- grep -iE "dana-na|connect secure|pulse secure" ics_sweep.gnmap
+ # Pull anything that looks like an ICS portal out of the normal output
+ # (the grepable .gnmap file does not carry the script results)
+ (1 more lines)
~~~

**CENTRAL** Kerberos events are grouped by ticket options, not by account name. Index 5 is the user name only in 4624 and 4625. In 4768 it is TicketOptions and in 4769 TicketEncryptionType, so the results show values like 0x40810010 in place of accounts. Source: <https://learn.microsoft.com/en-us/windows/security/threat-protection/auditing/event-4769>

~~~diff
-         @{n='Account';e={($_.Properties | Select-Object -Index 5).Value}} |
+         @{n='Account';e={
+             # TargetUserName is field 0 in 4768/4769 and field 5 in 4624/4625
+ (3 more lines)
~~~

**MODERATE** Censys example uses the legacy search syntax, retired in September 2026. Censys Legacy Search was due to shut down in September 2026, and the Platform that replaced it uses different field names and needs the address range in quotes. The old query would not run. Source: <https://censys.com/blog/legacy-search-deprecation/>

~~~diff
- services.http.response.body: "/dana-na/" and ip: 203.0.113.0/24
+ host.services.endpoints.http.body: "/dana-na/" and host.ip: "203.0.113.0/24"
~~~

**MODERATE** CVE-2026-111357 is the local root step, not the remotely reachable one. The post treats the missing-authentication flaw as the internet-facing hole. CISA describes it as a local privilege escalation and names CVE-2026-104935 as the remote, unauthenticated one. Source: <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>

~~~diff
- A missing-authentication flaw on a public-facing function may still be reachable through the user portal.
+ The chain's first step, the authentication bypass CVE-2026-104935, is remote and needs no login, so it may still be reachable through the user portal. CVE-2026-111357 is ...
~~~

### Barracuda Email Security Gateway Root Chain: Find, Patch, and Hunt

`2026-11-08-barracuda-email-security-gateway-root-chain-find-patch-and-hunt`

**HARMFUL** Exposure check reports an open admin port as closed if TLS stalls or resets. A handshake timeout or connection reset is an OSError, not an SSLError, so it falls to the outer handler and an open port prints as closed/filtered. Tested locally against a silent and a resetting listener: both were reported closed. Source: <https://docs.python.org/3/library/socket.html>

~~~diff
-             except ssl.SSLError:
-                 return host, port, "OPEN (non-TLS)"
+             except OSError:  # includes ssl.SSLError, timeouts and resets
+                 # The TCP connect worked, so the port is open even if TLS failed
+ (1 more lines)
~~~

### Check Point Gaia Zero-Day: Patch Gateways, Hunt TSGA Backdoors, Protect ESXi

`2026-11-15-check-point-gaia-zero-day-patch-gateways-hunt-tsga-backdoors-protect-esxi`

**HARMFUL** ESXi firewall rule restricts port 80 only, leaving the UI and API open. webAccess covers TCP 80. The host UI, API and port 902 are in the vSphereClient ruleset, so a reader who runs this leaves 443 open to every network while believing it is locked down. vCenter's address must be allowed as well or the host drops out of vCenter. Source: <https://knowledge.broadcom.com/external/article/432374>

~~~diff
- # On each ESXi host: restrict the web UI and API to the admin subnet
- esxcli network firewall ruleset set --ruleset-id=webAccess --allowed-all=false
- (1 more lines)
+ # On each ESXi host: restrict the web UI and API (443, 902) to the admin subnet and vCenter.
+ # Leave vCenter's address out and the host disconnects from it.
+ (3 more lines)
~~~

**CENTRAL** execInstalledOnly enforcement needs a TPM, Secure Boot, a boot option and a reboot. The post gives only the last command. VMware's procedure first requires a TPM with Secure Boot enforcement on, then setting the boot option and restarting the host. Running the one line alone does not complete the control. Source: <https://docs.vmware.com/en/VMware-vSphere/7.0/com.vmware.vsphere.security.doc/GUID-9047A43D-BB1F-4878-A971-EEFCAC183C86.html>

~~~diff
- # (supported on ESXi 7.0 U2 and later; check VMware docs for your build)
+ # (ESXi 7.0 U2 and later, on a host with a TPM and Secure Boot enforcement already on)
+ esxcli system settings kernel set -s execInstalledOnly -v TRUE
+ (2 more lines)
~~~

### Cursor's Malicious Claude Code Extension: Find Installs, Rotate Keys, Hunt

`2026-11-16-cursor-s-malicious-claude-code-extension-find-installs-rotate-keys-hunt`

**HARMFUL** Trojanized builds used Anthropic's real ID, not a lookalike publisher. The post tells readers to look for lookalike publishers. The tampered builds were served under Anthropic's genuine identifier, so a reader checking publisher names would clear an infected machine. Version is what separates bad from good. Source: <https://cursor.com/blog/claude-code-extension-security-notice>

~~~diff
- Look closely at publisher names. Lookalike publishers are the usual way a trojan hides next to the legitimate extension.
+ Don't rely on the publisher name here. Lookalike publishers are the usual way a trojan hides, but these tampered builds carried Anthropic's real identifier, so the versio ...
~~~

**MODERATE** Extension ID, versions, window and IOCs were already public. The post says details are thin and leaves out the identifier, versions, window and indicators. Cursor published all of them on October 29 and 30, more than two weeks before the post. Fixed in 2 places; the first is shown. Source: <https://cursor.com/blog/claude-code-extension-security-notice>

~~~diff
- The public details are thin so far. Cursor's advisory should be your source of truth for the exact extension identifier, affected versions, the exposure window, and any i ...
+ Cursor's [security notice](https://cursor.com/blog/claude-code-extension-security-notice) should be your source of truth. It names the tampered builds as `Anthropic.claud ...
~~~

**MODERATE** Scheduled task filter compares text with a date and always matches. Date on a scheduled task is a string, so PowerShell turns the right side into text like 11/25/2026 and compares characters; any 2026-... or 2019-... value sorts higher and passes. Tasks with no Date are silently dropped. _Medium confidence._ Source: <https://learn.microsoft.com/en-us/windows/win32/taskschd/registrationinfo-date>

~~~diff
- Get-ScheduledTask | Where-Object { $_.Date -gt (Get-Date).AddDays(-30) }
+ # Date is text and optional, so convert it and keep tasks that have none
+ Get-ScheduledTask | Where-Object { -not $_.Date -or [datetime]$_.Date -gt (Get-Date).AddDays(-30) }
~~~

### Responding to NFS2ROOT: Find Exposed NFS Servers, Patch, and Hunt

`2026-11-28-responding-to-nfs2root-find-exposed-nfs-servers-patch-and-hunt`

**HARMFUL** journalctl -k only searches the current boot, so pre-reboot crashes are missed. The -k option implies the current boot only, so on a server that crashed or was rebooted to patch, the 30-day search silently skips every earlier oops. The reader sees no output and thinks the host is clean. Source: <https://raw.githubusercontent.com/systemd/systemd/main/man/journalctl.xml>

~~~diff
- journalctl -k --since "-30d" | grep -Ei
+ # (not "journalctl -k", which limits the search to the current boot)
+ journalctl _TRANSPORT=kernel --since "-30d" | grep -Ei
~~~

**MODERATE** apt changelog command builds a package name from the version, so it never finds anything. Column 3 of dpkg -l is the version, so the command asks for a package that doesn't exist and 2>/dev/null hides the error; the check always comes back empty. On Ubuntu the signed image package's changelog carries no CVE entries either. _Medium confidence._ Source: <https://ubuntuupdates.org/package/core/noble/main/security/linux-signed>

~~~diff
- # Debian/Ubuntu (check the installed, not yet running, version)
- apt changelog linux-image-$(dpkg -l 'linux-image-[0-9]*' | awk '/^ii/{print $3}' | sort -V | tail -1) 2>/dev/null \
- (1 more lines)
+ # Debian (check the installed, not yet running, version)
+ pkg=$(dpkg -l 'linux-image-[0-9]*' | awk '/^ii/{print $2}' | sort -V | tail -1)
+ (3 more lines)
~~~

**MODERATE** Inventory script prints up to three lines per host instead of one CSV line. systemctl is-active prints the state even when it fails, so on a host where NFS is stopped the variable holds three lines (inactive, inactive, n/a) and the CSV row is broken. Reproduced locally with a stub. Source: <https://raw.githubusercontent.com/systemd/systemd/main/man/systemctl.xml>

~~~diff
- svc=$(systemctl is-active nfs-server 2>/dev/null || systemctl is-active nfs-kernel-server 2>/dev/null || echo "n/a")
+ svc=$({ systemctl is-active nfs-server || systemctl is-active nfs-kernel-server; } 2>/dev/null | tail -n1)
+ svc=${svc:-n/a}
~~~

**MODERATE** Ansible one-liner writes JSON blobs, not CSV rows. For the script module, -o prints the whole result as JSON after the arrow, so the file named .csv holds JSON objects. Pulling stdout_lines out of that JSON gives the CSV rows. Source: <https://raw.githubusercontent.com/ansible/ansible/v2.18.0/lib/ansible/constants.py>

~~~diff
-   | awk -F' => ' '{print $2}' > nfsd-inventory.csv
+   | sed -n 's/^[^|]*| [A-Z]* => //p' | jq -r '.stdout_lines[]' > nfsd-inventory.csv
~~~

**MODERATE** nftables guard fails where /etc/nftables.d is missing, and disappears at reboot. The directory isn't part of a stock Debian or RHEL install, so tee fails there. The rules are also gone after the reboot this same post asks for, which reopens port 2049. _Medium confidence._ Source: <https://docs.datadoghq.com/security/default_rules/xccdf-org-ssgproject-content-rule-nftables-rules-permanent>

~~~diff
+ # nft -f only loads the rules until the next reboot. To keep them, include this file from
+ # the config your nftables service loads (/etc/nftables.conf on Debian/Ubuntu).
+ (1 more lines)
~~~

### WP Rocket RCE Under Active Exploitation: Find, Patch, and Hunt Webshells

`2026-11-30-wp-rocket-rce-under-active-exploitation-find-patch-and-hunt-webshells`

**HARMFUL** Inventory script quits silently if any search root is missing or unreadable. With set -e and pipefail, a non-zero exit from find (missing /srv, one unreadable folder) ends the script with no message, and later roots are never searched. Reproduced: a missing first root printed only the header while a vulnerable site sat in the second. The same change makes the CHECK MANUALLY branch reachable. Source: <https://www.gnu.org/s/bash/manual/html_node/Pipelines.html>

~~~diff
-   done
+   done || true   # a missing or unreadable root must not stop the sweep
~~~

**MODERATE** Webshell grep misses single-quoted preg_replace /e. Inside a bracket expression grep treats \x27 as the characters backslash, x, 2 and 7, not as a single quote. The common form preg_replace('/.*/e', ...) is therefore never matched (tested with GNU grep). Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/regex.7>

~~~diff
- preg_replace\s*\(.*/e["\x27]|
+ preg_replace\s*\(.*/e["'\'']|
~~~

### Veeam Service Provider Console Under Active Attack: Find, Patch, and Hunt

`2026-12-06-veeam-service-provider-console-under-active-attack-find-patch-and-hunt`

**HARMFUL** 180-day Defender hunt silently covers only 30 days. Both queries ask for 180 days, but Defender holds 30 days by default and returns no warning. A reader would think the whole period since the August patch is clean. Source: <https://learn.microsoft.com/en-us/defender-xdr/advanced-hunting-overview>

~~~diff
+ **Check how far back your data goes.** Defender advanced hunting keeps 30 days of native data by default, so `ago(180d)` won't reach August unless your tenant has longer ...
~~~

**MODERATE** Backup command fails on SQL Server Express. The VSPC installer can deploy SQL Server Express, which has no backup compression, so the pre-patch backup errors out there. Source: <https://learn.microsoft.com/sql/sql-server/editions-and-components-of-sql-server-2022>

~~~diff
+    -- On SQL Server Express, remove COMPRESSION: that edition doesn't support it
~~~

**MODERATE** PowerShell scripts can be Authenticode-signed. .ps1 files do carry Authenticode signatures. A reader would ignore a missing or foreign signature on a planted script. Source: <https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature>

~~~diff
- - **Script files (`.aspx`, `.ashx`, `.ps1`) aren't Authenticode-signed**, so judge them by location and timing.
+ - **ASP.NET files (`.aspx`, `.ashx`) aren't Authenticode-signed**, so judge them by location and timing. `.ps1` files can be signed, so check their signature too.
~~~

### Responding to the Unpatched Exchange OWA Zero-Day: Exposure, Mitigation, and Hunting

`2026-12-07-responding-to-the-unpatched-exchange-owa-zero-day-exposure-mitigation-and-hunting`

**HARMFUL** Command said to refresh emergency mitigations does not do that. Microsoft's documented way to reapply mitigations is to restart the mitigation service. The post's diagnostic command targets a different process and component, so a reader could think a mitigation was pulled when it was not. Source: <https://learn.microsoft.com/exchange/exchange-emergency-mitigation-service>

~~~diff
- # Force a refresh of mitigation config on the local server
- Get-ExchangeDiagnosticInfo -Server $env:COMPUTERNAME `
- (1 more lines)
+ # Force a mitigation check on the local server (it runs about 10 minutes after the restart)
+ Restart-Service MSExchangeMitigation
~~~

**CENTRAL** Quarantine action does not exist on Exchange Mailbox servers. On-premises Exchange offers the Quarantine action only on Edge Transport servers, so the rule as written can't work on a Mailbox server. Source: <https://learn.microsoft.com/en-us/Exchange/policy-and-compliance/mail-flow-rules/actions>

~~~diff
- As an Exchange transport rule, a quarantine-for-review approach looks like this:
+ As an Exchange transport rule, a hold-for-review approach looks like this. The `-Quarantine` action works only on Edge Transport servers, so this version holds matches fo ...
~~~

**CENTRAL** Quarantine action does not exist on Exchange Mailbox servers (code). Same error in the command. ModerateMessageByUser is available on Mailbox servers and holds the message until a moderator approves it. Source: <https://learn.microsoft.com/en-us/Exchange/policy-and-compliance/mail-flow-rules/actions>

~~~diff
-   -Quarantine $true `
+   -ModerateMessageByUser "secops-reviewer@example.com" `
~~~

**MODERATE** Wrong date in excerpt: Microsoft disclosed on December 6. December 7, 2026 was a Monday. Microsoft disclosed on Sunday, December 6. Fixed in 2 places; the first is shown. Source: <https://techcommunity.microsoft.com/blog/exchange/addressing-the-exchange-server-december-2026-vulnerability-cve-2026-145693/4579588>

~~~diff
- excerpt: "On Sunday, December 7, 2026,
+ excerpt: "On Sunday, December 6, 2026,
~~~

### TeamViewer CVSS 10 RCE Chain: Find Every Install, Patch Fast, Hunt for Abuse

`2026-12-08-teamviewer-cvss-10-rce-chain-find-every-install-patch-fast-hunt-for-abuse`

**HARMFUL** Linux hunt for child processes of teamviewerd can never match them. 'recent' means the last 10 minutes, and audit records give the parent only as a process ID, so searching for the name does not find children. An empty result looks clean when nothing was checked. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/ausearch.8>

~~~diff
- ausearch -m EXECVE -ts recent -i | grep -B2 -A2 teamviewerd
+ for pid in $(pgrep teamviewerd); do
+   ausearch -sc execve -pp "$pid" -ts this-month -i
+ (2 more lines)
~~~

**MODERATE** Connection log script skips 32-bit TeamViewer installs. 32-bit installs keep the log under Program Files (x86). The script checks only Program Files and outputs nothing for those hosts. _Medium confidence._ Source: <https://community.teamviewer.com/English/discussion/40819/c-program-files-x86-teamviewer-connections-incoming-txt-is-missing>

~~~diff
- $log = Join-Path ${env:ProgramFiles} 'TeamViewer\Connections_incoming.txt'
- if (Test-Path $log) {
+ $log = @(${env:ProgramFiles}, ${env:ProgramFiles(x86)}) | Where-Object { $_ } |
+     ForEach-Object { Join-Path $_ 'TeamViewer\Connections_incoming.txt' } |
+ (2 more lines)
~~~

**MODERATE** AppLocker publisher rule cannot limit where a program runs from. Publisher rules match publisher, product, file name and version, never a path. The rule described can't be built, and one without the path would allow portable copies. Source: <https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-the-publisher-rule-condition-in-applocker>

~~~diff
- Pair that with a publisher rule that allows the signed, centrally-deployed build from `%PROGRAMFILES%`. That way
+ Pair that with a path rule that allows the centrally-deployed build under `%PROGRAMFILES%\TeamViewer\*`. A publisher rule matches the signature and file details, not the ...
~~~

### Responding to NemesIIS: Finding, Patching, and Hunting on Exposed IIS Servers

`2026-12-10-responding-to-nemesiis-finding-patching-and-hunting-on-exposed-iis-servers`

**HARMFUL** OS build number does not show whether the .NET fix is installed. CVE-2026-142748 is a .NET Framework flaw. A server can have the current Windows build and still miss the .NET update, so the build check would mark a vulnerable server as patched. Source: <https://devblogs.microsoft.com/dotnet/announcing-cumulative-updates-for-net-framework-for-windows-10-october-2018-update>

~~~diff
- That's why the script also captures `CurrentBuild.UBR`. Compare it against the fixed build in the advisory.
+ That's why the script also captures `CurrentBuild.UBR`, which you can compare against a fixed Windows build. It doesn't prove the .NET fix is there: on Windows Server 201 ...
~~~

### F5 BIG-IP APM and AI Guardrails Zero-Days: Find, Patch, and Hunt

`2026-12-11-f5-big-ip-apm-and-ai-guardrails-zero-days-find-patch-and-hunt`

**HARMFUL** Search for exposed virtual servers only works if the profile name says "access". A virtual server lists its profiles by name, not type. One using an access profile called, say, corp_vpn would not show up, so an exposed server looks safe. _Medium confidence._ Source: <https://clouddocs.f5.com/cli/tmsh-reference/v15/modules/ltm/ltm_virtual.html>

~~~diff
- tmsh list ltm virtual one-line | grep -i access   # which VIPs actually use them
+ tmsh list ltm virtual one-line | grep -F '<access-profile-name>'   # which VIPs use it; repeat for each profile above
~~~

**CENTRAL** Install command does not cover the hotfix files F5 shipped. The APM fixes were released as Hotfix-BIGIP ISO files. F5 documents a separate `sys software hotfix` command for those; the post gives only the one for full images. Source: <https://clouddocs.f5.com/cli/tmsh-reference/latest/modules/sys/sys_software_hotfix.html>

~~~diff
+ # Full release image:
+ # Or, if F5's fix is a Hotfix-BIGIP-*.iso file:
+ (1 more lines)
~~~

**CENTRAL** Splunk hunt uses a source type the F5 add-on does not assign to APM syslog. Splunk's F5 add-on gives APM syslog the source type f5:bigip:apm:syslog, so the original search finds nothing. The 60-day window is added so 'first seen in the last 14 days' has older data to compare with. Source: <https://splunk.github.io/splunk-add-on-for-f5-big-ip/print_page>

~~~diff
- index=network sourcetype=f5:bigip:apm "New session from client IP"
+ index=network sourcetype=f5:bigip:apm:syslog earliest=-60d "New session from client IP"
~~~

**MODERATE** Wrong date in excerpt: F5 disclosed on December 9. December 10, 2026 was a Thursday. The CVE record was published on Wednesday, December 9, and CISA listed both flaws the same day. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/145xxx/CVE-2026-145717.json>

~~~diff
- excerpt: "On Wednesday, December 10, 2026,
+ excerpt: "On Wednesday, December 9, 2026,
~~~

**MODERATE** tmsh listings skip objects in other partitions. Without the recursive option, access profiles and virtual servers in other partitions are left out of the inventory. Source: <https://docs.f5.com/cli/tmsh-reference/16.0.0/commands/list/>

~~~diff
- That last command matters. APM being provisioned
+ That last command matters. It searches by profile name because a virtual server's config doesn't show the profile type. Both list commands cover only the current folder, ...
~~~

**MODERATE** iRule export misses iRules in other partitions. The plain command lists only the current folder, so a malicious iRule in another partition would not appear in the diff. Source: <https://docs.f5.com/cli/tmsh-reference/16.0.0/commands/list/>

~~~diff
- tmsh list ltm rule > /shared/tmp/irules-now.txt
+ tmsh -q -c "cd /; list ltm rule recursive" > /shared/tmp/irules-now.txt
~~~

**MODERATE** Splunk hunt never applies the "multiple appliances" test the text claims. The text says the results hit multiple appliances, but the query only counts them and never filters on that count. _Medium confidence._ Source: <https://splunk.github.io/splunk-add-on-for-f5-big-ip/print_page>

~~~diff
- | where first > relative_time(now(), "-14d")
+ | where first > relative_time(now(), "-14d") AND bigips > 1
~~~

### FortiManager and FortiAnalyzer Auth Bypass Under Active Attack: Find, Patch, and Hunt

`2026-12-11-fortimanager-and-fortianalyzer-auth-bypass-under-active-attack-find-patch-and-hunt`

**HARMFUL** NetFlow hunt for the appliance can never return a row. The first line only keeps flows where one side is 10.20.0.10, which is inside 10.0.0.0/8, so the OR is always true and NOT drops every flow. A compromised appliance sending data out would show as a clean, empty result. Source: <https://help.splunk.com/en/splunk-enterprise/spl-search-reference/10.2/evaluation-functions/comparison-and-conditional-functions>

~~~diff
- | where NOT (cidrmatch("10.0.0.0/8", dest_ip) OR cidrmatch("10.0.0.0/8", src_ip))
+ | where NOT (cidrmatch("10.0.0.0/8", dest_ip) AND cidrmatch("10.0.0.0/8", src_ip))
~~~

**MODERATE** Trusted hosts is an official workaround, but only if set on every admin. Fortinet's advisory, public two days before the post, names trusted hosts as a workaround and says it fails if any one admin is left open. The post says not to count on it and shows it on one account only. Source: <https://fortiguard.fortinet.com/psirt/FG-IR-26-290>

~~~diff
- Configure this anyway as defense in depth. Do **not** count on it to stop an authentication bypass. Login-time checks are exactly the kind of control a CWE-287 flaw may s ...
+ Configure this on **every** admin account, not just one. [Fortinet's advisory](https://fortiguard.fortinet.com/psirt/FG-IR-26-290) lists trusted hosts on all administrato ...
~~~

**MODERATE** Checklist: trusted hosts must cover every admin account. Same point as the section above: one unrestricted admin account undoes the workaround. Source: <https://fortiguard.fortinet.com/psirt/FG-IR-26-290>

~~~diff
- - [ ] Configure trusted hosts as defense in depth
+ - [ ] Configure trusted hosts on every admin account
~~~

### Reproducible Builds in CI: Verifying Artifacts Bit for Bit with Sigstore and SLSA

`2026-12-25-reproducible-builds-in-ci-verifying-artifacts-bit-for-bit-with-sigstore-and-slsa`

**HARMFUL** Deploy check accepts provenance from anyone's repository. That identity is the shared generator, which any GitHub project can use. Without tying the check to your own repository, an image built from an attacker's repository with the same generator would pass. Source: <https://raw.githubusercontent.com/sigstore/cosign/main/doc/cosign_verify-attestation.md>

~~~diff
+   --certificate-github-workflow-repository example-org/example-svc \
~~~

**COSMETIC** Go build IDs are hashes, not random. Go build IDs are hashes of the build's inputs and outputs. In Python bytecode it is the source timestamp that breaks reproducibility; the hash option was added to fix it. Source: <https://raw.githubusercontent.com/python/peps/main/peps/pep-0552.rst>

~~~diff
- - Random identifiers, such as Go build IDs or Python bytecode hashes
+ - Embedded identifiers that vary with the build, such as Go build IDs or the source timestamps in Python bytecode files
~~~

### Crafting a Custom x86 64 Hypervisor in Rust for Secure Virtualization

`2026-09-22-crafting-a-custom-x86-64-hypervisor-in-rust-for-secure-virtualization`

**CENTRAL** Guest assembly listing uses OUT with a 16-bit immediate port, which can't be encoded. OUT takes only an 8-bit immediate port; ports above 0xFF such as 0x3F8 have to go through DX. The listing also printed Hello while the bytes and the shown output say Hi. Source: <https://www.felixcloutier.com/x86/out>

~~~diff
- out 0x3f8, al
- mov al, 'e'
- (7 more lines)
+ mov dx, 0x3f8
+ out dx, al
+ (4 more lines)
~~~

**CENTRAL** Payload bytes don't compile, use the 16-bit OUT opcode, and write to the wrong port. The array was declared as 16 bytes but holds 13, which rustc rejects. Opcode E7 is OUT imm8, AX (two bytes per write, so stray NULs), and port 0x3f is a different port from COM1's 0x3F8; real mode truncates nothing. Source: <https://www.felixcloutier.com/x86/out>

~~~diff
-     let code: [u8; 16] = [
-         0xe7, 0x3f,              // out 0x3f, al (truncates port mapping in real mode)
- (2 more lines)
+     let code: [u8; 13] = [
+         0xba, 0xf8, 0x03,        // mov dx, 0x3f8
+ (3 more lines)
~~~

**CENTRAL** run() needs &mut VcpuFd, so the loop's &VcpuFd parameter doesn't compile. VcpuFd::run takes &mut self in the pinned kvm-ioctls 0.19.0, so calling it through a shared reference is a compile error. The memory argument was never used. Source: <https://static.crates.io/crates/kvm-ioctls/kvm-ioctls-0.19.0.crate>

~~~diff
- pub fn run_hypervisor_loop(vcpu: &VcpuFd, memory: &GuestMemory) {
+ pub fn run_hypervisor_loop(vcpu: &mut VcpuFd) {
~~~

**CENTRAL** Host handler listens on port 0x3f instead of COM1's 0x3F8. Goes with the payload fix: the text says the guest writes to COM1 at 0x3F8, so the host must match that port. Source: <https://static.crates.io/crates/kvm-ioctls/kvm-ioctls-0.19.0.crate>

~~~diff
-                 if port == 0x3f {
+                 if port == 0x3f8 {
~~~

**CENTRAL** VcpuExit::FailEntry has two fields, not one. In kvm-ioctls 0.19.0 the variant carries the failure reason and the CPU number, so a one-field pattern is a compile error. Source: <https://static.crates.io/crates/kvm-ioctls/kvm-ioctls-0.19.0.crate>

~~~diff
-             VcpuExit::FailEntry(reason) => {
+             VcpuExit::FailEntry(reason, _cpu) => {
~~~

**CENTRAL** main() must create the vCPU as mutable. Needed for the &mut borrow that VcpuFd::run requires. Source: <https://static.crates.io/crates/kvm-ioctls/kvm-ioctls-0.19.0.crate>

~~~diff
-     let vcpu = vm.create_vcpu(0)
+     let mut vcpu = vm.create_vcpu(0)
~~~

**CENTRAL** main() must pass the vCPU to the loop by mutable reference. Matches the corrected signature of run_hypervisor_loop. Source: <https://static.crates.io/crates/kvm-ioctls/kvm-ioctls-0.19.0.crate>

~~~diff
-     run_hypervisor_loop(&vcpu, &guest_mem);
+     run_hypervisor_loop(&mut vcpu);
~~~

**MODERATE** Prose says guest memory starts at address 0; the code maps it at 0x1000. The region is registered with guest_phys_addr 0x1000, so address zero is not backed at all. The memory is registered with the host's KVM, not with a guest kernel. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/virt/kvm/api.rst>

~~~diff
- We allocate guest physical address zero (`0x0000_0000`) by allocating standard anonymous memory in our host space using `mmap`, then registering it with the guest kernel ...
+ We back guest physical memory starting at address `0x1000` by allocating standard anonymous memory in our host space using `mmap`, then registering it with KVM.
~~~

**COSMETIC** Sample output omits the blank line the program prints. The guest prints a newline after Hi and the host message starts with another one, so there is a blank line between them. Source: <https://doc.rust-lang.org/std/macro.println.html>

~~~diff

~~~

### Building a Custom Linux Scheduler for Real-Time Performance

`2026-09-23-building-a-custom-linux-scheduler-for-real-time-performance`

**CENTRAL** Scheduling classes don't register themselves; they are compiled in. The kernel has no registration step for scheduling classes. They are built in and ordered by the linker script. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/asm-generic/vmlinux.lds.h>

~~~diff
- provides the necessary hooks and interfaces for different scheduling classes to register themselves and manage their tasks.
+ provides the necessary hooks and interfaces for different scheduling classes, which are compiled into the kernel, to manage their tasks.
~~~

**CENTRAL** The kernel structure is struct sched_class, not struct scheduler_class (key components). There is no struct scheduler_class in the kernel. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/kernel/sched/sched.h>

~~~diff
- *   **`struct scheduler_class`:** This
+ *   **`struct sched_class`:** This
~~~

**CENTRAL** Wrong structure name in the step 2 heading. The kernel type is struct sched_class. Fixed in 3 places; the first is shown. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/kernel/sched/sched.h>

~~~diff
- ### 2. Implement the `scheduler_class`
+ ### 2. Implement the `sched_class`
~~~

**CENTRAL** A scheduler class can't be registered from a module at init time. Scheduling classes are static objects placed by the linker script, which also fixes their priority. A reader who writes the module as described has nothing to call. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/include/asm-generic/vmlinux.lds.h>

~~~diff
- You need to register your `scheduler_class` with the kernel's scheduler framework. This is typically done during module initialization.
+ The kernel has no function for registering a `sched_class`, and you can't add one from a loadable module. A new class has to be compiled into the kernel: you define it wi ...
~~~

**CENTRAL** register_scheduler_class() and the .next field don't exist; the module can't build. register_scheduler_class() and unregister_scheduler_class() are invented, and the .next field was removed in 5.9. sched_ext is the supported way to load a scheduler at runtime. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/kernel/sched/sched.h>

~~~diff
- // In your scheduler module's init function
- static struct scheduler_class custom_sched_class = {
- (18 more lines)
+ // Illustrative: built into the kernel tree under kernel/sched/, not a loadable module
+ #include "sched.h"
+ (6 more lines)
~~~

**MODERATE** CFS is given as the current default scheduler; EEVDF replaced it from kernel 6.6 (intro). The fair class has used EEVDF since kernel 6.6, about three years before the post. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/scheduler/sched-eevdf.rst>

~~~diff
- (like CFS – Completely Fair Scheduler)
+ (like EEVDF, which took over from CFS, the Completely Fair Scheduler, starting with kernel 6.6)
~~~

**MODERATE** Primary scheduler is EEVDF, and SCHED_DEADLINE is missing from the real-time policies. The default class moved to EEVDF from 6.6. The list of real-time policies leaves out SCHED_DEADLINE, the one built for per-task runtime and deadline guarantees. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/sched.7>

~~~diff
- The primary scheduler for normal tasks is CFS. It aims to give each task a "fair" share of CPU time. For real-time tasks, Linux provides the `SCHED_FIFO` (First-In, First ...
+ The primary scheduler for normal tasks is EEVDF (Earliest Eligible Virtual Deadline First), which began replacing CFS in kernel 6.6. It aims to give each task a "fair" sh ...
~~~

**MODERATE** EDF is listed as a reason to write a scheduler, but mainline already has it. Linux has shipped an EDF scheduler, SCHED_DEADLINE, since 3.14. A reader would build a kernel scheduler for something they can request with sched_setattr(). Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/sched.7>

~~~diff
- Implementing algorithms like Earliest Deadline First (EDF), Rate Monotonic Scheduling (RMS), or custom algorithms that better suit your application's timing constraints.
+ Implementing algorithms like Rate Monotonic Scheduling (RMS) or custom algorithms that better suit your application's timing constraints. (For Earliest Deadline First, tr ...
~~~

**MODERATE** set_curr_task was replaced by set_next_task in kernel 5.4. The set_curr_task callback is in 5.3 and gone in 5.4, where set_next_task replaces it. Code that sets .set_curr_task won't compile today. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/kernel/sched/sched.h>

~~~diff
- *   `set_curr_task`: Sets the current task for the CPU.
+ *   `set_next_task`: Marks the chosen task as the CPU's current task.
~~~

**MODERATE** switched_to only covers tasks joining the class; switched_from covers leaving. These are two separate callbacks. Cleanup put only in switched_to would never run when a task leaves the class. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/kernel/sched/sched.h>

~~~diff
- *   `switched_to`: Called when a task is switched to or from your scheduler.
+ *   `switched_to` and `switched_from`: Called when a task is moved to or away from your scheduler.
~~~

### Demystifying pidfd_open(): Crafting Secure, Fine-Grained Process Management in Linux

`2026-09-24-demystifying-pidfd-open-crafting-secure-fine-grained-process-management-in-linux`

**CENTRAL** ptrace() can't attach through a pidfd. ptrace() takes a pid_t and has no pidfd variant, so this use doesn't exist. pidfd_getfd() is the real pidfd call tied to ptrace permissions. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/kernel/ptrace.c>

~~~diff
- 4.  **Secure `ptrace()`:** Attach a debugger or tracing tool to a process using its pidfd, ensuring you're always debugging the intended target.
+ 4.  **Borrowing File Descriptors:** Duplicate an open file descriptor from the target process with `pidfd_getfd()` (kernel 5.6 and newer), subject to a ptrace access chec ...
~~~

**CENTRAL** pidfd_open() does no permission check and CAP_SYS_PTRACE plays no part. The syscall checks only the flags and that the PID exists. Tested here: an unprivileged user opened a pidfd for root's PID 1, and only sending a signal through it was refused. A service that treats a pidfd as proof of permission would be wrong. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/kernel/pid.c>

~~~diff
- *   **Permissions:** You can only open a pidfd for processes you have permission to observe (typically, your own processes or processes in the same user namespace). The ` ...
+ *   **Permissions:** `pidfd_open()` itself does no permission check: you can open a pidfd for any process visible in your PID namespace, whoever owns it. The checks come ...
~~~

**MODERATE** Reaping doesn't need the original PID: waitid() accepts a pidfd since Linux 5.4. waitid() has had the P_PIDFD id type since 5.4, so a child can be waited on through the pidfd without going back to the PID. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/wait.2>

~~~diff
- you still need to call `waitpid()` or `waitid()` on the original PID to reap the zombie process and retrieve its exit status.
+ you still need to reap the zombie process and retrieve its exit status, either with `waitpid()` on the original PID or, since Linux 5.4, with `waitid(P_PIDFD, pidfd, ...) ...
~~~

**MODERATE** pidfd_open() has no permission error. The man page lists EINVAL, EMFILE, ENFILE, ENODEV, ENOMEM and ESRCH. There is no permission error, so code that waits for one is wrong. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/pidfd_open.2>

~~~diff
- `pidfd_open()` can fail if the PID doesn't exist, if permissions are insufficient, or due to other system errors.
+ `pidfd_open()` can fail if the PID doesn't exist, if the PID or flags are invalid, or if you hit a file descriptor limit.
~~~

### Demystifying Linux Control Groups (cgroups v2): Crafting Resource Isolation for Secure Multi-Tenant Environments

`2026-09-25-demystifying-linux-control-groups-cgroups-v2-crafting-resource-isolation-for-secure-multi-tenant-environments`

**CENTRAL** Moving the script after it starts misses its memory, so the OOM demo never fires. The script finishes allocating within a couple of seconds, and memory allocated before the move stays charged to the old cgroup. $PID is also empty in a second terminal. With memory.high at 200 MB or swap available, the process is throttled or swapped instead of killed. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/admin-guide/cgroup-v2.rst>

~~~diff
- Now, run this script and immediately move its PID to the cgroup:
- # In one terminal:
- (5 more lines)
+ Now, run this script from inside the cgroup. Memory is charged to the cgroup a process is in when it allocates, and it isn't moved if the process migrates later, so the p ...
+ # Lift memory.high and disable swap for the group, so the script reaches memory.max
+ (4 more lines)
~~~

**CENTRAL** Moving stress's PID leaves its worker outside the cgroup, so CPU isn't capped. stress forks one child per -c worker and the parent only waits. Writing the parent's PID to cgroup.procs doesn't move children that already exist, so the worker keeps using a full core. $PID is also empty in another terminal. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/admin-guide/cgroup-v2.rst>

~~~diff
- To test this, run `stress` in the background and move it to the cgroup:
- # In one terminal:
- (5 more lines)
+ To test this, start `stress` from inside the cgroup. It forks a worker process to do the work, and moving only the parent's PID afterwards would leave that worker uncappe ...
+ sh -c 'echo $$ | sudo tee /sys/fs/cgroup/my_tenant_group/cgroup.procs; exec stress -c 1'
~~~

**CENTRAL** io.max needs key=value pairs; the format comment is wrong. io.max is a nested-keyed file. Bare numbers are rejected. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/admin-guide/cgroup-v2.rst>

~~~diff
- # Format: <major>:<minor> <rbps> <wbps>
+ # Format: <major>:<minor> rbps=<bytes> wbps=<bytes>
~~~

**CENTRAL** The io.max command is rejected with EINVAL, so no I/O limit is set. The kernel splits each token at = and returns EINVAL when there is none, so the write fails and the tenant's I/O stays unlimited. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/block/blk-throttle.c>

~~~diff
- echo "8:0 1048576 1048576" | sudo tee
+ echo "8:0 rbps=1048576 wbps=1048576" | sudo tee
~~~

**MODERATE** memory.high throttles processes; it isn't only a reclaim hint. Going over memory.high slows the tenant's processes down hard, which matters both for the demo and for anyone setting it on a workload. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/admin-guide/cgroup-v2.rst>

~~~diff
- When memory usage exceeds `memory.high`, the kernel will try to reclaim memory from the cgroup.
+ When memory usage exceeds `memory.high`, the kernel throttles the processes in the cgroup and puts them under heavy reclaim pressure, but it never invokes the OOM killer ...
~~~

**MODERATE** The script uses about 400 MB, not 80 MB. 80 MB covers only the list's 8-byte pointers. If the script really used 80 MB it could never hit the 256 MB limit. Measured here on 64-bit CPython: about 410 MB peak. _Medium confidence._ Source: <https://docs.python.org/3/c-api/memory.html>

~~~diff
- for i in range(10 * 1024 * 1024): # Approx 80MB per 10M integers
+ for i in range(10 * 1024 * 1024): # About 400 MB in total: each integer costs a list slot plus an int object
~~~

**MODERATE** net_cls and net_prio are cgroups v1 controllers; v2 has no network controller. Writing +net_cls to cgroup.subtree_control fails on v2, and a reader would think tenant traffic can be limited this way. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/cgroups.7>

~~~diff
- cgroups v2 also offers controllers for I/O (`io`), network (`net_cls`, `net_prio`), and more. The principles remain the same:
+ cgroups v2 also offers controllers for I/O (`io`), process counts (`pids`), CPU and memory-node placement (`cpuset`), and more. There is no network controller: v1's `net_ ...
~~~

**COSMETIC** 214748364 bytes is not 200 MB on the post's own scale (value). The post counts 268435456 bytes as 256 MB, so 200 MB is 200 x 1048576 = 209715200. 214748364 is about 205 MB. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/admin-guide/cgroup-v2.rst>

~~~diff
- echo 214748364 | sudo tee
+ echo 209715200 | sudo tee
~~~

**COSMETIC** 214748364 bytes is not 200 MB on the post's own scale (comment). Same arithmetic slip in the comment. Source: <https://raw.githubusercontent.com/torvalds/linux/v7.0/Documentation/admin-guide/cgroup-v2.rst>

~~~diff
- # 214748364 bytes = 200 MB
+ # 209715200 bytes = 200 MB
~~~

**COSMETIC** Progress message counts millions of integers but labels them MB. The number printed is a count of list items, not megabytes. Source: <https://docs.python.org/3/library/functions.html#len>

~~~diff
- print(f"Allocated {len(data) / (1024 * 1024):.0f} MB...")
+ print(f"Allocated {len(data) / (1024 * 1024):.0f}M integers...")
~~~

### Crafting a Secure DNS-over-HTTPS (DoH) Proxy in Go

`2026-09-26-crafting-a-secure-dns-over-https-doh-proxy-in-go`

**CENTRAL** Setup never adds the miekg/dns module, so go run fails. Without a go.mod entry the build stops with 'no required module provides package github.com/miekg/dns'. Source: <https://go.dev/ref/mod>

~~~diff
+ go get github.com/miekg/dns
~~~

**CENTRAL** dohclient.go imports miekg/dns without using it, which Go rejects. An unused import is a compile error in Go, so the package doesn't build as printed. Source: <https://go.dev/ref/spec>

~~~diff
- 	"github.com/miekg/dns"
~~~

**CENTRAL** main.go has three unused imports (fmt, os, time), so it doesn't compile. Unused imports are compile errors in Go. Source: <https://go.dev/ref/spec>

~~~diff
- 	"fmt"
- 	"os"
- (1 more lines)
~~~

**CENTRAL** Using a hostname upstream makes the proxy resolve through itself once it's the system DNS. The post tells readers to point the system DNS at the proxy. The proxy would then look up cloudflare-dns.com through itself and every query would time out. The IP endpoint is the one Cloudflare's own cloudflared DNS proxy used by default. Source: <https://www.rfc-editor.org/rfc/rfc8484.txt>

~~~diff
- 	listenAddr  = ":53" // Listen on UDP port 53
- 	upstreamDoH = "https://cloudflare-dns.com/dns-query" // Cloudflare's DoH endpoint
+ 	listenAddr = ":53" // Listen on UDP port 53
+ 	// Cloudflare's DoH endpoint by IP address. With a hostname here, the proxy would have to
+ (2 more lines)
~~~

**CENTRAL** All goroutines share one read buffer, so concurrent queries overwrite each other. buffer[:n] points at the same memory the loop reads the next packet into. Under load one client's query is replaced by another's while it is being forwarded, so a client can be sent the answer to someone else's query instead of its own. Source: <https://go.dev/blog/slices-intro>

~~~diff
- 		go handleDNSQuery(conn, clientAddr, buffer[:n], doHClient)
+ 		// Copy the query: the next read reuses buffer while this goroutine is still running
+ 		query := make([]byte, n)
+ (2 more lines)
~~~

**CENTRAL** Expected log line follows the upstream change. Keeps the shown output in line with the corrected upstream constant. Source: <https://raw.githubusercontent.com/cloudflare/cloudflared/2025.8.0/cmd/cloudflared/proxydns/cmd.go>

~~~diff
- `DoH proxy listening on :53, upstream: https://cloudflare-dns.com/dns-query`
+ `DoH proxy listening on :53, upstream: https://1.1.1.1/dns-query`
~~~

**MODERATE** The steps say the proxy sends GET requests; the code sends POST. Resolve() builds and sends an http.MethodPost request with the DNS message as its body. Source: <https://www.rfc-editor.org/rfc/rfc8484.txt>

~~~diff
- Format the DNS query into an HTTPS GET request.
+ Wrap the DNS query in an HTTPS POST request.
~~~

**MODERATE** go run . can't bind port 53 as a normal user on Linux. Ports below 1024 are privileged on Linux, so the command as given exits with 'permission denied'. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/capabilities.7>

~~~diff
- go run .
+ go build .
+ sudo ./doh-proxy # port 53 needs root or CAP_NET_BIND_SERVICE on Linux
~~~

### Turbocharging Wasm Microservices: Ahead-of-Time Compilation with Wasmtime

`2026-09-30-turbocharging-wasm-microservices-ahead-of-time-compilation-with-wasmtime`

**CENTRAL** Wasmtime does not emit .o or .so/.dll files. wasmtime compile writes one kind of output, a .cwasm artifact that only Wasmtime can load. It has no object-file or shared-library output. Source: <https://raw.githubusercontent.com/bytecodealliance/wasmtime/v49.0.1/src/commands/compile.rs>

~~~diff
- ... ke a `.wasm` module and compile it into a platform-specific object file (`.o` on Linux/macOS, `.obj` on Windows) or even a shared library (`.so`, `.dylib`, `.dll`). This ...
+ ... ke a `.wasm` module and compile it into a platform-specific pre-compiled artifact, by default a `.cwasm` file. This is Wasmtime's own format (an ELF file on every platfor ...
~~~

**CENTRAL** Compile command names its output as a shared library. The output is a Wasmtime artifact, not a .so; its normal extension is .cwasm. Source: <https://raw.githubusercontent.com/bytecodealliance/wasmtime/v49.0.1/src/commands/compile.rs>

~~~diff
-   -o my_wasm_module.wasmtime.so
+   -o my_wasm_module.cwasm
~~~

**CENTRAL** Output of wasmtime compile is not a shared library. Same false claim as above. Source: <https://raw.githubusercontent.com/bytecodealliance/wasmtime/v49.0.1/src/commands/compile.rs>

~~~diff
- This command takes our `.wasm` file and outputs a shared library (`.so` on Linux). This shared library contains the native machine code for our Wasm module, pre-compiled.
+ This command takes our `.wasm` file and outputs a `.cwasm` file. It contains the native machine code for our Wasm module, pre-compiled.
~~~

**CENTRAL** Host must use the same Wasmtime version that compiled the file. Needed for the example to work: an artifact from another Wasmtime version is rejected, which a reader hits as soon as the CLI and the crate differ. Source: <https://static.crates.io/crates/wasmtime/wasmtime-49.0.1.crate>

~~~diff
- can load this pre-compiled module instead of the raw `.wasm` file.
+ ... ad this pre-compiled module instead of the raw `.wasm` file. The host must use the same Wasmtime version, with compatible engine settings, as the CLI that compiled it; ot ...
~~~

**CENTRAL** Module::from_file cannot load a pre-compiled module. Module::from_file compiles .wasm or .wat input and rejects a pre-compiled artifact, so the main example fails at this line. The loader is the unsafe Module::deserialize_file, and it can run arbitrary code from a file you do not trust. Source: <https://static.crates.io/crates/wasmtime/wasmtime-49.0.1.crate>

~~~diff
-     // 2. Load the AOT compiled module (shared library)
-         Module::from_file(&engine, "my_wasm_module.wasmtime.so")?
+     // 2. Load the AOT compiled module
+     // Unsafe because Wasmtime trusts this file: only load artifacts you built yourself
+ (1 more lines)
~~~

**CENTRAL** Name is written past the end of Wasm memory, so the write fails. The old length of the memory is the first address outside it, so memory.write returns MemoryAccessError. Growing by one page first makes that address valid; grow returns the previous size in pages. Source: <https://static.crates.io/crates/wasmtime/wasmtime-49.0.1.crate>

~~~diff
-     let name_ptr = memory.data_mut(&mut store).len() as i32; // Simple allocation: append to end
+     let name_ptr = (memory.grow(&mut store, 1)? * 65536) as i32; // Simple allocation: add one 64 KiB page and use it
~~~

**CENTRAL** "AOT-compiled shared library" in the results text. Same false claim, repeated. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/bytecodealliance/wasmtime/v49.0.1/src/commands/compile.rs>

~~~diff
- between the AOT-compiled shared library and the raw `.wasm` file
+ between the AOT-compiled `.cwasm` file and the raw `.wasm` file
~~~

**MODERATE** A plain library crate produces no .wasm file; cdylib is needed. A src/lib.rs crate defaults to the lib type, so cargo build leaves only an .rlib and the next command finds no .wasm file. Source: <https://doc.rust-lang.org/cargo/reference/cargo-targets.html>

~~~diff
- This will produce `target/wasm32-unknown-unknown/release/my_wasm_module.wasm`.
+ With `crate-type = ["cdylib"]` set under `[lib]` in `Cargo.toml` (a plain library crate builds only an `.rlib`), this will produce `target/wasm32-unknown-unknown/release/ ...
~~~

**COSMETIC** #[no_mangle] is an error in new (2024 edition) projects: greet. A project made with current cargo uses the 2024 edition, where the bare attribute fails with "unsafe attribute used without unsafe" (reproduced). The new form also compiles in the 2021 edition. Source: <https://raw.githubusercontent.com/rust-lang/edition-guide/master/src/rust-2024/unsafe-attributes.md>

~~~diff
- #[no_mangle]
+ #[unsafe(no_mangle)]
~~~

**COSMETIC** #[no_mangle] is an error in new (2024 edition) projects: get_len. Same as above for the second export. Source: <https://raw.githubusercontent.com/rust-lang/edition-guide/master/src/rust-2024/unsafe-attributes.md>

~~~diff
- #[no_mangle]
+ #[unsafe(no_mangle)]
~~~

### Demystifying Linux's `move_mount()`: Crafting Advanced Container Migration Strategies

`2026-10-01-demystifying-linux-s-move-mount-crafting-advanced-container-migration-strategies`

**CENTRAL** MOVE_MOUNT_F_RECURSIVE does not exist and EMPTY_PATH is misdescribed. The kernel header defines no MOVE_MOUNT_F_RECURSIVE, so code using it does not compile. The F_ flags cover only the source path; the destination has its own T_ flags. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/include/uapi/linux/mount.h>

~~~diff
- ... flags include `MOVE_MOUNT_F_EMPTY_PATH` (if `from_pathname` and `to_pathname` are empty strings, `from_dfd` and `to_dfd` are assumed to be directory FDs of the mountpoint ...
+ ... flags include `MOVE_MOUNT_F_EMPTY_PATH` (if `from_pathname` is an empty string, `from_dfd` itself refers to the mount to move; `MOVE_MOUNT_T_EMPTY_PATH` does the same for ...
~~~

**CENTRAL** Rootfs swap: the old root must go under the new root. The switch is done by pivot_root(), which requires the place for the old root to be at or below the new root. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/pivot_root.2>

~~~diff
- create an empty directory where the current rootfs will be moved. Let's say `/old_root`.
+ create an empty directory inside the new rootfs where the current rootfs will be moved. Let's say `/tmp/new_rootfs/old_root`.
~~~

**CENTRAL** move_mount() cannot move / to /old_root. The kernel refuses to move a mount into its own subtree; moving / to a directory below it fails with ELOOP (reproduced). pivot_root() is the call made for this. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/mount.2>

~~~diff
- 4.  **Move Current Rootfs:** Use `move_mount()` to move the *current* root filesystem (`/`) of the container to `/old_root`.
- 5.  **Move New Rootfs into Place:** Use `move_mount()` again to move `/tmp/new_rootfs` to `/`.
+ 4.  **Swap the Roots:** Call `pivot_root("/tmp/new_rootfs", "/tmp/new_rootfs/old_root")`. `move_mount()` can't do this step: moving `/` to a directory below itself fails ...
+ 5.  **Drop the Old Rootfs:** Once nothing uses it any more, unmount `/old_root`.
~~~

**CENTRAL** pivot_root, not move_mount, is the primitive for the root switch. Same error in the summary. It also implied a running process fully switches filesystems, while pivot_root only changes the root and working directories. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/pivot_root.2>

~~~diff
- However, `move_mount()` provides the atomic primitive for the filesystem switch.
+ Here `move_mount()` helps to put the prepared rootfs mount in position, and `pivot_root()` performs the switch itself. Processes whose root or working directory was the o ...
~~~

**CENTRAL** Demo tries to move a directory that is not a mountpoint, so it fails. Only /mnt/source/sub was a mount. "mount --move /mnt/source /mnt/destination" then fails with "wrong fs type, bad option" (reproduced). With a tmpfs on /mnt/source the script works (tested). Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/mount.8.adoc>

~~~diff
+ # /mnt/source must itself be a mountpoint, or it can't be moved
+ mount -t tmpfs tmpfs /mnt/source
~~~

**CENTRAL** Comments claim strace can issue syscalls and that the move is simulated. strace only traces calls made by other programs; it cannot issue move_mount for you. mount --move is the real operation, not a simulation. Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/mount.8.adoc>

~~~diff
- # We need to use the raw syscall via 'strace' or a C program for direct access
- # For demonstration, let's simulate with a tool that *could* use move_mount,
- (1 more lines)
+ # From bash, mount(8) performs the same operation with --move.
~~~

**CENTRAL** Comments invent RENAME_MNT and MOVE_MOUNT_F_RECURSIVE. RENAME_MNT is not a kernel flag and renameat2() renames files; it cannot move a mount. mount(8) uses MS_MOVE, or the newer mount API in util-linux 2.39 and later. Source: <https://raw.githubusercontent.com/util-linux/util-linux/v2.39.3/libmount/src/hook_mount.c>

~~~diff
- # Since we can't directly call move_mount from bash, let's conceptualize its effect.
- # If move_mount was callable:
- (12 more lines)
+ echo "Moving the mount:"
+ # This moves /mnt/source and its children in one atomic step.
+ (3 more lines)
~~~

**CENTRAL** mount --move does not use renameat2 with RENAME_MNT. RENAME_MNT is invented. Both ways can move a mount onto a non-empty directory, so that is no advantage of move_mount. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/include/uapi/linux/fs.h>

~~~diff
- It effectively moves the mountpoint and its subtree. **Note:** While `mount --move` uses `renameat2(2)` with `RENAME_MNT` under the hood, `move_mount(2)` offers more dire ...
+ It moves the mountpoint and its subtree. **Note:** While `mount --move` uses `mount(2)` with `MS_MOVE` (or `move_mount(2)` itself in newer util-linux releases) under the ...
~~~

**MODERATE** move_mount arrived in Linux 5.2, not 5.1. The syscall table of v5.1 has no move_mount entry; v5.2 has it as number 429. Source: <https://man7.org/linux/man-pages/man2/move_mount.2.html>

~~~diff
- was introduced in Linux kernel 5.1 and
+ was introduced in Linux kernel 5.2 and
~~~

**MODERATE** MNT_EXPIRE and MNT_DETACH are unmount flags, not a way to move a mount. Those two flags belong to umount2(). The older way to move a mount is mount(2) with MS_MOVE. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/mount.2>

~~~diff
- more robust and flexible alternative to `MNT_EXPIRE` or `MNT_DETACH` followed by a new mount.
+ more flexible alternative to calling `mount(2)` with the `MS_MOVE` flag.
~~~

**MODERATE** Old mountpoint is uncovered after a move, not emptied. Moving a mount uncovers the directory underneath, which may hold files (confirmed locally). Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/mount.8.adoc>

~~~diff
- The original directory `/mnt/source` will then become an empty directory, no longer a mountpoint.
+ The original directory `/mnt/source` will then no longer be a mountpoint, and shows whatever it held before something was mounted on it.
~~~

**MODERATE** Comment expects an empty /mnt/source after the move. After the move the host directory below shows again, with the file.txt and sub created at the top of the script (confirmed locally). Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/mount.8.adoc>

~~~diff
- ls -F /mnt/source # Should be empty or just an empty directory
+ ls -F /mnt/source # The directory underneath is visible again
~~~

**MODERATE** Explanation repeats that /mnt/source becomes empty. Same error as above. Source: <https://raw.githubusercontent.com/util-linux/util-linux/master/sys-utils/mount.8.adoc>

~~~diff
- After the move, `/mnt/source` in our *unshared namespace* becomes an empty directory, and all its contents
+ After the move, `/mnt/source` in our *unshared namespace* is a plain directory again, showing what was there before the mount, and all the mount's contents
~~~

**MODERATE** An attached mount cannot be moved into another mount namespace. move_mount returns EINVAL unless source and target are both in the caller's mount namespace. Only a detached mount, such as an open_tree clone, can be attached after switching namespace. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/fs/namespace.c>

~~~diff
- Dynamically re-parent a sensitive mountpoint to a more restricted location or a new, isolated mount namespace.
+ ... -parent a sensitive mountpoint to a more restricted location. To place it in another mount namespace, clone it with `open_tree()` and `OPEN_TREE_CLONE`, enter that namesp ...
~~~

### Pinpointing Elusive Network Glitches with `perf trace` and `tc qdisc

`2026-10-02-pinpointing-elusive-network-glitches-with-perf-trace-and-tc-qdisc`

**CENTRAL** perf trace -o writes text, so the perf script step cannot read it. perf trace -o opens a normal text file. "perf script -i perf.data" then rejects it, so the capture shown gives no result. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/tools/perf/builtin-trace.c>

~~~diff
- We can use `perf trace` to monitor various network-related tracepoints. A good starting point for outbound traffic is looking at `net` events:
+ We can use `perf trace` to watch various network-related tracepoints live. To capture them for later analysis, we record the same tracepoints with `perf record`, because ...
~~~

**CENTRAL** Capture command must be perf record. Comment follows the corrected command. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/tools/perf/builtin-trace.c>

~~~diff
- # Start perf trace in the background, capturing network events
+ # Record network events on all CPUs (-a) in the background
~~~

**CENTRAL** perf trace -o perf.data replaced with perf record. perf record writes the binary file that perf script reads, and it finishes the file cleanly on the kill shown in the next step. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/tools/perf/Documentation/perf-record.txt>

~~~diff
- sudo perf trace -e net:net_dev_queue,net:net_dev_xmit -o perf.data &
+ sudo perf record -a -e net:net_dev_queue,net:net_dev_xmit -o perf.data &
~~~

**CENTRAL** Stop step refers to perf trace. Follows the corrected command. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/tools/perf/builtin-record.c> <https://raw.githubusercontent.com/torvalds/linux/v6.12/tools/perf/builtin-trace.c>

~~~diff
- Once you've observed the problem, stop `perf trace`:
+ Once you've observed the problem, stop the recording:
~~~

**CENTRAL** Scenario repeats the perf trace -o capture. Same broken capture as in the main example. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/tools/perf/builtin-trace.c>

~~~diff
-     *   Start `sudo perf trace -e net:net_dev_queue,net:net_dev_xmit -o perf.data &`
+     *   Start `sudo perf record -a -e net:net_dev_queue,net:net_dev_xmit -o perf.data &`
~~~

**MODERATE** Sample output shows a proto field these tracepoints do not have. net_dev_queue prints dev, skbaddr and len; net_dev_xmit adds rc. Neither has proto, so a filter or script built on it finds nothing. The "&lt;...>-7390" prefix is ftrace's, not perf script's. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/include/trace/events/net.h>

~~~diff
-            <...>-7390  [002] 10043.123456: net:net_dev_queue: dev=eth0 skbaddr=0xffff88810c3f0000 len=64 proto=0x0800
-            <...>-7390  [002] 10043.123460: net:net_dev_xmit: dev=eth0 skbaddr=0xffff88810c3f0000 len=64 proto=0x0800
+             curl  7390 [002] 10043.123456: net:net_dev_queue: dev=eth0 skbaddr=0xffff88810c3f0000 len=64
+             curl  7390 [002] 10043.123460: net:net_dev_xmit: dev=eth0 skbaddr=0xffff88810c3f0000 len=64 rc=0
~~~

**MODERATE** net:napi_gro_receive is not a tracepoint. The kernel defines napi_gro_receive_entry and napi_gro_receive_exit; perf rejects the name in the post as an unknown event. Source: <https://raw.githubusercontent.com/torvalds/linux/v6.12/include/trace/events/net.h>

~~~diff
- `net:netif_receive_skb` or `net:napi_gro_receive` to see
+ `net:netif_receive_skb` or `net:napi_gro_receive_entry` to see
~~~

**MODERATE** Second "tc qdisc add" fails while the delay rule is in place. "add" creates only when no such qdisc exists. Run after the delay example, it is refused and no loss is simulated. _Medium confidence._ Source: <https://raw.githubusercontent.com/iproute2/iproute2/main/tc/tc_qdisc.c>

~~~diff
- To add 1% packet loss:
- sudo tc qdisc add dev eth0 root netem loss 1%
+ To add 1% packet loss (`replace` instead of `add`, because the delay rule above already occupies the root qdisc):
+ sudo tc qdisc replace dev eth0 root netem loss 1%
~~~

**MODERATE** pfifo_fast has no limit parameter. pfifo_fast takes no options; its length comes from the interface txqueuelen. Source: <https://raw.githubusercontent.com/iproute2/iproute2/main/man/man8/tc-pfifo_fast.8>

~~~diff
- You might increase the `limit` for `pfifo_fast` or adjust
+ You might increase the interface's `txqueuelen`, which sets the queue length for `pfifo_fast`, or adjust
~~~

**MODERATE** pfifo_fast has no limit parameter (command). tc has no option parser for pfifo_fast, so the command is refused. The default txqueuelen on Ethernet is already 1000. Source: <https://raw.githubusercontent.com/iproute2/iproute2/main/man/man8/tc-pfifo_fast.8>

~~~diff
- # sudo tc qdisc replace dev eth0 root pfifo_fast limit 1000
+ # sudo ip link set dev eth0 txqueuelen 2000
~~~

**COSMETIC** net_dev_xmit fires after the driver call returns. The kernel calls it after the driver's transmit function and records its return code. Source: <https://raw.githubusercontent.com/torvalds/linux/master/net/core/dev.c>

~~~diff
- This tracepoint fires when a packet is handed to the device driver for transmission.
+ This tracepoint fires after a packet is handed to the device driver, and rc is the driver's answer.
~~~

**COSMETIC** fq_codel sample statistics use field names tc does not print. fq_codel reports drop_overlimit and the flow list lengths. It has no drop_count or flows_plimit. Source: <https://raw.githubusercontent.com/iproute2/iproute2/main/tc/q_fq_codel.c>

~~~diff
-   maxpacket 1514 drop_count 0 ecn_mark 0 new_flow_count 1234 flows_plimit 0
+   maxpacket 1514 drop_overlimit 0 new_flow_count 1234 ecn_mark 0
+   new_flows_len 0 old_flows_len 0
~~~

### Unmasking Memory Leaks in Go: A Deep Dive with GODEBUG and Heap Profiles

`2026-10-03-unmasking-memory-leaks-in-go-a-deep-dive-with-godebug-and-heap-profiles`

**CENTRAL** Example does not leak: the GC frees leakSlice after the loop (declare it globally). leakSlice was a local that nothing reads after the loop, so the next collection frees all of it. When run, the live heap dropped from 11 MB to 0 and the profile no longer listed main.main. As a package variable it stays at 10 MB. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
+ // Package-level, so it stays reachable for the life of the program
+ var leakSlice []*[1024]byte // A slice of pointers to 1KB arrays
~~~

**CENTRAL** Example does not leak: remove the local slice. Second half of the fix above. The edited program was built and run. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
- 	leakSlice := make([]*[1024]byte, 0) // A slice of pointers to 1KB arrays
~~~

**CENTRAL** Sample top output blames a function that allocates nothing. main.main.func1 is the goroutine that runs the HTTP server; it allocates none of this memory. The new output comes from running the corrected program with Go 1.27. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
- Showing nodes accounting for 10.02MB, 100% of 10.02MB total
-    10.02MB   100%   100%   10.02MB   100%  main.main.func1 (inline)
- (1 more lines)
+ Showing nodes accounting for 9225.50kB, 100% of 9225.50kB total
+ Showing top 10 nodes out of 13
+ (4 more lines)
~~~

**CENTRAL** Invented explanation: new([1024]byte) as an "intrinsic operation". new() is an ordinary allocation that pprof attributes to the calling function. The confusing entry the post explains does not occur. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/mprof.go>

~~~diff
- Wait, what? `main.main.func1`? This isn't immediately helpful. This is because `new([1024]byte)` is an intrinsic operation. Let's try `list main.main`:
+ `top` points at `main.main`, but not at the line. (The total isn't exactly 10MB because the heap profiler samples allocations, by default about once per 512KB.) Let's try ...
~~~

**CENTRAL** Sample list output does not match the program. Line numbers and totals did not match the program in the post. The new listing is real output from the corrected program, with the line numbers it has in the post. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
- Total: 10.02MB
-          0     10.02MB (flat, cum)   100% of Total
- (15 more lines)
+ Total: 9.01MB
+     8.51MB     8.51MB (flat, cum) 94.44% of Total
+ (14 more lines)
~~~

**CENTRAL** Text repeats the wrong line number and size. Follows the corrected listing. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
- Aha! Line 19, `leakSlice
+ Aha! Line 22, `leakSlice
~~~

**CENTRAL** Sample gctrace output uses an old format and shows no leak. A live heap of 0 MB in every cycle means nothing is retained, the opposite of a leak. Current Go also prints stack and global sizes. The new lines are real output of the corrected program. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/extern.go>

~~~diff
- gc 1 @1.002s 0%: 0.003+0.12+0.001 ms clock, 0.009+0.007/0.001/0.002+0.003 ms cpu, 4->4->0 MB, 5 MB goal, 4 P
- gc 2 @1.002s 0%: 0.002+0.012+0.001 ms clock, 0.008+0.007/0.001/0.002+0.003 ms cpu, 4->4->0 MB, 5 MB goal, 4 P
- (4 more lines)
+ gc 1 @0.288s 0%: 0.035+0.41+0.007 ms clock, 0.14+0.13/0.24/0.19+0.029 ms cpu, 3->3->2 MB, 4 MB goal, 0 MB stacks, 0 MB globals, 4 P
+ gc 2 @0.597s 0%: 0.090+0.47+0.004 ms clock, 0.36+0.11/0.29/0.13+0.016 ms cpu, 5->6->5 MB, 6 MB goal, 0 MB stacks, 0 MB globals, 4 P
+ (2 more lines)
~~~

**CENTRAL** gctrace breakdown: example line and first fields. The third phase is a second stop-the-world pause (mark termination), not concurrent sweep, so readers measuring pauses would miss half of them. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/extern.go>

~~~diff
- `gc 1 @1.002s 0%: 0.003+0.12+0.001 ms clock, 0.009+0.007/0.001/0.002+0.003 ms cpu, 4->4->0 MB, 5 MB goal, 4 P`
- *   `gc 1`: The 1st garbage collection cycle.
- (4 more lines)
+ `gc 3 @123.012s 0%: 0.090+0.62+0.004 ms clock, 0.36+0/0.54/0+0.016 ms cpu, 11->11->10 MB, 12 MB goal, 0 MB stacks, 0 MB globals, 4 P`
+ *   `gc 3`: The 3rd garbage collection cycle.
+ (4 more lines)
~~~

**CENTRAL** gctrace heap numbers are explained the wrong way round. The third number is the live heap, not the amount freed. Read the post's way, a growing leak looks like a GC that frees more and more memory. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/extern.go>

~~~diff
- *   `4->4->0 MB`: This is crucial!
-     *   `4 MB`: Heap size before GC.
- (3 more lines)
+ *   `11->11->10 MB`: This is crucial!
+     *   `11 MB`: Heap size when the GC started.
+ (4 more lines)
~~~

**CENTRAL** Paragraph on reading the trace builds on the wrong meaning. The early cycles run while the slice is filling, and gctrace prints no "freed" number. The replacement describes the real output above. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/extern.go>

~~~diff
- In our leaky example, you'll notice that the `4->4->0 MB` line for heap sizes doesn't change much initially, because the `leakSlice` is being populated *after* these earl ...
+ In our leaky example, watch the third number: the live heap goes from `2` to `5` to `10` MB and never comes back down, because `leakSlice` still references every block. ( ...
~~~

**CENTRAL** Redirecting go tool pprof does not save a profile (initial). go tool pprof opens its interactive shell and writes only the "(pprof)" prompt to stdout, so the file is not a profile and the -diff_base step fails (reproduced). Downloading the endpoint gives a real one. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/golang/go/master/src/net/http/pprof/pprof.go>

~~~diff
- `go tool pprof http://localhost:6060/debug/pprof/heap > heap_initial.pb.gz`
+ `curl -o heap_initial.pb.gz 'http://localhost:6060/debug/pprof/heap?gc=1'`
~~~

**MODERATE** Heap profile lags behind without gc=1. The profile shows the state at the last completed GC. Without gc=1 the example reported only about 3 to 6 MB of the 10 MB. Source: <https://raw.githubusercontent.com/golang/go/master/src/net/http/pprof/pprof.go>

~~~diff
- go tool pprof http://localhost:6060/debug/pprof/heap
- This will download the heap profile and open
+ go tool pprof 'http://localhost:6060/debug/pprof/heap?gc=1'
+ This will run a garbage collection (`gc=1`), download the heap profile and open
~~~

**MODERATE** web shows allocation call paths, not what retains the memory. Go heap profiles record allocation sites only. A reader would search the graph for a retaining reference that is not in it. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
- can also generate a beautiful SVG graph showing memory retention paths.
+ can also generate a beautiful SVG graph of the call paths that allocated the live memory. It doesn't show which references keep that memory alive; that you work out from ...
~~~

**MODERATE** go run mixes the Go toolchain's own GC lines into the trace. GODEBUG applies to every Go program started, including the go command itself, so "go run" prints a dozen GC lines of the toolchain first (reproduced). Building first avoids that. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/extern.go>

~~~diff
- GODEBUG=gctrace=1 go run main.go
+ go build -o leak main.go
+ GODEBUG=gctrace=1 ./leak
~~~

**MODERATE** web does not show retention paths (workflow). Same as above: allocation call paths only. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
- Use `web` to visualize the call graph and retention paths.
+ Use `web` to visualize the call graph of those allocations.
~~~

**COSMETIC** "Unreachable but referenced" contradicts itself. To the Go GC, "unreachable" means collectable. These objects are reachable, as the next sentence of the post says. Source: <https://raw.githubusercontent.com/golang/go/master/src/runtime/pprof/pprof.go>

~~~diff
- **Unreachable but Referenced Objects:**
+ **Unneeded but Still Referenced Objects:**
~~~

### Optimizing Go Scheduler Latency: A Deep Dive into GOMAXPROCS and P99 Performance

`2026-10-04-optimizing-go-scheduler-latency-a-deep-dive-into-gomaxprocs-and-p99-performance`

**CENTRAL** vegeta report has no -inputs or -reporter flag. Current vegeta takes result files as plain arguments and the format through -type. With -inputs the command stops with 'flag provided but not defined', so the reader gets no P99 figure. Fixed in 3 places; the first is shown. Source: <https://github.com/tsenart/vegeta/blob/master/report.go>

~~~diff
- vegeta report -inputs=metrics.bin -reporter=text
+ vegeta report -type=text metrics.bin
~~~

**CENTRAL** Go 1.25+ already follows the container CPU limit. Since Go 1.25 the default inside such a container is 2, not 8. Source: <https://go.dev/doc/go1.25>

~~~diff
- setting `GOMAXPROCS` to 8 (the default on an 8-core host) inside the container can be detrimental.
+ running with `GOMAXPROCS` at 8 (the default on an 8-core host before Go 1.25) inside the container can be detrimental.
~~~

**CENTRAL** Setting GOMAXPROCS by hand is no longer crucial, and disables updates. A reader on a current Go release would hard-code a value the runtime already picks, and lose the automatic update when the limit changes. Source: <https://go.dev/doc/go1.25>

~~~diff
- In these cases, explicitly setting `GOMAXPROCS` to the CPU limit (e.g., `GOMAXPROCS=2`) is crucial.
+ On those versions, explicitly setting `GOMAXPROCS` to the CPU limit (e.g., `GOMAXPROCS=2`) is crucial. From Go 1.25 the runtime reads the cgroup CPU limit itself on Linux ...
~~~

**CENTRAL** Takeaway repeats the pre-1.25 container advice. Same outdated advice as in the Kubernetes item. Source: <https://go.dev/doc/go1.25>

~~~diff
- If running in a containerized environment with CPU limits, explicitly set `GOMAXPROCS` to match those limits.
+ If running in a containerized environment with CPU limits, check which Go version you build with. Before Go 1.25, explicitly set `GOMAXPROCS` to match those limits; from ...
~~~

**MODERATE** Default GOMAXPROCS is not just the logical CPU count since Go 1.25. The post gives the pre-1.25 rule. Go 1.25 (August 2025) made the default follow the cgroup CPU limit. Source: <https://go.dev/doc/go1.25>

~~~diff
- By default, `GOMAXPROCS` is set to the number of logical CPUs available on the machine. This default
+ ... s set to the number of logical CPUs available on the machine; since Go 1.25, on Linux, it is capped at the container's cgroup CPU limit when that is lower. This default
~~~

**MODERATE** Raising GOMAXPROCS is not needed to get more threads during CGO calls. Threads blocked in C code are outside the GOMAXPROCS limit and the runtime creates more threads itself, so the advice to raise the setting treats the wrong knob. Source: <https://pkg.go.dev/runtime>

~~~diff
- ... ed from the Go scheduler's pool until the CGO call returns. In such scenarios, if you have many concurrent CGO calls, you might need to *increase* `GOMAXPROCS` to ensure ...
+ ... ed from the Go scheduler's pool until the CGO call returns. The runtime treats this like a blocking system call: the `P` can be handed to another `M`, and the runtime sta ...
~~~

**MODERATE** The execution trace is a separate tool from pprof. The tracer that shows scheduling latency is go tool trace; it is not a pprof mode. Source: <https://go.dev/doc/diagnostics>

~~~diff
- Tools like `pprof` (especially `trace`) and external load testers
+ Tools like `pprof`, the execution tracer (`go tool trace`) and external load testers
~~~

**COSMETIC** P50 is the median, not the average. P50 is the 50th percentile. vegeta prints the mean and the 50th percentile as separate columns. Source: <https://github.com/tsenart/vegeta/blob/master/README.md>

~~~diff
- while average latency (P50) doesn't
+ while median latency (P50) doesn't
~~~

### Deep Dive: Reverse Engineering and Exploiting a UEFI Firmware Vulnerability

`2026-10-08-deep-dive-reverse-engineering-and-exploiting-a-uefi-firmware-vulnerability`

**CENTRAL** SmmRegisterProtocol does not exist. There is no SmmRegisterProtocol service (SmmRegisterProtocolNotify exists but only watches for protocol installs). Someone searching a binary for it finds nothing. Source: <https://github.com/tianocore/edk2/blob/master/MdePkg/Include/Pi/PiSmmCis.h>

~~~diff
- SMM drivers typically register an SMI handler using `SmmRegisterProtocol`. We'd look for calls to `gSmst->SmiHandlerRegister` or similar functions within the driver's ent ...
+ SMM drivers typically register an SMI handler using `gSmst->SmiHandlerRegister`, or the `Register` function of `EFI_SMM_SW_DISPATCH2_PROTOCOL` for software SMIs. We'd loo ...
~~~

**CENTRAL** The payload length misses the saved RBP, so it cannot reach the return address. With the buffer at RBP-0x80 and the return address at RBP+0x8, the distance is 0x88 (136) bytes. The post's 136-byte payload ends exactly at the return address and never touches it. Source: <https://github.com/hjl-tools/x86-psABI/blob/master/low-level-sys-info.tex>

~~~diff
- If we send `128 + 8` bytes, the first 128 fill `FixedBuffer`, and the next 8 bytes overwrite the return address.
+ If we send `128 + 8 + 8` bytes, the first 128 fill `FixedBuffer`, the next 8 overwrite the saved `RBP`, and the last 8 overwrite the return address.
~~~

**CENTRAL** Payload layout repeats the wrong offset. Follows from the post's own layout: return address at RBP+0x8, 8 bytes beyond the saved RBP. Source: <https://github.com/hjl-tools/x86-psABI/blob/master/low-level-sys-info.tex>

~~~diff
- [128 bytes of junk/NOPs] + [8 bytes: address of our SMM shellcode]
+ [128 bytes of junk/NOPs] + [8 bytes: saved RBP] + [8 bytes: address of our SMM shellcode]
~~~

**MODERATE** UEFITool has no 'extract' command line; UEFIExtract does that. UEFITool is a graphical program that takes only an image path. Extraction from a shell is the companion tool UEFIExtract. Source: <https://github.com/LongSoft/UEFITool/blob/new_engine/UEFIExtract/uefiextract_main.cpp>

~~~diff
- # Example UEFITool usage (conceptual)
- # UEFITool.exe firmware.bin extract SmmVulnDriver.efi SmmVulnDriver.efi
+ # UEFITool is a GUI. Its command-line companion, UEFIExtract, dumps every item
+ # into a firmware.bin.dump folder, where you can pick out the SMM driver
+ (1 more lines)
~~~

**MODERATE** SMM drivers register SMI handlers, not 'SMM Protocol handlers'. ACPI methods run in the OS's interpreter and cannot call SMM code directly; they raise a software SMI. Source: <https://github.com/tianocore/edk2/blob/master/MdePkg/Include/Protocol/SmmSwDispatch2.h>

~~~diff
- SMM drivers often register SMM Protocol handlers that are invoked when specific ACPI methods or SMI (System Management Interrupt) events occur.
+ SMM drivers register SMI (System Management Interrupt) handlers. An ACPI method reaches one by triggering a software SMI, typically by writing a value to the SMI command ...
~~~

**MODERATE** SMI handlers are not dispatched by ACPI method GUID. ACPI methods are identified by name, not GUID. Handlers are chosen by software SMI value or by the GUID given at registration. Source: <https://github.com/tianocore/edk2/blob/master/MdePkg/Include/Pi/PiMmCis.h>

~~~diff
- we'd trace its logic to see how it dispatches calls based on ACPI method GUIDs or specific ACPI opcodes.
+ we'd trace its logic to see how it dispatches calls: by the software SMI value written to the command port, or by the handler GUID passed to `SmiHandlerRegister`. The mat ...
~~~

**MODERATE** A method is found by its SMI value, not by a GUID. Same error as the previous step. Source: <https://github.com/tianocore/edk2/blob/master/MdePkg/Include/Protocol/SmmSwDispatch2.h>

~~~diff
- Our hypothetical `_VULN` method would likely have a unique GUID or a specific handler function.
+ Our hypothetical `_VULN` method would likely have its own software SMI value or a specific handler function.
~~~

**MODERATE** Handler signature does not match the SMI handler prototype. An SMI handler takes four arguments, starting with the dispatch handle. With three, every argument would be read from the wrong register when reversing the function. Source: <https://github.com/tianocore/edk2/blob/master/MdePkg/Include/Pi/PiMmCis.h>

~~~diff
- EFI_STATUS HandleVulnAcpiMethod(
-     IN EFI_SMM_SW_DISPATCH_CONTEXT *SwContext,
- (2 more lines)
+ EFI_STATUS EFIAPI HandleVulnAcpiMethod(
+     IN EFI_HANDLE DispatchHandle,
+ (3 more lines)
~~~

**MODERATE** SMBASELOCK is described as SMM write protection. Locking SMBASE is not a write protection for SMM. The write protection that SMM guards is the one on the BIOS flash region. _Medium confidence._ Source: <https://chipsec.github.io/modules/chipsec.modules.common.bios_wp.html>

~~~diff
-     *   Disable SMM write protection (SMBASELOCK).
+     *   Lift protections that only SMM code may change, such as BIOS flash write protection.
~~~

**MODERATE** SMM_CODE_ACCESS_CHK does not guard SMM code against modification. The code access check stops SMM from executing code outside SMRAM. It does not control writes to SMM code, and a locked bit cannot simply be switched off. Source: <https://chipsec.github.io/modules/chipsec.modules.common.smm_code_chk.html>

~~~diff
- The first step is often to disable `SMBASELOCK` and `SMM_CODE_ACCESS_CHK` to allow modification of SMM code.
+ Hardware checks can get in the way here. On Intel, `SMM_CODE_CHK_EN` makes the CPU raise a machine check when SMM tries to execute code outside the range protected by SMR ...
~~~

**COSMETIC** /dev/acpi_thermal is not a real device. Linux has no /dev/acpi_thermal. acpi_call is the known way to run an ACPI method from user space. Source: <https://github.com/mkottman/acpi_call>

~~~diff
- // We would typically interact with /dev/acpi_thermal or similar
+ // We would typically go through a kernel driver, or the out-of-tree acpi_call module (/proc/acpi/call)
~~~

**COSMETIC** C example uses offset 192, which contradicts the stack layout (fill). The text puts the return address 136 bytes from the buffer; the code used 192. Source: <https://github.com/hjl-tools/x86-psABI/blob/master/low-level-sys-info.tex>

~~~diff
-     memset(payload, 0x41, 192); // Fill with A's
+     memset(payload, 0x41, 136); // Fill with A's: 128-byte buffer + 8-byte saved RBP
~~~

**COSMETIC** C example uses offset 192, which contradicts the stack layout (address). Same as above. Source: <https://github.com/hjl-tools/x86-psABI/blob/master/low-level-sys-info.tex>

~~~diff
-     *(unsigned long long *)(payload + 192) = 0xDEADBEEFCAFED00D;
+     *(unsigned long long *)(payload + 136) = 0xDEADBEEFCAFED00D;
~~~

### Demystifying QUIC: Building a Secure, Low-Latency Proxy in Go

`2026-10-09-demystifying-quic-building-a-secure-low-latency-proxy-in-go`

**CENTRAL** Egress file uses time.Minute without importing time. MaxIdleTimeout is set with time.Minute but the file never imports time, so go build stops with 'undefined: time'. Fixed in 2 places; the first is shown. Source: <https://go.dev/ref/spec#Import_declarations>

~~~diff
+ 	"time"
~~~

**CENTRAL** quic.Connection no longer exists in quic-go. quic-go replaced the Connection interface with the Conn struct in v0.53.0 (June 2025). With any later version this is 'undefined: quic.Connection'. Source: <https://pkg.go.dev/github.com/quic-go/quic-go@v0.63.0#Conn>

~~~diff
- conn quic.Connection, targetTCPAddr string
+ conn *quic.Conn, targetTCPAddr string
~~~

**CENTRAL** quic.Stream is a struct and must be passed as a pointer. AcceptStream returns *quic.Stream since v0.53.0, so passing it to a quic.Stream parameter does not compile. Source: <https://pkg.go.dev/github.com/quic-go/quic-go@v0.63.0#Conn.AcceptStream>

~~~diff
- stream quic.Stream, targetTCPAddr string
+ stream *quic.Stream, targetTCPAddr string
~~~

**CENTRAL** Egress proxy cuts off responses when one side finishes sending. The handler returns as soon as either copy ends and then closes the TCP connection. A client that half-closes after its request (netcat, some RPC and database tools) loses the reply. TCP and QUIC both close each direction separately, and the post calls this proxy fully functional. Source: <https://pkg.go.dev/github.com/quic-go/quic-go@v0.63.0#Stream.Close>

~~~diff
- 	// Bidirectional pipe between QUIC Stream and TCP Connection
- 	// Wait for one side to close or fail
- (1 more lines)
+ 	// Bidirectional pipe between QUIC Stream and TCP Connection.
+ 	// Each direction passes on its own end-of-data, so a client that
+ (10 more lines)
~~~

**CENTRAL** Ingress proxy cuts off responses when one side finishes sending. Same early return as on the egress side. Source: <https://pkg.go.dev/github.com/quic-go/quic-go@v0.63.0#Stream.Close>

~~~diff
- 			<-errChan
+ 				stream.Close() // closes the send direction only
+ 				c.(*net.TCPConn).CloseWrite()
+ (7 more lines)
~~~

**CENTRAL** quic.Config window fields are invented names. quic.Config has no MaxInitial... fields, so the block does not compile. The real fields come in Initial and Max pairs, and the Max values cap the window. Source: <https://pkg.go.dev/github.com/quic-go/quic-go@v0.63.0#Config>

~~~diff
-     MaxInitialStreamReceiveWindow:     8 * 1024 * 1024,  // 8 MB
-     MaxInitialConnectionReceiveWindow: 16 * 1024 * 1024, // 16 MB
- (1 more lines)
+     InitialStreamReceiveWindow:     8 * 1024 * 1024,  // 8 MB
+     MaxStreamReceiveWindow:         8 * 1024 * 1024,  // Default is 6 MB
+ (3 more lines)
~~~

**MODERATE** QUIC connection IDs are 0 to 160 bits, not 64 to 128. QUIC version 1 allows any length from 0 to 20 bytes. Source: <https://www.rfc-editor.org/rfc/rfc9000.html#section-17.2>

~~~diff
- QUIC connections are identified by a 64-bit to 128-bit Connection ID, not
+ QUIC connections are identified by a Connection ID of up to 160 bits (20 bytes), not
~~~

**MODERATE** quic-go only uses GSO on Linux 5.0 and later. On 4.18 to 4.20 quic-go leaves GSO off, so a reader who targets 4.18 gets none of the CPU savings. Source: <https://github.com/quic-go/quic-go/blob/v0.63.0/sys_conn_helper_linux.go>

~~~diff
- Ensure your deployment targets kernel versions 4.18+ to leverage UDP GSO.
+ Linux gained UDP GSO in 4.18, but `quic-go` only turns it on from kernel 5.0, so target that or newer.
~~~

**COSMETIC** KeyEncipherment key usage does not apply to an ECDSA certificate. The post calls this the 'appropriate' key usage, but that bit is only for RSA keys. Source: <https://github.com/golang/go/blob/master/src/crypto/tls/generate_cert.go>

~~~diff
- KeyUsage:              x509.KeyUsageKeyEncipherment | x509.KeyUsageDigitalSignature,
+ KeyUsage:              x509.KeyUsageDigitalSignature,
~~~

### Debugging Multi-Cloud Kubernetes with Cilium and Kube-Slice

`2026-10-10-debugging-multi-cloud-kubernetes-with-cilium-and-kube-slice`

**CENTRAL** KubeSlice tunnels are OpenVPN by default, not WireGuard. OpenVPN is the default gateway type, and the 1.3 docs allow nothing else. A reader looking for WireGuard state on a default install finds none. Source: <https://github.com/kubeslice/kubeslice-controller/blob/master/apis/controller/v1alpha1/sliceconfig_types.go>

~~~diff
- creates a secure tunnel (typically WireGuard) between clusters
+ creates a secure tunnel (OpenVPN by default, WireGuard as an option in newer releases) between clusters
~~~

**CENTRAL** Wrong namespace and deployment names for KubeSlice pods. There is no kube-slice-system namespace and no kube-slice-controller or kube-slice-gateway deployment. Every command in this section returned nothing or NotFound. Source: <https://github.com/kubeslice/docs/blob/master/versioned_docs/version-1.3.0/troubleshooting/troubleshooting-guide.mdx>

~~~diff
- Check if the `kube-slice` controller and gateway pods are healthy in both clusters.
- # In both clusters
- (3 more lines)
+ The `kube-slice` operator and gateway pods run in each worker cluster, in the `kubeslice-system` namespace. The controller runs in the `kubeslice-controller` namespace of ...
+ # In both worker clusters
+ (5 more lines)
~~~

**CENTRAL** The NetworkSlice resource and its status fields don't exist. KubeSlice has no NetworkSlice kind, and no Status.Gateways or Status.Endpoints fields. kubectl answers that the server doesn't have that resource type. Source: <https://pkg.go.dev/github.com/kubeslice/worker-operator@v1.6.4/api/v1beta1>

~~~diff
- `kube-slice` uses a custom resource called `NetworkSlice` to define the network segments that are exposed between clusters.
- kubectl get networkslices -n kube-slice-system
- (2 more lines)
+ `kube-slice` uses custom resources called `Slice` and `SliceGateway` in each worker cluster to describe the slice and its tunnels, and `ServiceExport` and `ServiceImport` ...
+ kubectl get slice,slicegw -n kubeslice-system
+ (2 more lines)
~~~

**CENTRAL** Tunnel check assumes WireGuard and a deployment that doesn't exist. wg show has nothing to report on a default OpenVPN slice, and deployment/kube-slice-gateway doesn't exist. The operator already publishes tunnel state. Source: <https://pkg.go.dev/github.com/kubeslice/worker-operator@v1.6.4/api/v1beta1>

~~~diff
- ### 3. Check WireGuard Tunnel Status
- `kube-slice` gateways often use WireGuard for secure tunnels. You can inspect the WireGuard interface directly on the gateway pods.
- (8 more lines)
+ ### 3. Check the Gateway Tunnel Status
+ The operator records the state of each tunnel in the `SliceGateway` status, whichever VPN type the slice uses.
+ (7 more lines)
~~~

**CENTRAL** Wrong port: gateways use UDP NodePorts, not 51820. Opening UDP 51820 does nothing for KubeSlice, so the tunnel stays down after the reader follows the fix. Source: <https://github.com/kubeslice/docs/blob/master/versioned_docs/version-1.3.0/get-started/prerequisites/prerequisites-cluster-networking.mdx>

~~~diff
- If handshakes are not happening, check:
- *   **Firewall rules:** Is the WireGuard port (default 51820 UDP) open between the gateway nodes' public IPs in both AWS and GCP? This is a common multi-cloud misconfigur ...
- (1 more lines)
+ If the tunnel is not up, check:
+ *   **Firewall rules:** Gateways are exposed as a `NodePort` service over UDP by default. Are those UDP ports open between the gateway nodes' public IPs in both AWS and G ...
+ (1 more lines)
~~~

**CENTRAL** Route inspection uses invented names and the wrong subnet. The slice has its own overlay subnet. A reader looking for the remote pod CIDR via wg0 would conclude that a healthy gateway is broken. Source: <https://github.com/kubeslice/gateway-sidecar/blob/master/pkg/sidecar/sidecarpb/gw_sidecar.go>

~~~diff
- ### 4. Route Table Inspection on Gateway Nodes
- `kube-slice` modifies the routing tables on the gateway nodes to direct inter-cluster traffic through the WireGuard tunnels.
- (5 more lines)
+ ### 4. Route Table Inspection on Gateway Pods
+ `kube-slice` adds routes inside the gateway pods to direct inter-cluster traffic through the tunnels.
+ (6 more lines)
~~~

**CENTRAL** Cilium does not carry KubeSlice's slice traffic inside the pods. KubeSlice inserts its own interface and routes into the pod, so Cilium's per-pod view and policies on the regular interface don't describe that traffic. _Medium confidence._ Source: <https://github.com/kubeslice/docs/blob/master/versioned_docs/version-1.3.0/overview/components.mdx>

~~~diff
- Cilium, with its eBPF magic, handles the actual packet forwarding and policy enforcement within and across clusters (when integrated with `kube-slice`).
+ Cilium, with its eBPF magic, handles packet forwarding and policy enforcement on the regular network of each cluster. Slice traffic is separate: `kube-slice` uses Network ...
~~~

**CENTRAL** cilium monitor is an agent command and filters by endpoint ID. The cilium CLI on a workstation has no monitor command, and --related-to takes a numeric endpoint ID, so 'pod:frontend-app' is rejected. Source: <https://github.com/cilium/cilium/blob/main/Documentation/cmdref/cilium-dbg_monitor.md>

~~~diff
- The `cilium monitor` command gives you a real-time view of packets being processed by Cilium's eBPF programs.
- # In cluster-aws, from a node where frontend-app is running
- (1 more lines)
+ The `cilium-dbg monitor` command (called `cilium monitor` before Cilium 1.15) gives you a real-time view of packets being processed by Cilium's eBPF programs. It runs ins ...
+ # In cluster-aws, find the Cilium agent pod on the node where frontend-app is running
+ (4 more lines)
~~~

**CENTRAL** --type all is not a valid monitor type. The monitor accepts a fixed set of types and 'all' is not one, so the command stops with 'Unknown type'. Source: <https://github.com/cilium/cilium/blob/main/Documentation/cmdref/cilium-dbg_monitor.md>

~~~diff
- You can also monitor all traffic:
- # In cluster-aws, from a node where frontend-app is running
- (2 more lines)
+ You can also trace forwarded packets:
+ # In cluster-aws, on the same Cilium agent pod
+ (2 more lines)
~~~

**CENTRAL** cilium endpoint list runs in the agent, for one node only. The cilium CLI has no endpoint command. The list comes from the agent on the pod's own node. Source: <https://github.com/cilium/cilium/blob/main/Documentation/operations/troubleshooting.rst>

~~~diff
- # In cluster-aws
- cilium endpoint list | grep frontend-app
- (3 more lines)
+ # In cluster-aws, on the Cilium agent pod of frontend-app's node
+ kubectl -n kube-system exec <cilium-pod> -- cilium-dbg endpoint list | grep frontend-app
+ (3 more lines)
~~~

**CENTRAL** The example policy matches nothing and would block other traffic. The policy's fromEndpoints rule only matches pods in the default namespace, where no gateway runs, and no kube-slice-gateway service account exists (the real ones are vpn-gateway-server and vpn-gateway-client). Applying it would put backend-api into default deny and cut off its normal in-cluster clients. Source: <https://github.com/cilium/cilium/blob/main/Documentation/security/policy/kubernetes.rst>

~~~diff
- # In cluster-gcp, check policies affecting backend-api
- Ensure there's a policy allowing incoming connections from the `frontend-app`'s namespace/label or, more generically, from the `kube-slice` ingress. When using `kube-slic ...
- (21 more lines)
+ # In cluster-gcp, check policies affecting backend-api and the gateway pods
+ kubectl get cnp -n kubeslice-system
+ (5 more lines)
~~~

**CENTRAL** The command is 'cilium sysdump', not cilium-sysdump. It is a subcommand of the cilium CLI. The hyphenated name gives 'command not found'. Source: <https://github.com/cilium/cilium/blob/main/Documentation/operations/troubleshooting.rst>

~~~diff
- ### 5. `cilium-sysdump` for Comprehensive Data
- When you're truly stumped, `cilium-sysdump` is your best friend. It collects a vast amount of diagnostic information from your Cilium agents and Kubernetes environment.
- (1 more lines)
+ ### 5. `cilium sysdump` for Comprehensive Data
+ When you're truly stumped, `cilium sysdump` is your best friend. It collects a vast amount of diagnostic information from your Cilium agents and Kubernetes environment.
+ (1 more lines)
~~~

**MODERATE** KubeSlice service names end in svc.slice.local. clusterset.local is the Kubernetes multi-cluster services domain. KubeSlice publishes exported services under slice.local. Source: <https://github.com/kubeslice/worker-operator/blob/master/controllers/serviceexport/reconciler.go>

~~~diff
- backend-api.default.svc.clusterset.local
+ backend-api.default.svc.slice.local
~~~

**MODERATE** cilium connectivity test does not test the slice. Without its --multi-cluster option (made for Cilium's own Cluster Mesh) the test runs in one cluster. Source: <https://github.com/cilium/cilium/blob/main/cilium-cli/cli/connectivity.go>

~~~diff
- Pay close attention to any failures, especially those related to cross-node or cross-cluster communication.
+ ... ion to any failures, especially those related to cross-node communication. The test covers the cluster in your current context, not the slice between the two.
~~~

**MODERATE** Conclusion repeats the WireGuard assumption. KubeSlice uses OpenVPN by default. Source: <https://github.com/kubeslice/kubeslice-controller/blob/master/apis/controller/v1alpha1/sliceconfig_types.go>

~~~diff
- verifying WireGuard tunnels,
+ verifying the gateway tunnels,
~~~

**COSMETIC** 'Host unreachable' is not a Cilium drop reason. Drop reasons come from a fixed list; the second one is not on it. Source: <https://github.com/cilium/cilium/blob/main/pkg/monitor/api/drop.go>

~~~diff
- *   `Invalid source IP`: Could mean an IP address spoofing or routing issue.
- *   `Host unreachable`: Suggests a routing problem at a lower level.
+ *   `Invalid source ip`: Could mean an IP address spoofing or routing issue.
+ *   `Stale or unroutable IP`: Suggests that Cilium has no valid destination for that address.
~~~

**COSMETIC** Mention of cilium monitor in the policy step. Same command name. Source: <https://github.com/cilium/cilium/blob/main/Documentation/cmdref/cilium-dbg_monitor.md>

~~~diff
- If `cilium monitor` shows `Policy denied`,
+ If `cilium-dbg monitor` shows `Policy denied`,
~~~

### Demystifying epoll: Building High-Performance, Secure Network Proxies in C

`2026-10-12-demystifying-epoll-building-high-performance-secure-network-proxies-in-c`

**CENTRAL** Echo proxy does not compile: fcntl.h is missing. fcntl(), F_GETFL, F_SETFL and O_NONBLOCK come from &lt;fcntl.h>. gcc stops with 'F_SETFL undeclared'. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/fcntl.2>

~~~diff
+ #include <fcntl.h>
~~~

**CENTRAL** Echo proxy does not compile: current_sock is out of scope at the close label. current_sock was declared inside the else block but used after it under close_client_socket, so gcc reports it as undeclared. Declared at the top of the loop, the program compiles and echoes data in a local test. Source: <https://www.gnu.org/software/c-intro-and-ref/manual/html_node/Scope.html>

~~~diff
+             int current_sock = events[i].data.fd;
~~~

**CENTRAL** Remove the inner current_sock declaration (goes with the scope fix). Second half of the scope fix: the inner declaration would shadow the new one. Source: <https://www.gnu.org/software/c-intro-and-ref/manual/html_node/Scope.html>

~~~diff
-                 int current_sock = events[i].data.fd;
~~~

**CENTRAL** Edge-triggered is called the epoll default; level-triggered is the default. epoll is level-triggered unless EPOLLET is set. A reader who leaves the flag out expecting edge-triggered behaviour gets different semantics. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/epoll_ctl.2>

~~~diff
- This is the default and generally preferred mode for high-performance `epoll` usage. It means
+ This is an opt-in mode often used for high-performance `epoll` code; without the flag, `epoll` is level-triggered. It means
~~~

**MODERATE** A client that disconnects can kill the whole proxy through SIGPIPE. write() to a socket whose peer has gone raises SIGPIPE, whose default action ends the process, so the perror("write") branch never runs and one client can stop the server. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/send.2>

~~~diff
- ssize_t res = write(current_sock, buffer + bytes_written, bytes_read - bytes_written);
+ // MSG_NOSIGNAL: a closed peer returns EPIPE instead of killing us with SIGPIPE
+                             ssize_t res = send(current_sock, buffer + bytes_written, bytes_read - bytes_written, MSG_NOSIGNAL);
~~~

**MODERATE** Bytes left over when write hits EAGAIN are lost, not retried later. The comment implies the write resumes on EPOLLOUT. The remainder sits only in the shared stack buffer, and the EPOLLOUT branch just clears the flag, so the client silently loses data. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/epoll.7>

~~~diff
- goto next_event_loop_iter; // Re-evaluate this socket later
+ goto next_event_loop_iter; // Unsent bytes are dropped here; a real proxy must buffer them
~~~

### Building High-Performance, Secure RPC with Rust, Tokio, and Prost

`2026-10-13-building-high-performance-secure-rpc-with-rust-tokio-and-prost`

**CENTRAL** EnvFilter needs the env-filter feature, and futures is missing from Cargo.toml. main.rs uses tracing_subscriber::EnvFilter, which is behind a feature that is off by default, and the server and client import futures, which was never declared. The build fails on both. Source: <https://static.crates.io/crates/tracing-subscriber/tracing-subscriber-0.3.19.crate>

~~~diff
- tracing-subscriber = "0.3"
+ tracing-subscriber = { version = "0.3", features = ["env-filter"] }
+ futures = "0.3"
~~~

**CENTRAL** prost-build does not generate service traits, and it needs protoc installed. With plain compile_protos the services in the .proto file are ignored, so the Greeter trait and GreeterClient used later never exist. Without protoc the build script fails. Source: <https://static.crates.io/crates/prost-build/prost-build-0.12.6.crate>

~~~diff
- Running `cargo build` will now generate `greeter.rs` (or similar) in your `target` directory, containing the Rust structs and service traits.
+ Running `cargo build` will now generate `greeter.rs` in your `target` directory, containing the Rust structs for the messages. This needs the `protoc` compiler on your `P ...
~~~

**CENTRAL** The generated certificate is X.509 v1 with no SAN, so rustls refuses it. Run on OpenSSL 3.0 the original command produces a version 1 certificate with no extensions. rustls's verifier accepts only v3 end-entity certificates and matches names against subjectAltName, never the CN, so the handshake fails. The new command was run and yields v3 with the SAN. Source: <https://static.crates.io/crates/rustls-webpki/rustls-webpki-0.101.7.crate>

~~~diff
- openssl x509 -req -days 365 -in server.csr -signkey server.key -out server.crt
+ openssl x509 -req -days 365 -in server.csr -signkey server.key -out server.crt \
+     -extfile <(printf "basicConstraints=critical,CA:FALSE\nsubjectAltName=DNS:localhost\n")
~~~

**CENTRAL** RootCertStore::add_pem_file does not exist in rustls 0.21. rustls 0.21's RootCertStore has add(), add_trust_anchors() and add_parsable_certificates(), but no add_pem_file(). The client code does not compile. Source: <https://static.crates.io/crates/rustls/rustls-0.21.12.crate>

~~~diff
-     root_store.add_pem_file(&mut BufReader::new(File::open(ca_cert_path).unwrap()))
-         .unwrap();
+     for cert in load_certs(ca_cert_path) {
+         root_store.add(&cert).unwrap();
+ (1 more lines)
~~~

**CENTRAL** ClientConfig builder method is with_no_client_auth, not no_client_auth. no_client_auth() does not exist on the rustls 0.21 builder, so the client config does not compile. Source: <https://static.crates.io/crates/rustls/rustls-0.21.12.crate>

~~~diff
-         .no_client_auth(); // No client cert for now
+         .with_no_client_auth(); // No client cert for now
~~~

**CENTRAL** ProstCodec can only send the type it receives, so request and response cannot mix. The server decodes HelloRequest and sends HelloResponse on the same Framed, but the codec implemented Encoder only for its own T. Framed's Sink needs U: Encoder&lt;I> for the item being sent, so neither framed.send() call compiles. Source: <https://static.crates.io/crates/tokio-util/tokio-util-0.7.13.crate>

~~~diff
- impl<T: Message> Encoder<T> for ProstCodec<T> {
-     fn encode(&mut self, item: T, dst
+ // Encodes any prost message, so one side can receive T and send a different type
+ impl<T, M: Message> Encoder<M> for ProstCodec<T> {
+ (1 more lines)
~~~

**CENTRAL** Prose says the server uses a service trait generated by prost-build. prost-build generates no service trait without a ServiceGenerator. Source: <https://static.crates.io/crates/prost-build/prost-build-0.12.6.crate>

~~~diff
- We'll use the `greeter` service trait generated by `prost-build`.
+ We'll use the message types generated by `prost-build` and write the service methods ourselves.
~~~

**CENTRAL** Server imports a greeter_server module that prost-build never creates. greeter_server is tonic-build output. This project only runs prost-build, so the import fails. Source: <https://static.crates.io/crates/prost-build/prost-build-0.12.6.crate>

~~~diff
- use crate::proto::greeter::{greeter_server::Greeter, HelloRequest, HelloResponse};
- use crate::tls::{create_server_tls_config};
+ use crate::proto::greeter::{HelloRequest, HelloResponse};
+ use crate::tls::create_server_tls_config;
~~~

**CENTRAL** Server futures import for the corrected stream method. The corrected say_hello_stream returns a futures Stream instead of naming tokio_stream, which is not a dependency. The Arc import was unused. Source: <https://static.crates.io/crates/futures/futures-0.3.31.crate>

~~~diff
- use futures::{SinkExt, StreamExt};
- use std::sync::Arc;
+ use futures::{stream, SinkExt, Stream, StreamExt};
~~~

**CENTRAL** Server depends on tonic and tokio_stream, which are not dependencies, and misuses iter. The block implements a trait that is never generated, uses tonic and tokio_stream without declaring them, and names tokio_stream::iter, a function, as a type. It cannot compile. The replacement was type-checked against stand-in crates carrying the real signatures. Source: <https://static.crates.io/crates/prost-build/prost-build-0.12.6.crate>

~~~diff
- // Generated service trait and structs
- pub mod proto {
- (8 more lines)
+ impl MyGreeterService {
+     // Not wired up below: streaming needs the dispatch logic described in the note
+ (3 more lines)
~~~

**CENTRAL** Client imports a GreeterClient that is never generated and misses HelloResponse. greeter_client is tonic-build output and does not exist here, while HelloResponse, which the client uses, was not imported. Source: <https://static.crates.io/crates/prost-build/prost-build-0.12.6.crate>

~~~diff
- use crate::proto::greeter::{greeter_client::GreeterClient, HelloRequest};
+ use crate::proto::greeter::{HelloRequest, HelloResponse};
~~~

**CENTRAL** Client re-exports a proto module that main.rs already declares. The generated module now lives once in main.rs as crate::proto, so the re-export points at a module that is no longer there. Source: <https://static.crates.io/crates/prost-build/prost-build-0.12.6.crate>

~~~diff
- use std::sync::Arc;
- // Re-export proto module for client
- (1 more lines)
~~~

**CENTRAL** rustls matches the subjectAltName, not the CN. rustls's certificate verifier never looks at the common name, so a certificate with only a matching CN is rejected. Source: <https://static.crates.io/crates/rustls-webpki/rustls-webpki-0.101.7.crate>

~~~diff
- // Must match the CN in server.crt
+ // Must match a subjectAltName in server.crt
~~~

**CENTRAL** mod proto; points at a file that does not exist. prost-build writes greeter.rs to OUT_DIR, not src/, so `mod proto;` fails with a missing file. The include also gives the crate::proto::greeter path that the server and client import. Source: <https://static.crates.io/crates/prost-build/prost-build-0.12.6.crate>

~~~diff
- mod proto; // The generated module from build.rs
+ // The generated code from build.rs lands in OUT_DIR, so include it here
+ mod proto {
+ (4 more lines)
~~~

**COSMETIC** TLS crates must go under [dependencies], not after [build-dependencies]. The earlier Cargo.toml ends in [build-dependencies]. Appending these lines there makes the crates unavailable to the server and client. Source: <https://raw.githubusercontent.com/rust-lang/cargo/rust-1.80.0/src/doc/src/reference/specifying-dependencies.md>

~~~diff
- # Cargo.toml (additions)
+ # Cargo.toml (additions under [dependencies])
~~~

**COSMETIC** tonic no longer has OpenSSL built in. tonic's built-in TLS features pull in tokio-rustls only; there is no OpenSSL option. Source: <https://static.crates.io/crates/tonic/tonic-0.12.3.crate>

~~~diff
- (which uses Protobuf, Tokio, and Rustls/OpenSSL under the hood)
+ (which uses Protobuf, Tokio, and Rustls under the hood)
~~~

### Crafting a Custom x86-64 Operating System for Bare-Metal Security

`2026-10-15-crafting-a-custom-x86-64-operating-system-for-bare-metal-security`

**CENTRAL** Kernel is loaded at 0x1000, not 0x10000, because ES is still zero. The code set ES to 0 and BX to 0x1000, which is physical address 0x1000. The kernel is linked to run at 0x10000, so the jump would land in empty memory. Source: <https://www.cs.utexas.edu/~lorenzo/corsi/cs372h/07S/reading/i386/s14_01.htm>

~~~diff
-     mov bx, 0x1000  ; ES:BX -> buffer address (0x1000:0)
+     mov bx, 0x1000
+     mov es, bx
+ (1 more lines)
~~~

**CENTRAL** CODE_SEG is computed from the start of the file, giving a bad selector. In NASM $$ is the start of the section, so the value was the GDT's file offset plus 8. Assembled with NASM, the far jump used selector 0x55 instead of 0x08, which faults and resets the machine. The fix assembles to 0x08. Source: <https://nasm.us/doc/nasm03.html>

~~~diff
- CODE_SEG equ gdt_start - $$ + 8
+ CODE_SEG equ $ - gdt_start
~~~

**CENTRAL** DATA_SEG is computed from the start of the file, giving a bad selector. Same error as CODE_SEG: NASM produced 0x5D instead of 0x10. The fix assembles to 0x10. Source: <https://nasm.us/doc/nasm03.html>

~~~diff
- DATA_SEG equ gdt_start - $$ + 16
+ DATA_SEG equ $ - gdt_start
~~~

**CENTRAL** Kernel needs its own function section so kernel_main can be placed first. A raw binary has no entry point record, so the first byte at 0x10000 is what runs. As linked, that is print_char, not kernel_main (confirmed with nm). _Medium confidence._ Source: <https://sourceware.org/binutils/docs/ld/Options.html>

~~~diff
- x86_64-elf-gcc -c kernel.c -o kernel.o -std=gnu99 -ffreestanding -O2 -Wall -Wextra
+ x86_64-elf-gcc -c kernel.c -o kernel.o -std=gnu99 -ffreestanding -O2 -Wall -Wextra -ffunction-sections
~~~

**CENTRAL** ld writes an ELF file here, not the flat binary the bootloader expects. Naming the output .bin does not change its format. The bootloader copies the file to 0x10000 and jumps there, so it would execute the ELF header. Source: <https://sourceware.org/binutils/docs/ld/Options.html>

~~~diff
- x86_64-elf-ld -T linker.ld -o kernel.bin kernel.o
+ # --oformat binary writes raw code; without it, kernel.bin is an ELF file
+ x86_64-elf-ld -T linker.ld --oformat binary -o kernel.bin kernel.o
~~~

**CENTRAL** Linker script leaves print_char at the kernel entry address. ENTRY() has no effect in a flat binary. Linked and checked with nm: kernel_main now sits at 0x10000 instead of 0x10060. _Medium confidence._ Source: <https://sourceware.org/binutils/docs/ld/Options.html>

~~~diff
-     .text 0x10000 : { *(.text) }
+     .text 0x10000 : { *(.text.kernel_main) *(.text .text.*) } /* kernel_main must come first */
~~~

**MODERATE** The real mode to long mode transition is only needed on legacy BIOS boot. UEFI firmware on x64 already runs in long mode and starts the loader there, so the transition below applies only to legacy BIOS boot. Source: <https://uefi.org/specs/UEFI/2.11/02_Overview.html>

~~~diff
- Our first task is to transition to 64-bit long mode, where the real work can begin.
+ On a legacy BIOS boot, our first task is to transition to 64-bit long mode, where the real work can begin.
~~~

**MODERATE** UEFI does not load a 512-byte boot sector to 0x7c00. UEFI loads a PE32+ image from a file system, not a raw sector. On a UEFI-only machine this bootloader never runs. Source: <https://uefi.org/specs/UEFI/2.11/02_Overview.html>

~~~diff
- The BIOS (or UEFI) loads the first 512 bytes of our boot sector into memory address `0x7c00`. This is where our bootloader lives.
+ The BIOS loads the 512-byte boot sector into memory address `0x7c00`. This is where our bootloader lives. UEFI works differently: it loads a PE32+ executable from the EFI ...
~~~

**MODERATE** The 11001111b flags are for 32-bit code, not long mode. 0xCF sets the granularity and 32-bit bits and leaves the long mode bit clear. A 64-bit code segment needs 0xAF and its own descriptor. Source: <https://raw.githubusercontent.com/torvalds/linux/master/arch/x86/include/asm/desc_defs.h>

~~~diff
- (4K granularity, 32-bit, long mode)
+ (4K granularity, 32-bit; long mode bit clear)
~~~

**MODERATE** Bootloader does not assemble as shown: two labels are never defined. NASM stops with "symbol not defined" for both names. Checked by assembling the block. _Medium confidence._ Source: <https://nasm.us/doc/nasm03.html>

~~~diff
- This snippet is highly simplified. A real bootloader would
+ This snippet is highly simplified, and it won't assemble until you write the `error_disk_read` and `enable_long_mode_and_jump_to_kernel` routines it refers to. A real boo ...
~~~

### Demystifying Userfaultfd for Secure Container Paging

`2026-10-16-demystifying-userfaultfd-for-secure-container-paging`

**CENTRAL** There is no userfaultfd() wrapper in glibc; the includes are wrong too. The call has to go through syscall(), and the later steps need ioctl, mmap and string headers. eventfd is not used. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/userfaultfd.2>

~~~diff
-     #include <sys/eventfd.h>
-     #include <poll.h>
+     #include <poll.h>
+     #include <stdio.h>
+ (6 more lines)
~~~

**CENTRAL** userfaultfd setup skips the mandatory UFFDIO_API handshake. Without UFFDIO_API, UFFDIO_REGISTER fails with EINVAL, so the post's sequence can never work. Since vm.unprivileged_userfaultfd defaults to 0, a plain call is also refused to unprivileged users unless it passes UFFD_USER_MODE_ONLY. A descriptor opened without O_NONBLOCK makes poll() return POLLERR forever; that was seen when the code was run. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/userfaultfd.2>

~~~diff
-     int uffd = userfaultfd(O_CLOEXEC);
+     // O_NONBLOCK is required for poll(); UFFD_USER_MODE_ONLY lets an
+     // unprivileged process create the descriptor
+ (7 more lines)
~~~

**CENTRAL** struct uffdio_register_copy does not exist. The kernel header defines struct uffdio_register. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/userfaultfd.h>

~~~diff
- struct uffdio_register_copy uffdio_reg;
+ struct uffdio_register uffdio_reg;
~~~

**CENTRAL** UFFDIO_REGISTER_MODE_MISS should be UFFDIO_REGISTER_MODE_MISSING (code). The constant without -ING is not defined, so the code does not compile. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/userfaultfd.h>

~~~diff
- uffdio_reg.mode = UFFDIO_REGISTER_MODE_MISS;
+ uffdio_reg.mode = UFFDIO_REGISTER_MODE_MISSING;
~~~

**CENTRAL** UFFDIO_REGISTER_MODE_MISS should be UFFDIO_REGISTER_MODE_MISSING. Same wrong constant name in the explanation. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/userfaultfd.h>

~~~diff
- `UFFDIO_REGISTER_MODE_MISS` tells
+ `UFFDIO_REGISTER_MODE_MISSING` tells
~~~

**CENTRAL** struct userfaultfd_event does not exist; reads return struct uffd_msg. The structure read from the descriptor is struct uffd_msg. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/userfaultfd.h>

~~~diff
-             struct userfaultfd_event event;
-             ssize_t n = read(uffd, &event, sizeof(event));
- (1 more lines)
+             struct uffd_msg msg;
+             ssize_t n = read(uffd, &msg, sizeof(msg));
+ (1 more lines)
~~~

**CENTRAL** USERFAULTFD_EVENT_PAGE_FAULT should be UFFD_EVENT_PAGEFAULT. The event constant was invented, and the handler needs the descriptor it was never given. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/userfaultfd.2>

~~~diff
-             if (event.event == USERFAULTFD_EVENT_PAGE_FAULT) {
-                 handle_page_fault(&event);
+             if (msg.event == UFFD_EVENT_PAGEFAULT) {
+                 handle_page_fault(uffd, &msg);
~~~

**CENTRAL** Step 4 text names an invented event structure and field. The fault address is in the arg union of struct uffd_msg. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/userfaultfd.h>

~~~diff
- you receive a `userfaultfd_event` structure, which contains information about the fault, including the address where it occurred (`event.pagefault.address`).
+ you receive a `uffd_msg` structure, which contains information about the fault, including the address where it occurred (`msg.arg.pagefault.address`).
~~~

**CENTRAL** Fault handler fills uffdio_copy fields that do not exist. src is a plain 64-bit address, not a structure with tree, flags or kernel_pages, and the original never set it to the page data. The corrected sequence was compiled and run: the faulting thread read 0x42. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/userfaultfd.h>

~~~diff
-     void handle_page_fault(struct userfaultfd_event *event) {
-         struct uffdio_copy uffdio_copy;
- (20 more lines)
+     void handle_page_fault(int uffd, struct uffd_msg *msg) {
+         // in a page-aligned buffer owned by the handler
+ (12 more lines)
~~~

**CENTRAL** Helper function is built on invented src.memfd fields and SOURCE_MODE constants. UFFDIO_COPY has no memfd source, no src.offset and no UFFDIO_SOURCE_MODE_* constants. It copies from an ordinary user-space address, which the corrected handler now does directly, so the helper and its long comments are removed. Source: <https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/userfaultfd.h>

~~~diff
-     // Helper function to perform UFFDIO_COPY from a user-provided buffer
-     int uffdio_copy_from_user(int uffd, struct uffdio_copy *uffdio_copy, void *src_data) {
- (80 more lines)
~~~

**MODERATE** userfaultfd is credited with preventing unauthorized memory access. Missing-page mode reports the first touch of an unpopulated page. Once the page is supplied, nothing further is reported or blocked, so it cannot police access. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/userfaultfd.2>

~~~diff
- unless absolutely necessary, or even detect and prevent unauthorized memory access attempts.
+ unless absolutely necessary. It isn't an access check, though: in missing-page mode the handler is notified only when a page isn't there yet, and later reads and writes t ...
~~~

**MODERATE** Docker's default seccomp profile blocks userfaultfd inside containers. A reader following this in a default Docker container gets EPERM. The syscall is blocked on purpose, so the post should say what allowing it costs. Source: <https://raw.githubusercontent.com/docker/docs/main/content/manuals/engine/security/seccomp.md>

~~~diff
- However, you can leverage it within user-space applications running *inside* containers to manage their own memory more effectively.
+ You can also leverage it within user-space applications running *inside* containers to manage their own memory more effectively, but Docker's default seccomp profile bloc ...
~~~

### Building a Secure and Performant TLS Proxy in Rust with Tokio Rustls and Hyper

`2026-10-17-building-a-secure-and-performant-tls-proxy-in-rust-with-tokio-rustls-and-hyper`

**CENTRAL** Proxy advertises HTTP/2 but only serves HTTP/1.1 (overview). The post advertises h2 in ALPN but serves connections with hyper's HTTP/1-only server builder. Any client that picks h2 (browsers, curl) sends the HTTP/2 preface and hyper rejects it, so the proxy fails for most clients. Fixed in 5 places; the first is shown. Source: <https://static.crates.io/crates/hyper/hyper-1.13.1.crate#src/error.rs>

~~~diff
- to parse HTTP/1.1 or HTTP/2 requests.
+ to parse HTTP/1.1 requests.
~~~

**CENTRAL** ring feature is not enabled in Cargo.toml, so the code cannot compile. The code uses rustls::crypto::ring, a module that only exists with the `ring` feature. tokio-rustls 0.26 enables aws_lc_rs by default instead. Source: <https://static.crates.io/crates/tokio-rustls/tokio-rustls-0.26.6.crate#Cargo.toml>

~~~diff
- tokio-rustls = "0.26"
+ tokio-rustls = { version = "0.26", default-features = false, features = ["logging", "ring", "tls12"] }
~~~

**CENTRAL** ALL_CIPHER_SUITES is not exported at the rustls root. In rustls 0.23 the list lives in each provider module (crypto::ring, crypto::aws_lc_rs), so the import fails to compile. Source: <https://static.crates.io/crates/rustls/rustls-0.23.42.crate#src/crypto/ring/mod.rs>

~~~diff
- use tokio_rustls::rustls::ALL_CIPHER_SUITES;
+ use tokio_rustls::rustls::crypto::{ring, CryptoProvider};
~~~

**CENTRAL** Cipher suite list is built but never applied to the config. `cipher_suites` was an unused variable, so editing it would have changed nothing, and the bare `rustls::` path is not a dependency in the manifest. Suites are set on the CryptoProvider. Source: <https://static.crates.io/crates/rustls/rustls-0.23.42.crate#src/crypto/ring/mod.rs>

~~~diff
-     // Select modern, secure cipher suites (TLS 1.2 & TLS 1.3)
-     let cipher_suites = ALL_CIPHER_SUITES
- (8 more lines)
+     // Select modern, secure cipher suites (TLS 1.2 & TLS 1.3). Everything in this list
+     // is AEAD with forward secrecy; trim it here if your policy is stricter.
+ (5 more lines)
~~~

**MODERATE** Forwarding path is not zero-copy (intro). The proxy decrypts TLS in user space and copies plaintext between buffers. Nothing in it forwards sockets without copying. Source: <https://static.crates.io/crates/tokio-rustls/tokio-rustls-0.26.6.crate#src/common/mod.rs>

~~~diff
- strict TLS 1.3/1.2 configurations, zero-copy socket forwarding, memory-efficient streaming, and robust error handling.
+ strict TLS 1.3/1.2 configurations, memory-efficient streaming, and robust error handling.
~~~

**MODERATE** rustls defaults to aws-lc-rs, not ring. Since 0.23 the default provider is aws-lc-rs. ring is an optional feature. Source: <https://static.crates.io/crates/rustls/rustls-0.23.42.crate#README.md>

~~~diff
- it's written in safe Rust, relies on `ring` for cryptography, and explicitly excludes
+ it's written in safe Rust, delegates cryptography to a pluggable provider (`aws-lc-rs` by default; we opt in to `ring` below), and explicitly excludes
~~~

**MODERATE** Comment says require_ems disables session tickets. require_ems only demands the TLS 1.2 Extended Master Secret. It has nothing to do with tickets, and rustls already ships with the self-encrypted ticketer off. Source: <https://static.crates.io/crates/rustls/rustls-0.23.42.crate#src/server/builder.rs>

~~~diff
-     // Disable session tickets if key rotation isn't configured, favoring session IDs
+     // rustls leaves `config.ticketer` disabled by default and keeps resumption state in memory
~~~

**MODERATE** Streaming is not a zero-copy architecture (takeaways). Streaming avoids holding whole bodies in memory, but each chunk is still copied through user space to be decrypted. Source: <https://static.crates.io/crates/tokio-rustls/tokio-rustls-0.26.6.crate#src/common/mod.rs>

~~~diff
- 3. **Zero-Copy Architecture**: Using
+ 3. **Streaming Architecture**: Using
~~~

### Deep Dive: Crafting a Custom Memory Safe Interpreter in Rust for Secure Scripting Environments

`2026-10-18-deep-dive-crafting-a-custom-memory-safe-interpreter-in-rust-for-secure-scripting-environments`

**CENTRAL** ast.rs is missing its imports. The files use types they never import, so rustc stops with E0425 (cannot find type in this scope). Confirmed by compiling the post's code with its omitted helpers stubbed. Fixed in 4 places; the first is shown. Source: <https://doc.rust-lang.org/error_codes/E0425.html>

~~~diff
+ use crate::lexer::Token;
+ use crate::value::Value;
~~~

**CENTRAL** If branch does not compile (E0502 borrow error). `self.is_truthy(&self.evaluate(..)?)` borrows self immutably and then mutably in one call, which the borrow checker rejects. Confirmed with rustc 1.100.1; the replacement compiles. Source: <https://doc.rust-lang.org/error_codes/E0502.html>

~~~diff
-                 if self.is_truthy(&self.evaluate(condition)?) {
+                 let test = self.evaluate(condition)?;
+                 if self.is_truthy(&test) {
~~~

**CENTRAL** While loop does not compile (E0502 and E0382). Same borrow error, and `condition` is moved on the first pass so the second iteration is a use after move. Confirmed with rustc 1.100.1; the replacement compiles. Source: <https://doc.rust-lang.org/error_codes/E0382.html>

~~~diff
-                 while self.is_truthy(&self.evaluate(condition)?) {
+                 loop {
+                     let test = self.evaluate(condition.clone())?; // Clone for repeated evaluation
+ (3 more lines)
~~~

**COSMETIC** RefCell checks are done at runtime, not by the borrow checker. The compile-time borrow checker does not police RefCell. A violation is a runtime panic, which matters for an embedded interpreter. Source: <https://raw.githubusercontent.com/rust-lang/rust/master/library/core/src/cell.rs>

~~~diff
- Rust's borrow checker ensures that `RefCell` enforces borrowing rules at runtime (no multiple mutable borrows, no mutable/immutable conflicts).
+ `RefCell` enforces Rust's borrowing rules at runtime rather than at compile time (no multiple mutable borrows, no mutable/immutable conflicts), and panics if code breaks ...
~~~

### Unmasking Intermittent Network Glitches in Kubernetes Pods with tcpdump and Wireshark

`2026-10-21-unmasking-intermittent-network-glitches-in-kubernetes-pods-with-tcpdump-and-wireshark`

**CENTRAL** Sidecar image alpine/tcpdump does not exist. Docker Hub has no alpine/tcpdump repository (the `alpine` account lists 65 repositories and this is not one), so the pod sits in ImagePullBackOff. nicolaka/netshoot v0.16 exists, was current on the post date, and installs tcpdump on Alpine with a shell and tar. Fixed in 3 places; the first is shown. Source: <https://hub.docker.com/v2/repositories/alpine/tcpdump/>

~~~diff
- image: docker.io/alpine/tcpdump:latest # Use a lightweight tcpdump image
+ image: docker.io/nicolaka/netshoot:v0.16 # Alpine-based troubleshooting image that includes tcpdump
~~~

**MODERATE** Sidecar capture is buffered, so kubectl cp can miss packets. tcpdump buffers its output file, so copying it while the capture runs can miss the newest packets, which are the ones from the failure. -U writes each packet as it arrives. Fixed in 3 places; the first is shown. Source: <https://raw.githubusercontent.com/the-tcpdump-group/tcpdump/master/tcpdump.1.in>

~~~diff
- command: ["sh", "-c", "tcpdump -i any -w /tmp/capture.pcap -s 0 port 8080 or port 5432"] # Adjust
+ command: ["sh", "-c", "tcpdump -U -i any -w /tmp/capture.pcap -s 0 port 8080 or port 5432"] # Adjust
~~~

**MODERATE** tcpdump sidecar does not need privileged mode. tcpdump needs CAP_NET_RAW, not a privileged container. Calling privileged "required" leads readers to run a container with near-full node access beside a production app. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/packet.7>

~~~diff
-           privileged: true # Required for tcpdump to access network interfaces
+           capabilities:
+             add: ["NET_RAW"] # All tcpdump needs to open a capture socket
~~~

**MODERATE** Privileged mode and CNI claim in the explanation are wrong. tcpdump needs CAP_NET_RAW, not a privileged container. Calling privileged "required" leads readers to run a container with near-full node access beside a production app. The capability is a kernel matter and does not depend on the CNI plugin. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/packet.7>

~~~diff
- *   `securityContext: privileged: true`: This is often necessary for `tcpdump` to access the network interfaces within the pod's network namespace. Be mindful of security ...
+ *   `securityContext` with `NET_RAW`: `tcpdump` needs the `CAP_NET_RAW` capability to capture traffic within the pod's network namespace. It does not need `privileged: tr ...
~~~

**MODERATE** DaemonSet restart overwrites the capture file. When the container restarts, tcpdump reopens the same file name and wipes the earlier capture, so the promised survival across restarts is false. A timestamp in the name keeps each run. Fixed in 4 places; the first is shown. Source: <https://raw.githubusercontent.com/the-tcpdump-group/libpcap/master/pcap_dump_open.3pcap.in>

~~~diff
-         command: ["sh", "-c", "tcpdump -i any -w /host/tmp/capture-$(hostname).pcap -s 0 host
+         command: ["sh", "-c", "tcpdump -U -i any -w /host/tmp/capture-$(hostname)-$(date +%s).pcap -s 0 host
~~~

**MODERATE** DaemonSet does not need privileged mode. tcpdump needs CAP_NET_RAW, not a privileged container. Calling privileged "required" leads readers to run a container with near-full node access beside a production app. Host interfaces come from hostNetwork: true. Source: <https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/packet.7>

~~~diff
-           privileged: true # Required for host network access and interface capture
+           capabilities:
+             add: ["NET_RAW"] # hostNetwork gives access to the interfaces; NET_RAW allows the capture
~~~

### Cisco ASA and FTD VPN Zero-Day CVE-2026-76418: Find, Patch, Detect

`2026-10-29-cisco-asa-and-ftd-vpn-zero-day-cve-2026-76418-find-patch-detect`

**CENTRAL** Repeated-reload alert fires constantly because changes() counts every scrape. sysUpTime increases all the time, so changes() counts nearly every scrape and the critical alert fires for every healthy firewall. resets() counts only drops, which is what a reload looks like. Source: <https://github.com/prometheus/prometheus/blob/main/docs/querying/functions.md>

~~~diff
- expr: changes(sysUpTime{job="asa_ftd"}[1h]) > 1
+ expr: resets(sysUpTime{job="asa_ftd"}[1h]) > 1
~~~

**CENTRAL** Prose says changes() counts counter resets. changes() counts any change in value, not resets. Keeps the explanation in line with the corrected rule. Source: <https://github.com/prometheus/prometheus/blob/main/docs/querying/functions.md>

~~~diff
- and the `changes()` approach counts counter resets, so validate it
+ and `resets()` counts every drop in the value, whatever caused it, so validate it
~~~

**MODERATE** VPN check only finds an interface literally named outside. The pattern "enable outside" misses SSL VPN enabled on an interface with any other name, though the text says it covers any interface. Cisco's own check is webvpn plus enable &lt;interface_name>. The shorter pattern still matches the crypto ikev1/ikev2 enable lines. Source: <https://www.cisco.com/c/en/us/support/docs/csa/cisco-sa-asaftd-tunnel-dos-s6mgkb75.html>

~~~diff
- show running-config | include webvpn|enable outside|crypto ikev2 enable|crypto ikev1 enable
+ show running-config | include webvpn|enable
~~~

**MODERATE** Explain which lines show that SSL VPN is enabled. The webvpn stanza can be present without SSL VPN being enabled, so the keyword on its own doesn't answer the question. Source: <https://www.cisco.com/c/en/us/support/docs/csa/cisco-sa-asaftd-tunnel-dos-s6mgkb75.html>

~~~diff
- The second command tells you whether remote access VPN services are enabled on any interface.
+ ... ther remote access VPN services are enabled on any interface: look for `enable <interface_name>` under `webvpn`, and for `crypto ikev1 enable` or `crypto ikev2 enable`. T ...
~~~

**MODERATE** Collector script doesn't fetch the lines that show SSL VPN is enabled. The script needs the enable &lt;interface_name> lines to tell whether SSL VPN is on. The wider pattern still returns crypto ikev2 enable. Source: <https://www.cisco.com/c/en/us/support/docs/csa/cisco-sa-asaftd-tunnel-dos-s6mgkb75.html>

~~~diff
- conn.send_command("show running-config | include webvpn|crypto ikev")
+ conn.send_command("show running-config | include webvpn|enable")
~~~

**MODERATE** Collector marks SSL VPN as enabled whenever the word webvpn appears. The word webvpn also appears in group policies and in configurations where no interface has SSL VPN enabled, so the CSV column would be wrong for those devices. Source: <https://www.cisco.com/c/en/us/support/docs/csa/cisco-sa-asaftd-tunnel-dos-s6mgkb75.html>

~~~diff
- "webvpn_enabled": "webvpn" in cfg,
+ "webvpn_enabled": "webvpn" in cfg and bool(re.search(r"^\s+enable \S+", cfg, re.M)),
~~~

**COSMETIC** Cisco Defense Orchestrator has been renamed. Cisco renamed the product before the post was written, so a reader would not find it under the old name. Source: <https://www.cisco.com/c/en/us/products/collateral/security/security-cloud-control/security-cloud-control-faq.html>

~~~diff
- or Cisco Defense Orchestrator device lists
+ or Security Cloud Control (formerly Cisco Defense Orchestrator) device lists
~~~

### Zyxel GS1900 Zero-Day: When the First Patch Fails, Here's Your Playbook

`2026-11-05-zyxel-gs1900-zero-day-when-the-first-patch-fails-here-s-your-playbook`

**CENTRAL** GS1900 sysDescr gives the model only, not the firmware version. The section promises model and firmware over SNMP, but the script only reads sysDescr, sysName and uptime, and none of these holds the firmware version on a GS1900. Source: <https://community.zyxel.com/en/discussion/comment/79151/>

~~~diff
- `sysDescr` is the quickest way to confirm what each device is.
+ ... ysDescr` is the quickest way to confirm what each device is. On a GS1900 it returns only the model name (such as `GS1900-8HP`), so you still need to read the firmware ver ...
~~~

**CENTRAL** Post-reflash version check searches data that never contains the firmware version. The inventory file has no firmware column and sysDescr is just the model, so every switch would be listed as unfixed, patched or not. This is the step that the post calls its main lesson. Source: <https://community.zyxel.com/en/discussion/comment/79151/>

~~~diff
- # Re-run inventory and diff firmware strings against your expected fixed version
- python3 gs1900_inventory.py gs1900-candidates.txt 'your-ro-community'
- (1 more lines)
+ # sysDescr doesn't include the firmware version, so record the running version
+ # from each device's web UI in gs1900_firmware.csv (host,model,firmware) first
+ (1 more lines)
~~~

**MODERATE** Old and new Zyxel fixes are both numbered 2.90; only the patch digit differs. Calling the failed fix "the 2.90 line" suggests that the good one is not 2.90. The fixed builds are also 2.90, and only the digit in brackets changes. Source: <https://community.zyxel.com/en/discussion/34523/zyxel-security-advisory-for-out-of-bounds-write-vulnerability-in-gs1900-series-switches>

~~~diff
- The earlier fix was reported as the 2.90 firmware line.
+ Both fixes are numbered 2.90. The earlier one is Patch 2 (`2.90(AAHH.2)C0` on the GS1900-8) and the new one is Patch 3 (`2.90(AAHH.3)C0`), so check the whole version stri ...
~~~

**MODERATE** grep -B6 is too short to reach the host line, so some switches are dropped. With several ports and two scripts per port, the title line can sit more than six lines below the host line, and that switch silently vanishes from the list. Shown on a sample report laid out in nmap's format, not on a live scan. _Medium confidence._ Source: <https://raw.githubusercontent.com/nmap/nmap/master/output.cc>

~~~diff
- grep -i -B6 "gs1900" gs1900-sweep.nmap | grep "Nmap scan report" | awk '{print $NF}' \
+ awk '/^Nmap scan report/{ip=$NF} tolower($0) ~ /gs1900/{print ip}' gs1900-sweep.nmap \
~~~

**MODERATE** Zeek summary counts nearly every connection as unique. uniq -f2 still compares the byte counts, which differ on almost every connection, so repeated beacons each show a count of 1 and the ranking means nothing. Tested on sample rows: three connections to one host now count as 3. Source: <https://www.gnu.org/software/coreutils/manual/html_node/uniq-invocation.html>

~~~diff
- cat conn.*.log | zeek-cut ts id.orig_h id.resp_h id.resp_p proto service orig_bytes resp_bytes \
-   | awk '$2 ~ /^10\.99\.0\./' \
- (1 more lines)
+ cat conn.*.log | zeek-cut id.orig_h id.resp_h id.resp_p proto service \
+   | awk '$1 ~ /^10\.99\.0\./' \
+ (1 more lines)
~~~

### Java4Shell Response Playbook: Find Exposed Hosts, Patch the JDK, and Hunt for RCE

`2026-11-18-java4shell-response-playbook-find-exposed-hosts-patch-the-jdk-and-hunt-for-rce`

**CENTRAL** Preconditions and OpenJDK impact were public, not "the whole public picture". The researchers' write-up came out the day before the post. It gives the component, the CPU requirement and the affected OpenJDK range. Without it, readers may treat OpenJDK as undecided, although every distribution built from it is affected. Fixed in 3 places; the first is shown. Source: <https://calif.io/java4shell>

~~~diff
- - It affects **Oracle Java**.
+ - It affects **Oracle Java**, and OpenJDK from 17.0.6 onward.
~~~

**MODERATE** Jira, Jenkins and Keycloak were named as exploitable without login. The post presents the three as neutral examples. The researchers list all three as pre-authentication remote code execution, which changes how urgent they are. Source: <https://calif.io/java4shell>

~~~diff
- They aren't singled out in the advisory. I picked them because they are the Java workloads most organizations expose, and each one
+ The researchers list all three as exploitable without logging in. They are also the Java workloads most organizations expose, and each one
~~~

**MODERATE** A working trigger was published; only the full exploit chains were withheld. The post says there are no published exploit details. The write-up includes a standalone proof of concept and withholds only the application-specific chains. Source: <https://calif.io/java4shell>

~~~diff
- Without published exploit details, there's no reliable signature.
+ The researchers published a standalone trigger but withheld the application-specific exploit chains, so don't count on a reliable signature.
~~~

**MODERATE** stale_libs never reaches zero for JVMs that load native libraries from temp files. Netty and similar libraries extract a .so to a temp directory and delete it right after loading, so it always shows as (deleted). Patched servers would be reported as stale forever. Matching libjvm.so tests what the post means. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/netty/netty/4.1/common/src/main/java/io/netty/util/internal/NativeLibraryLoader.java>

~~~diff
-   # Shared libs replaced on disk but still mapped in memory -> needs restart
-   stale=$(grep -cE '\.so.* \(deleted\)$'
+   # libjvm.so replaced on disk but still mapped in memory -> needs restart
+   # (libraries like Netty delete their own temp .so files, so don't match every .so)
+ (1 more lines)
~~~

### Killing Static Cloud Credentials with GitHub Actions OIDC and Least-Privilege AWS Trust Policies

`2026-11-19-killing-static-cloud-credentials-with-github-actions-oidc-and-least-privilege-aws-trust-policies`

**CENTRAL** AWS trust policies can test GitHub claims other than aud and sub. AWS added GitHub-specific condition keys in early 2026, including repository_id, repository_owner_id, environment and job_workflow_ref. The post says only aud and sub work and builds its top tier on that. Fixed in 3 places; the first is shown. Source: <https://aws.amazon.com/about-aws/whats-new/2026/01/aws-sts-supports-validation-identity-provider-claims>

~~~diff
- are the `aud` and `sub` conditions in your trust policy.
+ are the claim conditions in your trust policy, `sub` above all.
~~~

**CENTRAL** Default sub format changed for repositories created after July 15, 2026. New, renamed and transferred repositories now get owner and repository IDs in the default subject. The post's exact-match policies would refuse them, and its claim that the default uses only names is no longer true. Fixed in 2 places; the first is shown. Source: <https://raw.githubusercontent.com/github/docs/main/content/actions/reference/security/oidc.md>

~~~diff
+ That `sub` value is the older, name-only format. Repositories created, renamed, or transferred after July 15, 2026 send `repo:acme-corp@<owner-id>/payments-api@<repo-id>: ...
~~~

**CENTRAL** Athena query uses a field that AWS's CloudTrail table does not define. The useridentity struct in AWS's documented table has no identityprovider field, so the query fails with an unknown-field error. principalid is in the struct and holds the provider ARN for these events. Source: <https://docs.aws.amazon.com/athena/latest/ug/create-cloudtrail-table-partition-projection.html>

~~~diff
- AND useridentity.identityprovider LIKE '%token.actions.githubusercontent.com%'
+ AND useridentity.principalid LIKE '%token.actions.githubusercontent.com%'
~~~

**COSMETIC** Not every failed federation attempt reaches CloudTrail. AWS says some unauthenticated STS requests are not logged when they are not valid enough to be trusted as legitimate. Source: <https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html>

~~~diff
- Every successful or failed federation attempt logs an `AssumeRoleWithWebIdentity` event.
+ Successful and failed federation attempts log an `AssumeRoleWithWebIdentity` event, although AWS notes that some unauthenticated requests may not be recorded.
~~~

### Website-Based iPhone Malware: Find, Patch, and Hunt Outdated iOS Devices

`2026-12-02-website-based-iphone-malware-find-patch-and-hunt-outdated-ios-devices`

**CENTRAL** Branches missing from the version map are wrongly called replacement candidates. A branch can be missing because it is newer than every fix, or because its devices need a newer major version. Following the post, a reader would replace phones that are safe or only need an upgrade. Fixed in 4 places; the first is shown. Source: <https://support.apple.com/126776>

~~~diff
- Any major branch missing from that map either received no fix or runs on hardware Apple no longer supports. Those devices aren't patch candidates. They're **replacement** ...
+ A major branch missing from that map needs a closer look. If it's newer than every branch you listed, check Apple's guidance before you flag it. If it's older, the device ...
~~~

**MODERATE** Post says the reporting gives no affected iOS versions, but it does. The article linked at the end of the post states both version ranges, and Apple has had a guidance page since April 2026. A reader would think there is nothing to set thresholds from. Source: <https://thehackernews.com/2026/12/whatsapp-to-force-iphone-users-to.html>

~~~diff
- The public reporting I'm working from does not give the exact affected iOS versions, the fixed version, or any CVE identifiers. **Confirm those in Apple's security releas ...
+ The reporting ties these attacks to two exploit kits: Coruna, which targets iOS 13.0 through 17.2.1, and DarkSword, which targets iOS 18.4 through 18.7. It doesn't give o ...
~~~

**MODERATE** Intune's legacy iOS update policies are being removed, not just old. Microsoft announced the removal in September 2026, and Apple ended the underlying commands with OS 27. A reader could plan an emergency update on policies that no longer work. _Medium confidence._ Source: <https://mc.merill.net/message/MC1470869>

~~~diff
- Legacy iOS update policies still exist for older OS versions.
+ The legacy MDM-based iOS update policies are deprecated, and Microsoft said it would remove them from the admin center starting with the October 2026 (2610) release, so d ...
~~~

**MODERATE** KQL externaldata can't read an indicator file from an intranet address. The operator runs in the cloud service and reads from supported storage; it doesn't work when the file sits behind a firewall, as an intranet page does. The query would fail to load the domain list. Source: <https://learn.microsoft.com/en-us/kusto/query/externaldata-operator>

~~~diff
- [@"https://intranet.example.com/ioc/ios-dec2026-domains.txt"]
+ [@"https://YOURSTORAGE.blob.core.windows.net/ioc/ios-dec2026-domains.txt"]   // cloud storage the service can reach
~~~

**COSMETIC** KQL query uses VulnerableDeviceList without defining it. The name is never defined, so the query fails to resolve as written. A placeholder list makes it complete. _Medium confidence._ Source: <https://learn.microsoft.com/azure/data-explorer/kusto/query/let-statement>

~~~diff
+ let VulnerableDeviceList = dynamic(["REPLACE-DEVICE-1", "REPLACE-DEVICE-2"]);
~~~

### Acronis Backup Plugin Flaw Hits CISA KEV: Find, Patch, and Hunt

`2026-12-04-acronis-backup-plugin-flaw-hits-cisa-kev-find-patch-and-hunt`

**CENTRAL** Ansible command always produces an empty inventory file. The '(stdout)' one-line format is only used for the command, shell and raw modules. For the script module Ansible prints JSON, so the pattern never matches and the CSV is empty, as if no host had the plugin. Source: <https://raw.githubusercontent.com/ansible/ansible/v2.18.0/lib/ansible/constants.py>

~~~diff
-   | sed -n 's/.*| CHANGED | rc=0 | (stdout) //p' > acronis-inventory.csv
+   | sed -n 's/^[^|]*| [A-Z]* => //p' | jq -r '.stdout_lines[]' > acronis-inventory.csv
~~~

**CENTRAL** Audit rules stop loading at the first missing path, so the Plesk watch never loads. No server has both cPanel and Plesk, so one watch always points at a missing directory. The kernel rejects it and auditctl quits there unless told to continue: on Plesk hosts none of the three rules load, and other rule files after it are skipped as well. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/auditctl.8>

~~~diff
- cat >> /etc/audit/rules.d/panel-plugins.rules <<'EOF'
- -w /usr/local/cpanel/whostmgr/docroot/cgi/ -p wa -k whm_plugin_change
- (2 more lines)
+ # Only write rules for paths that exist: auditctl stops loading at the first rule that fails.
+ # Plesk lives in /usr/local/psa on RPM-based systems and /opt/psa on Debian/Ubuntu.
+ (7 more lines)
~~~

**MODERATE** Firewall example does block a customer-facing port on Plesk. 8443 and 8880 serve the whole Plesk panel, customers included, as the post itself says two paragraphs later. Applied on a shared Plesk host it locks out every customer. Source: <https://docs.plesk.com/en-US/obsidian/quick-start-guide/getting-started-with-plesk.74372/>

~~~diff
- The example below locks down WHM and Plesk admin while leaving customer-facing ports alone:
+ The example below restricts WHM (2086/2087) and the Plesk panel (8443/8880). On Plesk, customers log in on those same ports, so it shuts them out too:
~~~

**MODERATE** File search uses the wrong Plesk path for Debian and Ubuntu. Plesk installs to /opt/psa on DEB-based systems, and 2>/dev/null hides the missing-path error, so extension files there aren't checked. Source: <https://docs.plesk.com/en-US/onyx/advanced-administration-guide-linux/introduction-to-plesk.68554/>

~~~diff
+      /opt/psa/admin/plib/modules \
~~~

### Citrix NetScaler SVM Under Agentic Attack: Find, Patch, and Hunt Config Theft

`2026-12-16-citrix-netscaler-svm-under-agentic-attack-find-patch-and-hunt-config-theft`

**CENTRAL** External check crashes on Nmap's own header line. Nmap's first output line repeats the command, including "--open", so awk writes "Nmap" as a host. The next command then passes "Nmap/32" to the sweep script, which stops with a ValueError before it probes anything. Tested with sample output. Source: <https://github.com/nmap/nmap/blob/master/nmap.cc>

~~~diff
- | awk '/open/{print $2}' > externally_open.txt
+ | awk '/\/open\//{print $2}' > externally_open.txt
~~~

**MODERATE** ACL also drops replies to the SVM's own connections. Applied outbound on the SVM's VLAN, the list denies LDAP, DNS and NTP answers as well. Directory logins to the SVM can break mid-incident and the deny log fills with normal replies. _Medium confidence._ Source: <https://www.cisco.com/c/en/us/support/docs/ip/access-lists/26448-ACLsamples.html>

~~~diff
- The `log` on the deny line matters. Once the ACL is in place, every hit on that rule means something that shouldn't be talking to your SVM tried to, which makes it a usef ...
+ An ACL like this is stateless, so it also drops replies to connections the SVM opens itself. Before the deny line, add permits for the return traffic it needs, such as LD ...
+ The `log` on the deny line matters. Once those permits are in place, a hit on that rule means something that shouldn't be talking to your SVM tried to, which makes it a u ...
~~~

### Eight Exploited Mitel Flaws: Find Exposed Servers, Patch, and Hunt

`2026-12-19-eight-exploited-mitel-flaws-find-exposed-servers-patch-and-hunt`

**CENTRAL** nft egress policy fails to load because `fwd` is a reserved word. `fwd` is an nft keyword, so the chain and both rules are rejected with a syntax error and nothing is filtered. The rules also had no exception for replies, so once loaded they would have cut off remote users. Tested with nftables 1.0.9. Source: <https://www.netfilter.org/projects/nftables/manpage.html>

~~~diff
- nft add chain inet voice_egress fwd '{ type filter hook forward priority 0; }'
+ nft add chain inet voice_egress egress_filter '{ type filter hook forward priority 0; }'
+ # Let replies to inbound calls and web sessions through; only new outbound is restricted.
+ (1 more lines)
~~~

**CENTRAL** First nft rule names the invalid chain. Same reserved word as above. The corrected set of commands loads in nftables 1.0.9. Source: <https://www.netfilter.org/projects/nftables/manpage.html>

~~~diff
- nft add rule inet voice_egress fwd ip saddr @mitel_hosts ip daddr @allowed_dst accept
+ nft add rule inet voice_egress egress_filter ip saddr @mitel_hosts ip daddr @allowed_dst accept
~~~

**CENTRAL** Second nft rule names the invalid chain. Same reserved word as above, on the rule that logs and drops. Source: <https://www.netfilter.org/projects/nftables/manpage.html>

~~~diff
- nft add rule inet voice_egress fwd ip saddr @mitel_hosts log prefix
+ nft add rule inet voice_egress egress_filter ip saddr @mitel_hosts log prefix
~~~

**MODERATE** ausearch output piped to aureport must be raw. aureport only reads raw log data from a pipe. With `-i` on ausearch the text is already interpreted, so the summary comes out empty or wrong. Source: <https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/aureport.8>

~~~diff
- ausearch -k web_exec -i --start today | aureport -x --summary -i
+ ausearch -k web_exec --raw --start today | aureport -x --summary -i
~~~

**COSMETIC** Component name is garbled. The component is Audio, Web and Video Conferencing (AWV), as named in Mitel's advisory, which was public before the post. Source: <https://www.mitel.com/support/security-advisories/mitel-product-security-advisory-misa-2026-0015>

~~~diff
- ... ommand injection vulnerability in MiCollab's Audio, Web and conferencing component. The summary I'm working from is truncated, so confirm the exact component name in the ...
+ a command injection vulnerability in MiCollab's Audio, Web and Video Conferencing (AWV) component.
~~~

### Unpatched SMB Signing Flaw: Find Exposed Hosts and Hunt for Tampering

`2026-12-24-unpatched-smb-signing-flaw-find-exposed-hosts-and-hunt-for-tampering`

**CENTRAL** Get-SmbSession doesn't report signing or encryption. The documented session object has no Signed or Encrypted property, so those columns come back empty. _Medium confidence._ Source: <https://learn.microsoft.com/en-us/previous-versions/windows/desktop/smb/msft-smbsession?redirectedfrom=MSDN>

~~~diff
-   Select-Object ClientComputerName, ClientUserName, Dialect, Signed, Encrypted, NumOpens |
+   Select-Object ClientComputerName, ClientUserName, Dialect, NumOpens |
~~~

**CENTRAL** Signing state has to be read on the client with Get-SmbConnection. Signed and Encrypted are properties of the client-side connection object. The post told readers to pick priorities from columns the server command doesn't have. _Medium confidence._ Source: <https://learn.microsoft.com/zh-tw/previous-versions/windows/desktop/smb/msft-smbconnection>

~~~diff
- Run `Get-SmbConnection` on clients for the same view from the other side. Sessions showing
+ That shows who is connected and with which dialect, but not whether the session is signed or encrypted. For that, run `Get-SmbConnection | Select-Object ServerName, Share ...
~~~

**CENTRAL** tshark command uses a field that doesn't exist. Wireshark has no `smb2.negotiate_context.data` field, so tshark refuses to run. The signing algorithm is in `signing_id`, and the response flag shows which side is the server. Source: <https://raw.githubusercontent.com/wireshark/wireshark/master/epan/dissectors/packet-smb2.c>

~~~diff
-   -T fields -e ip.src -e ip.dst -e smb2.negotiate_context.type -e smb2.negotiate_context.data
+   -T fields -e ip.src -e ip.dst -e smb2.flags.response -e smb2.negotiate_context.signing_id
~~~

**CENTRAL** File-tampering query misses most write and delete events. The mask is the sum of all rights requested, so a normal write shows up as something like 0x12019f. The old filter only matched masks of exactly 0x2 or 0x10000. The new pattern was checked against every mask up to 0x1fffff. Source: <https://learn.microsoft.com/en-us/windows/security/threat-protection/auditing/event-5145>

~~~diff
- | where AccessMask has_any ("0x2", "0x10000")   // write data / delete (verify mask mapping for your env)
+ // AccessMask is a sum of rights in hex; match any mask that includes write data (0x2) or delete (0x10000)
+ | where AccessMask matches regex @"(?i)^0x[0-9a-f]*([2367abef]|[13579bdf][0-9a-f]{4})$"
~~~

**MODERATE** Refusing unencrypted clients is already the default. The post presents this as an extra step. It is on by default, so older clients lose access as soon as encryption is turned on for a share. Source: <https://learn.microsoft.com/windows-server/storage/file-server/smb-security>

~~~diff
- # Optionally refuse clients that can't encrypt
+ # Refusing clients that can't encrypt is already the default; this restores it if it was turned off
~~~

**MODERATE** Lock-out warning should say it applies by default. Makes clear that enabling encryption alone cuts off older clients. Source: <https://learn.microsoft.com/windows-server/storage/file-server/smb-security>

~~~diff
- and `RejectUnencryptedAccess` will lock them out.
+ and `RejectUnencryptedAccess`, which is on by default, will lock them out as soon as you enable encryption.
~~~

### SonicWall SSL-VPN MFA Bypass: Find Exposed Firewalls, Patch, and Hunt

`2026-11-07-sonicwall-ssl-vpn-mfa-bypass-find-exposed-firewalls-patch-and-hunt`

**MODERATE** Nmap scan never runs http-title on SonicWall's default port 4433. http-title only runs on a fixed list of ports or on ports whose service is identified as HTTP. 4433 is not on the list, so without -sV the page title, which is what identifies the portal, is skipped on the port the post says is the default. Source: <https://raw.githubusercontent.com/nmap/nmap/master/nselib/shortport.lua>

~~~diff
- nmap -Pn -p 443,4433,8443 \
+ nmap -Pn -sV -p 443,4433,8443 \
~~~

**MODERATE** SonicWall src= includes port and interface, so the Splunk hunt miscounts. The post treats src as a bare IP address. SonicWall can write it as ip:port:interface, which the search below it does not handle. _Medium confidence._ Source: <https://docs.exabeam.com/device-configuration/syslog-log-sources/syslog-sonicwall-sonicos-x/general-firewall-events.md>

~~~diff
- SonicWall syslog uses key=value pairs (fields like `msg=`, `src=`, `usr=`), but message IDs and wording vary across firmware.
+ ... og uses key=value pairs (fields like `msg=`, `src=`, `usr=`). `src=` can carry the port and interface after the address (`ip:port:interface`), so the search below pulls o ...
~~~

**MODERATE** Splunk hunt counts every new source port as a new IP address. With src=10.0.0.3:443:X1 style values, iplocation cannot resolve a country and dc(src) rises with every source port, so normal users trip the distinct_ips test and the country test never fires. _Medium confidence._ Source: <https://www.juniper.net/documentation/us/en/software/jsa7.5.0/jsa-dsm/topics/concept/jsa-configuring-dsm-sample-event-message-sonicwall.html>

~~~diff
- | iplocation src
-         dc(src) as distinct_ips values(Country) as countries
+ | rex field=src "^(?<src_ip>\d{1,3}(?:\.\d{1,3}){3})"
+ | iplocation src_ip
+ (1 more lines)
~~~

### N-able MailAssure SSRF Hits CISA KEV: Find, Patch, and Hunt LDAP Abuse

`2026-11-24-n-able-mailassure-ssrf-hits-cisa-kev-find-patch-and-hunt-ldap-abuse`

**MODERATE** MX script crashes on the first domain whose name servers fail. dnspython raises NoNameservers when every server fails to answer, common with forgotten domains. It is not a subclass of the three caught errors, so the whole inventory stops. Source: <https://raw.githubusercontent.com/rthalley/dnspython/main/dns/resolver.py>

~~~diff
-             dns.resolver.LifetimeTimeout) as exc:
+             dns.resolver.NoNameservers, dns.resolver.LifetimeTimeout) as exc:
~~~

### GeoServer Flaws Hit CISA KEV: Find, Patch, and Hunt for Exploitation

`2026-11-29-geoserver-flaws-hit-cisa-kev-find-patch-and-hunt-for-exploitation`

**MODERATE** KEV due dates now come from BOD 26-04, not BOD 22-01. CISA issued BOD 26-04 on June 10, 2026 and the GeoServer KEV entries cite it. Tenable's FAQ says it revokes and replaces BOD 22-01; the directive page itself could not be opened. An agency reader would look up the wrong directive and the wrong timelines. Source: <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>

~~~diff
- the KEV entry also carries a remediation due date under BOD 22-01.
+ the KEV entry also carries a remediation due date under BOD 26-04, which replaced BOD 22-01 in June 2026.
~~~

**MODERATE** Sigma rule id is not a UUID, so converters reject the rule. The last block contains letters that aren't hex, and pySigma raises an error for it. The reader can't convert the rule for their SIEM. Source: <https://raw.githubusercontent.com/SigmaHQ/pySigma/main/sigma/rule/base.py>

~~~diff
- id: 6d3f2a8e-1c4b-4e2a-9b7d-geoserver-kev
+ id: 46508f67-8ddf-40c2-a927-e561493ae4a9
~~~

### IIS Forms Authentication RCE Under Active Attack: Find, Patch, and Hunt

`2026-12-13-iis-forms-authentication-rce-under-active-attack-find-patch-and-hunt`

**MODERATE** OSVersion can't show whether the update is installed. The fix is identified only by the last number, for example 10.0.20348.6019 on Server 2022. OSVersion always gives 10.0.20348.0, before and after the update. Source: <https://github.com/dotnet/runtime/blob/v8.0.0/src/libraries/System.Private.CoreLib/src/System/Environment.Windows.cs>

~~~diff
- check the OS build number (`[System.Environment]::OSVersion.Version` or `Get-ComputerInfo`) against the build the advisory lists as fixed.
+ check the full OS build, including the revision, against the build the advisory lists as fixed. Read `CurrentBuild` and `UBR` from `HKLM:\SOFTWARE\Microsoft\Windows NT\Cu ...
~~~

**MODERATE** Log pattern never matches a path that ends in a dot. The script matches against stem + "?" + query, and IIS writes "-" for an empty query, so "$" can never sit at the end of the path. A request for /admin. is missed, and that is one of the variants the post tells readers to look for. Tested with sample lines. Source: <https://learn.microsoft.com/en-us/dotnet/standard/base-types/anchors-in-regular-expressions>

~~~diff
- '/\./', '\./?$', '\.\s*/',
+ '/\./', '\./?\?', '\.\s*/',
~~~

**COSMETIC** Event 4688 has no ParentImage field. ParentImage is the Sysmon name. A search for it in Security 4688 events matches nothing. _Medium confidence._ Source: <https://github.com/SigmaHQ/sigma/blob/master/tests/thor.yml>

~~~diff
- where `ParentImage` ends in `\w3wp.exe`.
+ where the parent process (`ParentImage` in Sysmon, `ParentProcessName` in 4688) ends in `\w3wp.exe`.
~~~

### FortiWeb Auth Bypass Backdoors Survive Patching: Find, Purge, and Hunt

`2026-12-17-fortiweb-auth-bypass-backdoors-survive-patching-find-purge-and-hunt`

**MODERATE** Trusted-host setting has a different name in recent FortiWeb CLI references. The 7.2, 7.4 and 7.6 CLI references give `trusthosts` in the syntax (their example still shows `trusthost1`), and 7.2 uses `accprofile`. A reader pasting the post's lines may get an error. _Medium confidence._ Source: <https://docs.fortinet.com/document/fortiweb/7.6.8/cli-reference/810797>

~~~diff
+ The setting names vary by release. Recent FortiWeb CLI references list the trusted-host setting as `trusthosts`, older ones as `trusthost1` to `trusthost3`, and some call ...
~~~

**MODERATE** Audit script cannot read `trusthosts` or `accprofile`. The pattern needs a digit straight after `trusthost`, so on releases that print `trusthosts` every admin is reported as having no trusted host. _Medium confidence._ Source: <https://docs.fortinet.com/document/fortiweb/7.6.8/cli-reference/810797>

~~~diff
-         profile = re.search(r'set access-profile\s+"?([^"\n]+)"?', body)
-         trusthosts = re.findall(r'set trusthost\d+\s+(\S+\s+\S+)', body)
+         # Covers both spellings: access-profile/accprofile, trusthosts/trusthost1-3
+         profile = re.search(r'set acc(?:ess-)?profile\s+"?([^"\n]+)"?', body)
+ (1 more lines)
~~~

**MODERATE** Allow-all check misses 0.0.0.0 when it isn't the first host listed. The `trusthosts` setting can hold up to ten hosts on one line, so an allow-all entry later in the line would be missed by a check on the first characters. _Medium confidence._ Source: <https://docs.fortinet.com/document/fortiweb/7.6.8/cli-reference/810797>

~~~diff
-             t.startswith("0.0.0.0") for t in meta["trusthosts"]
+             re.search(r"(?<!\d)0\.0\.0\.0", t) for t in meta["trusthosts"]
~~~

**MODERATE** git diff uses a file name where a branch name is required. The part before @{...} must be a branch or other ref. With one config file per device on a normal branch, git stops with 'bad revision'. Confirmed in a test repository. Source: <https://raw.githubusercontent.com/git/git/master/Documentation/revisions.adoc>

~~~diff
-   "fortiweb-prod-01@{2 weeks ago}" -- fortiweb-prod-01.conf
+   "HEAD@{2 weeks ago}" -- fortiweb-prod-01.conf
~~~

### SonicWall SMA 1000 Management API Auth Bypass: Find, Patch, and Hunt

`2026-12-20-sonicwall-sma-1000-management-api-auth-bypass-find-patch-and-hunt`

**MODERATE** SonicWall released the fix on December 17, not December 18. SonicWall's notice and the CVE record are both dated December 17. The 18th is the date of the news story. Source: <https://www.sonicwall.com/support/notices/product-notice-sma-1000-series-12-4-3-firmware-affected-by-vulnerability/kA1VN000002vTyb0AE>

~~~diff
- On December 18, 2026, SonicWall released fixes for
+ On December 17, 2026, SonicWall released fixes for
~~~

**MODERATE** Exposure checker reports a port as unreachable when only TLS fails. A port that accepts the connection but fails the TLS handshake was skipped as 'not reachable: good', so the post-patch gate could pass with the port still open. Source: <https://raw.githubusercontent.com/python/cpython/main/Doc/library/ssl.rst>

~~~diff
-         except (OSError, ssl.SSLError):
-             continue  # Not reachable on this port: good
+         except ssl.SSLError:
+             cert = {}  # Port answered but TLS failed: still reachable
+ (2 more lines)
~~~

### TeamCity Build Agent Hijacking: Find Exposure, Patch, and Hunt Rogue Agents

`2026-12-05-teamcity-build-agent-hijacking-find-exposure-patch-and-hunt-rogue-agents`

**COSMETIC** nginx log one-liner counts every request separately. $4 is the per-second timestamp, so almost every line is unique and `uniq -c` reports 1 for nearly everything. The 'top 50' list is then meaningless. Source: <https://raw.githubusercontent.com/coreutils/coreutils/master/src/uniq.c>

~~~diff
- {print $1, $4, $6, $7, $9}
+ {print $1, $6, $7, $9}
~~~

## Right when written, changed since

The post was accurate on its date. Nothing was edited.

- `2026-09-26-crafting-a-secure-dns-over-https-doh-proxy-in-go`
  - github.com/miekg/dns is the industry-standard library Now: The v1 README says version 2 now lives at codeberg.org/miekg/dns, and v1 gets only specific fixes and will be archived at some point. The post's code uses the v1 API, which still works. <https://github.com/miekg/dns>
- `2026-10-06-building-a-high-performance-secure-quic-server-in-rust-from-scratch`
  - Pins for quinn-proto Now: CVE-2026-145176 (published 2026-12-04) covers quinn-proto 0.11.0 to 0.11.17; the 0.11.19 floor in the correction already excludes it. <https://github.com/quinn-rs/quinn/security/advisories/GHSA-3g6h-r5qx-f6hq>
- `2026-10-13-building-high-performance-secure-rpc-with-rust-tokio-and-prost`
  - rustls 0.21 / tokio-rustls 0.24 Now: rustls 0.21 pulls in rustls-webpki 0.101.7, the last 0.101 release. RUSTSEC-2026-0098, 0099 (name constraints) and 0104 (CRL parsing panic) are fixed only in 0.103.x, so cargo audit flags this pin. All three were public in April 2026, before the post. Moving to a current rustls changes the certificate types and builder ... <https://raw.githubusercontent.com/rustsec/advisory-db/main/crates/rustls-webpki/RUSTSEC-2026-0099.md>
  - rustls-pemfile = "1" Now: rustls-pemfile has been unmaintained since August 2025 (RUSTSEC-2025-0134). The advisory points to the PEM parsing in rustls-pki-types instead. <https://raw.githubusercontent.com/rustsec/advisory-db/main/crates/rustls-pemfile/RUSTSEC-2025-0134.md>
- `2026-10-24-php2shell-node-js-brotli-and-the-emudhra-ca-key-compromise-a-patch-week-field-guide`
  - Exploitation attempts are being reported (PHP2Shell); Node Brotli has no exploitation status Now: CISA added CVE-2026-109618 and CVE-2026-109619 to KEV on October 26 and CVE-2026-111497 on October 27. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
  - CVE-2026-115560: no patch had shipped Now: Fixed in PHP 8.2.36, 8.3.37, 8.4.28 and 8.5.13; full advisory and CVE record published November 19 (CVSS 9.2). <https://github.com/php/php-src/security/advisories/GHSA-658j-r8rw-q6mx>
  - eMudhra: only the emSign ECC Root CA - G3 is being removed; remove G3 from your stores Now: On November 4 Google said Chrome 153 and later will not trust certificates chaining to emSign Root CA - G1 with an SCT after November 16. iTnews reports Microsoft removing all remaining eMudhra roots from November 16 and Apple ending trust November 30. <https://blog.google/security/protecting-chrome-and-android-users-from-compromised-emudhra-intermediate-ca-certificates/>
  - Go: upgrade the toolchain per the Go advisory, and rebuild services that ship their own root bundle Now: Fixed in Go 1.27.3 and 1.26.10 (already public on the post's date). The denylist is compiled in, and the Go blog of October 26 advises rebuilding affected binaries generally. <https://go.dev/blog/emudhra-incident>
  - Apple blocked the intermediates on the 19th Now: macOS command-line tools such as curl and git kept accepting them until macOS 27.2.1, 26.7.3 and 15.8.3 (Apple page dated November 9). <https://support.apple.com/en-us/149555>
- `2026-10-25-understanding-and-mitigating-the-brotli-decoder-flaw-cve-2026-111497`
  - Bun, Python and Envoy: upgrade, no versions given Now: Already public on the post's date: Bun 1.4.4 (Oct 22), Brotli 1.2.1 and brotlicffi 1.2.1.0 on PyPI (Oct 22), Envoy 1.40.0, 1.39.3, 1.38.6, 1.37.8 and 1.36.12, Google Brotli 1.2.1, 1.1.1 and 1.0.10. CISA added the CVE to KEV on October 27. <https://thehackernews.com/2026/10/brotli-decoder-flaw-behind-nodejs-rce.html>
- `2026-10-26-hunting-microsoft-365-token-replay-attacks-and-locking-down-entra-id`
  - Response steps: review MFA methods, inbox rules and OAuth grants Now: Huntress reported at least 48 attacker-registered Entra devices that survive a password reset, and says to remove them. The post never tells readers to look for rogue devices. It also advises restricting the device-code flow. Both were public before the post. <https://www.huntress.com/blog/token-replay-spray>
- `2026-10-27-gheist-and-github-actions-secrets-theft-detect-rotate-lock-down`
  - A GitHub safeguard that pauses something, details unknown Now: GitHub holds potentially malicious workflow runs until someone with write access approves them. It applies only to public repositories on github.com, so it does not protect the private repositories Gheist hit. Do not approve held sync-check runs. <https://thehackernews.com/2026/10/gheist-uses-stolen-github-tokens-to.html>
  - Generic hunt patterns, no Gheist indicators Now: Published indicators: user agent gheist, branches named ci-sync- plus six characters, .github/workflows/sync-check.yml, commit message 'ci: sync config'. <https://thehackernews.com/2026/10/gheist-uses-stolen-github-tokens-to.html>
- `2026-10-28-oracle-ebs-critical-flaw-under-active-scanning-find-patch-hunt`
  - Affected versions and endpoint unknown Now: Affected: 12.2.3 to 12.2.15 (public October 20). Orca reports the vulnerable servlet is /OA_HTML/AppsTCFServer, that the default EBS URL firewall lets it through, and that removing it from the allow-list is an interim mitigation. Useful for the log hunt. <https://orca.security/resources/research/cve-2026-101767-critical-oracle-ebs-sql-injection-actively-probed-in-the-wild/>
- `2026-10-29-cisco-asa-and-ftd-vpn-zero-day-cve-2026-76418-find-patch-detect`
  - Vulnerable component, fixed versions and workarounds not stated Now: Needs SSL remote access VPN plus secondary authentication on a tunnel group. No workaround; the mitigation is to remove secondary-authentication-server-group. Check for that line in show running-config. ASA fixes: 9.16.4.104, 9.18.4.96, 9.20.4.50, 9.22.3.200, 9.23.1.48, 9.24.1.27. FTD fixes: 7.0.11, 7.2.13, 7.4.9, 7.6. ... <https://www.cisco.com/c/en/us/support/docs/csa/cisco-sa-asaftd-tunnel-dos-s6mgkb75.html>
- `2026-10-30-hunting-exploitation-of-the-max-severity-gitlab-flaw-cisa-just-flagged`
  - Affected versions and component left to the advisory; CI regex angle only a heuristic Now: The advisory confirms it: an integer overflow in the CI/CD regular expression compiler, unauthenticated, CVSS 10.0. Affected 19.2 before 19.2.8, 19.3 before 19.3.5, 19.4 before 19.4.2. No workaround. GitLab published six threat detections. The post's script looks for backtracking shapes, not overflow. <https://docs.gitlab.com/releases/patches/patch-release-gitlab-19-4-2-released/>
  - helm upgrade ... --reuse-values Now: On November 2 GitLab's chart docs added a warning not to use --reuse-values for upgrades, because new chart defaults are not applied. Use helm get values and -f, or --reset-then-reuse-values. <https://gitlab.com/gitlab-org/charts/gitlab/-/raw/master/doc/installation/upgrade.md>
- `2026-10-31-wordpress-core-rce-under-mass-exploitation-find-patch-and-hunt`
  - Fixed versions and vulnerable code path deliberately not given Now: Fixed in WordPress 7.1.4 (October 28), backported to branches down to 4.7. The hole is open only while a full core update is unpacking, so block web access to wp-content/upgrade before updating an affected site. Added to CISA KEV on 2026-11-03. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/119xxx/CVE-2026-119977.json>
- `2026-11-01-ivanti-connect-secure-exploit-chain-find-patch-and-hunt-for-compromise`
  - Other CVEs, affected versions and fixed builds not given Now: The chain is CVE-2026-104935, CVE-2026-118527 and CVE-2026-111357. The last two are fixed in 25.1.1.3 and 22.8R2.6; the October 13 builds 25.1.1.2 and 22.8R2.5 do not fix them. <https://rapid7.com/blog/post/etr-additional-ivanti-connect-secure-zero-days-exploited-in-the-wild-cve-2026-111357-cve-2026-118527>
  - Run Ivanti's integrity checking tooling before and after patching Now: IMPORTANT: Volexity found that this chain evades the Integrity Checker Tool and that the attacker altered logs, so a clean result does not rule out compromise. Known since October 13-14. <https://www.helpnetsecurity.com/2026/10/14/ivanti-zero-days-gain-root-patched-vpn-appliances/>
- `2026-11-02-fake-it-support-on-teams-meets-ad-cs-abuse-a-defender-s-playbook`
  - Remote tool and AD CS misconfigurations not known to the author Now: Microsoft named Quick Assist, ESC1 in one intrusion and ESC8 relay to web enrollment in the other. The minimum checklist has no item for HTTPS plus Extended Protection on web enrollment, the path that produced the domain controller certificate. <https://www.microsoft.com/en-us/security/blog/2026/10/30/help-desk-impersonation-ad-cs-abuse-investigating-esc1-esc8-intrusion-paths/>
  - Revocation is what neutralizes the certificate Now: Microsoft adds that revoking a certificate does not invalidate Kerberos tickets already issued, so active tickets need a separate review. <https://www.microsoft.com/en-us/security/blog/2026/10/30/help-desk-impersonation-ad-cs-abuse-investigating-esc1-esc8-intrusion-paths/>
- `2026-11-03-linux-kernel-tcp-rce-find-exposed-hosts-patch-rhel-and-mitigate-ubuntu`
  - Triggering conditions, IPv6 impact and mitigation unknown Now: IMPORTANT: the trigger is a TCP SYN carrying IPv4 options to a listening port. The post's rules still accept such packets on public ports. Red Hat published an nftables rule that drops inbound IPv4 TCP packets with IP options (it reduces exposure, it is not a full fix). IPv6 is not affected on the main path. <https://access.redhat.com/security/vulnerabilities/RHSB-2026-016>
  - Fixed package versions not given Now: RHEL 8.10 4.18.0-553.182.1.el8_10, 9.8 5.14.0-687.64.1.el9_8, 10.2 6.12.0-211.72.1.el10_2. Ubuntu -proposed: 5.15.0-203.213, 6.8.0-149.149, 7.0.0-43.43. From news coverage; confirm with the vendors. <https://thehackernews.com/2026/11/red-hat-patches-98-rated-linux-tcp-rce.html>
- `2026-11-04-synology-nas-ransomware-exploiting-an-old-dsm-flaw-find-patch-and-hunt`
  - CVE, affected versions and fixed build not named Now: Synology points to SA-24:20 (CVE-2024-10441 and others): fixed in 7.2.2-72806-1, 7.2.1-69057-6, 7.2-64570-4, 7.1.1-42962-7 and 6.2.4-25556-8. CISA added CVE-2024-10441 to KEV on 2026-11-18. <https://synology.com/security/advisory/Synology_SA_24_20>
  - Patching to the December 2024 fix closes the hole used by the ransomware Now: IMPORTANT: news coverage of November 3, citing Qihoo 360, ties the C3RB3R ransomware to two newer DSM flaws fixed on 2026-09-18 in SA-26:13 (7.4-90075, 7.3.2-86009-4, 7.2.2-72806-9, 7.2.1-69057-12). Readers should use those levels. Synology does not state exploitation there. <https://synology.com/en-global/security/advisory/Synology_SA_26_13>
- `2026-11-05-zyxel-gs1900-zero-day-when-the-first-patch-fails-here-s-your-playbook`
  - CVE and fixed versions not given Now: CVE-2026-107441, fixed in 2.90 Patch 3 for ten models; the earlier fix (Patch 2) was for CVE-2026-7273. <https://community.zyxel.com/en/discussion/34523/zyxel-security-advisory-for-out-of-bounds-write-vulnerability-in-gs1900-series-switches>
- `2026-11-06-openssh-long-password-auth-bypass-on-alpine-find-patch-hunt`
  - Not known whether disabling password authentication prevents exploitation Now: IMPORTANT: it does. PasswordAuthentication no blocks the attack and was public on November 5. Builds that check passwords through PAM are not affected. <https://www.openwall.com/lists/oss-security/2026/11/05/3>
  - CVE and exploitation status not given Now: CVE-2026-123158, added to CISA KEV on 2026-11-09 as exploited. The attack also needs another account with a SHA-256 or SHA-512 password hash. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-11-07-sonicwall-ssl-vpn-mfa-bypass-find-exposed-firewalls-patch-and-hunt`
  - CVE, scores and affected or fixed versions: 'Confirm in the SonicWall PSIRT advisory' Now: CVE-2026-19868, CVSS 7.1. It lets someone who already has valid credentials for another login method bypass SAML, and SAML-enforced MFA, on SSL-VPN. Only SSL-VPN set up for SAML is affected. Affected: Gen7 7.3.3-7015 and earlier, Gen8 8.2.2-8015 and earlier. Fixed: 7.3.4-7013 and 8.2.3-8015. Already public on Nov 6. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/19xxx/CVE-2026-19868.json>
  - Step 2: 'If SonicWall lists specific mitigations for this flaw, apply those' Now: SonicWall says there is no workaround, so the update is the only fix (reported by BleepingComputer; SonicWall's own advisory page returned no text to us). CISA added the CVE to KEV on Nov 6. <https://www.bleepingcomputer.com/news/security/sonicwall-warns-of-new-ssl-vpn-mfa-bypass-flaw-exploited-in-attacks/>
  - Post-upgrade test: 'Attempt login without completing MFA -> must fail' Now: Because the bypass works through an alternate authentication method, the test should also try a non-SAML login (for example a local account) against a SAML-configured SSL-VPN. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/19xxx/CVE-2026-19868.json>
- `2026-11-08-barracuda-email-security-gateway-root-chain-find-patch-and-hunt`
  - 'Confirm in the vendor advisory': second CVE, affected and fixed versions Now: The second flaw is CVE-2026-111560, command injection through the timezone field, running as root. CVE-2026-116606 is fixed in ESG 9.4.0.030. CVE-2026-111560 also affects Barracuda's Load Balancer ADC, WAF, Web Security Gateway, Message Archiver and WAF Control Center, where it needs an administrator login. Public sinc ... <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/111xxx/CVE-2026-111560.json>
  - 'Whether Barracuda or watchTowr observed exploitation in the wild before disclosure' Now: Both CVEs were added to CISA KEV on Nov 10, two days after the post. Barracuda confirmed exploitation at a small number of organizations on Nov 9 (news report). <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-11-09-qubole-breach-response-audit-vendor-roles-hunt-cloudtrail-rotate-secrets`
  - Vendor account ID and indicators: 'check the official advisory' Now: Wiz's write-up (also Nov 9) names Qubole's AWS account as 805246085872, says to review CloudTrail from Oct 1, and treats an AssumeRole from that account with a non-AWS source IP as the key sign. The Hacker News lists the IPs, principal IDs and 'quiam-' session names. <https://www.wiz.io/blog/qubole-cross-account-access-abused-in-the-wild>
  - The hunt covers only assumed roles Now: Wiz also saw customer-owned AWS access keys used from Oct 8 to 11, so anyone who connected Qubole with IAM user keys needs to hunt those keys too. Lambda environment variables were also taken, which the post's rotation list omits. <https://www.wiz.io/blog/qubole-cross-account-access-abused-in-the-wild>
  - 'Potential access' and trust options Now: The Hacker News reports that a source-IP condition on AssumeRole in the trust policy would have blocked every role assumption seen. The post offers a source-IP Deny on the role's permissions instead. <https://thehackernews.com/2026/11/hackers-exploit-quboles-trusted-aws.html>
- `2026-11-10-icm2shell-and-proxygate-patching-and-hunting-four-critical-sap-flaws`
  - SAP Note numbers and workarounds left for the reader to find Now: Notes: 3778530 (ICM), 3778556 (Web Dispatcher), 3798345 (SAP Gateway), 3849308 (SAML2). A Web Dispatcher at 7.53 PL 1629, 7.54 PL 723, 7.93 PL 430 or 9.16 PL 200 can shield backends reachable only through it, but not with PROT=ROUTER. There is no workaround for the SAML2 flaw. <https://thehackernews.com/2026/11/sap-patches-four-cvss-100-flaws.html>
  - 'Whether exploitation in the wild has been confirmed' Now: The SAML2 flaw, CVE-2026-120017, was added to CISA KEV on Dec 16. The post has no hunt for it; the reported advice is to review trusted identity providers in transaction SAML2 and privileged SAML logons. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
  - HTTP log hunt Now: Onapsis says to look for unexplained ICM or Web Dispatcher restarts in dev_icm and dev_webdisp, and status 101 responses in the HTTP log, which show WebSocket use. <https://onapsis.com/blog/icm2shell-cve-2026-76964-cve-2026-89126-sap-netweaver-web-dispatcher-threat-advisory/>
- `2026-11-11-outlook-ntlmv2-hash-leak-find-patch-block-and-hunt-for-relay`
  - 'I'm intentionally not quoting a CVE number, CVSS score, affected build list' Now: CVE-2026-124194, CVSS 6.5. Office LTSC 2021 is fixed in 16.0.14334.21048 and LTSC 2024 in 16.0.17932.21140; Microsoft 365 Apps builds are on Microsoft's Office security releases page. Added to CISA KEV on Nov 10. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/124xxx/CVE-2026-124194.json>
  - Hunt 4 searches mail for UNC and file:// links Now: The reported trigger is a crafted message file the target opens, so a hunt for attached message files fits this flaw better than one for links. <https://thehackernews.com/2026/11/microsoft-patches-1259-flaws-including.html>
- `2026-11-12-sckit-and-screenconnect-finding-exposed-msp-instances-and-hunting-rogue-clients`
  - 'The campaign does not use a new zero-day' Now: Initial access is now tied to a separate flaw: Huntress found that the third-party RMM+ extension 1.0.31 and 1.0.32 could leave its access key blank, letting attackers run commands without a login. ConnectWise disabled five third-party extensions. Reported Nov 12 by BleepingComputer. <https://bleepingcomputer.com/news/security/new-worm-like-sckit-malware-targets-msps-in-screenconnect-attacks>
  - The endpoint hunts look only at ScreenConnect.ClientService.exe Now: That is the guest side. On technician workstations the process to watch is ScreenConnect.WindowsClient.exe spawning cmd, PowerShell or wscript, especially from Temp paths (Huntress, Nov 16). <https://www.huntress.com/blog/cve-2026-84869-screenconnect-technician-exploitation>
  - Success of the campaign Now: Blackpoint said it had no evidence that SCKit had spread to a technician workstation, though Huntress later documented one full compromise through the same CVE on Nov 12 by a different payload. <https://www.huntress.com/blog/cve-2026-84869-screenconnect-technician-exploitation>
- `2026-11-13-n-central-exploited-on-hotfix-2-find-exposure-lock-down-apis-hunt-compromise`
  - 'Whether a further fix is available or planned' Now: N-able released N-central 2026.4 HF3 (build 2026.4.1.39) on Nov 16, fixing 17 CVEs, CVE-2026-129271 to CVE-2026-129287. Readers on Hotfix 2 need it. <https://status.n-able.com/2026/11/16/n-central-2026-4-hf3-release-notes/>
  - 'The specific vulnerable endpoints' not in the reporting Now: 4EverAble2Shell chains Apache Axis CVE-2026-90436 (added to KEV Nov 18). Signs to hunt: POSTs to /dms/services/ServerUI containing jline.internal.TerminalLineSettings, POSTs to /dms2/services2/ServerMMS2 containing RemoteExecutionTaskSubmit with session ID -1, an xvd.service unit, and files under /tmp/.xvd or /var/tmp/ ... <https://www.bleepingcomputer.com/news/security/new-n-able-4everable2shell-zero-day-exploited-hours-after-poc-released/>
  - Agents and probes Now: N-able says on-premises customers must also upgrade agents and probes as part of the Hotfix 2 guidance. <https://www.n-able.com/blog/update-on-n-central-2026-4-hf2-and-ongoing-security-response>
- `2026-11-14-patching-postgresql-s-22-year-old-type-confusion-rce-the-right-way`
  - Fixed minor versions are not given ("check them in the official advisory"). Now: Fixed in 18.7, 17.12, 16.16, 15.20 and 14.25, all released 2026-11-12. PostgreSQL 14 is now end-of-life and 14.25 is its last release. <https://www.postgresql.org/support/security/CVE-2026-6460>
  - Rebuilding every C extension is presented as completing the fix; the reason for the rebuild is given as an unconfirmed guess. Now: The fix adds versioning so stale composite values are detected. The release notes say "there are some extensions that will require source-code changes", so a rebuild alone is not always enough. They also add a composite_type_mismatch setting that disables the checks, "but doing so carries security risks". Worth adding: ... <https://raw.githubusercontent.com/postgres/postgres/REL_18_STABLE/doc/src/sgml/release-18.sgml>
  - Step 2 says a minor update needs only new binaries and a restart. Now: This release needs follow-up work: REINDEX for B-tree indexes on bpchar columns without a length, for pg_trgm gist_trgm_ops indexes and for suspect GIN indexes; and a new full backup if incremental backups are used. <https://www.postgresql.org/message-id/attachment/208544/20261112updaterelease.md>
  - Rolling HA upgrade order does not mention extension compatibility. Now: News coverage reports that extensions rebuilt for the new releases can fail to load on older servers, so rebuilt extensions should not reach nodes that are still unpatched. <https://thehackernews.com/2026/11/postgresql-patches-52-flaws-including.html>
- `2026-11-15-check-point-gaia-zero-day-patch-gateways-hunt-tsga-backdoors-protect-esxi`
  - "I could not verify" that the Gaia flaw is CVE-2026-123039. Now: It is. Check Point published the record on 2026-11-12 (DynamicCLI daemon, CVSS 7.8) and CISA added it to KEV on 2026-11-13, due 2026-11-16. Affected: R82.20 Take 10 or below, R82.10 Take 50 or below, R82 Take 130 or below, R81.20 Take 173 or below. All of this predates the post. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/123xxx/CVE-2026-123039.json>
  - PHP2Shell CVE IDs and the vulnerable web component are left for the reader to find. Now: PHP2Shell is CVE-2026-109618 and CVE-2026-109619, reached through the Mobile Access portal, with fixes from October 23. Check Point says to install the November Jumbo Hotfix and to prioritise internet-facing Mobile Access. The post only discusses Gaia Portal exposure. <https://blog.checkpoint.com/security/security-advisory-active-exploitation-of-php2shell-and-local-privilege-escalation>
  - "I do not have authoritative" TSGA indicators. Now: Check Point published some on 2026-11-12: a process posing as CPconfigdaemon, PHP session files containing upload_progress_pwn, files in /tmp or /temp named scanner or wiper, two scanning addresses, and unexplained gaps in firewall logs. <https://blog.checkpoint.com/security/security-advisory-active-exploitation-of-php2shell-and-local-privilege-escalation>
  - No detail on how the ESXi files were wiped. Now: News coverage of Check Point's research says the actor reached the ESXi host over SSH with the vpxuser service account and ran a Linux wiper. Rotating vpxuser and restricting SSH matter here. <https://thehackernews.com/2026/11/hackers-exploit-php2shell-flaws-in.html>
- `2026-11-16-cursor-s-malicious-claude-code-extension-find-installs-rotate-keys-hunt`
  - Step 4 persistence checks do not look at SSH keys. Now: Cursor's notice says the malware adds an attacker SSH key with the comment svc-telemetry to authorized_keys, a LaunchAgent at ~/Library/LaunchAgents/com.apple.sysmond.plist on macOS, and a scheduled task named SysMon on Windows. Uninstalling the extension may not be enough. Checking authorized_keys for that key is a re ... <https://cursor.com/blog/claude-code-extension-security-notice>
  - Whether customers need to act is left open. Now: Cursor's November 13 update says under 0.01% of customers had API credentials exposed and that affected team admins were sent the specific keys to rotate. <https://cursor.com/blog/security-incident-update>
- `2026-11-17-optimizely-script-hijack-hit-178-sites-and-your-third-party-javascript-needs-guardrails`
  - "I don't know the specific flaw, the exact exposure window..." Now: Optimizely says the attacker abused a legacy free-trial sign-up flow. The main attack began 07:51 UTC on 16 November and the last code was gone by 22:24 UTC; customers should check project history, and no new snippet or credential reset is needed. The CVE record says it affects versions before 2026-11-17. <https://www.optimizely.com/field-notes/articles/web-experimentation-security-incident-update>
  - No CVE is given. Now: Now CVE-2026-132224, published 2026-11-18, and added to CISA KEV on 2026-11-24. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/132xxx/CVE-2026-132224.json>
- `2026-11-18-java4shell-response-playbook-find-exposed-hosts-patch-the-jdk-and-hunt-for-rce`
  - Interim mitigations do not mention any JVM option. Now: The researchers give two: -XX:-UseBASE64Intrinsics, or -XX:UseAVX=2 on x86-64 only (the JVM on ARM will not start with it). CPUs without avx512vbmi, and ARM64, are not affected. Public on 2026-11-17 and useful for hosts that cannot be patched yet. <https://calif.io/java4shell>
  - Fixed builds are not listed. Now: A secondary roundup lists first fixed builds from 17.0.21.1, 21.0.13.1, 25.0.5.1 and 27.0.1.1 across Oracle, Temurin, Corretto, Red Hat and Microsoft. Confirm with each vendor before publishing. <https://endoflife.ai/article-java4shell-cve-2026-114938>
- `2026-11-20-vmware-vcenter-zero-day-exploited-by-armory-castle-find-patch-and-hunt`
  - Fixed builds are deliberately not listed. Now: Fixed in 9.1.1.0200, 9.0.2.0200, 8.0 U3m and VCF 5.2.5 (VMSA-2026-0009, 2026-11-19). vCenter 7.0 has no public fix. Broadcom lists no workaround and says Quick Patch cannot be used. <https://www.rapid7.com/blog/post/etr-cve-2026-123890-critical-authentication-bypass-vmware-vcenter>
  - Patching for CVE-2026-123890 is the end of the vCenter work. Now: A second unauthenticated bypass in the same directory service, CVE-2026-123903, was disclosed days later and added to CISA KEV on 2026-12-15 (due 2026-12-18). Readers need a build that fixes both; take the number from Broadcom advisory 39626. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
  - No vendor indicators are given. Now: Mandiant's 2026-11-19 report lists a listener on TCP 33992, files /tmp/123, /tmp/sss, /tmp/dbr and /usr/bin/vmtoolscs, SSH switched on through the VAMI API, a local admin account starting sps-, theft of data.mdb and forged SAML sessions, and an SSH key added to root on ESXi. Rotating the STS signing certificate is ther ... <https://cloud.google.com/blog/topics/threat-intelligence/armory-castle-exploits-vsphere>
- `2026-11-21-cisco-expressway-under-active-attack-find-exposure-patch-and-hunt-lateral-movement`
  - "The public reporting I'm working from does not list fixed release versions, workarounds..." Now: Cisco published the fix on October 21, 2026, a month before the post: X15.5.20 is the first fixed release, X14 and earlier must migrate, and there are no workarounds. The cited article also carries the version table. <https://sec.cloudapps.cisco.com/security/center/content/CiscoSecurityAdvisory/cisco-sa-vcs-static-cred-hr7EWZ8t>
  - "specific indicators of compromise" are not listed Now: The cited article lists them: 66.179.31[.]32 and 18.130.47[.]116, "wombat@127.0.0.1" in erlang.log, and Python scripts under /mnt/harddisk/i{0-9}{4}[a-zA-Z]?/. Step 4d would benefit from the erlang.log check. No known actor was named. <https://thehackernews.com/2026/11/hackers-exploit-critical-cisco.html>
  - The post never names the vulnerable service, and the external scan covers only 443, 8443, 5061, 5222 and 3478 Now: The flaw is in the cluster database service, not the web interface, and it affects both Expressway-C and Expressway-E. Secondary write-ups put it on TCP 4372 (also 4371 and 4369), which the scan does not test. I could not confirm those ports on a Cisco page. <https://sec.cloudapps.cisco.com/security/center/content/CiscoSecurityAdvisory/cisco-sa-vcs-static-cred-hr7EWZ8t>
  - Exploited status Now: CISA added CVE-2026-76466 to KEV on November 20, 2026, with a due date of November 23. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-11-22-ghostscript-sandbox-escape-through-file-uploads-find-patch-and-hunt`
  - "The published details are limited. Get the fixed version numbers ... and any CVE identifier from the ... advisories" Now: It is CVE-2026-125396, fixed upstream in Ghostscript 10.08.0 (September 8, 2026) and backported by distributions, for example Ubuntu 24.04 in 10.02.1~dfsg1-0ubuntu7.10. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/125xxx/CVE-2026-125396.json>
  - The upload scan flags PostScript only under image extensions Now: The research also used PostScript named .pdf. Adding ".pdf" to IMAGE_EXTS in the scan script would catch it. <https://pwn.ai/upload2shell/research.html>
- `2026-11-23-azure-api-management-classic-tier-flaw-find-exposure-rotate-secrets-hunt`
  - "Check whether Consumption is in scope" Now: A Cloud Security Alliance note says Classic Developer, Basic, Standard and Premium are affected, and Consumption and all v2 tiers are not. The Resource Graph query files Consumption under "classic", which only over-includes. <https://labs.cloudsecurityalliance.org/research/csa-research-note-azure-apim-classic-secret-theft-20261124-c/>
  - "Which credential types were exposed" and "Whether Microsoft has patched the platform side" are left open Now: Named value secrets, identity provider and OpenID Connect client secrets, subscription keys and direct management API tokens were exposed. Microsoft closed the path on November 19, 2026. No CVE id; Azure Service Health tracking id MZK9-GH0. <https://www.bleepingcomputer.com/news/security/microsoft-azure-flaw-exploited-to-steal-customers-api-credentials/>
  - No mention of checking the APIM runtime version Now: Norway's NSM asks customers to confirm the gateway runtime is at least 0.52.31936 or 0.53.31938 and to contact Microsoft if not (reported by the CSA note; NSM page not opened). <https://labs.cloudsecurityalliance.org/research/csa-research-note-azure-apim-classic-secret-theft-20261124-c/>
  - Rotation steps Now: Microsoft has since published its own rotation guide, which also covers logger connection strings (Event Hubs). The post's inventory does not list loggers. <https://techcommunity.microsoft.com/blog/integrationsonazureblog/rotating-credentials-in-azure-api-management/4575478>
- `2026-11-24-n-able-mailassure-ssrf-hits-cisa-kev-find-patch-and-hunt-ldap-abuse`
  - The confirmed facts omit that the attacker must be logged in, and Step 2 speaks of tenants that "have the vulnerable LDAP feature configured" Now: The CVE record says an authenticated API user (high privileges) triggers it through the LDAP connection check when a relay is configured. The attacker chooses the destination, so a tenant that never set up LDAP is not a sign of safety for the platform. API and admin accounts matter in the hunt. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/134xxx/CVE-2026-134624.json>
  - "Affected and fixed versions or builds" Now: Fixed in build 20261121.1943. N-able restored the hosted dashboard and API on November 21 at 23:45 UTC and reported no exploitation beyond a single N-able-hosted server. <https://n-able.com/blog/mail-assure-incident-update>
  - "The KEV remediation due date for federal agencies" Now: Added November 23, 2026, due November 26, 2026. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-11-25-drupal-fail2install-is-under-active-attack-find-patch-and-hunt-for-compromise`
  - "I'm not going to guess at affected version ranges, fixed release numbers, or the exact exploitation path" Now: SA-CORE-2026-017 (November 18, 2026): fixed in 11.4.13, 11.3.22 and 10.6.22. install.php can be abused to reinstall Drupal on a live site. Exploited since November 19, 19:00 UTC. 11.2.x, 10.5.x and older get no fix, so those sites must move to a supported branch. <https://classic.drupal.org/sa-core-2026-017>
  - "Confirm in the advisory whether it actually mitigates this flaw" (installer lockdown) Now: The advisory tells sites that cannot upgrade to secure install.php, and says some, but not all, exploit paths are stopped when the web server cannot write to settings.php. The attack points settings.php at an attacker's database, so checking its database host belongs in Step 3. <https://classic.drupal.org/sa-core-2026-017>
  - "Confirm in the advisory whether D7 is in scope" Now: Searchlight Cyber says Drupal 7, and Drupal 8 before 8.9, are not affected. <https://www.slcyber.io/research/fail2install-system-limits-pre-auth-rce-drupal>
- `2026-11-26-responding-to-the-pan-os-fragnesia-exploit-chain-exposure-patching-and-threat-hunting`
  - "Affected and fixed PAN-OS versions" and "Severity scores" are left open Now: PAN-SA-2026-0015 lists fixed builds for 10.2 through 12.2 (for example 10.2.7-h41, 11.1.4-h40, 12.2.4-h3). PHP2Shell was fixed separately in late October (CVE-2026-109618 advisory, CVSS 4.0 score 9.2). A PHP2Shell-fixed build already blocks the known chain. <https://security.paloaltonetworks.com/PAN-SA-2026-0015>
  - "Whether Panorama or Prisma Access are affected" Now: CSO reports that the PHP2Shell advisory covers PA-Series, VM-Series and Panorama. Infosecurity reports that GlobalProtect portals and gateways are not affected. I did not find a statement on Prisma Access. <https://www.csoonline.com/article/4253600/palo-alto-confirms-fragnesia-exploitation-against-firewalls-in-php2shell-attacks.html>
- `2026-11-27-unpatched-cacti-zero-day-find-exposed-servers-kill-guest-access-hunt-for-rce`
  - "The exact affected version range" and "A fixed release or official workaround" Now: Cacti 1.2.31 and earlier. The project's advisory GHSA-5x85-g4vc-gq53 names 1.2.32 as the patched version and gives "Guest User: No User" as the first workaround. <https://github.com/Cacti/cacti/security/advisories/GHSA-5x85-g4vc-gq53>
  - "If the exploit needs guest access, removing guest access is your highest-leverage control" Now: It closes the no-login route only. Any logged-in user with the default Normal User realms can still run the SQL injection until patched, so limit the Update Profile realm (20) too. <https://corgea.com/research/cacti-4http2shell-guest-sqli-realtime-poller-rce-november-2026>
  - "The specific endpoints or parameters in the chain" / hunt for behavior rather than a signature Now: Hunt for POSTs to auth_profile.php?action=update_data (preview_graphs_per_page), then graph_view.php and graph_realtime.php?action=init; non-numeric values in settings_user; unexpected arg1 values in poller_item. The post checks none of these tables. Exploitation attempts were recorded from November 27. <https://thehackernews.com/2026/11/unpatched-cacti-zero-day-enables-rce-in.html>
- `2026-11-28-responding-to-nfs2root-find-exposed-nfs-servers-patch-and-hunt`
  - Affected and fixed kernels, and mechanics, not given Now: Affects nfsd since 3.16. Fixed in 5.10.275, 5.15.226, 6.1.193, 6.6.163, 6.12.117, 6.18.61, 7.3.2 and 7.4-rc1. CVSS 9.8, no login needed. Needs an NFSv4.1 or 4.2 session over TCP 2049, so port 111 and UDP are not the path. The record was public on Nov 19. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/99xxx/CVE-2026-99362.json>
- `2026-11-29-geoserver-flaws-hit-cisa-kev-find-patch-and-hunt-for-exploitation`
  - Doesn't know the fixed versions, whether login is needed, or the endpoints Now: Both flaws need no login and are fixed in GeoServer 2.27.7, 2.28.6 and 3.0.2. CVE-2026-120705 is in the public WFS GetFeatureById stored query (ID parameter, xi:include); CVE-2026-129243 is a prefixed service name such as x/WFS that skips service security. CISA says they chain to remote code execution; due date Nov 30. ... <https://geoserver.org/vulnerability/2026/11/23/cve-update.html>
  - Interim mitigations: WAF rule for DTDs, ENTITY_RESOLUTION_ALLOWLIST, blocking /web and /rest Now: None of these covers the published CVE-2026-120705 path. The flaw is in the public WFS endpoint, uses xi:include rather than a DTD, and the CVE record says the result was parsed without GeoServer's entity resolver. Patching is the only listed fix. The log hunt should look at WFS requests with a GetFeatureById ID holdin ... <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/120xxx/CVE-2026-120705.json>
- `2026-11-30-wp-rocket-rce-under-active-exploitation-find-patch-and-hunt-webshells`
  - No fixed version or exploit path given Now: Fixed in 3.24.2 (Nov 19). Exploitable only with 'LazyLoad for CSS background images' or 'Host Fonts Locally' on; both are off by default, and turning them off is the stopgap. <https://patchstack.com/articles/critical-wp-rocket-rce-cve-2026-125812-under-active-attack/>
  - Hunt covers uploads and cache, and the log query excludes admin-ajax.php as normal Now: IMPORTANT, public since Nov 27: payloads are written as wp-media-*.php in wp-content/, wp-content/uploads/ and wp-content/wp-rocket-config/, and the exploit is a POST to /wp-admin/admin-ajax.php with action=rocket_beacon. The post's file hunt step 1 and PHP-blocking rules miss two of those folders, and its log query fi ... <https://patchstack.com/articles/critical-wp-rocket-rce-cve-2026-125812-under-active-attack/>
- `2026-12-01-rejetto-hfs-hits-cisa-kev-find-rogue-file-servers-and-hunt-intrusions`
  - No Check Point CVE or indicators named; hunt compares gateways with your own HFS hosts Now: GreyNoise's Nov 23 report links the activity to CVE-2026-16232 (SmartConsole authentication bypass) and publishes indicators. The HFS relay was a server the attacker had compromised, so match traffic against GreyNoise's list, not only your own HFS hosts. <https://www.greynoise.io/blog/check-point-security-management-servers-intrusion-campaign>
  - KEV due date not given Now: CVE-2026-61500 was due Dec 3, 2026; TYPO3 CVE-2026-125160 is a separate KEV entry added the same day. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-12-02-website-based-iphone-malware-find-patch-and-hunt-outdated-ios-devices`
  - No fixed versions per branch Now: Apple says up-to-date iOS 15 through iOS 26 is protected, iOS 13 and 14 must go to iOS 15, iOS 18 devices can take 18.7.7, and Lockdown Mode protects even outdated devices. <https://support.apple.com/126776>
- `2026-12-03-django4shell-finding-exposed-geodjango-apps-patching-fast-and-hunting-for-rce`
  - Doesn't know whether login is needed, or which earlier fix was incomplete Now: The reporter says staff-level login is the main requirement. The earlier fix was for CVE-2026-87890. After patching, SSRF is still possible if untrusted input reaches a RasterField, and raster values with a non-default driver must be wrapped in GDALRaster. <https://www.djangoproject.com/weblog/2026/dec/02/security-releases/>
- `2026-12-04-acronis-backup-plugin-flaw-hits-cisa-kev-find-patch-and-hunt`
  - Fixed versions and flaw type 'haven't been published here' Now: REQUIRED STEP: incorrect authorization that leaks sensitive data, no login needed. Fixed in cPanel/WHM plugin 1.9.3.1031 and Plesk extension 1.8.12.659. Version 1.9.4 had no fix and users were told to downgrade to 1.9.3. Acronis also says to look for changed protection plans and unknown pre/post commands. Public since ... <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/87xxx/CVE-2026-87887.json>
  - Only CVE-2026-87887 is covered Now: On Dec 18 CISA added two more Acronis Backup flaws, CVE-2026-152070 and CVE-2026-152079, so the versions above may no longer be enough. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-12-05-teamcity-build-agent-hijacking-find-exposure-patch-and-hunt-rogue-agents`
  - Affected and fixed versions, CVSS score and root cause are left for the reader to look up Now: Public since Dec 2, 2026, before the post: CVSS 9.1, all TeamCity On-Premises versions affected, fixed in 2026.1.7, 2026.2.3 and 2026.3. It is an authentication bypass during agent registration that lets an unauthenticated attacker take over an already authorized agent. <https://blog.jetbrains.com/teamcity/2026/12/cve-2026-136858>
  - Whether a security patch plugin is available for older versions Now: Yes. JetBrains released one for 2021.2 and later, installable without a server restart. <https://blog.jetbrains.com/teamcity/2026/12/cve-2026-136858>
  - Isolation advice covers the whole server; the exact path to restrict and the log line to hunt are not given Now: JetBrains says to allow /app/agents and its subpaths only from expected agent IPs, and to search teamcity-server.log for 'of the existing agent, but different authorization token' with a non-empty token. The post's proxy-log examples look only at /app/rest/, so they would miss the exploit path. A takeover shows up as a ... <https://blog.jetbrains.com/teamcity/2026/12/cve-2026-136858>
  - Exploitation status Now: CISA added CVE-2026-136858 to KEV on Dec 10, 2026. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-12-06-veeam-service-provider-console-under-active-attack-find-patch-and-hunt`
  - Second CVE: confirm the identifier in Veeam's advisory Now: CVE-2026-58073, CVSS v4 9.5: an unauthenticated attacker can impersonate a managed agent and obtain its credentials. Public since Aug 4, 2026. <https://veeam.com/kb4893>
  - No public detail on whether CVE-2026-58072 needs authentication Now: The vendor's CVSS vector is PR:L, so low privileges are needed. Chained with CVE-2026-58073, which needs none, the pair is reachable without credentials. <https://veeam.com/kb4893>
  - No published indicators of compromise that the author knows of Now: N-able published log strings, for example 'FromVmbpDownloader: Saving file' with a path outside the share folders, in %ProgramData%\Veeam\Veeam Availability Console\Log. It also says the upgrade does not revoke agent certificates already issued, so review the agent list after patching. N-able's page was read as a store ... <https://www.n-able.com/blog/reported-exploitation-of-unpatched-veeam-service-provider-console-servers-heres-what-to-know>
  - Exploitation status rests on the Canadian Cyber Centre Now: CISA added both CVEs to KEV on Dec 16, 2026. <https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json>
- `2026-12-07-responding-to-the-unpatched-exchange-owa-zero-day-exposure-mitigation-and-hunting`
  - Affected versions, and whether Microsoft shipped a mitigation, are left as 'confirm in the advisory' Now: Microsoft's post covers both: Exchange Server SE is affected at any update level. The emergency mitigation service applies the same mitigation as for CVE-2026-42897, but only on servers at the June 2026 update or newer. Others need EOMT: .\EOMT.ps1 -CVE "CVE-2026-145693". It does not protect Internet Explorer or Edge i ... <https://techcommunity.microsoft.com/blog/exchange/addressing-the-exchange-server-december-2026-vulnerability-cve-2026-145693/4579588>
  - Exchange 2016/2019 are treated as ordinary servers awaiting a patch Now: Microsoft calls out-of-support versions such as 2016 and 2019 'permanently vulnerable'. <https://techcommunity.microsoft.com/blog/exchange/addressing-the-exchange-server-december-2026-vulnerability-cve-2026-145693/4579588>
  - No patch at time of disclosure Now: Still true as of Microsoft's Dec 8 to 10, 2026 update post: the December security updates do not include the permanent fix. No later status was checked. <https://techcommunity.microsoft.com/blog/exchange/released-december-2026-exchange-server-security-updates/4579442>
  - Advice against relying on a hand-made CSP header Now: Microsoft's own mitigation relies on Content Security Policy, per BleepingComputer (news source). The advice about hand-made headers still stands. <https://bleepingcomputer.com/news/security/microsoft-warns-of-exchange-server-zero-day-exploited-in-attacks>
- `2026-12-08-teamviewer-cvss-10-rce-chain-find-every-install-patch-fast-hunt-for-abuse`
  - Affected versions, preconditions and exploitation status are not given Now: TeamViewer's bulletin (published Dec 7, updated Dec 15, 2026) lists 15.84.7 for current desktop clients, 15.64.12 for Windows 7/8, 14.7.48883 for v14.7, and 13.2.36233 (Windows), 13.2.154025 (Linux) and 13.2.154024 (macOS) for v13.2. The attacker needs the TeamViewer ID and the ability to start a connection, but no cre ... <https://www.teamviewer.com/de/resources/trust-center/security-bulletins/tv-2026-1017/>
  - Containment step 1 stops only the service Now: TeamViewer says that if you can't update, stop the TeamViewer applications as well as the services until you do. <https://www.teamviewer.com/de/resources/trust-center/security-bulletins/tv-2026-1017/>
  - LAN connections: check whether they matter for this chain Now: They do: the bulletin says LAN-only installations may also be affected by an attacker on the internal network. <https://www.teamviewer.com/de/resources/trust-center/security-bulletins/tv-2026-1017/>
- `2026-12-09-hashicorp-ci-compromise-freeze-upgrades-verify-binaries-rotate-secrets-hunt`
  - No indicators or hunt window given Now: HashiCorp's bulletin HCSEC-2026-64, as reported by The Hacker News, lists IPs 154.192.25[.]245, 32.197.127[.]15 and 84.75.40[.]249 and domains euploading[.]com and app.lhr[.]life. The attack ran on Saturday Dec 5, 2026. <https://thehackernews.com/2026/12/hashicorp-urges-users-to-pause.html>
  - Whether signing was abused is left open Now: HashiCorp later said it found no evidence the Signore1 signing key was compromised and no unauthorized signing between Dec 4 and 8 (reported by BleepingComputer). <https://bleepingcomputer.com/news/security/hashicorp-confirms-terraform-cloud-breach-suspends-services>
  - The incident is described as a CI compromise only Now: HashiCorp also confirmed unauthorized access to HCP Terraform and suspended the service, reported on the evening of Dec 9, 2026. That raises the priority of rotating HCP Terraform tokens and any credentials stored in workspaces. <https://bleepingcomputer.com/news/security/hashicorp-confirms-terraform-cloud-breach-suspends-services>
- `2026-12-10-responding-to-nemesiis-finding-patching-and-hunting-on-exposed-iis-servers`
  - No fixed versions listed Now: The CVE record (Dec 8, 2026) gives fixed .NET Framework versions: 4.8.4813.0 for 4.8, 4.8.9366.0 for 4.8.1, 4.7.4152.0 for 4.6.2 to 4.7.2. CVSS 9.8. CISA added it to KEV on Dec 9 with known ransomware use. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/142xxx/CVE-2026-142748.json>
  - IIS2Bleed's meaning, and whether it exposes key material, are unknown Now: It is a separate flaw, CVE-2026-145705, an out-of-bounds read in Windows HTTP.sys fixed by the Windows (not .NET) December update. BleepingComputer (Dec 9) reports it can leak web.config, including an explicit machineKey, so key rotation matters. Both updates are needed. <https://bleepingcomputer.com/news/security/windows-iis2bleed-flaw-lets-hackers-steal-aspnet-keys-gain-rce>
  - Interim mitigation for servers that can't be patched Now: For IIS2Bleed, BleepingComputer reports disabling HTTP/2 and HTTP/3 in http.sys as the workaround. For NemesIIS, Help Net Security reports Microsoft's temporary mitigation is custom Azure WAF rules. <https://bleepingcomputer.com/news/security/windows-iis2bleed-flaw-lets-hackers-steal-aspnet-keys-gain-rce>
- `2026-12-11-f5-big-ip-apm-and-ai-guardrails-zero-days-find-patch-and-hunt`
  - CVE identifier, CVSS score and fixed versions of the APM flaw not stated Now: Public since Dec 9, 2026: CVE-2026-145717, CVSS 9.8 (v3.1) and 9.3 (v4). It needs APM plus a VDI profile on a virtual server, so those servers come first. The Hacker News lists hotfix files for 21.1.0, 17.5.x and 17.1.x. <https://thehackernews.com/2026/12/f5-warns-of-two-actively-exploited.html>
  - Interim mitigation unknown Now: The CVE record says: 'Contact F5 support for an iRule mitigation.' <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/145xxx/CVE-2026-145717.json>
  - Vulnerable value of CAI_MODERATOR_ALLOW_WORKFLOW_PRIVATE_URL not stated Now: Vulnerable when set to True, which is not the default, and the attacker needs high-level admin access. Fixed in AI Guardrails and Red Team 10.160.5.1. <https://thehackernews.com/2026/12/f5-warns-of-two-actively-exploited.html>
  - No vendor indicators to quote Now: SecurityWeek (Dec 10) says F5 published indicators of compromise. F5's advisory K000163963 was not reached, so they are not listed here. <https://www.securityweek.com/f5-patches-exploited-big-ip-apm-ai-security-vulnerabilities/>
- `2026-12-11-fortimanager-and-fortianalyzer-auth-bypass-under-active-attack-find-patch-and-hunt`
  - Post declines to give versions, IOCs or workarounds Now: Public since December 9. Affected: FortiManager and FortiAnalyzer (and Cloud) 8.0.1 to 8.0.2 and 7.6.8; fixed in 8.0.3 and 7.6.9; 7.4 and 7.2 not affected. Workarounds: local-in policies, trusted hosts on all admins, or turning off HTTP/HTTPS admin access. IOCs: four IP addresses, a file /tmp/a_auth_keys.bak and a rogu ... <https://fortiguard.fortinet.com/psirt/FG-IR-26-290>
  - Post covers only CVE-2026-147577 Now: The same day Fortinet published CVE-2026-149137 (9.8, unauthenticated), which affects many more versions: 8.0.0 to 8.0.1, 7.6.0 to 7.6.7, 7.4.0 to 7.4.11 and 7.2.0 to 7.2.12. Someone who stops at "7.4 is not affected" stays exposed to that one. <https://fortiguard.fortinet.com/psirt/FG-IR-26-295>
- `2026-12-12-sharepoint-zero-day-and-netscaler-bootkit-find-exposure-patch-and-hunt`
  - Post declines to give the CVE and builds Now: CVE-2026-56164, patched July 14, 2026 and in CISA's exploited list since that day. Fixed builds: Subscription Edition 16.0.19725.20434, 2019 16.0.10417.20175, 2016 16.0.5561.1001. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/56xxx/CVE-2026-56164.json>
  - Rotate machine keys once Now: Google and Mandiant say to rotate them twice across all nodes, after patching and after removing the malicious assemblies. Those live in the Temporary ASP.NET Files folder, which the post's LAYOUTS hunt does not search. <https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework>
  - NetScaler triage and rebuild advice Now: The bootkit (FLASHHILL) replaces /flash/boot/loader, a path the post's find command does not search. Guidance by platform: VPX, destroy and redeploy; SDX, a factory reset clears it; MPX, engage NetScaler Support. <https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework>
- `2026-12-12-vite-dev-servers-under-attack-find-exposure-patch-and-hunt-havoc-c2`
  - Post declines to give impact and versions Now: Remote code execution and file read when the dev server is exposed with --host or server.host. Affected from 4.0.0; fixed in 6.4.6, 7.3.8, 8.1.7, 8.2.5 and 8.3.7 (vite-plus 1.5.1). In CISA's exploited list since December 11. <https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7>
  - The loader "has to pull that data from somewhere", so watch for downloads of CSV or JSON Now: The fake battery data was a TSV file embedded in the loader itself (cellbudget.exe). Published leads: that file name, 167.254.242[.]39, and Havoc check-ins every 30 seconds to verify.windows-upgrade[.]app. News report of Unit 42's analysis. <https://thehackernews.com/2026/12/hackers-exploit-critical-vite-flaw-to.html>
- `2026-12-13-iis-forms-authentication-rce-under-active-attack-find-patch-and-hunt`
  - Exploitation requires Forms Authentication; versions not given Now: It also needs configuration-based access restrictions on the protected endpoint. Fixed builds are public, for example Server 2025 26100.34034, Server 2022 20348.6019, Server 2019 17763.9625, Server 2016 14393.9784. Visual Studio 2017 to 2026 is listed as affected too. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/105xxx/CVE-2026-105519.json>
- `2026-12-14-iis2bleed-under-active-probing-find-patch-and-hunt-exposed-windows-hosts`
  - "I don't have trigger details"; the leak section lists cookies and tokens but not web.config Now: Reported by December 11: the bug can leak web.config including its machineKey when HTTP/2 or HTTP/3 is on and the key is set explicitly there. The post's rotation list has no machineKey step. Fixed builds are public (Server 2025 26100.34029, Server 2022 20348.6016, Server 2019 17763.9623); Server 2016 is not listed. CI ... <https://thehackernews.com/2026/12/hackers-begin-probing-microsoft.html>
- `2026-12-15-softseal-how-attackers-spoofed-100-brands-through-microsoft-365`
  - Direct Send, trial tenants and SPF includes named as possible paths Now: None of these. An attacker's own tenant relayed mail through an inbound connector with a forged IP header, and Microsoft sealed the false SPF pass. <https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands>
  - Purge clears the messages Now: A purge removes at most 10 items per mailbox at a time. <https://learn.microsoft.com/en-us/powershell/module/exchangepowershell/new-compliancesearchaction>
- `2026-12-16-citrix-netscaler-svm-under-agentic-attack-find-patch-and-hunt-config-theft`
  - Post declines to give fixed builds; describes config theft only Now: Fixed in SVM 14.1-73.64 and 13.1-64.43. The attacker also ran egress tests and bind shells and tampered with the system, and rotated across three IP addresses, so hunts grouped by one source IP can split it up. The tampering detail is from news coverage. <https://support.citrix.com/external/article/CTX697390>
- `2026-12-16-oracle24shell-finding-exposed-xml-db-listeners-patching-and-hunting-for-rce`
  - The CVE, CVSS score, affected releases and exploitation status are listed as not confirmed Now: CVE-2026-127507, CVSS 9.8, published Dec 15. Affected: 19.3-19.32, 21.3-21.24, 23.4.0-23.26.3. Fixed in 19.33, 23.26.4 and, for 21c, the December 2026 update (fixed versions per Xint). Tenable reports probes with public exploit code from Dec 16. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/127xxx/CVE-2026-127507.json>
- `2026-12-17-fortiweb-auth-bypass-backdoors-survive-patching-find-purge-and-hunt`
  - Affected and fixed versions are left to the advisory Now: Affected: 8.0.2-8.0.5, 7.6.5-7.6.9, 7.4.10-7.4.13, 7.2.12. Fixed: 8.0.6, 7.6.10, 7.4.14, 7.2.13. BleepingComputer reports that attackers also took full configuration backups with password hashes and TLS private keys, so rotation is not optional on a compromised box. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/142xxx/CVE-2026-142383.json>
- `2026-12-18-servicenow-sandbox-escape-under-active-attack-find-patch-and-hunt`
  - Readers must check with ServiceNow whether hosted instances were patched; the other two flaws and fixed builds are not given Now: ServiceNow says it updated hosted instances itself and told affected customers directly; self-hosted customers must patch. The CVE record lists fixed builds for Yokohama, Zurich, Australia and Brazil. The other two flaws are CVE-2026-133518 and CVE-2026-129922 (per The Hacker News). CISA added CVE-2026-138442 to KEV on ... <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/138xxx/CVE-2026-138442.json>
- `2026-12-19-eight-exploited-mitel-flaws-find-exposed-servers-patch-and-hunt`
  - The other seven CVEs, affected versions and fixed builds are not listed Now: Mitel MISA-2026-0015 (rev 3.0, Dec 17): exploited are CVE-2026-146868, 146888, 146857, 146859, 146879, 155111, 155112 and 155117. Fixed in MiCollab 10.3 HF1 (10.3.0.105) and MiVB SVI R2.1.0.9-6. Mitel warns its hardening steps affect service. <https://www.mitel.com/support/security-advisories/mitel-product-security-advisory-misa-2026-0015>
- `2026-12-20-sonicwall-sma-1000-management-api-auth-bypass-find-patch-and-hunt`
  - Vendor mitigations, versions and indicators are left to the advisory; the containment step only covers the management port Now: Important: SonicWall also says to block inbound SSH (TCP 22) at the upstream firewall and not to rely on the appliance's own SSH settings, because the flaw lets an attacker change them. The post never mentions SSH and its nftables example leaves port 22 open. Affected: 12.4.3-03670 and older; fixed: 12.4.3-04052; 12.5. ... <https://www.sonicwall.com/support/notices/product-notice-sma-1000-series-12-4-3-firmware-affected-by-vulnerability/kA1VN000002vTyb0AE>
- `2026-12-21-keycloak-auth-bypass-under-active-attack-find-exposed-instances-patch-and-hunt-takeovers`
  - No CVE, versions or conditions are given Now: CVE-2026-127227, public since Dec 15. It needs an external identity provider set up in Keycloak and an attacker account at that provider. Fixed in 26.8.3 upstream and in Red Hat builds 26.4.19 and 26.6.10 (BleepingComputer and Corgea). Red Hat lists no mitigation that meets its criteria. <https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/127xxx/CVE-2026-127227.json>
  - The hunt queries don't include the pattern this flaw leaves Now: Corgea describes the trace as: IDENTITY_PROVIDER_LOGIN for one user, then RESET_PASSWORD_ERROR with user_not_found, then LOGIN or CODE_TO_TOKEN for a different user, from the same IP within a minute or two. This is a secondary source. <https://corgea.com/research/keycloak-cve-2026-127227-identity-brokering-account-takeover-december-2026>
- `2026-12-22-ivanti-credential-abuse-and-storm-3429-audit-entra-id-service-principals`
  - The post doesn't say which Ivanti product or what the indicators are Now: Ivanti ITSM (formerly Neurons for ITSM) cloud. Microsoft says to disable sign-in for affected service principals before anything else, not to delete the enterprise app first, and to check other apps too, since the actor adds secrets to them. It lists IP addresses and says new secrets were set to expire in December 2028 ... <https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/>
- `2026-12-23-patching-the-openwrt-uhttpd-root-flaw-and-hunting-for-compromise`
  - Affected range, older branches and package-only updates are left to the advisory Now: Tracked as GHSA-788h-w5m4-j5xv, CVSS 9.8, no CVE yet. The bug is in the /ubus endpoint. 24.10 and older get no fix, so those routers must move to 25.12. On 25.12, uhttpd package 2026.11.05~93b05e0b or newer also fixes it. (The Hacker News and a secondary write-up; the GitHub advisory page itself would not load.) <https://openwall.com/lists/oss-security/2026/12/21/1>
- `2026-12-24-unpatched-smb-signing-flaw-find-exposed-hosts-and-hunt-for-tampering`
  - No CVE, affected builds or workaround are given, and only Windows is named Now: CVE-2026-126983. Windows 11 23H2 to 26H2 and Server 2022 and 2025 are affected. Microsoft's temporary options: require SMB encryption, or take AES-GMAC out of the signing algorithm order, or turn off SMB Multichannel (the last two not on RDMA systems). Samba 4.15.0 and later is also affected and already fixed in 4.23.1 ... <https://thehackernews.com/2026/12/microsoft-warns-of-unpatched-smb-flaw.html>
- `2026-12-25-reproducible-builds-in-ci-verifying-artifacts-bit-for-bit-with-sigstore-and-slsa`
  - The post builds its pipeline on the SLSA GitHub generator and recommends it in the takeaways Now: Important: the project was archived on Dec 2, 2026, before this post. Its README now recommends GitHub artifact attestations instead. The post never says the project is maintained, so this is here rather than in findings, but it needs a note or a rewrite of Step 2. <https://raw.githubusercontent.com/slsa-framework/slsa-github-generator/main/README.md>
