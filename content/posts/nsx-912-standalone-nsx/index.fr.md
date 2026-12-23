---
title: "NSX dans VCF 9.1.2 : le NSX autonome est de retour, et quatre changements plus modestes"
date: 2026-11-25
description: "VCF 9.1.2 est une version de maintenance, mais NSX 9.1.2 contient un changement qui compte pour le design : il est de nouveau possible d'installer NSX, de faire son upgrade et de l'exploiter seul, sans SDDC Manager ni domaine VCF. Le billet commence par le NSX autonome, puis passe aux quatre changements plus modestes : vDefend dans vSphere Foundation, des adresses TEP statiques dans un transport node profile, un subnet plus grand pour les Service Engines d'Avi, et des runbooks ODS à lancer depuis l'interface. La fin du billet couvre ce qui a bougé autour de NSX dans VCF et l'ordre d'upgrade."
summary: "NSX 9.1.2 ramène le cycle de vie autonome que NSX 9.0 avait retiré : installation ou upgrade depuis NSX 4.2.x sans SDDC Manager, avec VCF Operations gardé seulement pour les licences. Il donne aussi à vSphere Foundation un NSX Manager limité à la sécurité pour vDefend, l'adressage statique des TEP dans les transport node profiles, un subnet plus grand pour les Service Engines d'Avi sur les Supervisors en tier-1, et des runbooks ODS à lancer depuis l'interface de NSX Manager. Sept schémas, les changements d'intégration dans SDDC Manager, HCX et VCF Operations, et l'ordre d'upgrade et de correctif."
tags: ["VCF 9.1", "NSX", "NSX autonome", "vDefend", "vSphere Foundation", "Mise à niveau", "Avi", "Notes de terrain"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/nsx-912/fig-01-standalone-vs-full-stack.fr.svg"]
params:
  seoDescription: "Ce qu'apporte NSX 9.1.2 : NSX autonome, NSX limité à la sécurité pour vSphere Foundation, TEP statiques, Avi, runbooks ODS et ordre d'upgrade."
---

VCF 9.1.2 est sorti le 24 novembre 2026. C'est une version de maintenance, surtout du travail de supportabilité, avec un changement NSX qui compte pour le design. Depuis NSX 9.0, [l'installation ou l'upgrade autonome de NSX n'était plus pris en charge](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-0/release-notes/vmware-cloud-foundation-90-release-notes/platform-product-support-notes/product-support-notes-nsx.html), et NSX ne venait donc qu'avec VCF. NSX 9.1.2 ramène le cycle de vie autonome : NSX s'installe, reçoit ses upgrades et s'exploite de nouveau seul.

Ce billet parcourt les notes de version 9.1.2 et le guide NSX de la documentation VCF 9.1.x pour en sortir ce qui est nouveau dans NSX, ce qui a changé dans son intégration à VCF, et l'ordre d'upgrade. Les endroits où la documentation est mince sont signalés.

## Ce que livre NSX 9.1.2

NSX 9.1.2.0 correspond au build 25929667 de la BOM de VCF 9.1.2 et apporte cinq nouveautés.

| Nouveauté | Ce qu'elle fait | Pour qui |
|---|---|---|
| Cycle de vie autonome de NSX | Installation, upgrade et exploitation de NSX depuis NSX Manager, sans SDDC Manager ni domaine VCF | Les parcs NSX 4.2.x hors VCF, et les clients VVF qui achètent vDefend |
| Droit d'usage de NSX dans VVF | vSphere Foundation peut faire tourner un NSX Manager limité à la sécurité pour vDefend, sans réseau overlay | Les clients vSphere Foundation qui ajoutent vDefend |
| IP et MAC statiques des TEP d'hôte | Un transport node profile peut attribuer des adresses TEP statiques sans conflit ARP ni fausse détection d'override | Les clusters qui veulent des adresses TEP fixes et documentées |
| CIDR du réseau de données des SE Avi | Sur un Supervisor en NSX tier-1, les Service Engines d'Avi ont leur propre subnet et peuvent dépasser l'ancien /28 | Les Supervisors en tier-1 qui ont besoin de plus de Service Engines |
| Runbooks ODS dans l'interface | Lancer des runbooks de diagnostic depuis NSX Manager, les suivre, télécharger ce qu'ils collectent | Quiconque dépanne NSX sans outillage API |

