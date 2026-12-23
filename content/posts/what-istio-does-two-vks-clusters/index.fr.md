---
title: "Ce que fait réellement Istio, montré sur deux clusters VKS"
date: 2026-12-14
description: "Ce que fait Istio et le problème qu'il résout, montré sur deux clusters VKS dans VCF 9.1 réunis en un seul mesh : failover entre clusters, répartition du trafic à 90/10, TLS mutuel avec des règles d'accès fondées sur l'identité du workload, et des métriques pour chaque requête, sans modification de l'application."
summary: "Istio place un proxy à côté de chaque pod et les programme tous depuis un seul control plane. Sur deux clusters VKS d'un lab VCF 9.1, les proxies contrôlent le trafic entre clusters, chiffrent chaque appel, appliquent des règles d'accès fondées sur l'identité du workload et remontent des métriques pour chaque requête, sans modification de l'application."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "Multi-cluster", "Notes"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/what-istio-does-two-vks-clusters/share.jpg"]
params:
  seoDescription: "Ce que fait Istio, montré sur deux clusters VKS dans VCF 9.1 : failover entre clusters, répartition du trafic, TLS mutuel, accès par identité et métriques."
---

Une application découpée en nombreux services fait sans cesse des appels entre eux, et chaque appel a besoin des mêmes choses. Il faut trouver une copie saine de la cible, relancer ou aller ailleurs quand cette copie tombe, chiffrer la connexion, vérifier qui appelle et mesurer la durée de l'appel. Sans couche commune pour cela, chaque équipe l'intègre dans son propre code, avec une bibliothèque différente pour chaque langage, et les règles finissent dispersées dans tous les services, sans endroit unique pour les modifier. Kubernetes seul ne couvre pas ce besoin : un Service répartit les connexions sur les pods, mais il ne les chiffre pas, ne sait pas quel workload appelle et s'arrête à la limite de son cluster.

Istio est un service mesh open source qui fait ce travail en dehors de l'application. Dans le mode sidecar utilisé ici, il ajoute un proxy à chaque workload, et chaque appel qui entre dans le workload ou qui en sort passe par ce proxy. Un seul control plane, `istiod`, programme tous les proxies à partir de règles écrites sous forme de custom resources Kubernetes. L'application continue à faire de simples appels HTTP, et les proxies se chargent du routage, du failover, du chiffrement, du contrôle d'identité et des métriques.

Ici, deux clusters vSphere Kubernetes Service (VKS) dans VCF 9.1 sont réunis en un seul mesh Istio avec l'add-on Istio proposé par VKS. La construction du lab est décrite dans [Construire un mesh Istio sur deux clusters VKS, étape par étape](/fr/posts/istio-mesh-vks-build-step-by-step/), avec chaque commande et chaque manifest, des clusters jusqu'à la vue dans VCF Operations.

## La réponse courte

| Rôle | Ce que fait Istio | Ce que montre le lab |
|---|---|---|
| Trafic | Décide où va chaque requête : quelle version, quel cluster, et que faire quand une cible tombe | Les appels restent dans le cluster local, passent à l'autre cluster en 2 secondes quand la copie locale s'arrête, et se répartissent à 90/10 sur demande |
| Sécurité | Chiffre chaque appel entre pods et donne à chaque workload une identité que les règles peuvent nommer | Chaque requête arrive en TLS mutuel. Un appelant d'un autre namespace est refusé avec un HTTP 403 par les deux clusters |
| Observabilité | Compte et chronomètre chaque requête aux deux extrémités | Des graphiques Prometheus par cluster, par version et par code de réponse, sans modification de l'application |

L'application d'exemple est un petit serveur web qui répond « Hello » suivi de sa version. Elle n'a pas été modifiée pour ces tests et ne contient ni code TLS, ni logique de relance, ni bibliothèque de métriques.

## L'idée : un proxy à côté de chaque application

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.fr.svg" alt="Les appels entre applications sans mesh, puis avec un proxy à côté de chacune" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.fr.dark.svg" alt="Les appels entre applications sans mesh, puis avec un proxy à côté de chacune" loading="lazy">
</figure>

Sans mesh, chiffrer, relancer, vérifier qui appelle et publier des métriques revient à chaque application, et la plupart n'en font qu'une partie, chacune à sa façon.

