---
title: "Django4Shell: Finding Exposed GeoDjango Apps, Patching Fast, and Hunting for RCE"
date: 2026-12-03
category: "thought-leadership"
tags: ["django", "vulnerability-management", "incident-response", "appsec", "threat-hunting"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Every few years a framework bug gets a \"-Shell\" nickname. The name usually means two things. The flaw can lead to remote code execution, and a lot of..."
---

Every few years a framework bug gets a "-Shell" nickname. The name usually means two things. The flaw can lead to remote code execution, and a lot of teams are about to find out they don't know where that framework runs.

Django4Shell, tracked as **CVE-2026-124827** with a **CVSS score of 8.8**, fits that pattern. The Django maintainers shipped **6.1.4, 6.0.11, and 5.2.20**, which address **seven** security vulnerabilities. The headline one could allow remote code execution when untrusted raster data is assigned to a GeoDjango **`RasterField`**. Django says that was reachable by default through the admin, `ModelForm`s, and writable model serializers. Geometry fields were not affected. It was named by Mohamed K. Fathy, head of cybersecurity at Robusta Technology Group, and it is described as an **incomplete fix**, meaning an earlier patch didn't fully close the hole.

This post covers the three tasks I'd run in order: **find** every GeoDjango deployment, **patch** it (with stopgaps where you can't patch today), and **hunt** for signs that someone reached code execution before you did.

## What We Know and What We Don't

Here's the confirmed information:

| Detail | Status |
|---|---|
| CVE | CVE-2026-124827 |
| CVSS | 8.8 (high) |
| Fixed releases | 6.1.4, 6.0.11, 5.2.20 |
| Total vulns in release | Seven |
| Attack surface | Untrusted raster data assigned to a `RasterField` (PostGIS only) |
| Nature | Incomplete fix of a prior issue |

Here's what you should **confirm in the official Django security advisory** before acting on assumptions:

- Whether any of your models use `RasterField`, and what can write to it.
- Which earlier issue this incomplete fix relates to.
- Whether authentication is required to reach the vulnerable path in typical deployments.
- Details and severities of the other six vulnerabilities in the same release.
- Support status if you're on a branch outside 6.1, 6.0, or 5.2.

I won't guess at the exploit mechanics. The good news is that you don't need them to find exposure, patch, or hunt for post-exploitation behavior. All three depend on knowing your environment, not knowing the payload.

### Why "Incomplete Fix" Should Bother You

An incomplete fix means at least one of these was true for some period:

1. Teams patched the original issue, closed the ticket, and believed they were safe.
2. Someone, the reporter or possibly others, found that the patch could be bypassed.

If you patched the earlier issue and moved on, your risk register may say "remediated" for an exposure that never really closed. Treat this as a reminder to keep regression coverage for security fixes in your own code. We'll come back to that.

## Step 1: Find Every GeoDjango Deployment

GeoDjango is `django.contrib.gis`. Many Django apps never touch it. The ones that do (logistics, real estate, field-service, mapping, civic tech) often expose geometry fields in public forms or in admin interfaces with map widgets.

You need two inventories: **which apps run a vulnerable Django version**, and **which of those actually use GeoDjango, `RasterField` in particular**.

### 1a. Source Code: Who Uses `django.contrib.gis`?

Start with your repos. If you're on GitHub, code search across the org is the fastest first pass:

```
org:your-org "django.contrib.gis" language:Python
```

For a local or mirrored checkout of many repos, a ripgrep sweep works well:

```bash
#!/usr/bin/env bash
# find-geodjango.sh — run from a directory containing cloned repos
set -uo pipefail   # no -e: rg exits 1 when it finds nothing

echo "== Repos with django.contrib.gis in settings/INSTALLED_APPS =="
rg -l --type py "django\.contrib\.gis" . | awk -F/ '{print $2}' | sort -u

echo
echo "== RasterField (the field CVE-2026-124827 affects) =="
rg -n --type py "RasterField" .

echo
echo "== GIS form fields and widgets (likely user-facing input) =="
rg -n --type py \
  -e "from django\.contrib\.gis import forms" \
  -e "gis\.forms\.(Geometry|Point|LineString|Polygon|Multi\w+)Field" \
  -e "OSMWidget|OpenLayersWidget" \
  -e "GISModelAdmin" \
  .

echo
echo "== PostGIS / SpatiaLite / other spatial DB backends =="
rg -n -e "django\.contrib\.gis\.db\.backends\.\w+" .
```

