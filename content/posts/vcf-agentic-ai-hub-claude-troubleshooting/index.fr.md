---
title: "VCF Agentic AI Hub sur Claude : installation et dépannage par l'IA"
draft: false
date: 2026-12-15
description: "Le fling VCF Agentic AI Hub place des serveurs MCP pour NSX, vSAN et d'autres composants VCF derrière une seule gateway, avec une connexion Keycloak et un contrôle de rôle à chaque appel d'outil. Cet article l'installe à côté d'un lab VCF 9.1 imbriqué et connecte Claude dans les deux sens : Claude Code via MCP, et Claude comme fournisseur LLM du portail via un petit relais. Les assistants du portail traitent cinq cas NSX et VKS (une alarme BGP sur un Tier-0 fédéré, la capacité des Edges, la préparation d'un upgrade NSX, une east-west gateway Istio, des clusters VKS qui n'envoient aucune métrique), l'agent vSAN en traite trois (la santé du cluster, ce qui remplit le datastore, le réseau vSAN), et l'assistant NetOps est décrit. Un cas se déroule en CLI avec Claude Code : un distributed firewall qui n'applique rien."
summary: "Le fling VCF Agentic AI Hub installé sur un hôte physique en 52 minutes. Son portail tourne sur Claude dès qu'un relais ajoute ce que les appels de style OpenAI du hub omettent. Les assistants ont répondu à cinq cas NSX et VKS, ont indiqué ce qu'ils ne pouvaient pas voir et se sont arrêtés à la limite de NSX. L'agent vSAN, doté d'un compte vCenter en lecture seule, a nommé chaque avertissement de santé et a relié une partie de l'occupation du datastore à des VM de pods laissées par un deployment Supervisor en échec, tout en surestimant leur part. L'assistant NetOps a besoin de VCF Operations for Networks, absent du lab. Le seul cas en CLI, avec Claude Code via MCP, est sorti du hub jusqu'au shell de l'hôte et a trouvé pourquoi aucune règle de firewall n'était appliquée : aucune licence firewall."
tags: ["VCF 9.1", "NSX", "IA", "MCP", "Claude", "Agentic AI Hub", "Dépannage", "VKS", "Istio", "vSAN", "Notes de terrain"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-capacity.webp"]
params:
  seoDescription: "Fling VCF Agentic AI Hub sur Claude : installation, dépannage NSX et VKS dans le portail, configuration de l'agent vSAN et trois cas vSAN, l'assistant NetOps, et un cas en CLI avec Claude Code via MCP."
---

Le VCF Agentic AI Hub est un fling, une préversion gratuite et sans support. Il place des serveurs MCP pour NSX, VCF Operations for Networks et Logs, vSAN, une sandbox Python et un assistant de scripts derrière une seule gateway, avec Keycloak pour la connexion et un contrôle de rôle à chaque appel d'outil. Son portail ajoute quatre assistants propres, qui ont besoin d'un fournisseur LLM configuré sur l'appliance.

Cet article installe le fling à côté d'un lab VCF 9.1 imbriqué et y connecte Claude dans les deux sens : Claude Code comme client MCP, et Claude comme fournisseur LLM du portail du hub, via un petit relais. Les assistants du portail traitent ensuite cinq cas NSX et VKS : une alarme BGP sur un Tier-0 fédéré, la capacité des Edges, la préparation d'un upgrade NSX, une east-west gateway Istio sur VKS et des clusters VKS qui n'envoient aucune métrique. L'agent vSAN est configuré avec un compte vCenter en lecture seule, puis interrogé sur la santé du cluster, ce qui remplit le datastore et le réseau vSAN. L'assistant NetOps a besoin de VCF Operations for Networks, que le lab n'exécute pas ; sa section décrit ce qu'il lirait. Le dernier cas se déroule en ligne de commande avec Claude Code : un distributed firewall qui n'applique rien, faute de licence firewall dans NSX.

## Installer le fling Agentic AI Hub

Le fling est livré sous forme d'un seul zip de 17 Go. Il contient l'installeur pour chaque plateforme, la CLI du runtime (`vmsp`), l'OVA du runtime des services VCF et le bundle du composant VCF-AI. L'installeur déploie une appliance Kubernetes à un seul node sur un vCenter existant, à l'aide d'une VM de bootstrap temporaire qu'il supprime à la fin, puis y installe le composant : Keycloak, l'AI gateway Envoy, les serveurs MCP pour NSX, VCF Operations for Networks et Logs, une sandbox Python, l'assistant de scripts et les assistants intégrés.

### Emplacement dans le lab

L'installeur déconseille l'ESXi imbriqué. L'appliance fait tourner etcd, et un hôte imbriqué ajoute un second hyperviseur sous chaque écriture et chaque vCPU. Le lab déploie donc l'appliance via le vCenter externe sur le Dell R740 physique, en dehors des domaines Holodeck. Cet emplacement garde aussi l'appliance active quand le lab imbriqué est arrêté.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-placement.fr.svg" alt="Emplacement du hub. ubuntu-jump 10.0.6.27, le routeur amont 10.0.4.1 et le vCenter externe vcsa8.corp.local 10.0.6.21 sont reliés au MikroTik CRS309 10.0.6.77 sur le réseau du lab 10.0.4.0/22. En dessous, le Dell R740, ESXi 10.0.6.5, porte les trois VM de l'appliance 10.0.6.60 à .62 avec la VIP 10.0.6.63, et le holorouter 10.0.6.33 mène au lab Holodeck 10.1.1.0/24 avec nsx-wld01-a, nsx-mgmt-a, vc-wld01-a et vc-mgmt-a.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-placement.fr.dark.svg" alt="Emplacement du hub. ubuntu-jump 10.0.6.27, le routeur amont 10.0.4.1 et le vCenter externe vcsa8.corp.local 10.0.6.21 sont reliés au MikroTik CRS309 10.0.6.77 sur le réseau du lab 10.0.4.0/22. En dessous, le Dell R740, ESXi 10.0.6.5, porte les trois VM de l'appliance 10.0.6.60 à .62 avec la VIP 10.0.6.63, et le holorouter 10.0.6.33 mène au lab Holodeck 10.1.1.0/24 avec nsx-wld01-a, nsx-mgmt-a, vc-wld01-a et vc-mgmt-a.">
</figure>

| Exigence | Fling | Valeur dans le lab |
|---|---|---|
| Calcul | 20 vCPU, 40 Gio, réservés par l'installeur | R740 (10.0.6.5), cluster Dell-Cluster |
| Stockage | 426 Gio en thin (taille small), latence d'écriture sous 10 ms | DS-NAS (NFS), pic de latence d'écriture à 1,0 ms |
| Adresses | Exactement 3 adresses de pool et 1 VIP de plateforme, statiques | 10.0.6.60, .61, .62 et VIP 10.0.6.63 (/22) |
| DNS | FQDN de la plateforme résolu vers la VIP | `vcf-ai.site-a.vcf.lab` → 10.0.6.63 |
| Gateway, DNS, NTP | Joignables depuis le réseau de l'appliance | Holorouter 10.0.6.33 pour les trois |
| vCenter | Adressé par un nom présent dans son certificat | vCenter 8.0.3, `vcsa8.corp.local` |
| Hôte de l'installeur | Connexion dans les deux sens avec l'appliance | Jumphost Ubuntu sur le même /22 |

Le holorouter sert volontairement de gateway par défaut à l'appliance. Les NSX Managers que le serveur MCP doit interroger se trouvent dans 10.1.1.0/24, derrière le holorouter, et le routeur amont du lab n'a pas de route vers cette plage. Avec le holorouter comme gateway, l'appliance joint NSX par le même chemin que le jumphost, sans route statique supplémentaire.

### Avant le lancement

Deux éléments doivent exister avant le démarrage de l'installeur. Le premier est l'enregistrement DNS. Le DNS du lab est un Technitium sur le holorouter, joint sur son adresse côté lab 10.1.1.1, donc un seul appel API suffit pour l'ajouter :

```bash
curl -s "http://10.1.1.1:5380/api/zones/records/add?token=$T\
&domain=vcf-ai.site-a.vcf.lab&zone=site-a.vcf.lab&type=A&ipAddress=10.0.6.63"
```

Le second est la configuration. L'installeur lit tout fichier `vcf-ai-config-*.env` présent dans son répertoire de travail. Un fichier placé à côté du binaire remplace ainsi une longue liste d'options :

```bash
VSPHERE_SERVER="vcsa8.corp.local"
VSPHERE_USERNAME="administrator@vsphere.local"
VSPHERE_PASSWORD="********"
VSPHERE_DATACENTER="DC1"
VSPHERE_CLUSTER="Dell-Cluster"
VSPHERE_DATASTORE="DS-NAS"
VSPHERE_NETWORK="vlan 11"
IPPOOLS_ADDRESSES="10.0.6.60,10.0.6.61,10.0.6.62"
IPPOOLS_PREFIX="22"
IPPOOLS_GATEWAY="10.0.6.33"
NAMESERVERS="10.0.6.33"
NTP_SERVERS="10.0.6.33"
VCF_AI_PLATFORM_FQDN="vcf-ai.site-a.vcf.lab"
VCF_AI_PLATFORM_VIPS_IPV4="10.0.6.63"
BOOTSTRAP_PASSWORD="********"
APPLIANCE_ROOT_PASSWORD="********"
VMSP_BOOTSTRAP_TIMEOUT="4h"
```

Le fichier contient le mot de passe vCenter en clair. Il reste en mode 600 et il est supprimé à la main une fois l'installation terminée. `BOOTSTRAP_PASSWORD` est le premier identifiant admin du portail. Il doit compter au moins 12 caractères, avec des majuscules, des minuscules, un chiffre et un caractère spécial.

> **Deux points d'attention.** `deploy --dry-run` ne s'arrête pas aux vérifications : les logs affichent `Dry run: false`, et l'installeur fait l'upload de l'OVA puis démarre la VM de bootstrap. Tout `deploy` est donc à traiter comme un vrai déploiement. Ensuite, le run ne peut pas être interrompu puis repris. Si le processus de l'installeur s'arrête pendant le bootstrap, il faut supprimer les VM d'appliance qu'il a créées et relancer le run. Le template déjà envoyé est conservé et réutilisé, ce qui évite de refaire l'upload de 10 Go à la deuxième tentative.

### Lancer l'installeur

```bash
./vcf-ai-installer-linux-amd64 deploy -v --work-dir ~/vcf-ai-fling/work
```

Le preflight dure une dizaine de secondes. Il vérifie ce qui échoue d'habitude une heure plus tard : le DNS vu depuis le propre serveur de noms de l'appliance, une éventuelle réponse sur l'une des quatre adresses, le nom du certificat vCenter, l'espace libre et la latence d'écriture du datastore, et la marge CPU de l'hôte cible. Dans le lab, il a rapporté :

![Capture du terminal, preflight de l'installeur : DNS résolu via le serveur de noms de l'appliance, quatre adresses libres, espace et latence d'écriture du datastore dans les limites, et un avertissement sur la marge CPU de l'hôte cible.](/images/vcf-agentic-ai-hub-claude-troubleshooting/term-preflight.webp)

L'avertissement CPU se base sur le pic de l'heure précédente et ne bloque pas le run. Avant le lancement, le lab a éteint le control plane du Supervisor et les VM des clusters VKS du workload domain, ce qui a ramené le R740 à environ 50 % pendant le déploiement de l'appliance. L'installeur a accepté vCenter 8.0.3 comme cible.

### Étapes et durées

| Temps | Phase | Étape |
|---|---|---|
| 0:00 | Preflight | Vérifications du DNS, des adresses libres, des objets vCenter, du datastore et de l'hôte |
| 0:00 | Cluster runtime | Clonage de la VM de bootstrap depuis le template (6 vCPU, 24 Gio) sur 10.0.6.60 |
| 0:07 | Cluster runtime | La VM de bootstrap valide la configuration et déploie son infrastructure |
| 0:11 | Cluster runtime | VM du node créée (20 vCPU, 40 Gio), node du cluster prêt |
| 0:18 | Cluster runtime | Services de base de l'appliance, registry interne au cluster, contrôle transféré au nouveau cluster |
| 0:33 | Cluster runtime | Health checks réussis, kubeconfig récupéré, réservations CPU et mémoire appliquées |
| 0:33 | Composant | RBAC appliqué, bundle de 6,5 Go copié sur la VM de bootstrap (1 minute) |
| 0:35 | Composant | Composant préparé (5 minutes) |
| 0:40 | Composant | Composant installé : 31 releases Helm (11 minutes) |
| 0:51 | Nettoyage | Tâche d'installation transférée au cluster, VM de bootstrap supprimée |

![Capture du terminal, étapes du déploiement extraites du log de l'installeur, du preflight à la suppression de la VM de bootstrap : 33 minutes pour le cluster runtime, 17 pour le composant.](/images/vcf-agentic-ai-hub-claude-troubleshooting/term-timeline.webp)

Le cluster runtime a pris 33 minutes et le composant 17. L'essentiel de l'attente correspond au transfert de la VM de bootstrap vers le nouveau cluster, et les logs restent normalement muets pendant une dizaine de minutes à cette étape.

À la fin, vCenter contient une VM d'appliance, `vcf-mgmt-…`, dans un dossier et un resource pool `vcf-ai-MMDD`, ainsi que le template éteint. Le répertoire de travail contient le `kubeconfig` du cluster et `vcf-ai-ca.crt`, la CA auto-signée de l'ingress de la plateforme.

![Résumé de la VM d'appliance dans le vSphere Client, sur le R740 : 20 vCPU, 40 Go de mémoire et un disque système de 100 Go en thin sur le datastore DS-NAS.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vc-vm-summary.webp)

### Vérifier le résultat

```bash
export KUBECONFIG=~/vcf-ai-fling/work/kubeconfig
kubectl get hr,pods -n vcf-ai
./vcf-ai-installer-linux-amd64 doctor
```

`doctor` est en lecture seule. Avec les credentials vCenter dans l'environnement, il rapporte aussi la latence du datastore, le CPU ready de la VM d'appliance et une éventuelle VM de bootstrap restante. Ce sont les causes habituelles des tempêtes de redémarrages sur un cluster à un seul node.

Le portail répond uniquement sur `https://vcf-ai.site-a.vcf.lab`. Un accès par l'adresse IP de la VIP échoue, car l'ingress de la plateforme route selon le nom d'hôte.

Le run s'est terminé à 0:52 avec `Deployment completed successfully`. Le cluster affiche un node Ready, 31 releases Helm prêtes et 25 pods en cours d'exécution, avec six serveurs MCP enregistrés : NSX, Operations for Networks, Logs, vSAN, la sandbox Python et l'assistant de scripts. Les pods réservent 67 % du CPU du node et 56 % de sa mémoire.

`doctor` ne signale rien de critique. Il remonte deux avertissements : un pod sans requests CPU ni mémoire, et moins de 20 % de marge CPU sur le R740.

![Capture du terminal, rapport de doctor après l'installation : rien de critique et deux avertissements, un pod sans requests de ressources et une faible marge CPU sur l'hôte.](/images/vcf-agentic-ai-hub-claude-troubleshooting/term-doctor.webp)

L'étape de nettoyage a journalisé une erreur : elle n'a pas pu retirer l'adresse de la VM de bootstrap de la liste d'exclusion d'IP du cluster, car le jumphost résolvait les noms via un serveur DNS qui ne connaît pas `vcf-ai.site-a.vcf.lab`. Le déploiement a tout de même réussi. 10.0.6.60 reste réservée. Un hôte d'installeur qui résout le FQDN de la plateforme avant le run évite cette erreur.

Pour finir, le lab épingle la VM de l'appliance sur le R740 avec une règle DRS « should run » et supprime le fichier de configuration.

Le portail se présente comme VCF Assistant, et le compte initial est `admin`.

![Page de connexion du portail, intitulée VCF Assistant, avec les champs nom d'utilisateur et mot de passe.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-login.webp)

À la première connexion, il demande un fournisseur LLM et des serveurs MCP avant que ses assistants puissent répondre.

![Première page de VCF Assistant après la connexion : le portail demande la configuration d'un fournisseur LLM et de serveurs MCP avant que ses assistants soient utilisables.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-home.webp)

## Connecter Claude au hub

Le hub propose deux accès. Un client MCP externe comme Claude Code s'adresse directement aux serveurs MCP via la gateway du hub, sans LLM sur l'appliance. Le portail propre au hub fait tourner des assistants intégrés, qui ont besoin d'un fournisseur LLM configuré sur l'appliance. Cette partie connecte Claude Code, et la partie suivante fait de Claude le fournisseur du portail.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-access.fr.svg" alt="Deux accès au hub. Claude Code sur ubuntu-jump 10.0.6.27 se connecte à Keycloak et appelle la route MCP de la gateway avec un token OAuth. Le navigateur ouvre le portail, dont les assistants passent par la route MCP pour les outils et par la route LLM pour le modèle. La route LLM appelle le relais Claude sur 10.0.6.27:8443, qui transmet à api.anthropic.com. La route MCP mène aux serveurs MCP et à leurs endpoints : deux NSX Managers et deux vCenter.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-access.fr.dark.svg" alt="Deux accès au hub. Claude Code sur ubuntu-jump 10.0.6.27 se connecte à Keycloak et appelle la route MCP de la gateway avec un token OAuth. Le navigateur ouvre le portail, dont les assistants passent par la route MCP pour les outils et par la route LLM pour le modèle. La route LLM appelle le relais Claude sur 10.0.6.27:8443, qui transmet à api.anthropic.com. La route MCP mène aux serveurs MCP et à leurs endpoints : deux NSX Managers et deux vCenter.">
</figure>

![Page Agents du portail avec les quatre agents intégrés : netops-assistant, nsx-query-agent, vcf-networking-assistant et vsan-agent.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-agents.webp)

### Comment l'endpoint est construit

Tous les serveurs MCP du bundle se trouvent derrière une seule gateway Envoy AI, publiée sur le FQDN de la plateforme :

| Chemin | Rôle |
|---|---|
| `/mcp` | L'endpoint MCP, en HTTP streamable. Tous les serveurs sont fusionnés dans une seule liste d'outils. |
| `/.well-known/oauth-protected-resource/mcp` | Indique au client quel serveur d'autorisation protège `/mcp` |
| `/.well-known/oauth-authorization-server/…` | Métadonnées Keycloak du realm `vcf-ai` |

Un client qui appelle `/mcp` sans token reçoit une erreur 401 qui le renvoie vers ces documents de découverte. Il s'enregistre alors auprès de Keycloak, ouvre un navigateur pour la connexion et reçoit un token avec le scope `mcp:tools`. Le token porte le rôle de l'utilisateur, et un second composant, `vcf-mcp-authz`, vérifie ce rôle à chaque liste d'outils et à chaque appel d'outil.

Le nom de chaque outil est préfixé par le serveur dont il vient, par exemple `nsx__get_bgp_config` ou `netops__get_top_talkers`.

### Préparer le hub

Trois réglages se font dans le portail `https://vcf-ai.site-a.vcf.lab` avant qu'un client se connecte.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-endpoints.fr.svg" alt="Les serveurs MCP et leurs endpoints. NSX appelle nsx-wld01-a 10.1.1.24 avec le compte admin, par défaut, et nsx-mgmt-a 10.1.1.21 avec le compte audit. vSAN appelle vc-wld01-a 10.1.1.11, par défaut, et vc-mgmt-a 10.1.1.10 avec un compte en lecture seule. Log Insight est activé sans endpoint, le Python sandbox n'en a pas besoin, NetOps et le script assistant sont désactivés. Le hub fait confiance à vcf-lab-vmca et vc-wld01-a-vmca.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-endpoints.fr.dark.svg" alt="Les serveurs MCP et leurs endpoints. NSX appelle nsx-wld01-a 10.1.1.24 avec le compte admin, par défaut, et nsx-mgmt-a 10.1.1.21 avec le compte audit. vSAN appelle vc-wld01-a 10.1.1.11, par défaut, et vc-mgmt-a 10.1.1.10 avec un compte en lecture seule. Log Insight est activé sans endpoint, le Python sandbox n'en a pas besoin, NetOps et le script assistant sont désactivés. Le hub fait confiance à vcf-lab-vmca et vc-wld01-a-vmca.">
</figure>

**Certificats.** Les serveurs MCP vérifient les appliances qu'ils appellent. Le CA du lab et les certificats des NSX Managers sont envoyés sur la page Certificates. Sans eux, un endpoint affiche *TLS verification failed*.

![Page Settings, Certificates du portail, qui contient les bundles de CA auxquels les serveurs MCP font confiance.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-certs.webp)

**Endpoints.** Dans Settings › AI Configurations › MCP Servers, chaque serveur reçoit un ou plusieurs endpoints : un nom, une adresse, un nom d'utilisateur et un mot de passe, et le bundle CA auquel faire confiance. Le lab enregistre les deux NSX Managers et désigne celui du workload domain comme endpoint par défaut. Juste après l'installation, seule la sandbox Python est activée, et chaque serveur utilisé par le lab s'active dans cette même liste.

![Settings, AI Configurations juste après l'installation : six serveurs MCP listés, seule la sandbox Python activée, et aucun fournisseur LLM configuré.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-mcp-servers.webp)

| Serveur | Endpoint | Compte |
|---|---|---|
| NSX | `nsx-wld01-a.site-a.vcf.lab` (par défaut) | Utilisateur NSX avec le rôle Auditor au départ, `admin` dès que les runbooks sont nécessaires |
| NSX | `nsx-mgmt-a.site-a.vcf.lab` | Utilisateur NSX avec le rôle Auditor |
| Operations for Networks | Pas déployé dans ce lab, le serveur reste donc désactivé | |
| Logs | Aucun endpoint configuré dans ce lab | |

Chaque appel vers NSX passe deux contrôles. Le hub vérifie les outils que permet le rôle de l'utilisateur appelant. NSX vérifie ensuite le compte enregistré dans l'endpoint. Avec un compte Auditor, NSX refuse toute modification, même si le hub en laisse passer une : une erreur dans le mapping des rôles du hub ne peut pas modifier NSX.

La contrepartie, ce sont les runbooks. Chaque runbook de diagnostic est installé sur NSX Manager avant de s'exécuter, et un compte Auditor n'a pas le droit de l'installer (HTTP 403). Le lab a donc passé l'endpoint du domaine de workload en `admin` dès que les runbooks ont été nécessaires. À partir de là, seul le contrôle du hub protège ce NSX Manager, et c'est pourquoi l'utilisateur de Claude garde le rôle VCF Viewer.

**Un utilisateur pour Claude.** Dans Settings › User Management, le lab ajoute un utilisateur local `claude-ro` avec le rôle *VCF Viewer*. Le portail n'affiche son mot de passe temporaire qu'une seule fois.

![Settings, User Management avant l'ajout de claude-ro : seul le compte initial admin, avec le rôle VCF Administrator.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-users.webp)

### Ce que chaque rôle peut appeler

Le hub fournit deux rôles. Le portail permet de créer des rôles personnalisés par catégorie et par capacité, avec un aperçu des outils qu'ils accordent.

![Page Roles du portail avec les deux rôles fournis, VCF Viewer et VCF Administrator, et la description que le portail donne de chacun.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-roles.webp)

| Rôle | Autorisé | Refusé |
|---|---|---|
| VCF Viewer | read, search, script (du Python dans la sandbox du hub, où chaque appel d'outil imbriqué est vérifié avec le même rôle) et les runbooks de diagnostic en lecture seule (vérifications BGP, tests de connectivité, pré-vérifications d'upgrade) | write, delete, destructive, privileged |
| VCF Administrator | tout, y compris la création, la modification et la suppression d'objets NSX via `entity_crud` | seulement les outils bloqués pour tous les rôles (ci-dessous) |

Certains outils sont bloqués pour tous les rôles, administrateur compris : le passthrough REST brut (`raw_api`, `debug_api`) et tout ce qui exécute des commandes CLI en SSH sur les edges ou les hôtes. Un outil sans correspondance est refusé par défaut. Chaque appel NSX transporte aussi l'utilisateur du hub dans l'en-tête `X-NSX-EUSER`, si bien que le journal d'audit NSX indique pour qui une requête a été faite.

### Ajouter le serveur à Claude Code

L'ingress de l'appliance utilise un CA auto-signé, que l'installeur a exporté sous le nom `vcf-ai-ca.crt`. Claude Code lui fait confiance grâce à une variable d'environnement, ce qui laisse la vérification TLS active :

```bash
export NODE_EXTRA_CA_CERTS=~/vcf-ai-fling/work/vcf-ai-ca.crt
claude mcp add --transport http vcf-ai https://vcf-ai.site-a.vcf.lab/mcp
```

Dans Claude Code, `/mcp` indique que le serveur demande une authentification. Le choix *Authenticate* ouvre la page de connexion Keycloak dans un navigateur. Après la connexion en `claude-ro` et le changement du mot de passe temporaire, le navigateur rend la main à Claude Code et les outils se chargent.

![Claude Code après la connexion : /mcp indique que le serveur vcf-ai est connecté, et le premier appel d'outil liste les deux endpoints NSX comme sains.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-endpoints.webp)

La connexion exige un navigateur sur la même machine que Claude Code, car le token revient par un callback sur localhost. Sur le jumphost du lab, la connexion se fait donc depuis la session de bureau en RDP. Un simple shell SSH ne suffit pas.

### Claude Desktop

Claude Desktop atteint le même endpoint via le pont `mcp-remote`. L'entrée dans `claude_desktop_config.json` :

```json
{
  "mcpServers": {
    "vcf-ai": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://vcf-ai.site-a.vcf.lab/mcp"],
      "env": { "NODE_EXTRA_CA_CERTS": "/path/to/vcf-ai-ca.crt" }
    }
  }
}
```

Au premier démarrage, la même page de connexion Keycloak s'ouvre.

### Donner à Claude le contexte des assistants du portail

Un client externe ne reçoit que les outils. Les assistants intégrés disposent en plus de plans d'investigation, de prompts métier et de garde-fous, qui restent dans le hub. Un court `CLAUDE.md` dans le répertoire de travail donne à Claude le contexte du lab et les règles de travail :

```text
# Lab VCF : investigations NSX via le serveur MCP vcf-ai
- NSX Managers : nsx-wld01-a (workload domain, par défaut), nsx-mgmt-a (management).
- Le Tier-0 fed-t0 (AS 65110) est en peering BGP avec le routeur amont 10.1.6.1, AS 65000.
- Commencer large (état du cluster, transport nodes, alarmes), puis affiner.
- Préférer les runbooks de diagnostic (nsx__invoke_bgp_*, nsx__run_vm_connectivity_check)
  à la lecture de la config brute quand la question est « pourquoi ».
- Citer l'outil et l'id de l'objet derrière chaque constat.
- Session en lecture seule : proposer les modifications, ne jamais les tenter.
```

### Si la connexion échoue

| Symptôme | Cause et correction |
|---|---|
| Erreur de certificat à la connexion de Claude Code | `NODE_EXTRA_CA_CERTS` n'était pas défini dans le shell qui a lancé Claude Code. L'exporter, puis relancer Claude Code. |
| Le portail ou `/mcp` ne répond pas sur l'IP | L'ingress de la plateforme route selon le nom d'hôte. Utiliser `https://vcf-ai.site-a.vcf.lab`, et faire en sorte que le client le résolve. |
| La connexion ne revient jamais à Claude Code | Le token revient par un callback sur localhost. Lancer la connexion depuis une session de bureau sur la même machine, pas depuis un shell SSH. |
| Un endpoint affiche *TLS verification failed* dans le portail | Le serveur MCP ne fait pas confiance au NSX Manager. Envoyer le CA du lab et les certificats NSX sur la page Certificates. |
| Aucun outil NSX dans la liste | Juste après l'installation, seule la sandbox Python est activée. Activer le serveur NSX dans AI Configurations › MCP Servers. |
| Une modification est refusée | Normal avec `claude-ro` : VCF Viewer refuse les outils write, delete, destructive et privileged, et un endpoint sur un compte Auditor refuse aussi les modifications côté NSX. |

### Premier test

Le premier appel d'outil après la connexion, `list_endpoints`, traverse toute la chaîne, de Claude Code jusqu'aux deux NSX Managers, en passant par la gateway, Keycloak, le contrôle de rôle et le serveur MCP NSX. Il renvoie les deux endpoints à l'état HEALTHY, en NSX 9.1.2. Tous deux sont joints en REST uniquement, car SSH n'y est pas configuré.

Le cas en CLI, vers la fin de l'article, utilise cette connexion.

## Faire tourner les assistants du portail sur Claude

Le portail propre au hub, VCF Assistant, fait tourner quatre assistants intégrés qui disposent de plans d'investigation, d'étapes de runbook et d'un format de rapport fixe. Ils ont besoin d'un fournisseur LLM sur l'appliance. Cette partie définit Claude comme ce fournisseur.

### Types de fournisseur et points qui ne correspondent pas

Settings › AI Configurations › LLM Providers propose trois types : OpenAI-compatible, Gemini AI Studio et Vertex AI. Anthropic publie un endpoint compatible OpenAI, le premier type est donc la voie d'entrée. Chaque assistant demande le modèle système `gemini-3.8-flash`, et le fournisseur associe ce nom à l'un de ses propres modèles.

Pointé directement sur `https://api.anthropic.com`, le fournisseur ne fonctionne pas. Trois détails des appels du hub ne correspondent pas à ce qu'Anthropic accepte :

| Ce que le hub envoie | Ce qu'Anthropic répond | Effet dans le portail |
|---|---|---|
| Une sonde de santé, `GET /v1/models`, sans l'en-tête `anthropic-version` | 400, *anthropic-version: header is required* | Le fournisseur est marqué en mauvaise santé et chaque chat est refusé : *The LLM provider's configuration is invalid.* |
| Un appel de routage avec un `response_format` de type `json_schema`, des objets sans `additionalProperties` | 400, *For 'object' type, 'additionalProperties' must be explicitly set to false* | Le même message, après la première correction |
| Une `temperature` de 0,1 ou 0,01 envoyée par chaque agent | Claude 4.7 et les modèles suivants refusent une température inférieure à 1 sur cet endpoint | Évité en associant le modèle à `claude-sonnet-4-6` |

![Formulaire Add Provider dans VCF Assistant : type OpenAI-compatible, URL de base, clé d'API et association de gemini-3.8-flash à claude-sonnet-4-6.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-provider-form.webp)

### Un relais sur le jumphost

Un petit relais sur le jumphost `ubuntu-jump` (10.0.6.27) corrige les deux premiers points. Caddy écoute sur le port 8443 avec sa CA interne, car l'AI gateway du hub ne parle qu'en HTTPS à un fournisseur. Il transmet chaque requête à un court script Python, qui ajoute l'en-tête de version, positionne `strict` et `additionalProperties: false` dans le schéma JSON, puis transmet l'appel à Anthropic. La clé d'API ne fait que transiter : elle n'est ni journalisée ni stockée.

![Le relais Claude : la route LLM du hub appelle Caddy sur 10.0.6.27:8443, qui passe la requête à un shim Python chargé de corriger les en-têtes et le corps avant de l'envoyer à api.anthropic.com.](/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-relay.fr.svg)

```text
# Caddyfile
{
	auto_https disable_redirects
	default_sni 10.0.6.27
	fallback_sni 10.0.6.27
	admin off
}
# catch-all: the hub's gateway sends its own Host and SNI
:8443 {
	tls internal {
		on_demand
	}
	reverse_proxy http://claude-shim:8080 {
		flush_interval -1
	}
}
```

```python
# the two changes the shim makes, excerpt
hdrs["Host"] = "api.anthropic.com"
hdrs["anthropic-version"] = "2023-06-01"

rf = body.get("response_format")
if rf.get("type") == "json_schema":
    rf["json_schema"]["strict"] = True
    fix_schema(rf["json_schema"]["schema"])   # additionalProperties: false on every object
else:
    del body["response_format"]               # json_object and text are rejected
```

```bash
docker network create claude-relay-net
docker run -d --name claude-shim --restart unless-stopped --network claude-relay-net \
  -v "$PWD/shim.py:/shim.py:ro" python:3.12-slim python /shim.py
docker run -d --name claude-relay --restart unless-stopped --network claude-relay-net \
  -p 10.0.6.27:8443:8443 -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2
```

Le site doit accepter tous les noms. Une première version liée à `10.0.6.27:8443` répondait au hub par un 200 vide, car la gateway envoie son propre nom d'hôte, et le portail affichait *The LLM provider isn't responding.*

Le fournisseur reçoit ensuite ces valeurs :

| Champ | Valeur |
|---|---|
| Provider Type | OpenAI-compatible |
| Base URL | `https://10.0.6.27:8443`, sans `/v1`, que la gateway ajoute |
| API Key | une clé d'API Anthropic |
| Skip TLS certificate verification | coché, pour la CA interne du relais |
| Modèle système → modèle du fournisseur | `gemini-3.8-flash` → `claude-sonnet-4-6` |

Un nouveau fournisseur démarre désactivé. L'activer en fait le fournisseur actif et désactive le précédent. Sur un port autre que 443, le hub saute la sonde de santé et affiche un bandeau jaune, *health can't be checked automatically*. Les chats sont tout de même routés.

![Détails du fournisseur dans VCF Assistant : URL de base https://10.0.6.27:8443, activé, avec le bandeau jaune indiquant que la santé ne peut pas être vérifiée automatiquement.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-provider.webp)

> Anthropic présente son endpoint compatible OpenAI comme un moyen de tester et de comparer des modèles. Le relais est un contournement de lab pour un type de fournisseur que le hub ne fournit pas, et il doit rester à l'écart d'une appliance de production.

### Première question

La première question, *List the NSX Manager endpoints and their health*, a reçu une réponse correcte : les deux managers sains en NSX 9.1.2. Le log du relais montre la forme d'un tour dans le portail : un appel de routage avec un schéma JSON, puis les appels de l'assistant avec ses 15 outils.

![VCF Assistant répond avec Claude : les deux endpoints NSX Manager sains en NSX 9.1.2.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-endpoints.webp)

## Dépanner dans le portail : cinq cas par l'IA

L'article de Broadcom qui présente le hub cite plusieurs cas réseau : une connexion qui échoue entre deux applications, un peer BGP qui flappe, la capacité des Edges, la préparation d'un upgrade NSX et l'analyse de flux. Cette partie interroge les assistants du portail sur le BGP, la capacité des Edges et la préparation d'un upgrade, et ajoute deux cas issus des clusters VKS du lab. L'analyse de flux est laissée de côté, car elle demande VCF Operations for Networks, que ce lab n'exécute pas ; l'assistant NetOps qui y répondrait est décrit après la partie vSAN. La connexion qui échoue entre deux applications est le cas en CLI, vers la fin de l'article.

### Le fonctionnement des assistants

Chaque question part vers l'Auto Orchestrator, qui la confie à l'un des quatre assistants. Les assistants travaillent par tours, et une question obtient rarement sa réponse finale en un seul. Les questions de connectivité passent par un flux que le portail nomme Datapath Troubleshooting Agent dans ses rapports. Avec deux NSX Managers configurés, il demande d'abord lequel utiliser et attend le mot *confirm* ; il répète sa question jusqu'à l'obtenir. Un runbook qui s'installe sur NSX est annoncé avec sa durée et attend un oui. Chaque appel d'outil sensible s'arrête sur une demande d'autorisation qui affiche l'outil, l'endpoint et l'opération, avec trois choix : cette fois seulement, pour cette conversation, ou toujours.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-assistants.fr.svg" alt="Une question au portail va à l'Auto Orchestrator, qui choisit un assistant. nsx-query-agent appelle le serveur NSX ; vcf-networking-assistant appelle NSX et le Python sandbox ; vsan-agent appelle vSAN ; netops-assistant n'a pas de source de données et son serveur NetOps est désactivé. Chaque appel traverse l'Envoy AI gateway, qui vérifie le rôle de l'utilisateur, et chaque assistant raisonne avec Claude par la route LLM.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-assistants.fr.dark.svg" alt="Une question au portail va à l'Auto Orchestrator, qui choisit un assistant. nsx-query-agent appelle le serveur NSX ; vcf-networking-assistant appelle NSX et le Python sandbox ; vsan-agent appelle vSAN ; netops-assistant n'a pas de source de données et son serveur NetOps est désactivé. Chaque appel traverse l'Envoy AI gateway, qui vérifie le rôle de l'utilisateur, et chaque assistant raisonne avec Claude par la route LLM.">
</figure>

![Demande d'autorisation de VCF Assistant avant un appel d'outil NSX : l'outil, l'endpoint, la liste des opérations, et un choix entre cette fois, cette conversation et toujours.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-approval.webp)

Pour ces essais, l'endpoint du workload domain utilise `admin`, nécessaire aux runbooks (voir la section sur les endpoints), et celui du management domain reste sur `audit`. Chaque appel NSX approuvé pendant ces essais était un `list` ou un `get`.

Les questions ci-dessous ont été posées en langage courant, sur le lab dans son état du 16 décembre. Aucune panne n'a été provoquée pour elles.

### Cas 1 : une alarme BGP sur un Tier-0 fédéré

Le workload domain dispose d'un Tier-0 fédéré, `fed-t0` (AS 65110), dont les Edges `edge-wld01-01a` et `edge-wld01-02a` sont en peering avec le routeur amont `10.1.6.1` (AS 65000). La procédure de démarrage du lab laisse ces Edges éteints, si bien que leurs alarmes BGP Down sont habituelles. Les Edges avaient été démarrés la veille.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case1.fr.svg" alt="Le hub atteint nsx-wld01-a 10.1.1.24, dont /infra ne contient aucun Tier-0, mais pas le Global Manager nsx-gm-01a 10.1.1.37, qui porte fed-t0 (AS 65110) et ses sessions BGP vers 10.1.6.1 (AS 65000).">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case1.fr.dark.svg" alt="Le hub atteint nsx-wld01-a 10.1.1.24, dont /infra ne contient aucun Tier-0, mais pas le Global Manager nsx-gm-01a 10.1.1.37, qui porte fed-t0 (AS 65110) et ses sessions BGP vers 10.1.6.1 (AS 65000).">
</figure>

> A BGP Down alarm was raised on Tier-0 gateway fed-t0 on nsx-wld01-a. Check the BGP sessions on edge-wld01-02a and tell me if the alarm is still valid.

Le premier tour a demandé cinq autorisations, toutes pour des appels `list` sur des objets NSX. `get_bgp_alarm_context` ne trouve aucune alarme BGP ou de routage ouverte sur l'un ou l'autre manager. Toutes les tentatives de lecture du Tier-0 échouent ensuite : `/infra/tier-0s/fed-t0` est un chemin invalide sur les deux managers, et la liste des Tier-0 est vide. L'assistant en donne la bonne raison. Le cluster d'Edges `fed-ec-a` a l'inter-site forwarding activé, donc `fed-t0` est un objet fédéré qui se trouve sous `/global-infra` du Global Manager, et aucun endpoint Global Manager n'est configuré dans le hub.

Le second tour, après un oui, a lancé les runbooks BGP qui n'ont pas besoin de l'objet Tier-0 : le diagnostic de flap n'a enregistré aucun flap sur l'Edge, et la vérification d'utilisation a trouvé le CPU datapath à 0 % et la mémoire sous 85 %.

![VCF Assistant, cas BGP : le verdict final selon lequel l'alarme est levée, sans flap enregistré et avec l'Edge au repos, et la demande d'un endpoint Global Manager pour lire les sessions elles-mêmes.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-bgp.webp)

Le verdict : l'alarme n'est plus valide, et l'état en direct des sessions ne peut pas être lu tant qu'aucun endpoint Global Manager n'est ajouté. L'assistant liste les appels exacts à lancer une fois cet endpoint en place.

Dans l'interface de NSX Manager, avec un filtre sur les types d'événement BGP, les alarmes de `fed-t0` sont en Resolved, et la liste des Tier-0 porte le badge Global qui tient la gateway hors de portée des outils Tier-0 du hub.

![NSX Manager, alarmes filtrées sur BGP Down et RTEP BGP Down : les alarmes de fed-t0 sont en Resolved.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-alarms-bgp.webp)

![NSX Manager, liste des Tier-0 Gateways avec une seule gateway, fed-t0, marquée Global, Active Active.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-tier0.webp)

> Lire les sessions d'un Tier-0 fédéré à travers le hub demande d'enregistrer le Global Manager comme endpoint.

### Cas 2 : capacité des Edges

Le workload domain route ses VPC à travers deux nodes Virtual Network Appliance, `vna-wld01-01a` et `vna-wld01-02a`, et tous deux avaient porté une alarme pour une mémoire à 80 %.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case2.fr.svg" alt="Barres mémoire de vna-wld01-01a (standby) et vna-wld01-02a (active) : mémoire 81,7 % et 82,6 %, heap_socket_0 82,8 % sur les deux, juste sous le seuil de 85 %, CPU datapath sous 1 %.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case2.fr.dark.svg" alt="Barres mémoire de vna-wld01-01a (standby) et vna-wld01-02a (active) : mémoire 81,7 % et 82,6 %, heap_socket_0 82,8 % sur les deux, juste sous le seuil de 85 %, CPU datapath sous 1 %.">
</figure>

> Check VNA utilization

Le portail propose exactement cette formulation sur sa page d'accueil. La première réponse n'a trouvé aucune alarme ouverte de CPU datapath ou de pool mémoire et a demandé quelle VNA analyser. Le deuxième message a nommé les deux VNA et demandé si un redimensionnement ou un scale-out était nécessaire ; l'assistant a annoncé le runbook `EdgeCapacity` et sa durée prévue, puis a attendu. Un oui au troisième tour l'a lancé.

| Node | État HA | CPU datapath | CPU services | Mémoire services | Pool mémoire le plus chargé |
|---|---|---|---|---|---|
| vna-wld01-01a | Standby | 0,06 % | 43,5 % | 81,7 % | heap_socket_0 82,8 % |
| vna-wld01-02a | Active | 0,78 % | 17,5 % | 82,6 % | heap_socket_0 82,8 % |

Le rapport détaille aussi le trafic par gateway. Sur le node actif, la gateway la plus chargée, `vpc-podinfo-demo-9r65t`, transmet 268 paquets par seconde, et aucune alarme de CPU datapath ou de pool mémoire n'a été ouverte sur les dernières 24 heures. Les moyennes sur 24 heures ne couvrent que les 13 heures de données que les nodes conservaient.

![Fin du rapport de capacité des Edges dans VCF Assistant : aucune alarme de capacité en 24 heures, et ni redimensionnement ni scale-out nécessaires pour vna-wld01-01a et vna-wld01-02a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-capacity.webp)

Le verdict : ni redimensionnement ni scale-out. La mémoire est le chiffre à surveiller : le pool heap est à deux points de son seuil de 85 % sur les deux nodes Medium. Avec un datapath au repos, ce niveau de mémoire ne traduit pas une charge. Dans l'interface, le même cluster tient en une ligne, deux nodes up, sans aucun de ces détails.

![NSX Manager, page Virtual Network Appliance Clusters : vna-cluster-wld01-a avec 2 nodes, 2 Up, statut Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c3-nsx-vna-cluster.webp)

### Cas 3 : préparation d'un upgrade NSX

Le NSX du workload domain a été mis à niveau en 9.1.2 trois jours plus tôt, la question se lit donc comme une revue en vue du prochain upgrade.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case3.fr.svg" alt="nsx-wld01-a 10.1.1.24 en 9.1.2 et sa liste NO-GO : Enhanced Datapath sans licence valide, edge-lb-01a coupé, sessions BFD down sur les Edges de fédération et esx-05a, et un nombre de nodes manager illisible.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case3.fr.dark.svg" alt="nsx-wld01-a 10.1.1.24 en 9.1.2 et sa liste NO-GO : Enhanced Datapath sans licence valide, edge-lb-01a coupé, sessions BFD down sur les Edges de fédération et esx-05a, et un nombre de nodes manager illisible.">
</figure>

> Is nsx-wld01-a ready for an NSX upgrade? List anything that would block it. Do not start a precheck job.

En un seul tour, l'assistant note d'abord que le bundle préparé correspond à la version en cours, 9.1.2, avec le dernier upgrade terminé, et présente ses constats pour tout upgrade futur. Le verdict est NO-GO :

| Constat | Ce qu'il recouvre dans ce lab |
|---|---|
| Enhanced Datapath utilisé sans licence valide (KB 427457), erreur de précheck 31510 | La licence NSX est en mode évaluation, le même défaut que dans le cas en CLI |
| `edge-lb-01a` avec la connectivité de management et MPA down | L'Edge du load balancer est éteint |
| Tunnels dégradés sur `edge-wld01-01a`, `edge-wld01-02a` (4 BFD down chacun) et `esx-05a` (2 down) | Les deux Edges de fédération et un hôte |
| Nombre de nodes manager non vérifié | L'appel d'état du cluster a renvoyé une entrée aux champs vides, une donnée manquante qui ne signale aucune panne |

Il ajoute l'ordre d'upgrade de la Federation (le Global Manager d'abord) et une liste de vérifications réussies : un backup du jour même, tous les hôtes et nodes VNA sains, chaque composant en 9.1.2. Aucun job de précheck n'a été lancé.

![Rapport de préparation d'upgrade de VCF Assistant pour nsx-wld01-a, avec les points bloquants classés par gravité.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-upgrade.webp)

La page Upgrade de NSX Manager concorde avec l'historique : statut Complete en 9.1.2.

![NSX Manager, page Upgrade : NSX Appliances en Complete, version courante 9.1.2.0.25929667, toutes les étapes du résumé d'upgrade en vert.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c4-nsx-upgrade.webp)

### Cas 4 : une east-west gateway Istio

Les cas 4 et 5 ne figurent pas dans la liste de Broadcom. Ils viennent des clusters VKS du workload domain. Deux d'entre eux, `mesh-a` et `mesh-b`, partagent un même VPC et forment un mesh Istio 1.30.0, multi-primary et multi-network. [L'article qui montre ce que fait Istio sur ces deux clusters](/fr/posts/what-istio-does-two-vks-clusters/) explique le mesh, et [la construction pas à pas](/fr/posts/istio-mesh-vks-build-step-by-step/) en donne tous les manifestes. Chaque cluster expose une east-west gateway sur le port 15443, derrière une adresse du load balancer NSX : `10.200.200.33` pour mesh-a et `10.200.200.34` pour mesh-b.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case4.fr.svg" alt="Le chemin tracé depuis le worker mesh-a 10.17.17.68, par la gateway du VPC et le tunnel Geneve 10.1.3.132 vers 10.1.3.131, jusqu'à vna-wld01-02a, où la trace s'arrête, avant les pods gateway derrière 10.200.200.34:15443.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case4.fr.dark.svg" alt="Le chemin tracé depuis le worker mesh-a 10.17.17.68, par la gateway du VPC et le tunnel Geneve 10.1.3.132 vers 10.1.3.131, jusqu'à vna-wld01-02a, où la trace s'arrête, avant les pods gateway derrière 10.200.200.34:15443.">
</figure>

> Workloads in VKS cluster mesh-a call a service in mesh-b through the Istio east-west gateway at 10.200.200.34, TCP 15443. Check connectivity from the mesh-a worker node 10.17.17.68 to 10.200.200.34 port 15443 and the state of that load balancer.

Après *confirm* et trois demandes d'autorisation pendant la découverte des endpoints, l'assistant datapath a lancé une trace en direct. Elle a capturé cinq vrais paquets du trafic du mesh, en deux flux, du node worker vers l'adresse de la gateway. La trace montre le chemin saut par saut : le paquet entre dans le routeur VPC de `vpc-podinfo-demo-9r65t` sur esx-07a, suit la route `10.200.200.34/32` vers le next hop `100.64.32.3`, passe en tunnel du VTEP `10.1.3.132` au VTEP `10.1.3.131` et arrive sur le port trunk de `vna-wld01-02a`, sur esx-05a. Le résultat est *partial path*, car la trace ne peut pas suivre le paquet à l'intérieur de la VNA, et aucun paquet de retour n'a été capturé.

L'assistant a ensuite trouvé le virtual server `mesh-b-9fcc008200932b2d1aa55_15443_TCP` dans l'inventaire du load balancer du VPC : VIP `10.200.200.34:15443`, activé, réalisé, créé pour un Service Kubernetes de type LoadBalancer, avec les trois ports associés sur la même adresse.

![VCF Assistant, cas Istio : le verdict consolidé, avec le chemin jusqu'à la VNA intact, le virtual server pour 10.200.200.34:15443 configuré et réalisé, et un avertissement sur un VTEP absent sur esx-06a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-istio.webp)

Le verdict : le chemin réseau de mesh-a jusqu'à l'adresse de la gateway est intact, et une éventuelle panne se situerait dans la couche applicative, du côté des pods de la gateway, des certificats mTLS ou des membres du pool. Cela correspond à l'état du cluster, où la gateway était saine. L'assistant signale aussi un VTEP absent pour le port du node sur esx-06a, comme point d'hygiène ; le lab n'a pas vérifié ce constat.

> La trace s'arrête à la VNA, et le pool n'a pas de health monitor, donc NSX ne peut pas savoir si quelque chose répond derrière l'adresse de la gateway. L'assistant l'a dit et a orienté vers le côté Kubernetes, pour lequel le hub n'a aucun outil.

Les deux clusters du mesh se trouvent dans ce même VPC, affiché ici dans l'interface de NSX Manager.

![NSX Manager, liste des VPC du projet holo-east avec vpc-podinfo-demo-9r65t déplié : CIDR privé 10.17.17.0/24, 6 subnets, statut Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c5-nsx-vpc-podinfo.webp)

### Cas 5 : les clusters VKS n'envoient aucune métrique au Supervisor

Personne n'a provoqué cette panne. Elle a été notée le 14 décembre : dans les clusters VKS, Telegraf tombe en timeout en envoyant ses données vers `10.1.8.136:10093`, et VCF Operations affiche les clusters avec zéro métrique.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case5.fr.svg" alt="Telegraf dans les clusters VKS envoie vers le virtual server 10.1.8.136:10093, DOWN car son pool n'a aucun membre ; le deployment metrics-aggregator qui devrait le remplir est à 0/1.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case5.fr.dark.svg" alt="Telegraf dans les clusters VKS envoie vers le virtual server 10.1.8.136:10093, DOWN car son pool n'a aucun membre ; le deployment metrics-aggregator qui devrait le remplir est à 0/1.">
</figure>

> VKS clusters send no metrics: Telegraf times out posting to 10.1.8.136 port 10093. What is wrong with that load balancer virtual server?

Au premier tour, l'assistant a trouvé le virtual server `workload-metrics-loadbalancer_10093_TCP` dans le VPC `vmware-system-supervisor-services-vpc` : activé, réalisé, et DOWN à l'exécution. Son pool est DOWN lui aussi, sans membre, sans groupe de membres et sans health monitor. Le second tour l'a confirmé et a ajouté un détail : le pool a été révisé 322 fois, un contrôleur continue donc de le gérer, et pourtant il ne contient rien.

![VCF Assistant, cas des métriques VKS : le virtual server du load balancer sur 10.1.8.136:10093 est DOWN, car son pool n'a aucun membre.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vks.webp)

Le verdict : le load balancer est sain et n'a nulle part où envoyer le trafic, la panne se trouve donc côté Supervisor, là où devraient tourner les pods qui reçoivent les métriques. L'assistant s'arrête là, puisque le hub n'a aucun outil Kubernetes. Sur le Supervisor, `kubectl` montre la suite. Dans le namespace `svc-metrics-aggregator-3qs7w`, le deployment `metrics-aggregator` est à 0/1, avec 340 pods en `ProviderFailed`, car le Secret `tls-8837e947-e480-4470-9dc9-63fd2ac0f861` du volume `metrics-endpoint-upstream-tls-config` n'existe dans aucun namespace. La panne est diagnostiquée et n'est pas corrigée.

Les deux alarmes sont visibles dans l'interface de NSX Manager, filtrée sur la fonctionnalité Load Balancer. La paire `harbor-nginx` voisine appartient à un registre mis à zéro volontairement.

![NSX Manager, alarmes filtrées sur Load Balancer : Virtual Server Status Down et Pool Status Down pour workload-metrics-loadbalancer et pour harbor-nginx.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c6-nsx-alarms-lb.webp)

## Stockage : l'agent vSAN

Le hub fournit aussi un assistant vSAN, `vsan-agent`, avec un serveur MCP pour vSAN ; les deux sont installés et désactivés. Le portail décrit le périmètre de l'assistant sur les clusters OSA et ESA : alarmes de santé, objets inaccessibles ou dégradés, pannes de disques et de disk groups, capacité et slack space, connectivité réseau, MTU et flapping de NIC, et performances. Le serveur a besoin d'un endpoint vCenter. Cette partie ajoute les deux vCenters du lab et pose trois questions sur le cluster du workload domain, `cluster-wld01-01a`.

### Ce que le serveur vSAN expose

Le mapping de rôles du serveur liste 29 outils, tous avec la capacité `read`. La plupart lisent vCenter et vSAN : clusters, hôtes, datastores, VM et leurs storage policies, disk groups, placement des objets, objets non associés, capacité (physique, effective, historique et par fault domain), health checks du cluster et métriques de performance. Trois outils portent aussi `execute` : `parse_esx_log` (également marqué sensible), `check_nic_flapping` et `query_vsan_runtime_network_health`. La politique d'admission retire les outils génériques `raw_api`, `entity_crud` et `discover_apis`, et le déploiement désactive les outils de protection des données (`VSAN_DP_ENABLED=false`). Aucun outil de cet ensemble ne peut modifier le cluster.

### La configuration dans le portail

La configuration se fait en trois étapes dans Settings.

1. **Faire confiance au certificat vCenter.** Chaque vCenter du lab signe son propre certificat avec sa VMCA. Le hub faisait déjà confiance à la racine de vc-mgmt-a, ajoutée pour les endpoints NSX. La racine de vc-wld01-a se télécharge sur `https://vc-wld01-a.site-a.vcf.lab/certs/download.zip` et s'ajoute dans Certificates › Add certificate.

![Settings de VCF Assistant, onglet Certificates : deux racines de CA, vcf-lab-vmca et vc-wld01-a-vmca, toutes deux valides jusqu'en 2036.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vsan-cert.webp)

2. **Ajouter les endpoints.** Dans AI Configurations › MCP Servers › vSAN MCP Server › Add endpoint, le formulaire demande un nom, l'adresse du vCenter, un nom d'utilisateur et un mot de passe, et le mode de vérification du certificat. Le mode par défaut, CA certificates, fait confiance à toutes les racines envoyées. Les deux endpoints utilisent un compte vCenter avec le rôle read-only, `svc-vcfplan@vsphere.local`, créé plus tôt pour un autre outil du lab. Le premier endpoint enregistré devient l'endpoint par défaut, donc vc-wld01-a passe en premier.

![vSAN MCP Server, formulaire Add endpoint : nom vc-wld01-a, adresse vc-wld01-a.site-a.vcf.lab, le compte read-only, et la vérification du certificat réglée sur CA certificates.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vsan-endpoint-form.webp)

3. **Activer le serveur** avec son toggle. Le serveur recharge son fichier d'endpoints en quelques secondes, et son log montre les deux endpoints initialisés.

![Liste MCP Servers avec le vSAN MCP Server activé et deux endpoints, vc-mgmt-a et vc-wld01-a, le second marqué par défaut.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vsan-endpoints.webp)

Le badge d'état est resté sur *Unknown* pour les deux endpoints, même après Refresh status, alors que les appels vSAN passaient. Claude Code lit sa liste d'outils à la connexion : les outils vSAN n'y apparaissent qu'après une reconnexion (`/mcp`), pas dans une session déjà ouverte.

Le relais a demandé une modification de plus. L'agent vSAN envoie `temperature` et `top_p` dans la même requête, ce que Claude Sonnet 4.6 refuse avec un HTTP 400, et le portail affiche ce refus sous la forme *The model rejected the request as malformed*. Les assistants NSX avaient fonctionné sans cette correction. Le relais supprime désormais `top_p` quand les deux sont présents.

### Cas 6 : la santé du cluster vSAN

> What is the current health status of the vSAN cluster cluster-wld01-01a on vc-wld01-a? List any failed health checks and what they mean.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case6.fr.svg" alt="cluster-wld01-01a avec les hôtes esx-05a, esx-06a et esx-07a, score de santé 97, et ses trois avertissements : format sur disque 23, service de performance désactivé, contrôleur PVSCSI hors du guide de compatibilité.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case6.fr.dark.svg" alt="cluster-wld01-01a avec les hôtes esx-05a, esx-06a et esx-07a, score de santé 97, et ses trois avertissements : format sur disque 23, service de performance désactivé, contrôleur PVSCSI hors du guide de compatibilité.">
</figure>

Le premier tour décrit un cluster vSAN 9.1.2 OSA avec un score de santé de 97 : 45 des 49 vérifications passent, et trois sont en avertissement. Le format sur disque est inférieur à la version 25 sur les neuf disques, le contrôleur PVSCSI ne figure pas dans le guide de compatibilité (quatre vérifications dépendantes du contrôleur sont donc sautées), et le performance service est désactivé. Un second tour, après un oui, a ajouté les rôles des hôtes (esx-07a master, esx-06a backup), la disposition des disques (un disque de cache de 90 Gio et deux disques de capacité de 450 Gio par hôte) et la répartition de la capacité.

![VCF Assistant, cas de santé vSAN : l'avertissement sur le performance service, la notice CEIP et un tableau récapitulatif des actions prioritaires.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vsan-health.webp)

Chaque avertissement se vérifie dans vCenter. `esxcli vsan storage list` indique le format sur disque 23 sur les disques d'esx-05a, le cluster ne contient aucune configuration de performance service, et PVSCSI est bien le contrôleur d'un hôte imbriqué. La page Issues du cluster liste les trois mêmes alarmes vSAN.

![vSphere Client, cluster-wld01-01a, Monitor › All Issues : alarmes sur la version du format de disque, la compatibilité matérielle et l'état du performance service, plus une alarme de latence réseau et deux alarmes CPU d'hôte.](/images/vcf-agentic-ai-hub-claude-troubleshooting/vc-vsan-issues.webp)

L'assistant a lu l'avertissement sur le contrôleur comme attendu dans un lab imbriqué et l'a tenu à part des deux avertissements qui demandent une action.

### Cas 7 : ce qui remplit le datastore

> Why is the vSAN datastore on cluster-wld01-01a filling up and what is consuming the space? Include the capacity trend and how much room is left before vSAN slack space is at risk.

Le datastore contient 1,52 Tio sur 2,64 Tio, soit 57,7 %, sans espace de snapshot. Les disques virtuels occupent 1,14 Tio et les namespaces de VM 251 Gio. Aucune tendance n'est disponible : l'appel de capacité historique échoue avec *Stats primary cannot be found in the cluster*, une conséquence du performance service que le cas 6 a trouvé désactivé.

Au second tour, l'assistant a listé les VM et en a trouvé 363 éteintes, pour la plupart nommées `metrics-aggregator-6ddb867dfb-*` ou `auto-attach-*`. Les VM `metrics-aggregator` sont des vSphere Pods du deployment Supervisor du cas 5, le récepteur de métriques qui échoue faute de son Secret TLS. L'assistant a aussi signalé 84 objets vSAN non associés, 57 disques et 27 namespaces, avec une taille logique en thin de 8 Tio.

![VCF Assistant, cas de capacité vSAN : le tableau récapitulatif, avec les VM Kubernetes éteintes et les objets non associés en tête.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vsan-capacity.webp)

vCenter confirme la piste et en corrige l'ampleur. Au moment de la vérification, il contenait 494 VM `metrics-aggregator`, chacune avec environ 0,3 Gio engagés, contre 340 pods en échec la veille. Cela fait environ 145 Gio, et le chiffre augmente à chaque nouvelle tentative du deployment en échec. La fuite est réelle et représente environ un dixième de l'espace utilisé. L'assistant en a fait le principal consommateur des 1,14 Tio de disques virtuels, ce qu'elle n'est pas. La liste sur laquelle l'assistant a travaillé était aussi incomplète, avec 393 VM quand vCenter en compte 580. Les 84 objets non associés n'ont pas été vérifiés.

La partie sur le slack space demande une seconde lecture. La formule de l'assistant place la réserve d'opérations à environ 2 430 Gio, plus que l'espace libre, alors que les health checks vSAN qu'il cite valident à la fois la réserve d'opérations et la réserve de reconstruction d'hôte. Les health checks viennent de vSAN lui-même et sont le chiffre à retenir.

> Le cas 7 ramène au cas 5. La panne du Supervisor qui bloque les métriques VKS laisse aussi une VM de pod éteinte sur le datastore à chaque nouvelle tentative, et restaurer le Secret manquant arrête les deux.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-chain.fr.svg" alt="Une panne du Supervisor, deux symptômes : le Secret manquant bloque metrics-aggregator à 0/1, ce qui vide le pool de 10.1.8.136:10093 (cas 5) et laisse 494 VM de pod éteintes, environ 145 Gio, sur vsan-wld01-01a (cas 7).">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-chain.fr.dark.svg" alt="Une panne du Supervisor, deux symptômes : le Secret manquant bloque metrics-aggregator à 0/1, ce qui vide le pool de 10.1.8.136:10093 (cas 5) et laisse 494 VM de pod éteintes, environ 145 Gio, sur vsan-wld01-01a (cas 7).">
</figure>

### Cas 8 : le réseau vSAN

> Check the vSAN network on cluster-wld01-01a: vmkernel adapters, MTU, partitions, and any NIC flapping on the hosts.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case8.fr.svg" alt="Le hub lit la santé vSAN par vc-wld01-a 10.1.1.11, mais n'atteint ni les hôtes esx-05a à 07a, qui ne sont pas des endpoints, ni Log Insight, qui n'a pas d'endpoint.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-case8.fr.dark.svg" alt="Le hub lit la santé vSAN par vc-wld01-a 10.1.1.11, mais n'atteint ni les hôtes esx-05a à 07a, qui ne sont pas des endpoints, ni Log Insight, qui n'a pas d'endpoint.">
</figure>

Le premier tour a lu la partie réseau des health checks : une vmknic vSAN sur chaque hôte, le ping à grande taille de paquet réussi pour vSAN et vMotion, aucune partition, une connectivité unicast et une latence dans les normes, et aucun problème de TSO, de LACP ou d'IP dupliquée. Le second tour a tenté les trois vérifications que le service de santé ne couvre pas, et a signalé chacune comme non exécutée, avec la raison.

![VCF Assistant, cas du réseau vSAN : le tableau final, tous les health checks vCenter au vert et trois vérifications non exécutées, avec le verdict sain avec des lacunes de couverture.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vsan-network.webp)

| Vérification | Pourquoi elle n'a pas tourné |
|---|---|
| Détail des adaptateurs vmkernel, ping en direct entre hôtes | Les outils demandent que chaque hôte ESXi soit enregistré comme endpoint de type `esxi-host`, et seuls les deux vCenters le sont |
| Flapping de NIC (*NIC Link is Down* dans le log du kernel) | Le serveur Log Insight est activé dans le hub mais n'a aucun endpoint |

Le verdict, sain avec deux lacunes de couverture, correspond à la configuration du hub. Après la réponse, vCenter a levé une alarme *Network latency check* sur le cluster, à côté d'alarmes CPU sur esx-06a et esx-07a : le health check est une mesure à un instant donné, et les trois hôtes imbriqués partagent le même matériel physique.

## L'assistant NetOps

Le `netops-assistant` répond aux questions sur les flux : trafic bloqué ou autorisé, trafic associé à une règle de firewall, analyses east-west et north-south, bande passante entre VM ou entre VPC, et les expressions de requête qui les sous-tendent. Ses données viennent de VCF Operations for Networks, via le serveur MCP NetOps, installé et désactivé.

Son jeu d'outils est réduit et en lecture seule : `get_flows`, `get_flows_paginated`, `get_flow_summary`, `get_top_talkers`, `get_unprotected_flows` (les flux qu'aucune règle de firewall ne couvre), `search_ql` pour le langage de recherche du produit, et `get_version`. La politique d'admission retire `raw_api` et `entity_crud`, il ne peut donc rien modifier non plus dans VCF Operations for Networks. Son formulaire d'endpoint est le même que celui de vSAN : une adresse, un compte et la vérification du certificat.

Ce lab n'exécute pas VCF Operations for Networks, l'assistant n'a donc rien à lire. Interrogé avec l'une des suggestions du portail, il répond que les outils VCF Operations for Networks ne sont pas disponibles et renvoie vers le serveur désactivé.

![VCF Assistant répond à « How many flows were dropped in the last 7 days? » : les outils VCF Operations for Networks ne sont pas disponibles, activer le serveur MCP dans Settings.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-netops-flows.webp)

Deux cas de cet article montrent où il aurait sa place. Dans le cas en CLI qui suit, les enregistrements de flux auraient montré si le trafic podinfo rencontrait la moindre règle, la question que posent ses compteurs de hits à zéro. Dans le cas 2, les top talkers par VPC nommeraient les workloads derrière les 268 paquets par seconde de la gateway la plus chargée. Ni l'un ni l'autre n'a été testé ici.

## Un cas en CLI : le firewall qui n'applique rien

Le seul cas mené en ligne de commande utilise Claude Code connecté à l'endpoint MCP du hub, comme configuré plus haut. C'est le premier cas réseau de la liste de Broadcom, une connexion entre deux applications. Contrairement au portail, Claude Code peut continuer en dehors du hub quand les outils du hub s'arrêtent, avec SSH et l'API NSX, si son utilisateur l'y autorise.

<figure class="themefig">
<img class="fig-light" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-cli.fr.svg" alt="Le trafic d'argocd-server 172.31.0.2 vers podinfo 172.31.0.34:9898 est livré : nsx-wld01-a 10.1.1.24 montre la règle DROP réalisée avec 0 hit, tandis que l'hôte ESX a le firewall désactivé faute de licence et ignore la règle.">
<img class="fig-dark" src="/images/vcf-agentic-ai-hub-claude-troubleshooting/diagram-cli.fr.dark.svg" alt="Le trafic d'argocd-server 172.31.0.2 vers podinfo 172.31.0.34:9898 est livré : nsx-wld01-a 10.1.1.24 montre la règle DROP réalisée avec 0 hit, tandis que l'hôte ESX a le firewall désactivé faute de licence et ignore la règle.">
</figure>

Claude Code voit les jeux d'outils NSX, Log Insight et sandbox Python. Deux limites d'outils sont apparues d'emblée. `list_vms` appelle un chemin vCenter sur le NSX Manager et renvoie une erreur 404 ; `search` avec `resource_type:VirtualMachine` donne le même inventaire. Le test de connectivité ne sait pas résoudre une VM sans adresse IP gérée par NSX ; il fonctionne en lui passant les adresses IP source et destination.

### Tracer un flux qu'une policy devrait bloquer

Le flux de test part du pod du serveur Argo CD (`172.31.0.2`, VPC `vpc-argocd-gitops`) vers un pod podinfo (`172.31.0.34`, VPC `vpc-podinfo-demo-9r65t`) sur le port TCP 9898. Le test de connectivité choisit de lui-même un traceflow, résout les deux pods vers leurs ports de subnet VPC et renvoie tout le chemin en une seule réponse.

![Claude Code, trace de référence : le paquet quitte le premier VPC, traverse le Default Transit Gateway et arrive dans le second VPC, le tout sur esx-05a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-trace-baseline.webp)

La panne est ensuite provoquée avec le compte admin NSX, en dehors du hub : une policy nommée `maintenance-freeze` dans le VPC podinfo, avec une seule règle qui bloque exactement ce flux.

```text
PATCH /policy/api/v1/orgs/default/projects/<project>/vpcs/vpc-podinfo-demo-9r65t/security-policies/maintenance-freeze
{
  "category": "Application", "sequence_number": 50,
  "rules": [{
    "id": "freeze-9898", "action": "DROP", "direction": "IN_OUT", "logged": true,
    "source_groups": ["172.31.0.2"], "destination_groups": ["172.31.0.34"],
    "service_entries": [{"resource_type": "L4PortSetServiceEntry", "l4_protocol": "TCP", "destination_ports": ["9898"]}]
  }]
}
```

NSX indique que la policy est réalisée, et pourtant la même trace se termine toujours par Delivered, sans aucune étape de firewall sur le chemin.

![Claude Code, la même trace après la règle de drop : la règle est réalisée, le paquet est toujours délivré, et toutes les règles du VPC affichent zéro hit.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-trace-after.webp)

La panne provoquée a révélé une vraie panne. Le distributed firewall n'applique rien dans ce VPC. Toutes les règles du VPC affichent zéro hit, y compris les deux policies déjà en place. Le firewall est activé au niveau global et au niveau du projet, la liste d'exclusion est vide, et la licence NSX est en mode évaluation jusqu'au 27 décembre 2026.

La réponse est venue plus tard, une fois l'endpoint du workload domain passé de `audit` à `admin`, puisque le compte Auditor ne peut pas installer les runbooks sur le NSX Manager. Le hub fournit des runbooks côté hôte en plus de ceux des Edges, et `DfwRuleInspectDynamic` est fait pour cette question : à partir d'un port et d'un ID de règle, il cherche la règle dans le filtre firewall de ce port sur l'hôte ESX.

![Claude Code, le runbook d'inspection de règle indique qu'aucun filtre firewall n'existe sur le port, suivi de l'état du firewall lu sur l'hôte : disabled.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-dfw.webp)

Le runbook n'arrive jamais jusqu'à la règle : le port podinfo n'a aucun filtre firewall, pas plus que le port d'un node VKS sur un autre hôte. Un second runbook, `VifPortDiagnosticsDynamic`, confirme que le port lui-même est sain : débloqué, connecté, sur le bon segment.

La dernière étape est hors de portée du hub, puisque la CLI en SSH est bloquée pour tous les rôles. Sur l'hôte, `nsxcli -c "get firewall status"` répond `firewall: disabled`, et le log NSX répète une même ligne toutes les dix secondes : `dfw: No valid DFW license or cluster is disabled. Operation discarded`. Le NSX Manager ne contient qu'une seule entrée de licence, *Evaluation Mode*, et aucune licence firewall. Les hôtes rejettent donc toutes les règles de firewall qu'ils reçoivent, pendant que le NSX Manager continue d'indiquer les policies comme réalisées.

> Le NSX Manager ne donnait aucun signe de problème : l'état de réalisation de la policy était un succès et aucune alarme firewall n'était ouverte. Les seuls indices étaient les compteurs de hits à zéro et une trace sans étape de firewall, et le runbook côté hôte les a confirmés. Une policy réalisée avec zéro hit sur toutes les règles d'un périmètre mérite un passage de `DfwRuleInspectDynamic` avant toute autre recherche.

Le lab n'a pas de licence firewall à ajouter, le cas s'arrête donc au diagnostic. La policy de test est supprimée, et les deux policies podinfo restent dans NSX comme une configuration qu'aucun hôte n'applique.

L'interface de NSX Manager montre la même chose que son API. Avec les objets VPC affichés, la page Distributed Firewall du projet liste les policies Argo CD et podinfo avec un statut Success en vert, et la page Licenses ne contient que l'entrée Evaluation Mode.

![NSX Manager, page Distributed Firewall du projet holo-east avec les objets VPC affichés : les policies argocd et podinfo sont toutes en statut Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-dfw-policies.webp)

![NSX Manager, page Licenses avec une seule entrée, Evaluation Mode, valide jusqu'au 27 décembre 2026.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-licences.webp)

### La même question dans le portail

Posée le 16 décembre, une fois la policy de drop supprimée et les deux policies podinfo toujours en place, la question a conduit l'assistant datapath du portail jusqu'au symptôme par lui-même. Son traceflow a été délivré dans les deux sens sans étape de firewall ; il en a conclu que le distributed firewall n'applique rien sur esx-05a, et a vérifié que la règle default-deny du VPC bloquerait ce flux s'il le faisait. Le runbook `DfwRuleRealization` a indiqué les règles du VPC comme *invalid* dans le control plane. L'assistant a mis en cause un échec de réalisation et a proposé de redémarrer l'agent de l'hôte, après deux tours et seize demandes d'autorisation, la plupart pour des scripts dans la sandbox Python.

![VCF Assistant, cas du firewall : le verdict final selon lequel le distributed firewall n'applique pas les règles du VPC sur esx-05a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-dfw.webp)

Le symptôme et l'hôte étaient les bons. La cause, l'absence de licence firewall, se trouve dans la CLI et le syslog de l'hôte, qu'aucun outil du hub n'atteint. Redémarrer l'agent de l'hôte n'aurait rien changé.

## Ce que le hub apporte, et ses limites

Sur Claude, les assistants du portail suivent un plan, confirment avant un runbook, demandent l'autorisation avant chaque appel sensible et rendent un rapport avec un tableau de preuves. Dans le cas 2, ils ont renvoyé un détail de capacité par gateway que l'interface NSX n'affiche pas, et dans le cas 5, deux objets de load balancer ont mené directement au Supervisor. Les runbooks ne s'exécutent que si l'endpoint NSX utilise un compte autorisé à les installer, soit `admin` sur l'endpoint du workload domain dans ce lab, avec le contrôle de rôle du hub comme seule protection.

Les assistants partagent les limites du hub. Les outils Tier-0 ne lisent pas un Tier-0 fédéré sous `/global-infra`, la CLI en SSH est bloquée pour tous les rôles, et le hub n'a aucun outil Kubernetes ni Istio : les cas 4 et 5 se sont donc arrêtés à la limite de NSX, et le cas en CLI a eu besoin du shell de l'hôte. Deux fois, la vue NSX semblait saine alors que la panne était ailleurs : des policies réalisées qu'aucun hôte n'appliquait, et un pool de load balancer sans health monitor, incapable de dire si quelque chose répond derrière lui.

Avec un compte vCenter en lecture seule et sans endpoint ESXi ni Log Insight, l'agent vSAN a nommé correctement chaque avertissement de santé, a dit quelles vérifications il ne pouvait pas exécuter, et a trouvé les VM de pods obsolètes derrière une partie de l'occupation du datastore. Il a aussi surestimé cette piste et contredit ses propres health checks sur le slack space : ses chiffres sont à vérifier dans vCenter. L'assistant NetOps a besoin de VCF Operations for Networks et reste inactif sans lui.

Le hub n'a pas de type de fournisseur Anthropic, et sa sonde de santé comme son appel de routage ne correspondent pas à l'endpoint compatible OpenAI d'Anthropic : le portail a donc besoin d'un petit relais pour tourner sur Claude. Claude Code n'en a pas besoin : il se connecte à l'endpoint MCP avec une connexion OAuth, ne reçoit que les outils et peut sortir du hub quand les outils s'arrêtent, ce qui a permis au cas en CLI de trouver la licence manquante.
