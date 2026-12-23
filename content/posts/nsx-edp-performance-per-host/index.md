---
title: "NSX Enhanced Datapath: what it is, how to enable it, how to change modes"
date: 2026-11-14
description: "What EDP Standard and EDP Performance do on NSX 4.2.4, how to enable EDP Performance one host at a time through EDP Standard on a cluster that already runs NSX, and how to change modes or go back to Standard, from the UI and the API."
summary: "NSX Enhanced Datapath (EDP) adds a flow cache to the ESX host switch and has two modes, EDP Standard and EDP Performance. The post enables EDP Performance on a cluster that already runs NSX 4.2.4, one host at a time in maintenance mode, from the UI, the API or a script. NSX rejects a direct switch from Standard to Performance, so every mode change goes through EDP Standard, the way back included."
tags: ["NSX", "Enhanced Datapath", "EDP", "ENS", "vSphere 8", "Transport Node Profile", "Holodeck"]
categories: ["Field notes"]
showToc: true
tocOpen: false
images: ["/images/edp-perf/fig-01-mode-transitions.svg"]
params:
  seoDescription: "NSX Enhanced Datapath explained: the two EDP modes, enabling EDP Performance host by host, and changing modes through EDP Standard. UI and API steps."
---

NSX Enhanced Datapath (EDP) is a faster packet path in the ESX host switch. It comes in two modes, EDP Standard and EDP Performance (the old "ENS" mode). This guide explains what EDP does, then enables EDP Performance on a cluster that already runs NSX in Standard mode, from the UI, with the API and with a script. A later part covers moving between modes, including back to Standard.

*November 2026 · NSX 4.2.4.1 · vCenter 8.0 U3 · ESX 8.0 U3i · names in the examples are from the lab*

## What is Enhanced Datapath

EDP borrows ideas from DPDK. The standard datapath parses and classifies every packet through the full switching and firewall pipeline. EDP adds a flow cache, so the first packet of a flow takes the full path and the packets after it reuse the result. It is NUMA aware and tries to keep packet processing on the NUMA node of the NIC. Both EDP modes need NICs and drivers certified for them.

EDP Standard runs on interrupts and reserves no cores, so it suits general-purpose clusters, where it uses less CPU for the same traffic. EDP Performance dedicates logical cores that poll the NICs all the time. Latency goes down, and the mode is meant for telco network functions (NFV) and other packet-heavy workloads. The cost is those cores, which VMs cannot use even when no traffic flows. None of this is measured here because the test environment is nested. The post only shows how to set the mode and change it safely.

### Three host switch modes, three names

The UI and the API use different names for the same mode. The last column shows what changes on the host.

| UI (Advanced Configuration › Mode) | API `host_switch_mode` | What changes on the host |
|---|---|---|
| Standard | `STANDARD` | Normal datapath, vendor driver (`nvmxnet3` here) |
| Enhanced Datapath – Standard | `ENS_INTERRUPT` | ENS driver (`nvmxnet3_ens`), interrupt driven, no dedicated cores |
| Enhanced Datapath – Performance | `ENS` | ENS driver, polling on dedicated logical cores; `cpu_config` is mandatory |

`cpu_config` is a list of `{numa_node_index, num_lcores}` pairs. Those cores are taken away from VMs and spin for the datapath, so the list needs careful sizing on real hardware.

Newer Broadcom documentation, including KB 402229, calls EDP Performance "EDP Dedicated". The mode is the same and is still `ENS` in the API. The NSX 4.2.4 UI in this lab shows "Enhanced Datapath – Performance", and the post uses that name.

## How to enable EDP

Enabling EDP Performance means moving every host to it without taking NSX off the cluster. It is done host by host, each host in maintenance mode, and each one goes through EDP Standard on its way to Performance. NSX rejects the direct change, for reasons given in the section on moving between modes.

### Before you start

