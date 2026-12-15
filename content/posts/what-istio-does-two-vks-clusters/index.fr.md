---
title: "Ce que fait réellement Istio, montré sur deux clusters VKS"
date: 2026-12-14
description: "Deux clusters vSphere Kubernetes Service dans VCF 9.1 forment un seul mesh avec l'add-on Istio de Broadcom. Quatorze schémas expliquent le proxy, le sidecar, les modes d'Istio, le lab, le chemin d'une requête, le failover et le contrôle d'accès. Des captures d'écran du lab montrent le trafic gardé en local puis basculé vers l'autre cluster, une répartition 90/10, le TLS mutuel avec une règle d'accès fondée sur l'identité, et des métriques dans Prometheus sans modification de l'application."
summary: "Istio place un proxy à côté de chaque pod et les programme tous depuis un seul control plane. Sur deux clusters VKS d'un lab VCF 9.1, les proxies contrôlent le trafic entre clusters, chiffrent chaque appel, appliquent des règles d'accès fondées sur l'identité du workload et remontent des métriques pour chaque requête, sans modification de l'application."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "Multi-cluster", "Notes"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/what-istio-does-two-vks-clusters/share.jpg"]
params:
  seoDescription: "Ce que fait Istio, montré sur deux clusters VKS dans VCF 9.1 : failover entre clusters, répartition du trafic, TLS mutuel, accès par identité et métriques."
---

Une application découpée en nombreux services fait sans cesse des appels entre eux, et chaque appel a besoin des mêmes choses. Il faut trouver une copie saine de la cible, relancer ou aller ailleurs quand cette copie tombe, chiffrer la connexion, vérifier qui appelle et mesurer la durée de l'appel. Sans couche commune pour cela, chaque équipe l'intègre dans son propre code, avec une bibliothèque différente pour chaque langage, et les règles finissent dispersées dans tous les services, sans endroit unique pour les modifier. Kubernetes seul ne couvre pas ce besoin. Un Service répartit les connexions sur les pods, mais il ne les chiffre pas, ne sait pas quel workload appelle et s'arrête à la limite de son cluster.

Istio est un service mesh open source qui fait ce travail en dehors de l'application. Dans le mode sidecar utilisé ici, il ajoute un proxy à chaque workload, et chaque appel qui entre dans le workload ou qui en sort passe par ce proxy. Un seul control plane, `istiod`, programme tous les proxies à partir de règles écrites sous forme de custom resources Kubernetes. L'application continue à faire de simples appels HTTP, et les proxies se chargent du routage, du failover, du chiffrement, du contrôle d'identité et des métriques.

Ici, deux clusters vSphere Kubernetes Service (VKS) dans VCF 9.1 sont réunis en un seul mesh Istio avec l'add-on Istio proposé par VKS.

La construction du lab est disponible ici : [Construire un mesh Istio sur deux clusters VKS, étape par étape](/fr/posts/istio-mesh-vks-build-step-by-step/), avec chaque commande et chaque manifeste, des clusters jusqu'à la vue dans VCF Operations.

## La réponse courte

| Rôle | Ce que fait Istio | Ce que montre le lab |
|---|---|---|
| Trafic | Décide où va chaque requête : quelle version, quel cluster, et que faire quand une cible tombe | Les appels restent dans le cluster local, passent à l'autre cluster en 2 secondes quand la copie locale s'arrête, et se répartissent à 90/10 sur demande |
| Sécurité | Chiffre chaque appel entre pods et donne à chaque workload une identité que les règles peuvent nommer | Chaque requête arrive en TLS mutuel. Un appelant d'un autre namespace est refusé avec un HTTP 403 par les deux clusters |
| Observabilité | Compte et chronomètre chaque requête aux deux extrémités | Des graphiques Prometheus par cluster, par version et par code de réponse, sans modification de l'application |

L'application d'exemple est un petit serveur web qui répond « Hello » suivi de sa version. Elle n'a pas été modifiée pour ces tests et ne contient ni code TLS, ni logique de relance, ni bibliothèque de métriques.

## L'idée : un proxy à côté de chaque application

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.fr.svg" alt="L&#x27;idée d&#x27;un service mesh, en deux panneaux. Sans mesh, une application en appelle une autre en HTTP en clair : pas de chiffrement, pas d&#x27;identité de l&#x27;appelant, pas de métriques communes. Avec Istio, chaque application a un proxy à côté d&#x27;elle. L&#x27;application parle à son proxy en HTTP en clair, les deux proxies se parlent en TLS mutuel, et istiod, le control plane, envoie les règles et les certificats aux deux proxies. Le trafic entre les proxies est chiffré, identifié et mesuré. Les traits ambre sont du HTTP en clair et les traits turquoise du TLS mutuel." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.fr.dark.svg" alt="L&#x27;idée d&#x27;un service mesh, en deux panneaux. Sans mesh, une application en appelle une autre en HTTP en clair : pas de chiffrement, pas d&#x27;identité de l&#x27;appelant, pas de métriques communes. Avec Istio, chaque application a un proxy à côté d&#x27;elle. L&#x27;application parle à son proxy en HTTP en clair, les deux proxies se parlent en TLS mutuel, et istiod, le control plane, envoie les règles et les certificats aux deux proxies. Le trafic entre les proxies est chiffré, identifié et mesuré. Les traits ambre sont du HTTP en clair et les traits turquoise du TLS mutuel." loading="lazy">
</figure>

Sans mesh, chaque application doit elle-même chiffrer, relancer, vérifier qui appelle et publier des métriques. La plupart n'en font qu'une partie, chacune à sa façon.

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
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.fr.svg" alt="L&#x27;intérieur d&#x27;un pod. Le pod contient deux conteneurs qui partagent le même espace de noms réseau : le sidecar Envoy et l&#x27;application. Le trafic entrant arrive en TLS mutuel, atteint d&#x27;abord Envoy, puis est remis à l&#x27;application en HTTP en clair sur localhost. Le trafic sortant quitte l&#x27;application en HTTP en clair sur localhost, atteint Envoy, puis sort du pod en TLS mutuel. Envoy vérifie l&#x27;appelant, applique les règles, compte et chronomètre les requêtes, et chiffre ce qui sort. L&#x27;application ne parle que du HTTP en clair, s&#x27;adresse à localhost et n&#x27;est pas modifiée. Trois faits en dessous : le sidecar est ajouté automatiquement quand le namespace porte le label istio-injection=enabled ; il est invisible pour l&#x27;application, car le plugin Istio CNI redirige le trafic du pod vers Envoy ; et il a sa propre identité, un certificat délivré par istiod et renouvelé automatiquement." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-02-sidecar.fr.dark.svg" alt="L&#x27;intérieur d&#x27;un pod. Le pod contient deux conteneurs qui partagent le même espace de noms réseau : le sidecar Envoy et l&#x27;application. Le trafic entrant arrive en TLS mutuel, atteint d&#x27;abord Envoy, puis est remis à l&#x27;application en HTTP en clair sur localhost. Le trafic sortant quitte l&#x27;application en HTTP en clair sur localhost, atteint Envoy, puis sort du pod en TLS mutuel. Envoy vérifie l&#x27;appelant, applique les règles, compte et chronomètre les requêtes, et chiffre ce qui sort. L&#x27;application ne parle que du HTTP en clair, s&#x27;adresse à localhost et n&#x27;est pas modifiée. Trois faits en dessous : le sidecar est ajouté automatiquement quand le namespace porte le label istio-injection=enabled ; il est invisible pour l&#x27;application, car le plugin Istio CNI redirige le trafic du pod vers Envoy ; et il a sa propre identité, un certificat délivré par istiod et renouvelé automatiquement." loading="lazy">
</figure>

