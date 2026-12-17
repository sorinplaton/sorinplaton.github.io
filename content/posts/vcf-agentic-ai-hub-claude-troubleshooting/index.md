---
title: "VCF Agentic AI Hub on Claude: install and AI troubleshooting"
draft: false
date: 2026-12-15
description: "The VCF Agentic AI Hub fling puts MCP servers for NSX, vSAN and other VCF components behind one gateway, with Keycloak sign-in and a role check on every tool call. This post installs it next to a nested VCF 9.1 lab and connects Claude both ways: Claude Code over MCP, and Claude as the portal's LLM provider through a small relay. The portal's assistants work five NSX and VKS cases (a BGP alarm on a federated Tier-0, Edge capacity, NSX upgrade readiness, an Istio east-west gateway, VKS clusters that send no metrics), the vSAN agent works three (cluster health, what fills the datastore, the vSAN network), and the NetOps assistant is described. One case runs from the CLI with Claude Code: a distributed firewall that enforces nothing."
summary: "The VCF Agentic AI Hub fling installed on a physical host in 52 minutes. Its portal runs on Claude once a relay adds what the hub's OpenAI-style calls leave out. The assistants answered five NSX and VKS cases, said what they could not see and stopped at the edge of NSX. The vSAN agent, given a read-only vCenter account, named every health warning and traced part of the datastore use to pod VMs left behind by a failing Supervisor deployment, while overstating how much. The NetOps assistant needs VCF Operations for Networks, which the lab does not run. The one CLI case, with Claude Code over MCP, went past the hub to the host shell and found why no firewall rule was enforced: no firewall licence."
tags: ["VCF 9.1", "NSX", "AI", "MCP", "Claude", "Agentic AI Hub", "Troubleshooting", "VKS", "Istio", "vSAN", "Field notes"]
categories: ["Field notes"]
showToc: true
tocOpen: false
images: ["/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-capacity.webp"]
params:
  seoDescription: "VCF Agentic AI Hub fling on Claude: install, NSX and VKS troubleshooting in the portal, vSAN agent setup and three vSAN cases, the NetOps assistant, and one CLI case with Claude Code over MCP."
---

The VCF Agentic AI Hub is a fling, a free and unsupported preview. It puts MCP servers for NSX, VCF Operations for Networks and Logs, vSAN, a Python sandbox and a script assistant behind one gateway, with Keycloak for sign-in and a role check on every tool call. Its portal adds four assistants of its own, which need an LLM provider configured on the appliance.

This post installs the fling next to a nested VCF 9.1 lab and connects Claude to it both ways: Claude Code as an MCP client, and Claude as the LLM provider of the hub's portal, through a small relay. The portal's assistants then work five NSX and VKS cases: a BGP alarm on a federated Tier-0, Edge capacity, NSX upgrade readiness, an Istio east-west gateway on VKS and VKS clusters that send no metrics. The vSAN agent is configured with a read-only vCenter account and asked about cluster health, what fills the datastore and the vSAN network. The NetOps assistant needs VCF Operations for Networks, which the lab does not run, so its section describes what it would read. The last case runs from the command line with Claude Code: a distributed firewall that enforces nothing, because NSX has no firewall licence.

## Installing the Agentic AI Hub fling

The fling ships as one 17 GB zip. Inside are the installer for each platform, the runtime CLI (`vmsp`), the VCF services runtime OVA, and the VCF-AI component bundle. The installer deploys a single-node Kubernetes appliance on an existing vCenter, using a temporary bootstrap VM that it deletes at the end, then installs the component on top of it: Keycloak, the Envoy AI gateway, the MCP servers for NSX, VCF Operations for Networks and Logs, a Python sandbox, the script assistant and the built-in assistants.

### Where it runs in the lab

The installer warns against nested ESXi. The appliance runs etcd, and a nested host adds a second hypervisor under every write and every vCPU. The lab therefore deploys the appliance through the outer vCenter onto the physical Dell R740, outside the Holodeck domains. This placement also keeps the appliance running when the nested lab is shut down.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-placement.svg" alt="Where the hub runs. ubuntu-jump 10.0.6.27, the upstream router 10.0.4.1 and the outer vCenter vcsa8.corp.local 10.0.6.21 connect to the MikroTik CRS309 10.0.6.77 on the lab network 10.0.4.0/22. Below it, the Dell R740, ESXi 10.0.6.5, runs the three appliance VMs 10.0.6.60 to .62 with the platform VIP 10.0.6.63, and the holorouter 10.0.6.33 leads to the Holodeck lab 10.1.1.0/24 with nsx-wld01-a, nsx-mgmt-a, vc-wld01-a and vc-mgmt-a.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-placement.dark.svg" alt="Where the hub runs. ubuntu-jump 10.0.6.27, the upstream router 10.0.4.1 and the outer vCenter vcsa8.corp.local 10.0.6.21 connect to the MikroTik CRS309 10.0.6.77 on the lab network 10.0.4.0/22. Below it, the Dell R740, ESXi 10.0.6.5, runs the three appliance VMs 10.0.6.60 to .62 with the platform VIP 10.0.6.63, and the holorouter 10.0.6.33 leads to the Holodeck lab 10.1.1.0/24 with nsx-wld01-a, nsx-mgmt-a, vc-wld01-a and vc-mgmt-a.">
</figure>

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