Les deux premières changent l'endroit où NSX peut tourner. Les trois autres, plus modestes, facilitent le quotidien. Les sections suivent l'ordre du tableau.

## 1. Le NSX autonome

Dans un VCF complet, NSX est un composant du fleet parmi d'autres. VCF Operations pilote son cycle de vie, SDDC Manager gère les domaines, et NSX arrive par la BOM de VCF. Le NSX autonome se passe de SDDC Manager et des domaines. vCenter et des hôtes ESX restent nécessaires, de même que VCF Operations et un serveur de licences, ces deux derniers seulement pour le droit d'usage (voir la partie sur les licences).

![VCF 9.1.2 complet à côté de NSX 9.1.2 autonome, composant par composant](/images/nsx-912/fig-01-standalone-vs-full-stack.fr.svg)

Tout le reste du cycle de vie se fait depuis l'interface de NSX Manager ou l'API NSX : upgrades, correctifs, sauvegarde et restauration, inventaire, certificats, mots de passe, authentification, supervision et journaux. Local Manager et Global Manager sont tous les deux pris en charge, donc NSX Federation fonctionne. Les hôtes stateless aussi.

### Une nouvelle installation

Les prérequis sont un vSphere Distributed Switch, des enregistrements DNS pour les managers et un MTU d'au moins 1700 sur le VDS (9000 recommandé). Ensuite :

1. Installez le premier node NSX Manager et connectez-vous.
2. Activez les droits d'usage de vCenter et de NSX.
3. Enregistrez vCenter comme compute manager.
4. Au besoin, déployez deux autres nodes pour former le cluster à trois nodes.
5. Créez les transport zones, et un cluster NSX Edge s'il vous en faut un.
6. Préparez les hôtes ESX comme transport nodes avec un transport node profile.
7. Ajoutez une gateway tier-0 si vous voulez du routage.

Le nouveau NSX Manager lui-même se déploie sur ESX 9.1.2 ou plus récent.

### Un upgrade depuis NSX 4.2.x

C'est le chemin pour un NSX déjà exploité hors VCF. La source doit être en NSX 4.2.0 ou plus récent, avec vCenter et ESX en 8.0 Update 3 ou plus récent. L'Upgrade Coordinator de NSX fait l'essentiel du travail, dans cet ordre : les pré-vérifications avec le bundle `.pub`, le bundle d'upgrade `.mub`, le plan de gestion, vCenter (upgrade fait avec vSphere), les hôtes, les edges, la finalisation, et en dernier l'activation des licences.

Pour les hôtes, il y a deux options :

| Option | Ce qui se passe | Ce qui reste |
|---|---|---|
| VIB NSX seulement | L'Upgrade Coordinator met à jour les VIB NSX sur les hôtes | vCenter et ESX restent en 8.x |
| Upgrade complet d'ESX | Vous passez vCenter et ESX en 9.1.2, et les VIB NSX viennent avec l'upgrade d'ESX | Rien ne reste en 8.x |

La première option amène à NSX 9.1.2 sans toucher aux hôtes vSphere 8, ce qui laisse le temps de planifier la suite.

### Les licences

Depuis VCF 9, il n'y a plus de clé de licence NSX à saisir. Le serveur de licences détient les droits, VCF Operations attribue une licence principale à vCenter, et NSX obtient son droit d'usage par ce vCenter. Le NSX autonome fonctionne de la même façon, et c'est pourquoi VCF Operations et un serveur de licences restent nécessaires.

Une nouvelle installation ou un upgrade démarre une évaluation de 90 jours. Une fois l'évaluation terminée, l'application des licences restreint l'accès aux fonctions de NSX, donc l'activation des droits d'usage a sa place dans le plan de déploiement.

### Les limites

