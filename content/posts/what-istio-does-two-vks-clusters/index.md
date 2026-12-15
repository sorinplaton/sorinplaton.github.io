---
title: "What Istio actually does, shown on two VKS clusters"
date: 2026-12-14
description: "Two vSphere Kubernetes Service clusters in VCF 9.1 run as one mesh with Broadcom's Istio add-on. Fourteen diagrams explain the proxy, the sidecar, the modes of Istio, the lab, the path of one request, the failover and the access check. Screenshots from the lab show traffic kept local and failed over to the other cluster, a 90/10 split, mutual TLS with an access rule based on identity, and metrics in Prometheus with no change to the application."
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

The lab build is available here: [Building an Istio mesh across two VKS clusters, step by step](/posts/istio-mesh-vks-build-step-by-step/), with every command and manifest, from the clusters to the VCF Operations view.

## The short answer

| Job | What Istio does | What the lab shows |
|---|---|---|
| Traffic | Decides where each request goes: which version, which cluster, and what happens when a target fails | Calls stay in the local cluster, move to the other cluster in 2 seconds when the local copy stops, and split 90/10 on request |
| Security | Encrypts every call between pods and gives each workload an identity that rules can name | Every request arrives in mutual TLS. A caller from another namespace is refused with HTTP 403 by both clusters |
| Observability | Counts and times every request at both ends | Prometheus graphs per cluster, version and response code, with no change to the application |

The sample application is a small web server that answers "Hello" with its version. It was not changed for these tests and has no TLS code, retry logic or metrics library.

## The idea: a proxy beside every application

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.svg" alt="The idea of a service mesh, in two panels. Without a mesh, one application calls another in plain HTTP: no encryption, no caller identity, no shared metrics. With Istio, each application has a proxy beside it. The application talks to its proxy in plain HTTP, the two proxies talk to each other in mutual TLS, and istiod, the control plane, sends rules and certificates to both proxies. The traffic between the proxies is encrypted, identified and measured. Amber lines are plain HTTP and teal lines are mutual TLS." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.dark.svg" alt="The idea of a service mesh, in two panels. Without a mesh, one application calls another in plain HTTP: no encryption, no caller identity, no shared metrics. With Istio, each application has a proxy beside it. The application talks to its proxy in plain HTTP, the two proxies talk to each other in mutual TLS, and istiod, the control plane, sends rules and certificates to both proxies. The traffic between the proxies is encrypted, identified and measured. Amber lines are plain HTTP and teal lines are mutual TLS." loading="lazy">
</figure>

Without a mesh, each application has to encrypt, retry, check who is calling and publish metrics by itself. Most do only part of that, each in its own way.

A mesh moves that work out of the application and into a proxy that sits next to it. The proxies encrypt the calls between them with mutual TLS, in which each end presents a certificate and checks the other's. Istio has two kinds of components:

- **The data plane** is the set of proxies. They carry the traffic.
- **The control plane** is one deployment named `istiod`. It carries no traffic and tells the proxies what to do.

`istiod` has three tasks:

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
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.svg" alt="Inside one pod. The pod holds two containers that share one network namespace: the Envoy sidecar and the application. Inbound traffic arrives in mutual TLS, reaches Envoy first, and is handed to the application in plain HTTP over localhost. Outbound traffic leaves the application in plain HTTP over localhost, reaches Envoy, and leaves the pod in mutual TLS. Envoy checks the caller, applies the rules, counts and times the requests, and encrypts what leaves. The application speaks plain HTTP only, talks to localhost and is unchanged. Three facts below: the sidecar is added automatically when the namespace carries the label istio-injection=enabled; it is invisible to the application, because the Istio CNI plugin redirects the pod&#x27;s traffic to Envoy; and it has its own identity, a certificate from istiod that is renewed automatically." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.dark.svg" alt="Inside one pod. The pod holds two containers that share one network namespace: the Envoy sidecar and the application. Inbound traffic arrives in mutual TLS, reaches Envoy first, and is handed to the application in plain HTTP over localhost. Outbound traffic leaves the application in plain HTTP over localhost, reaches Envoy, and leaves the pod in mutual TLS. Envoy checks the caller, applies the rules, counts and times the requests, and encrypts what leaves. The application speaks plain HTTP only, talks to localhost and is unchanged. Three facts below: the sidecar is added automatically when the namespace carries the label istio-injection=enabled; it is invisible to the application, because the Istio CNI plugin redirects the pod&#x27;s traffic to Envoy; and it has its own identity, a certificate from istiod that is renewed automatically." loading="lazy">
</figure>

The proxy is Envoy. It runs as a second container in the same pod as the application, and that container is the *sidecar*.

Istio adds it automatically. Once a namespace is labelled `istio-injection=enabled`, every pod created in that namespace gets the Envoy container. This is called injection, and the deployment manifest of the application is not edited.

The application cannot go around the sidecar. The two containers share the pod's network, and the Istio CNI plugin sets redirect rules when the pod starts. Every connection into or out of the pod then lands on Envoy first. The application is unaware of it and still calls a plain URL, `http://helloworld:5000` in these tests.

The sidecar also has its own identity: a certificate issued by `istiod` for its workload. The name in that certificate is what the other side checks.

A pod with a sidecar shows two containers: `kubectl get pods` reports `2/2` for every pod of `sample`, the namespace of the test application.