The hub offers two ways in. An external MCP client such as Claude Code talks straight to the MCP servers through the hub's gateway and needs no LLM on the appliance. The hub's own portal runs built-in assistants, which need an LLM provider configured on the appliance. This part connects Claude Code, and the next part makes Claude the portal's provider.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-access.svg" alt="Two ways into the hub. Claude Code on ubuntu-jump 10.0.6.27 signs in with Keycloak and calls the gateway's MCP route with an OAuth token. The browser opens the portal, whose assistants use the MCP route for tools and the LLM route for the model. The LLM route calls the Claude relay on 10.0.6.27:8443, which forwards to api.anthropic.com. The MCP route leads to the MCP servers and their endpoints: two NSX Managers and two vCenters.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-access.dark.svg" alt="Two ways into the hub. Claude Code on ubuntu-jump 10.0.6.27 signs in with Keycloak and calls the gateway's MCP route with an OAuth token. The browser opens the portal, whose assistants use the MCP route for tools and the LLM route for the model. The LLM route calls the Claude relay on 10.0.6.27:8443, which forwards to api.anthropic.com. The MCP route leads to the MCP servers and their endpoints: two NSX Managers and two vCenters.">
</figure>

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

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-endpoints.svg" alt="MCP servers and their endpoints. NSX calls nsx-wld01-a 10.1.1.24 with account admin, the default, and nsx-mgmt-a 10.1.1.21 with account audit. vSAN calls vc-wld01-a 10.1.1.11, the default, and vc-mgmt-a 10.1.1.10 with a read-only account. Log Insight is enabled with no endpoint, the Python sandbox needs none, NetOps and the script assistant are disabled. The hub trusts vcf-lab-vmca and vc-wld01-a-vmca.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-endpoints.dark.svg" alt="MCP servers and their endpoints. NSX calls nsx-wld01-a 10.1.1.24 with account admin, the default, and nsx-mgmt-a 10.1.1.21 with account audit. vSAN calls vc-wld01-a 10.1.1.11, the default, and vc-mgmt-a 10.1.1.10 with a read-only account. Log Insight is enabled with no endpoint, the Python sandbox needs none, NetOps and the script assistant are disabled. The hub trusts vcf-lab-vmca and vc-wld01-a-vmca.">
</figure>

**Certificates.** The MCP servers verify the appliances they call. The lab CA and the NSX Manager certificates are uploaded on the Certificates page. Without them, an endpoint shows *TLS verification failed*.

![Settings, Certificates page of the portal, which holds the CA bundles the MCP servers trust.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-certs.webp)

**Endpoints.** Under Settings › AI Configurations › MCP Servers, each server gets one or more endpoints: a name, an address, a username and a password, and the CA bundle to trust. The lab registers both NSX Managers and marks the workload domain one as the default. Right after the install only the Python sandbox server is enabled, so each server the lab uses is switched on in the same list.

![Settings, AI Configurations right after the install: six MCP servers listed, only the Python sandbox enabled, and no LLM provider configured.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-mcp-servers.webp)

| Server | Endpoint | Account |
|---|---|---|
| NSX | `nsx-wld01-a.site-a.vcf.lab` (default) | NSX user with the Auditor role at first, `admin` once the runbooks are needed |
| NSX | `nsx-mgmt-a.site-a.vcf.lab` | NSX user with the Auditor role |
| Operations for Networks | Not deployed in this lab, so the server stays disabled | |
| Logs | No endpoint configured in this lab | |

Every NSX call passes two checks. The hub checks which tools the role of the calling user allows. NSX then checks the account stored in the endpoint. With an Auditor account, NSX refuses any change even if the hub lets one through, so a mistake in the hub's role mapping cannot alter NSX.

The cost is the runbooks. Each diagnostic runbook is installed on NSX Manager before it runs, and an Auditor account may not install it (HTTP 403). The lab therefore moved the workload domain endpoint to `admin` once the runbooks were needed. From then on, only the hub's check protects that NSX Manager, which is why the Claude user keeps the VCF Viewer role.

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

An external client receives only the tools. The built-in assistants also carry investigation plans, domain prompts and guardrails, and those stay inside the hub. A short `CLAUDE.md` in the working directory gives Claude the lab context and the working rules:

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

The CLI case near the end of the post uses this connection.

## Running the portal assistants on Claude

The hub's own portal, VCF Assistant, runs four built-in assistants that carry investigation plans, runbook steps and a fixed report format. They need an LLM provider on the appliance. This part sets Claude as that provider.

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