Un mesh sort ce travail de l'application et le confie à un proxy placé à côté d'elle. Les proxies chiffrent les appels entre eux en TLS mutuel, où chaque extrémité présente un certificat et vérifie celui de l'autre. Istio comporte deux types de composants :

- **Le data plane** est l'ensemble des proxies. Ils transportent le trafic.
- **Le control plane** est un seul déploiement nommé `istiod`. Il ne transporte aucun trafic et indique aux proxies quoi faire.

`istiod` a trois tâches :

- Il surveille les Services et les pods dans l'API Kubernetes, et sait donc où s'exécute chaque copie de chaque service.
- Il joue le rôle d'autorité de certification. Chaque proxy reçoit un certificat qui porte l'identité de son workload, et `istiod` le renouvelle automatiquement.
- Il traduit les règles d'Istio en configuration de proxy et les pousse vers chaque proxy.

Une règle est un objet Kubernetes. Quatre types sont utilisés ici :

| Objet | Ce qu'il contrôle |
|---|---|
| `DestinationRule` | Comment joindre un service : répartition de charge, failover, sous-ensembles nommés comme `v1` et `v2` |
| `VirtualService` | Où vont les requêtes : par poids, par en-tête ou par chemin |
| `PeerAuthentication` | Si le TLS mutuel est exigé |
| `AuthorizationPolicy` | Qui peut appeler un workload |

## Le sidecar, vu de près

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.fr.svg" alt="Dans un pod : le sidecar Envoy et l'application partagent un namespace réseau" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.fr.dark.svg" alt="Dans un pod : le sidecar Envoy et l'application partagent un namespace réseau" loading="lazy">
</figure>

Le proxy est Envoy, exécuté comme un second conteneur dans le même pod que l'application. Ce conteneur est appelé le *sidecar*.

Istio l'ajoute automatiquement, par injection : dès qu'un namespace porte le label `istio-injection=enabled`, chaque pod créé dans ce namespace reçoit le conteneur Envoy. Le manifest de déploiement de l'application n'est pas modifié.

Les deux conteneurs partagent le réseau du pod, et le plugin Istio CNI pose des règles de redirection au démarrage du pod. Chaque connexion qui entre dans le pod ou qui en sort arrive alors d'abord sur Envoy, et l'application ne peut pas contourner le sidecar. Elle n'en sait rien et appelle toujours une URL en clair, `http://helloworld:5000` dans ces tests.

Le sidecar a aussi sa propre identité : un certificat délivré par `istiod` pour son workload. Le nom inscrit dans ce certificat est ce que l'autre extrémité vérifie.

Un pod avec sidecar affiche deux conteneurs : `kubectl get pods` indique `2/2` pour chaque pod de `sample`, le namespace de l'application de test.

## Les modes d'Istio

### Data plane : sidecar ou ambient

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.fr.svg" alt="Le mode sidecar et le mode ambient dessinés sur un node" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.fr.dark.svg" alt="Le mode sidecar et le mode ambient dessinés sur un node" loading="lazy">
</figure>

Le data plane peut aussi s'exécuter en mode ambient. Les pods ne contiennent alors que l'application, un proxy nommé `ztunnel` s'exécute une fois par node, et un proxy waypoint optionnel s'ajoute quand des règles HTTP sont nécessaires.

| | Mode sidecar | Mode ambient |
|---|---|---|
| Où s'exécute le proxy | Dans chaque pod | Un `ztunnel` par node, plus un proxy waypoint optionnel |
| TLS mutuel et identité | Dans le sidecar | Dans `ztunnel` |
| Routage HTTP et règles HTTP | Dans le sidecar | Uniquement par un proxy waypoint |
| Pour ajouter un workload | Redémarrer ses pods | Poser un label sur le namespace, sans redémarrage |
| Coût | Un proxy par pod | Un proxy par node |

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.fr.svg" alt="Le chemin du paquet entre deux nodes de mesh-a, en mode sidecar et ambient" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.fr.dark.svg" alt="Le chemin du paquet entre deux nodes de mesh-a, en mode sidecar et ambient" loading="lazy">
</figure>