## Istio's modes

### Data plane: sidecar or ambient

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.svg" alt="Two ways to run the data plane, drawn on node 10.17.17.67 with the pods 100.96.1.9 and 100.96.1.13. Sidecar mode: each pod holds an application and its own Envoy proxy, on the pod&#x27;s IP, with port 15001 on the calling side and 15006 on the receiving side, and the two Envoy proxies talk in mutual TLS. One Envoy per pod, layer 4 and layer 7 in the same proxy, used in this lab. Ambient mode: the pods hold only the application. A proxy named ztunnel runs once per node, as its own pod with its own address, sends as the application pod on port 15008 and handles layer 4, which is mutual TLS and identity. An optional waypoint proxy, also its own pod, handles layer 7, which is the HTTP rules, when they are needed. No sidecar and no pod restart." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.dark.svg" alt="Two ways to run the data plane, drawn on node 10.17.17.67 with the pods 100.96.1.9 and 100.96.1.13. Sidecar mode: each pod holds an application and its own Envoy proxy, on the pod&#x27;s IP, with port 15001 on the calling side and 15006 on the receiving side, and the two Envoy proxies talk in mutual TLS. One Envoy per pod, layer 4 and layer 7 in the same proxy, used in this lab. Ambient mode: the pods hold only the application. A proxy named ztunnel runs once per node, as its own pod with its own address, sends as the application pod on port 15008 and handles layer 4, which is mutual TLS and identity. An optional waypoint proxy, also its own pod, handles layer 7, which is the HTTP rules, when they are needed. No sidecar and no pod restart." loading="lazy">
</figure>

The sidecar is one of two ways to run the data plane. In the other, ambient mode, the pods hold only the application: a proxy named `ztunnel` runs once per node, and an optional waypoint proxy is added when HTTP rules are needed.

| | Sidecar mode | Ambient mode |
|---|---|---|
| Where the proxy runs | In every pod | One `ztunnel` per node, plus an optional waypoint proxy |
| Mutual TLS and identity | In the sidecar | In `ztunnel` |
| HTTP routing and HTTP rules | In the sidecar | Only through a waypoint proxy |
| To add a workload | Restart its pods | Label the namespace, no restart |
| Cost | One proxy per pod | One proxy per node |

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.svg" alt="The packet path in each mode, between a pod on node 10.17.17.66 and helloworld, 100.96.1.13 port 5000, on node 10.17.17.67, the two nodes of mesh-a, joined by the Antrea overlay in Geneve. Sidecar mode, which runs in this lab: in each pod, the application and Envoy are two containers that share the pod&#x27;s IP. Envoy takes the outbound traffic on port 15001 in the calling pod and the inbound traffic on port 15006 in the helloworld pod. Ambient mode, drawn with the same addresses and not run in this lab: the pods hold only the application, and ztunnel is its own pod on each node, with its own address. The ztunnel of the calling node sends with the address of the application pod, and the ztunnel of the destination node receives as 100.96.1.13 on port 15008, then hands the traffic to helloworld on port 5000. An optional waypoint proxy applies HTTP rules. Under each mode, the layers of one packet between the nodes: in sidecar mode, a Geneve header from 10.17.17.66 to 10.17.17.67, a TCP connection from the pod to 100.96.1.13 on port 5000, mutual TLS, then the HTTP request; in ambient mode, the same Geneve header, a TCP connection from the pod to 100.96.1.13 on port 15008, mutual TLS, HTTP/2 CONNECT, then the application&#x27;s bytes. A firewall or network policy between pods sees port 5000, the application&#x27;s own, in sidecar mode and only port 15008 in ambient mode." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.dark.svg" alt="The packet path in each mode, between a pod on node 10.17.17.66 and helloworld, 100.96.1.13 port 5000, on node 10.17.17.67, the two nodes of mesh-a, joined by the Antrea overlay in Geneve. Sidecar mode, which runs in this lab: in each pod, the application and Envoy are two containers that share the pod&#x27;s IP. Envoy takes the outbound traffic on port 15001 in the calling pod and the inbound traffic on port 15006 in the helloworld pod. Ambient mode, drawn with the same addresses and not run in this lab: the pods hold only the application, and ztunnel is its own pod on each node, with its own address. The ztunnel of the calling node sends with the address of the application pod, and the ztunnel of the destination node receives as 100.96.1.13 on port 15008, then hands the traffic to helloworld on port 5000. An optional waypoint proxy applies HTTP rules. Under each mode, the layers of one packet between the nodes: in sidecar mode, a Geneve header from 10.17.17.66 to 10.17.17.67, a TCP connection from the pod to 100.96.1.13 on port 5000, mutual TLS, then the HTTP request; in ambient mode, the same Geneve header, a TCP connection from the pod to 100.96.1.13 on port 15008, mutual TLS, HTTP/2 CONNECT, then the application&#x27;s bytes. A firewall or network policy between pods sees port 5000, the application&#x27;s own, in sidecar mode and only port 15008 in ambient mode." loading="lazy">
</figure>

In sidecar mode, the application and Envoy are two containers in one pod and share the pod's address. Rules in the pod's network namespace redirect every outgoing connection to Envoy on port 15001 and every incoming one to port 15006. The calling Envoy opens mutual TLS straight to the destination pod's address, on the application's own port.

