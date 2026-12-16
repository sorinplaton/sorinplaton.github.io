---
title: "VCF Agentic AI Hub: install, Claude over MCP, the portal on Claude and six troubleshooting cases"
draft: true
date: 2026-12-15
description: "The VCF Agentic AI Hub fling puts MCP servers for NSX and other VCF components behind one gateway, with Keycloak sign-in and a role check on every tool call. This post installs it next to a nested VCF 9.1 lab, connects Claude Code to it as an external MCP client, and runs six troubleshooting cases through that connection: a distributed firewall that enforces nothing, BGP alarms, Edge capacity, NSX upgrade readiness, a fault in an Istio mesh and VKS clusters that send no metrics. It then sets Claude as the LLM provider of the hub's own portal, through a small relay, and asks the portal assistants the same questions."
summary: "The VCF Agentic AI Hub fling installed on a physical host in 52 minutes, with two installer issues to work around. Claude Code connects over MCP with a read-only role, then works through six cases. The hub's runbooks found ports with no firewall filter while NSX Manager reported the policies as realized. Its limits: a federated Tier-0 is invisible to the Tier-0 tools, CLI over SSH is blocked, there are no Kubernetes tools, and the runbooks need an NSX account allowed to install them. The portal's assistants also run on Claude once a relay adds what the hub's OpenAI-style calls leave out, and they reach the same verdicts in a fixed report format."
tags: ["VCF 9.1", "NSX", "AI", "MCP", "Claude", "Agentic AI Hub", "Troubleshooting", "VKS", "Istio", "Field notes"]
categories: ["Field notes"]
showToc: true
tocOpen: false
images: ["/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-dfw.webp"]
params:
  seoDescription: "VCF Agentic AI Hub fling: install, Claude Code connected over MCP, and six NSX and VKS troubleshooting cases with what the hub found and missed."
---

The VCF Agentic AI Hub is a fling, a free and unsupported preview. It puts MCP servers for NSX, VCF Operations for Networks and Logs, vSAN, a Python sandbox and a script assistant behind one gateway, with Keycloak for sign-in and a role check on every tool call. It also ships its own assistants, which need an LLM provider configured on the appliance.

This post has four parts. The first installs the fling next to a nested VCF 9.1 lab. The second connects Claude Code to it as an external MCP client: Claude does the reasoning, and the hub supplies the tools, the NSX credentials and the access control. The third runs six troubleshooting cases through that connection, four from the vendor's list and two from the lab's VKS clusters. The fourth sets Claude as the LLM provider of the hub's own portal, through a small relay, and asks its assistants the same questions. The post ends with what the hub is good for and where it stops.

## Installing the Agentic AI Hub fling

The fling ships as one 17 GB zip. Inside are the installer for each platform, the runtime CLI (`vmsp`), the VCF services runtime OVA, and the VCF-AI component bundle. The installer deploys a single-node Kubernetes appliance on an existing vCenter, using a temporary bootstrap VM that it deletes at the end, then installs the component on top of it: Keycloak, the Envoy AI gateway, the MCP servers for NSX, VCF Operations for Networks and Logs, a Python sandbox, the script assistant and the built-in assistants.

### Where it runs in the lab

The installer warns against nested ESXi. The appliance runs etcd, and a nested host adds a second hypervisor under every write and every vCPU. The lab therefore deploys the appliance through the outer vCenter onto the physical Dell R740, outside the Holodeck domains. This placement also keeps the appliance running when the nested lab is shut down.

| Requirement | Fling | Lab value |
|---|---|---|
| Compute | 20 vCPU, 40 GiB, reserved by the installer | R740 (10.0.6.5), cluster Dell-Cluster |
| Storage | 426 GiB thin (small size), write latency under 10 ms | DS-NAS (NFS), 1.0 ms peak write latency |
| Addresses | Exactly 3 pool addresses and 1 platform VIP, static | 10.0.6.60, .61, .62 and VIP 10.0.6.63 (/22) |
| DNS | Platform FQDN resolving to the VIP | `vcf-ai.site-a.vcf.lab` → 10.0.6.63 |
| Gateway, DNS, NTP | Reachable from the appliance network | Holorouter 10.0.6.33 for all three |
| vCenter | Addressed by a name in its certificate | vCenter 8.0.3, `vcsa8.corp.local` |
| Installer host | Two-way connectivity with the appliance | Ubuntu jumphost on the same /22 |

The holorouter is the appliance's default gateway on purpose. The NSX Managers the MCP server has to query live in 10.1.1.0/24 behind the holorouter, and the upstream lab router has no route to that range. With the holorouter as gateway, the appliance reaches NSX the same way the jumphost does, with no extra static routes.

### Before the run

Two things have to exist before the installer starts. The first is the DNS record. The lab's DNS is Technitium on the holorouter, reached on its lab-side address 10.1.1.1, so one API call adds it:

```bash
curl -s "http://10.1.1.1:5380/api/zones/records/add?token=$T\
&domain=vcf-ai.site-a.vcf.lab&zone=site-a.vcf.lab&type=A&ipAddress=10.0.6.63"
```

The second is the configuration. The installer reads any `vcf-ai-config-*.env` file in its working directory, so a file next to the binary replaces a long list of flags:

```bash
VSPHERE_SERVER="vcsa8.corp.local"
VSPHERE_USERNAME="administrator@vsphere.local"
VSPHERE_PASSWORD="********"
VSPHERE_DATACENTER="DC1"
VSPHERE_CLUSTER="Dell-Cluster"
VSPHERE_DATASTORE="DS-NAS"
VSPHERE_NETWORK="vlan 11"
IPPOOLS_ADDRESSES="10.0.6.60,10.0.6.61,10.0.6.62"
IPPOOLS_PREFIX="22"
IPPOOLS_GATEWAY="10.0.6.33"
NAMESERVERS="10.0.6.33"
NTP_SERVERS="10.0.6.33"
VCF_AI_PLATFORM_FQDN="vcf-ai.site-a.vcf.lab"
VCF_AI_PLATFORM_VIPS_IPV4="10.0.6.63"
BOOTSTRAP_PASSWORD="********"
APPLIANCE_ROOT_PASSWORD="********"
VMSP_BOOTSTRAP_TIMEOUT="4h"
```