Rank the results by exposure:

- **Highest:** `RasterField` models that take outside input through a `ModelForm` or a writable model serializer.
- **High:** `RasterField` models registered in the admin. Admin sits behind auth, but admin credentials get phished, reused, and shared more often than anyone admits.
- **Medium:** custom views or import jobs that assign user-supplied values to a `RasterField`.
- **Lower:** apps that only use geometry fields ("drop a pin" forms, map widgets). Django says those weren't affected. Still patch, but it isn't your first fire.

### 1b. Running Environments: What Version Is Actually Deployed?

The version in `requirements.txt` and the version in the running container are often different. Check what's deployed.

This script runs inside any Python environment (container, VM, venv) and reports whether Django is vulnerable and whether GIS is importable and configured:

```python
#!/usr/bin/env python3
"""django4shell_check.py — report Django version status and GeoDjango usage."""
import os
import sys
from importlib.metadata import version, PackageNotFoundError

try:
    from packaging.version import Version
except ImportError:
    sys.exit("packaging not installed: pip install packaging")

# Fixed releases per the Django security release. Confirm against the advisory.
FIXED = {
    (6, 1): Version("6.1.4"),
    (6, 0): Version("6.0.11"),
    (5, 2): Version("5.2.20"),
}

try:
    installed = Version(version("Django"))
except PackageNotFoundError:
    print("Django: not installed")
    sys.exit(0)

branch = (installed.major, installed.minor)
fixed = FIXED.get(branch)

if fixed is None:
    status = "UNKNOWN/UNSUPPORTED BRANCH - check advisory, plan upgrade"
elif installed >= fixed:
    status = f"PATCHED (>= {fixed})"
else:
    status = f"VULNERABLE (< {fixed})"

print(f"Django {installed}: {status}")

# Is GeoDjango actually enabled in this project's settings?
settings_module = os.environ.get("DJANGO_SETTINGS_MODULE")
if settings_module:
    try:
        import django
        django.setup()
        from django.conf import settings
        gis_enabled = "django.contrib.gis" in settings.INSTALLED_APPS
        print(f"GeoDjango in INSTALLED_APPS: {gis_enabled}")
    except Exception as exc:  # noqa: BLE001
        print(f"Could not load settings ({settings_module}): {exc}")
else:
    print("DJANGO_SETTINGS_MODULE not set; GIS usage not checked")
```

Run it across a Kubernetes fleet:

```bash
for pod in $(kubectl get pods -A -l app.kubernetes.io/framework=django \
    -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}{"\n"}{end}'); do
  ns="${pod%%/*}"; name="${pod##*/}"
  echo "--- $ns/$name"
  kubectl exec -i -n "$ns" "$name" -- python - < django4shell_check.py 2>/dev/null \
    || echo "exec failed"
done
```

Adjust the label selector to whatever your org uses. If you don't have a consistent label for Django workloads, add that to the lessons-learned list.

### 1c. Images and SBOMs

If you generate SBOMs or scan images in your registry, query them directly. With Syft and a quick `jq` filter:

```bash
syft registry.example.com/team/app:latest -o json \
  | jq -r '.artifacts[] | select(.name|ascii_downcase=="django") | "\(.name) \(.version)"'
```

Scanners like Grype or Trivy will flag the CVE once their databases pick it up. Don't wait on feed latency for a flaw like this, though. Querying the SBOM by version works today.

### 1d. External Exposure: Fingerprinting GeoDjango From the Outside

GeoDjango's map widgets ship static assets. If a project runs `collectstatic` with `django.contrib.gis` installed, files like `gis/js/OLMapWidget.js` usually end up under your static URL. That gives you a cheap external check **against your own assets**:

```bash
#!/usr/bin/env bash
# Probe your own hostnames for GeoDjango static assets.
# Only run against systems you own or are authorized to test.
while read -r host; do
  for path in /static/gis/js/OLMapWidget.js /assets/gis/js/OLMapWidget.js; do
    code=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 "https://${host}${path}")
    [[ "$code" == "200" ]] && echo "GEODJANGO-LIKELY ${host}${path}"
  done
done < hostnames.txt
```

