---
title: "What Istio actually does, shown on two VKS clusters"
date: 2026-12-14
description: "What Istio does and the problem it solves, shown on two VKS clusters in VCF 9.1 joined as one mesh: failover between clusters, a 90/10 traffic split, mutual TLS with access rules based on workload identity, and metrics for every request, with no change to the application."
summary: "Istio puts a proxy beside every pod and programs all of them from one control plane. On two VKS clusters in a VCF 9.1 lab, the proxies control traffic across clusters, encrypt every call, apply access rules based on workload identity and report metrics for every request, with no change to the application."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "Multi-cluster", "Field notes"]
categories: ["Field notes"]
showToc: true
tocOpen: false
images: ["/images/what-istio-does-two-vks-clusters/share.jpg"]
params:
  seoDescription: "What Istio does, shown on two VKS clusters in VCF 9.1: failover between clusters, traffic split, mutual TLS, access rules by identity and metrics."
---

An application split into many services makes calls between them all the time, and every call needs the same things. Something has to find a healthy copy of the target, retry or go elsewhere when that copy fails, encrypt the connection, check who is calling and record how long the call took. With no shared layer for this, each team builds it into its own code, with a different library for each language, and the rules end up spread over every service with no single place to change them. Kubernetes does not cover it on its own. A Service spreads connections over pods, but it does not encrypt them, does not know which workload is calling and stops at the edge of its cluster.

Istio is an open source service mesh that does this work outside the application. In the sidecar mode used here, it adds a proxy to every workload, and every call in or out of the workload passes through that proxy. One control plane, `istiod`, programs all the proxies from rules written as Kubernetes custom resources. The application keeps making plain HTTP calls, and the proxies handle routing, failover, encryption, identity checks and metrics.

Here, two vSphere Kubernetes Service (VKS) clusters in VCF 9.1 are joined as one Istio mesh with the Istio add-on that VKS offers.

The lab build is in [Building an Istio mesh across two VKS clusters, step by step](/posts/istio-mesh-vks-build-step-by-step/), with every command and manifest, from the clusters to the VCF Operations view.

## The short answer

| Job | What Istio does | What the lab shows |
|---|---|---|
| Traffic | Decides where each request goes: which version, which cluster, and what happens when a target fails | Calls stay in the local cluster, move to the other cluster in 2 seconds when the local copy stops, and split 90/10 on request |
| Security | Encrypts every call between pods and gives each workload an identity that rules can name | Every request arrives in mutual TLS. A caller from another namespace is refused with HTTP 403 by both clusters |
| Observability | Counts and times every request at both ends | Prometheus graphs per cluster, version and response code, with no change to the application |

The sample application is a small web server that answers "Hello" with its version. It was not changed for these tests and has no TLS code, retry logic or metrics library.

## The idea: a proxy beside every application

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.svg" alt="Two panels: application calls without a mesh, and through a proxy beside each application" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.dark.svg" alt="Two panels: application calls without a mesh, and through a proxy beside each application" loading="lazy">
</figure>

Without a mesh, each application has to encrypt, retry, check who is calling and publish metrics by itself. Most do only part of that, each in its own way.

A mesh moves that work out of the application and into a proxy that sits next to it. The proxies encrypt the calls between them with mutual TLS, in which each end presents a certificate and checks the other's. Istio has two kinds of components:

- **The data plane** is the set of proxies. They carry the traffic.
- **The control plane** is one deployment named `istiod`. It carries no traffic and tells the proxies what to do.

`istiod` has these tasks:

- It watches the Kubernetes API for Services and pods, so it knows where every copy of every service runs.
- It acts as a certificate authority. Each proxy gets a certificate that carries the identity of its workload, and `istiod` renews it automatically.
- It translates Istio's rules into proxy configuration and pushes them to every proxy.

A rule is a Kubernetes object. Four kinds are used here:

| Object | What it controls |
|---|---|
| `DestinationRule` | How to reach a service: load balancing, failover, named subsets such as `v1` and `v2` |
| `VirtualService` | Where requests go: by weight, header or path |
| `PeerAuthentication` | Whether mutual TLS is required |
| `AuthorizationPolicy` | Who may call a workload |

