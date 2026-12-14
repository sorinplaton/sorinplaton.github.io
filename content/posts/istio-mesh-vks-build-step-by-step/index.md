---
title: "Building an Istio mesh across two VKS clusters, step by step"
date: 2026-12-14
description: "Two vSphere Kubernetes Service clusters in VCF 9.1 joined as one multi-primary mesh with Broadcom's Istio add-on. Nine steps with every manifest: the clusters, a shared root CA, the add-on values, the east-west gateways, the remote secrets, a test application, Prometheus, and what VCF Operations shows of the result."
summary: "Nine steps to join two VKS clusters into one Istio mesh with Broadcom's add-on: cluster manifests, a shared root CA made with openssl, add-on values for multi-primary on different networks, hand-written east-west gateways, remote secrets, a test application and Prometheus. VCF Operations lists both clusters on its own but holds no Istio metrics."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "VCF Operations", "Multi-cluster", "Runbook"]
categories: ["Runbooks"]
showToc: true
tocOpen: false
images: ["/images/istio-mesh-vks-build-step-by-step/share.jpg"]
params:
  seoDescription: "Runbook: two VKS clusters in VCF 9.1 joined as one Istio mesh with Broadcom's add-on. Manifests, shared root CA, gateways, remote secrets, Prometheus."
---

Nine steps build the mesh used in [What Istio actually does, shown on two VKS clusters](/posts/what-istio-does-two-vks-clusters/), which explains what each component does and shows the traffic, security and metrics tests run on it.

## What gets built

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.svg" alt="The lab mesh. Two VKS clusters, mesh-a on network-a and mesh-b on network-b. Each holds an istiod with its own intermediate CA, a helloworld pod with a sidecar and an east-west gateway on a load balancer VIP, 10.200.200.33 and 10.200.200.34. A lab root CA signs both intermediate CAs, each istiod reads the other cluster's API on port 6443, and application traffic crosses between the gateways in mutual TLS on port 15443. There is no route between the pod networks." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.dark.svg" alt="The lab mesh. Two VKS clusters, mesh-a on network-a and mesh-b on network-b. Each holds an istiod with its own intermediate CA, a helloworld pod with a sidecar and an east-west gateway on a load balancer VIP, 10.200.200.33 and 10.200.200.34. A lab root CA signs both intermediate CAs, each istiod reads the other cluster's API on port 6443, and application traffic crosses between the gateways in mutual TLS on port 15443. There is no route between the pod networks." loading="lazy">
</figure>

| Item | Value |
|---|---|
| Platform | VCF 9.1.2, one workload domain, Supervisor with VPC networking |
| Supervisor namespace | `podinfo-demo-dx643` |
| Clusters | `mesh-a` and `mesh-b`, Kubernetes v1.36.6, Antrea, one control plane node and one worker each |
| Istio | Broadcom add-on `istio` 1.30.0+vmware.1-vks.1, sidecar mode, Istio CNI |
| Mesh layout | Multi-primary on different networks: `network-a`, `network-b` |
| Mesh ID and trust domain | `mesh1`, `cluster.local` |
| East-west gateways | 10.200.200.33 (`mesh-a`), 10.200.200.34 (`mesh-b`), port 15443 |
| Kubernetes API addresses | 10.200.200.32 (`mesh-a`), 10.200.200.15 (`mesh-b`) |
| Prometheus | Broadcom add-on 3.5.3, one server per cluster |

Broadcom supports Istio across clusters in sidecar mode only, on different networks, from add-on version 1.28.2.

## The network underneath

Both clusters sit in one NSX VPC, `vpc-podinfo-demo-9r65t`, which belongs to the Supervisor namespace.