En mode sidecar, l'application et Envoy sont deux conteneurs d'un même pod et partagent l'adresse du pod. Des règles dans le namespace réseau du pod redirigent chaque connexion sortante vers Envoy sur le port 15001 et chaque connexion entrante vers le port 15006. L'Envoy appelant ouvre le TLS mutuel directement vers l'adresse du pod de destination, sur le port de l'application.

En mode ambient, `ztunnel` est un pod à part sur chaque node, avec sa propre adresse. Le plugin Istio CNI redirige le trafic de chaque pod applicatif vers le `ztunnel` de son node, qui écoute dans le namespace réseau de ce pod et émet et reçoit donc avec l'adresse du pod applicatif. Les deux proxies `ztunnel` transportent le trafic dans un tunnel nommé HBONE, c'est-à-dire du HTTP/2 CONNECT sur TLS mutuel, toujours sur le port 15008. Quand des règles HTTP s'appliquent, `ztunnel` fait d'abord passer le trafic par le proxy waypoint.

Entre deux nodes, le trafic des deux modes circule dans l'overlay d'Antrea, le plugin réseau du cluster. Un en-tête Geneve entre les nodes enveloppe la connexion TCP entre les deux adresses de pods, qui transporte le TLS mutuel autour des données de l'application.

Le mode sidecar est retenu ici parce que c'est le seul que Broadcom prend en charge entre clusters.

### Clusters : un seul, primary-remote ou multi-primary

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.fr.svg" alt="Emplacement d'istiod : cluster unique, primary-remote ou multi-primary, même réseau ou réseaux différents" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.fr.dark.svg" alt="Emplacement d'istiod : cluster unique, primary-remote ou multi-primary, même réseau ou réseaux différents" loading="lazy">
</figure>

`istiod` est le control plane d'Istio, un déploiement par cluster qui en possède un. Il ne transporte aucun trafic : il surveille l'API Kubernetes, envoie à chaque proxy sa configuration et délivre les certificats que les proxies utilisent pour le TLS mutuel.

Un mesh sur plusieurs clusters se définit par l'endroit où s'exécute `istiod` et selon que les pods peuvent ou non se joindre.

En *primary-remote*, un cluster héberge `istiod` et programme les proxies de l'autre. En *multi-primary*, chaque cluster a son propre `istiod`, et chacun lit l'API Kubernetes de l'autre cluster pour connaître ses services. C'est le modèle utilisé ici : aucun des deux clusters ne dépend du control plane de l'autre.

Sur le *même réseau*, les adresses des pods sont routables entre clusters et un sidecar appelle directement le pod distant. Sur des *réseaux différents*, elles ne sont pas routables, et le trafic entre dans l'autre cluster par une *gateway east-west* : l'appel va vers l'adresse de load balancer de cette gateway, en mode sidecar comme en mode ambient. Les clusters VKS gardent leurs réseaux de pods privés, ce mesh est donc sur des réseaux différents.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.fr.svg" alt="Le chemin d'un appel de mesh-a vers mesh-b en mode sidecar" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.fr.dark.svg" alt="Le chemin d'un appel de mesh-a vers mesh-b en mode sidecar" loading="lazy">
</figure>

En mode sidecar, le sidecar appelant ouvre une seule session TLS mutuel vers le port 15443 de l'adresse de la gateway. La gateway transmet le flux chiffré à un pod, et la session se termine dans le sidecar de destination.

Cette connexion traverse deux overlays. Du node de l'appelant au node de `mesh-b`, par la gateway du VPC et le load balancer NSX, elle circule sur les subnets du VPC, que NSX transporte en Geneve entre les hôtes ESXi. Cet en-tête Geneve de NSX n'existe sur le réseau qu'entre des VM placées sur des hôtes ESXi différents. De ce node aux pods de la gateway et de `helloworld`, elle est sur le réseau de pods de `mesh-b`, l'overlay Antrea. Antrea n'encapsule en Geneve qu'entre nodes : ici, les pods de la gateway east-west et de `helloworld` s'exécutent sur le node worker que cible le load balancer (10.17.17.35), et ce saut reste donc sur le node.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.fr.svg" alt="Le même chemin en mode ambient, d'après la documentation Istio, non exécuté ici" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.fr.dark.svg" alt="Le même chemin en mode ambient, d'après la documentation Istio, non exécuté ici" loading="lazy">
</figure>