In ambient mode, `ztunnel` is its own pod on each node, with its own address. The Istio CNI plugin redirects the traffic of each application pod to the `ztunnel` of its node, which listens inside the network namespace of that pod and therefore sends and receives with the application pod's address. The two `ztunnel` proxies carry the traffic in a tunnel named HBONE, which is HTTP/2 CONNECT over mutual TLS, always on port 15008. When HTTP rules apply, `ztunnel` sends the traffic through the waypoint proxy first.

Between two nodes, the traffic of both modes travels inside the overlay of Antrea, the cluster's network plugin. A Geneve header between the nodes wraps the TCP connection between the two pod addresses, which carries mutual TLS around the application's data.

The lab uses sidecar mode because it is the only mode Broadcom supports across clusters.

### Clusters: one, primary-remote or multi-primary

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.svg" alt="One mesh on one or several clusters. Where the control plane runs: in a single cluster, one istiod serves one cluster. In primary-remote, one istiod in the primary cluster programs the proxies of both clusters and the remote cluster has no istiod. In multi-primary, used in this lab, each cluster has its own istiod and each reads the other. How the pods reach each other: on the same network, pod IPs are routable between clusters and sidecars call each other directly. On different networks, used in this lab, pod IPs are private and the traffic crosses through an east-west gateway." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.dark.svg" alt="One mesh on one or several clusters. Where the control plane runs: in a single cluster, one istiod serves one cluster. In primary-remote, one istiod in the primary cluster programs the proxies of both clusters and the remote cluster has no istiod. In multi-primary, used in this lab, each cluster has its own istiod and each reads the other. How the pods reach each other: on the same network, pod IPs are routable between clusters and sidecars call each other directly. On different networks, used in this lab, pod IPs are private and the traffic crosses through an east-west gateway." loading="lazy">
</figure>

`istiod` is the control plane of Istio, one deployment per cluster that has one. It carries no traffic: it watches the Kubernetes API, sends each proxy its configuration, and issues the certificates the proxies use for mutual TLS.

A multi-cluster mesh is defined by where `istiod` runs and by whether the pods can reach each other.

In *primary-remote*, one cluster hosts `istiod` and programs the proxies of the other. In *multi-primary*, each cluster has its own `istiod`, and each one reads the other cluster's Kubernetes API to learn its services. The lab is multi-primary, so neither cluster depends on the other's control plane.

On the *same network*, pod addresses are routable between clusters and a sidecar calls the remote pod directly. On *different networks* they are not routable, and traffic enters the other cluster through an *east-west gateway*. VKS clusters keep their pod networks private, so the lab is on different networks.

On different networks, a call to the other cluster goes to the load balancer address of its east-west gateway, in sidecar mode as in ambient mode.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.svg" alt="Across two clusters in sidecar mode, as it runs in this lab. Three zones from left to right: mesh-a on node 10.17.17.67, the NSX VPC, carried in Geneve between the ESXi hosts, and mesh-b on the Antrea pod network 100.96.0.0/11. The path: curl and its sidecar in one pod, 100.96.1.9, the VPC gateway at 10.17.17.65, the NSX load balancer at 10.200.200.34 port 15443, the worker node at 10.17.17.35 port 31628, the east-west gateway pod at 100.96.1.7 port 15443, which routes on the name, and helloworld and its sidecar in one pod, 100.96.1.8, which ends the TLS. One tube runs along the whole path: a single mutual TLS session from sidecar to sidecar. On the wire between the clusters: a Geneve header from host to host, a TCP connection to 10.200.200.34 port 15443, mutual TLS with the server name helloworld.sample, then the HTTP request. Four steps: the curl sidecar picks helloworld in mesh-b and opens mutual TLS to 10.200.200.34 port 15443; the VPC gateway routes to the NSX load balancer, which forwards to the worker node on node port 31628; the east-west gateway reads only the server name and passes the encrypted stream to the helloworld pod; the helloworld sidecar ends the TLS, checks the caller and hands plain HTTP to the application. A firewall between the clusters must allow TCP 15443 to the gateway address." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.dark.svg" alt="Across two clusters in sidecar mode, as it runs in this lab. Three zones from left to right: mesh-a on node 10.17.17.67, the NSX VPC, carried in Geneve between the ESXi hosts, and mesh-b on the Antrea pod network 100.96.0.0/11. The path: curl and its sidecar in one pod, 100.96.1.9, the VPC gateway at 10.17.17.65, the NSX load balancer at 10.200.200.34 port 15443, the worker node at 10.17.17.35 port 31628, the east-west gateway pod at 100.96.1.7 port 15443, which routes on the name, and helloworld and its sidecar in one pod, 100.96.1.8, which ends the TLS. One tube runs along the whole path: a single mutual TLS session from sidecar to sidecar. On the wire between the clusters: a Geneve header from host to host, a TCP connection to 10.200.200.34 port 15443, mutual TLS with the server name helloworld.sample, then the HTTP request. Four steps: the curl sidecar picks helloworld in mesh-b and opens mutual TLS to 10.200.200.34 port 15443; the VPC gateway routes to the NSX load balancer, which forwards to the worker node on node port 31628; the east-west gateway reads only the server name and passes the encrypted stream to the helloworld pod; the helloworld sidecar ends the TLS, checks the caller and hands plain HTTP to the application. A firewall between the clusters must allow TCP 15443 to the gateway address." loading="lazy">
</figure>