<figure class="themefig">
<img class="fig-light" src="/images/istio-mesh-vks-build-step-by-step/fig-12-network-topology.svg" alt="Network topology. A cloud for the lab network, which routes the External IP block 10.200.200.0/24, connects through the distributed VLAN connection d-vlan-1 to the Default Transit Gateway, transit subnet 100.64.0.0/21. Below it, the VPC gateway of vpc-podinfo-demo-9r65t does SNAT from 10.17.17.0/24 to 10.200.200.4. Beside it, on the Services Subnet 100.64.32.0/24, the NSX load balancer, size SMALL, one-arm at 100.64.32.3, holds the addresses 10.200.200.15 and .32 to .36. Under the VPC gateway, two switches: subnet mesh-a 10.17.17.64/27 with gateway .65, and subnet mesh-b 10.17.17.32/27 with gateway .33. Each connects a control plane node and a worker node. Each worker carries an Antrea Geneve overlay for pods in 100.96.0.0/11. At the bottom, the NSX Geneve overlay between the ESXi hosts esx-05a, esx-06a and esx-07a carries every VPC subnet." loading="lazy">
<img class="fig-dark" src="/images/istio-mesh-vks-build-step-by-step/fig-12-network-topology.dark.svg" alt="Network topology. A cloud for the lab network, which routes the External IP block 10.200.200.0/24, connects through the distributed VLAN connection d-vlan-1 to the Default Transit Gateway, transit subnet 100.64.0.0/21. Below it, the VPC gateway of vpc-podinfo-demo-9r65t does SNAT from 10.17.17.0/24 to 10.200.200.4. Beside it, on the Services Subnet 100.64.32.0/24, the NSX load balancer, size SMALL, one-arm at 100.64.32.3, holds the addresses 10.200.200.15 and .32 to .36. Under the VPC gateway, two switches: subnet mesh-a 10.17.17.64/27 with gateway .65, and subnet mesh-b 10.17.17.32/27 with gateway .33. Each connects a control plane node and a worker node. Each worker carries an Antrea Geneve overlay for pods in 100.96.0.0/11. At the bottom, the NSX Geneve overlay between the ESXi hosts esx-05a, esx-06a and esx-07a carries every VPC subnet." loading="lazy">
</figure>

| Component | Address or range | Job |
|---|---|---|
| Default Transit Gateway | transit subnet 100.64.0.0/21 | Connects the VPC to the lab network |
| VPC gateway | private block 10.17.17.0/24 | Routes the subnets of the VPC |
| SNAT rule | 10.17.17.0/24 to 10.200.200.4 | Traffic that leaves the VPC goes out with one address |
| NSX load balancer | 100.64.32.3 on the Services Subnet 100.64.32.0/24 | Holds every address taken from the External IP block, 10.200.200.0/24 |
| Cluster subnets | 10.17.17.64/27 (`mesh-a`), 10.17.17.32/27 (`mesh-b`) | One subnet per cluster for its nodes |
| Antrea overlay | pods 100.96.0.0/11 | Pod network, the same range in both clusters |

Two overlays are stacked. Antrea runs Geneve between the nodes of one cluster and carries the pod network, which is never routed outside a cluster. NSX runs Geneve between the ESXi hosts and carries the VPC subnets, so a node reaches any other node whatever host it runs on.

## Before starting

- A Supervisor with a namespace that can hold two small clusters. Each cluster here uses one `best-effort-small` control plane node and one `best-effort-medium` worker.
- `kubectl` access to the Supervisor and to both clusters.
- Load balancer addresses that are routable between the two clusters. In a VPC they come from the External IP block.
- `openssl` on the workstation. `istioctl` is not needed: steps 5 and 6 create the east-west gateway and the remote secrets by hand.

Commands that start with `kubectl --context sup` run against the Supervisor. The others run against the cluster named in the context.

## Step 1: create the two clusters

Both clusters carry the label `lab/purpose: istio-mesh`. The add-on install in step 4 selects clusters by that label.

```yaml
apiVersion: cluster.x-k8s.io/v1beta2
kind: Cluster
metadata:
  name: mesh-a
  namespace: podinfo-demo-dx643
  labels:
    lab/purpose: istio-mesh
spec:
  clusterNetwork:
    pods:
      cidrBlocks: [100.96.0.0/11]
    services:
      cidrBlocks: [100.64.0.0/13]
    serviceDomain: cluster.local
  topology:
    classRef:
      name: builtin-generic-v3.7.0
      namespace: vmware-system-vks-public
    version: v1.36.6+vmware.2
    controlPlane:
      replicas: 1
      metadata:
        annotations:
          run.tanzu.vmware.com/resolve-os-image: os-name=ubuntu,os-version=24.04
    workers:
      machineDeployments:
      - class: node-pool
        name: np-1
        replicas: 1
        metadata:
          annotations:
            run.tanzu.vmware.com/resolve-os-image: os-name=ubuntu,os-version=24.04
        variables:
          overrides:
          - name: vmClass
            value: best-effort-medium
    variables:
    - name: vmClass
      value: best-effort-small
    - name: storageClass
      value: cluster-wld01-01a-vsan-storage-policy
    - name: kubernetes
      value:
        certificateRotation:
          enabled: true
          renewalDaysBeforeExpiry: 90
    - name: bootstrapAddons
      value:
        cniRef:
          name: antrea
          namespace: vmware-system-vks-public
```