Le mode ambient n'est pas exécuté dans ce lab. La documentation Istio décrit pour lui deux tunnels HBONE : le `ztunnel` du node appelant ouvre le tunnel extérieur vers le port 15008 de la gateway, la gateway le termine, et le tunnel intérieur continue jusqu'au `ztunnel` du node de destination.

### TLS mutuel : permissif ou strict

Un objet `PeerAuthentication` définit ce qu'un sidecar accepte : le TLS mutuel et le trafic en clair en mode `PERMISSIVE`, la valeur par défaut d'Istio upstream, utile pendant une migration, ou le TLS mutuel seul en mode `STRICT`, qui refuse le trafic en clair. `DISABLE` désactive le TLS mutuel pour un workload. Ce mesh fonctionne en `STRICT`.

## Le lab

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.svg" alt="Le mesh du lab : deux clusters VKS avec istiod, sidecar et gateway east-west" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.dark.svg" alt="Le mesh du lab : deux clusters VKS avec istiod, sidecar et gateway east-west" loading="lazy">
</figure>

| Élément | Valeur |
|---|---|
| Plateforme | VCF 9.1.2, un workload domain, Supervisor en mode réseau VPC |
| Clusters | `mesh-a` et `mesh-b`, Kubernetes 1.36, Antrea, un node de control plane et un worker chacun |
| Istio | Add-on Istio de Broadcom pour VKS, version 1.30, mode sidecar |
| Organisation du mesh | Multi-primary sur des réseaux différents (`network-a`, `network-b`) |
| Application | `helloworld` v1 dans `mesh-a`, v2 dans `mesh-b`, même nom de Service dans les deux |
| Clients | Un pod `curl` pour les tests manuels et un pod `loadgen` qui envoie environ une requête par seconde |
| Adresses | VIP de load balancer prises dans le bloc VPC External IP 10.200.200.0/24 |
| Métriques | Add-on Prometheus de Broadcom dans chaque cluster |

Les deux clusters se trouvent dans le même workload domain et se comportent pourtant comme deux sites. Leurs réseaux de pods sont privés et ne sont jamais annoncés, et ils utilisent la même plage d'adresses : le pod `curl` a l'adresse 100.96.1.9 et le pod de la gateway east-west l'adresse 100.96.1.7 dans les deux clusters. Aucun pod d'un cluster ne peut joindre un pod de l'autre.

Trois liens réunissent les clusters en un seul mesh :

1. Une racine de confiance commune. Une CA racine du lab signe une CA intermédiaire pour chaque cluster. Chaque `istiod` signe les certificats des workloads avec sa propre CA intermédiaire, et chaque sidecar fait confiance à la racine commune.
2. La découverte. Chaque `istiod` détient un token en lecture seule pour l'API Kubernetes de l'autre cluster. Par ce token, `mesh-a` apprend que `helloworld` s'exécute aussi dans `mesh-b`.
3. Une gateway east-west par cluster. C'est un proxy Envoy exposé sur une adresse de load balancer, et c'est le seul point d'entrée pour le trafic de l'autre cluster.

> **Étapes de construction.** [Construire un mesh Istio sur deux clusters VKS, étape par étape](/fr/posts/istio-mesh-vks-build-step-by-step/) donne les neuf étapes et tous les manifests : les clusters, la CA racine commune, les valeurs de l'add-on, les gateways east-west, les secrets distants qui servent à la découverte, l'application de test et Prometheus.

## Une requête, cinq étapes

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.fr.svg" alt="Une requête de mesh-a vers mesh-b en cinq étapes" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.fr.dark.svg" alt="Une requête de mesh-a vers mesh-b en cinq étapes" loading="lazy">
</figure>

Une fois ces liens en place, un appel émis dans `mesh-a` peut recevoir sa réponse de `mesh-b` :

