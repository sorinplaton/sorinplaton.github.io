---
title: "Superviser NSX Federation dans VCF Operations, partie 1 : concevoir le management pack"
date: 2026-11-17
description: "VCF Operations 9.1.1 dispose d'une instance d'adaptateur pour chaque Local Manager NSX, mais ne voit rien d'une fédération NSX : ni Global Manager, ni synchronisation entre emplacements, ni tunnels RTEP, ni objets étendus. Cet article décrit la conception d'un management pack sur mesure dans un lab : ce que couvre l'intégration native, les appels d'API NSX qui donnent l'état de la fédération, le modèle d'objets, les métriques, et ce qu'a changé la relecture de la conception à l'échelle d'une grande entreprise."
summary: "Une fédération NSX 9.1 à deux emplacements tourne dans le lab, et VCF Operations n'en montre rien. Cette première partie précède toute ligne de code : elle vérifie l'intégration NSX native, explore les API du Global Manager et des Local Managers, puis fixe un premier modèle à 12 types d'objets, la liste des métriques et des propriétés, et les changements imposés par une relecture à l'échelle d'une grande entreprise."
tags: ["VCF 9.1.1", "NSX Federation", "VCF Operations", "Management pack", "Integration SDK", "Lab"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/nsx-federation-mp/gm-location-manager.webp"]
params:
  seoDescription: "Concevoir un management pack VCF Operations pour NSX 9.1 Federation : appels d'API, modèle d'objets, métriques, et les changements imposés par une relecture à l'échelle d'une grande entreprise."
---

Dans le lab, VCF Operations 9.1.1 a une instance d'adaptateur pour chaque Local Manager NSX, mais la fédération qui relie deux d'entre eux n'y apparaît nulle part. Il n'existe aucun objet, aucune métrique et aucune alerte pour le Global Manager, pour l'état de synchronisation entre les emplacements (les « Locations » de NSX Federation), pour les tunnels RTEP ou pour les gateways étendues. Cet article décrit la conception d'un management pack qui les ajoute. La construction et l'installation font l'objet de la [partie 2](/fr/posts/nsx-federation-management-pack-install/).

## Le lab

La fédération tourne dans un lab VCF 9.1.1. Son Global Manager, `nsx-gm-01a` (10.1.1.37, NSX 9.1.1), est un node actif unique, sans Standby Global Manager. Deux emplacements en NSX 9.1.1 y sont rattachés : `site-a-wld01` (Local Manager `nsx-wld01-a`, adresse IP virtuelle du cluster 10.1.1.24) et `site-a-wld03` (Local Manager `nsx-wld03-a`, adresse IP virtuelle du cluster 10.1.1.80). Chacun dispose d'un cluster Edge à deux nodes et de son propre VLAN RTEP. Le Global Manager porte une gateway Tier-0 en mode actif-actif (`fed-t0`, quatre sessions BGP vers le routeur du lab), trois gateways Tier-1, cinq segments (dont le segment étendu `fed-stretched`) et une stratégie de firewall (`fed-demo`). Le lab compte quatre Local Managers NSX en tout, dont deux font partie de la fédération.

Un Standby Global Manager, `nsx-gm-01b`, a été ajouté plus tard, avant l'installation. Le pack est donc testé avec les deux Global Managers ([partie 2](/fr/posts/nsx-federation-management-pack-install/)). La page « Location Manager » du Global Manager montre la fédération :

![Page Location Manager : un Global Manager actif, sans standby, deux emplacements synchronisés](/images/nsx-federation-mp/gm-location-manager.webp)

## Étape 1 : vérifier ce que VCF Operations collecte déjà

La première étape est un inventaire de ce qui est déjà collecté, fait par l'API de VCF Operations. Un pack qui referait le travail de l'intégration NSX native doublerait en effet le nombre d'objets et déclencherait deux alertes pour une même panne.

*À exécuter sur : le jumphost, vers l'API de VCF Operations.*

```bash
OPS=ops-a.site-a.vcf.lab
TOKEN=$(curl -sk https://$OPS/suite-api/api/auth/token/acquire \
  -H 'Content-Type: application/json' -H 'Accept: application/json' \
  -d '{"username":"admin","password":"'"$OPS_PW"'","authSource":"local"}' | jq -r .token)

# version, collectors, NSX adapter instances
curl -sk -H "Authorization: OpsToken $TOKEN" -H 'Accept: application/json' \
  https://$OPS/suite-api/api/versions/current
curl -sk -H "Authorization: OpsToken $TOKEN" -H 'Accept: application/json' \
  https://$OPS/suite-api/api/collectors
curl -sk -H "Authorization: OpsToken $TOKEN" -H 'Accept: application/json' \
  "https://$OPS/suite-api/api/adapters?adapterKindKey=NSXTAdapter"
```

`$OPS_PW` est une variable du shell qui contient le mot de passe du compte `admin` de VCF Operations, définie au préalable. Pour `curl`, `-s` masque la progression et `-k` désactive la vérification du certificat du serveur. `jq -r .token` extrait le token de la réponse JSON en texte brut, et chaque appel suivant l'envoie dans l'en-tête `Authorization: OpsToken`.

Les appels ont renvoyé ceci :

- Version : VCF Operations 9.1.1.
- Collecteur (proxy cloud) : `opscollector-01a`, de type `UNIFIED_CLOUD_PROXY`, à l'état `UP`. La construction en dépend, puisqu'un adaptateur écrit avec l'Integration SDK s'exécute dans un conteneur sur un proxy cloud et jamais sur le node d'analyse.
- Intégration NSX : le type d'adaptateur `NSXTAdapter` compte 50 types d'objets et 4 instances, une par Local Manager NSX du lab, y compris les deux qui ne font pas partie de la fédération. Aucun de ces 50 types ne correspond à un Global Manager, à un emplacement ou à un tunnel RTEP, et aucune instance ne pointe vers le Global Manager.
- Objets de la fédération : l'instance de `nsx-wld01-a` liste le cluster Edge `fed-ec-a` et le pool d'adresses IP RTEP, car ce sont des objets locaux. La recherche des objets globaux (`fed-t0`, `fed-stretched`) dans son inventaire n'a rien donné.

L'intégration native s'arrête donc aux objets locaux de chaque emplacement. Il reste au pack à ajouter les objets de la fédération et à les relier aux objets natifs.

## Étape 2 : trouver les appels d'API qui donnent l'état de la fédération

Tous les appels ci-dessous sont des GET, envoyés depuis le jumphost aux managers du lab. Le Global Manager publie son arborescence Policy sous `/global-manager/api/v1/global-infra`, tandis qu'un Local Manager expose les objets qu'il a reçus sous `/policy/api/v1/global-infra`.

Première question, celle de la connexion de la fédération. Elle se pose au Global Manager actif :

```bash
curl -sk -u "$NSX_USER:$NSX_PW" https://nsx-gm-01a.site-a.vcf.lab/api/v1/sites/status
```

`-u "$NSX_USER:$NSX_PW"` envoie un compte NSX en authentification HTTP basic. Ce sont deux variables du shell, définies au préalable. Le Global Manager répond :

```json
{"remote_connections": [
  {"site_name": "site-a-wld01", "stubs": [{"address": "10.1.1.25", "connection_up": true}]},
  {"site_name": "site-a-wld03", "stubs": [{"address": "10.1.1.81", "connection_up": true}]}],
 "active_standby_sync_statuses": []}
```

Les adresses renvoyées, 10.1.1.25 et 10.1.1.81, sont les adresses de node des deux Local Managers. Sur un Local Manager, le même appel renvoie ce que celui-ci voit du Global Manager et de l'autre emplacement. Lancé sur chaque manager, il distingue un emplacement perdu par le Global Manager de deux emplacements qui ne se voient plus.

**Un objet étendu est-il réalisé partout ?** Il faut un appel par objet, toujours sur le Global Manager actif :

```bash
curl -sk -u "$NSX_USER:$NSX_PW" \
 "https://nsx-gm-01a.site-a.vcf.lab/global-manager/api/v1/global-infra/realized-state/status?intent_path=/global-infra/segments/fed-stretched"
```

La réponse contient un état consolidé et un état par emplacement (`SUCCESS` pour les deux ici). L'appel complémentaire `/global-infra/span?intent_path=...` liste les emplacements que l'objet est censé atteindre, c'est-à-dire sa portée.

L'état des tunnels entre emplacements se trouve sur les Local Managers, par cluster Edge et par node Edge. Les deux appels suivants s'adressent au Local Manager `nsx-wld01-a` :

```bash
curl -sk -u "$NSX_USER:$NSX_PW" \
 https://nsx-wld01-a.site-a.vcf.lab/api/v1/edge-clusters/<edge-cluster-id>/inter-site/status
curl -sk -u "$NSX_USER:$NSX_PW" \
 https://nsx-wld01-a.site-a.vcf.lab/api/v1/transport-nodes/<edge-node-id>/inter-site/statistics
```

`<edge-cluster-id>` et `<edge-node-id>` désignent l'ID du cluster Edge et l'ID de transport node d'un node Edge.

Le premier appel renvoie les sessions BGP intersites de chaque node Edge (2 au total, 2 établies sur `edge-wld01-01a`), avec les adresses RTEP source et voisine. Le second renvoie, pour chaque tunnel, les octets, les paquets, les paquets rejetés et les paquets bloqués.

Les appels vérifiés :

| Question | Manager | Chemin d'API |
| --- | --- | --- |
| Rôle et cluster du Global Manager | Global | `/api/v1/cluster/status`, `/global-infra/global-managers` |
| Liste des emplacements, versions, adresses RTEP | Global | `/api/v1/sites`, `/global-infra/sites`, `/global-infra/federation-config` |
| Connexion entre managers | Les deux | `/api/v1/sites/status` |
| État de la synchronisation complète | Local | `/policy/api/v1/infra/full-sync-states` |
| Portée et réalisation d'un objet étendu | Global | `/global-infra/span`, `/global-infra/realized-state/status` |
| BGP intersite et statistiques des tunnels RTEP | Local | `/api/v1/edge-clusters/{id}/inter-site/status`, `/api/v1/transport-nodes/{id}/inter-site/bgp/summary`, `.../inter-site/statistics` |
| Voisins BGP des liaisons montantes du Tier-0 | Local | `/policy/api/v1/global-infra/tier-0s/{id}/locale-services/{location}/bgp/neighbors/status` |
| Statistiques des règles d'une stratégie de sécurité globale | Local | `/policy/api/v1/global-infra/domains/default/security-policies/{id}/statistics` |
| Sauvegarde, certificats, alarmes | Les deux | `/api/v1/cluster/backups/overview`, `/api/v1/trust-management/certificates`, `/api/v1/alarms` |

## Étape 3 : le modèle d'objets

Un management pack commence par un modèle d'objets, qui dit quels éléments existent, ce qui les identifie et lequel est le parent de l'autre. La première ébauche compte 12 types répartis en 4 chaînes. Le pack livré en compte 16 : ces 12, plus la fédération elle-même, le canal de synchronisation entre deux managers, le routeur de service Tier-0 sur un node Edge et la réalisation d'un objet étendu sur chaque emplacement ([partie 2](/fr/posts/nsx-federation-management-pack-install/)). L'ébauche modélise elle-même les nodes Edge, les gateways et les segments, et l'étape 5 explique pourquoi le pack livré le fait toujours.

![Modèle d'objets : 12 types répartis en quatre chaînes parent-enfant](/images/nsx-federation-mp/object-model.fr.svg?v=2)

Un objet identifié par une adresse IP ou par un FQDN devient un second objet, sans historique, dès qu'une adresse IP virtuelle change ou qu'un Global Manager bascule. Les identifiants proviennent donc de NSX et jamais d'une adresse de manager. Ce sont l'identifiant de fédération et l'identifiant de site pour les managers et les emplacements, l'identifiant de transport node pour les nodes Edge, les adresses RTEP et celles des pairs pour les tunnels et les sessions BGP, et le chemin de stratégie globale pour les gateways, les segments et les stratégies. Dans le pack livré, un canal de synchronisation est identifié par les identifiants de site de ses deux extrémités, un emplacement ou un Global Manager, et porte leurs noms, comme dans `site-a-wld01 -> gm-site-a` (`gm-site-a` est le nom de `nsx-gm-01a` dans la fédération).

## Étape 4 : métriques et propriétés

Chaque type d'objet reçoit une courte liste de métriques, des valeurs numériques conservées dans le temps, et de propriétés, qui décrivent l'état et la configuration.

| Type d'objet | Métriques | Propriétés |
| --- | --- | --- |
| Global Manager | nodes en ligne et hors ligne, alarmes ouvertes, heures écoulées depuis la dernière sauvegarde, jours restants avant l'expiration du certificat | mode (actif ou standby), état du cluster, version |
| Emplacement | état de la connexion vu par chaque pair, écart de version avec le Global Manager | adresse du Local Manager, adresses RTEP, phase de la synchronisation complète |
| Cluster Edge, node Edge | sessions BGP intersites, au total et établies | état intersite, adresse et VLAN RTEP |
| Tunnel RTEP | octets et paquets entrants et sortants, paquets rejetés, paquets bloqués | RTEP local et distant, emplacement distant |
| Tier-0, Tier-1, segment | emplacements dans la portée, réalisés, en erreur | état par emplacement, mode HA, subnets |
| Voisin BGP | préfixes reçus et annoncés, durée d'établissement en secondes, coupures de connexion | état, AS distant |
| Stratégie de sécurité globale, règle | nombre de règles, puis correspondances, paquets et octets par emplacement | action, activation, état |

## Étape 5 : éprouver la conception à l'échelle d'une grande entreprise

La conception a ensuite été relue à l'échelle d'une grande entreprise, soit des clusters Global Manager à trois nodes sur un site actif et un site de secours, de nombreux emplacements et des milliers d'objets étendus.

La collecte en est sortie modifiée. L'adaptateur suit le Global Manager actif et indique dès la première version si le standby est prêt à prendre le relais. Chaque Local Manager a son quota d'appels d'API. Les règles sont comptées sur leur stratégie et ne deviennent des objets que pour les stratégies choisies sur le compte. Quant à la santé de la synchronisation, elle se lit dans son état et dans les échecs de synchronisation complète. Les alertes ont changé aussi : la perte d'un emplacement en déclenche une seule, et les objets qui en dépendent restent silencieux. Le pack rend également compte de sa propre collecte, pour qu'une absence de données ne passe pas pour un état sain.

La [partie 2](/fr/posts/nsx-federation-management-pack-install/) montre comment chaque point a été construit.

La relecture demandait aussi de réutiliser les objets Edge natifs. Le pack livré conserve ses propres objets cluster Edge, node Edge, gateway et segment, et relie ses objets Edge aux objets natifs, car l'intégration native ne collecte pas les objets globaux et ne couvre que les Local Managers qui y ont un compte.

## Étape 6 : le mode de construction

Un pack pour VCF Operations se construit soit avec le Management Pack Builder, sans code, soit avec l'Integration SDK. Le SDK a été retenu parce qu'une même instance d'adaptateur doit interroger plusieurs managers, découvrir les Local Managers à partir du Global Manager et suivre le basculement d'un Global Manager. Les valeurs dérivées, comme un écart de version ou un état d'emplacement qui ne provoque pas d'avalanche d'alertes, et la vérification des empreintes de certificat exigent elles aussi du code.

Ce choix alourdit la construction, car un adaptateur SDK est une image de conteneur. Il faut un outillage Python et Docker pour le construire, et le proxy cloud récupère l'image dans un registre qu'il doit pouvoir joindre. La [partie 2](/fr/posts/nsx-federation-management-pack-install/) détaille ce dont le jumphost a besoin pour la construction et l'installation.

## L'Integration SDK en bref

L'[Integration SDK](https://vmware.github.io/vmware-vcf-operations-integration-sdk/introduction) est un ensemble d'outils et une bibliothèque Python pour écrire un management pack en code. La bibliothèque modélise les objets que le pack envoie à VCF Operations, avec leurs métriques, propriétés, événements et relations. Chaque adaptateur est une image de conteneur dotée d'un serveur HTTP qui appelle le code du pack, et il s'exécute sur un proxy cloud. Le travail passe par trois commandes. `mp-init` crée le projet, `mp-test` exécute l'adaptateur en local face à un VCF Operations simulé, et `mp-build` assemble l'adaptateur, ses métadonnées et son contenu dans un fichier `.pak`.

## Les limites du Management Pack Builder

Avec le Management Pack Builder, la voie sans code, un pack se conçoit dans des écrans de VCF Operations, « without writing a single line of code » ([blog VMware](https://blogs.vmware.com/cloud-foundation/2026/02/04/extending-visibility-with-vmware-cloud-foundations-management-pack-builder/)). Deux de ses limites pèsent plus lourd que le coût de construction du SDK.

- **La rupture de version.** Après un upgrade de VCF Operations en 9.1.1, les packs personnalisés construits avec une version antérieure du builder cessent de collecter, et leurs objets affichent des métriques, des propriétés et des alertes périmées ou absentes. La correction se fait pack par pack : ouvrir chaque conception dans le builder mis à jour, y apporter une petite modification pour que le builder enregistre un changement, lancer l'upgrade à l'étape d'installation et vérifier que les instances d'adaptateur reviennent à l'état « Data Receiving » (KB Broadcom [454434](https://knowledge.broadcom.com/external/article/454434)). Certains packs de Broadcom ont eux aussi eu besoin de leur version 9.1.1 après le même upgrade (KB [454432](https://knowledge.broadcom.com/external/article/454432)). Un pack SDK se reconstruit à partir de son propre code source, alors qu'un pack du builder se répare dans le builder, une conception après l'autre.
- **Événements et alertes.** Le builder livré avec VCF 9.0 a abandonné l'association directe entre événements collectés et alertes. Un employé de Broadcom a répondu sur le [forum de la communauté](https://community.broadcom.com/vmware-cloud-foundation/discussion/vcf-ops-v9-built-in-pack-builder-is-inferior) que VCF Operations dispose d'autres moyens de déclencher des alertes à partir d'événements et qu'aucun retour de cette association n'est prévu, tout en indiquant qu'il en parlerait à l'équipe.

## Points en suspens à la fin de la partie 1

- Installer l'outillage du SDK et choisir le registre.
- Construire le cœur de la collecte sur le lab, avec un simulateur pour ce qu'un lab à deux emplacements ne peut pas montrer, par exemple des centaines d'objets étendus.
- Trouver l'appel d'API derrière la latence qu'affiche la page « Location Manager ».

La [partie 2](/fr/posts/nsx-federation-management-pack-install/) traite de la construction, de l'installation et de ce que le pack supervise.

## Sources

- Lab : VCF 9.1.1, NSX 9.1.1 (Local Managers et Global Manager), VCF Operations 9.1.1. Tous les appels d'API de cet article ont été exécutés le 17 novembre 2026.
- [VCF Operations Integration SDK](https://vmware.github.io/vmware-vcf-operations-integration-sdk/introduction)
- KB Broadcom [454434](https://knowledge.broadcom.com/external/article/454434) : les packs construits avec le Management Pack Builder ne collectent plus après l'upgrade vers VCF Operations 9.1.1
- KB Broadcom [454432](https://knowledge.broadcom.com/external/article/454432) : des management packs ne collectent plus après l'upgrade vers VCF Operations 9.1.1
- [Blog VMware : étendre la visibilité avec le Management Pack Builder](https://blogs.vmware.com/cloud-foundation/2026/02/04/extending-visibility-with-vmware-cloud-foundations-management-pack-builder/)
- [Communauté Broadcom : le pack builder intégré à VCF Operations 9](https://community.broadcom.com/vmware-cloud-foundation/discussion/vcf-ops-v9-built-in-pack-builder-is-inferior)