- Le mode Multi NSX Manager avec un seul vCenter n'est pas pris en charge en autonome. D'après le guide, c'est la seule fonction perdue.
- L'upgrade autonome ne s'applique pas à un NSX qui fait déjà partie d'un VCF complet. Celui-là suit l'upgrade du reste de VCF.
- Un NSX autonome peut converger plus tard vers un VCF complet, mais la convergence crée un domaine de gestion VCF et il n'y a pas de retour en arrière.

## 2. Un NSX limité à la sécurité pour vSphere Foundation

La fonction s'appelle « NSX Entitlement in VVF ». NSX et vDefend se déploient directement dans un environnement vSphere Foundation, ce qui apporte aux charges de travail VVF la sécurité réseau et la protection contre les menaces. Le périmètre reste étroit : à partir de 9.1.2, VVF fait tourner un NSX Manager allégé, restreint à une configuration de sécurité seulement, et le réseau overlay n'est pas disponible dans ce modèle de déploiement. C'est donc vDefend pour des charges de travail sur des réseaux VLAN, sans VPC ni segments overlay.

![NSX Manager limité à la sécurité dans vSphere Foundation, avec vDefend sur des réseaux VLAN](/images/nsx-912/fig-02-vvf-security-only.fr.svg)

Aucune page n'explique à elle seule comment NSX arrive dans un environnement VVF. Le guide de déploiement précise que le VCF Installer n'exige pas et n'installe pas NSX pour un déploiement de type VVF. Les notes de version, elles, indiquent que le NSX autonome prend en charge la plateforme NSX pour le virtual patching de vDefend, une fonction pour les clients qui achètent VVF et vDefend. La lecture la plus probable est donc que NSX pour VVF passe par l'installation autonome décrite plus haut.

La procédure d'activation pas à pas ne figure pas non plus dans la documentation 9.1.x : le guide NSX renvoie seulement à une rubrique intitulée *Activating VMware vDefend with VMware vSphere Foundation (VVF) Deployment*. Pour le dimensionnement, il faut aussi compter License Hub, composant obligatoire dès que le module vDefend est utilisé, selon le guide de design VCF.

## 3. IP et MAC statiques des TEP dans un transport node profile

Un TEP (tunnel endpoint) est l'adaptateur VMkernel qui transporte le trafic overlay Geneve sur chaque hôte. Un transport node profile (TNP) est le gabarit que NSX applique à tous les hôtes d'un cluster, adressage des TEP compris. La carte complète des pools de TEP et des autres pools d'adresses de VCF 9.1 se trouve dans [un billet précédent](/fr/posts/vcf9-ip-pools-explained/).

![Quatre façons d'adresser un TEP d'hôte, dont IP et MAC statiques dans le TNP](/images/nsx-912/fig-03-static-tep.fr.svg)

Le DHCP et les pools d'IP fonctionnent dans un TNP comme sur un hôte seul. La liste d'IP statiques était jusqu'ici réservée à la configuration d'un hôte seul, d'après la [KB 431877](https://knowledge.broadcom.com/external/article/431877/migration-of-host-transport-node-vtep-in.html). NSX 9.1.2 ajoute une quatrième voie : des adresses IP et MAC statiques attribuées aux TEP d'hôte dans un transport node profile, sans conflit d'IP (ARP) ni fausse détection d'override dans vSphere Configuration Profiles. Les notes de version ne vont pas plus loin et ne donnent ni les champs de l'interface ni les propriétés d'API. La référence d'API de NSX 9.1.2 est à vérifier avant d'automatiser.

### Le rôle de vSphere Configuration Profiles

Les notes de version citent vSphere Configuration Profiles (VCP), d'où l'intérêt de voir comment VCP et NSX se partagent un cluster. VCP garde tous les hôtes d'un cluster sur une même configuration cible, en quatre étapes : validation, vérification de conformité, impact, remédiation. Depuis VCF 9.1, il gère aussi le vmk TEP de l'overlay depuis vCenter, avec un type de service appelé vNetworking.