The manifest for `mesh-b` differs only in its name. Both clusters use the same pod and service ranges, which is the default and the reason the mesh needs gateways.

```bash
kubectl --context sup apply -f mesh-a-cluster.yaml -f mesh-b-cluster.yaml
kubectl --context sup -n podinfo-demo-dx643 get cluster
```

Both clusters were available 29 minutes after the apply.

![Terminal capture of the two clusters during provisioning on the Supervisor: mesh-a and mesh-b in namespace podinfo-demo-dx643, with their control plane and worker machines.](/images/istio-mesh-vks-build-step-by-step/shot-clusters-provisioning.png)

The vSphere Client shows both clusters under the Supervisor namespace once their resource pools exist.

![vSphere Client, Hosts and Clusters view. Under the namespace podinfo-demo-dx643, mesh-a and mesh-b appear next to two older clusters. The Summary of mesh-a is tagged Consumer Managed and counts 2 of 2 virtual machines powered on.](/images/istio-mesh-vks-build-step-by-step/shot-vsphere-client-clusters.png)

> **On the network.** Each cluster gets its own /27 subnet in the VPC, and its Kubernetes API is published on the NSX load balancer: 10.200.200.32 port 6443 forwards to the control plane node of `mesh-a`, 10.17.17.66, and 10.200.200.15 to the one of `mesh-b`, 10.17.17.34.

## Step 2: make a shared root CA

One root CA signs one intermediate CA per cluster, so that the workload certificates of both clusters lead to the same root.

```bash
# root CA, 10 years
openssl genrsa -out root-key.pem 4096
openssl req -x509 -new -key root-key.pem -sha256 -days 3650 \
  -subj "/O=Holodeck Lab/CN=Istio Mesh Root CA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" -out root-cert.pem

# intermediate CA for mesh-a, 5 years (repeat with mesh-b)
mkdir mesh-a
cat > mesh-a/ext.cnf <<'EOF'
basicConstraints=critical,CA:true,pathlen:0
keyUsage=critical,digitalSignature,nonRepudiation,keyEncipherment,keyCertSign
subjectAltName=URI:spiffe://cluster.local/ns/istio-system/sa/citadel
EOF
openssl genrsa -out mesh-a/ca-key.pem 4096
openssl req -new -key mesh-a/ca-key.pem \
  -subj "/O=Holodeck Lab/CN=Istio Intermediate CA mesh-a/L=mesh-a" -out mesh-a/ca.csr
openssl x509 -req -in mesh-a/ca.csr -CA root-cert.pem -CAkey root-key.pem \
  -CAcreateserial -sha256 -days 1825 -extfile mesh-a/ext.cnf -out mesh-a/ca-cert.pem
cat mesh-a/ca-cert.pem root-cert.pem > mesh-a/cert-chain.pem
cp root-cert.pem mesh-a/
```

Each cluster folder then holds the four files Istio expects: `ca-cert.pem`, `ca-key.pem`, `root-cert.pem` and `cert-chain.pem`. The root key stays on the workstation.

![Terminal capture. openssl verify confirms that the intermediate certificates of mesh-a and mesh-b are both signed by the root. Each intermediate has the issuer Istio Mesh Root CA, CA set to TRUE and a path length of 0.](/images/istio-mesh-vks-build-step-by-step/shot-shared-root-ca.png)

## Step 3: prepare istio-system in each cluster

The namespace, its network label and the CA secret have to exist before the add-on starts `istiod`. If `istiod` starts without the `cacerts` secret, it creates a self-signed root of its own and the two clusters do not trust each other.

```bash
kubectl --context mesh-a create namespace istio-system
kubectl --context mesh-a label namespace istio-system \
  topology.istio.io/network=network-a pod-security.kubernetes.io/enforce=privileged
kubectl --context mesh-a -n istio-system create secret generic cacerts \
  --from-file=mesh-a/ca-cert.pem --from-file=mesh-a/ca-key.pem \
  --from-file=mesh-a/root-cert.pem --from-file=mesh-a/cert-chain.pem
```

The same three commands run on `mesh-b` with `network-b` and the `mesh-b` folder.

![Terminal capture on mesh-a: the istio-system namespace carries the labels pod-security.kubernetes.io/enforce=privileged and topology.istio.io/network=network-a, and the secret cacerts holds four data items.](/images/istio-mesh-vks-build-step-by-step/shot-istio-system-prep.png)

## Step 4: install the Istio add-on

The add-on is installed from the Supervisor with two kinds of object. An `AddonConfig` holds the values for one cluster. An `AddonInstall` says which add-on release goes to which clusters.

