---
title: "Debugging Multi-Cloud Kubernetes with Cilium and Kube-Slice"
date: 2026-10-10
category: "thought-leadership"
tags: ["kubernetes", "cilium", "multi-cloud", "networking", "debugging", "ebpf"]
# series: ""      # optional: set the same value on every part of a multi-part series
# seriesOrder: 1   # this post's position within that series
excerpt: "Building robust, scalable applications across multiple Kubernetes clusters in different cloud providers presents a unique set of networking..."
---

Building robust, scalable applications across multiple Kubernetes clusters in different cloud providers presents a unique set of networking challenges. When you layer on advanced networking solutions like Cilium for eBPF-powered CNI and `kube-slice` for secure, multi-cluster network segmentation, the complexity multiplies. While powerful, this stack can lead to some head-scratching moments when things don't quite work as expected.

In this post, we'll walk through a hypothetical, yet all too common, debugging scenario involving a multi-cloud Kubernetes network mesh built with Cilium and `kube-slice`. We'll focus on practical, hands-on techniques to pinpoint and resolve connectivity issues.

## The Scenario: Inter-Cluster Service Communication Failure

Imagine we have two Kubernetes clusters: `cluster-aws` in AWS and `cluster-gcp` in GCP. Both are running Cilium as their CNI, and we've deployed `kube-slice` to create a secure, segmented network mesh between them. Our goal is for a service `frontend-app` in `cluster-aws` to securely communicate with a service `backend-api` in `cluster-gcp`.

Suddenly, `frontend-app` starts reporting connection timeouts when trying to reach `backend-api`. There have been no recent code changes to either application, leading us to suspect a networking issue within our multi-cloud mesh.

### Initial Triage: Where to Look First?

Before diving deep, let's establish a baseline and narrow down the problem space.

1.  **Application Logs:** Confirm the timeouts are indeed network-related. Are there specific error messages?
    ```bash
    kubectl logs -n default deployment/frontend-app -f
    ```
    (Expected: "connection timed out to backend-api.default.svc.slice.local")

2.  **Basic Connectivity within Clusters:** Can `frontend-app` reach other services within `cluster-aws`? Can `backend-api` be reached by other services within `cluster-gcp`? This helps isolate the problem to inter-cluster communication.
    ```bash
    # In cluster-aws
    kubectl exec -it deployment/frontend-app -- curl http://some-local-service:8080
    # In cluster-gcp
    kubectl exec -it deployment/backend-api -- curl http://some-other-local-service:8080
    ```
    If these work, the issue is almost certainly with the `kube-slice` or Cilium configuration for inter-cluster traffic.

## Deep Dive: Debugging `kube-slice` Connectivity

`kube-slice` essentially creates a secure tunnel (OpenVPN by default, WireGuard as an option in newer releases) between clusters and manages the routing of traffic across these tunnels.

### 1. Verify `kube-slice` Pods and Status

The `kube-slice` operator and gateway pods run in each worker cluster, in the `kubeslice-system` namespace. The controller runs in the `kubeslice-controller` namespace of whichever cluster hosts it.
```bash
# In both worker clusters
kubectl get pods -n kubeslice-system
# In the controller cluster
kubectl get pods -n kubeslice-controller
```
Look for any pods in `CrashLoopBackOff` or `Error` states. Check their logs.
```bash
kubectl logs -n kubeslice-system deployment/kubeslice-operator --all-containers
kubectl logs -n kubeslice-system -l kubeslice.io/pod-type=slicegateway --all-containers
```

### 2. Inspect `kube-slice` Network Slices

`kube-slice` uses custom resources called `Slice` and `SliceGateway` in each worker cluster to describe the slice and its tunnels, and `ServiceExport` and `ServiceImport` to publish services across it.
```bash
# In both clusters
kubectl get slice,slicegw -n kubeslice-system
kubectl get serviceexport,serviceimport -n default
```
Ensure the slice exists in both clusters and that each `SliceGateway` lists the other cluster under `REMOTE CLUSTER`. The `backend-api` service should have a `ServiceExport` in `cluster-gcp` and a matching `ServiceImport` in `cluster-aws`, both with status `READY` and at least one endpoint.

### 3. Check the Gateway Tunnel Status

The operator records the state of each tunnel in the `SliceGateway` status, whichever VPN type the slice uses.
```bash
# In both clusters
kubectl get slicegw -n kubeslice-system -o yaml
```
Look for these fields under `status.gatewayPodStatus`, in each entry's `tunnelStatus`:
*   **`TunnelState`**: `UP` means the tunnel is active. If it is `DOWN` or `UNKNOWN`, start with the gateway pod's logs.
*   **`IntfName`**, **`LocalIP`** and **`RemoteIP`**: Confirm the tunnel interface and both ends of the tunnel.
*   **`Latency`** and **`PacketLoss`**: Show the quality of the link.
*   **`TxRate`** and **`RxRate`**: Confirm traffic is flowing.

If the tunnel is not up, check:
*   **Firewall rules:** Gateways are exposed as a `NodePort` service over UDP by default. Are those UDP ports open between the gateway nodes' public IPs in both AWS and GCP? The KubeSlice docs ask for UDP 30000-33000. This is a common multi-cloud misconfiguration.
*   **Security Groups/Network ACLs:** Ensure the cloud provider's network security allows that UDP range between the gateway nodes.

### 4. Route Table Inspection on Gateway Pods