The file holds the vCenter password in clear text. It stays at mode 600 and is deleted by hand once the install is done. `BOOTSTRAP_PASSWORD` is the first admin login for the portal. It needs at least 12 characters, with upper case, lower case, a digit and a special character.

> **Two things to watch.** `deploy --dry-run` does not stop at the checks: the log shows `Dry run: false` and the installer uploads the OVA and powers on the bootstrap VM. Any `deploy` is the real thing. Second, the run cannot be interrupted and resumed. If the installer process dies during bootstrap, the appliance VMs it created have to be deleted and the run started again. The uploaded template survives and is reused, which saves the 10 GB upload on the second attempt.

### Running the installer

```bash
./vcf-ai-installer-linux-amd64 deploy -v --work-dir ~/vcf-ai-fling/work
```

The preflight takes about ten seconds and checks what usually fails an hour later: DNS from the appliance's own nameserver, whether any of the four addresses already answers, the vCenter certificate name, datastore free space and write latency, and CPU headroom on the target host. In the lab it reported:

![Terminal capture of the installer preflight: DNS resolved through the appliance's nameserver, the four addresses free, datastore space and write latency within limits, and a warning on CPU headroom of the target host.](/images/vcf-agentic-ai-hub-claude-troubleshooting/term-preflight.webp)

The CPU warning uses the previous hour's peak and does not block the run. Before the run, the lab shut down the workload domain's Supervisor control plane and VKS cluster VMs, which brought the R740 down to about 50% while the appliance deployed. The installer accepted vCenter 8.0.3 as the target.

### What happens, and how long it takes

| Time | Phase | Step |
|---|---|---|
| 0:00 | Preflight | DNS, free addresses, vCenter objects, datastore and host checks |
| 0:00 | Runtime cluster | Clone the bootstrap VM from the template (6 vCPU, 24 GiB) at 10.0.6.60 |
| 0:07 | Runtime cluster | Bootstrap VM validates the configuration and deploys its infrastructure |
| 0:11 | Runtime cluster | Node VM created (20 vCPU, 40 GiB), cluster node ready |
| 0:18 | Runtime cluster | Core appliance services, in-cluster registry, control handed to the new cluster |
| 0:33 | Runtime cluster | Health checks pass, kubeconfig retrieved, CPU and memory reservations set |
| 0:33 | Component | RBAC applied, 6.5 GB bundle copied to the bootstrap VM (1 minute) |
| 0:35 | Component | Component staged (5 minutes) |
| 0:40 | Component | Component installed: 31 Helm releases (11 minutes) |
| 0:51 | Clean-up | Install task moved to the cluster, bootstrap VM deleted |

![Terminal capture of the deploy milestones taken from the installer log, from the preflight to the deletion of the bootstrap VM: 33 minutes for the runtime cluster, 17 for the component.](/images/vcf-agentic-ai-hub-claude-troubleshooting/term-timeline.webp)

The runtime cluster took 33 minutes and the component 17. Most of the wait is the hand-over from the bootstrap VM to the new cluster, and the log is expected to stay silent for about ten minutes during that step.

At the end, vCenter holds one appliance VM, `vcf-mgmt-…`, in a `vcf-ai-MMDD` folder and resource pool, plus the powered-off template. The work directory holds the cluster's `kubeconfig` and `vcf-ai-ca.crt`, the self-signed CA of the platform ingress.

![vSphere Client summary of the appliance VM on the R740: 20 vCPU, 40 GB of memory and a 100 GB thin OS disk on the DS-NAS datastore.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vc-vm-summary.webp)

### Checking the result

```bash
export KUBECONFIG=~/vcf-ai-fling/work/kubeconfig
kubectl get hr,pods -n vcf-ai
./vcf-ai-installer-linux-amd64 doctor
```

`doctor` is read-only. With vCenter credentials in the environment it also reports datastore latency, CPU ready on the appliance VM and a leftover bootstrap VM, which are the usual causes of restart storms on a single-node cluster.

The portal answers on `https://vcf-ai.site-a.vcf.lab` only. Browsing to the VIP's IP address fails because the platform ingress routes on hostname.

The run ended at 0:52 with `Deployment completed successfully`. The cluster reports one Ready node, 31 Helm releases ready and 25 pods running, with six MCP servers registered: NSX, Operations for Networks, Logs, vSAN, the Python sandbox and the script assistant. Pods request 67% of the node's CPU and 56% of its memory.

`doctor` found nothing critical. It raised two warnings: one pod with no CPU or memory requests, and less than 20% CPU headroom on the R740.

![Terminal capture of the doctor report after the install: no critical finding and two warnings, one pod without resource requests and low CPU headroom on the host.](/images/vcf-agentic-ai-hub-claude-troubleshooting/term-doctor.webp)

The clean-up step logged one error: it could not remove the bootstrap VM's address from the cluster's IP exclude list, because the jumphost resolved names through a DNS server that does not know `vcf-ai.site-a.vcf.lab`. The deploy still succeeded. 10.0.6.60 stays reserved. An installer host that resolves the platform FQDN before the run avoids the error.

Last, the lab pins the appliance VM to the R740 with a DRS should-run rule, and deletes the configuration file.

The portal presents itself as VCF Assistant, and the bootstrap account is `admin`.

![Login page of the portal, titled VCF Assistant, with username and password fields.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-login.webp)

At the first login it asks for an LLM provider and MCP servers before its own assistants can answer.

![First page of VCF Assistant after login: the portal asks for an LLM provider and for MCP servers to be configured before its assistants can be used.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-home.webp)

## Connecting Claude to the hub

The hub offers two ways in. Its own portal runs built-in assistants, which need an LLM provider configured on the appliance. This part uses the second way, where an external MCP client such as Claude Code talks straight to the MCP servers through the hub's gateway and needs no LLM on the appliance. The portal, running on Claude, comes later in the post.

![Agents page of the portal with the four built-in agents: netops-assistant, nsx-query-agent, vcf-networking-assistant and vsan-agent.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-agents.webp)

### How the endpoint is built

Every MCP server in the bundle sits behind one Envoy AI gateway, published on the platform FQDN:

| Path | Purpose |
|---|---|
| `/mcp` | The MCP endpoint, streamable HTTP. All servers are merged into one tool list. |
| `/.well-known/oauth-protected-resource/mcp` | Tells the client which authorization server protects `/mcp` |
| `/.well-known/oauth-authorization-server/…` | Keycloak metadata for the `vcf-ai` realm |

A client that calls `/mcp` without a token gets a 401 that points it to these discovery documents. It then registers itself with Keycloak, opens a browser for the login, and receives a token with the `mcp:tools` scope. The token carries the user's role, and a second component, `vcf-mcp-authz`, checks that role on every tool list and every tool call.

Tool names are prefixed with the server they come from, for example `nsx__get_bgp_config` or `netops__get_top_talkers`.

### Preparing the hub

Three things are set in the portal at `https://vcf-ai.site-a.vcf.lab` before any client connects.

**Certificates.** The MCP servers verify the appliances they call. The lab CA and the NSX Manager certificates are uploaded on the Certificates page. Without them, an endpoint shows *TLS verification failed*.

![Settings, Certificates page of the portal, which holds the CA bundles the MCP servers trust.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-certs.webp)

**Endpoints.** Under Settings › AI Configurations › MCP Servers, each server gets one or more endpoints: a name, an address, a username and a password, and the CA bundle to trust. The lab registers both NSX Managers and marks the workload domain one as the default. Right after the install only the Python sandbox server is enabled, so each server the lab uses is switched on in the same list.

![Settings, AI Configurations right after the install: six MCP servers listed, only the Python sandbox enabled, and no LLM provider configured.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-mcp-servers.webp)

| Server | Endpoint | Account |
|---|---|---|
| NSX | `nsx-wld01-a.site-a.vcf.lab` (default) | NSX user with the Auditor role at first, `admin` once the runbooks are needed (case 2) |
| NSX | `nsx-mgmt-a.site-a.vcf.lab` | NSX user with the Auditor role |
| Operations for Networks | Not deployed in this lab, so the server stays disabled | |
| Logs | No endpoint configured in this lab | |

The Auditor account adds a second safety net on the NSX side. Whatever the hub allows, NSX itself refuses changes from that account. The price is the diagnostic runbooks: NSX has to install them before they run, and an Auditor cannot. An endpoint on `admin` leaves the hub's roles as the only guard, so the Claude user should keep the VCF Viewer role.

**A user for Claude.** Under Settings › User Management, the lab adds a local user `claude-ro` with the *VCF Viewer* role. The portal shows its temporary password once.

![Settings, User Management before claude-ro is added: only the bootstrap admin account, with the VCF Administrator role.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-users.webp)

### What each role can call

The hub ships two roles. Custom roles can be built in the portal by category and capability, with a preview of the tools they grant.

![Roles page of the portal with the two built-in roles, VCF Viewer and VCF Administrator, and the description the portal gives of each.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-roles.webp)

| Role | Allowed | Denied |
|---|---|---|
| VCF Viewer | read, search, script (Python in the hub's sandbox, where every nested tool call is checked against the same role), and the read-only diagnostic runbooks (BGP checks, connectivity checks, upgrade pre-checks) | write, delete, destructive, privileged |
| VCF Administrator | everything, including create, update and delete on NSX objects through `entity_crud` | only the tools blocked for every role (below) |

Some tools are blocked for every role, the administrator included: raw REST passthrough (`raw_api`, `debug_api`) and anything that runs CLI commands over SSH on edges or hosts. A tool with no mapping is denied by default. Each NSX call also carries the hub user in the `X-NSX-EUSER` header, so the NSX audit log shows who a request was made for.

### Adding the server to Claude Code

The appliance's ingress uses a self-signed CA, which the installer exported as `vcf-ai-ca.crt`. Claude Code trusts it through an environment variable, so TLS verification stays on:

```bash
export NODE_EXTRA_CA_CERTS=~/vcf-ai-fling/work/vcf-ai-ca.crt
claude mcp add --transport http vcf-ai https://vcf-ai.site-a.vcf.lab/mcp
```

Inside Claude Code, `/mcp` lists the server as needing authentication. Choosing *Authenticate* opens the Keycloak login in a browser; after signing in as `claude-ro` and changing the temporary password, the browser returns to Claude Code and the tools load.

![Claude Code after the login: /mcp reports the vcf-ai server as connected, and the first tool call lists the two NSX endpoints as healthy.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-endpoints.webp)

The login needs a browser on the same machine as Claude Code, because the token comes back on a localhost callback. On the lab's jumphost, the login runs from the desktop session over RDP. A plain SSH shell is not enough.

### Claude Desktop

Claude Desktop reaches the same endpoint through the `mcp-remote` bridge. The entry in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "vcf-ai": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://vcf-ai.site-a.vcf.lab/mcp"],
      "env": { "NODE_EXTRA_CA_CERTS": "/path/to/vcf-ai-ca.crt" }
    }
  }
}
```

The first start opens the same Keycloak login.

### Giving Claude the context the portal assistants have

An external client receives only the tools. The built-in assistants also carry investigation plans, domain prompts and guardrails, and those stay inside the hub. A short `CLAUDE.md` in the working directory closes most of that gap:

```text
# VCF lab: NSX investigations through the vcf-ai MCP server
- NSX Managers: nsx-wld01-a (workload domain, default), nsx-mgmt-a (management).
- Tier-0 fed-t0 (AS 65110) peers over BGP with the upstream router 10.1.6.1, AS 65000.
- Start broad (cluster status, transport nodes, alarms), then narrow down.
- Prefer the diagnostic runbooks (nsx__invoke_bgp_*, nsx__run_vm_connectivity_check)
  over reading raw config when the question is "why".
