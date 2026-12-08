---
title: "Grafana et Prometheus pour un labo VCF, construits par Argo CD sur le management domain"
date: 2026-12-03
description: "Un seul Grafana pour tout le labo Holodeck : les deux serveurs Dell par leurs iDRAC, trois vCenter, les hôtes ESXi imbriqués et le cluster VKS lui-même. Argo CD, le service en tech preview de VCF 9.1.1, construit le cluster et la pile de supervision depuis Git sur le management domain. Les étapes, le YAML, les onze choses qui ont fait perdre du temps, et le jour où la supervision n'a rien vu."
summary: "Argo CD comme VCF Service sur le management domain crée un cluster VKS depuis Git et y installe kube-prometheus-stack, un exporter vCenter et un exporter iDRAC. Un seul Grafana montre la consommation et la température CPU des Dell, le CPU ready des VM ESXi imbriquées, trois vCenter et le cluster. Le billet couvre la construction, les tableaux de bord, et pourquoi les alertes doivent aller quelque part."
tags: ["VCF 9.1.1", "Argo CD", "GitOps", "Grafana", "Prometheus", "VKS", "Supervisor", "Tech preview", "Holodeck", "Dell iDRAC"]
categories: ["Notes"]
showToc: true
tocOpen: false
params:
  seoDescription: "Argo CD (tech preview VCF 9.1.1) construit un cluster VKS et Grafana/Prometheus depuis Git pour un labo VCF : Dell, trois vCenter, VKS. Étapes et pièges."
---

Le labo Holodeck tourne sur deux serveurs Dell. Jusqu'ici, savoir si le labo allait bien voulait dire ouvrir quatre onglets : deux iDRAC, le vCenter extérieur et le vCenter imbriqué. Un seul Grafana couvre désormais tout : consommation et température CPU des Dell, CPU ready des VM ESXi imbriquées, les trois vCenter et le cluster Kubernetes qui héberge les tableaux de bord.

Rien n'est installé à la main. Le VCF Service Argo CD (la tech preview de VCF 9.1.1 décrite dans [le billet précédent](/fr/posts/argocd-vcf-service-tech-preview/)) tourne cette fois sur le **management domain**. Il crée le cluster VKS depuis Git, puis y installe Prometheus, Grafana et deux exporters depuis le même repo.

![Grafana, Lab: Dell power and thermal. Consommation, CPU le plus chaud, entrée d'air et état des deux Dell, puis six heures de consommation, de sortie des alimentations, de températures CPU et d'entrée d'air, de vitesse des ventilateurs, et le journal Lifecycle de l'iDRAC](/images/lab-monitoring/grafana-power-thermal.webp)

*Le tableau de bord à ouvrir en premier : consommation, température CPU, entrée d'air et ventilateurs des deux Dell, lus sur leurs iDRAC toutes les minutes.*

## Ce qui est surveillé

