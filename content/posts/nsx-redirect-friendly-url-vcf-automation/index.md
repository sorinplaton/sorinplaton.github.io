---
title: "A friendly URL for VCF Automation: why a CNAME fails and an NSX redirect works"
date: 2026-12-03
description: "Business users want to type a name such as automation-dev.company.com, not the infrastructure hostname of the Automation cluster. A DNS CNAME to the existing VIP was tested in the lab against VCF Automation 9.1. It fails twice: first on the certificate, then with an HTTP 404, because the ingress serves only its own FQDN. A small NSX load balancer that answers only with an HTTP redirect gives users the friendly name and leaves the product untouched. The post covers the build, the NSX objects, the traps met on the way and what to expect on an Aria Automation 8.x estate."
summary: "A CNAME to the VCF Automation VIP gives a certificate error, then a 404: the ingress serves only its configured FQDN. An NSX L7 virtual server on its own VIP, with a certificate for the friendly name and one redirect rule, sends users to the real URL with no change to Automation. Lab build on NSX 9.1.1, with the objects, the curl tests and the traps: Small edges do not run the load balancer, a new edge can fail its first registration, and HA admission control can refuse to power on edges that carry CPU reservations."
tags: ["VCF 9.1", "VCF Automation", "Aria Automation", "NSX", "Load Balancer", "DNS", "Certificates", "Field notes"]
categories: ["Field notes"]
showToc: true
tocOpen: false
images: ["/images/nsx-redirect-friendly-url-vcf-automation/fig-05-nsx-virtual-servers.webp"]
params:
  seoDescription: "Why a DNS CNAME to the VCF Automation VIP fails (certificate, then 404) and how an NSX L7 redirect virtual server gives users a friendly URL instead."
---

Automation portals tend to carry infrastructure names: a cluster FQDN built from a site code, a role and a number. Administrators read those names easily. Business users and developers who open the portal once a week do not, and they soon ask whether the portal could also answer on something like `automation-dev.company.com` while the infrastructure names stay as they are.

The first idea is usually a DNS CNAME from the friendly name to the existing load balancer VIP. In the lab that CNAME fails. What works is a small NSX load balancer whose only job is to redirect the friendly name to the real one.

The diagram shows the redirect path, from the friendly name typed in the browser to the VCF Automation login on the real FQDN.

