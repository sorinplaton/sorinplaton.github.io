---
title: "Ce que fait réellement Istio, montré sur deux clusters VKS"
date: 2026-12-14
description: "La définition habituelle d'un service mesh tient en une phrase et se visualise mal. Cet article montre donc ce que fait Istio sur un lab en fonctionnement : deux clusters vSphere Kubernetes Service dans VCF 9.1, réunis en un seul mesh avec l'add-on Istio de Broadcom. Neuf petits schémas, animés pour la plupart, couvrent chacun une idée : le proxy, le sidecar, les modes d'Istio, le lab, le chemin d'une requête, le failover et le contrôle d'accès. Des captures d'écran du lab montrent ensuite chaque rôle : le trafic gardé en local puis basculé vers l'autre cluster, une répartition 90/10, le TLS mutuel avec une règle d'accès fondée sur l'identité, et des métriques dans Prometheus sans modification de l'application."
summary: "Istio place un proxy à côté de chaque pod et les programme tous depuis un seul control plane. Sur deux clusters VKS d'un lab VCF 9.1, cela apporte trois choses que l'application n'a jamais eu à coder : le contrôle du trafic entre clusters, le chiffrement et des règles d'accès fondées sur l'identité du workload, et des métriques pour chaque appel. Chacune est montrée avec la règle qui la produit et une capture d'écran du résultat."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "Multi-cluster", "Notes"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/what-istio-does-two-vks-clusters/share.jpg"]
params:
  seoDescription: "Ce que fait Istio, montré sur deux clusters VKS dans VCF 9.1 : failover entre clusters, répartition du trafic, TLS mutuel, accès par identité et métriques."
---

La plupart des explications d'un service mesh tiennent en une phrase : il gère, sécurise et observe le trafic entre les services. La phrase est exacte et se visualise mal, si bien que cet article s'appuie sur un lab en fonctionnement, où deux clusters vSphere Kubernetes Service (VKS) dans VCF 9.1 forment un seul mesh Istio. Chaque idée a son petit schéma. Chaque affirmation est accompagnée de la règle appliquée et d'une capture d'écran du résultat.

## La réponse courte

| Rôle | Ce que fait Istio | Ce que montre le lab |
|---|---|---|
| Trafic | Décide où va chaque requête : quelle version, quel cluster, et que faire quand une cible tombe | Les appels restent dans le cluster local, passent à l'autre cluster en 2 secondes quand la copie locale s'arrête, et se répartissent à 90/10 sur demande |
| Sécurité | Chiffre chaque appel entre pods et donne à chaque workload une identité que les règles peuvent nommer | Chaque requête arrive en TLS mutuel. Un appelant d'un autre namespace est refusé avec un HTTP 403 par les deux clusters |
| Observabilité | Compte et chronomètre chaque requête aux deux extrémités | Des graphiques Prometheus par cluster, par version et par code de réponse, sans modification de l'application |

L'application d'exemple est un petit serveur web qui répond « Hello » suivi de sa version. Elle n'a pas été modifiée pour ces tests, et elle ne contient ni code TLS, ni logique de relance, ni bibliothèque de métriques.

## À quoi il sert en entreprise

Une entreprise adopte le plus souvent un mesh pour régler l'un de cinq problèmes. Le lab de cet article montre la réponse d'Istio à chacun d'eux.

| Le problème | Sans mesh | Ce que fait Istio | Dans cet article |
|---|---|---|---|
| **Le chiffrement entre tous les services.** Un audit ou une réglementation comme le RGPD exige que chaque appel entre services soit chiffré et authentifié | Chaque équipe ajoute TLS à son propre service, dans son propre langage, et quelqu'un doit délivrer et renouveler un certificat pour chaque service | Istio place un proxy à côté de chaque pod, et les proxies chiffrent chaque appel en TLS mutuel, où chaque extrémité présente un certificat. `istiod`, le control plane d'Istio, délivre et renouvelle les certificats | Rôle 2, « Chiffrement et identité par défaut » |
| **Qui peut appeler quoi.** Le service de paiement doit accepter les appels du service de commande et d'aucun autre service | Les règles de firewall et de network policy portent sur des adresses IP, l'adresse d'un pod change à chaque redémarrage, et les règles s'arrêtent à la frontière du cluster | Une règle désigne l'appelant par l'identité inscrite dans son certificat, et la même règle vaut dans tous les clusters du mesh | Rôle 2, « Règles d'accès par identité » |
| **Les mises en production progressives.** Une nouvelle version doit d'abord recevoir 10 % du trafic | La nouvelle version remplace l'ancienne pour tout le monde, et un retour arrière est un déploiement de plus | Une règle répartit le trafic par poids entre les versions, et il suffit de quelques secondes pour la modifier ou la supprimer | Rôle 1, « Répartir par poids » |
| **La perte d'un cluster ou d'un site.** L'application s'exécute dans deux clusters et doit survivre à la perte de l'un d'eux | Le failover dépend du DNS ou d'un load balancer global, de délais d'expiration et de clients qui se reconnectent | Chaque proxy connaît les copies des deux clusters, préfère la copie locale et bascule vers l'autre quand la copie locale ne répond plus | Rôle 1, « Rester en local, basculer au besoin » |
| **Les mêmes chiffres pour toutes les équipes.** L'exploitation a besoin du taux de requêtes, des erreurs et de la latence de chaque service, et d'un moyen de voir qui appelle qui | Chaque équipe instrumente son code à sa façon, et certaines ne l'instrumentent pas du tout | Chaque proxy remonte les mêmes métriques pour chaque requête, avec la source et la destination | Rôle 3, l'observabilité |

