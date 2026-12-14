---
title: "What Istio actually does, shown on two VKS clusters"
date: 2026-12-14
draft: true
description: "A service mesh is easy to describe and hard to picture. This post shows what Istio does on a running lab: two vSphere Kubernetes Service clusters in VCF 9.1 joined as one mesh with Broadcom's Istio add-on. Four animated diagrams explain the parts, the topology, the path of one request and the failover. Screenshots from the lab then show each job in turn: traffic kept local and failed over to the other cluster, a 90/10 split, mutual TLS with an access rule based on identity, and metrics in Prometheus with no change to the application."
summary: "Istio puts a proxy beside every pod and programs all of them from one control plane. On two VKS clusters in a VCF 9.1 lab, that gives three things the application never had to code: traffic control across clusters, encryption and access rules based on workload identity, and request metrics for every call. Each one is shown with the rule that produces it and a screenshot of the result."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "Multi-cluster", "Field notes"]
categories: ["Field notes"]
showToc: true
tocOpen: false
images: ["/images/what-istio-does-two-vks-clusters/share.jpg"]
params:
  seoDescription: "What Istio does, shown on two VKS clusters in VCF 9.1: failover between clusters, traffic split, mutual TLS, access rules by identity and metrics."
---

Most explanations of a service mesh stop at a sentence: it manages, secures and observes the traffic between services. The sentence is correct, but it leaves no picture behind, so this post uses a running lab instead. Two vSphere Kubernetes Service (VKS) clusters in VCF 9.1 form one Istio mesh, and every claim below comes with the rule that was applied and a screenshot of what happened.

![What a service mesh adds to a Kubernetes cluster. On the left, without a mesh: a frontend pod calls a backend pod in plain HTTP. Each application handles its own retries and timeouts, nothing is encrypted unless the code adds it, the network sees IP addresses and not who is calling, and there are no shared metrics. On the right, with Istio in sidecar mode: each pod holds the application and an Envoy sidecar proxy. The application talks to its sidecar on localhost, the two sidecars talk to each other in mutual TLS, and istiod, the control plane, sends configuration and certificates to both sidecars. istiod watches Services and pods through the Kubernetes API, issues a short-lived certificate to every workload and pushes routes, endpoints and policies to every proxy. Below, the three jobs of the mesh: traffic (routing by weight or header, retries, timeouts, failover, across clusters too), security (mutual TLS by default, identity per workload, allow and deny rules by identity) and observability (request rate, errors and latency for every pair of services, with no code change).](/images/what-istio-does-two-vks-clusters/fig-01-what-a-mesh-adds.svg)

## The short answer

| Job | What Istio does | What the lab shows |
|---|---|---|
| Traffic | Decides where each request goes: which version, which cluster, and what happens when a target fails | Calls stay in the local cluster, move to the other cluster in 2 seconds when the local copy stops, and split 90/10 on request |
| Security | Encrypts every call between pods and gives each workload an identity that rules can name | Every request arrives in mutual TLS. A caller from another namespace gets HTTP 403, from both clusters |
| Observability | Counts and times every request at both ends | Prometheus graphs per cluster, version and response code, with no change to the application |

None of this required a change to the sample application. It is a small web server that answers "Hello" with its version. It has no TLS code, no retry logic and no metrics library.

## The parts

Istio has two kinds of components.

**The data plane** is a proxy named Envoy, running as an extra container in every pod. That container is the *sidecar*. Istio adds it when the pod is created, in any namespace labelled `istio-injection=enabled`. From then on, every connection into or out of the application passes through the sidecar. The application still believes it is calling `http://helloworld:5000` directly.

**The control plane** is one deployment named `istiod`. It does three things:

- It watches the Kubernetes API for Services and pods, so it knows where every copy of every service runs.
- It acts as a certificate authority. Each sidecar gets a certificate that carries the identity of its workload, renewed automatically.
- It translates Istio's rules into proxy configuration and pushes them to every sidecar.

A rule is an ordinary Kubernetes object. Four kinds appear in this post:

| Object | What it controls |
|---|---|
| `DestinationRule` | How to reach a service: load balancing, failover, named subsets such as `v1` and `v2` |
| `VirtualService` | Where requests go: by weight, header or path |
| `PeerAuthentication` | Whether mutual TLS is required |
| `AuthorizationPolicy` | Who may call a workload |

Istio also has a newer mode with no sidecars, called ambient. The lab uses sidecars because that is the only mode Broadcom supports across clusters.

## The lab