![Logical view of the redirect. Top row, five numbered steps: 1 the user opens https://automation.site-a.vcf.lab; 2 DNS answers with the A record 10.1.240.10, the redirect VIP, not a CNAME; 3 an NSX L7 virtual server terminates TLS with the friendly-name certificate and its rule on the Host header returns 302; 4 the browser follows Location to https://auto-a.site-a.vcf.lab/; 5 VCF Automation serves the login on the real FQDN with a trusted certificate. Lower left, the new redirect service in NSX 9.1.1: DNS record, certificate from the lab CA, tier-1 t1-lb-automation with a Small load balancer on a Medium edge and the VIP in 10.1.240.0/28, and the two virtual servers on 10.1.240.10 with the redirect rule and no server pool. A dashed 302 arrow leads to the lower right, VCF Automation 9.1 unchanged: DNS for auto-a, an ingress that routes on the Host header and serves auto-a only, and what stays bound to the real FQDN: certificate SAN, OAuth redirect_uri and issuer, ingress routing. A yellow band sums up what the lab showed.](/images/nsx-redirect-friendly-url-vcf-automation/fig-01-redirect-logical.svg)

## The short answer

| Approach | Result in the lab | Change in Automation |
|---|---|---|
| CNAME to the Automation VIP | Certificate error, then HTTP 404 on every path | None, and no change in Automation would fix it |
| Friendly name on its own NSX VIP, HTTP redirect | 302 to the real URL, login works, certificate trusted | None |
| Rename the Automation FQDN | Not tested: the certificate, identity, Lifecycle and every integration follow the FQDN | Large, with an outage window |

## The lab

The lab runs VCF 9.1 in Holodeck. VCF Automation 9.1 answers on `auto-a.site-a.vcf.lab` (10.1.1.70). Its certificate, issued by the vCenter VMCA, has only that name and that IP in its SAN. The redirect is built from local objects in the NSX 9.1.1 Local Manager of the workload domain, which is part of an NSX Federation. The friendly name used for the test is `automation.site-a.vcf.lab`.

The same question comes up on Aria Automation 8.x, where three appliances sit behind an external load balancer VIP. VCF Automation 9.1 runs on its own Kubernetes platform with a built-in VIP, so it stands in for the product family and does not reproduce an 8.x cluster. What both share is the part tested here: one FQDN in the certificate, in the OAuth redirect URI and in the ingress.

## Test 1: a CNAME to the Automation VIP

A CNAME `automation-cname.site-a.vcf.lab` pointing at `auto-a.site-a.vcf.lab` was added in the lab DNS. The browser on the jump host trusts the vCenter VMCA root that signed the Automation certificate, so the real name loads with no warning. The alias gets a certificate error:

![Chrome showing "Your connection is not private" for https://automation-cname.site-a.vcf.lab with the error NET::ERR_CERT_COMMON_NAME_INVALID.](/images/nsx-redirect-friendly-url-vcf-automation/fig-02-cname-cert-warning.webp)

That was expected, since the certificate names `auto-a` only. Past the warning, the page returns a 404:

![Chrome showing "This automation-cname.site-a.vcf.lab page can't be found", HTTP ERROR 404, at the path /automation.](/images/nsx-redirect-friendly-url-vcf-automation/fig-03-cname-404.webp)

The ingress in front of VCF Automation routes on the HTTP `Host` header and serves only its configured FQDN. Every path tried under the alias answers 404. So does `/automation` on the bare IP, and so does a request with a rewritten `Host` header:

| Path | `auto-a.site-a.vcf.lab` | CNAME alias |
|---|---|---|
| `/` | 301 | 404 |
| `/automation` | 200 | 404 |
| `/provider` | 301 | 404 |
| `/tenant/` | 302 | 404 |
| `/oidc/` | 302 | 404 |

Each status in the table comes from a `curl` call of this form. **Entered on the jump host:**

```text
$ curl -sk -o /dev/null -w "%{http_code}" https://automation-cname.site-a.vcf.lab/automation
404
```

`-s` hides the progress output, `-k` skips the certificate check (the alias is not in the certificate), `-o /dev/null` discards the page body and `-w "%{http_code}"` prints only the HTTP status.

Adding the alias to the certificate would remove the warning but leave the 404. The login is tied to the one FQDN as well: the OAuth request that the portal sends carries `redirect_uri=https://auto-a.site-a.vcf.lab/automation` and the issuer `auto-a.site-a.vcf.lab`.

## Test 2: a redirect on its own NSX VIP

This approach leaves Automation alone. The friendly name gets its own small VIP on an NSX load balancer, with its own certificate, and that VIP answers every request with a redirect to the real URL. Users type or bookmark the friendly name, and the address bar then shows the real one.

### The NSX objects

| Object | Name | Settings |
|---|---|---|
| Tier-1 gateway | `t1-lb-automation` | Uplinked to the existing tier-0, route advertisement for connected subnets and LB VIPs |
| Segment | `seg-lb-automation` | `10.1.240.0/28`, connected to the tier-1 |
| Load balancer | `lb-automation` | Small, attached to the tier-1 |
| Certificate | `automation-friendly-name` | CN and SAN `automation.site-a.vcf.lab`, signed by a lab CA |
| Application profile | `http-friendly-redirect` | HTTP |
| Virtual server | `vs-automation-friendly-443` | L7 HTTP, 10.1.240.10:443, client SSL with the default-balanced profile and the certificate above, no server pool |
| Virtual server | `vs-automation-friendly-80` | L7 HTTP, 10.1.240.10:80, same rule |
| DNS | `automation.site-a.vcf.lab` | A record to 10.1.240.10 |

Neither virtual server needs a server pool, because no request is ever forwarded. The whole behaviour sits in one rule in the HTTP forwarding phase. **Excerpt of the virtual server object in the NSX Policy API of the Local Manager (the same `rules` list on both virtual servers):**

```json
"rules": [
  {
    "display_name": "friendly-to-canonical",
    "phase": "HTTP_FORWARDING",
    "match_strategy": "ANY",
    "match_conditions": [
      {
        "type": "LBHttpRequestHeaderCondition",
        "header_name": "Host",
        "header_value": "automation.site-a.vcf.lab",
        "match_type": "STARTS_WITH",
        "case_sensitive": false
      }
    ],
    "actions": [
      {
        "type": "LBHttpRedirectAction",
        "redirect_status": "302",
        "redirect_url": "https://auto-a.site-a.vcf.lab/"
      }
    ]
  }
]
```

`STARTS_WITH` lets the rule match a `Host` header that carries a port. With one VIP per friendly name the condition could be dropped. Keeping it lets several friendly names share one VIP, with one rule each. Use 302 while testing and move to 301 once the target is final, because browsers cache a 301.

In the NSX Manager UI the load balancer sits on its own tier-1:

![NSX Load Balancing, Load Balancers tab, under a banner recommending Avi Load Balancer: lb-automation, Server Load Balancer, Small, attached to t1-lb-automation, two virtual servers, status Success.](/images/nsx-redirect-friendly-url-vcf-automation/fig-04-nsx-lb-service.webp)

The two virtual servers share the VIP:

![NSX Virtual Servers filtered on "friendly": vs-automation-friendly-443 and vs-automation-friendly-80, both 10.1.240.10, L7 HTTP, on lb-automation, with no server pool.](/images/nsx-redirect-friendly-url-vcf-automation/fig-05-nsx-virtual-servers.webp)

The 443 virtual server carries the application profile, the SSL configuration and the single rule in the request forwarding phase:

![The vs-automation-friendly-443 row expanded: application profile http-friendly-redirect, persistence deactivated, SSL configuration set, and Load Balancer Rules with 1 rule in the Request Forwarding phase and 0 in the other phases.](/images/nsx-redirect-friendly-url-vcf-automation/fig-06-nsx-vs-rules.webp)

### The result

Both ports answer with the redirect, and the certificate verifies against the lab CA. **Entered on the jump host:**

```text
$ curl -sI http://automation.site-a.vcf.lab/
HTTP/1.1 302 Moved Temporarily
Location: https://auto-a.site-a.vcf.lab/

$ curl -sI --cacert demo-ca.crt https://automation.site-a.vcf.lab/
HTTP/1.1 302 Moved Temporarily
Location: https://auto-a.site-a.vcf.lab/
```

`-I` asks for the response headers only, and `--cacert demo-ca.crt` checks the certificate against the lab CA file (`demo-ca.crt` in the current directory) instead of the system trust store.

In the browser, `https://automation.site-a.vcf.lab/` lands on the VCF Automation login, with a trusted certificate at each step:

![Chrome on the VCF Automation login page (Organization name, Continue) at auto-a.site-a.vcf.lab/login, reached by opening the friendly name.](/images/nsx-redirect-friendly-url-vcf-automation/fig-07-friendly-lands-login.webp)

Automation was not touched. Its certificate and identity settings stay as they were, so nothing needs redoing at the next upgrade or certificate renewal.

## Traps met on the way

**Small edges do not run the NSX load balancer.** The workload domain edges in this lab are Small. The load balancer was created and realized, but its status stayed UNKNOWN. The fix was a Medium edge (4 vCPU, 8 GB), `edge-lb-01a`, in its own one-node edge cluster, used only by the redirect tier-1. The tier-1 can live on a different edge cluster from the tier-0; traffic between them crosses the overlay.

**A new edge can fail its first registration.** On a busy host the new edge booted, tried to register, logged `NAPI server is not ready, unable to register with manager` and did not try again. NSX showed it as `REGISTRATION_PENDING` for about half an hour. A reboot of the edge VM ran the registration again, and the edge joined within minutes.

**HA admission control can refuse NSX edges.** Edges deployed with a CPU reservation (4200 MHz each here) can be refused at power-on when the cluster's reservations are already spent: `Insufficient resources to satisfy configured failover level for vSphere HA`. The new edge was deployed with no reservation. The existing ones needed theirs lowered before they would start again.

**The VIP needs a route.** The tier-0 here redistributes only connected and static tier-1 routes, not LB VIPs. Placing the VIP inside a segment connected to the tier-1 (`10.1.240.0/28`, VIP `.10`) gets it advertised without touching the tier-0. The other option is to add LB VIP redistribution on the tier-0.

**NSX recommends Avi.** The NSX Manager UI shows a banner recommending Avi Load Balancer. The NSX load balancer still handles a redirect-only virtual server, and the same rule should map to an Avi virtual service with an HTTP redirect policy.

## What to expect on an Aria Automation 8.x estate

Aria Automation 8.x was not tested here. The lab results line up with how an 8.x cluster is built: one load balancer FQDN set at deployment, a certificate whose SAN carries that FQDN and the node names, and an Identity Manager (Workspace ONE Access) registration with redirect URIs on that FQDN. A CNAME to the VIP inherits all three. The expected outcome for each approach:

- **CNAME only:** a certificate warning, then a login that either fails on a redirect URI mismatch or sends users back to the infrastructure FQDN.
- **CNAME plus an extra SAN:** the warning goes away, but the identity binding stays. Every certificate renewal through Aria Suite Lifecycle must keep the extra SAN.
- **Redirect VIP:** should behave as in the lab, because the redirect never reaches the appliances. On NSX it needs an L7 virtual server on a separate IP, since an L4 TCP and an L7 HTTP virtual server cannot share the same IP and port.
- **Renaming the cluster FQDN:** a planned change, prepared with Broadcom support.

For users, the friendly name becomes the entry point and the bookmark. Support staff should keep quoting the real FQDN, which is what the address bar shows once the redirect has run.

## Clean-up

Everything built for the test can be removed in reverse order: the DNS records, the two virtual servers, the load balancer, the application profile, the certificate, the segment, the tier-1, the edge cluster and the Medium edge. The redirect itself changed nothing else in NSX or in Automation.