- Quote the tool and the object id behind every finding.
- Read-only session: propose changes, never attempt them.
```

### If the connection fails

| Symptom | Cause and fix |
|---|---|
| Certificate error when Claude Code connects | `NODE_EXTRA_CA_CERTS` was not set in the shell that started Claude Code. Exporting it and starting Claude Code again fixes it. |
| The portal or `/mcp` does not answer on the IP | The platform ingress routes on hostname. Only `https://vcf-ai.site-a.vcf.lab` works, and the client has to resolve it. |
| The login never comes back to Claude Code | The token returns on a localhost callback. The login has to run from a desktop session on the same machine. An SSH shell cannot receive the callback. |
| An endpoint shows *TLS verification failed* in the portal | The MCP server does not trust NSX Manager. The lab CA and the NSX certificates have to be uploaded on the Certificates page. |
| No NSX tools in the list | Right after the install only the Python sandbox server is enabled. The NSX server is switched on under AI Configurations › MCP Servers. |
| A change is refused | Expected with `claude-ro`: VCF Viewer denies write, delete, destructive and privileged tools, and an endpoint on an Auditor account also refuses changes on the NSX side. |

### First check

The first tool call after the sign-in, `list_endpoints`, goes through the whole chain, from Claude Code through the gateway, Keycloak, the role check and the NSX MCP server to both NSX Managers. It returns the two endpoints as HEALTHY on NSX 9.1.2. Both are reached over REST only, because SSH is not configured on them.