Avant de préparer un cluster VCP pour NSX, lancez ces deux commandes sur chacun de ses hôtes :

```bash
esxcli network firewall ruleset set -e true -r DVFilter
esxcli system syslog config set --remote-host-max-msg-len 4096
```

La première commande active (`-e true`) le ruleset `DVFilter` (`-r`) du firewall ESXi. La seconde fixe à 4096 octets la longueur maximale d'un message syslog envoyé à un hôte distant.

La suite se déroule ainsi :

1. Créez un commutateur d'hôte VDS.
2. Activez VCP sur le cluster.
3. Sous *Desired State › Configuration › Draft*, créez ou importez un brouillon.
4. Ajoutez les clés `esx/network/vmknics`, `esx/network/net_stacks`, `esx/network_vds/switches` et `nsx/fabric/transport_node_config` ou `transport_node_profile`.
5. Lancez la pré-vérification, appliquez, puis vérifiez la conformité.

À partir de là, NSX Manager affiche une capsule VCP sur le cluster sous *System › Fabric › Hosts › Clusters* et y bloque la création, la modification et la désinstallation. Un nouveau TNP se crée dans NSX, puis s'attache par une mise à jour du brouillon du cluster dans vCenter.

VCP compare chaque hôte au document du cluster. Une adresse TEP statique différente d'un hôte à l'autre pouvait donc passer pour une dérive, et c'est probablement cette fausse détection d'override que 9.1.2 supprime. Le mécanisme n'est expliqué nulle part : c'est une interprétation.

## 4. Un subnet dédié aux Service Engines d'Avi

Ce changement concerne le load balancing pour Kubernetes. Sur un Supervisor en réseau NSX tier-1, NCP (NSX Container Plugin) construit les segments et les gateways. Quand Avi fait le load balancing, ses Service Engines ont besoin d'un réseau de données, jusqu'ici plafonné à un /28, donc 16 adresses. Broadcom juge lui-même cette limite trop restrictive.

![Réseau de données des SE Avi : /28 avant 9.1.2, CIDR au choix ensuite](/images/nsx-912/fig-04-avi-se-subnet.fr.svg)

En 9.1.2, le CIDR du subnet des Service Engines se choisit librement. La valeur va dans la ressource personnalisée NCPSetting, la CRD déjà utilisée pour les réglages de NCP. Si le Supervisor migre plus tard de NSX tier-1 vers le réseau NSX VPC, ce subnet correspond au subnet Services existant du profil de service VPC.

Depuis 9.1, le vSphere Client ne déploie plus de Supervisor en réseau classique de segments NSX, et seule l'API le fait encore (voir les [notes de version du Supervisor pour 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vmware-vsphere-supervisor-release-notes.html)). En pratique, ce paramètre se réglera donc surtout sur des Supervisors déjà en place. Les notes de version ne donnent aucun exemple de NCPSetting : le nom du champ est à prendre dans la documentation de NCP.

## 5. Les runbooks ODS dans l'interface de NSX Manager

L'Online Diagnostic System (ODS) existe parce que le dépannage de NSX repose surtout sur du travail manuel (analyse de journaux et commandes lancées avec les privilèges root). Cela coûte beaucoup d'allers-retours avec le support, la même démarche se répète pour chaque problème du même type, et il faut des connaissances de spécialiste.

ODS regroupe ces démarches dans des runbooks. Un runbook s'exécute dans le node NSX, fait les vérifications d'état, la collecte de données et l'analyse de cause, puis rend un rapport, parfois avec des artefacts comme des captures de paquets. Les runbooks prédéfinis sont livrés avec NSX. Les runbooks dynamiques sont des paquets que Broadcom a testés et certifiés pour des problèmes ciblés. Jusqu'ici, les runbooks ne se lançaient que par l'API. Depuis 9.1.2, ils se lancent aussi depuis l'interface.

![Déroulé d'un runbook ODS, de l'alarme au rapport, en cinq étapes](/images/nsx-912/fig-05-ods-runbook-flow.fr.svg)