```yaml
apiVersion: addons.kubernetes.vmware.com/v1alpha1
kind: AddonConfig
metadata:
  name: mesh-a-istio
  namespace: podinfo-demo-dx643
spec:
  clusterName: mesh-a
  addonConfigDefinitionRef:
    name: istio.kubernetes.vmware.com.1.30.0---vmware.1-vks.1
    namespace: vmware-system-vks-public
  values:
    istio:
      enableStrictMTLS: true
      istioCNI:
        enabled: true
      pilot:
        replicas: 1
        resources:
          requests:
            cpu: 250m
            memory: 1024Mi
      meshConfig:
        meshID: mesh1
        trustDomain: cluster.local
        network: network-a
        multiCluster:
          enabled: true
          clusterProfile: primary
          clusterName: mesh-a
```

The `AddonConfig` for `mesh-b` changes the object name, `clusterName` (twice) and `network`. The mesh ID and the trust domain are the same in both.

The two release names differ on purpose: the `AddonConfigDefinition` is written with three hyphens (`1.30.0---vmware.1-vks.1`) and the add-on release with one (`1.30.0-vmware.1-vks.1`). `kubectl --context sup -n vmware-system-vks-public get addonconfigdefinition,addonrelease` lists both.

| Value | What it sets |
|---|---|
| `enableStrictMTLS` | Sidecars refuse plain text |
| `istioCNI.enabled` | The Istio CNI plugin redirects pod traffic to the sidecar, so pods need no privileged init container |
| `meshConfig.network` | The network name of this cluster. It must match the label on `istio-system` |
| `multiCluster.clusterProfile: primary` | This cluster runs its own `istiod` |
| `multiCluster.clusterName` | The name the other cluster knows this one by |

```yaml
apiVersion: addons.kubernetes.vmware.com/v1alpha1
kind: AddonInstall
metadata:
  name: istio-mesh
  namespace: podinfo-demo-dx643
spec:
  addonRef:
    name: istio
    namespace: vmware-system-vks-public
  addonConfigNameTemplate: "{{.cluster.name}}-istio"
  crossNamespaceSelection: Blocked
  stopMatchingBehavior: Retain
  clusters:
  - selector:
      matchLabels:
        lab/purpose: istio-mesh
  releaseFilter:
    ref:
      name: istio.kubernetes.vmware.com.1.30.0-vmware.1-vks.1
      namespace: vmware-system-vks-public
```

```bash
kubectl --context sup apply -f mesh-a-istio-config.yaml -f mesh-b-istio-config.yaml -f istio-addoninstall.yaml
kubectl --context mesh-a -n vmware-system-tkg get pkgi mesh-a-istio
```

### Where the build stopped: no package version found

The package install failed in both clusters with "Expected to find at least one version". The clusters pull add-on packages from the package repository `vks-addons-3.7.0-20260618`, and in this Supervisor that repository points at the Harbor Supervisor Service, which was down.

The fix used here was a second `PackageRepository` in each cluster that points at Broadcom's public registry:

```yaml
apiVersion: packaging.carvel.dev/v1alpha1
kind: PackageRepository
metadata:
  name: vks-addons-public
  namespace: vmware-system-tkg
spec:
  fetch:
    imgpkgBundle:
      image: projects.packages.broadcom.com/vsphere/supervisor/vks-standard-packages/3.7.0-20260618/vks-addons:3.7.0-20260618
```

It reconciled in 20 seconds and offered Istio 1.28.7 and 1.30.0. The add-on then installed in two to four minutes per cluster. A Supervisor with a healthy Harbor service does not need this step, and a site without internet access needs Harbor repaired instead.

![Terminal capture on mesh-a after the install. The package install mesh-a-istio shows version 1.30.0+vmware.1-vks.1 and Reconcile succeeded. Four pods run in istio-system: two istio-cni-node, one istio-support and one istiod. The istiod log says it uses the root certificate from etc/cacerts and shows the intermediate CA of mesh-a issued by the Istio Mesh Root CA. The mesh ID is mesh1 and the trust domain is cluster.local.](/images/istio-mesh-vks-build-step-by-step/shot-istio-addon-installed.png)

The `istiod` log must contain "Use root cert from etc/cacerts". It confirms that the `cacerts` secret existed when `istiod` started.

## Step 5: add an east-west gateway in each cluster

The add-on installs `istiod` and the CNI plugin, and no gateway. The east-west gateway is made of an Envoy deployment that uses Istio's `gateway` injection template, a `LoadBalancer` Service, and a `Gateway` object that passes mutual TLS through on port 15443.

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: istio-eastwestgateway
  namespace: istio-system
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: istio-eastwestgateway
  namespace: istio-system
  labels: {app: istio-eastwestgateway, istio: eastwestgateway, topology.istio.io/network: network-a}
