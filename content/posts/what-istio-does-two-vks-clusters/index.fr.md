---
title: "Ce que fait réellement Istio, montré sur deux clusters VKS"
date: 2026-12-14
draft: true
description: "Un service mesh se décrit facilement et se visualise mal. Cet article montre ce que fait Istio sur un lab en fonctionnement : deux clusters vSphere Kubernetes Service dans VCF 9.1, réunis en un seul mesh avec l'add-on Istio de Broadcom. Quatre schémas animés expliquent les composants, la topologie et le chemin d'une requête, ainsi que le failover. Des captures d'écran du lab montrent ensuite chaque rôle à son tour : le trafic gardé en local puis basculé vers l'autre cluster, une répartition 90/10, le TLS mutuel avec une règle d'accès fondée sur l'identité, et des métriques dans Prometheus sans modification de l'application."
summary: "Istio place un proxy à côté de chaque pod et les programme tous depuis un seul control plane. Sur deux clusters VKS d'un lab VCF 9.1, cela apporte trois choses que l'application n'a jamais eu à coder : le contrôle du trafic entre clusters, le chiffrement et des règles d'accès fondées sur l'identité du workload, et des métriques pour chaque appel. Chacune est montrée avec la règle qui la produit et une capture d'écran du résultat."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "Multi-cluster", "Notes"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/what-istio-does-two-vks-clusters/share.jpg"]
params:
  seoDescription: "Ce que fait Istio, montré sur deux clusters VKS dans VCF 9.1 : failover entre clusters, répartition du trafic, TLS mutuel, accès par identité et métriques."
---

La plupart des explications d'un service mesh tiennent en une phrase : il gère, sécurise et observe le trafic entre les services. La phrase est exacte, mais elle ne laisse aucune image en tête. Cet article s'appuie donc sur un lab en fonctionnement. Deux clusters vSphere Kubernetes Service (VKS) dans VCF 9.1 forment un seul mesh Istio, et chaque affirmation ci-dessous est accompagnée de la règle appliquée et d'une capture d'écran du résultat.