Le lab ne montre pas un sixième usage courant, le contrôle des appels sortants. Un egress gateway devient la seule sortie du mesh, et des règles indiquent quel workload peut joindre quelle API externe.

Istio publie des études de cas d'entreprises qui l'utilisent en production. Quatre d'entre elles reviennent plus bas dans de courtes notes « En production », chacune placée après la partie du lab à laquelle elle se rapporte.

## L'idée : un proxy à côté de chaque application

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.fr.svg" alt="L&#x27;idée d&#x27;un service mesh, en deux panneaux. Sans mesh, une application en appelle une autre en HTTP en clair : pas de chiffrement, pas d&#x27;identité de l&#x27;appelant, pas de métriques communes. Avec Istio, chaque application a un proxy à côté d&#x27;elle. L&#x27;application parle à son proxy en HTTP en clair, les deux proxies se parlent en TLS mutuel, et istiod, le control plane, envoie les règles et les certificats aux deux proxies. Le trafic entre les proxies est chiffré, identifié et mesuré. Dans l&#x27;animation, un point est ambre tant qu&#x27;il est en HTTP en clair et turquoise tant qu&#x27;il est en TLS mutuel." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-01-idea.fr.dark.svg" alt="L&#x27;idée d&#x27;un service mesh, en deux panneaux. Sans mesh, une application en appelle une autre en HTTP en clair : pas de chiffrement, pas d&#x27;identité de l&#x27;appelant, pas de métriques communes. Avec Istio, chaque application a un proxy à côté d&#x27;elle. L&#x27;application parle à son proxy en HTTP en clair, les deux proxies se parlent en TLS mutuel, et istiod, le control plane, envoie les règles et les certificats aux deux proxies. Le trafic entre les proxies est chiffré, identifié et mesuré. Dans l&#x27;animation, un point est ambre tant qu&#x27;il est en HTTP en clair et turquoise tant qu&#x27;il est en TLS mutuel." loading="lazy">
</figure>

Sans mesh, chaque application doit elle-même chiffrer, relancer, vérifier qui appelle et publier des métriques. La plupart n'en font qu'une partie, chacune à sa façon.

Un mesh sort ce travail de l'application et le confie à un proxy placé à côté d'elle. Les proxies chiffrent les appels entre eux en TLS mutuel, où chaque extrémité présente un certificat et vérifie celui de l'autre. Istio lui-même comporte deux types de composants :

- **Le data plane** est l'ensemble des proxies. Ils transportent le trafic.
- **Le control plane** est un seul déploiement nommé `istiod`. Il ne transporte aucun trafic et indique aux proxies quoi faire.

`istiod` a trois tâches :

- Il surveille les Services et les pods dans l'API Kubernetes, et sait donc où s'exécute chaque copie de chaque service.
- Il joue le rôle d'autorité de certification. Chaque proxy reçoit un certificat qui porte l'identité de son workload, et `istiod` le renouvelle automatiquement.
- Il traduit les règles d'Istio en configuration de proxy et les pousse vers chaque proxy.

Une règle est un objet Kubernetes ordinaire. Quatre types apparaissent dans cet article :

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

Le proxy est Envoy. Dans le lab, il s'exécute comme un second conteneur dans le même pod que l'application, et ce conteneur est le *sidecar*.

Istio l'ajoute automatiquement. Dès qu'un namespace porte le label `istio-injection=enabled`, chaque pod créé dans ce namespace reçoit le conteneur Envoy. C'est ce qu'on appelle l'injection, et le manifeste de déploiement de l'application n'est pas modifié.

L'application ne peut pas contourner le sidecar. Les deux conteneurs partagent le réseau du pod, et le plugin Istio CNI, activé dans le lab, pose des règles de redirection au démarrage du pod. Chaque connexion qui entre dans le pod ou qui en sort arrive alors d'abord sur Envoy. L'application croit toujours appeler `http://helloworld:5000` directement.

