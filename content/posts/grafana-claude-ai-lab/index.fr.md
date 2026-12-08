---
title: "Claude dans le Grafana d'un labo : des alertes qui s'expliquent"
date: 2026-12-04
description: "Le Grafana LLM app avec Claude d'Anthropic sur un Grafana auto-hébergé qui surveille un labo VCF Holodeck : installé depuis Git, avec la clé API dans un seul Secret Kubernetes, et quatre usages qui marchent aujourd'hui. Les alertes arrivent sur le téléphone avec une explication, un rapport du matin résume les dernières 24 heures, une zone de question répond en langage courant à partir de Prometheus, et les éditeurs de Grafana écrivent titres et descriptions. Ce qui marche bien, où ça dérape, et ce que Grafana auto-hébergé n'a pas."
summary: "Claude via le Grafana LLM app sur la pile de supervision du labo : des alertes poussées sur le téléphone avec une explication tirée des métriques en direct, un rapport quotidien du labo, une zone de question qui écrit et vérifie ses propres requêtes PromQL, et les boutons Auto-generate de Grafana. La mise en place depuis Git, les vraies réponses et les pièges."
tags: ["Grafana", "Claude", "Anthropic", "AI", "Prometheus", "Alertmanager", "Holodeck", "VKS", "GitOps", "ntfy"]
categories: ["Notes"]
showToc: true
tocOpen: false
params:
  seoDescription: "Claude dans un Grafana auto-hébergé pour un labo VCF : alertes expliquées sur le téléphone, rapport quotidien, Auto-generate. Mise en place et pièges."
---

Le [billet précédent](/fr/posts/vcf-lab-monitoring-argocd/) a construit Grafana et Prometheus pour le labo Holodeck, et se terminait sur une leçon : les alertes doivent aller quelque part. Celui-ci ajoute cet acheminement, puis relie Grafana à un modèle. Claude, via le Grafana LLM app, explique maintenant les alertes avant qu'elles n'arrivent sur le téléphone, écrit chaque matin un court rapport du labo, répond aux questions sur le labo à partir de Prometheus et remplit les titres et descriptions dans les éditeurs de Grafana.

La clé API se trouve dans un seul Secret Kubernetes, que Grafana lit. Tout le reste, y compris la console du labo sur le jumphost, atteint Claude à travers Grafana avec un jeton Grafana en lecture seule.

![Le webhook d'alertes et le rapport du matin de la console du labo atteignent Claude via le Grafana LLM app avec un jeton Grafana en lecture seule ; les éditeurs de Grafana utilisent le même plugin ; la clé API Anthropic n'existe que dans le Secret grafana-llm](/images/grafana-ai/claude-through-grafana.svg)

## Le meilleur exemple d'abord

Une alerte de test, construite exactement comme la vraie règle `LabR740CpuHigh`, est passée par Alertmanager jusqu'au téléphone. Avant l'envoi, la console a demandé à Claude ce que l'alerte voulait dire, en joignant à la question les chiffres du labo en direct. La réponse :

> This looks like a test/stale firing: actual R740 CPU load is 64% right now (well under the ~100% danger zone), but its hottest CPU core is already at 95C, which is its own risk for thermal throttling or shutdown independent of the CPU% issue, while the real overload right now is the R730xd at 108%.
>
> First check R740 cooling/airflow (fans, filters, ambient temp) given 95C at only 64% load, and confirm this alert isn't a leftover demo rule before taking any action on Federation or VCF Automation.

L'alerte annonçait 104 % ; les métriques disaient 64 %. Le résumé de l'alerte commençait bien par « TEST for the blog », que Claude a pu lire, mais sa réponse s'appuie sur les chiffres. Il a cru les métriques, signalé l'alerte comme suspecte et désigné le seul vrai problème de la soirée, un CPU à 95 °C sous une charge modérée. Une alerte qui se serait contentée de répéter son propre résumé aurait poussé quelqu'un à arrêter la NSX Federation pour rien.

![ntfy sur le téléphone : le rapport du matin, puis l'alerte de test CRITICAL LabR740CpuHigh avec l'explication de Claude en dessous](/images/grafana-ai/ntfy-ai-alert-and-report.webp)

*Ce que le téléphone a reçu : le rapport du matin en haut, l'alerte expliquée en dessous.*

## Le chemin d'une alerte jusqu'au téléphone