1. The NICs must be ENS capable. On every host, `esxcfg-nics -e` must show `ENS Capable = True` for the uplinks of the NSX switch. Check the Broadcom Compatibility Guide for the exact driver and firmware.
2. vCenter has to allow vMotion between hosts in different modes, because during the rollout some hosts are on one mode and some on the other. Set the vCenter advanced setting `config.vpxd.network.allowVmotionBetweenENSModes = true` (vCenter › Configure › Advanced Settings, or `govc option.set config.vpxd.network.allowVmotionBetweenENSModes true`).
3. Clone the Transport Node Profile. The clone keeps the host switch, the uplink profile and the IP pool, and differs only in the mode, plus `cpu_config` for Performance. Don't attach it yet. In the examples the profiles are `edp-tnp` (Standard) and `edp-tnp-ens` (Performance).
4. There must be room to empty one host at a time, with DRS fully automated or by manual vMotion. The host has to be empty before it is touched.

### The quick flow

Turning EDP Performance on and turning it off follow the same steps. Only the direction of the hops and the profile attached at the end differ.

1. **Prepare once.** Clone the cluster's Transport Node Profile and set the target mode on the copy (`edp-tnp-ens`, EDP Performance with 2 lcores on NUMA 0). In vCenter, allow vMotion between hosts in different modes. The way back needs nothing new, since the Standard profile `edp-tnp` is still there.
2. **One host at a time.** vMotion the VMs off the host and put it in maintenance mode. Change its host switch in two hops, `STANDARD → ENS_INTERRUPT → ENS` (or the reverse), about 10 seconds each. Check the host, exit maintenance mode, and move on to the next one.
3. **Finish at cluster level.** Attach the matching profile to the cluster. Every host already matches it, so NSX goes straight to `SUCCESS`.

![Quick flow to enable and remove EDP Performance, host by host](/images/edp-perf/fig-04-quick-flow.svg)

### From the UI

Start with the host empty and in maintenance mode.

**1. Open the host.** System › Fabric › Hosts, expand the cluster, click the three dots next to the host and not those of the cluster, then **Configure NSX**.

![NSX Hosts view with the host menu open on Configure NSX](/images/edp-perf/gui-01-host-menu-configure-nsx.webp)

**2. Edit the host switch.** Next past *Host details*. On *Prepare Host*, the three dots on the `edp-vds` row › **Edit**, then expand **Advanced Configuration**. The mode is at the bottom.

![Host switch in edit mode, Advanced Configuration expanded, Mode set to Standard](/images/edp-perf/gui-02-edit-host-switch-standard.webp)

**3. First hop.** Open the Mode list. From Standard the UI offers only Standard and Enhanced Datapath – Standard. Performance is not in the list, which is how the UI enforces the two-hop rule explained in *Why a direct switch fails*. Pick **Enhanced Datapath – Standard**, **Add**, **Finish**. About ten seconds later the host is realized as `ENS_INTERRUPT`.

![Mode dropdown from Standard: only Standard and Enhanced Datapath – Standard offered](/images/edp-perf/gui-03-modes-from-standard.webp)

**4. Second hop.** Configure NSX on the same host again, Edit, Advanced Configuration. Now the list has all three modes. Pick **Enhanced Datapath – Performance**, and a mandatory **CPU Config** field appears next to it.

![Mode dropdown from Enhanced Datapath – Standard: all three modes offered](/images/edp-perf/gui-04-modes-from-edp-standard.webp)

![Mode set to Enhanced Datapath – Performance with the required CPU Config field](/images/edp-perf/gui-05-performance-cpu-config.webp)

**5. Give it cores.** **Set** › **Add**: NUMA node index `0`, lcores per NUMA node `2`. Add, Save, then Add and Finish in the wizard.

![CPU Config dialog with NUMA Node Index 0 and 2 LCores per NUMA Node](/images/edp-perf/gui-06-cpu-config-dialog.webp)

**6. Check it on the host.** In the ESXi shell of the host, `nsxdp-cli ens switch list` now shows an ENS switch with two lcores, and `esxcfg-nics -e` shows the NSX uplinks running on the `_ens` driver with `ENS Driven = True`. vmnic0 (management) and vmnic3 (vMotion, separate VDS) are untouched. Exit maintenance mode and move on to the next host.

![Host check: ENS switch with 2 lcores, NSX uplinks on the nvmxnet3_ens driver](/images/edp-perf/cli-02-host-ens-verified.webp)

While the rollout goes host by host, the cluster still points to the old profile and NSX marks the converted hosts as *Mismatch*. This is expected and clears at the last step.