In sidecar mode, the calling sidecar opens one mutual TLS session to port 15443 of the gateway address. The gateway forwards the encrypted stream to a pod, and the session ends in the destination sidecar.

That connection crosses two overlays. From the caller's node to the `mesh-b` node, through the VPC gateway and the NSX load balancer, it travels on the VPC subnets, which NSX carries in Geneve between the ESXi hosts. From that node to the gateway and `helloworld` pods, it is on the pod network of `mesh-b`, the Antrea overlay. Antrea only encapsulates in Geneve between nodes: here the east-west gateway and `helloworld` pods run on the same worker node the load balancer targets (10.17.17.35), so that hop stays on the node. The NSX Geneve header exists on the wire only between VMs on different ESXi hosts.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.svg" alt="Across two clusters in ambient mode, from the Istio documentation and not run in this lab, drawn with the same three zones, nodes and pods. The path: the application, 100.96.1.9, without a sidecar, a ztunnel in its own pod, the VPC gateway at 10.17.17.65, the NSX load balancer at the gateway address on port 15008, the worker node 10.17.17.35 on a node port, the east-west gateway, which ends the outer tunnel, a second ztunnel in its own pod, and helloworld at 100.96.1.8 port 5000. An outer HBONE tube in mutual TLS runs from the first ztunnel to the east-west gateway, and a thinner inner HBONE tube runs on to the second ztunnel. On the wire between the clusters: a Geneve header from host to host, a TCP connection to the gateway address on port 15008, the outer HBONE tunnel in mutual TLS, the inner HBONE tunnel in mutual TLS, then the application&#x27;s bytes. Four steps: the application sends plain traffic and the ztunnel of its node takes it over; that ztunnel opens the outer HBONE tunnel to port 15008 of the gateway address, with the inner tunnel inside; the east-west gateway ends the outer tunnel and sends the inner one on to the ztunnel of the destination node; that ztunnel ends the inner tunnel and hands plain traffic to helloworld on port 5000. A firewall between the clusters must allow TCP 15008 to the gateway address." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.dark.svg" alt="Across two clusters in ambient mode, from the Istio documentation and not run in this lab, drawn with the same three zones, nodes and pods. The path: the application, 100.96.1.9, without a sidecar, a ztunnel in its own pod, the VPC gateway at 10.17.17.65, the NSX load balancer at the gateway address on port 15008, the worker node 10.17.17.35 on a node port, the east-west gateway, which ends the outer tunnel, a second ztunnel in its own pod, and helloworld at 100.96.1.8 port 5000. An outer HBONE tube in mutual TLS runs from the first ztunnel to the east-west gateway, and a thinner inner HBONE tube runs on to the second ztunnel. On the wire between the clusters: a Geneve header from host to host, a TCP connection to the gateway address on port 15008, the outer HBONE tunnel in mutual TLS, the inner HBONE tunnel in mutual TLS, then the application&#x27;s bytes. Four steps: the application sends plain traffic and the ztunnel of its node takes it over; that ztunnel opens the outer HBONE tunnel to port 15008 of the gateway address, with the inner tunnel inside; the east-west gateway ends the outer tunnel and sends the inner one on to the ztunnel of the destination node; that ztunnel ends the inner tunnel and hands plain traffic to helloworld on port 5000. A firewall between the clusters must allow TCP 15008 to the gateway address." loading="lazy">
</figure>

Ambient mode is not run in this lab. The Istio documentation describes two HBONE tunnels for it: the `ztunnel` of the calling node opens the outer one to port 15008 of the gateway, the gateway ends it, and the inner one continues to the `ztunnel` of the destination node.

### Mutual TLS: permissive or strict

A `PeerAuthentication` object sets what a sidecar accepts. In `PERMISSIVE` mode, the upstream default, it accepts mutual TLS and plain text, which helps during a migration. In `STRICT` mode it refuses plain text. `DISABLE` turns mutual TLS off for a workload. The lab runs in `STRICT`.

## The lab

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.svg" alt="The lab mesh. Two VKS clusters, mesh-a on network-a and mesh-b on network-b. Each holds an istiod with its own intermediate CA, a helloworld pod with a sidecar, v1 in mesh-a at pod address 100.96.1.13 and v2 in mesh-b at 100.96.1.8, and an east-west gateway on a load balancer VIP, 10.200.200.33 and 10.200.200.34. Three numbered links join the clusters. One: a lab root CA signs the intermediate CA of each istiod. Two: discovery, each istiod reads the other cluster&#x27;s API on port 6443. Three: application traffic in mutual TLS on port 15443 between the gateways. A note at the bottom: there is no route between the pod networks, because both clusters use the same private range: curl is 100.96.1.9 and the gateway 100.96.1.7 on each side." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.dark.svg" alt="The lab mesh. Two VKS clusters, mesh-a on network-a and mesh-b on network-b. Each holds an istiod with its own intermediate CA, a helloworld pod with a sidecar, v1 in mesh-a at pod address 100.96.1.13 and v2 in mesh-b at 100.96.1.8, and an east-west gateway on a load balancer VIP, 10.200.200.33 and 10.200.200.34. Three numbered links join the clusters. One: a lab root CA signs the intermediate CA of each istiod. Two: discovery, each istiod reads the other cluster&#x27;s API on port 6443. Three: application traffic in mutual TLS on port 15443 between the gateways. A note at the bottom: there is no route between the pod networks, because both clusters use the same private range: curl is 100.96.1.9 and the gateway 100.96.1.7 on each side." loading="lazy">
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