Le chemin dans l'interface, depuis la liste des runbooks :

1. Connectez-vous à NSX Manager avec un compte administrateur local, à `https://<nsx-manager>/login.jsp?local=true`.
2. Allez dans *Plan & Troubleshoot › ODS Runbooks*.
3. Ouvrez le menu à trois points du runbook et cliquez sur *Invoke Runbook*.
4. Renseignez les paramètres. L'icône d'information explique chacun d'eux.
5. Cliquez sur *Invoke Runbook*, puis sur *View Details* une fois l'exécution terminée.

Les exécutions passées restent dans l'onglet *Runbook Invocation*. Pour ajouter un runbook dynamique, passez par *Import Runbook*, choisissez le fichier, indiquez les nodes cibles et importez.

Sept des runbooks prédéfinis présents dans l'interface, et ce qu'ils diagnostiquent :

| Runbook | Ce qu'il diagnostique |
|---|---|
| EdgeHealth | Un edge en panne pendant un déploiement ou un upgrade. Le runbook propose des contournements |
| BgpNeighborState | Pourquoi un voisin BGP est tombé, avec capture BGP et BFD en option |
| EdgeDpBfd | Les problèmes BFD des edges. Le runbook se déclenche aussi quand une session BFD tombe |
| OverlayTunnel | Un tunnel overlay manquant ou tombé entre deux VTEP |
| IPSecVPNSession | Les échecs de session VPN : propositions, authentification, sélecteurs de trafic |
| AdfCollect | Les données de performance du datapath ESX |
| CorfuServer | La stabilité du layout Corfu, les E/S disque, l'état du compactor |

LBScale et CcpTNConnection sont aussi dans l'interface. CorfuServer et CcpTNConnection se lancent en plus directement depuis une alarme active, avec le lien *Invoke Runbook*. Tous les runbooks prédéfinis ne sont pas dans l'interface, et les autres passent encore par l'API.

## Les changements d'API

Côté automatisation, il y a 23 nouvelles opérations NSX : 13 dans la Policy API, 5 dans la Manager API et 5 dans l'Autonomous Edge API. Aucune opération n'est dépréciée ni supprimée.

- **ODS (Policy API) :** lister les runbooks, chercher des exécutions, filtrer les arguments, interroger les paquets de runbooks dynamiques.
- **Résolveur DNS du firewall de gateway tier-0 (Policy API) :** `dns-resolver-config`, `dns-resolver-status` et `dns-resolved-ips` sous `/infra/tier-0s/{id}/firewall/`.
- **Service fqdn-resolver (Manager API et Autonomous Edge API) :** état, démarrage, arrêt et redémarrage sous `/node/services/fqdn-resolver`.
- **Données des signatures IDS :** scores CVSS v3 et versions requises sur les signatures, identifiants de tactique et de technique MITRE.

Un renommage à vérifier dans vos scripts : une propriété de structure est passée de `datapth_tx_pkts` à `datapath_tx_pkts` dans `HostScrxDebugStats`.

## Ce qui a changé autour de NSX dans VCF

En dehors de NSX lui-même, SDDC Manager, HCX et VCF Operations ont chacun changé quelque chose qui touche NSX. Le tableau les place à côté des deux changements déjà vus.

| Sujet | Avant 9.1.2 | En 9.1.2 |
|---|---|---|
| Cycle de vie de NSX | Uniquement par la BOM de VCF | NSX autonome rétabli, avec une convergence à sens unique vers un VCF complet |
| vSphere Foundation | Pas de droit d'usage de NSX | NSX Manager limité à la sécurité pour vDefend, sans overlay |
| Convergence et import | Hôtes avec plusieurs vmk de gestion ou de vMotion, ou vCenter sur un autre VLAN : non pris en charge | Les deux sont pris en charge |
| NSX partagé entre domaines | VCF Operations affichait ses certificats sous un seul domaine | Corrigé : affichés sous chaque domaine qui le partage |
| Extension réseau HCX | L'extension DVPG vers DVPG exigeait des transport nodes NSX à destination | Plus nécessaire, avec un profil réseau adossé à un DVPG |
| VCF Operations for networks | Pas d'instances de plateforme autonomes | Des instances supplémentaires avec leur propre cycle de vie Day 0 et Day 2 |