The next part puts six troubleshooting questions to this connection.

## Troubleshooting with Claude through the hub

The Broadcom post that introduces the hub lists network cases: a connection that fails between two applications, a flapping BGP peer, Edge capacity, NSX upgrade readiness and flow analysis. This part runs the first four against the lab from Claude Code, connected to the hub's MCP endpoint, and adds two cases from the lab's VKS clusters. Flow analysis is left out because it needs VCF Operations for Networks, which this lab does not run. The portal assistants get the same questions in the next part, once Claude is set as their LLM provider.

### Bringing the hub back

The appliance was powered off before this session. Powering the VM on in vCenter is enough: every pod of the hub is ready about three minutes after power-on. Nothing has to be reinstalled, and the NSX endpoints, the CA bundle and the user accounts are kept.

Claude Code reconnects the way the previous part describes, as long as the CA variable is exported in the shell that starts it, for example from `~/.bashrc`.

### What Claude gets

Once signed in, Claude sees the NSX, Log Insight and Python sandbox tool sets. At the start of the session both NSX endpoints use the read-only `audit` account.

> Two tool limits showed up in the first minutes. `list_vms` calls a vCenter path on NSX Manager and returns 404; `search` with `resource_type:VirtualMachine` gives the same inventory. The connectivity check cannot resolve a VM that has no NSX-managed IP address; passing the source and destination IP works.

### Case 1: a connection that fails between two applications

The test flow goes from the Argo CD server pod (`172.31.0.2`, VPC `vpc-argocd-gitops`) to one podinfo pod (`172.31.0.34`, VPC `vpc-podinfo-demo-9r65t`) on TCP 9898. The connectivity check picks traceflow on its own, resolves both pods to their VPC subnet ports and returns the whole path in one answer.

![Claude Code, baseline trace: the packet leaves the first VPC, crosses the Default Transit Gateway and is delivered in the second VPC, all on esx-05a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-trace-baseline.webp)

The fault is then staged with the NSX admin account, outside the hub: a policy named `maintenance-freeze` in the podinfo VPC, with one rule that drops exactly this flow.

```text
PATCH /policy/api/v1/orgs/default/projects/<project>/vpcs/vpc-podinfo-demo-9r65t/security-policies/maintenance-freeze
{
  "category": "Application", "sequence_number": 50,
  "rules": [{
    "id": "freeze-9898", "action": "DROP", "direction": "IN_OUT", "logged": true,
    "source_groups": ["172.31.0.2"], "destination_groups": ["172.31.0.34"],
    "service_entries": [{"resource_type": "L4PortSetServiceEntry", "l4_protocol": "TCP", "destination_ports": ["9898"]}]
  }]
}
```

NSX reports the policy as realized, yet the same trace still ends in Delivered, with no firewall step anywhere on the path.

![Claude Code, the same trace after the drop rule: the rule is realized, the packet is still delivered, and every rule of the VPC shows zero hits.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-trace-after.webp)

The staged fault turned into a real one: the distributed firewall is not enforcing anything in this VPC. Every rule of the VPC shows zero hits, including the two policies that were already there. The firewall is enabled globally and for the project, the exclusion list is empty, and the NSX licence is in evaluation mode until December 27, 2026.

The answer came later, once the endpoint account could run runbooks (case 2 explains the change). The hub ships host-side runbooks next to the Edge ones, and `DfwRuleInspectDynamic` is built for this question: given a port and a rule ID, it looks for the rule in the firewall filter of that port on the ESX host.

![Claude Code, the rule inspection runbook reports that no firewall filter exists on the port, followed by the firewall status read on the host: disabled.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-dfw.webp)

The runbook never gets to the rule: the podinfo port has no firewall filter at all, and neither does the port of a VKS node on another host. A second runbook, `VifPortDiagnosticsDynamic`, confirms the port itself is healthy: unblocked, connected, on the right segment.

The last step is outside the hub's reach, since CLI over SSH is blocked for every role. On the host, `nsxcli -c "get firewall status"` answers `firewall: disabled`, and the NSX log repeats one line every ten seconds: `dfw: No valid DFW license or cluster is disabled. Operation discarded`. NSX Manager holds a single licence entry, *Evaluation Mode*, and no firewall licence. The hosts therefore throw away every firewall rule they are sent, while NSX Manager keeps reporting the policies as realized.

