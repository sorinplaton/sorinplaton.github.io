---
title: "VCF Agentic AI Hub : installation, Claude via MCP, le portail sur Claude et six cas de dépannage"
draft: true
date: 2026-12-15
description: "Le fling VCF Agentic AI Hub place des serveurs MCP pour NSX et d'autres composants VCF derrière une seule gateway, avec une connexion Keycloak et un contrôle de rôle à chaque appel d'outil. Cet article l'installe à côté d'un lab VCF 9.1 imbriqué, y connecte Claude Code comme client MCP externe et déroule six cas de dépannage à travers cette connexion : un distributed firewall qui n'applique rien, des alarmes BGP, la capacité des Edges, la préparation d'un upgrade NSX, une panne dans un mesh Istio et des clusters VKS qui n'envoient aucune métrique. Il définit ensuite Claude comme fournisseur LLM du portail propre au hub, via un petit relais, et pose les mêmes questions aux assistants du portail."
summary: "Le fling VCF Agentic AI Hub installé sur un hôte physique en 52 minutes, avec deux problèmes de l'installeur à contourner. Claude Code se connecte via MCP avec un rôle en lecture seule, puis traite six cas. Les runbooks du hub ont trouvé des ports sans filtre firewall alors que le NSX Manager indiquait les policies comme réalisées. Ses limites : un Tier-0 fédéré est invisible pour les outils Tier-0, la CLI en SSH est bloquée, il n'y a aucun outil Kubernetes, et les runbooks demandent un compte NSX autorisé à les installer. Les assistants du portail tournent aussi sur Claude dès qu'un relais ajoute ce que les appels de style OpenAI du hub omettent, et ils arrivent aux mêmes verdicts dans un format de rapport fixe."
tags: ["VCF 9.1", "NSX", "IA", "MCP", "Claude", "Agentic AI Hub", "Dépannage", "VKS", "Istio", "Notes de terrain"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-dfw.webp"]
params:
  seoDescription: "Fling VCF Agentic AI Hub : installation, Claude Code connecté via MCP et six cas de dépannage NSX et VKS, avec ce que le hub a trouvé et manqué."
---

Le VCF Agentic AI Hub est un fling, une préversion gratuite et sans support. Il place des serveurs MCP pour NSX, VCF Operations for Networks et Logs, vSAN, une sandbox Python et un assistant de scripts derrière une seule gateway, avec Keycloak pour la connexion et un contrôle de rôle à chaque appel d'outil. Il fournit aussi ses propres assistants, qui ont besoin d'un fournisseur LLM configuré sur l'appliance.

Cet article comporte quatre parties. La première installe le fling à côté d'un lab VCF 9.1 imbriqué. La deuxième y connecte Claude Code comme client MCP externe : Claude raisonne, et le hub fournit les outils, les credentials NSX et le contrôle d'accès. La troisième déroule six cas de dépannage à travers cette connexion, quatre tirés de la liste de l'éditeur et deux issus des clusters VKS du lab. La quatrième définit Claude comme fournisseur LLM du portail propre au hub, via un petit relais, et pose les mêmes questions à ses assistants. L'article se termine sur ce que le hub apporte et sur l'endroit où il s'arrête.

## Installer le fling Agentic AI Hub

Le fling est livré sous forme d'un seul zip de 17 Go. Il contient l'installeur pour chaque plateforme, la CLI du runtime (`vmsp`), l'OVA du runtime des services VCF et le bundle du composant VCF-AI. L'installeur déploie une appliance Kubernetes à un seul node sur un vCenter existant, à l'aide d'une VM de bootstrap temporaire qu'il supprime à la fin, puis y installe le composant : Keycloak, l'AI gateway Envoy, les serveurs MCP pour NSX, VCF Operations for Networks et Logs, une sandbox Python, l'assistant de scripts et les assistants intégrés.

### Emplacement dans le lab

L'installeur déconseille l'ESXi imbriqué. L'appliance fait tourner etcd, et un hôte imbriqué ajoute un second hyperviseur sous chaque écriture et chaque vCPU. Le lab déploie donc l'appliance via le vCenter externe sur le Dell R740 physique, en dehors des domaines Holodeck. Cet emplacement garde aussi l'appliance active quand le lab imbriqué est arrêté.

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

Le hub propose deux accès. Son propre portail fait tourner des assistants intégrés, qui ont besoin d'un fournisseur LLM configuré sur l'appliance. Cette partie utilise le second accès : un client MCP externe comme Claude Code s'adresse directement aux serveurs MCP via la gateway du hub, sans LLM sur l'appliance. Le portail, cette fois sur Claude, vient plus loin dans l'article.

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

**Certificats.** Les serveurs MCP vérifient les appliances qu'ils appellent. Le CA du lab et les certificats des NSX Managers sont envoyés sur la page Certificates. Sans eux, un endpoint affiche *TLS verification failed*.

![Page Settings, Certificates du portail, qui contient les bundles de CA auxquels les serveurs MCP font confiance.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-certs.webp)

**Endpoints.** Dans Settings › AI Configurations › MCP Servers, chaque serveur reçoit un ou plusieurs endpoints : un nom, une adresse, un nom d'utilisateur et un mot de passe, et le bundle CA auquel faire confiance. Le lab enregistre les deux NSX Managers et désigne celui du workload domain comme endpoint par défaut. Juste après l'installation, seule la sandbox Python est activée, et chaque serveur utilisé par le lab s'active dans cette même liste.

![Settings, AI Configurations juste après l'installation : six serveurs MCP listés, seule la sandbox Python activée, et aucun fournisseur LLM configuré.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-mcp-servers.webp)

| Serveur | Endpoint | Compte |
|---|---|---|
| NSX | `nsx-wld01-a.site-a.vcf.lab` (par défaut) | Utilisateur NSX avec le rôle Auditor au départ, `admin` dès que les runbooks sont nécessaires (cas 2) |
| NSX | `nsx-mgmt-a.site-a.vcf.lab` | Utilisateur NSX avec le rôle Auditor |
| Operations for Networks | Pas déployé dans ce lab, le serveur reste donc désactivé | |
| Logs | Aucun endpoint configuré dans ce lab | |

Le compte Auditor ajoute un second filet de sécurité côté NSX. Quoi que le hub autorise, NSX refuse lui-même toute modification venant de ce compte. Le prix à payer concerne les runbooks de diagnostic : NSX doit les installer avant de les exécuter, et un Auditor n'en a pas le droit. Un endpoint en `admin` laisse les rôles du hub comme seule protection, et l'utilisateur de Claude doit donc garder le rôle VCF Viewer.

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

Un client externe ne reçoit que les outils. Les assistants intégrés disposent en plus de plans d'investigation, de prompts métier et de garde-fous, qui restent dans le hub. Un court `CLAUDE.md` dans le répertoire de travail comble l'essentiel de cet écart :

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

La partie suivante soumet six questions de dépannage à cette connexion.

## Dépanner avec Claude à travers le hub

L'article de Broadcom qui présente le hub cite plusieurs cas réseau : une connexion qui échoue entre deux applications, un peer BGP qui flappe, la capacité des Edges, la préparation d'un upgrade NSX et l'analyse de flux. Cette partie déroule les quatre premiers sur le lab depuis Claude Code, connecté à l'endpoint MCP du hub, et ajoute deux cas issus des clusters VKS du lab. L'analyse de flux est laissée de côté, car elle demande VCF Operations for Networks, que ce lab n'exécute pas. Les assistants du portail reçoivent les mêmes questions dans la partie suivante, une fois Claude défini comme leur fournisseur LLM.

### Remettre le hub en service

L'appliance était éteinte avant cette session. Il suffit de démarrer la VM dans vCenter : tous les pods du hub sont prêts environ trois minutes après la mise sous tension. Rien n'est à réinstaller, et les endpoints NSX, le bundle CA et les comptes utilisateurs sont conservés.

Claude Code se reconnecte comme le décrit la partie précédente, à condition que la variable du CA soit exportée dans le shell qui le lance, par exemple depuis `~/.bashrc`.

### Ce que Claude reçoit

Une fois connecté, Claude voit les jeux d'outils NSX, Log Insight et sandbox Python. Au début de la session, les deux endpoints NSX utilisent le compte `audit`, en lecture seule.

> Deux limites d'outils sont apparues dès les premières minutes. `list_vms` appelle un chemin vCenter sur le NSX Manager et renvoie une erreur 404 ; `search` avec `resource_type:VirtualMachine` donne le même inventaire. Le test de connectivité ne sait pas résoudre une VM sans adresse IP gérée par NSX ; il fonctionne en lui passant les adresses IP source et destination.

### Cas 1 : une connexion qui échoue entre deux applications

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

La panne provoquée s'est transformée en vraie panne : le distributed firewall n'applique rien dans ce VPC. Toutes les règles du VPC affichent zéro hit, y compris les deux policies déjà en place. Le firewall est activé au niveau global et au niveau du projet, la liste d'exclusion est vide, et la licence NSX est en mode évaluation jusqu'au 27 décembre 2026.

La réponse est venue plus tard, une fois le compte de l'endpoint autorisé à lancer des runbooks (le cas 2 explique ce changement). Le hub fournit des runbooks côté hôte en plus de ceux des Edges, et `DfwRuleInspectDynamic` est fait pour cette question : à partir d'un port et d'un ID de règle, il cherche la règle dans le filtre firewall de ce port sur l'hôte ESX.

![Claude Code, le runbook d'inspection de règle indique qu'aucun filtre firewall n'existe sur le port, suivi de l'état du firewall lu sur l'hôte : disabled.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-dfw.webp)

Le runbook n'arrive jamais jusqu'à la règle : le port podinfo n'a aucun filtre firewall, pas plus que le port d'un node VKS sur un autre hôte. Un second runbook, `VifPortDiagnosticsDynamic`, confirme que le port lui-même est sain : débloqué, connecté, sur le bon segment.

La dernière étape est hors de portée du hub, puisque la CLI en SSH est bloquée pour tous les rôles. Sur l'hôte, `nsxcli -c "get firewall status"` répond `firewall: disabled`, et le log NSX répète une même ligne toutes les dix secondes : `dfw: No valid DFW license or cluster is disabled. Operation discarded`. Le NSX Manager ne contient qu'une seule entrée de licence, *Evaluation Mode*, et aucune licence firewall. Les hôtes rejettent donc toutes les règles de firewall qu'ils reçoivent, pendant que le NSX Manager continue d'indiquer les policies comme réalisées.

> Le NSX Manager ne donnait aucun signe de problème : l'état de réalisation de la policy était un succès et aucune alarme firewall n'était ouverte. Les seuls indices étaient les compteurs de hits à zéro et une trace sans étape de firewall, et le runbook côté hôte les a confirmés. Une policy réalisée avec zéro hit sur toutes les règles d'un périmètre mérite un passage de `DfwRuleInspectDynamic` avant toute autre recherche.

Le lab n'a pas de licence firewall à ajouter, le cas s'arrête donc au diagnostic. La policy de test est supprimée, et les deux policies podinfo restent dans NSX comme une configuration qu'aucun hôte n'applique.

L'interface de NSX Manager raconte la même histoire que son API. Avec les objets VPC affichés, la page Distributed Firewall du projet liste les policies Argo CD et podinfo avec un statut Success en vert, et la page Licenses ne contient que l'entrée Evaluation Mode.

![NSX Manager, page Distributed Firewall du projet holo-east avec les objets VPC affichés : les policies argocd et podinfo sont toutes en statut Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-dfw-policies.webp)

![NSX Manager, page Licenses avec une seule entrée, Evaluation Mode, valide jusqu'au 27 décembre 2026.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c1-nsx-licences.webp)

### Cas 2 : des peers BGP down

La requête d'alarmes lancée pendant le cas 1 a renvoyé plus que ce que demandait la question du firewall. Trois Edge nodes du workload domain sont éteints, leurs canaux de management et de contrôle sont down, et les alarmes BGP et de routage sur deux d'entre eux datent de deux jours.

![Claude Code, alarmes ouvertes sur nsx-wld01-a regroupées par type d'événement : VM d'Edge arrêtées, canaux de management et de contrôle down, BGP et routage down, mémoire à 80 % sur les nodes VNA, pool et virtual server de load balancer down.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-alarms.webp)

`get_bgp_alarm_context` est le bon premier appel. Il décompose les six alarmes en champs utiles à une investigation : le Tier-0 `fed-t0`, le locale service `site-a-wld01`, l'Edge node `edge-wld01-02a` et quatre neighbors, soit le routeur amont en `10.1.6.1` et trois peers inter-SR dans `169.254.32.0/24`. `get_edge_status` explique ensuite les alarmes en une ligne : pas de heartbeat de l'Edge, connexion de management down. Ce Tier-0 est celui de la fédération, et la procédure de démarrage du lab laisse les Edges de fédération éteints. Les sessions sont down parce que leurs Edges le sont.

![Claude Code, cas BGP : le contexte des alarmes et l'état des Edges expliquent les alarmes, trois autres appels échouent pour deux raisons différentes, et l'état après le démarrage montre les sessions up.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-bgp.webp)

Les deux Edges sont démarrés dans vCenter. En moins de cinq minutes, tous deux affichent des connexions de management et de contrôle up, et chaque session est Established : chaque Edge est en peering avec `10.1.6.1` (AS 65000) depuis l'AS local 65110 et reçoit 33 préfixes, et les sessions inter-SR sont up elles aussi. À travers le hub, `get_edge_status` montre `fed-t0` Active sur les deux nodes, le routage up, un neighbor BGP up et aucun down. Les six alarmes étaient encore ouvertes après le rétablissement des sessions : la liste des alarmes ne prouve donc pas à elle seule une panne en cours.

> Deux limites ont marqué ce cas. Les outils Tier-0 (`list_tier0_gateways`, `list_locale_services`, `get_tier0_bgp_neighbors_status`) ne lisent que `/infra` : un Tier-0 fédéré sous `/global-infra` leur est invisible, et l'état par neighbor ci-dessus a été lu directement dans l'API NSX. Quant aux runbooks de diagnostic (`invoke_bgp_*`), ils doivent être installés sur le NSX Manager avant de s'exécuter, ce que NSX refuse au compte Auditor de l'endpoint avec un HTTP 403. Avec un endpoint en Auditor, le test de connectivité, la vérification des routes et la recherche dans les logs FRR sont hors d'atteinte.

Le lab a choisi les runbooks. L'endpoint du workload domain passe de `audit` à `admin` dans le portail, celui du management domain reste sur `audit`, et les trois runbooks sont relancés sur `edge-wld01-02a`.

![Claude Code, résultats des trois runbooks BGP pour le neighbor 10.1.6.1, renvoyés sous forme d'artefacts de runbook : test de connectivité, vérification des routes et recherche dans les logs FRR.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-bgp-runbooks.webp)

| Runbook | Ce qu'il a renvoyé |
|---|---|
| Test de connectivité | Ping depuis le service router du Tier-0 vers 10.1.6.1 : 5 sur 5, 2,7 ms en moyenne, et de nouveau 5 sur 5 avec le bit Don't-Fragment |
| Vérification des routes | Session Established, aucun flap, aucun keepalive manqué, 33 préfixes acceptés dont la route par défaut, 3 annoncés (`10.1.240.0/28`, `172.30.10.0/24`, `172.30.11.0/24`) |
| Logs FRR | Deux horodatages : une notification *Cease/Administratively Shutdown* envoyée le 13 décembre à l'arrêt de l'Edge, puis le 15 décembre un échange d'OPEN qui atteint Established en 30 ms |

Le log FRR donne la raison qui manque aux alarmes : le côté local a fermé la session à l'arrêt de l'Edge.

Trois détails comptent avant de s'appuyer sur les runbooks. L'UUID de gateway tiré d'une alarme appartient à un seul Edge : sur l'autre node, le même UUID renvoie *Could not resolve VRF ID*, et chaque Edge demande donc l'UUID de son propre service router. Un Edge n'exécute qu'un runbook à la fois ; un second envoyé trop tôt revient en `BUSY_REJECTED` et doit être relancé. Enfin, l'option `lines` de l'outil de logs FRR est rejetée par le runbook ; sans elle, l'appel fonctionne.

Dans l'interface de NSX Manager, un filtre sur les types d'événement BGP montre les alarmes de `fed-t0` en Resolved une fois que NSX a rattrapé l'état des sessions. La liste des Tier-0 porte le badge Global, qui explique pourquoi les outils Tier-0 du hub ne voyaient pas la gateway.

![NSX Manager, alarmes filtrées sur BGP Down et RTEP BGP Down : les alarmes de fed-t0 sont en Resolved.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-alarms-bgp.webp)

![NSX Manager, liste des Tier-0 Gateways avec une seule gateway, fed-t0, marquée Global, Active Active.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c2-nsx-tier0.webp)

### Cas 3 : capacité des Edges

Le workload domain route ses VPC à travers deux nodes Virtual Network Appliance, et tous deux portent une alarme ouverte pour une mémoire à 80 %. `get_edge_utilization` répond à la question de dimensionnement derrière cette alarme. Il lance le runbook `EdgeCapacity` sur chaque node, prend deux mesures à soixante secondes d'intervalle et renvoie le CPU datapath, le CPU des services, les pools mémoire et un détail par gateway. L'appel est asynchrone : la première réponse indique que l'analyse a démarré, et le même appel répété environ une minute plus tard, avec les ID renvoyés, donne le résultat.

![Claude Code, analyse de capacité des deux nodes VNA avec le CPU datapath, le CPU des services et la mémoire, suivie des vérifications de préparation d'upgrade du cas 4.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-capacity.webp)

| Node | CPU datapath | CPU services | Mémoire services | Pool mémoire le plus chargé |
|---|---|---|---|---|
| vna-wld01-01a (standby) | 0,05 % | 37,9 % | 80,9 % | heap 82,8 % |
| vna-wld01-02a (active) | 0,58 % | 15,4 % | 81,7 % | heap 82,8 % |

Le verdict : pas de redimensionnement. Le datapath est au repos face à des seuils de 80 % et 95 %, la gateway la plus chargée transmet 110 paquets par seconde, et aucune alarme de CPU datapath ou de pool mémoire n'a été levée sur les dernières 24 heures. La mémoire est le chiffre à surveiller : la mémoire des services se situe juste au-dessus du seuil d'alarme de 80 % sur les deux nodes Medium, et le pool heap est à environ deux points de son seuil de 85 %. Avec un datapath au repos, l'alarme ne traduit pas une charge.

Dans l'interface, le même cluster tient en une ligne, deux nodes up, sans le détail par gateway que renvoie le runbook.

![NSX Manager, page Virtual Network Appliance Clusters : vna-cluster-wld01-a avec 2 nodes, 2 Up, statut Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c3-nsx-vna-cluster.webp)

### Cas 4 : préparation d'un upgrade NSX

Le NSX du workload domain a été mis à niveau en 9.1.2 deux jours plus tôt, ce cas se lit donc comme une revue après upgrade. `get_upgrade_history` montre 9.1.0 vers 9.1.1 en octobre, puis 9.1.1 vers 9.1.2, les deux réussis. `get_backup_status` signale un backup valide du jour même. `upgrade_path` ne renvoie aucun chemin depuis 9.1.2.

`check_upgrade_readiness_conditions` lance en un seul appel une liste de détections de problèmes connus et renvoie trois constats :

| Constat | Ce qu'il recouvre dans ce lab |
|---|---|
| Enhanced Datapath utilisé sans licence valide (KB 427457) | Le même défaut de licence que dans le cas 1 |
| Edge transport nodes en mauvaise santé | L'Edge du load balancer est éteint, et les deux Edges de fédération signalent des tunnels dégradés (6 up, 4 down) |
| Transport nodes en mauvaise santé | Probablement les mêmes nodes, comptés comme transport nodes ; la vérification ne les nomme pas |

La vérification renvoie le nom des constats et rien d'autre : chacun doit encore être rattaché à son objet avec les autres outils. Le job complet de pré-vérification (`invoke_upgrade_precheck`) n'a pas été lancé, car il démarre un job sur le NSX Manager et aucun upgrade n'est prévu.

La page Upgrade de NSX Manager confirme l'historique renvoyé par le hub : statut Complete en 9.1.2.

![NSX Manager, page Upgrade : NSX Appliances en Complete, version courante 9.1.2.0.25929667, toutes les étapes du résumé d'upgrade en vert.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c4-nsx-upgrade.webp)

### Cas 5 : une version de service disparaît d'un mesh Istio

Les deux derniers cas ne figurent pas dans la liste de Broadcom. Ils viennent des clusters VKS du workload domain. Deux d'entre eux, `mesh-a` et `mesh-b`, partagent un même VPC et forment un mesh Istio 1.30.0, multi-primary et multi-network. [L'article qui montre ce que fait Istio sur ces deux clusters](/fr/posts/what-istio-does-two-vks-clusters/) explique le mesh, et [la construction pas à pas](/fr/posts/istio-mesh-vks-build-step-by-step/) en donne tous les manifestes. Chaque cluster expose une east-west gateway sur le port 15443, derrière une adresse du load balancer NSX : `10.200.200.33` pour mesh-a et `10.200.200.34` pour mesh-b. En référence, dix appels à helloworld depuis un pod curl de mesh-a renvoient HTTP 200, avec des réponses de v1 (mesh-a) et de v2 (mesh-b).

La première tentative pour provoquer la panne consistait à désactiver le virtual server de mesh-b par l'API NSX avec le compte `admin`. NSX a refusé avec l'erreur 289, car l'objet appartient au principal du Supervisor, `wcp-cluster-user`. Le lab n'a pas contourné cette protection et a provoqué la panne dans mesh-b avec `kubectl`. Vu depuis mesh-a, le symptôme est discret : vingt appels renvoient toujours HTTP 200, mais huit appels à `/hello` répondent tous v1, et deux des vingt prennent 7,6 à 7,8 secondes contre 0,2 à 1,0 pour les autres.

`run_vm_connectivity_check`, du node mesh-a `10.17.17.67` vers `10.200.200.34` sur le port TCP 15443, lance une trace en direct sur le trafic réel du mesh. Il capture cinq paquets, suit la route VPC `10.200.200.34/32` vers le next hop `100.64.32.3` et se termine par Delivered sur le port trunk de `vna-wld01-02a`, sur esx-05a. Le résultat est le même qu'avant la panne. Le statut indique `partial_path`, car le hub ne peut pas suivre le paquet à l'intérieur de la VNA.

![Claude Code, cas Istio : la trace en direct est délivrée à la VNA, NSX déclare le virtual server et le pool sains, et kubectl montre l'east-west gateway de mesh-b à zéro replica.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-istio.webp)

Les objets du load balancer paraissent tout aussi sains. Le virtual server du port 15443 est activé avec le statut SUCCESS, le pool affiche SUCCESS avec son membre `10.17.17.35:31628` activé, et aucune alarme n'est ouverte sur l'un ou l'autre. Le champ `active_monitor_paths` du pool vaut pourtant `null` : sans health monitor, NSX ne peut pas savoir que rien n'écoute derrière le membre.

Le réseau étant mis hors de cause jusqu'au membre du pool, la recherche passe à mesh-b. `kubectl` montre le deployment `istio-eastwestgateway` à 0/0, sans endpoints : c'est la panne provoquée à 17 h 44 EST. Sur mesh-a, le sidecar compte 14 échecs de connexion vers `10.200.200.34:15443` et marque toujours l'endpoint comme healthy, car la DestinationRule n'a pas d'`outlierDetection`. La gateway est ramenée à un replica à 17 h 46, et à 17 h 48 douze appels sur douze renvoient HTTP 200, avec v1 et v2 de nouveau mélangées.

> Le hub n'a aucun outil Kubernetes ni Istio, il ne voit donc jamais la gateway. Un test de connectivité et deux recherches ont tout de même suffi à situer la panne derrière le membre du pool. Un pool sans health monitor affiche SUCCESS, que le service derrière lui réponde ou pas.

Les deux clusters du mesh sont dans un seul VPC, affiché ici dans l'interface de NSX Manager avec un statut sain pendant tout le test.

![NSX Manager, liste des VPC du projet holo-east avec vpc-podinfo-demo-9r65t déplié : CIDR privé 10.17.17.0/24, 6 subnets, statut Success.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c5-nsx-vpc-podinfo.webp)

### Cas 6 : les clusters VKS n'envoient aucune métrique au Supervisor

Personne n'a provoqué cette panne. Le symptôme a été noté le 14 décembre : dans les clusters VKS, Telegraf tombe en timeout en envoyant ses données vers `10.1.8.136:10093`, et VCF Operations affiche les clusters avec zéro métrique. La liste des alarmes ouvertes du hub donne la piste, une paire d'alarmes sur `workload-metrics-loadbalancer_10093` dans le VPC `vmware-system-supervisor-services-vpc` : `pool_status_down` et `virtual_server_status_down`, toutes deux remontées par `vna-wld01-02a`.

Deux recherches complètent le tableau. Le virtual server VPC `10.1.8.136:10093` est activé et DOWN, et son pool est DOWN avec `members: null`. Un pool vide signifie que le Service Kubernetes n'a aucun pod prêt derrière lui ; l'étape suivante est donc le Supervisor. La même paire d'alarmes est ouverte pour `harbor-nginx_443`, où elle est attendue : Harbor est volontairement réduit à zéro dans ce lab.

![Claude Code, cas des métriques VKS : deux alarmes NSX sur le load balancer des métriques, un pool vide, et sur le Supervisor les pods metrics-aggregator en échec sur un Secret manquant.](/images/vcf-agentic-ai-hub-claude-troubleshooting/cc-vks.webp)

Dans le namespace `svc-metrics-aggregator-3qs7w`, le Service `workload-metrics-loadbalancer` est un LoadBalancer sur `10.1.8.136` (10093:31358) sans endpoints, et le deployment `metrics-aggregator` est à 0/1. Le namespace contient 340 pods en `ProviderFailed` et un en Pending, avec un nouveau pod toutes les dix minutes environ. Les événements donnent la cause : `FailedMount` sur le volume `metrics-endpoint-upstream-tls-config`, car le Secret `tls-8837e947-e480-4470-9dc9-63fd2ac0f861` est introuvable. Ce Secret n'existe dans aucun namespace. Les seuls présents sont `metrics-endpoint-downstream-server-cert` et `registry-creds`.

La panne est diagnostiquée et n'est pas corrigée. Deux points restent ouverts. Le premier est de savoir quel composant doit créer le Secret TLS upstream : l'opérateur du service Supervisor est une piste, qui n'a pas été vérifiée. Le second est le nettoyage des 340 pods en échec.

> Cette fois, NSX a bien levé l'alarme. Dans ce cas, l'objet nommé par l'alarme, `workload-metrics-loadbalancer_10093`, correspondait au nom du Service Kubernetes suivi de son port, ce qui a suffi pour retrouver le Service sur le Supervisor.

Les deux alarmes sont tout aussi visibles dans l'interface de NSX Manager, filtrée sur la fonctionnalité Load Balancer. La paire `harbor-nginx` voisine appartient à un registre mis à zéro volontairement.

![NSX Manager, alarmes filtrées sur Load Balancer : Virtual Server Status Down et Pool Status Down pour workload-metrics-loadbalancer et pour harbor-nginx.](/images/vcf-agentic-ai-hub-claude-troubleshooting/c6-nsx-alarms-lb.webp)

## Les assistants du portail, sur Claude

Les cas ci-dessus utilisaient Claude Code comme client externe. Le portail propre au hub, VCF Assistant, fait tourner quatre assistants intégrés qui disposent de plans d'investigation, d'étapes de runbook et d'un format de rapport fixe. Ils ont besoin d'un fournisseur LLM sur l'appliance. Cette partie définit Claude comme ce fournisseur et pose les mêmes questions au portail.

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

> Anthropic présente son endpoint compatible OpenAI comme un moyen de tester et de comparer des modèles, et le relais est un contournement de lab pour un type de fournisseur que le hub ne fournit pas. Ce montage a sa place dans un lab et doit rester à l'écart d'une appliance de production.

### Les mêmes cas, posés dans le portail

La première question, *List the NSX Manager endpoints and their health*, a reçu une réponse correcte en 9 secondes. Le log du relais montre la forme d'un tour dans le portail : un appel de routage avec un schéma JSON, puis les appels de l'assistant avec ses 15 outils.

![VCF Assistant répond avec Claude : les deux endpoints NSX Manager sains en NSX 9.1.2, après 9 secondes de réflexion.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-endpoints.webp)

Les cas ont ensuite été posés en langage courant, sur le lab dans son état du moment, sans panne provoquée. Les assistants travaillent par tours. Ils confirment le NSX Manager à utiliser, annoncent un runbook avec sa durée et attendent un oui, et demandent l'autorisation avant chaque appel d'outil sensible.

| Cas | Réponse du portail | Temps de réflexion | Comparaison avec Claude Code |
|---|---|---|---|
| 1. Firewall qui n'applique rien | Traceflow délivré dans les deux sens sans étape de firewall. Conclut que le distributed firewall n'applique rien sur esx-05a, et que la policy du VPC bloquerait le flux s'il le faisait. Met en cause un échec de réalisation et propose de redémarrer l'agent de l'hôte. | 5 min 34 s, puis 3 min 4 s | Même symptôme sur le même hôte. La cause, l'absence de licence firewall sur NSX, est venue de la CLI et du syslog de l'hôte, que le hub ne peut pas atteindre. |
| 2. Alarme BGP sur fed-t0 | L'alarme est résolue, aucun flap n'est enregistré et l'Edge est au repos. Indique qu'il ne peut pas lire les sessions d'un Tier-0 fédéré et demande un endpoint Global Manager. | 2 min 14 s, puis 2 min 1 s | Même angle mort. Claude Code a obtenu *Established, 33 prefixes in* en réutilisant l'UUID de gateway de l'alarme. |
| 3. Capacité des Edges | Ni redimensionnement ni scale-out. Mémoire des services à 81,7 % et 82,6 %, mempool le plus chargé à 82,8 % pour un seuil de 85 %, aucune alarme de capacité en 24 heures. | 2 min 9 s | Mêmes chiffres, même verdict, présentés en tableaux par gateway. |
| 4. Préparation d'un upgrade NSX | Les trois mêmes constats, plus l'ordre d'upgrade de la Federation. Note que le système tourne déjà en 9.1.2. Aucun job de précheck lancé. | 1 min 17 s | Mêmes constats. Le seul élément en plus, un nombre de managers non vérifié, vient de données absentes de la réponse de l'outil et ne signale aucune panne. |
| 5. East-west gateway Istio | Depuis le nœud worker de mesh-a, remplacé dans la nuit et désormais en `10.17.17.68`, la trace live capture cinq vrais paquets, suit la route de VPC `10.200.200.34/32` vers le next hop `100.64.32.3` et finit sur le port trunk de `vna-wld01-02a`, sur esx-05a. Le virtual server sur 15443 est trouvé dans le VPC, activé et réalisé. Situe toute panne dans la couche applicative. Signale aussi un VTEP absent pour le port du nœud sur esx-06a, point que le lab n'a pas vérifié. | 4 min, puis 1 min 32 s | Même chemin et même résultat partiel. Sans panne provoquée, la gateway était saine ; lors du passage avec Claude Code, la panne derrière le membre du pool a été trouvée avec `kubectl`. |
| 6. Métriques VKS | Virtual server up mais DOWN à l'exécution, car son pool n'a aucun membre. Oriente vers le côté Supervisor. | 45 s | Même constat. Le Secret manquant derrière a demandé `kubectl`. |

![Demande d'autorisation de VCF Assistant avant un appel d'outil NSX : l'outil, l'endpoint, la liste des opérations, et un choix entre cette fois, cette conversation et toujours.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-approval.webp)

![Fin du rapport de capacité des Edges dans VCF Assistant : aucune alarme de capacité en 24 heures, et ni redimensionnement ni scale-out nécessaires pour vna-wld01-01a et vna-wld01-02a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-capacity.webp)

![VCF Assistant, cas du firewall : le verdict final selon lequel le distributed firewall n'applique pas les règles du VPC sur esx-05a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-dfw.webp)

![Rapport de préparation d'upgrade de VCF Assistant pour nsx-wld01-a, avec les points bloquants classés par gravité.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-upgrade.webp)

![VCF Assistant, cas Istio : le verdict consolidé, avec le chemin jusqu'à la VNA intact, le virtual server pour 10.200.200.34:15443 configuré et réalisé, et un avertissement sur un VTEP absent sur esx-06a.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-istio.webp)

![VCF Assistant, cas des métriques VKS : le virtual server du load balancer sur 10.1.8.136:10093 est DOWN, car son pool n'a aucun membre.](/images/vcf-agentic-ai-hub-claude-troubleshooting/portal-claude-vks.webp)

Avec deux NSX Managers configurés, l'assistant datapath attend le mot *confirm* et répète sa question jusqu'à l'obtenir. Le cas du firewall a déclenché seize demandes d'autorisation sur deux tours, la plupart pour des scripts dans la sandbox Python ; *For this conversation* en réduit le nombre. Chaque appel NSX approuvé pendant ces essais était un `list` ou un `get`.

> Le portail apporte de la structure : des plans fixes, des runbooks annoncés avant leur exécution et des rapports avec un tableau de preuves. Il utilise les mêmes outils du hub, avec les mêmes limites. Quand son utilisateur l'y autorise, Claude Code peut aussi sortir du hub et lancer SSH ou `kubectl`, ce que le portail n'a aucun moyen de faire.

## Ce que le hub apporte, et ses limites

Dans ces six cas, le hub a surtout servi à passer vite de l'état NSX à une panne localisée. Un seul test de connectivité a renvoyé tout un chemin VPC, et deux alarmes de load balancer ont mené à un Secret manquant sur le Supervisor. Les runbooks ont vu plus que les objets de l'API : l'inspection côté hôte a trouvé des ports sans filtre firewall alors que le NSX Manager indiquait les policies comme réalisées. Ils ne s'exécutent que si l'endpoint NSX utilise un compte autorisé à les installer, soit `admin` sur l'endpoint du workload domain dans ce lab, avec le rôle Viewer du hub comme seule protection.

Les outils Tier-0 ne lisent pas un Tier-0 fédéré sous `/global-infra`, la CLI en SSH est bloquée pour tous les rôles, et le hub n'a aucun outil Kubernetes ni Istio : les cas 1, 5 et 6 se sont donc chacun terminés par une commande lancée en dehors de lui. Une vue NSX saine s'est révélée fausse deux fois, avec des policies réalisées qu'aucun hôte n'appliquait et un pool sans health monitor, et six alarmes BGP sont restées ouvertes après le retour de toutes les sessions à l'état Established.

Le portail sur Claude est arrivé aux mêmes verdicts que Claude Code sur les cas qu'il pouvait voir, en une à six minutes par tour, avec un plan et un format de rapport qu'un client externe doit recevoir dans un `CLAUDE.md`. Il a fallu pour cela un relais, car le hub n'a pas de type de fournisseur Anthropic, et sa sonde de santé comme son appel de routage ne correspondent pas à l'endpoint compatible OpenAI d'Anthropic.