spec:
  replicas: 1
  selector:
    matchLabels: {app: istio-eastwestgateway, istio: eastwestgateway}
  template:
    metadata:
      annotations:
        inject.istio.io/templates: gateway
      labels:
        app: istio-eastwestgateway
        istio: eastwestgateway
        topology.istio.io/network: network-a
        sidecar.istio.io/inject: "true"
    spec:
      serviceAccountName: istio-eastwestgateway
      securityContext:
        sysctls:
        - {name: net.ipv4.ip_unprivileged_port_start, value: "0"}
      containers:
      - name: istio-proxy
        image: auto
        env:
        - {name: ISTIO_META_REQUESTED_NETWORK_VIEW, value: network-a}
        - {name: ISTIO_META_ROUTER_MODE, value: sni-dnat}
        resources:
          requests: {cpu: 100m, memory: 128Mi}
          limits: {cpu: "1", memory: 512Mi}
---
apiVersion: v1
kind: Service
metadata:
  name: istio-eastwestgateway
  namespace: istio-system
  labels: {app: istio-eastwestgateway, istio: eastwestgateway, topology.istio.io/network: network-a}
spec:
  type: LoadBalancer
  selector: {app: istio-eastwestgateway, istio: eastwestgateway}
  ports:
  - {name: status-port, port: 15021, targetPort: 15021}
  - {name: tls, port: 15443, targetPort: 15443}
  - {name: tls-istiod, port: 15012, targetPort: 15012}
  - {name: tls-webhook, port: 15017, targetPort: 15017}
---
apiVersion: networking.istio.io/v1
kind: Gateway
metadata:
  name: cross-network-gateway
  namespace: istio-system
spec:
  selector:
    istio: eastwestgateway
  servers:
  - port: {number: 15443, name: tls, protocol: TLS}
    tls: {mode: AUTO_PASSTHROUGH}
    hosts: ["*.local"]
