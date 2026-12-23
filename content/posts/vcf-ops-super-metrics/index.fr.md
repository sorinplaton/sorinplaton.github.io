---
title: "Les super metrics dans VCF Operations : un seul chiffre à partir de plusieurs, et quand les métriques temps réel font mieux"
date: 2026-10-28
description: "Une super metric transforme les valeurs de nombreux objets en un KPI stocké sur l'objet où la question se pose. Ce billet couvre le langage de formule, la règle de profondeur qui casse la plupart des premiers essais, la clause where, ce que les super metrics coûtent à un cluster VCF Operations, et en quoi les métriques temps réel de VCF 9.1 diffèrent : des données à 2 secondes pour une fenêtre de dépannage, pas un KPI stocké."
summary: "Les questions des opérateurs, comme le pire CPU ready d'un cluster ou le nombre de VM qui tournent à chaud, ne sont pas des métriques simples. Une super metric est la formule qui y répond, stockée comme une métrique native. La syntaxe, la règle de profondeur, la clause where, des exemples prêts à l'emploi, le coût en dimensionnement, et une comparaison côte à côte avec les métriques temps réel de VCF 9.1."
tags: ["VCF 9.1", "VCF Operations", "Super metrics", "Métriques temps réel", "PromQL", "Holodeck"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/super-metrics/fig-01-one-kpi.svg"]
params:
  seoDescription: "Super metrics de VCF Operations : syntaxe, règle de profondeur, clause where, coût en dimensionnement, et quand les métriques temps réel de VCF 9.1 font mieux."
---

Les questions posées sur un cluster correspondent rarement à une seule métrique. *Quelle VM attend le plus le CPU ? Combien de VM tournent à chaud ? Les hôtes sont-ils chargés uniformément ?* Chaque objet de VCF Operations rapporte ses propres valeurs, et rien ne les additionne. Une **super metric** est une formule qui le fait. Elle lit des objets liés, les réduit à une valeur et stocke cette valeur sur l'objet où la question a été posée, après quoi elle s'utilise comme n'importe quelle métrique native dans les dashboards, les alertes, les rapports et l'API.

La plupart des équipes les sous-utilisent, souvent parce que le premier essai n'a rien affiché et que personne ne savait pourquoi. Ce billet couvre le langage de formule, la règle de profondeur, la clause `where`, ce que les super metrics coûtent au cluster, et quand les nouvelles métriques temps réel de VCF 9.1 sont le meilleur outil.

*Octobre 2026 · VCF Operations 9.0 / 9.1 · syntaxe et chemins de menu tirés des guides Infrastructure Operations 9.0 et 9.1 sur Broadcom TechDocs*

## De plusieurs valeurs de VM à un KPI de cluster

![Une super metric réduit le CPU Ready des VM à un KPI du cluster](/images/super-metrics/fig-01-one-kpi.svg)

*À lire de gauche à droite. Les VM rapportent leurs valeurs, la super metric sur le cluster descend de deux sauts et prend le max, et le résultat est stocké sur le cluster à chaque cycle de collecte.*

Le cycle de vie compte cinq étapes. La troisième est celle qui s'oublie :

1. **Définir la formule.**
2. **Assigner un type d'objet** : l'objet qui portera le résultat (le cluster, ci-dessus).
3. **L'activer dans une politique** qui s'applique à ces objets.
4. VCF Operations **la calcule et la stocke** à chaque cycle de collecte, comme une métrique native.
5. **La consommer** dans les dashboards, vues, symptômes, rapports.

Une super metric qui se valide et se prévisualise correctement, puis n'affiche rien dans une vue, a presque toujours sauté l'étape 3. Le *Preview* de l'éditeur calcule la formule à la volée pour un objet et ne conserve rien. Seule une super metric activée dans la politique qui couvre un objet est persistée. La [KB 429899](https://knowledge.broadcom.com/external/article/429899/view-not-displaying-super-metrics-in-ari.html) de Broadcom décrit ce cas.

Le nom apparaît dans les dashboards, les alertes et les rapports. Autant le former comme celui d'une métrique native, avec une majuscule à chaque mot, des espaces et l'unité à la fin, par exemple `Worst VM CPU Ready (%)`. La description sert à noter pourquoi la super metric existe et qui en est responsable.

## Anatomie d'une formule

```text
avg( ${adaptertype=VMWARE, objecttype=VirtualMachine, metric=cpu|usage_average, depth=2,
       where=(${metric=sys|poweredOn} == 1)} as vmcpu )
```

À voix haute : *la moyenne d'utilisation CPU des machines virtuelles de l'adaptateur vCenter, deux sauts sous l'objet d'assignation, en ne comptant que les VM dont la propre métrique « allumée » vaut un.*

| Partie | Ce qu'elle fait | Règle à retenir |
|---|---|---|
| `avg` `count` `max` `min` `sum` `combine` | Fonction d'itération : réduit l'ensemble des valeurs retournées | `combine` fusionne toutes les valeurs en une seule série au lieu d'un seul nombre |
| `${ … }` | Entrée de ressource : une source de données | `${this, …}` ne lit que l'objet assigné lui-même |
| `adaptertype` | Type d'adaptateur ; `VMWARE` est l'adaptateur vCenter | Toujours obligatoire, même avec `objecttype=*` |
| `objecttype` | Type de ressource à parcourir | `objecttype=*` prend tous les types de cet adaptateur qui ont l'attribut |
| `metric` / `attribute` | `metric` est une instance ; `attribute`, toutes les instances | Une VM à 4 vCPU a quatre instances `cpu` |
| `depth` | Sauts le long de la chaîne de relations | 1 par défaut · négatif remonte aux parents · jamais 0 |
| `where` | Filtre les valeurs utilisées | Même objet seulement · opérande de droite numérique |
| `as alias` | Nomme l'entrée pour la réutiliser | Insensible à la casse · chaque nom défini une fois |

Dans l'éditeur, les clés se tapent rarement à la main. Quelques lettres puis *ctrl+espace*, et il complète les types d'objets, les métriques et les propriétés. Les clés de ce billet sont celles de la documentation, mais choisissez-les dans la liste pour qu'elles correspondent à votre version.

### Fonctions et opérateurs, en bref

Les fonctions d'itération prennent un ensemble (chaque VM, chaque instance vCPU) et le réduisent. Les fonctions simples transforment une valeur : `abs`, `ceil`, `floor`, `sqrt`, `pow(x, y)`, `log`, `log10`, `exp`, `rand()` et la trigonométrie. Les opérateurs sont les opérateurs habituels (`+ − * / %`, comparaisons, `&& || !`), auxquels s'ajoutent les tableaux et le ternaire :

- **Tableaux** : `min([x, y, z])` choisit entre des expressions.
- **Ternaire** : `condition ? si_vrai : si_faux`. La condition est convertie en nombre (tout sauf 0 est vrai) et *seule la branche choisie est évaluée*, ce qui rend sûre cette garde contre la division par zéro :

```text
${this, metric=cpu|demandmhz} as a != 0 ? 1/a : -1
```

Les opérateurs de chaîne (`equals`, `contains`, `startsWith`, `endsWith` et leurs négations `!`) existent aussi, mais uniquement dans une condition `where`. Aucun calcul n'est possible avec des chaînes.

## La profondeur : la règle qui casse la plupart des premiers essais

![Profondeur en sauts depuis le cluster vers les hôtes, les VM et le data center](/images/super-metrics/fig-02-depth.svg)

*Comptez les sauts le long de la chaîne de relations, en partant de l'objet auquel la super metric est assignée.*

La profondeur est la source de la plupart des super metrics fausses ou vides. Depuis le cluster, les hôtes sont à la profondeur 1, les VM à 2, et le data center à −1. Le problème vient de la valeur par défaut. Quand une métrique est choisie dans l'éditeur, il écrit `depth=1`. Une formule de cluster censée lire les VM lit alors les hôtes sans rien signaler (ou rien du type nommé), jusqu'à ce que la profondeur soit passée à 2.

Les datastores sont l'autre cas à surveiller. Les VM sont *parents* d'un datastore, donc depuis un datastore ses VM s'atteignent avec `depth=-1`. Et comme le cluster de datastores est lui aussi parent du datastore, VM → cluster de datastores ne se fait pas en une seule entrée : −1 + 1 = 0, et la profondeur 0 n'est pas valide.

![Deux super metrics chaînées comptent les VM d'un cluster de datastores via ses datastores](/images/super-metrics/fig-03-chain.svg)

*L'exemple de la documentation, qui chaîne deux super metrics.*

| Étape | Assignée à | Formule | Résultat |
|---|---|---|---|
| SM n° 1 | Datastore | `count(${adaptertype=VMWARE, objecttype=VirtualMachine, metric=sys\|poweredOn, depth=-1, where=($value == 1)})` | VM allumées par datastore |
| SM n° 2 | Cluster de datastores | `sum(${adaptertype=VMWARE, objecttype=Datastore, metric=Super Metric\|sm_<id de la SM n° 1>, depth=1})` | VM allumées par cluster de datastores |

Une réserve : une VM avec des disques sur deux datastores est comptée sur les deux. Dans l'éditeur, choisissez la SM n° 1 dans la liste des métriques pour la SM n° 2 plutôt que de taper sa clé.

## La clause where : choisir les valeurs qui comptent

![Une clause where exclut les VM éteintes de la moyenne CPU d'un cluster](/images/super-metrics/fig-04-where.svg)

*Deux VM sont éteintes. Elles rapportent quand même 0 % de CPU, donc sans filtre la moyenne dit 27,5 % alors que les VM en marche sont à 55 %.*

La clause `where` teste chaque valeur avant qu'elle n'entre dans l'agrégation. Elle peut regarder une autre métrique du *même* objet, comme dans `where=(${metric=sys|poweredOn} == 1)`, ou la valeur de l'entrée elle-même avec `$value`, comme dans `where=($value > 60)`. Deux limites comptent en pratique :

- Elle ne peut pas regarder un autre objet. « Les VM au-dessus du SLA du cluster » ne s'exprime pas en une seule super metric, parce que le SLA appartient au cluster et que la clause ne voit que la VM.
- L'opérande de droite doit être un nombre. Une autre super metric ou une variable ne sont pas acceptées.

`$value.isFresh()` sert quand des objets cessent de rapporter. Avec `where=($value.isFresh())`, les dernières valeurs périmées sont écartées d'un maximum. Le dernier point d'une métrique est *frais* quand il s'est écoulé moins de temps que son intervalle de publication attendu.

### Alias, ternaires et objecttype=*

Les formules longues s'appuient sur trois autres fonctions. Un **alias** permet d'écrire une entrée de ressource une fois et de la réutiliser. Ce ratio de répartition de charge des hôtes, tiré de la documentation, utilise la même entrée deux fois (et 0,0001 pour éviter la division par zéro) :

```text
(min(${adaptertype=VMWARE, objecttype=HostSystem, attribute=cpu|demand|active_longterm_load,
      depth=5, where=($value>=0)} as cpuload) + 0.0001) / (max(cpuload) + 0.0001)
```

Les noms d'alias sont insensibles à la casse, ne commencent pas par un chiffre, ne contiennent pas d'opérateur, chaque nom se définit une seule fois, et une entrée peut en porter plusieurs (`as a1 as a2`). La **garde ternaire** vue plus haut protège les divisions. **`objecttype=*`** agrège sur tous les types d'objets d'un adaptateur sans les lister. Le type d'adaptateur reste obligatoire :

```text
count(${adaptertype=VMWARE, objecttype=*, attribute=badge|health, depth=1})
```

## Créer, consommer, automatiser

L'assistant se trouve sous **Infrastructure Operations → Configuration → Super Metrics** en 9.0 et sous *Operate → Administration → Configurations* en 9.1. Il enchaîne *Add*, nom et description, le type d'objet qui porte le résultat, la formule, l'unité, *Validate* et *Preview* sur un objet réel, puis la page des politiques, où vous sélectionnez la politique des objets cibles et *Update*. Pour vérifier le résultat, ouvrez un objet de ce type et regardez sous *All Metrics → Super Metric*.

La liste des super metrics montre pour chacune ses types d'objets, sa formule et les politiques où elle est activée. Elle sert à confirmer l'étape 3 avant de bâtir des dashboards dessus.

Une fois stockée, une super metric alimente tout widget qui prend une métrique, les vues de liste et de tendance, les rapports planifiés, et la chaîne la plus utile : un **symptôme** sur la super metric avec un seuil → une **définition d'alerte** → une notification ou une action. Elle peut être marquée comme KPI dans la politique. Elle figure aussi dans le rapport d'audit système, ce qui permet d'en faire rapidement l'inventaire.

Les définitions se gèrent comme du code. *Export* et *Import* dans la barre d'outils les déplacent entre instances (revérifiez le type d'objet et la politique après import), l'OPS CLI scripte la même chose et l'API REST gère les définitions directement :

| Méthode | Chemin | Usage |
|---|---|---|
| `GET` | `/suite-api/api/supermetrics` | Lister (paramètres de recherche pris en charge) |
| `POST` | `/suite-api/api/supermetrics` | Créer : `{"name", "formula", "description"}` |
| `PUT` | `/suite-api/api/supermetrics` | Mettre à jour : l'`id` est requis |
| `GET` | `/suite-api/api/supermetrics/{id}` | Lire une définition |
| `DELETE` | `/suite-api/api/supermetrics/{id}` | Supprimer une définition |

Gardez les définitions exportées dans Git, à côté des dashboards qui s'en servent.

## Six formules pour commencer

Toutes sont assignées au **cluster** sauf mention contraire, avec une profondeur de 2 pour les VM et de 1 pour les hôtes. Confirmez les clés de métriques dans l'éditeur.

| Nom | Formule | Unité |
|---|---|---|
| Worst VM CPU Ready (%) | `max(${adaptertype=VMWARE, objecttype=VirtualMachine, metric=cpu\|readyPct, depth=2})` | % |
| Avg CPU of Powered-On VMs (%) | `avg(${adaptertype=VMWARE, objecttype=VirtualMachine, metric=cpu\|usage_average, depth=2, where=(${metric=sys\|poweredOn} == 1)})` | % |
| Busy VM Count | `count(${adaptertype=VMWARE, objecttype=VirtualMachine, metric=cpu\|usage_average, depth=2, where=($value > 60)})` | nombre |
| Provisioned Guest Memory (GB) | `sum(${adaptertype=VMWARE, objecttype=VirtualMachine, metric=mem\|guest_provisioned, depth=2}) / 1048576` | Go |
| Host Load Spread (ratio) | `(min(${adaptertype=VMWARE, objecttype=HostSystem, attribute=cpu\|demand\|active_longterm_load, depth=1, where=($value>=0)} as l) + 0.0001) / (max(l) + 0.0001)` | ratio |
| Objects with Health (count), sur vCenter | `count(${adaptertype=VMWARE, objecttype=*, attribute=badge\|health, depth=1})` | nombre |

La métrique mémoire est en Ko, d'où la division. Le ratio de répartition vaut 1 quand les hôtes sont chargés uniformément et tend vers 0 quand un seul hôte fait tout le travail.

## Ce que coûtent les super metrics

Il n'y a rien à déployer, puisque les super metrics font partie du cluster analytique de VCF Operations. Leurs prérequis sont en amont : les métriques d'entrée collectées par un adaptateur *et activées dans la politique* (plusieurs sont désactivées par défaut en 9.x), la super metric activée dans une politique précise couvrant les objets cibles, et un compte autorisé à modifier les deux.

Leur coût se compte en séries de métriques. Chaque super metric activée produit une valeur stockée par objet sur lequel elle est active, et ces séries comptent dans les limites par node des [VCF Operations 9.0 Sizing Guidelines, KB 397782](https://knowledge.broadcom.com/external/article/397782/vcf-operations-90-sizing-guidelines.html) de Broadcom (pour 9.1.x, les limites ont déménagé sur [configmax.broadcom.com](https://configmax.broadcom.com)) :

| Taille de node | vCPU | Mémoire Go | Objets max (un node) | Métriques max (un node) |
|---|---|---|---|---|
| Extra small | 2 | 8 | 700 | 140 000 |
| Small | 4 | 16 | 10 000 | 1 600 000 |
| Medium | 8 | 32 | 30 000 | 5 000 000 |
| Large | 16 | 48 | 44 000 | 8 000 000 |
| Extra large | 24 | 128 | 100 000 | 20 000 000 |

Une règle empirique, qui vient de ce billet et non de Broadcom : multipliez les super metrics par les objets concernés. Dix super metrics sur cent clusters ajoutent mille séries, ce qui est négligeable. Les mêmes dix sur 2 000 hôtes en ajoutent 20 000, environ 1,3 % d'un node Small, et sur 50 000 VM elles en ajoutent 500 000, un tiers d'un node Small.

Les super metrics ont donc leur place sur les clusters et les hôtes plutôt que sur chaque VM. C'est aussi pourquoi le guide de bonnes pratiques d'Aria Operations recommande de ne les appliquer qu'aux objets pertinents et d'éviter les calculs lourds sur les objets de niveau « world ».

Trois habitudes les gardent peu coûteuses :

- **Préférez `metric=` à `attribute=`.** `attribute` fait une correspondance par motif, et en abuser ralentit la base de données et laisse des trous de plus d'un cycle de collecte dans *toutes* les super metrics ([KB 335252](https://knowledge.broadcom.com/external/article/335252/vmware-aria-operations-super-metric-data.html)).
- **Gardez la profondeur au nombre réel de sauts.** Une portée plus large lit plus d'objets à chaque cycle.
- **Retirez les super metrics inutilisées.** Elles continuent de calculer et de stocker tant qu'elles sont actives.

Le cluster lui-même a ses propres exigences, dont les super metrics héritent : latence du datastore sous 10 ms, un vCPU par cœur physique aux maximums, des nodes à moins de 5 ms les uns des autres et tous de la même taille, pas de snapshots, et la HA ou la disponibilité continue qui divisent par deux la limite d'objets. L'espace disque et les IOPS viennent de la feuille de dimensionnement jointe à la KB.

## Quand les métriques temps réel font mieux

VCF 9.1 a ajouté les **métriques temps réel** : des données à 20 secondes par défaut, et des données esxtop à 2 secondes pour les hôtes via un réglage de politique. Elles sont souvent citées avec les super metrics, mais elles répondent à une autre question.

| | Super metrics | Métriques temps réel (VCF 9.1) |
|---|---|---|
| **La question** | Quelle est la valeur de ce KPI pour l'objet, dans le temps ? | Que se passe-t-il maintenant, seconde par seconde ? |
| **Granularité** | Chaque cycle de collecte, 5 minutes par défaut | 2 s (ESX Top) · 20 s (Standard) · 60 s pour les clusters et NSX |
| **Définies par** | Une formule, un type d'objet et une politique | Des paliers de collecte activés dans une politique |
| **Consultées dans** | Tableaux de bord, vues, rapports, alertes, API | Workbench → Real Time Analysis ; clients PromQL comme Grafana |
| **Exécutées sur** | Le cluster analytique de VCF Operations | Un service et un magasin temps réel dans VCF Management Services |
| **Idéales pour** | La surveillance et les alertes en continu | Une fenêtre de dépannage, puis désactivées |

Les deux se complètent. L'alerte sur la super metric signale qu'un cluster est en difficulté, et les données temps réel montrent quelle VM et à quelle seconde, parce qu'elles conservent les pics que les moyennes sur 5 minutes lissent (la [KB 444403](https://knowledge.broadcom.com/external/article/444403/understanding-peak-or-worst-performance.html) explique comment les deux granularités divergent).

![Pipeline des métriques temps réel, d'ESX, vCenter, NSX et vSAN vers le Workbench et Grafana](/images/super-metrics/fig-05-realtime.svg)

*Un pipeline séparé. La collecte à 5 minutes, les super metrics et les dashboards continuent de fonctionner comme avant.*

Dans le Workbench, *Real Time Analysis* offre trois vues. *Overview* diffuse des données à 20 secondes, ou à 2 secondes quand la vue passe en ESX Top sur un hôte ou une VM choisis. *Top N* classe les plus gros consommateurs sous une VM, un hôte, un cluster, un datacenter, un objet NSX ou vSAN, toujours à 20 secondes, même avec ESX Top activé. *Custom Query* accepte du PromQL, et une étiquette `feature` choisit la série :

```text
cpu.ready.HOST{feature='ESX_TOP'}          # données d'hôte à 2 secondes
cpu.ready.HOST{feature='TROUBLESHOOTING'}  # données d'hôte à 20 secondes
```

Le champ de requête n'a pas d'autocomplétion. Les noms internes exacts se trouvent dans l'onglet d'aide *Metrics*. Les données à 2 secondes consomment beaucoup de ressources, donc activez-les pour la fenêtre de dépannage, puis désactivez-les. Les plages ESX Top de plus de six heures renvoient une erreur.

**Ce qu'elles produisent.** Trois paliers. *Essentials* est toujours actif : un ensemble choisi couvrant vCenter, ESX, NSX et vSAN. *Standard* ajoute des métriques vCenter à 20 secondes et exige le type de déploiement Large. *ESX Top* fournit des données esxtop à 2 secondes pour les hôtes et leurs VM. Les clusters et datacenters rapportent toutes les 60 secondes depuis le registre de statistiques de vCenter, les nodes de transport NSX toutes les 60 secondes. La liste complète des métriques est une feuille de calcul, `VODAP-9.1-Metrics-List-Per-Provider.xlsx`, liée depuis la page [Real-Time Metrics Details](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/infrastructure-operations/configuring-policies/using-the-monitoring-policy-workspace/policy-workspace/real-time-metrics-policy-workspace.html).

Côté prérequis, il faut VCF 9.1, idéalement les derniers binaires 9.1.1, et la taille Large pour le palier Standard. Deux composants, *Real-time metrics* et *Real-time metrics store*, s'ajoutent sous **Build → Lifecycle → VCF Management → Add Component** sur chaque instance VCF à analyser (l'API de cycle de vie de la flotte fait la même chose avec le type de composant `OPS_DATA_PLATFORM`). Les paliers de politique n'apparaissent dans une politique qu'une fois les composants déployés : **Operate → Administration → Configurations → Policy Definition**, tuile *Real time metrics*, Standard sur le type d'objet vCenter, ESX Top sur Host System. La collecte démarre après un cycle.

Pour Grafana, la communauté a documenté la connexion : une source de données Prometheus pointant vers le FQDN des métriques temps réel avec un en-tête `Authorization: Bearer` et l'UUID du vCenter en `sourceId`, avec un token qui expire après 35 minutes, que [GrafanaRTMsync](https://github.com/makolos2/GrafanaRTMsync) rafraîchit depuis cron. Cette partie n'est pas dans la documentation Broadcom. C'est une recette qui fonctionne et non une interface prise en charge.

Avant de redimensionner, vérifiez CPU, mémoire et stockage de la taille Large sur la page *Deploy Real-Time Metrics*. Les recherches n'ont trouvé ces chiffres publiés nulle part ailleurs.

## Cinq règles

1. **Assignez là où la question se pose.** Placez la super metric sur l'objet qui doit porter la réponse, en général le cluster, et descendez avec la profondeur.
2. **Comptez les sauts.** Remplacez le `depth=1` par défaut par le vrai nombre. Une valeur négative remonte. 0 est invalide, donc chaînez deux super metrics.
3. **Filtrez avant d'agréger.** Utilisez `where` pour écarter les objets éteints ou périmés. Elle ne voit que le même objet, avec un nombre à droite.
4. **Activez-la dans la politique.** Le Preview calcule la formule et ne stocke rien. Les données ne sont stockées qu'une fois la super metric activée par la politique de ces objets.
5. **Nommez-les et gérez-les comme du code.** Majuscules à chaque mot avec l'unité à la fin, une description avec responsable et objectif, les définitions exportées sous contrôle de version.

Quand une super metric semble fausse, vérifiez-les dans cet ordre. Pour savoir *ce qui se passe maintenant*, utilisez les métriques temps réel.

## Sources

- Broadcom TechDocs, VCF 9.0 : [Configuring Super Metrics](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-0/infrastructure-operations/configuring-super-metrics.html) · [Create a Super Metric](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-0/infrastructure-operations/configuring-super-metrics/create-a-super-metric.html) · [Enhancing Your Super Metrics](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-0/infrastructure-operations/configuring-super-metrics/enhancing-a-super-metric-formula.html) · [Super Metric Functions and Operators](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-0/infrastructure-operations/configuring-super-metrics/super-metrics-tab/super-metric-functions-and-operators.html)
- Broadcom TechDocs, VCF 9.1 : [Real-Time Metrics Details](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/infrastructure-operations/configuring-policies/using-the-monitoring-policy-workspace/policy-workspace/real-time-metrics-policy-workspace.html) · [Real-time Data in the Workbench](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/infrastructure-operations/troubleshooting-workbench-home-page/real-time-data-in-troubleshooting-workbench.html) · [What's New in VCF Operations 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/release-notes/vmware-cloud-foundation-9-1-0-0-release-notes/what-s-new/whats-new-vcf-ops.html)
- [VCF Operations API : Super Metrics](https://developer.broadcom.com/xapis/vcf-operations-api/9.0/super-metrics)
- KB Broadcom : [429899](https://knowledge.broadcom.com/external/article/429899/view-not-displaying-super-metrics-in-ari.html) preview non persisté · [335252](https://knowledge.broadcom.com/external/article/335252/vmware-aria-operations-super-metric-data.html) attribute= et trous · [397782](https://knowledge.broadcom.com/external/article/397782/vcf-operations-90-sizing-guidelines.html) dimensionnement 9.0 · [324340](https://knowledge.broadcom.com/external/article/324340/vmware-aria-operations-sizing-guidelines.html) index de dimensionnement · [444403](https://knowledge.broadcom.com/external/article/444403/understanding-peak-or-worst-performance.html) métriques de pic
- [Aria Operations 8.12, bonnes pratiques : super metrics](https://docs.vmware.com/en/VMware-Aria-Operations/8.12/Best-Practices/GUID-D43C6734-CEF6-45B4-A2CA-B1451A7C915A.html) · [My Top 15 vRealize Operations Super Metrics](https://blogs.vmware.com/cloud-foundation/?p=26755) (anciens chemins de menu)
- Communauté, métriques temps réel : [Broad-Cloud](https://broad-cloud.nl/realtime-metrics/) · [cloudpull.io](https://cloudpull.io/blog/vcf-9-1-real-time-data/) · [Jade Network Solutions, déploiement par API](https://jadenetworksolutions.co.uk/post/vcf-91-apis/vcf-91-real-time-metrics-deploy/) · [GrafanaRTMsync](https://github.com/makolos2/GrafanaRTMsync)