The two clusters sit in the same workload domain and still behave like two sites. Their pod networks are private and never advertised, and they use the same address range: the `curl` pod is 100.96.1.9 and the east-west gateway pod 100.96.1.7 in both clusters. No pod in one cluster can reach a pod in the other.

Three links join the clusters into one mesh:

1. A shared root of trust. One lab root CA signs an intermediate CA for each cluster. Each `istiod` signs workload certificates with its own intermediate, and every sidecar trusts the common root.
2. Discovery. Each `istiod` holds a read-only token for the other cluster's Kubernetes API. Through it, `mesh-a` learns that `helloworld` also runs in `mesh-b`.
3. An east-west gateway per cluster. It is an Envoy proxy exposed on a load balancer address, and it is the only way in for the other cluster's traffic.

> **Build steps.** [Building an Istio mesh across two VKS clusters, step by step](/posts/istio-mesh-vks-build-step-by-step/) gives the nine steps and every manifest: the clusters, the shared root CA, the add-on values, the east-west gateways, the remote secrets used for discovery, the test application and Prometheus.

## One request, five steps

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.svg" alt="One request from mesh-a to mesh-b, in five steps along one line. Step 1, in mesh-a: the client application calls a name, helloworld:5000, in plain HTTP. Step 2: its sidecar picks mesh-b and starts mutual TLS. The connection crosses the routed network to the address 10.200.200.34, port 15443. Step 3, in mesh-b: the gateway reads the service name only. Step 4: the server sidecar checks the caller. Step 5: the application, helloworld v2, answers in plain HTTP. The path is amber inside the pods and teal between the two sidecars." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.dark.svg" alt="One request from mesh-a to mesh-b, in five steps along one line. Step 1, in mesh-a: the client application calls a name, helloworld:5000, in plain HTTP. Step 2: its sidecar picks mesh-b and starts mutual TLS. The connection crosses the routed network to the address 10.200.200.34, port 15443. Step 3, in mesh-b: the gateway reads the service name only. Step 4: the server sidecar checks the caller. Step 5: the application, helloworld v2, answers in plain HTTP. The path is amber inside the pods and teal between the two sidecars." loading="lazy">
</figure>

With those links in place, a call made in `mesh-a` can be answered in `mesh-b`:

1. The client calls `http://helloworld:5000` in plain HTTP. It knows a Service name and nothing about the second cluster.
2. Its sidecar holds two targets for that name, pushed by `istiod`: the local pod, and the gateway address of `mesh-b`. It picks one and opens a mutual TLS connection.
3. The east-west gateway of `mesh-b` reads the service name in the TLS handshake and forwards the encrypted stream. It cannot read the request.
4. The server sidecar ends the mutual TLS session, checks the caller's certificate and applies the access rules.
5. The application receives plain HTTP on localhost and answers.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.svg" alt="What each of five places can see of the same request. The client application sees its request and a Service name, but not the other cluster. The network and the firewall see two addresses and port 15443, but not the request or the caller. The gateway sees the service name, but not the request or its content. The server sidecar sees who is calling, the method and path, and the response code. The server application sees the request from localhost, and no TLS. Only the two sidecars see both the caller and the request, which is where rules and metrics live." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.dark.svg" alt="What each of five places can see of the same request. The client application sees its request and a Service name, but not the other cluster. The network and the firewall see two addresses and port 15443, but not the request or the caller. The gateway sees the service name, but not the request or its content. The server sidecar sees who is calling, the method and path, and the response code. The server application sees the request from localhost, and no TLS. Only the two sidecars see both the caller and the request, which is where rules and metrics live." loading="lazy">
</figure>

Because the certificate check happens between the two sidecars, the identity of the caller survives the trip between clusters.

## Load balancing: layer 4, layer 7 and Istio