Les deux premières lignes sont traitées plus haut, et la ligne des certificats n'est qu'une correction de la façon dont VCF Operations affiche les certificats d'un NSX partagé. Les lignes convergence, HCX et VCF Operations for networks demandent plus d'explications :

- Convergence avec plusieurs adaptateurs vmk : les hôtes peuvent avoir plusieurs adaptateurs VMkernel de gestion et de vMotion, en IPv4 et en IPv6, à condition que chaque hôte en ait au moins un de chaque.
- Convergence d'un vCenter sur un autre VLAN : un vCenter existant peut se trouver sur un VLAN de gestion autre que celui de VCF, sur un port group distribué associé à ce VLAN.
- HCX sans transport nodes NSX : créez un profil réseau adossé à un DVPG et assignez-le au réseau HCX Intrasite Control quand vous créez le compute profile du site de destination.
- VCF Operations for networks : les instances de plateforme supplémentaires se gèrent dans leur propre interface et leur propre API, hors du cycle de vie de VCF.

## L'ordre d'upgrade

Une instance VCF 9.0.x qui passe en 9.1.x suit un ordre strict, repris dans le schéma. Une instance 5.2.x a son propre tableau, très proche. Une séquence mal suivie donne des erreurs, par exemple des licences impossibles à attribuer à vCenter.

