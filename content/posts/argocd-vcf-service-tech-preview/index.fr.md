---
title: "Argo CD comme VCF Service : prise en main de la tech preview de VCF 9.1.1"
date: 2026-10-22
description: "VCF 9.1.1 livre Argo CD comme VCF Service : un tenant commande une instance dans VCF Automation et se connecte en SSO. Le remplacement du Supervisor Service installé depuis vCenter dans un lab Holodeck, la reprise des applications en cours d'exécution, et les six choses qui ont fait perdre du temps."
summary: "Dans VCF 9.1.1, Argo CD devient un VCF Service (tech preview) : installé une fois depuis VCF Automation, commandé par le tenant comme un namespace ou une VM, avec le SSO de VCF Automation au lieu d'un mot de passe admin partagé, et des objets ManagedEntity au lieu de tokens de cluster. La migration depuis l'ancien Supervisor Service, le YAML, la démo, et les problèmes rencontrés."
tags: ["VCF 9.1.1", "Argo CD", "GitOps", "VCF Automation", "VKS", "Supervisor", "Tech preview", "Holodeck"]
categories: ["Notes"]
showToc: true
tocOpen: false
params:
  seoDescription: "Argo CD comme VCF Service dans VCF 9.1.1 : commandé depuis VCF Automation avec SSO, migré depuis le Supervisor Service, et six problèmes qui ont coûté du temps."
---

Dans VCF 9.1.1, Argo CD devient un **VCF Service** (tech preview) qu'un tenant commande dans VCF Automation comme il commande un namespace ou une VM, et auquel il se connecte avec son compte VCF Automation. Sur le premier workload domain du lab, ce service a remplacé en une journée l'Argo CD installé depuis vCenter. Les applications en cours d'exécution ont été reprises sans redéploiement.