> NSX Manager gave no sign of trouble: the policy realization state was a success and no firewall alarm was open. The only hints were the zero hit counts and a trace with no firewall step, and the host runbook confirmed them. A realized policy with zero hits on every rule of a scope is worth one `DfwRuleInspectDynamic` run before anything else.

The lab has no firewall licence to add, so the case stops at the diagnosis. The staged policy is deleted, and the two podinfo policies stay in NSX as configuration that no host applies.

The NSX Manager UI tells the same story as its API. With VPC objects shown, the Distributed Firewall page of the project lists the Argo CD and podinfo policies with a green Success status, and the Licenses page holds the single Evaluation Mode entry.

![NSX Manager, Distributed Firewall page of project holo-east with VPC objects shown: the argocd and podinfo policies all in status Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-dfw-policies.webp)

![NSX Manager, Licenses page with a single entry, Evaluation Mode, valid until December 27, 2026.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-licences.webp)

### Case 2: BGP peers down

The alarm query run during case 1 returned more than the firewall question asked for. Three Edge nodes of the workload domain are powered off, their management and control channels are down, and the BGP and routing alarms on two of them are two days old.

![Claude Code, open alarms on nsx-wld01-a grouped by event type: Edge VMs stopped, management and control channels down, BGP and routing down, memory at 80% on the VNA nodes, load balancer pool and virtual server down.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-alarms.webp)

`get_bgp_alarm_context` is the right first call. It parses the six alarms into the fields an investigation needs: Tier-0 `fed-t0`, locale service `site-a-wld01`, Edge node `edge-wld01-02a`, and four neighbors, the upstream router at `10.1.6.1` and three inter-SR peers in `169.254.32.0/24`. `get_edge_status` then explains the alarms in one line: no heartbeat from the Edge, management connection down. The Tier-0 is the federated one, and the lab's start procedure leaves the federation Edges powered off. The sessions are down because their Edges are.

![Claude Code, BGP case: the alarm context and the Edge status explain the alarms, three other calls fail for two different reasons, and the state after power-on shows the sessions up.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-bgp.webp)

The two Edges are powered on in vCenter. Within five minutes both report management and control connections up and every session is Established: each Edge peers with `10.1.6.1` (AS 65000) from local AS 65110 and receives 33 prefixes, and the inter-SR sessions are up as well. Through the hub, `get_edge_status` shows `fed-t0` Active on both nodes, routing up, one BGP neighbor up and none down. The six alarms were still open after the sessions recovered, so the alarm list alone is not proof of a current fault.

> Two limits shaped this case. The Tier-0 tools (`list_tier0_gateways`, `list_locale_services`, `get_tier0_bgp_neighbors_status`) only read `/infra`, so a federated Tier-0 under `/global-infra` is invisible to them; the per-neighbor state above was read from the NSX API directly. And the diagnostic runbooks (`invoke_bgp_*`) have to be installed on NSX Manager before they run, which the Auditor account behind the endpoint is refused with HTTP 403. With an Auditor endpoint, the connectivity probe, the route check and the FRR log search are out of reach.

The lab chose the runbooks. The workload domain endpoint is switched from `audit` to `admin` in the portal, the management domain endpoint stays on `audit`, and the three runbooks are run again on `edge-wld01-02a`.

![Claude Code, results of the three BGP runbooks for neighbor 10.1.6.1, returned as runbook artifacts: connectivity probe, route check and FRR log search.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-bgp-runbooks.webp)

| Runbook | What it returned |
|---|---|
| Connectivity probe | Ping from the Tier-0 service router to 10.1.6.1: 5 of 5, 2.7 ms average, and 5 of 5 again with the Don't-Fragment bit set |
| Route check | Session Established, no flap, no missed keepalive, 33 prefixes accepted including the default route, 3 advertised (`10.1.240.0/28`, `172.30.10.0/24`, `172.30.11.0/24`) |
| FRR logs | Two timestamps: a *Cease/Administratively Shutdown* notification sent on December 13 when the Edge was shut down, and on December 15 an OPEN exchange that reaches Established in 30 ms |

The FRR log gives the reason the alarms lack: the local side closed the session when the Edge was shut down.

Three details matter before relying on the runbooks. The gateway UUID taken from an alarm belongs to one Edge: on the other node the same UUID returns *Could not resolve VRF ID*, so each Edge needs its own service router UUID. An Edge runs one runbook at a time, and a second one sent too early comes back as `BUSY_REJECTED` and has to be invoked again. And the `lines` option of the FRR log tool is rejected by the runbook; leaving it out works.

In the NSX Manager UI, filtering the alarm list on the BGP event types shows the `fed-t0` alarms as Resolved once NSX has caught up with the sessions. The Tier-0 list carries the Global badge that explains why the hub's Tier-0 tools could not see the gateway.

![NSX Manager, alarms filtered on BGP Down and RTEP BGP Down: the fed-t0 alarms are Resolved.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-alarms-bgp.webp)

![NSX Manager, Tier-0 Gateways list with one gateway, fed-t0, marked Global, Active Active.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-tier0.webp)

### Case 3: Edge capacity

The workload domain routes its VPCs through two Virtual Network Appliance nodes, and both carry an open alarm for memory at 80%. `get_edge_utilization` answers the sizing question behind that alarm. It runs the `EdgeCapacity` runbook on each node, takes two snapshots sixty seconds apart, and returns datapath CPU, service CPU, memory pools and a per-gateway breakdown. The call is asynchronous: the first answer says the analysis has started, and the same call repeated about a minute later, with the IDs it returned, gives the result.

![Claude Code, capacity analysis of the two VNA nodes with datapath CPU, service CPU and memory figures, followed by the upgrade readiness checks of case 4.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-capacity.webp)