Le proxy est Envoy. Il s'exécute comme un second conteneur dans le même pod que l'application, et ce conteneur est le *sidecar*.

Istio l'ajoute automatiquement. Dès qu'un namespace porte le label `istio-injection=enabled`, chaque pod créé dans ce namespace reçoit le conteneur Envoy. C'est ce qu'on appelle l'injection, et le manifeste de déploiement de l'application n'est pas modifié.

L'application ne peut pas contourner le sidecar. Les deux conteneurs partagent le réseau du pod, et le plugin Istio CNI pose des règles de redirection au démarrage du pod. Chaque connexion qui entre dans le pod ou qui en sort arrive alors d'abord sur Envoy. L'application n'en sait rien et appelle toujours une URL en clair, `http://helloworld:5000` dans ces tests.

Le sidecar a aussi sa propre identité : un certificat délivré par `istiod` pour son workload. Le nom inscrit dans ce certificat est ce que l'autre extrémité vérifie.

Un pod avec sidecar affiche deux conteneurs : `kubectl get pods` indique `2/2` pour chaque pod de `sample`, le namespace de l'application de test.

## Les modes d'Istio

### Data plane : sidecar ou ambient

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.fr.svg" alt="Deux façons d&#x27;exécuter le data plane, dessinées sur le node 10.17.17.67 avec les pods 100.96.1.9 et 100.96.1.13. Mode sidecar : chaque pod contient une application et son propre proxy Envoy, sur l&#x27;IP du pod, avec le port 15001 côté appelant et 15006 côté destination, et les deux proxies Envoy se parlent en TLS mutuel. Un Envoy par pod, la couche 4 et la couche 7 dans le même proxy, utilisé dans ce lab. Mode ambient : les pods ne contiennent que l&#x27;application. Un proxy nommé ztunnel s&#x27;exécute une fois par node, dans son propre pod avec sa propre adresse, émet comme le pod applicatif sur le port 15008 et traite la couche 4, c&#x27;est-à-dire le TLS mutuel et l&#x27;identité. Un proxy waypoint optionnel, lui aussi dans son propre pod, traite la couche 7, c&#x27;est-à-dire les règles HTTP, quand elles sont nécessaires. Pas de sidecar et pas de redémarrage des pods." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.fr.dark.svg" alt="Deux façons d&#x27;exécuter le data plane, dessinées sur le node 10.17.17.67 avec les pods 100.96.1.9 et 100.96.1.13. Mode sidecar : chaque pod contient une application et son propre proxy Envoy, sur l&#x27;IP du pod, avec le port 15001 côté appelant et 15006 côté destination, et les deux proxies Envoy se parlent en TLS mutuel. Un Envoy par pod, la couche 4 et la couche 7 dans le même proxy, utilisé dans ce lab. Mode ambient : les pods ne contiennent que l&#x27;application. Un proxy nommé ztunnel s&#x27;exécute une fois par node, dans son propre pod avec sa propre adresse, émet comme le pod applicatif sur le port 15008 et traite la couche 4, c&#x27;est-à-dire le TLS mutuel et l&#x27;identité. Un proxy waypoint optionnel, lui aussi dans son propre pod, traite la couche 7, c&#x27;est-à-dire les règles HTTP, quand elles sont nécessaires. Pas de sidecar et pas de redémarrage des pods." loading="lazy">
</figure>

Le sidecar est l'une des deux façons d'exécuter le data plane. Dans l'autre, le mode ambient, les pods ne contiennent que l'application : un proxy nommé `ztunnel` s'exécute une fois par node, et un proxy waypoint optionnel s'ajoute quand des règles HTTP sont nécessaires.

| | Mode sidecar | Mode ambient |
|---|---|---|
| Où s'exécute le proxy | Dans chaque pod | Un `ztunnel` par node, plus un proxy waypoint optionnel |
| TLS mutuel et identité | Dans le sidecar | Dans `ztunnel` |
| Routage HTTP et règles HTTP | Dans le sidecar | Uniquement par un proxy waypoint |
| Pour ajouter un workload | Redémarrer ses pods | Poser un label sur le namespace, sans redémarrage |
| Coût | Un proxy par pod | Un proxy par node |

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.fr.svg" alt="Le chemin d&#x27;un paquet dans chaque mode, entre un pod du node 10.17.17.66 et helloworld, 100.96.1.13 port 5000, sur le node 10.17.17.67, les deux nodes de mesh-a, reliés par l&#x27;overlay Antrea en Geneve. Mode sidecar, en service dans ce lab : dans chaque pod, l&#x27;application et Envoy sont deux conteneurs qui partagent l&#x27;adresse IP du pod. Envoy prend le trafic sortant sur le port 15001 dans le pod appelant et le trafic entrant sur le port 15006 dans le pod helloworld. Mode ambient, dessiné avec les mêmes adresses et non exécuté dans ce lab : les pods ne contiennent que l&#x27;application, et ztunnel est un pod à part sur chaque node, avec sa propre adresse. Le ztunnel du node appelant émet avec l&#x27;adresse du pod applicatif, et le ztunnel du node de destination reçoit en tant que 100.96.1.13 sur le port 15008, puis remet le trafic à helloworld sur le port 5000. Un proxy waypoint optionnel applique les règles HTTP. Sous chaque mode, les couches d&#x27;un paquet entre les nodes : en mode sidecar, un en-tête Geneve de 10.17.17.66 à 10.17.17.67, une connexion TCP du pod vers 100.96.1.13 sur le port 5000, le TLS mutuel, puis la requête HTTP ; en mode ambient, le même en-tête Geneve, une connexion TCP du pod vers 100.96.1.13 sur le port 15008, le TLS mutuel, HTTP/2 CONNECT, puis les octets de l&#x27;application. Un firewall ou une network policy entre pods voit le port 5000, celui de l&#x27;application, en mode sidecar et seulement le port 15008 en mode ambient." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-11-mode-packet-path.fr.dark.svg" alt="Le chemin d&#x27;un paquet dans chaque mode, entre un pod du node 10.17.17.66 et helloworld, 100.96.1.13 port 5000, sur le node 10.17.17.67, les deux nodes de mesh-a, reliés par l&#x27;overlay Antrea en Geneve. Mode sidecar, en service dans ce lab : dans chaque pod, l&#x27;application et Envoy sont deux conteneurs qui partagent l&#x27;adresse IP du pod. Envoy prend le trafic sortant sur le port 15001 dans le pod appelant et le trafic entrant sur le port 15006 dans le pod helloworld. Mode ambient, dessiné avec les mêmes adresses et non exécuté dans ce lab : les pods ne contiennent que l&#x27;application, et ztunnel est un pod à part sur chaque node, avec sa propre adresse. Le ztunnel du node appelant émet avec l&#x27;adresse du pod applicatif, et le ztunnel du node de destination reçoit en tant que 100.96.1.13 sur le port 15008, puis remet le trafic à helloworld sur le port 5000. Un proxy waypoint optionnel applique les règles HTTP. Sous chaque mode, les couches d&#x27;un paquet entre les nodes : en mode sidecar, un en-tête Geneve de 10.17.17.66 à 10.17.17.67, une connexion TCP du pod vers 100.96.1.13 sur le port 5000, le TLS mutuel, puis la requête HTTP ; en mode ambient, le même en-tête Geneve, une connexion TCP du pod vers 100.96.1.13 sur le port 15008, le TLS mutuel, HTTP/2 CONNECT, puis les octets de l&#x27;application. Un firewall ou une network policy entre pods voit le port 5000, celui de l&#x27;application, en mode sidecar et seulement le port 15008 en mode ambient." loading="lazy">
</figure>