Le sidecar a aussi sa propre identité : un certificat délivré par `istiod` pour son workload. Le nom inscrit dans ce certificat est ce que l'autre extrémité vérifie.

Un pod avec sidecar affiche deux conteneurs, et dans le lab `kubectl get pods` indique `2/2` pour chaque pod du namespace `sample`.

## Les modes d'Istio

Le sidecar est une option parmi d'autres. Istio laisse un choix à trois niveaux : la façon dont le data plane s'exécute, la façon dont plusieurs clusters sont réunis, et la rigueur avec laquelle le TLS mutuel est imposé. Les schémas signalent ce que le lab utilise.

### Data plane : sidecar ou ambient

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.fr.svg" alt="Deux façons d&#x27;exécuter le data plane. Mode sidecar : sur un node, chaque pod contient une application et son propre proxy Envoy, et les deux proxies Envoy se parlent en TLS mutuel. Un Envoy par pod, la couche 4 et la couche 7 dans le même proxy, utilisé dans ce lab. Mode ambient : les pods ne contiennent que l&#x27;application. Un proxy nommé ztunnel s&#x27;exécute une fois par node et traite la couche 4, c&#x27;est-à-dire le TLS mutuel et l&#x27;identité. Un proxy waypoint optionnel traite la couche 7, c&#x27;est-à-dire les règles HTTP, quand elles sont nécessaires. Pas de sidecar et pas de redémarrage des pods." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-03-data-plane-modes.fr.dark.svg" alt="Deux façons d&#x27;exécuter le data plane. Mode sidecar : sur un node, chaque pod contient une application et son propre proxy Envoy, et les deux proxies Envoy se parlent en TLS mutuel. Un Envoy par pod, la couche 4 et la couche 7 dans le même proxy, utilisé dans ce lab. Mode ambient : les pods ne contiennent que l&#x27;application. Un proxy nommé ztunnel s&#x27;exécute une fois par node et traite la couche 4, c&#x27;est-à-dire le TLS mutuel et l&#x27;identité. Un proxy waypoint optionnel traite la couche 7, c&#x27;est-à-dire les règles HTTP, quand elles sont nécessaires. Pas de sidecar et pas de redémarrage des pods." loading="lazy">
</figure>

Le mode sidecar est celui décrit plus haut. En mode ambient, les pods ne contiennent que l'application : un proxy nommé `ztunnel` s'exécute une fois par node, et un proxy waypoint optionnel s'ajoute quand des règles HTTP sont nécessaires.

| | Mode sidecar | Mode ambient |
|---|---|---|
| Où s'exécute le proxy | Dans chaque pod | Un `ztunnel` par node, plus un proxy waypoint optionnel |
| TLS mutuel et identité | Dans le sidecar | Dans `ztunnel` |
| Routage HTTP et règles HTTP | Dans le sidecar | Uniquement par un proxy waypoint |
| Pour ajouter un workload | Redémarrer ses pods | Poser un label sur le namespace, sans redémarrage |
| Coût | Un proxy par pod | Un proxy par node |

Le mode ambient est plus léger qu'un Envoy par pod. Le lab utilise malgré tout le mode sidecar, parce que c'est le seul mode que Broadcom prend en charge entre clusters.

### Clusters : un seul, primary-remote ou multi-primary

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.fr.svg" alt="Un mesh sur un ou plusieurs clusters. Où s&#x27;exécute le control plane : avec un seul cluster, un istiod sert un cluster. En primary-remote, un seul istiod, dans le cluster primaire, programme les proxies des deux clusters, et le cluster distant n&#x27;a pas d&#x27;istiod. En multi-primary, utilisé dans ce lab, chaque cluster a son propre istiod et chacun lit l&#x27;autre. Comment les pods se joignent : sur le même réseau, les adresses IP des pods sont routables entre clusters et les sidecars s&#x27;appellent directement. Sur des réseaux différents, cas de ce lab, les adresses IP des pods sont privées et le trafic passe par une gateway east-west." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-04-cluster-models.fr.dark.svg" alt="Un mesh sur un ou plusieurs clusters. Où s&#x27;exécute le control plane : avec un seul cluster, un istiod sert un cluster. En primary-remote, un seul istiod, dans le cluster primaire, programme les proxies des deux clusters, et le cluster distant n&#x27;a pas d&#x27;istiod. En multi-primary, utilisé dans ce lab, chaque cluster a son propre istiod et chacun lit l&#x27;autre. Comment les pods se joignent : sur le même réseau, les adresses IP des pods sont routables entre clusters et les sidecars s&#x27;appellent directement. Sur des réseaux différents, cas de ce lab, les adresses IP des pods sont privées et le trafic passe par une gateway east-west." loading="lazy">
</figure>

Deux questions définissent un mesh sur plusieurs clusters.

