---
title: "Shutting down and starting a VCF 9.1 Holodeck lab in the official order, from a fresh setup"
date: 2026-12-02
description: "One full cycle of holodeck-startup-shutdown on a VCF 9.1 Holodeck lab, from an empty configuration: setup and discovery, a health check of every appliance, VCF runtime and VKS cluster, a shutdown and start in the order and with the methods of the VCF 9.1 documentation, and the local web page that follows the run."
summary: "An unofficial tool shuts down and starts a VCF 9.1 Holodeck lab in the order the VCF 9.1 documentation gives, with the documented method for each component. This post follows one full cycle from an empty configuration: setup, discovery, health check, shutdown and start, with every screen it shows."
tags: ["VCF 9.1", "Holodeck", "vSAN", "vSphere Supervisor", "VKS", "Lab"]
categories: ["Field notes"]
showToc: true
tocOpen: false
images: ["/images/holodeck-power/share.jpg"]
params:
  seoDescription: "Full shutdown and start of a VCF 9.1 Holodeck lab in the official documented order: setup, discovery, health checks, Supervisors, VKS, VCF runtimes."
---

**In short**

- `holodeck-startup-shutdown` shuts down and starts a VCF 9.1 Holodeck lab in the order of the VCF 9.1 [*Shutdown and Startup of VMware Cloud Foundation*](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/vcf-shutdown-and-startup.html) documentation, with the documented method for each component.
- The tool runs on a Linux machine or directly on the holorouter, with the Python already installed there and nothing to add. The holorouter can also be left alone, so that a shutdown and a start never power it off or on.
- The run starts from an empty configuration and covers the setup, the discovery, a shutdown and a start. Nothing but the vSphere Pods was forced off.
- Before the shutdown and after the start, a health check asks every appliance, both VCF runtimes, every service inside them and every VKS cluster to answer.
- The Holodeck module on the holorouter has its own `Stop-HoloDeckInstance` and `Start-HoloDeckInstance`. They power the VMs off with `Stop-VM`, with no guest shutdown, and back on with `Start-VM`. [Compared with the Holodeck commands](#compared-with-the-holodeck-commands) shows what the tool does in addition.
- The tool is unofficial and is not affiliated with or supported by Broadcom. It is for lab use only. The source is on GitHub: [sorinplaton/holodeck-startup-shutdown](https://github.com/sorinplaton/holodeck-startup-shutdown).

A Holodeck lab is a full VCF instance on a few physical servers. Shutting it down by hand takes dozens of steps in a strict order across vCenter, NSX, vSAN, the Supervisors and the VCF runtimes, and starting it again takes more. `holodeck-startup-shutdown` does both from a menu.

The official order is in the VCF 9.1 documentation: [Shutting Down VMware Cloud Foundation](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/vcf-shutdown-and-startup/vcf-shutdown.html) and [Starting Up VMware Cloud Foundation](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/vcf-shutdown-and-startup/sddc-startup.html). The tool follows that same order and adds checks and waits of its own around the steps. It drives the documented steps through the APIs of vCenter, NSX, SDDC Manager, VCF Operations and the VCF runtime. Where there is no API, it uses the commands from the documentation and from Broadcom KB articles, or asks for the step to be done in the VCF Operations UI.

## Compared with the Holodeck commands

The Holodeck PowerShell module on the holorouter has its own stop and start, added in the [Holodeck 9.0.1 release](https://vmware.github.io/Holodeck/release_notes): `Stop-HoloDeckInstance` and `Start-HoloDeckInstance`. The comparison below comes from their code in the module installed on this lab's holorouter, version 9.1.0.20, read in `/root/.local/share/powershell/Modules/HoloDeck/HoloDeck.psm1`. Those two commands were not run on this lab.

```powershell
# on the holorouter, in pwsh, with the Holodeck config imported
Stop-HoloDeckInstance -InstanceID <id> -Site a
Start-HoloDeckInstance -InstanceID <id> -Site a
```

Both commands power VMs off and on with PowerCLI's `Stop-VM` and `Start-VM`. `Stop-VM` powers a VM off without asking the guest operating system to shut down, the same as pulling the power cord. The Holodeck stop uses it for every VM it stops, appliances included.

| | Holodeck `Stop-` / `Start-HoloDeckInstance` | `holodeck-startup-shutdown` |
| --- | --- | --- |
| How an appliance stops | `Stop-VM`. Through the workload vCenter: every running VM except the Supervisor VMs. Through the management vCenter: the workload NSX Edges, NSX Manager and vCenter, then VCF Automation, the VCF Operations nodes, the management NSX Edges and NSX Manager, SDDC Manager and the VCF runtime (`vsp-*`) nodes. The management vCenter is stopped from the ESXi host it runs on | a guest shutdown, and for VCF Operations and both VCF runtimes their own API first. A VM is forced off only with `--allow-force-off`; in the recorded run only the vSphere Pods, which have no guest OS |
| vSAN at shutdown | the nested ESXi VMs are powered off with `Stop-VM` from the Holodeck target host (`Connect-TargetHost`), with no vSAN step | resync checked, then the vSAN Shutdown Cluster wizard for the management domain and `reboot_helper.py prepare` for a workload domain with a Supervisor, as the VCF 9.1 documentation gives |
| vSAN at start | the nested ESXi VMs are powered on from the target host and each is tested for ping or SSH; a failed test is logged and the start goes on. No vSAN step | Restart Cluster or `reboot_helper.py recover`, then HA turned back on |
| Supervisors and VKS | at shutdown, the Supervisor VMs are powered off after the management vCenter, from each ESXi host with a root login; the workload VKS nodes go off with the other VMs of the workload vCenter. At start, the management domain's Supervisor VMs are powered on with every other VM of the management vCenter, with no wcp or control plane step | VKS nodes cordoned and clusters paused, wcp stopped, the control plane stopped before vCenter; at start wcp started, the control plane powered on from its host, the clusters unpaused and their nodes uncordoned |
| VCF runtimes | the `vsp-*` nodes are powered off through the management vCenter, with no runtime step; at start they are powered on with the other VMs | the runtime shuts its services down through its API (KB 440874), then the nodes stop; at start the control plane node first, then the workers, and a node created during the shutdown is found and started too (KB 440862) |
| Order at start | the nested hosts, then the management vCenter, started from the ESXi host that holds it. Once that vCenter accepts a login (up to 25 tries), every VM it lists that is off, one after another, with no wait for any service | the shutdown record replayed in reverse, tier by tier, with a wait for each service: NSX STABLE, VCF Operations ONLINE, the runtime recovered, the Supervisor RUNNING and READY |
| What was off before the shutdown | started like the rest: the start powers on every VM in the management vCenter that is off | left off: the start powers on only what the shutdown record lists as running |
| Workload domains | the stop logs in to the workload vCenter named in the Holodeck instance, then stops the workload NSX and vCenter VMs by name pattern through the management vCenter. The start connects only to the management vCenter: the workload vCenter, NSX Manager and Edges that run there are started, the VMs on the workload domain hosts are not | every domain SDDC Manager reports, each with its own method; a domain that was off, such as an NSX Federation location, stays off |
| Before the shutdown | a 30-second countdown that a key press aborts, only before the VMs of the workload vCenter stop; no check of the lab's state | a health check of every appliance, runtime and VKS cluster, with `--require-healthy` to refuse; backups of the NSX Managers and SDDC Manager |
| After the start | SSH turned off on the hosts of the management vCenter | clocks, vSAN state, the repair timer, every appliance answering, both runtimes recovered and a final health check |
| Known lab problems | no step for them | hanging maintenance-mode tasks cleared, NSX ports given to powered-off VMs, each nested host put back on the physical server its DRS rule names; a Supervisor control plane waiting for its key is detected and reported |
| Dry run and follow-up | no dry run; each step is written to the Holodeck log | `plan` and every command without `--execute` print the steps; `status` and a web page with the live log |

Where the Holodeck commands are enough: they are already on the holorouter, they need no setup beyond importing the Holodeck configuration and no passwords file, and they work from the Holodeck instance as deployed. A lab that is rebuilt often may need no more than a fast power-off. A lab that must come back with its Supervisors, VKS clusters and VCF runtimes working needs the order Broadcom documents: clean shutdowns of the appliances, and vSAN stopped through its own procedure. The tool follows that order.

## Quick start

These steps take a downloaded copy of the tool through a full shutdown and start. The sections below explain each step; the same page is in the repository as [docs/quick-start.md](https://github.com/sorinplaton/holodeck-startup-shutdown/blob/main/docs/quick-start.md).

| Step | Command | Changes the lab | Time on this lab |
| --- | --- | --- | --- |
| 1. Unzip and test | `sh tools/check.sh` | no | 1 min |
| 2. [Setup](#first-run-the-setup): discovery and passwords | `init` | no | about 4 min |
| 3. [Health check](#health-check-before-the-shutdown) and dry run | `health`, `plan` | no | a few minutes |
| 4. [Shutdown](#shutdown) | `shutdown --execute` | yes | 50 to 80 min |
| 5. [Start](#start) | `start --execute` | yes | about 2 h |

On GitHub, **Code → Download ZIP** gives the tool without git; the file is then copied to the machine that runs it ([Prerequisites](#prerequisites) lists what it needs):

```sh
unzip holodeck-startup-shutdown-main.zip
cd holodeck-startup-shutdown-main
sh tools/check.sh                                       # offline tests, ends with OK
python3 -I ./holodeck-startup-shutdown init             # setup: outer target, SDDC Manager, discovery
export HSS_OUTER_PASSWORD='...'                         # outer ESXi or vCenter password, else each command asks
python3 -I ./holodeck-startup-shutdown health           # every appliance, runtime and VKS cluster answers
python3 -I ./holodeck-startup-shutdown plan             # read-only: what a shutdown and a start would do
python3 -I ./holodeck-startup-shutdown shutdown --execute --require-healthy
python3 -I ./holodeck-startup-shutdown start --execute
```

- `init` asks for the SDDC Manager FQDN (default `sddcmanager-a.site-a.vcf.lab`), the API user (default `admin@local`) and its password, then writes the passwords SDDC Manager stores to `~/vcf-passwords.json`. After a password rotation, `passwords-export --force` asks the same three questions and writes the file again.
- `shutdown` and `start` without `--execute` only print their plan.
- Over SSH, a run started at the prompt stops when the session drops. A long run goes in the background with `HSS_OUTER_PASSWORD` exported and `--yes`, which skips the confirmation: `nohup python3 -I ./holodeck-startup-shutdown shutdown --execute --yes --require-healthy > run.out 2>&1 &`. It can also be started from the [web page](#following-the-run-on-the-web-page).
- After a power cut there is no shutdown record, so the start command is `start --execute --cold`.
- A ZIP has no git history, so an update is a new download, not `git pull`.

## Where the tool runs

The tool runs from one of two places: a jump host, meaning any Linux machine with a route to the lab, or the holorouter itself. Every tool command is the same in both. The preparation differs, and so do a few behaviours around the holorouter.

### Prerequisites

These needs apply to the machine that runs the tool. The run in this post used an Ubuntu jump host.

| Need | Detail |
| --- | --- |
| Network | The machine reaches the Holodeck networks through the holorouter (`10.1.1.0/24` for site A) and the outer ESXi host or vCenter. The Holodeck console VM or a jump host with a route to the holorouter will do, and so will the holorouter itself. |
| Python | 3.11 or newer, standard library only. The tool talks to the vSphere and vSAN APIs itself, so it needs neither `govc` nor `pyVmomi`. Ubuntu 22.04 ships 3.10, which is too old; Ubuntu 24.04 and later are fine. |
| OpenSSH client | 8.4 or newer. The tool logs in to the appliances with their passwords through `SSH_ASKPASS`, so it needs no SSH keys and no `sshpass`. |
| `git` | To clone the repository; not needed with the ZIP download. |
| Outer account | A user on the outer ESXi host or vCenter that can power the Holodeck VMs on and off and, on a vCenter, migrate them. The run in this post used the vCenter administrator. |
| VCF passwords | The password of an SDDC Manager API user, `admin@local` by default. The setup reads the other passwords from SDDC Manager. A JSON file made another way also works: see [The passwords file](#the-passwords-file). |

A vCenter 9.1 locks its root account after three failed logins, and the lock stays until it is cleared by hand. Discovery tries one root password per vCenter, and the setup takes that password from SDDC Manager. A vCenter root password changed outside SDDC Manager therefore has to be given in an extra passwords file before the first run, listed first: `init --passwords extra.json --passwords export.json`, where the export comes from `passwords-export`. [The passwords file](#the-passwords-file) has the details.

### What differs between the two paths

| | From a jump host | From the holorouter |
| --- | --- | --- |
| Packages to install | `git`, `python3`, `openssh-client` | none: Python 3.11, OpenSSH 9.1 and git are already there |
| Where the commands are typed | a user's shell on the jump host | root on the holorouter, over SSH |
| Network | a route to the lab networks through the holorouter, and access to the outer ESXi host or vCenter | nothing to add: the holorouter reaches both |
| The holorouter VM | powered off last at shutdown and powered on first at start, unless it is [left alone](#leaving-the-holorouter-alone) | always left alone, detected by the tool |
| Setup and menu questions | the setup asks whether to leave the holorouter alone, and the shutdown entry of the menu asks whether to leave it running | neither question is asked |
| Web page | `http://127.0.0.1:8765/` on the jump host | the same address through an SSH tunnel |
| Long runs | the menu or a plain command in a local terminal | the web page or `nohup`, because the run stops with the SSH session |

## Installation

The [Quick start](#quick-start) uses the ZIP download. The steps below clone the repository with git instead, so that `git pull` updates it.

### From a jump host

The jump host needs Python 3.11 or newer, an OpenSSH client and git ([Prerequisites](#prerequisites) has the details). These commands are for Ubuntu 24.04 or later, typed as a normal user on the jump host. On another distribution, the same packages come from its own package manager.

```sh
# on the jump host
sudo apt update
sudo apt install -y git python3 openssh-client
git clone https://github.com/sorinplaton/holodeck-startup-shutdown.git
cd holodeck-startup-shutdown
./tools/check.sh                                 # offline tests, ends with OK
python3 -I ./holodeck-startup-shutdown           # the menu; the first run starts the setup

# the same actions as plain commands
export HSS_OUTER_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown plan                 # read-only
python3 -I ./holodeck-startup-shutdown shutdown --execute
python3 -I ./holodeck-startup-shutdown start --execute
python3 -I ./holodeck-startup-shutdown web                  # http://127.0.0.1:8765/
```

The offline tests replay recorded API answers, so they need no lab. The setup needs the lab running.

- `./tools/check.sh`: the lint and the offline tests. It touches neither the network nor the lab.
- `python3 -I`: Python's isolated mode. It ignores the `PYTHON*` environment variables and the user's own site-packages, so only the standard library and the clone are loaded.
- `./holodeck-startup-shutdown`: the launcher at the root of the clone. A word after it (`plan`, `shutdown`, `start`, `web`) is a plain command; with none, the menu opens.
- `HSS_OUTER_PASSWORD='...'`: the password of the outer target, the ESXi host or vCenter that runs the Holodeck VMs, in place of the dots. The plain commands read it from this variable, or ask for it at a terminal when it is unset; the tool never stores it.
- `--execute`: without it, `shutdown` and `start` only print their plan. With it they ask for a typed confirmation, then run.

### Running the tool on the holorouter

The holorouter runs Photon OS 5 and ships Python 3.11, OpenSSH 9.1 and git. The tool needs nothing else. It uses the Python standard library only, so there is no package to install and no `pip`. The holorouter also reaches both the lab networks and the outer ESXi host or vCenter, so the tool can run there without a jump host. The setup, the password retrieval, a shutdown, a start and the repairs all work from it. The commands are typed as root on the holorouter, over SSH:

```sh
ssh root@<holorouter>

# on the holorouter: no package step
git clone https://github.com/sorinplaton/holodeck-startup-shutdown.git
cd holodeck-startup-shutdown
./tools/check.sh                                 # offline tests, ends with OK
python3 -I ./holodeck-startup-shutdown           # the menu; the first run starts the setup

# the same actions as plain commands
export HSS_OUTER_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown plan                 # read-only
nohup python3 -I ./holodeck-startup-shutdown shutdown --execute --yes > run.out 2>&1 &
nohup python3 -I ./holodeck-startup-shutdown start --execute --yes > run.out 2>&1 &
python3 -I ./holodeck-startup-shutdown status               # where the run is
python3 -I ./holodeck-startup-shutdown web                  # listens on 127.0.0.1:8765 of the holorouter
```

On the holorouter the tool always leaves the router alone: it finds the router's address among the machine's own, so a shutdown does not power it off and a start does not power it on.

The web page listens on 127.0.0.1, so from another machine it is reached through an SSH tunnel: `ssh -L 8765:127.0.0.1:8765 root@<holorouter>`, then `http://127.0.0.1:8765/`. A run started from the web page is its own process and survives a dropped SSH session. A run started at the SSH prompt stops with the session unless it is started with `nohup`, as above.

- `<holorouter>`: the address of the holorouter as seen from the machine where `ssh` is typed.
- `nohup ... > run.out 2>&1 &`: the run goes to the background and survives the end of the SSH session. Its output goes to `run.out` in the current directory.
- `--yes`: no confirmation prompt, which a background run could not answer.
- `status`: the job, its current step, the shutdown record and the power state of the Holodeck VMs.
- `ssh -L 8765:127.0.0.1:8765`: forwards port 8765 of the local machine to port 8765 on the holorouter's 127.0.0.1, where the web page listens.

### The commands that differ

The commands that one path needs and the other does not:

```sh
# jump host only
sudo apt update
sudo apt install -y git python3 openssh-client
python3 -I ./holodeck-startup-shutdown shutdown --execute --leave-router    # optional
python3 -I ./holodeck-startup-shutdown start --execute --leave-router       # optional

# holorouter only
ssh root@<holorouter>
nohup python3 -I ./holodeck-startup-shutdown shutdown --execute --yes > run.out 2>&1 &
ssh -L 8765:127.0.0.1:8765 root@<holorouter>      # from the machine with the browser
```

The holorouter needs neither `apt` nor `--leave-router`: Photon OS 5 already ships git, Python and OpenSSH, and the tool never powers off or on the machine it runs on.

### Files, outer password and updates

The config goes to `~/.config/holodeck-startup-shutdown/config.toml` and holds no passwords. The inventory, the shutdown record and the log go to `~/.local/state/holodeck-startup-shutdown/`.

The plain commands take the outer password from `HSS_OUTER_PASSWORD`, or from a file that only your user can read, named by `password_file` under `[outer]` in the config. The menu asks for it once per session.

Every menu entry is also a plain command, for example `init`, `plan`, `status`, `health`, `services` and `web`. The steps and the Broadcom document or KB behind each one are in [docs/steps.md](https://github.com/sorinplaton/holodeck-startup-shutdown/blob/main/docs/steps.md).

To update a clone, run `git pull` in it; a ZIP copy is updated by a new download. To remove it, delete the clone and the two directories above.

## First run: the setup

Started with no arguments at a terminal, the tool shows a menu. On the first run it offers the setup.

The screenshots in this section come from [the recorded run](#the-recorded-run).

**Entered on the jump host** (same command on the holorouter):

```sh
python3 -I ./holodeck-startup-shutdown            # menu; the setup alone is the init command
```

On the holorouter the setup skips its last question, because the router is always left alone there.

![The first run of holodeck-startup-shutdown: a disclaimer, a note that the setup asks where the Holodeck VMs run and for SDDC Manager's admin@local password, and the question Run the setup now](/images/holodeck-power/first-run.webp)

The setup asks where the Holodeck VMs run (an ESXi host or a vCenter), its address, the user and the password. The password is typed at a hidden prompt and is not stored; the setup logs in once to check it. With a vCenter as the outer target, it also asks whether a start keeps each nested host on its physical host. Next come the holorouter address, the offer to get the passwords from SDDC Manager, the SDDC Manager FQDN, the API user (`admin@local` by default) and its password. What the setup does with that login is described [below](#how-the-setup-retrieves-the-passwords). An extra passwords file already listed in the config, holding a password changed since the export such as a vCenter root password, is kept and read first.

The last four questions set the behaviour: whether to start VCF Automation at start, whether to allow automatic repairs (a vpxd, spherelet or Supervisor VM restart), whether to allow forced power-offs, and whether to leave the holorouter alone. This run answered yes, yes, no and no.

![The setup questions: outer target vcenter at 10.0.6.21, the administrator login checked, nested hosts kept on their DRS rule host, the holorouter address, the passwords fetched from SDDC Manager (42 credentials of 24 components written to ~/vcf-passwords.json), then VCF Automation yes, repairs yes, forced power-offs no, holorouter not left alone](/images/holodeck-power/setup.webp)

### How the setup retrieves the passwords

Besides the outer target's password, the setup needs one SDDC Manager login: the FQDN, the API user and the password asked above, the password typed at a hidden prompt. With that login it does four things:

1. It resolves the SDDC Manager FQDN through the lab DNS on the holorouter.
2. It asks SDDC Manager for a token as that user (`POST /v1/tokens`).
3. It reads SDDC Manager's credential store (`GET /v1/credentials`), every page.
4. It writes the accounts that have a password, and the login it used, to `~/vcf-passwords.json`, readable by the user only (mode 600).

On this lab the file holds 42 credentials for 24 components. Every command then reads the passwords from that file at run time. The tool keeps no other copy.

The setup can also run without prompts. With the outer password in `HSS_OUTER_PASSWORD` and the `admin@local` password in `HSS_SDDC_PASSWORD`, `init --yes` fetches the passwords the same way. A first run also needs the outer address as an option, because it has no default:

```sh
export HSS_OUTER_PASSWORD='...' HSS_SDDC_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown init --yes --outer-url <address>
```

- `HSS_OUTER_PASSWORD`: the password of the outer target, the ESXi host or vCenter that runs the Holodeck VMs.
- `HSS_SDDC_PASSWORD`: the `admin@local` password of SDDC Manager.
- `--outer-url`: the address of the outer target, an IP address or a name, for example `--outer-url 10.0.6.21`. The tool uses it to power the Holodeck VMs (the holorouter and the nested ESXi hosts) off and on.
- `--yes`: every other question takes its default. The defaults for the outer target are a vCenter and the user `administrator@vsphere.local`. `--outer-kind esxi` switches to a single ESXi host with the user `root`, and `--outer-user` names another user.

### The passwords file

The setup writes the file. After a password rotation, `passwords-export` writes it again, and overwrites an existing file only with `--force`. At a terminal it asks for the SDDC Manager FQDN or address (the one in the config, else `sddcmanager-a.site-a.vcf.lab`), the API user (`admin@local`) and the password; Enter keeps a default:

```sh
python3 -I ./holodeck-startup-shutdown passwords-export --force
```

In a script, `--yes` skips the questions: the tool takes `--sddc` and `--user` or their defaults, the password from `HSS_SDDC_PASSWORD`, and writes `--out` (by default `~/vcf-passwords.json`):

```sh
HSS_SDDC_PASSWORD='...' python3 -I ./holodeck-startup-shutdown passwords-export --yes --sddc sddcmanager-a.site-a.vcf.lab --out ~/vcf-passwords.json --force
```

`passwords-export` makes the two SDDC Manager API calls [described above](#how-the-setup-retrieves-the-passwords). The same calls with curl give a file the tool reads as is. They need `curl` and `jq`. `curl -sk` is silent and accepts the lab certificate without checking it, the dots stand for the `admin@local` password, `jq -r .accessToken` takes the token out of the answer, and `umask 077` makes the file readable by its owner only:

```sh
SDDC=sddcmanager-a.site-a.vcf.lab
TOKEN=$(curl -sk -X POST "https://$SDDC/v1/tokens" -H 'Content-Type: application/json' \
  -d '{"username":"admin@local","password":"..."}' | jq -r .accessToken)
(umask 077; curl -sk "https://$SDDC/v1/credentials" -H "Authorization: Bearer $TOKEN" > ~/vcf-passwords.json)
```

On this lab the answer lists 60 accounts: the ESXi hosts, the vCenters (root and the SSO administrator), the NSX Managers and the NSX Edges. Service accounts come back without a password and are ignored. SDDC Manager does not store its own `root` and `vcf` accounts, VCF Operations `admin`, or `vmware-system-user` on the VCF runtime nodes. For those the tool uses the Holodeck default password, `VMware123!VMware123!`. If yours differ, they go in a second file with the same layout, which the tool reads first. On the command line: `init --passwords extra.json --passwords export.json`.

In a browser, the VCF Installer shows each generated password during the deployment, with a copy button and a note that it cannot be seen again afterwards. After the deployment Broadcom documents no page that shows them: in VCF 9.0 the VCF Operations Fleet Management passwords page lists the accounts without their values (KB 410920), so the API is the way to rebuild the file. In a Holodeck lab every component starts with the password from the Holodeck configuration, `VMware123!VMware123!` by default.

### Leaving the holorouter alone

By default a shutdown from a jump host powers the holorouter off last and a start powers it on first. With `leave_router = true` under `[behaviour]` in the config, a yes to the setup question, or `--leave-router` on `shutdown` and `start`, the tool never powers the router off or on. A start then needs the router running and refuses if it does not answer DNS.

Without `--execute`, `shutdown` only prints its plan, and the end of that plan shows what happens to the router. The three cases below use the same lab and the same 22-step plan. Only the last lines differ.

**Entered on the jump host**, the router included (the default):

```bash
python3 -I ./holodeck-startup-shutdown shutdown
```

```text
  22. vSAN: resync 0, then vSAN Shutdown Cluster (the vSphere Client wizard, VCF 9.1); it also shuts down vc-mgmt-a; hosts holo-esx-01a, holo-esx-02a, holo-esx-03a, holo-esx-04a

last: holorouter-9.1.0.0912
```

The router VM is powered off after the last step, through the outer vCenter.

**Entered on the jump host**, the router left alone:

```bash
python3 -I ./holodeck-startup-shutdown shutdown --leave-router
```

```text
  22. vSAN: resync 0, then vSAN Shutdown Cluster (the vSphere Client wizard, VCF 9.1); it also shuts down vc-mgmt-a; hosts holo-esx-01a, holo-esx-02a, holo-esx-03a, holo-esx-04a

last: -
The holorouter stays on: leave_router is set.
```

**Entered on the holorouter**, with no option:

```bash
python3 -I ./holodeck-startup-shutdown shutdown
```

```text
  22. vSAN: resync 0, then vSAN Shutdown Cluster (the vSphere Client wizard, VCF 9.1); it also shuts down vc-mgmt-a; hosts holo-esx-01a, holo-esx-02a, holo-esx-03a, holo-esx-04a

last: -
The holorouter stays on: the tool runs on the holorouter.
```

On the holorouter the tool detects that the router address is its own machine and leaves it alone without being asked, so `--leave-router` changes nothing there. The plan of `start` follows the same rule: its first step names the router VM when the tool powers it on, and reads `1. router: left alone (...); it must be running` when it does not.

## The recorded run

The run below was recorded on a Holodeck lab with VCF 9.1:

| Domain | Content |
| --- | --- |
| Management `mgmt-a` | 4 nested hosts, vSAN, a Supervisor with one VKS cluster, the VCF services runtime (7 nodes when the run began), VCF Automation (1 node), VCF Operations, SDDC Manager, NSX Manager, two NSX edges |
| Workload `wld01-a` | 3 nested hosts, vSAN, a Supervisor with two VKS clusters, two NSX edges; its vCenter and NSX Manager run in the management domain |
| Workload `wld03-a` | off during the whole run (an NSX Federation location); the tool leaves it off |

The nested hosts run on a vCenter with two Dell servers, and the tool runs on a Linux jump host that reaches the lab through the Holodeck router.

| Phase | Result |
| --- | --- |
| Setup and discovery | 2 domains, 2 Supervisors, 3 VKS clusters, 2 VCF runtimes |
| Health check | everything that is on answers |
| Shutdown | no error; only the vSphere Pods forced off |
| Start | both Supervisors, both runtimes and all VKS clusters back |
| Health check | everything that is on answers |

## Discovery

Discovery is read-only. It asks SDDC Manager for the domains, clusters, hosts and NSX Managers, each vCenter for its Supervisor and VKS clusters, and the outer vCenter for the Holodeck VMs. It also lists what it does not manage: nested hosts in no domain, which it leaves as they are, and NSX appliances that SDDC Manager does not know, such as an NSX Federation Global Manager, which it stops and starts as plain VMs. Discovery logs in to the outer target too, so the plain command needs the outer password, in `HSS_OUTER_PASSWORD` or in the `password_file` of the config.

In this run the discovery was part of the setup. Later it is menu entry 8, or the plain command.

**Entered on the jump host** (same command on the holorouter):

```sh
python3 -I ./holodeck-startup-shutdown discover
```

![The discovery result: the management domain with 4 hosts and a Supervisor RUNNING/READY with one VKS cluster, wld01-a with 3 hosts and two VKS clusters, wld03-a with its vCenter off, the VCF services runtime with 7 nodes, VCF Automation with 1 node, VCF Operations, the three nested hosts in no domain left as they are, and two NSX appliances not in SDDC Manager stopped and started as plain VMs](/images/holodeck-power/discovery.webp)

The result is saved as an inventory. The setup then prints the shutdown plan (read-only) and opens the menu.

![The menu: plan, shut down, start, start after a power cut, status and health check, VCF runtime services, Supervisor check and fixes, VKS reactivation, discovery, setup, web page and quit](/images/holodeck-power/menu.webp)

## Health check before the shutdown

**Entered on the jump host** (same command on the holorouter):

```sh
python3 -I ./holodeck-startup-shutdown status
python3 -I ./holodeck-startup-shutdown health
```

Menu entry 5, used in this run, runs both: `status`, then `health`, which sends each appliance a request it has to answer: a vCenter login, the Supervisor's config and Kubernetes status, the NSX cluster status, the VCF Operations cluster state and an SDDC Manager API call. For each VCF runtime it calls the runtime's own API and checks that the runtime has recovered from its last start: nodes Ready, none cordoned, no power-off marker. For each VKS cluster it checks the cluster and every node.

![The health check before the shutdown: the outer VMs on, then vCenter, Supervisor and NSX ok for both domains, VCF Operations ONLINE, SDDC Manager answering, both VCF runtimes recovered, the three VKS clusters Provisioned with every node Ready, and All answering](/images/holodeck-power/health-before.webp)

### The VCF runtime services

`health` also lists every service inside the VCF management services runtime and VCF Automation, and the `services` command (menu entry `s`, or the Check services button on the web page) shows them in detail. It reads the runtime API on port 5480 with the same account as the runtime's shutdown, without SSH. For each service it reports the status and version, plus the result of the health checks the runtime runs on itself. It also lists the nodes with their conditions: Ready, disk, memory or PID pressure, I/O errors, XFS shutdown and kernel deadlock.

**Entered on the jump host** (same command on the holorouter):

```sh
python3 -I ./holodeck-startup-shutdown services
```

A service that is not Running, a failing critical check or a node in trouble counts as down. A failing noncritical check is a warning: it is listed, and it never blocks a shutdown or fails a start. On this lab, which runs VCF 9.1.2, the services check found the eleven services Running and 42 of 43 checks passing. The one failure was a noncritical fluentd check. VCF Automation was off during this check:

```text
VCF management services (vsp-01a): WARN  11/11 services Running, 42/43 checks pass (0 critical, 1 noncritical failing), 8/8 nodes healthy
  API on 10.1.1.141
  vsp                      warn   Running, 9.1.2.0.25927683, 27 check(s); noncritical check platform-statefulsets-fluentd-core failing (601x): ...
  ops-logs                 ok     Running, 9.1.2.0.25946738, 0 check(s)
  ...
  vcf-fleet-lcm            ok     Running, 9.1.2.0.25936692, 1 check(s)
  vcf-obs-data-platform    ok     Running, 9.1.2.0.25946711, 12 check(s)
  vcf-sddc-lcm             ok     Running, 9.1.2.0.25936689, 1 check(s)
  vidb                     ok     Running, 9.1.2.0.25924814, 2 check(s)
  nodes                    ok     8 node(s) Ready, no problem condition

VCF Automation (auto-platform-a): OFF  no node VM powered on
```

## Shutdown

This run used menu entry 2. With the answers given here, it is the same as this command.

**Entered on the jump host** (same command on the holorouter, where the router stays on at the end):

```sh
python3 -I ./holodeck-startup-shutdown shutdown --execute --require-healthy
```

The menu entry shows the plan first, then asks its questions: check health first and refuse if something is not healthy (default yes, `--require-healthy`), force a VM off when its clean shutdown does not finish (default no, `--allow-force-off`), and back up the NSX Managers and SDDC Manager first (default yes; a no adds `--no-backups`). On a jump host whose config does not already leave the router alone, a last question offers to leave the holorouter running (default no, `--leave-router`). A typed confirmation comes last.

![The shutdown questions: health check first, no forced power-off, NSX and SDDC Manager backups, and the holorouter not left running](/images/holodeck-power/shutdown-questions.webp)

The workload domain goes first, then the management domain, in the order of the VCF 9.1 documentation.

### VKS and the Supervisors

Every VKS node is cordoned, the Supervisor service (wcp) stops on the vCenter, and every VKS cluster is paused. The vSAN object repair timer is raised to 1,440 minutes for the outage, so a host that comes back late does not trigger a rebuild.

![The VKS preparation: the nodes of demo-vks-cluster, overlay-public and mon-mgmt cordoned, wcp stopped on both vCenters, the three clusters paused and the vSAN object repair timer raised from 60 to 1440 minutes](/images/holodeck-power/shutdown-vks.webp)

### The workload domain

The Supervisor control plane, the VKS workers and control planes, the vSphere Pods (forced off: they have no guest OS), the NSX edges and the domain's NSX Manager stop in that order. For a workload domain with a Supervisor, the VCF 9.1 documentation parks vSAN with `reboot_helper.py prepare` and maintenance mode, and the tool uses that method. The hosts power off once the vSAN cache has destaged, and the domain's vCenter stops last.

![The wld01-a shutdown: VKS workers and control planes, 21 vSphere Pods, the NSX edges and NSX Manager, vSAN prepared, the cache destaged, the hosts powered off, and the vCenter stopped last](/images/holodeck-power/shutdown-wld01.webp)

### VCF Automation

VCF 9.1 documents the power-off of VCF Automation only in the VCF Operations UI. At a terminal, the tool shows the exact path in that UI and waits, then checks the VMs. Typing `tool` hands the step back to the tool, which asks the runtime to shut its services down through its own API (Broadcom KB 440874) before the node stops. This run used `tool`.

![The VCF Automation step: the VCF Operations path Build, Lifecycle, VCF Management Components, Components, VCF Automation, Actions, State management, Power off; the answer tool; the runtime shutdown task submitted, running and succeeded; then the node shut down](/images/holodeck-power/shutdown-vcf-automation.webp)

### The management domain

The management domain's own Supervisor control plane, its VKS cluster and its 9 vSphere Pods stop before VCF Automation, in the same order as in the workload domain. After VCF Automation, the VCF Operations collector and the license server stop. The VCF services runtime shuts its services down through its API, then its nodes stop. VCF Operations goes offline before its node stops, and the NSX edges, the NSX Manager and SDDC Manager follow.

Just before the vSAN shutdown, the tool stops any VM still running. In this run it found a runtime node that the runtime's Cluster API had created during the shutdown. The vSAN Shutdown Cluster wizard, called through its API, stops vSAN, the management vCenter and the hosts. The router stops last, and the tool checks that every lab VM is off.

![The management domain shutdown: the VCF services runtime shutdown task succeeded, its nodes stopped, VCF Operations taken offline and stopped, edges, NSX Manager and SDDC Manager stopped, a stray runtime node stopped, the vSAN Shutdown Cluster with vc-mgmt-a, the router, and shutdown finished](/images/holodeck-power/shutdown-mgmt.webp)

## Start

This run used menu entry 3, which is this command.

**Entered on the jump host** (same command on the holorouter, which is already running and is not powered on):

```sh
python3 -I ./holodeck-startup-shutdown start --execute
```

The menu entry shows the plan, then asks whether to also start VCF Automation (`--with-automation`) and whether to allow repairs (`--allow-repairs`). Both are also settings of the setup.

The start replays the shutdown record in reverse and starts only what was running at shutdown.

![The start plan: the router, then mgmt-a with its hosts, the management vCenter starting on its own, the vSAN Restart Cluster and every recorded VM by tier, then wld01-a with reboot_helper recover, and the final checks](/images/holodeck-power/start-plan.webp)

### The management domain

The hosts power on, and each nested host stays on the physical server that its DRS VM-to-host rule names. The management vCenter starts by itself on its host, as the vSAN wizard arranged. Once the vCenter's vSAN health service answers, Restart Cluster brings vSAN back and turns HA on.

SDDC Manager starts next, then NSX Manager (the tool waits for the cluster to be STABLE), the edges, VCF Operations (brought back ONLINE) and the VCF services runtime: its control plane node first, then its workers. A runtime node created after the shutdown record was taken is started too; left off, it would keep the runtime waiting forever (Broadcom KB 440862). VCF Automation gets the same VCF Operations UI step as at shutdown.

![The management domain start: hosts on, the management vCenter starting by itself, the vSAN Restart Cluster, SDDC Manager, NSX STABLE, edges, VCF Operations online, the runtime control plane then workers, and the VCF Automation UI step](/images/holodeck-power/start-mgmt.webp)

### The workload domain

The domain's vCenter starts first, then its hosts, each moved to the server its DRS rule names. vSAN comes back with `reboot_helper.py recover`. At boot the hosts start maintenance-mode tasks that can hang. The tool cancels those it can and restarts vpxd for the rest (an allowed repair) before it turns HA on. NSX Manager and the edges start next.

Before the Supervisor starts, every powered-off VM on an NSX segment gets its NSX port on its host. Then wcp starts, and the Supervisor control plane is powered on from its host, as the VCF 9.1 documentation describes. The VKS clusters are unpaused and their nodes uncordoned.

![The wld01-a start: vCenter, hosts moved by their DRS rule, reboot_helper recover, vpxd restarted for the boot tasks, HA, NSX STABLE, edges, NSX ports for 12 VMs, wcp, the Supervisor control plane powered on from its host, RUNNING/READY, and the VKS clusters unpaused and uncordoned](/images/holodeck-power/start-wld01.webp)

### Checks

The start ends with checks: clocks, vSAN (no congestion, cache destaged, nothing inaccessible), the repair timer back to 60 minutes, every appliance answering, both runtimes recovered, and a final health check of everything, VKS clusters included. The two warnings at the end come from a placement check: a Supervisor control plane VM on a busy nested host.

![The checks at the end of the start: clock skew, vSAN after the start, the repair timer restored, every appliance answering, both VCF runtimes recovered, the final health check, two placement warnings and start finished](/images/holodeck-power/start-checks.webp)

## Health check after the start

Menu entry 5 again.

**Entered on the jump host** (same command on the holorouter):

```sh
python3 -I ./holodeck-startup-shutdown status
python3 -I ./holodeck-startup-shutdown health
```

![The health check after the start: every appliance, both VCF runtimes and the three VKS clusters ok, and All answering](/images/holodeck-power/health-after.webp)

## Following the run on the web page

**Entered on the jump host** (on the holorouter, the same command plus an SSH tunnel):

```sh
python3 -I ./holodeck-startup-shutdown web

# only when the tool runs on the holorouter, from the machine with the browser
ssh -L 8765:127.0.0.1:8765 root@<holorouter>
```

Menu entry `w`, or the `web` command, serves a page on the machine where the tool runs (on 127.0.0.1, port 8765 by default) with the job, its current step, the shutdown record, the hosts of each domain and the live log. The page also has Shut down and Start buttons and the Supervisor diagnosis and fixes.

During the shutdown:

![The web page during the shutdown: job shutdown running, the current step, the shutdown record part way, wld01-a hosts on 0 of 3, mgmt-a hosts on 4 of 4, and the live log](/images/holodeck-power/web-shutdown.webp)

During the start:

![The web page during the start: job start running, waiting for the wld01-a Supervisor control plane, both domains' hosts on, and the live log of the start](/images/holodeck-power/web-start.webp)

## Repairs: supervisor-fix

`supervisor-fix` runs from a jump host or from the holorouter, with the same commands. In the menu it is entry 6, which shows the diagnosis and then offers to apply the suggested fixes. Given a domain name as discovery reports it (`wld01-a` and `mgmt-a` on this lab), it checks the Supervisor and the vCenter around it and changes nothing. The checks cover the vCenter API, NSX Manager and the edges, the wcp service, hanging host tasks, the HA agents, the NSX ports and adapters, the control plane VMs and their key, the Supervisor status and the VKS clusters. Each check prints as ok, WARN, FAIL or BLOCK with the fix id that addresses it, and the output ends with the list of suggested fixes.

With `--execute` the command applies the suggested fixes in a fixed order. `--fix ID[,ID]` applies only the fixes named and `--list-fixes` prints the ids. A fix that restarts vpxd, spherelet or the control plane VM also needs `--allow-repairs`, and `--yes` skips the confirmation. The command refuses while a shutdown or start job is running, and it does not repair while a check is blocking. After the fixes it runs the diagnosis again and reports either that every check passes or which checks still fail.

**Host maintenance-mode tasks.** Hosts powered off in maintenance mode start a `HostPowerMode::maintenance` task at boot that can hang. vCenter then counts the host as not active, and the HA agents do not install. The check fails when such a task has been running for more than five minutes. The `tasks` fix cancels the tasks that can be cancelled. If any remain, it runs `vmon-cli -r vpxd` (a vpxd restart) in the vCenter shell and waits for the vCenter API:

```sh
export HSS_OUTER_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown supervisor-fix wld01-a --execute --fix tasks --allow-repairs --yes
```

Without `--allow-repairs` the tool leaves vpxd alone and reports that a vpxd restart would clear the tasks.

**A Supervisor control plane waiting for its key.** After a vCenter upgrade that leaves the Supervisor on a version missing from the vCenter's catalog, wcp aborts every sync on that Supervisor before it uploads the control plane's key. At the next cold start the control plane VM boots and waits for the key: kubelet and etcd never start, the Supervisor stays CONFIGURING, and no restart of wcp, EAM, vpxd or the VM changes that. The `control plane key` check logs in to each running control plane VM and looks for a kubelet that is not active together with `Keys not present` in the `hypercrypt` journal. When it finds one, it searches the vCenter's `wcpsvc.log` for `supervisor version ... not found in catalog`. With that line the check is blocking and names the missing version. Without it the check fails and points to `wcpsvc.log`. The check has no fix id.

```sh
python3 -I ./holodeck-startup-shutdown supervisor-fix mgmt-a      # read-only diagnosis
```

A start runs the same check once the control plane VMs are powered on. When the key is missing, the start records an error for that Supervisor, skips the wait for RUNNING and READY, and goes on with the remaining steps.

## What the run shows

- The documented order and methods work on a Holodeck lab: the vSAN Shutdown and Restart Cluster wizard for the management domain, `reboot_helper.py` for a workload domain with a Supervisor, the runtimes' own shutdown API, and the Supervisor control plane powered on from its host.
- Over the whole cycle, only the vSphere Pods were forced off, because they have no guest OS.
- Some lab behaviour needs extra handling: a runtime that creates a node while it shuts down, hosts whose maintenance-mode tasks hang after a boot, and powered-off VMs on NSX segments that need their NSX port before the Supervisor starts. A Supervisor can also report WARNING for a few minutes while its system pods restart, so before a shutdown the health check repeats for up to 10 minutes before it refuses. The tool handles each case and logs it.