Step 2 is a load-balancing decision, made in the calling sidecar. Load balancers in front of a service make the same kind of choice at layer 4 or layer 7.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.svg" alt="A layer 4 load balancer, a layer 7 load balancer, or Istio, in three rows. Layer 4, per connection, the NSX load balancer in this lab: a client at 100.96.1.9 opens one TCP connection to the load balancer at 10.200.200.34 port 15443, which forwards it to the worker node 10.17.17.35 port 31628 and one backend pod for the whole connection. It sees an IP address and a port, decides once when the connection opens, knows the caller by its IP address, adds no encryption, and is one hop in front of the service. Layer 7, per request, for example an ingress or NSX Advanced Load Balancer, not used in this lab: the client&#x27;s TLS ends at the load balancer, which reads each request and sends it to helloworld-v1 or helloworld-v2 over a new connection, in TLS or plain. It sees each HTTP request, decides per request by path, weight and retry, knows the caller by its IP or by a certificate or token if set up, leaves the traffic in clear inside the load balancer, and is one central hop that traffic is sent to. Istio, per request, in the caller&#x27;s own sidecar: the client app at 100.96.1.9 sends plain HTTP inside the pod to its sidecar, which picks helloworld-v1 in mesh-a locally or helloworld-v2 in mesh-b through the east-west gateway, in mutual TLS from sidecar to sidecar. It sees each HTTP request, decides per request with split, failover and retry, knows the caller by a workload identity checked at both ends, and sits at both ends of every call with no extra hop. In this lab the layer 4 NSX load balancer gives each east-west gateway its address, and Istio decides what crosses it." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.dark.svg" alt="A layer 4 load balancer, a layer 7 load balancer, or Istio, in three rows. Layer 4, per connection, the NSX load balancer in this lab: a client at 100.96.1.9 opens one TCP connection to the load balancer at 10.200.200.34 port 15443, which forwards it to the worker node 10.17.17.35 port 31628 and one backend pod for the whole connection. It sees an IP address and a port, decides once when the connection opens, knows the caller by its IP address, adds no encryption, and is one hop in front of the service. Layer 7, per request, for example an ingress or NSX Advanced Load Balancer, not used in this lab: the client&#x27;s TLS ends at the load balancer, which reads each request and sends it to helloworld-v1 or helloworld-v2 over a new connection, in TLS or plain. It sees each HTTP request, decides per request by path, weight and retry, knows the caller by its IP or by a certificate or token if set up, leaves the traffic in clear inside the load balancer, and is one central hop that traffic is sent to. Istio, per request, in the caller&#x27;s own sidecar: the client app at 100.96.1.9 sends plain HTTP inside the pod to its sidecar, which picks helloworld-v1 in mesh-a locally or helloworld-v2 in mesh-b through the east-west gateway, in mutual TLS from sidecar to sidecar. It sees each HTTP request, decides per request with split, failover and retry, knows the caller by a workload identity checked at both ends, and sits at both ends of every call with no extra hop. In this lab the layer 4 NSX load balancer gives each east-west gateway its address, and Istio decides what crosses it." loading="lazy">
</figure>

A layer 4 load balancer, such as the NSX load balancer in front of each cluster here, works on connections to one address: it picks a node and port once per connection and forwards the TCP stream without reading it. A layer 7 load balancer, such as an ingress controller or NSX Advanced Load Balancer, reads each HTTP request and can route, split and retry per request. It is still one hop in the middle: it ends the TLS to read the request, opens a second connection to the backend, and knows the caller by its address, or by a certificate or token set up for that purpose. Istio makes the same per-request decisions inside the caller's own sidecar, with no extra hop. The mutual TLS runs from one sidecar to the other, and both ends check a workload identity on every call. In this lab the layer 4 NSX load balancer gives each east-west gateway its address, and Istio decides what crosses it. Istio's own ingress gateway is a layer 7 load balancer, for traffic coming into the mesh.

### Who balances the load in Istio

`istiod` sends every sidecar the list of endpoints of each service, and the calling sidecar picks one for every request. Read on 14 December, after the `helloworld-v1` pod had been recreated with a new address, the `curl` sidecar in `mesh-a` held two endpoints for `helloworld:5000`, each with weight 1: the local pod `100.96.1.13:5000` and the `mesh-b` gateway `10.200.200.34:15443`. Its method was `LEAST_REQUEST`, Istio's default, which sends each request to the endpoint with fewer requests in progress. A `DestinationRule` changes the method or adds locality and failover, as in Job 1.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.svg" alt="Who balances the load in Istio, as read from the curl sidecar in mesh-a. istiod, which watches the API of both clusters, pushes an endpoint list to the curl sidecar. The list for helloworld:5000 holds two endpoints, each with weight 1: 100.96.1.13:5000, helloworld-v1 in mesh-a, and 10.200.200.34:15443, the east-west gateway of mesh-b. The method is LEAST_REQUEST, Istio&#x27;s default. The curl app, 100.96.1.9, sends plain HTTP to its sidecar. Decision 1: the sidecar picks local or mesh-b for each request, and opens mutual TLS either to helloworld-v1 at 100.96.1.13:5000, or to the NSX load balancer, which spreads connections over the nodes, then the worker node 10.17.17.35 port 31628 and the east-west gateway. Decision 2: the gateway picks the pod in mesh-b, helloworld-v2 at 100.96.1.8:5000. Not in the path: the Service&#x27;s ClusterIP and its kube-proxy or Antrea balancing; the sidecar connects straight to the pod or gateway address." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.dark.svg" alt="Who balances the load in Istio, as read from the curl sidecar in mesh-a. istiod, which watches the API of both clusters, pushes an endpoint list to the curl sidecar. The list for helloworld:5000 holds two endpoints, each with weight 1: 100.96.1.13:5000, helloworld-v1 in mesh-a, and 10.200.200.34:15443, the east-west gateway of mesh-b. The method is LEAST_REQUEST, Istio&#x27;s default. The curl app, 100.96.1.9, sends plain HTTP to its sidecar. Decision 1: the sidecar picks local or mesh-b for each request, and opens mutual TLS either to helloworld-v1 at 100.96.1.13:5000, or to the NSX load balancer, which spreads connections over the nodes, then the worker node 10.17.17.35 port 31628 and the east-west gateway. Decision 2: the gateway picks the pod in mesh-b, helloworld-v2 at 100.96.1.8:5000. Not in the path: the Service&#x27;s ClusterIP and its kube-proxy or Antrea balancing; the sidecar connects straight to the pod or gateway address." loading="lazy">
</figure>

