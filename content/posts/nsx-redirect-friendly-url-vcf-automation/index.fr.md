---
title: "Une URL conviviale pour VCF Automation : pourquoi un CNAME échoue et une redirection NSX fonctionne"
date: 2026-12-03
description: "Les utilisateurs métier veulent taper un nom comme automation-dev.company.com plutôt que le nom d'hôte d'infrastructure du cluster Automation. Un CNAME DNS vers la VIP existante a été testé dans le lab avec VCF Automation 9.1. Il échoue deux fois : d'abord sur le certificat, puis avec une erreur HTTP 404, car l'ingress ne sert que son propre FQDN. Un petit load balancer NSX qui répond uniquement par une redirection HTTP donne aux utilisateurs le nom convivial sans toucher au produit. Le billet couvre la construction, les objets NSX, les pièges rencontrés en route et ce qu'il faut attendre d'un parc Aria Automation 8.x."
summary: "Un CNAME vers la VIP de VCF Automation donne une erreur de certificat, puis une 404 : l'ingress ne sert que le FQDN configuré. Un virtual server NSX L7 sur sa propre VIP, avec un certificat pour le nom convivial et une seule règle de redirection, envoie les utilisateurs vers la vraie URL sans rien changer dans Automation. Construction en lab sur NSX 9.1.1, avec les objets, les tests curl et les pièges : les edges Small ne font pas tourner le load balancer, un edge neuf peut échouer à son premier enregistrement, et le contrôle d'admission HA peut refuser de démarrer des edges qui ont une réservation CPU."
tags: ["VCF 9.1", "VCF Automation", "Aria Automation", "NSX", "Load Balancer", "DNS", "Certificats", "Notes de terrain"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/nsx-redirect-friendly-url-vcf-automation/fig-05-nsx-virtual-servers.webp"]
params:
  seoDescription: "Pourquoi un CNAME vers la VIP de VCF Automation échoue (certificat, puis 404) et comment une redirection L7 NSX offre une URL conviviale aux utilisateurs."
---

Les portails d'automatisation portent souvent des noms d'infrastructure : un FQDN de cluster construit à partir d'un code de site, d'un rôle et d'un numéro. Les administrateurs les lisent sans peine. Les utilisateurs métier et les développeurs qui ouvrent le portail une fois par semaine s'y retrouvent moins bien, et ils demandent vite si le portail pourrait aussi répondre sur un nom comme `automation-dev.company.com`, sans toucher aux noms d'infrastructure.

La première idée est en général un CNAME DNS du nom convivial vers la VIP du load balancer existant. Dans le lab, ce CNAME échoue. La solution qui fonctionne est un petit load balancer NSX dont le seul rôle est de rediriger le nom convivial vers le vrai nom.

Le schéma montre le chemin de la redirection, du nom convivial tapé dans le navigateur jusqu'à la page de connexion de VCF Automation sur le vrai FQDN.

![Vue logique de la redirection. En haut, cinq étapes numérotées : 1 l'utilisateur ouvre https://automation.site-a.vcf.lab ; 2 le DNS répond avec l'enregistrement A 10.1.240.10, la VIP de redirection, pas un CNAME ; 3 un virtual server NSX L7 termine le TLS avec le certificat du nom convivial et sa règle sur le header Host renvoie un 302 ; 4 le navigateur suit Location vers https://auto-a.site-a.vcf.lab/ ; 5 VCF Automation affiche la page de connexion sur le vrai FQDN avec un certificat de confiance. En bas à gauche, le nouveau service de redirection dans NSX 9.1.1 : enregistrement DNS, certificat de la CA du lab, tier-1 t1-lb-automation avec un load balancer Small sur un edge Medium et la VIP dans 10.1.240.0/28, et les deux virtual servers sur 10.1.240.10 avec la règle de redirection, sans server pool. Une flèche 302 en pointillés mène en bas à droite, VCF Automation 9.1 inchangé : DNS de auto-a, un ingress qui route sur le header Host et ne sert que auto-a, et ce qui reste lié au vrai FQDN : SAN du certificat, redirect_uri et issuer OAuth, routage de l'ingress. Un bandeau jaune résume ce que le lab a montré.](/images/nsx-redirect-friendly-url-vcf-automation/fig-01-redirect-logical.fr.svg)

## La réponse courte

| Approche | Résultat dans le lab | Changement dans Automation |
|---|---|---|
| CNAME vers la VIP d'Automation | Erreur de certificat, puis HTTP 404 sur tous les chemins | Aucun, et aucun changement dans Automation ne réglerait le problème |
| Nom convivial sur sa propre VIP NSX, redirection HTTP | 302 vers la vraie URL, la connexion fonctionne, certificat approuvé | Aucun |
| Renommer le FQDN d'Automation | Non testé : le certificat, l'identité, Lifecycle et chaque intégration dépendent du FQDN | Important, avec une fenêtre d'interruption |

## Le lab

Le lab fait tourner VCF 9.1 dans Holodeck. VCF Automation 9.1 répond sur `auto-a.site-a.vcf.lab` (10.1.1.70). Son certificat, émis par la VMCA du vCenter, ne contient que ce nom et cette IP dans son SAN. La redirection repose sur des objets locaux du Local Manager NSX 9.1.1 du domaine de workload, qui fait partie d'une NSX Federation. Le nom convivial utilisé pour le test est `automation.site-a.vcf.lab`.

La même question se pose sur Aria Automation 8.x, où trois appliances sont placées derrière la VIP d'un load balancer externe. VCF Automation 9.1 tourne sur sa propre plateforme Kubernetes avec une VIP intégrée : il représente la famille de produits, sans reproduire un cluster 8.x. Les deux ont en commun la partie testée ici : un seul FQDN dans le certificat, dans la redirect URI OAuth et dans l'ingress.

## Test 1 : un CNAME vers la VIP d'Automation

Un CNAME `automation-cname.site-a.vcf.lab` pointant vers `auto-a.site-a.vcf.lab` a été ajouté dans le DNS du lab. Le navigateur du jumphost fait confiance à la racine VMCA du vCenter qui a signé le certificat d'Automation, donc le vrai nom s'affiche sans avertissement. L'alias, lui, provoque une erreur de certificat :

![Chrome affiche « Votre connexion n'est pas privée » pour https://automation-cname.site-a.vcf.lab avec l'erreur NET::ERR_CERT_COMMON_NAME_INVALID.](/images/nsx-redirect-friendly-url-vcf-automation/fig-02-cname-cert-warning.webp)

C'était attendu, puisque le certificat ne nomme que `auto-a`. Une fois l'avertissement passé, la page renvoie une 404 :

![Chrome affiche « Impossible de trouver la page automation-cname.site-a.vcf.lab », HTTP ERROR 404, sur le chemin /automation.](/images/nsx-redirect-friendly-url-vcf-automation/fig-03-cname-404.webp)

L'ingress placé devant VCF Automation route selon le header HTTP `Host` et ne sert que son FQDN configuré. Chaque chemin essayé sous l'alias répond 404. C'est aussi le cas de `/automation` sur l'IP seule et d'une requête avec un header `Host` réécrit :

| Chemin | `auto-a.site-a.vcf.lab` | Alias CNAME |
|---|---|---|
| `/` | 301 | 404 |
| `/automation` | 200 | 404 |
| `/provider` | 301 | 404 |
| `/tenant/` | 302 | 404 |
| `/oidc/` | 302 | 404 |

Chaque code du tableau vient d'un appel `curl` de cette forme. **Saisi sur le jumphost :**

```text
$ curl -sk -o /dev/null -w "%{http_code}" https://automation-cname.site-a.vcf.lab/automation
404
```

`-s` masque la progression, `-k` ignore la vérification du certificat (l'alias n'est pas dans le certificat), `-o /dev/null` jette le corps de la page et `-w "%{http_code}"` n'affiche que le code HTTP.

Ajouter l'alias au certificat supprimerait l'avertissement, mais la 404 resterait. La connexion est elle aussi liée à ce seul FQDN : la requête OAuth envoyée par le portail porte `redirect_uri=https://auto-a.site-a.vcf.lab/automation` et l'émetteur (issuer) `auto-a.site-a.vcf.lab`.

## Test 2 : une redirection sur sa propre VIP NSX

Cette approche ne touche pas à Automation. Le nom convivial reçoit sa propre petite VIP sur un load balancer NSX, avec son propre certificat, et cette VIP répond à chaque requête par une redirection vers la vraie URL. Les utilisateurs tapent le nom convivial ou l'enregistrent dans leurs favoris, puis la barre d'adresse affiche le vrai nom.

### Les objets NSX

| Objet | Nom | Paramètres |
|---|---|---|
| Gateway tier-1 | `t1-lb-automation` | Reliée au tier-0 existant, annonce de routes pour les subnets connectés et les VIP de LB |
| Segment | `seg-lb-automation` | `10.1.240.0/28`, connecté au tier-1 |
| Load balancer | `lb-automation` | Small, rattaché au tier-1 |
| Certificat | `automation-friendly-name` | CN et SAN `automation.site-a.vcf.lab`, signé par une CA du lab |
| Profil d'application | `http-friendly-redirect` | HTTP |
| Virtual server | `vs-automation-friendly-443` | L7 HTTP, 10.1.240.10:443, SSL client avec le profil default-balanced et le certificat ci-dessus, sans server pool |
| Virtual server | `vs-automation-friendly-80` | L7 HTTP, 10.1.240.10:80, même règle |
| DNS | `automation.site-a.vcf.lab` | Enregistrement A vers 10.1.240.10 |

Aucun des deux virtual servers n'a besoin de server pool, puisqu'aucune requête n'est transmise. Tout le comportement tient dans une seule règle, dans la phase HTTP forwarding. **Extrait de l'objet virtual server dans l'API Policy NSX du Local Manager (la même liste `rules` sur les deux virtual servers) :**

```json
"rules": [
  {
    "display_name": "friendly-to-canonical",
    "phase": "HTTP_FORWARDING",
    "match_strategy": "ANY",
    "match_conditions": [
      {
        "type": "LBHttpRequestHeaderCondition",
        "header_name": "Host",
        "header_value": "automation.site-a.vcf.lab",
        "match_type": "STARTS_WITH",
        "case_sensitive": false
      }
    ],
    "actions": [
      {
        "type": "LBHttpRedirectAction",
        "redirect_status": "302",
        "redirect_url": "https://auto-a.site-a.vcf.lab/"
      }
    ]
  }
]
```

Avec `STARTS_WITH`, la règle reconnaît aussi un header `Host` qui contient un port. Avec une VIP par nom convivial, la condition pourrait disparaître. La garder permet à plusieurs noms conviviaux de partager une VIP, avec une règle chacun. Utilisez 302 pendant les tests et passez à 301 une fois la cible définitive, car les navigateurs gardent une 301 en cache.

Dans l'interface de NSX Manager, le load balancer se trouve sur son propre tier-1 :

![NSX Load Balancing, onglet Load Balancers, sous une bannière qui recommande Avi Load Balancer : lb-automation, Server Load Balancer, Small, rattaché à t1-lb-automation, deux virtual servers, statut Success.](/images/nsx-redirect-friendly-url-vcf-automation/fig-04-nsx-lb-service.webp)

Les deux virtual servers partagent la VIP :

![Virtual Servers NSX filtrés sur « friendly » : vs-automation-friendly-443 et vs-automation-friendly-80, tous deux en 10.1.240.10, L7 HTTP, sur lb-automation, sans server pool.](/images/nsx-redirect-friendly-url-vcf-automation/fig-05-nsx-virtual-servers.webp)

Le virtual server 443 porte le profil d'application, la configuration SSL et l'unique règle de la phase request forwarding :

![La ligne vs-automation-friendly-443 dépliée : profil d'application http-friendly-redirect, persistance désactivée, configuration SSL définie, et Load Balancer Rules avec 1 règle dans la phase Request Forwarding et 0 dans les autres phases.](/images/nsx-redirect-friendly-url-vcf-automation/fig-06-nsx-vs-rules.webp)

### Le résultat

Les deux ports répondent par la redirection, et le certificat est validé par la CA du lab. **Saisi sur le jumphost :**

```text
$ curl -sI http://automation.site-a.vcf.lab/
HTTP/1.1 302 Moved Temporarily
Location: https://auto-a.site-a.vcf.lab/

$ curl -sI --cacert demo-ca.crt https://automation.site-a.vcf.lab/
HTTP/1.1 302 Moved Temporarily
Location: https://auto-a.site-a.vcf.lab/
```

`-I` ne demande que les headers de la réponse, et `--cacert demo-ca.crt` vérifie le certificat avec le fichier de la CA du lab (`demo-ca.crt` dans le répertoire courant) au lieu du magasin de confiance du système.

Dans le navigateur, `https://automation.site-a.vcf.lab/` mène à la page de connexion de VCF Automation, avec un certificat approuvé à chaque étape :

![Chrome sur la page de connexion de VCF Automation (Organization name, Continue) à l'adresse auto-a.site-a.vcf.lab/login, atteinte en ouvrant le nom convivial.](/images/nsx-redirect-friendly-url-vcf-automation/fig-07-friendly-lands-login.webp)

Automation n'a pas été modifié. Son certificat et ses paramètres d'identité restent tels quels, donc rien n'est à refaire au prochain upgrade ou au prochain renouvellement de certificat.

## Les pièges rencontrés en route

**Les edges Small ne font pas tourner le load balancer NSX.** Les edges du domaine de workload de ce lab sont en taille Small. Le load balancer a été créé sans erreur, mais son statut est resté UNKNOWN. La solution a été un edge Medium (4 vCPU, 8 Go), `edge-lb-01a`, dans son propre cluster d'edges à un seul node, réservé au tier-1 de la redirection. Le tier-1 peut se trouver sur un autre cluster d'edges que le tier-0 ; le trafic entre les deux passe par l'overlay.

**Un edge neuf peut échouer à son premier enregistrement.** Sur un hôte chargé, le nouvel edge a démarré, a tenté de s'enregistrer, a écrit `NAPI server is not ready, unable to register with manager` dans ses logs et n'a pas réessayé. NSX l'a affiché en `REGISTRATION_PENDING` pendant une demi-heure environ. Un redémarrage de la VM edge a relancé l'enregistrement, qui a abouti en quelques minutes.

**Le contrôle d'admission HA peut refuser des edges NSX.** Des edges déployés avec une réservation CPU (4200 MHz chacun ici) peuvent être refusés à la mise sous tension quand les réservations du cluster sont déjà épuisées : `Insufficient resources to satisfy configured failover level for vSphere HA`. Le nouvel edge a été déployé sans réservation. Pour les edges existants, il a fallu baisser la réservation avant qu'ils redémarrent.

**La VIP a besoin d'une route.** Le tier-0 de ce lab ne redistribue que les routes connectées et statiques des tier-1, pas les VIP de LB. Placer la VIP dans un segment connecté au tier-1 (`10.1.240.0/28`, VIP `.10`) suffit à l'annoncer sans toucher au tier-0. L'autre option consiste à activer la redistribution des VIP de LB sur le tier-0.

**NSX recommande Avi.** L'interface de NSX Manager affiche une bannière qui recommande Avi Load Balancer. Le load balancer NSX sait toujours porter un virtual server qui ne fait que de la redirection, et la même règle devrait se transposer en virtual service Avi avec une politique de redirection HTTP.

## Ce qu'il faut attendre d'un parc Aria Automation 8.x

Aria Automation 8.x n'a pas été testé ici. Les résultats du lab correspondent à la façon dont un cluster 8.x est construit : un FQDN de load balancer fixé au déploiement, un certificat dont le SAN contient ce FQDN et les noms des nodes, et un enregistrement Identity Manager (Workspace ONE Access) avec des redirect URIs sur ce FQDN. Un CNAME vers la VIP hérite de ces trois éléments. Résultat attendu pour chaque approche :

- **CNAME seul :** un avertissement de certificat, puis une connexion qui échoue parce que la redirect URI ne correspond pas, ou qui renvoie les utilisateurs vers le FQDN d'infrastructure.
- **CNAME avec un SAN supplémentaire :** l'avertissement disparaît, mais le lien avec l'identité reste. Chaque renouvellement de certificat via Aria Suite Lifecycle doit conserver le SAN supplémentaire.
- **VIP de redirection :** devrait se comporter comme dans le lab, puisque la redirection n'atteint jamais les appliances. Sur NSX, il faut un virtual server L7 sur une IP distincte, car un virtual server L4 TCP et un virtual server L7 HTTP ne peuvent pas partager la même IP et le même port.
- **Renommer le FQDN du cluster :** un changement planifié, à préparer avec le support Broadcom.

Pour les utilisateurs, le nom convivial devient le point d'entrée et le favori. Les équipes de support devraient continuer à citer le vrai FQDN, celui que la barre d'adresse affiche une fois la redirection faite.

## Nettoyage

Tout ce qui a été construit pour le test peut être supprimé dans l'ordre inverse : les enregistrements DNS, les deux virtual servers, le load balancer, le profil d'application, le certificat, le segment, le tier-1, le cluster d'edges et l'edge Medium. La redirection elle-même n'a rien changé d'autre dans NSX ni dans Automation.
