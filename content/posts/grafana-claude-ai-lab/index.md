---
title: "Claude in a lab Grafana: alerts that explain themselves"
date: 2026-12-04
description: "The Grafana LLM app with Anthropic Claude on a self-hosted Grafana that watches a VCF Holodeck lab: installed from Git, with the API key in a single Kubernetes Secret, and four uses that work today. Alerts reach the phone with an explanation, a morning report sums up the last 24 hours, a question box answers in plain words from Prometheus, and Grafana's own editors write titles and descriptions. What it does well, where it slips, and what self-hosted Grafana does not have."
summary: "Claude through the Grafana LLM app on the lab's monitoring stack: alerts pushed to the phone with an explanation built from live metrics, a daily lab report, a question box that writes and checks its own PromQL, and Grafana's Auto-generate buttons. The setup from Git, the real outputs and the pitfalls."
tags: ["Grafana", "Claude", "Anthropic", "AI", "Prometheus", "Alertmanager", "Holodeck", "VKS", "GitOps", "ntfy"]
categories: ["Field notes"]
showToc: true
tocOpen: false
params:
  seoDescription: "Claude in a self-hosted Grafana for a VCF lab: AI-explained alerts on the phone, a daily lab report, Auto-generate. Setup from Git and pitfalls."
---

The [previous post](/posts/vcf-lab-monitoring-argocd/) built Grafana and Prometheus for the Holodeck lab, and ended on a lesson: alerts need somewhere to go. This one adds the delivery, then connects Grafana to a model. Claude, through the Grafana LLM app, now explains alerts before they reach the phone, writes a short lab report every morning, answers questions about the lab from Prometheus, and fills in titles and descriptions in Grafana's editors.

The API key lives in a single Kubernetes Secret that Grafana reads. Everything else, including the lab console on the jumphost, reaches Claude through Grafana with a read-only Grafana token.

![The lab console's alert webhook and morning report reach Claude through the Grafana LLM app with a read-only Grafana token; Grafana's editors use the same plugin; the Anthropic API key exists only in the Secret grafana-llm](/images/grafana-ai/claude-through-grafana.svg)

## The best example first

A test alert, shaped exactly like the real `LabR740CpuHigh` rule, went through Alertmanager to the phone. Before the push, the console asked Claude what the alert meant and sent the lab's live numbers with the question. The answer:

> This looks like a test/stale firing: actual R740 CPU load is 64% right now (well under the ~100% danger zone), but its hottest CPU core is already at 95C, which is its own risk for thermal throttling or shutdown independent of the CPU% issue, while the real overload right now is the R730xd at 108%.
>
> First check R740 cooling/airflow (fans, filters, ambient temp) given 95C at only 64% load, and confirm this alert isn't a leftover demo rule before taking any action on Federation or VCF Automation.

The alert said 104 %; the metrics said 64 %. The alert's summary did start with "TEST for the blog", which Claude may well have read, but its answer rests on the numbers. It trusted the metrics, flagged the alert as suspicious and pointed at the one real problem that evening, a CPU at 95 °C under a moderate load. An alert that only repeated its own summary would have sent someone to shut down the NSX Federation for nothing.