## The sidecar, up close

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.svg" alt="Inside one pod: the Envoy sidecar and the application share one network namespace" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.dark.svg" alt="Inside one pod: the Envoy sidecar and the application share one network namespace" loading="lazy">
</figure>

The proxy is Envoy. It runs as a second container in the same pod as the application, and that container is the *sidecar*.

Istio adds it automatically. Once a namespace is labelled `istio-injection=enabled`, every pod created in that namespace gets the Envoy container. This is called injection, and the deployment manifest of the application is not edited.

The application cannot go around the sidecar. The two containers share the pod's network, and the Istio CNI plugin sets redirect rules when the pod starts. Every connection into or out of the pod then lands on Envoy first. The application is unaware of it and still calls a plain URL, `http://helloworld:5000` in these tests.

The sidecar also has its own identity: a certificate issued by `istiod` for its workload. The name in that certificate is what the other side checks.

A pod with a sidecar shows two containers, and `kubectl get pods` reports `2/2` for every pod of `sample`, the namespace of the test application.

## Istio's modes

### Data plane: sidecar or ambient

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.svg" alt="Sidecar mode and ambient mode drawn on one node" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.dark.svg" alt="Sidecar mode and ambient mode drawn on one node" loading="lazy">
</figure>

The data plane can also run in ambient mode. There the pods hold only the application. A proxy named `ztunnel` runs once per node, and an optional waypoint proxy is added when HTTP rules are needed.

| | Sidecar mode | Ambient mode |
|---|---|---|
| Where the proxy runs | In every pod | One `ztunnel` per node, plus an optional waypoint proxy |
| Mutual TLS and identity | In the sidecar | In `ztunnel` |
| HTTP routing and HTTP rules | In the sidecar | Only through a waypoint proxy |
| To add a workload | Restart its pods | Label the namespace, no restart |
| Cost | One proxy per pod | One proxy per node |

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.svg" alt="The packet path between two nodes of mesh-a in sidecar mode and ambient mode" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.dark.svg" alt="The packet path between two nodes of mesh-a in sidecar mode and ambient mode" loading="lazy">
</figure>

In sidecar mode, the application and Envoy are two containers in one pod and share the pod's address. Rules in the pod's network namespace redirect every outgoing connection to Envoy on port 15001 and every incoming one to port 15006. The calling Envoy opens mutual TLS straight to the destination pod's address, on the application's own port.

In ambient mode, `ztunnel` is its own pod on each node, with its own address. The Istio CNI plugin redirects the traffic of each application pod to the `ztunnel` of its node, which listens inside the network namespace of that pod and therefore sends and receives with the application pod's address. The two `ztunnel` proxies carry the traffic in a tunnel named HBONE, which is HTTP/2 CONNECT over mutual TLS, always on port 15008. When HTTP rules apply, `ztunnel` sends the traffic through the waypoint proxy first.

Between two nodes, the traffic of both modes travels inside the overlay of Antrea, the cluster's network plugin. A Geneve header between the nodes wraps the TCP connection between the two pod addresses, which carries mutual TLS around the application's data.

Sidecar mode is used here because it is the only mode Broadcom supports across clusters.

### Clusters: one, primary-remote or multi-primary

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.svg" alt="Where istiod runs: single cluster, primary-remote and multi-primary, on the same or different networks" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.dark.svg" alt="Where istiod runs: single cluster, primary-remote and multi-primary, on the same or different networks" loading="lazy">
</figure>

`istiod` is the control plane of Istio, one deployment per cluster that has one. It carries no traffic. It watches the Kubernetes API, sends each proxy its configuration and issues the certificates the proxies use for mutual TLS.

A multi-cluster mesh is defined by where `istiod` runs and by whether the pods can reach each other.

In *primary-remote*, one cluster hosts `istiod` and programs the proxies of the other. In *multi-primary*, each cluster has its own `istiod`, and each one reads the other cluster's Kubernetes API to learn its services. This setup is multi-primary, so neither cluster depends on the other's control plane.

On the *same network*, pod addresses are routable between clusters and a sidecar calls the remote pod directly. On *different networks* they are not routable, and traffic enters the other cluster through an *east-west gateway*. VKS clusters keep their pod networks private, which puts this mesh on different networks.