![Ce qu'un service mesh ajoute à un cluster Kubernetes. À gauche, sans mesh : un pod frontend appelle un pod backend en HTTP en clair. Chaque application gère ses propres relances et ses propres délais d'attente, rien n'est chiffré sauf si le code s'en charge, le réseau voit des adresses IP sans savoir qui appelle, et il n'existe aucune métrique commune. À droite, avec Istio en mode sidecar : chaque pod contient l'application et un proxy sidecar Envoy. L'application parle à son sidecar sur localhost, les deux sidecars se parlent en TLS mutuel, et istiod, le control plane, envoie la configuration et les certificats aux deux sidecars. istiod surveille les Services et les pods par l'API Kubernetes, délivre à chaque workload un certificat de courte durée et pousse les routes, les endpoints et les politiques vers chaque proxy. En bas, les trois rôles du mesh : le trafic (routage par poids ou par en-tête, relances, délais d'attente, failover, y compris entre clusters), la sécurité (TLS mutuel par défaut, une identité par workload, règles d'autorisation et de refus par identité) et l'observabilité (débit de requêtes, erreurs et latence pour chaque paire de services, sans modification du code).](/images/what-istio-does-two-vks-clusters/fig-01-what-a-mesh-adds.fr.svg)

## La réponse courte

| Rôle | Ce que fait Istio | Ce que montre le lab |
|---|---|---|
| Trafic | Décide où va chaque requête : quelle version, quel cluster, et que faire quand une cible tombe | Les appels restent dans le cluster local, passent à l'autre cluster en 2 secondes quand la copie locale s'arrête, et se répartissent à 90/10 sur demande |
| Sécurité | Chiffre chaque appel entre pods et donne à chaque workload une identité que les règles peuvent nommer | Chaque requête arrive en TLS mutuel. Un appelant d'un autre namespace reçoit un HTTP 403, depuis les deux clusters |
| Observabilité | Compte et chronomètre chaque requête aux deux extrémités | Des graphiques Prometheus par cluster, par version et par code de réponse, sans modification de l'application |

Rien de tout cela n'a demandé de modifier l'application d'exemple. C'est un petit serveur web qui répond « Hello » suivi de sa version. Il ne contient ni code TLS, ni logique de relance, ni bibliothèque de métriques.

## Les composants

Istio comporte deux types de composants.

**Le data plane** est un proxy nommé Envoy, qui s'exécute comme un conteneur supplémentaire dans chaque pod. Ce conteneur est le *sidecar*. Istio l'ajoute à la création du pod, dans tout namespace portant le label `istio-injection=enabled`. À partir de là, chaque connexion qui entre dans l'application ou qui en sort passe par le sidecar. L'application croit toujours appeler `http://helloworld:5000` directement.

**Le control plane** est un seul déploiement nommé `istiod`. Il fait trois choses :

- Il surveille les Services et les pods dans l'API Kubernetes, et sait donc où s'exécute chaque copie de chaque service.
- Il joue le rôle d'autorité de certification. Chaque sidecar reçoit un certificat qui porte l'identité de son workload, renouvelé automatiquement.
- Il traduit les règles d'Istio en configuration de proxy et les pousse vers chaque sidecar.

Une règle est un objet Kubernetes ordinaire. Quatre types apparaissent dans cet article :

| Objet | Ce qu'il contrôle |
|---|---|
| `DestinationRule` | Comment joindre un service : répartition de charge, failover, sous-ensembles nommés comme `v1` et `v2` |
| `VirtualService` | Où vont les requêtes : par poids, par en-tête ou par chemin |
| `PeerAuthentication` | Si le TLS mutuel est exigé |
| `AuthorizationPolicy` | Qui peut appeler un workload |

Istio propose aussi un mode plus récent sans sidecar, appelé ambient. Le lab utilise les sidecars parce que c'est le seul mode que Broadcom prend en charge entre clusters.

## Le lab

![Le mesh du lab. Une zone en pointillés représente le workload domain wld01-a en VCF 9.1.2, avec un Supervisor en mode réseau VPC. Elle contient deux clusters VKS, mesh-a et mesh-b, chacun avec un node de control plane et un worker, Kubernetes 1.36 et Antrea. Chaque cluster héberge istiod 1.30 (mesh mesh1, réseau network-a ou network-b, signature avec sa propre CA intermédiaire), un pod helloworld avec un sidecar Envoy (v1 dans mesh-a, v2 dans mesh-b, tous deux avec l'adresse IP de pod 100.96.1.8), un pod curl et un pod loadgen comme clients de test, l'API Kubernetes sur une VIP (10.200.200.32 et 10.200.200.15, port 6443), une gateway east-west sur une VIP (10.200.200.33 et 10.200.200.34, port 15443, TLS passthrough routé d'après le SNI, sans jamais déchiffrer) et Prometheus 3.5 (10.200.200.36 et 10.200.200.35). Le réseau de pods 100.96.0.0/11 est privé, jamais annoncé et identique dans les deux clusters, si bien que les pods ne peuvent pas s'appeler directement. Deux flux circulent entre les clusters : la découverte sur TCP 6443 entre chaque istiod et l'API de l'autre cluster, et le trafic applicatif en TLS mutuel sur TCP 15443 entre les gateways east-west. Toutes les VIP proviennent du bloc VPC External IP 10.200.200.0/24 sur le load balancer NSX. En bas, une CA racine du lab signe une CA intermédiaire pour mesh-a et une pour mesh-b, chacune chargée comme secret cacerts avant l'installation d'Istio.](/images/what-istio-does-two-vks-clusters/fig-02-lab-topology.fr.svg)

| Élément | Valeur |
|---|---|
| Plateforme | VCF 9.1.2, un workload domain, Supervisor en mode réseau VPC |
| Clusters | `mesh-a` et `mesh-b`, Kubernetes 1.36, Antrea, un node de control plane et un worker chacun |
| Istio | Add-on Istio de Broadcom pour VKS, version 1.30, mode sidecar |
| Organisation du mesh | Chaque cluster exécute son propre `istiod` (multi-primary), chacun sur son propre réseau (`network-a`, `network-b`) |
| Application | `helloworld` v1 dans `mesh-a`, v2 dans `mesh-b`, même nom de Service dans les deux |
| Clients | Un pod `curl` pour les tests manuels et un pod `loadgen` qui envoie environ une requête par seconde |
| Métriques | Add-on Prometheus de Broadcom dans chaque cluster |

Les deux clusters se trouvent dans le même workload domain, mais ils se comportent comme deux sites. Leurs réseaux de pods sont privés, jamais annoncés, et utilisent la même plage d'adresses. Le pod `helloworld` a l'adresse 100.96.1.8 dans les deux clusters. Aucun pod d'un cluster ne peut joindre un pod de l'autre.

Trois éléments réunissent les clusters en un seul mesh :

1. **Une racine de confiance commune.** Une CA racine du lab signe une CA intermédiaire pour chaque cluster. Chaque `istiod` signe les certificats des workloads avec sa propre CA intermédiaire, et chaque sidecar fait confiance à la racine commune.
2. **La découverte.** Chaque `istiod` détient un token en lecture seule pour l'API Kubernetes de l'autre cluster. C'est ainsi que `mesh-a` apprend que `helloworld` s'exécute aussi dans `mesh-b`.
3. **Une gateway east-west par cluster.** C'est un proxy Envoy exposé sur une adresse de load balancer, et le trafic de l'autre cluster ne peut entrer que par elle.

## Une requête, six étapes

![Une requête de mesh-a vers helloworld-v2 dans mesh-b, en six étapes numérotées. Étape 1, dans mesh-a : le client exécute curl http://helloworld:5000/hello en HTTP en clair, sans certificat et sans savoir qu'un second cluster existe. Étape 2 : son sidecar choisit un endpoint dans la liste poussée par istiod, soit le pod local 100.96.1.8:5000, soit la gateway distante 10.200.200.34:15443. istiod surveille l'API des deux clusters, connaît chaque endpoint de helloworld et remplace les adresses IP des pods distants par l'adresse de la gateway distante. Étape 3 : le TLS mutuel commence au sidecar du client. Le certificat client est son identité, un nom SPIFFE sous cluster.local/ns/sample, et le SNI désigne le service cible. La connexion traverse le réseau routé sur TCP 15443, de VIP à VIP uniquement. Étape 4, dans mesh-b : la gateway east-west lit uniquement le SNI, transmet au bon pod et ne déchiffre pas. Étape 5 : le sidecar du serveur termine la session mTLS et vérifie l'identité de l'appelant par rapport aux politiques d'accès. Étape 6 : helloworld-v2 reçoit du HTTP en clair sur localhost depuis son sidecar et répond Hello version: v2. Les deux sidecars rapportent le nombre de requêtes, le code de réponse, la durée, le cluster source et le cluster de destination, ainsi que l'usage ou non du mTLS, et Prometheus collecte ces valeurs. Une note explique pourquoi le trafic passe par une gateway plutôt que de pod à pod : les deux clusters utilisent la même plage privée de pods, donc l'adresse IP d'un pod distant n'a aucun sens dans l'autre cluster. L'adresse de la gateway est routable, le SNI indique à la gateway quel service le client demande, et la vérification du certificat se fait toujours de bout en bout, de sidecar à sidecar. Une seconde rangée indique ce que chaque étape peut voir. L'application cliente voit sa requête et un nom de Service, sans certificat, cluster ni gateway. Le réseau et le firewall voient les VIP source et destination, le port 15443 et des octets TLS, mais ni la requête ni l'appelant. La gateway east-west voit quel service est demandé, mais ni la requête ni son contenu. Le sidecar serveur voit l'identité de l'appelant, la méthode, le chemin et le code de réponse. L'application serveur voit la requête venue de localhost, sans TLS ni code d'identité. Dans la version animée, un point parcourt le chemin et passe de l'ambre, HTTP en clair, au turquoise, TLS mutuel, entre les deux sidecars.](/images/what-istio-does-two-vks-clusters/fig-03-request-path.fr.svg)

La gateway de l'étape 4 ne voit jamais la requête. Elle lit le nom du service dans la négociation TLS et transmet le flux chiffré. La vérification du certificat se fait entre les deux sidecars, et l'identité de l'appelant est donc conservée pendant le trajet entre clusters.

Sans aucune règle, Istio traite les deux copies de `helloworld` comme un seul service et répartit les requêtes sur les deux. Dix appels depuis le pod `curl` de `mesh-a` renvoient un mélange de v1 et de v2 :

![Capture de terminal. Dix appels avec curl depuis le pod curl de mesh-a vers helloworld.sample:5000/hello. Les réponses alternent entre "Hello version: v1, instance: helloworld-v1" et "Hello version: v2, instance: helloworld-v2". Le même test depuis mesh-b renvoie aussi les deux versions. La liste des endpoints Envoy pour le service montre le pod local 100.96.1.8:5000 et l'adresse de la gateway east-west distante sur le port 15443.](/images/what-istio-does-two-vks-clusters/shot-cross-cluster-calls.png)

## Rôle 1 : le trafic

Le graphique ci-dessous couvre l'ensemble du test de trafic. Il provient du Prometheus de `mesh-a` et montre où sont allées les requêtes du pod `loadgen` de ce cluster, par cluster de destination et par version, sur 45 minutes.

![Graphique Prometheus de mesh-a, de 7:46 à 8:31 AM, heure de l'Est : débit de requêtes du pod loadgen, ventilé par cluster de destination et par version. Deux courbes comptent : mesh-a v1 et mesh-b v2. Jusqu'à 8:00, chacune porte environ 0,5 requête par seconde, une répartition égale. À 8:00, la règle de localité est appliquée : v1 monte à 1 requête par seconde et v2 tombe à zéro. Un premier arrêt bref de v1 vers 8:02 inverse les deux courbes pendant deux minutes. À 8:09, v1 est arrêtée de nouveau : v2 dans mesh-b prend tout le trafic jusqu'au retour de v1 à 8:15, qui le reprend. À partir de 8:19, la répartition 90/10 place v1 près de 0,9 et v2 près de 0,1. Après 8:25, la répartition est retirée et les deux courbes reviennent à une répartition égale.](/images/what-istio-does-two-vks-clusters/shot-traffic-phases.png)

### Rester en local, basculer au besoin

Répartir les appels sur deux clusters correspond rarement à ce que veut un opérateur. En général, le cluster local doit servir, et l'autre ne doit être utilisé que lorsque la copie locale a disparu. Dans Istio, il suffit d'une `DestinationRule` :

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

![Schéma animé du failover entre clusters, en boucle de 14 secondes. Dans mesh-a, le pod loadgen appelle helloworld une fois par seconde et son sidecar choisit la cible selon une DestinationRule avec failoverPriority et outlierDetection. La priorité 1 est helloworld-v1, la copie locale sur le même network. La priorité 2 est helloworld-v2 dans mesh-b, sur l'autre network, joint par la gateway east-west en 10.200.200.34:15443, en TLS mutuel. Le trafic va d'abord vers v1. Puis v1 est réduit à zéro et barré, et le trafic passe par la gateway vers v2. Puis v1 revient et le trafic lui est rendu. Une frise indique ce que la sonde a vu, en heure de l'Est le 14 décembre : réponses de v1 en local à 8:09:24, arrêt de v1 à 8:09:25, première réponse de mesh-b à 8:09:27 avec 0 requête en échec sur 105, puis retour de v1 et du trafic local à 8:15:31. L'animation ramène les 6 minutes du test à 14 secondes.](/images/what-istio-does-two-vks-clusters/fig-04-failover.fr.svg)

Une fois la règle appliquée dans les deux clusters, dix appels sur dix restent en local. La copie locale est ensuite arrêtée pendant qu'une sonde appelle le service plusieurs fois par seconde :

![Capture de terminal du test de failover dans mesh-a. Une sonde dans le pod curl appelle helloworld en boucle. Le déploiement helloworld-v1 est ramené à zéro réplique à 13:09:25 UTC, soit 8:09:25 AM, heure de l'Est. Les réponses précédentes sont toutes "Hello version: v1" avec HTTP 200. La première réponse "Hello version: v2" arrive à 13:09:27, elle aussi en HTTP 200. Le résumé indique 20 réponses de v1 et 85 de v2, et 0 requête sur 105 qui n'a pas renvoyé 200.](/images/what-istio-does-two-vks-clusters/shot-failover.png)

La première réponse de `mesh-b` arrive 2 secondes après la mise à zéro du déploiement, et aucune des 105 requêtes de la sonde n'échoue. Au retour de v1, le trafic lui revient dès l'appel suivant. Le client a gardé la même URL et le même code du début à la fin, et il n'a aucune logique de relance.

Les métriques donnent un décompte plus strict. Sur les 20 minutes qui couvrent les deux arrêts de v1, le générateur de charge a envoyé environ 1 170 requêtes et a reçu deux réponses HTTP 503. Le taux d'erreur habituel de cette application d'exemple est plus faible : 11 erreurs sur 29 000 requêtes pendant la nuit précédente. Les deux arrêts de v1 ont donc probablement coûté une ou deux requêtes déjà en cours au moment où le pod s'est arrêté. Une règle de relance dans un `VirtualService` les masquerait, et aucune n'est définie ici.

Ce test représente le cas facile, car Kubernetes retire le pod proprement et prévient Istio aussitôt. Un node en panne ou un processus bloqué est plus difficile à traiter, et la détection dépend alors des réglages de `outlierDetection`.

### Répartir par poids

Le deuxième usage classique est le déploiement progressif : envoyer une petite part du trafic vers une nouvelle version et l'observer. Ici, la nouvelle version se trouve dans l'autre cluster, ce qui ne change rien à la règle.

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

Les sous-ensembles `v1` et `v2` sont définis dans une `DestinationRule` à partir du label de pod `version`.

![Capture de terminal. La DestinationRule et le VirtualService sont appliqués dans mesh-a et mesh-b à 8:19 AM, avec le sous-ensemble v1 au poids 90 et le sous-ensemble v2 au poids 10. Quarante appels depuis le pod curl de mesh-a renvoient 33 réponses de v1 et 6 de v2. L'une des quarante commandes kubectl exec a dépassé le délai d'attente sur l'API du cluster avant d'envoyer sa requête.](/images/what-istio-does-two-vks-clusters/shot-traffic-split.png)

Trente-trois réponses sur 39 proviennent de v1, ce qui est proche de la cible 90/10 pour un échantillon aussi petit. Modifier les deux poids suffit à déplacer le trafic, sans rien redéployer.

## Rôle 2 : la sécurité

### Chiffrement et identité par défaut

Le mesh fonctionne en TLS mutuel strict : un sidecar refuse toute connexion qui ne présente pas un certificat signé sous la racine du mesh. Le lab active ce mode avec une seule valeur de l'add-on, `enableStrictMTLS`, qui crée un objet `PeerAuthentication` dans le namespace `istio-system`. Sans elle, les sidecars utilisent quand même le TLS mutuel entre eux, mais acceptent aussi les connexions en clair venant de pods extérieurs au mesh.

Chaque certificat porte un nom de la forme `spiffe://cluster.local/ns/<namespace>/sa/<service account>`. Ce nom est l'identité du workload. Il ne dépend ni de l'adresse IP du pod, ni de son node, ni de son cluster.

Le sidecar qui reçoit la requête enregistre ces deux informations pour chaque requête. Le tableau ci-dessous provient du Prometheus de `mesh-b` :

![Tableau Prometheus de mesh-b, avant toute règle d'accès. La requête additionne le débit de requêtes reçu par helloworld par cluster source, principal source, workload de destination, politique de sécurité de la connexion et code de réponse. Deux lignes : les requêtes vers helloworld-v2 depuis le cluster source mesh-a et depuis le cluster source mesh-b. Les deux lignes affichent connection_security_policy mutual_tls, le code de réponse 200 et le principal source spiffe://cluster.local/ns/sample/sa/default.](/images/what-istio-does-two-vks-clusters/shot-mtls-identity.png)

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

Le test ajoute un second pod `curl` dans un namespace nommé `outsider`, lui aussi dans `mesh-a` et lui aussi avec un sidecar. C'est un membre à part entière du mesh, avec un certificat valide, et seul son nom diffère.

![Capture de terminal. L'AuthorizationPolicy helloworld-callers, action ALLOW, est appliquée dans mesh-a et mesh-b à 8:25 AM. Dix appels depuis le pod curl du namespace outsider, identité cluster.local/ns/outsider/sa/default, renvoient tous "RBAC: access denied" avec HTTP 403. Dix appels depuis le pod curl du namespace sample, identité cluster.local/ns/sample/sa/default, renvoient 7 réponses de v1 et 3 de v2, toutes en HTTP 200.](/images/what-istio-does-two-vks-clusters/shot-authorization.png)

La réponse n'indique pas quelle copie a refusé. Le Prometheus de `mesh-b` le montre :

![Tableau Prometheus de mesh-b : débit de requêtes reçu par helloworld-v2, par cluster source, principal source, politique de sécurité de la connexion et code de réponse, pour les séries supérieures à zéro. Trois lignes, toutes avec connection_security_policy mutual_tls. Cluster source mesh-a avec le principal spiffe://cluster.local/ns/sample/sa/default, code de réponse 200. Cluster source mesh-b avec le même principal, code de réponse 200. Cluster source mesh-a avec le principal spiffe://cluster.local/ns/outsider/sa/default, code de réponse 403.](/images/what-istio-does-two-vks-clusters/shot-denied-by-identity.png)

Le sidecar de `helloworld-v2` dans `mesh-b` a refusé un appelant situé dans `mesh-a`, sur la seule base de son nom. Le Prometheus de `mesh-a` montre les mêmes refus au niveau de `helloworld-v1`. L'adresse IP source n'aurait servi à rien pour cette décision : quand la requête atteint `mesh-b`, elle provient du load balancer.

Un firewall réseau ne peut pas exprimer cette règle, car il ne voit que des adresses et des ports. Le mesh voit qui appelle et, pour HTTP, ce qui est demandé.

## Rôle 3 : l'observabilité

Chaque sidecar compte et chronomètre les requêtes qu'il traite et expose ces valeurs sur un port de métriques. Prometheus les collecte comme n'importe quelle autre cible :

![Page de santé des cibles Prometheus dans mesh-a, pool de collecte kubernetes-pods, 14 cibles sur 14 actives. La liste comprend la gateway east-west et les sidecars des pods curl et helloworld sur le port 15020 avec le chemin /stats/prometheus, ainsi qu'istiod sur le port 15014.](/images/what-istio-does-two-vks-clusters/shot-targets.png)

Tous les graphiques et tableaux de cet article proviennent de deux métriques, `istio_requests_total` et `istio_request_duration_milliseconds`. Leurs labels comprennent le workload source et le workload de destination, le cluster de chaque côté, le code de réponse, l'identité de l'appelant et l'usage ou non du TLS mutuel.

La latence est mesurée aux deux extrémités, ce qui répond à une inquiétude fréquente au sujet du saut entre clusters :

![Graphique Prometheus de mesh-a. Durée médiane des requêtes du pod loadgen sur deux heures, de 6:00 à 8:00 AM, heure de l'Est, en trois courbes : les appels vers mesh-a mesurés par le sidecar du client, les mêmes appels mesurés par le sidecar du serveur, et les appels vers mesh-b mesurés par le sidecar du client. Les trois courbes évoluent ensemble entre 190 et 240 ms.](/images/what-istio-does-two-vks-clusters/shot-latency.png)

La médiane est d'environ 210 ms pour la v1 locale comme pour la v2 distante, et la mesure côté serveur de v1 suit la même courbe. Le temps est passé dans l'application d'exemple. Le passage par la gateway de l'autre cluster reste à quelques millisecondes de l'appel local.

Le test de failover a montré un autre coût. Pendant que `helloworld-v2` servait seule les deux clusters, sa médiane est montée à environ 300 ms, et la limite venait de l'application d'exemple elle-même. Un plan de failover doit donc dimensionner le site restant pour la charge complète.

Sur VKS, VCF Operations installe déjà l'add-on Prometheus de Broadcom dans chaque cluster, avec seulement les exporters activés. Activer le serveur Prometheus pour les deux clusters du mesh a demandé de modifier quelques valeurs. La configuration de collecte par défaut prend en compte les sidecars sans aucun réglage propre à Istio.

## Ce que cela coûte

| Coût | Dans le lab |
|---|---|
| Un sidecar dans chaque pod | Environ 40 MiB de mémoire et 15 à 20 millicores chacun, à une requête par seconde |
| Un control plane par cluster | `istiod` utilise environ 75 MiB et 13 millicores avec une poignée de workloads |
| Une couche de plus à diagnostiquer | Un appel refusé peut désormais venir d'un firewall, d'une network policy ou du mesh |
| Des certificats à gérer | Une CA racine et une CA intermédiaire par cluster, créées avant l'installation |

Istio ne remplace pas les couches situées en dessous. Antrea applique toujours les network policies Kubernetes sur les adresses des pods, et le firewall VPC de NSX filtre toujours ce qui entre dans le cluster et ce qui en sort. Le mesh ajoute par-dessus l'identité et la connaissance de HTTP.

## Ce que Broadcom prend en charge

L'add-on Istio fait partie de VKS et bénéficie du support. Son périmètre est plus étroit que celui d'Istio upstream :

- Dans un seul cluster, le mode sidecar et le mode ambient sont tous deux disponibles.
- Entre clusters, seul le mode sidecar est pris en charge, avec les clusters sur des réseaux distincts et une CA racine commune.
- Seul un ensemble fixe de valeurs peut être modifié. Il n'y a ni IstioOperator ni surcharge Helm.
- L'add-on installe `istiod` avec ses noms de mesh, de cluster et de réseau. La CA commune, les gateways east-west et les secrets de découverte sont des étapes upstream réalisées à la main.

## État actuel

Le mesh fonctionne sur deux clusters dans un seul workload domain. La même conception s'applique à deux workload domains, chacun avec son propre vCenter, son NSX Manager et son Supervisor : seules les adresses de load balancer doivent être routées entre eux. Ce passage est la prochaine étape pour ce lab.

## Sources

- [Istio architecture](https://istio.io/latest/docs/ops/deployment/architecture/)
- [Install multi-primary on different networks](https://istio.io/latest/docs/setup/install/multicluster/multi-primary_multi-network/)
- [DestinationRule reference](https://istio.io/latest/docs/reference/config/networking/destination-rule/)
- [AuthorizationPolicy reference](https://istio.io/latest/docs/reference/config/security/authorization-policy/)
- [Istio standard metrics](https://istio.io/latest/docs/reference/config/metrics/)
- [Configure Istio multi-clusters on VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-0/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/installing-standard-packages-on-tkg-cluster-using-tkr-for-vsphere-8-x/installaing-and-using-istio/using-istio/configure-istio-multi-clusters.html)
- [Istio Package Reference for VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vsphere-supervisor-services-and-standalone-components/latest/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/standard-package-reference/istio-package-reference.html)
- [VKS Add-ons release notes 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vks-addons-release-notes.html)