![NSX Hosts view during the rollout, one host showing Mismatch](/images/edp-perf/gui-09-mismatch-during-rollout.webp)

**7. Attach the profile to the cluster.** When every host is on Performance, select the cluster, **Configure NSX**, pick the Performance profile (`edp-tnp-ens`), Save. The hosts already match it, so there is nothing to push and the cluster goes to *Prepared* with the new profile.

![edp-cluster on profile edp-tnp-ens, three hosts up with NSX Configuration Success](/images/edp-perf/gui-07-cluster-edp-tnp-ens.webp)

### With the API

The UI wizard writes the policy *host transport node* object, and the API path works on that same object. Read it, change the mode, write it back, wait, then repeat for the second hop.

Every block in this section is entered in the same bash session, on a machine that reaches the NSX Manager and vCenter over HTTPS and has `curl`, `jq` and `govc` installed.

Set up the session once. The snippet prompts for the NSX Manager and its credentials and keeps them only in shell variables:

```bash
read -rp  "NSX Manager FQDN or IP: " NSX
read -rp  "NSX user [admin]: " NSX_USER; NSX_USER=${NSX_USER:-admin}
read -rsp "NSX password: " NSX_PASS; echo
EP=/policy/api/v1/infra/sites/default/enforcement-points/default
nsx() { curl -sk -u "$NSX_USER:$NSX_PASS" -H 'Content-Type: application/json' "$@"; }
nsx "https://$NSX$EP/host-transport-nodes" \
  | jq -r '.results[] | [.display_name, .host_switch_spec.host_switches[0].host_switch_mode] | @tsv'
```

- `read -rp` shows a prompt and stores the answer in a variable. The extra `-s` hides the password while it is typed.
- `EP` is the policy path of the default enforcement point, shared by every call below.
- `nsx` is a shell function around `curl`: `-s` hides the progress output, `-k` skips the check of the NSX certificate, `-u` sends the user and password.
- `jq -r` prints plain text instead of JSON strings, and `@tsv` formats each result as one tab-separated line.

Pick the host and look up its transport node:

```bash
read -rp "Host to change (name as listed above): " HOST
TN=$(nsx "https://$NSX$EP/host-transport-nodes" | jq -r --arg h "$HOST" '.results[] | select(.display_name==$h) | .id')
echo "transport node: $TN"
```

`--arg h "$HOST"` passes the shell variable to `jq` as `$h`.

Maintenance mode is handled by vCenter. `govc` does not prompt on its own, so its variables are read from prompts as well:

```bash
read -rp  "vCenter FQDN or IP: " VC
read -rp  "vCenter user [administrator@vsphere.local]: " VC_USER; VC_USER=${VC_USER:-administrator@vsphere.local}
read -rsp "vCenter password: " VC_PASS; echo
export GOVC_URL="https://$VC" GOVC_USERNAME="$VC_USER" GOVC_PASSWORD="$VC_PASS" GOVC_INSECURE=1
```

`GOVC_URL`, `GOVC_USERNAME` and `GOVC_PASSWORD` tell `govc` where and how to log in. `GOVC_INSECURE=1` skips the check of the vCenter certificate.

Empty the host and put it in maintenance mode before the first hop (with DRS fully automated, `govc` waits while DRS moves the VMs off):

```bash
govc host.maintenance.enter "$HOST"
```

Hop 1, `ENS_INTERRUPT`. Keep the whole object, change only the mode, PUT it back (the `_revision` you read has to go back with it):

```bash
nsx "https://$NSX$EP/host-transport-nodes/$TN" \
  | jq '.host_switch_spec.host_switches[].host_switch_mode = "ENS_INTERRUPT"
      | .host_switch_spec.host_switches[].cpu_config = []' > tn-hop1.json
nsx -X PUT "https://$NSX$EP/host-transport-nodes/$TN" -d @tn-hop1.json
```

`-X PUT` sets the HTTP method and `-d @tn-hop1.json` sends the file as the request body.

Wait until the node is realized:

```bash
nsx "https://$NSX$EP/host-transport-nodes/$TN/state" \
  | jq -r '.state, .node_deployment_state.state'      # success / success
```

Hop 2, `ENS` with its cores. The snippet asks for the NUMA node and the number of lcores, then reads the node again because the revision has changed:

```bash
read -rp "NUMA node index [0]: " NUMA; NUMA=${NUMA:-0}
read -rp "lcores per NUMA node [2]: " LCORES; LCORES=${LCORES:-2}
nsx "https://$NSX$EP/host-transport-nodes/$TN" \
  | jq --argjson n "$NUMA" --argjson l "$LCORES" \
       '.host_switch_spec.host_switches[].host_switch_mode = "ENS"
      | .host_switch_spec.host_switches[].cpu_config = [{"numa_node_index":$n,"num_lcores":$l}]' > tn-hop2.json
nsx -X PUT "https://$NSX$EP/host-transport-nodes/$TN" -d @tn-hop2.json
```

`--argjson` passes the value to `jq` as a JSON number, where `--arg` would pass a string.

Wait for the second hop the same way, then take the host out of maintenance mode and move on to the next one:

```bash
nsx "https://$NSX$EP/host-transport-nodes/$TN/state" \
  | jq -r '.state, .node_deployment_state.state'      # success / success
govc host.maintenance.exit "$HOST"
```

When all hosts are done, attach the profile to the cluster by updating its transport node collection:

```bash
nsx "https://$NSX/policy/api/v1/infra/host-transport-node-profiles" | jq -r '.results[] | [.id, .host_switch_spec.host_switches[0].host_switch_mode] | @tsv'
nsx "https://$NSX$EP/transport-node-collections" | jq -r '.results[] | [.id, .compute_collection_id] | @tsv'
read -rp "Transport node collection id of the cluster: " TNC
read -rp "Profile id to attach: " TNP
nsx "https://$NSX$EP/transport-node-collections/$TNC" \
  | jq --arg p "/infra/host-transport-node-profiles/$TNP" '.transport_node_profile_id = $p' > tnc.json
nsx -X PUT "https://$NSX$EP/transport-node-collections/$TNC" -d @tnc.json
nsx "https://$NSX$EP/transport-node-collections/$TNC/state" | jq -r .state   # SUCCESS
```

### The whole loop with a script