| Source | Exporter | Ce qu'il montre |
| --- | --- | --- |
| iDRAC9 du R740, iDRAC8 du R730xd | [idrac_exporter](https://github.com/mrlhansen/idrac_exporter) 2.6.3 (Redfish) | consommation par alimentation, températures CPU, entrée et sortie d'air, vitesse des ventilateurs, état du système, avertissements du journal Lifecycle |
| vCenter extérieur (les Dell et les VM ESXi imbriquées) | [vmware_exporter](https://github.com/pryorda/vmware_exporter) 0.18.4 | CPU et mémoire des Dell, CPU ready et mémoire de chaque VM ESXi imbriquée, espace des datastores |
| vc-mgmt-a et vc-wld01-a (le VCF imbriqué) | le même exporter, deux sections de plus | CPU et mémoire des hôtes par domaine, datastores vSAN, inventaire des VM |
| le cluster VKS lui-même | kube-prometheus-stack 92.17.0 (Prometheus 3.15, Grafana 13.3) | nodes, pods, API server, kubelet, CoreDNS, Prometheus lui-même |

Tous les comptes utilisés par les exporters sont en lecture seule : un rôle vCenter limité à `System.Anonymous`, `System.View` et `System.Read`, et un utilisateur iDRAC avec le rôle `ReadOnly`.

![Les deux exporters et ce qu'ils lisent : idrac_exporter lit l'iDRAC9 du R740 et l'iDRAC8 du R730xd en Redfish avec un utilisateur iDRAC en lecture seule ; vmware_exporter lit le vCenter extérieur, vc-mgmt-a et vc-wld01-a en tant que monitor@vsphere.local](/images/lab-monitoring/sources.svg)

## Comment les pièces s'assemblent

![Argo CD, sur le Supervisor du management domain, tire trois dossiers depuis GitHub. Ses trois Applications créent le cluster VKS mon-mgmt, y installent kube-prometheus-stack avec Grafana et Prometheus, et déploient les deux exporters du labo que Prometheus interroge](/images/lab-monitoring/architecture.svg)

Une nouvelle org VCF Automation, `platform-ops`, porte les outils du labo, ce qui garde les tenants applicatifs (`holo-east`, `tepless`) à part. Sa région `mgmt-a` est le Supervisor du management domain. L'org a un namespace, `platform-ops-mj3pd`, qui contient l'instance Argo CD. Argo CD y gère trois Applications :

1. **`mon-mgmt-cluster`** crée le cluster VKS `mon-mgmt` (un control plane, deux workers) depuis `clusters/mon-mgmt/cluster.yaml`.
2. **`monitoring-stack`** installe le chart Helm kube-prometheus-stack sur ce cluster : Prometheus avec 15 jours de données sur un volume vSAN de 30 Go, Grafana derrière un load balancer NSX, Alertmanager et node-exporter.
3. **`monitoring-exporters`** déploie `apps/monitoring` avec Kustomize : les deux exporters, leurs ServiceMonitors, et les deux tableaux de bord du labo sous forme de ConfigMaps que le sidecar de Grafana récupère.

![Argo CD, Applications : mon-mgmt-cluster, monitoring-exporters et monitoring-stack, toutes Healthy et Synced](/images/lab-monitoring/argocd-applications.webp)

*L'instance Argo CD du management domain : le cluster, le chart Helm et les exporters sont trois Applications.*

## Étape par étape

Le repo est [github.com/sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops/tree/mgmt-platform-ops), branche `mgmt-platform-ops`. Chaque étape ci-dessous nomme le dossier qu'elle utilise.

### 1. Un Supervisor de management utilisable par VCF Automation

Les régions VCF Automation demandent un Supervisor en réseau NSX VPC, et le service Argo CD a besoin des vSphere Pods et d'un load balancer. Le Supervisor que Holodeck déploie sur le cluster de management utilise le réseau VDS : un script le désactive puis le réactive en réseau NSX VPC (`platform/mgmt-supervisor/rebuild.sh`, une trentaine de minutes).

**Saisi sur le jumphost, dans `platform/mgmt-supervisor/` du clone du repo :**

```sh
./rebuild.sh disable   # removes the current Supervisor
./rebuild.sh enable    # enables it again from enable-spec.json, with NSX VPC networking
./rebuild.sh wait      # polls until RUNNING / READY
```

Le script appelle l'API REST du vCenter `vc-mgmt-a` en tant qu'`administrator@vsphere.local` ; le mot de passe est lu dans la variable d'environnement `VC_PASSWORD`.

Il est ensuite resté des heures sur « No node accepting vSphere Pods ». vLCM refuse d'installer le spherelet sur les hôtes tant que le test de santé vSAN *Can vSAN cluster receive a host* n'est pas vert, et le vSAN de management imbriqué était jaune : manque d'espace, ancien format sur disque, et un contrôleur absent de la HCL parce qu'il est virtuel. Un disque de 450 Go de plus par hôte imbriqué, et la mise en silence des tests qui ne peuvent jamais passer dans un labo imbriqué, ont réglé le problème. `vsan-health.py`, dans le même dossier, indique quel test bloque.

**Saisi sur le jumphost, dans le même dossier :**

```sh
./vsan-health.py                      # non-green tests and silenced tests (read-only)
./vsan-health.py silence <id> [<id>]  # silence the tests named by their id
```

### 2. Les étapes fournisseur dans VCF Automation

Une fois par labo, en tant que fournisseur :

- un réseau de tenant sur le routeur Holodeck : le VLAN 204 avec la gateway `10.204.204.1/24`, mis en place par le script `lab/holodeck/holo-vlan204.sh` et son unité systemd, parce que VCF Automation refuse le bloc externe du Day-0 ;
- la région `mgmt-a` à partir du nouveau Supervisor, le réseau externe de la région (IP space `platform-204`, `10.204.204.0/24`, et la connexion VLAN distribuée `d-platform-204` sur le VLAN 204), l'org `platform-ops`, son administrateur, un quota de région et les réglages réseau régionaux : `platform/platform-ops/provider.py` les crée par l'API de VCF Automation ;
- le VCF Service Argo CD, installé pour la région `mgmt-a` dans l'interface fournisseur de VCF Automation (Service Management, VCF Services, Argo CD, Install).

**Saisi sur le holorouter, avec `holo-vlan204.sh` et `holo-vlan204.service` copiés depuis `lab/holodeck/` du repo :**

```sh
cp holo-vlan204.sh /usr/local/bin/ && chmod +x /usr/local/bin/holo-vlan204.sh
cp holo-vlan204.service /etc/systemd/system/ && systemctl enable --now holo-vlan204
```

Le script crée la sous-interface `eth1.204` avec l'adresse de la gateway et redirige vers cette gateway les requêtes DNS en UDP envoyées à `10.1.1.1` depuis ce VLAN. `systemctl enable --now` lance l'unité tout de suite et à chaque démarrage.

**Saisi sur le jumphost, dans `platform/platform-ops/` du clone du repo :**

```sh
./provider.py all      # region, network, org, quota, regional networking settings, in order
./provider.py status   # what exists
```

`all` recherche d'abord chaque objet par son nom et peut donc être relancé ; chaque étape se lance aussi seule (`region`, `network`, `org`, `quota`, `rns`). Le script se connecte à VCF Automation en tant qu'admin fournisseur, avec le mot de passe lu dans la variable d'environnement `VCFA_PASSWORD`.

### 3. Namespace, instance Argo CD, entités gérées

En tant que `platform-admin` de la nouvelle org, `platform/platform-ops/apply.sh` applique le VPC, son attachement et son load balancer, le namespace, puis l'objet `ArgoCD` :

**Saisi sur le jumphost, dans `platform/platform-ops/` du clone du repo :**

```sh
./apply.sh network    # VPC, attachment + load balancer, namespace
./apply.sh instance   # the ArgoCD object
```

**Fichier `platform/platform-ops/04-argocd-instance.yaml` dans le repo Git :**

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

`<platform-admin user id>` est l'identifiant VCF Automation de `platform-admin` (le claim OIDC `sub`) ; la ligne `g` donne à cet utilisateur le rôle Argo CD `role:admin`, et `defaultPolicy: role:readonly` s'applique à tous les autres utilisateurs connectés.

Quelques minutes plus tard, il répond sur `https://10.204.204.3`. Deux étapes suivent. Le compte de service de l'instance reçoit le rôle **ArgoCD Instance** dans l'org. Puis des objets `ManagedEntity` enregistrent les cibles : le namespace lui-même, et le cluster VKS `mon-mgmt`, qui n'existe pas encore.

**Saisi sur le jumphost, dans le même dossier :**

```sh
SUPERVISOR_CONTEXT=<context name> ./apply.sh register   # RoleBinding + ManagedEntities
```

`SUPERVISOR_CONTEXT` est le contexte `kubectl` du Supervisor de management, créé au préalable avec `kubectl vsphere login --server <mgmt Supervisor VIP>` : `register` passe par l'API du Supervisor, pas par VCF Automation.

### 4. Le cluster, depuis Git

`argocd-apps-mgmt/mon-mgmt-cluster.yaml` fait pointer Argo CD vers `clusters/mon-mgmt`. Le cluster est un simple objet Cluster API : classe `builtin-generic-v3.7.0`, Kubernetes v1.35.6, Photon 5, un control plane best-effort-small et deux workers best-effort-medium. Le seul réglage non standard est la règle du firewall des nodes pour node-exporter, expliquée dans les pièges :

**Extrait de `clusters/mon-mgmt/cluster.yaml` dans le repo Git :**

```yaml
    variables:
    - name: node
      value:
        firewall:
          inboundRules:
          - {protocol: tcp, fromPort: 9100, toPort: 9100, source: 172.24.0.0/23}
```

### 5. Prometheus et Grafana

`argocd-apps-mgmt/monitoring-stack.yaml` est une Application Argo CD qui contient le chart Helm et ses valeurs. Les valeurs qui comptent :

- Grafana reçoit un Service `LoadBalancer`, et NSX lui attribue `10.204.204.6`.
- Le mot de passe admin vient d'un Secret existant (`grafana-admin`) et n'apparaît jamais dans Git.
- Grafana et Prometheus reçoivent des PVC sur la politique de stockage vSAN de management.
- `serviceMonitorSelectorNilUsesHelmValues: false`, pour que Prometheus prenne les ServiceMonitors des exporters.
- Les collectes d'etcd, du scheduler, du controller-manager et de kube-proxy sont coupées. Les pods n'atteignent pas ces ports du control plane VKS, et ces cibles resteraient en panne indéfiniment.
- Trois tableaux de bord VMware de la communauté (grafana.com 18017, 18018, 18019) sont téléchargés au démarrage.

### 6. Comptes en lecture seule et exporters

Les exporters ont besoin d'un compte sur chaque vCenter et chaque iDRAC. Ce sont des identifiants de labo : ils vivent dans deux Secrets créés une fois avec `kubectl`, et le repo ne contient que des exemples (`apps/monitoring/secrets.example/`). Sur chaque vCenter :

**Saisi sur le jumphost, avec `govc` pointé tour à tour vers chaque vCenter :**

```sh
govc role.create "Monitoring Read-Only" System.Anonymous System.View System.Read
govc sso.user.create -p "$MONITOR_PASSWORD" monitor
govc permissions.set -principal monitor@vsphere.local -role "Monitoring Read-Only" -propagate=true /
```

`$MONITOR_PASSWORD` contient le mot de passe choisi pour le nouvel utilisateur SSO `monitor`. `-propagate=true /` pose la permission à la racine de l'inventaire et la laisse s'appliquer à tout ce qui se trouve en dessous.

Sur chaque iDRAC, un `PATCH` Redfish sur un emplacement de compte libre avec `{"UserName": "monitor", "RoleId": "ReadOnly", "Enabled": true}`. L'iDRAC8 range ses comptes ailleurs (voir les pièges).

**Les deux Secrets, saisis sur le jumphost avec `kubectl` vers le cluster `mon-mgmt` :**

```sh
kubectl --context mon-mgmt -n monitoring create secret generic idrac-exporter-config \
  --from-file=idrac.yml=./idrac.yml
kubectl --context mon-mgmt -n monitoring create secret generic vcenter-exporter-env \
  --from-literal=VSPHERE_MGMT_HOST=vc-mgmt-a.site-a.vcf.lab --from-literal=VSPHERE_MGMT_USER=monitor@vsphere.local --from-literal=VSPHERE_MGMT_PASSWORD='...' --from-literal=VSPHERE_MGMT_IGNORE_SSL=True \
  --from-literal=VSPHERE_WLD01_HOST=vc-wld01-a.site-a.vcf.lab --from-literal=VSPHERE_WLD01_USER=monitor@vsphere.local --from-literal=VSPHERE_WLD01_PASSWORD='...' --from-literal=VSPHERE_WLD01_IGNORE_SSL=True \
  --from-literal=VSPHERE_OUTER_HOST=<outer vCenter> --from-literal=VSPHERE_OUTER_USER=monitor@vsphere.local --from-literal=VSPHERE_OUTER_PASSWORD='...' --from-literal=VSPHERE_OUTER_IGNORE_SSL=True
```

`idrac.yml` est une copie locale de la configuration de `apps/monitoring/secrets.example/idrac-exporter-config.yaml`, avec le vrai mot de passe ajouté ; `'...'` remplace le mot de passe du compte `monitor`, et `<outer vCenter>` l'adresse du vCenter extérieur.

Ensuite, la troisième Application, `monitoring-exporters`, synchronise `apps/monitoring`.

![Argo CD, arbre de monitoring-exporters : deux ConfigMaps de tableaux de bord, les Services idrac et vmware, Deployments, ReplicaSets et pods, et deux ServiceMonitors](/images/lab-monitoring/argocd-exporters-tree.webp)

*`monitoring-exporters` dans Argo CD : la sortie de Kustomize, synchronisée depuis la branche.*

## Les tableaux de bord

![Grafana, Lab: physical Dells and nested ESXi. VM allumées par vCenter, CPU et mémoire des Dell, CPU ready et mémoire des VM ESXi imbriquées, CPU et mémoire des hôtes par domaine imbriqué, espace libre des datastores](/images/lab-monitoring/grafana-nested-hosts.webp)

*Lab: physical Dells and nested ESXi. Le panneau qui justifie tout le projet est le **CPU ready** des VM ESXi imbriquées : il fait apparaître la surcharge des Dell bien avant la latence vSAN.*

![Grafana, VMware Overview (grafana.com 18017) : nombre de VM, uptime, VM par datastore, CPU et mémoire des hôtes, occupation et provisionnement des datastores, CPU, mémoire, latence disque et swap des VM](/images/lab-monitoring/grafana-vmware-overview.webp)

*Le VMware Overview de la communauté sur les trois vCenter, une fois sa source de données associée (voir les pièges). Le provisionnement au-dessus de 100 % vient des disques imbriqués en thin provisioning.*

![Grafana, Node Exporter / Nodes pour un node VKS de mon-mgmt : CPU, charge, mémoire, disque et réseau](/images/lab-monitoring/grafana-node-exporter.webp)

*Le cluster se surveille lui-même : node-exporter sur les trois nodes VKS.*

![État des cibles Prometheus : les cibles idrac-exporter des deux iDRAC actives, avec leur durée de collecte](/images/lab-monitoring/prometheus-targets.webp)

*L'état des cibles Prometheus. L'iDRAC8 du R730xd met environ 17 s par collecte, l'iDRAC9 du R740 environ 6 s.*

Les six dernières heures, lues sur les tableaux de bord le 3 décembre :

- Le R730xd tourne à environ 109 % de son CPU nominal et 94 % de sa mémoire. C'est le serveur le plus chargé.
- Le R740 consomme entre 400 et 650 W, ses CPU restent entre 80 et 100 °C, et le journal Lifecycle de son iDRAC continue d'ajouter des événements « CPU 1 temperature is greater than the upper critical threshold ».
- Le CPU ready des VM ESXi imbriquées reste surtout entre 2 et 4 % par vCPU, avec de courts pics près de 9 %.

L'essentiel correspondait à ce que le labo laissait deviner. La différence, c'est qu'il existe maintenant un historique, et qu'il tranche une question matérielle. Le R730xd est chargé, mais ses VM attendent rarement le CPU : de nouveaux processeurs y changeraient peu de chose. C'est le R740 qui demande de l'attention, et ce qu'il lui faut, c'est un meilleur refroidissement.

## Le jour où elle n'a rien vu

Le 2 décembre, le labo a connu sa pire journée. Avec NSX Federation et VCF Automation actifs en même temps, le R740 a dépassé 100 % de CPU, et les accès disque des hôtes imbriqués qu'il porte ont commencé à expirer. À 10 h 53, un hôte de management a perdu un groupe de disques vSAN ; à 11 h 17, un deuxième a perdu le sien ; vers 11 h 45, VCF Operations a cessé de répondre parce que son disque avait perdu son quorum.

Grafana n'en montre rien.

![Chronologie du 2 décembre (heure de l'Est) : idrac_exporter et vmware_exporter en panne dès 00 h 21, les cibles Kubernetes actives ; rien d'enregistré de 13 h 41 à 18 h 17, tout revenu à 18 h 17 ; les pertes de groupes de disques à 10 h 53 et 11 h 17 et le blocage de VCF Operations vers 11 h 45 tombent pendant la panne des exporters](/images/lab-monitoring/blind-spot.svg)

Les deux exporters du labo étaient déjà en panne à 00 h 21, plus de dix heures avant la chute du premier groupe de disques. Les cibles Kubernetes autour d'eux sont restées actives : la pile elle-même tournait, et la coupure se situait sur le chemin entre les exporters et les iDRAC et vCenter. À partir de 13 h 41, Prometheus n'a plus rien enregistré du tout, et à 18 h 17 tout était revenu. La panne des exporters venait de problèmes d'alimentation électrique dans le labo cette nuit-là, sans lien avec la surcharge.

La pile, elle, a remarqué le problème. kube-prometheus-stack fournit une alerte `TargetDown`, et Prometheus l'enregistre comme active pour les deux exporters toute la matinée. Personne ne l'a reçue : la configuration Alertmanager par défaut du chart envoie toutes les alertes vers un récepteur nommé `"null"`.

Deux leçons pour toute supervision de labo qui tourne dans le labo qu'elle surveille :

- **Donner un récepteur à Alertmanager.** Sans lui, toutes les alertes du chart ne sont que de la décoration. Un mail ou un webhook vers un téléphone suffit.
- **Surveiller le surveillant depuis l'extérieur.** Un cluster posé sur le vSAN de management tombe avec le vSAN de management. Quelque chose qui tourne ailleurs, même une tâche cron sur un jumphost qui vérifie le `up` des deux exporters, aurait signalé le trou dès le matin.

## Pièges

Onze choses ont fait perdre du temps. La plupart viennent du labo imbriqué ou de la tech preview, et chacune se corrige en une ligne une fois la cause connue.

| Symptôme | Cause | Correction |
| --- | --- | --- |
| Pas de région VCF Automation depuis le Supervisor de management | il a été construit en réseau VDS | reconstruire le Supervisor en réseau NSX VPC |
| Supervisor bloqué sur « No node accepting vSphere Pods » | vLCM n'installe le spherelet que si la santé vSAN est verte ; le vSAN imbriqué était jaune | ajouter de la capacité, mettre en silence les tests impossibles dans un labo imbriqué (`vsan-health.py`) |
| Instance Argo CD Ready mais incapable de gérer quoi que ce soit | le compte de service n'a pas de rôle | lui donner **ArgoCD Instance** dans l'org. Par l'API, c'est `PUT /cloudapi/1.0.0/serviceAccounts/<id>` avec `roles` ; `roleEntityRefs` est refusé |
| Cluster VKS bloqué, aucune VM de node : erreur NSX 610711 « Private ip blocks are not configured in parent VPC » | les sous-réseaux des nodes VKS viennent du bloc privé du VPC | ajouter `privateIPs: [172.24.0.0/23]` au VPC |
| « Could not resolve KR/OSImage » | la version d'OS de Photon est `5`, pas `5.0` | `os-name=photon,os-version=5` |
| ManagedEntity `mon-mgmt` bloquée en Failed | créée avant que le cluster existe ; le contrôleur ne réessaie pas | la supprimer et la réappliquer une fois le cluster en place |
| node-exporter actif seulement sur le node où tourne Prometheus | le firewall des nodes VKS rejette tout ce qui n'est pas dans sa liste d'autorisation ; NSX n'y était pour rien (la règle par défaut du VPC l'autorise) | `node.firewall.inboundRules` pour TCP 9100 depuis le sous-réseau des nodes ; le changement remplace les nodes |
| `password policy is not satisfied` à la création de `monitor@vsphere.local` | la politique SSO par défaut du vCenter limite à 20 caractères | un mot de passe plus court |
| Redfish `Accounts/3 is invalid` sur le R730xd | l'iDRAC8 2.x range ses comptes sous `/redfish/v1/Managers/iDRAC.Embedded.1/Accounts/` | essayer ce chemin quand `/AccountService/Accounts` échoue |
| idrac_exporter en `ImagePullBackOff`, puis `cannot unmarshal !!map into bool` | les images sont étiquetées `2.6.3` (sans `v`) ; la 2.x attend `metrics: {system: true}`, pas des maps | corriger l'étiquette et la configuration ; l'iDRAC8 demande aussi un délai de collecte de 90 s |
| Tableaux de bord VMware de la communauté avec triangles rouges et N/A | leur entrée de source de données s'appelle `DS_PROMETHEUS-VICTORIAMETRICS` | `datasource: [{name: DS_PROMETHEUS-VICTORIAMETRICS, value: prometheus}]` dans les valeurs Grafana |

Le piège du firewall des nodes dépasse le cadre de la supervision.

![Trois nodes VKS, chacun avec une liste d'autorisation nftables et un node-exporter sur le port 9100. Prometheus, sur le worker 1, atteint son propre node-exporter ; ses collectes vers le control plane et le worker 2 sont rejetées jusqu'à ce que la spec du cluster ajoute TCP 9100 depuis 172.24.0.0/23](/images/lab-monitoring/node-firewall.svg)

Les nodes VKS ont un firewall local (nftables, politique « drop » en entrée). Il autorise SSH, BGP, kubelet, les agents VKS, les NodePorts et Geneve, et rien d'autre. Tout DaemonSet qui écoute sur un port de l'hôte a besoin d'une règle dans la spec du cluster, et modifier cette règle remplace les nodes.

## En résumé

Le labo se surveille maintenant depuis le management domain, et tout est dans Git : le cluster, les valeurs du chart, les exporters et les tableaux de bord. Le reconstruire, c'est trois Applications Argo CD et deux Secrets. Le VCF Service Argo CD a fait sa part sans difficulté une fois le Supervisor sous-jacent correctement configuré ; l'essentiel du temps est parti dans le labo imbriqué, avec la santé vSAN, le firewall des nodes VKS et un iDRAC de dix ans. Le 2 décembre a aussi montré ce qui manque encore : un récepteur pour Alertmanager, et une vérification qui vit en dehors du labo.

Tout est dans [sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops/tree/mgmt-platform-ops), branche `mgmt-platform-ops` : `platform/mgmt-supervisor/`, `platform/platform-ops/`, `clusters/mon-mgmt/`, `apps/monitoring/` et `argocd-apps-mgmt/`.
