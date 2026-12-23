---
title: "Claude dans le Grafana d'un lab : des alertes qui s'expliquent"
date: 2026-12-04
description: "Le Grafana LLM app avec Claude d'Anthropic sur un Grafana auto-hébergé qui surveille un lab VCF Holodeck : installé depuis Git, avec la clé API dans un seul Secret Kubernetes, et quatre usages qui marchent aujourd'hui. Les alertes arrivent sur le téléphone avec une explication, un rapport du matin résume les dernières 24 heures, une zone de question répond en langage courant à partir de Prometheus, et les éditeurs de Grafana écrivent titres et descriptions. Ce qui marche bien, où ça dérape, et ce que Grafana auto-hébergé n'a pas."
summary: "Claude via le Grafana LLM app sur la pile de supervision du lab : des alertes poussées sur le téléphone avec une explication tirée des métriques en direct, un rapport quotidien du lab, une zone de question qui écrit et vérifie ses propres requêtes PromQL, et les boutons Auto-generate de Grafana. La mise en place depuis Git, les vraies réponses et les points à surveiller."
tags: ["Grafana", "Claude", "Anthropic", "AI", "Prometheus", "Alertmanager", "Holodeck", "VKS", "GitOps", "ntfy"]
categories: ["Notes"]
showToc: true
tocOpen: false
params:
  seoDescription: "Claude dans un Grafana auto-hébergé pour un lab VCF : alertes expliquées sur le téléphone, rapport quotidien, Auto-generate. Mise en place et points à surveiller."
---

Le [billet précédent](/fr/posts/vcf-lab-monitoring-argocd/) a monté Grafana et Prometheus pour le lab Holodeck et s'arrêtait sur des alertes qui n'allaient nulle part. Celui-ci ajoute l'acheminement, puis relie Grafana à un modèle : via le Grafana LLM app, Claude explique maintenant les alertes avant qu'elles n'arrivent sur le téléphone et écrit chaque matin un court rapport du lab. Il répond aussi aux questions sur le lab à partir de Prometheus, et remplit les titres et descriptions dans les éditeurs de Grafana.

La clé API se trouve dans un seul Secret Kubernetes, que Grafana lit. Tout le reste, y compris la console du lab sur le jumphost, passe par Grafana avec un token Grafana en lecture seule pour atteindre Claude.