En mode sidecar, l'application et Envoy sont deux conteneurs d'un même pod et partagent l'adresse du pod. Des règles dans le namespace réseau du pod redirigent chaque connexion sortante vers Envoy sur le port 15001 et chaque connexion entrante vers le port 15006. L'Envoy appelant ouvre le TLS mutuel directement vers l'adresse du pod de destination, sur le port de l'application.

En mode ambient, `ztunnel` est un pod à part sur chaque node, avec sa propre adresse. Le plugin Istio CNI redirige le trafic de chaque pod applicatif vers le `ztunnel` de son node, qui écoute dans le namespace réseau de ce pod et émet et reçoit donc avec l'adresse du pod applicatif. Les deux proxies `ztunnel` transportent le trafic dans un tunnel nommé HBONE, c'est-à-dire du HTTP/2 CONNECT sur TLS mutuel, toujours sur le port 15008. Quand des règles HTTP s'appliquent, `ztunnel` fait d'abord passer le trafic par le proxy waypoint.

Entre deux nodes, le trafic des deux modes circule dans l'overlay d'Antrea, le plugin réseau du cluster. Un en-tête Geneve entre les nodes enveloppe la connexion TCP entre les deux adresses de pods, qui transporte le TLS mutuel autour des données de l'application.

Le lab utilise le mode sidecar, parce que c'est le seul mode que Broadcom prend en charge entre clusters.

### Clusters : un seul, primary-remote ou multi-primary

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.fr.svg" alt="Un mesh sur un ou plusieurs clusters. Où s&#x27;exécute le control plane : avec un seul cluster, un istiod sert un cluster. En primary-remote, un seul istiod, dans le cluster primaire, programme les proxies des deux clusters, et le cluster distant n&#x27;a pas d&#x27;istiod. En multi-primary, utilisé dans ce lab, chaque cluster a son propre istiod et chacun lit l&#x27;autre. Comment les pods se joignent : sur le même réseau, les adresses IP des pods sont routables entre clusters et les sidecars s&#x27;appellent directement. Sur des réseaux différents, cas de ce lab, les adresses IP des pods sont privées et le trafic passe par une gateway east-west." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.fr.dark.svg" alt="Un mesh sur un ou plusieurs clusters. Où s&#x27;exécute le control plane : avec un seul cluster, un istiod sert un cluster. En primary-remote, un seul istiod, dans le cluster primaire, programme les proxies des deux clusters, et le cluster distant n&#x27;a pas d&#x27;istiod. En multi-primary, utilisé dans ce lab, chaque cluster a son propre istiod et chacun lit l&#x27;autre. Comment les pods se joignent : sur le même réseau, les adresses IP des pods sont routables entre clusters et les sidecars s&#x27;appellent directement. Sur des réseaux différents, cas de ce lab, les adresses IP des pods sont privées et le trafic passe par une gateway east-west." loading="lazy">
</figure>

`istiod` est le control plane d'Istio, un déploiement par cluster qui en possède un. Il ne transporte aucun trafic : il surveille l'API Kubernetes, envoie à chaque proxy sa configuration et délivre les certificats que les proxies utilisent pour le TLS mutuel.

Un mesh sur plusieurs clusters se définit par l'endroit où s'exécute `istiod` et selon que les pods peuvent ou non se joindre.

En *primary-remote*, un cluster héberge `istiod` et programme les proxies de l'autre. En *multi-primary*, chaque cluster a son propre `istiod`, et chacun lit l'API Kubernetes de l'autre cluster pour connaître ses services. Le lab est en multi-primary, donc aucun des deux clusters ne dépend du control plane de l'autre.

Sur le *même réseau*, les adresses des pods sont routables entre clusters et un sidecar appelle directement le pod distant. Sur des *réseaux différents*, elles ne sont pas routables, et le trafic entre dans l'autre cluster par une *gateway east-west*. Les clusters VKS gardent leurs réseaux de pods privés, le lab est donc sur des réseaux différents.

Sur des réseaux différents, un appel vers l'autre cluster va vers l'adresse de load balancer de sa gateway east-west, en mode sidecar comme en mode ambient.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.fr.svg" alt="Entre deux clusters en mode sidecar, tel qu&#x27;il tourne dans ce lab. Trois zones de gauche à droite : mesh-a sur le node 10.17.17.67, le VPC NSX, transporté en Geneve entre les hôtes ESXi, et mesh-b sur le réseau de pods Antrea 100.96.0.0/11. Le chemin : curl et son sidecar dans un seul pod, 100.96.1.9, la gateway du VPC en 10.17.17.65, le load balancer NSX en 10.200.200.34 port 15443, le node worker en 10.17.17.35 port 31628, le pod de la gateway east-west en 100.96.1.7 port 15443, qui route sur le nom, et helloworld et son sidecar dans un seul pod, 100.96.1.8, qui termine le TLS. Un tube suit tout le chemin : une seule session TLS mutuel de sidecar à sidecar. Sur le réseau entre les clusters : un en-tête Geneve d&#x27;hôte à hôte, une connexion TCP vers 10.200.200.34 port 15443, le TLS mutuel avec le nom de serveur helloworld.sample, puis la requête HTTP. Quatre étapes : le sidecar de curl choisit helloworld dans mesh-b et ouvre le TLS mutuel vers 10.200.200.34 port 15443 ; la gateway du VPC route vers le load balancer NSX, qui transmet au node worker sur le node port 31628 ; la gateway east-west ne lit que le nom de serveur et passe le flux chiffré au pod helloworld ; le sidecar de helloworld termine le TLS, vérifie l&#x27;appelant et remet du HTTP en clair à l&#x27;application. Un firewall entre les clusters doit autoriser TCP 15443 vers l&#x27;adresse de la gateway." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-12-cross-cluster-sidecar.fr.dark.svg" alt="Entre deux clusters en mode sidecar, tel qu&#x27;il tourne dans ce lab. Trois zones de gauche à droite : mesh-a sur le node 10.17.17.67, le VPC NSX, transporté en Geneve entre les hôtes ESXi, et mesh-b sur le réseau de pods Antrea 100.96.0.0/11. Le chemin : curl et son sidecar dans un seul pod, 100.96.1.9, la gateway du VPC en 10.17.17.65, le load balancer NSX en 10.200.200.34 port 15443, le node worker en 10.17.17.35 port 31628, le pod de la gateway east-west en 100.96.1.7 port 15443, qui route sur le nom, et helloworld et son sidecar dans un seul pod, 100.96.1.8, qui termine le TLS. Un tube suit tout le chemin : une seule session TLS mutuel de sidecar à sidecar. Sur le réseau entre les clusters : un en-tête Geneve d&#x27;hôte à hôte, une connexion TCP vers 10.200.200.34 port 15443, le TLS mutuel avec le nom de serveur helloworld.sample, puis la requête HTTP. Quatre étapes : le sidecar de curl choisit helloworld dans mesh-b et ouvre le TLS mutuel vers 10.200.200.34 port 15443 ; la gateway du VPC route vers le load balancer NSX, qui transmet au node worker sur le node port 31628 ; la gateway east-west ne lit que le nom de serveur et passe le flux chiffré au pod helloworld ; le sidecar de helloworld termine le TLS, vérifie l&#x27;appelant et remet du HTTP en clair à l&#x27;application. Un firewall entre les clusters doit autoriser TCP 15443 vers l&#x27;adresse de la gateway." loading="lazy">
</figure>