This won't catch everything. Custom `STATIC_URL`s, CDNs, and API-only apps will slip past it. It's still a useful cross-check against your code inventory. Any hit that isn't on your internal list is shadow IT you just found.

## Step 2: Patch, and Mitigate Where You Can't Yet

### The Actual Fix

Upgrade to the fixed release on your branch:

```bash
# pip / requirements.txt
sed -i -E 's/^[Dd]jango==6\.1\.[0-9]+/Django==6.1.4/;
           s/^[Dd]jango==6\.0\.[0-9]+/Django==6.0.11/;
           s/^[Dd]jango==5\.2\.[0-9]+/Django==5.2.20/' requirements.txt

# Poetry
poetry add "django@^6.1.4"     # or ~6.0.11 / ~5.2.20 to stay on your branch

# uv
uv add "django>=6.1.4,<6.2"
```

These are patch releases on supported branches, so breaking changes should be minimal. Still, run your test suite with your GIS tests in it. Remember that this release contains **seven** fixes, not one. Read the advisory for the other six. One of them may matter more to your specific app than the headline CVE.

If you're on a branch that isn't 6.1, 6.0, or 5.2, you have a bigger problem than this CVE. Check the advisory and Django's supported versions page, and treat the branch upgrade as urgent work rather than backlog.

Here's a CI guardrail that will fail the build if anyone reintroduces a vulnerable version:

```python
# tests/test_security_floor.py
import django
from packaging.version import Version

MIN_BY_BRANCH = {(6, 1): "6.1.4", (6, 0): "6.0.11", (5, 2): "5.2.20"}

def test_django_meets_security_floor():
    v = Version(django.get_version())
    floor = MIN_BY_BRANCH.get((v.major, v.minor))
    assert floor is not None, f"Django {v} is on an unvetted branch"
    assert v >= Version(floor), f"Django {v} is below security floor {floor}"
```

### Stopgaps for the Apps You Can't Patch Today

Some app will have a frozen release train, a vendor dependency, or a team that's out this week. Do these in the meantime, knowing that **none of them replaces the patch**.

**Shrink the reachable surface.** If the GIS input lives in the admin, put the admin behind your VPN, SSO proxy, or an IP allowlist now. At the nginx layer:

```nginx
location /admin/ {
    allow 10.0.0.0/8;
    allow 192.0.2.10;        # bastion / VPN egress
    deny  all;
    proxy_pass http://django_upstream;
}
```

**Stop accepting untrusted raster input.** Mark every `RasterField` as `editable=False`, which keeps it out of the admin and `ModelForm`s unless a form lists it explicitly, and make it read-only in serializers. The patch makes `editable=False` the default too. This is the most effective stopgap on the list.

**Pre-validate geometry strictly, as general hardening.** This one does nothing for CVE-2026-124827, because geometry fields weren't affected. Still, if your form only ever needs a lat/lon point, there's no reason to hand arbitrary geometry text to native parsing libraries. GeoDjango's `GeometryField.to_python()` skips its deserialization step when it already receives a `GEOSGeometry` object. You can parse a narrow JSON format yourself and pass in a constructed `Point`:

```python
# forms_strict.py — defense in depth, NOT a substitute for patching
import json
import math

from django.contrib.gis import forms
from django.contrib.gis.geos import Point
from django.core.exceptions import ValidationError

MAX_LEN = 256


class StrictGeoJSONPointField(forms.PointField):
    """Accept only {"type": "Point", "coordinates": [lon, lat]} in WGS84.

    Rejects the default OpenLayers widget's input, which is in EPSG:3857, not degrees.
    """

    def to_python(self, value):
        if value in self.empty_values:
            return None
        if isinstance(value, Point):
            return super().to_python(value)
        if not isinstance(value, str) or len(value) > MAX_LEN:
            raise ValidationError("Invalid location.", code="invalid")

        try:
            data = json.loads(value)
        except ValueError:
            raise ValidationError("Invalid location.", code="invalid")

        if not isinstance(data, dict) or set(data) != {"type", "coordinates"}:
            raise ValidationError("Invalid location.", code="invalid")
        if data["type"] != "Point":
            raise ValidationError("Invalid location.", code="invalid")

        coords = data["coordinates"]
        if not (isinstance(coords, list) and len(coords) == 2):
            raise ValidationError("Invalid location.", code="invalid")

        lon, lat = coords
        for c in (lon, lat):
            if isinstance(c, bool) or not isinstance(c, (int, float)) or not math.isfinite(c):
                raise ValidationError("Invalid location.", code="invalid")
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise ValidationError("Location out of range.", code="invalid")

        # Hand GeoDjango a constructed geometry, not attacker-controlled text.
        return super().to_python(Point(float(lon), float(lat), srid=4326))
```

