---
title: "VCF 9.1: a local software depot for a VCF instance in another region"
date: 2026-12-22
description: "In a VCF 9.1 fleet every instance pulls its binaries through the software depot on the first instance. This runbook gives a second instance in another region its own software depot, pointed at a local offline depot appliance, so upgrades stop crossing the WAN."
summary: "A VCF 9.1 fleet has one software depot by default, on the first instance. This runbook adds a second offline depot appliance in the remote region, deploys a secondary software depot into the remote VCF instance from VCF Operations, and points it at the local appliance. One figure, six steps, and the checks that prove where the traffic goes."
tags: ["VCF 9.1", "Offline depot", "ODA", "Software depot", "VCF Operations"]
categories: ["Runbooks"]
showToc: true
tocOpen: false
images: ["/images/second-software-depot/fig-01-depot-b.svg"]
params:
  seoDescription: "Runbook: give a remote VCF 9.1 instance its own secondary software depot, pointed at a local offline depot appliance, so binaries stop crossing the WAN."
---

In a VCF 9.1 fleet, every instance pulls its binaries through one software depot on the first instance. Once a second instance sits in another region, each upgrade drags a 9.7 GB vCenter ISO and an 8.3 GB NSX appliance across the WAN ([sizes](https://blogs.vmware.com/cloud-foundation/2026/11/16/building-a-vcf-9-1-installer-depot-offline-without-a-download-token/)). The fix is a second software depot inside the remote instance, pointed at an offline depot in the same region.

The first offline depot is assumed to work already ([ODA migration post](/posts/vcf-91-offline-depot-migration/)).

*Steps 4 and 5 follow the Broadcom documentation and are not lab-tested yet.*

## Two things are called a depot

The offline depot is the web server you build: the Offline Depot Appliance (ODA) on Holodeck. The software depot is a VCF 9.1 service that proxies it for the instances assigned to it.

| | Offline depot (ODA) | Software depot |
|---|---|---|
| Who builds it | You | VCF Operations deploys it |
| Where it runs | A VM on your network | A pod on the VCF services runtime |
| Who talks to it | The software depot | SDDC Manager, vCenter and fleet lifecycle |
| How many | As many as you build | One per fleet by default, plus optional secondary depots. One assigned per instance. |

## What changes for instance B

Instance B joins the fleet on software depot A, which pulls from ODA A. After the change it pulls from software depot B, which pulls from ODA B.

![Two dashed zones side by side. On the left, region A, already in place: ODA A feeds software depot A, the fleet-level depot inside VCF instance A, which serves SDDC Manager, vCenter and VCF Operations. On the right, region B, added in this post: ODA B, built like ODA A and filled from it by a line labelled step 2, feeds software depot B inside VCF instance B, which serves SDDC Manager and vCenter of instance B. The link from ODA B to software depot B carries steps 3 and 5: reachable from the runtime IP pool, Offline Depot mode with the ODA B URL. A dashed line from VCF Operations in instance A to software depot B is step 4, the deploy.](/images/second-software-depot/fig-01-depot-b.svg)

Grey parts already exist. The numbers are the steps below.

Broadcom's trigger for a secondary depot is latency above 150 ms to the first instance's depot ([Deploy a Secondary Software Depot Instance](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/manual-adding-vcf-components-post-deployment/deploy-an-additional-software-depot.html)). If instance B is not deployed yet, bring it up with its VCF Installer pointed at ODA B, then follow the same steps.

## Step 1: Build ODA B

Same build as ODA A, with four differences:

- Network: reachable from instance B's VCF services runtime IP pool. The software depot pod opens the connection, so firewall rules for SDDC Manager do not cover it ([KB 449100](https://knowledge.broadcom.com/external/article/449100/vcf-91-component-installation-fails-with.html)).
- DNS: forward and reverse records, for example `oda-b.site-b.vcf.lab`.
- Skip Binary Download: ticked. ODA B is filled from ODA A.
- Protocol: same as ODA A. The default is HTTP on port 80 without authentication.

## Step 2: Fill ODA B from ODA A

Clone ODA A onto ODA B with the [ODA migration runbook](/posts/vcf-91-offline-depot-migration/), steps 0 to 5: the `scp` pull, the file rights and nginx on port 80. Nothing is downloaded from Broadcom again.

**From region B**, expect `200`:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://oda-b.site-b.vcf.lab/PROD/metadata/manifest/v1/vcfManifest.json
```

## Step 3: Open the path from instance B

Check that instance B's runtime IP pool reaches ODA B on port 80 or 443, that the name resolves, and that the VCF services runtime is running (**Build → Lifecycle → VCF Management → Components**).

Plain HTTP needs no certificate work. For HTTPS, the certificate needs the FQDN and the IP as SANs ([KB 438066](https://knowledge.broadcom.com/external/article/438066)), and Broadcom's procedure imports it into SDDC Manager B first, as root:

```bash
openssl s_client -connect oda-b.site-b.vcf.lab:443 -showcerts </dev/null | openssl x509 -out /tmp/oda-b.crt
STOREPASS=$(cat /etc/vmware/vcf/commonsvcs/trusted_certificates.key)
keytool -importcert -alias oda_b -file /tmp/oda-b.crt \
  -keystore /etc/vmware/vcf/commonsvcs/trusted_certificates.store -storepass "$STOREPASS" -noprompt
systemctl restart lcm
```

## Step 4: Deploy software depot B

Deploying the depot also assigns it to the instance ([Deploy a Secondary Software Depot Instance](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/manual-adding-vcf-components-post-deployment/deploy-an-additional-software-depot.html)).

1. In VCF Operations, as an Administrator, select **Build → Lifecycle → VCF Management**.
2. On the **Components** tab, select **Add Component → Software depot**.
3. Select a version and instance B.
4. Click **Deploy**.

Instance B now uses software depot B, which has no source yet.

## Step 5: Point software depot B at ODA B

1. Select **Build → Software Depot**, pick software depot B and click **Edit**.
2. Select **Offline Depot** and click **Next**.
3. Enter the ODA B URL, for example `http://oda-b.site-b.vcf.lab`. Turn on **Authentication** only if ODA B needs it.
4. Click **Finish**.

If the wizard refuses plain HTTP, use the API ([William Lam](https://williamlam.com/2026/05/vcf-9-1-new-http-offline-depot-support-for-vcf-installer-fleet-depot-service.html)). The depot's FQDN is on the **Build → Software Depot** page.

```
POST https://<vcf-management-services-fqdn>/api/v1/identity/token
     form: grant_type=password, username, password      -> access_token

PUT  https://<software-depot-B-fqdn>/depot-service/api/depot/v1/connectivity
     Authorization: Bearer <access_token>
     {"depotConfiguration":{"depotType":"OFFLINE","url":"http://oda-b.site-b.vcf.lab:80"}}
```

## Step 6: Check that instance B pulls from ODA B

- [ ] **Build → Software Depot** shows software depot B in Offline Depot mode with the ODA B URL.
- [ ] On ODA B, `tail -f /var/log/nginx/access.log` shows requests from instance B's runtime IP pool when you refresh the depot or download a bundle.
- [ ] On SDDC Manager B, `grep content-gateway /var/log/vmware/vcf/lcm/lcm-debug.log | tail` shows requests answered with 200 ([KB 452142](https://knowledge.broadcom.com/external/article/452142/metadata-sync-task-for-depot-in-sddc-man.html)).
- [ ] ODA A's access log shows nothing new from instance B.

## Going back, and sharing the depot

Both go through the **Components** tab: open an instance's **Software depot**, then **Actions → Assign to VCF Instance** ([Assign a Software Depot to VCF Instances](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/lifecycle-management/binary-management-for-vmware-cloud-foundation/add-the-fleet-depot-service-to-vcf-instances.html)). Assign depot A to instance B to go back. Assign depot B to another region B instance to share it.

For a new release or patch, repeat step 2.

## When it does not sync

| Symptom | Likely cause | Fix |
|---|---|---|
| `VCFMS-PRECHECK-URL-003` with a 404 | The runtime IP pool cannot reach the ODA | Open the firewall ([KB 449100](https://knowledge.broadcom.com/external/article/449100/vcf-91-component-installation-fails-with.html)) |
| Connected, but no versions listed | HTTPS certificate without SANs | Reissue it ([KB 438066](https://knowledge.broadcom.com/external/article/438066)) |
| 403 or 404 on bundles | Ownership or permissions on `PROD` | Redo step 2 ([KB 452800](https://knowledge.broadcom.com/external/article/452800/permissions-and-bundlenotfoundexception.html)) |
| ESX sync goes to the wrong depot | HTTP set through the old properties file | Use the API ([KB 441579](https://knowledge.broadcom.com/external/article/441579/esxi-component-synchronization-fails-con.html)) |

## References

- [Binary Management for VMware Cloud Foundation 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/lifecycle-management/binary-management-for-vmware-cloud-foundation.html)
- [Configure a Software Depot Connection Mode](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/lifecycle-management/binary-management-for-vmware-cloud-foundation/connect-sddc-manager-to-a-software-depot-for-downloading-bundles.html)
- [Holodeck Offline Depot Appliance](https://vmware.github.io/Holodeck/offline_depot)