En mode sidecar, le sidecar appelant ouvre une seule session TLS mutuel vers le port 15443 de l'adresse de la gateway. La gateway transmet le flux chiffré à un pod, et la session se termine dans le sidecar de destination.

Cette connexion traverse deux overlays. Du node de l'appelant au node de `mesh-b`, par la gateway du VPC et le load balancer NSX, elle circule sur les subnets du VPC, que NSX transporte en Geneve entre les hôtes ESXi. De ce node aux pods de la gateway et de `helloworld`, elle est sur le réseau de pods de `mesh-b`, l'overlay Antrea. Antrea n'encapsule en Geneve qu'entre nodes : ici, les pods de la gateway east-west et de `helloworld` s'exécutent sur le node worker que cible le load balancer (10.17.17.35), et ce saut reste donc sur le node. L'en-tête Geneve de NSX n'existe sur le réseau qu'entre des VM placées sur des hôtes ESXi différents.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.fr.svg" alt="Entre deux clusters en mode ambient, d&#x27;après la documentation Istio et non exécuté dans ce lab, dessiné avec les trois mêmes zones, les mêmes nodes et les mêmes pods. Le chemin : l&#x27;application, 100.96.1.9, sans sidecar, un ztunnel dans son propre pod, la gateway du VPC en 10.17.17.65, le load balancer NSX à l&#x27;adresse de la gateway sur le port 15008, le node worker 10.17.17.35 sur un node port, la gateway east-west, qui termine le tunnel extérieur, un second ztunnel dans son propre pod, et helloworld en 100.96.1.8 port 5000. Un tube HBONE extérieur en TLS mutuel va du premier ztunnel à la gateway east-west, et un tube HBONE intérieur, plus fin, continue jusqu&#x27;au second ztunnel. Sur le réseau entre les clusters : un en-tête Geneve d&#x27;hôte à hôte, une connexion TCP vers l&#x27;adresse de la gateway sur le port 15008, le tunnel HBONE extérieur en TLS mutuel, le tunnel HBONE intérieur en TLS mutuel, puis les octets de l&#x27;application. Quatre étapes : l&#x27;application émet du trafic en clair et le ztunnel de son node le prend en charge ; ce ztunnel ouvre le tunnel HBONE extérieur vers le port 15008 de l&#x27;adresse de la gateway, le tunnel intérieur dedans ; la gateway east-west termine le tunnel extérieur et envoie le tunnel intérieur au ztunnel du node de destination ; ce ztunnel termine le tunnel intérieur et remet du trafic en clair à helloworld sur le port 5000. Un firewall entre les clusters doit autoriser TCP 15008 vers l&#x27;adresse de la gateway." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-13-cross-cluster-ambient.fr.dark.svg" alt="Entre deux clusters en mode ambient, d&#x27;après la documentation Istio et non exécuté dans ce lab, dessiné avec les trois mêmes zones, les mêmes nodes et les mêmes pods. Le chemin : l&#x27;application, 100.96.1.9, sans sidecar, un ztunnel dans son propre pod, la gateway du VPC en 10.17.17.65, le load balancer NSX à l&#x27;adresse de la gateway sur le port 15008, le node worker 10.17.17.35 sur un node port, la gateway east-west, qui termine le tunnel extérieur, un second ztunnel dans son propre pod, et helloworld en 100.96.1.8 port 5000. Un tube HBONE extérieur en TLS mutuel va du premier ztunnel à la gateway east-west, et un tube HBONE intérieur, plus fin, continue jusqu&#x27;au second ztunnel. Sur le réseau entre les clusters : un en-tête Geneve d&#x27;hôte à hôte, une connexion TCP vers l&#x27;adresse de la gateway sur le port 15008, le tunnel HBONE extérieur en TLS mutuel, le tunnel HBONE intérieur en TLS mutuel, puis les octets de l&#x27;application. Quatre étapes : l&#x27;application émet du trafic en clair et le ztunnel de son node le prend en charge ; ce ztunnel ouvre le tunnel HBONE extérieur vers le port 15008 de l&#x27;adresse de la gateway, le tunnel intérieur dedans ; la gateway east-west termine le tunnel extérieur et envoie le tunnel intérieur au ztunnel du node de destination ; ce ztunnel termine le tunnel intérieur et remet du trafic en clair à helloworld sur le port 5000. Un firewall entre les clusters doit autoriser TCP 15008 vers l&#x27;adresse de la gateway." loading="lazy">
</figure>

Le mode ambient n'est pas exécuté dans ce lab. La documentation Istio décrit pour lui deux tunnels HBONE : le `ztunnel` du node appelant ouvre le tunnel extérieur vers le port 15008 de la gateway, la gateway le termine, et le tunnel intérieur continue jusqu'au `ztunnel` du node de destination.

### TLS mutuel : permissif ou strict

Un objet `PeerAuthentication` définit ce qu'un sidecar accepte. En mode `PERMISSIVE`, la valeur par défaut d'Istio upstream, il accepte le TLS mutuel et le trafic en clair, ce qui aide pendant une migration. En mode `STRICT`, il refuse le trafic en clair. `DISABLE` désactive le TLS mutuel pour un workload. Le lab fonctionne en `STRICT`.