```

For `mesh-b`, `network-a` becomes `network-b` in four places. Apply the manifest in each cluster.

- `ISTIO_META_ROUTER_MODE: sni-dnat` makes the gateway route on the service name in the TLS handshake.
- `AUTO_PASSTHROUGH` forwards the encrypted stream without ending TLS, so the two sidecars still authenticate each other.
- The label `topology.istio.io/network` tells `istiod` which network this gateway serves.

![Terminal capture. In mesh-a the Service istio-eastwestgateway is of type LoadBalancer with the external address 10.200.200.33 and ports 15021, 15443, 15012 and 15017. In mesh-b the same Service has the external address 10.200.200.34. The Gateway cross-network-gateway exists in both clusters.](/images/istio-mesh-vks-build-step-by-step/shot-eastwest-gateway.png)

### On the network: how the load balancer is made

Nothing is configured in NSX by hand. The `LoadBalancer` Service starts a chain of three controllers.

<figure class="themefig">
<img class="fig-light" src="/images/istio-mesh-vks-build-step-by-step/fig-13-load-balancer.svg" alt="Two-part diagram. Creation, once per Service: a Service of type LoadBalancer in the cluster is seen by the cloud provider, which creates a VirtualMachineService on the Supervisor with the node and node port as endpoints; NSX takes an address from the External IP block and creates one virtual server and one pool per port; the address comes back as the external IP of the Service. Every connection: the calling sidecar in mesh-a, the VPC gateway, the virtual server 10.200.200.34 port 15443 in L4 TCP with round robin, then with SNAT auto map the worker node of mesh-b 10.17.17.35 port 31628, which sees the source 100.64.32.3, then the east-west gateway pod 100.96.1.7 port 15443." loading="lazy">
<img class="fig-dark" src="/images/istio-mesh-vks-build-step-by-step/fig-13-load-balancer.dark.svg" alt="Two-part diagram. Creation, once per Service: a Service of type LoadBalancer in the cluster is seen by the cloud provider, which creates a VirtualMachineService on the Supervisor with the node and node port as endpoints; NSX takes an address from the External IP block and creates one virtual server and one pool per port; the address comes back as the external IP of the Service. Every connection: the calling sidecar in mesh-a, the VPC gateway, the virtual server 10.200.200.34 port 15443 in L4 TCP with round robin, then with SNAT auto map the worker node of mesh-b 10.17.17.35 port 31628, which sees the source 100.64.32.3, then the east-west gateway pod 100.96.1.7 port 15443." loading="lazy">
</figure>

1. In the cluster, the cloud provider (`guest-cluster-cloud-provider`, namespace `vmware-system-cloud-provider`) sees the Service and creates a `VirtualMachineService` in the Supervisor namespace, named after the cluster: `mesh-b-9fcc008200932b2d1aa55`.
2. On the Supervisor, that object becomes a Service of type `LoadBalancer` whose endpoints are the cluster's worker nodes and the node ports of the Service.
3. NSX takes the next free address from the External IP block, here 10.200.200.34, and creates one virtual server and one pool for each port of the Service on the VPC's load balancer.

The address then appears as the external IP of the Service in the cluster. This is what NSX holds for the east-west gateway of `mesh-b`:

| Virtual server | Address : port | Pool member |
|---|---|---|
| `mesh-b-9fcc…_15443_TCP` | 10.200.200.34 : 15443 | 10.17.17.35 : 31628 |
| `mesh-b-9fcc…_15012_TCP` | 10.200.200.34 : 15012 | 10.17.17.35 : 30938 |
| `mesh-b-9fcc…_15017_TCP` | 10.200.200.34 : 15017 | 10.17.17.35 : 30686 |
| `mesh-b-9fcc…_15021_TCP` | 10.200.200.34 : 15021 | 10.17.17.35 : 32189 |

Each pool uses round robin and SNAT auto map: the load balancer replaces the source address of a connection with its own, 100.64.32.3, so the node answers through it. It works at layer 4, so the mutual TLS session of the mesh passes through it unchanged.

The Supervisor side of the chain can be checked with:

```bash
kubectl --context sup -n podinfo-demo-dx643 get virtualmachineservice
kubectl --context sup -n podinfo-demo-dx643 get endpoints mesh-b-9fcc008200932b2d1aa55
```

## Step 6: let each istiod read the other cluster

Each `istiod` needs read access to the other cluster's Kubernetes API to learn its services. The access is a kubeconfig stored in a Secret that carries the label `istio/multiCluster: "true"`. The add-on already creates the service account `istio-reader-service-account` for this purpose.

The Secret for `mesh-b`, applied in `mesh-a`, has this shape:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: istio-remote-secret-mesh-b
  namespace: istio-system
  labels:
    istio/multiCluster: "true"
  annotations:
    networking.istio.io/cluster: mesh-b
stringData:
  mesh-b: |
    apiVersion: v1
    kind: Config
    clusters:
    - name: mesh-b
      cluster:
        server: https://10.200.200.15:6443
        certificate-authority-data: <CA of the mesh-b API, base64>
    users:
    - name: mesh-b
      user:
        token: <token of istio-reader-service-account in mesh-b>
    contexts:
    - name: mesh-b
      context: {cluster: mesh-b, user: mesh-b}
    current-context: mesh-b
```

The `server` address is the cluster's API load balancer address, which the other cluster can route to. The key under `stringData` and the annotation both carry the cluster name set in `multiCluster.clusterName` in step 4.

The mirror Secret, `istio-remote-secret-mesh-a` with the server `https://10.200.200.32:6443`, goes into `mesh-b`.

The token and the CA of the `mesh-b` API come from the Secret `istio-reader-service-account-token` in `istio-system` of `mesh-b`:

```bash
# values for the Secret that goes into mesh-a
TOKEN=$(kubectl --context mesh-b -n istio-system get secret istio-reader-service-account-token \
  -o jsonpath='{.data.token}' | base64 -d)
CA=$(kubectl --context mesh-b -n istio-system get secret istio-reader-service-account-token \
  -o jsonpath='{.data.ca\.crt}')
```

![Terminal capture on mesh-a. A secret named istio-remote-secret-mesh-b carries the label istio/multiCluster=true. The istiod log reports one remote cluster and "Created mesh watcher for remote cluster mesh-b".](/images/istio-mesh-vks-build-step-by-step/shot-remote-cluster-discovered.png)

> **On the network.** Discovery needs one address per cluster, the API address published in step 1, and no route to the other cluster's pods.

## Step 7: deploy a test application

The namespace label `istio-injection=enabled` adds the sidecar. `mesh-a` gets `helloworld-v1`, `mesh-b` gets `helloworld-v2`, and both get the same Service and a `curl` pod. The manifest below is for `mesh-a`. For `mesh-b`, the Deployment is named `helloworld-v2`, its labels say `version: v2` and its image is `docker.io/istio/examples-helloworld-v2:1.0`.

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: sample
  labels: {istio-injection: enabled, pod-security.kubernetes.io/enforce: baseline}
