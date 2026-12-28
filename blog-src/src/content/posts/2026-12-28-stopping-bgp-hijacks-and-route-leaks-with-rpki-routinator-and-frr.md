---
title: "Stopping BGP Hijacks and Route Leaks With RPKI, Routinator, and FRR"
date: 2026-12-28
category: "thought-leadership"
tags: ["bgp", "rpki", "network-security", "frr", "containerlab", "routing"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "In February 2008, Pakistan Telecom tried to block YouTube inside its own country. It announced a more-specific /24 out of YouTube's /22, the route..."
---

In February 2008, Pakistan Telecom tried to block YouTube inside its own country. It announced a more-specific /24 out of YouTube's /22, the route escaped to an upstream, and much of the internet started sending YouTube traffic to Pakistan. No exploit was involved. Routers just did what BGP told them to do: trust the neighbor and prefer the longest match.

RPKI Route Origin Validation (ROV) is the most deployable fix for that class of failure. It lets a router ask, "Is this AS authorized to originate this prefix, at this length?" and drop the route when the answer is no.

ROV is also frequently oversold. It stops many hijacks and some leaks, but not all of either. In this post we'll build a lab that shows both sides: a hijack that ROV catches, a case where your router does the right thing and traffic *still* goes to the attacker, and a route leak that passes validation cleanly.

## How Origin Validation Works

There are four moving parts:

1. **ROA:** A signed object saying "AS X may originate prefix P, up to length L."
2. **Validator:** Software such as Routinator that fetches and cryptographically verifies the global set of ROAs.
3. **VRPs:** Validated ROA Payloads, the simple tuples of prefix, max length, and ASN that come out of validation.
4. **RTR:** The RPKI-to-Router protocol, which delivers VRPs to routers.

The router does no cryptography. It compares each route against the VRP table and assigns one of three states:

| State | Meaning | Recommended action |
|---|---|---|
| Valid | A covering VRP matches both origin AS and length | Accept |
| Invalid | Covering VRPs exist, but none match | Reject |
| NotFound | No VRP covers the prefix | Accept |

Don't reject NotFound. A large number of legitimate prefixes still have no ROA, and accepting NotFound also makes the design fail open if you lose your validators.

## The Lab Topology

```text
 victim AS64496 ----+
                    |
 attacker AS64499 --+-- transit AS64501 ---- edge AS64500
                    |                           |
                    +---- leaker AS64502 -------+
                            (peer of edge)

 routinator: 172.30.30.10 on the management network
```

We are `edge`. We buy transit from AS64501 and peer with AS64502. All ASNs and prefixes come from documentation or benchmarking ranges.

You'll need Docker and Containerlab. The FRR image must include the RPKI module, so check first:

```bash
docker run --rm --entrypoint ls quay.io/frrouting/frr:10.2.1 \
  /usr/lib/frr/modules | grep rpki
```

You want to see `bgpd_rpki.so`. If it's missing, choose an image or package built with RPKI support.

Create the working directory:

```bash
mkdir -p rov-lab/configs && cd rov-lab
touch configs/vtysh.conf
```

Save this as `rov.clab.yml`:

```yaml
name: rov

mgmt:
  network: rov-mgmt
  ipv4-subnet: 172.30.30.0/24

topology:
  kinds:
    linux:
      image: quay.io/frrouting/frr:10.2.1

  nodes:
    routinator:
      kind: linux
      image: nlnetlabs/routinator:latest   # pin a version in production
      mgmt-ipv4: 172.30.30.10
      binds:
        - configs/slurm.json:/etc/routinator/slurm.json:ro
      cmd: >-
        --exceptions /etc/routinator/slurm.json
        server --rtr 0.0.0.0:3323 --http 0.0.0.0:8323 --refresh 600

    edge:
      kind: linux
      binds:
        - configs/daemons:/etc/frr/daemons
        - configs/vtysh.conf:/etc/frr/vtysh.conf
        - configs/edge.conf:/etc/frr/frr.conf

    transit:
      kind: linux
      binds:
        - configs/daemons:/etc/frr/daemons
        - configs/vtysh.conf:/etc/frr/vtysh.conf
        - configs/transit.conf:/etc/frr/frr.conf

    victim:
      kind: linux
      binds:
        - configs/daemons:/etc/frr/daemons
        - configs/vtysh.conf:/etc/frr/vtysh.conf
        - configs/victim.conf:/etc/frr/frr.conf

    attacker:
      kind: linux
      binds:
        - configs/daemons:/etc/frr/daemons
        - configs/vtysh.conf:/etc/frr/vtysh.conf
        - configs/attacker.conf:/etc/frr/frr.conf

    leaker:
      kind: linux
      binds:
        - configs/daemons:/etc/frr/daemons
        - configs/vtysh.conf:/etc/frr/vtysh.conf
        - configs/leaker.conf:/etc/frr/frr.conf

  links:
    - endpoints: ["transit:eth1", "victim:eth1"]
    - endpoints: ["transit:eth2", "attacker:eth1"]
    - endpoints: ["transit:eth3", "edge:eth1"]
    - endpoints: ["transit:eth4", "leaker:eth1"]
    - endpoints: ["edge:eth2", "leaker:eth2"]
```

### FRR Daemons

RPKI support is a loadable module, and `-M rpki` is the part people most often miss. Save this as `configs/daemons`:

```ini
bgpd=yes
vtysh_enable=yes
zebra_options="  -A 127.0.0.1 -s 90000000"
bgpd_options="   -A 127.0.0.1 -M rpki"
```

### Lab ROAs Through SLURM

We can't publish real ROAs for benchmarking prefixes, but Routinator supports SLURM (RFC 8416), a standard format for local exceptions. We'll use it to inject two assertions. Save this as `configs/slurm.json`:

```json
{
  "slurmVersion": 1,
  "validationOutputFilters": {
    "prefixFilters": [],
    "bgpsecFilters": []
  },
  "locallyAddedAssertions": {
    "prefixAssertions": [
      {
        "asn": 64496,
        "prefix": "198.18.0.0/22",
        "maxPrefixLength": 22,
        "comment": "Lab: victim aggregate"
      },
      {
        "asn": 64500,
        "prefix": "192.0.2.0/24",
        "maxPrefixLength": 24,
        "comment": "Lab: edge prefix"
      }
    ],
    "bgpsecAssertions": []
  }
}
```

SLURM is useful in production too, for example to override a partner's broken ROA temporarily. Treat that file like a firewall exception list, with an owner, a ticket, and an expiration date.

### Router Configurations

Our edge router starts in **observe mode**: it's connected to the validator, but nothing is rejected yet. Save this as `configs/edge.conf`:

```text
frr defaults traditional
hostname edge
!
interface eth1
 ip address 10.0.3.2/30
!
interface eth2
 ip address 10.0.5.1/30
!
ip route 192.0.2.0/24 blackhole
!
rpki
 rpki polling_period 300
 rpki retry_interval 10
 rpki cache tcp 172.30.30.10 3323 preference 1
exit
!
ip prefix-list OUR-PREFIXES seq 5 permit 192.0.2.0/24
!
route-map TRANSIT-IN permit 20
 set local-preference 100
!
route-map PEER-IN permit 20
 set local-preference 200
!
route-map EXPORT-OWN permit 10
 match ip address prefix-list OUR-PREFIXES
!
router bgp 64500
 bgp router-id 10.255.0.2
 neighbor 10.0.3.1 remote-as 64501
 neighbor 10.0.5.2 remote-as 64502
 !
 address-family ipv4 unicast
  network 192.0.2.0/24
  neighbor 10.0.3.1 soft-reconfiguration inbound
  neighbor 10.0.3.1 route-map TRANSIT-IN in
  neighbor 10.0.3.1 route-map EXPORT-OWN out
  neighbor 10.0.5.2 soft-reconfiguration inbound
  neighbor 10.0.5.2 route-map PEER-IN in
  neighbor 10.0.5.2 route-map EXPORT-OWN out
 exit-address-family
```

Two details matter here:

- **Cache syntax:** Older FRR releases omit the `tcp` keyword. Check the documentation for your version.
- **`soft-reconfiguration inbound`:** This keeps received routes in memory, so policy can be reapplied when VRPs change without asking neighbors to resend their tables. RFC 9324 covers why that matters. It costs memory, so size full-table routers accordingly.

The transit provider is permissive. Save this as `configs/transit.conf`:

```text
frr defaults traditional
hostname transit
!
interface eth1
 ip address 10.0.1.1/30
!
interface eth2
 ip address 10.0.2.1/30
!
interface eth3
 ip address 10.0.3.1/30
!
interface eth4
 ip address 10.0.4.1/30
!
rpki
 rpki polling_period 300
 rpki retry_interval 10
 rpki cache tcp 172.30.30.10 3323 preference 1
exit
!
router bgp 64501
 bgp router-id 10.255.0.1
 no bgp ebgp-requires-policy
 neighbor 10.0.1.2 remote-as 64496
 neighbor 10.0.2.2 remote-as 64499
 neighbor 10.0.3.2 remote-as 64500
 neighbor 10.0.4.2 remote-as 64502
 !
 address-family ipv4 unicast
  neighbor 10.0.1.2 soft-reconfiguration inbound
  neighbor 10.0.2.2 soft-reconfiguration inbound
  neighbor 10.0.3.2 soft-reconfiguration inbound
  neighbor 10.0.4.2 soft-reconfiguration inbound
 exit-address-family
```

`no bgp ebgp-requires-policy` disables a sensible FRR safety default. It's acceptable for simulating a careless network, and a bad idea on a real edge.

Save the victim as `configs/victim.conf`:

```text
frr defaults traditional
hostname victim
!
interface eth1
 ip address 10.0.1.2/30
!
ip route 198.18.0.0/22 blackhole
!
router bgp 64496
 bgp router-id 10.255.0.3
 no bgp ebgp-requires-policy
 neighbor 10.0.1.1 remote-as 64501
 !
 address-family ipv4 unicast
  network 198.18.0.0/22
 exit-address-family
```

The attacker starts quiet. Save this as `configs/attacker.conf`:

```text
frr defaults traditional
hostname attacker
!
interface eth1
 ip address 10.0.2.2/30
!
router bgp 64499
 bgp router-id 10.255.0.4
 no bgp ebgp-requires-policy
 neighbor 10.0.2.1 remote-as 64501
```

The leaker starts out well behaved, exporting only its own prefix. Save this as `configs/leaker.conf`:

```text
frr defaults traditional
hostname leaker
!
interface eth1
 ip address 10.0.4.2/30
!
interface eth2
 ip address 10.0.5.2/30
!
ip route 203.0.113.0/24 blackhole
!
ip prefix-list OWN seq 5 permit 203.0.113.0/24
!
route-map OWN-ONLY permit 10
 match ip address prefix-list OWN
!
router bgp 64502
 bgp router-id 10.255.0.5
 no bgp ebgp-requires-policy
 neighbor 10.0.4.1 remote-as 64501
 neighbor 10.0.5.1 remote-as 64500
 !
 address-family ipv4 unicast
  network 203.0.113.0/24
  neighbor 10.0.4.1 route-map OWN-ONLY out
  neighbor 10.0.5.1 route-map OWN-ONLY out
 exit-address-family
```

## Deploy and Verify

```bash
sudo containerlab deploy -t rov.clab.yml
docker logs -f clab-rov-routinator
```

Routinator needs outbound internet access to fetch the real RPKI repositories. With an empty cache, the initial validation run takes a while, and routers receive no VRPs until it completes. That's worth remembering when planning production restarts: persist the cache directory.

Once it's ready, ask the validator directly:

```bash
curl -s http://172.30.30.10:8323/api/v1/validity/AS64496/198.18.0.0/22 \
  | jq '.validated_route.validity.state'

curl -s http://172.30.30.10:8323/api/v1/validity/AS64499/198.18.1.0/24 \
  | jq '.validated_route.validity.state'
```

You should get `"valid"` and `"invalid"`. This endpoint is also handy as a pre-change check in network automation.

Now verify the router's view:

```bash
docker exec clab-rov-edge vtysh \
  -c 'show rpki cache-connection' \
  -c 'show rpki prefix 198.18.0.0/22' \
  -c 'show bgp ipv4 unicast rpki valid' \
  -c 'show bgp ipv4 unicast rpki notfound'
```

The victim's /22 should be Valid. The peer's `203.0.113.0/24` should be NotFound, because we deliberately gave it no assertion.

## Scenario 1: The More-Specific Hijack

Have the attacker announce a /24 from inside the victim's /22:

```bash
docker exec -i clab-rov-attacker vtysh <<'EOF'
configure terminal
ip route 198.18.1.0/24 blackhole
router bgp 64499
 address-family ipv4 unicast
  network 198.18.1.0/24
end
EOF
```

Check the edge:

```bash
docker exec clab-rov-edge vtysh \
  -c 'show bgp ipv4 unicast rpki invalid' \
  -c 'show ip route 198.18.1.1'
```

The route is marked Invalid, **but it's still installed**. Validation state does nothing by itself; policy has to act on it.

### Turn On Enforcement

```bash
docker exec -i clab-rov-edge vtysh <<'EOF'
configure terminal
route-map TRANSIT-IN deny 10
 match rpki invalid
exit
route-map PEER-IN deny 10
 match rpki invalid
end
EOF
```

FRR applies route-map changes after a short delay. Then check again:

```bash
docker exec clab-rov-edge vtysh \
  -c 'show ip route 198.18.1.1' \
  -c 'show bgp ipv4 unicast neighbors 10.0.3.1 filtered-routes'
```

The /24 is out of the routing table, the lookup falls back to the legitimate /22, and the rejected route is visible under `filtered-routes`.

You may be tempted to give Invalid routes a low local preference instead of dropping them. That doesn't work: a more-specific prefix wins on longest match no matter what its local preference is. Reject Invalid routes outright.

## Scenario 2: The Router Is Right, the Traffic Is Still Hijacked

Our edge now sends traffic for `198.18.1.1` along the /22 toward transit. What does transit do with it?

```bash
docker exec clab-rov-transit ip route get 198.18.1.1
```

The next hop should be `10.0.2.2`, **the attacker**. Transit doesn't enforce ROV, so it still holds the hijacked /24. Our control plane is clean, our dashboards are green, and our packets still go to the wrong place.

Your ROV protects your routing decisions, not those of every network downstream of them. Now enforce it at transit:

```bash
docker exec -i clab-rov-transit vtysh <<'EOF'
configure terminal
route-map CUSTOMER-IN deny 10
 match rpki invalid
exit
route-map CUSTOMER-IN permit 20
exit
router bgp 64501
 address-family ipv4 unicast
  neighbor 10.0.1.2 route-map CUSTOMER-IN in
  neighbor 10.0.2.2 route-map CUSTOMER-IN in
  neighbor 10.0.3.2 route-map CUSTOMER-IN in
  neighbor 10.0.4.2 route-map CUSTOMER-IN in
end
EOF

sleep 10
docker exec clab-rov-transit ip route get 198.18.1.1
```

The next hop should now be `10.0.1.2`, the victim.

**Procurement takeaway:** Ask transit providers, "Do you reject RPKI-invalid routes from customers, peers, *and* upstreams?" Put the answer in the contract.

## Scenario 3: The Leak That Validates Cleanly

A route leak happens when a network propagates routes beyond their intended scope, such as a customer re-advertising one provider's routes to a peer. The cause can be as mundane as a missing export filter:

```bash
docker exec -i clab-rov-leaker vtysh <<'EOF'
configure terminal
router bgp 64502
 address-family ipv4 unicast
  no neighbor 10.0.5.1 route-map OWN-ONLY out
end
EOF

sleep 10
docker exec clab-rov-edge vtysh -c 'show bgp ipv4 unicast 198.18.0.0/22'
```

The edge should now prefer the path `64502 64501 64496`, because we prefer peers over transit. The state is still **Valid**: AS64496 really is the origin. ROV checks who originated a route, not how it reached you.

ROV can catch leaks that also change the origin or exceed the authorized length. The June 2019 leak that sent Cloudflare and other traffic through a small Pennsylvania company involved more-specifics generated by a BGP optimizer, exactly the kind of route a tight max length makes Invalid. Origin-preserving leaks need other controls.

### Add BGP Roles

RFC 9234 lets neighbors declare their relationship and adds the **Only to Customer (OTC)** attribute. Once a route has been sent to a customer or peer, OTC marks that it should only travel "down" to customers from there.

```bash
docker exec -i clab-rov-transit vtysh <<'EOF'
configure terminal
router bgp 64501
 neighbor 10.0.4.2 local-role provider
end
EOF

docker exec -i clab-rov-edge vtysh <<'EOF'
configure terminal
router bgp 64500
 neighbor 10.0.5.2 local-role peer
end
EOF
```

Changing a role resets the session, so schedule this in production. After it re-establishes, look at the route again:

```bash
sleep 20
docker exec clab-rov-edge vtysh -c 'show bgp ipv4 unicast 198.18.0.0/22'
```

Transit stamps the route with OTC 64501. The leaker passes it along because the attribute is transitive. Our edge receives it from a *peer* whose ASN isn't 64501, recognizes a leak, and rejects it. We caught it even though the leaker configured nothing.

### Add Conventional Guardrails

Roles depend on adoption, so back them up with a prefix filter and a prefix limit:

```text
ip prefix-list PEER-64502 seq 5 permit 203.0.113.0/24
!
route-map PEER-IN deny 10
 match rpki invalid
!
route-map PEER-IN permit 20
 match ip address prefix-list PEER-64502
 set local-preference 200
!
router bgp 64500
 address-family ipv4 unicast
  neighbor 10.0.5.2 maximum-prefix 50 80 restart 15 force
 exit-address-family
```

In production, generate those lists from IRR data using a tool like `bgpq4`. The `maximum-prefix` line warns at 80% and tears the session down above 50 prefixes, which limits the damage from a full-table leak. The `force` keyword matters: without it, only accepted prefixes are counted, not the ones our filter rejects. It requires `soft-reconfiguration inbound`, which we already enabled.

## The Max Length Trap

An attacker can also forge the origin by prepending the victim's ASN. A forged path of `64499 64496` passes origin validation because the last ASN is correct.

This is where ROA hygiene matters:

- **ROA `198.18.0.0/22`, max length 22:** A forged-origin /24 is Invalid. The attacker can only announce the /22 and must compete with your real route on path selection.
- **ROA `198.18.0.0/22`, max length 24:** A forged-origin /24 is **Valid** and wins everywhere by longest match, unless you're announcing that /24 yourself.

RFC 9319 recommends avoiding loose max lengths for this reason. Authorize exactly what you announce. If a DDoS mitigation provider needs to announce /24s during an attack, create those ROAs deliberately and document the tradeoff.

## Taking It to Production

### 1. Publish Your Own ROAs First

This protects you on every network that already enforces ROV. Inventory every announcement before you start, including anything originated by cloud, CDN, or DDoS providers. A ROA for only one origin makes your *other* legitimate origins Invalid.

### 2. Measure Before You Reject

In observe mode, export the three states:

```bash
for state in valid invalid notfound; do
  vtysh -c "show bgp ipv4 unicast rpki ${state} json" > "${state}.json"
done
```

This script separates Invalid prefixes that have a fallback route from those that would become unreachable:

```python
#!/usr/bin/env python3
"""Estimate the reachability impact of rejecting RPKI-invalid routes."""
import ipaddress
import json


def load(path):
    with open(path) as fh:
        routes = json.load(fh).get("routes", {})
    return {ipaddress.ip_network(prefix) for prefix in routes}


def find_cover(net, survivors):
    """Return the longest surviving route covering net, or None."""
    for length in range(net.prefixlen, -1, -1):
        candidate = net.supernet(new_prefix=length)
        if candidate in survivors:
            return candidate
    return None


survivors = load("valid.json") | load("notfound.json")

for net in sorted(load("invalid.json")):
    cover = find_cover(net, survivors)
    if cover is None:
        print(f"UNREACHABLE  {net}")
    elif cover.prefixlen == 0:
        print(f"DEFAULT ONLY {net}")
    else:
        print(f"FALLBACK     {net} -> {cover}")
```

Compare `UNREACHABLE` entries with your flow data. If a prefix matters to the business, contact its owner about the broken ROA, and use a time-limited SLURM exception only if necessary. Repeat the exercise for IPv6.

### 3. Run at Least Two Validators

Place them in separate failure domains and configure both on every router:

```text
rpki
 rpki polling_period 300
 rpki retry_interval 60
 rpki expire_interval 7200
 rpki cache tcp 10.20.0.10 3323 preference 1
 rpki cache tcp 10.30.0.10 3323 preference 2
exit
```

Plain RTR over TCP has no authentication or encryption. Keep it on a restricted management network, or use a protected transport that both ends support. Anyone who can tamper with the feed can influence which routes you accept.

### 4. Monitor for Staleness

A validator that's running but stuck is worse than one that's down, because routers keep trusting old data. Routinator exposes Prometheus metrics at `/metrics`:

```yaml
groups:
  - name: rpki
    rules:
      - alert: RoutinatorDown
        expr: up{job="routinator"} == 0
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Routinator {{ $labels.instance }} is unreachable"

      - alert: RoutinatorStale
        expr: routinator_last_update_done{job="routinator"} > 3600
        for: 10m
        labels:
          severity: critical
        annotations:
          summary: "No completed validation run in over an hour"
```

Confirm the metric names against your installed version. Also alert on router-side RTR session state, because a healthy validator doesn't help a router that can't reach it.

### 5. Enforce in Stages

Start with one peer or one edge router, then expand to the remaining peers and transit. Apply the policy to **every** eBGP session, since one unfiltered session is enough to let an Invalid route in. Your rollback is simple: remove the `deny 10` route-map entry.

Finally, test failure before it tests you. Stop Routinator in the lab and watch what happens as VRPs expire: routes should drift to NotFound and stay reachable. This isn't immediate: the lab doesn't set `rpki expire_interval`, and the default is 7200 seconds (two hours).

```bash
docker stop clab-rov-routinator
docker exec clab-rov-edge vtysh -c 'show rpki cache-connection'
```

Clean up when you're finished:

```bash
sudo containerlab destroy -t rov.clab.yml --cleanup
```

## What Each Control Covers

| Threat | ROV | Tight max length | BGP roles and OTC | Prefix filters and limits |
|---|---|---|---|---|
| Wrong-origin hijack | Yes | Not required | No | Partial |
| Forged-origin more-specific | Only with tight ROA | Yes | No | Partial |
| Forged-origin exact match | No | No | No | Partial |
| Origin-preserving leak | No | No | Yes, where deployed | Yes, on filtered sessions |

ASPA, which validates provider relationships along the AS path, is designed to close more of these gaps. It's worth tracking, but don't wait for it.

## Key Takeaways

- **Publish accurate ROAs now**, with max length matching what you actually announce.
- **Reject Invalid and accept NotFound.** Lowering preference doesn't stop more-specific hijacks.
- **Hold your upstreams accountable.** Your clean routing table can't fix a provider's bad one.
- **Layer your controls.** ROV validates origins; roles, filters, and prefix limits handle leaks.
- **Operate validators like production security infrastructure**, with redundancy, monitoring, and tested failure modes.

BGP still runs on trust, but it no longer has to be blind trust. Build the lab, break it a few times, and then find out how many Invalid routes your edge is accepting today.