![ntfy on the phone: the morning report, then the CRITICAL LabR740CpuHigh test alert with Claude's explanation underneath](/images/grafana-ai/ntfy-ai-alert-and-report.webp)

*What the phone received: the morning report on top, the explained alert below it.*

## How an alert reaches the phone

![A Prometheus rule fires, Alertmanager calls the lab console's webhook with a bearer token, the console asks Claude through Grafana with the alert and the live numbers, and ntfy pushes the result to the phone](/images/grafana-ai/alert-to-phone.svg)

Six rules cover what has actually hurt this lab, with thresholds taken from its own history:

| Rule | Fires when | Why that threshold |
| --- | --- | --- |
| `LabExporterDown` | an exporter cannot read its iDRAC or vCenter for 10 min | on 2 December the dashboards went blind for hours |
| `LabR740CpuHigh` | R740 above 95 % of nominal CPU for 15 min | above ~100 % its nested vSAN disks time out |
| `LabR730xdCpuHigh` | R730xd above 125 % for 15 min | it runs at 100 to 120 % every day |
| `LabCpuTemperatureHigh` | a CPU above 98 °C for 15 min | the R740 sits at 80 to 100 °C |
| `LabVsanSpaceLow` | a vSAN datastore below 15 % free | below that, vSAN cannot rebuild after a disk group loss |
| `LabDatastoreSpaceLow` | another datastore below 10 % free | the True-NAS backing disks are excluded, they are full by design |

**One of the six rules, from the file `apps/monitoring/lab-alerts.yaml` in the Git repo:**

```yaml
- alert: LabR740CpuHigh
  expr: 100 * vmware_host_cpu_usage{vcenter=~"outer.*", host_name="10.0.6.5"} / vmware_host_cpu_max{vcenter=~"outer.*", host_name="10.0.6.5"} > 95
  for: 15m
  labels: {severity: critical}
  annotations:
    summary: "R740 CPU at {{ $value | printf \"%.0f\" }} % of nominal"
    description: "On 2 Dec this stalled the nested vSAN disks. Stop Federation or VCF Automation."
```

`expr` divides the host's CPU usage by its nominal capacity, both from vmware_exporter, for the R740 (`10.0.6.5`) as the outer vCenter reports it; `for: 15m` is the time the condition must hold before the alert fires.

Alertmanager posts every alert to a webhook on the lab console, which checks a bearer token kept in a Secret, answers at once, and does the rest in a background thread. For a firing alert it collects a snapshot of the lab (Dell CPU and power, hottest CPU, vSAN free space, exporters up), sends it to Claude with the alert, and appends the two-sentence answer to the push. If Claude has not answered within 90 seconds, the plain alert goes out anyway, without the explanation. Resolved alerts go out as they are.

**Excerpt of the Alertmanager values, from the file `argocd-apps-mgmt/monitoring-stack.yaml` in the Git repo:**

```yaml
alertmanager:
  alertmanagerSpec:
    secrets: [alertmanager-lab-webhook]
  config:
    route:
      receiver: lab-console
    receivers:
    - name: lab-console
      webhook_configs:
      - url: http://10.0.6.27:8099/api/alertmanager
        send_resolved: true
        http_config:
          authorization: {type: Bearer, credentials_file: /etc/alertmanager/secrets/alertmanager-lab-webhook/token}
```

`secrets` mounts the Secret `alertmanager-lab-webhook` in the Alertmanager pod under `/etc/alertmanager/secrets/`, and `credentials_file` reads the bearer token from there, so the token is not in Git. `send_resolved: true` also posts the alert when it clears.

The model gets a short system prompt with the facts an outsider would not know: the R730xd always runs above 100 %, the R740 above ~100 % stalls the nested vSAN, its CPUs run hot. Without that, every R730xd reading looks like an emergency.

## A morning report

Every day at 07:30 the console asks Prometheus, through Grafana, for the last 24 hours: peak and average CPU of each Dell, hottest CPU, average power, vSAN free space, exporter availability, peak CPU ready of the nested ESXi VMs, and which alerts fired. Claude turns that into five lines for the phone. The first one, on 3 December:

> Verdict: Stable but watch R740 thermals and k8s pod health.
>
> R740 hit 100C again (peak CPU 88%, under the ~100% danger line) — vSAN held, but keep an eye on temps.
> R730xd running normal range (88-123%, avg 109%) — expected, no action.
> vsan-mgmt-01a free space down to 26% — plan cleanup/expansion soon.
> K8s alerts firing: KubePodCrashLooping, KubePodNotReady, KubeAggregatedAPIDown, NodeClockNotSynchronising — check supervisor/workload cluster pods and NTP.

Four useful lines, and one slip. "R730xd running normal range (88-123%)" mixes two servers: 88 % was the R740's peak, the R730xd peaked at 123 % with a 109 % average. The verdict is still right, but the number is wrong: the report points to the dashboard, and its figures need checking there. Sending the raw figures in the same message would make such slips easy to catch.

## Ask the lab

The most useful of the four is a question box on the lab console. Someone types a question in plain words; Claude, through Grafana, writes up to three PromQL queries from a short catalogue of the lab's metrics; the console runs them through Grafana with the read-only token; Claude answers from the results, and every query comes with a link that opens it in Grafana Explore. A query that fails goes back to Claude once, with the error, to be fixed.

"Which nested ESXi host waited the most for CPU over the last 7 days?" took 8 seconds and two queries:

> holo-esx-06a waited the most for CPU on average, at 4.71% ready per vCPU over 7 days, all running on physical host 10.0.6.6 (R730xd). holo-esx-07a was close behind at 4.45% avg, but had the highest peak spikes (12.03% and 10.94%), also on 10.0.6.6. This fits the known fact that the R730xd runs consistently overloaded at 100-120% CPU, driving up ready times for its nested VMs.

![Ask the lab, the lab console's question page: the question about CPU ready over 7 days, Claude's answer, and the two PromQL queries with their values and an Open in Grafana Explore link](/images/grafana-ai/ask-cpu-ready.webp)

The first version of that answer named holo-esx-07a as the host that waited most, from its peak, while giving holo-esx-06a the higher average in the next sentence. One line in the instructions fixed it: when ranking, say whether by average or peak, and keep to it.

"At the current rate, when will vsan-mgmt-01a run out of space?" gave a forecast, and a warning about its own data:

> At the current slope, vsan-mgmt-01a hits 0 free space in about 15,044,227 seconds, roughly 174 days from now. Current free space is 26.39% of capacity, so this is a slow burn, not urgent.
>
> Note: the 30-day projection series is garbage (wildly swinging from -964T to +192T bytes depending on sample), so that trend estimate is unusable — only the single clean "seconds remaining" value is trustworthy here. Recommend pulling a longer/cleaner history window before acting on this.

![Ask the lab: the vSAN forecast question, the answer with its warning about one unusable series, and the queries behind it](/images/grafana-ai/ask-vsan-forecast.webp)

The "garbage" series is real: after restarts of the exporter, the datastore metric exists as several series with the same visible labels, and one projection mixed them. The answer used the clean query and said why it ignored the other. Everything on the page is read-only: the token is a Grafana Viewer and PromQL only reads.

## Grafana's own buttons

Without any extra code, the plugin switches on two features in Grafana's editors.

In the dashboard settings, **Auto-generate** wrote this description of the lab dashboard in under half a minute, from its panels and queries:

![Grafana dashboard settings: the description field filled by Auto-generate, "Monitors a lab environment of physical Dell hosts running nested ESXi VMs, using vmware_exporter metrics. Tracks powered-on VM counts, Dell host CPU and memory usage...", with the Improve button above it](/images/grafana-ai/grafana-autogenerate-description.webp)

In the panel editor, **Improve** rewrote the title "Nested ESXi VMs: CPU ready (% per vCPU)" into `**CPU Ready (% per vCPU)**`. Shorter, but it lost "Nested ESXi VMs", and the Markdown asterisks end up in the title field as literal characters. It did the same on another panel. What these buttons produce is a first draft.

![Grafana panel editor: the Title field after Improve, showing **CPU Ready (% per vCPU)** with literal asterisks](/images/grafana-ai/grafana-improve-title.webp)

Nothing generated here was saved. Both buttons only fill the field, and the dashboard stays as it was until someone presses Save.

## What self-hosted Grafana does not have

The Grafana LLM app lists "explain this panel" among its uses, but Grafana 13.3 OSS shows no such entry in the panel menu, and the plugin registers no extension for it. Incident summaries belong to Grafana Cloud's incident tooling. The PromQL assistant needs a vector database as well. On this lab, the AI in Grafana itself comes down to the two editor buttons; the rest of this post is built around the plugin's API instead.

The plugin exposes an OpenAI-style chat endpoint behind Grafana's own authentication, so anything with a Grafana token can ask Claude, and the console needs no API key of its own:

**Entered on the jumphost:**

```sh
curl -s -H "Authorization: Bearer $GRAFANA_TOKEN" -H 'Content-Type: application/json' \
  http://10.204.204.6/api/plugins/grafana-llm-app/resources/llm/v1/chat/completions \
  -d '{"model": "base", "messages": [{"role": "user", "content": "..."}]}'
```

`base` and `large` are the plugin's two model tiers; with the Anthropic provider both map to `claude-sonnet-5` by default. A token of the **Viewer** role is enough. In the command, `$GRAFANA_TOKEN` holds that Grafana service-account token, `10.204.204.6` is Grafana's LoadBalancer address, and `-s` hides curl's progress output.

## The setup, from Git

The plugin is part of the monitoring stack in [sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops/tree/mgmt-platform-ops), branch `mgmt-platform-ops`. Three pieces:

1. Grafana installs the plugin at start-up, from the kube-prometheus-stack values, and gets the key from a Secret as an environment variable. These values are in `argocd-apps-mgmt/monitoring-stack.yaml`:

```yaml
grafana:
  grafana.ini:
    plugins:
      preinstall_sync: grafana-llm-app@1.2.0
  envValueFrom:
    ANTHROPIC_API_KEY:
      secretKeyRef: {name: grafana-llm, key: anthropic-key, optional: true}
  sidecar:
    plugins: {enabled: true, label: grafana_plugin, labelValue: "1", searchNamespace: ALL}
```

`optional: true` lets Grafana start when the Secret does not exist; the plugin then has no key. `searchNamespace: ALL` makes the sidecar look for labelled ConfigMaps in every namespace.

2. A ConfigMap with the label `grafana_plugin: "1"` provisions the plugin, and the sidecar hands it to Grafana. The ConfigMap is `apps/monitoring/grafana-llm-app.yaml`, and this is the provisioning file it carries:

```yaml
apiVersion: 1
apps:
  - type: grafana-llm-app
    disabled: false
    jsonData:
      provider: anthropic
    secureJsonData:
      anthropicKey: $ANTHROPIC_API_KEY
```

`$ANTHROPIC_API_KEY` is not a value in Git: it is the environment variable of the Grafana container, filled from the Secret.

3. The Secret, created once on the cluster and never in Git. The key comes from the Anthropic Console (Settings, API Keys); `read -s` keeps it out of the screen and the shell history. Entered with kubectl against the VKS cluster `mon-mgmt`, where Grafana runs:

```sh
read -rsp 'Anthropic API key: ' K; echo
kubectl -n monitoring create secret generic grafana-llm --from-literal=anthropic-key="$K"; unset K
kubectl -n monitoring rollout restart deploy/kps-grafana
```

- `read -rsp`: `-r` takes the input as typed, `-s` does not echo it, `-p` shows the prompt; the key stays in the shell variable `K` until `unset K`.
- `--from-literal=anthropic-key="$K"` stores it under the key name `anthropic-key`, the one the `secretKeyRef` above reads.
- `rollout restart deploy/kps-grafana` restarts Grafana, which reads the environment variable only at start-up.

The plugin's health check at `/api/plugins/grafana-llm-app/health` then tests both model tiers against Anthropic.

## Pitfalls

| Symptom | Cause | Fix |
| --- | --- | --- |
| Grafana's new pod stuck in `Init`, "Multi-Attach error" | Grafana's volume is ReadWriteOnce; a rolling update starts the new pod on another node while the old one holds the volume | `deploymentStrategy: {type: Recreate}` in the Grafana values, about a minute of downtime per upgrade |
| Plugin installed but health shows `401 Invalid Anthropic API Key` | the Secret held something other than a Console API key (here, a line of terminal output pasted at the prompt) | check the stored value's length and `sk-ant-` prefix without printing it; Console keys are around 100 characters long |
| `400 Setting 'max_tokens' and 'max_completion_tokens'` from the plugin API | the plugin already sets `max_completion_tokens` | do not send `max_tokens` |
| Git changes to the stack's values never reach the cluster | the Argo CD Application that holds the Helm values was created by hand, not synced from Git | apply it again (after `kubectl diff`), or move it under an app of apps |
| Generated titles wrapped in `**` | the model answers in Markdown | edit the title after Improve |

## Cost and data

An alert explanation or a report is a few hundred tokens: the explanation of a CPU ready panel came to 335. What leaves the lab is the alert text, the panel or dashboard text and a handful of metric values, which include server names and lab IP addresses; no credentials. Every call goes through one plugin with one key, so switching to another provider, or to a local model behind an OpenAI-compatible API, is only a settings change in Grafana.

## Wrap-up

The alerting from the previous post now reaches a person, and the person gets a sentence of context with it. The high point of the test was the model refusing to believe an alert that the numbers did not support. The low point was a mixed-up figure in the morning report, which is why the dashboard stays the reference. Next on the list is Grafana's MCP server, so that an assistant can query the dashboards directly instead of receiving a snapshot.