---
apiVersion: v1
kind: Service
metadata:
  name: helloworld
  namespace: sample
  labels: {app: helloworld, service: helloworld}
spec:
  ports:
  - {port: 5000, name: http}
  selector: {app: helloworld}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: helloworld-v1
  namespace: sample
  labels: {app: helloworld, version: v1}
spec:
  replicas: 1
  selector:
    matchLabels: {app: helloworld, version: v1}
  template:
    metadata:
      labels: {app: helloworld, version: v1}
    spec:
      containers:
      - name: helloworld
        image: docker.io/istio/examples-helloworld-v1:1.0
        resources:
          requests: {cpu: 50m, memory: 64Mi}
        ports:
        - containerPort: 5000
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: curl
  namespace: sample
  labels: {app: curl}
spec:
  replicas: 1
  selector:
    matchLabels: {app: curl}
  template:
    metadata:
      labels: {app: curl}
    spec:
      terminationGracePeriodSeconds: 0
      containers:
      - name: curl
        image: docker.io/curlimages/curl:8.11.1
        command: ["/bin/sleep", "infinity"]
        resources:
          requests: {cpu: 10m, memory: 16Mi}
```

Send ten calls from `mesh-a`, then repeat with `--context mesh-b`. Both versions must answer in each cluster:

```bash
for i in $(seq 10); do
  kubectl --context mesh-a -n sample exec deploy/curl -c curl -- curl -s helloworld.sample:5000/hello
done
kubectl --context mesh-a -n sample exec deploy/curl -c istio-proxy -- \
  pilot-agent request GET clusters | grep helloworld | grep health_flags
```

The second command lists the endpoints the sidecar holds: the local pod, and the gateway address of the other cluster in place of the remote pod.

![Terminal capture. Ten calls from the curl pod in mesh-a return a mix of "Hello version: v1" and "Hello version: v2". The Envoy endpoint list for helloworld shows two healthy targets: the local pod 100.96.1.8:5000 and the east-west gateway of mesh-b, 10.200.200.34:15443.](/images/istio-mesh-vks-build-step-by-step/shot-cross-cluster-traffic.png)

### On the network: one call across the clusters

A call from `mesh-a` to `mesh-b` uses only routable addresses between the clusters. The second part of the load balancer diagram in step 5 shows the same path.

1. The sidecar of the calling pod opens mutual TLS to the east-west gateway address of `mesh-b`, 10.200.200.34 on port 15443.
2. Antrea sends the packet out of the node with the node's address, 10.17.17.67, to the subnet gateway, 10.17.17.65.
3. The VPC gateway hands it to the NSX load balancer, which forwards it to the `mesh-b` worker node, 10.17.17.35, on node port 31628, with 100.64.32.3 as the source.
4. The node delivers it to the gateway pod, 100.96.1.7, which sends it to `helloworld-v2` inside the cluster.

The east-west gateway pod has the same address, 100.96.1.7, in both clusters, so pod addresses cannot be used between them.

## Step 8: turn on Prometheus

VCF Operations had already installed Broadcom's Prometheus add-on in both clusters, with the exporters only and no Prometheus server. One `AddonConfig` per cluster turns the server on:

```yaml
apiVersion: addons.kubernetes.vmware.com/v1alpha1
kind: AddonConfig
metadata:
  name: mesh-a-prometheus
  namespace: podinfo-demo-dx643
spec:
  clusterName: mesh-a
  addonConfigDefinitionRef:
    name: prometheus.kubernetes.vmware.com.3.5.3---vmware.1-vks.1
    namespace: vmware-system-vks-public
  values:
    deploycomponents:
      alertmanager: false
      pushgateway: false
      prometheus: true
      kube-state-metrics: true
      node-exporter: true
    prometheus:
      pvc:
        storage: 10Gi
        storageClassName: cluster-wld01-01a-vsan-storage-policy
      service:
        type: LoadBalancer
