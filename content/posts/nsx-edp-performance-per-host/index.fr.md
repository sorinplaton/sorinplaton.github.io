---
title: "NSX Enhanced Datapath : ce que c'est, comment l'activer, comment changer de mode"
date: 2026-11-14
description: "Ce que font EDP Standard et EDP Performance sous NSX 4.2.4, comment activer EDP Performance un hôte à la fois en passant par EDP Standard sur un cluster qui tourne déjà avec NSX, et comment changer de mode ou revenir à Standard, dans l'interface et par l'API."
summary: "NSX Enhanced Datapath (EDP) ajoute un cache de flux au host switch ESX et existe en deux modes, EDP Standard et EDP Performance. Le billet active EDP Performance sur un cluster qui tourne déjà avec NSX 4.2.4, un hôte à la fois en mode maintenance, dans l'interface, par l'API ou avec un script. NSX refuse le passage direct de Standard à Performance : tout changement de mode passe donc par EDP Standard, retour compris."
tags: ["NSX", "Enhanced Datapath", "EDP", "ENS", "vSphere 8", "Transport Node Profile", "Holodeck"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/edp-perf/fig-01-mode-transitions.svg"]
params:
  seoDescription: "NSX Enhanced Datapath expliqué : les deux modes EDP, l'activation d'EDP Performance hôte par hôte et le changement de mode via EDP Standard. Interface et API."
---

NSX Enhanced Datapath (EDP) est un chemin de paquets plus rapide dans le host switch ESX, décliné en deux modes : EDP Standard et EDP Performance (l'ancien mode « ENS »). Ce guide explique ce que fait EDP, puis active EDP Performance sur un cluster où NSX tourne déjà en mode Standard, dans l'interface, par l'API et avec un script. Le passage d'un mode à l'autre, retour à Standard compris, est traité ensuite.

*Novembre 2026 · NSX 4.2.4.1 · vCenter 8.0 U3 · ESX 8.0 U3i · les noms des exemples viennent du lab*

## Qu'est-ce qu'Enhanced Datapath

EDP reprend des idées de DPDK. Là où le datapath standard analyse et classe chaque paquet à travers tout le pipeline de commutation et de firewall, EDP ajoute un cache de flux : le premier paquet d'un flux suit le chemin complet et les suivants réutilisent le résultat. Il tient aussi compte de NUMA et cherche à traiter les paquets sur le node NUMA de la carte réseau. Dans les deux modes, il faut des cartes réseau et des drivers certifiés.

EDP Standard fonctionne par interruptions et ne réserve aucun cœur, ce qui convient aux clusters généralistes : il y consomme moins de CPU pour le même trafic. EDP Performance dédie des cœurs logiques qui interrogent les cartes réseau en permanence. La latence baisse, au prix de ces cœurs que les VM ne peuvent pas utiliser, même sans trafic. Ce mode vise les fonctions réseau télécom (NFV) et les autres workloads qui traitent beaucoup de paquets. Rien de tout cela n'est mesuré ici, car le lab est imbriqué. Le billet montre seulement comment régler le mode et en changer sans risque.

### Trois modes de host switch, trois noms

L'interface et l'API donnent des noms différents au même mode. La dernière colonne montre ce qui change sur l'hôte.

| Interface (Advanced Configuration › Mode) | API `host_switch_mode` | Ce qui change sur l'hôte |
|---|---|---|
| Standard | `STANDARD` | Datapath normal, driver du constructeur (`nvmxnet3` ici) |
| Enhanced Datapath – Standard | `ENS_INTERRUPT` | Driver ENS (`nvmxnet3_ens`), piloté par interruptions, pas de cœurs dédiés |
| Enhanced Datapath – Performance | `ENS` | Driver ENS, polling sur des cœurs logiques dédiés, `cpu_config` est obligatoire |

`cpu_config` est une liste de paires `{numa_node_index, num_lcores}`. Ces cœurs sont retirés aux VM et tournent en boucle pour le datapath : sur du vrai matériel, la liste se dimensionne avec soin.

La documentation récente de Broadcom, dont le KB 402229, appelle EDP Performance « EDP Dedicated ». Le mode reste le même, toujours `ENS` dans l'API. Le billet garde le nom « Enhanced Datapath – Performance », celui qu'affiche l'interface de NSX 4.2.4 dans ce lab.

## Activer EDP

Activer EDP Performance revient à y amener tous les hôtes sans retirer NSX du cluster. L'opération se fait hôte par hôte, chacun en mode maintenance. Chaque hôte passe par EDP Standard avant d'arriver à Performance, parce que NSX refuse le passage direct (la partie sur les changements de mode explique pourquoi).

### Avant de commencer

1. Les cartes réseau doivent être compatibles ENS. Sur chaque hôte, `esxcfg-nics -e` doit afficher `ENS Capable = True` pour les uplinks du switch NSX. Vérifiez le driver et le firmware exacts dans le Broadcom Compatibility Guide.
2. vCenter doit autoriser vMotion entre hôtes dans des modes différents, puisque pendant le déploiement certains hôtes sont dans un mode et d'autres dans l'autre. Réglez le paramètre avancé de vCenter `config.vpxd.network.allowVmotionBetweenENSModes = true` (vCenter › Configure › Advanced Settings, ou `govc option.set config.vpxd.network.allowVmotionBetweenENSModes true`).
3. Clonez le Transport Node Profile. Le clone garde le host switch, l'uplink profile et le pool d'IP. Seul le mode change, avec `cpu_config` en plus pour Performance. Ne l'attachez pas encore. Dans les exemples, les profils s'appellent `edp-tnp` (Standard) et `edp-tnp-ens` (Performance).
4. Il faut de la place pour vider un hôte à la fois, avec DRS en mode entièrement automatisé ou par vMotion manuel. L'hôte doit être vide avant d'y toucher.

### Le déroulé en un coup d'œil

L'activation et le retrait d'EDP Performance suivent les mêmes étapes. Seuls changent le sens des passages d'un mode à l'autre et le profil attaché à la fin.

1. **Préparer une fois.** Cloner le Transport Node Profile du cluster et régler le mode cible sur la copie (`edp-tnp-ens`, EDP Performance avec 2 lcores sur le NUMA 0). Dans vCenter, autoriser le vMotion entre hôtes de modes différents. Pour le retour, il n'y a rien à préparer, car le profil Standard `edp-tnp` existe toujours.
2. **Un hôte à la fois.** Migrer les VM hors de l'hôte par vMotion et le passer en mode maintenance. Changer son host switch en deux étapes, `STANDARD → ENS_INTERRUPT → ENS` (ou l'inverse), environ 10 secondes chacune. Vérifier l'hôte, sortir du mode maintenance, passer au suivant.
3. **Terminer au niveau du cluster.** Attacher le profil correspondant au cluster. Tous les hôtes y sont déjà conformes, donc NSX passe directement à `SUCCESS`.

![Déroulé de l'activation et du retrait d'EDP Performance, hôte par hôte](/images/edp-perf/fig-04-quick-flow.svg)

### Dans l'interface

Commencez avec l'hôte vide et en mode maintenance.

**1. Ouvrir l'hôte.** System › Fabric › Hosts, déplier le cluster, cliquer sur les trois points à côté de l'hôte (le menu du cluster ne sert qu'à la fin), **Configure NSX**.

![Vue Hosts de NSX, menu de l'hôte ouvert sur Configure NSX](/images/edp-perf/gui-01-host-menu-configure-nsx.webp)

**2. Modifier le host switch.** Next pour passer *Host details*. Sur *Prepare Host*, les trois points de la ligne `edp-vds` › **Edit**, puis déplier **Advanced Configuration**. Le mode est en bas.

![Host switch en édition, Advanced Configuration déplié, Mode sur Standard](/images/edp-perf/gui-02-edit-host-switch-standard.webp)

**3. Premier passage.** Ouvrir la liste Mode. Depuis Standard, l'interface ne propose que Standard et Enhanced Datapath – Standard. L'absence de Performance dans la liste est la façon dont l'interface impose la règle des deux étapes, expliquée dans *Pourquoi le passage direct échoue*. Choisir **Enhanced Datapath – Standard**, **Add**, **Finish**. Une dizaine de secondes plus tard, l'hôte est réalisé en `ENS_INTERRUPT`.

![Liste Mode depuis Standard : seuls Standard et Enhanced Datapath – Standard sont proposés](/images/edp-perf/gui-03-modes-from-standard.webp)

**4. Second passage.** De nouveau Configure NSX sur le même hôte, Edit, Advanced Configuration. La liste propose maintenant les trois modes. Choisir **Enhanced Datapath – Performance** fait apparaître à côté un champ **CPU Config** obligatoire.

![Liste Mode depuis Enhanced Datapath – Standard : les trois modes sont proposés](/images/edp-perf/gui-04-modes-from-edp-standard.webp)

![Mode sur Enhanced Datapath – Performance, avec le champ CPU Config obligatoire](/images/edp-perf/gui-05-performance-cpu-config.webp)

**5. Lui donner des cœurs.** **Set** › **Add** : NUMA node index `0`, lcores per NUMA node `2`. Add, Save, puis Add et Finish dans l'assistant.

![Boîte CPU Config : NUMA Node Index 0, LCores per NUMA Node 2](/images/edp-perf/gui-06-cpu-config-dialog.webp)

**6. Vérifier sur l'hôte.** Dans le shell ESXi de l'hôte, `nsxdp-cli ens switch list` affiche maintenant un switch ENS avec deux lcores, et `esxcfg-nics -e` montre les uplinks NSX sur le driver `_ens` avec `ENS Driven = True`. vmnic0 (gestion) et vmnic3 (vMotion, VDS séparé) ne bougent pas. Sortir du mode maintenance et passer à l'hôte suivant.

![Vérification sur l'hôte : switch ENS avec 2 lcores, uplinks NSX sur nvmxnet3_ens](/images/edp-perf/cli-02-host-ens-verified.webp)

Tant que la conversion avance hôte par hôte, le cluster pointe toujours vers l'ancien profil et NSX marque les hôtes convertis en *Mismatch*. C'est attendu, et l'état se corrige à la dernière étape.

![Vue Hosts de NSX pendant le déploiement, un hôte en Mismatch](/images/edp-perf/gui-09-mismatch-during-rollout.webp)

**7. Attacher le profil au cluster.** Quand tous les hôtes sont en Performance, sélectionner le cluster, **Configure NSX**, choisir le profil Performance (`edp-tnp-ens`), Save. Les hôtes y correspondent déjà : il n'y a rien à pousser et le cluster passe à *Prepared* avec le nouveau profil.

![edp-cluster sur le profil edp-tnp-ens, trois hôtes up, NSX Configuration Success](/images/edp-perf/gui-07-cluster-edp-tnp-ens.webp)

### Par l'API

L'assistant de l'interface écrit l'objet *host transport node* de l'API policy, et le chemin API travaille sur ce même objet : le lire, changer le mode, le réécrire, attendre, puis recommencer pour la seconde étape. Tous les blocs de cette section se saisissent dans la même session bash, sur une machine qui atteint le NSX Manager et vCenter en HTTPS et où `curl`, `jq` et `govc` sont installés.

La session se prépare une fois. Le bloc demande le NSX Manager et ses identifiants, et ne les garde que dans des variables du shell :

```bash
read -rp  "NSX Manager FQDN or IP: " NSX
read -rp  "NSX user [admin]: " NSX_USER; NSX_USER=${NSX_USER:-admin}
read -rsp "NSX password: " NSX_PASS; echo
EP=/policy/api/v1/infra/sites/default/enforcement-points/default
nsx() { curl -sk -u "$NSX_USER:$NSX_PASS" -H 'Content-Type: application/json' "$@"; }
nsx "https://$NSX$EP/host-transport-nodes" \
  | jq -r '.results[] | [.display_name, .host_switch_spec.host_switches[0].host_switch_mode] | @tsv'
```

- `read -rp` affiche une question et range la réponse dans une variable. Le `-s` en plus masque le mot de passe pendant la saisie.
- `EP` est le chemin policy de l'enforcement point par défaut, commun à tous les appels qui suivent.
- `nsx` est une fonction shell autour de `curl` : `-s` masque la progression, `-k` ignore la vérification du certificat de NSX, `-u` envoie l'utilisateur et le mot de passe.
- `jq -r` affiche du texte brut au lieu de chaînes JSON, et `@tsv` met chaque résultat sur une ligne séparée par des tabulations.

Choisir ensuite l'hôte et récupérer son transport node :

```bash
read -rp "Host to change (name as listed above): " HOST
TN=$(nsx "https://$NSX$EP/host-transport-nodes" | jq -r --arg h "$HOST" '.results[] | select(.display_name==$h) | .id')
echo "transport node: $TN"
```

`--arg h "$HOST"` passe la variable du shell à `jq` sous le nom `$h`.

Le mode maintenance relève de vCenter. `govc` ne pose aucune question de lui-même, donc ses variables sont aussi saisies par des questions :

```bash
read -rp  "vCenter FQDN or IP: " VC
read -rp  "vCenter user [administrator@vsphere.local]: " VC_USER; VC_USER=${VC_USER:-administrator@vsphere.local}
read -rsp "vCenter password: " VC_PASS; echo
export GOVC_URL="https://$VC" GOVC_USERNAME="$VC_USER" GOVC_PASSWORD="$VC_PASS" GOVC_INSECURE=1
```

`GOVC_URL`, `GOVC_USERNAME` et `GOVC_PASSWORD` indiquent à `govc` où et comment se connecter. `GOVC_INSECURE=1` ignore la vérification du certificat de vCenter.

Avant la première étape, l'hôte est vidé et mis en mode maintenance (avec DRS entièrement automatisé, `govc` attend que DRS déplace les VM) :

```bash
govc host.maintenance.enter "$HOST"
```

Première étape, `ENS_INTERRUPT`. L'objet est gardé entier, seul le mode change, et il repart par PUT (avec le `_revision` qui vient d'être lu) :

```bash
nsx "https://$NSX$EP/host-transport-nodes/$TN" \
  | jq '.host_switch_spec.host_switches[].host_switch_mode = "ENS_INTERRUPT"
      | .host_switch_spec.host_switches[].cpu_config = []' > tn-hop1.json
nsx -X PUT "https://$NSX$EP/host-transport-nodes/$TN" -d @tn-hop1.json
```

`-X PUT` fixe la méthode HTTP et `-d @tn-hop1.json` envoie le fichier comme corps de la requête.

Attendre que le transport node soit réalisé :

```bash
nsx "https://$NSX$EP/host-transport-nodes/$TN/state" \
  | jq -r '.state, .node_deployment_state.state'      # success / success
```

Deuxième étape, `ENS` avec ses cœurs. Le bloc demande le node NUMA et le nombre de lcores, puis relit le transport node, car la révision a changé :

```bash
read -rp "NUMA node index [0]: " NUMA; NUMA=${NUMA:-0}
read -rp "lcores per NUMA node [2]: " LCORES; LCORES=${LCORES:-2}
nsx "https://$NSX$EP/host-transport-nodes/$TN" \
  | jq --argjson n "$NUMA" --argjson l "$LCORES" \
       '.host_switch_spec.host_switches[].host_switch_mode = "ENS"
      | .host_switch_spec.host_switches[].cpu_config = [{"numa_node_index":$n,"num_lcores":$l}]' > tn-hop2.json
nsx -X PUT "https://$NSX$EP/host-transport-nodes/$TN" -d @tn-hop2.json
```

`--argjson` passe la valeur à `jq` comme un nombre JSON, alors que `--arg` passerait une chaîne.

L'attente se fait comme pour la première étape. L'hôte sort ensuite du mode maintenance, et c'est au tour du suivant :

```bash
nsx "https://$NSX$EP/host-transport-nodes/$TN/state" \
  | jq -r '.state, .node_deployment_state.state'      # success / success
govc host.maintenance.exit "$HOST"
```

Une fois tous les hôtes faits, le profil s'attache au cluster par une mise à jour de sa transport node collection :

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

### Toute la boucle avec un script

Un petit script Python enchaîne toute la boucle (évacuation, mode maintenance, les deux étapes, attente, sortie, hôte suivant, puis attachement du profil), avec pyVmomi pour vCenter et l'API policy de NSX : [edp_per_host.py](https://github.com/sorinplaton/nsx-edp-test-plan/blob/main/tools/edp_per_host.py) (`pip install pyvmomi requests`). Lancé sans argument, il demande tout. D'abord les adresses de vCenter et de NSX, les utilisateurs et les mots de passe (saisis masqués, jamais enregistrés). Ensuite le cluster, le mode visé, les lcores pour Performance et le profil à attacher, choisis dans des listes lues dans l'environnement. Il vérifie le paramètre vMotion de vCenter, affiche le plan et ne démarre qu'après la saisie de `YES`. Une pause avant chaque hôte est possible, et `--dry-run` s'arrête après le plan.

Il se lance depuis le répertoire `tools` du repo, sur une machine avec Python 3 qui atteint vCenter et le NSX Manager :

```bash
pip install pyvmomi requests
./edp_per_host.py              # asks for everything it needs
./edp_per_host.py --dry-run    # same questions, shows the plan, changes nothing
```

Chaque réponse peut aussi être donnée d'avance en option (`--vcenter`, `--vc-user`, `--nsx`, `--nsx-user`, `--cluster`, `--mode`, `--numa`, `--lcores`, `--tnp`, `--hosts`). Les mots de passe sont toujours demandés, ou lus dans les variables d'environnement `VC_PASS` et `NSX_PASS` si elles sont définies.

![Démarrage interactif d'edp_per_host.py : questions, choix du cluster et du mode, puis plan par hôte](/images/edp-perf/cli-07-script-prompts.webp)

Le script calcule lui-même les étapes et ignore les hôtes déjà dans le mode visé. Si DRS n'est pas entièrement automatisé, il attend que les VM de chaque hôte aient été déplacées à la main. Une exécution ressemble à ceci :

![Sortie du script à l'activation : un hôte ignoré, deux convertis, profil attaché, cluster SUCCESS](/images/edp-perf/cli-03-api-install.webp)

## Passer d'un mode à l'autre

Pour l'activation, chaque hôte est allé de Standard à Performance en deux étapes. Cette partie explique pourquoi NSX exige l'étape du milieu, donne les règles qui valent pour tout changement de mode, puis détaille le retour à Standard.

### Pourquoi le passage direct échoue

Dans le Transport Node Profile, le mode n'est qu'une liste déroulante. Le faire passer de Standard à Performance est refusé par NSX 4.2.4, qui demande de supprimer le host switch. Sur un cluster en production, cela revient à retirer l'overlay sous chaque VM. Gabe Rosas décrit sur [vcfcore.tech](https://vcfcore.tech/2025/11/25/how-to-enable-edp-standard-with-zero-impact/) une méthode bien moins brutale pour EDP Standard : changer un hôte à la fois pendant qu'il est en mode maintenance, et n'attacher le nouveau profil au cluster qu'à la fin. Avec une étape de plus, la même méthode mène jusqu'à Performance, et elle sert aussi pour le retour.

### Les règles en bref

- Le passage direct `STANDARD` ⇄ `ENS` est refusé avec l'erreur 9544, au niveau du cluster comme hôte par hôte.
- Le passage par le mode du milieu est accepté : `STANDARD` → `ENS_INTERRUPT` → `ENS`, un hôte à la fois, environ 10 secondes par étape. Le retrait suit le chemin inverse.
- Avec l'hôte en mode maintenance, le changement de datapath n'atteint pas les workloads. Ils ne voient que le vMotion qui vide chaque hôte.
- Une fois tous les hôtes convertis, le Transport Node Profile correspondant s'attache au cluster. NSX n'a plus rien à changer et passe directement à `SUCCESS`.

![Les trois modes de host switch NSX et les transitions acceptées ou refusées](/images/edp-perf/fig-01-mode-transitions.svg)

Ces règles valent pour tout changement de mode, Standard ⇄ EDP Standard ⇄ EDP Performance. Le script accepte n'importe quel mode visé, et la boucle hôte par hôte est celle de l'activation. La section suivante prend pour exemple le retour de Performance à Standard.

### Retour à Standard

Sur chaque hôte, les étapes s'enchaînent dans l'autre sens : `ENS` → `ENS_INTERRUPT` → `STANDARD`. Sauter l'étape du milieu et passer directement de `ENS` à `STANDARD` donne la même erreur 9544.

Dans l'interface (esx-edp-02), lancer Configure NSX sur l'hôte, Edit sur le host switch, Advanced Configuration. Depuis Performance, la liste ne propose qu'EDP Standard et Performance.

![Liste Mode depuis Performance : seuls les deux modes Enhanced Datapath sont proposés](/images/edp-perf/gui-08-modes-from-performance.webp)

Choisir **Enhanced Datapath – Standard**, Finish. Relancer Configure NSX et choisir **Standard**, Finish. Le switch ENS a disparu et les uplinks sont revenus sur le driver habituel :

![Après le retrait : plus de switch ENS, chaque vmnic revenu sur nvmxnet3](/images/edp-perf/cli-04-host-standard-verified.webp)

Par l'API, ce sont les deux mêmes PUT avec `ENS_INTERRUPT` puis `STANDARD`, `cpu_config` remis à `[]`. Autre possibilité, relancer le script et choisir **Standard** comme mode visé :

![Sortie du script pour le retrait : deux hôtes ramenés en STANDARD, un ignoré](/images/edp-perf/cli-05-api-remove.webp)

La dernière étape se fait au niveau du cluster : sélectionner le cluster, Configure NSX, choisir le profil Standard, Save.

![Boîte NSX Installation sur le cluster, Transport Node Profile edp-tnp sélectionné](/images/edp-perf/gui-10-cluster-apply-edp-tnp.webp)

![edp-cluster revenu sur le profil edp-tnp, NSX Configuration Success sur chaque hôte](/images/edp-perf/gui-11-cluster-back-to-standard.webp)

Juste après le retrait, un des hôtes est apparu *Degraded*. NSX voyait `uplink2` down alors qu'ESX voyait les deux liens up. C'était un état pNIC en cache, resté du changement de driver. L'état en temps réel (`GET /api/v1/transport-nodes/<id>/status?source=realtime` sur le NSX Manager, `<id>` étant l'ID du transport node de l'hôte) répondait `UP`, et l'interface a suivi peu après. Avant d'ouvrir un ticket, vérifiez l'état en temps réel.

## À garder en tête

Une modification du profil attaché au cluster touche tous les hôtes à la fois. Mieux vaut donc cloner le Transport Node Profile et n'attacher le clone qu'une fois que tous les hôtes y correspondent. D'ici là, *Mismatch* sur les hôtes convertis est normal, tout comme un *Degraded* périmé juste après le changement de driver.

En mode Performance, `cpu_config` retire des cœurs logiques aux VM sur chaque node NUMA listé, donc dimensionnez-le selon le trafic réellement attendu. Le gain d'EDP Performance se mesure sur le matériel et les drivers où il tournera. Le repo [nsx-edp-test-plan](https://github.com/sorinplaton/nsx-edp-test-plan) sur GitHub contient un plan de test avant/après pour cette mesure, ainsi que les scripts qui font les captures sur les hôtes, lancent iperf3 et sockperf puis comparent les résultats.

La méthode par hôte en mode maintenance vient du billet de Gabe Rosas [How to Enable EDP Standard with Zero Impact in VCF 5.2](https://vcfcore.tech/2025/11/25/how-to-enable-edp-standard-with-zero-impact/) et de sa [suite sur enable_uens.py](https://vcfcore.tech/2026/02/25/using-enable_uens-py-for-edp-transitions-in-vcf-5-2/), qui portent sur EDP Standard. Ce guide y ajoute la seconde étape vers Performance et le chemin du retour.