1. Le client appelle `http://helloworld:5000` en HTTP en clair. Il connaît un nom de Service et ne sait rien du second cluster.
2. Son sidecar détient deux cibles pour ce nom, poussées par `istiod` : le pod local et l'adresse de la gateway de `mesh-b`. Il en choisit une et ouvre une connexion en TLS mutuel.
3. La gateway east-west de `mesh-b` lit le nom du service dans la négociation TLS et transmet le flux chiffré. Elle ne peut pas lire la requête.
4. Le sidecar du serveur termine la session TLS mutuel, vérifie le certificat de l'appelant et applique les règles d'accès.
5. L'application reçoit du HTTP en clair sur localhost et répond.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.fr.svg" alt="Ce que cinq points du chemin voient de la même requête" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.fr.dark.svg" alt="Ce que cinq points du chemin voient de la même requête" loading="lazy">
</figure>

Comme la vérification du certificat se fait entre les deux sidecars, l'identité de l'appelant est conservée pendant le trajet entre clusters.

## Répartition de charge : niveau 4, niveau 7 et Istio

L'étape 2 est une décision de répartition de charge, prise dans le sidecar appelant. Les load balancers placés devant un service font le même type de choix, au niveau 4 ou au niveau 7.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.fr.svg" alt="Load balancer de niveau 4, load balancer de niveau 7 et Istio comparés" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.fr.dark.svg" alt="Load balancer de niveau 4, load balancer de niveau 7 et Istio comparés" loading="lazy">
</figure>

Un load balancer de niveau 4, comme ici le load balancer NSX devant chaque cluster, travaille sur les connexions vers une adresse : il choisit un node et un port une fois par connexion et transmet le flux TCP sans le lire. Un load balancer de niveau 7, comme un ingress controller ou NSX Advanced Load Balancer, lit chaque requête HTTP et peut router, partager et relancer par requête. Il reste un saut au milieu : il termine le TLS pour lire la requête, ouvre une deuxième connexion vers le backend, et connaît l'appelant par son adresse, ou par un certificat ou un token configuré pour cela.

Istio prend les mêmes décisions par requête dans le sidecar de l'appelant lui-même, sans saut de plus. Le TLS mutuel va d'un sidecar à l'autre, et les deux bouts vérifient une identité de workload à chaque appel. Dans ce lab, le load balancer NSX de niveau 4 donne son adresse à chaque gateway east-west, et Istio décide de ce qui la traverse. L'ingress gateway d'Istio est elle-même un load balancer de niveau 7, pour le trafic qui entre dans le mesh.

### Qui répartit la charge dans Istio

`istiod` envoie à chaque sidecar la liste des endpoints de chaque service, et le sidecar appelant en choisit un pour chaque requête. Lu le 14 décembre, après la recréation du pod `helloworld-v1` avec une nouvelle adresse, le sidecar de `curl` dans `mesh-a` avait deux endpoints pour `helloworld:5000`, chacun de poids 1 : le pod local `100.96.1.13:5000` et la gateway de `mesh-b` `10.200.200.34:15443`. Sa méthode était `LEAST_REQUEST`, celle d'Istio par défaut, qui envoie chaque requête vers l'endpoint qui a le moins de requêtes en cours. Une `DestinationRule` change la méthode ou ajoute la localité et le failover, comme dans le rôle 1.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.fr.svg" alt="Qui répartit la charge dans Istio, lu dans le sidecar de curl dans mesh-a" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.fr.dark.svg" alt="Qui répartit la charge dans Istio, lu dans le sidecar de curl dans mesh-a" loading="lazy">
</figure>

Le sidecar se connecte directement à l'adresse du pod ou de la gateway : la ClusterIP du Service et sa répartition par kube-proxy ou Antrea sont hors du chemin. Un appel vers `mesh-b` passe par deux décisions. Le sidecar appelant choisit local ou `mesh-b`, puis l'Envoy de la gateway choisit le pod `helloworld` dans `mesh-b`, `100.96.1.8:5000`. Entre les deux, le load balancer NSX ne fait que répartir les connexions entre les nodes devant la gateway.

Sans règle appliquée, le sidecar traite les deux copies de `helloworld` comme un seul service et répartit les requêtes sur les deux. Dix appels depuis le pod `curl` de `mesh-a` renvoient un mélange de v1 et de v2 :

![Capture de terminal : dix appels depuis mesh-a renvoient un mélange de v1 et v2](/images/what-istio-does-two-vks-clusters/shot-cross-cluster-calls.png)