On different networks, a call to the other cluster goes to the load balancer address of its east-west gateway, in sidecar mode as in ambient mode.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.svg" alt="The path of a call from mesh-a to mesh-b in sidecar mode" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.dark.svg" alt="The path of a call from mesh-a to mesh-b in sidecar mode" loading="lazy">
</figure>

In sidecar mode, the calling sidecar opens one mutual TLS session to port 15443 of the gateway address. The gateway forwards the encrypted stream to a pod, and the session ends in the destination sidecar.

That connection crosses two overlays. From the caller's node to the `mesh-b` node, through the VPC gateway and the NSX load balancer, it travels on the VPC subnets, which NSX carries in Geneve between the ESXi hosts. From that node to the gateway and `helloworld` pods, it is on the pod network of `mesh-b`, the Antrea overlay. Antrea only encapsulates in Geneve between nodes. Here the east-west gateway and `helloworld` pods run on the same worker node the load balancer targets (10.17.17.35), so that hop stays on the node. The NSX Geneve header exists on the wire only between VMs on different ESXi hosts.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.svg" alt="The same path in ambient mode, from the Istio documentation, not run here" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.dark.svg" alt="The same path in ambient mode, from the Istio documentation, not run here" loading="lazy">
</figure>

Ambient mode is not run in this lab. The Istio documentation describes two HBONE tunnels for it. The `ztunnel` of the calling node opens the outer one to port 15008 of the gateway, the gateway ends it, and the inner one continues to the `ztunnel` of the destination node.

### Mutual TLS: permissive or strict

A `PeerAuthentication` object sets what a sidecar accepts. In `PERMISSIVE` mode, the upstream default, it accepts mutual TLS and plain text, which helps during a migration. In `STRICT` mode it refuses plain text. `DISABLE` turns mutual TLS off for a workload. The mesh here runs in `STRICT`.

## The lab

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.svg" alt="Lab mesh: two VKS clusters, each with istiod, a sidecar pod and an east-west gateway" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.dark.svg" alt="Lab mesh: two VKS clusters, each with istiod, a sidecar pod and an east-west gateway" loading="lazy">
</figure>

| Item | Value |
|---|---|
| Platform | VCF 9.1.2, one workload domain, Supervisor with VPC networking |
| Clusters | `mesh-a` and `mesh-b`, Kubernetes 1.36, Antrea, one control plane node and one worker each |
| Istio | Broadcom's Istio add-on for VKS, version 1.30, sidecar mode |
| Mesh layout | Multi-primary on different networks (`network-a`, `network-b`) |
| Application | `helloworld` v1 in `mesh-a`, v2 in `mesh-b`, same Service name in both |
| Clients | A `curl` pod for manual tests and a `loadgen` pod that sends about one request per second |
| Addresses | Load balancer VIPs from the VPC External IP block 10.200.200.0/24 |
| Metrics | Broadcom's Prometheus add-on in each cluster |

The two clusters sit in the same workload domain and still behave like two sites. Their pod networks are private and never advertised, and they use the same address range. The `curl` pod is 100.96.1.9 and the east-west gateway pod 100.96.1.7 in both clusters. No pod in one cluster can reach a pod in the other.

Three links join the clusters into one mesh:

1. A shared root of trust. One lab root CA signs an intermediate CA for each cluster. Each `istiod` signs workload certificates with its own intermediate, and every sidecar trusts the common root.
2. Discovery. Each `istiod` holds a read-only token for the other cluster's Kubernetes API. Through it, `mesh-a` learns that `helloworld` also runs in `mesh-b`.
3. An east-west gateway per cluster. It is an Envoy proxy exposed on a load balancer address, and it is the only way in for the other cluster's traffic.

> **Build steps.** [Building an Istio mesh across two VKS clusters, step by step](/posts/istio-mesh-vks-build-step-by-step/) gives the nine steps and every manifest: the clusters, the shared root CA, the add-on values, the east-west gateways, the remote secrets used for discovery, the test application and Prometheus.

## One request, five steps

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.svg" alt="One request from mesh-a to mesh-b in five steps" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.dark.svg" alt="One request from mesh-a to mesh-b in five steps" loading="lazy">
</figure>

