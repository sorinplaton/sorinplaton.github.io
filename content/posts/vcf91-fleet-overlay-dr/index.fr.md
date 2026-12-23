---
title: "VCF 9.1 : composants du fleet sur un segment overlay NSX, et reprise au-delà de la latence d'un cluster étiré"
date: 2026-10-30
description: "Un bring-up VCF 9.1 greenfield ne peut pas placer VCF Operations et VCF Automation directement sur un segment overlay NSX. Ces composants sont différés, la zone d'atterrissage NSX est construite, puis le déploiement se termine depuis le VCF Installer. Voici cette séquence, puis le design qu'elle prépare : la reprise du fleet avec Protection and Recovery (SRM et vSphere Replication) sur un segment étiré par NSX Federation, quand les sites sont trop éloignés pour un cluster étiré (plus de 5 ms de RTT) : ce qui se réplique, ce qui se restaure depuis une sauvegarde, l'option Continuous Availability sous 10 ms, et pourquoi il faut rétablir le réseau avant d'allumer la moindre VM."
summary: "Le chemin des composants différés est la seule manière supportée de poser VCF Operations et VCF Automation sur un segment overlay NSX dans un déploiement VCF 9.1 greenfield. La raison de le vouloir, c'est la reprise du fleet : étirer le segment avec NSX Federation, répliquer VCF Operations avec Protection and Recovery, restaurer VCF Automation et les services du fleet depuis une sauvegarde. Au-delà de la limite de 5 ms d'un cluster étiré, c'est un design de reprise à deux instances, pas un cluster étiré, avec la Continuous Availability d'Operations en option si le DCI reste sous 10 ms. Topologie, budget de latence, runbook de bascule, sept schémas."
tags: ["VCF 9.1", "NSX", "NSX Federation", "VCF Operations", "VCF Automation", "Reprise après sinistre", "SRM", "Protection and Recovery", "Design"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/fleet-overlay-dr/fig-02-dr-topology.svg"]
params:
  seoDescription: "Placer VCF Operations et VCF Automation sur un segment overlay NSX en VCF 9.1, puis la reprise du fleet avec SRM et NSX Federation au-delà de 5 ms de RTT."
---

Deux questions arrivent souvent ensemble. La première porte sur la façon de mettre VCF Operations et VCF Automation sur un segment overlay NSX dans un déploiement VCF 9.1 greenfield. La seconde porte sur leur bascule vers le second centre de données, quand SRM est déjà en place et que les sites sont plus éloignés que ne le permet un cluster étiré (plus de 5 ms de RTT, typiquement 10 ms ou plus sur un DCI régional).

Les deux sont liées, parce qu'un segment overlay pour les composants du fleet ne justifie son cluster d'edges supplémentaire que s'il est destiné à être étiré, et il s'étire pour la mobilité IP en reprise après sinistre. Ce billet traite d'abord la séquence greenfield, puis le design de reprise qu'elle met en place : ce qui se réplique, ce qui se reconstruit depuis une sauvegarde, où la latence entre les sites est une contrainte et où elle ne change rien, et l'ordre des opérations le jour J.

## Partie 1. Greenfield : poser les composants du fleet sur un segment overlay

### Le bring-up ne le fera pas pour vous

Par défaut, le VCF Installer met tous les nodes VCF Operations et VCF Automation sur le même port group distribué que le vCenter, le VLAN de gestion des VM. Il n'y a aucun champ dans l'assistant de bring-up pour un segment NSX, puisqu'à ce stade il n'existe ni cluster d'edges, ni Tier-0, ni segment overlay.

À la place, 9.1 propose une option : **Deploy VCF Operations and VCF Automation to a specific vSphere distributed switch or NSX segment**. Cochez-la et l'Installer saute VCF Operations, le cloud proxy, le serveur de licences et VCF Automation, puis termine le bring-up avec SDDC Manager, vCenter, le cluster NSX Manager et le domaine de gestion. L'option n'existe que pour un *nouveau fleet VCF*. Elle n'est proposée ni pour l'ajout d'une instance à un fleet existant, ni pour la connexion à un VCF Operations existant.

![Parcours greenfield : bring-up avec l'option de report, zone NSX, puis composants différés](/images/fleet-overlay-dr/fig-01-greenfield-path.svg)

### La séquence

1. **Bring-up avec l'option cochée.** Le reste de l'assistant ne change pas (modèle de déploiement, réseau de gestion des VM, réseau de gestion VCF, overlay des hôtes). Le résultat est un domaine de gestion sans aucun composant du fleet.

2. **Construire la zone d'atterrissage dans NSX.** C'est le modèle *VCF Management Dedicated VLAN and NSX Overlay Segment* de la design library : un cluster d'edges dans le domaine de gestion (interface ou API de SDDC Manager), un Tier-0 qui échange en BGP avec la fabrique et annonce les segments connectés, un Tier-1 qui lui est rattaché, et un segment overlay sur la transport zone overlay du domaine de gestion. Le segment doit être joignable depuis le VLAN de gestion des VM (SDDC Manager, vCenter, les NSX Manager, les hôtes ESX) et depuis le DNS, le NTP et votre source d'identité. L'Installer vérifie les enregistrements A et PTR de chaque node, donc créez-les dès maintenant.

3. **Déployer les composants différés depuis l'Installer.** Une fois les binaires dans le dépôt de l'Installer et le déploiement de l'instance affiché comme complet, allez dans *Deployment Wizard › Deploy deferred components*. Il demande le modèle de déploiement et la taille, le DNS et le NTP, le segment overlay (il apparaît sous la forme du port group que NSX a créé pour lui), puis les FQDN et IP des nodes Operations, du serveur de licences et d'Automation. La même chose peut s'envoyer en JSON à l'API de l'Installer, avec le nom du segment dans le champ réseau.

Un détail de dimensionnement pour la plage Automation : de 9.1.0.0 à 9.1.0.300, il faut cinq IP *contiguës* pour les nodes Automation. À partir de 9.1.0.400, il faut cinq adresses, contiguës ou non. Réservez-les dans le subnet du segment, avec les nodes primary, replica et data d'Operations, le FQDN d'Automation et le serveur de licences.

### Un choix de placement à faire tôt

Le segment doit être décidé avant que quelqu'un n'ouvre la page Lifecycle. Si Automation est sauté au bring-up puis ajouté plus tard depuis VCF Operations (*Build › Lifecycle › VCF Management Components*), Operations pose le cluster de service runtime sur le réseau de gestion, sans rien demander. Le seul endroit où un port group vDS ou un segment NSX peut être choisi est le chemin « composants différés » de l'Installer.

![Deux chemins pour ajouter VCF Automation après le bring-up, avec le réseau obtenu](/images/fleet-overlay-dr/fig-06-placement-paths.svg)

Le cloud proxy reste dans tous les cas sur le VLAN de gestion des VM. Il est propre au site et collecte localement, ce qui convient au design.

Le brownfield est un cas différent. Le modèle overlay est prescrit en greenfield, et le KB 443842 confirme qu'Operations, Automation et le cluster de runtime de gestion sur des segments NSX *VLAN* restent pleinement supportés après un upgrade vers 9.1, sans obligation de les migrer.

## Partie 2. Pourquoi le segment : la reprise du fleet entre deux instances

Le modèle *Dedicated VLAN and NSX Stretched Overlay Segment* de la design library prend le même segment et l'étire entre deux instances VCF avec NSX Federation. Le but est la **mobilité IP**. VCF Operations revient sur le site de reprise avec les adresses, les FQDN et les certificats qu'il avait, et rien en aval (adaptateurs, cloud proxies, SDDC Manager enregistrés dans le fleet) n'a à changer.

### Ce que la latence entre les sites décide pour vous

Le temps aller-retour entre les sites classe chaque option en « étiré » ou « deux instances séparées ». Tout ce qui dépasse 5 ms de RTT tombe dans le second groupe : c'est la limite du cluster vSAN étiré, et le cluster VCF Operations a la même. La suite du billet suppose un DCI régional de l'ordre de 10 ms ou plus, avec une exception entre 5 et 10 ms traitée plus loin.

![Échelle de RTT entre sites avec le plafond de latence de chaque composant](/images/fleet-overlay-dr/fig-04-latency-ladder.svg)

| Limite | Valeur | Source | Ce que ça veut dire au-delà de 5 ms RTT |
|---|---|---|---|
| Cluster vSAN étiré, site à site | ≤ 5 ms RTT | exigences vSAN stretched cluster | **Exclu.** Pas de cluster de gestion étiré, pas de vSphere HA entre sites ; deux domaines de gestion. |
| Nodes analytiques VCF Operations (primary, replica, data) | < 5 ms RTT | VCF Operations 9.0 sizing guidelines, KB 397782 | **Exclu en cluster unique.** Les nodes ne peuvent pas être répartis entre les sites comme un seul fault domain. Le cluster bascule comme un seul protection group, sauf si la Continuous Availability s'applique (ligne suivante). |
| Continuous Availability de VCF Operations, entre fault domains | < 10 ms RTT en moyenne, pics ≤ 20 ms sur 20 s ; witness ↔ fault domains ≤ 30 ms | modèle Continuous Availability VCF Operations (design library), KB 444771 | **Seulement sous 10 ms.** Le cluster Ops peut être réparti entre les deux instances au lieu d'être répliqué ; voir l'option CA plus bas. |
| Multisite NSX à manager unique avec reprise automatique du plan de gestion | ≤ 10 ms RTT | design multisite NSX | **Hors sujet ici** : le design VCF à deux instances utilise Federation, pas un seul cluster NSX Manager étiré, et un DCI régional est de toute façon souvent à cette limite ou au-delà. |
| Nodes VCF Operations → endpoints (vCenter, NSX, SDDC Manager) | < 50 ms RTT | KB 397782 | Correct. Après une bascule, Operations au site B peut continuer à collecter ce qui vit encore au site A. |
| NSX Federation, réseaux étirés (Global Manager ↔ emplacements) | ≤ 150 ms RTT | exigences NSX Federation | Correct, avec beaucoup de marge. |
| Nodes VCF Operations → cloud proxies / collecteurs | < 300 ms RTT | sizing VCF Operations 9.x, KB 417347 | Correct. |
| vSphere Replication | pas de plafond de RTT ; asynchrone | Protection and Recovery 9.1 | Correct. Le RPO dépend de la bande passante et du taux de changement, pas de la latence ; le blueprint dit 15 minutes. |

Le design de base comprend deux instances VCF dans un seul fleet, chacune avec son domaine de gestion, son SDDC Manager, son vCenter et son cluster NSX Manager. Les composants du fleet sont au site A et sont récupérés au site B. C'est le design que décrit le blueprint *VCF Fleet Disaster Recovery* de 9.1, qui place le site de reprise « typiquement hors du rayon métro ». Il s'agit donc de reprise après sinistre et non de haute disponibilité, avec l'exception mentionnée plus haut : si le DCI reste sous 10 ms, VCF Operations lui-même peut fonctionner en Continuous Availability entre les deux instances.

### La topologie

![Topologie de reprise à deux sites avec segment étiré, VLAN de gestion et réplication](/images/fleet-overlay-dr/fig-02-dr-topology.svg)

| Composant | Où il vit | Comment il revient (blueprint 9.1) | Mobilité IP requise |
|---|---|---|---|
| Cluster VCF Operations (nodes primary, replica, data) | segment overlay étiré, site A | Protection and Recovery : vSphere Replication et un recovery plan, ou Continuous Availability entre les deux sites quand le DCI est sous 10 ms (voir plus bas) | **Oui** |
| VCF Operations for Networks (plateforme ; collecteurs propres à chaque site) | segment overlay étiré, site A | Protection and Recovery : réplication et un recovery plan | **Oui** |
| VCF Automation (cluster de service runtime) | segment overlay étiré, site A | **Non répliqué.** Nouvelle instance au site B, dernière sauvegarde restaurée | Non |
| Composants VCF management services : Identity Broker, fleet lifecycle, software depot, Salt RaaS, log management | instance de management services de chaque site | **Non répliqués.** Chacun restauré sur l'instance de management services existante du site B (un seul de chaque par instance de management services) | Non |
| Cloud proxies / collecteurs | VLAN de gestion des VM, un jeu par site | Non répliqués ; le site B a déjà les siens | Non |
| Serveur de licences | segment overlay étiré, site A | Pas dans le blueprint ; à traiter comme un redéploiement | Non |
| SDDC Manager, vCenter, cluster NSX Manager (Local Manager) | VLAN de gestion des VM, par instance | Restent où ils sont ; chaque instance garde les siens | Non |
| NSX Global Manager | VLAN de gestion des VM ; actif en A, standby en B | C'est vous qui promouvez le standby | Non |
| Appliance Protection and Recovery | VLAN de gestion des VM, une par instance, déploiement Light, domaine de gestion | Appairée A ↔ B | Non |

La ligne Automation est la moins attendue. Dans le blueprint 9.1, VCF Automation n'est *pas* protégé par SRM. Une nouvelle instance est déployée sur le site de reprise, une sauvegarde y est restaurée, et le blueprint précise que cela ne demande aucune mobilité IP. Il en va de même pour Identity Broker et le reste des management services.

Le segment étiré est donc là pour VCF Operations et Ops for Networks. Automation y a quand même sa place, sans que la reprise en dépende. La nouvelle instance peut remonter avec le même FQDN et, si les adresses sont gardées libres au site B, les mêmes IP, ce qui épargne un changement DNS et un certificat.

### Le côté NSX, concrètement

![Objets NSX Federation du segment étiré, avec tout le trafic nord-sud par le site A](/images/fleet-overlay-dr/fig-07-nsx-federation.svg)

| Objet | Où le créer | Réglages qui comptent |
|---|---|---|
| Global Manager | Actif au site A, standby au site B ; les deux sur le VLAN de gestion des VM | Promotion manuelle uniquement ; GM ↔ emplacement ≤ 150 ms pour les réseaux étirés |
| Local Manager | Le cluster NSX Manager déployé par VCF dans chaque instance | Enregistré comme Location A / Location B sur le Global Manager |
| Cluster d'edges | Un par instance, dans le domaine de gestion | Deux nodes ; interface RTEP sur son propre VLAN ; MTU RTEP de 1 700 de préférence (1 500 minimum) à travers le DCI |
| Tier-0 | Global Manager, étiré | HA actif/actif. Emplacement A primaire, emplacement B secondaire. eBGP vers la fabrique dans les deux emplacements. Route map avec AS-path prepend ×2 sur les voisins de l'emplacement secondaire. Annonce les segments connectés |
| Tier-1 | Global Manager, étiré | DR-only (pas de service router, pas de service à état) ; même étendue que le Tier-0, donc suit son emplacement primaire. N'ajoutez des services que s'il vous faut le load balancer NSX devant Operations |
| Segment | Global Manager, sur la transport zone overlay de chaque emplacement | Même subnet et même gateway dans les deux emplacements ; un VNI par emplacement assemblé sur RTEP ; porte les nodes Operations, Ops for Networks, Automation et le serveur de licences |

- **Federation.** Cluster Global Manager actif au site A, standby au site B. Chaque site garde son Local Manager (le cluster NSX Manager déployé par VCF) et son propre cluster d'edges dans le domaine de gestion. La limite GM ↔ emplacement est de 150 ms pour les réseaux étirés, ce qui laisse de la marge.
- **Tier-0 étiré, actif/actif, primaire en A, secondaire en B.** L'emplacement secondaire annonce aussi les préfixes étirés, et il faut les y rendre moins attractifs (le design VCF le fait avec une route map qui préfixe deux fois l'AS local sur les voisins BGP de l'emplacement secondaire), pour que le trafic entrant arrive en A tant que A est disponible. Tout le trafic sortant part par l'emplacement primaire.
- **Tier-1 étiré, DR-only (sans service à état), même étendue que le Tier-0,** donc il suit l'emplacement primaire du Tier-0. Si vous voulez le load balancer NSX devant Operations, le Tier-1 porte des services, et le blueprint veut un load balancer de secours avec la même configuration, prêt sur le site de reprise.
- **Un seul segment overlay étiré** sur ce Tier-1, créé sur le Global Manager, même subnet et même gateway dans les deux emplacements. Federation assemble un VNI par emplacement en un seul domaine de diffusion à travers les tunnels RTEP entre les deux clusters d'edges. C'est du Geneve sur le DCI et le chemin a besoin de marge de MTU. Le design VCF préfère 1 700 octets pour le trafic RTEP, avec 1 500 comme plancher.
- **Les VLAN de gestion des VM ne sont pas étirés,** et n'ont pas besoin de l'être. SDDC Manager, vCenter et les Local Manager ne bougent jamais. Seul le segment overlay porte des composants qui se déplacent.

En régime établi, le DCI porte vSphere Replication, la synchronisation des Global Manager (GM ↔ GM et GM ↔ LM), le trafic de contrôle RTEP et le trafic BUM du segment. Rien de visible pour l'utilisateur ne le traverse. Avant de déclarer le design terminé, vérifiez que les interfaces RTEP et les ports VMkernel de réplication ont les routes, la MTU et les règles de firewall nécessaires.

### Le côté Protection and Recovery

Les exigences du blueprint 9.1 sont assez précises pour être reprises telles quelles :

- une instance Protection and Recovery par instance VCF, dans le domaine de gestion, déploiement *Light*, sur le réseau de gestion des VM, IP statique, enregistrements A et PTR, NTP plutôt que VMware Tools (VCF-PB-DR-REQD-001 à 007)
- un port group, un VLAN et une interface VMkernel dédiés par hôte ESX pour le trafic de réplication, en adressage statique (REQD-008 à 011)
- vSphere Replication comme méthode (indépendante du stockage, pas de storage replication adapter à maintenir), ce qui veut dire que toutes les VM de gestion protégées sont dans le même cluster (REQD-013)
- la politique de réplication des VM de gestion : **pas de quiescing de l'OS invité** (les répliques sont cohérentes au crash, et toutes les appliances de gestion ne tolèrent pas le quiescing), **compression réseau activée**, **RPO 15 minutes**, **trois copies point-in-time sur 24 heures** (REQD-015 à 018)
- un ordre de démarrage priorisé pour les nodes Operations et les nodes Ops for Networks, tenu à jour quand vous ajoutez des nodes (REQD-019, 020)
- chaque composant protégé configuré avec des serveurs DNS *et* NTP des deux instances, pour qu'il résolve toujours et garde l'heure après une bascule (REQD-021, 022)
- un emplacement de sauvegarde configuré dans VCF Operations pour les deux instances, avec les sauvegardes du site A disponibles sur le serveur SFTP du site B sous le chemin qui y est configuré : même serveur, ou réplication des sauvegardes (REQD-023, 024)
- un RTO de 4 heures ou moins (REQD-014)

La dernière paire est celle qui s'oublie. Automation et les management services sont *restaurés* et non répliqués, donc si la cible SFTP est une VM au site A, il n'y a rien à restaurer au site B.

Protection and Recovery gère son propre cycle de vie (VCF Operations ne s'en charge pas). Le blueprint recommande d'installer son management pack et de pointer les adaptateurs vSphere Replication et Site Recovery vers le cloud proxy ou le collector group local de chaque instance.

### Des répliques cohérentes au crash d'un cluster analytique distribué

Cette partie du design détermine le RPO. Elle décrit ce qui se passe quand SRM réplique VCF Operations.

Le cluster Operations se compose de trois nodes ou plus (primary, replica, data) qui partagent un seul stockage analytique distribué, chaque objet étant écrit sur deux nodes. vSphere Replication, lui, travaille une machine virtuelle à la fois. Chaque node est répliqué indépendamment, sur son propre cycle de 15 minutes, et rien ne coordonne ces cycles, car il n'y a pas de groupe de cohérence. Quand les répliques arrivent au site B, le disque du node primary reflète un instant, celui du node replica un instant légèrement différent, et ceux des nodes data d'autres encore.

**Pourquoi les répliques sont dites « cohérentes au crash ».** Chaque réplique ressemble à ce que donnerait une coupure d'alimentation de ce node à cet instant : elle est complète, mais ce qui était en cours d'écriture n'y est pas. D'un node à l'autre, les instants ne sont pas non plus les mêmes. Le code de récupération d'un cluster de bases de données est conçu pour cette situation. Au premier démarrage au site B, le cluster se comporte comme après une coupure de courant généralisée, réconcilie les stockages entre nodes et remonte.

Le blueprint s'appuie là-dessus et désactive *volontairement* le quiescing de l'OS invité (REQD-015). Mettre un node analytique en pause au milieu d'une écriture peut le bloquer, et cela ne réglerait de toute façon pas le problème entre nodes.

Comme filet de sécurité, le blueprint prévoit trois copies point-in-time conservées sur 24 heures (REQD-018) et le RPO de 15 minutes (REQD-017). Si la réplique la plus récente remonte avec un cluster qui refuse de démarrer proprement, mieux vaut rebasculer sur le point-in-time précédent que déboguer un stockage à moitié réconcilié. Si aucun point-in-time ne fonctionne, le dernier recours est le même que pour le reste du fleet, une nouvelle instance restaurée depuis une sauvegarde, ce qui est une raison de plus pour que la cible SFTP soit joignable depuis le site B.

**Ce que ça coûte sur le lien.** Deux budgets séparés :

- *La synchronisation initiale.* Chaque node Operations fait quelques centaines de gigaoctets de disque, et un cluster medium avec sa plateforme Ops for Networks dépasse le téraoctet. À travers le DCI, cette première copie complète prend des heures au mieux et peut prendre des jours sur un lien étroit, et tant qu'elle n'est pas terminée il n'y a aucune protection. Amorcez les répliques (la première synchronisation peut se faire à partir d'une copie des fichiers de VM placée au site B) ou planifiez-la dans une fenêtre où elle ne concurrencera pas la production.
- *Le régime établi.* Un RPO de 15 minutes signifie que chaque tranche de 15 minutes de changements sur chaque node doit traverser le DCI en moins de 15 minutes, avec de la marge pour les reprises. Les nodes analytiques écrivent en permanence, donc mesurez le taux de changement sur le vrai cluster (vSphere Replication l'affiche par VM) plutôt que de le deviner, et gardez la compression réseau activée (REQD-016). Elle réduit nettement l'empreinte de ce type de données, au prix d'un peu de CPU sur les hôtes source.

Le RPO peut être resserré. vSphere Replication en 9.1 descend à 5 minutes, et plus bas avec le droit d'usage Live Recovery / Advanced Cyber Compliance. Un RPO plus serré multiplie toutefois le trafic en régime établi, et il n'améliore que marginalement le tableau « tous les nodes à peu près au même instant », puisque les nodes ne sont toujours pas coordonnés.

Les 15 minutes du blueprint sont un équilibre délibéré. Pour une plateforme de supervision, quinze minutes de métriques perdues sont généralement une perte acceptable. Si ce n'est pas le cas, il vaut mieux regarder l'option Continuous Availability ci-dessous que le calendrier de réplication.

### L'option : Continuous Availability de VCF Operations au lieu de la réplication

Le blueprint Fleet DR 9.1 admet une autre solution : la Continuous Availability (CA) de VCF Operations peut être utilisée entre les sites si les exigences de latence sont respectées. La CA est un modèle de disponibilité différent pour le cluster Operations et non un mécanisme de reprise. Elle remplace la réplication pour ce seul composant.

![Continuous Availability d'Operations, un fault domain par site et un witness sur un site tiers](/images/fleet-overlay-dr/fig-05-ops-ca.svg)

Avec la CA, le cluster analytique est divisé en deux fault domains, un par instance VCF. Chaque objet réside sur un node primaire dans un fault domain et sur un node réplica dans l'autre. Un witness dans un troisième emplacement départage quand les fault domains se perdent de vue : le côté qui atteint encore le witness reste en ligne, l'autre s'arrête. La perte d'un fault domain entier n'entraîne aucune perte de données. La perte de paires de nodes dans les deux peut faire perdre des données pour de bon, et la perte des deux fault domains impose une restauration depuis une sauvegarde.

**Exigences** (modèle CA de la design library, VCF-OPS-REQD-CA-001 à 009, KB de dimensionnement 397782, KB 444771) :

| Exigence | Valeur |
|---|---|
| Latence entre fault domains | < 10 ms RTT en moyenne, pics jusqu'à 20 ms sur des intervalles de 20 secondes |
| Latence à l'intérieur d'un fault domain | < 5 ms RTT |
| Latence witness ↔ chaque fault domain | ≤ 30 ms RTT |
| Placement du witness | Un troisième emplacement, joignable en L3 depuis les deux fault domains ; 2 vCPU, 8 Go ; un seul witness par cluster |
| Disposition des nodes | Même nombre de nodes, même taille, dans chaque fault domain ; au plus 1 / 4 / 8 / 6 nodes par fault domain pour Small / Medium / Large / Extra Large |
| Réseau | Nodes analytiques des deux fault domains sur le même VLAN et le même subnet IP, exactement ce que le segment overlay étiré vous donne entre deux instances VCF ; la design library liste le segment NSX étiré comme placement supporté pour la CA |
| Capacité | Environ le double du calcul et du stockage d'un cluster mono-site |
| Déploiement | Partir d'une instance Simple ou High Availability, déployer la seconde instance VCF, déployer les nodes réplicas depuis le template et le witness au troisième site ; si vous partez de High Availability, le primary replica est reconfiguré en node data |
| Collecte | Un collector group par instance VCF, adaptateurs locaux sur le groupe local, anti-affinité DRS sur les collecteurs ; un cloud proxy par instance |
| Certificat | Le SAN doit inclure le FQDN de chaque node du cluster (et celui du load balancer, si vous en utilisez un) |

**Comment ça s'intègre.** La CA s'applique dans la fenêtre comprise entre la limite du cluster étiré et sa propre limite de latence : plus de 5 ms (donc pas de cluster unique, pas de vSAN étiré) mais moins de 10 ms (pour que les fault domains Ops puissent encore s'apparier). Un DCI régional entre 6 et 9 ms convient, pas un DCI à 12 ms. Le KB sur les alertes de latence CA indique que la CA cesse de se comporter correctement quand les seuils sont dépassés de façon répétée.

Le troisième site pour le witness est l'autre condition. Il peut être petit, mais ce doit être un domaine de panne distinct avec une joignabilité routée vers les deux instances.

Si les deux conditions sont réunies, le design change comme suit :

- **VCF Operations sort du recovery plan.** Les deux fault domains tournent en permanence. Si le site A est perdu, le fault domain du site B continue de servir les utilisateurs sans bascule, sans RPO sur les données d'Operations et sans changement d'adresse. Les nodes perdus sont redéployés ensuite sur le site survivant.
- **Le segment étiré reste nécessaire,** pour une seconde raison désormais : la CA veut un seul subnet pour les deux fault domains, et le segment est le moyen pour deux instances VCF d'en partager un.
- **Network Recovery reste l'étape zéro.** Les nodes Ops du site B sont vivants, mais leur chemin nord-sud dépend toujours de l'emplacement primaire du Tier-0 étiré. Tant que le Global Manager n'est pas promu et l'emplacement B rendu primaire, personne hors du segment ne peut les atteindre. Les étapes 1 à 3 du runbook ne changent pas.
- **Ops for Networks n'est pas couvert par la CA** et reste sur vSphere Replication avec son recovery plan. Automation et les management services sont toujours restaurés depuis une sauvegarde, et l'exigence SFTP est la même.
- **Le coût en régime établi se déplace sur le DCI.** Le trafic de réplication devient un trafic d'appariement continu entre les fault domains, et la latence doit tenir en permanence, y compris hors bascule. Elle est à surveiller : le KB sur l'alerte de latence personnalisée existe parce que les clusters sortent de la spec sans que personne ne le remarque.

Le choix entre les deux modèles dépend d'abord de la latence, puis du budget. Au-delà de 10 ms, la réplication est la seule option et 15 minutes est le RPO documenté. Sous 10 ms, avec un troisième site pour le witness, la CA donne un RPO nul et un RTO nul sur le seul composant dont dépend le reste du fleet, au prix de son doublement.

## Partie 3. Le jour J : le runbook, dans l'ordre

![Runbook de bascule en trois couloirs : NSX, Protection and Recovery, VCF Operations](/images/fleet-overlay-dr/fig-03-failover-runbook.svg)

**Réparez le réseau d'abord.** Ici, « étiré » ne veut pas dire « automatique ». Selon le KB 441764, les gateways étirées de NSX Federation ne basculent pas d'elles-mêmes entre emplacements, et une panne complète du cluster d'edges de l'emplacement primaire est une interruption du plan de données jusqu'à ce que quelqu'un lance le workflow Network Recovery. Le Global Manager ne bascule pas tout seul non plus (KB 444980).

1. **Promouvoir le Global Manager standby** au site B (*System › Location Manager › Make Active*). L'opération prend quelques minutes, pendant lesquelles le Local Manager du site B continue de commuter.
2. **Lancer Network Recovery** sur le Global Manager désormais actif et choisir l'emplacement B comme nouveau primaire pour le Tier-0 étiré. Un Tier-1 DR-only de même étendue le suit, alors qu'un Tier-1 ayant sa propre étendue se choisit à part. Tant que ce n'est pas fait, le segment existe sur les hôtes du site B mais n'a aucun chemin nord-sud. Le KB 412806 documente ce symptôme lors d'un test de bascule, où le trafic essaie toujours de sortir par le site mort.
3. **Vérifier le préfixe.** Le Tier-0 du site B annonce maintenant le subnet du segment comme primaire. Le DNS ne change pas, puisque les adresses et les noms restent les mêmes.

**Puis le recovery plan,** en mode disaster recovery. (La planned migration est le même plan avec une synchronisation finale. Elle sert aux déplacements de maintenance.)

4. Le protection group contient le cluster VCF Operations et la plateforme Ops for Networks. Ils démarrent au site B, sur le même segment, depuis la dernière réplique. (Avec l'option CA, le protection group ne contient qu'Ops for Networks, puisque le fault domain Operations du site B tourne déjà.)
5. Priorité de démarrage : Operations primary, puis replica, puis data, ensuite la plateforme Ops for Networks, puis ses collecteurs. (La validated solution 9.0, écrite quand l'appliance de fleet management était une VM répliquée à part, démarre cette VM en premier. En 9.1, le service de fleet lifecycle est restauré sur l'instance de management services, à l'étape 8.)
6. Une invite du plan vous rappelle d'allumer ou de confirmer le cloud proxy et le collecteur du site B, et de repointer tout adaptateur épinglé à un collecteur du site A. Seuls les endpoints du site B sont joignables à ce stade. Sous 50 ms, Operations en B continuerait à collecter ce qui reste en A.

**Puis ce qui n'est pas répliqué.**

7. **VCF Automation.** Depuis VCF Operations au site B, *Fleet Management › Lifecycle › VCF Management Components* : déployer une nouvelle instance Automation sur le segment étiré (même FQDN, mêmes IP si vous les avez réservées), puis *Backup and Restore › Restore* depuis la dernière sauvegarde du cluster. L'instance du site A doit être éteinte et il faut une sauvegarde reconnue saine, d'où l'exigence SFTP.
8. **Composants des management services.** Restaurer Identity Broker, le software depot et le reste sur l'instance de management services existante du site B. La note du blueprint compte ici : une seule instance de chaque composant par instance de management services, donc le site B ne doit pas déjà faire tourner son propre Identity Broker ou son propre dépôt.
9. **Valider, puis préparer le retour.** Connexions via Identity Broker, adaptateurs au vert, organisations et VPC d'Automation visibles. Quand le site A revient, ré-enregistrer son Global Manager comme standby (il revient partiellement actif et doit être rétrogradé, sinon conflits), reprotéger dans l'autre sens, et planifier la planned migration de retour.

### Ce que la latence fait le jour J

- **Les étapes 1 à 3** sont du plan de contrôle au site B, et la latence vers un site A mort n'a aucune importance.
- **Les étapes 4 à 6** sont locales au site B. La réplique y était déjà. La perte correspond au RPO de 15 minutes, et le RTT n'y ajoute rien.
- **Le hairpin est un risque de planned migration et non de sinistre.** Si Operations est déplacé en B pendant que A est sain et que le Tier-0 reste primaire en A, chaque flux nord-sud d'Operations passe par A. Cela représente environ deux fois le RTT entre les sites sur chaque appel d'adaptateur et chaque clic (20 à 24 ms sur un DCI de 10 à 12 ms). L'emplacement primaire doit donc changer aussi lors d'une planned migration.
- **Les collecteurs Ops for Networks et les cloud proxies** tolèrent des centaines de millisecondes, donc il n'y a rien à faire.
- **Les restaurations (étapes 7 et 8)** lisent la cible SFTP. Si elle est au site B, ou en A et répliquée, la lecture est locale. Si elle est en A et non répliquée, le runbook s'arrête à l'étape 7.

## Ce qu'il faut écrire dans le document de design

1. **Différer Operations et Automation au bring-up** et les poser sur le segment overlay depuis l'Installer. La page Lifecycle d'Operations ne sait pas mettre Automation sur un segment.
2. **Un seul segment overlay étiré, NSX Federation, un Tier-1 DR-only, un Tier-0 actif/actif avec A primaire.** Écrire le workflow Network Recovery comme étape zéro du plan de reprise et le répéter, car les gateways ne se déplacent pas d'elles-mêmes.
3. **Deux instances au lieu d'un cluster étiré.** Passé 5 ms de RTT, vSAN étiré est exclu. Concevoir pour un RPO de 15 minutes et un RTO de 4 heures ou moins sur les composants répliqués, et l'écrire dans le document.
4. **Répliquer Operations et Ops for Networks seulement**, ou, si le DCI est sous 10 ms et que vous avez un troisième site pour le witness, faire tourner Operations en Continuous Availability et ne répliquer qu'Ops for Networks. Dans les deux cas, Automation, Identity Broker et les services du fleet reviennent d'une sauvegarde, donc prévoyez le temps nécessaire et amenez les sauvegardes SFTP au site B.
5. **DNS et NTP des deux sites sur chaque composant protégé,** avant le premier test.
6. **Tester avec un réseau de test isolé, puis avec une planned migration,** et inclure le redéploiement-restauration d'Automation dans le test. C'est l'étape la plus lente et celle qui a le plus de préconditions.

C'est le design SRM à deux sites que les équipes construisent depuis des années, avec deux différences : le segment étiré est un objet Federation qu'une personne doit déplacer, et la moitié du fleet se restaure au lieu de se répliquer.

## Sources

- [Deploy Deferred Components on NSX Overlay Segments (VCF 9.1)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/deployment/deploying-a-new-vmware-cloud-foundation-or-vmware-vsphere-foundation-private-cloud-/deploying-vcf-operations-and-vcf-automation-on-custom-networking/deploy-vcf-operations-and-vcf-automation-on-nsx-segments.html)
- [Deploying Deferred Components on Custom Networking (VCF 9.1)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/deployment/deploying-a-new-vmware-cloud-foundation-or-vmware-vsphere-foundation-private-cloud-/deploying-vcf-operations-and-vcf-automation-on-custom-networking.html)
- [Start a New VCF Fleet or VCF Instance Deployment : assistant de l'Installer (VCF 9.1)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/deployment/deploying-a-new-vmware-cloud-foundation-or-vmware-vsphere-foundation-private-cloud-/deploy-a-new-vcf-fleet-or-a-new-vcf-instance.html)
- [VCF Management Dedicated VLAN and NSX Overlay Segment Network Model (design library)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/design/design-library/fleet-level-components-networking-detailed-design/logical-application-virtual-network-design-for-vmware-cloud-foundation.html)
- [VCF Management Dedicated VLAN and NSX Stretched Overlay Segment Network Model (design library)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/design/design-library/fleet-level-components-networking-detailed-design/fleet-level-components-on-stretched-nsx-overlay-segment-model.html)
- [VCF Fleet Disaster Recovery : design blueprint (VCF 9.1)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/design/design-blueprints-for/security-modernization/vcf-disaster-recovery.html) et ses [Design Elements](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/design/design-blueprints-for/security-modernization/vcf-disaster-recovery/design-elements-for-vcf-disaster-recovery.html)
- [Site Protection and Disaster Recovery for VMware Cloud Foundation : validated solution (9.x)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vvs/9-X/site-protection-and-disaster-recovery-for-vmware-cloud-foundation.html), dont [Detailed Design](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vvs/9-X/site-protection-and-disaster-recovery-for-vmware-cloud-foundation/detailed-design-for-site-protection-and-disaster-recovery.html), [Network Design](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vvs/9-X/site-protection-and-disaster-recovery-for-vmware-cloud-foundation/detailed-design-for-site-protection-and-disaster-recovery/network-design-for-site-protection-vvs.html) et [Initiate a Disaster Recovery of VCF Automation](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vvs/9-X/site-protection-and-disaster-recovery-for-vmware-cloud-foundation/operational-guidance-for-site-protection-vvs/failover-of-the-sddc-management-applications/perform-disaster-recovery-of-the-sddc-management-applications/initiate-a-disaster-recovery-of-vcf-automation-for-site-protection-and-disaster-recovery-for.html)
- [Protection and Recovery 9.1 Release Notes](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/protection-and-recovery/9-1/release-notes/protection-and-recovery-91-release-notes.html) · [KB 444864 : transition depuis SRM et vSphere Replication autonomes](https://knowledge.broadcom.com/external/article/444864/vcf-protection-and-recovery-91-transitio.html)
- [KB 397782 : VCF Operations 9.0 sizing guidelines (latence entre nodes)](https://knowledge.broadcom.com/external/article/397782/vcf-operations-90-sizing-guidelines.html) · [KB 417347 : latence vers le cloud proxy](https://knowledge.broadcom.com/external/article/417347/error-failed-to-propagate-configuration.html)
- [Continuous Availability VCF Operations Model (design library, VCF 9.1)](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/design/design-library/vcf-operations-design/continuous-availability-vcf-operations-model.html) · [KB 444771 : seuils d'alerte de latence entre nodes et fault domains VCF Operations](https://knowledge.broadcom.com/external/article/444771/custom-alert-for-network-latency-between.html)
- [KB 441764 : les gateways étirées ne basculent pas automatiquement entre emplacements dans NSX Federation](https://knowledge.broadcom.com/external/article/441764/stretched-gateways-do-not-automatically.html) · [KB 444980 : la bascule du Global Manager est manuelle](https://knowledge.broadcom.com/external/article/444980/nsx-global-manager-failover-process-and.html) · [KB 412806 : le trafic sort toujours par le site primaire après bascule](https://knowledge.broadcom.com/external/article/412806/federation-disaster-recovery-failover-te.html)
- [KB 443842 : support brownfield d'Operations et Automation sur segments NSX VLAN après upgrade vers 9.1](https://knowledge.broadcom.com/external/article/443842/vcf-91-brownfield-upgrade-support-for-vc.html)
- [vStellar : VCF 9.1 home lab part 10 : deploy VCF Automation (note sur le placement en Day-2)](https://vstellar.com/2026/06/vcf-9-1-home-lab-series-part-10-deploy-and-configure-vcf-automation/)