| Node | Datapath CPU | Service CPU | Service memory | Highest memory pool |
|---|---|---|---|---|
| vna-wld01-01a (standby) | 0.05% | 37.9% | 80.9% | heap 82.8% |
| vna-wld01-02a (active) | 0.58% | 15.4% | 81.7% | heap 82.8% |

The verdict is no resize. The datapath is idle against thresholds of 80% and 95%, the busiest gateway forwards 110 packets per second, and no datapath CPU or memory pool alarm was raised in the last 24 hours. Memory is the figure to watch: service memory sits just above the 80% alarm line on both Medium nodes and the heap pool is about two points under its 85% threshold. With the datapath idle, the alarm does not point to load.

The UI view of the same cluster is a single line, two nodes up, with none of the per-gateway detail the runbook returns.

![NSX Manager, Virtual Network Appliance Clusters page: vna-cluster-wld01-a with 2 nodes, 2 Up, status Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c3-nsx-vna-cluster.webp)

### Case 4: NSX upgrade readiness

The workload domain NSX was upgraded to 9.1.2 two days before, so this case reads as a post-upgrade review. `get_upgrade_history` shows 9.1.0 to 9.1.1 in October, then 9.1.1 to 9.1.2, both successful. `get_backup_status` reports a valid backup from the same day. `upgrade_path` returns no path from 9.1.2.

`check_upgrade_readiness_conditions` runs a list of known-issue detections in one call and returns three findings:

| Finding | What it is in this lab |
|---|---|
| Enhanced Datapath used without a valid licence (KB 427457) | The same licence gap as in case 1 |
| Unhealthy Edge transport nodes | The load balancer Edge is powered off, and the two federation Edges report degraded tunnels (6 up, 4 down) |
| Unhealthy transport nodes | Probably the same nodes, counted as transport nodes; the check does not name them |

The check returns the finding names and nothing else, so each one still has to be traced to its object with the other tools. The full pre-check job (`invoke_upgrade_precheck`) was not run, because it starts a job on NSX Manager and no upgrade is planned.

The Upgrade page of NSX Manager agrees with the history the hub returned: status Complete at 9.1.2.

![NSX Manager, Upgrade page: NSX Appliances Complete, current version 9.1.2.0.25929667, every step of the upgrade summary green.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c4-nsx-upgrade.webp)

### Case 5: a service version disappears from an Istio mesh

The last two cases are not on Broadcom's list. They come from the VKS clusters of the workload domain. Two of them, `mesh-a` and `mesh-b`, share one VPC and form an Istio 1.30.0 mesh, multi-primary and multi-network. [What Istio actually does, shown on two VKS clusters](/posts/what-istio-does-two-vks-clusters/) explains the mesh, and [the step-by-step build](/posts/istio-mesh-vks-build-step-by-step/) has every manifest. Each cluster exposes an east-west gateway on port 15443 behind an NSX load balancer address, `10.200.200.33` for mesh-a and `10.200.200.34` for mesh-b. At baseline, ten calls to helloworld from a curl pod on mesh-a return HTTP 200, with answers from v1 (mesh-a) and v2 (mesh-b).

The first attempt to stage the fault was to disable the mesh-b virtual server through the NSX API as `admin`. NSX refused with error 289, because the object belongs to the Supervisor principal `wcp-cluster-user`. The lab left that protection alone and staged the fault inside mesh-b with `kubectl`. Seen from mesh-a, the symptom is quiet: twenty calls still return HTTP 200, but eight calls to `/hello` all answer v1, and two of the twenty take 7.6 to 7.8 seconds against 0.2 to 1.0 for the others.

`run_vm_connectivity_check` from the mesh-a node `10.17.17.67` to `10.200.200.34` on TCP 15443 runs a live trace on the mesh's own traffic. It captures five packets, follows the VPC route `10.200.200.34/32` to next hop `100.64.32.3` and ends with Delivered on the trunk port of `vna-wld01-02a`, on esx-05a. The result is the same as before the fault. The status reads `partial_path` because the hub cannot follow the packet inside the VNA.

![Claude Code, Istio case: the live trace is delivered to the VNA, NSX reports the virtual server and the pool as healthy, and kubectl shows the east-west gateway of mesh-b at zero replicas.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-istio.webp)

The load balancer objects look just as clean. The virtual server on 15443 is enabled with status SUCCESS, the pool reports SUCCESS with its member `10.17.17.35:31628` enabled, and no alarm is open on either. The pool's `active_monitor_paths` field is `null`, though: with no health monitor, NSX cannot tell that nothing listens behind the member.

With the network cleared up to the pool member, the search moves to mesh-b. `kubectl` shows the `istio-eastwestgateway` deployment at 0/0 with no endpoints, which is the fault staged at 17:44 EST. On mesh-a, the sidecar counts 14 failed connections to `10.200.200.34:15443` and still flags the endpoint as healthy, because the DestinationRule has no `outlierDetection`. The gateway is scaled back to one replica at 17:46, and at 17:48 twelve calls out of twelve return HTTP 200 with v1 and v2 mixed again.

> The hub has no Kubernetes or Istio tools, so it never sees the gateway. One connectivity check and two searches were still enough to place the fault behind the pool member. A pool without a health monitor reports SUCCESS whether or not the service behind it is up.

Both mesh clusters sit in one VPC, shown here in the NSX Manager UI with a healthy status throughout the test.

![NSX Manager, VPC list of project holo-east with vpc-podinfo-demo-9r65t expanded: private CIDR 10.17.17.0/24, 6 subnets, status Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c5-nsx-vpc-podinfo.webp)

### Case 6: VKS clusters send no metrics to the Supervisor

Nobody staged this fault. The symptom was noted on December 14: Telegraf in the VKS clusters times out posting to `10.1.8.136:10093`, and VCF Operations shows the clusters with zero metrics. The hub's list of open alarms holds the lead, a pair of alarms on `workload-metrics-loadbalancer_10093` in the VPC `vmware-system-supervisor-services-vpc`: `pool_status_down` and `virtual_server_status_down`, both reported by `vna-wld01-02a`.