![Webhook d'alertes et rapport du matin qui atteignent Claude via le Grafana LLM app](/images/grafana-ai/claude-through-grafana.svg)

## Le meilleur exemple d'abord

Une alerte de test, construite exactement comme la vraie règle `LabR740CpuHigh`, est passée par Alertmanager jusqu'au téléphone. Avant l'envoi, la console a demandé à Claude ce que l'alerte voulait dire, en joignant à la question les chiffres du lab à ce moment-là. Voici la réponse :

> This looks like a test/stale firing: actual R740 CPU load is 64% right now (well under the ~100% danger zone), but its hottest CPU core is already at 95C, which is its own risk for thermal throttling or shutdown independent of the CPU% issue, while the real overload right now is the R730xd at 108%.
>
> First check R740 cooling/airflow (fans, filters, ambient temp) given 95C at only 64% load, and confirm this alert isn't a leftover demo rule before taking any action on Federation or VCF Automation.

L'alerte annonçait 104 % alors que les métriques disaient 64 %. Claude a signalé l'alerte comme suspecte et désigné le seul vrai problème de la soirée, un CPU à 95 °C sous une charge modérée. Le résumé de l'alerte commençait bien par « TEST for the blog », qu'il a pu lire, mais sa réponse s'appuie sur les chiffres. Une alerte qui se serait contentée de répéter son propre résumé aurait poussé quelqu'un à arrêter la NSX Federation pour rien.

![ntfy sur le téléphone, avec le rapport du matin puis l'alerte de test expliquée](/images/grafana-ai/ntfy-ai-alert-and-report.webp)

*Ce que le téléphone a reçu : le rapport du matin en haut, l'alerte expliquée en dessous.*

## Le chemin d'une alerte jusqu'au téléphone

![Chemin d'une alerte : règle Prometheus, Alertmanager, console, Claude puis ntfy](/images/grafana-ai/alert-to-phone.svg)

Les règles d'alerte couvrent ce qui a vraiment fait mal à ce lab, avec des seuils tirés de son propre historique :

| Règle | Se déclenche quand | Pourquoi ce seuil |
| --- | --- | --- |
| `LabExporterDown` | un exporter ne lit plus son iDRAC ou son vCenter pendant 10 min | le 2 décembre, les dashboards sont restés aveugles des heures |
| `LabR740CpuHigh` | le R740 dépasse 95 % de son CPU nominal pendant 15 min | au-delà d'environ 100 %, ses disques vSAN imbriqués expirent |
| `LabR730xdCpuHigh` | le R730xd dépasse 125 % pendant 15 min | il tourne entre 100 et 120 % tous les jours |
| `LabCpuTemperatureHigh` | un CPU dépasse 98 °C pendant 15 min | le R740 reste entre 80 et 100 °C |
| `LabVsanSpaceLow` | un datastore vSAN passe sous 15 % d'espace libre | en dessous, vSAN ne peut plus reconstruire après la perte d'un groupe de disques |
| `LabDatastoreSpaceLow` | un autre datastore passe sous 10 % d'espace libre | les disques qui portent True-NAS sont exclus, ils sont pleins par conception |

L'une d'elles, dans le fichier `apps/monitoring/lab-alerts.yaml` du repo Git :

```yaml
- alert: LabR740CpuHigh
  expr: 100 * vmware_host_cpu_usage{vcenter=~"outer.*", host_name="10.0.6.5"} / vmware_host_cpu_max{vcenter=~"outer.*", host_name="10.0.6.5"} > 95
  for: 15m
  labels: {severity: critical}
  annotations:
    summary: "R740 CPU at {{ $value | printf \"%.0f\" }} % of nominal"
    description: "On 2 Dec this stalled the nested vSAN disks. Stop Federation or VCF Automation."
```

`expr` divise l'usage CPU de l'hôte par sa capacité nominale, deux métriques de vmware_exporter, pour le R740 (`10.0.6.5`) tel que le vCenter externe le rapporte. `for: 15m` est la durée pendant laquelle la condition doit tenir avant que l'alerte se déclenche.

Alertmanager envoie chaque alerte à un webhook de la console du lab. Celle-ci vérifie un token bearer conservé dans un Secret, répond tout de suite et fait le reste dans un thread en arrière-plan. Pour une alerte qui se déclenche, la console relève un instantané du lab (CPU et consommation des Dell, CPU le plus chaud, espace libre vSAN, exporters actifs), l'envoie à Claude avec l'alerte, et ajoute la réponse en deux phrases au message. Si Claude n'a pas répondu en 90 secondes, l'alerte brute part quand même, sans explication. Les alertes résolues partent telles quelles.

Les valeurs d'Alertmanager correspondantes sont dans `argocd-apps-mgmt/monitoring-stack.yaml` du repo Git. Extrait :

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

`secrets` monte le Secret `alertmanager-lab-webhook` dans le pod Alertmanager sous `/etc/alertmanager/secrets/`, où `credentials_file` lit le token bearer. Le token n'est donc pas dans Git. `send_resolved: true` envoie aussi l'alerte quand elle se termine.

Le modèle reçoit une courte consigne système avec ce que quelqu'un d'extérieur ne saurait pas : le R730xd tourne toujours au-dessus de 100 %, le R740 au-delà d'environ 100 % bloque le vSAN imbriqué, et ses CPU chauffent. Sans cela, chaque mesure du R730xd ressemblerait à une urgence.

## Un rapport du matin

Chaque jour à 7 h 30, la console demande à Prometheus, via Grafana, les dernières 24 heures : pic et moyenne CPU de chaque Dell, CPU le plus chaud, consommation moyenne, espace libre vSAN, disponibilité des exporters, pic de CPU ready des VM ESXi imbriquées, et les alertes déclenchées. Claude en tire cinq lignes pour le téléphone. Le premier rapport, le 3 décembre :

> Verdict: Stable but watch R740 thermals and k8s pod health.
>
> R740 hit 100C again (peak CPU 88%, under the ~100% danger line) — vSAN held, but keep an eye on temps.
> R730xd running normal range (88-123%, avg 109%) — expected, no action.
> vsan-mgmt-01a free space down to 26% — plan cleanup/expansion soon.
> K8s alerts firing: KubePodCrashLooping, KubePodNotReady, KubeAggregatedAPIDown, NodeClockNotSynchronising — check supervisor/workload cluster pods and NTP.

Quatre lignes sont utiles et une contient une erreur : « R730xd running normal range (88-123%) » mélange deux serveurs, puisque 88 % était le pic du R740 et que le R730xd a culminé à 123 % avec une moyenne de 109 %. Le verdict reste juste mais le chiffre est faux. Le rapport sert donc à orienter vers le dashboard, où les chiffres se vérifient, et joindre les chiffres bruts au même message rendrait ce genre d'erreur facile à repérer.

## Demander au lab

Le plus utile des quatre est une zone de question sur la console du lab. Une question y est tapée en langage courant. Claude, via Grafana, écrit jusqu'à trois requêtes PromQL à partir d'un court catalogue des métriques du lab, puis la console les exécute via Grafana avec le token en lecture seule. Claude répond ensuite à partir des résultats. Chaque requête est accompagnée d'un lien qui l'ouvre dans Grafana Explore, et une requête qui échoue repart une fois vers Claude, avec l'erreur, pour être corrigée.

« Which nested ESXi host waited the most for CPU over the last 7 days? » a pris 8 secondes et deux requêtes :

> holo-esx-06a waited the most for CPU on average, at 4.71% ready per vCPU over 7 days, all running on physical host 10.0.6.6 (R730xd). holo-esx-07a was close behind at 4.45% avg, but had the highest peak spikes (12.03% and 10.94%), also on 10.0.6.6. This fits the known fact that the R730xd runs consistently overloaded at 100-120% CPU, driving up ready times for its nested VMs.

![Page de questions : CPU ready sur 7 jours, réponse de Claude et requêtes PromQL](/images/grafana-ai/ask-cpu-ready.webp)

La première version de cette réponse désignait holo-esx-07a comme l'hôte qui avait le plus attendu, d'après son pic, tout en donnant à holo-esx-06a la moyenne la plus haute dans la phrase suivante. Une ligne ajoutée aux consignes a corrigé cela : pour un classement, dire s'il se fait sur la moyenne ou sur le pic, et s'y tenir.

« At the current rate, when will vsan-mgmt-01a run out of space? » a donné une prévision, et un avertissement sur ses propres données :

> At the current slope, vsan-mgmt-01a hits 0 free space in about 15,044,227 seconds, roughly 174 days from now. Current free space is 26.39% of capacity, so this is a slow burn, not urgent.
>
> Note: the 30-day projection series is garbage (wildly swinging from -964T to +192T bytes depending on sample), so that trend estimate is unusable — only the single clean "seconds remaining" value is trustworthy here. Recommend pulling a longer/cleaner history window before acting on this.

![Page de questions : la prévision vSAN et son avertissement sur une série inutilisable](/images/grafana-ai/ask-vsan-forecast.webp)

La série « garbage » est bien réelle. Après des redémarrages de l'exporter, la métrique du datastore apparaît sous plusieurs séries aux labels visibles identiques, et une projection les a mélangées. La réponse s'est appuyée sur la requête propre et a dit pourquoi elle ignorait l'autre. Sur cette page tout est en lecture seule, car le token est un Viewer Grafana et PromQL ne fait que lire.

## Les boutons de Grafana

Sans aucun code supplémentaire, le plugin active deux fonctions dans les éditeurs de Grafana.

Dans les réglages du dashboard, **Auto-generate** a écrit cette description du dashboard du lab en moins d'une demi-minute, à partir de ses panneaux et de ses requêtes :

![Réglages du dashboard Grafana, champ Description rempli par Auto-generate](/images/grafana-ai/grafana-autogenerate-description.webp)

Dans l'éditeur de panneau, **Improve** a réécrit le titre « Nested ESXi VMs: CPU ready (% per vCPU) » en `**CPU Ready (% per vCPU)**`. Le résultat est plus court, mais il perd « Nested ESXi VMs » et les astérisques Markdown restent tels quels dans le champ du titre. Même chose sur un autre panneau : ce que produisent ces boutons est un premier jet.

![Éditeur de panneau Grafana : le champ Title après Improve, avec ses astérisques littéraux](/images/grafana-ai/grafana-improve-title.webp)

Rien de ce qui a été généré ici n'a été enregistré. Les deux boutons remplissent seulement le champ, et le dashboard reste inchangé tant que personne ne clique sur Save.

## Ce que Grafana auto-hébergé n'a pas

Le Grafana LLM app cite « explain this panel » parmi ses usages, mais Grafana 13.3 OSS n'affiche aucune entrée de ce genre dans le menu des panneaux, et le plugin n'enregistre aucune extension pour cela. Les résumés d'incident relèvent des outils d'incident de Grafana Cloud. L'assistant PromQL demande en plus une base vectorielle. Sur ce lab, l'IA dans Grafana lui-même se résume aux deux boutons des éditeurs, et le reste de ce billet s'appuie sur l'API du plugin.

Le plugin expose un point d'accès de chat au format OpenAI derrière l'authentification de Grafana. Tout ce qui possède un token Grafana peut donc interroger Claude, et la console n'a besoin d'aucune clé API à elle. Depuis le jumphost :

```sh
curl -s -H "Authorization: Bearer $GRAFANA_TOKEN" -H 'Content-Type: application/json' \
  http://10.204.204.6/api/plugins/grafana-llm-app/resources/llm/v1/chat/completions \
  -d '{"model": "base", "messages": [{"role": "user", "content": "..."}]}'
```

`base` et `large` sont les deux niveaux de modèle du plugin. Avec le fournisseur Anthropic, les deux pointent par défaut vers `claude-sonnet-5`, et un token du rôle **Viewer** suffit. Dans la commande, `$GRAFANA_TOKEN` contient ce token de compte de service Grafana et `10.204.204.6` est l'adresse LoadBalancer de Grafana (`-s` masque la progression de curl).

## La mise en place, depuis Git

Le plugin fait partie de la pile de supervision dans [sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops/tree/mgmt-platform-ops), branche `mgmt-platform-ops`. Trois éléments :

1. Grafana installe le plugin au démarrage, depuis les valeurs de kube-prometheus-stack, et reçoit la clé d'un Secret sous forme de variable d'environnement. Ces valeurs sont dans `argocd-apps-mgmt/monitoring-stack.yaml` :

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

`optional: true` laisse Grafana démarrer quand le Secret n'existe pas, et le plugin n'a alors pas de clé. `searchNamespace: ALL` fait chercher au sidecar les ConfigMaps labellisées dans tous les namespaces.

2. Une ConfigMap portant le label `grafana_plugin: "1"` configure le plugin, et le sidecar la transmet à Grafana. La ConfigMap est `apps/monitoring/grafana-llm-app.yaml`, et voici le fichier de provisioning qu'elle porte :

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

`$ANTHROPIC_API_KEY` est la variable d'environnement du conteneur Grafana, remplie depuis le Secret : aucune valeur de clé n'est dans Git.

3. Le Secret, créé une fois sur le cluster et jamais dans Git. La clé vient de la console Anthropic (Settings, API Keys), et `read -s` la garde hors de l'écran et de l'historique du shell. Les commandes se lancent avec kubectl sur le cluster VKS `mon-mgmt`, où tourne Grafana :

```sh
read -rsp 'Anthropic API key: ' K; echo
kubectl -n monitoring create secret generic grafana-llm --from-literal=anthropic-key="$K"; unset K
kubectl -n monitoring rollout restart deploy/kps-grafana
```

- `read -rsp` : `-r` prend la saisie telle quelle, `-s` ne l'affiche pas, `-p` affiche l'invite. La clé reste dans la variable shell `K` jusqu'à `unset K`.
- `--from-literal=anthropic-key="$K"` la range sous le nom de clé `anthropic-key`, celui que lit le `secretKeyRef` ci-dessus.
- `rollout restart deploy/kps-grafana` redémarre Grafana, qui ne lit la variable d'environnement qu'au démarrage.

Le test de santé du plugin, sur `/api/plugins/grafana-llm-app/health`, vérifie ensuite les deux niveaux de modèle auprès d'Anthropic.

## Points à surveiller

| Symptôme | Cause | Correction |
| --- | --- | --- |
| Le nouveau pod Grafana reste en `Init`, « Multi-Attach error » | le volume de Grafana est en ReadWriteOnce, et une mise à jour progressive lance le nouveau pod sur un autre node pendant que l'ancien tient le volume | `deploymentStrategy: {type: Recreate}` dans les valeurs Grafana, environ une minute d'interruption par mise à jour |
| Plugin installé mais test de santé en `401 Invalid Anthropic API Key` | le Secret contenait autre chose qu'une clé API de la console (ici, une ligne de sortie du terminal collée à l'invite) | vérifier la longueur de la valeur enregistrée et son préfixe `sk-ant-` sans l'afficher (les clés de la console font une centaine de caractères) |
| `400 Setting 'max_tokens' and 'max_completion_tokens'` depuis l'API du plugin | le plugin fixe déjà `max_completion_tokens` | ne pas envoyer `max_tokens` |
| Les changements Git des valeurs de la pile n'arrivent jamais au cluster | l'Application Argo CD qui contient les valeurs Helm a été créée à la main et jamais synchronisée depuis Git | la réappliquer (après `kubectl diff`), ou la placer sous un app of apps |
| Titres générés entourés de `**` | le modèle répond en Markdown | corriger le titre après Improve |

## Coût et données

Une explication d'alerte ou un rapport tient en quelques centaines de tokens, et l'explication d'un panneau de CPU ready en a pris 335. Ce qui sort du lab, c'est le texte de l'alerte, le texte du panneau ou du dashboard et une poignée de valeurs de métriques, qui contiennent des noms de serveurs et des adresses IP du lab. Aucun identifiant n'est envoyé. Comme chaque appel passe par un seul plugin avec une seule clé, passer à un autre fournisseur, ou à un modèle local derrière une API compatible OpenAI, se fait dans les réglages de Grafana.

## En résumé

Les alertes du billet précédent atteignent maintenant une personne, avec une phrase de contexte. Pendant le test, le modèle n'a pas cru une alerte que les chiffres ne confirmaient pas. Il a aussi mélangé un chiffre dans le rapport du matin, et le dashboard reste donc la référence. La prochaine étape est le serveur MCP de Grafana, pour qu'un assistant interroge directement les dashboards au lieu de recevoir un instantané.