A small Python script runs the whole loop (evacuate, maintenance mode, both hops, wait, exit, next host, attach the profile), using pyVmomi for vCenter and the NSX policy API: [edp_per_host.py](https://github.com/sorinplaton/nsx-edp-test-plan/blob/main/tools/edp_per_host.py) (`pip install pyvmomi requests`). Run with no arguments, it asks for everything. It first asks for the vCenter and NSX addresses, user names and passwords (typed hidden, never saved). It then asks for the cluster, the target mode, the lcores for Performance and the profile to attach, picked from lists it reads from the environment. It checks the vCenter vMotion setting, shows the plan, and only starts after you type `YES`. It can pause before each host, and `--dry-run` stops after the plan.

It runs from the `tools` directory of the repository, on any machine with Python 3 that reaches vCenter and the NSX Manager:

```bash
pip install pyvmomi requests
./edp_per_host.py              # asks for everything it needs
./edp_per_host.py --dry-run    # same questions, shows the plan, changes nothing
```

Every answer can also be given up front as an option (`--vcenter`, `--vc-user`, `--nsx`, `--nsx-user`, `--cluster`, `--mode`, `--numa`, `--lcores`, `--tnp`, `--hosts`). Passwords are still asked, or read from the `VC_PASS` and `NSX_PASS` environment variables when they are set.

![Interactive start of edp_per_host.py: prompts, cluster and mode choices, then the per-host plan](/images/edp-perf/cli-07-script-prompts.webp)

The script works out the hops by itself and skips hosts that are already in the target mode. If DRS is not fully automated, it waits for you to move the VMs off each host. A run looks like this:

![Script output for enabling: one host skipped, two converted, profile attached, cluster SUCCESS](/images/edp-perf/cli-03-api-install.webp)

## How to transition between modes

The enable steps above take each host from Standard to Performance in two hops. This part explains why NSX needs the middle hop, gives the rules for any change of mode, and walks through the way back to Standard.

### Why a direct switch fails

In the Transport Node Profile the mode is a single dropdown. Change it from Standard to Performance and NSX 4.2.4 refuses, telling you to delete the host switch. On a live cluster that would take the overlay away from every VM.

Gabe Rosas describes a far less disruptive method for EDP Standard on [vcfcore.tech](https://vcfcore.tech/2025/11/25/how-to-enable-edp-standard-with-zero-impact/): change one host at a time while it sits in maintenance mode, and attach the new profile to the cluster only at the end. With one extra hop the same method reaches Performance, and it works for the way back too.

### The rules in short

- A direct `STANDARD` ⇄ `ENS` change is rejected with error 9544, both at cluster level and per host.
- Going through the middle mode is accepted: `STANDARD` → `ENS_INTERRUPT` → `ENS`, one host at a time, about 10 seconds per hop. Removal runs the same hops in reverse.
- With the host in maintenance mode, the datapath change does not reach the workloads. They only see the vMotion that empties each host.
- Once every host is converted, attach the matching Transport Node Profile to the cluster. NSX has nothing left to change and goes straight to `SUCCESS`.

![The three host switch modes and which transitions NSX accepts or rejects](/images/edp-perf/fig-01-mode-transitions.svg)

The same rules hold for any change of mode, Standard ⇄ EDP Standard ⇄ EDP Performance. The per-host loop is the one used for enabling, and the script accepts any target mode. The next section uses the way back from Performance to Standard as the example.

### Back to Standard

On each host the hops run the other way, `ENS` → `ENS_INTERRUPT` → `STANDARD`. Skipping the middle step and going straight from `ENS` to `STANDARD` hits the same error 9544.

From the UI (esx-edp-02), run Configure NSX on the host, Edit the host switch, Advanced Configuration. From Performance, the list offers only EDP Standard and Performance.

![Mode dropdown from Performance: only the two Enhanced Datapath modes offered](/images/edp-perf/gui-08-modes-from-performance.webp)

Pick **Enhanced Datapath – Standard**, Finish. Run Configure NSX again and pick **Standard**, Finish. The ENS switch is gone and the uplinks are back on the regular driver:

![After removal: no ENS switch, every vmnic back on nvmxnet3](/images/edp-perf/cli-04-host-standard-verified.webp)

From the API, send the same two PUTs with `ENS_INTERRUPT` and then `STANDARD`, `cpu_config` back to `[]`. Or run the script again and pick **Standard** as the target mode:

![Script output for the removal: two hosts converted to STANDARD, one skipped](/images/edp-perf/cli-05-api-remove.webp)

The last step is at cluster level. Select the cluster, Configure NSX, choose the Standard profile, Save.

![NSX Installation dialog on the cluster with Transport Node Profile edp-tnp selected](/images/edp-perf/gui-10-cluster-apply-edp-tnp.webp)

![edp-cluster back on profile edp-tnp, every host at NSX Configuration Success](/images/edp-perf/gui-11-cluster-back-to-standard.webp)

One host showed *Degraded* right after the removal, with NSX reporting `uplink2` down while ESX reported both links up. That was a cached pNIC status left over from the driver swap. Asking for the real-time status (`GET /api/v1/transport-nodes/<id>/status?source=realtime` on the NSX Manager, `<id>` being the transport node ID of the host) came back `UP`, and the UI caught up a moment later. Check the real-time status before opening a ticket.

## Things to keep in mind

Clone the Transport Node Profile instead of editing the one attached to the cluster, because a change to the attached profile hits every host at once. Attach the clone only once every host already matches it. Until then, *Mismatch* on the converted hosts is normal, and so is a stale *Degraded* right after the driver changes.

In Performance mode, `cpu_config` takes logical cores away from VMs on every NUMA node in the list, so size it against the expected traffic. Measure what EDP Performance brings on the hardware and drivers it will run on. The [nsx-edp-test-plan](https://github.com/sorinplaton/nsx-edp-test-plan) repository on GitHub holds a before/after test plan for this, along with scripts that take the host captures, run iperf3 and sockperf, and compare the results.

The per-host, maintenance-mode method comes from Gabe Rosas' [How to Enable EDP Standard with Zero Impact in VCF 5.2](https://vcfcore.tech/2025/11/25/how-to-enable-edp-standard-with-zero-impact/) and the [enable_uens.py follow-up](https://vcfcore.tech/2026/02/25/using-enable_uens-py-for-edp-transitions-in-vcf-5-2/), which cover EDP Standard. This guide adds the second hop to Performance and the way back.