Two searches fill in the picture. The VPC virtual server `10.1.8.136:10093` is enabled and DOWN, and its pool is DOWN with `members: null`. An empty pool means the Kubernetes Service has no ready pod behind it, so the next stop is the Supervisor. The same pair of alarms is open for `harbor-nginx_443`, where it is expected: Harbor is scaled to zero on purpose in this lab.

![Claude Code, VKS metrics case: two NSX alarms on the metrics load balancer, an empty pool, and on the Supervisor the metrics-aggregator pods failing on a missing Secret.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-vks.webp)

In the namespace `svc-metrics-aggregator-3qs7w`, the Service `workload-metrics-loadbalancer` is a LoadBalancer on `10.1.8.136` (10093:31358) with no endpoints, and the `metrics-aggregator` deployment is at 0/1. The namespace holds 340 pods in `ProviderFailed` and one Pending, with a new pod about every ten minutes. The events give the cause: `FailedMount` on the volume `metrics-endpoint-upstream-tls-config`, because the Secret `tls-8837e947-e480-4470-9dc9-63fd2ac0f861` is not found. That Secret exists in no namespace. The only ones present are `metrics-endpoint-downstream-server-cert` and `registry-creds`.

The fault is diagnosed and not fixed. Two points stay open. The first is which component is meant to create the upstream TLS Secret: the operator of the Supervisor service is a candidate, and that was not verified. The second is the cleanup of the 340 failed pods.

> This time NSX did raise the alarm. In this case the object named in the alarm, `workload-metrics-loadbalancer_10093`, matched the name of the Kubernetes Service followed by its port, and that was enough to find the Service on the Supervisor.

The two alarms are just as visible in the NSX Manager UI, filtered on the Load Balancer feature. The `harbor-nginx` pair next to them belongs to a registry that is scaled to zero on purpose.

![NSX Manager, alarms filtered on Load Balancer: Virtual Server Status Down and Pool Status Down for workload-metrics-loadbalancer and for harbor-nginx.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c6-nsx-alarms-lb.webp)

## The portal assistants, running on Claude

The cases above used Claude Code as an external client. The hub's own portal, VCF Assistant, runs four built-in assistants that carry investigation plans, runbook steps and a fixed report format. They need an LLM provider on the appliance. This part sets Claude as that provider and asks the portal the same questions.

### Provider types and what does not match

Settings › AI Configurations › LLM Providers offers three types: OpenAI-compatible, Gemini AI Studio and Vertex AI. Anthropic publishes an OpenAI-compatible endpoint, so the first type is the way in. Every assistant asks for the system model `gemini-3.8-flash`, and the provider maps that name to a model of its own.

Pointed straight at `https://api.anthropic.com`, the provider does not work. Three details of the hub's calls do not match what Anthropic accepts:

| What the hub sends | What Anthropic answers | Effect in the portal |
|---|---|---|
| A health probe, `GET /v1/models`, without the `anthropic-version` header | 400, *anthropic-version: header is required* | The provider is marked unhealthy and every chat is refused: *The LLM provider's configuration is invalid.* |
| A routing call with `response_format` of type `json_schema`, objects without `additionalProperties` | 400, *For 'object' type, 'additionalProperties' must be explicitly set to false* | The same message, after the first fix |
| A `temperature` of 0.1 or 0.01 from every agent | Claude 4.7 and later models reject a temperature below 1 on this endpoint | Avoided by mapping to `claude-sonnet-4-6` |

![Add Provider form in VCF Assistant: OpenAI-compatible type, base URL, API key and the mapping of gemini-3.8-flash to claude-sonnet-4-6.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-provider-form.webp)

### A relay on the jumphost

A small relay on the jumphost `ubuntu-jump` (10.0.6.27) fixes the first two points. Caddy listens on port 8443 with its internal CA, because the hub's AI gateway only speaks HTTPS to a provider. It hands each request to a short Python script, which adds the version header, sets `strict` and `additionalProperties: false` on the JSON schema, and forwards the call to Anthropic. The API key passes through and is neither logged nor stored.

```text
# Caddyfile
{
	auto_https disable_redirects
	default_sni 10.0.6.27
	fallback_sni 10.0.6.27
	admin off
}
# catch-all: the hub's gateway sends its own Host and SNI
:8443 {
	tls internal {
		on_demand
	}
	reverse_proxy http://claude-shim:8080 {
		flush_interval -1
	}
}
```

```python
# the two changes the shim makes, excerpt
hdrs["Host"] = "api.anthropic.com"
hdrs["anthropic-version"] = "2023-06-01"

rf = body.get("response_format")
if rf.get("type") == "json_schema":
    rf["json_schema"]["strict"] = True
    fix_schema(rf["json_schema"]["schema"])   # additionalProperties: false on every object
else:
    del body["response_format"]               # json_object and text are rejected
```

```bash
docker network create claude-relay-net
docker run -d --name claude-shim --restart unless-stopped --network claude-relay-net \
  -v "$PWD/shim.py:/shim.py:ro" python:3.12-slim python /shim.py
docker run -d --name claude-relay --restart unless-stopped --network claude-relay-net \
  -p 10.0.6.27:8443:8443 -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2
```

The site has to be a catch-all. A first version bound to `10.0.6.27:8443` answered the hub with an empty 200, because the gateway sends its own host name, and the portal reported *The LLM provider isn't responding.*

The provider then gets these values:

| Field | Value |
|---|---|
| Provider Type | OpenAI-compatible |
| Base URL | `https://10.0.6.27:8443`, without `/v1`, which the gateway adds |
| API Key | an Anthropic API key |
| Skip TLS certificate verification | checked, for the relay's internal CA |
| System model → provider model | `gemini-3.8-flash` → `claude-sonnet-4-6` |