## Rôle 1 : le trafic

Les tests portent sur deux règles de trafic : garder les appels en local avec failover vers l'autre cluster, et répartir par poids. Le graphique provient du Prometheus de `mesh-a` et montre où sont allées les requêtes du pod `loadgen` de ce cluster, par cluster de destination et par version, sur 45 minutes.

![Graphique Prometheus de mesh-a : requêtes de loadgen par cluster et version sur 45 minutes](/images/what-istio-does-two-vks-clusters/shot-traffic-phases.png)

### Rester en local, basculer au besoin

En général, le cluster local doit servir, et l'autre ne doit prendre le relais que lorsque la copie locale a disparu. Une `DestinationRule` suffit :

```yaml
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata:
  name: helloworld
  namespace: sample
spec:
  host: helloworld.sample.svc.cluster.local
  trafficPolicy:
    loadBalancer:
      localityLbSetting:
        enabled: true
        failoverPriority:
        - topology.istio.io/network
    outlierDetection:
      consecutive5xxErrors: 1
      interval: 1s
      baseEjectionTime: 1m
```

`failoverPriority` indique à chaque sidecar de préférer les endpoints de son propre réseau. `outlierDetection` retire de la liste un endpoint défaillant, et sans ce bloc Istio ignore le réglage de localité.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.fr.svg" alt="Failover entre clusters : helloworld-v1 d'abord, puis helloworld-v2 dans mesh-b quand v1 s'arrête" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.fr.dark.svg" alt="Failover entre clusters : helloworld-v1 d'abord, puis helloworld-v2 dans mesh-b quand v1 s'arrête" loading="lazy">
</figure>

Une fois la règle appliquée dans les deux clusters, dix appels sur dix restent en local. Pour le test de failover, la copie locale est arrêtée pendant qu'une sonde appelle le service plusieurs fois par seconde :