With those links in place, a call made in `mesh-a` can be answered in `mesh-b`:

1. The client calls `http://helloworld:5000` in plain HTTP. It knows a Service name and nothing about the second cluster.
2. Its sidecar holds two targets for that name, pushed by `istiod`: the local pod, and the gateway address of `mesh-b`. It picks one and opens a mutual TLS connection.
3. The east-west gateway of `mesh-b` reads the service name in the TLS handshake and forwards the encrypted stream. It cannot read the request.
4. The server sidecar ends the mutual TLS session, checks the caller's certificate and applies the access rules.
5. The application receives plain HTTP on localhost and answers.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.svg" alt="What five places along the path can see of the same request" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.dark.svg" alt="What five places along the path can see of the same request" loading="lazy">
</figure>

Because the certificate check happens between the two sidecars, the identity of the caller survives the trip between clusters.

## Load balancing: layer 4, layer 7 and Istio

Step 2 is a load-balancing decision, made in the calling sidecar. Load balancers in front of a service make the same kind of choice at layer 4 or layer 7.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.svg" alt="Layer 4 load balancer, layer 7 load balancer and Istio compared in three rows" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.dark.svg" alt="Layer 4 load balancer, layer 7 load balancer and Istio compared in three rows" loading="lazy">
</figure>

A layer 4 load balancer, such as the NSX load balancer in front of each cluster here, works on connections to one address. It picks a node and port once per connection and forwards the TCP stream without reading it. A layer 7 load balancer, such as an ingress controller or NSX Advanced Load Balancer, reads each HTTP request and can route, split and retry per request. It is still one hop in the middle. It ends the TLS to read the request, opens a second connection to the backend, and knows the caller by its address, or by a certificate or token set up for that purpose. Istio makes the same per-request decisions inside the caller's own sidecar, with no extra hop. The mutual TLS runs from one sidecar to the other, and both ends check a workload identity on every call. In this lab the layer 4 NSX load balancer gives each east-west gateway its address, and Istio decides what crosses it. Istio's own ingress gateway is a layer 7 load balancer, for traffic coming into the mesh.

### Who balances the load in Istio

`istiod` sends every sidecar the list of endpoints of each service, and the calling sidecar picks one for every request. Read on 14 December, after the `helloworld-v1` pod had been recreated with a new address, the `curl` sidecar in `mesh-a` held two endpoints for `helloworld:5000`, each with weight 1: the local pod `100.96.1.13:5000` and the `mesh-b` gateway `10.200.200.34:15443`. Its method was `LEAST_REQUEST`, Istio's default, which sends each request to the endpoint with fewer requests in progress. A `DestinationRule` changes the method or adds locality and failover, as in Job 1.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.svg" alt="Who balances the load in Istio, as read from the curl sidecar in mesh-a" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.dark.svg" alt="Who balances the load in Istio, as read from the curl sidecar in mesh-a" loading="lazy">
</figure>

The sidecar connects straight to the pod or gateway address, so the Service's ClusterIP and its kube-proxy or Antrea balancing are not in the path. A call to `mesh-b` involves two decisions. The calling sidecar picks local or `mesh-b`, then the gateway's own Envoy picks the `helloworld` pod in `mesh-b`, `100.96.1.8:5000`. Between the two, the NSX load balancer only spreads the connections over the nodes in front of the gateway.

With no rule applied, the sidecar treats the two copies of `helloworld` as one service and spreads requests over both. Ten calls from the `curl` pod in `mesh-a` return a mix of v1 and v2:

![Terminal capture: ten calls from mesh-a return a mix of v1 and v2](/images/what-istio-does-two-vks-clusters/shot-cross-cluster-calls.png)

## Job 1: traffic

The tests cover two traffic rules: keep calls local with failover to the other cluster, and split by weight. The graph comes from the Prometheus in `mesh-a` and shows where the requests of that cluster's `loadgen` pod went, per destination cluster and version, over 45 minutes.

![Prometheus graph from mesh-a: loadgen request rate by destination cluster and version over 45 minutes](/images/what-istio-does-two-vks-clusters/shot-traffic-phases.png)

### Keep it local, fail over when needed