La première porte sur l'endroit où s'exécute `istiod`. En *primary-remote*, un cluster héberge `istiod` et programme les proxies de l'autre. En *multi-primary*, chaque cluster a son propre `istiod`, et chacun lit l'API Kubernetes de l'autre cluster pour connaître ses services. Le lab est en multi-primary, donc aucun des deux clusters ne dépend du control plane de l'autre.

La seconde est de savoir si les pods peuvent se joindre. Sur le *même réseau*, les adresses des pods sont routables entre clusters et un sidecar appelle directement le pod distant. Sur des *réseaux différents*, elles ne sont pas routables, et le trafic entre dans l'autre cluster par une *gateway east-west*. Les clusters VKS gardent leurs réseaux de pods privés, le lab est donc sur des réseaux différents.

> **En production.** Le lab réunit deux clusters, et les études de cas publiées en décrivent bien davantage. bol.com, un distributeur qui compte plus de 11 millions de clients aux Pays-Bas et en Belgique, a consommé en un an 80 % de la plage d'adresses de services d'un cluster et a dû se répartir sur plusieurs clusters, exploités comme un seul mesh. Splunk exploite Istio sur plus de 40 clusters répartis sur plusieurs régions et fournisseurs. T-Mobile décrit l'adoption d'Istio sur plus de 100 clusters, pour des applications comme la détection de fraude, la facturation et les ventes.

### TLS mutuel : permissif ou strict

Un objet `PeerAuthentication` définit ce qu'un sidecar accepte. En mode `PERMISSIVE`, la valeur par défaut d'Istio upstream, il accepte le TLS mutuel et le trafic en clair, ce qui aide pendant une migration. En mode `STRICT`, il refuse le trafic en clair. `DISABLE` désactive le TLS mutuel pour un workload. Le lab fonctionne en `STRICT`, et la section sur la sécurité, plus bas, en montre l'effet.

## Le lab

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.svg" alt="Le mesh du lab. Deux clusters VKS, mesh-a sur network-a et mesh-b sur network-b. Chacun contient un istiod avec sa propre CA intermédiaire, un pod helloworld avec un sidecar, v1 dans mesh-a et v2 dans mesh-b, tous deux avec l&#x27;adresse de pod 100.96.1.8, et une gateway east-west sur une VIP de load balancer, 10.200.200.33 et 10.200.200.34. Trois liens numérotés relient les clusters. Un : une CA racine du lab signe la CA intermédiaire de chaque istiod. Deux : la découverte, chaque istiod lit l&#x27;API de l&#x27;autre cluster sur le port 6443. Trois : le trafic applicatif en TLS mutuel sur le port 15443 entre les gateways. Une note en bas : il n&#x27;y a aucune route entre les réseaux de pods, car les deux clusters utilisent la même plage privée." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.dark.svg" alt="Le mesh du lab. Deux clusters VKS, mesh-a sur network-a et mesh-b sur network-b. Chacun contient un istiod avec sa propre CA intermédiaire, un pod helloworld avec un sidecar, v1 dans mesh-a et v2 dans mesh-b, tous deux avec l&#x27;adresse de pod 100.96.1.8, et une gateway east-west sur une VIP de load balancer, 10.200.200.33 et 10.200.200.34. Trois liens numérotés relient les clusters. Un : une CA racine du lab signe la CA intermédiaire de chaque istiod. Deux : la découverte, chaque istiod lit l&#x27;API de l&#x27;autre cluster sur le port 6443. Trois : le trafic applicatif en TLS mutuel sur le port 15443 entre les gateways. Une note en bas : il n&#x27;y a aucune route entre les réseaux de pods, car les deux clusters utilisent la même plage privée." loading="lazy">
</figure>

Le lab combine ces choix : mode sidecar, multi-primary sur des réseaux différents et TLS mutuel strict.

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

Les deux clusters se trouvent dans le même workload domain et se comportent pourtant comme deux sites. Leurs réseaux de pods sont privés et ne sont jamais annoncés, et ils utilisent la même plage d'adresses : le pod `helloworld` a l'adresse 100.96.1.8 dans les deux clusters. Aucun pod d'un cluster ne peut joindre un pod de l'autre.

Trois liens, numérotés comme dans le schéma, réunissent les clusters en un seul mesh :

1. Une racine de confiance commune. Une CA racine du lab signe une CA intermédiaire pour chaque cluster. Chaque `istiod` signe les certificats des workloads avec sa propre CA intermédiaire, et chaque sidecar fait confiance à la racine commune.
2. La découverte. Chaque `istiod` détient un token en lecture seule pour l'API Kubernetes de l'autre cluster. C'est ainsi que `mesh-a` apprend que `helloworld` s'exécute aussi dans `mesh-b`.
3. Une gateway east-west par cluster. C'est un proxy Envoy exposé sur une adresse de load balancer, et c'est le seul point d'entrée pour le trafic de l'autre cluster.