Le point de départ, la version installée depuis vCenter, est décrit dans [GitOps sur VCF 9.1 : ce que demande vraiment l'Argo CD Supervisor Service](/fr/posts/gitops-argocd-vcf-91/), et ce billet s'en tient à ce qui change quand le même package passe par VCF Automation.

## Ce qui a changé

Jusqu'ici, Argo CD sur VCF était un **Supervisor Service** qu'un administrateur vSphere installait Supervisor par Supervisor depuis vCenter. Chaque instance avait son propre compte local `admin`, et l'équipe plateforme distribuait les mots de passe. Dans la 9.1.1, le même package (`argocd-service.vsphere.vmware.com`, version 1.2.0) s'installe depuis **VCF Automation** et l'instance est créée par l'API de VCF Automation, ce qui la rattache au modèle de tenants de VCF Automation : org, projet, région, authentification unique et comptes de service.

|  | Supervisor Service (avant) | VCF Service (tech preview 9.1.1) |
| --- | --- | --- |
| Installé depuis | vCenter, par Supervisor | portail Provider de VCF Automation, tous les Supervisors d'un coup |
| Instance créée par | l'administrateur vSphere, API du Supervisor | le tenant, API de VCF Automation (ou Build & Deploy → Services → GitOps) |
| Connexion | `admin` local + mot de passe | SSO de VCF Automation (OIDC), `vcf argocd login --sso` |
| Qui peut l'utiliser | quiconque a le mot de passe | les utilisateurs de VCF Automation, associés à des rôles Argo CD |
| Clusters | des Secrets avec des tokens | des objets `ManagedEntity`, aucun token à manipuler |

## Le lab

Un Holodeck VCF 9.1 imbriqué (site A) sur deux serveurs Dell. Org `holo-east`, région `east-1`, un workload domain avec un Supervisor et deux clusters VKS (`demo-vks-cluster`, `overlay-public`). Le repo Git est [github.com/sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops), et tout ce qui figure dans ce billet se trouve dans `platform/argocd-vcfa/`.

## Pourquoi c'est important

Argo CD cesse d'être une installation à part avec un mot de passe partagé et devient un service offert aux tenants du cloud privé.

**Libre-service pour les tenants.** Un administrateur d'org crée une instance depuis **Build & Deploy → Services → GitOps** ou avec un seul fichier YAML, sans ticket à l'équipe vSphere.

![Un administrateur d'org crée l'instance Argo CD depuis le portail ou un fichier YAML](/images/argocd-tp/why-self-service.svg)

Il n'y a plus qu'une seule connexion. L'instance est enregistrée automatiquement comme client OIDC de VCF Automation (client, URI de redirection, PKCE) : les utilisateurs cliquent sur *Log in via VCF Automation* et le mot de passe `admin` n'est plus distribué.

![L'interface d'Argo CD renvoie l'utilisateur vers VCF Automation pour l'authentification OIDC](/images/argocd-tp/why-one-login.svg)

La multilocation est intégrée : l'instance réside dans un namespace de projet, reçoit son propre compte de service VCF Automation et apparaît dans le portail de l'org à côté des VM et des clusters Kubernetes.

![Le namespace du projet holo-east contient des VM, des clusters Kubernetes et l'instance Argo CD](/images/argocd-tp/why-tenancy.svg)

**Des clusters sans tokens.** Un `ManagedEntity` pointe vers un cluster VKS ou un namespace de Supervisor. Le service écrit le secret de cluster d'Argo CD et tient ses credentials à jour.

![Un ManagedEntity enregistre demo-vks-cluster et le service écrit le secret de cluster Argo CD](/images/argocd-tp/why-clusters-without-tokens.svg)

Le cycle de vie se gère depuis un seul endroit. Les tenants choisissent, par instance, une version d'Argo CD prise en charge (3.4.4 ou 3.3.12 dans ce build), tandis que le fournisseur fait l'upload et l'upgrade du service une seule fois dans VCF Automation, d'où il arrive sur chaque Supervisor.

![Le fournisseur fait l'upgrade du service une fois dans VCF Automation, pour chaque Supervisor](/images/argocd-tp/why-lifecycle.svg)

**Du GitOps pour la plateforme aussi.** Le même Argo CD peut déployer les applications *et* les clusters VKS sur lesquels elles tournent. Un commit peut ajouter un worker node de la même façon qu'il modifie une application.

![Argo CD récupère les manifests depuis GitHub et un commit modifie podinfo ou l'objet Cluster](/images/argocd-tp/why-platform-gitops.svg)

![Le portail de l'org liste l'instance GitOps avec son projet et son état](/images/argocd-tp/org-portal-gitops.webp)

*Le portail de l'org : **Build & Deploy → Services → GitOps** liste l'instance avec son projet et son état.*

## Comment les morceaux s'assemblent

![Argo CD, dans son propre VPC, lit GitHub et déploie sur deux clusters VKS](/images/argocd-tp/diagram-lab-architecture.svg)

L'instance occupe son propre namespace et son propre VPC. La connexion passe par VCF Automation, Git contient ce qui doit tourner et les ManagedEntities indiquent où le déployer.

## L'installation, étape par étape

Les étapes ci-dessous mènent de l'ancien Supervisor Service à une instance fonctionnelle avec SSO. Les étapes 1 et 2 sont des clics dans VCF Automation, les étapes 3 à 5 du YAML dans Git, appliqué avec `platform/argocd-vcfa/apply.sh`. Ce script se lance sur le jumphost, depuis le dossier `platform/argocd-vcfa/` du clone du repo. Il se connecte à VCF Automation en tant qu'admin de l'org (mot de passe lu dans la variable d'environnement `VCFA_PASSWORD`) et pilote `kubectl` avec le token de session.

1. **Retirer l'ancien service.** Sauvegarder les anciennes Applications, les secrets de cluster et les ManagedEntities (`kubectl get -o yaml`), supprimer l'ancienne instance `ArgoCD`, puis désinstaller l'Argo CD Supervisor Service installé depuis vCenter.
2. **Faire entrer le package dans VCF Automation et l'installer.** Faire le download de `VCF_SERVICE_ARGOCD` avec VCF Download Tool 9.1.1 (`vcf-download-tool artifacts download … --component=VCF_SERVICE_ARGOCD`, l'outil 9.1.0 n'ayant pas de commande `artifacts`). Faire l'upload du `.tar` du dossier `-images/` sous **Service Management → Partner Services → Upload**, puis cliquer sur **Install**. Il apparaît sous **VCF Services** et est poussé vers chaque Supervisor.

   ![Portail Provider, Service Management : ArgoCD Service 1.2.0.25642124, Healthy](/images/argocd-tp/provider-service-management.webp)

3. **Réseau et namespace** (`./apply.sh network`, par l'API CCI de VCF Automation) : un VPC `vpc-argocd-gitops`, son attachement au transit gateway et son load balancer, puis un namespace de Supervisor de classe `medium`. Créé à partir de `generateName: argocd-gitops-`, le namespace a reçu le nom `argocd-gitops-9xsrd`.
4. **L'instance** (`./apply.sh instance`, par l'endpoint de namespace que renvoie VCF Automation) :

   **Fichier `platform/argocd-vcfa/04-argocd-instance.yaml` dans le repo Git :**

   ```yaml
   apiVersion: argocd-service.vsphere.vmware.com/v1alpha1
   kind: ArgoCD
   metadata:
     name: argocd-gitops
   spec:
     version: 3.4.4+vmware.1-vks.1
     serverSideDiff: true        # required to manage VKS clusters
     enableLoadBalancer: true
     rbac:
       defaultPolicy: role:readonly
       policy: |
         g, <VCF Automation user id>, role:admin
   ```

   Chaque ligne `g` donne le rôle Argo CD `role:admin` à un utilisateur VCF Automation, désigné par son identifiant (le claim OIDC `sub`). Tous les autres utilisateurs connectés relèvent de `defaultPolicy: role:readonly`.

   Environ deux minutes plus tard, elle était `Ready` à `https://10.200.200.5`, avec un client OIDC et un compte de service VCF Automation dans son statut.
5. **Donner son rôle au compte de service.** Dans l'org holo-east, attribuer à `status.serviceAccounts.platform` le rôle **ArgoCD Instance** (un rôle global que VCF Automation publie dans l'org).
6. **Se connecter.** Ouvrir l'interface et cliquer sur *Log in via VCF Automation*, ou lancer `vcf argocd login 10.200.200.5 --sso` sur le jumphost.

![La page de connexion d'Argo CD propose Log in via VCF Automation](/images/argocd-tp/login-page.webp)

*La page de connexion d'Argo CD propose **Log in via VCF Automation**.*

![Le bouton redirige vers la page de connexion VCF Automation de l'org holo-east](/images/argocd-tp/login-vcfa-redirect.webp)

*Le bouton redirige vers la page de connexion de l'org holo-east de VCF Automation (OIDC avec PKCE).*

## Les clusters et la première application

Trois objets `ManagedEntity` ont enregistré les deux clusters VKS et un namespace de Supervisor, et la première application a repris le podinfo en cours d'exécution sans redémarrer un seul pod.

Sur le même Supervisor, un cluster se résume à un court objet (appliqué au Supervisor dans `argocd-gitops-9xsrd`) :

**Fichier `platform/argocd-vcfa/05-managed-entities.yaml` dans le repo Git (le premier de ses trois objets) :**

```yaml
apiVersion: argocd-service.vsphere.vmware.com/v1alpha1
kind: ManagedEntity
metadata:
  name: demo-vks-cluster
spec:
  clusterName: demo-vks-cluster
  targetRef: {apiGroup: cluster.x-k8s.io, kind: Cluster, name: demo-vks-cluster, namespace: podinfo-demo-dx643}
```

`targetRef` pointe vers l'objet Cluster API `Cluster` du cluster VKS et vers le namespace de Supervisor qui le contient, et `clusterName` est le nom que la cible reçoit dans Argo CD.

Le compte de service Supervisor de l'instance (`argocd-k8s-sa`) a d'abord besoin du rôle `edit` dans le namespace qui contient les clusters, par un RoleBinding.

**Fichier `platform/argocd-vcfa/05-rbac-podinfo-demo.yaml` dans le repo Git, appliqué au Supervisor :**

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: argocd-gitops-k8s-sa-edit
  namespace: podinfo-demo-dx643
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: edit}
subjects:
- {kind: ServiceAccount, name: argocd-k8s-sa, namespace: argocd-gitops-9xsrd}
```

Une fois ce dernier en place, le service écrit un secret de cluster Argo CD par entité :

![Settings → Clusters : demo-vks-cluster, overlay-public et le namespace podinfo-demo](/images/argocd-tp/settings-clusters.webp)

*Settings → Clusters : `demo-vks-cluster`, `overlay-public` et le namespace `podinfo-demo`.*

La première Application pointe vers `apps/podinfo` dans le repo, avec `demo-vks-cluster` comme destination, et la synchronisation automatique, le prune et le self-heal activés.

**Fichier `argocd-apps-vcfa/podinfo-vks.yaml` dans le repo Git :**

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: podinfo-vks
  namespace: argocd-gitops-9xsrd
spec:
  project: default
  source:
    repoURL: https://github.com/sorinplaton/vcf-gitops.git
    path: apps/podinfo
    targetRevision: HEAD
  destination:
    name: demo-vks-cluster
    namespace: podinfo
  syncPolicy:
    automated: {prune: true, selfHeal: true}
    syncOptions: [CreateNamespace=true]
```

Comme le workload tournait déjà depuis l'ancien Argo CD, la nouvelle instance l'a trouvé identique à Git et en a pris possession. Dans l'arbre, les pods ont 6 jours et 20 heures.

![podinfo-vks : Synced to HEAD, Healthy, le Service, le Deployment, le ReplicaSet et trois pods](/images/argocd-tp/podinfo-synced.webp)

*`podinfo-vks` : Synced to HEAD, Healthy, avec le Service, le Deployment, le ReplicaSet et trois pods.*

## La démo : Git est la seule porte d'entrée

podinfo est un bon sujet de démo, parce que chaque changement se voit dans un navigateur. La démo vérifie que ce qui est dans Git est ce qui tourne, et qu'un changement fait ailleurs ne survit pas.

![podinfo sur demo-vks-cluster avant la démo : la page bleue par défaut](/images/argocd-tp/podinfo-before.webp)

*podinfo sur `demo-vks-cluster` avant la démo : la page bleue par défaut, servie par l'un des trois pods.*

1. **Un commit modifie le site en ligne.** La [PR #5](https://github.com/sorinplaton/vcf-gitops/pull/5) ajoute deux variables d'environnement à `apps/podinfo/podinfo.yaml` : `PODINFO_UI_COLOR: "#2e7d32"` et `PODINFO_UI_MESSAGE: "Deployed by Argo CD on VCF 9.1.1"`. Faites-en le merge, appuyez sur **Refresh** dans Argo CD (ou attendez le polling périodique de Git, toutes les 3 à 5 minutes), et regardez l'application passer OutOfSync, se synchroniser d'elle-même et déployer trois nouveaux pods. Une fois rechargée, la page est verte et affiche le nouveau message.
2. **Self-heal.** Supprimez le Deployment podinfo sur le cluster VKS. Argo CD le marque Missing et le recrée en quelques secondes.
3. **Mise à l'échelle par Git.** Remplacez `replicas: 3` par `6` et faites un commit. L'arbre des ressources gagne trois pods.
4. **La plateforme depuis Git.** L'Application `demo-vks-cluster` gère le cluster VKS lui-même à partir de `clusters/demo-vks-cluster/cluster.yaml`. Augmentez le nombre de workers, faites un commit, et VCF construit un nouveau worker node.

## Les problèmes rencontrés

C'est une tech preview, et les points ci-dessous ont coûté du temps. Aucun ne bloque l'installation une fois connu.

| Symptôme | Cause | Correctif |
| --- | --- | --- |
| la connexion à VCF Automation échouait et les tokens étaient rejetés | l'horloge de l'appliance VCF Automation retardait de 48 minutes ; chrony ne corrige l'horloge par saut que lors de ses trois premières mises à jour | `sudo chronyc makestep` et `sudo hwclock --systohc` sur l'appliance |
| `metadata.generateName: Required value` sur le namespace | VCF Automation n'accepte que `generateName` pour un SupervisorNamespace | le créer une fois avec `kubectl create`, puis retrouver son nom |
| le VPC, l'attachement et le load balancer sont apparus après un `--dry-run=server` | l'API CCI ignore le dry run côté serveur pour ces types et les crée | ne jamais se fier à un dry run contre VCF Automation |
| `permission denied: applications, create` après une connexion SSO réussie | l'instance démarre avec une politique RBAC Argo CD vide | définir `spec.rbac` sur l'objet `ArgoCD` |
| ManagedEntity bloqué en `Failed` : compte de service non lié | créé avant son RoleBinding ; le contrôleur ne réessaie pas | appliquer d'abord le RoleBinding, puis supprimer et réappliquer l'entité |
| anciens objets Application disparus | la réinstallation du service a recréé les CRD d'Argo CD | sauvegarder les Applications avant la bascule et les réappliquer depuis Git |

## En conclusion

Avec Argo CD comme VCF Service, le tenant commande son instance, s'y connecte avec son compte VCF Automation et la pointe vers ses propres clusters, sans mots de passe ni tokens qui circulent. L'installation tient en quelques fichiers YAML stockés dans Git. La tech preview a encore des aspérités : une politique RBAC vide, un contrôleur qui ne réessaie pas.

Tout ce qui est montré ici se trouve dans [sorinplaton/vcf-gitops](https://github.com/sorinplaton/vcf-gitops), dossier `platform/argocd-vcfa/` ([PR #4](https://github.com/sorinplaton/vcf-gitops/pull/4)).
