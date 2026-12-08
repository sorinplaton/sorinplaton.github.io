---
title: "Grafana and Prometheus for a VCF lab, built by Argo CD on the management domain"
date: 2026-12-03
description: "One Grafana for the whole Holodeck lab: the two Dell servers through their iDRACs, three vCenters, the nested ESXi hosts and the VKS cluster itself. Argo CD, the VCF 9.1.1 tech-preview service, builds the cluster and the monitoring stack from Git on the management domain. The steps, the YAML, the eleven things that cost time, and the day the monitoring went blind."
summary: "Argo CD as a VCF Service on the management domain creates a VKS cluster from Git and installs kube-prometheus-stack, a vCenter exporter and an iDRAC exporter on it. One Grafana shows the power draw and CPU temperature of the Dells, CPU ready of the nested ESXi VMs, three vCenters and the cluster. It covers the build, the dashboards, and why the alerts need somewhere to go."
tags: ["VCF 9.1.1", "Argo CD", "GitOps", "Grafana", "Prometheus", "VKS", "Supervisor", "Tech preview", "Holodeck", "Dell iDRAC"]
categories: ["Field notes"]
showToc: true
tocOpen: false
params:
  seoDescription: "Argo CD (VCF 9.1.1 tech preview) builds a VKS cluster and Grafana/Prometheus from Git to watch a VCF lab: Dells, three vCenters, VKS. Steps and pitfalls."
---

The Holodeck lab runs on two Dell servers. Until now, "is the lab healthy?" meant four browser tabs: two iDRACs, the outer vCenter and the nested one. One Grafana now covers all of it: power and CPU temperature of the Dells, CPU ready of the nested ESXi VMs, the three vCenters, and the Kubernetes cluster the dashboards run on.

Nothing is installed by hand. The Argo CD VCF Service (the VCF 9.1.1 tech preview from [the previous post](/posts/argocd-vcf-service-tech-preview/)) runs on the **management domain** this time. It creates the VKS cluster from Git, then installs Prometheus, Grafana and two exporters on it from the same repository.

![Grafana, Lab: Dell power and thermal. Power draw, hottest CPU, inlet temperature and health of both Dells, then six hours of power, PSU output, CPU and inlet temperatures, fan speeds and the iDRAC lifecycle log](/images/lab-monitoring/grafana-power-thermal.webp)

*The dashboard to open first: power, CPU temperature, inlet and fans of both Dells, read from their iDRACs every minute.*

## What it watches