## Le lab

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.svg" alt="Le mesh du lab. Deux clusters VKS, mesh-a sur network-a et mesh-b sur network-b. Chacun contient un istiod avec sa propre CA intermédiaire, un pod helloworld avec un sidecar, v1 dans mesh-a avec l&#x27;adresse de pod 100.96.1.13 et v2 dans mesh-b avec 100.96.1.8, et une gateway east-west sur une VIP de load balancer, 10.200.200.33 et 10.200.200.34. Trois liens numérotés relient les clusters. Un : une CA racine du lab signe la CA intermédiaire de chaque istiod. Deux : la découverte, chaque istiod lit l&#x27;API de l&#x27;autre cluster sur le port 6443. Trois : le trafic applicatif en TLS mutuel sur le port 15443 entre les gateways. Une note en bas : il n&#x27;y a aucune route entre les réseaux de pods, car les deux clusters utilisent la même plage privée : curl vaut 100.96.1.9 et la gateway 100.96.1.7 de chaque côté." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.dark.svg" alt="Le mesh du lab. Deux clusters VKS, mesh-a sur network-a et mesh-b sur network-b. Chacun contient un istiod avec sa propre CA intermédiaire, un pod helloworld avec un sidecar, v1 dans mesh-a avec l&#x27;adresse de pod 100.96.1.13 et v2 dans mesh-b avec 100.96.1.8, et une gateway east-west sur une VIP de load balancer, 10.200.200.33 et 10.200.200.34. Trois liens numérotés relient les clusters. Un : une CA racine du lab signe la CA intermédiaire de chaque istiod. Deux : la découverte, chaque istiod lit l&#x27;API de l&#x27;autre cluster sur le port 6443. Trois : le trafic applicatif en TLS mutuel sur le port 15443 entre les gateways. Une note en bas : il n&#x27;y a aucune route entre les réseaux de pods, car les deux clusters utilisent la même plage privée : curl vaut 100.96.1.9 et la gateway 100.96.1.7 de chaque côté." loading="lazy">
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

> **Étapes de construction.** [Construire un mesh Istio sur deux clusters VKS, étape par étape](/fr/posts/istio-mesh-vks-build-step-by-step/) donne les neuf étapes et tous les manifestes : les clusters, la CA racine commune, les valeurs de l'add-on, les gateways east-west, les secrets distants qui servent à la découverte, l'application de test et Prometheus.

## Une requête, cinq étapes

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.fr.svg" alt="Une requête de mesh-a vers mesh-b, en cinq étapes le long d&#x27;une seule ligne. Étape 1, dans mesh-a : l&#x27;application cliente appelle un nom, helloworld:5000, en HTTP en clair. Étape 2 : son sidecar choisit mesh-b et démarre le TLS mutuel. La connexion traverse le réseau routé vers l&#x27;adresse 10.200.200.34, port 15443. Étape 3, dans mesh-b : la gateway lit uniquement le nom du service. Étape 4 : le sidecar du serveur vérifie l&#x27;appelant. Étape 5 : l&#x27;application, helloworld v2, répond en HTTP en clair. Le chemin est ambre à l&#x27;intérieur des pods et turquoise entre les deux sidecars." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.fr.dark.svg" alt="Une requête de mesh-a vers mesh-b, en cinq étapes le long d&#x27;une seule ligne. Étape 1, dans mesh-a : l&#x27;application cliente appelle un nom, helloworld:5000, en HTTP en clair. Étape 2 : son sidecar choisit mesh-b et démarre le TLS mutuel. La connexion traverse le réseau routé vers l&#x27;adresse 10.200.200.34, port 15443. Étape 3, dans mesh-b : la gateway lit uniquement le nom du service. Étape 4 : le sidecar du serveur vérifie l&#x27;appelant. Étape 5 : l&#x27;application, helloworld v2, répond en HTTP en clair. Le chemin est ambre à l&#x27;intérieur des pods et turquoise entre les deux sidecars." loading="lazy">
</figure>

Une fois ces liens en place, un appel émis dans `mesh-a` peut recevoir sa réponse de `mesh-b` :

1. Le client appelle `http://helloworld:5000` en HTTP en clair. Il connaît un nom de Service et ne sait rien du second cluster.
2. Son sidecar détient deux cibles pour ce nom, poussées par `istiod` : le pod local et l'adresse de la gateway de `mesh-b`. Il en choisit une et ouvre une connexion en TLS mutuel.
3. La gateway east-west de `mesh-b` lit le nom du service dans la négociation TLS et transmet le flux chiffré. Elle ne peut pas lire la requête.
4. Le sidecar du serveur termine la session TLS mutuel, vérifie le certificat de l'appelant et applique les règles d'accès.
5. L'application reçoit du HTTP en clair sur localhost et répond.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.fr.svg" alt="Ce que chacun des cinq points de passage peut voir de la même requête. L&#x27;application cliente voit sa requête et un nom de Service, mais pas l&#x27;autre cluster. Le réseau et le firewall voient deux adresses et le port 15443, mais ni la requête ni l&#x27;appelant. La gateway voit le nom du service, mais ni la requête ni son contenu. Le sidecar du serveur voit qui appelle, la méthode et le chemin, ainsi que le code de réponse. L&#x27;application serveur voit la requête venue de localhost, sans TLS. Seuls les deux sidecars voient à la fois l&#x27;appelant et la requête, et c&#x27;est là que se trouvent les règles et les métriques." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-sees-what.fr.dark.svg" alt="Ce que chacun des cinq points de passage peut voir de la même requête. L&#x27;application cliente voit sa requête et un nom de Service, mais pas l&#x27;autre cluster. Le réseau et le firewall voient deux adresses et le port 15443, mais ni la requête ni l&#x27;appelant. La gateway voit le nom du service, mais ni la requête ni son contenu. Le sidecar du serveur voit qui appelle, la méthode et le chemin, ainsi que le code de réponse. L&#x27;application serveur voit la requête venue de localhost, sans TLS. Seuls les deux sidecars voient à la fois l&#x27;appelant et la requête, et c&#x27;est là que se trouvent les règles et les métriques." loading="lazy">
</figure>

Comme la vérification du certificat se fait entre les deux sidecars, l'identité de l'appelant est conservée pendant le trajet entre clusters.

## Répartition de charge : niveau 4, niveau 7 et Istio