![The Claude relay: the hub's LLM route calls Caddy on 10.0.6.27:8443, which hands the request to a Python shim that fixes headers and body before forwarding it to api.anthropic.com.](/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-relay.en.svg)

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

> Anthropic describes its OpenAI-compatible endpoint as a way to test and compare models. The relay is a lab workaround for a provider type the hub does not ship, and it should stay off a production appliance.

### First question

The first question, *List the NSX Manager endpoints and their health*, came back correct: both managers healthy on NSX 9.1.2. The relay log shows the shape of one portal turn, a routing call with a JSON schema, then the assistant's calls with its 15 tools.

![VCF Assistant answering with Claude: both NSX Manager endpoints healthy on NSX 9.1.2.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-endpoints.webp)

## Troubleshooting in the portal: five AI cases

The Broadcom post that introduces the hub lists network cases: a connection that fails between two applications, a flapping BGP peer, Edge capacity, NSX upgrade readiness and flow analysis. This part asks the portal's assistants about BGP, Edge capacity and upgrade readiness, and adds two cases from the lab's VKS clusters. Flow analysis is left out because it needs VCF Operations for Networks, which this lab does not run; the NetOps assistant that would answer it is described after the vSAN part. The connection that fails between two applications is the CLI case, near the end of the post.

### How the assistants work

Each question goes to the Auto Orchestrator, which hands it to one of the four assistants. The assistants work in turns, and a question rarely gets its final answer in one. Connectivity questions go to a flow the portal calls the Datapath Troubleshooting Agent in its reports. With two NSX Managers configured, it first asks which one to use and waits for the word *confirm*; it repeats the question until it gets it. A runbook that installs on NSX is announced with its duration and waits for a yes. Each sensitive tool call stops on a permission prompt that shows the tool, the endpoint and the operation, with three choices: just this once, for this conversation, or always.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-assistants.svg" alt="A portal question goes to the Auto Orchestrator, which picks one assistant. nsx-query-agent calls the NSX server; vcf-networking-assistant calls NSX and the Python sandbox; vsan-agent calls vSAN; netops-assistant has no data source and its NetOps server is disabled. Every call crosses the Envoy AI gateway, which checks the user's role, and every assistant reasons with Claude through the LLM route.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-assistants.dark.svg" alt="A portal question goes to the Auto Orchestrator, which picks one assistant. nsx-query-agent calls the NSX server; vcf-networking-assistant calls NSX and the Python sandbox; vsan-agent calls vSAN; netops-assistant has no data source and its NetOps server is disabled. Every call crosses the Envoy AI gateway, which checks the user's role, and every assistant reasons with Claude through the LLM route.">
</figure>

![VCF Assistant permission prompt before an NSX tool call: the tool, the endpoint, the operation list, and a choice between this once, this conversation and always.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-approval.webp)

For these runs the workload domain endpoint uses `admin`, which the runbooks need (see the endpoint section), and the management domain endpoint stays on `audit`. Every NSX call approved in these runs was a `list` or a `get`.

The questions below were asked in plain language, on the lab as it stood on December 16. No fault was staged for them.

### Case 1: a BGP alarm on a federated Tier-0

The workload domain has a federated Tier-0, `fed-t0` (AS 65110), whose Edges `edge-wld01-01a` and `edge-wld01-02a` peer with the upstream router `10.1.6.1` (AS 65000). The lab's start procedure leaves those Edges powered off, so their BGP Down alarms are a regular sight. The Edges had been powered on the day before.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case1.svg" alt="The hub reaches nsx-wld01-a 10.1.1.24, whose /infra holds no Tier-0, but not the Global Manager nsx-gm-01a 10.1.1.37, which owns fed-t0 (AS 65110) and its BGP sessions to 10.1.6.1 (AS 65000).">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case1.dark.svg" alt="The hub reaches nsx-wld01-a 10.1.1.24, whose /infra holds no Tier-0, but not the Global Manager nsx-gm-01a 10.1.1.37, which owns fed-t0 (AS 65110) and its BGP sessions to 10.1.6.1 (AS 65000).">
</figure>

> A BGP Down alarm was raised on Tier-0 gateway fed-t0 on nsx-wld01-a. Check the BGP sessions on edge-wld01-02a and tell me if the alarm is still valid.

The first turn needed five permission prompts, all for `list` calls on NSX objects. `get_bgp_alarm_context` finds no open BGP or routing alarm on either manager. Every attempt to read the Tier-0 then fails: `/infra/tier-0s/fed-t0` is an invalid path on both managers, and the Tier-0 list is empty. The assistant reads the reason correctly. The Edge cluster `fed-ec-a` has inter-site forwarding enabled, so `fed-t0` is a federated object that lives under the Global Manager's `/global-infra`, and no Global Manager endpoint is configured in the hub.

The second turn, after a yes, ran the BGP runbooks that do not need the Tier-0 object: the flap diagnostic returned no flap recorded on the Edge, and the utilization check found the datapath CPU at 0% and memory below 85%.

![VCF Assistant, BGP case: the final verdict that the alarm has cleared, with no flap recorded and the Edge idle, and the request for a Global Manager endpoint to read the sessions themselves.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-bgp.webp)

The verdict: the alarm is no longer valid, and the live session state cannot be read until a Global Manager endpoint is added. It lists the exact calls to run once that endpoint exists.

In the NSX Manager UI, filtered on the BGP event types, the `fed-t0` alarms are Resolved, and the Tier-0 list carries the Global badge that keeps the gateway out of the hub's Tier-0 tools.

![NSX Manager, alarms filtered on BGP Down and RTEP BGP Down: the fed-t0 alarms are Resolved.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-alarms-bgp.webp)

![NSX Manager, Tier-0 Gateways list with one gateway, fed-t0, marked Global, Active Active.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-tier0.webp)

> Reading the sessions of a federated Tier-0 through the hub needs the Global Manager registered as an endpoint.

### Case 2: Edge capacity

The workload domain routes its VPCs through two Virtual Network Appliance nodes, `vna-wld01-01a` and `vna-wld01-02a`, and both had carried an alarm for memory at 80%.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case2.svg" alt="Memory bars for vna-wld01-01a (standby) and vna-wld01-02a (active): memory 81.7% and 82.6%, heap_socket_0 82.8% on both, just under the 85% threshold, with the datapath CPU below 1%.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case2.dark.svg" alt="Memory bars for vna-wld01-01a (standby) and vna-wld01-02a (active): memory 81.7% and 82.6%, heap_socket_0 82.8% on both, just under the 85% threshold, with the datapath CPU below 1%.">
</figure>

> Check VNA utilization

The portal suggests this exact wording on its home page. The first answer found no open datapath CPU or memory pool alarm and asked which VNA to analyse. The second message named both VNAs and asked if a resize or a scale-out was needed; the assistant announced the `EdgeCapacity` runbook and its expected duration, then waited. A yes in the third turn started it.

| Node | HA state | Datapath CPU | Service CPU | Service memory | Highest memory pool |
|---|---|---|---|---|---|
| vna-wld01-01a | Standby | 0.06% | 43.5% | 81.7% | heap_socket_0 82.8% |
| vna-wld01-02a | Active | 0.78% | 17.5% | 82.6% | heap_socket_0 82.8% |

The report also breaks traffic down per gateway. On the active node the busiest gateway, `vpc-podinfo-demo-9r65t`, forwards 268 packets per second, and no datapath CPU or memory pool alarm was open in the last 24 hours. The 24-hour averages cover only the 13 hours of data the nodes held.

![End of the Edge capacity report in VCF Assistant: no capacity alarm in 24 hours and no resize or scale-out needed for vna-wld01-01a and vna-wld01-02a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-capacity.webp)

The verdict is no resize and no scale-out. Memory is the figure to watch: the heap pool is two points under its 85% threshold on both Medium nodes. With the datapath idle, the memory level does not point to load. The UI view of the same cluster is a single line, two nodes up, with none of that detail.

![NSX Manager, Virtual Network Appliance Clusters page: vna-cluster-wld01-a with 2 nodes, 2 Up, status Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c3-nsx-vna-cluster.webp)

### Case 3: NSX upgrade readiness

The workload domain NSX was upgraded to 9.1.2 three days before, so the question reads as a review for the next upgrade.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case3.svg" alt="nsx-wld01-a 10.1.1.24 on 9.1.2 and its NO-GO list: Enhanced Datapath without a valid licence, edge-lb-01a down, BFD sessions down on the federation Edges and esx-05a, and a manager node count that could not be read.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case3.dark.svg" alt="nsx-wld01-a 10.1.1.24 on 9.1.2 and its NO-GO list: Enhanced Datapath without a valid licence, edge-lb-01a down, BFD sessions down on the federation Edges and esx-05a, and a manager node count that could not be read.">
</figure>

> Is nsx-wld01-a ready for an NSX upgrade? List anything that would block it. Do not start a precheck job.

In one turn, the assistant notes first that the staged bundle is the running version, 9.1.2, with the last upgrade complete, and frames its findings for any future upgrade. The verdict is NO-GO:

| Finding | What it is in this lab |
|---|---|
| Enhanced Datapath used without a valid licence (KB 427457), precheck error 31510 | The NSX licence is in evaluation mode, the same gap as in the CLI case |
| `edge-lb-01a` with management and MPA connectivity down | The load balancer Edge is powered off |
| Degraded tunnels on `edge-wld01-01a`, `edge-wld01-02a` (4 BFD down each) and `esx-05a` (2 down) | The two federation Edges and one host |
| Manager node count not verified | The cluster status call returned one entry with empty fields, which is missing data and points to no fault |

It adds the Federation upgrade order (Global Manager first) and a list of passing checks: a backup from the same day, all hosts and VNA nodes healthy, every component on 9.1.2. No precheck job was started.

![VCF Assistant upgrade readiness report for nsx-wld01-a, with the blockers listed by severity.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-upgrade.webp)

The Upgrade page of NSX Manager agrees with the history: status Complete at 9.1.2.

![NSX Manager, Upgrade page: NSX Appliances Complete, current version 9.1.2.0.25929667, every step of the upgrade summary green.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c4-nsx-upgrade.webp)

### Case 4: an Istio east-west gateway

Cases 4 and 5 are not on Broadcom's list. They come from the VKS clusters of the workload domain. Two of them, `mesh-a` and `mesh-b`, share one VPC and form an Istio 1.30.0 mesh, multi-primary and multi-network. [What Istio actually does, shown on two VKS clusters](/posts/what-istio-does-two-vks-clusters/) explains the mesh, and [the step-by-step build](/posts/istio-mesh-vks-build-step-by-step/) has every manifest. Each cluster exposes an east-west gateway on port 15443 behind an NSX load balancer address, `10.200.200.33` for mesh-a and `10.200.200.34` for mesh-b.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case4.svg" alt="The traced path from the mesh-a worker 10.17.17.68 through the VPC gateway and the Geneve tunnel 10.1.3.132 to 10.1.3.131 into vna-wld01-02a, where the trace ends, short of the gateway pods behind 10.200.200.34:15443.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case4.dark.svg" alt="The traced path from the mesh-a worker 10.17.17.68 through the VPC gateway and the Geneve tunnel 10.1.3.132 to 10.1.3.131 into vna-wld01-02a, where the trace ends, short of the gateway pods behind 10.200.200.34:15443.">
</figure>

> Workloads in VKS cluster mesh-a call a service in mesh-b through the Istio east-west gateway at 10.200.200.34, TCP 15443. Check connectivity from the mesh-a worker node 10.17.17.68 to 10.200.200.34 port 15443 and the state of that load balancer.

After *confirm* and three permission prompts during endpoint discovery, the datapath assistant ran a live trace. It captured five real packets of mesh traffic in two flows, from the worker node to the gateway address. The trace shows the path hop by hop: the packet enters the VPC router of `vpc-podinfo-demo-9r65t` on esx-07a, follows the route `10.200.200.34/32` to next hop `100.64.32.3`, is tunnelled from VTEP `10.1.3.132` to `10.1.3.131` and is delivered to the trunk port of `vna-wld01-02a` on esx-05a. The result is *partial path*, because the trace cannot follow the packet inside the VNA, and no return packet was captured.

It then found the virtual server `mesh-b-9fcc008200932b2d1aa55_15443_TCP` in the VPC load balancer inventory: VIP `10.200.200.34:15443`, enabled, realized, created for a Kubernetes Service of type LoadBalancer, with the three companion ports on the same address.

![VCF Assistant, Istio case: the reconciled verdict, with the path to the VNA intact, the virtual server for 10.200.200.34:15443 configured and realized, and a warning about a missing VTEP on esx-06a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-istio.webp)

The verdict: the network path from mesh-a to the gateway address is intact, and any failure would sit in the application layer, with the gateway pods, the mTLS certificates or the pool members. That matches the cluster, where the gateway was healthy. The assistant also flags a missing VTEP for the node's port on esx-06a as a hygiene issue; the lab has not checked that finding.

> The trace stops at the VNA, and the pool has no health monitor, so NSX cannot tell whether anything answers behind the gateway address. The assistant said so and pointed at the Kubernetes side, which the hub has no tools for.

Both mesh clusters sit in that one VPC, shown here in the NSX Manager UI.

![NSX Manager, VPC list of project holo-east with vpc-podinfo-demo-9r65t expanded: private CIDR 10.17.17.0/24, 6 subnets, status Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c5-nsx-vpc-podinfo.webp)

### Case 5: VKS clusters send no metrics to the Supervisor

Nobody staged this fault. It was noted on December 14: Telegraf in the VKS clusters times out posting to `10.1.8.136:10093`, and VCF Operations shows the clusters with zero metrics.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case5.svg" alt="Telegraf in the VKS clusters sends to the virtual server 10.1.8.136:10093, which is DOWN because its pool has no members; the metrics-aggregator deployment that should fill it is at 0/1.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case5.dark.svg" alt="Telegraf in the VKS clusters sends to the virtual server 10.1.8.136:10093, which is DOWN because its pool has no members; the metrics-aggregator deployment that should fill it is at 0/1.">
</figure>

> VKS clusters send no metrics: Telegraf times out posting to 10.1.8.136 port 10093. What is wrong with that load balancer virtual server?

In the first turn, the assistant found the virtual server `workload-metrics-loadbalancer_10093_TCP` in the VPC `vmware-system-supervisor-services-vpc`: enabled, realized, and DOWN at runtime. Its pool is DOWN too, with no members, no member group and no health monitor. The second turn confirmed it and added a detail: the pool has been revised 322 times, so a controller keeps managing it, yet it holds nothing.

![VCF Assistant, VKS metrics case: the load balancer virtual server on 10.1.8.136:10093 is DOWN because its pool has no members.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vks.webp)

The verdict: the load balancer is healthy and has nowhere to send traffic, so the fault is on the Supervisor side, where the metrics receiver pods should be. The assistant stops there, since the hub has no Kubernetes tools. On the Supervisor, `kubectl` shows the rest. In the namespace `svc-metrics-aggregator-3qs7w`, the `metrics-aggregator` deployment is at 0/1, with 340 pods in `ProviderFailed`, because the Secret `tls-8837e947-e480-4470-9dc9-63fd2ac0f861` for the volume `metrics-endpoint-upstream-tls-config` exists in no namespace. The fault is diagnosed and not fixed.

The two alarms are visible in the NSX Manager UI, filtered on the Load Balancer feature. The `harbor-nginx` pair next to them belongs to a registry scaled to zero on purpose.

![NSX Manager, alarms filtered on Load Balancer: Virtual Server Status Down and Pool Status Down for workload-metrics-loadbalancer and for harbor-nginx.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c6-nsx-alarms-lb.webp)

## Storage: the vSAN agent

The hub also ships a vSAN assistant, `vsan-agent`, with an MCP server for vSAN; both are installed and switched off. The portal describes the assistant as covering OSA and ESA clusters: health alarms, inaccessible or degraded objects, disk and disk group failures, capacity and slack space, network connectivity, MTU and NIC flapping, and performance. The server needs a vCenter endpoint. This part adds the two lab vCenters and asks three questions about the workload domain cluster, `cluster-wld01-01a`.

### What the vSAN server exposes

The server's role mapping lists 29 tools, all with the `read` capability. Most of them read vCenter and vSAN: clusters, hosts, datastores, VMs and their storage policies, disk groups, object placement, unassociated objects, capacity (physical, effective, historical and per fault domain), the cluster health checks and performance metrics. Three tools also carry `execute`: `parse_esx_log` (also marked sensitive), `check_nic_flapping` and `query_vsan_runtime_network_health`. The admission policy removes the generic `raw_api`, `entity_crud` and `discover_apis` tools, and the deployment switches off the data protection tools (`VSAN_DP_ENABLED=false`). No tool in the set can change the cluster.

### Configuring it in the portal

The configuration takes three steps in Settings.

1. **Trust the vCenter certificate.** Each lab vCenter signs its own certificate with its VMCA. The hub already trusted the root of vc-mgmt-a, added for the NSX endpoints. The root of vc-wld01-a comes from `https://vc-wld01-a.site-a.vcf.lab/certs/download.zip` and goes in under Certificates › Add certificate.

![VCF Assistant Settings, Certificates tab: two CA roots, vcf-lab-vmca and vc-wld01-a-vmca, both valid until 2036.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vsan-cert.webp)

2. **Add the endpoints.** Under AI Configurations › MCP Servers › vSAN MCP Server › Add endpoint, the form asks for a name, the vCenter address, a username and password, and the certificate check. The default check, CA certificates, trusts every uploaded root. Both endpoints use a vCenter account with the read-only role, `svc-vcfplan@vsphere.local`, created earlier for another lab tool. The first endpoint saved becomes the default, so vc-wld01-a goes in first.

![vSAN MCP Server, Add endpoint form: name vc-wld01-a, address vc-wld01-a.site-a.vcf.lab, the read-only account, and certificate verification set to CA certificates.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vsan-endpoint-form.webp)

3. **Switch the server on** with its toggle. The server reloads its endpoint file within seconds, and its log shows both endpoints initialized.

![MCP Servers list with the vSAN MCP Server enabled and two endpoints, vc-mgmt-a and vc-wld01-a, the second marked as default.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vsan-endpoints.webp)

The status badge stayed *Unknown* on both endpoints, even after Refresh status, while the vSAN calls through them worked. Claude Code reads its tool list when it connects, so the vSAN tools reach Claude Code after a reconnect (`/mcp`), not in a session already running.

The relay needed one more change. The vSAN agent sends `temperature` and `top_p` in the same request, which Claude Sonnet 4.6 refuses with HTTP 400, and the portal shows the refusal as *The model rejected the request as malformed*. The NSX assistants had run without this fix. The relay now drops `top_p` when both are present.

### Case 6: vSAN cluster health

> What is the current health status of the vSAN cluster cluster-wld01-01a on vc-wld01-a? List any failed health checks and what they mean.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case6.svg" alt="cluster-wld01-01a with hosts esx-05a, esx-06a and esx-07a, health score 97, and its three warnings: on-disk format 23, performance service disabled, PVSCSI controller not on the compatibility guide.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case6.dark.svg" alt="cluster-wld01-01a with hosts esx-05a, esx-06a and esx-07a, health score 97, and its three warnings: on-disk format 23, performance service disabled, PVSCSI controller not on the compatibility guide.">
</figure>

The first turn reports a vSAN 9.1.2 OSA cluster with a health score of 97: 45 of 49 checks pass, and three warn. The on-disk format is below version 25 on all nine disks, the PVSCSI controller is not on the compatibility guide (so four dependent controller checks are skipped), and the performance service is disabled. A second turn, after a yes, added the host roles (esx-07a master, esx-06a backup), the disk layout (one 90 GiB cache disk and two 450 GiB capacity disks per host) and the capacity breakdown.

![VCF Assistant, vSAN health case: the performance service warning, the CEIP notice and a summary table of priority actions.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vsan-health.webp)

Each warning checks out against vCenter. `esxcli vsan storage list` reports on-disk format 23 on the disks of esx-05a, the cluster holds no performance service configuration, and PVSCSI is the controller a nested host has. The cluster's Issues page lists the same three vSAN alarms.

![vSphere Client, cluster-wld01-01a, Monitor › All Issues: alarms for disk format version, hardware compatibility and performance service status, plus a network latency alarm and two host CPU alarms.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vc-vsan-issues.webp)

The assistant read the controller warning as expected in a nested lab and kept it apart from the two warnings worth acting on.

### Case 7: what is filling the datastore

> Why is the vSAN datastore on cluster-wld01-01a filling up and what is consuming the space? Include the capacity trend and how much room is left before vSAN slack space is at risk.

The datastore holds 1.52 TiB of 2.64 TiB, 57.7%, with no snapshot space. Virtual disks take 1.14 TiB and VM namespaces 251 GiB. No trend is available: the historical capacity call fails with *Stats primary cannot be found in the cluster*, a consequence of the performance service that case 6 found disabled.

In the second turn the assistant listed the VMs and found 363 of them powered off, most named `metrics-aggregator-6ddb867dfb-*` or `auto-attach-*`. The `metrics-aggregator` VMs are vSphere Pods of the Supervisor deployment from case 5, the metrics receiver that fails on its missing TLS Secret. The assistant also reported 84 unassociated vSAN objects, 57 disks and 27 namespaces, with a thin-provisioned logical size of 8 TiB.

![VCF Assistant, vSAN capacity case: the summary table, with the powered-off Kubernetes VMs and the unassociated objects at the top.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vsan-capacity.webp)

vCenter confirms the lead and corrects its size. At the time of the check it held 494 `metrics-aggregator` VMs, each with about 0.3 GiB committed, against 340 failed pods the day before. That makes roughly 145 GiB, and the figure grows with every retry of the failed deployment. The leak is real and accounts for about a tenth of the used space. The assistant called it the main consumer of the 1.14 TiB of virtual disks, which it is not. The list the assistant worked from was also short, with 393 VMs where vCenter has 580. The 84 unassociated objects were not checked.

The slack space part needs a second reading. The assistant's own formula put the operations reserve at about 2,430 GiB, more than the free space, while the vSAN health checks it quoted pass both the operations reserve and the host rebuild reserve. The health checks come from vSAN itself and are the figure to trust.

> Case 7 leads back to case 5. The Supervisor fault that blocks VKS metrics also leaves a powered-off pod VM on the datastore at each retry, and restoring the missing Secret stops both.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-chain.svg" alt="One Supervisor fault, two symptoms: the missing Secret keeps metrics-aggregator at 0/1, which empties the pool of 10.1.8.136:10093 (case 5) and leaves 494 powered-off pod VMs, about 145 GiB, on vsan-wld01-01a (case 7).">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-chain.dark.svg" alt="One Supervisor fault, two symptoms: the missing Secret keeps metrics-aggregator at 0/1, which empties the pool of 10.1.8.136:10093 (case 5) and leaves 494 powered-off pod VMs, about 145 GiB, on vsan-wld01-01a (case 7).">
</figure>

### Case 8: the vSAN network

> Check the vSAN network on cluster-wld01-01a: vmkernel adapters, MTU, partitions, and any NIC flapping on the hosts.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case8.svg" alt="The hub reads vSAN health through vc-wld01-a 10.1.1.11, but cannot reach the hosts esx-05a to 07a, which are not endpoints, or Log Insight, which has no endpoint.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case8.dark.svg" alt="The hub reads vSAN health through vc-wld01-a 10.1.1.11, but cannot reach the hosts esx-05a to 07a, which are not endpoints, or Log Insight, which has no endpoint.">
</figure>

The first turn read the network part of the health checks: a vSAN vmknic on every host, the large packet ping passed for vSAN and vMotion, no partition, unicast connectivity and latency within range, and no TSO, LACP or duplicate IP issue. The second turn tried the three checks the health service does not cover, and reported each one as not run, with the reason.

![VCF Assistant, vSAN network case: the final table, every vCenter health check green and three checks not run, with the verdict healthy with coverage gaps.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vsan-network.webp)

| Check | Why it did not run |
|---|---|
| vmkernel adapter detail, live ping between hosts | The tools need each ESXi host registered as an endpoint of type `esxi-host`, and only the two vCenters are |
| NIC flapping (*NIC Link is Down* in the kernel log) | The Log Insight server is enabled in the hub but has no endpoint |

The verdict, healthy with two coverage gaps, matches the hub's configuration. After the answer, vCenter raised a *Network latency check* alarm on the cluster, next to CPU alarms on esx-06a and esx-07a: the health check is a reading at one moment, and the three nested hosts share physical hardware.

## The NetOps assistant

The `netops-assistant` answers flow questions: dropped or allowed traffic, traffic matched to a firewall rule, east-west and north-south analytics, bandwidth between VMs or VPCs, and the query expressions behind them. Its data comes from VCF Operations for Networks, through the NetOps MCP server, which is installed and switched off.

Its tool set is small and read-only: `get_flows`, `get_flows_paginated`, `get_flow_summary`, `get_top_talkers`, `get_unprotected_flows` (flows that no firewall rule covers), `search_ql` for the product's search language, and `get_version`. The admission policy removes `raw_api` and `entity_crud`, so it cannot change anything in VCF Operations for Networks either. Its endpoint form is the same as the vSAN one: an address, an account and the certificate check.

This lab does not run VCF Operations for Networks, so the assistant has nothing to read. Asked one of the portal's own suggestions, it replies that the VCF Operations for Networks tools are not available and points at the server that is switched off.

![VCF Assistant answering "How many flows were dropped in the last 7 days?": the VCF Operations for Networks tools are not available, enable the MCP server under Settings.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-netops-flows.webp)

Two cases of this post show where it would fit. In the CLI case that follows, flow records would have shown whether the podinfo traffic met any rule at all, the question its zero hit counts raise. In case 2, the top talkers per VPC would name the workloads behind the 268 packets per second on the busiest gateway. Neither was tested here.

## A CLI case: the firewall that enforces nothing

The one case run from the command line uses Claude Code connected to the hub's MCP endpoint, as set up earlier. It is the first network case of Broadcom's list, a connection between two applications. Unlike the portal, Claude Code can carry on outside the hub when the hub's tools run out, with SSH and the NSX API, if its user allows it.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-cli.svg" alt="Traffic from argocd-server 172.31.0.2 to podinfo 172.31.0.34:9898 is delivered: nsx-wld01-a 10.1.1.24 shows the DROP rule as realized with 0 hits, while the ESX host has the firewall disabled for lack of a licence and discards the rule.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-cli.dark.svg" alt="Traffic from argocd-server 172.31.0.2 to podinfo 172.31.0.34:9898 is delivered: nsx-wld01-a 10.1.1.24 shows the DROP rule as realized with 0 hits, while the ESX host has the firewall disabled for lack of a licence and discards the rule.">
</figure>

Claude Code sees the NSX, Log Insight and Python sandbox tool sets. Two tool limits showed up early. `list_vms` calls a vCenter path on NSX Manager and returns 404; `search` with `resource_type:VirtualMachine` gives the same inventory. The connectivity check cannot resolve a VM that has no NSX-managed IP address; passing the source and destination IP works.

### Tracing a flow that a policy should drop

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

The staged fault exposed a real one. The distributed firewall is not enforcing anything in this VPC. Every rule of the VPC shows zero hits, including the two policies that were already there. The firewall is enabled globally and for the project, the exclusion list is empty, and the NSX licence is in evaluation mode until December 27, 2026.

The answer came later, once the workload domain endpoint was switched from `audit` to `admin`, since the Auditor account cannot install the runbooks on NSX Manager. The hub ships host-side runbooks next to the Edge ones, and `DfwRuleInspectDynamic` is built for this question: given a port and a rule ID, it looks for the rule in the firewall filter of that port on the ESX host.

![Claude Code, the rule inspection runbook reports that no firewall filter exists on the port, followed by the firewall status read on the host: disabled.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-dfw.webp)

The runbook never gets to the rule: the podinfo port has no firewall filter at all, and neither does the port of a VKS node on another host. A second runbook, `VifPortDiagnosticsDynamic`, confirms the port itself is healthy: unblocked, connected, on the right segment.

The last step is outside the hub's reach, since CLI over SSH is blocked for every role. On the host, `nsxcli -c "get firewall status"` answers `firewall: disabled`, and the NSX log repeats one line every ten seconds: `dfw: No valid DFW license or cluster is disabled. Operation discarded`. NSX Manager holds a single licence entry, *Evaluation Mode*, and no firewall licence. The hosts therefore throw away every firewall rule they are sent, while NSX Manager keeps reporting the policies as realized.

> NSX Manager gave no sign of trouble: the policy realization state was a success and no firewall alarm was open. The only hints were the zero hit counts and a trace with no firewall step, and the host runbook confirmed them. A realized policy with zero hits on every rule of a scope is worth one `DfwRuleInspectDynamic` run before anything else.

The lab has no firewall licence to add, so the case stops at the diagnosis. The staged policy is deleted, and the two podinfo policies stay in NSX as configuration that no host applies.

The NSX Manager UI shows the same as its API. With VPC objects shown, the Distributed Firewall page of the project lists the Argo CD and podinfo policies with a green Success status, and the Licenses page holds the single Evaluation Mode entry.

![NSX Manager, Distributed Firewall page of project holo-east with VPC objects shown: the argocd and podinfo policies all in status Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-dfw-policies.webp)

![NSX Manager, Licenses page with a single entry, Evaluation Mode, valid until December 27, 2026.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-licences.webp)

### The same question in the portal

Asked on December 16, with the drop policy gone and the two podinfo policies still in place, the portal's datapath assistant reached the symptom on its own. Its traceflow was delivered in both directions with no firewall step, it concluded that the distributed firewall enforces nothing on esx-05a, and it checked that the VPC's default-deny rule would drop this flow if it did. The `DfwRuleRealization` runbook reported the VPC rules as *invalid* in the control plane. The assistant blamed a realization failure and suggested restarting the host agent, after two turns and sixteen permission prompts, most of them for scripts in the Python sandbox.

![VCF Assistant, firewall case: the final verdict that the distributed firewall does not enforce the VPC rules on esx-05a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-dfw.webp)

The symptom and the host were right. The cause, no firewall licence, sits in the host's CLI and syslog, which no hub tool reaches. Restarting the host agent would not have changed anything.

## What the hub is good for, and its limits

On Claude, the portal's assistants follow a plan, confirm before a runbook, ask before each sensitive call and report with an evidence table. In case 2 they returned a per-gateway capacity breakdown that the NSX UI does not show, and in case 5 two load balancer objects led straight to the Supervisor. The runbooks only run when the NSX endpoint uses an account allowed to install them, which in this lab meant `admin` on the workload domain endpoint, with the hub's role check as the only guard.

The assistants share the hub's limits. The Tier-0 tools do not read a federated Tier-0 under `/global-infra`, CLI over SSH is blocked for every role, and the hub has no Kubernetes or Istio tools, so cases 4 and 5 ended at the edge of NSX and the CLI case needed the host shell. Twice the NSX view looked clean while the fault sat elsewhere: realized policies that no host enforced, and a load balancer pool with no health monitor that cannot tell whether anything answers behind it.

With a read-only vCenter account and no ESXi or Log Insight endpoint, the vSAN agent named every health warning correctly, said which checks it could not run, and found the stale pod VMs behind part of the datastore use. It also overstated that lead and contradicted its own health checks on slack space, so its figures need checking against vCenter. The NetOps assistant needs VCF Operations for Networks and stays idle without it.

The hub has no Anthropic provider type, and its health probe and routing call do not match Anthropic's OpenAI-compatible endpoint, so the portal needs a small relay to run on Claude. Claude Code needs no relay: it connects to the MCP endpoint with an OAuth sign-in, gets only the tools, and can leave the hub when the tools run out, which is how the CLI case found the missing licence.