![The lab mesh. One dashed zone is the VCF 9.1.2 workload domain wld01-a, with a Supervisor in VPC networking mode. Inside are two VKS clusters, mesh-a and mesh-b, each with one control plane node and one worker, Kubernetes 1.36 and Antrea. Each cluster holds istiod 1.30 (mesh mesh1, network network-a or network-b, signing with its own intermediate CA), a helloworld pod with an Envoy sidecar (v1 in mesh-a, v2 in mesh-b, both with pod IP 100.96.1.8), a curl pod and a loadgen pod as test clients, the Kubernetes API on a VIP (10.200.200.32 and 10.200.200.15, port 6443), an east-west gateway on a VIP (10.200.200.33 and 10.200.200.34, port 15443, TLS passthrough routed on the SNI, never decrypting) and Prometheus 3.5 (10.200.200.36 and 10.200.200.35). The pod network 100.96.0.0/11 is private, never advertised and the same in both clusters, so pods cannot call each other. Between the clusters run two flows: discovery on TCP 6443 between each istiod and the other cluster's API, and application traffic in mutual TLS on TCP 15443 between the east-west gateways. All VIPs come from the VPC External IP block 10.200.200.0/24 on the NSX load balancer. Below, one lab root CA signs an intermediate CA for mesh-a and one for mesh-b, each loaded as the cacerts secret before Istio is installed.](/images/what-istio-does-two-vks-clusters/fig-02-lab-topology.svg)

| Item | Value |
|---|---|
| Platform | VCF 9.1.2, one workload domain, Supervisor with VPC networking |
| Clusters | `mesh-a` and `mesh-b`, Kubernetes 1.36, Antrea, one control plane node and one worker each |
| Istio | Broadcom's Istio add-on for VKS, version 1.30, sidecar mode |
| Mesh layout | Each cluster runs its own `istiod` (multi-primary), each on its own network (`network-a`, `network-b`) |
| Application | `helloworld` v1 in `mesh-a`, v2 in `mesh-b`, same Service name in both |
| Clients | A `curl` pod for manual tests and a `loadgen` pod that sends about one request per second |
| Metrics | Broadcom's Prometheus add-on in each cluster |

The two clusters sit in the same workload domain, but they behave like two sites. Their pod networks are private, never advertised, and use the same address range. The `helloworld` pod has the address 100.96.1.8 in both clusters. No pod in one cluster can reach a pod in the other.

Three things join the clusters into one mesh:

1. **A shared root of trust.** One lab root CA signs an intermediate CA for each cluster. Each `istiod` signs workload certificates with its own intermediate, and every sidecar trusts the common root.
2. **Discovery.** Each `istiod` holds a read-only token for the other cluster's Kubernetes API. That is how `mesh-a` learns that `helloworld` also runs in `mesh-b`.
3. **An east-west gateway per cluster.** It is an Envoy proxy exposed on a load balancer address, and the other cluster's traffic can enter only through it.

## One request, six steps

![One request from mesh-a to helloworld-v2 in mesh-b, in six numbered steps. Step 1, in mesh-a: the client runs curl http://helloworld:5000/hello in plain HTTP, with no certificate and no idea that a second cluster exists. Step 2: its sidecar picks an endpoint from the list pushed by istiod, either the local pod 100.96.1.8:5000 or the remote gateway 10.200.200.34:15443. istiod watches the API of both clusters, knows every helloworld endpoint and replaces remote pod IPs with the remote gateway address. Step 3: mutual TLS starts at the client sidecar. The client certificate is its identity, a SPIFFE name under cluster.local/ns/sample, and the SNI names the target service. The connection crosses the routed network on TCP 15443, from VIP to VIP only. Step 4, in mesh-b: the east-west gateway reads only the SNI, forwards to the right pod and does not decrypt. Step 5: the server sidecar ends the mTLS session and checks the caller's identity against the access policies. Step 6: helloworld-v2 receives plain HTTP on localhost from its sidecar and answers Hello version: v2. Both sidecars report request count, response code, duration, source and destination cluster and whether mTLS was used, and Prometheus scrapes them. A note explains why a gateway is used and not pod to pod: both clusters use the same private pod range, so a remote pod IP means nothing in the other cluster. The gateway address is routable, the SNI tells the gateway which service the client wants, and the certificate check still happens end to end, sidecar to sidecar. A second row lists what each hop can see. The client application sees its request and a Service name, with no certificate, cluster or gateway. The network and firewall see the source and destination VIP, port 15443 and TLS bytes, but not the request or the caller. The east-west gateway sees which service is wanted, but not the request or its content. The server sidecar sees the caller's identity, the method, the path and the response code. The server application sees the request from localhost, with no TLS or identity code. In the animated version, a dot travels the path and changes from amber, plain HTTP, to teal, mutual TLS, between the two sidecars.](/images/what-istio-does-two-vks-clusters/fig-03-request-path.svg)

The gateway in step 4 never sees the request. It reads the service name in the TLS handshake and forwards the encrypted stream. The certificate check happens between the two sidecars, so the identity of the caller survives the trip between clusters.

With no rule at all, Istio treats the two copies of `helloworld` as one service and spreads requests over both. Ten calls from the `curl` pod in `mesh-a` return a mix of v1 and v2:

![Terminal capture. Ten calls with curl from the curl pod in mesh-a to helloworld.sample:5000/hello. The answers alternate between "Hello version: v1, instance: helloworld-v1" and "Hello version: v2, instance: helloworld-v2". The same test from mesh-b also returns both versions. The Envoy endpoint list for the service shows the local pod 100.96.1.8:5000 and the remote east-west gateway address on port 15443.](/images/what-istio-does-two-vks-clusters/shot-cross-cluster-calls.png)

## Job 1: traffic

The graph below covers the whole traffic test. It comes from the Prometheus in `mesh-a` and shows where the requests of that cluster's `loadgen` pod went, per destination cluster and version, over 45 minutes.

![Prometheus graph from mesh-a, 7:46 to 8:31 AM Eastern, of the request rate from the loadgen pod, split by destination cluster and version. Two lines matter: mesh-a v1 and mesh-b v2. Until 8:00 both carry about 0.5 requests per second, an even spread. At 8:00 the locality rule is applied: v1 rises to 1 request per second and v2 falls to zero. A first short stop of v1 around 8:02 swaps the two lines for two minutes. At 8:09 v1 is stopped again: v2 in mesh-b takes all the traffic until v1 returns at 8:15 and takes it back. From 8:19 the 90/10 split shows v1 near 0.9 and v2 near 0.1. After 8:25 the split is removed and the two lines return to an even spread.](/images/what-istio-does-two-vks-clusters/shot-traffic-phases.png)

### Keep it local, fail over when needed

Spreading calls over two clusters is rarely what an operator wants. Usually the local cluster should serve, and the other one should be used only when the local copy is gone. In Istio that takes one `DestinationRule`:

```yaml
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata:
  name: helloworld
  namespace: sample
spec:
  host: helloworld.sample.svc.cluster.local
  trafficPolicy:
    loadBalancer:
      localityLbSetting:
        enabled: true
        failoverPriority:
        - topology.istio.io/network
    outlierDetection:
      consecutive5xxErrors: 1
      interval: 1s
      baseEjectionTime: 1m
```

`failoverPriority` tells each sidecar to prefer endpoints on its own network. `outlierDetection` removes a failing endpoint from the list, and Istio ignores the locality setting without it.

![Animated diagram of the failover between clusters, looping every 14 seconds. In mesh-a, the loadgen pod calls helloworld once per second and its sidecar picks the target under a DestinationRule with failoverPriority and outlierDetection. Priority 1 is helloworld-v1, the local copy on the same network. Priority 2 is helloworld-v2 in mesh-b, on the other network, reached through the east-west gateway at 10.200.200.34:15443 in mutual TLS. First the traffic flows to v1. Then v1 is scaled to zero and crossed out, and the traffic flows through the gateway to v2. Then v1 returns and the traffic goes back to it. A timeline below gives what the probe saw, in US Eastern time on 14 December: answered by v1 locally at 8:09:24, v1 stops at 8:09:25, first answer from mesh-b at 8:09:27 with 0 of 105 requests failed, and v1 back with local traffic at 8:15:31. The animation compresses the 6 minutes of the test into 14 seconds.](/images/what-istio-does-two-vks-clusters/fig-04-failover.svg)

Once the rule is applied in both clusters, ten calls out of ten stay local. Then the local copy is stopped while a probe calls the service several times per second:

![Terminal capture of the failover test in mesh-a. A probe in the curl pod calls helloworld in a loop. The helloworld-v1 deployment is scaled to zero at 13:09:25 UTC, which is 8:09:25 AM Eastern. The answers before are all "Hello version: v1" with HTTP 200. The first "Hello version: v2" answer arrives at 13:09:27, also HTTP 200. The summary shows 20 answers from v1 and 85 from v2, and 0 requests out of 105 that did not return 200.](/images/what-istio-does-two-vks-clusters/shot-failover.png)

The first answer from `mesh-b` arrives 2 seconds after the scale-down, and none of the probe's 105 requests fails. When v1 comes back, traffic returns to it on the next call. The client kept the same URL and the same code throughout, and it has no retry logic.

The metrics give a stricter count. Over the 20 minutes that cover both stops of v1, the load generator sent about 1,170 requests and received two HTTP 503 answers. The background rate of this sample application is lower: 11 errors in 29,000 requests during the night before. The two stops of v1 therefore probably cost one or two requests that were already in flight when the pod stopped. A retry rule in a `VirtualService` would hide those, and none is set here.

This test is the gentle case, because Kubernetes removes the pod in an orderly way and tells Istio at once. A crashed node or a hung process is harder, and detection then depends on the `outlierDetection` settings.

### Split by weight

The second classic use is a gradual rollout: send a small share of the traffic to a new version and watch it. Here the new version happens to live in the other cluster, which makes no difference to the rule.

```yaml
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: helloworld
  namespace: sample
spec:
  hosts:
  - helloworld.sample.svc.cluster.local
  http:
  - route:
    - destination:
        host: helloworld.sample.svc.cluster.local
        subset: v1
      weight: 90
    - destination:
        host: helloworld.sample.svc.cluster.local
        subset: v2
      weight: 10
```

The subsets `v1` and `v2` are defined in a `DestinationRule` by the pod label `version`.

![Terminal capture. The DestinationRule and the VirtualService are applied in mesh-a and mesh-b at 8:19 AM, with subset v1 at weight 90 and subset v2 at weight 10. Forty calls from the curl pod in mesh-a return 33 answers from v1 and 6 from v2. One of the forty kubectl exec commands timed out on the cluster API before sending its request.](/images/what-istio-does-two-vks-clusters/shot-traffic-split.png)

Thirty-three answers out of 39 came from v1, close to the 90/10 target for so small a sample. Changing the two weights moves the traffic, and nothing has to be redeployed.

## Job 2: security

### Encryption and identity by default

The mesh runs in strict mutual TLS: a sidecar refuses any connection that does not present a certificate signed under the mesh root. The lab turns this on with one value of the add-on, `enableStrictMTLS`, which creates a `PeerAuthentication` object in the `istio-system` namespace. Without it, sidecars still use mutual TLS between themselves but also accept plain connections from pods outside the mesh.

Each certificate carries a name of the form `spiffe://cluster.local/ns/<namespace>/sa/<service account>`. That name is the identity of the workload. It does not depend on the pod's IP address, its node or its cluster.

The receiving sidecar records both facts for every request. The table below comes from the Prometheus in `mesh-b`:

![Prometheus table from mesh-b, before any access rule. The query sums the request rate received by helloworld by source cluster, source principal, destination workload, connection security policy and response code. Two rows: requests to helloworld-v2 from source cluster mesh-a and from source cluster mesh-b. Both rows show connection_security_policy mutual_tls, response code 200 and the source principal spiffe://cluster.local/ns/sample/sa/default.](/images/what-istio-does-two-vks-clusters/shot-mtls-identity.png)

### Access rules by identity

Once every caller has a name, a rule can use it. This policy lets only workloads of the `sample` namespace call `helloworld`:

```yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: helloworld-callers
  namespace: sample
spec:
  selector:
    matchLabels:
      app: helloworld
  action: ALLOW
  rules:
  - from:
    - source:
        principals:
        - cluster.local/ns/sample/sa/default
```

The test adds a second `curl` pod in a namespace named `outsider`, also in `mesh-a` and also with a sidecar. It is a full member of the mesh with a valid certificate, and only its name differs.

![Terminal capture. The AuthorizationPolicy helloworld-callers, action ALLOW, is applied in mesh-a and mesh-b at 8:25 AM. Ten calls from the curl pod in namespace outsider, identity cluster.local/ns/outsider/sa/default, all return "RBAC: access denied" with HTTP 403. Ten calls from the curl pod in namespace sample, identity cluster.local/ns/sample/sa/default, return 7 answers from v1 and 3 from v2, all HTTP 200.](/images/what-istio-does-two-vks-clusters/shot-authorization.png)

The answer does not say which copy refused. The Prometheus in `mesh-b` does:

![Prometheus table from mesh-b: request rate received by helloworld-v2, by source cluster, source principal, connection security policy and response code, for series above zero. Three rows, all with connection_security_policy mutual_tls. Source cluster mesh-a with principal spiffe://cluster.local/ns/sample/sa/default, response code 200. Source cluster mesh-b with the same principal, response code 200. Source cluster mesh-a with principal spiffe://cluster.local/ns/outsider/sa/default, response code 403.](/images/what-istio-does-two-vks-clusters/shot-denied-by-identity.png)

The sidecar of `helloworld-v2` in `mesh-b` refused a caller located in `mesh-a`, on its name alone. The Prometheus in `mesh-a` shows the same refusals at `helloworld-v1`. The source IP address would have been useless for that decision: by the time the request reaches `mesh-b`, it comes from the load balancer.

A network firewall cannot express this rule, because it sees only addresses and ports. The mesh sees who is calling and, for HTTP, what is asked.

## Job 3: observability

Each sidecar counts and times the requests it handles and exposes the numbers on a metrics port. Prometheus collects them like any other target:

![Prometheus target health page in mesh-a, scrape pool kubernetes-pods, 14 of 14 targets up. The list includes the east-west gateway and the sidecars of the curl and helloworld pods on port 15020 with the path /stats/prometheus, and istiod on port 15014.](/images/what-istio-does-two-vks-clusters/shot-targets.png)

Every graph and table in this post comes from two metrics, `istio_requests_total` and `istio_request_duration_milliseconds`. Their labels include the source and destination workload, the cluster on each side, the response code, the caller's identity and whether mutual TLS was used.

Latency is measured at both ends, which answers a common worry about the hop between clusters:

![Prometheus graph from mesh-a. Median request duration from the loadgen pod over two hours, 6:00 to 8:00 AM Eastern, in three lines: calls to mesh-a measured by the client sidecar, the same calls measured by the server sidecar, and calls to mesh-b measured by the client sidecar. All three lines move together between 190 and 240 ms.](/images/what-istio-does-two-vks-clusters/shot-latency.png)

The median is about 210 ms for the local v1 and for the remote v2, and the server-side measurement of v1 follows the same line. The time is spent inside the sample application. The trip through the gateway of the other cluster stays within a few milliseconds of the local call.

The failover test showed a different cost. While `helloworld-v2` served both clusters alone, its median rose to about 300 ms, and the limit was the sample application itself. A failover plan therefore has to size the surviving site for the full load.

On VKS, VCF Operations already installs Broadcom's Prometheus add-on in each cluster, with only the exporters enabled. Turning on the Prometheus server for the two mesh clusters was a change of a few values. The default scrape configuration picks up the sidecars without any Istio-specific setting.

## What it costs

| Cost | In the lab |
|---|---|
| A sidecar in every pod | About 40 MiB of memory and 15 to 20 millicores each, at one request per second |
| A control plane per cluster | `istiod` uses about 75 MiB and 13 millicores with a handful of workloads |
| One more layer to debug | A refused call can now come from a firewall, a network policy or the mesh |
| Certificates to manage | One root CA and one intermediate per cluster, created before the install |

Istio does not replace the layers below it. Antrea still enforces Kubernetes network policies on pod addresses, and the NSX VPC firewall still filters what enters and leaves the cluster. The mesh adds identity and HTTP awareness on top.

## What Broadcom supports

The Istio add-on is a supported part of VKS. Its scope is narrower than upstream Istio:

- Inside one cluster, both sidecar mode and ambient mode are available.
- Across clusters, only sidecar mode is supported, with the clusters on separate networks and a shared root CA.
- Only a fixed set of values can be changed. There is no IstioOperator or Helm override.
- The add-on installs `istiod` with its mesh, cluster and network names. The shared CA, the east-west gateways and the discovery secrets are upstream steps done by hand.

## Status

The mesh runs on two clusters in one workload domain. The same design applies to two workload domains, each with its own vCenter, NSX Manager and Supervisor: only the load balancer addresses have to be routed between them. That move is the next step for this lab.

## Sources

- [Istio architecture](https://istio.io/latest/docs/ops/deployment/architecture/)
- [Install multi-primary on different networks](https://istio.io/latest/docs/setup/install/multicluster/multi-primary_multi-network/)
- [DestinationRule reference](https://istio.io/latest/docs/reference/config/networking/destination-rule/)
- [AuthorizationPolicy reference](https://istio.io/latest/docs/reference/config/security/authorization-policy/)
- [Istio standard metrics](https://istio.io/latest/docs/reference/config/metrics/)
- [Configure Istio multi-clusters on VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-0/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/installing-standard-packages-on-tkg-cluster-using-tkr-for-vsphere-8-x/installaing-and-using-istio/using-istio/configure-istio-multi-clusters.html)
- [Istio Package Reference for VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vsphere-supervisor-services-and-standalone-components/latest/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/standard-package-reference/istio-package-reference.html)
- [VKS Add-ons release notes 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vks-addons-release-notes.html)