| Source | Exporter | What it shows |
| --- | --- | --- |
| iDRAC9 of the R740, iDRAC8 of the R730xd | [idrac_exporter](https://github.com/mrlhansen/idrac_exporter) 2.6.3 (Redfish) | power draw per PSU, CPU, inlet and exhaust temperatures, fan speeds, system health, lifecycle log warnings |
| outer vCenter (the Dells and the nested ESXi VMs) | [vmware_exporter](https://github.com/pryorda/vmware_exporter) 0.18.4 | CPU and memory of the Dells, CPU ready and memory of every nested ESXi VM, datastore space |
| vc-mgmt-a and vc-wld01-a (the nested VCF) | the same exporter, two more sections | host CPU and memory per domain, vSAN datastores, VM inventory |
| the VKS cluster itself | kube-prometheus-stack 92.17.0 (Prometheus 3.15, Grafana 13.3) | nodes, pods, API server, kubelet, CoreDNS, Prometheus itself |

Every account the exporters use is read-only: a vCenter role with only `System.Anonymous`, `System.View` and `System.Read`, and an iDRAC user with the `ReadOnly` role.

![The two exporters and what they read: idrac_exporter reads the R740's iDRAC9 and the R730xd's iDRAC8 over Redfish as a read-only iDRAC user; vmware_exporter reads the outer vCenter, vc-mgmt-a and vc-wld01-a as monitor@vsphere.local](/images/lab-monitoring/sources.svg)

## How the pieces fit

![Argo CD on the management Supervisor pulls three folders from GitHub. Its three Applications create the VKS cluster mon-mgmt, install kube-prometheus-stack with Grafana and Prometheus, and deploy the two lab exporters that Prometheus scrapes](/images/lab-monitoring/architecture.svg)

A new VCF Automation org, `platform-ops`, owns the lab tooling, so the application tenants (`holo-east`, `tepless`) stay separate. Its region `mgmt-a` is the management-domain Supervisor. The org has one namespace, `platform-ops-mj3pd`, with the Argo CD instance in it. Argo CD has three Applications:

1. **`mon-mgmt-cluster`** creates the VKS cluster `mon-mgmt` (one control plane, two workers) from `clusters/mon-mgmt/cluster.yaml`.
2. **`monitoring-stack`** installs the kube-prometheus-stack Helm chart on that cluster: Prometheus with 15 days of data on a 30 GB vSAN volume, Grafana behind an NSX load balancer, Alertmanager and node-exporter.
3. **`monitoring-exporters`** deploys `apps/monitoring` with Kustomize: the two exporters, their ServiceMonitors, and the two lab dashboards as ConfigMaps that Grafana's sidecar picks up.

![Argo CD, Applications: mon-mgmt-cluster, monitoring-exporters and monitoring-stack, all Healthy and Synced](/images/lab-monitoring/argocd-applications.webp)

*The Argo CD instance on the management domain: the cluster, the Helm chart and the exporters are three Applications.*

## Step by step

The repository is [github.com/sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops/tree/mgmt-platform-ops), branch `mgmt-platform-ops`. Each step below names the folder it uses.

### 1. A management Supervisor that VCF Automation can use

VCF Automation regions need a Supervisor with NSX VPC networking, and the Argo CD service needs vSphere Pods and a load balancer. The Supervisor that Holodeck deploys on the management cluster uses VDS networking, so a script disables it and enables it again with NSX VPC networking (`platform/mgmt-supervisor/rebuild.sh`, about 30 minutes).

**Entered on the jump host, in `platform/mgmt-supervisor/` of the repo clone:**

```sh
./rebuild.sh disable   # removes the current Supervisor
./rebuild.sh enable    # enables it again from enable-spec.json, with NSX VPC networking
./rebuild.sh wait      # polls until RUNNING / READY
```

The script calls the vCenter REST API of `vc-mgmt-a` as `administrator@vsphere.local`; the password is read from the `VC_PASSWORD` environment variable.

It then sat at "No node accepting vSphere Pods" for hours. vLCM refuses to install the spherelet on the hosts while the vSAN health check *Can vSAN cluster receive a host* is not green, and the nested management vSAN was yellow: short on space, an old on-disk format, and a controller missing from the HCL because it is virtual. One more 450 GB disk per nested host, plus silencing the checks that can never pass in a nested lab, cleared it. `vsan-health.py` in the same folder shows which test is blocking.

**Entered on the jump host, in the same folder:**

```sh
./vsan-health.py                      # non-green tests and silenced tests (read-only)
./vsan-health.py silence <id> [<id>]  # silence the tests named by their id
```

### 2. Provider steps in VCF Automation

Once per lab, as the provider:

- a tenant network on the Holodeck router: VLAN 204 with the gateway `10.204.204.1/24`, set up by the script `lab/holodeck/holo-vlan204.sh` and its systemd unit, because VCF Automation does not accept the Day-0 external block;
- region `mgmt-a` from the new Supervisor, the external network of the region (IP space `platform-204`, `10.204.204.0/24`, and the distributed VLAN connection `d-platform-204` on VLAN 204), the org `platform-ops`, its admin, a region quota and the regional networking settings: `platform/platform-ops/provider.py` creates these through the VCF Automation API;
- the Argo CD VCF Service, installed for region `mgmt-a` in the VCF Automation provider UI (Service Management, VCF Services, Argo CD, Install).

**Entered on the holorouter, with `holo-vlan204.sh` and `holo-vlan204.service` copied there from `lab/holodeck/` of the repo:**

```sh
cp holo-vlan204.sh /usr/local/bin/ && chmod +x /usr/local/bin/holo-vlan204.sh
cp holo-vlan204.service /etc/systemd/system/ && systemctl enable --now holo-vlan204
```

The script creates the sub-interface `eth1.204` with the gateway address and redirects UDP DNS queries sent to `10.1.1.1` from that VLAN to the gateway. `systemctl enable --now` starts the unit at once and at every boot.

**Entered on the jump host, in `platform/platform-ops/` of the repo clone:**

```sh
./provider.py all      # region, network, org, quota, regional networking settings, in order
./provider.py status   # what exists
```

`all` looks everything up by name first, so it can be run again; each step also runs alone (`region`, `network`, `org`, `quota`, `rns`). The script logs in to VCF Automation as the provider admin, with the password read from the `VCFA_PASSWORD` environment variable.

### 3. Namespace, Argo CD instance, managed entities

As `platform-admin` of the new org, `platform/platform-ops/apply.sh` applies the VPC, its attachment and load balancer, the namespace, then the `ArgoCD` object:

**Entered on the jump host, in `platform/platform-ops/` of the repo clone:**

```sh
./apply.sh network    # VPC, attachment + load balancer, namespace
./apply.sh instance   # the ArgoCD object
```

**File `platform/platform-ops/04-argocd-instance.yaml` in the Git repo:**

```yaml
apiVersion: argocd-service.vsphere.vmware.com/v1alpha1
kind: ArgoCD
metadata:
  name: argocd-platform
spec:
  version: 3.4.4+vmware.1-vks.1
  serverSideDiff: true
  enableLoadBalancer: true
  rbac:
    defaultPolicy: role:readonly
    policy: |
      g, <platform-admin user id>, role:admin
```

`<platform-admin user id>` is the VCF Automation user id of `platform-admin` (the OIDC `sub` claim); the `g` line gives that user the Argo CD `role:admin`, and `defaultPolicy: role:readonly` applies to every other signed-in user.

A few minutes later it answers on `https://10.204.204.3`. Two more steps follow. The instance's service account gets the **ArgoCD Instance** role in the org. Then `ManagedEntity` objects register the targets: the namespace itself, and the VKS cluster `mon-mgmt`, which does not exist yet.

**Entered on the jump host, in the same folder:**

```sh
SUPERVISOR_CONTEXT=<context name> ./apply.sh register   # RoleBinding + ManagedEntities
```

`SUPERVISOR_CONTEXT` is the `kubectl` context of the management Supervisor, created beforehand with `kubectl vsphere login --server <mgmt Supervisor VIP>`: `register` goes through the Supervisor API, not through VCF Automation.

### 4. The cluster, from Git

`argocd-apps-mgmt/mon-mgmt-cluster.yaml` points Argo CD at `clusters/mon-mgmt`. The cluster is a plain Cluster API object: class `builtin-generic-v3.7.0`, Kubernetes v1.35.6, Photon 5, a best-effort-small control plane and two best-effort-medium workers. The one non-default setting is the node firewall rule for node-exporter, explained in the pitfalls:

**Excerpt of `clusters/mon-mgmt/cluster.yaml` in the Git repo:**

```yaml
    variables:
    - name: node
      value:
        firewall:
          inboundRules:
          - {protocol: tcp, fromPort: 9100, toPort: 9100, source: 172.24.0.0/23}
```

### 5. Prometheus and Grafana

`argocd-apps-mgmt/monitoring-stack.yaml` is an Argo CD Application with the Helm chart and its values inline. The values that matter:

- Grafana gets a `LoadBalancer` Service, so NSX gives it `10.204.204.6`.
- The admin password comes from an existing Secret (`grafana-admin`) and never appears in Git.
- Grafana and Prometheus get PVCs on the management vSAN storage policy.
- `serviceMonitorSelectorNilUsesHelmValues: false`, so Prometheus picks up the exporters' ServiceMonitors.
- The etcd, scheduler, controller-manager and kube-proxy scrapes are off. Pods cannot reach those VKS control-plane ports, so the targets would stay down forever.
- Three community VMware dashboards (grafana.com 18017, 18018, 18019) are downloaded at start-up.

### 6. Read-only accounts and the exporters

The exporters need one account on each vCenter and each iDRAC. These are lab credentials, so they live in two Secrets created once with `kubectl`; the repository only holds examples (`apps/monitoring/secrets.example/`). On each vCenter:

**Entered on the jump host, with `govc` pointed at each vCenter in turn:**

```sh
govc role.create "Monitoring Read-Only" System.Anonymous System.View System.Read
govc sso.user.create -p "$MONITOR_PASSWORD" monitor
govc permissions.set -principal monitor@vsphere.local -role "Monitoring Read-Only" -propagate=true /
```

`$MONITOR_PASSWORD` holds the password chosen for the new `monitor` SSO user. `-propagate=true /` sets the permission on the root of the inventory and lets it apply to everything below.

On each iDRAC, a Redfish `PATCH` on a free account slot with `{"UserName": "monitor", "RoleId": "ReadOnly", "Enabled": true}`. The iDRAC8 keeps its accounts at a different path (see the pitfalls).

**The two Secrets, entered on the jump host with `kubectl` against the `mon-mgmt` cluster:**

```sh
kubectl --context mon-mgmt -n monitoring create secret generic idrac-exporter-config \
  --from-file=idrac.yml=./idrac.yml
kubectl --context mon-mgmt -n monitoring create secret generic vcenter-exporter-env \
  --from-literal=VSPHERE_MGMT_HOST=vc-mgmt-a.site-a.vcf.lab --from-literal=VSPHERE_MGMT_USER=monitor@vsphere.local --from-literal=VSPHERE_MGMT_PASSWORD='...' --from-literal=VSPHERE_MGMT_IGNORE_SSL=True \
  --from-literal=VSPHERE_WLD01_HOST=vc-wld01-a.site-a.vcf.lab --from-literal=VSPHERE_WLD01_USER=monitor@vsphere.local --from-literal=VSPHERE_WLD01_PASSWORD='...' --from-literal=VSPHERE_WLD01_IGNORE_SSL=True \
  --from-literal=VSPHERE_OUTER_HOST=<outer vCenter> --from-literal=VSPHERE_OUTER_USER=monitor@vsphere.local --from-literal=VSPHERE_OUTER_PASSWORD='...' --from-literal=VSPHERE_OUTER_IGNORE_SSL=True
```

`idrac.yml` is a local copy of `apps/monitoring/secrets.example/idrac-exporter-config.yaml`'s config with the real password added; `'...'` stands for the password of the `monitor` account, and `<outer vCenter>` for the address of the outer vCenter.

Then the third Application, `monitoring-exporters`, syncs `apps/monitoring`.

![Argo CD, monitoring-exporters tree: two dashboard ConfigMaps, the idrac and vmware Services, Deployments, ReplicaSets and pods, and two ServiceMonitors](/images/lab-monitoring/argocd-exporters-tree.webp)

*`monitoring-exporters` in Argo CD: the Kustomize output, synced from the branch.*

## The dashboards

![Grafana, Lab: physical Dells and nested ESXi. Powered-on VMs per vCenter, Dell CPU and memory, CPU ready and memory of the nested ESXi VMs, host CPU and memory per nested domain, datastore free space](/images/lab-monitoring/grafana-nested-hosts.webp)

*Lab: physical Dells and nested ESXi. The panel that justifies the whole project is **CPU ready** of the nested ESXi VMs: it shows when the Dells are overcommitted long before vSAN latency does.*

![Grafana, VMware Overview (grafana.com 18017): VM counts, uptime, VMs per datastore, host CPU and memory, datastore usage and provisioning, VM CPU, memory, disk latency and swap](/images/lab-monitoring/grafana-vmware-overview.webp)

*The community VMware Overview across the three vCenters, once its data source input is mapped (see the pitfalls). Provisioned space above 100 % comes from thin-provisioned nested disks.*

![Grafana, Node Exporter / Nodes for a VKS node of mon-mgmt: CPU, load, memory, disk and network](/images/lab-monitoring/grafana-node-exporter.webp)

*The cluster watches itself: node-exporter on the three VKS nodes.*

![Prometheus target health: the idrac-exporter targets for both iDRACs up, with their scrape durations](/images/lab-monitoring/prometheus-targets.webp)

*Prometheus target health. The R730xd's iDRAC8 takes about 17 s per scrape, the R740's iDRAC9 about 6 s.*

The last six hours, read from the dashboards on 3 December:

- The R730xd runs at about 109 % of its nominal CPU and 94 % of its memory. It is the busy server.
- The R740 draws 400 to 650 W, its CPUs sit between 80 and 100 °C, and its iDRAC lifecycle log keeps adding "CPU 1 temperature is greater than the upper critical threshold" events.
- CPU ready of the nested ESXi VMs stays mostly between 2 and 4 % per vCPU, with short spikes near 9 %.

Most of this matched what the lab already suggested. The difference is that there is now a history, and it settles a hardware question. The R730xd is busy, yet its VMs rarely wait for CPU, so new CPUs there would buy little. The R740 is the server that needs attention, and what it needs is better cooling.

## The day it saw nothing

On 2 December the lab had its worst day so far. With an NSX Federation and VCF Automation running at once, the R740 went past 100 % CPU, and the nested hosts on it started to time out on their disks. At 10:53 one management host lost a vSAN disk group, at 11:17 a second one lost its own, and around 11:45 VCF Operations stopped answering because its disk had lost quorum.

Grafana shows none of it.

![Timeline of 2 December (EST): idrac_exporter and vmware_exporter down from 00:21, the Kubernetes targets up; nothing stored from 13:41 to 18:17, all up again at 18:17; the disk-group losses at 10:53 and 11:17 and the VCF Operations hang around 11:45 fall inside the exporters' downtime](/images/lab-monitoring/blind-spot.svg)

Both lab exporters were already down at 00:21, more than ten hours before the first disk group dropped. The Kubernetes targets around them stayed up, so the stack itself was running and the break was on the path from the exporters to the iDRACs and vCenters. From 13:41 Prometheus stored nothing at all, and at 18:17 everything was back. The exporters' outage came from power problems in the lab that night, separate from the overload.

The stack did notice. kube-prometheus-stack ships a `TargetDown` alert, and Prometheus records it firing for both exporters through the morning. Nobody received it: the chart's default Alertmanager configuration routes every alert to a receiver named `"null"`.

Two lessons for any lab monitoring that runs inside the lab it watches:

- **Give Alertmanager a receiver.** Without one, every alert in the chart is decoration. A mail or a webhook to a phone is enough.
- **Watch the watcher from outside.** A cluster on the management vSAN goes down with the management vSAN. Something that runs elsewhere, even a cron job on a jump host that checks `up` of the two exporters, would have flagged the gap that morning.

## Pitfalls

Eleven things cost time. Most come from the nested lab or the tech preview, and each has a one-line fix once the cause is known.

| Symptom | Cause | Fix |
| --- | --- | --- |
| No VCF Automation region from the management Supervisor | it was built with VDS networking | rebuild the Supervisor with NSX VPC networking |
| Supervisor stuck at "No node accepting vSphere Pods" | vLCM installs the spherelet only while vSAN health is green; nested vSAN was yellow | add capacity, silence the checks that cannot pass in a nested lab (`vsan-health.py`) |
| Argo CD instance Ready but cannot manage anything | the service account has no role | give it **ArgoCD Instance** in the org. Through the API it is `PUT /cloudapi/1.0.0/serviceAccounts/<id>` with `roles`; `roleEntityRefs` is rejected |
| VKS cluster stuck, no node VMs: NSX error 610711 "Private ip blocks are not configured in parent VPC" | VKS node subnets come from the VPC's private block | add `privateIPs: [172.24.0.0/23]` to the VPC |
| "Could not resolve KR/OSImage" | Photon's OS version is `5`, not `5.0` | `os-name=photon,os-version=5` |
| ManagedEntity `mon-mgmt` stuck Failed | created before the cluster existed; the controller does not retry | delete and re-apply it once the cluster is up |
| node-exporter only up on the node Prometheus runs on | the VKS node firewall drops everything outside its allowlist; NSX was innocent (the VPC default rule allows it) | `node.firewall.inboundRules` for TCP 9100 from the node subnet; the change rolls the nodes |
| `password policy is not satisfied` creating `monitor@vsphere.local` | the vCenter SSO default policy allows at most 20 characters | a shorter password |
| Redfish `Accounts/3 is invalid` on the R730xd | iDRAC8 2.x keeps accounts at `/redfish/v1/Managers/iDRAC.Embedded.1/Accounts/` | try that path when `/AccountService/Accounts` fails |
| idrac_exporter `ImagePullBackOff`, then `cannot unmarshal !!map into bool` | images are tagged `2.6.3` (no `v`); 2.x wants `metrics: {system: true}`, not maps | fix the tag and the config; the iDRAC8 also needs a 90 s scrape timeout |
| VMware community dashboards show red triangles and N/A | their data source input is `DS_PROMETHEUS-VICTORIAMETRICS` | `datasource: [{name: DS_PROMETHEUS-VICTORIAMETRICS, value: prometheus}]` in the Grafana values |

The node firewall issue matters beyond monitoring.

![Three VKS nodes, each with an nftables allowlist and a node-exporter on port 9100. Prometheus on worker 1 reaches its own node-exporter; its scrapes of the control plane and worker 2 are dropped until the cluster spec adds TCP 9100 from 172.24.0.0/23](/images/lab-monitoring/node-firewall.svg)

VKS nodes run a host firewall (nftables, input policy drop). It allows SSH, BGP, kubelet, the VKS agents, NodePorts and Geneve, and nothing else. Any DaemonSet that listens on a host port needs a rule in the cluster spec, and changing that rule replaces the nodes.

## Wrap-up

The lab now watches itself from the management domain, and all of it is in Git: the cluster, the chart values, the exporters and the dashboards. Rebuilding it means three Argo CD Applications and two Secrets. The Argo CD VCF Service did its part without trouble once the Supervisor underneath was right; most of the time went into the nested lab, with vSAN health, the VKS node firewall and a ten-year-old iDRAC. 2 December also showed what is still missing: an Alertmanager receiver, and one check that lives outside the lab.

Everything is in [sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops/tree/mgmt-platform-ops), branch `mgmt-platform-ops`: `platform/mgmt-supervisor/`, `platform/platform-ops/`, `clusters/mon-mgmt/`, `apps/monitoring/` and `argocd-apps-mgmt/`.