L'étape 2 est une décision de répartition de charge, prise dans le sidecar appelant. Les load balancers placés devant un service font le même type de choix, au niveau 4 ou au niveau 7.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.fr.svg" alt="Un load balancer de niveau 4, de niveau 7, ou Istio, en trois lignes. Niveau 4, par connexion, le load balancer NSX dans ce lab : un client en 100.96.1.9 ouvre une connexion TCP vers le load balancer en 10.200.200.34 port 15443, qui la transmet au node worker 10.17.17.35 port 31628 et à un seul pod de destination pour toute la connexion. Il voit une adresse IP et un port, décide une fois à l&#x27;ouverture de la connexion, connaît l&#x27;appelant par son adresse IP, n&#x27;ajoute aucun chiffrement et forme un saut devant le service. Niveau 7, par requête, par exemple un ingress ou NSX Advanced Load Balancer, non utilisé dans ce lab : le TLS du client se termine au load balancer, qui lit chaque requête et l&#x27;envoie vers helloworld-v1 ou helloworld-v2 par une nouvelle connexion, en TLS ou en clair. Il voit chaque requête HTTP, décide par requête selon le chemin, le poids et la relance, connaît l&#x27;appelant par son IP ou par un certificat ou un jeton si configuré, laisse le trafic en clair dans le load balancer et forme un saut central vers lequel part le trafic. Istio, par requête, dans le sidecar de l&#x27;appelant : l&#x27;application cliente en 100.96.1.9 envoie du HTTP en clair dans le pod à son sidecar, qui choisit helloworld-v1 dans mesh-a en local ou helloworld-v2 dans mesh-b par la gateway east-west, en TLS mutuel de sidecar à sidecar. Il voit chaque requête HTTP, décide par requête avec partage, failover et relance, connaît l&#x27;appelant par une identité de workload vérifiée aux deux bouts, et se place aux deux bouts de chaque appel sans saut de plus. Dans ce lab, le load balancer NSX de niveau 4 donne son adresse à chaque gateway east-west, et Istio décide de ce qui la traverse." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-00-istio-or-load-balancer.fr.dark.svg" alt="Un load balancer de niveau 4, de niveau 7, ou Istio, en trois lignes. Niveau 4, par connexion, le load balancer NSX dans ce lab : un client en 100.96.1.9 ouvre une connexion TCP vers le load balancer en 10.200.200.34 port 15443, qui la transmet au node worker 10.17.17.35 port 31628 et à un seul pod de destination pour toute la connexion. Il voit une adresse IP et un port, décide une fois à l&#x27;ouverture de la connexion, connaît l&#x27;appelant par son adresse IP, n&#x27;ajoute aucun chiffrement et forme un saut devant le service. Niveau 7, par requête, par exemple un ingress ou NSX Advanced Load Balancer, non utilisé dans ce lab : le TLS du client se termine au load balancer, qui lit chaque requête et l&#x27;envoie vers helloworld-v1 ou helloworld-v2 par une nouvelle connexion, en TLS ou en clair. Il voit chaque requête HTTP, décide par requête selon le chemin, le poids et la relance, connaît l&#x27;appelant par son IP ou par un certificat ou un jeton si configuré, laisse le trafic en clair dans le load balancer et forme un saut central vers lequel part le trafic. Istio, par requête, dans le sidecar de l&#x27;appelant : l&#x27;application cliente en 100.96.1.9 envoie du HTTP en clair dans le pod à son sidecar, qui choisit helloworld-v1 dans mesh-a en local ou helloworld-v2 dans mesh-b par la gateway east-west, en TLS mutuel de sidecar à sidecar. Il voit chaque requête HTTP, décide par requête avec partage, failover et relance, connaît l&#x27;appelant par une identité de workload vérifiée aux deux bouts, et se place aux deux bouts de chaque appel sans saut de plus. Dans ce lab, le load balancer NSX de niveau 4 donne son adresse à chaque gateway east-west, et Istio décide de ce qui la traverse." loading="lazy">
</figure>

Un load balancer de niveau 4, comme ici le load balancer NSX devant chaque cluster, travaille sur les connexions vers une adresse : il choisit un node et un port une fois par connexion et transmet le flux TCP sans le lire. Un load balancer de niveau 7, comme un ingress controller ou NSX Advanced Load Balancer, lit chaque requête HTTP et peut router, partager et relancer par requête. Il reste un saut au milieu : il termine le TLS pour lire la requête, ouvre une deuxième connexion vers le backend, et connaît l'appelant par son adresse, ou par un certificat ou un jeton configuré pour cela. Istio prend les mêmes décisions par requête dans le sidecar de l'appelant lui-même, sans saut de plus. Le TLS mutuel va d'un sidecar à l'autre, et les deux bouts vérifient une identité de workload à chaque appel. Dans ce lab, le load balancer NSX de niveau 4 donne son adresse à chaque gateway east-west, et Istio décide de ce qui la traverse. L'ingress gateway d'Istio est elle-même un load balancer de niveau 7, pour le trafic qui entre dans le mesh.

### Qui répartit la charge dans Istio

`istiod` envoie à chaque sidecar la liste des endpoints de chaque service, et le sidecar appelant en choisit un pour chaque requête. Lu le 14 décembre, après la recréation du pod `helloworld-v1` avec une nouvelle adresse, le sidecar de `curl` dans `mesh-a` avait deux endpoints pour `helloworld:5000`, chacun de poids 1 : le pod local `100.96.1.13:5000` et la gateway de `mesh-b` `10.200.200.34:15443`. Sa méthode était `LEAST_REQUEST`, celle d'Istio par défaut, qui envoie chaque requête vers l'endpoint qui a le moins de requêtes en cours. Une `DestinationRule` change la méthode ou ajoute la localité et le failover, comme dans le rôle 1.

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.fr.svg" alt="Qui répartit la charge dans Istio, d&#x27;après le sidecar de curl dans mesh-a. istiod, qui surveille l&#x27;API des deux clusters, envoie une liste d&#x27;endpoints au sidecar de curl. La liste de helloworld:5000 contient deux endpoints, chacun de poids 1 : 100.96.1.13:5000, helloworld-v1 dans mesh-a, et 10.200.200.34:15443, la gateway east-west de mesh-b. La méthode est LEAST_REQUEST, celle d&#x27;Istio par défaut. L&#x27;application curl, 100.96.1.9, envoie du HTTP en clair à son sidecar. Décision 1 : le sidecar choisit local ou mesh-b pour chaque requête, et ouvre le TLS mutuel soit vers helloworld-v1 en 100.96.1.13:5000, soit vers le load balancer NSX, qui répartit les connexions entre les nodes, puis le node worker 10.17.17.35 port 31628 et la gateway east-west. Décision 2 : la gateway choisit le pod dans mesh-b, helloworld-v2 en 100.96.1.8:5000. Hors du chemin : la ClusterIP du Service et sa répartition par kube-proxy ou Antrea ; le sidecar se connecte directement à l&#x27;adresse du pod ou de la gateway." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-07-who-balances-the-load.fr.dark.svg" alt="Qui répartit la charge dans Istio, d&#x27;après le sidecar de curl dans mesh-a. istiod, qui surveille l&#x27;API des deux clusters, envoie une liste d&#x27;endpoints au sidecar de curl. La liste de helloworld:5000 contient deux endpoints, chacun de poids 1 : 100.96.1.13:5000, helloworld-v1 dans mesh-a, et 10.200.200.34:15443, la gateway east-west de mesh-b. La méthode est LEAST_REQUEST, celle d&#x27;Istio par défaut. L&#x27;application curl, 100.96.1.9, envoie du HTTP en clair à son sidecar. Décision 1 : le sidecar choisit local ou mesh-b pour chaque requête, et ouvre le TLS mutuel soit vers helloworld-v1 en 100.96.1.13:5000, soit vers le load balancer NSX, qui répartit les connexions entre les nodes, puis le node worker 10.17.17.35 port 31628 et la gateway east-west. Décision 2 : la gateway choisit le pod dans mesh-b, helloworld-v2 en 100.96.1.8:5000. Hors du chemin : la ClusterIP du Service et sa répartition par kube-proxy ou Antrea ; le sidecar se connecte directement à l&#x27;adresse du pod ou de la gateway." loading="lazy">
</figure>

Le sidecar se connecte directement à l'adresse du pod ou de la gateway : la ClusterIP du Service et sa répartition par kube-proxy ou Antrea sont hors du chemin. Un appel vers `mesh-b` passe par deux décisions. Le sidecar appelant choisit local ou `mesh-b`, puis l'Envoy de la gateway choisit le pod `helloworld` dans `mesh-b`, `100.96.1.8:5000`. Entre les deux, le load balancer NSX ne fait que répartir les connexions entre les nodes devant la gateway.