![Capture du test de failover : v2 répond 2 secondes après l'arrêt de v1](/images/what-istio-does-two-vks-clusters/shot-failover.png)

Le client a gardé la même URL pendant tout le test et n'a aucune logique de relance. La première réponse de `mesh-b` arrive pourtant 2 secondes après la mise à zéro du déploiement, aucune des 105 requêtes de la sonde n'échoue, et au retour de v1 le trafic lui revient dès l'appel suivant.

Les métriques donnent un décompte plus strict que la sonde. Sur les 20 minutes qui couvrent les deux arrêts de v1, le générateur de charge a envoyé environ 1 170 requêtes et a reçu deux réponses HTTP 503. Le taux d'erreur habituel de cette application d'exemple est plus faible : 11 erreurs sur 29 000 requêtes pendant la nuit précédente. Les deux arrêts de v1 ont probablement coûté une ou deux requêtes déjà en cours au moment où le pod s'est arrêté. Une règle de relance dans un `VirtualService` les masquerait, et aucune n'est définie ici.

Un node en panne ou un processus bloqué est plus difficile à traiter qu'une mise à zéro du déploiement, où Kubernetes retire le pod proprement et prévient Istio aussitôt. La détection dépend alors des réglages de `outlierDetection`.

### Répartir par poids

Un déploiement progressif envoie une petite part du trafic vers une nouvelle version. Ici, la nouvelle version s'exécute dans l'autre cluster, et la règle est la même.

```yaml
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: helloworld
  namespace: sample
spec:
  hosts:
  - helloworld.sample.svc.cluster.local
  http:
  - route:
    - destination:
        host: helloworld.sample.svc.cluster.local
        subset: v1
      weight: 90
    - destination:
        host: helloworld.sample.svc.cluster.local
        subset: v2
      weight: 10
```

Les sous-ensembles `v1` et `v2` sont définis dans une `DestinationRule` à partir du label de pod `version`. Cette `DestinationRule` porte le même nom que la règle de localité et la remplace, si bien que la préférence pour le cluster local prend fin quand la répartition commence.

![Capture de terminal : répartition 90/10, 33 réponses de v1 et 6 de v2](/images/what-istio-does-two-vks-clusters/shot-traffic-split.png)

Sur quarante appels, un a expiré sur l'API du cluster avant d'envoyer sa requête. Parmi les 39 réponses, trente-trois proviennent de v1, ce qui est proche de la cible 90/10 pour un échantillon aussi petit. Modifier les deux poids déplace le trafic sans rien redéployer.

## Rôle 2 : la sécurité

### Chiffrement et identité par défaut

Le mesh fonctionne en TLS mutuel strict, et un sidecar refuse donc toute connexion qui ne présente pas un certificat signé sous la racine du mesh. Une seule valeur de l'add-on, `enableStrictMTLS`, active ce mode en créant un objet `PeerAuthentication` dans le namespace `istio-system`. Sans cette valeur, les sidecars utilisent quand même le TLS mutuel entre eux, mais acceptent aussi les connexions en clair venant de pods extérieurs au mesh.

Chaque certificat porte un nom de la forme `spiffe://cluster.local/ns/<namespace>/sa/<service account>`, qui est l'identité du workload et reste le même quels que soient l'adresse IP du pod, son node ou son cluster. Prometheus affiche le nom complet, et une `AuthorizationPolicy` le désigne sans le préfixe `spiffe://`.

Le sidecar qui reçoit la requête enregistre le chiffrement et l'identité de l'appelant pour chaque requête. Ce tableau provient du Prometheus de `mesh-b` :

![Tableau Prometheus de mesh-b : requêtes des deux clusters en TLS mutuel avec l'identité appelante](/images/what-istio-does-two-vks-clusters/shot-mtls-identity.png)

> **En production.** Une place de marché en ligne avait besoin du TLS mutuel entre tous ses microservices à cause du RGPD, et a jugé que l'ajouter service par service représenterait un travail important. Avec Istio, les proxies s'en chargent pour environ 400 microservices qui traitent plus de 30 000 requêtes par seconde.

### Règles d'accès par identité

Cette politique autorise uniquement les workloads du namespace `sample` à appeler `helloworld` :

```yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: helloworld-callers
  namespace: sample
spec:
  selector:
    matchLabels:
      app: helloworld
  action: ALLOW
  rules:
  - from:
    - source:
        principals:
        - cluster.local/ns/sample/sa/default
```

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.fr.svg" alt="Le sidecar de helloworld autorise l'appelant de sample et refuse celui d'outsider" loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.fr.dark.svg" alt="Le sidecar de helloworld autorise l'appelant de sample et refuse celui d'outsider" loading="lazy">
</figure>

Le test ajoute un second pod `curl` dans un namespace nommé `outsider`, lui aussi dans `mesh-a` et avec un sidecar. C'est un membre du mesh avec un certificat valide, et seul le nom inscrit dans ce certificat diffère.

![Capture de terminal : HTTP 403 pour les appels d'outsider, HTTP 200 pour sample](/images/what-istio-does-two-vks-clusters/shot-authorization.png)

La réponse 403 n'indique pas quelle copie a refusé l'appel, mais le Prometheus de `mesh-b` l'enregistre :

![Tableau Prometheus de mesh-b : l'identité outsider venue de mesh-a reçoit le code 403](/images/what-istio-does-two-vks-clusters/shot-denied-by-identity.png)

L'adresse IP source n'aurait servi à rien pour cette décision, car la requête provient du load balancer quand elle atteint `mesh-b`. C'est d'après son nom que le sidecar de `helloworld-v2` dans `mesh-b` a refusé un appelant situé dans `mesh-a`, et le Prometheus de `mesh-a` montre les mêmes refus au niveau de `helloworld-v1`.

> **En production.** Un distributeur qui exploite plusieurs clusters a remplacé ses network policies propres à chaque cluster par des règles d'autorisation fondées sur l'identité des workloads. Il contrôle aussi l'accès aux API tierces avec une egress gateway, que ce lab ne montre pas.

## Rôle 3 : l'observabilité

Chaque sidecar compte et chronomètre les requêtes qu'il traite et expose ces valeurs sur un port de métriques. Prometheus les collecte comme n'importe quelle autre cible :

![Page des cibles Prometheus de mesh-a : 14 cibles sur 14 actives](/images/what-istio-does-two-vks-clusters/shot-targets.png)

Sur VKS, VCF Operations installe déjà l'add-on Prometheus de Broadcom dans chaque cluster, avec seulement les exporters activés. Activer le serveur Prometheus pour les deux clusters du mesh a demandé de modifier quelques valeurs, et la configuration de collecte par défaut prend en compte les sidecars sans aucun réglage propre à Istio.

Tous les graphiques et tableaux de cet article proviennent de deux métriques, `istio_requests_total` et `istio_request_duration_milliseconds`. Leurs labels comprennent le workload source et le workload de destination, le cluster de chaque côté, le code de réponse, l'identité de l'appelant et l'usage ou non du TLS mutuel.

La latence est mesurée aux deux extrémités, ce qui montre ce qu'ajoute le saut entre clusters :

![Graphique Prometheus de mesh-a : durée médiane des requêtes, entre 190 et 240 ms](/images/what-istio-does-two-vks-clusters/shot-latency.png)

La médiane est d'environ 210 ms pour la v1 locale comme pour la v2 distante, et la mesure côté serveur de v1 suit la même courbe. Ce temps est passé dans l'application d'exemple, et le passage par la gateway de l'autre cluster reste à quelques millisecondes de l'appel local.

Pendant le test de failover, tant que `helloworld-v2` servait seule les deux clusters, sa médiane est montée à environ 300 ms, la limite venant de l'application d'exemple elle-même.

## Ce que cela coûte

| Coût | Mesuré |
|---|---|
| Un sidecar dans chaque pod | Environ 40 MiB de mémoire et 15 à 20 millicores chacun, à une requête par seconde |
| Un control plane par cluster | `istiod` utilise environ 75 MiB et 13 millicores avec une poignée de workloads |
| Une couche de plus à diagnostiquer | Un appel refusé peut désormais venir d'un firewall, d'une network policy ou du mesh |
| Des certificats à gérer | Une CA racine et une CA intermédiaire par cluster, créées avant l'installation |

Antrea applique toujours les network policies Kubernetes sur les adresses des pods, et le firewall VPC de NSX filtre toujours ce qui entre dans le cluster et ce qui en sort.

## Ce que Broadcom prend en charge

L'add-on Istio fait partie de VKS et bénéficie du support, avec un périmètre plus étroit que celui d'Istio upstream :

- Dans un seul cluster, le mode sidecar et le mode ambient sont tous deux disponibles.
- Entre clusters, seul le mode sidecar est pris en charge, avec les clusters sur des réseaux différents et une CA racine commune.
- Seul un ensemble fixe de valeurs peut être modifié. Il n'y a ni IstioOperator ni surcharge Helm.
- L'add-on installe `istiod` avec ses noms de mesh, de cluster et de réseau. La CA commune, les gateways east-west et les secrets distants qui servent à la découverte sont des étapes upstream réalisées à la main.

## État actuel

Le mesh fonctionne sur deux clusters dans un seul workload domain. La même conception s'applique à deux workload domains, chacun avec son propre vCenter, son NSX Manager et son Supervisor : seules les adresses de load balancer, celles des gateways et celles des API Kubernetes, doivent être routées entre eux. Le passage à cette organisation est la prochaine étape pour ce lab.

## Sources

- [Istio architecture](https://istio.io/latest/docs/ops/deployment/architecture/)
- [Études de cas Istio](https://istio.io/latest/about/case-studies/), source des exemples de production
- [Install multi-primary on different networks](https://istio.io/latest/docs/setup/install/multicluster/multi-primary_multi-network/)
- [DestinationRule reference](https://istio.io/latest/docs/reference/config/networking/destination-rule/)
- [AuthorizationPolicy reference](https://istio.io/latest/docs/reference/config/security/authorization-policy/)
- [Istio standard metrics](https://istio.io/latest/docs/reference/config/metrics/)
- [Configure Istio multi-clusters on VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-0/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/installing-standard-packages-on-tkg-cluster-using-tkr-for-vsphere-8-x/installaing-and-using-istio/using-istio/configure-istio-multi-clusters.html)
- [Istio Package Reference for VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vsphere-supervisor-services-and-standalone-components/latest/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/standard-package-reference/istio-package-reference.html)
- [VKS Add-ons release notes 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vks-addons-release-notes.html)