```

The server came up four minutes later on a load balancer address, 10.200.200.36 for `mesh-a` and 10.200.200.35 for `mesh-b`. Its default `kubernetes-pods` job finds every sidecar, `istiod` and the east-west gateway through their `prometheus.io` annotations. No scrape configuration is needed. The graphs drawn from these servers are in [the explainer](/posts/what-istio-does-two-vks-clusters/).

> **On the network.** The Prometheus address is made the same way as the gateway's: 10.200.200.36 port 80 forwards to the `mesh-a` worker node, 10.17.17.67, on node port 31454.

The graphs need traffic. A small Deployment in `sample`, applied in both clusters, calls `helloworld` about once a second:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: loadgen
  namespace: sample
  labels: {app: loadgen}
spec:
  replicas: 1
  selector: {matchLabels: {app: loadgen}}
  template:
    metadata:
      labels: {app: loadgen, version: v1}
    spec:
      containers:
      - name: loadgen
        image: docker.io/curlimages/curl:8.11.1
        command: ["/bin/sh","-c","while true; do curl -s -o /dev/null -m 3 http://helloworld:5000/hello; sleep 0.5; done"]
        resources: {requests: {cpu: 10m, memory: 16Mi}, limits: {cpu: 100m, memory: 64Mi}}
        securityContext: {allowPrivilegeEscalation: false, runAsNonRoot: true, runAsUser: 100, capabilities: {drop: [ALL]}, seccompProfile: {type: RuntimeDefault}}
```

## Step 9: what VCF Operations shows

VCF Operations picks up both clusters without any action. Through its Supervisor integration it lists each one as a VKS cluster object, under its Supervisor namespace and its Supervisor, and links it to its two node VMs, its resource pool and its datastore.

| In VCF Operations | Source | State in this lab |
|---|---|---|
| Cluster object with health, alerts and relationships to the namespace, the Supervisor, the node VMs and the datastore | Supervisor integration | Present for `mesh-a` and `mesh-b` |
| Node VM metrics: CPU, memory, disk, network | vCenter integration | Present |
| Cluster summary: node, namespace, pod, deployment and container counts, CPU and memory capacity, nodes down, kubelets down | A Telegraf agent that VCF Operations deploys in the cluster, in `tanzu-system-telegraf` | Metrics exist and read zero |
| Request rate, error codes, latency, mutual TLS, caller identity | Not collected | Only in Prometheus |

The cluster summary reads zero for both mesh clusters: the Telegraf agent sends its metrics to a Supervisor address, `supervisor-management-proxy` on port 10093, and every send times out from inside these clusters. Other VKS clusters on the same Supervisor report real counts. The cause is not found yet.

![VCF Operations, Inventory, VKS Cluster mesh-a, Summary tab. The CPU and Memory usage tiles show a question mark, the counts of DaemonSets, Deployments and Pods are 0, and the CPU, Memory and Storage charts say No data to display.](/images/istio-mesh-vks-build-step-by-step/shot-ops-mesh-a.png)

The page of `overlay-public`, another cluster on the same Supervisor, has the counts filled in. Its inventory tree also lists Kubernetes nodes, namespaces, DaemonSets and Deployments under the cluster, object types that do not exist for the two mesh clusters.

![VCF Operations, Inventory, VKS Cluster overlay-public, Summary tab. The cluster counts 6 DaemonSets and 16 Deployments, and the inventory tree on the left lists Kubernetes DaemonSet, Kubernetes Node, Kubernetes Namespace and Kubernetes Deployment objects.](/images/istio-mesh-vks-build-step-by-step/shot-ops-overlay-public.png)

## Traps met during the build

| Symptom | Cause | Fix |
|---|---|---|
| Add-on install fails with "Expected to find at least one version" | The cluster's package repository points at a Harbor Supervisor Service that is down | Repair Harbor, or add a `PackageRepository` on Broadcom's public registry |
| The two clusters do not trust each other | `istiod` started before the `cacerts` secret existed and made its own root | Create `istio-system`, its label and `cacerts` before the add-on install |
| A sidecar lists only local endpoints | The remote secret is missing, or its key does not match `multiCluster.clusterName` | Check the Secret label, the annotation and the key name |
| Calls to the other cluster time out | Port 15443 of the other gateway is not reachable | Check the load balancer address and any firewall rule between the two gateway addresses |
| Cluster counts read zero in VCF Operations | The Telegraf agent cannot reach the Supervisor on port 10093 | Open in this lab |

## Sources

- [Install multi-primary on different networks](https://istio.io/latest/docs/setup/install/multicluster/multi-primary_multi-network/)
- [Plug in CA certificates](https://istio.io/latest/docs/tasks/security/cert-management/plugin-ca-cert/)
- [Configure Istio multi-clusters on VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-0/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/installing-standard-packages-on-tkg-cluster-using-tkr-for-vsphere-8-x/installaing-and-using-istio/using-istio/configure-istio-multi-clusters.html)
- [Istio Package Reference for VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vsphere-supervisor-services-and-standalone-components/latest/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/standard-package-reference/istio-package-reference.html)
- [VKS Add-ons release notes 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vks-addons-release-notes.html)
