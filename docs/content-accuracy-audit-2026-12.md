# Blog content accuracy audit: posts from 2026-09-22 to 2026-12-25

The [September audit](content-accuracy-audit.md) covered every post up to
2026-09-21. This one covers the 96 posts published after it, with the same
method: each checkable claim (commands, flags, APIs, versions, CVE facts,
quoted behavior) was read against a primary source, and a post was changed only
where a source shows it is wrong.

**Result: 652 errors in 94 of the 96 posts, corrected in 720 places.** Only the
December 18 ServiceNow post and the December 21 Keycloak post came back clean.

| | Meaning | Errors |
|---|---|---|
| **HARMFUL** | Following the post leaves a reader exposed, breaks something, or hides an attack. | 164 |
| **CENTRAL** | A main command, example, or claim is wrong or does not run. | 230 |
| **MODERATE** | A supporting claim is wrong; the main thrust survives. | 216 |
| **COSMETIC** | A name, date, or label. | 42 |

## What went wrong

The two shapes from September are still there: a real symbol with a plausible
affix bolted on, and a mechanism credited with power it does not have. The
security-news posts add three more:

1. **A detection that cannot detect.** The query, grep, or script runs cleanly
   and returns nothing whether or not the attacker is there: a time window that
   starts after the attack, a log source that never holds the event, a pattern
   that does not match the tool's real output.
2. **A check that passes unpatched hosts.** Version comparisons that ignore the
   part of the version that carries the fix, or distro packages that backport it.
3. **Advice that misses the vendor's own.** The vendor had already published the
   port, workaround, or affected component, and the post left it as unknown or
   named a different one.

## What was not tested

Everything here was read against documentation and source code. These were not
run on a real system:

- The Rust, Go, and io_uring rewrites were checked only against stand-in types.
- The kernel module in the September 27 post was not built or loaded.
- The hypervisor, the dm-verity script, and the Falco rules were not run.
- The boot sector was assembled but not booted.
- KQL, SPL, PowerShell, and vendor commands were read against the docs only.

## How each correction was checked

Every correction names the source it rests on, and each one got a second read
against that source or its quoted text before it went in. Where the source could
be downloaded as text (396 of the 720 edits), the quote was also compared
automatically: 388 matched word for word and the rest differed only in
formatting. Corrections that rest on a less direct source are marked _medium
confidence_ in the raw file.

The [raw file](content-accuracy-audit-2026-12-raw.md) has every correction with
the old text, the new text, and the source, most serious posts first.

## Harmful errors, by post