The sidecar connects straight to the pod or gateway address, so the Service's ClusterIP and its kube-proxy or Antrea balancing are not in the path. A call to `mesh-b` involves two decisions. The calling sidecar picks local or `mesh-b`, then the gateway's own Envoy picks the `helloworld` pod in `mesh-b`, `100.96.1.8:5000`. Between the two, the NSX load balancer only spreads the connections over the nodes in front of the gateway.

With no rule applied, the sidecar treats the two copies of `helloworld` as one service and spreads requests over both. Ten calls from the `curl` pod in `mesh-a` return a mix of v1 and v2:

![Terminal capture. Ten calls with curl from the curl pod in mesh-a to helloworld.sample:5000/hello. The answers alternate between "Hello version: v1, instance: helloworld-v1" and "Hello version: v2, instance: helloworld-v2". The same test from mesh-b also returns both versions. In mesh-a the Envoy endpoint list for the service shows the local pod 100.96.1.13:5000 and the mesh-b gateway 10.200.200.34:15443. In mesh-b it shows the local pod 100.96.1.8:5000 and the mesh-a gateway 10.200.200.33:15443.](/images/what-istio-does-two-vks-clusters/shot-cross-cluster-calls.png)

## Job 1: traffic

The tests cover two traffic rules: keep calls local with failover to the other cluster, and split by weight. The graph comes from the Prometheus in `mesh-a` and shows where the requests of that cluster's `loadgen` pod went, per destination cluster and version, over 45 minutes.

![Prometheus graph from mesh-a, 7:46 to 8:31 AM Eastern, of the request rate from the loadgen pod, split by destination cluster and version. Two lines matter: mesh-a v1 and mesh-b v2. Until 8:00 both carry about 0.5 requests per second, an even spread. At 8:00 the locality rule is applied: v1 rises to 1 request per second and v2 falls to zero. A first short stop of v1 around 8:02 swaps the two lines for two minutes. At 8:09 v1 is stopped again: v2 in mesh-b takes all the traffic until v1 returns at 8:15 and takes it back. From 8:19 the 90/10 split shows v1 near 0.9 and v2 near 0.1. After 8:25 the split is removed and the two lines return to an even spread.](/images/what-istio-does-two-vks-clusters/shot-traffic-phases.png)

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
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.svg" alt="Diagram of the failover between clusters. In mesh-a, a client keeps calling helloworld with the same URL. Its first choice is helloworld-v1, the local copy. Its second choice, when v1 stops, is helloworld-v2 in mesh-b, reached through the east-west gateway in mutual TLS. A timeline gives what the probe saw, in US Eastern time on 14 December: v1 answers locally at 8:09:24, v1 stops at 8:09:25, v2 answers from mesh-b from 8:09:27 with 0 of 105 requests failed, and v1 is back at 8:15:31." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.dark.svg" alt="Diagram of the failover between clusters. In mesh-a, a client keeps calling helloworld with the same URL. Its first choice is helloworld-v1, the local copy. Its second choice, when v1 stops, is helloworld-v2 in mesh-b, reached through the east-west gateway in mutual TLS. A timeline gives what the probe saw, in US Eastern time on 14 December: v1 answers locally at 8:09:24, v1 stops at 8:09:25, v2 answers from mesh-b from 8:09:27 with 0 of 105 requests failed, and v1 is back at 8:15:31." loading="lazy">
</figure>

Once the rule is applied in both clusters, ten calls out of ten stay local. For the failover test, the local copy is stopped while a probe calls the service several times per second:

![Terminal capture of the failover test in mesh-a. A probe in the curl pod calls helloworld in a loop. The helloworld-v1 deployment is scaled to zero at 13:09:25 UTC, which is 8:09:25 AM Eastern. The answers before are all "Hello version: v1" with HTTP 200. The first "Hello version: v2" answer arrives at 13:09:27, also HTTP 200. The summary shows 20 answers from v1 and 85 from v2, and 0 requests out of 105 that did not return 200.](/images/what-istio-does-two-vks-clusters/shot-failover.png)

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

![Terminal capture. The DestinationRule and the VirtualService are applied in mesh-a and mesh-b at 8:19 AM, with subset v1 at weight 90 and subset v2 at weight 10. Forty calls from the curl pod in mesh-a return 33 answers from v1 and 6 from v2. One of the forty kubectl exec commands timed out on the cluster API before sending its request.](/images/what-istio-does-two-vks-clusters/shot-traffic-split.png)

Thirty-three answers out of 39 came from v1, close to the 90/10 target for so small a sample. Changing the two weights moves the traffic without redeploying anything.

## Job 2: security

### Encryption and identity by default

The mesh runs in strict mutual TLS, so a sidecar refuses any connection that does not present a certificate signed under the mesh root. One value of the add-on, `enableStrictMTLS`, turns this on by creating a `PeerAuthentication` object in the `istio-system` namespace. Without that value, sidecars still use mutual TLS between themselves but also accept plain connections from pods outside the mesh.

Each certificate carries a name of the form `spiffe://cluster.local/ns/<namespace>/sa/<service account>`. That name is the identity of the workload, and it stays the same whatever the pod's IP address, node or cluster. Prometheus shows the full name, and an `AuthorizationPolicy` names it without the `spiffe://` prefix.

The receiving sidecar records the encryption and the caller's identity for every request. This table comes from the Prometheus in `mesh-b`:

![Prometheus table from mesh-b, before any access rule. The query sums the request rate received by helloworld by source cluster, source principal, destination workload, connection security policy and response code. Two rows: requests to helloworld-v2 from source cluster mesh-a and from source cluster mesh-b. Both rows show connection_security_policy mutual_tls, response code 200 and the source principal spiffe://cluster.local/ns/sample/sa/default.](/images/what-istio-does-two-vks-clusters/shot-mtls-identity.png)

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
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.svg" alt="Access decided on identity. Two callers reach the helloworld sidecar, both in mutual TLS. The curl pod of the namespace sample has the identity ending in ns/sample/sa/default. The curl pod of the namespace outsider has the identity ending in ns/outsider/sa/default. The sidecar reads the name in the certificate, then the rule, an AuthorizationPolicy that allows ns/sample/sa/default. The first caller gets HTTP 200 and its request reaches helloworld. The second is stopped at the sidecar with HTTP 403, and helloworld sees only allowed calls. Below, the three mutual TLS modes of PeerAuthentication: PERMISSIVE accepts mutual TLS and plain text, STRICT accepts mutual TLS only and is the mode of this lab, DISABLE turns mutual TLS off." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.dark.svg" alt="Access decided on identity. Two callers reach the helloworld sidecar, both in mutual TLS. The curl pod of the namespace sample has the identity ending in ns/sample/sa/default. The curl pod of the namespace outsider has the identity ending in ns/outsider/sa/default. The sidecar reads the name in the certificate, then the rule, an AuthorizationPolicy that allows ns/sample/sa/default. The first caller gets HTTP 200 and its request reaches helloworld. The second is stopped at the sidecar with HTTP 403, and helloworld sees only allowed calls. Below, the three mutual TLS modes of PeerAuthentication: PERMISSIVE accepts mutual TLS and plain text, STRICT accepts mutual TLS only and is the mode of this lab, DISABLE turns mutual TLS off." loading="lazy">
</figure>

The test adds a second `curl` pod in a namespace named `outsider`, also in `mesh-a` and with a sidecar. It is a member of the mesh with a valid certificate, and only the name in that certificate differs.

![Terminal capture. The AuthorizationPolicy helloworld-callers, action ALLOW, is applied in mesh-a and mesh-b at 8:25 AM. Ten calls from the curl pod in namespace outsider, identity cluster.local/ns/outsider/sa/default, all return "RBAC: access denied" with HTTP 403. Ten calls from the curl pod in namespace sample, identity cluster.local/ns/sample/sa/default, return 7 answers from v1 and 3 from v2, all HTTP 200.](/images/what-istio-does-two-vks-clusters/shot-authorization.png)

The 403 answer does not name the copy that refused the call, but the Prometheus in `mesh-b` records it:

![Prometheus table from mesh-b: request rate received by helloworld-v2, by source cluster, source principal, connection security policy and response code, for series above zero. Three rows, all with connection_security_policy mutual_tls. Source cluster mesh-a with principal spiffe://cluster.local/ns/sample/sa/default, response code 200. Source cluster mesh-b with the same principal, response code 200. Source cluster mesh-a with principal spiffe://cluster.local/ns/outsider/sa/default, response code 403.](/images/what-istio-does-two-vks-clusters/shot-denied-by-identity.png)

The sidecar of `helloworld-v2` in `mesh-b` refused a caller located in `mesh-a` by its name. The Prometheus in `mesh-a` shows the same refusals at `helloworld-v1`. The source IP address would have been useless for that decision, because by the time the request reaches `mesh-b` it comes from the load balancer.

> **In production.** A retailer that runs several clusters replaced its per-cluster network policies with authorization policies based on workload identity. It also controls access to third-party APIs with an egress gateway, which this lab does not show.

## Job 3: observability

Each sidecar counts and times the requests it handles and exposes the numbers on a metrics port. Prometheus collects them like any other target:

![Prometheus target health page in mesh-a, scrape pool kubernetes-pods, 14 of 14 targets up. The list includes the east-west gateway and the sidecars of the curl and helloworld pods on port 15020 with the path /stats/prometheus, and istiod on port 15014.](/images/what-istio-does-two-vks-clusters/shot-targets.png)

On VKS, VCF Operations already installs Broadcom's Prometheus add-on in each cluster, with only the exporters enabled. Turning on the Prometheus server for the two mesh clusters was a change of a few values. The default scrape configuration picks up the sidecars without any Istio-specific setting.

Every graph and table in this post comes from two metrics, `istio_requests_total` and `istio_request_duration_milliseconds`. Their labels include the source and destination workload, the cluster on each side, the response code, the caller's identity and whether mutual TLS was used.

Latency is measured at both ends, which shows what the hop between clusters adds:

![Prometheus graph from mesh-a. Median request duration from the loadgen pod over two hours, 6:00 to 8:00 AM Eastern, in three lines: calls to mesh-a measured by the client sidecar, the same calls measured by the server sidecar, and calls to mesh-b measured by the client sidecar. All three lines move together between 190 and 240 ms.](/images/what-istio-does-two-vks-clusters/shot-latency.png)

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

The mesh runs on two clusters in one workload domain. The same design applies to two workload domains, each with its own vCenter, NSX Manager and Supervisor: only the load balancer addresses, those of the gateways and of the Kubernetes APIs, have to be routed between them. Moving to that layout is the next step for this lab.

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