Sans règle appliquée, le sidecar traite les deux copies de `helloworld` comme un seul service et répartit les requêtes sur les deux. Dix appels depuis le pod `curl` de `mesh-a` renvoient un mélange de v1 et de v2 :

![Capture de terminal. Dix appels avec curl depuis le pod curl de mesh-a vers helloworld.sample:5000/hello. Les réponses alternent entre "Hello version: v1, instance: helloworld-v1" et "Hello version: v2, instance: helloworld-v2". Le même test depuis mesh-b renvoie aussi les deux versions. Dans mesh-a, la liste des endpoints Envoy pour le service montre le pod local 100.96.1.13:5000 et la gateway de mesh-b 10.200.200.34:15443. Dans mesh-b, elle montre le pod local 100.96.1.8:5000 et la gateway de mesh-a 10.200.200.33:15443.](/images/what-istio-does-two-vks-clusters/shot-cross-cluster-calls.png)

## Rôle 1 : le trafic

Les tests portent sur deux règles de trafic : garder les appels en local avec failover vers l'autre cluster, et répartir par poids. Le graphique provient du Prometheus de `mesh-a` et montre où sont allées les requêtes du pod `loadgen` de ce cluster, par cluster de destination et par version, sur 45 minutes.

![Graphique Prometheus de mesh-a, de 7:46 à 8:31 AM, heure de l'Est : débit de requêtes du pod loadgen, ventilé par cluster de destination et par version. Deux courbes comptent : mesh-a v1 et mesh-b v2. Jusqu'à 8:00, chacune porte environ 0,5 requête par seconde, une répartition égale. À 8:00, la règle de localité est appliquée : v1 monte à 1 requête par seconde et v2 tombe à zéro. Un premier arrêt bref de v1 vers 8:02 inverse les deux courbes pendant deux minutes. À 8:09, v1 est arrêtée de nouveau : v2 dans mesh-b prend tout le trafic jusqu'au retour de v1 à 8:15, qui le reprend. À partir de 8:19, la répartition 90/10 place v1 près de 0,9 et v2 près de 0,1. Après 8:25, la répartition est retirée et les deux courbes reviennent à une répartition égale.](/images/what-istio-does-two-vks-clusters/shot-traffic-phases.png)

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
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.fr.svg" alt="Schéma du failover entre clusters. Dans mesh-a, un client appelle helloworld en continu, toujours avec la même URL. Son premier choix est helloworld-v1, la copie locale. Son second choix, quand v1 s&#x27;arrête, est helloworld-v2 dans mesh-b, joint par la gateway east-west en TLS mutuel. Une frise indique ce que la sonde a vu, en heure de l&#x27;Est le 14 décembre : v1 répond en local à 8:09:24, v1 s&#x27;arrête à 8:09:25, v2 répond depuis mesh-b à partir de 8:09:27 avec 0 requête en échec sur 105, et v1 est de retour à 8:15:31." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.fr.dark.svg" alt="Schéma du failover entre clusters. Dans mesh-a, un client appelle helloworld en continu, toujours avec la même URL. Son premier choix est helloworld-v1, la copie locale. Son second choix, quand v1 s&#x27;arrête, est helloworld-v2 dans mesh-b, joint par la gateway east-west en TLS mutuel. Une frise indique ce que la sonde a vu, en heure de l&#x27;Est le 14 décembre : v1 répond en local à 8:09:24, v1 s&#x27;arrête à 8:09:25, v2 répond depuis mesh-b à partir de 8:09:27 avec 0 requête en échec sur 105, et v1 est de retour à 8:15:31." loading="lazy">
</figure>

Une fois la règle appliquée dans les deux clusters, dix appels sur dix restent en local. Pour le test de failover, la copie locale est arrêtée pendant qu'une sonde appelle le service plusieurs fois par seconde :

![Capture de terminal du test de failover dans mesh-a. Une sonde dans le pod curl appelle helloworld en boucle. Le déploiement helloworld-v1 est ramené à zéro réplique à 13:09:25 UTC, soit 8:09:25 AM, heure de l'Est. Les réponses précédentes sont toutes "Hello version: v1" avec HTTP 200. La première réponse "Hello version: v2" arrive à 13:09:27, elle aussi en HTTP 200. Le résumé indique 20 réponses de v1 et 85 de v2, et 0 requête sur 105 qui n'a pas renvoyé 200.](/images/what-istio-does-two-vks-clusters/shot-failover.png)

La première réponse de `mesh-b` arrive 2 secondes après la mise à zéro du déploiement, et aucune des 105 requêtes de la sonde n'échoue. Au retour de v1, le trafic lui revient dès l'appel suivant. Le client a gardé la même URL pendant tout le test et n'a aucune logique de relance.

Les métriques donnent un décompte plus strict que la sonde. Sur les 20 minutes qui couvrent les deux arrêts de v1, le générateur de charge a envoyé environ 1 170 requêtes et a reçu deux réponses HTTP 503. Le taux d'erreur habituel de cette application d'exemple est plus faible : 11 erreurs sur 29 000 requêtes pendant la nuit précédente. Les deux arrêts de v1 ont probablement coûté une ou deux requêtes déjà en cours au moment où le pod s'est arrêté. Une règle de relance dans un `VirtualService` les masquerait, et aucune n'est définie ici.

Une mise à zéro du déploiement est le cas facile, car Kubernetes retire le pod proprement et prévient Istio aussitôt. Un node en panne ou un processus bloqué est plus difficile à traiter, et la détection dépend alors des réglages de `outlierDetection`.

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

![Capture de terminal. La DestinationRule et le VirtualService sont appliqués dans mesh-a et mesh-b à 8:19 AM, avec le sous-ensemble v1 au poids 90 et le sous-ensemble v2 au poids 10. Quarante appels depuis le pod curl de mesh-a renvoient 33 réponses de v1 et 6 de v2. L'une des quarante commandes kubectl exec a dépassé le délai d'attente sur l'API du cluster avant d'envoyer sa requête.](/images/what-istio-does-two-vks-clusters/shot-traffic-split.png)

Trente-trois réponses sur 39 proviennent de v1, ce qui est proche de la cible 90/10 pour un échantillon aussi petit. Modifier les deux poids déplace le trafic sans rien redéployer.

## Rôle 2 : la sécurité

### Chiffrement et identité par défaut

Le mesh fonctionne en TLS mutuel strict, et un sidecar refuse donc toute connexion qui ne présente pas un certificat signé sous la racine du mesh. Une seule valeur de l'add-on, `enableStrictMTLS`, active ce mode en créant un objet `PeerAuthentication` dans le namespace `istio-system`. Sans cette valeur, les sidecars utilisent quand même le TLS mutuel entre eux, mais acceptent aussi les connexions en clair venant de pods extérieurs au mesh.

Chaque certificat porte un nom de la forme `spiffe://cluster.local/ns/<namespace>/sa/<service account>`. Ce nom est l'identité du workload, et il reste le même quels que soient l'adresse IP du pod, son node ou son cluster. Prometheus affiche le nom complet, et une `AuthorizationPolicy` le désigne sans le préfixe `spiffe://`.

Le sidecar qui reçoit la requête enregistre le chiffrement et l'identité de l'appelant pour chaque requête. Ce tableau provient du Prometheus de `mesh-b` :

![Tableau Prometheus de mesh-b, avant toute règle d'accès. La requête additionne le débit de requêtes reçu par helloworld par cluster source, principal source, workload de destination, politique de sécurité de la connexion et code de réponse. Deux lignes : les requêtes vers helloworld-v2 depuis le cluster source mesh-a et depuis le cluster source mesh-b. Les deux lignes affichent connection_security_policy mutual_tls, le code de réponse 200 et le principal source spiffe://cluster.local/ns/sample/sa/default.](/images/what-istio-does-two-vks-clusters/shot-mtls-identity.png)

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
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.fr.svg" alt="L&#x27;accès décidé d&#x27;après l&#x27;identité. Deux appelants atteignent le sidecar de helloworld, tous deux en TLS mutuel. Le pod curl du namespace sample a l&#x27;identité qui se termine par ns/sample/sa/default. Le pod curl du namespace outsider a l&#x27;identité qui se termine par ns/outsider/sa/default. Le sidecar lit le nom dans le certificat, puis la règle, une AuthorizationPolicy qui autorise ns/sample/sa/default. Le premier appelant reçoit un HTTP 200 et sa requête atteint helloworld. Le second est arrêté au sidecar avec un HTTP 403, et helloworld ne voit que les appels autorisés. En dessous, les trois modes TLS mutuel de PeerAuthentication : PERMISSIVE accepte le TLS mutuel et le trafic en clair, STRICT n&#x27;accepte que le TLS mutuel et c&#x27;est le mode de ce lab, DISABLE désactive le TLS mutuel." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-09-identity-access.fr.dark.svg" alt="L&#x27;accès décidé d&#x27;après l&#x27;identité. Deux appelants atteignent le sidecar de helloworld, tous deux en TLS mutuel. Le pod curl du namespace sample a l&#x27;identité qui se termine par ns/sample/sa/default. Le pod curl du namespace outsider a l&#x27;identité qui se termine par ns/outsider/sa/default. Le sidecar lit le nom dans le certificat, puis la règle, une AuthorizationPolicy qui autorise ns/sample/sa/default. Le premier appelant reçoit un HTTP 200 et sa requête atteint helloworld. Le second est arrêté au sidecar avec un HTTP 403, et helloworld ne voit que les appels autorisés. En dessous, les trois modes TLS mutuel de PeerAuthentication : PERMISSIVE accepte le TLS mutuel et le trafic en clair, STRICT n&#x27;accepte que le TLS mutuel et c&#x27;est le mode de ce lab, DISABLE désactive le TLS mutuel." loading="lazy">
</figure>

Le test ajoute un second pod `curl` dans un namespace nommé `outsider`, lui aussi dans `mesh-a` et avec un sidecar. C'est un membre du mesh avec un certificat valide, et seul le nom inscrit dans ce certificat diffère.

![Capture de terminal. L'AuthorizationPolicy helloworld-callers, action ALLOW, est appliquée dans mesh-a et mesh-b à 8:25 AM. Dix appels depuis le pod curl du namespace outsider, identité cluster.local/ns/outsider/sa/default, renvoient tous "RBAC: access denied" avec HTTP 403. Dix appels depuis le pod curl du namespace sample, identité cluster.local/ns/sample/sa/default, renvoient 7 réponses de v1 et 3 de v2, toutes en HTTP 200.](/images/what-istio-does-two-vks-clusters/shot-authorization.png)

La réponse 403 n'indique pas quelle copie a refusé l'appel, mais le Prometheus de `mesh-b` l'enregistre :

![Tableau Prometheus de mesh-b : débit de requêtes reçu par helloworld-v2, par cluster source, principal source, politique de sécurité de la connexion et code de réponse, pour les séries supérieures à zéro. Trois lignes, toutes avec connection_security_policy mutual_tls. Cluster source mesh-a avec le principal spiffe://cluster.local/ns/sample/sa/default, code de réponse 200. Cluster source mesh-b avec le même principal, code de réponse 200. Cluster source mesh-a avec le principal spiffe://cluster.local/ns/outsider/sa/default, code de réponse 403.](/images/what-istio-does-two-vks-clusters/shot-denied-by-identity.png)

Le sidecar de `helloworld-v2` dans `mesh-b` a refusé un appelant situé dans `mesh-a` d'après son nom. Le Prometheus de `mesh-a` montre les mêmes refus au niveau de `helloworld-v1`. L'adresse IP source n'aurait servi à rien pour cette décision, car la requête provient du load balancer quand elle atteint `mesh-b`.

> **En production.** Un distributeur qui exploite plusieurs clusters a remplacé ses network policies propres à chaque cluster par des règles d'autorisation fondées sur l'identité des workloads. Il contrôle aussi l'accès aux API tierces avec une egress gateway, que ce lab ne montre pas.

## Rôle 3 : l'observabilité

Chaque sidecar compte et chronomètre les requêtes qu'il traite et expose ces valeurs sur un port de métriques. Prometheus les collecte comme n'importe quelle autre cible :

![Page de santé des cibles Prometheus dans mesh-a, pool de collecte kubernetes-pods, 14 cibles sur 14 actives. La liste comprend la gateway east-west et les sidecars des pods curl et helloworld sur le port 15020 avec le chemin /stats/prometheus, ainsi qu'istiod sur le port 15014.](/images/what-istio-does-two-vks-clusters/shot-targets.png)

Sur VKS, VCF Operations installe déjà l'add-on Prometheus de Broadcom dans chaque cluster, avec seulement les exporters activés. Activer le serveur Prometheus pour les deux clusters du mesh a demandé de modifier quelques valeurs. La configuration de collecte par défaut prend en compte les sidecars sans aucun réglage propre à Istio.

Tous les graphiques et tableaux de cet article proviennent de deux métriques, `istio_requests_total` et `istio_request_duration_milliseconds`. Leurs labels comprennent le workload source et le workload de destination, le cluster de chaque côté, le code de réponse, l'identité de l'appelant et l'usage ou non du TLS mutuel.

La latence est mesurée aux deux extrémités, ce qui montre ce qu'ajoute le saut entre clusters :

![Graphique Prometheus de mesh-a. Durée médiane des requêtes du pod loadgen sur deux heures, de 6:00 à 8:00 AM, heure de l'Est, en trois courbes : les appels vers mesh-a mesurés par le sidecar du client, les mêmes appels mesurés par le sidecar du serveur, et les appels vers mesh-b mesurés par le sidecar du client. Les trois courbes évoluent ensemble entre 190 et 240 ms.](/images/what-istio-does-two-vks-clusters/shot-latency.png)

La médiane est d'environ 210 ms pour la v1 locale comme pour la v2 distante, et la mesure côté serveur de v1 suit la même courbe. Ce temps est passé dans l'application d'exemple, et le passage par la gateway de l'autre cluster reste à quelques millisecondes de l'appel local.

Pendant le test de failover, tant que `helloworld-v2` servait seule les deux clusters, sa médiane est montée à environ 300 ms. La limite venait de l'application d'exemple elle-même.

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