A new provider starts disabled. Enabling it makes it the active one and disables the previous provider. On a port other than 443 the hub skips the health probe and shows a yellow banner, *health can't be checked automatically*. Chats are routed anyway.

![Provider details in VCF Assistant: base URL https://10.0.6.27:8443, enabled, with the yellow banner saying the health cannot be checked automatically.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-provider.webp)

> Anthropic describes its OpenAI-compatible endpoint as a way to test and compare models, and the relay is a lab workaround for a provider type the hub does not ship. The setup belongs in a lab and should stay off a production appliance.

### The same cases, asked in the portal

The first question, *List the NSX Manager endpoints and their health*, came back correct in 9 seconds. The relay log shows the shape of one portal turn: a routing call with a JSON schema, then the assistant's calls with its 15 tools.

![VCF Assistant answering with Claude: both NSX Manager endpoints healthy on NSX 9.1.2, after 9 seconds of thinking.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-endpoints.webp)

The cases were then asked in plain language, on the lab as it stood, with no fault staged. The assistants work in turns. They confirm which NSX Manager to use, announce a runbook with its duration and wait for a yes, and ask permission before each sensitive tool call.

| Case | Portal answer | Thinking time | Compared with Claude Code |
|---|---|---|---|
| 1. Firewall that enforces nothing | Traceflow delivered both ways with no firewall step. Concludes that the distributed firewall enforces nothing on esx-05a, and that the VPC policy would drop the flow if it did. Blames a realization failure and suggests restarting the host agent. | 5 min 34 s, then 3 min 4 s | Same symptom on the same host. The cause, no firewall licence on NSX, came from the host CLI and syslog, which the hub cannot reach. |
| 2. BGP alarm on fed-t0 | The alarm has cleared, no flap is recorded and the Edge is idle. States that it cannot read the sessions of a federated Tier-0 and asks for a Global Manager endpoint. | 2 min 14 s, then 2 min 1 s | Same blind spot. Claude Code reached *Established, 33 prefixes in* by reusing the gateway UUID from the alarm. |
| 3. Edge capacity | No resize and no scale-out. Service memory 81.7 % and 82.6 %, highest mempool 82.8 % against an 85 % threshold, no capacity alarm in 24 hours. | 2 min 9 s | Same figures, same verdict, laid out as tables per gateway. |
| 4. NSX upgrade readiness | The same three findings, plus the Federation upgrade order. Notes that the system already runs 9.1.2. No precheck job started. | 1 min 17 s | Same findings. The one extra item, an unverified manager count, comes from missing data in the tool's answer and points to no fault. |
| 5. Istio east-west gateway | From the mesh-a worker node, replaced overnight and now on `10.17.17.68`, the live trace captures five real packets, follows the VPC route `10.200.200.34/32` to next hop `100.64.32.3` and ends on the trunk port of `vna-wld01-02a`, on esx-05a. The virtual server on 15443 is found in the VPC, enabled and realized. Places any failure in the application layer. Also flags a missing VTEP for the node's port on esx-06a, which the lab has not checked. | 4 min, then 1 min 32 s | Same path and same partial result. With no fault staged, the gateway was healthy; in the Claude Code run the fault behind the pool member was found with `kubectl`. |
| 6. VKS metrics | Virtual server up but DOWN at runtime because its pool has no members. Points to the Supervisor side. | 45 s | Same finding. The missing Secret behind it needed `kubectl`. |

![VCF Assistant permission prompt before an NSX tool call: the tool, the endpoint, the operation list, and a choice between this once, this conversation and always.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-approval.webp)

![End of the Edge capacity report in VCF Assistant: no capacity alarm in 24 hours and no resize or scale-out needed for vna-wld01-01a and vna-wld01-02a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-capacity.webp)

![VCF Assistant, firewall case: the final verdict that the distributed firewall does not enforce the VPC rules on esx-05a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-dfw.webp)

![VCF Assistant upgrade readiness report for nsx-wld01-a, with the blockers listed by severity.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-upgrade.webp)

![VCF Assistant, Istio case: the reconciled verdict, with the path to the VNA intact, the virtual server for 10.200.200.34:15443 configured and realized, and a warning about a missing VTEP on esx-06a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-istio.webp)

![VCF Assistant, VKS metrics case: the load balancer virtual server on 10.1.8.136:10093 is DOWN because its pool has no members.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vks.webp)

With two NSX Managers configured, the datapath assistant waits for the word *confirm* and repeats its question until it gets it. The firewall case raised sixteen permission prompts across two turns, most of them for scripts in the Python sandbox; *For this conversation* cuts that down. Every NSX call approved in these runs was a `list` or a `get`.

> The portal adds structure: fixed plans, runbooks announced before they run and reports with an evidence table. It uses the same hub tools, with the same limits. When its user allows it, Claude Code can also leave the hub and run SSH or `kubectl`, which the portal has no way to do.

## What the hub is good for, and its limits

In these six cases the hub was quickest at turning NSX state into a located fault. One connectivity check returned a whole VPC path, and two load balancer alarms led to a missing Secret on the Supervisor. The runbooks saw more than the API objects did: the host-side inspection found ports with no firewall filter while NSX Manager reported the policies as realized. They only run when the NSX endpoint uses an account that may install them, which in this lab meant `admin` on the workload domain endpoint, with the hub's Viewer role as the only guard.

The Tier-0 tools do not read a federated Tier-0 under `/global-infra`, CLI over SSH is blocked for every role, and the hub has no Kubernetes or Istio tools, so cases 1, 5 and 6 each ended with a command run outside it. A clean NSX view was wrong twice, with realized policies that no host enforced and a pool with no health monitor, and six BGP alarms stayed open after every session was back to Established.

The portal on Claude reached the same verdicts as Claude Code on the cases it could see, in one to six minutes per turn, with a plan and a report format that an external client has to be given in a `CLAUDE.md`. Getting there took a relay, because the hub has no Anthropic provider type and its health probe and routing call do not match Anthropic's OpenAI-compatible endpoint.