`kube-slice` adds routes inside the gateway pods to direct inter-cluster traffic through the tunnels.
```bash
# In both clusters, exec into a slice gateway pod
kubectl get pods -n kubeslice-system -l kubeslice.io/pod-type=slicegateway
kubectl exec -it -n kubeslice-system <gateway-pod> -c kubeslice-sidecar -- ip route show
```
You should see a route to the remote cluster's part of the slice subnet via the tunnel interface (`tun0` for OpenVPN). For example, in `cluster-aws`, you might see a route like:
```
10.1.2.0/24 via <remote-vpn-ip> dev tun0
```
where `10.1.2.0/24` is the `REMOTE SUBNET` that `kubectl get slicegw` shows. It is an overlay subnet that belongs to the slice, not the pod or service CIDR of `cluster-gcp`.

## Deep Dive: Debugging Cilium and eBPF

Cilium, with its eBPF magic, handles packet forwarding and policy enforcement on the regular network of each cluster. Slice traffic is separate: `kube-slice` uses Network Service Mesh to add a second interface to each application pod, and traffic to the slice goes through that. Cilium still matters for the gateway pods, whose VPN packets leave over the regular network, and for all in-cluster traffic.

### 1. Cilium Connectivity Test

Cilium provides a built-in connectivity test that's invaluable for diagnosing networking issues.
```bash
# In both clusters
cilium connectivity test
```
This will deploy a series of test pods and run various connectivity checks. Pay close attention to any failures, especially those related to cross-node communication. The test covers the cluster in your current context, not the slice between the two.

### 2. Cilium Monitor

The `cilium-dbg monitor` command (called `cilium monitor` before Cilium 1.15) gives you a real-time view of packets being processed by Cilium's eBPF programs. It runs inside the Cilium agent pod and filters by endpoint ID.
```bash
# In cluster-aws, find the Cilium agent pod on the node where frontend-app is running
kubectl -n kube-system get pods -l k8s-app=cilium -o wide
# Look up the endpoint ID of the frontend-app pod
kubectl -n kube-system exec <cilium-pod> -- cilium-dbg endpoint list
kubectl -n kube-system exec -it <cilium-pod> -- cilium-dbg monitor --type drop --related-to <endpoint-id>
```
This will show you any packets dropped by Cilium, along with the reason. Look for drops related to `frontend-app` trying to reach `backend-api`. Common drop reasons include:
*   `Policy denied`: Indicates a Cilium Network Policy is blocking the traffic.
*   `Invalid source ip`: Could mean an IP address spoofing or routing issue.
*   `Stale or unroutable IP`: Suggests that Cilium has no valid destination for that address.

You can also trace forwarded packets:
```bash
# In cluster-aws, on the same Cilium agent pod
kubectl -n kube-system exec -it <cilium-pod> -- cilium-dbg monitor --type drop --type trace --related-to <endpoint-id>
```
This will show you if packets are even leaving the `frontend-app` pod over its regular interface and, if so, where they are being routed.

### 3. Cilium Endpoint Status

Cilium manages endpoints for each pod. Ensure the `frontend-app` and `backend-api` pods have healthy Cilium endpoints.
```bash
# In cluster-aws, on the Cilium agent pod of frontend-app's node
kubectl -n kube-system exec <cilium-pod> -- cilium-dbg endpoint list | grep frontend-app
# In cluster-gcp, on the Cilium agent pod of backend-api's node
kubectl -n kube-system exec <cilium-pod> -- cilium-dbg endpoint list | grep backend-api
```
Look for `ready` in the status column. If an endpoint is not ready, check its log (`cilium-dbg endpoint log <id>` in the same agent pod).

### 4. Cilium Network Policy Enforcement

If `cilium-dbg monitor` shows `Policy denied`, you need to investigate your Cilium Network Policies.
```bash
# In cluster-gcp, check policies affecting backend-api and the gateway pods
kubectl get cnp -n default
kubectl get cnp -n kubeslice-system
kubectl get ccnp
kubectl describe cnp <policy-name> -n default
```
Two cases matter here:

*   **Policies on the application pods** govern their regular interface. An ingress policy on `backend-api` decides which pods in the cluster may reach it there. Allowing the gateway pods in it does not open the slice path, because slice traffic arrives on the pod's second interface.
*   **Policies on the gateway pods** can break the tunnel itself. Any policy that selects pods in `kubeslice-system` has to allow the gateways' VPN traffic to and from the other cluster.

Be careful when you add a new policy to test a theory. As soon as an ingress policy selects a pod, Cilium drops all other ingress to that pod that no rule allows.

### 5. `cilium sysdump` for Comprehensive Data

When you're truly stumped, `cilium sysdump` is your best friend. It collects a vast amount of diagnostic information from your Cilium agents and Kubernetes environment.
```bash
cilium sysdump
```
This command generates a tarball with logs, eBPF maps, network configurations, and more. While reviewing it manually can be daunting, it's invaluable for support requests and for systematically exploring all relevant configurations.

## Conclusion

Debugging multi-cloud Kubernetes networking with advanced tools like Cilium and `kube-slice` requires a methodical approach. By systematically checking the health of your `kube-slice` components, verifying the gateway tunnels, inspecting routing tables, and leveraging Cilium's powerful eBPF visibility tools, you can quickly narrow down and resolve even the most elusive connectivity issues.

Remember to always start with the basics (logs, pod status), then move to `kube-slice` specific components, and finally dive into the granular details provided by Cilium's observability tools. With practice, you'll find that these complex systems, while challenging, offer incredible insight and control over your network.