## Une requête, cinq étapes

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.fr.svg" alt="Une requête de mesh-a vers mesh-b, en cinq étapes le long d&#x27;une seule ligne. Étape 1, dans mesh-a : l&#x27;application cliente appelle un nom, helloworld:5000, en HTTP en clair. Étape 2 : son sidecar choisit mesh-b et démarre le TLS mutuel. La connexion traverse le réseau routé vers l&#x27;adresse 10.200.200.34, port 15443. Étape 3, dans mesh-b : la gateway lit uniquement le nom du service. Étape 4 : le sidecar du serveur vérifie l&#x27;appelant. Étape 5 : l&#x27;application, helloworld v2, répond en HTTP en clair. Dans l&#x27;animation, le point est ambre à l&#x27;intérieur des pods et turquoise entre les deux sidecars." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-06-request-path.fr.dark.svg" alt="Une requête de mesh-a vers mesh-b, en cinq étapes le long d&#x27;une seule ligne. Étape 1, dans mesh-a : l&#x27;application cliente appelle un nom, helloworld:5000, en HTTP en clair. Étape 2 : son sidecar choisit mesh-b et démarre le TLS mutuel. La connexion traverse le réseau routé vers l&#x27;adresse 10.200.200.34, port 15443. Étape 3, dans mesh-b : la gateway lit uniquement le nom du service. Étape 4 : le sidecar du serveur vérifie l&#x27;appelant. Étape 5 : l&#x27;application, helloworld v2, répond en HTTP en clair. Dans l&#x27;animation, le point est ambre à l&#x27;intérieur des pods et turquoise entre les deux sidecars." loading="lazy">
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

Comme la vérification du certificat se fait entre les deux sidecars, l'identité de l'appelant est conservée pendant le trajet entre clusters. Pour le trafic applicatif, l'adresse de la gateway est la seule partie de `mesh-b` vers laquelle `mesh-a` dispose d'une route. L'adresse d'un pod distant ne servirait à rien, puisque la même adresse existe des deux côtés.

Sans règle appliquée, Istio traite les deux copies de `helloworld` comme un seul service et répartit les requêtes sur les deux. Dix appels depuis le pod `curl` de `mesh-a` renvoient un mélange de v1 et de v2 :