Usually the local cluster should serve, and the other should take over only when the local copy is gone. One `DestinationRule` does that:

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

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.svg" alt="Failover between clusters: calls go to helloworld-v1, then to helloworld-v2 in mesh-b when v1 stops" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.dark.svg" alt="Failover between clusters: calls go to helloworld-v1, then to helloworld-v2 in mesh-b when v1 stops" loading="lazy">
</figure>

Once the rule is applied in both clusters, ten calls out of ten stay local. For the failover test, the local copy is stopped while a probe calls the service several times per second:

![Terminal capture of the failover test: v2 answers 2 seconds after v1 is scaled down](/images/what-istio-does-two-vks-clusters/shot-failover.png)

The first answer from `mesh-b` arrives 2 seconds after the scale-down, and none of the probe's 105 requests fails. When v1 comes back, traffic returns to it on the next call. The client kept the same URL throughout the test and has no retry logic.

The metrics give a stricter count than the probe. Over the 20 minutes that cover both stops of v1, the load generator sent about 1,170 requests and received two HTTP 503 answers. The background rate of this sample application is lower: 11 errors in 29,000 requests during the night before. The two stops of v1 probably cost one or two requests that were already in flight when the pod stopped. A retry rule in a `VirtualService` would hide those, and none is set here.

A scale-down is the gentle case, because Kubernetes removes the pod in an orderly way and tells Istio at once. A crashed node or a hung process is harder, and detection then depends on the `outlierDetection` settings.

### Split by weight

A gradual rollout sends a small share of the traffic to a new version. Here the new version runs in the other cluster, and the rule is the same.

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

The subsets `v1` and `v2` are defined in a `DestinationRule` by the pod label `version`. That `DestinationRule` has the same name as the locality rule and replaces it, so the local-first preference ends when the split starts.

![Terminal capture: with the 90/10 split, 33 answers from v1 and 6 from v2](/images/what-istio-does-two-vks-clusters/shot-traffic-split.png)

One of the forty calls timed out on the cluster API before sending its request. Thirty-three answers out of 39 came from v1, close to the 90/10 target for so small a sample. Changing the two weights moves the traffic without redeploying anything.

## Job 2: security

### Encryption and identity by default

The mesh runs in strict mutual TLS, so a sidecar refuses any connection that does not present a certificate signed under the mesh root. One value of the add-on, `enableStrictMTLS`, turns this on by creating a `PeerAuthentication` object in the `istio-system` namespace. Without that value, sidecars still use mutual TLS between themselves but also accept plain connections from pods outside the mesh.

Each certificate carries a name of the form `spiffe://cluster.local/ns/<namespace>/sa/<service account>`. That name is the identity of the workload, and it stays the same whatever the pod's IP address, node or cluster. Prometheus shows the full name, and an `AuthorizationPolicy` names it without the `spiffe://` prefix.

The receiving sidecar records the encryption and the caller's identity for every request. This table comes from the Prometheus in `mesh-b`:

![Prometheus table from mesh-b: requests from both clusters in mutual TLS with the caller identity](/images/what-istio-does-two-vks-clusters/shot-mtls-identity.png)

> **In production.** An online marketplace needed mutual TLS between all its microservices because of GDPR, and judged that adding it service by service would be a significant amount of work. With Istio the proxies do it for about 400 microservices that handle over 30,000 requests per second.

### Access rules by identity

This policy lets only workloads of the `sample` namespace call `helloworld`:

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

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.svg" alt="The helloworld sidecar allows the caller from sample and refuses the one from outsider" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.dark.svg" alt="The helloworld sidecar allows the caller from sample and refuses the one from outsider" loading="lazy">
</figure>

The test adds a second `curl` pod in a namespace named `outsider`, also in `mesh-a` and with a sidecar. It is a member of the mesh with a valid certificate, and only the name in that certificate differs.

![Terminal capture: calls from outsider get HTTP 403, calls from sample get HTTP 200](/images/what-istio-does-two-vks-clusters/shot-authorization.png)

The 403 answer does not name the copy that refused the call, but the Prometheus in `mesh-b` records it:

![Prometheus table from mesh-b: the outsider identity from mesh-a gets response code 403](/images/what-istio-does-two-vks-clusters/shot-denied-by-identity.png)