- **VMware vCenter Zero-Day Exploited by Armory Castle: Find, Patch, and Hunt** (`2026-11-20`)
  - Containment leaves TCP 2012, the port this exploit uses, open ([source](https://cloud.google.com/blog/topics/threat-intelligence/armory-castle-exploits-vsphere))
  - Outbound-connection check hides anything that goes out over 443 ([source](https://cloud.google.com/blog/topics/threat-intelligence/armory-castle-exploits-vsphere))
- **Oracle24Shell: Finding Exposed XML DB Listeners, Patching, and Hunting for RCE** (`2026-12-16`)
  - Post leaves out that the flaw is reachable through the normal listener on 1521 ([source](https://xint.io/blog/oracle24shell-remote-code-execution))
  - Exposure scan leaves out port 1521 ([source](https://xint.io/blog/oracle24shell-remote-code-execution))
  - Triage rule ignores databases reachable only on 1521 ([source](https://xint.io/blog/oracle24shell-remote-code-execution))
  - Port value 0 does not mean XML DB is unreachable ([source](https://hivesecurity.gitlab.io/blog/oracle24shell-cve-2026-127507-xml-db-rce))
  - Step 3 says cutting off the attack surface is quick, but misses 1521 ([source](https://xint.io/blog/oracle24shell-remote-code-execution))
  - Setting the XML DB ports to 0 is presented as enough on its own ([source](https://hivesecurity.gitlab.io/blog/oracle24shell-cve-2026-127507-xml-db-rce))
  - Network restriction covers 5500 but not 1521 ([source](https://xint.io/blog/oracle24shell-remote-code-execution))
  - Claim that turning off the ports removes the entire attack surface ([source](https://hivesecurity.gitlab.io/blog/oracle24shell-cve-2026-127507-xml-db-rce))
  - Takeaway repeats the ports-only advice ([source](https://xint.io/blog/oracle24shell-remote-code-execution))
- **Practical Strategies for Hardening Linux Kernel Modules Against Rootkits** (`2026-10-14`)
  - blacklist alone does not prevent a module from loading ([source](https://raw.githubusercontent.com/kmod-project/kmod/master/man/modprobe.d.5.scd))
  - Example blacklists usb-storage and firewire-core without blocking them ([source](https://raw.githubusercontent.com/kmod-project/kmod/master/man/modprobe.d.5.scd))
  - An install line is said to stop a module from ever loading ([source](https://raw.githubusercontent.com/kmod-project/kmod/master/man/modprobe.8.scd))
  - modprobe.blacklist=ALL does not disable module loading; there is no ALL wildcard ([source](https://raw.githubusercontent.com/torvalds/linux/master/Documentation/admin-guide/kernel-parameters.txt))
  - Persisting modules_disabled in sysctl.d applies it early in boot and can block drivers ([source](https://raw.githubusercontent.com/systemd/systemd/main/units/systemd-sysctl.service.in))
  - Post tells readers to keep the module signing key on the protected host ([source](https://raw.githubusercontent.com/torvalds/linux/master/Documentation/admin-guide/module-signing.rst))
  - AppArmor example does not restrict module loading and blocks a hardening setting ([source](https://raw.githubusercontent.com/torvalds/linux/master/Documentation/admin-guide/sysctl/kernel.rst))
  - Audit rules omit finit_module, the call modern tools use to load modules ([source](https://raw.githubusercontent.com/linux-audit/audit-userspace/master/rules/43-module-load.rules))
- **ICM2SHELL and PROXYGATE: Patching and Hunting Four Critical SAP Flaws** (`2026-11-10`)
  - PROXYGATE is an SAP Gateway flaw, not Web Dispatcher; names are Onapsis's ([source](https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/))
  - Attack-chain paragraph describes PROXYGATE as weakening the Web Dispatcher ([source](https://onapsis.com/blog/icm2shell-cve-2026-76964-cve-2026-89126-sap-netweaver-web-dispatcher-threat-advisory/))
  - Port table leaves out the SAP Gateway ports PROXYGATE is reached on ([source](https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/))
  - Perimeter scan skips the SAP Gateway ports ([source](https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/))
  - A kernel patch alone may not close PROXYGATE ([source](https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/))
  - Interim controls cover HTTP only and leave the SAP Gateway open ([source](https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/))
  - URL path rules are not a mitigation for ICM2SHELL ([source](https://onapsis.com/blog/icm2shell-cve-2026-76964-cve-2026-89126-sap-netweaver-web-dispatcher-threat-advisory/))
  - Takeaway for unpatched systems ignores the SAP Gateway and WebSockets ([source](https://onapsis.com/blog/proxygate-cve-2026-89103-sap-netweaver-gateway-threat-advisory/))
- **Cisco Expressway Under Active Attack: Find Exposure, Patch, and Hunt Lateral Movement** (`2026-11-21`)
  - Flow baseline lists E-to-C traversal as normal; the C opens it ([source](https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html))
  - Flow baseline: add the C-to-E traversal connection ([source](https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html))
  - Hunt rule excludes E-to-C connections, the likeliest pivot ([source](https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html))
  - Splunk hunt filters out E-to-C connections ([source](https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html))
  - Sentinel hunt filters out E-to-C connections ([source](https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html))
  - Egress advice opens an unneeded DMZ-to-inside path ([source](https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html))
  - Example policy permits the DMZ host to connect to Expressway-C ([source](https://www.cisco.com/c/en/us/td/docs/voice_ip_comm/expressway/config_guide/X15-0/mra/exwy_b_mra-deployment-guide-x150/exwy_m_requirements-for-mra.html))
- **Ivanti Credential Abuse and Storm-3429: Audit Entra ID Service Principals** (`2026-12-22`)
  - Script skips credentials stored on the service principal itself ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
  - Script skips certificates stored on the service principal itself ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
  - Credential review starts too late ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
  - Audit query starts after the first attacker activity ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
  - Rolling baseline can absorb the attacker's own IP addresses ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
  - Rolling baseline can absorb the attacker's own IP addresses ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
  - Rolling baseline can absorb the attacker's own IP addresses ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
  - Takeaway repeats the late start date ([source](https://microsoft.com/en-us/security/blog/2026/12/22/storm-3429-aofs-targets-ivanti-integration-credentials-microsoft-graph-reconnaissance-mailbox-access/))
- **Patching the OpenWrt uhttpd Root Flaw and Hunting for Compromise** (`2026-12-23`)
  - Internet scan can't recognise a default LuCI page (nmap options) ([source](https://raw.githubusercontent.com/openwrt/luci/openwrt-25.12/modules/luci-base/ucode/dispatcher.uc))
  - Internet scan can't recognise a default LuCI page (filter) ([source](https://raw.githubusercontent.com/openwrt/luci/openwrt-25.12/modules/luci-base/ucode/dispatcher.uc))
  - Spot check silently skips IPv6 addresses ([source](https://raw.githubusercontent.com/curl/curl/master/docs/URL-SYNTAX.md))
  - Spot check silently skips IPv6 addresses ([source](https://raw.githubusercontent.com/curl/curl/master/docs/URL-SYNTAX.md))
  - LuCI's login page returns 403, which the post doesn't count as reachable ([source](https://raw.githubusercontent.com/openwrt/luci/openwrt-25.12/modules/luci-base/ucode/dispatcher.uc))
  - On-device check for port 80/443 rules never matches ([source](https://raw.githubusercontent.com/kraj/musl/master/src/regex/regcomp.c))
  - DNS tampering check looks for a line OpenWrt never writes ([source](https://raw.githubusercontent.com/openwrt/openwrt/openwrt-25.12/package/network/services/dnsmasq/files/dhcp.conf))
- **Synology NAS Ransomware Exploiting an Old DSM Flaw: Find, Patch, and Hunt** (`2026-11-04`)
  - Audit script marks unpatched NAS devices OK: it ignores the update number ([source](https://www.synology.com/security/advisory/Synology_SA_24_20))
- **Django4Shell: Finding Exposed GeoDjango Apps, Patching Fast, and Hunting for RCE** (`2026-12-03`)
  - Repo search never looks for RasterField, and stops at the first empty result ([source](https://www.djangoproject.com/weblog/2026/dec/02/security-releases/))
  - Exposure ranking puts unaffected geometry forms first ([source](https://www.djangoproject.com/weblog/2026/dec/02/security-releases/))
  - 'Most effective stopgap' turns off inputs the flaw doesn't use ([source](https://www.djangoproject.com/weblog/2026/dec/02/security-releases/))
  - Geometry pre-validation is presented as a stopgap for this CVE ([source](https://www.djangoproject.com/weblog/2026/dec/02/security-releases/))
  - Caveat says the geometry filter 'may or may not' block the exploit; it can't ([source](https://www.djangoproject.com/weblog/2026/dec/02/security-releases/))
  - Checklist tells unpatched teams to turn off the wrong inputs ([source](https://www.djangoproject.com/weblog/2026/dec/02/security-releases/))
- **SoftSeal: How Attackers Spoofed 100+ Brands Through Microsoft 365** (`2026-12-15`)
  - SoftSeal used the brands' real domains, which the post never says ([source](https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands))
  - Query 1 filters out the SoftSeal messages it claims to find ([source](https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands))
  - Query 4 leaves out clicks on SoftSeal messages ([source](https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands))
  - Triage script reports no findings on a SoftSeal message ([source](https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands))
  - Transport rule exempts the domains SoftSeal forged ([source](https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands))
  - Rule name implies it blocks SoftSeal ([source](https://guard.io/labs/softseal---microsoft-365-flaw-let-attackers-forge-emails-from-major-brands))
- **SCKit and ScreenConnect: Finding Exposed MSP Instances and Hunting Rogue Clients** (`2026-11-12`)
  - The flaw is in the ScreenConnect client, not the server ([source](https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/84xxx/CVE-2026-84869.json))
  - Firewalling the web interface does not mitigate this flaw ([source](https://connectwise.com/company/trust/security-bulletins/2026-09-08-screenconnect-bulletin))
  - Upgrading the server alone leaves technicians vulnerable ([source](https://connectwise.com/company/trust/security-bulletins/2026-09-08-screenconnect-bulletin))
  - Cloud customers must also reinstall host clients ([source](https://connectwise.com/company/trust/security-bulletins/2026-09-08-screenconnect-bulletin))
  - Summary step 2 omits the client update ([source](https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/84xxx/CVE-2026-84869.json))
- **Patching PostgreSQL's 22-Year-Old Type Confusion RCE the Right Way** (`2026-11-14`)
  - Temporary objects are enough to trigger the PostgreSQL flaw ([source](https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/6xxx/CVE-2026-6460.json))
- **Optimizely Script Hijack Hit 178 Sites and Your Third-Party JavaScript Needs Guardrails** (`2026-11-17`)
  - Canary test misses base64 data unless the value is encoded alone ([source](https://raw.githubusercontent.com/mdn/content/main/files/en-us/glossary/base64/index.md))
  - Playwright cannot read some beacon bodies in Chromium, so leaks go unseen ([source](https://raw.githubusercontent.com/microsoft/playwright/main/tests/page/network-post-data.spec.ts))
  - CSP collector gets no reports from Chrome without CORS support ([source](https://developer.chrome.com/docs/capabilities/web-apis/reporting-api.md))
- **Dissecting Linux Auditd: Crafting Custom Rules for Security Monitoring and Forensics** (`2026-09-28`)
  - Module rule misses finit_module, the call modprobe and insmod use (64-bit) ([source](https://raw.githubusercontent.com/linux-audit/audit-userspace/master/rules/43-module-load.rules))
  - Module rule misses finit_module (32-bit) ([source](https://raw.githubusercontent.com/linux-audit/audit-userspace/master/rules/43-module-load.rules))
  - Prose names init_module as the primary module-loading call ([source](https://raw.githubusercontent.com/kmod-project/kmod/master/libkmod/libkmod-module.c))
  - "-f 2 in auditd.conf" does not make logs immutable; it is the panic flag ([source](https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/auditctl.8))
- **Crafting a Secure and Performant Message Queue with Rust and `io_uring** (`2026-10-22`)
  - Append mode plus offset 0 breaks offset tracking after a restart ([source](https://raw.githubusercontent.com/mkerrisk/man-pages/master/man2/pread.2))
  - Submitted buffer is freed while the kernel still reads it; fsync can run before the write ([source](https://static.crates.io/crates/io-uring/io-uring-0.7.11.crate#src/opcode.rs))
  - Message is declared durable before its fsync has completed ([source](https://raw.githubusercontent.com/axboe/liburing/master/man/io_uring_enter.2))
  - Buffer lifetime advice must match the fixed code ([source](https://static.crates.io/crates/io-uring/io-uring-0.7.11.crate#src/squeue.rs))
- **PHP2Shell, Node.js Brotli, and the eMudhra CA Key Compromise: A Patch-Week Field Guide** (`2026-10-24`)
  - Process search can't see Apache mod_php, the highest-risk PHP deployment ([source](https://github.com/apache/httpd/blob/trunk/docs/manual/programs/httpd.xml))
  - Interim PHP mitigation omits the setting PHP 8.5 needs ([source](https://github.com/php/php-src/security/advisories/GHSA-6wmf-4rv5-p3rp))
  - PHP-FPM mitigation block omits fatal_error_backtraces for PHP 8.5 ([source](https://github.com/php/php-src/blob/PHP-8.5/Zend/zend.c))
  - A clean Certificate Transparency search is presented as evidence of no misuse ([source](https://blog.google/security/protecting-chrome-and-android-users-from-compromised-emudhra-intermediate-ca-certificates/))
- **Oracle EBS Critical Flaw Under Active Scanning: Find, Patch, Hunt** (`2026-10-28`)
  - nginx allow-list can be bypassed with ../ because it matches the raw URI ([source](https://nginx.org/en/docs/http/ngx_http_proxy_module.html))
  - ad_bugs can show a patch as applied after an aborted 12.2 cycle ([source](https://oracleappsdbakk1.blogspot.com/2020/01/122-e-business-suite-applications-dba.html))
- **N-central Exploited on Hotfix 2: Find Exposure, Lock Down APIs, Hunt Compromise** (`2026-11-13`)
  - Agents do use the SOAP paths, and the real control is disabling the Legacy API ([source](https://www.n-able.com/blog/new-security-update-on-n-central))
  - nginx rule for all of /dms and /dms2 would cut off agents ([source](https://www.huntress.com/blog/n-able-disables-cloud-services-following-disclosure-of-able2shell-exploit-chains?setlocale=en))
  - Egress policy drops the server's replies to every agent ([source](https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/netfilter/nf_conntrack_common.h))
  - Allowlist grep hides attackers whose log line contains a known IP ([source](https://www.gnu.org/s/grep/manual/grep.html))
- **Drupal Fail2Install Is Under Active Attack: Find, Patch, and Hunt for Compromise** (`2026-11-25`)
  - git status and git diff do not reveal changes in ignored core or vendor files ([source](https://raw.githubusercontent.com/git/git/master/Documentation/git-status.adoc))
  - Pristine diff skips vendor and silently skips settings.php ([source](https://classic.drupal.org/sa-core-2026-017))
  - Reverse-shell check filters on a user name ss does not print ([source](https://raw.githubusercontent.com/iproute2/iproute2/main/man/man8/ss.8))
  - Rotating hash_salt does not log out existing sessions ([source](https://raw.githubusercontent.com/drupal/drupal/11.x/core/lib/Drupal/Core/Session/SessionHandler.php))
- **Responding to the PAN-OS Fragnesia Exploit Chain: Exposure, Patching, and Threat Hunting** (`2026-11-26`)
  - permitted-ip check also matches dataplane profiles, giving a false all-clear ([source](https://live.paloaltonetworks.com/t5/General-Topics/ACL-in-PaloAlto-PA-5220-Firewall/m-p/250717))
  - Audit script puts the API key in the URL it warns about ([source](https://docs.paloaltonetworks.com/pan-os/10-2/pan-os-panorama-api/get-started-with-the-pan-os-xml-api/authenticate-your-api-requests))
  - API key note: name the header, and warn that template settings are not read ([source](https://knowledgebase.paloaltonetworks.com/kCSArticleDetail?id=kA10g000000CmAY))
  - Key-handling advice should name the X-PAN-KEY header ([source](https://docs.paloaltonetworks.com/pan-os/10-2/pan-os-panorama-api/get-started-with-the-pan-os-xml-api/authenticate-your-api-requests))
- **SharePoint Zero-Day and NetScaler Bootkit: Find Exposure, Patch, and Hunt** (`2026-12-12`)
  - Give the real zero-day window: May to July 2026 ([source](https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework))
  - Process hunt starts in August, after the whole zero-day window ([source](https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework))
  - Web shell file hunt starts in August, after the zero-day window ([source](https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework))
  - File sweep skips web shells dropped before August ([source](https://cloud.google.com/blog/topics/threat-intelligence/from-edge-appliances-to-fileless-windows-residency-plume-castle-deploys-flashhill-bootkit-and-coldstart-memory-only-framework))
- **IIS2Bleed Under Active Probing: Find, Patch, and Hunt Exposed Windows Hosts** (`2026-12-14`)
  - Patch check can mark unpatched Server 2025 hosts as OK (table) ([source](https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/145xxx/CVE-2026-145705.json))
  - Patch check can mark unpatched Server 2025 hosts as OK (collect role) ([source](https://learn.microsoft.com/windows/win32/cimwin32prov/win32-operatingsystem))
  - External scan never checks headers on WinRM and WSUS ports ([source](https://github.com/nmap/nmap/blob/master/nselib/shortport.lua))
- **Understanding and Mitigating the Brotli Decoder Flaw (CVE-2026-111497)** (`2026-10-25`)
  - Node.js check looks in package.json, but the flaw is bundled in the runtime ([source](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases))
  - Envoy filter name envoy.filters.http.brotli does not exist ([source](https://github.com/envoyproxy/envoy/blob/main/source/extensions/extensions_metadata.yaml))
  - Size limits on compressed input don't stop this overflow ([source](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases))
- **Fake IT Support on Teams Meets AD CS Abuse: A Defender's Playbook** (`2026-11-02`)
  - CA audit setup omits the flag that makes events 4899 and 4900 appear ([source](https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-server-2012-r2-and-2012/dn786432(v=ws.11)))
- **Linux Kernel TCP RCE: Find Exposed Hosts, Patch RHEL, and Mitigate Ubuntu** (`2026-11-03`)
  - pro fix --dry-run says "is resolved" on hosts that are still vulnerable ([source](https://raw.githubusercontent.com/canonical/ubuntu-pro-client/main/uaclient/cli/fix.py))
  - Daily fleet report marks unpatched Ubuntu hosts as fixed ([source](https://raw.githubusercontent.com/canonical/ubuntu-pro-client/main/uaclient/cli/fix.py))
  - Explanation of the Ubuntu check describes the wrong reason for CHECK ([source](https://raw.githubusercontent.com/canonical/ubuntu-pro-client/main/uaclient/cli/fix.py))
- **OpenSSH Long-Password Auth Bypass on Alpine: Find, Patch, Hunt** (`2026-11-06`)
  - Fleet loop checks only the first host: ssh swallows the rest of hosts.txt ([source](https://raw.githubusercontent.com/openssh/openssh-portable/master/ssh.1))
  - find -ls does not exist on Alpine, and the hidden error looks like "nothing found" ([source](https://raw.githubusercontent.com/mirror/busybox/master/findutils/find.c))
- **Qubole Breach Response: Audit Vendor Roles, Hunt CloudTrail, Rotate Secrets** (`2026-11-09`)
  - CloudTrail command would switch off management-event logging on the trail ([source](https://docs.aws.amazon.com/awscloudtrail/latest/APIReference/API_PutEventSelectors.html))
  - Add the missing management-events selector to the CloudTrail command ([source](https://docs.aws.amazon.com/cli/latest/reference/cloudtrail/put-event-selectors.html))
  - EventBridge alert on AssumeRole never fires with a default rule ([source](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-service-event-cloudtrail.html))
- **Ghostscript Sandbox Escape Through File Uploads: Find, Patch, and Hunt** (`2026-11-22`)
  - gs --version cannot prove a distro package is patched (container check) ([source](https://pwn.ai/upload2shell/research.html))
  - Compare the package version, not the upstream version ([source](https://pwn.ai/upload2shell/research.html))
  - Checklist repeats gs --version as proof of patching ([source](https://pwn.ai/upload2shell/research.html))
- **Azure API Management Classic Tier Flaw: Find Exposure, Rotate Secrets, Hunt** (`2026-11-23`)
  - Secret inventory misses identity, OpenID and OAuth client secrets ([source](https://www.bleepingcomputer.com/news/security/microsoft-azure-flaw-exploited-to-steal-customers-api-credentials/))
  - Rotation list omits identity and OpenID Connect provider secrets ([source](https://www.bleepingcomputer.com/news/security/microsoft-azure-flaw-exploited-to-steal-customers-api-credentials/))
  - Checklist omits identity and OpenID Connect provider secrets ([source](https://www.bleepingcomputer.com/news/security/microsoft-azure-flaw-exploited-to-steal-customers-api-credentials/))
- **Unpatched Cacti Zero-Day: Find Exposed Servers, Kill Guest Access, Hunt for RCE** (`2026-11-27`)
  - nmap sweep always finds nothing: -oG leaves out script output ([source](https://raw.githubusercontent.com/nmap/nmap/master/output.h))
  - A file in conf-available does nothing until a2enconf enables it ([source](https://manpages.debian.org/trixie/apache2/a2enconf.8.en.html))
  - nginx allow/deny can be bypassed for PHP requests ([source](https://nginx.org/en/docs/http/ngx_http_core_module.html))
- **Rejetto HFS Hits CISA KEV: Find Rogue File Servers and Hunt Intrusions** (`2026-12-01`)
  - HFS checker misses every HFS 3.x server, the only line CVE-2026-61500 affects ([source](https://registry.npmjs.org/hfs/-/hfs-3.2.0.tgz))
  - HFS checker has no front-page marker for HFS 3.x ([source](https://registry.npmjs.org/hfs/-/hfs-3.2.0.tgz))
  - Merging a deny-only AppLocker policy can block every other program on the machine ([source](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-applocker-allow-and-deny-actions-on-rules))
- **Vite Dev Servers Under Attack: Find Exposure, Patch, and Hunt Havoc C2** (`2026-12-12`)
  - "Hardened" fs.deny list removes Vite's own protections ([source](https://github.com/vitejs/vite/blob/v8.4.2/docs/config/server-options.md))
  - yarn.lock scan finds nothing with the default awk on Debian or Ubuntu ([source](https://www.gnu.org/software/gawk/manual/html_node/GNU-Regexp-Operators.html))
  - pnpm 11 and later ignore pnpm.overrides in package.json ([source](https://pnpm.io/blog/releases/11.0))
- **Demystifying Linux User Namespaces: Crafting Secure Container Isolation Beyond Docker** (`2026-09-29`)
  - Home directory is readable from the namespace, not "Permission denied" ([source](https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/mount_namespaces.7))
  - CLONE_NEWNS does not hide the host filesystem ([source](https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/mount_namespaces.7))
- **Crafting a Custom x86-64 System Call Fuzzer with AFL++** (`2026-10-11`)
  - chroot and unshare do not contain a fuzzer that attacks the shared host kernel ([source](https://raw.githubusercontent.com/google/gvisor/master/README.md))
  - unshare is said to isolate the fuzzer from the host system ([source](https://raw.githubusercontent.com/mkerrisk/man-pages/master/man7/namespaces.7))
- **Fortifying Linux Filesystem Integrity with dm-verity and Secure Boot** (`2026-10-23`)
  - Secure Boot does not protect a root hash on the GRUB command line ([source](https://fedoraproject.org/wiki/Changes/Unified_Kernel_Support_Phase_1))
  - Secure Boot does not check a separate initramfs ([source](https://documentation.ubuntu.com/security/security-features/platform-protections/secure-boot/))
- **Hunting Microsoft 365 Token Replay Attacks and Locking Down Entra ID** (`2026-10-26`)
  - Token Protection credited with stopping replay of AitM-captured browser sessions ([source](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-token-protection))
  - Takeaway repeats that Token Protection makes stolen sessions useless ([source](https://learn.microsoft.com/en-us/entra/identity/conditional-access/deployment-guide-token-protection-windows))
- **Gheist and GitHub Actions Secrets Theft: Detect, Rotate, Lock Down** (`2026-10-27`)
  - CODEOWNERS and branch protection don't stop a workflow pushed to a new branch ([source](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets))
  - Checklist repeats the CODEOWNERS-only protection ([source](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets))
- **Outlook NTLMv2 Hash Leak: Find, Patch, Block, and Hunt for Relay** (`2026-11-11`)
  - Perimeter SMB block lets IPv6 through ([source](https://manpages.debian.org/trixie/nftables/nft.8.en.html))
  - Windows firewall rule blocks outbound SMB over IPv4 only ([source](https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule?view=windowsserver2025-ps))
- **HashiCorp CI Compromise: Freeze Upgrades, Verify Binaries, Rotate Secrets, Hunt** (`2026-12-09`)
  - Signature check never touches the binary already installed ([source](https://developer.hashicorp.com/well-architected-framework/verify-hashicorp-binary))
  - Lock-file history command skips the lock file in the repo root ([source](https://raw.githubusercontent.com/git/git/master/Documentation/glossary-content.adoc))
- **Demystifying IORING_OP_URING_CMD: Crafting Custom Kernel-Bypass Operations for Secure Data Paths** (`2026-09-27`)
  - The handler logs 'Securely zeroed' and returns success without clearing anything ([source](https://raw.githubusercontent.com/torvalds/linux/v7.0/io_uring/uring_cmd.c))
- **Building a High-Performance, Secure QUIC Server in Rust from Scratch** (`2026-10-06`)
  - Pins a quinn line with unpatched remote denial-of-service flaws ([source](https://github.com/rustsec/advisory-db/blob/main/crates/quinn-proto/RUSTSEC-2026-0037.md))
- **Automating Container Escape Detection with eBPF and Falco Custom Rules** (`2026-10-08`)
  - The Falco rule uses invented fields and can never load or fire ([source](https://github.com/falcosecurity/libs/blob/master/userspace/libsinsp/sinsp_filtercheck_fd.cpp))
- **Optimizing go.mod for Secure, Minimal Container Images** (`2026-10-19`)
  - Dockerfile builds with Go 1.21, out of support since August 2024 ([source](https://go.dev/doc/devel/release))
- **Hunting Exploitation of the Max-Severity GitLab Flaw CISA Just Flagged** (`2026-10-30`)
  - Searching the .gnmap file never finds GitLab page titles ([source](https://github.com/nmap/nmap/blob/master/output.cc))
- **WordPress Core RCE Under Mass Exploitation: Find, Patch, and Hunt** (`2026-10-31`)
  - Locking /wp-admin/ does not block this attack; the staged copy sits elsewhere ([source](https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/2026/119xxx/CVE-2026-119977.json))
- **Ivanti Connect Secure Exploit Chain: Find, Patch, and Hunt for Compromise** (`2026-11-01`)
  - Search of nmap .gnmap file cannot see page titles, so ICS portals are missed ([source](https://raw.githubusercontent.com/nmap/nmap/master/docs/refguide.xml))
- **Barracuda Email Security Gateway Root Chain: Find, Patch, and Hunt** (`2026-11-08`)
  - Exposure check reports an open admin port as closed if TLS stalls or resets ([source](https://docs.python.org/3/library/socket.html))
- **Check Point Gaia Zero-Day: Patch Gateways, Hunt TSGA Backdoors, Protect ESXi** (`2026-11-15`)
  - ESXi firewall rule restricts port 80 only, leaving the UI and API open ([source](https://knowledge.broadcom.com/external/article/432374))
- **Cursor's Malicious Claude Code Extension: Find Installs, Rotate Keys, Hunt** (`2026-11-16`)
  - Trojanized builds used Anthropic's real ID, not a lookalike publisher ([source](https://cursor.com/blog/claude-code-extension-security-notice))
- **Responding to NFS2ROOT: Find Exposed NFS Servers, Patch, and Hunt** (`2026-11-28`)
  - journalctl -k only searches the current boot, so pre-reboot crashes are missed ([source](https://raw.githubusercontent.com/systemd/systemd/main/man/journalctl.xml))
- **WP Rocket RCE Under Active Exploitation: Find, Patch, and Hunt Webshells** (`2026-11-30`)
  - Inventory script quits silently if any search root is missing or unreadable ([source](https://www.gnu.org/s/bash/manual/html_node/Pipelines.html))
- **Veeam Service Provider Console Under Active Attack: Find, Patch, and Hunt** (`2026-12-06`)
  - 180-day Defender hunt silently covers only 30 days ([source](https://learn.microsoft.com/en-us/defender-xdr/advanced-hunting-overview))
- **Responding to the Unpatched Exchange OWA Zero-Day: Exposure, Mitigation, and Hunting** (`2026-12-07`)
  - Command said to refresh emergency mitigations does not do that ([source](https://learn.microsoft.com/exchange/exchange-emergency-mitigation-service))
- **TeamViewer CVSS 10 RCE Chain: Find Every Install, Patch Fast, Hunt for Abuse** (`2026-12-08`)
  - Linux hunt for child processes of teamviewerd can never match them ([source](https://raw.githubusercontent.com/linux-audit/audit-userspace/master/docs/ausearch.8))
- **Responding to NemesIIS: Finding, Patching, and Hunting on Exposed IIS Servers** (`2026-12-10`)
  - OS build number does not show whether the .NET fix is installed ([source](https://devblogs.microsoft.com/dotnet/announcing-cumulative-updates-for-net-framework-for-windows-10-october-2018-update))
- **F5 BIG-IP APM and AI Guardrails Zero-Days: Find, Patch, and Hunt** (`2026-12-11`)
  - Search for exposed virtual servers only works if the profile name says "access" ([source](https://clouddocs.f5.com/cli/tmsh-reference/v15/modules/ltm/ltm_virtual.html))
- **FortiManager and FortiAnalyzer Auth Bypass Under Active Attack: Find, Patch, and Hunt** (`2026-12-11`)
  - NetFlow hunt for the appliance can never return a row ([source](https://help.splunk.com/en/splunk-enterprise/spl-search-reference/10.2/evaluation-functions/comparison-and-conditional-functions))
- **Reproducible Builds in CI: Verifying Artifacts Bit for Bit with Sigstore and SLSA** (`2026-12-25`)
  - Deploy check accepts provenance from anyone's repository ([source](https://raw.githubusercontent.com/sigstore/cosign/main/doc/cosign_verify-attestation.md))

## Doubtful, left unchanged

No source settled these either way, or changing them is an editorial call.

- `2026-09-22-crafting-a-custom-x86-64-hypervisor-in-rust-for-secure-virtualization`
  - RAII automatically cleans up guest page tables and file descriptors True for the kvm-ioctls descriptors, but the post's GuestMemory holds a raw mmap pointer with no Drop, so that mapping is not released until exit.
- `2026-09-23-building-a-custom-linux-scheduler-for-real-time-performance`
  - SCHED_FIFO and SCHED_RR 'guarantee' a task runs until it blocks By default sched_rt_runtime_us reserves 5% of CPU time for non-real-time tasks, so the guarantee isn't absolute. Common simplification; left alone.
- `2026-09-26-crafting-a-secure-dns-over-https-doh-proxy-in-go`
  - The proxy listens on :53 on every interface with no access control Not a false statement (ACLs and rate limiting are listed as enhancements), but on a public host this is an open resolver that can be used for reflection attacks. Consider 127.0.0.1:53 as the default. Author's choice.
  - DoH answers are relayed to UDP clients at any size Answers larger than the client's advertised UDP size should be truncated with the TC bit so the client retries over TCP. The post mentions TCP only as an enhancement; not a stated falsehood.
- `2026-09-27-demystifying-ioring-op-uring-cmd-crafting-custom-kernel-bypass-operations-for-secure-data-paths`
  - Title and tags call this 'kernel-bypass' IORING_OP_URING_CMD passes a command to a driver inside the kernel, so nothing bypasses the kernel. The title can't be changed under the brief.
- `2026-09-28-dissecting-linux-auditd-crafting-custom-rules-for-security-monitoring-and-forensics`
  - File watches written with -w and -p They still work, but current auditctl(8) calls the -w form deprecated for poor performance and recommends -a always,exit -F arch=b64 -F path=... -F perm=wa -k .... Not a false claim, so not edited.
  - Rules load and log once added Some distributions ship a default "-a never,task" rule (10-no-audit.rules) that silences all of these rules. The post does not mention it. An omission, and which distributions ship it was not checked.
- `2026-09-29-demystifying-linux-user-namespaces-crafting-secure-container-isolation-beyond-docker`
  - After a break-out through a kernel vulnerability "you would land on the host as UID 1000, not UID 0" True for an escape through a mount or a leaked descriptor. An attacker with kernel code execution can usually take full root, and unprivileged user namespaces expose more kernel code to attack. Worth softening, but no single primary source settles the sentence as written.
  - Commented-out line cap_set_proc(CAP_SETUID | CAP_SETGID | ..., CAP_EFFECTIVE) libcap's cap_set_proc takes one cap_t argument, so the call would not compile if uncommented. The libcap page was not read, so not listed as a finding.
- `2026-10-01-demystifying-linux-s-move-mount-crafting-advanced-container-migration-strategies`
  - move_mount() can help with "live migration" of running containers; snapshotting by moving a live volume "to a read-only snapshot location" Moving a mount works on one host and changes neither its data nor its read-only state. The framing (title, intro, Snapshotting bullet) promises more than the call does. The title cannot be changed here, so this is for the author.
- `2026-10-02-pinpointing-elusive-network-glitches-with-perf-trace-and-tc-qdisc`
  - net_dev_queue without a matching net_dev_xmit for the same skbaddr is "a strong indicator" of a full transmit queue It can also mean a packet still waiting, or one the kernel split into segments with new buffers. skb:kfree_skb with its drop reason, or the qdisc drop counter, is firmer evidence. The post says "suggests" and confirms with tc, so not edited.
  - Title The title lacks the closing backtick after "tc qdisc", and the capture step now uses perf record, not perf trace. Titles are not to be changed.
- `2026-10-06-building-a-high-performance-secure-quic-server-in-rust-from-scratch`
  - Whole post: moving the code from quinn 0.10 to 0.11 The new code follows quinn 0.11.12's own examples and was checked by reading the crate sources (quinn 0.11.12, quinn-proto 0.11.19, rustls 0.23.49, rcgen 0.14.12). It type-checks against hand-written stand-ins with the same signatures, but was not built against the real crates, because this check installs nothing. Run ...
- `2026-10-08-automating-container-escape-detection-with-ebpf-and-falco-custom-rules`
  - The corrected rule, run on a live Falco Every field and event name was checked in the falcosecurity/libs source, but Falco is not installed here, so the rule was not loaded or fired. Load it with falco --validate and run the post's test once.
- `2026-10-09-demystifying-quic-building-a-secure-low-latency-proxy-in-go`
  - The proxy as a 'secure' tunnel The egress server accepts any QUIC client and forwards it to the internal TCP target: there is no client certificate or other check, and the ingress skips certificate verification. The post never claims client authentication, so this is an omission, not a false statement. Consider adding a line on mutual TLS (tls.Confi ...
  - One QUIC connection carries all TCP connections quic-go lets a peer open 100 concurrent bidirectional streams by default (Config.MaxIncomingStreams), so the 101st TCP connection waits. The post doesn't mention it. The ingress also never redials if the QUIC connection drops. Both are gaps, not false claims.
- `2026-10-10-debugging-multi-cloud-kubernetes-with-cilium-and-kube-slice`
  - Post calls the product 'kube-slice' The project is KubeSlice. The hyphenated name runs through the title, excerpt and prose, so it was left; consider changing it in the body and title.
  - KubeSlice on Cilium KubeSlice's docs only list Calico as the network plugin with policy support, and nothing found describes a Cilium integration. That Cilium does not see slice traffic is drawn from how KubeSlice inserts its own pod interface, not from a statement by either project (marked medium).
- `2026-10-11-crafting-a-custom-x86-64-system-call-fuzzer-with-afl`
  - Syscall numbers and arguments are in /usr/include/asm/unistd_64.h The header holds only numbers, and Debian/Ubuntu put it at /usr/include/x86_64-linux-gnu/asm/unistd_64.h. The path is right on Fedora/RHEL, so left alone.
  - Title and opening present AFL++ as a kernel syscall fuzzer True in a loose sense only: with no KCOV feedback it is close to blind fuzzing. The body is corrected; the title is not changed.
- `2026-10-12-demystifying-epoll-building-high-performance-secure-network-proxies-in-c`
  - SSL_read and SSL_write can return WANT_READ or WANT_WRITE Loose wording: the calls return &lt;= 0 and SSL_get_error() yields SSL_ERROR_WANT_READ/WRITE. Not checked against the OpenSSL page.
- `2026-10-13-building-high-performance-secure-rpc-with-rust-tokio-and-prost`
  - gRPC (with its Rust implementation) Could not confirm which Rust implementation is meant or its status in October 2026.
- `2026-10-14-practical-strategies-for-hardening-linux-kernel-modules-against-rootkits`
  - -w /sbin/insmod -p x style watches log each tool These paths are normally symlinks to kmod. Could not confirm from documentation whether the watch follows the link, so executions may not match as written. The syscall rules cover the loads either way, and the upstream rule file says no program watches are needed.
  - KASLR makes it significantly harder for rootkits to locate and hook kernel functions KASLR mainly deters exploits that need kernel addresses. A rootkit that is already a loaded module can resolve symbols, so the benefit is overstated. No single source line settles it.
  - kexec combined with Secure Boot ensures only trusted kernels are loaded Holds only when kernel lockdown or a signature policy makes kexec verify the image; the post does not say so.
- `2026-10-15-crafting-a-custom-x86-64-operating-system-for-bare-metal-security`
  - The compile command suits a kernel with interrupt handlers Kernels normally add -mno-red-zone on x86-64, because interrupt handlers can overwrite the red zone. The demo takes no interrupts, so it is not wrong as shown, but the next sections add them.
- `2026-10-17-building-a-secure-and-performant-tls-proxy-in-rust-with-tokio-rustls-and-hyper`
  - panic = "abort" is listed under settings that give resilience against denial of service With abort, a panic in any one connection task kills the whole proxy instead of just that task, so it cuts against the stated goal. It is a legitimate trade-off, so I left it. Suggested note: only use it if the process is restarted automatically.
- `2026-10-18-deep-dive-crafting-a-custom-memory-safe-interpreter-in-rust-for-secure-scripting-environments`
  - Rust core logic rules out crashes from scripts (Elimination of Memory Corruption, preventing panics) The evaluator recurses on the script's AST with no depth limit, so deeply nested input can exhaust the stack and abort the process. The post never says otherwise outright, but a depth limit deserves a mention under resource limits.
- `2026-10-19-optimizing-go-mod-for-secure-minimal-container-images`
  - Module path github.com/michael-laplante/my-service I did not check whether that GitHub account is the author's. If it is not, use the real account or example.com.
  - go.mod example pins github.com/go-chi/chi/v5 v5.0.12 That version is affected by an open redirect in RedirectSlashes (GHSA-vrw8-fxc6-2r93, fixed in 5.2.2, published 2025-06-20). It is only an example, but it sits in a security post.
- `2026-10-22-crafting-a-secure-and-performant-message-queue-with-rust-and-io-uring`
  - Title: Crafting a Secure and Performant Message Queue with Rust and `io_uring The title has an opening backtick with no closing one. Titles are off limits here, so this needs the author.
- `2026-10-24-php2shell-node-js-brotli-and-the-emudhra-ca-key-compromise-a-patch-week-field-guide`
  - php_admin_flag[file_uploads] = off as part of the interim mitigation PHP still parses a multipart body with file_uploads off and only skips the file parts, so it does not replace blocking multipart at the edge. The post does not claim that it does, and no advisory lists this setting.
- `2026-10-26-hunting-microsoft-365-token-replay-attacks-and-locking-down-entra-id`
  - Hunt 2: where not(set_has_element(KnownASNs, ASN)) after a leftouter join Users with no baseline rows get a null KnownASNs. If set_has_element(null, x) returns null, those users (new accounts, first-time sign-ins) are silently dropped. Microsoft's page does not state null behaviour, so not confirmed. A safe form would be: where isnull(KnownASNs) or not(set_has_element(KnownASNs, ASN)).
  - Second kql block (HostingASNs watchlist) is a fragment, not a complete query It starts with a let and then a pipe with no table, so it cannot run alone. The comment says so, but the block feeds the public query library.
- `2026-10-29-cisco-asa-and-ftd-vpn-zero-day-cve-2026-76418-find-patch-detect`
  - dir crashinfo: Cisco's ASA forensic guide uses show crashinfo and dir all-filesystems, and the command reference says ASA saves crash data to flash. crashinfo: looks like a Catalyst/IOS-XE file system, but I could not open the ASA dir command page to prove it is rejected. Likely fix: dir all-filesystems.
  - show running-config > tftp://10.0.0.5/asa01-pre-patch.cfg Not confirmed that ASA accepts > for redirection (documented form I recall is a pipe to redirect). Not looked up in a source.
- `2026-10-30-hunting-exploitation-of-the-max-severity-gitlab-flaw-cisa-just-flagged`
  - Rotate ... the secrets in gitlab-secrets.json That file holds database encryption keys. Replacing them without a migration can make stored CI variables and tokens unreadable. I did not check GitLab's current rotation guidance. Worth a caution if confirmed.
- `2026-10-31-wordpress-core-rce-under-mass-exploitation-find-patch-and-hunt`
  - Nearly 63,000 attempts in the first 24 hours after the patch The cited article says 'over the past 24 hours' on October 30; another outlet says the first 24 hours after release. Wordfence's own post came back empty, so the window was not settled.
- `2026-11-02-fake-it-support-on-teams-meets-ad-cs-abuse-a-defender-s-playbook`
  - 'Request ID' column in the CSV mismatch filter certutil may label the RequestID column 'Issued Request ID', which would leave that output column blank. No Microsoft page with the display names could be read; the post does tell readers to run certutil -schema.
  - $ekus = @($t.pKIExtendedKeyUsage) counts as empty when a template has no EKU In PowerShell @($null).Count is 1, so if the AD module returns $null for the unset attribute, no-EKU templates are reported as not authentication-capable. Could not run the AD module to see what it returns. Safe rewrite if wanted: @($t.pKIExtendedKeyUsage | Where-Object { $_ }).
  - Comparing the UPN and CN columns of the CA database finds ESC1 certificates The attacker's name can sit only in the certificate's SAN, which may not be reflected in those columns. No primary source confirmed what fills the UPN column.
- `2026-11-03-linux-kernel-tcp-rce-find-exposed-hosts-patch-rhel-and-mitigate-ubuntu`
  - nftables file in /etc/nftables.d protects the host until the fix lands The post loads it once with nft -f and never says that it is lost at reboot unless /etc/nftables.conf includes it and the service is enabled. An omission, not a false statement.
- `2026-11-04-synology-nas-ransomware-exploiting-an-old-dsm-flaw-find-patch-and-hunt`
  - Use a dedicated, low-privilege audit account with key-based SSH DSM is widely reported to allow SSH only for members of the administrators group, which would make a low-privilege SSH account impossible. Synology's knowledge base pages came back empty, so this was not confirmed.
  - Synology patched the flaw in December 2024 Matches Synology's press release, but the advisory it links (SA-24:20) was first published on 2024-11-05; the last updates (DSM 6.2) came on 2024-12-05. Left as is.
- `2026-11-08-barracuda-email-security-gateway-root-chain-find-patch-and-hunt`
  - 'Older ESG deployments commonly served the admin UI on a non-standard port such as 8000' Plausible, but we did not find a Barracuda page to confirm it.
- `2026-11-10-icm2shell-and-proxygate-patching-and-hunting-four-critical-sap-flaws`
  - Title and tags The title is accurate as it stands (both names are real flaw names), so no change is suggested.
  - Web Dispatcher patch steps extract the archive into the instance's own exe directory On installs where sapcpe copies binaries from the central kernel directory at start, the old files may be copied back. The post does check the version afterwards. SAP Note 908097 has the procedure but needs a login.
  - 'sapwebdisp -version' SAP's training page documents 'sapwebdisp -v'. We could not confirm whether the long form is accepted too.
  - Parent process names on Linux ABAP work processes often run through a link named dw.sap&lt;SID>_&lt;instance>, so auditd's comm field may not read disp+work. Not confirmed from a source.
  - Modification-handler rules (regimatch, [OR], RegForbiddenURL) Syntax looks right, but SAP's help pages could not be opened to confirm it. The post already tells the reader to verify it.
  - Ansible task 'Find SAP instance profiles' Its result is never used, and /usr/sap/&lt;SID>/SYS/profile is usually a symlink the find module will not follow. Harmless, but it does nothing.
- `2026-11-11-outlook-ntlmv2-hash-leak-find-patch-block-and-hunt-for-relay`
  - Software inventory query matches only names containing 'outlook' or 'office' Microsoft 365 Apps may be listed under a different name, which this would miss. Microsoft's table page gives no list of names.
  - Why section: after WebDAV fallback, 'Windows answers with an NTLMv2 challenge-response' For the 2023 Outlook flaw Microsoft said the hash is not sent over the WebDAV fallback. Whether that holds for this flaw is not stated anywhere we could read.
- `2026-11-12-sckit-and-screenconnect-finding-exposed-msp-instances-and-hunting-rogue-clients`
  - Second KQL query requires a non-empty RemoteUrl A rogue client that calls its relay by bare IP address may have no RemoteUrl and would be dropped. We did not find Microsoft text on how that column is filled for relay traffic.
- `2026-11-13-n-central-exploited-on-hotfix-2-find-exposure-lock-down-apis-hunt-compromise`
  - 'so the install date sets the start of your hunting window' This reads backwards: compromise that survived a patch happened before the install date, so the window should start well before it. Suggested wording: 'so hunt from well before the install date, not from it.' Logic only, no source line found.
  - Candidate path /dms/services/ServerEI N-able says the older EI API is gone from N-central 2025.4 on, with EI2 still available, so this check returns nothing useful on current versions. The post already calls the paths candidates.
  - Exact menu path for the Legacy API switch Taken from N-able's developer page, which describes re-enabling it. N-able's how-to article on disabling it did not load.
- `2026-11-17-optimizely-script-hijack-hit-178-sites-and-your-third-party-javascript-needs-guardrails`
  - "This is how firms like Report URI were able to see this campaign at all" (through CSP reports). Coverage says Report URI scanned 1,611 Optimizely snippets and found code in 188. Whether CSP reports gave the first signal could not be confirmed; its own post was not read.
- `2026-11-18-java4shell-response-playbook-find-exposed-hosts-patch-the-jdk-and-hunt-for-rce`
  - CVE class: "out-of-bounds write". Matches coverage; CISA enrichment labels it CWE-122 heap-based buffer overflow, which is a kind of out-of-bounds write. No change needed.
- `2026-11-20-vmware-vcenter-zero-day-exploited-by-armory-castle-find-patch-and-hunt`
  - rpm -qa pattern vmware-(vpxd|vmdir), and an ldapsearch filter on createTimeStamp/modifyTimeStamp. The directory package name and support for >= filters on these attributes in vmdir could not be confirmed. The post already hedges the LDAP query.
- `2026-11-21-cisco-expressway-under-active-attack-find-exposure-patch-and-hunt-lateral-movement`
  - xStatus SystemUnit Software over a non-interactive SSH exec The post itself says to verify the path. I did not confirm that the admin shell accepts exec requests.
- `2026-11-22-ghostscript-sandbox-escape-through-file-uploads-find-patch-and-hunt`
  - policy.xml pattern list ept.c also registers EPT2 and EPT3 decoders, and I did not test whether content sniffing can ever select them past this policy. Blocking the PS and PDF modules may be broader. Not tested.
- `2026-11-23-azure-api-management-classic-tier-flaw-find-exposure-rotate-secrets-hunt`
  - az rest inventory and regeneration loops The list APIs return a nextLink, and az rest appears to send one request only, so an instance with many named values or subscriptions could be listed in part. I found no page stating the default page size or that az rest ignores nextLink.
- `2026-11-25-drupal-fail2install-is-under-active-attack-find-patch-and-hunt-for-compromise`
  - CVSS score of 9.8 The Hacker News gives 9.8. The CVE record has no vendor CVSS, CISA's entry in it (dated November 27) says 8.1, and Drupal rates it 20/25. The post matches its source, so not changed.
  - Sigma sample: ParentImage|endswith '/php-fpm' Debian and Ubuntu name the binary with its version, such as php-fpm8.2 (the Cacti post lists those names), so endswith would miss it on the www-data systems this post assumes. "contains" would fix it. The Debian file list page refused me, so no source.
- `2026-11-26-responding-to-the-pan-os-fragnesia-exploit-chain-exposure-patching-and-threat-hunting`
  - show config running | match interface-management-profile match prints only the matching lines, so in the default format it may not show which interface each line belongs to, although the text promises that. "show | match" in set format is the usual way. I found no Palo Alto page to quote.
- `2026-11-27-unpatched-cacti-zero-day-find-exposed-servers-kill-guest-access-hunt-for-rce`
  - auth_method of 0 means no authentication True for old releases. The Cacti changelog shows None was removed as an option and current code moves such installs to Builtin, so on 1.2.31 the check mostly finds leftovers. Harmless, left alone.
- `2026-11-28-responding-to-nfs2root-find-exposed-nfs-servers-patch-and-hunt`
  - Files in the inventory marked nfsd 'active' when /proc/fs/nfsd is mounted The filesystem can be mounted with zero threads. The post tells readers to rely on the threads value, so left alone.
- `2026-11-30-wp-rocket-rce-under-active-exploitation-find-patch-and-hunt-webshells`
  - nginx location that denies PHP in uploads and cache Works only if placed before the site's general PHP location, since nginx uses the first matching regex location. The post doesn't say so but tells readers to test for a 403.
- `2026-12-03-django4shell-finding-exposed-geodjango-apps-patching-fast-and-hunting-for-rce`
  - CVSS 9.0 The news source cites 9.0 and the CNA record says 8.8/8.7. Corrected to the record at medium confidence; where 9.0 came from was not found.
- `2026-12-04-acronis-backup-plugin-flaw-hits-cisa-kev-find-patch-and-hunt`
  - Blocking 2086/2087 restricts WHM cPanel enables service subdomains by default, so WHM also answers at whm.&lt;domain>. The nft example may still stop it, because the drop rule also hits Apache's loopback proxy connection, but a CSF port restriction may not. Not settled from docs.
- `2026-12-05-teamcity-build-agent-hijacking-find-exposure-patch-and-hunt-rogue-agents`
  - teamcity-auth.log is one of the server log files JetBrains' log page lists teamcity-http-auth.log (off by default) and never teamcity-auth.log, but a JetBrains support reply names /opt/teamcity/logs/teamcity-auth.log, so the file seems to exist. Left alone.
- `2026-12-06-veeam-service-provider-console-under-active-attack-find-patch-and-hunt`
  - 9.3.0.35057 was released in August 2026 Veeam disclosed the flaws on Aug 4, 2026, but N-able says the build has been available since July 30, 2026. No Veeam release-date page was read, so the August wording stays.
  - Hunt 1 finds the VSPC folders from InstallLocation in the uninstall keys If the installer leaves InstallLocation empty, the script silently checks only IIS folders. Not confirmed either way.
- `2026-12-07-responding-to-the-unpatched-exchange-owa-zero-day-exposure-mitigation-and-hunting`
  - Transport rule patterns use \b Microsoft's table of supported patterns does not list \b, but it does not say it is unsupported. Test the patterns first; the post already says so.
- `2026-12-08-teamviewer-cvss-10-rce-chain-find-every-install-patch-fast-hunt-for-abuse`
  - DeviceEvents has action types ServiceInstalled and ScheduledTaskCreated Microsoft's public schema page does not list the action types, so the names were not confirmed in a document.
  - The script checks 'the TeamViewer-specific registry hive' and '# 4. Running processes and services' The code reads neither a TeamViewer registry key nor running processes, only services. Suggested wording: 'checks the uninstall keys (machine and per-user), TeamViewer services, and the common drop locations'. Not a finding because no outside source applies; it is visible in the post's own code.
- `2026-12-09-hashicorp-ci-compromise-freeze-upgrades-verify-binaries-rotate-secrets-hunt`
  - The Renovate rule freezes all HashiCorp updates It matches names starting with hashicorp/. The Vault Helm chart is probably named just 'vault' in Renovate, so chart bumps may still get through. Not confirmed in Renovate's docs.
  - The inventory script runs each binary it finds to get its version Running possibly tampered binaries during an investigation is risky. This is a judgement, not a factual error.
- `2026-12-11-f5-big-ip-apm-and-ai-guardrails-zero-days-find-patch-and-hunt`
  - Hotfix install steps are complete BIG-IP hotfixes normally also need the matching base ISO in /shared/images. F5's page confirming this was not found, so the correction does not mention it.
  - md5sum -c /shared/images/&lt;fixed-image>.iso.md5 verifies the image If the .md5 file holds only the file name, this works only when run from /shared/images. The file format was not confirmed.
- `2026-12-11-fortimanager-and-fortianalyzer-auth-bypass-under-active-attack-find-patch-and-hunt`
  - Hunt 1 reads the source from a field called "ui", and the Splunk version from srcip/src FortiManager logs I could read put the login address in the message text, and the exact field name for the source varies by version. The post says to check a sample first, so I left it. If the Splunk search finds no srcip or src field it returns nothing.
- `2026-12-13-iis-forms-authentication-rce-under-active-attack-find-patch-and-hunt`
  - [System.IO.File]::ReadLines on live IIS logs (also the HTTPERR parser in the IIS2Bleed post) .NET opens the file with FileShare.Read, which fails if another process has it open for writing. If HTTP.sys holds the current log that way, the newest log errors out and is skipped. I found no Microsoft page confirming how HTTP.sys opens it, and could not test on Windows.
  - "Without them, you can't tell an authenticated request from an unauthenticated one" IIS logs cs-username by default, and the post's own script prints it, so the claim looks too strong for integrated-mode Forms auth. No official page read here states it for Forms auth. Logging cookies also writes login tickets to disk, which the post does not mention.
- `2026-12-14-iis2bleed-under-active-probing-find-patch-and-hunt-exposed-windows-hosts`
  - The HTTP.sys ETW trace shows "exactly what a suspicious client is sending" The provider is real, but I could not confirm that it records full raw requests.
  - Comparing http.sys ProductVersion with the fixed OS build A driver file can carry a slightly different revision from the OS build, and Windows 11 25H2 may report 26100 on the file and 26200 for the OS. That errs toward "VULNERABLE", not toward a false OK. Not testable here.
- `2026-12-16-citrix-netscaler-svm-under-agentic-attack-find-patch-and-hunt-config-theft`
  - cadence_hunt.py flags "sessions" The script measures each source over the whole log and never splits sessions, so on the suggested week of admin traffic nearly every admin scores as a multi-hour session. It is noisy, not blind. A real fix means adding session splitting.
  - Scoring by source IP See the outdated entry: the reported attacker rotated across three addresses, which splits its activity in this script and in Hunt 1.
- `2026-12-19-eight-exploited-mitel-flaws-find-exposed-servers-patch-and-hunt`
  - Censys query services.http.response.html_title: "MiCollab" and ip: &lt;cidr> This is the older Censys Search syntax and may not work on the current Censys platform. Not looked up; the post tells readers to validate it.
- `2026-12-21-keycloak-auth-bypass-under-active-attack-find-exposed-instances-patch-and-hunt-takeovers`
  - Step 2 exports the realm to /tmp inside the pod and Step 5 diffs against it later The export stays in the pod's own filesystem, so it is likely lost when the upgrade replaces the pod. The post never says to copy it out. I did not verify a copy command that works in the Keycloak image, so no edit is offered.
- `2026-12-22-ivanti-credential-abuse-and-storm-3429-audit-entra-id-service-principals`
  - $_.PublisherName on Get-MgServicePrincipal output The v1.0 property table has no publisherName, but the same version's example response shows it. If absent, the match does nothing and the column is blank; the display-name match still works.
- `2026-12-24-unpatched-smb-signing-flaw-find-exposed-hosts-and-hunt-for-tampering`
  - Event ID 551 in Microsoft-Windows-SMBServer/Security covers session authentication failures Matches what I know, but I found no Microsoft page that states it. The post already tells readers to verify it.
- `2026-12-25-reproducible-builds-in-ci-verifying-artifacts-bit-for-bit-with-sigstore-and-slsa`
  - Step 4 verifies provenance on a container image, but Step 2 only makes provenance for a file The generic generator used in Step 2 attaches nothing to an image; images need the container generator. The post doesn't claim the two steps connect, but a reader following both would find no attestation to verify.
