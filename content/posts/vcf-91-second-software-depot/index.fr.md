---
title: "VCF 9.1 : un software depot local pour une instance VCF dans une autre région"
date: 2026-12-22
description: "Dans un fleet VCF 9.1, chaque instance tire ses binaires du software depot de la première instance. Ce runbook donne à une deuxième instance, située dans une autre région, son propre software depot, pointé vers une appliance offline depot locale, pour que les mises à niveau ne traversent plus le WAN."
summary: "Un fleet VCF 9.1 a par défaut un seul software depot, sur la première instance. Ce runbook ajoute une deuxième appliance offline depot dans la région distante, déploie un software depot secondaire dans l'instance VCF distante depuis VCF Operations, puis le pointe vers l'appliance locale. Un schéma, six étapes, et les vérifications qui montrent où passe le trafic."
tags: ["VCF 9.1", "Offline depot", "ODA", "Software depot", "VCF Operations"]
categories: ["Runbooks"]
showToc: true
tocOpen: false
images: ["/images/second-software-depot/fig-01-depot-b.fr.svg"]
params:
  seoDescription: "Runbook : donner à une instance VCF 9.1 distante son propre software depot secondaire, pointé vers une appliance offline depot locale, pour garder les binaires hors du WAN."
---

Dans un fleet VCF 9.1, chaque instance tire ses binaires d'un seul software depot, celui de la première instance. Dès qu'une deuxième instance se trouve dans une autre région, chaque mise à niveau fait passer par le WAN une ISO vCenter de 9,7 Go et une appliance NSX de 8,3 Go ([tailles](https://blogs.vmware.com/cloud-foundation/2026/11/16/building-a-vcf-9-1-installer-depot-offline-without-a-download-token/)). La solution est un deuxième software depot dans l'instance distante, pointé vers un offline depot de la même région.

Le premier offline depot est supposé déjà fonctionnel ([billet sur la migration d'ODA](/fr/posts/vcf-91-offline-depot-migration/)).

*Les étapes 4 et 5 suivent la documentation de Broadcom et n'ont pas encore été testées en lab.*

## Deux choses s'appellent depot

L'offline depot est le serveur web que vous construisez : l'Offline Depot Appliance (ODA) sur Holodeck. Le software depot est un service de VCF 9.1 qui sert de proxy vers lui pour les instances qui lui sont affectées.

| | Offline depot (ODA) | Software depot |
|---|---|---|
| Qui le construit | Vous | VCF Operations le déploie |
| Où il tourne | Une VM sur votre réseau | Un pod sur le VCF services runtime |
| Qui lui parle | Le software depot | SDDC Manager, vCenter et le fleet lifecycle |
| Combien | Autant que vous en construisez | Un par fleet par défaut, plus des depots secondaires au besoin. Un seul affecté par instance. |

## Ce qui change pour l'instance B

L'instance B rejoint le fleet sur le software depot A, qui tire de l'ODA A. Après le changement, elle tire du software depot B, qui tire de l'ODA B.

![Deux zones en pointillé côte à côte. À gauche, la région A, déjà en place : l'ODA A alimente le software depot A, le depot de niveau fleet dans l'instance VCF A, qui sert SDDC Manager, vCenter et VCF Operations. À droite, la région B, ajoutée dans ce billet : l'ODA B, construit comme l'ODA A et rempli depuis lui par un trait marqué étape 2, alimente le software depot B dans l'instance VCF B, qui sert SDDC Manager et vCenter de l'instance B. Le lien entre l'ODA B et le software depot B porte les étapes 3 et 5 : joignable depuis le pool IP du runtime, mode Offline Depot avec l'URL de l'ODA B. Un trait pointillé de VCF Operations, dans l'instance A, vers le software depot B est l'étape 4, le déploiement.](/images/second-software-depot/fig-01-depot-b.fr.svg)

Les éléments en gris existent déjà. Les numéros sont ceux des étapes ci-dessous.

Le seuil que donne Broadcom pour un depot secondaire est une latence de plus de 150 ms vers le depot de la première instance ([Deploy a Secondary Software Depot Instance](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/manual-adding-vcf-components-post-deployment/deploy-an-additional-software-depot.html)). Si l'instance B n'est pas encore déployée, montez-la avec son VCF Installer pointé vers l'ODA B, puis suivez les mêmes étapes.

## Étape 1 : construire l'ODA B

Même construction que l'ODA A, avec quatre différences :

- Réseau : joignable depuis le pool IP du VCF services runtime de l'instance B. C'est le pod du software depot qui ouvre la connexion, donc les règles de pare-feu prévues pour SDDC Manager ne la couvrent pas ([KB 449100](https://knowledge.broadcom.com/external/article/449100/vcf-91-component-installation-fails-with.html)).
- DNS : enregistrements direct et inverse, par exemple `oda-b.site-b.vcf.lab`.
- Skip Binary Download : coché. L'ODA B est rempli depuis l'ODA A.
- Protocole : le même que l'ODA A. Par défaut, HTTP sur le port 80, sans authentification.

## Étape 2 : remplir l'ODA B depuis l'ODA A

Clonez l'ODA A vers l'ODA B avec le [runbook de migration d'ODA](/fr/posts/vcf-91-offline-depot-migration/), étapes 0 à 5 : la copie par `scp`, les droits sur les fichiers et nginx sur le port 80. Rien n'est téléchargé de nouveau chez Broadcom.

**Depuis la région B**, attendez `200` :

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://oda-b.site-b.vcf.lab/PROD/metadata/manifest/v1/vcfManifest.json
```

## Étape 3 : ouvrir le chemin depuis l'instance B

Vérifiez que le pool IP du runtime de l'instance B joint l'ODA B sur le port 80 ou 443, que le nom se résout, et que le VCF services runtime tourne (**Build → Lifecycle → VCF Management → Components**).

En HTTP simple, il n'y a rien à faire côté certificat. En HTTPS, le certificat doit porter le FQDN et l'IP en SAN ([KB 438066](https://knowledge.broadcom.com/external/article/438066)), et la procédure de Broadcom l'importe d'abord dans SDDC Manager B, en root :

```bash
openssl s_client -connect oda-b.site-b.vcf.lab:443 -showcerts </dev/null | openssl x509 -out /tmp/oda-b.crt
STOREPASS=$(cat /etc/vmware/vcf/commonsvcs/trusted_certificates.key)
keytool -importcert -alias oda_b -file /tmp/oda-b.crt \
  -keystore /etc/vmware/vcf/commonsvcs/trusted_certificates.store -storepass "$STOREPASS" -noprompt
systemctl restart lcm
```

## Étape 4 : déployer le software depot B

Le déploiement affecte aussi le depot à l'instance ([Deploy a Secondary Software Depot Instance](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/manual-adding-vcf-components-post-deployment/deploy-an-additional-software-depot.html)).

1. Dans VCF Operations, avec un compte Administrator, allez dans **Build → Lifecycle → VCF Management**.
2. Dans l'onglet **Components**, choisissez **Add Component → Software depot**.
3. Choisissez une version et l'instance B.
4. Cliquez sur **Deploy**.

L'instance B utilise maintenant le software depot B, qui n'a pas encore de source.

## Étape 5 : pointer le software depot B vers l'ODA B

1. Allez dans **Build → Software Depot**, choisissez le software depot B et cliquez sur **Edit**.
2. Choisissez **Offline Depot** et cliquez sur **Next**.
3. Entrez l'URL de l'ODA B, par exemple `http://oda-b.site-b.vcf.lab`. Activez **Authentication** seulement si l'ODA B l'exige.
4. Cliquez sur **Finish**.

Si l'assistant refuse le HTTP simple, passez par l'API ([William Lam](https://williamlam.com/2026/05/vcf-9-1-new-http-offline-depot-support-for-vcf-installer-fleet-depot-service.html)). Le FQDN du depot est affiché sur la page **Build → Software Depot**.

```
POST https://<vcf-management-services-fqdn>/api/v1/identity/token
     form: grant_type=password, username, password      -> access_token

PUT  https://<software-depot-B-fqdn>/depot-service/api/depot/v1/connectivity
     Authorization: Bearer <access_token>
     {"depotConfiguration":{"depotType":"OFFLINE","url":"http://oda-b.site-b.vcf.lab:80"}}
```

## Étape 6 : vérifier que l'instance B tire de l'ODA B

- [ ] **Build → Software Depot** montre le software depot B en mode Offline Depot, avec l'URL de l'ODA B.
- [ ] Sur l'ODA B, `tail -f /var/log/nginx/access.log` montre des requêtes venant du pool IP du runtime de l'instance B quand vous rafraîchissez le depot ou téléchargez un bundle.
- [ ] Sur SDDC Manager B, `grep content-gateway /var/log/vmware/vcf/lcm/lcm-debug.log | tail` montre des requêtes avec une réponse 200 ([KB 452142](https://knowledge.broadcom.com/external/article/452142/metadata-sync-task-for-depot-in-sddc-man.html)).
- [ ] Le journal d'accès de l'ODA A ne montre rien de nouveau venant de l'instance B.

## Revenir en arrière, et partager le depot

Les deux passent par l'onglet **Components** : ouvrez le **Software depot** d'une instance, puis **Actions → Assign to VCF Instance** ([Assign a Software Depot to VCF Instances](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/lifecycle-management/binary-management-for-vmware-cloud-foundation/add-the-fleet-depot-service-to-vcf-instances.html)). Affectez le depot A à l'instance B pour revenir en arrière. Affectez le depot B à une autre instance de la région B pour le partager.

Pour une nouvelle version ou un correctif, refaites l'étape 2.

## Quand la synchronisation échoue

| Symptôme | Cause probable | Correctif |
|---|---|---|
| `VCFMS-PRECHECK-URL-003` avec un 404 | Le pool IP du runtime ne joint pas l'ODA | Ouvrir le pare-feu ([KB 449100](https://knowledge.broadcom.com/external/article/449100/vcf-91-component-installation-fails-with.html)) |
| Connecté, mais aucune version listée | Certificat HTTPS sans SAN | Le réémettre ([KB 438066](https://knowledge.broadcom.com/external/article/438066)) |
| 403 ou 404 sur les bundles | Propriétaire ou droits sur `PROD` | Refaire l'étape 2 ([KB 452800](https://knowledge.broadcom.com/external/article/452800/permissions-and-bundlenotfoundexception.html)) |
| La synchronisation ESX va vers le mauvais depot | HTTP réglé par l'ancien fichier de propriétés | Passer par l'API ([KB 441579](https://knowledge.broadcom.com/external/article/441579/esxi-component-synchronization-fails-con.html)) |

## Références

- [Binary Management for VMware Cloud Foundation 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/lifecycle-management/binary-management-for-vmware-cloud-foundation.html)
- [Configure a Software Depot Connection Mode](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/lifecycle-management/binary-management-for-vmware-cloud-foundation/connect-sddc-manager-to-a-software-depot-for-downloading-bundles.html)
- [Holodeck Offline Depot Appliance](https://vmware.github.io/Holodeck/offline_depot)