The sidecar of `helloworld-v2` in `mesh-b` refused a caller located in `mesh-a` by its name. The Prometheus in `mesh-a` shows the same refusals at `helloworld-v1`. The source IP address would have been useless for that decision, because by the time the request reaches `mesh-b` it comes from the load balancer.

> **In production.** A retailer that runs several clusters replaced its per-cluster network policies with authorization policies based on workload identity. It also controls access to third-party APIs with an egress gateway, which this lab does not show.

## Job 3: observability

Each sidecar counts and times the requests it handles and exposes the numbers on a metrics port. Prometheus collects them like any other target:

![Prometheus target health page in mesh-a: 14 of 14 targets up](/images/what-istio-does-two-vks-clusters/shot-targets.png)

On VKS, VCF Operations already installs Broadcom's Prometheus add-on in each cluster, with only the exporters enabled. Turning on the Prometheus server for the two mesh clusters was a change of a few values. The default scrape configuration picks up the sidecars without any Istio-specific setting.

Every graph and table in this post comes from two metrics, `istio_requests_total` and `istio_request_duration_milliseconds`. Their labels include the source and destination workload, the cluster on each side, the response code, the caller's identity and whether mutual TLS was used.

Latency is measured at both ends, which shows what the hop between clusters adds:

![Prometheus graph from mesh-a: median request duration over two hours, between 190 and 240 ms](/images/what-istio-does-two-vks-clusters/shot-latency.png)

The median is about 210 ms for the local v1 and for the remote v2, and the server-side measurement of v1 follows the same line. That time is spent inside the sample application, and the trip through the gateway of the other cluster stays within a few milliseconds of the local call.

During the failover test, while `helloworld-v2` served both clusters alone, its median rose to about 300 ms. The limit was the sample application itself.

## What it costs

| Cost | Measured |
|---|---|
| A sidecar in every pod | About 40 MiB of memory and 15 to 20 millicores each, at one request per second |
| A control plane per cluster | `istiod` uses about 75 MiB and 13 millicores with a handful of workloads |
| One more layer to debug | A refused call can now come from a firewall, a network policy or the mesh |
| Certificates to manage | One root CA and one intermediate per cluster, created before the install |

Antrea still enforces Kubernetes network policies on pod addresses, and the NSX VPC firewall still filters what enters and leaves the cluster.

## What Broadcom supports

The Istio add-on is a supported part of VKS, with a narrower scope than upstream Istio:

- Inside one cluster, both sidecar mode and ambient mode are available.
- Across clusters, only sidecar mode is supported, with the clusters on different networks and a shared root CA.
- Only a fixed set of values can be changed. There is no IstioOperator or Helm override.
- The add-on installs `istiod` with its mesh, cluster and network names. The shared CA, the east-west gateways and the remote secrets used for discovery are upstream steps done by hand.

## Status

The mesh runs on two clusters in one workload domain. The same design applies to two workload domains, each with its own vCenter, NSX Manager and Supervisor. Only the load balancer addresses, those of the gateways and of the Kubernetes APIs, have to be routed between them. Moving to that layout is the next step for this lab.

## Sources

- [Istio architecture](https://istio.io/latest/docs/ops/deployment/architecture/)
- [Istio case studies](https://istio.io/latest/about/case-studies/), the source of the production examples
- [Install multi-primary on different networks](https://istio.io/latest/docs/setup/install/multicluster/multi-primary_multi-network/)
- [DestinationRule reference](https://istio.io/latest/docs/reference/config/networking/destination-rule/)
- [AuthorizationPolicy reference](https://istio.io/latest/docs/reference/config/security/authorization-policy/)
- [Istio standard metrics](https://istio.io/latest/docs/reference/config/metrics/)
- [Configure Istio multi-clusters on VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-0/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/installing-standard-packages-on-tkg-cluster-using-tkr-for-vsphere-8-x/installaing-and-using-istio/using-istio/configure-istio-multi-clusters.html)
- [Istio Package Reference for VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vsphere-supervisor-services-and-standalone-components/latest/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/standard-package-reference/istio-package-reference.html)
- [VKS Add-ons release notes 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vks-addons-release-notes.html)