To repeat the caveat: this doesn't block the Django4Shell exploit, which goes through `RasterField`. It does reflect a good permanent design principle: **narrow untrusted input to the smallest grammar your feature needs** before native code ever sees it.

**Harden the runtime.** Assume code execution is possible and limit what it buys an attacker:

```yaml
# Kubernetes pod spec excerpt
securityContext:
  runAsNonRoot: true
  runAsUser: 10001
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: ["ALL"]
  seccompProfile:
    type: RuntimeDefault
```

Pair that with an egress `NetworkPolicy` that only allows your database, cache, and the specific APIs the app calls. A reverse shell that can't reach the internet is just a failed process.

## Step 3: Hunt for Signs of RCE

Exploit details are thin, so hunt for **what successful code execution looks like** rather than for a payload signature. That approach also holds up against variants and bypasses, which matters for a bug that is itself a bypass of an earlier fix.

### The Core Signal: Your Web Worker Spawned Something

Gunicorn, uWSGI, Daphne, and Uvicorn workers should almost never `execve` a shell, `curl`, `wget`, or a netcat binary. When they do, it deserves a look.

**Falco rule:**

```yaml
- list: django_server_procs
  items: [gunicorn, uwsgi, daphne, uvicorn]

- list: suspicious_children
  items: [sh, bash, dash, zsh, ash, curl, wget, nc, ncat, socat, perl, python, python3, base64]

- rule: Suspicious Process Spawned by Django App Server
  desc: A Django application server process spawned a shell or network tool
  condition: >
    spawned_process
    and (proc.pname in (django_server_procs) or proc.aname[2] in (django_server_procs)
         or proc.pcmdline contains "gunicorn" or proc.pcmdline contains "uwsgi"
         or proc.pcmdline contains "daphne" or proc.pcmdline contains "uvicorn")
    and proc.name in (suspicious_children)
  output: >
    Django worker spawned %proc.name (cmd=%proc.cmdline parent=%proc.pname
    container=%container.name image=%container.image.repository)
  priority: CRITICAL
  tags: [django4shell, rce, mitre_execution]
```

Tune this for your stack. Gunicorn workers often show up as `python` rather than `gunicorn`, depending on how they're launched, which is why the rule also checks the parent's command line (`proc.pcmdline`). Some apps legitimately shell out (image processing, PDF generation). Allowlist those by exact command line, not by binary name.

**auditd on VMs:**

```bash
# /etc/audit/rules.d/django4shell.rules
-a always,exit -F arch=b64 -S execve -F euid=www-data -k django_exec
-a always,exit -F arch=b32 -S execve -F euid=www-data -k django_exec
```

```bash
ausearch -k django_exec --start today -i | grep -E 'exe=.*(sh|curl|wget|nc|perl)'
```

**osquery for a fleet-wide snapshot:**

```sql
SELECT p.pid, p.name, p.cmdline, p.start_time,
       pp.name AS parent_name, pp.cmdline AS parent_cmdline
FROM processes p
JOIN processes pp ON p.parent = pp.pid
WHERE (pp.cmdline LIKE '%gunicorn%' OR pp.cmdline LIKE '%uwsgi%'
       OR pp.cmdline LIKE '%daphne%' OR pp.cmdline LIKE '%uvicorn%')
  AND p.name IN ('sh','bash','dash','curl','wget','nc','ncat','socat','perl');
```

### Secondary Signals

**Unexpected files in writable paths.** Look for new `.py`, `.pyc`, `.so`, or script files in `MEDIA_ROOT`, `/tmp`, or anywhere your app user can write:

```bash
find /srv/app/media /tmp /var/tmp -type f -newermt "2026-11-01" \
  \( -name '*.py' -o -name '*.so' -o -name '*.sh' -o -perm -u+x \) -ls
```

Choose the date window from your own risk assessment. Because this is an incomplete-fix bypass, the exposure window may predate the public announcement. Check the advisory for disclosure timeline details and look back further than feels comfortable.

**Outbound connections from app containers to destinations not in your egress baseline.** VPC flow logs or your CNI's flow logs (Cilium Hubble, Calico) are your friend here.

**Application error patterns.** Exploitation attempts against parsing code usually generate noise before they succeed. Look for spikes in 500s or validation errors on endpoints that accept raster data, the admin included:

```bash
# nginx combined log: POSTs with 500s to likely GIS endpoints, top offenders
awk '$6 ~ /POST/ && $9 == 500 {print $1, $7}' /var/log/nginx/access.log* \
  | grep -Ei 'admin|raster|location|geo|map|area|boundary' \
  | sort | uniq -c | sort -rn | head -50
```

Swap the path regex for the actual endpoints from your Step 1 inventory. That's another reason the inventory comes first.

**Python-level audit hooks.** For long-term visibility, Python's `sys.addaudithook` (PEP 578) can log `subprocess.Popen` and `os.system` calls from inside the app at very low cost:

```python
# wsgi.py — add before application load
import logging
import sys

_audit_log = logging.getLogger("security.audit")
_WATCH = {"subprocess.Popen", "os.system", "os.exec", "os.posix_spawn"}

def _hook(event, args):
    if event in _WATCH:
        _audit_log.warning("audit_event=%s args=%r", event, args[:2])

sys.addaudithook(_hook)
```

Ship those logs to your SIEM and alert on anything not in your known-good list.

### If You Find Something

If a hunt hits, assume full application compromise and act on that basis:

1. **Isolate** the workload (scale to zero or cordon and quarantine) and preserve the container filesystem and memory if your tooling allows.
2. **Rotate everything the process could read.** That includes `SECRET_KEY` (which invalidates sessions and signed tokens), database credentials, cloud credentials from the instance metadata or service account, API keys in env vars, and email or SMS provider tokens.
3. **Review the database** for new superusers or staff accounts and unexpected permission changes:
   ```sql
   SELECT id, username, email, is_superuser, is_staff, date_joined, last_login
   FROM auth_user
   WHERE date_joined > NOW() - INTERVAL '60 days'
      OR last_login  > NOW() - INTERVAL '7 days'
   ORDER BY date_joined DESC;
   ```
4. **Rebuild from a known-good, patched image.** Don't clean a compromised container in place.

## The Checklist

- [ ] Code-search for `RasterField` first, then `django.contrib.gis` more broadly
- [ ] Inventory running Django versions from containers and SBOMs, not just requirements files
- [ ] Probe your own hosts externally for GeoDjango static assets and reconcile with the inventory
- [ ] Upgrade to 6.1.4, 6.0.11, or 5.2.20 on your branch
- [ ] Read the advisory for the other six vulnerabilities
- [ ] Add a CI security-floor test so vulnerable versions can't come back
- [ ] For unpatched apps, restrict admin access, stop accepting untrusted `RasterField` input, and harden the runtime
- [ ] Deploy process-spawn detection (Falco, auditd, or osquery) for Django workers
- [ ] Hunt back past the announcement date, since incomplete fixes stretch exposure windows
- [ ] If you get hits, isolate, rotate secrets, audit users, and rebuild

## The Bigger Lesson

The CVE number will fade. The pattern will repeat. Each time, the teams that handle it well are the ones who could answer "where does this run, and what version?" in minutes. They had runtime detection in place before they needed it, and they designed input handling so untrusted text reaches native libraries as rarely as possible.

The incomplete-fix angle carries its own lesson. A patch you applied once is a claim, not a guarantee. Keep regression tests for the security fixes in your own code, re-verify vendor fixes when follow-ups land, and don't let a closed ticket become a reason to stop looking.

Patch today. Then use this as an excuse to build the inventory and detection you'll want for the next "-Shell."

## Sources

- [New Django4Shell Vulnerability Enables Django RCE via GeoDjango Form Validation](https://thehackernews.com/2026/12/new-django4shell-vulnerability-enables.html) (2026-12-02)