![Ordre d'upgrade de VCF 9.0.x vers 9.1.x en sept étapes, étapes NSX encadrées](/images/nsx-912/fig-06-upgrade-order.fr.svg)

Dans cet ordre, NSX intervient aux moments suivants (le premier seulement avec Federation) :

- **Les Global Managers, avant tout le reste côté NSX.** VCF ne gère pas leur cycle de vie. Les bundles `.pub` et `.mub` se téléchargent donc à la main, puis l'upgrade suit l'ordre Upgrade Coordinator, cluster standby, cluster actif.
- **NSX Manager, avec vCenter.** Les deux passent en une seule étape (section suivante).
- **ESX.** Depuis VCF 9, les VIB NSX sont mis à jour dans l'étape ESX, donc les hôtes n'entrent plus en mode maintenance pendant l'upgrade de NSX Manager. ESX ne passe qu'après NSX Manager et vCenter.
- **Les clusters NSX Edge, puis la finalisation.** Tant que la finalisation n'est pas faite, les nouvelles fonctions de NSX ne sont pas configurables. Laissez environ 15 minutes à l'auto-réconciliation avant de planifier l'upgrade suivant.

Avant de commencer, sauvegardez SDDC Manager, chaque vCenter et chaque NSX Manager, vérifiez qu'aucun mot de passe ni certificat n'est expiré, et lancez les pré-vérifications dans VCF Operations. La règle du sens unique s'applique aussi : la version cible doit être sortie après la version en place.

### vCenter et NSX Manager forment une seule étape

Depuis VCF 9.1, le plan d'upgrade du domaine traite vCenter et NSX Manager comme une seule étape. Le plan se construit dans VCF Operations (*Build › Lifecycle › VCF Instances*, votre domaine, *Upgrades*, *Plan Domain Upgrade*), où il faut choisir un scénario.

![Scénarios optimisé et séquentiel pour l'upgrade de vCenter et NSX Manager, étape par étape](/images/nsx-912/fig-07-vcenter-nsx-step.fr.svg)

Le scénario optimisé prépare d'abord le nouveau vCenter, sans interruption, puis fait l'upgrade de NSX Manager et bascule vCenter dans une même fenêtre de maintenance. Il exige que la version cible de vCenter soit la même que la version actuelle de SDDC Manager. Le scénario séquentiel donne à chaque composant sa propre fenêtre. En partant de 5.2.x, la seule option pour vCenter est l'upgrade à interruption réduite.

### Passer de 9.1.x à 9.1.2

En 9.1.0.x ou 9.1.1.x, n'utilisez pas *Upgrade All* dans VCF Operations tant que les dépendances de correctif de 9.1.2 ne sont pas respectées. Appliquez plutôt les correctifs composant par composant, dans cet ordre :

1. Commencez par le composant fleet lifecycle des VCF management services.
2. Passez VCF Operations seul, sans aucune autre opération de cycle de vie en cours.
3. Depuis 9.1.0.x seulement : corrigez le runtime des management services avant l'identity broker ou le Salt RaaS qu'il héberge, et VCF Automation avant le migration service engine.
4. Corrigez ensuite les autres composants, NSX compris.

Pendant le correctif d'un software depot, les autres correctifs attendent qu'il soit fini. Parmi les problèmes NSX résolus, ceux à lire en premier sont la création de VPC sur la transit gateway par défaut qui échouait sur une incohérence de transport zone, une transit gateway centralisée qui perdait son subnet de transit après un upgrade, l'upgrade du Manager bloqué tôt sur le mode maintenance des contrôleurs, et un blocage du routage des edges avec des voisins BGP dynamiques.

Les problèmes connus à prévoir :

- Les groupes DFW basés sur des VM peuvent être périmés quelques minutes pendant un upgrade progressif du Manager. Ils se resynchronisent tout seuls.
- Très grands ensembles d'IP DFW : restez à 1,5 million d'IP réalisées ou moins par hôte et à 800 000 par filtre de VM (KB 441679).
- Une condition de course sur la sauvegarde locale peut mettre en pause l'upgrade du Manager avec « Failed to create Local backup ». Il suffit de relancer.

## Qu'en faire

- **NSX 4.2.x hors VCF.** Il existe maintenant un chemin vers 9.1.2 qui ne commence pas par SDDC Manager. VCF Operations et un serveur de licences restent nécessaires, et les 90 jours d'évaluation sont à surveiller.
- **vSphere Foundation avec vDefend.** C'est possible maintenant, avec un NSX Manager limité à la sécurité et sans réseau overlay.
- **VCF 9.1 complet.** 9.1.2 est un correctif. Suivez l'ordre des correctifs, laissez *Upgrade All* de côté tant que les dépendances ne sont pas satisfaites, et lisez les problèmes connus de NSX avant la fenêtre de maintenance.
- **5.2 ou 9.0.** Le passage direct à 9.1.2 est possible à condition de garder l'ordre : fleet, Global Managers, NSX Manager avec vCenter, ESX, puis edges et finalisation.

Broadcom met à jour ses notes de version après la sortie. Une relecture s'impose avant de planifier.

## Sources

- [VMware Cloud Foundation 9.1.2.0 Release Notes](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/release-notes/vmware-cloud-foundation-9-1-2-0-release-notes.html) : Getting to 9.1.2, et les sections NSX 9.1.2.0, SDDC Manager 9.1.2.0 et changelog d'API
- [VCF Operations 9.1.2.0 Release Notes](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/release-notes/vmware-cloud-foundation-9-1-2-0-release-notes/vcf-operations-9-1-2-0-release-notes.html) : HCX, VCF Operations for networks, certificats d'un NSX partagé
- [Documentation VMware Cloud Foundation 9.1.x](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1.html) : guide NSX (Standalone NSX, transport node profiles, runbooks ODS, vDefend), guide Deployment, Convergence and Upgrade
- [Notes de support produit NSX, VCF 9.0](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-0/release-notes/vmware-cloud-foundation-90-release-notes/platform-product-support-notes/product-support-notes-nsx.html) : installation ou upgrade autonome non pris en charge à partir de NSX 9.0
- [VMware vSphere Supervisor Release Notes, 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vmware-vsphere-supervisor-release-notes.html) : Supervisor en réseau classique de segments NSX, par l'API seulement
- [KB 431877](https://knowledge.broadcom.com/external/article/431877/migration-of-host-transport-node-vtep-in.html) : options d'attribution d'IP des TEP d'hôte, liste d'IP statiques sur un hôte seul