![Capture de terminal. Dix appels avec curl depuis le pod curl de mesh-a vers helloworld.sample:5000/hello. Les réponses alternent entre "Hello version: v1, instance: helloworld-v1" et "Hello version: v2, instance: helloworld-v2". Le même test depuis mesh-b renvoie aussi les deux versions. La liste des endpoints Envoy pour le service montre le pod local 100.96.1.8:5000 et l'adresse de la gateway east-west distante sur le port 15443.](/images/what-istio-does-two-vks-clusters/shot-cross-cluster-calls.png)

## Rôle 1 : le trafic

Les règles de trafic remplacent cette répartition égale par une décision sur la destination de chaque requête. Le lab en a testé deux : garder les appels en local avec failover vers l'autre cluster, et répartir par poids. Un seul graphique couvre l'ensemble du test. Il provient du Prometheus de `mesh-a` et montre où sont allées les requêtes du pod `loadgen` de ce cluster, par cluster de destination et par version, sur 45 minutes.

![Graphique Prometheus de mesh-a, de 7:46 à 8:31 AM, heure de l'Est : débit de requêtes du pod loadgen, ventilé par cluster de destination et par version. Deux courbes comptent : mesh-a v1 et mesh-b v2. Jusqu'à 8:00, chacune porte environ 0,5 requête par seconde, une répartition égale. À 8:00, la règle de localité est appliquée : v1 monte à 1 requête par seconde et v2 tombe à zéro. Un premier arrêt bref de v1 vers 8:02 inverse les deux courbes pendant deux minutes. À 8:09, v1 est arrêtée de nouveau : v2 dans mesh-b prend tout le trafic jusqu'au retour de v1 à 8:15, qui le reprend. À partir de 8:19, la répartition 90/10 place v1 près de 0,9 et v2 près de 0,1. Après 8:25, la répartition est retirée et les deux courbes reviennent à une répartition égale.](/images/what-istio-does-two-vks-clusters/shot-traffic-phases.png)

### Rester en local, basculer au besoin

Un opérateur veut rarement que les appels soient répartis sur deux clusters. En général, le cluster local doit servir, et l'autre ne doit prendre le relais que lorsque la copie locale a disparu. Dans Istio, il suffit d'une `DestinationRule` :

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
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.fr.svg" alt="Schéma animé du failover entre clusters, en boucle de 14 secondes. Dans mesh-a, un client appelle helloworld en continu, toujours avec la même URL. Son premier choix est helloworld-v1, la copie locale. Son second choix est helloworld-v2 dans mesh-b, joint par la gateway east-west en TLS mutuel. Le trafic va d&#x27;abord vers v1. Puis v1 est marquée comme arrêtée et le trafic passe par la gateway vers v2. Puis v1 revient et le trafic lui est rendu. Une frise indique ce que la sonde a vu, en heure de l&#x27;Est le 14 décembre : v1 répond en local à 8:09:24, v1 s&#x27;arrête à 8:09:25, v2 répond depuis mesh-b à partir de 8:09:27 avec 0 requête en échec sur 105, et v1 est de retour à 8:15:31. La boucle ramène un test de 6 minutes à 14 secondes." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-08-failover.fr.dark.svg" alt="Schéma animé du failover entre clusters, en boucle de 14 secondes. Dans mesh-a, un client appelle helloworld en continu, toujours avec la même URL. Son premier choix est helloworld-v1, la copie locale. Son second choix est helloworld-v2 dans mesh-b, joint par la gateway east-west en TLS mutuel. Le trafic va d&#x27;abord vers v1. Puis v1 est marquée comme arrêtée et le trafic passe par la gateway vers v2. Puis v1 revient et le trafic lui est rendu. Une frise indique ce que la sonde a vu, en heure de l&#x27;Est le 14 décembre : v1 répond en local à 8:09:24, v1 s&#x27;arrête à 8:09:25, v2 répond depuis mesh-b à partir de 8:09:27 avec 0 requête en échec sur 105, et v1 est de retour à 8:15:31. La boucle ramène un test de 6 minutes à 14 secondes." loading="lazy">
</figure>

Une fois la règle appliquée dans les deux clusters, dix appels sur dix restent en local. Pour le test de failover, la copie locale est arrêtée pendant qu'une sonde appelle le service plusieurs fois par seconde :

![Capture de terminal du test de failover dans mesh-a. Une sonde dans le pod curl appelle helloworld en boucle. Le déploiement helloworld-v1 est ramené à zéro réplique à 13:09:25 UTC, soit 8:09:25 AM, heure de l'Est. Les réponses précédentes sont toutes "Hello version: v1" avec HTTP 200. La première réponse "Hello version: v2" arrive à 13:09:27, elle aussi en HTTP 200. Le résumé indique 20 réponses de v1 et 85 de v2, et 0 requête sur 105 qui n'a pas renvoyé 200.](/images/what-istio-does-two-vks-clusters/shot-failover.png)

La première réponse de `mesh-b` arrive 2 secondes après la mise à zéro du déploiement, et aucune des 105 requêtes de la sonde n'échoue. Au retour de v1, le trafic lui revient dès l'appel suivant. Pendant tout le test, le client a gardé la même URL et le même code, et il n'a aucune logique de relance.

Les métriques donnent un décompte plus strict que la sonde. Sur les 20 minutes qui couvrent les deux arrêts de v1, le générateur de charge a envoyé environ 1 170 requêtes et a reçu deux réponses HTTP 503. Le taux d'erreur habituel de cette application d'exemple est plus faible : 11 erreurs sur 29 000 requêtes pendant la nuit précédente. Les deux arrêts de v1 ont donc probablement coûté une ou deux requêtes déjà en cours au moment où le pod s'est arrêté. Une règle de relance dans un `VirtualService` les masquerait, et aucune n'est définie ici.

Une mise à zéro du déploiement est le cas facile, car Kubernetes retire le pod proprement et prévient Istio aussitôt. Un node en panne ou un processus bloqué est plus difficile à traiter, et la détection dépend alors des réglages de `outlierDetection`.

### Répartir par poids

Le deuxième usage courant est le déploiement progressif : envoyer une petite part du trafic vers une nouvelle version et l'observer. Dans le lab, la nouvelle version s'exécute dans l'autre cluster, ce qui ne change rien à la règle.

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

> **En production.** Auto Trader UK réalise 200 à 250 déploiements par jour à travers un pipeline qui utilise la répartition du trafic, comme dans ce test, ainsi que les relances et l'outlier detection.

## Rôle 2 : la sécurité

### Chiffrement et identité par défaut

Le mesh du lab fonctionne en TLS mutuel strict, et un sidecar refuse donc toute connexion qui ne présente pas un certificat signé sous la racine du mesh. Le lab active ce mode avec une seule valeur de l'add-on, `enableStrictMTLS`, qui crée un objet `PeerAuthentication` dans le namespace `istio-system`. Sans cette valeur, les sidecars utilisent quand même le TLS mutuel entre eux, mais acceptent aussi les connexions en clair venant de pods extérieurs au mesh.

Chaque certificat porte un nom de la forme `spiffe://cluster.local/ns/<namespace>/sa/<service account>`. Ce nom est l'identité du workload, et il reste le même quels que soient l'adresse IP du pod, son node ou son cluster. Prometheus affiche le nom complet, et une `AuthorizationPolicy` le désigne sans le préfixe `spiffe://`.

Le sidecar qui reçoit la requête enregistre le chiffrement et l'identité de l'appelant pour chaque requête. Ce tableau provient du Prometheus de `mesh-b` :

![Tableau Prometheus de mesh-b, avant toute règle d'accès. La requête additionne le débit de requêtes reçu par helloworld par cluster source, principal source, workload de destination, politique de sécurité de la connexion et code de réponse. Deux lignes : les requêtes vers helloworld-v2 depuis le cluster source mesh-a et depuis le cluster source mesh-b. Les deux lignes affichent connection_security_policy mutual_tls, le code de réponse 200 et le principal source spiffe://cluster.local/ns/sample/sa/default.](/images/what-istio-does-two-vks-clusters/shot-mtls-identity.png)

> **En production.** Auto Trader UK avait besoin du TLS mutuel entre tous ses microservices à cause du RGPD, et a jugé que l'ajouter service par service représenterait un travail important. Avec Istio, les proxies s'en chargent pour environ 400 microservices qui traitent plus de 30 000 requêtes par seconde.

### Règles d'accès par identité

Dès que chaque appelant a un nom, une règle peut s'en servir. Cette politique autorise uniquement les workloads du namespace `sample` à appeler `helloworld` :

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

Le test ajoute un second pod `curl` dans un namespace nommé `outsider`, lui aussi dans `mesh-a` et lui aussi avec un sidecar. C'est un membre à part entière du mesh, avec un certificat valide. Seul le nom inscrit dans ce certificat diffère.

![Capture de terminal. L'AuthorizationPolicy helloworld-callers, action ALLOW, est appliquée dans mesh-a et mesh-b à 8:25 AM. Dix appels depuis le pod curl du namespace outsider, identité cluster.local/ns/outsider/sa/default, renvoient tous "RBAC: access denied" avec HTTP 403. Dix appels depuis le pod curl du namespace sample, identité cluster.local/ns/sample/sa/default, renvoient 7 réponses de v1 et 3 de v2, toutes en HTTP 200.](/images/what-istio-does-two-vks-clusters/shot-authorization.png)

La réponse 403 n'indique pas quelle copie a refusé l'appel, mais le Prometheus de `mesh-b` l'enregistre :

![Tableau Prometheus de mesh-b : débit de requêtes reçu par helloworld-v2, par cluster source, principal source, politique de sécurité de la connexion et code de réponse, pour les séries supérieures à zéro. Trois lignes, toutes avec connection_security_policy mutual_tls. Cluster source mesh-a avec le principal spiffe://cluster.local/ns/sample/sa/default, code de réponse 200. Cluster source mesh-b avec le même principal, code de réponse 200. Cluster source mesh-a avec le principal spiffe://cluster.local/ns/outsider/sa/default, code de réponse 403.](/images/what-istio-does-two-vks-clusters/shot-denied-by-identity.png)

Le sidecar de `helloworld-v2` dans `mesh-b` a refusé un appelant situé dans `mesh-a`, sur la seule base de son nom. Le Prometheus de `mesh-a` montre les mêmes refus au niveau de `helloworld-v1`. L'adresse IP source n'aurait servi à rien pour cette décision, car la requête provient du load balancer quand elle atteint `mesh-b`.

Un firewall réseau ne peut pas exprimer cette règle, car il ne voit que des adresses et des ports, alors que le mesh voit qui appelle et, pour HTTP, ce qui est demandé.

> **En production.** bol.com a remplacé ses network policies propres à chaque cluster par des règles d'autorisation fondées sur l'identité des workloads. L'entreprise contrôle aussi l'accès aux API tierces avec un egress gateway, l'usage que ce lab ne montre pas.

## Rôle 3 : l'observabilité

Chaque sidecar compte et chronomètre les requêtes qu'il traite et expose ces valeurs sur un port de métriques. Prometheus les collecte comme n'importe quelle autre cible :

![Page de santé des cibles Prometheus dans mesh-a, pool de collecte kubernetes-pods, 14 cibles sur 14 actives. La liste comprend la gateway east-west et les sidecars des pods curl et helloworld sur le port 15020 avec le chemin /stats/prometheus, ainsi qu'istiod sur le port 15014.](/images/what-istio-does-two-vks-clusters/shot-targets.png)

Sur VKS, VCF Operations installe déjà l'add-on Prometheus de Broadcom dans chaque cluster, avec seulement les exporters activés. Activer le serveur Prometheus pour les deux clusters du mesh a demandé de modifier quelques valeurs. La configuration de collecte par défaut prend en compte les sidecars sans aucun réglage propre à Istio.

Tous les graphiques et tableaux de cet article proviennent de deux métriques, `istio_requests_total` et `istio_request_duration_milliseconds`. Leurs labels comprennent le workload source et le workload de destination, le cluster de chaque côté, le code de réponse, l'identité de l'appelant et l'usage ou non du TLS mutuel.

La latence est mesurée aux deux extrémités, ce qui montre ce qu'ajoute le saut entre clusters :

![Graphique Prometheus de mesh-a. Durée médiane des requêtes du pod loadgen sur deux heures, de 6:00 à 8:00 AM, heure de l'Est, en trois courbes : les appels vers mesh-a mesurés par le sidecar du client, les mêmes appels mesurés par le sidecar du serveur, et les appels vers mesh-b mesurés par le sidecar du client. Les trois courbes évoluent ensemble entre 190 et 240 ms.](/images/what-istio-does-two-vks-clusters/shot-latency.png)

La médiane est d'environ 210 ms pour la v1 locale comme pour la v2 distante, et la mesure côté serveur de v1 suit la même courbe. Ce temps est passé dans l'application d'exemple, et le passage par la gateway de l'autre cluster reste à quelques millisecondes de l'appel local.

Le test de failover a montré un autre coût. Pendant que `helloworld-v2` servait seule les deux clusters, sa médiane est montée à environ 300 ms, et la limite venait de l'application d'exemple elle-même. Un plan de failover doit dimensionner le site restant pour la charge complète.

## Ce que cela coûte

| Coût | Dans le lab |
|---|---|
| Un sidecar dans chaque pod | Environ 40 MiB de mémoire et 15 à 20 millicores chacun, à une requête par seconde |
| Un control plane par cluster | `istiod` utilise environ 75 MiB et 13 millicores avec une poignée de workloads |
| Une couche de plus à diagnostiquer | Un appel refusé peut désormais venir d'un firewall, d'une network policy ou du mesh |
| Des certificats à gérer | Une CA racine et une CA intermédiaire par cluster, créées avant l'installation |

Les couches situées sous Istio restent en place. Antrea applique toujours les network policies Kubernetes sur les adresses des pods, et le firewall VPC de NSX filtre toujours ce qui entre dans le cluster et ce qui en sort. Le mesh leur ajoute l'identité et la connaissance de HTTP.

## Ce que Broadcom prend en charge

L'add-on Istio fait partie de VKS et bénéficie du support, avec un périmètre plus étroit que celui d'Istio upstream :

- Dans un seul cluster, le mode sidecar et le mode ambient sont tous deux disponibles.
- Entre clusters, seul le mode sidecar est pris en charge, avec les clusters sur des réseaux distincts et une CA racine commune.
- Seul un ensemble fixe de valeurs peut être modifié. Il n'y a ni IstioOperator ni surcharge Helm.
- L'add-on installe `istiod` avec ses noms de mesh, de cluster et de réseau. La CA commune, les gateways east-west et les secrets de découverte sont des étapes upstream réalisées à la main.

## État actuel

Le mesh fonctionne sur deux clusters dans un seul workload domain. La même conception s'applique à deux workload domains, chacun avec son propre vCenter, son NSX Manager et son Supervisor : seules les adresses de load balancer, celles des gateways et celles des API Kubernetes, doivent être routées entre eux. Le passage à cette organisation est la prochaine étape pour ce lab.

## Sources

- [Istio architecture](https://istio.io/latest/docs/ops/deployment/architecture/)
- Études de cas Istio : [index](https://istio.io/latest/about/case-studies/), [Auto Trader UK](https://istio.io/latest/about/case-studies/autotrader/), [bol.com](https://istio.io/latest/about/case-studies/bol.com/), [Splunk](https://istio.io/latest/about/case-studies/splunk/), [T-Mobile](https://istio.io/latest/about/case-studies/t-mobile/)
- [Install multi-primary on different networks](https://istio.io/latest/docs/setup/install/multicluster/multi-primary_multi-network/)
- [DestinationRule reference](https://istio.io/latest/docs/reference/config/networking/destination-rule/)
- [AuthorizationPolicy reference](https://istio.io/latest/docs/reference/config/security/authorization-policy/)
- [Istio standard metrics](https://istio.io/latest/docs/reference/config/metrics/)
- [Configure Istio multi-clusters on VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-0/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/installing-standard-packages-on-tkg-cluster-using-tkr-for-vsphere-8-x/installaing-and-using-istio/using-istio/configure-istio-multi-clusters.html)
- [Istio Package Reference for VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vsphere-supervisor-services-and-standalone-components/latest/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/standard-package-reference/istio-package-reference.html)
- [VKS Add-ons release notes 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vks-addons-release-notes.html)