![Une règle Prometheus se déclenche, Alertmanager appelle le webhook de la console du labo avec un jeton bearer, la console demande à Claude via Grafana avec l'alerte et les chiffres du moment, et ntfy pousse le résultat sur le téléphone](/images/grafana-ai/alert-to-phone.svg)

Six règles couvrent ce qui a vraiment fait mal à ce labo, avec des seuils tirés de son propre historique :

| Règle | Se déclenche quand | Pourquoi ce seuil |
| --- | --- | --- |
| `LabExporterDown` | un exporter ne lit plus son iDRAC ou son vCenter pendant 10 min | le 2 décembre, les tableaux de bord sont restés aveugles des heures |
| `LabR740CpuHigh` | le R740 dépasse 95 % de son CPU nominal pendant 15 min | au-delà d'environ 100 %, ses disques vSAN imbriqués expirent |
| `LabR730xdCpuHigh` | le R730xd dépasse 125 % pendant 15 min | il tourne entre 100 et 120 % tous les jours |
| `LabCpuTemperatureHigh` | un CPU dépasse 98 °C pendant 15 min | le R740 reste entre 80 et 100 °C |
| `LabVsanSpaceLow` | un datastore vSAN passe sous 15 % d'espace libre | en dessous, vSAN ne peut plus reconstruire après la perte d'un groupe de disques |
| `LabDatastoreSpaceLow` | un autre datastore passe sous 10 % d'espace libre | les disques qui portent True-NAS sont exclus, ils sont pleins par conception |

**Une des six règles, dans le fichier `apps/monitoring/lab-alerts.yaml` du repo Git :**

```yaml
- alert: LabR740CpuHigh
  expr: 100 * vmware_host_cpu_usage{vcenter=~"outer.*", host_name="10.0.6.5"} / vmware_host_cpu_max{vcenter=~"outer.*", host_name="10.0.6.5"} > 95
  for: 15m
  labels: {severity: critical}
  annotations:
    summary: "R740 CPU at {{ $value | printf \"%.0f\" }} % of nominal"
    description: "On 2 Dec this stalled the nested vSAN disks. Stop Federation or VCF Automation."
```

`expr` divise l'usage CPU de l'hôte par sa capacité nominale, deux métriques de vmware_exporter, pour le R740 (`10.0.6.5`) tel que le vCenter externe le rapporte ; `for: 15m` est la durée pendant laquelle la condition doit tenir avant que l'alerte se déclenche.

Alertmanager envoie chaque alerte à un webhook de la console du labo, qui vérifie un jeton bearer conservé dans un Secret, répond tout de suite et fait le reste dans un thread en arrière-plan. Pour une alerte qui se déclenche, la console relève un instantané du labo (CPU et consommation des Dell, CPU le plus chaud, espace libre vSAN, exporters actifs), l'envoie à Claude avec l'alerte, et ajoute la réponse en deux phrases au message. Si Claude n'a pas répondu en 90 secondes, l'alerte brute part quand même, sans explication. Les alertes résolues partent telles quelles.

**Extrait des valeurs d'Alertmanager, dans le fichier `argocd-apps-mgmt/monitoring-stack.yaml` du repo Git :**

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

`secrets` monte le Secret `alertmanager-lab-webhook` dans le pod Alertmanager sous `/etc/alertmanager/secrets/`, et `credentials_file` y lit le token bearer : le token n'est donc pas dans Git. `send_resolved: true` envoie aussi l'alerte quand elle se termine.

Le modèle reçoit une courte consigne système avec ce qu'un inconnu ne saurait pas : le R730xd tourne toujours au-dessus de 100 %, le R740 au-delà d'environ 100 % bloque le vSAN imbriqué, ses CPU chauffent. Sans cela, chaque mesure du R730xd ressemblerait à une urgence.

## Un rapport du matin

Chaque jour à 7 h 30, la console demande à Prometheus, via Grafana, les dernières 24 heures : pic et moyenne CPU de chaque Dell, CPU le plus chaud, consommation moyenne, espace libre vSAN, disponibilité des exporters, pic de CPU ready des VM ESXi imbriquées, et les alertes déclenchées. Claude en tire cinq lignes pour le téléphone. Le premier, le 3 décembre :

> Verdict: Stable but watch R740 thermals and k8s pod health.
>
> R740 hit 100C again (peak CPU 88%, under the ~100% danger line) — vSAN held, but keep an eye on temps.
> R730xd running normal range (88-123%, avg 109%) — expected, no action.
> vsan-mgmt-01a free space down to 26% — plan cleanup/expansion soon.
> K8s alerts firing: KubePodCrashLooping, KubePodNotReady, KubeAggregatedAPIDown, NodeClockNotSynchronising — check supervisor/workload cluster pods and NTP.

Quatre lignes utiles, et une erreur. « R730xd running normal range (88-123%) » mélange deux serveurs : 88 % était le pic du R740, le R730xd a culminé à 123 % avec une moyenne de 109 %. Le verdict reste juste, mais le chiffre est faux : le rapport oriente vers le tableau de bord, et ses chiffres se vérifient là. Joindre les chiffres bruts dans le même message rendrait ce genre d'erreur facile à repérer.

## Demander au labo

Le plus utile des quatre est une zone de question sur la console du labo. On tape une question en langage courant ; Claude, via Grafana, écrit jusqu'à trois requêtes PromQL à partir d'un court catalogue des métriques du labo ; la console les exécute via Grafana avec le jeton en lecture seule ; Claude répond à partir des résultats, et chaque requête est accompagnée d'un lien qui l'ouvre dans Grafana Explore. Une requête qui échoue repart une fois vers Claude, avec l'erreur, pour être corrigée.

« Which nested ESXi host waited the most for CPU over the last 7 days? » a pris 8 secondes et deux requêtes :

> holo-esx-06a waited the most for CPU on average, at 4.71% ready per vCPU over 7 days, all running on physical host 10.0.6.6 (R730xd). holo-esx-07a was close behind at 4.45% avg, but had the highest peak spikes (12.03% and 10.94%), also on 10.0.6.6. This fits the known fact that the R730xd runs consistently overloaded at 100-120% CPU, driving up ready times for its nested VMs.

![Demander au labo, la page de questions de la console : la question sur le CPU ready sur 7 jours, la réponse de Claude, et les deux requêtes PromQL avec leurs valeurs et un lien Open in Grafana Explore](/images/grafana-ai/ask-cpu-ready.webp)

La première version de cette réponse désignait holo-esx-07a comme l'hôte qui avait le plus attendu, d'après son pic, tout en donnant à holo-esx-06a la moyenne la plus haute dans la phrase suivante. Une ligne ajoutée aux consignes a corrigé cela : pour un classement, dire s'il se fait sur la moyenne ou sur le pic, et s'y tenir.

« At the current rate, when will vsan-mgmt-01a run out of space? » a donné une prévision, et un avertissement sur ses propres données :

> At the current slope, vsan-mgmt-01a hits 0 free space in about 15,044,227 seconds, roughly 174 days from now. Current free space is 26.39% of capacity, so this is a slow burn, not urgent.
>
> Note: the 30-day projection series is garbage (wildly swinging from -964T to +192T bytes depending on sample), so that trend estimate is unusable — only the single clean "seconds remaining" value is trustworthy here. Recommend pulling a longer/cleaner history window before acting on this.

![Demander au labo : la question de prévision vSAN, la réponse avec son avertissement sur une série inutilisable, et les requêtes derrière](/images/grafana-ai/ask-vsan-forecast.webp)

La série « garbage » est bien réelle : après des redémarrages de l'exporter, la métrique du datastore apparaît sous plusieurs séries aux labels visibles identiques, et une projection les a mélangées. La réponse s'est appuyée sur la requête propre et a dit pourquoi elle ignorait l'autre. Tout est en lecture seule sur cette page : le jeton est un Viewer Grafana et PromQL ne fait que lire.

## Les boutons de Grafana

Sans aucun code supplémentaire, le plugin active deux fonctions dans les éditeurs de Grafana.

Dans les réglages du tableau de bord, **Auto-generate** a écrit cette description du tableau de bord du labo en moins d'une demi-minute, à partir de ses panneaux et de ses requêtes :

![Réglages du tableau de bord Grafana : le champ Description rempli par Auto-generate, « Monitors a lab environment of physical Dell hosts running nested ESXi VMs, using vmware_exporter metrics. Tracks powered-on VM counts, Dell host CPU and memory usage... », avec le bouton Improve au-dessus](/images/grafana-ai/grafana-autogenerate-description.webp)

Dans l'éditeur de panneau, **Improve** a réécrit le titre « Nested ESXi VMs: CPU ready (% per vCPU) » en `**CPU Ready (% per vCPU)**`. Plus court, mais il perd « Nested ESXi VMs », et les astérisques Markdown restent tels quels dans le champ du titre. Même chose sur un autre panneau. Ce que produisent ces boutons est un premier jet.

![Éditeur de panneau Grafana : le champ Title après Improve, avec **CPU Ready (% per vCPU)** et ses astérisques littéraux](/images/grafana-ai/grafana-improve-title.webp)

Rien de ce qui a été généré ici n'a été enregistré : les deux boutons remplissent seulement le champ, et le tableau de bord reste inchangé tant que personne ne clique sur Save.

## Ce que Grafana auto-hébergé n'a pas

Le Grafana LLM app cite « explain this panel » parmi ses usages, mais Grafana 13.3 OSS n'affiche aucune entrée de ce genre dans le menu des panneaux, et le plugin n'enregistre aucune extension pour cela. Les résumés d'incident relèvent des outils d'incident de Grafana Cloud. L'assistant PromQL demande en plus une base vectorielle. Sur ce labo, l'IA dans Grafana lui-même se résume aux deux boutons des éditeurs ; le reste de ce billet s'appuie plutôt sur l'API du plugin.

Le plugin expose un point d'accès de chat au format OpenAI derrière l'authentification de Grafana : tout ce qui possède un jeton Grafana peut interroger Claude, et la console n'a besoin d'aucune clé API à elle :

**Saisi sur le jumphost :**

```sh
curl -s -H "Authorization: Bearer $GRAFANA_TOKEN" -H 'Content-Type: application/json' \
  http://10.204.204.6/api/plugins/grafana-llm-app/resources/llm/v1/chat/completions \
  -d '{"model": "base", "messages": [{"role": "user", "content": "..."}]}'
```

`base` et `large` sont les deux niveaux de modèle du plugin ; avec le fournisseur Anthropic, les deux pointent par défaut vers `claude-sonnet-5`. Un jeton du rôle **Viewer** suffit. Dans la commande, `$GRAFANA_TOKEN` contient ce token de compte de service Grafana, `10.204.204.6` est l'adresse LoadBalancer de Grafana, et `-s` masque la progression de curl.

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

`optional: true` laisse Grafana démarrer quand le Secret n'existe pas ; le plugin n'a alors pas de clé. `searchNamespace: ALL` fait chercher au sidecar les ConfigMaps labellisées dans tous les namespaces.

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

`$ANTHROPIC_API_KEY` n'est pas une valeur dans Git : c'est la variable d'environnement du conteneur Grafana, remplie depuis le Secret.

3. Le Secret, créé une fois sur le cluster et jamais dans Git. La clé vient de la console Anthropic (Settings, API Keys) ; `read -s` la garde hors de l'écran et de l'historique du shell. Saisi avec kubectl sur le cluster VKS `mon-mgmt`, où tourne Grafana :

```sh
read -rsp 'Anthropic API key: ' K; echo
kubectl -n monitoring create secret generic grafana-llm --from-literal=anthropic-key="$K"; unset K
kubectl -n monitoring rollout restart deploy/kps-grafana
```

- `read -rsp` : `-r` prend la saisie telle quelle, `-s` ne l'affiche pas, `-p` affiche l'invite ; la clé reste dans la variable shell `K` jusqu'à `unset K`.
- `--from-literal=anthropic-key="$K"` la range sous le nom de clé `anthropic-key`, celui que lit le `secretKeyRef` ci-dessus.
- `rollout restart deploy/kps-grafana` redémarre Grafana, qui ne lit la variable d'environnement qu'au démarrage.

Le test de santé du plugin, sur `/api/plugins/grafana-llm-app/health`, vérifie ensuite les deux niveaux de modèle auprès d'Anthropic.

## Pièges

| Symptôme | Cause | Correction |
| --- | --- | --- |
| Le nouveau pod Grafana reste en `Init`, « Multi-Attach error » | le volume de Grafana est en ReadWriteOnce ; une mise à jour progressive lance le nouveau pod sur un autre node pendant que l'ancien tient le volume | `deploymentStrategy: {type: Recreate}` dans les valeurs Grafana, environ une minute d'interruption par mise à jour |
| Plugin installé mais test de santé en `401 Invalid Anthropic API Key` | le Secret contenait autre chose qu'une clé API de la console (ici, une ligne de sortie du terminal collée à l'invite) | vérifier la longueur de la valeur enregistrée et son préfixe `sk-ant-` sans l'afficher ; les clés de la console font une centaine de caractères |
| `400 Setting 'max_tokens' and 'max_completion_tokens'` depuis l'API du plugin | le plugin fixe déjà `max_completion_tokens` | ne pas envoyer `max_tokens` |
| Les changements Git des valeurs de la pile n'arrivent jamais au cluster | l'Application Argo CD qui contient les valeurs Helm a été créée à la main, pas synchronisée depuis Git | la réappliquer (après `kubectl diff`), ou la placer sous un app of apps |
| Titres générés entourés de `**` | le modèle répond en Markdown | corriger le titre après Improve |

## Coût et données

Une explication d'alerte ou un rapport tient en quelques centaines de tokens : l'explication d'un panneau de CPU ready en a pris 335. Ce qui sort du labo, c'est le texte de l'alerte, le texte du panneau ou du tableau de bord et une poignée de valeurs de métriques, qui contiennent des noms de serveurs et des adresses IP du labo ; aucun identifiant. Chaque appel passe par un seul plugin avec une seule clé : passer à un autre fournisseur, ou à un modèle local derrière une API compatible OpenAI, se fait uniquement dans les réglages de Grafana.

## En résumé

Les alertes du billet précédent atteignent maintenant une personne, et cette personne reçoit une phrase de contexte avec. Le point fort du test a été le modèle qui refuse de croire une alerte que les chiffres ne confirmaient pas. Le point faible, un chiffre mélangé dans le rapport du matin : le tableau de bord reste la référence. Prochaine étape : le serveur MCP de Grafana, pour qu'un assistant interroge directement les tableaux de bord au lieu de recevoir un instantané.
